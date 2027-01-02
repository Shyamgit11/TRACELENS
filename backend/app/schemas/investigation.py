"""The contract a model answer must satisfy before anyone sees it.

Limits the API cannot enforce (list lengths, ID existence) are checked in ai/validation.py.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import Out, datetime, uuid

Confidence = Literal["low", "medium", "high"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Claim(Strict):
    statement: str
    evidence_ids: list[str] = Field(description="IDs from the evidence, for example L1 or M2")


class Remediation(Strict):
    action: str
    risk: str = Field(description="What could go wrong when applying it")


class SimilarCase(Strict):
    evidence_id: str = Field(description="An H ID from the evidence")
    similarity: str
    difference: str


class Hypothesis(Strict):
    outcome: Literal["hypothesis", "insufficient_evidence"]
    summary: str
    probable_cause: Claim | None = Field(description="null when evidence is insufficient")
    supporting_evidence: list[Claim]
    affected_services: list[str]
    potential_impact: Claim | None
    investigation_steps: list[str]
    remediation: list[Remediation]
    similar_cases: list[SimilarCase]
    confidence: Confidence
    confidence_reason: str
    missing_evidence: list[str]


class InvestigationOut(Out):
    id: uuid.UUID
    incident_id: uuid.UUID
    incident_number: int
    incident_title: str
    status: Literal["queued", "running", "completed", "failed"]
    mode: Literal["ai", "evidence_only"] | None
    evidence: dict[str, Any] | None
    result: dict[str, Any] | None
    fallback_reason: str | None
    provider: str | None
    model: str | None
    prompt_version: str | None
    tokens_in: int | None
    tokens_out: int | None
    cost_usd: float | None
    redeliveries: int
    duration_ms: int | None
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
