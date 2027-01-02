"""Record every background job, so a job that stops working is noticed."""

import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError

from app.core.database import session_scope
from app.models.operations import JobRun

logger = logging.getLogger(__name__)


@contextmanager
def tracked(name: str) -> Iterator[None]:
    started, clock = datetime.now(UTC), time.monotonic()
    error: str | None = None
    try:
        yield
    except Exception as exc:
        # The type only: a message can contain data, and the worker log has the whole traceback.
        error = type(exc).__name__
        raise
    finally:
        try:
            _save(name, started, int((time.monotonic() - clock) * 1000), error)
        except SQLAlchemyError:
            logger.warning("job result not recorded", extra={"job": name})


def _save(name: str, started: datetime, duration_ms: int, error: str | None) -> None:
    now = datetime.now(UTC)
    outcome = {"last_failed_at": now, "last_error": error} if error else {"last_succeeded_at": now}
    values = {"last_started_at": started, "last_duration_ms": duration_ms, **outcome}
    failed = 1 if error else 0
    statement = insert(JobRun).values(name=name, runs=1, failures=failed, **values)
    with session_scope() as session:
        session.execute(
            statement.on_conflict_do_update(
                index_elements=["name"],
                set_={
                    **values,
                    "runs": JobRun.runs + 1,
                    "failures": JobRun.failures + failed,
                },
            )
        )
