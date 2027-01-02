"""What happens when parts of TraceLens fail, and who may see or change access."""

import time
import uuid
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
import redis
from alembic import command
from alembic.config import Config as AlembicConfig
from app.api.v1 import live
from app.core.config import Settings, get_settings
from app.core.database import get_engine
from app.ml.detectors import Config, detect
from app.models.incident import Anomaly, Incident, Investigation
from app.models.operations import JobRun
from app.models.telemetry import LogEntry
from app.services.incidents import pattern_of
from app.services.investigations import InvestigationService
from app.workers import tasks
from app.workers.tracking import tracked
from sqlalchemy import func, select, text
from starlette.websockets import WebSocketDisconnect

from tests.backend.conftest import BACKEND, log

PASSWORD = "correct-horse-battery"


@pytest.fixture
def no_redis(monkeypatch):
    """Redis refuses every connection, as it does after a crash."""
    dead = redis.Redis(host="127.0.0.1", port=1, socket_connect_timeout=0.2)
    for module in (
        "app.core.redis",
        "app.middleware.rate_limit",
        "app.services.operations",
        "app.api.v1.live",
        "app.workers.tasks",
    ):
        monkeypatch.setattr(f"{module}.get_redis", lambda: dead)


def new_incident(account, title="Payments fail"):
    account.ingest("logs", {"items": [log("Connection refused")]})
    body = {"title": title, "severity": "high", "service_id": account.service_id()}
    return account("POST", "incidents", json=body).json()


# --- Redis is down ---


def test_telemetry_is_stored_while_redis_is_down(account, session, no_redis):
    r = account.ingest("logs", {"items": [log("Connection refused")]})
    assert r.status_code == 202 and r.json()["accepted"] == 1
    assert session.scalar(select(func.count()).select_from(LogEntry)) == 1
    assert account("GET", "logs").json()["items"][0]["message"] == "Connection refused"


def test_live_updates_say_they_are_unavailable(account, no_redis):
    r = account("POST", "live-ticket")
    assert r.status_code == 503 and r.json()["error"]["code"] == "unavailable"
    assert account("GET", "pipeline").json()["live_updates"] is False


def test_an_investigation_survives_a_lost_queue(account, session, monkeypatch):
    incident = new_incident(account)

    def refuse(*_, **__):
        raise redis.ConnectionError

    monkeypatch.setattr("celery.app.task.Task.apply_async", refuse)
    r = account("POST", f"incidents/{incident['id']}/investigations")
    assert r.status_code == 202 and r.json()["status"] == "queued"

    service = InvestigationService(session, Settings())
    assert service.recover() == []  # Too early to call it lost.
    later = datetime.now(UTC) + timedelta(minutes=5)
    run_id = uuid.UUID(r.json()["id"])
    assert service.recover(later) == [run_id]
    service.run(run_id)
    done = account("GET", f"investigations/{run_id}").json()
    assert done["status"] == "completed" and done["redeliveries"] == 1


# --- A worker dies ---


def test_a_run_whose_worker_died_is_sent_again_and_finally_given_up(account, session):
    incident = new_incident(account)
    account("POST", f"incidents/{incident['id']}/investigations")
    run = session.scalars(select(Investigation)).one()
    run.status, run.started_at = "running", datetime.now(UTC)
    session.commit()
    service = InvestigationService(session, Settings())

    service.run(run.id)  # A second delivery while the first worker is alive.
    session.refresh(run)
    assert run.status == "running"

    later = datetime.now(UTC) + timedelta(minutes=10)
    for _ in range(3):
        assert service.recover(later) == [run.id]
    assert service.recover(later) == []
    session.refresh(run)
    assert run.status == "failed" and "No worker" in run.fallback_reason
    # A person can start again.
    assert account("POST", f"incidents/{incident['id']}/investigations").status_code == 202


def test_an_incident_without_any_investigation_gets_one(account, session):
    new_incident(account)
    incident = session.scalars(select(Incident)).one()
    incident.source = "detector"
    session.commit()
    service = InvestigationService(session, Settings())
    later = datetime.now(UTC) + timedelta(minutes=5)
    assert len(service.recover(later)) == 1
    assert session.scalar(select(func.count()).select_from(Investigation)) == 1


def test_job_results_are_recorded(account, session):
    with tracked("detect"):
        pass
    with pytest.raises(ValueError, match="secret"), tracked("detect"):
        raise ValueError("secret detail")
    job = session.get(JobRun, "detect")
    assert (job.runs, job.failures) == (2, 1)
    assert job.last_error == "ValueError"  # Not the message, which could hold data.
    assert job.last_succeeded_at is not None

    body = account.http.get("/metrics").text
    assert 'tracelens_job_failures{job="detect"} 1.0' in body
    assert "tracelens_db_query_seconds_bucket" in body and "tracelens_redis_up 1.0" in body


