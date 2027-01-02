import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.ai.memory import MemoryService
from app.core.config import get_settings
from app.core.errors import AppError, Conflict, NotFound
from app.core.redis import publish
from app.models.identity import User
from app.models.incident import SEVERITIES, Anomaly, Incident, IncidentEvent
from app.models.telemetry import Service
from app.repositories.identity import IdentityRepository
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.schemas.common import UserRef
from app.schemas.incident import (
    AnomalyOut,
    IncidentDetail,
    IncidentEventOut,
    IncidentIn,
    IncidentLogOut,
    IncidentOut,
    IncidentPatch,
    MemoryIn,
    Pattern,
)
from app.services.topology import connected_services

# Closed is final: a new failure is a new incident.
TRANSITIONS: dict[str, tuple[str, ...]] = {
    "open": ("investigating", "resolved"),
    "investigating": ("open", "resolved"),
    "resolved": ("investigating", "closed"),
    "closed": (),
}
LABELS = {
    "latency_p95": "High latency",
    "request_rate": "Unusual traffic",
    "error_rate": "High error rate",
    "cpu": "High CPU",
    "memory": "High memory",
}


def anomaly_out(a: Anomaly) -> AnomalyOut:
    fields = {k: getattr(a, k) for k in AnomalyOut.model_fields if k not in ("service", "pattern")}
    return AnomalyOut(service=a.service.name, pattern=pattern_of(a), **fields)


def pattern_of(a: Anomaly, now: datetime | None = None) -> Pattern:
    if a.hits >= get_settings().hits_to_open_incident:
        return "severe" if a.severity in ("high", "critical") else "sustained"
    ended = (now or datetime.now(UTC)) - a.last_seen_at > timedelta(seconds=90)
    return "spike" if ended else "developing"


def incident_out(i: Incident) -> IncidentOut:
    fields = {
        k: getattr(i, k) for k in IncidentOut.model_fields if k not in ("service", "assignee")
    }
    return IncidentOut(service=i.service.name, assignee=_ref(i.assignee), **fields)


def _ref(user: User | None) -> UserRef | None:
    return UserRef.model_validate(user) if user else None


