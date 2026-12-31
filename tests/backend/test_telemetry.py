import uuid
from datetime import UTC, datetime, timedelta

import pytest
from app.models.telemetry import LogEntry
from app.repositories.telemetry import TelemetryRepository
from app.utils.histogram import BUCKETS
from sqlalchemy import func, select, text

from tests.backend.conftest import iso, log


def metric(ago=60.0, count=10, errors=0, bucket=3, **extra):
    histogram = [0] * BUCKETS
    histogram[bucket] = count
    return {
        "ts": iso(ago),
        "endpoint": "POST /charges",
        "request_count": count,
        "error_count": errors,
        "latency_sum_ms": count * 40,
        "latency_histogram": histogram,
        **extra,
    }


def test_logs_are_stored_redacted_and_grouped(account):
    items = [log(f"Order {n} failed for asha@example.com password=abc{n}", ago=n) for n in range(5)]
    items.append(log("Something else", "INFO"))
    assert account.ingest("logs", {"items": items}).json() == {
        "accepted": 6,
        "rejected": [],
        "duplicate": False,
    }
    page = account("GET", "logs?level=ERROR").json()
    assert len(page["items"]) == 5
    assert "asha@" not in str(page) and "abc" not in str(page)
    groups = account("GET", "log-groups").json()
    assert [(g["count"], g["count_in_range"]) for g in groups] == [(5, 5)]
    detail = account("GET", f"logs?group_id={groups[0]['id']}").json()
    assert len(detail["items"]) == 5


def test_a_retried_batch_is_not_counted_twice(account):
    body = {"batch_id": str(uuid.uuid4()), "items": [log("Boom")]}
    assert account.ingest("logs", body).json()["accepted"] == 1
    assert account.ingest("logs", body).json() == {"accepted": 0, "rejected": [], "duplicate": True}
    assert account("GET", "log-groups").json()[0]["count"] == 1


def test_bad_items_are_reported_and_good_ones_kept(account):
    items = [
        log("fine"),
        {"level": "ERROR"},
        log("x", level="LOUD"),
        log("late", ago=40 * 86400),
        log("early", ago=-3600),
        log("no zone") | {"ts": "2026-01-01T00:00:00"},
    ]
    out = account.ingest("logs", {"items": items}).json()
    assert out["accepted"] == 1
    assert [r["index"] for r in out["rejected"]] == [1, 2, 3, 4, 5]


@pytest.mark.parametrize(
    "change",
    [
        {"error_count": 11},
        {"latency_histogram": [1] * BUCKETS},
        {"latency_histogram": [1, 2]},
        {"request_count": -1},
        {"cpu_pct": 140},
        {"endpoint": None},
    ],
)
def test_inconsistent_metrics_are_rejected(account, change):
    out = account.ingest("metrics", {"items": [metric() | change]}).json()
    assert out["accepted"] == 0 and len(out["rejected"]) == 1


def test_batch_limits(account):
    assert account.ingest("logs", {"items": [log("x")] * 1001}).status_code == 413
    assert account.ingest("logs", {"items": [log("x" * 7000)] * 400}).status_code == 413


def test_hostile_text_is_stored_as_text(account):
    evil = "'; DROP TABLE users; -- <script>alert(1)</script> \x00 %s"
    account.ingest("logs", {"items": [log(evil)], "service": "a'; DELETE"})
    got = account("GET", "logs").json()["items"][0]
    assert got["message"] == evil.replace("\x00", "")
    for q in ("' OR 1=1 --", "a & | !", ":*", "((", "%"):
        assert account("GET", "logs", params={"q": q}).status_code == 200


