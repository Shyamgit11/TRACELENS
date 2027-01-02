import time
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from typing import Any

from prometheus_client import Histogram
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

DB_SECONDS = Histogram("tracelens_db_query_seconds", "Database query duration", ["operation"])


@lru_cache
def get_engine() -> Engine:
    timeout = get_settings().database_timeout_seconds * 1000
    engine = create_engine(
        get_settings().database_url,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=20,
        # No query may hold a connection for ever.
        connect_args={"options": f"-c statement_timeout={timeout}", "connect_timeout": 5},
    )
    event.listen(engine, "before_cursor_execute", _started)
    event.listen(engine, "after_cursor_execute", _finished)
    return engine


def _started(_c: Any, _cur: Any, _s: str, _p: Any, context: Any, _many: bool) -> None:
    context.tracelens_started = time.perf_counter()


def _finished(_c: Any, _cur: Any, statement: str, _p: Any, context: Any, _many: bool) -> None:
    kind = statement.lstrip()[:6].upper()
    operation = kind if kind in ("SELECT", "INSERT", "UPDATE", "DELETE") else "OTHER"
    DB_SECONDS.labels(operation).observe(time.perf_counter() - context.tracelens_started)


@lru_cache
def _factory() -> sessionmaker[Session]:
    return sessionmaker(get_engine(), expire_on_commit=False)


def get_session() -> Iterator[Session]:
    """FastAPI dependency. Services commit; anything uncommitted is rolled back."""
    with _factory()() as session:
        yield session


@contextmanager
def session_scope() -> Iterator[Session]:
    """Used by workers and scripts: commit on success, roll back on error."""
    with _factory()() as session:
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