class IncidentService:
    def __init__(self, session: Session):
        self.session = session
        self.repo = IncidentRepository(session)
        self.telemetry = TelemetryRepository(session)

    def _get(self, project_id: uuid.UUID, incident_id: uuid.UUID, lock: bool = False) -> Incident:
        incident = self.repo.incident(project_id, incident_id, lock=lock)
        if incident is None:
            raise NotFound("Incident not found")
        return incident

    def _event(
        self, incident: Incident, kind: str, body: str, user: User | None = None, **data: Any
    ) -> IncidentEvent:
        event = IncidentEvent(
            incident_id=incident.id,
            kind=kind,
            body=body,
            data=data,
            actor_id=user.id if user else None,
        )
        self.session.add(event)
        return event

    def detail(self, project_id: uuid.UUID, incident_id: uuid.UUID) -> IncidentDetail:
        incident = self._get(project_id, incident_id)
        anomalies = self.repo.incident_anomalies(incident.id)
        return IncidentDetail(
            **incident_out(incident).model_dump(),
            affected_services=sorted({incident.service.name, *(a.service.name for a in anomalies)}),
            anomalies=[anomaly_out(a) for a in anomalies],
            logs=[IncidentLogOut.model_validate(x) for x in self.repo.incident_logs(incident.id)],
            allowed_statuses=list(TRANSITIONS[incident.status]),
            has_memory=self.repo.memory_for(incident.id) is not None,
        )

    def events(self, project_id: uuid.UUID, incident_id: uuid.UUID) -> list[IncidentEventOut]:
        self._get(project_id, incident_id)
        return [IncidentEventOut.model_validate(e) for e in self.repo.events(incident_id)]

    def _create(
        self,
        service: Service,
        title: str,
        severity: str,
        source: str,
        detected_at: datetime,
        last_activity_at: datetime,
        description: str,
        simulated: bool,
    ) -> Incident:
        project = IdentityRepository(self.session).lock_project(service.project_id)
        incident = Incident(
            project_id=project.id,
            service_id=service.id,
            number=project.next_incident_number,
            title=title,
            description=description,
            severity=severity,
            source=source,
            detected_at=detected_at,
            last_activity_at=last_activity_at,
            is_simulated=simulated,
        )
        project.next_incident_number += 1
        self.session.add(incident)
        self.session.flush()
        return incident

    def create_manual(self, project_id: uuid.UUID, data: IncidentIn, user: User) -> uuid.UUID:
        service = self.telemetry.service(project_id, data.service_id)
        if service is None:
            raise NotFound("Service not found")
        now = datetime.now(UTC)
        incident = self._create(
            service,
            data.title,
            data.severity,
            "manual",
            now,
            now,
            data.description,
            service.is_simulated,
        )
        self._event(incident, "opened", "Opened by hand", user)
        self.capture_logs(incident)
        self.session.commit()
        publish(project_id, "incidents", incident_id=incident.id)
        return incident.id

    def attach_or_open(
        self, anomalies: list[Anomaly], primary: Anomaly, merge_since: datetime
    ) -> tuple[Incident, bool]:
        """Put confirmed anomalies on the current incident of connected services, or open one."""
        links = self.telemetry.links(primary.project_id)
        group = connected_services(primary.service_id, links)
        incident = self.repo.mergeable(group, merge_since)
        opened = incident is None
        severity = max((a.severity for a in anomalies), key=SEVERITIES.index)
        first, last = min(a.detected_at for a in anomalies), max(a.last_seen_at for a in anomalies)
        if incident is None:
            title = f"{LABELS[primary.metric]} on {primary.service.name}"
            incident = self._create(
                primary.service,
                title,
                severity,
                "detector",
                first,
                last,
                "Opened automatically after several consecutive windows left their normal range.",
                any(a.is_simulated for a in anomalies),
            )
            self._event(incident, "opened", title)
        elif SEVERITIES.index(severity) > SEVERITIES.index(incident.severity):
            self._event(
                incident, "severity", f"Severity raised from {incident.severity} to {severity}"
            )
            incident.severity = severity
            incident.version += 1
        for a in anomalies:
            self.repo.link_anomaly(incident.id, a.id)
            if not (opened and a is primary):
                self._event(
                    incident,
                    "anomaly",
                    f"{LABELS[a.metric]} on {a.service.name}",
                    anomaly_id=str(a.id),
                )
        incident.last_activity_at = max(incident.last_activity_at, last)
        self.capture_logs(incident)
        return incident, opened

    def capture_logs(self, incident: Incident, per_group: int = 3) -> None:
        """Copy a few examples of each error group, because raw logs expire."""
        start = incident.detected_at - timedelta(minutes=2)
        end = datetime.now(UTC)
        ids = list(
            connected_services(incident.service_id, self.telemetry.links(incident.project_id))
        )
        rows = []
        for group, name, *_ in self.telemetry.log_groups(
            incident.project_id,
            start,
            end,
            limit=15,
            service_ids=ids,
            levels=["WARNING", "ERROR", "CRITICAL"],
        ):
            for entry, _ in self.telemetry.logs(
                incident.project_id, start, end, limit=per_group, group_id=group.id
            ):
                rows.append(
                    {
                        "id": uuid.uuid4(),
                        "incident_id": incident.id,
                        "log_entry_id": entry.id,
                        "ts": entry.ts,
                        "service_name": name,
                        "level": entry.level,
                        "message": entry.message,
                        "attributes": entry.attributes,
                    }
                )
        self.repo.save_logs(rows)

    def note_recovery(self, before: datetime) -> list[Incident]:
        incidents = self.repo.quiet_incidents(before)
        for incident in incidents:
            self._event(incident, "recovered", "All linked metrics returned to their normal range")
        return incidents

    def update(
        self, project_id: uuid.UUID, incident_id: uuid.UUID, data: IncidentPatch, user: User
    ) -> None:
        incident = self._get(project_id, incident_id, lock=True)
        if incident.version != data.version:
            raise Conflict(
                "Someone else changed this incident. Reload it and try again.",
                {"current_version": incident.version},
            )
        sent = data.model_fields_set
        if data.status and data.status != incident.status:
            if data.status not in TRANSITIONS[incident.status]:
                raise AppError(
                    f"An incident cannot go from {incident.status} to {data.status}",
                    {"allowed": TRANSITIONS[incident.status]},
                )
            self._event(
                incident, "status", f"Status changed from {incident.status} to {data.status}", user
            )
            incident.status = data.status
            incident.resolved_at = (
                datetime.now(UTC)
                if data.status == "resolved"
                else incident.resolved_at
                if data.status == "closed"
                else None
            )
        if data.severity and data.severity != incident.severity:
            self._event(
                incident,
                "severity",
                f"Severity changed from {incident.severity} to {data.severity}",
                user,
            )
            incident.severity = data.severity
        if data.title and data.title != incident.title:
            self._event(incident, "title", f"Title changed to {data.title}", user)
            incident.title = data.title
        if "assignee_id" in sent and data.assignee_id != incident.assignee_id:
            name = "nobody"
            if data.assignee_id:
                member = IdentityRepository(self.session).membership(project_id, data.assignee_id)
                if member is None or member.role == "viewer":
                    raise AppError("Assign the incident to an engineer or admin of this project")
                name = member.user.name
            self._event(incident, "assignee", f"Assigned to {name}", user)
            incident.assignee_id = data.assignee_id
        incident.version += 1
        self.session.commit()
        publish(project_id, "incidents", incident_id=incident.id)

    def add_note(
        self, project_id: uuid.UUID, incident_id: uuid.UUID, body: str, user: User
    ) -> IncidentEventOut:
        incident = self._get(project_id, incident_id)
        event = self._event(incident, "note", body, user)
        self.session.commit()
        self.session.refresh(event)
        publish(project_id, "incidents", incident_id=incident.id)
        return IncidentEventOut.model_validate(event)

    def remember(
        self, project_id: uuid.UUID, incident_id: uuid.UUID, data: MemoryIn, user: User
    ) -> None:
        incident = self._get(project_id, incident_id)
        if incident.status not in ("resolved", "closed"):
            raise AppError("Resolve the incident before recording its confirmed cause")
        MemoryService(self.session).remember(incident, data, user)
        self._event(incident, "memory", "Confirmed cause and resolution saved", user)
        self.session.commit()
        publish(project_id, "incidents", incident_id=incident.id)
