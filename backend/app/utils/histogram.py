"""Fixed-bucket latency histograms.

Bucket counts can be added across windows, instances and endpoints, so a percentile over any
range is computed from merged counts. Averaging stored percentiles would give a wrong answer.
"""

from collections.abc import Sequence

# Upper bounds in milliseconds. The last bucket has no upper bound.
BOUNDS: tuple[float, ...] = (
    5,
    10,
    25,
    50,
    75,
    100,
    150,
    200,
    300,
    500,
    750,
    1000,
    1500,
    2000,
    3000,
    5000,
    10000,
)
BUCKETS = len(BOUNDS) + 1


def percentile(counts: Sequence[float], q: float) -> float | None:
    """Estimate a percentile by linear interpolation inside the bucket that contains it."""
    total = sum(counts)
    if total <= 0:
        return None
    target, seen = q * total, 0.0
    for i, count in enumerate(counts):
        if count and seen + count >= target:
            if i == len(BOUNDS):
                return BOUNDS[-1]  # Unbounded: report the largest known value.
            lower = BOUNDS[i - 1] if i else 0.0
            return lower + (BOUNDS[i] - lower) * (target - seen) / count
        seen += count
    return BOUNDS[-1]
