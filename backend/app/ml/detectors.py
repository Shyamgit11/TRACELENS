"""Three detectors that cover each other's blind spots.

1. Robust z-score: compares one metric with its own median and median absolute deviation.
   It names the metric responsible, and past outliers barely move the baseline.
2. Isolation Forest: looks at all metrics together and catches unusual combinations.
3. EWMA: a weighted average of the last three minutes. It catches a moderate shift that lasts,
   which no single minute makes obvious.

None of them finds every anomaly. See docs/ml-methodology.md for limits and measured results.
"""

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from sklearn.ensemble import IsolationForest

from app.ml.features import METRICS, Array

# Smallest spread assumed per metric, so a very steady service does not alert on noise.
_FLOOR_ABS = np.array([4.0, 0.0, 0.004, 2.0, 1.5])
_FLOOR_REL = np.array([0.08, 0.08, 0.0, 0.0, 0.0])
_NORMAL = 1.4826  # Scales the median absolute deviation to a standard deviation.


@dataclass(frozen=True)
class Config:
    z_threshold: float = 6.0
    # The forest only counts when one metric is at least this unusual by itself.
    forest_min_z: float = 4.0
    forest_quantile: float = 0.999
    min_samples: int = 60
    use_forest: bool = True
    use_ewma: bool = True
    ewma_weight: float = 0.2
    ewma_threshold: float = 4.0


@dataclass(frozen=True)
class Finding:
    metric: str
    method: str
    observed: float
    median: float | None
    spread: float | None
    score: float
    forest_rank: float | None
    severity: str


@dataclass
class Baseline:
    median: Array
    spread: Array
    samples: int

    @classmethod
    def fit(cls, history: Array) -> "Baseline":
        with np.errstate(all="ignore"):
            median = np.array([_nanmedian(c) for c in history.T])
            mad = np.array(
                [_nanmedian(np.abs(c - m)) for c, m in zip(history.T, median, strict=True)]
            )
        floor = np.maximum(_FLOOR_ABS, _FLOOR_REL * np.nan_to_num(median))
        return cls(median, np.maximum(mad * _NORMAL, floor), len(history))

    def z(self, values: Array) -> Array:
        return (values - self.median) / self.spread


def _nanmedian(values: Array) -> float:
    finite = values[np.isfinite(values)]
    return float(np.median(finite)) if len(finite) else float("nan")


@dataclass
class Forest:
    """Isolation Forest over baseline-normalised features."""

    baseline: Baseline
    model: IsolationForest
    training_scores: Array
    threshold: float
    parameters: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def fit(cls, history: Array, config: Config) -> "Forest | None":
        baseline = Baseline.fit(history)
        rows = _clip(baseline.z(history))
        rows = rows[np.isfinite(rows).all(axis=1)]
        if len(rows) < config.min_samples:
            return None
        params = {"n_estimators": 150, "max_samples": min(256, len(rows)), "random_state": 7}
        model = IsolationForest(**params).fit(rows)
        scores = np.sort(-model.score_samples(rows))  # Higher = more isolated.
        return cls(
            baseline, model, scores, float(np.quantile(scores, config.forest_quantile)), params
        )

    def score(self, current: Array) -> tuple[float, bool] | None:
        """Return (rank against training data from 0 to 100, exceeds threshold)."""
        row = _clip(self.baseline.z(current))
        if not np.isfinite(row).all():
            return None
        value = float(-self.model.score_samples(row.reshape(1, -1))[0])
        rank = 100 * np.searchsorted(self.training_scores, value) / len(self.training_scores)
        return float(rank), value > self.threshold


def _clip(z: Array) -> Array:
    return np.clip(z, -30, 30)


def ewma(z: Array, weight: float) -> Array:
    """Exponentially weighted mean per metric, newest row last. NaN when a third is missing."""
    weights = (1 - weight) ** np.arange(len(z) - 1, -1, -1, dtype=float)[:, None]
    known = np.isfinite(z)
    total = (weights * known).sum(axis=0)
    with np.errstate(all="ignore"):
        mean: Array = (weights * np.where(known, z, 0)).sum(axis=0) / total
    mean[known.mean(axis=0) < 2 / 3] = np.nan
    return mean


def _is_material(metric: str, value: float, median: float, scale: float = 1.0) -> bool:
    """Statistically unusual is not enough: the change must also be big enough to matter."""
    if metric == "latency_p95":
        return value > median * (1 + 0.5 * scale) and value - median > 20 * scale
    if metric == "request_rate":
        return value > median * (1 + 0.8 * scale) or value < median * (1 - 0.6 * scale)
    if metric == "error_rate":
        return value - median > 0.02 * scale
    return value - median > (15 if metric == "cpu" else 10) * scale


def severity_of(metric: str, value: float, median: float | None) -> str:
    if metric == "error_rate":
        return "critical" if value >= 0.25 else "high" if value >= 0.05 else "medium"
    if metric == "latency_p95":
        ratio = value / max(median or value, 1)
        return "high" if ratio >= 5 or value >= 3000 else "medium" if ratio >= 2 else "low"
    if metric in ("cpu", "memory"):
        return "high" if value >= 90 else "medium"
    return "medium" if median and (value > 3 * median or value < 0.2 * median) else "low"


def fixed_thresholds(current: Array) -> list[Finding]:
    """Safety net while a service has too little history for a baseline."""
    limits = {"error_rate": 0.10, "latency_p95": 5000.0, "memory": 95.0}
    return [
        Finding(
            m,
            "fixed_threshold",
            float(v),
            None,
            None,
            float(v / limits[m]),
            None,
            severity_of(m, float(v), None),
        )
        for m, v in zip(METRICS, current, strict=True)
        if m in limits and np.isfinite(v) and v > limits[m]
    ]


def detect(
    history: Array,
    current: Array,
    forest: Forest | None,
    config: Config | None = None,
    recent: Array | None = None,
) -> list[Finding]:
    """`recent` holds the newest rows, ending with `current`. None of them may be in `history`."""
    config = config or Config()
    usable = history[np.isfinite(history[:, 1])]
    if len(usable) < config.min_samples:
        return fixed_thresholds(current)

    baseline = Baseline.fit(usable)
    z = baseline.z(current)
    forest_result = forest.score(current) if forest and config.use_forest else None
    rank = forest_result[0] if forest_result else None
    lasting = np.full(len(METRICS), np.nan)
    if recent is not None and config.use_ewma:
        lasting = ewma(_clip(baseline.z(recent)), config.ewma_weight)
    findings = []
    for i, metric in enumerate(METRICS):
        if not np.isfinite(z[i]) or (metric != "request_rate" and z[i] < 0):
            continue  # Only traffic is suspicious when it falls.
        value, median = float(current[i]), float(baseline.median[i])
        size = abs(float(z[i]))
        by_z = size >= config.z_threshold and _is_material(metric, value, median)
        by_forest = (
            forest_result is not None
            and forest_result[1]
            and size >= config.forest_min_z
            and _is_material(metric, value, median, 0.6)
        )
        by_ewma = (
            bool(abs(lasting[i]) >= config.ewma_threshold)
            and size >= config.ewma_threshold / 2
            and _is_material(metric, value, median, 0.6)
        )
        if by_z or by_forest or by_ewma:
            findings.append(
                Finding(
                    metric,
                    "robust_z" if by_z else "isolation_forest" if by_forest else "ewma",
                    value,
                    median,
                    float(baseline.spread[i]),
                    round(size, 2),
                    rank,
                    severity_of(metric, value, median),
                )
            )
    return findings
