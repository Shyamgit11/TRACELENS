# Detection method

Three detectors watch five metrics per service: p95 latency, request rate, error rate, CPU and memory. Neither finds every anomaly.

## Features

Each evaluation describes the last 60 seconds, built from 10-second windows. A value is "unknown", not zero, when there is too little data: fewer than 20 requests say little about a percentile or an error rate. The baseline is the last two hours, without the most recent three minutes and without past incidents, so a failure is not learned as normal.

## Detectors

**Robust z-score.** Distance from the median, divided by the median absolute deviation. Unlike a mean and standard deviation, both barely move when the history contains outliers. A metric is abnormal at a score of 6 or more, and only if the change is large enough to matter. For example, latency must rise by at least 50% and 20 ms.

**Isolation Forest.** All five metrics together, normalised by the baseline. It looks for combinations that are easy to separate from normal data. It counts only when it exceeds the 99.9th percentile of its training scores and one metric is at least 4 spreads from its median, which also names the metric. Its rank is not a probability.

**EWMA.** An exponentially weighted average of the last three minutes, compared with the same baseline. A shift that is too small for a single minute to stand out becomes visible when it lasts. It counts at an average of 4 spreads, and only if the change is at least half as large as the z-score rule demands.

Only traffic is treated as suspicious when it falls. Faster responses are not anomalies.

**Learning period.** With under 10 minutes of history, fixed limits apply: 10% errors, 5 seconds p95, 95% memory.

**From anomaly to incident.** An anomaly opens an incident after six consecutive evaluations, which span 75 seconds.

## Measured results

`python evaluation/detection.py --trials 25` runs 25 labelled failures of each of seven types, plus 75 periods without a failure: 125 service-hours. Failures vary from mild to severe. Normal data includes drift, noise and harmless spikes. **All of it is synthetic**, and it was written by the same person as the detector.

| | z-score, confirmed after 20 s | z-score, confirmed after 70 s | z-score + Isolation Forest, confirmed after 70 s | All three, confirmed after 70 s (in use) |
| --- | --- | --- | --- | --- |
| Failures found (recall) | 87% | 82% | 82% | 94% |
| Incidents that were real (precision) | 53% | 97% | 97% | 97% |
| False incidents per service per day | 26.11 | 0.96 | 0.96 | 0.96 |
| Median time to detect | 40 s | 90 s | 90 s | 90 s |

Found by type, with the settings in use:

| Latency | Errors | More traffic | Less traffic | CPU | Memory | Several mild changes |
| --- | --- | --- | --- | --- | --- | --- |
| 100% | 100% | 100% | 88% | 100% | 100% | 68% |

### What the results changed

The first version confirmed an anomaly after 20 seconds and produced about 26 false incidents per service per day. The cause: features cover a trailing minute, so one slow 10-second window looks abnormal in several evaluations in a row. Requiring more than a minute removed almost all of them. The price is slower detection and fewer mild failures found.

### Why EWMA was added

Without it, falls in traffic were found 48% of the time and several mild changes 44%. With it, 88% and 68%, and the number of false incidents did not change. Its settings were chosen on this same synthetic data, so expect less on real systems.

### What they say about Isolation Forest

It adds very little here: 82% recall against 82% without it, and the difference is one failure. Simple statistics do nearly all the work. It is kept because real combinations may differ from these synthetic ones, and that is an assumption still to be tested.

## Limits

- Results on synthetic failures do not predict results on a real system
- About a third of failures made of several mild changes are missed
- Slow drift can be absorbed into the baseline
- Daily and weekly patterns are not modelled, so a regular nightly peak can look unusual
- A lasting change that is really the new normal stays excluded from the baseline while its anomaly runs, so it keeps being reported
- Services with little traffic are judged mostly on CPU, memory and request rate
- Every anomaly can be marked as real or a false alarm. The share is shown in Settings. It does not change the detector.
- A silent service is shown as "Down" from missing heartbeats, and does not open an incident
