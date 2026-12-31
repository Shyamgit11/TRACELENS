from celery import Celery
from celery.signals import setup_logging, worker_process_init

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.telemetry import instrument_worker

settings = get_settings()
celery_app = Celery("tracelens", broker=settings.redis_url, include=["app.workers.tasks"])
celery_app.conf.update(
    task_ignore_result=True,
    task_acks_late=True,  # A task lost with its worker is delivered again.
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    task_time_limit=300,
    timezone="UTC",
    beat_schedule={
        "detect": {
            "task": "tracelens.detect",
            "schedule": settings.detection_interval_seconds,
            # A late run is useless: the next one covers the same data.
            "options": {"expires": settings.detection_interval_seconds},
        },
        "maintenance": {"task": "tracelens.maintenance", "schedule": 3600},
    },
)


@setup_logging.connect
def _logging(**_: object) -> None:
    configure_logging(settings.log_level)


@worker_process_init.connect
def _tracing(**_: object) -> None:
    instrument_worker()
