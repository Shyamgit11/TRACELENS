import uuid
from typing import Annotated

from fastapi import APIRouter, Query, status

from app.ai.memory import MemoryService
from app.api.deps import EngineerDep, SessionDep, UserDep, ViewerDep
from app.core.config import get_settings
from app.core.errors import NotFound
from app.repositories.incidents import IncidentRepository
from app.schemas.incident import (
    IncidentDetail,
    IncidentEventOut,
    IncidentIn,
    IncidentOut,
    IncidentPatch,
    MemoryIn,
    MemoryOut,
    NoteIn,
    Severity,
    SimilarOut,
    Status,
)
from app.schemas.investigation import InvestigationOut
from app.services.incidents import IncidentService, incident_out
from app.services.investigations import InvestigationService, investigation_out
from app.workers.tasks import send_investigation

router = APIRouter(prefix="/projects/{project_id}", tags=["Incidents"])


@router.get("/incidents")
def list_incidents(
    project_id: ViewerDep,
    session: SessionDep,
    status_: Annotated[list[Status] | None, Query(alias="status")] = None,
    severity: Annotated[list[Severity] | None, Query()] = None,
    service_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[IncidentOut]:
    return [
        incident_out(i)
        for i in IncidentRepository(session).incidents(
            project_id,
            statuses=list(status_) if status_ else None,
            severities=list(severity) if severity else None,
            service_ids=[service_id] if service_id else None,
            limit=limit,
        )
    ]


@router.post("/incidents", status_code=status.HTTP_201_CREATED)
def open_incident(
    project_id: EngineerDep, data: IncidentIn, user: UserDep, session: SessionDep
) -> IncidentDetail:
    service = IncidentService(session)
    return service.detail(project_id, service.create_manual(project_id, data, user))


@router.get("/incidents/{incident_id}")
def get_incident(
    project_id: ViewerDep, incident_id: uuid.UUID, session: SessionDep
) -> IncidentDetail:
    return IncidentService(session).detail(project_id, incident_id)


@router.patch("/incidents/{incident_id}")
def update_incident(
    project_id: EngineerDep,
    incident_id: uuid.UUID,
    data: IncidentPatch,
    user: UserDep,
    session: SessionDep,
) -> IncidentDetail:
    service = IncidentService(session)
    service.update(project_id, incident_id, data, user)
    session.expire_all()
    return service.detail(project_id, incident_id)


@router.get("/incidents/{incident_id}/events")
def list_events(
    project_id: ViewerDep, incident_id: uuid.UUID, session: SessionDep
) -> list[IncidentEventOut]:
    return IncidentService(session).events(project_id, incident_id)


@router.post("/incidents/{incident_id}/events", status_code=status.HTTP_201_CREATED)
def add_note(
    project_id: EngineerDep,
    incident_id: uuid.UUID,
    data: NoteIn,
    user: UserDep,
    session: SessionDep,
) -> IncidentEventOut:
    return IncidentService(session).add_note(project_id, incident_id, data.body, user)


@router.get("/incidents/{incident_id}/similar")
def similar(project_id: ViewerDep, incident_id: uuid.UUID, session: SessionDep) -> list[SimilarOut]:
    incident = IncidentRepository(session).incident(project_id, incident_id)
    if incident is None:
        raise NotFound("Incident not found")
    return MemoryService(session).similar(incident)


@router.post("/incidents/{incident_id}/memory", status_code=status.HTTP_204_NO_CONTENT)
def remember(
    project_id: EngineerDep,
    incident_id: uuid.UUID,
    data: MemoryIn,
    user: UserDep,
    session: SessionDep,
) -> None:
    """Save the cause a person confirmed. Later investigations can retrieve it."""
    IncidentService(session).remember(project_id, incident_id, data, user)


@router.get("/memories")
def list_memories(
    project_id: ViewerDep,
    session: SessionDep,
    q: Annotated[str | None, Query(max_length=300)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[MemoryOut]:
    """Resolved incidents with a confirmed cause. `q` orders them by similarity to a description."""
    return MemoryService(session).search(project_id, q, limit)


@router.post(
    "/incidents/{incident_id}/investigations",
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Investigations"],
)
def start_investigation(
    project_id: EngineerDep, incident_id: uuid.UUID, user: UserDep, session: SessionDep
) -> InvestigationOut:
    run = InvestigationService(session, get_settings()).queue(project_id, incident_id, user)
    send_investigation(run.id)
    return investigation_out(run)


@router.get("/investigations", tags=["Investigations"])
def list_investigations(
    project_id: ViewerDep,
    session: SessionDep,
    incident_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[InvestigationOut]:
    return [
        investigation_out(i, full=False)
        for i in IncidentRepository(session).investigations(project_id, incident_id, limit)
    ]


@router.get("/investigations/{investigation_id}", tags=["Investigations"])
def get_investigation(
    project_id: ViewerDep, investigation_id: uuid.UUID, session: SessionDep
) -> InvestigationOut:
    run = IncidentRepository(session).investigation(investigation_id, project_id)
    if run is None:
        raise NotFound("Investigation not found")
    return investigation_out(run)
