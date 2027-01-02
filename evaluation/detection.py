"""Measure the detectors on labelled synthetic telemetry.

    python evaluation/detection.py [--trials 60] [--seed 11]

Each trial is one service: two hours of normal history, then 30 minutes with one injected failure,
or none. Failures vary in size and length, and some are deliberately mild. Normal data includes
daily drift, noise and harmless single-window spikes.

These numbers describe SYNTHETIC data. They do not predict results on a real system.
"""

import argparse
import json
import statistics
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
from app.ml.detectors import Config, Forest, detect
from app.ml.features import WINDOW_STEPS, Window, rolling_features
from app.utils.histogram import BOUNDS, BUCKETS

HISTORY, TEST = 720, 180  # 10-second steps
GAP = 18
KINDS = ("latency", "errors", "traffic_up", "traffic_down", "cpu", "memory", "combined_mild")


@dataclass
class Trial:
    kind: str | None
    size: float
    start: int = 0
    length: int = 0


def simulate(trial: Trial, rng: np.random.Generator) -> list[Window]:
    steps, t0 = HISTORY + TEST, datetime(2026, 1, 1, tzinfo=UTC)
    base_ms, base_rps = rng.uniform(20, 200), rng.uniform(4, 40)
    base_error, base_cpu, base_memory = (
        rng.uniform(0, 0.01),
        rng.uniform(5, 35),
        rng.uniform(20, 60),
    )
    phase, windows = rng.uniform(0, 6), []
    for i in range(steps):
        drift = 1 + 0.15 * np.sin(phase + i / 250)
        ms, rps, error = base_ms, base_rps * drift, base_error
        cpu = base_cpu * drift + rng.normal(0, 1.5)
        memory = base_memory + 1.5 * np.sin(i / 90) + rng.normal(0, 0.3)
        if rng.random() < 0.004:  # Harmless: one slow window, such as a garbage collection.
            ms *= rng.uniform(3, 8)
        if trial.kind and trial.start <= i < trial.start + trial.length:
            size = trial.size
            if trial.kind == "latency":
                ms *= 1 + 5 * size
            elif trial.kind == "errors":
                error += 0.35 * size
            elif trial.kind == "traffic_up":
                rps *= 1 + 2.5 * size
            elif trial.kind == "traffic_down":
                rps *= max(0.02, 1 - 0.95 * size)
            elif trial.kind == "cpu":
                cpu += 55 * size
            elif trial.kind == "memory":
                memory += 38 * size * min(1, (i - trial.start) / 12)
            else:
                ms, cpu, memory = ms * (1 + 0.6 * size), cpu + 12 * size, memory + 7 * size
        count = int(rng.poisson(rps * 10))
        values = rng.lognormal(np.log(ms), 0.4, count)
        histogram = np.bincount(np.searchsorted(BOUNDS, values), minlength=BUCKETS)
        windows.append(
            Window(
                t0 + timedelta(seconds=10 * i),
                count,
                int(rng.binomial(count, min(error, 1))),
                histogram.tolist(),
                float(np.clip(cpu, 0, 100)),
                float(np.clip(memory, 0, 100)),
            )
        )
    return windows


def evaluate(
    trial: Trial, windows: list[Window], config: Config, confirm: int
) -> tuple[int | None, int]:
    """Return (steps from the failure to its incident, number of false incidents)."""
    features = rolling_features(windows, windows[0].ts, len(windows))
    forest = Forest.fit(features[: HISTORY - GAP], config) if config.use_forest else None
    hits: dict[str, int] = {}
    delay, false_alarms = None, 0
    for i in range(HISTORY, len(features)):
        history = features[max(0, i - HISTORY) : i - GAP]
        found = {
            f.metric
            for f in detect(history, features[i], forest, config, features[i - GAP + 1 : i + 1])
        }
        hits = {m: hits.get(m, 0) + 1 for m in found}
        if any(n == confirm for n in hits.values()):
            during = trial.kind and trial.start <= i < trial.start + trial.length + 2 * WINDOW_STEPS
            if during:
                delay = i - trial.start if delay is None else delay
            else:
                false_alarms += 1
    return delay, false_alarms


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=60, help="per failure type")
    parser.add_argument("--seed", type=int, default=11)
    args = parser.parse_args()
    rng = np.random.default_rng(args.seed)
    trials = [
        Trial(
            kind,
            float(rng.uniform(0.3, 1.2)),
            int(HISTORY + rng.integers(10, 80)),
            int(rng.integers(12, 60)),
        )
        for kind in KINDS
        for _ in range(args.trials)
    ] + [Trial(None, 0) for _ in range(args.trials * 3)]
    data = [(t, simulate(t, rng)) for t in trials]

    report: dict = {
        "data": "synthetic",
        "seed": args.seed,
        "trials_per_failure_type": args.trials,
        "trials_without_failure": args.trials * 3,
        "monitored_hours": round(len(trials) * TEST / 360, 1),
        "detectors": {},
    }
    for name, config, confirm in (
        ("z-score, confirmed after 20 s", Config(use_forest=False, use_ewma=False), 3),
        ("z-score, confirmed after 70 s", Config(use_forest=False, use_ewma=False), 8),
        ("z-score + Isolation Forest, confirmed after 70 s", Config(use_ewma=False), 8),
        ("z-score + Isolation Forest + EWMA, confirmed after 70 s (in use)", Config(), 8),
    ):
        results = [(t, *evaluate(t, w, config, confirm)) for t, w in data]
        caught = [r for r in results if r[0].kind and r[1] is not None]
        failures = sum(1 for r in results if r[0].kind)
        false = sum(r[2] for r in results)
        report["detectors"][name] = {
            "recall": round(len(caught) / failures, 3),
            "precision": round(len(caught) / (len(caught) + false), 3),
            "false_incidents": false,
            "false_incidents_per_service_day": round(false / report["monitored_hours"] * 24, 2),
            "median_delay_seconds": statistics.median(r[1] for r in caught) * 10,
            "recall_by_type": {
                k: round(sum(1 for r in caught if r[0].kind == k) / args.trials, 3) for k in KINDS
            },
        }
    text = json.dumps(report, indent=2)
    Path(__file__).with_name("detection_results.json").write_text(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