def test_the_interface_is_told_when_detection_stops(account, session):
    assert account("GET", "pipeline").json()["detection"] == "never_ran"
    with tracked("detect"):
        pass
    assert account("GET", "pipeline").json()["detection"] == "running"
    job = session.get(JobRun, "detect")
    job.last_succeeded_at -= timedelta(minutes=10)
    session.commit()
    assert account("GET", "pipeline").json()["detection"] == "late"


def test_detection_and_ai_use_separate_queues():
    routes = tasks.celery_app.conf.task_routes
    assert routes["tracelens.investigate"]["queue"] == "investigations"
    assert tasks.celery_app.conf.task_default_queue == "detection"


# --- Live connections ---


def connect(account):
    ticket = account("POST", "live-ticket").json()["ticket"]
    return account.http.websocket_connect(f"/api/v1/live?ticket={ticket}")


def test_a_quiet_connection_still_shows_it_is_alive(account, monkeypatch):
    monkeypatch.setattr(live, "PING_SECONDS", 0.05)
    with connect(account) as socket:
        assert [socket.receive_json()["topic"] for _ in range(2)] == ["ready", "ping"]


def test_connections_end_so_membership_is_checked_again(account, monkeypatch):
    monkeypatch.setattr(live, "MAX_AGE_SECONDS", 0.05)
    with connect(account) as socket:
        socket.receive_json()
        with pytest.raises(WebSocketDisconnect):
            socket.receive_json()
    time.sleep(0.05)
    assert live._open[account.project_id] == 0


