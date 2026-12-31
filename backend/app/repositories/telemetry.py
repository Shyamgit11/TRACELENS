"""Every query for telemetry. Each one is scoped by project_id or by a service in the project."""

import re
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import Row, delete, func, insert, select, text, tuple_
from sqlalchemy.dialects.postgresql import array
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.models.telemetry import (
    Deployment,
    Heartbeat,
    IngestBatch,
    LogEntry,
    LogGroup,
    MetricWindow,
    Service,
    ServiceLink,
)
from app.utils.histogram import BUCKETS

M = MetricWindow
PARTITIONED = ("log_entries", "metric_windows")


def _histogram() -> list[Any]:
    return [func.coalesce(func.sum(M.latency_histogram[i + 1]), 0) for i in range(BUCKETS)]


def _bucket(step: int) -> Any:
    return func.to_timestamp(func.floor(func.extract("epoch", M.ts) / step) * step)


class TelemetryRepository:
    def __init__(self, session: Session):
        self.session = session

    # --- Services ---

    def ensure_service(
        self, project_id: uuid.UUID, name: str, environment: str, simulated: bool
    ) -> Service:
        query = select(Service).where(
            Service.project_id == project_id,
            Service.name == name,
            Service.environment == environment,
        )
        if service := self.session.scalar(query):
            if simulated and not service.is_simulated:
                service.is_simulated = True
            return service
        self.session.execute(
            pg_insert(Service)
            .values(
                id=uuid.uuid4(),
                project_id=project_id,
                name=name,
                environment=environment,
                is_simulated=simulated,
            )
            .on_conflict_do_nothing()
        )
        return self.session.scalars(query).one()

    def services(self, project_id: uuid.UUID, environment: str | None = None) -> list[Service]:
        query = select(Service).where(Service.project_id == project_id).order_by(Service.name)
        if environment:
            query = query.where(Service.environment == environment)
        return list(self.session.scalars(query))

    def service(self, project_id: uuid.UUID, service_id: uuid.UUID) -> Service | None:
        return self.session.scalar(
            select(Service).where(Service.project_id == project_id, Service.id == service_id)
        )

    def links(self, project_id: uuid.UUID) -> list[ServiceLink]:
        return list(
            self.session.scalars(select(ServiceLink).where(ServiceLink.project_id == project_id))
        )

    def replace_links(self, service: Service, callee_ids: set[uuid.UUID]) -> None:
        self.session.execute(
            delete(ServiceLink).where(
                ServiceLink.caller_id == service.id, ServiceLink.callee_id.not_in(callee_ids)
            )
        )
        for callee_id in callee_ids - {service.id}:
            self.session.execute(
                pg_insert(ServiceLink)
                .values(caller_id=service.id, callee_id=callee_id, project_id=service.project_id)
                .on_conflict_do_nothing()
            )

    def record_heartbeat(self, service_id: uuid.UUID, slot: datetime, healthy: bool) -> None:
        statement = pg_insert(Heartbeat).values(service_id=service_id, slot=slot, healthy=healthy)
        self.session.execute(
            statement.on_conflict_do_update(
                index_elements=["service_id", "slot"],
                set_={"healthy": Heartbeat.healthy & statement.excluded.healthy},
            )
        )

    def heartbeats(
        self, service_ids: Sequence[uuid.UUID], start: datetime, end: datetime
    ) -> dict[uuid.UUID, tuple[int, datetime]]:
        """Healthy slots and the first slot ever seen, per service."""
        rows = self.session.execute(
            select(
                Heartbeat.service_id,
                func.count().filter(
                    Heartbeat.healthy, Heartbeat.slot >= start, Heartbeat.slot < end
                ),
                func.min(Heartbeat.slot),
            )
            .where(Heartbeat.service_id.in_(service_ids))
            .group_by(Heartbeat.service_id)
        )
        return {service_id: (healthy, first) for service_id, healthy, first in rows}

    # --- Ingestion ---

    def claim_batch(self, project_id: uuid.UUID, batch_id: uuid.UUID) -> bool:
        """False when this batch was already stored."""
        result = self.session.execute(
            pg_insert(IngestBatch)
            .values(project_id=project_id, batch_id=batch_id, received_at=datetime.now(UTC))
            .on_conflict_do_nothing()
            .returning(IngestBatch.batch_id)
        )
        return result.first() is not None

    def upsert_log_group(
        self,
        service: Service,
        fingerprint: str,
        level: str,
        template: str,
        count: int,
        first: datetime,
        last: datetime,
    ) -> uuid.UUID:
        statement = pg_insert(LogGroup).values(
            id=uuid.uuid4(),
            project_id=service.project_id,
            service_id=service.id,
            fingerprint=fingerprint,
            level=level,
            template=template,
            count=count,
            first_seen=first,
            last_seen=last,
        )
        return self.session.execute(
            statement.on_conflict_do_update(
                index_elements=["service_id", "fingerprint"],
                set_={
                    "count": LogGroup.count + count,
                    "first_seen": func.least(LogGroup.first_seen, first),
                    "last_seen": func.greatest(LogGroup.last_seen, last),
                },
            ).returning(LogGroup.id)
        ).scalar_one()

    def insert_logs(self, rows: list[dict[str, Any]]) -> None:
        self.session.execute(insert(LogEntry), rows)

    def insert_metrics(self, rows: list[dict[str, Any]]) -> None:
        self.session.execute(insert(MetricWindow), rows)

    def add_deployment(self, deployment: Deployment) -> None:
        self.session.add(deployment)

    # --- Logs ---

    def logs(
        self,
        project_id: uuid.UUID,
        start: datetime,
        end: datetime,
        *,
        limit: int,
        service_ids: list[uuid.UUID] | None = None,
        levels: list[str] | None = None,
        search: str | None = None,
        group_id: uuid.UUID | None = None,
        environment: str | None = None,
        before: tuple[datetime, int] | None = None,
    ) -> list[Row[tuple[LogEntry, str]]]:
        query = (
            select(LogEntry, Service.name)
            .join(Service, Service.id == LogEntry.service_id)
            .where(LogEntry.project_id == project_id, LogEntry.ts >= start, LogEntry.ts < end)
            .order_by(LogEntry.ts.desc(), LogEntry.id.desc())
            .limit(limit)
        )
        if service_ids:
            query = query.where(LogEntry.service_id.in_(service_ids))
        if environment:
            query = query.where(Service.environment == environment)
        if levels:
            query = query.where(LogEntry.level.in_(levels))
        if group_id:
            query = query.where(LogEntry.log_group_id == group_id)
        if search and (terms := re.findall(r"\w+", search)):
            # Every word must match; the last may be unfinished, so results appear while typing.
            query = query.where(
                LogEntry.search.op("@@")(func.to_tsquery("simple", " & ".join(terms) + ":*"))
            )
        if before:
            query = query.where(tuple_(LogEntry.ts, LogEntry.id) < before)
        return list(self.session.execute(query))

    def log_groups(
        self,
        project_id: uuid.UUID,
        start: datetime,
        end: datetime,
        *,
        limit: int,
        service_ids: list[uuid.UUID] | None = None,
        levels: list[str] | None = None,
        environment: str | None = None,
    ) -> list[Row[tuple[LogGroup, str, int, datetime]]]:
        total = func.count().label("in_range")
        counts = (
            select(LogEntry.log_group_id, total, func.min(LogEntry.ts).label("first"))
            .where(
                LogEntry.project_id == project_id,
                LogEntry.ts >= start,
                LogEntry.ts < end,
                LogEntry.log_group_id.is_not(None),
            )
            .group_by(LogEntry.log_group_id)
        )
        if service_ids:
            counts = counts.where(LogEntry.service_id.in_(service_ids))
        if levels:
            counts = counts.where(LogEntry.level.in_(levels))
        sub = counts.subquery()
        query = (
            select(LogGroup, Service.name, sub.c.in_range, sub.c.first)
            .join(sub, sub.c.log_group_id == LogGroup.id)
            .join(Service, Service.id == LogGroup.service_id)
            .order_by(sub.c.in_range.desc(), LogGroup.last_seen.desc())
            .limit(limit)
        )
        if environment:
            query = query.where(Service.environment == environment)
        return list(self.session.execute(query))

    def log_group(self, project_id: uuid.UUID, group_id: uuid.UUID) -> LogGroup | None:
        return self.session.scalar(
            select(LogGroup).where(LogGroup.project_id == project_id, LogGroup.id == group_id)
        )

    # --- Metrics ---

    def aggregate(
        self,
        project_id: uuid.UUID,
        start: datetime,
        end: datetime,
        *,
        service_ids: Sequence[uuid.UUID] | None = None,
        step: int | None = None,
        by_service: bool = False,
        by_endpoint: bool = False,
    ) -> list[Row[Any]]:
        """Merged totals per group: requests, errors, latency sum, CPU, memory and histogram."""
        keys: list[Any] = []
        if step:
            keys.append(_bucket(step).label("bucket"))
        if by_service or by_endpoint:
            keys.append(M.service_id)
        if by_endpoint:
            keys.append(M.endpoint)
        query = select(
            *keys,
            func.coalesce(func.sum(M.request_count), 0).label("requests"),
            func.coalesce(func.sum(M.error_count), 0).label("errors"),
            func.coalesce(func.sum(M.latency_sum_ms), 0).label("latency_sum"),
            func.avg(M.cpu_pct).label("cpu"),
            func.avg(M.memory_pct).label("memory"),
            array(_histogram()).label("histogram"),
        ).where(M.project_id == project_id, M.ts >= start, M.ts < end)
        if service_ids is not None:
            query = query.where(M.service_id.in_(service_ids))
        if by_endpoint:
            query = query.where(M.endpoint.is_not(None))
        if keys:
            query = query.group_by(*keys).order_by(keys[0])
        return list(self.session.execute(query))

    # --- Deployments ---

    def deployments(
        self,
        project_id: uuid.UUID,
        start: datetime,
        end: datetime,
        limit: int = 20,
        service_ids: Sequence[uuid.UUID] | None = None,
    ) -> list[Row[tuple[Deployment, str]]]:
        query = (
            select(Deployment, Service.name)
            .join(Service, Service.id == Deployment.service_id)
            .where(
                Deployment.project_id == project_id,
                Deployment.deployed_at >= start,
                Deployment.deployed_at < end,
            )
            .order_by(Deployment.deployed_at.desc())
            .limit(limit)
        )
        if service_ids is not None:
            query = query.where(Deployment.service_id.in_(service_ids))
        return list(self.session.execute(query))

    def latest_versions(self, project_id: uuid.UUID) -> dict[uuid.UUID, str]:
        rows = self.session.execute(
            select(Deployment.service_id, Deployment.version)
            .where(Deployment.project_id == project_id)
            .order_by(Deployment.service_id, Deployment.deployed_at.desc())
            .distinct(Deployment.service_id)
        )
        return {service_id: version for service_id, version in rows}

    # --- Partitions and retention ---

    def ensure_partitions(self, first: date, last: date) -> None:
        day = first
        while day <= last:
            for table in PARTITIONED:
                name = f"{table}_p{day:%Y%m%d}"
                if self.session.scalar(select(func.to_regclass(name))) is None:
                    # Names come from constants and a date, never from user input.
                    self.session.execute(
                        text(
                            f"CREATE TABLE IF NOT EXISTS {name} PARTITION OF {table} "
                            f"FOR VALUES FROM ('{day}T00:00:00Z') "
                            f"TO ('{day + timedelta(days=1)}T00:00:00Z')"
                        )
                    )
            day += timedelta(days=1)

    def drop_partitions(self, table: str, before: date) -> list[str]:
        if table not in PARTITIONED:
            raise ValueError(table)
        names = self.session.scalars(
            text(
                "SELECT inhrelid::regclass::text FROM pg_inherits "
                "WHERE inhparent = CAST(:t AS regclass)"
            ),
            {"t": table},
        ).all()
        dropped = []
        for name in names:
            match = re.fullmatch(rf"{table}_p(\d{{8}})", name)
            if match and datetime.strptime(match[1], "%Y%m%d").date() < before:  # noqa: DTZ007
                self.session.execute(text(f"DROP TABLE {name}"))
                dropped.append(name)
        return dropped

    def purge(self, batches_before: datetime, heartbeats_before: datetime) -> None:
        self.session.execute(delete(IngestBatch).where(IngestBatch.received_at < batches_before))
        self.session.execute(delete(Heartbeat).where(Heartbeat.slot < heartbeats_before))
