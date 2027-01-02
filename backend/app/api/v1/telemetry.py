import uuid
from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import EngineerDep, ScopeDep, SessionDep, UserDep, ViewerDep
from app.core.config import get_settings
from app.core.errors import NotFound
from app.models.telemetry import LogEntry
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.schemas.common import Page
from app.schemas.incident import AnomalyOut, VerdictIn
from app.schemas.ingest import Level
from app.schemas.query import (
    DetectorQuality,
    EndpointOut,
    EventOut,
    HeatmapOut,
    LogGroupOut,
    LogOut,
    OverviewOut,
    PipelineOut,
    SeriesOut,
    ServiceOut,
    TopologyOut,
)
from app.services.incidents import anomaly_out
from app.services.metrics import MetricsService
from app.services.operations import pipeline
from app.utils.cursor import decode_cursor, encode_cursor

router = APIRouter(prefix="/projects/{project_id}", tags=["Telemetry"])
Limit = Annotated[int, Query(ge=1, le=500)]


def _log(entry: LogEntry, service: str) -> LogOut:
    fields = {k: getattr(entry, k) for k in LogOut.model_fields if k != "service"}
    return LogOut(service=service, **fields)


@router.get("/services")
def services(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> list[ServiceOut]:
    return MetricsService(session, project_id).services(scope)


@router.get("/services/topology")
def topology(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> TopologyOut:
    return MetricsService(session, project_id).topology(scope)


@router.get("/logs")
def logs(
    project_id: ViewerDep,
    scope: ScopeDep,
    session: SessionDep,
    limit: Limit = 100,
    level: Annotated[list[Level] | None, Query()] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    group_id: uuid.UUID | None = None,
    cursor: str | None = None,
) -> Page[LogOut]:
    """Newest first. Pass `next_cursor` back as `cursor` for the next page."""
    rows = TelemetryRepository(session).logs(
        project_id,
        scope.start,
        scope.end,
        limit=limit + 1,
        service_ids=scope.service_ids,
        levels=list(level) if level else None,
        search=q,
        group_id=group_id,
        before=decode_cursor(cursor) if cursor else None,
    )
    more, rows = len(rows) > limit, rows[:limit]
    last = rows[-1][0] if more else None
    return Page(
        items=[_log(entry, name) for entry, name in rows],
        next_cursor=encode_cursor(last.ts, last.id) if last else None,
    )


@router.get("/log-groups")
def log_groups(
    project_id: ViewerDep,
    scope: ScopeDep,
    session: SessionDep,
    limit: Limit = 50,
    level: Annotated[list[Level] | None, Query()] = None,
) -> list[LogGroupOut]:
    rows = TelemetryRepository(session).log_groups(
        project_id,
        scope.start,
        scope.end,
        limit=limit,
        service_ids=scope.service_ids,
        levels=list(level) if level else None,
    )
    keys = ("id", "level", "template", "count", "first_seen", "last_seen")
    return [
        LogGroupOut(service=name, count_in_range=n, **{k: getattr(g, k) for k in keys})
        for g, name, n, _ in rows
    ]


@router.get("/metrics/overview")
def overview(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> OverviewOut:
    return MetricsService(session, project_id).overview(scope)


@router.get("/metrics/series")
def series(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> SeriesOut:
    return MetricsService(session, project_id).series(scope)


@router.get("/metrics/heatmap")
def heatmap(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> HeatmapOut:
    return MetricsService(session, project_id).heatmap(scope)


@router.get("/metrics/endpoints")
def endpoints(project_id: ViewerDep, scope: ScopeDep, session: SessionDep) -> list[EndpointOut]:
    return MetricsService(session, project_id).endpoints(scope)


@router.get("/events")
def events(
    project_id: ViewerDep, scope: ScopeDep, session: SessionDep, limit: Limit = 30
) -> list[EventOut]:
    return MetricsService(session, project_id).recent_events(scope, limit)


@router.get("/anomalies")
def anomalies(
    project_id: ViewerDep,
    scope: ScopeDep,
    session: SessionDep,
    limit: Limit = 100,
    min_hits: Annotated[int, Query(ge=1, le=100)] = 1,
) -> list[AnomalyOut]:
    return [
        anomaly_out(a)
        for a in IncidentRepository(session).anomalies(
            project_id, scope.start, scope.end, limit, scope.service_ids, min_hits
        )
    ]


@router.get("/anomalies/quality")
def detector_quality(project_id: ViewerDep, session: SessionDep) -> list[DetectorQuality]:
    """How often people agreed with confirmed detections, per method."""
    found: dict[str, DetectorQuality] = {}
    rows = IncidentRepository(session).verdicts(project_id, get_settings().hits_to_open_incident)
    for method, verdict, count in rows:
        q = found.setdefault(
            method, DetectorQuality(method=method, confirmed=0, reviewed=0, false_alarms=0)
        )
        q.confirmed += count
        q.reviewed += count if verdict else 0
        q.false_alarms += count if verdict == "false_alarm" else 0
    return sorted(found.values(), key=lambda q: -q.confirmed)


@router.put("/anomalies/{anomaly_id}/verdict")
def judge_anomaly(
    project_id: EngineerDep,
    anomaly_id: uuid.UUID,
    data: VerdictIn,
    user: UserDep,
    session: SessionDep,
) -> AnomalyOut:
    """Say whether a detection was right. `null` withdraws the verdict."""
    found = IncidentRepository(session).anomaly(project_id, anomaly_id)
    if found is None:
        raise NotFound("Anomaly not found")
    found.verdict, found.verdict_by = data.verdict, user.id if data.verdict else None
    session.commit()
    return anomaly_out(found)


@router.get("/pipeline", tags=["System"])
def pipeline_status(project_id: ViewerDep, session: SessionDep) -> PipelineOut:
    return pipeline(session)


@router.get("/anomalies/{anomaly_id}")
def anomaly(project_id: ViewerDep, anomaly_id: uuid.UUID, session: SessionDep) -> AnomalyOut:
    found = IncidentRepository(session).anomaly(project_id, anomaly_id)
    if found is None:
        raise NotFound("Anomaly not found")
    return anomaly_out(found)
