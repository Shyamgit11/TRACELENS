from celery import Celery
from celery.signals import (
    before_task_publish,
    setup_logging,
    task_postrun,
    task_prerun,
    worker_process_init,
)

from app.core.config import get_settings
from app.core.logging import configure_logging, request_id_var
from app.core.telemetry import instrument_worker

settings = get_settings()
celery_app = Celery("tracelens", broker=settings.redis_url, include=["app.workers.tasks"])
celery_app.conf.update(
    task_ignore_result=True,
    task_acks_late=True,  # A task lost with its worker is delivered again.
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    # Publishing must fail fast when Redis is down. The recovery job sends the task later.
    task_publish_retry=False,
    broker_transport_options={"socket_connect_timeout": 2, "socket_timeout": 10},
    task_time_limit=300,
    timezone="UTC",
    # A slow AI provider must never hold up detection, so each kind has its own queue and worker.
    task_default_queue="detection",
    task_routes={"tracelens.investigate": {"queue": "investigations"}},
    beat_schedule={
        "detect": {
            "task": "tracelens.detect",
            "schedule": settings.detection_interval_seconds,
            # A late run is useless: the next one covers the same data.
            "options": {"expires": settings.detection_interval_seconds},
        },
        "recover": {"task": "tracelens.recover", "schedule": 60, "options": {"expires": 60}},
        "maintenance": {"task": "tracelens.maintenance", "schedule": 3600},
    },
)


@setup_logging.connect
def _logging(**_: object) -> None:
    configure_logging(settings.log_level)


@worker_process_init.connect
def _tracing(**_: object) -> None:
    instrument_worker()


@before_task_publish.connect
def _send_request_id(headers: dict | None = None, **_: object) -> None:
    """The request that caused a task appears in the task's log lines."""
    if headers is not None and (request_id := request_id_var.get()):
        headers["tracelens_request_id"] = request_id


@task_prerun.connect
def _use_request_id(task: object = None, task_id: str = "", **_: object) -> None:
    request = getattr(task, "request", None)
    request_id_var.set(getattr(request, "tracelens_request_id", None) or f"task-{task_id}")


@task_postrun.connect
def _clear_request_id(**_: object) -> None:
    request_id_var.set(None)
