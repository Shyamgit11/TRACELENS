import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.ai.evidence import EvidenceBuilder
from app.ai.fallback import evidence_report
from app.ai.prompt import PROMPT_VERSION, SYSTEM, retry_message, user_message
from app.ai.providers import Provider, ProviderError, build_provider
from app.ai.validation import InvalidAnswer, check_answer
from app.core.config import Settings, get_settings
from app.core.errors import Conflict, NotFound
from app.core.redis import publish
from app.models.identity import User
from app.models.incident import IncidentEvent, Investigation
from app.repositories.incidents import IncidentRepository
from app.schemas.investigation import InvestigationOut
from app.services.incidents import IncidentService

logger = logging.getLogger(__name__)
# A worker is stopped after 300 seconds, so a run that is still "running" later has lost it.
LOST_RUNNING = timedelta(seconds=360)
LOST_QUEUED = timedelta(seconds=180)
MAX_REDELIVERIES = 3


def _cost(i: Investigation, settings: Settings) -> float | None:
    """Tokens times the configured prices. None when either is unknown."""
    if settings.llm_input_price is None or settings.llm_output_price is None:
        return None
    if i.tokens_in is None or i.tokens_out is None:
        return None
    total = i.tokens_in * settings.llm_input_price + i.tokens_out * settings.llm_output_price
    return round(total / 1_000_000, 6)


def investigation_out(i: Investigation, full: bool = True) -> InvestigationOut:
    skip = {"incident_number", "incident_title", "cost_usd"} | (
        set() if full else {"evidence", "result"}
    )
    fields = {k: getattr(i, k) for k in InvestigationOut.model_fields if k not in skip}
    if not full:
        # Lists show the outcome only, so they stay small.
        cause = (i.result or {}).get("probable_cause") or {}
        fields["evidence"] = {"count": len((i.evidence or {}).get("items", []))}
        fields["result"] = {k: (i.result or {}).get(k) for k in ("outcome", "confidence")} | {
            "statement": cause.get("statement")
        }
    return InvestigationOut(
        incident_number=i.incident.number,
        incident_title=i.incident.title,
        cost_usd=_cost(i, get_settings()),
        **fields,
    )


class InvestigationService:
    def __init__(
        self,
        session: Session,
        settings: Settings,
        provider_factory: Callable[[Settings], Provider | None] = build_provider,
    ):
        self.session, self.settings = session, settings
        self.repo = IncidentRepository(session)
        self.provider_factory = provider_factory

    def queue(
        self, project_id: uuid.UUID, incident_id: uuid.UUID, user: User | None
    ) -> Investigation:
        incident = self.repo.incident(project_id, incident_id, lock=True)
        if incident is None:
            raise NotFound("Incident not found")
        if self.repo.pending_investigation(incident_id):
            raise Conflict("An investigation of this incident is already running")
        investigation = Investigation(
            project_id=project_id, incident_id=incident_id, requested_by=user.id if user else None
        )
        self.session.add(investigation)
        self.session.commit()
        publish(project_id, "investigations", incident_id=incident_id)
        return investigation

    def recover(self, now: datetime | None = None) -> list[uuid.UUID]:
        """Runs to send again, including one for each incident that never got any."""
        now = now or datetime.now(UTC)
        again = []
        for run in self.repo.lost_investigations(now - LOST_QUEUED, now - LOST_RUNNING):
            if run.redeliveries >= MAX_REDELIVERIES:
                run.status, run.completed_at = "failed", now
                run.fallback_reason = "No worker finished this run after several attempts"
                continue
            run.redeliveries += 1
            again.append(run.id)
        for incident in self.repo.uninvestigated(now - timedelta(hours=1), now - LOST_QUEUED):
            new = Investigation(project_id=incident.project_id, incident_id=incident.id)
            self.session.add(new)
            self.session.flush()
            again.append(new.id)
        self.session.commit()
        return again

    def run(self, investigation_id: uuid.UUID) -> None:
        run = self.repo.claim_investigation(investigation_id, datetime.now(UTC) - LOST_RUNNING)
        if run is None:
            return  # Finished, or another worker has it: the queue may deliver a message twice.
        run.status, run.started_at = "running", datetime.now(UTC)
        self.session.commit()
        publish(run.project_id, "investigations", incident_id=run.incident_id)
        started = time.monotonic()
        try:
            incident = run.incident
            IncidentService(self.session).capture_logs(incident)
            run.evidence = EvidenceBuilder(self.session).build(
                incident, self.settings.evidence_max_chars
            )
            self._ask(run)
            if run.result is None:
                run.mode, run.result = "evidence_only", evidence_report(run.evidence)
            run.status = "completed"
            body = (
                "AI investigation finished"
                if run.mode == "ai"
                else "Evidence report ready (no AI answer)"
            )
            self.session.add(
                IncidentEvent(
                    incident_id=incident.id,
                    kind="investigation",
                    body=body,
                    data={"investigation_id": str(run.id)},
                    actor_id=run.requested_by,
                )
            )
        except Exception:
            self.session.rollback()
            run = self.repo.investigation(investigation_id)
            assert run is not None
            run.status = "failed"
            run.fallback_reason = "The investigation could not be completed. See the worker log."
            logger.exception("investigation failed", extra={"investigation": str(investigation_id)})
        run.duration_ms = int((time.monotonic() - started) * 1000)
        run.completed_at = datetime.now(UTC)
        self.session.commit()
        publish(run.project_id, "investigations", incident_id=run.incident_id)

    def _ask(self, run: Investigation) -> None:
        """Fill in a validated answer, or leave `result` empty and say why."""
        assert run.evidence is not None
        try:
            provider = self.provider_factory(self.settings)
        except ProviderError as exc:
            run.fallback_reason = str(exc)
            return
        if provider is None:
            run.fallback_reason = "No AI provider is configured"
            return
        if not any(i["kind"] == "log" or i.get("abnormal") for i in run.evidence["items"]):
            run.fallback_reason = "There is no abnormal telemetry to reason about"
            return
        since = datetime.now(UTC) - timedelta(days=1)
        if (
            self.repo.ai_runs_since(run.project_id, since)
            >= self.settings.investigation_daily_limit
        ):
            run.fallback_reason = "The daily limit for AI investigations was reached"
            return

        run.provider, run.model, run.prompt_version = provider.name, provider.model, PROMPT_VERSION
        run.tokens_in = run.tokens_out = 0
        self.session.commit()  # Counts towards the daily limit even if the worker dies.
        messages = [{"role": "user", "content": user_message(run.evidence)}]
        for attempt in range(2):
            try:
                answer = provider.complete(SYSTEM, messages)
            except ProviderError as exc:
                run.fallback_reason = str(exc)
                return
            run.model = answer.model
            run.tokens_in += answer.tokens_in
            run.tokens_out += answer.tokens_out
            try:
                run.result = check_answer(answer.text, run.evidence).model_dump()
                run.mode = "ai"
                return
            except InvalidAnswer as exc:
                logger.warning(
                    "AI answer rejected",
                    extra={"attempt": attempt + 1, "problems": exc.problems[:5]},
                )
                messages += [
                    {"role": "assistant", "content": answer.text or "(empty)"},
                    {"role": "user", "content": retry_message(exc.problems)},
                ]
        run.fallback_reason = "The AI answer cited evidence that does not exist or was malformed"
