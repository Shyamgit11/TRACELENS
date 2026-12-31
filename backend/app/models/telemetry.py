import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    ARRAY,
    BigInteger,
    CheckConstraint,
    Computed,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Created, UuidPk

LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")


class Service(UuidPk, Created, Base):
    __tablename__ = "services"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(100))
    environment: Mapped[str] = mapped_column(String(40))
    is_simulated: Mapped[bool] = mapped_column(default=False)
    last_heartbeat_at: Mapped[datetime | None]
    last_status: Mapped[str | None] = mapped_column(String(16))
    __table_args__ = (UniqueConstraint("project_id", "name", "environment"),)


class ServiceLink(Base):
    """`caller` depends on `callee`."""

    __tablename__ = "service_links"
    caller_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), primary_key=True
    )
    callee_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )


class Deployment(UuidPk, Base):
    __tablename__ = "deployments"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    version: Mapped[str] = mapped_column(String(100))
    commit: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(String(500))
    deployed_at: Mapped[datetime]
    __table_args__ = (Index(None, "project_id", "deployed_at"),)


class IngestBatch(Base):
    """Client-generated batch IDs that were already stored, so a retry is not counted twice."""

    __tablename__ = "ingest_batches"
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    batch_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    received_at: Mapped[datetime] = mapped_column(index=True)


class LogGroup(UuidPk, Base):
    __tablename__ = "log_groups"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    fingerprint: Mapped[str] = mapped_column(String(32))
    level: Mapped[str] = mapped_column(String(10))
    template: Mapped[str] = mapped_column(Text)
    count: Mapped[int] = mapped_column(BigInteger, default=0)
    first_seen: Mapped[datetime]
    last_seen: Mapped[datetime]
    __table_args__ = (
        UniqueConstraint("service_id", "fingerprint"),
        Index(None, "project_id", "last_seen"),
    )


class LogEntry(Base):
    """Partitioned by day on ts. PostgreSQL requires the partition key in the primary key."""

    __tablename__ = "log_entries"
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    ts: Mapped[datetime] = mapped_column(primary_key=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    log_group_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("log_groups.id", ondelete="SET NULL")
    )
    level: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)
    attributes: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    trace_id: Mapped[str | None] = mapped_column(String(64))
    is_simulated: Mapped[bool] = mapped_column(default=False)
    search: Mapped[str] = mapped_column(
        TSVECTOR, Computed("to_tsvector('simple', message)", persisted=True), deferred=True
    )
    __table_args__ = (
        CheckConstraint("level IN ('DEBUG','INFO','WARNING','ERROR','CRITICAL')", name="level"),
        Index(None, "project_id", "ts", "id"),
        Index(None, "service_id", "ts"),
        Index(None, "log_group_id", "ts"),
        Index("ix_log_entries_search", "search", postgresql_using="gin"),
        {"postgresql_partition_by": "RANGE (ts)"},
    )


class MetricWindow(Base):
    """One 10-second window. Rows with an endpoint hold requests; rows without hold resources."""

    __tablename__ = "metric_windows"
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    ts: Mapped[datetime] = mapped_column(primary_key=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    instance: Mapped[str] = mapped_column(String(100), default="default")
    endpoint: Mapped[str | None] = mapped_column(String(200))
    request_count: Mapped[int] = mapped_column(default=0)
    error_count: Mapped[int] = mapped_column(default=0)
    latency_sum_ms: Mapped[float] = mapped_column(Float, default=0)
    latency_histogram: Mapped[list[int] | None] = mapped_column(ARRAY(Integer))
    cpu_pct: Mapped[float | None]
    memory_pct: Mapped[float | None]
    is_simulated: Mapped[bool] = mapped_column(default=False)
    __table_args__ = (
        Index(None, "service_id", "ts"),
        Index(None, "project_id", "ts"),
        {"postgresql_partition_by": "RANGE (ts)"},
    )


class Heartbeat(Base):
    __tablename__ = "heartbeats"
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), primary_key=True
    )
    # Aligned to 15 seconds: availability = healthy slots / expected slots.
    slot: Mapped[datetime] = mapped_column(primary_key=True)
    healthy: Mapped[bool]
