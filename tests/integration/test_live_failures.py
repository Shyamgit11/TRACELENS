"""Inject each failure into the running sample shop and check what TraceLens makes of it.

This needs the whole system running (scripts/dev.sh start, or Docker Compose), with at least 15
minutes of normal traffic behind it. It takes about 25 minutes, so it runs only when asked:

    TRACELENS_LIVE=1 pytest tests/integration -s
"""

import os
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("TRACELENS_LIVE"), reason="needs a live system")
ROOT = Path(__file__).parents[2]
API = os.environ.get("TRACELENS_ENDPOINT", "http://localhost:8000")

CASES = [
    # command, service the incident should name, metrics it may name
    (["start", "inventory", "latency"], "inventory", {"latency_p95"}),
    (["start", "payments", "errors"], "payments", {"error_rate"}),
    (["start", "orders", "memory"], "orders", {"memory"}),
    (["start", "payments", "database"], "payments", {"error_rate", "latency_p95"}),
    (["traffic", "--factor", "3"], None, {"request_rate", "cpu", "latency_p95"}),
]


def simulate(*args: str) -> None:
    subprocess.run([sys.executable, ROOT / "examples/shop/simulate.py", *args], check=True)


class Client:
    def __init__(self) -> None:
        self.http = httpx.Client(base_url=f"{API}/api/v1", timeout=20)
        self.login()

    def login(self) -> None:
        body = {"email": "demo@tracelens.dev", "password": os.environ["TRACELENS_DEMO_PASSWORD"]}
        data = self.http.post("/auth/login", json=body).raise_for_status().json()
        self.http.headers["Authorization"] = f"Bearer {data['access_token']}"
        self.base = f"/projects/{data['projects'][0]['id']}"

    def __call__(self, method: str, path: str, **kwargs):
        r = self.http.request(method, f"{self.base}/{path}", **kwargs)
        if r.status_code == 401:
            self.login()
            r = self.http.request(method, f"{self.base}/{path}", **kwargs)
        return r.raise_for_status().json()

    def active(self):
        return self("GET", "incidents?status=open&status=investigating")

    def resolve_all(self) -> None:
        for i in self.active():
            self(
                "PATCH",
                f"incidents/{i['id']}",
                json={"version": i["version"], "status": "resolved"},
            )


def wait(check, seconds: float, what: str):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if result := check():
            return result
        time.sleep(3)
    raise AssertionError(f"timed out waiting for {what}")


@pytest.mark.parametrize(
    ("command", "service", "metrics"),
    CASES,
    ids=lambda v: "-".join(v) if isinstance(v, list) else "",
)
def test_failure(command, service, metrics):
    api = Client()
    simulate("stop")
    api.resolve_all()
    before = {i["id"] for i in api("GET", "incidents")}
    simulate(*command, "--seconds", "240")
    started = time.time()
    try:
        incident = wait(api.active, 210, "an incident")[0]
        print(f"\n{' '.join(command)}: '{incident['title']}' after {time.time() - started:.0f} s")
        assert incident["is_simulated"]
        detail = api("GET", f"incidents/{incident['id']}")
        if service:
            assert incident["service"] == service
        assert metrics & {a["metric"] for a in detail["anomalies"]}

        run = wait(
            lambda: next(
                (
                    r
                    for r in api("GET", f"investigations?incident_id={incident['id']}")
                    if r["status"] == "completed"
                ),
                None,
            ),
            120,
            "the investigation",
        )
        full = api("GET", f"investigations/{run['id']}")
        known = {i["id"] for i in full["evidence"]["items"]}
        if full["mode"] == "evidence_only":
            cited = {c for e in full["result"]["timeline"] for c in e["evidence_ids"]}
            assert cited and cited <= known
            if service:
                assert service in full["result"]["deepest_affected"]
    finally:
        simulate("stop")
    # One failure, one incident, and TraceLens notices when it is over.
    wait(
        lambda: any(
            e["kind"] == "recovered" for e in api("GET", f"incidents/{incident['id']}/events")
        ),
        300,
        "recovery",
    )
    assert len({i["id"] for i in api("GET", "incidents")} - before) == 1
