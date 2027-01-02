import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import Row, and_, delete, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, joinedload

from app.models.incident import (
    Anomaly,
    DetectorModel,
    Incident,
    IncidentAnomaly,
    IncidentEvent,
    IncidentLog,
    IncidentMemory,
    Investigation,
)
from app.models.telemetry import Service


class IncidentRepository:
    def __init__(self, session: Session):
        self.session = session

    # --- Anomalies ---

    def active_anomalies(self, service_ids: Sequence[uuid.UUID], since: datetime) -> list[Anomaly]:
        return list(
            self.session.scalars(
                select(Anomaly)
                .where(Anomaly.service_id.in_(service_ids), Anomaly.last_seen_at >= since)
                .options(joinedload(Anomaly.service))
            )
        )

    def anomalies(
        self,
        project_id: uuid.UUID,
        start: datetime,
        end: datetime,
        limit: int,
        service_ids: Sequence[uuid.UUID] | None = None,
        confirmed_hits: int = 1,
    ) -> list[Anomaly]:
        query = (
            select(Anomaly)
            .where(
                Anomaly.project_id == project_id,
                Anomaly.last_seen_at >= start,
                Anomaly.detected_at < end,
                Anomaly.hits >= confirmed_hits,
            )
            .options(joinedload(Anomaly.service))
            .order_by(Anomaly.detected_at.desc())
            .limit(limit)
        )
        if service_ids is not None:
            query = query.where(Anomaly.service_id.in_(service_ids))
        return list(self.session.scalars(query))

    def anomaly(self, project_id: uuid.UUID, anomaly_id: uuid.UUID) -> Anomaly | None:
        return self.session.scalar(
            select(Anomaly)
            .where(Anomaly.project_id == project_id, Anomaly.id == anomaly_id)
            .options(joinedload(Anomaly.service))
        )

    def unlinked(self, anomaly_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
        linked = self.session.scalars(
            select(IncidentAnomaly.anomaly_id).where(IncidentAnomaly.anomaly_id.in_(anomaly_ids))
        )
        return set(anomaly_ids) - set(linked)

    def incidents_of(self, anomaly_ids: Sequence[uuid.UUID]) -> list[Incident]:
        if not anomaly_ids:
            return []
        return list(
            self.session.scalars(
                select(Incident)
                .join(IncidentAnomaly, IncidentAnomaly.incident_id == Incident.id)
                .where(
                    IncidentAnomaly.anomaly_id.in_(anomaly_ids),
                    Incident.status.in_(("open", "investigating")),
                )
                .distinct()
            )
        )

    def add_model(self, model: DetectorModel) -> None:
        self.session.add(model)
        self.session.flush()

    def purge_models(self, before: datetime) -> None:
        self.session.execute(
            delete(DetectorModel).where(
                DetectorModel.trained_at < before,
                ~exists().where(Anomaly.model_id == DetectorModel.id),
            )
        )

    # --- Incidents ---

    def incidents(
        self,
        project_id: uuid.UUID,
        *,
        statuses: list[str] | None = None,
        severities: list[str] | None = None,
        service_ids: Sequence[uuid.UUID] | None = None,
        limit: int = 100,
    ) -> list[Incident]:
        query = (
            select(Incident)
            .where(Incident.project_id == project_id)
            .options(joinedload(Incident.service), joinedload(Incident.assignee))
            .order_by(Incident.detected_at.desc())
            .limit(limit)
        )
        if statuses:
            query = query.where(Incident.status.in_(statuses))
        if severities:
            query = query.where(Incident.severity.in_(severities))
        if service_ids is not None:
            query = query.where(
                or_(
                    Incident.service_id.in_(service_ids),
                    exists().where(
                        IncidentAnomaly.incident_id == Incident.id,
                        IncidentAnomaly.anomaly_id == Anomaly.id,
                        Anomaly.service_id.in_(service_ids),
                    ),
                )
            )
        return list(self.session.scalars(query))

    def incident(
        self, project_id: uuid.UUID, incident_id: uuid.UUID, *, lock: bool = False
    ) -> Incident | None:
        query = select(Incident).where(
            Incident.project_id == project_id, Incident.id == incident_id
        )
        # A joined load cannot be locked, so the lock is taken on the bare row.
        query = (
            query.with_for_update()
            if lock
            else query.options(joinedload(Incident.service), joinedload(Incident.assignee))
        )
        return self.session.scalar(query)

    def mergeable(self, service_ids: set[uuid.UUID], since: datetime) -> Incident | None:
        return self.session.scalar(
            select(Incident)
            .where(
                Incident.service_id.in_(service_ids),
                Incident.source == "detector",
                Incident.status.in_(("open", "investigating")),
                Incident.last_activity_at >= since,
            )
            .order_by(Incident.detected_at.desc())
            .limit(1)
            .with_for_update()
        )

    def quiet_incidents(self, before: datetime) -> list[Incident]:
        """Unresolved incidents whose metrics recovered and that have no recovery event yet."""
        return list(
            self.session.scalars(
                select(Incident).where(
                    Incident.source == "detector",
                    Incident.status.in_(("open", "investigating")),
                    Incident.last_activity_at < before,
                    ~exists().where(
                        IncidentEvent.incident_id == Incident.id,
                        IncidentEvent.kind == "recovered",
                        IncidentEvent.created_at > Incident.last_activity_at,
                    ),
                )
            )
        )

    def link_anomaly(self, incident_id: uuid.UUID, anomaly_id: uuid.UUID) -> None:
        self.session.execute(
            pg_insert(IncidentAnomaly)
            .values(incident_id=incident_id, anomaly_id=anomaly_id)
            .on_conflict_do_nothing()
        )

    def incident_anomalies(self, incident_id: uuid.UUID) -> list[Anomaly]:
        return list(
            self.session.scalars(
                select(Anomaly)
                .join(IncidentAnomaly, IncidentAnomaly.anomaly_id == Anomaly.id)
                .where(IncidentAnomaly.incident_id == incident_id)
                .options(joinedload(Anomaly.service))
                .order_by(Anomaly.detected_at)
            )
        )

    def save_logs(self, rows: list[dict[str, Any]]) -> None:
        if rows:
            self.session.execute(pg_insert(IncidentLog).values(rows).on_conflict_do_nothing())

    def incident_logs(self, incident_id: uuid.UUID, limit: int = 200) -> list[IncidentLog]:
        return list(
            self.session.scalars(
                select(IncidentLog)
                .where(IncidentLog.incident_id == incident_id)
                .order_by(IncidentLog.ts)
                .limit(limit)
            )
        )

    def events(self, incident_id: uuid.UUID) -> list[IncidentEvent]:
        return list(
            self.session.scalars(
                select(IncidentEvent)
                .where(IncidentEvent.incident_id == incident_id)
                .options(joinedload(IncidentEvent.actor))
                .order_by(IncidentEvent.created_at)
            )
        )

    def recent_events(
        self, project_id: uuid.UUID, start: datetime, end: datetime, limit: int
    ) -> list[Row[tuple[IncidentEvent, Incident, str]]]:
        return list(
            self.session.execute(
                select(IncidentEvent, Incident, Service.name)
                .join(Incident, Incident.id == IncidentEvent.incident_id)
                .join(Service, Service.id == Incident.service_id)
                .where(
                    Incident.project_id == project_id,
                    IncidentEvent.created_at >= start,
                    IncidentEvent.created_at < end,
                )
                .order_by(IncidentEvent.created_at.desc())
                .limit(limit)
            )
        )

    # --- Investigations ---

    def investigation(
        self, investigation_id: uuid.UUID, project_id: uuid.UUID | None = None
    ) -> Investigation | None:
        query = (
            select(Investigation)
            .where(Investigation.id == investigation_id)
            .options(joinedload(Investigation.incident))
        )
        if project_id:
            query = query.where(Investigation.project_id == project_id)
        return self.session.scalar(query)

    def claim_investigation(
        self, investigation_id: uuid.UUID, lost_before: datetime
    ) -> Investigation | None:
        """Lock a run that is waiting, or whose worker disappeared."""
        return self.session.scalar(
            select(Investigation)
            .where(
                Investigation.id == investigation_id,
                or_(
                    Investigation.status == "queued",
                    and_(Investigation.status == "running", Investigation.started_at < lost_before),
                ),
            )
            .with_for_update(skip_locked=True)
        )

    def lost_investigations(
        self, queued_before: datetime, running_before: datetime
    ) -> list[Investigation]:
        return list(
            self.session.scalars(
                select(Investigation)
                .where(
                    or_(
                        and_(
                            Investigation.status == "queued",
                            Investigation.created_at < queued_before,
                        ),
                        and_(
                            Investigation.status == "running",
                            func.coalesce(Investigation.started_at, Investigation.created_at)
                            < running_before,
                        ),
                    )
                )
                .with_for_update(skip_locked=True)
            )
        )

    def uninvestigated(self, since: datetime, before: datetime) -> list[Incident]:
        """Detected incidents whose first investigation was never stored."""
        return list(
            self.session.scalars(
                select(Incident).where(
                    Incident.source == "detector",
                    Incident.created_at >= since,
                    Incident.created_at < before,
                    ~exists().where(Investigation.incident_id == Incident.id),
                )
            )
        )

    def investigations(
        self, project_id: uuid.UUID, incident_id: uuid.UUID | None, limit: int
    ) -> list[Investigation]:
        query = (
            select(Investigation)
            .where(Investigation.project_id == project_id)
            .options(joinedload(Investigation.incident))
            .order_by(Investigation.created_at.desc())
            .limit(limit)
        )
        if incident_id:
            query = query.where(Investigation.incident_id == incident_id)
        return list(self.session.scalars(query))

    def pending_investigation(self, incident_id: uuid.UUID) -> bool:
        return bool(
            self.session.scalar(
                select(
                    exists().where(
                        Investigation.incident_id == incident_id,
                        Investigation.status.in_(("queued", "running")),
                    )
                )
            )
        )

    def ai_runs_since(self, project_id: uuid.UUID, since: datetime) -> int:
        return (
            self.session.scalar(
                select(func.count())
                .select_from(Investigation)
                .where(
                    Investigation.project_id == project_id,
                    Investigation.created_at >= since,
                    Investigation.provider.is_not(None),
                )
            )
            or 0
        )

    # --- Memory ---

    def memory_for(self, incident_id: uuid.UUID) -> IncidentMemory | None:
        return self.session.scalar(
            select(IncidentMemory).where(IncidentMemory.incident_id == incident_id)
        )

    def memories(self, project_id: uuid.UUID, limit: int) -> list[IncidentMemory]:
        return list(
            self.session.scalars(
                select(IncidentMemory)
                .where(IncidentMemory.project_id == project_id)
                .order_by(IncidentMemory.occurred_at.desc())
                .limit(limit)
            )
        )

    def verdicts(self, project_id: uuid.UUID, hits: int) -> list[Row[tuple[str, str | None, int]]]:
        """Confirmed detections per method and verdict."""
        return list(
            self.session.execute(
                select(Anomaly.method, Anomaly.verdict, func.count())
                .where(Anomaly.project_id == project_id, Anomaly.hits >= hits)
                .group_by(Anomaly.method, Anomaly.verdict)
            )
        )

    def nearest_memories(
        self,
        project_id: uuid.UUID,
        embedding: list[float],
        embedding_model: str,
        limit: int,
        exclude_incident: uuid.UUID | None = None,
    ) -> list[tuple[IncidentMemory, float]]:
        """Exact cosine search. Vectors from different models are never compared."""
        distance = IncidentMemory.embedding.cosine_distance(embedding)
        query = (
            select(IncidentMemory, distance)
            .where(
                IncidentMemory.project_id == project_id,
                IncidentMemory.embedding_model == embedding_model,
            )
            .order_by(distance)
            .limit(limit)
        )
        if exclude_incident:
            query = query.where(IncidentMemory.incident_id.is_distinct_from(exclude_incident))
        return [(memory, 1 - float(d)) for memory, d in self.session.execute(query)]
