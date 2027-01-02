import uuid
from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, Created, UuidPk
from app.models.identity import User
from app.models.telemetry import Service

EMBEDDING_DIM = 384
SEVERITIES = ("low", "medium", "high", "critical")
STATUSES = ("open", "investigating", "resolved", "closed")


class DetectorModel(UuidPk, Base):
    """What each trained detector saw. The model itself is cheap to refit and is not stored."""

    __tablename__ = "detector_models"
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), index=True
    )
    trained_at: Mapped[datetime]
    trained_from: Mapped[datetime]
    trained_to: Mapped[datetime]
    samples: Mapped[int]
    score_threshold: Mapped[float]
    parameters: Mapped[dict[str, Any]] = mapped_column(JSONB)


class Anomaly(UuidPk, Base):
    __tablename__ = "anomalies"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    model_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("detector_models.id", ondelete="SET NULL")
    )
    metric: Mapped[str] = mapped_column(String(32))
    method: Mapped[str] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(10))
    observed: Mapped[float]
    baseline_median: Mapped[float | None]
    baseline_spread: Mapped[float | None]
    # Robust z-score of `metric`, and the Isolation Forest rank from 0 to 100.
    score: Mapped[float]
    forest_rank: Mapped[float | None]
    detected_at: Mapped[datetime]
    last_seen_at: Mapped[datetime]
    hits: Mapped[int] = mapped_column(default=1)
    is_simulated: Mapped[bool] = mapped_column(default=False)
    # What a person decided about this detection. It measures the detector; it does not train it.
    verdict: Mapped[str | None] = mapped_column(String(16))
    verdict_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    service: Mapped[Service] = relationship()
    __table_args__ = (
        CheckConstraint("verdict IN ('real','false_alarm')", name="verdict"),
        Index(None, "service_id", "detected_at"),
        Index(None, "project_id", "detected_at"),
    )


class Incident(UuidPk, Created, Base):
    __tablename__ = "incidents"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    service_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("services.id", ondelete="CASCADE"))
    number: Mapped[int]
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(16), default="open")
    source: Mapped[str] = mapped_column(String(10), default="detector")
    detected_at: Mapped[datetime]
    last_activity_at: Mapped[datetime]
    resolved_at: Mapped[datetime | None]
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    is_simulated: Mapped[bool] = mapped_column(default=False)
    version: Mapped[int] = mapped_column(default=1)
    service: Mapped[Service] = relationship()
    assignee: Mapped[User | None] = relationship()
    __table_args__ = (
        UniqueConstraint("project_id", "number"),
        Index(None, "project_id", "detected_at"),
        CheckConstraint("severity IN ('low','medium','high','critical')", name="severity"),
        CheckConstraint("status IN ('open','investigating','resolved','closed')", name="status"),
    )


class IncidentAnomaly(Base):
    __tablename__ = "incident_anomalies"
    incident_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), primary_key=True
    )
    anomaly_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("anomalies.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class IncidentLog(UuidPk, Base):
    """A redacted copy, because raw logs expire before incidents do."""

    __tablename__ = "incident_logs"
    incident_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), index=True
    )
    log_entry_id: Mapped[int]
    ts: Mapped[datetime]
    service_name: Mapped[str] = mapped_column(String(100))
    level: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)
    attributes: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    __table_args__ = (UniqueConstraint("incident_id", "log_entry_id"),)


class IncidentEvent(UuidPk, Created, Base):
    __tablename__ = "incident_events"
    incident_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), index=True
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(24))
    body: Mapped[str] = mapped_column(Text)
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    actor: Mapped[User | None] = relationship()


class Investigation(UuidPk, Created, Base):
    __tablename__ = "investigations"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    incident_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"))
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(12), default="queued")
    # "ai" = validated model output; "evidence_only" = computed report, no model involved.
    mode: Mapped[str | None] = mapped_column(String(16))
    evidence: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    fallback_reason: Mapped[str | None] = mapped_column(String(300))
    provider: Mapped[str | None] = mapped_column(String(32))
    model: Mapped[str | None] = mapped_column(String(100))
    prompt_version: Mapped[str | None] = mapped_column(String(16))
    tokens_in: Mapped[int | None]
    tokens_out: Mapped[int | None]
    duration_ms: Mapped[int | None]
    started_at: Mapped[datetime | None]
    completed_at: Mapped[datetime | None]
    # Times the recovery job had to send this run to a worker again.
    redeliveries: Mapped[int] = mapped_column(default=0, server_default="0")
    incident: Mapped[Incident] = relationship()
    __table_args__ = (
        Index(None, "incident_id", "created_at"),
        Index(None, "project_id", "created_at"),
    )


class IncidentMemory(UuidPk, Created, Base):
    """A resolved incident whose cause a person confirmed. Model guesses never enter here."""

    __tablename__ = "incident_memories"
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    incident_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), unique=True
    )
    title: Mapped[str] = mapped_column(String(200))
    symptoms: Mapped[str] = mapped_column(Text)
    affected_services: Mapped[list[str]] = mapped_column(ARRAY(String(100)))
    metrics: Mapped[list[str]] = mapped_column(ARRAY(String(32)))
    cause: Mapped[str] = mapped_column(Text)
    resolution: Mapped[str] = mapped_column(Text)
    verified_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    is_sample: Mapped[bool] = mapped_column(default=False)
    occurred_at: Mapped[datetime]
    embedding_model: Mapped[str] = mapped_column(String(80))
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBEDDING_DIM))
