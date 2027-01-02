"""Is TraceLens itself working? Used by the interface, /metrics and the recovery job."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import redis
from prometheus_client.core import GaugeMetricFamily
from prometheus_client.registry import Collector
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import session_scope
from app.core.redis import get_redis
from app.models.incident import Investigation
from app.models.operations import JobRun
from app.schemas.query import PipelineOut

QUEUES = ("detection", "investigations")
# Several missed runs, not one: a single slow run is normal.
LATE_AFTER_RUNS = 6


def queue_depths() -> dict[str, int] | None:
    """None when Redis cannot be reached."""
    try:
        return {q: int(get_redis().llen(q)) for q in QUEUES}  # type: ignore[arg-type]
    except redis.RedisError:
        return None


def pipeline(session: Session) -> PipelineOut:
    settings, now = get_settings(), datetime.now(UTC)
    last = session.scalar(select(JobRun.last_succeeded_at).where(JobRun.name == "detect"))
    allowed = timedelta(seconds=settings.detection_interval_seconds * LATE_AFTER_RUNS)
    return PipelineOut(
        detection="never_ran" if last is None else "late" if now - last > allowed else "running",
        last_detection_at=last,
        live_updates=queue_depths() is not None,
        ai="configured" if settings.llm_provider != "none" else "off",
    )


class OperationsCollector(Collector):
    """Values kept in PostgreSQL and Redis, read on each scrape. They cover every process."""

    def collect(self) -> Iterator[GaugeMetricFamily]:
        depths = queue_depths()
        up = GaugeMetricFamily("tracelens_redis_up", "1 when Redis answers")
        up.add_metric([], 0 if depths is None else 1)
        yield up
        depth = GaugeMetricFamily("tracelens_queue_depth", "Waiting tasks", labels=["queue"])
        for name, n in (depths or {}).items():
            depth.add_metric([name], n)
        yield depth

        names = {
            "success": ("tracelens_job_last_success_timestamp_seconds", "Last success"),
            "duration": ("tracelens_job_last_duration_seconds", "Duration of the last run"),
            "runs": ("tracelens_job_runs", "Runs so far"),
            "failures": ("tracelens_job_failures", "Failed runs so far"),
        }
        jobs = {k: GaugeMetricFamily(n, h, labels=["job"]) for k, (n, h) in names.items()}
        runs = GaugeMetricFamily(
            "tracelens_investigations_last_day",
            "Investigations created in the last 24 hours",
            labels=["status", "mode"],
        )
        seconds = GaugeMetricFamily(
            "tracelens_ai_investigation_seconds_last_day",
            "Average duration of AI investigations in the last 24 hours",
        )
        with session_scope() as session:
            for job in session.scalars(select(JobRun)):
                if job.last_succeeded_at:
                    jobs["success"].add_metric([job.name], job.last_succeeded_at.timestamp())
                jobs["duration"].add_metric([job.name], (job.last_duration_ms or 0) / 1000)
                jobs["runs"].add_metric([job.name], job.runs)
                jobs["failures"].add_metric([job.name], job.failures)
            recent = Investigation.created_at >= datetime.now(UTC) - timedelta(days=1)
            for status, mode, count in session.execute(
                select(Investigation.status, Investigation.mode, func.count())
                .where(recent)
                .group_by(Investigation.status, Investigation.mode)
            ):
                runs.add_metric([status, mode or "none"], count)
            average = session.scalar(
                select(func.avg(Investigation.duration_ms)).where(
                    recent, Investigation.mode == "ai"
                )
            )
        if average is not None:
            seconds.add_metric([], float(average) / 1000)
        yield from (*jobs.values(), runs, seconds)