def test_search_filters_and_pages(account):
    account.ingest(
        "logs", {"items": [log(f"Payment gateway timeout {n}", ago=n) for n in range(7)]}
    )
    account.ingest("logs", {"items": [log("Cache warmed", "INFO")], "service": "orders"})
    assert len(account("GET", "logs?q=gateway timeo").json()["items"]) == 7
    assert account("GET", "logs?q=gateway missing").json()["items"] == []
    assert (
        len(account("GET", f"logs?service_id={account.service_id('orders')}").json()["items"]) == 1
    )

    seen, cursor = [], None
    while True:
        page = account(
            "GET", "logs", params={"limit": 3, "cursor": cursor} if cursor else {"limit": 3}
        ).json()
        seen += [i["id"] for i in page["items"]]
        # New logs arriving between pages must not shift the results.
        account.ingest("logs", {"items": [log("new", ago=0)]})
        if not (cursor := page["next_cursor"]):
            break
    assert len(seen) == len(set(seen)) == 8
    assert account("GET", "logs?cursor=rubbish").status_code == 400


def test_overview_compares_with_the_previous_period(account):
    account.ingest("metrics", {"items": [metric(60, 100, 5), metric(45 * 60, 50, 0)]})
    data = account("GET", "metrics/overview").json()
    assert data["current"]["requests"] == 100 and data["current"]["error_rate"] == 0.05
    assert data["current"]["avg_ms"] == 40
    assert data["previous"]["requests"] == 50
    assert data["health"] == "unknown"  # Metrics alone do not prove that a service is up.


def test_series_shows_gaps_as_gaps(account):
    account.ingest("metrics", {"items": [metric(300, 30), metric(120, 60, 6)]})
    series = account("GET", "metrics/series").json()
    full = [p for p in series["points"] if p["requests"]]
    assert [p["requests"] for p in full] == [30, 60]
    empty = [p for p in series["points"] if not p["requests"]]
    assert empty and all(p["p95_ms"] is None and p["error_rate"] is None for p in empty)


def test_health_availability_and_topology(account, session):
    account.ingest("heartbeats", {"service": "orders", "depends_on": ["payments"]})
    account.ingest("heartbeats", {"service": "payments", "status": "unhealthy"})
    topology = account("GET", "services/topology").json()
    assert {s["name"]: s["status"] for s in topology["services"]} == {
        "orders": "healthy",
        "payments": "down",
    }
    assert topology["links"] == [{"caller": "orders", "callee": "payments"}]
    # Silence means down.
    session.execute(text("UPDATE services SET last_heartbeat_at = now() - interval '5 min'"))
    session.commit()
    assert {s["status"] for s in account("GET", "services").json()} == {"down"}
    account.ingest("heartbeats", {"service": "orders", "depends_on": []})
    assert account("GET", "services/topology").json()["links"] == []


def test_simulated_data_is_marked(account):
    account.ingest("logs", {"items": [log("x")], "simulated": True})
    assert account("GET", "logs").json()["items"][0]["is_simulated"] is True
    assert account("GET", "metrics/overview").json()["has_simulated_data"] is True


@pytest.mark.parametrize(
    "query", ["from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z", "from=2020-01-01T00:00:00Z"]
)
def test_bad_ranges(account, query):
    assert account("GET", f"logs?{query}").status_code == 400


def test_partitions_route_rows_and_expire(account, session):
    account.ingest("logs", {"items": [log("today")]})
    assert session.scalar(select(func.count()).select_from(LogEntry)) == 1
    today = datetime.now(UTC).date()
    repo = TelemetryRepository(session)
    repo.ensure_partitions(today - timedelta(days=40), today - timedelta(days=39))
    dropped = repo.drop_partitions("log_entries", today - timedelta(days=14))
    assert len(dropped) == 2
    assert session.scalar(select(func.count()).select_from(LogEntry)) == 1
    session.rollback()


def test_system_routes(http):
    assert http.get("/health/live").json() == {"status": "ok"}
    assert http.get("/health/ready").status_code == 200
    assert "tracelens_http_requests_total" in http.get("/metrics").text


def test_errors_share_one_shape_and_carry_the_request_id(http):
    r = http.get("/api/v1/nope", headers={"X-Request-Id": "abc-12345678"})
    assert r.status_code == 404 and r.headers["x-request-id"] == "abc-12345678"
    assert r.json()["error"]["request_id"] == "abc-12345678"
    assert r.headers["x-content-type-options"] == "nosniff"
