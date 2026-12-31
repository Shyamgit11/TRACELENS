"""Validate, redact and store telemetry. No analysis happens on this path."""

import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, TooLarge
from app.core.redis import publish
from app.models.telemetry import Deployment, Service
from app.repositories.telemetry import TelemetryRepository
from app.schemas.ingest import (
    MAX_FUTURE,
    DeploymentIn,
    HeartbeatIn,
    IngestOut,
    LogBatch,
    LogItem,
    MetricBatch,
    MetricItem,
    Rejected,
    Source,
)
from app.utils.fingerprint import fingerprint, template_of
from app.utils.redaction import redact, redact_text

HEARTBEAT_SECONDS = 15


class IngestService:
    def __init__(self, session: Session, project_id: uuid.UUID):
        self.session, self.project_id = session, project_id
        self.repo = TelemetryRepository(session)

    def _service(self, batch: Source) -> Service | None:
        """None when the batch was already stored."""
        if not self.repo.claim_batch(self.project_id, batch.batch_id):
            return None
        return self.repo.ensure_service(
            self.project_id, batch.service, batch.environment, batch.simulated
        )

    @staticmethod
    def _parse[T: BaseModel](
        items: list[dict[str, Any]], model: type[T], retention_days: int
    ) -> tuple[list[T], list[Rejected]]:
        if len(items) > get_settings().max_batch_items:
            raise TooLarge(f"Send at most {get_settings().max_batch_items} items in a batch")
        now = datetime.now(UTC)
        good, bad = [], []
        for index, raw in enumerate(items):
            try:
                item = model.model_validate(raw)
                ts: datetime = item.ts  # type: ignore[attr-defined]
                if ts > now + MAX_FUTURE:
                    raise ValueError("ts is in the future")
                if ts < now - timedelta(days=retention_days):
                    raise ValueError("ts is older than the retention period")
                good.append(item)
            except ValidationError as exc:
                error = exc.errors()[0]
                where = ".".join(map(str, error["loc"])) or "item"
                bad.append(Rejected(index=index, reason=f"{where}: {error['msg']}"))
            except ValueError as exc:
                bad.append(Rejected(index=index, reason=str(exc)))
        return good, bad

    def logs(self, batch: LogBatch) -> IngestOut:
        items, rejected = self._parse(batch.items, LogItem, get_settings().log_retention_days)
        service = self._service(batch)
        if service is None:
            self.session.commit()
            return IngestOut(accepted=0, duplicate=True)
        if items:
            prepared, groups = [], defaultdict(list)
            for item in items:
                message = redact_text(item.message)
                key = None
                if item.level not in ("DEBUG", "INFO"):
                    template = template_of(message)
                    key = (fingerprint(template, item.level), item.level, template)
                    groups[key].append(item.ts)
                prepared.append((item, message, key))
            # Sorted, so concurrent batches lock the group rows in the same order.
            ids = {
                key: self.repo.upsert_log_group(
                    service, *key, len(groups[key]), min(groups[key]), max(groups[key])
                )
                for key in sorted(groups)
            }
            self.repo.insert_logs(
                [
                    {
                        "ts": item.ts,
                        "project_id": self.project_id,
                        "service_id": service.id,
                        "log_group_id": ids.get(key) if key else None,
                        "level": item.level,
                        "message": message,
                        "attributes": redact(item.attributes),
                        "trace_id": item.trace_id,
                        "is_simulated": batch.simulated,
                    }
                    for item, message, key in prepared
                ]
            )
        self.session.commit()
        publish(self.project_id, "logs", throttle_ms=1000)
        return IngestOut(accepted=len(items), rejected=rejected)

    def metrics(self, batch: MetricBatch) -> IngestOut:
        items, rejected = self._parse(batch.items, MetricItem, get_settings().metric_retention_days)
        service = self._service(batch)
        if service is None:
            self.session.commit()
            return IngestOut(accepted=0, duplicate=True)
        if items:
            self.repo.insert_metrics(
                [
                    {
                        **item.model_dump(),
                        "project_id": self.project_id,
                        "service_id": service.id,
                        "instance": batch.instance,
                        "is_simulated": batch.simulated,
                    }
                    for item in items
                ]
            )
        self.session.commit()
        publish(self.project_id, "metrics", throttle_ms=2000)
        return IngestOut(accepted=len(items), rejected=rejected)

    def heartbeat(self, beat: HeartbeatIn) -> IngestOut:
        service = self._service(beat)
        if service is None:
            self.session.commit()
            return IngestOut(accepted=0, duplicate=True)
        now = datetime.now(UTC)
        slot = datetime.fromtimestamp(now.timestamp() // HEARTBEAT_SECONDS * HEARTBEAT_SECONDS, UTC)
        service.last_heartbeat_at, service.last_status = now, beat.status
        self.repo.record_heartbeat(service.id, slot, beat.status == "healthy")
        callees = {
            self.repo.ensure_service(self.project_id, name, beat.environment, beat.simulated).id
            for name in sorted(set(beat.depends_on) - {beat.service})
        }
        self.repo.replace_links(service, callees)
        self.session.commit()
        return IngestOut(accepted=1)

    def deployment(self, data: DeploymentIn) -> IngestOut:
        if data.deployed_at > datetime.now(UTC) + MAX_FUTURE:
            raise AppError("deployed_at is in the future")
        service = self._service(data)
        if service is None:
            self.session.commit()
            return IngestOut(accepted=0, duplicate=True)
        self.repo.add_deployment(
            Deployment(
                project_id=self.project_id,
                service_id=service.id,
                version=data.version,
                commit=data.commit,
                deployed_at=data.deployed_at,
                description=redact_text(data.description) if data.description else None,
            )
        )
        self.session.commit()
        publish(self.project_id, "deployments", service=data.service)
        return IngestOut(accepted=1)
