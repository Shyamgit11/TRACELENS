import uuid
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
from app.core.config import Settings
from app.ml.detectors import Baseline, Config, Forest, detect
from app.ml.features import Window, rolling_features
from app.models.incident import Anomaly, Incident, IncidentEvent
from app.models.telemetry import MetricWindow, Service, ServiceLink
from app.services import detection
from app.services.detection import DetectionService
from app.utils.histogram import BOUNDS, BUCKETS
from sqlalchemy import select

rng = np.random.default_rng(3)
#           p95   rate  errors  cpu  memory
NORMAL = np.array([80.0, 12.0, 0.004, 10.0, 40.0])


def history(rows=400):
    noise = np.array([6.0, 0.8, 0.003, 1.5, 0.4])
    return np.abs(rng.normal(NORMAL, noise, (rows, 5)))


def change(**values):
    names = ("p95", "rate", "errors", "cpu", "memory")
    out = NORMAL.copy()
    for name, value in values.items():
        out[names.index(name)] = value
    return out


@pytest.mark.parametrize(
    ("current", "metric"),
    [
        (change(p95=600), "latency_p95"),
        (change(rate=45), "request_rate"),
        (change(rate=1), "request_rate"),
        (change(errors=0.3), "error_rate"),
        (change(cpu=85), "cpu"),
        (change(memory=92), "memory"),
    ],
)
def test_each_metric_is_detected(current, metric):
    found = detect(history(), current, None)
    assert [f.metric for f in found] == [metric]
    assert found[0].score >= 6 and found[0].median is not None


def test_normal_windows_stay_quiet():
    past = history()
    forest = Forest.fit(past, Config())
    assert not [f for row in history(200) for f in detect(past, row, forest)]


def test_improvements_are_not_anomalies():
    assert detect(history(), change(p95=5, errors=0, cpu=1, memory=5), None) == []


def test_small_changes_on_a_steady_service_do_not_alert():
    steady = np.tile(NORMAL, (300, 1))  # Zero spread: any change has an infinite plain z-score.
    assert detect(steady, change(p95=95, cpu=14), None) == []


def test_past_outliers_barely_move_the_baseline():
    past = history()
    past[:40, 0] = 5000
    assert Baseline.fit(past).median[0] == pytest.approx(80, abs=5)


def test_forest_catches_what_the_z_score_threshold_misses():
    past = history()
    current = change(p95=113, cpu=20, memory=43)
    assert detect(past, current, None) == []
    found = detect(past, current, Forest.fit(past, Config()))
    assert found and {f.method for f in found} == {"isolation_forest"}


def test_short_history_uses_fixed_thresholds():
    found = detect(history(20), change(errors=0.5), None)
    assert [(f.metric, f.method) for f in found] == [("error_rate", "fixed_threshold")]
    assert detect(history(20), change(p95=600), None) == []


def test_unknown_values_are_not_judged():
    current = change(p95=600)
    current[0] = np.nan
    assert detect(history(), current, None) == []


def test_rolling_features_need_enough_requests():
    start = datetime(2026, 1, 1, tzinfo=UTC)
    windows = [
        Window(start + timedelta(seconds=10 * i), 2, 2, [2] + [0] * (BUCKETS - 1), 5, 5)
        for i in range(6)
    ]
    row = rolling_features(windows, start, 6)[-1]
    assert np.isnan(row[0]) and np.isnan(row[2])  # 12 requests are too few for a rate.
    assert row[1] == pytest.approx(0.2) and row[3] == 5


# --- With the database ---


class World:
    """Writes telemetry for a caller and its dependency, then steps the detector through time."""

    def __init__(self, session, project_id):
        self.session, self.project_id = session, uuid.UUID(project_id)
        self.now = datetime.now(UTC).replace(microsecond=0)
        self.now -= timedelta(seconds=self.now.second % 10)
        self.services = {
            n: Service(id=uuid.uuid4(), project_id=self.project_id, name=n, environment="test")
            for n in ("orders", "payments")
        }
        session.add_all(self.services.values())
        session.flush()
        session.add(
            ServiceLink(
                project_id=self.project_id,
                caller_id=self.services["orders"].id,
                callee_id=self.services["payments"].id,
            )
        )
        self.settings = Settings()

    def write(self, start, minutes, latency=80.0, errors=0.0, only=None):
        for step in range(int(minutes * 6)):
            for name, service in self.services.items():
                bad = only is None or name in only
                values = rng.lognormal(np.log(latency if bad else 80), 0.25, 60)
                counts = np.bincount(np.searchsorted(BOUNDS, values), minlength=BUCKETS)
                self.session.add(
                    MetricWindow(
                        ts=start + timedelta(seconds=10 * step),
                        project_id=self.project_id,
                        service_id=service.id,
                        endpoint="POST /x",
                        request_count=60,
                        error_count=int(60 * errors) if bad else 0,
                        latency_sum_ms=float(values.sum()),
                        latency_histogram=counts.tolist(),
                    )
                )
        self.session.commit()

    def run(self, times=1, every=15):
        opened = []
        for _ in range(times):
            opened += DetectionService(self.session, self.settings).run(self.now).opened
            self.session.commit()
            self.now += timedelta(seconds=every)
        return opened


@pytest.fixture
def world(session, account):
    detection._fitted.clear()
    return World(session, account.project_id)


def test_a_failure_opens_exactly_one_incident(world, session):
    t0 = world.now - timedelta(minutes=40)
    world.write(t0, 35)
    world.write(t0 + timedelta(minutes=35), 5, latency=900, errors=0.4)
    world.now = t0 + timedelta(minutes=36, seconds=30)
    opened = world.run(10)
    assert len(opened) == 1
    incidents = session.scalars(select(Incident)).all()
    assert len(incidents) == 1 and incidents[0].number == 1
    # Both services fail, and orders depends on payments, so payments is named.
    assert incidents[0].service_id == world.services["payments"].id
    assert incidents[0].severity == "critical"


def test_normal_traffic_opens_nothing(world, session):
    t0 = world.now - timedelta(minutes=40)
    world.write(t0, 40)
    world.now = t0 + timedelta(minutes=30)
    assert world.run(30) == []


def test_one_short_spike_is_recorded_without_an_incident(world, session):
    t0 = world.now - timedelta(minutes=40)
    world.write(t0, 38)
    world.write(t0 + timedelta(minutes=30), 1 / 6, latency=3000)
    world.settings.hits_to_open_incident = 6
    world.now = t0 + timedelta(minutes=30, seconds=25)
    assert world.run(12) == []
    assert session.scalars(select(Anomaly)).all()


def test_recovery_is_noted_once(world, session):
    t0 = world.now - timedelta(minutes=45)
    world.write(t0, 30)
    world.write(t0 + timedelta(minutes=30), 3, errors=0.5, only=["payments"])
    world.write(t0 + timedelta(minutes=33), 10)
    world.now = t0 + timedelta(minutes=31, seconds=30)
    assert len(world.run(40)) == 1
    kinds = [e.kind for e in session.scalars(select(IncidentEvent))]
    assert kinds.count("recovered") == 1


def test_a_failure_is_left_out_of_its_own_baseline(world, session):
    t0 = world.now - timedelta(minutes=60)
    world.write(t0, 25)
    world.write(t0 + timedelta(minutes=25), 30, latency=900, only=["payments"])
    world.now = t0 + timedelta(minutes=26)
    world.run(110)
    anomaly = session.scalars(select(Anomaly).where(Anomaly.metric == "latency_p95")).all()
    assert len(anomaly) == 1  # Still running after 27 minutes: it was never accepted as normal.
    assert anomaly[0].hits > 100
