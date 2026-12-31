"""The report shown when no validated AI answer is available.

Everything here is computed from the evidence. It describes order and size, and deliberately
does not name a cause.
"""

from typing import Any

LABELS = {
    "latency_p95": "p95 latency",
    "request_rate": "Request rate",
    "error_rate": "Error rate",
    "cpu": "CPU",
    "memory": "Memory",
}


def _amount(value: float | None, metric: str) -> str:
    if value is None:
        return "unknown"
    if metric == "error_rate":
        return f"{value * 100:.1f}%"
    if metric == "latency_p95":
        return f"{value:.0f} ms"
    return f"{value:.1f}/s" if metric == "request_rate" else f"{value:.0f}%"


def evidence_report(evidence: dict[str, Any]) -> dict[str, Any]:
    items = evidence["items"]
    abnormal = [i for i in items if i["kind"] == "metric" and i["abnormal"]]
    logs = [i for i in items if i["kind"] == "log"]
    links = [i for i in items if i["kind"] == "dependency"]
    timeline = (
        [
            {
                "at": i["first_seen"],
                "evidence_ids": [i["id"]],
                "text": f"{LABELS[i['metric']]} on {i['service']} left its normal range: "
                f"{_amount(i['before'], i['metric'])} to {_amount(i['during'], i['metric'])}",
            }
            for i in abnormal
        ]
        + [
            {
                "at": i["first_seen"],
                "evidence_ids": [i["id"]],
                "text": f"{i['service']} logged {i['count']} × {i['level']}: {i['template']}",
            }
            for i in logs
            if i["level"] in ("ERROR", "CRITICAL")
        ]
        + [
            {
                "at": i["at"],
                "evidence_ids": [i["id"]],
                "text": f"{i['service']} deployed version {i['version']}",
            }
            for i in items
            if i["kind"] == "deployment"
        ]
    )
    affected = {i["service"] for i in abnormal}
    # Affected services that do not call another affected service are good places to look first.
    callers = {i["caller"] for i in links if i["caller"] in affected and i["callee"] in affected}
    return {
        "timeline": sorted(timeline, key=lambda e: e["at"]),
        "affected_services": sorted(affected),
        "deepest_affected": sorted(affected - callers),
        "normal_services": sorted(set(evidence["services"]) - affected),
        "new_errors": [
            i["id"]
            for i in logs
            if i["level"] in ("ERROR", "CRITICAL") and not i["count_in_previous_period"]
        ],
        "similar_cases": [i["id"] for i in items if i["kind"] == "history"],
    }
