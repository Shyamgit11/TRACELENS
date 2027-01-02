"""Read models for the dashboard, service health and performance pages."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFound
from app.models.telemetry import Service
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.schemas.query import (
    EndpointOut,
    EventOut,
    Health,
    HeatmapOut,
    HeatmapRow,
    LinkOut,
    OverviewOut,
    Point,
    SeriesOut,
    ServiceOut,
    TopologyOut,
    Totals,
)
from app.services.ingest import HEARTBEAT_SECONDS
from app.utils.histogram import BOUNDS, percentile

STEPS = (10, 30, 60, 300, 900, 1800, 3600, 21600, 86400)
DOWN_AFTER = timedelta(seconds=60)


@dataclass(frozen=True)
class Scope:
    """A validated time range plus the services it covers (None = the whole project)."""

    start: datetime
    end: datetime
    service_ids: list[uuid.UUID] | None = None
    environment: str | None = None


def _rate(errors: int, requests: int) -> float | None:
    return errors / requests if requests else None


def _totals(row: Any | None) -> Totals:
    if row is None or not row.requests:
        return Totals(requests=0, error_rate=None, avg_ms=None, p95_ms=None)
    return Totals(
        requests=row.requests,
        error_rate=_rate(row.errors, row.requests),
        avg_ms=row.latency_sum / row.requests,
        p95_ms=percentile(row.histogram, 0.95),
    )


class MetricsService:
    def __init__(self, session: Session, project_id: uuid.UUID):
        self.project_id = project_id
        self.telemetry = TelemetryRepository(session)
        self.incidents = IncidentRepository(session)

    def resolve(
        self, service_id: uuid.UUID | None, environment: str | None
    ) -> list[uuid.UUID] | None:
        if service_id:
            if self.telemetry.service(self.project_id, service_id) is None:
                raise NotFound("Service not found")
            return [service_id]
        if environment:
            return [s.id for s in self.telemetry.services(self.project_id, environment)]
        return None

    def services(self, scope: Scope) -> list[ServiceOut]:
        services = self.telemetry.services(self.project_id, scope.environment)
        if scope.service_ids is not None:
            services = [s for s in services if s.id in scope.service_ids]
        ids = [s.id for s in services]
        rows = {
            r.service_id: r
            for r in self.telemetry.aggregate(
                self.project_id, scope.start, scope.end, service_ids=ids, by_service=True
            )
        }
        beats = self.telemetry.heartbeats(ids, scope.start, scope.end)
        versions = self.telemetry.latest_versions(self.project_id)
        now = datetime.now(UTC)
        active: dict[uuid.UUID, int] = {}
        hits = get_settings().hits_to_open_incident
        for a in self.incidents.active_anomalies(ids, now - timedelta(seconds=60)):
            if a.hits >= hits:
                active[a.service_id] = active.get(a.service_id, 0) + 1
        out = []
        for s in services:
            row, totals = rows.get(s.id), _totals(rows.get(s.id))
            out.append(
                ServiceOut(
                    id=s.id,
                    name=s.name,
                    environment=s.environment,
                    is_simulated=s.is_simulated,
                    status=self._status(s, active.get(s.id, 0), now),
                    last_heartbeat_at=s.last_heartbeat_at,
                    availability_pct=self._availability(beats.get(s.id), scope, now),
                    requests=totals.requests,
                    error_rate=totals.error_rate,
                    p95_ms=totals.p95_ms,
                    cpu_pct=row.cpu if row else None,
                    memory_pct=row.memory if row else None,
                    last_deployment=versions.get(s.id),
                    active_anomalies=active.get(s.id, 0),
                )
            )
        return out

    @staticmethod
    def _status(service: Service, anomalies: int, now: datetime) -> Health:
        if service.last_heartbeat_at is None:
            return "unknown"
        if now - service.last_heartbeat_at > DOWN_AFTER or service.last_status == "unhealthy":
            return "down"
        return "degraded" if anomalies else "healthy"

    @staticmethod
    def _availability(
        beats: tuple[int, datetime] | None, scope: Scope, now: datetime
    ) -> float | None:
        """Healthy heartbeat slots divided by the slots since the service was first seen."""
        if beats is None:
            return None
        healthy, first = beats
        start = max(scope.start, first)
        end = min(scope.end, now - timedelta(seconds=HEARTBEAT_SECONDS))
        expected = int((end - start).total_seconds() // HEARTBEAT_SECONDS)
        return min(100.0, 100 * healthy / expected) if expected > 0 else None

    def topology(self, scope: Scope) -> TopologyOut:
        services = self.services(scope)
        names = {s.id: s.name for s in services}
        links = [
            LinkOut(caller=names[x.caller_id], callee=names[x.callee_id])
            for x in self.telemetry.links(self.project_id)
            if x.caller_id in names and x.callee_id in names
        ]
        return TopologyOut(services=services, links=links)

    def overview(self, scope: Scope) -> OverviewOut:
        span = scope.end - scope.start

        def total(start: datetime, end: datetime) -> Totals:
            rows = self.telemetry.aggregate(
                self.project_id, start, end, service_ids=scope.service_ids
            )
            return _totals(rows[0] if rows else None)

        services = self.services(scope)
        known = [s.status for s in services if s.status != "unknown"]
        order: list[Health] = ["down", "degraded", "healthy"]
        available = [s.availability_pct for s in services if s.availability_pct is not None]
        return OverviewOut(
            health=next((h for h in order if h in known), "unknown"),
            current=total(scope.start, scope.end),
            previous=total(scope.start - span, scope.start),
            active_incidents=len(
                self.incidents.incidents(
                    self.project_id,
                    statuses=["open", "investigating"],
                    service_ids=scope.service_ids,
                    limit=1000,
                )
            ),
            anomalies=len(
                self.incidents.anomalies(
                    self.project_id,
                    scope.start,
                    scope.end,
                    1000,
                    scope.service_ids,
                    get_settings().hits_to_open_incident,
                )
            ),
            availability_pct=sum(available) / len(available) if available else None,
            has_simulated_data=any(s.is_simulated for s in services),
            generated_at=datetime.now(UTC),
        )

    def series(self, scope: Scope, max_points: int = 120) -> SeriesOut:
        seconds = (scope.end - scope.start).total_seconds()
        step = next((s for s in STEPS if seconds / s <= max_points), STEPS[-1])
        rows = {
            int(r.bucket.timestamp()): r
            for r in self.telemetry.aggregate(
                self.project_id, scope.start, scope.end, service_ids=scope.service_ids, step=step
            )
        }
        points = []
        first = int(scope.start.timestamp() // step * step)
        # Empty steps are kept, so a gap in the data is a gap in the chart. The step still being
        # filled is left out: it would look like a drop.
        last = min(scope.end.timestamp(), datetime.now(UTC).timestamp() - 12)
        for t in range(first, int(last - step) + 1, step):
            r = rows.get(t)
            requests = r.requests if r else 0
            h = r.histogram if r and requests else None
            points.append(
                Point(
                    ts=datetime.fromtimestamp(t, UTC),
                    requests=requests,
                    errors=r.errors if r else 0,
                    rps=requests / step if r else None,
                    error_rate=_rate(r.errors, requests) if r else None,
                    p50_ms=percentile(h, 0.5) if h else None,
                    p95_ms=percentile(h, 0.95) if h else None,
                    p99_ms=percentile(h, 0.99) if h else None,
                    cpu_pct=r.cpu if r else None,
                    memory_pct=r.memory if r else None,
                )
            )
        return SeriesOut(step_seconds=step, points=points)

    def heatmap(self, scope: Scope, max_points: int = 90) -> HeatmapOut:
        seconds = (scope.end - scope.start).total_seconds()
        step = next((s for s in STEPS if seconds / s <= max_points), STEPS[-1])
        rows = self.telemetry.aggregate(
            self.project_id, scope.start, scope.end, service_ids=scope.service_ids, step=step
        )
        return HeatmapOut(
            step_seconds=step,
            bounds_ms=list(BOUNDS),
            rows=[HeatmapRow(ts=r.bucket, counts=r.histogram) for r in rows if r.requests],
        )

    def endpoints(self, scope: Scope) -> list[EndpointOut]:
        names = {s.id: s.name for s in self.telemetry.services(self.project_id)}
        span = scope.end - scope.start

        def load(start: datetime, end: datetime) -> dict[tuple[uuid.UUID, str], Any]:
            return {
                (r.service_id, r.endpoint): r
                for r in self.telemetry.aggregate(
                    self.project_id, start, end, service_ids=scope.service_ids, by_endpoint=True
                )
            }

        now, before = load(scope.start, scope.end), load(scope.start - span, scope.start)
        out = []
        for key, r in now.items():
            if not r.requests:
                continue
            old = before.get(key)
            out.append(
                EndpointOut(
                    service=names[key[0]],
                    endpoint=key[1],
                    requests=r.requests,
                    error_rate=_rate(r.errors, r.requests),
                    p50_ms=percentile(r.histogram, 0.5),
                    p95_ms=percentile(r.histogram, 0.95),
                    p99_ms=percentile(r.histogram, 0.99),
                    previous_p95_ms=percentile(old.histogram, 0.95) if old else None,
                )
            )
        return sorted(out, key=lambda e: -(e.p95_ms or 0))

    def recent_events(self, scope: Scope, limit: int) -> list[EventOut]:
        events = [
            EventOut(
                ts=e.created_at,
                kind=e.kind,
                title=f"#{i.number} {e.body}",
                service=name,
                severity=i.severity,
                incident_id=i.id,
                is_simulated=i.is_simulated,
            )
            for e, i, name in self.incidents.recent_events(
                self.project_id, scope.start, scope.end, limit
            )
        ] + [
            EventOut(
                ts=d.deployed_at, kind="deployment", title=f"Deployed {d.version}", service=name
            )
            for d, name in self.telemetry.deployments(
                self.project_id, scope.start, scope.end, limit
            )
        ]
        return sorted(events, key=lambda e: e.ts, reverse=True)[:limit]
