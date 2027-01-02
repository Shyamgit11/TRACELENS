"""Retrieve resolved incidents that resemble a new one, and store newly confirmed ones."""

import uuid

from sqlalchemy.orm import Session

from app.ai.embeddings import get_embedder
from app.core.config import get_settings
from app.models.identity import User
from app.models.incident import Anomaly, Incident, IncidentLog, IncidentMemory
from app.repositories.incidents import IncidentRepository
from app.schemas.incident import MemoryIn, MemoryOut, SimilarOut
from app.utils.fingerprint import template_of
from app.utils.redaction import redact_text

_WORDS = {
    "latency_p95": "high latency slow responses",
    "error_rate": "high error rate failed requests",
    "request_rate": "unusual traffic request volume",
    "cpu": "high cpu usage",
    "memory": "high memory usage",
}


def describe(title: str, services: list[str], metrics: list[str], messages: list[str]) -> str:
    """The text that is embedded: what was seen, never what someone thinks caused it."""
    lines = [
        title,
        "Services: " + ", ".join(services),
        "Signals: " + "; ".join(_WORDS.get(m, m) for m in metrics),
    ]
    if messages:
        lines.append("Errors: " + " | ".join(messages))
    return redact_text("\n".join(lines))


def _overlap(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


def combined_score(cosine: float, services: float, metrics: float) -> float:
    """Text similarity leads. Shared services and metrics break ties."""
    return round(max(0.0, 0.7 * cosine + 0.15 * services + 0.15 * metrics), 3)


class MemoryService:
    def __init__(self, session: Session):
        self.session = session
        self.repo = IncidentRepository(session)

    def _facts(self, incident: Incident) -> tuple[list[str], list[str], str]:
        anomalies: list[Anomaly] = self.repo.incident_anomalies(incident.id)
        logs: list[IncidentLog] = self.repo.incident_logs(incident.id)
        services = sorted({incident.service.name, *(a.service.name for a in anomalies)})
        metrics = sorted({a.metric for a in anomalies})
        messages = list(
            dict.fromkeys(template_of(e.message) for e in logs if e.level in ("ERROR", "CRITICAL"))
        )[:8]
        return services, metrics, describe(incident.title, services, metrics, messages)

    def similar(self, incident: Incident, limit: int = 3) -> list[SimilarOut]:
        services, metrics, text = self._facts(incident)
        embedder = get_embedder()
        candidates = self.repo.nearest_memories(
            incident.project_id, embedder.embed(text), embedder.name, 20, incident.id
        )
        found = []
        for memory, cosine in candidates:
            shared_services = set(services) & set(memory.affected_services)
            shared_metrics = set(metrics) & set(memory.metrics)
            score = combined_score(
                cosine,
                _overlap(set(services), set(memory.affected_services)),
                _overlap(set(metrics), set(memory.metrics)),
            )
            if score >= get_settings().memory_min_similarity:
                found.append(
                    SimilarOut(
                        memory_id=memory.id,
                        incident_id=memory.incident_id,
                        title=memory.title,
                        similarity=score,
                        shared_services=sorted(shared_services),
                        shared_metrics=sorted(shared_metrics),
                        symptoms=memory.symptoms,
                        cause=memory.cause,
                        resolution=memory.resolution,
                        occurred_at=memory.occurred_at,
                        is_sample=memory.is_sample,
                    )
                )
        return sorted(found, key=lambda s: -s.similarity)[:limit]

    def search(self, project_id: uuid.UUID, text: str | None, limit: int) -> list[MemoryOut]:
        if not text or not text.strip():
            return [MemoryOut.model_validate(m) for m in self.repo.memories(project_id, limit)]
        embedder = get_embedder()
        found = self.repo.nearest_memories(
            project_id, embedder.embed(redact_text(text)), embedder.name, limit
        )
        return [
            MemoryOut.model_validate(m).model_copy(update={"similarity": round(max(s, 0.0), 3)})
            for m, s in found
        ]

    def remember(self, incident: Incident, data: MemoryIn, user: User) -> IncidentMemory:
        services, metrics, text = self._facts(incident)
        embedder = get_embedder()
        memory = self.repo.memory_for(incident.id) or IncidentMemory(
            project_id=incident.project_id, incident_id=incident.id
        )
        memory.title, memory.symptoms = incident.title, text
        memory.affected_services, memory.metrics = services, metrics
        memory.cause, memory.resolution = redact_text(data.cause), redact_text(data.resolution)
        memory.verified_by, memory.occurred_at = user.id, incident.detected_at
        memory.embedding_model, memory.embedding = embedder.name, embedder.embed(text)
        self.session.add(memory)
        return memory
