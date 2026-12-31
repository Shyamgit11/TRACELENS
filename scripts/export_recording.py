"""Save one simulated incident from a running TraceLens as JSON, for the public website.

TRACELENS_DEMO_PASSWORD=... python scripts/export_recording.py <incident number>
"""

import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

import httpx

OUT = Path(__file__).parents[1] / "website/src/data/recording.json"


def main() -> None:
    http = httpx.Client(base_url="http://localhost:8000/api/v1", timeout=30)
    body = {"email": "demo@tracelens.dev", "password": os.environ["TRACELENS_DEMO_PASSWORD"]}
    session = http.post("/auth/login", json=body).raise_for_status().json()
    http.headers["Authorization"] = f"Bearer {session['access_token']}"
    base = f"/projects/{session['projects'][0]['id']}"

    def get(path: str, **params):
        return http.get(f"{base}/{path}", params=params).raise_for_status().json()

    number = int(sys.argv[1])
    found = next(i for i in get("incidents") if i["number"] == number)
    if not found["is_simulated"]:
        raise SystemExit("Only simulated incidents may be published")
    incident = get(f"incidents/{found['id']}")
    detected = datetime.fromisoformat(incident["detected_at"])
    window = {
        "from": (detected - timedelta(minutes=5)).isoformat(),
        "to": (detected + timedelta(minutes=8)).isoformat(),
    }
    series = {}
    for service in get("services"):
        points = get("metrics/series", service_id=service["id"], **window)["points"]
        series[service["name"]] = [
            [round((datetime.fromisoformat(p["ts"]) - detected).total_seconds()),
             round(p["p95_ms"] or 0), round(p["error_rate"] or 0, 3), round(p["rps"] or 0, 1)]
            for p in points
        ]  # fmt: skip
    runs = get("investigations", incident_id=found["id"])
    run = get(f"investigations/{runs[-1]['id']}")

    def seconds(value: str) -> int:
        return round((datetime.fromisoformat(value) - detected).total_seconds())

    out = {
        "simulated": True,
        "columns": ["seconds from detection", "p95 ms", "error rate", "requests/s"],
        "series": series,
        "links": [[x["caller"], x["callee"]] for x in get("services/topology")["links"]],
        "incident": {k: incident[k] for k in ("title", "severity", "affected_services")},
        "anomalies": [
            {"service": a["service"], "metric": a["metric"], "observed": a["observed"],
             "median": a["baseline_median"], "at": seconds(a["detected_at"])}
            for a in incident["anomalies"]
        ],
        "events": [{"at": seconds(e["created_at"]), "kind": e["kind"], "body": e["body"]}
                   for e in get(f"incidents/{found['id']}/events")
                   if e["kind"] in ("opened", "investigation", "recovered")],
        "mode": run["mode"],
        "evidence": [
            {k: v for k, v in i.items() if k != "log_group_id"} for i in run["evidence"]["items"]
        ],
    }  # fmt: skip
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(OUT, f"{OUT.stat().st_size / 1024:.1f} kB")


if __name__ == "__main__":
    main()
