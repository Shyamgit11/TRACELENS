"""Connects the detectors in app/ml to stored telemetry and to incidents."""

import logging
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.ml.detectors import Config, Finding, Forest, detect
from app.ml.features import STEP_SECONDS, WINDOW_STEPS, Array, Window, rolling_features
from app.models.identity import Project
from app.models.incident import SEVERITIES, Anomaly, DetectorModel, Incident
from app.models.telemetry import Service
from app.repositories.incidents import IncidentRepository
from app.repositories.telemetry import TelemetryRepository
from app.services.incidents import IncidentService
from app.services.topology import deepest

logger = logging.getLogger(__name__)

GAP = timedelta(minutes=3)  # Keeps the start of a failure out of its own baseline.
ARRIVAL_DELAY = timedelta(seconds=12)  # Clients flush every 10 seconds.
CONTINUES_WITHIN = timedelta(seconds=60)
REFIT_AFTER = timedelta(minutes=10)
QUIET_AFTER = timedelta(minutes=2)


@dataclass
class _Fitted:
    forest: Forest
    model_id: uuid.UUID
    at: datetime


@dataclass
class Outcome:
    changed_projects: set[uuid.UUID] = field(default_factory=set)
    opened: list[Incident] = field(default_factory=list)


# Per worker process. Losing it only costs one refit.
_fitted: dict[uuid.UUID, _Fitted] = {}


