from typing import Any, Literal

from app.schemas.common import Out, datetime, uuid

Health = Literal["healthy", "degraded", "down", "unknown"]


class ServiceOut(Out):
    id: uuid.UUID
    name: str
    environment: str
    is_simulated: bool
    status: Health
    last_heartbeat_at: datetime | None
    availability_pct: float | None
    requests: int
    error_rate: float | None
    p95_ms: float | None
    cpu_pct: float | None
    memory_pct: float | None
    last_deployment: str | None
    active_anomalies: int


class LinkOut(Out):
    caller: str
    callee: str


class TopologyOut(Out):
    services: list[ServiceOut]
    links: list[LinkOut]


class LogOut(Out):
    id: int
    ts: datetime
    service: str
    level: str
    message: str
    attributes: dict[str, Any]
    trace_id: str | None
    log_group_id: uuid.UUID | None
    is_simulated: bool


class LogGroupOut(Out):
    id: uuid.UUID
    service: str
    level: str
    template: str
    count: int
    count_in_range: int
    first_seen: datetime
    last_seen: datetime


class Totals(Out):
    requests: int
    error_rate: float | None
    avg_ms: float | None
    p95_ms: float | None


class OverviewOut(Out):
    """`previous` covers the period of equal length just before the selected one."""

    health: Health
    current: Totals
    previous: Totals
    active_incidents: int
    anomalies: int
    availability_pct: float | None
    has_simulated_data: bool
    generated_at: datetime


class Point(Out):
    ts: datetime
    requests: int
    errors: int
    rps: float | None
    error_rate: float | None
    p50_ms: float | None
    p95_ms: float | None
    p99_ms: float | None
    cpu_pct: float | None
    memory_pct: float | None


class SeriesOut(Out):
    step_seconds: int
    points: list[Point]


class EndpointOut(Out):
    service: str
    endpoint: str
    requests: int
    error_rate: float | None
    p50_ms: float | None
    p95_ms: float | None
    p99_ms: float | None
    previous_p95_ms: float | None


class EventOut(Out):
    ts: datetime
    kind: str
    title: str
    service: str | None = None
    severity: str | None = None
    incident_id: uuid.UUID | None = None
    is_simulated: bool = False


class HeatmapRow(Out):
    ts: datetime
    counts: list[int]


class HeatmapOut(Out):
    """Requests per latency bucket. `bounds_ms` are upper bounds; the last bucket has none."""

    step_seconds: int
    bounds_ms: list[float]
    rows: list[HeatmapRow]


class PipelineOut(Out):
    """Whether TraceLens itself is working. Health is only current while detection runs."""

    detection: Literal["running", "late", "never_ran"]
    last_detection_at: datetime | None
    live_updates: bool
    ai: Literal["configured", "off"]


class DetectorQuality(Out):
    method: str
    confirmed: int
    reviewed: int
    false_alarms: int
