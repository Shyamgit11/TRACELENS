import logging
import uuid
from datetime import UTC, datetime, timedelta

import redis
from kombu.exceptions import OperationalError
from sqlalchemy.exc import OperationalError as DatabaseDown

from app.core.config import get_settings
from app.core.database import session_scope
from app.core.redis import get_redis, publish
from app.repositories.identity import IdentityRepository
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.services.detection import DetectionService
from app.services.investigations import InvestigationService
from app.workers.celery_app import celery_app
from app.workers.tracking import tracked

logger = logging.getLogger(__name__)


def send_investigation(run_id: uuid.UUID, countdown: int = 0) -> bool:
    """Hand a stored run to a worker. The row in PostgreSQL is the record of the work, so when
    Redis is down nothing is lost: the recovery job finds the row and sends it again."""
    try:
        investigate.apply_async((str(run_id),), countdown=countdown)
    except (OperationalError, redis.RedisError):
        logger.warning("investigation not sent, recovery will retry", extra={"run": str(run_id)})
        return False
    return True


@celery_app.task(name="tracelens.detect")
def detect() -> None:
    settings = get_settings()
    lock = get_redis().lock("lock:detect", timeout=120, blocking=False)
    try:
        if not lock.acquire():
            return
    except redis.RedisError:
        logger.warning("detector lock unavailable, skipping this run")
        return
    try:
        with tracked("detect"):
            with session_scope() as session:
                outcome = DetectionService(session, settings).run()
            for project_id in outcome.changed_projects:
                publish(project_id, "anomalies")
            for incident in outcome.opened:
                publish(incident.project_id, "incidents", incident_id=incident.id)
                with session_scope() as session:
                    run = InvestigationService(session, settings).queue(
                        incident.project_id, incident.id, None
                    )
                # Wait a little, so the evidence shows how the failure spread.
                send_investigation(run.id, settings.investigation_settle_seconds)
    finally:
        try:
            lock.release()
        except redis.RedisError:
            logger.warning("detector lock expired before release")


@celery_app.task(
    name="tracelens.investigate",
    autoretry_for=(DatabaseDown,),
    max_retries=4,
    retry_backoff=5,
    retry_backoff_max=120,
    retry_jitter=True,
)
def investigate(investigation_id: str) -> None:
    with tracked("investigate"), session_scope() as session:
        InvestigationService(session, get_settings()).run(uuid.UUID(investigation_id))


@celery_app.task(name="tracelens.recover")
def recover() -> None:
    """Finish what a crash or a Redis outage interrupted."""
    with tracked("recover"):
        with session_scope() as session:
            lost = InvestigationService(session, get_settings()).recover()
        for run_id in lost:
            logger.warning("investigation sent again", extra={"run": str(run_id)})
            send_investigation(run_id)


@celery_app.task(name="tracelens.maintenance")
def maintenance() -> None:
    """Prepare partitions for the coming days and drop expired data."""
    with tracked("maintenance"):
        _maintain()


def _maintain() -> None:
    settings, now = get_settings(), datetime.now(UTC)
    today = now.date()
    with session_scope() as session:
        telemetry = TelemetryRepository(session)
        telemetry.ensure_partitions(today, today + timedelta(days=3))
        dropped = telemetry.drop_partitions(
            "log_entries", today - timedelta(days=settings.log_retention_days)
        ) + telemetry.drop_partitions(
            "metric_windows", today - timedelta(days=settings.metric_retention_days)
        )
        telemetry.purge(
            now - timedelta(days=2), now - timedelta(days=settings.metric_retention_days)
        )
        IncidentRepository(session).purge_models(
            now - timedelta(days=settings.metric_retention_days)
        )
        IdentityRepository(session).purge_tokens(now)
    if dropped:
        logger.info("expired partitions dropped", extra={"partitions": dropped})