def test_connections_are_limited(account, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_live_connections", 1)
    with connect(account) as first:
        first.receive_json()
        with pytest.raises(WebSocketDisconnect), connect(account) as second:
            second.receive_json()


# --- Access ---


def test_an_account_is_locked_after_repeated_failures(account):
    def sign_in(password):
        body = {"email": account.email, "password": password}
        return account.http.post("/api/v1/auth/login", json=body)

    assert {sign_in("wrong-password-1").status_code for _ in range(8)} == {401}
    locked = sign_in(PASSWORD)
    assert locked.status_code == 429 and int(locked.headers["retry-after"]) > 0
    account.http.cookies.clear()


def test_sessions_can_be_seen_and_ended(account):
    body = {"email": account.email, "password": PASSWORD}
    agent = {"User-Agent": "Laptop"}
    account.http.post("/api/v1/auth/login", json=body, headers=agent)
    sessions = account("GET", "/api/v1/auth/sessions").json()
    assert len(sessions) == 2
    mine = next(s for s in sessions if s["current"])
    assert mine["user_agent"] == "Laptop"
    assert account("DELETE", f"/api/v1/auth/sessions/{mine['id']}").status_code == 204
    assert account.http.post("/api/v1/auth/refresh").status_code == 401
    assert account("DELETE", f"/api/v1/auth/sessions/{uuid.uuid4()}").status_code == 404
    account.http.cookies.clear()


def test_nobody_can_end_the_session_of_someone_else(make_account):
    a, b = make_account("A"), make_account("B")
    theirs = a("GET", "/api/v1/auth/sessions").json()[0]["id"]
    assert b("DELETE", f"/api/v1/auth/sessions/{theirs}").status_code == 404


def test_an_admin_cannot_take_over_from_the_owner(make_account):
    owner, admin = make_account("Owner"), make_account("Admin")
    owner("POST", "members", json={"email": admin.email, "role": "admin"})
    admin.project_id = owner.project_id
    path = f"members/{owner.user_id}"
    assert admin("PATCH", path, json={"role": "viewer"}).status_code == 403
    assert admin("DELETE", path).status_code == 403
    assert admin("PATCH", f"members/{admin.user_id}", json={"role": "owner"}).status_code == 403
    assert owner("PATCH", f"members/{admin.user_id}", json={"role": "owner"}).status_code == 200
    assert owner("PATCH", path, json={"role": "viewer"}).status_code == 200


def test_changes_to_access_are_audited(make_account):
    owner, other = make_account("Owner"), make_account("Other")
    owner("POST", "members", json={"email": other.email, "role": "viewer"})
    owner("PATCH", f"members/{other.user_id}", json={"role": "engineer"})
    owner("DELETE", f"members/{other.user_id}")
    events = owner("GET", "audit").json()
    assert [e["action"] for e in events] == [
        "member.removed",
        "member.role_changed",
        "member.added",
        "api_key.created",
    ]
    assert events[1]["data"] == {"before": "viewer", "after": "engineer"}
    assert events[0]["actor"]["name"] == "Owner" and events[0]["request_id"]
    assert owner.key not in str(events)


def test_a_rotated_key_overlaps_with_the_new_one(account):
    old = account("GET", "api-keys").json()[0]
    new = account("POST", f"api-keys/{old['id']}/rotate").json()
    assert account.ingest("heartbeats", {}).status_code == 202
    assert account.ingest("heartbeats", {}, key=new["key"]).status_code == 202
    after = {k["id"]: k for k in account("GET", "api-keys").json()}
    left = datetime.fromisoformat(after[old["id"]]["expires_at"]) - datetime.now(UTC)
    assert timedelta(hours=23) < left <= timedelta(hours=24)
    assert after[new["id"]]["expires_at"] is None
    account("DELETE", f"api-keys/{old['id']}")
    assert account("POST", f"api-keys/{old['id']}/rotate").status_code == 400


# --- Detection ---


def steady(rows=400):
    r = np.random.default_rng(5)
    base = np.array([80.0, 20.0, 0.0, 20.0, 40.0])
    return base + r.normal(0, [3, 1, 0, 1, 0.5], (rows, 5))


def test_a_moderate_shift_is_found_only_when_it_lasts():
    history, shifted = steady(), steady(18)
    shifted[:, 4] += 7.0  # Memory: under the z-score limit for a single minute.
    config = Config(use_forest=False)
    assert detect(history, shifted[-1], None, config) == []
    found = detect(history, shifted[-1], None, config, shifted)
    assert [(f.metric, f.method) for f in found] == [("memory", "ewma")]
    brief = steady(18)
    brief[-2:, 4] += 7.0
    assert detect(history, brief[-1], None, config, brief) == []


@pytest.mark.parametrize(
    ("hits", "severity", "seconds_ago", "pattern"),
    [(2, "high", 5, "developing"), (2, "high", 300, "spike")]
    + [(9, "medium", 5, "sustained"), (9, "critical", 5, "severe")],
)
def test_patterns(hits, severity, seconds_ago, pattern):
    now = datetime.now(UTC)
    anomaly = Anomaly(
        hits=hits, severity=severity, last_seen_at=now - timedelta(seconds=seconds_ago)
    )
    assert pattern_of(anomaly, now) == pattern


def test_people_can_judge_detections(account, session):
    account.ingest("heartbeats", {})
    now = datetime.now(UTC)
    anomaly = Anomaly(
        project_id=uuid.UUID(account.project_id),
        service_id=uuid.UUID(account.service_id()),
        metric="latency_p95",
        method="robust_z",
        severity="high",
        observed=900,
        score=12,
        detected_at=now,
        last_seen_at=now,
        hits=9,
    )
    session.add(anomaly)
    session.commit()
    r = account("PUT", f"anomalies/{anomaly.id}/verdict", json={"verdict": "false_alarm"})
    assert r.json()["verdict"] == "false_alarm"
    assert account("GET", "anomalies/quality").json() == [
        {"method": "robust_z", "confirmed": 1, "reviewed": 1, "false_alarms": 1}
    ]


# --- History and schema ---


def test_confirmed_causes_can_be_listed_and_searched(make_account):
    account, other = make_account("A"), make_account("B")
    for title, cause in (
        ("Database connection pool exhausted", "The pool was too small"),
        ("Disk almost full", "Old images were kept"),
    ):
        i = new_incident(account, title)
        account("PATCH", f"incidents/{i['id']}", json={"version": 1, "status": "resolved"})
        account("POST", f"incidents/{i['id']}/memory", json={"cause": cause, "resolution": "x"})
    assert len(account("GET", "memories").json()) == 2
    found = account("GET", "memories?q=database connection pool").json()
    assert found[0]["cause"] == "The pool was too small"
    assert found[0]["similarity"] > found[1]["similarity"]
    assert other("GET", "memories").json() == []


def test_heatmap_counts_requests(account):
    histogram = [0] * 18
    histogram[4] = 10
    ts = (datetime.now(UTC) - timedelta(minutes=5)).isoformat()
    item = {"ts": ts, "endpoint": "GET /", "request_count": 10, "latency_sum_ms": 600}
    account.ingest("metrics", {"items": [{**item, "latency_histogram": histogram}]})
    data = account("GET", "metrics/heatmap").json()
    assert [r["counts"] for r in data["rows"]] == [histogram]
    assert len(data["bounds_ms"]) == 17


def test_the_last_migration_can_be_undone_without_losing_people(account, session):
    config = AlembicConfig(BACKEND / "alembic.ini")
    command.downgrade(config, "0001")
    try:
        with get_engine().connect() as c:
            assert c.scalar(text("SELECT role FROM project_members")) == "admin"
    finally:
        command.upgrade(config, "head")
    with get_engine().connect() as c:
        assert c.scalar(text("SELECT role FROM project_members")) == "owner"
