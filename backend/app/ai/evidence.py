"""Collect and rank the telemetry around an incident.

Every item gets an ID that a claim can cite, and carries what the interface needs to open the
original data.
"""

import json
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.ai.memory import MemoryService
from app.models.incident import Anomaly, Incident
from app.models.telemetry import Service
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.services.topology import connected_services
from app.utils.histogram import percentile
from app.utils.redaction import redact

LEAD_IN = timedelta(minutes=2)
DEPLOY_LOOKBACK = timedelta(hours=2)
UNITS = {
    "latency_p95": "ms",
    "request_rate": "requests/s",
    "error_rate": "fraction",
    "cpu": "percent",
    "memory": "percent",
}


class EvidenceBuilder:
    def __init__(self, session: Session):
        self.telemetry = TelemetryRepository(session)
        self.incidents = IncidentRepository(session)
        self.memory = MemoryService(session)

    def build(self, incident: Incident, max_chars: int) -> dict[str, Any]:
        project_id = incident.project_id
        links = self.telemetry.links(project_id)
        by_id = {s.id: s for s in self.telemetry.services(project_id)}
        scope = [by_id[i] for i in connected_services(incident.service_id, links) if i in by_id]
        scope.sort(key=lambda s: (s.id != incident.service_id, s.name))
        anomalies = self.incidents.incident_anomalies(incident.id)

        # The window covers the failure itself. A long incident is described by its first 15
        # minutes, where the cause usually shows.
        start = min([incident.detected_at, *(a.detected_at for a in anomalies)]) - LEAD_IN
        end = min(
            incident.last_activity_at + LEAD_IN, start + timedelta(minutes=17), datetime.now(UTC)
        )
        counts: Counter[str] = Counter()
        items: list[dict[str, Any]] = []

        def add(prefix: str, kind: str, **data: Any) -> None:
            counts[prefix] += 1
            items.append({"id": f"{prefix}{counts[prefix]}", "kind": kind, **data})

        self._metrics(add, scope, anomalies, start, end, project_id)
        self._logs(add, scope, start, end, project_id)
        for deployment, name in self.telemetry.deployments(
            project_id, start - DEPLOY_LOOKBACK, end, 10, [s.id for s in scope]
        ):
            minutes = (incident.detected_at - deployment.deployed_at).total_seconds() / 60
            add(
                "D",
                "deployment",
                service=name,
                version=deployment.version,
                commit=deployment.commit,
                description=deployment.description,
                at=deployment.deployed_at,
                minutes_before_detection=round(minutes, 1),
            )
        in_scope = {s.id for s in scope}
        for link in links:
            if link.caller_id in in_scope and link.callee_id in in_scope:
                add(
                    "S",
                    "dependency",
                    caller=by_id[link.caller_id].name,
                    callee=by_id[link.callee_id].name,
                )
        for case in self.memory.similar(incident, limit=3):
            add(
                "H",
                "history",
                title=case.title,
                occurred_at=case.occurred_at,
                symptoms=case.symptoms,
                confirmed_cause=case.cause,
                resolution=case.resolution,
                shared_services=case.shared_services,
                similarity=case.similarity,
                sample=case.is_sample,
            )

        evidence = redact(
            {
                "incident": {
                    "number": incident.number,
                    "title": incident.title,
                    "severity": incident.severity,
                    "detected_at": incident.detected_at,
                    "service": incident.service.name,
                },
                "window": {"start": start, "end": end},
                "simulated": incident.is_simulated,
                "services": [s.name for s in scope],
                "items": items,
            }
        )
        return _fit(evidence, max_chars)

    def _metrics(
        self,
        add: Any,
        scope: list[Service],
        anomalies: list[Anomaly],
        start: datetime,
        end: datetime,
        project_id: Any,
    ) -> None:
        for a in anomalies:
            add(
                "M",
                "metric",
                service=a.service.name,
                metric=a.metric,
                unit=UNITS[a.metric],
                abnormal=True,
                before=_round(a.baseline_median),
                during=_round(a.observed),
                deviation_score=a.score,
                first_seen=a.detected_at,
                last_seen=a.last_seen_at,
                severity=a.severity,
                method=a.method,
            )
        abnormal = {(a.service_id, a.metric) for a in anomalies}
        ids = [s.id for s in scope]
        span = end - start
        during = {
            r.service_id: r
            for r in self.telemetry.aggregate(
                project_id, start + LEAD_IN, end, service_ids=ids, by_service=True
            )
        }
        before = {
            r.service_id: r
            for r in self.telemetry.aggregate(
                project_id, start - span, start, service_ids=ids, by_service=True
            )
        }
        # Normal metrics matter too: they rule services out.
        for service in scope:
            if service.id not in during:
                continue
            now, then = _values(during[service.id]), _values(before.get(service.id))
            for metric in ("latency_p95", "error_rate"):
                if now[metric] is not None and (service.id, metric) not in abnormal:
                    add(
                        "M",
                        "metric",
                        service=service.name,
                        metric=metric,
                        unit=UNITS[metric],
                        abnormal=False,
                        before=_round(then[metric]),
                        during=_round(now[metric]),
                    )

    def _logs(
        self, add: Any, scope: list[Service], start: datetime, end: datetime, project_id: Any
    ) -> None:
        ids = [s.id for s in scope]
        levels = ["WARNING", "ERROR", "CRITICAL"]
        rows = self.telemetry.log_groups(
            project_id, start, end, limit=12, service_ids=ids, levels=levels
        )
        earlier = {
            g.id: n
            for g, _, n, _ in self.telemetry.log_groups(
                project_id, start - (end - start), start, limit=500, service_ids=ids, levels=levels
            )
        }
        for group, name, count, first in rows:
            sample = self.telemetry.logs(project_id, start, end, limit=1, group_id=group.id)
            entry = sample[0][0] if sample else None
            add(
                "L",
                "log",
                service=name,
                level=group.level,
                template=group.template,
                example=entry.message[:600] if entry else None,
                count=count,
                count_in_previous_period=earlier.get(group.id, 0),
                first_seen=first,
                last_seen=group.last_seen,
                log_group_id=str(group.id),
                attributes=entry.attributes if entry else {},
            )


def _values(row: Any) -> dict[str, float | None]:
    if row is None or not row.requests:
        return {"latency_p95": None, "error_rate": None}
    return {"latency_p95": percentile(row.histogram, 0.95), "error_rate": row.errors / row.requests}


def _round(value: float | None) -> float | None:
    return None if value is None else round(value, 4 if abs(value) < 1 else 1)


def _fit(evidence: dict[str, Any], max_chars: int) -> dict[str, Any]:
    """Drop the least useful items until the evidence fits, and say how many were dropped."""

    def value(item: dict[str, Any]) -> int:
        if item["kind"] == "metric":
            return 5 if item["abnormal"] else 1
        if item["kind"] == "log":
            return 4 if item["level"] in ("ERROR", "CRITICAL") else 2
        return 3

    items = evidence["items"]
    dropped = 0
    while len(json.dumps(evidence, default=str)) > max_chars and len(items) > 1:
        lowest = min(range(len(items)), key=lambda i: (value(items[i]), -i))
        items.pop(lowest)
        dropped += 1
    evidence["items_dropped"] = dropped
    return json.loads(json.dumps(evidence, default=str))