class DetectionService:
    def __init__(self, session: Session, settings: Settings):
        self.session, self.settings = session, settings
        self.telemetry = TelemetryRepository(session)
        self.repo = IncidentRepository(session)
        self.incidents = IncidentService(session)
        self.config = Config(
            z_threshold=settings.z_threshold,
            min_samples=settings.min_baseline_minutes * 60 // STEP_SECONDS,
        )

    def run(self, now: datetime | None = None) -> Outcome:
        now = now or datetime.now(UTC)
        outcome = Outcome()
        for project_id in self.session.scalars(select(Project.id)):
            self._project(project_id, now, outcome)
        for incident in self.incidents.note_recovery(now - QUIET_AFTER):
            outcome.changed_projects.add(incident.project_id)
        return outcome

    def _project(self, project_id: uuid.UUID, now: datetime, outcome: Outcome) -> None:
        services = self.telemetry.services(project_id)
        if not services:
            return
        end = datetime.fromtimestamp(
            (now - ARRIVAL_DELAY).timestamp() // STEP_SECONDS * STEP_SECONDS, UTC
        )
        start = end - timedelta(minutes=self.settings.baseline_minutes)
        steps = int((end - start).total_seconds() // STEP_SECONDS)
        windows: dict[uuid.UUID, list[Window]] = defaultdict(list)
        for r in self.telemetry.aggregate(
            project_id, start, end, step=STEP_SECONDS, by_service=True
        ):
            windows[r.service_id].append(
                Window(r.bucket, r.requests, r.errors, r.histogram, r.cpu, r.memory)
            )

        ids = [s.id for s in services]
        past = defaultdict(list)
        for a in self.repo.active_anomalies(ids, start):
            past[a.service_id].append(a)
        confirmed: list[Anomaly] = []
        for service in services:
            rows = windows.get(service.id)
            if not rows or rows[-1].ts < end - timedelta(seconds=30):
                continue  # Silence is reported as "down" by heartbeats, not as an anomaly.
            features = rolling_features(rows, start, steps)
            history = self._history(features, past[service.id], start, end)
            fitted = self._forest(service, history, start, end, now)
            findings = detect(
                history,
                features[-1],
                fitted.forest if fitted else None,
                self.config,
                features[-int(GAP.total_seconds() // STEP_SECONDS) :],
            )
            for finding in findings:
                anomaly = self._record(service, finding, past[service.id], end, fitted)
                outcome.changed_projects.add(project_id)
                if anomaly.hits >= self.settings.hits_to_open_incident:
                    confirmed.append(anomaly)
        self.session.flush()
        self._link(confirmed, end, outcome)

    def _history(
        self, features: Array, anomalies: list[Anomaly], start: datetime, end: datetime
    ) -> Array:
        """Leave out recent windows and past failures: neither describes normal behaviour."""
        keep = np.ones(len(features), dtype=bool)
        keep[-int(GAP.total_seconds() // STEP_SECONDS) :] = False
        for a in anomalies:
            if a.hits < self.settings.hits_to_open_incident:
                continue
            first = int((a.detected_at - start).total_seconds() // STEP_SECONDS) - WINDOW_STEPS
            last = int((a.last_seen_at - start).total_seconds() // STEP_SECONDS) + 2 * WINDOW_STEPS
            keep[max(first, 0) : max(last, 0)] = False
        return features[keep]

    def _forest(
        self, service: Service, history: Array, start: datetime, end: datetime, now: datetime
    ) -> _Fitted | None:
        current = _fitted.get(service.id)
        if current and now - current.at < REFIT_AFTER:
            return current
        forest = Forest.fit(history, self.config)
        if forest is None:
            return None
        record = DetectorModel(
            service_id=service.id,
            trained_at=now,
            trained_from=start,
            trained_to=end - GAP,
            samples=len(forest.training_scores),
            score_threshold=forest.threshold,
            parameters={**forest.parameters, "z_threshold": self.config.z_threshold},
        )
        self.repo.add_model(record)
        _fitted[service.id] = _Fitted(forest, record.id, now)
        return _fitted[service.id]

    def _record(
        self,
        service: Service,
        finding: Finding,
        known: list[Anomaly],
        end: datetime,
        fitted: _Fitted | None,
    ) -> Anomaly:
        """Extend the running anomaly for this metric, or start a new one."""
        for a in known:
            if a.metric == finding.metric and a.last_seen_at >= end - CONTINUES_WITHIN:
                if a.last_seen_at < end:
                    a.hits += 1
                    a.last_seen_at = end
                if finding.score > a.score:
                    a.observed, a.score = finding.observed, finding.score
                    a.forest_rank = finding.forest_rank
                if SEVERITIES.index(finding.severity) > SEVERITIES.index(a.severity):
                    a.severity = finding.severity
                return a
        anomaly = Anomaly(
            project_id=service.project_id,
            service=service,
            metric=finding.metric,
            method=finding.method,
            severity=finding.severity,
            observed=finding.observed,
            baseline_median=finding.median,
            baseline_spread=finding.spread,
            score=finding.score,
            forest_rank=finding.forest_rank,
            detected_at=end,
            last_seen_at=end,
            hits=1,
            is_simulated=service.is_simulated,
            model_id=fitted.model_id if fitted else None,
        )
        self.session.add(anomaly)
        known.append(anomaly)
        return anomaly

    def _link(self, confirmed: list[Anomaly], end: datetime, outcome: Outcome) -> None:
        new = self.repo.unlinked([a.id for a in confirmed]) if confirmed else set()
        self._touch([a for a in confirmed if a.id not in new], end)
        pending = [a for a in confirmed if a.id in new]
        by_environment = defaultdict(list)
        for a in pending:
            by_environment[a.service.environment].append(a)
        since = end - timedelta(minutes=self.settings.incident_merge_minutes)
        for group in by_environment.values():
            links = self.telemetry.links(group[0].project_id)
            roots = deepest({a.service_id for a in group}, links)
            # Name the incident after the deepest affected service and its worst signal.
            primary = max(
                (a for a in group if a.service_id in roots),
                key=lambda a: (SEVERITIES.index(a.severity), a.metric == "error_rate", a.score),
            )
            incident, opened = self.incidents.attach_or_open(group, primary, since)
            if opened:
                outcome.opened.append(incident)
                logger.info("incident opened", extra={"incident": incident.number})

    def _touch(self, anomalies: list[Anomaly], end: datetime) -> None:
        for incident in self.repo.incidents_of([a.id for a in anomalies]):
            incident.last_activity_at = max(incident.last_activity_at, end)
