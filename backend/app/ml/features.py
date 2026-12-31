"""Turn 10-second windows into one feature row per trailing minute."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

import numpy as np
from numpy.typing import NDArray

from app.utils.histogram import BUCKETS, percentile

METRICS = ("latency_p95", "request_rate", "error_rate", "cpu", "memory")
STEP_SECONDS = 10
WINDOW_STEPS = 6
MIN_REQUESTS = 20
Array = NDArray[np.float64]


@dataclass(frozen=True)
class Window:
    """Merged telemetry of one service for one 10-second step."""

    ts: datetime
    requests: int = 0
    errors: int = 0
    histogram: Sequence[int] | None = None
    cpu: float | None = None
    memory: float | None = None


def rolling_features(windows: Sequence[Window], start: datetime, steps: int) -> Array:
    """One row per step, describing the minute that ends with it.

    A value is NaN when the minute has too little data to judge, for example an error rate
    based on three requests. NaN means "unknown", never zero.
    """
    requests, errors = np.zeros(steps), np.zeros(steps)
    histogram = np.zeros((steps, BUCKETS))
    cpu, memory, seen = np.full(steps, np.nan), np.full(steps, np.nan), np.zeros(steps)
    for w in windows:
        i = int((w.ts - start).total_seconds() // STEP_SECONDS)
        if not 0 <= i < steps:
            continue
        requests[i] += w.requests
        errors[i] += w.errors
        if w.histogram is not None:
            histogram[i] += w.histogram
        cpu[i] = w.cpu if w.cpu is not None else cpu[i]
        memory[i] = w.memory if w.memory is not None else memory[i]
        seen[i] = 1

    out = np.full((steps, len(METRICS)), np.nan)
    for end in range(WINDOW_STEPS, steps + 1):
        s = slice(end - WINDOW_STEPS, end)
        if seen[s].sum() < WINDOW_STEPS - 1:
            continue
        total = requests[s].sum()
        row = out[end - 1]
        row[1] = total / seen[s].sum() / STEP_SECONDS
        if total >= MIN_REQUESTS:
            p95 = percentile(histogram[s].sum(axis=0).tolist(), 0.95)
            row[0] = np.nan if p95 is None else p95
            row[2] = errors[s].sum() / total
        for column, values in ((3, cpu[s]), (4, memory[s])):
            if np.isfinite(values).sum() >= WINDOW_STEPS // 2:
                row[column] = np.nanmean(values)
    return out
