from typing import Annotated, Any, Literal

from pydantic import Field

from app.schemas.common import In, Out, UserRef, datetime, uuid

Severity = Literal["low", "medium", "high", "critical"]
Status = Literal["open", "investigating", "resolved", "closed"]
# How long a deviation lasted, and how bad it was. "developing" is still too short to judge.
Pattern = Literal["developing", "spike", "sustained", "severe"]
Text = Annotated[str, Field(min_length=1, max_length=5000)]


class AnomalyOut(Out):
    id: uuid.UUID
    service: str
    metric: str
    method: str
    severity: Severity
    observed: float
    baseline_median: float | None
    baseline_spread: float | None
    score: float
    forest_rank: float | None
    detected_at: datetime
    last_seen_at: datetime
    hits: int
    is_simulated: bool
    verdict: Literal["real", "false_alarm"] | None
    pattern: Pattern


class IncidentIn(In):
    title: Annotated[str, Field(min_length=3, max_length=200)]
    description: Annotated[str, Field(max_length=5000)] = ""
    severity: Severity
    service_id: uuid.UUID


class IncidentPatch(In):
    """`version` is the one you last read. A mismatch returns 409 instead of losing an update."""

    version: int
    title: Annotated[str, Field(min_length=3, max_length=200)] | None = None
    severity: Severity | None = None
    status: Status | None = None
    assignee_id: uuid.UUID | None = None


class IncidentOut(Out):
    id: uuid.UUID
    number: int
    title: str
    description: str
    severity: Severity
    status: Status
    source: str
    service: str
    service_id: uuid.UUID
    detected_at: datetime
    last_activity_at: datetime
    resolved_at: datetime | None
    assignee: UserRef | None
    is_simulated: bool
    version: int


class IncidentLogOut(Out):
    log_entry_id: int
    ts: datetime
    service_name: str
    level: str
    message: str
    attributes: dict[str, Any]


class IncidentDetail(IncidentOut):
    affected_services: list[str]
    anomalies: list[AnomalyOut]
    logs: list[IncidentLogOut]
    allowed_statuses: list[Status]
    has_memory: bool


class NoteIn(In):
    body: Text


class IncidentEventOut(Out):
    id: uuid.UUID
    kind: str
    body: str
    data: dict[str, Any]
    actor: UserRef | None
    created_at: datetime


class MemoryIn(In):
    cause: Text
    resolution: Text


class MemoryOut(Out):
    id: uuid.UUID
    incident_id: uuid.UUID | None
    title: str
    affected_services: list[str]
    metrics: list[str]
    cause: str
    resolution: str
    occurred_at: datetime
    is_sample: bool
    similarity: float | None = None


class VerdictIn(In):
    verdict: Literal["real", "false_alarm"] | None


class SimilarOut(Out):
    memory_id: uuid.UUID
    incident_id: uuid.UUID | None
    title: str
    similarity: float
    shared_services: list[str]
    shared_metrics: list[str]
    symptoms: str
    cause: str
    resolution: str
    occurred_at: datetime
    is_sample: bool
