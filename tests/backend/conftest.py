"""Tests run against a real PostgreSQL and Redis, because partitions, upserts, full-text search
and vector search cannot be checked with a stand-in database."""

import os
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

os.environ["TRACELENS_ENVIRONMENT"] = "test"
os.environ["TRACELENS_DATABASE_URL"] = os.environ.get(
    "TRACELENS_TEST_DATABASE_URL",
    "postgresql+psycopg://tracelens:tracelens@localhost:5432/tracelens_test",
)
os.environ["TRACELENS_REDIS_URL"] = os.environ.get(
    "TRACELENS_TEST_REDIS_URL", "redis://localhost:6379/15"
)
os.environ["TRACELENS_RATE_LIMIT_AUTH_PER_MINUTE"] = "10000"

from app.core.config import Settings

# A developer's own .env must not change what is tested.
Settings.model_config["env_file"] = None

import pytest
from alembic import command
from alembic.config import Config
from app.core.config import get_settings
from app.core.database import get_engine, session_scope
from app.core.redis import get_redis
from app.main import app
from app.models import Base
from app.repositories.telemetry import TelemetryRepository
from app.workers.celery_app import celery_app
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

BACKEND = Path(__file__).parents[2] / "backend"


@pytest.fixture(scope="session", autouse=True)
def database() -> None:
    assert "test" in get_settings().database_url.rsplit("/", 1)[1], "refusing a non-test database"
    with get_engine().begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    command.upgrade(Config(BACKEND / "alembic.ini"), "head")
    today = datetime.now(UTC).date()
    with session_scope() as session:
        TelemetryRepository(session).ensure_partitions(today - timedelta(days=1), today)


@pytest.fixture(autouse=True)
def clean(database: None, monkeypatch: pytest.MonkeyPatch) -> None:
    tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with get_engine().begin() as connection:
        connection.execute(text(f"TRUNCATE {tables} CASCADE"))
    get_redis().flushdb()
    # Tests call the workers' code directly, so nothing waits in a queue.
    monkeypatch.setattr(celery_app, "send_task", lambda *a, **k: None)
    monkeypatch.setattr("celery.app.task.Task.apply_async", lambda *a, **k: None)


@pytest.fixture(scope="session")
def http() -> Iterator[TestClient]:
    with TestClient(app) as client:
        yield client


@pytest.fixture
def session() -> Iterator[Session]:
    with Session(get_engine(), expire_on_commit=False) as s:
        yield s


@dataclass
class Account:
    """A signed-in person with one project."""

    http: TestClient
    token: str
    user_id: str
    email: str
    project_id: str
    key: str = ""

    def __call__(self, method: str, path: str, **kwargs: Any) -> Any:
        """Paths starting with a slash are absolute. Others are inside the project."""
        url = path if path.startswith("/") else f"/api/v1/projects/{self.project_id}/{path}"
        return self.http.request(
            method, url, headers={"Authorization": f"Bearer {self.token}"}, **kwargs
        )

    def ingest(self, path: str, body: dict[str, Any], key: str | None = None) -> Any:
        body = {"batch_id": str(uuid.uuid4()), "service": "payments", **body}
        return self.http.post(
            f"/api/v1/ingest/{path}", json=body, headers={"X-API-Key": key or self.key}
        )

    def service_id(self, name: str = "payments") -> str:
        return next(s["id"] for s in self("GET", "services").json() if s["name"] == name)


@pytest.fixture
def make_account(http: TestClient) -> Callable[..., Account]:
    def make(name: str = "Asha") -> Account:
        email = f"{name.lower()}-{uuid.uuid4().hex[:6]}@example.com"
        body = {"email": email, "name": name, "password": "correct-horse-battery"}
        data = http.post("/api/v1/auth/register", json=body).json()
        http.cookies.clear()
        account = Account(
            http, data["access_token"], data["user"]["id"], email, data["projects"][0]["id"]
        )
        account.key = account("POST", "api-keys", json={"name": "test"}).json()["key"]
        return account

    return make


@pytest.fixture
def account(make_account: Callable[..., Account]) -> Account:
    return make_account()


def iso(seconds_ago: float = 0) -> str:
    return (datetime.now(UTC) - timedelta(seconds=seconds_ago)).isoformat()


def log(message: str, level: str = "ERROR", ago: float = 5, **extra: Any) -> dict[str, Any]:
    return {"ts": iso(ago), "level": level, "message": message, **extra}
