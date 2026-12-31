from datetime import timedelta
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.common import AwareDatetime, In, Name, Out, uuid
from app.utils.histogram import BUCKETS

Level = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
Count = Annotated[int, Field(ge=0, le=10_000_000)]
Percent = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class Source(In):
    """Who sent the batch. A repeated batch_id is acknowledged and not stored again."""

    batch_id: uuid.UUID
    service: Name
    environment: Name = "production"
    instance: Name = "default"
    simulated: bool = False


class LogItem(In):
    ts: AwareDatetime
    level: Level
    message: Annotated[str, Field(min_length=1, max_length=8000)]
    trace_id: Annotated[str, Field(max_length=64)] | None = None
    attributes: dict[str, Any] = {}

    @field_validator("message")
    @classmethod
    def no_nul(cls, value: str) -> str:
        return value.replace("\x00", "")  # PostgreSQL text cannot hold NUL.

    @field_validator("attributes")
    @classmethod
    def small(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > 50 or len(str(value)) > 8000 or "\x00" in str(value):
            raise ValueError("at most 50 attributes and 8000 characters")
        return value


class MetricItem(In):
    ts: AwareDatetime
    endpoint: Annotated[str, Field(min_length=1, max_length=200)] | None = None
    request_count: Count = 0
    error_count: Count = 0
    latency_sum_ms: Annotated[float, Field(ge=0, allow_inf_nan=False)] = 0
    latency_histogram: (
        Annotated[list[Count], Field(min_length=BUCKETS, max_length=BUCKETS)] | None
    ) = None
    cpu_pct: Percent | None = None
    memory_pct: Percent | None = None

    @model_validator(mode="after")
    def consistent(self) -> "MetricItem":
        if self.error_count > self.request_count:
            raise ValueError("error_count cannot exceed request_count")
        if self.endpoint is None and self.request_count:
            raise ValueError("request metrics need an endpoint")
        if self.latency_histogram and sum(self.latency_histogram) != self.request_count:
            raise ValueError("latency_histogram must add up to request_count")
        return self


# Items stay untyped here and are validated one by one, so one bad item cannot sink a batch.
class LogBatch(Source):
    items: Annotated[list[dict[str, Any]], Field(min_length=1)]


class MetricBatch(Source):
    items: Annotated[list[dict[str, Any]], Field(min_length=1)]


class HeartbeatIn(Source):
    status: Literal["healthy", "unhealthy"] = "healthy"
    depends_on: Annotated[list[Name], Field(max_length=50)] = []


class DeploymentIn(Source):
    version: Name
    commit: Annotated[str, Field(max_length=64)] | None = None
    description: Annotated[str, Field(max_length=500)] | None = None
    deployed_at: AwareDatetime


class Rejected(Out):
    index: int
    reason: str


class IngestOut(Out):
    accepted: int
    rejected: list[Rejected] = []
    duplicate: bool = False


MAX_FUTURE = timedelta(minutes=5)
