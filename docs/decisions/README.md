# Decision records

Short notes on choices that were hard to reverse or easy to question.

| # | Decision | Reason | Look at it again when |
| --- | --- | --- | --- |
| 1 | One backend instead of microservices | One person maintains it, and modules are already separate | A part needs to scale alone |
| 2 | PostgreSQL for telemetry | One database to run | Partitions no longer keep queries fast |
| 3 | Histograms, not stored percentiles | Percentiles cannot be averaged | Never |
| 4 | Synchronous SQLAlchemy | Services are shared with Celery | Thread pool limits show up in load tests |
| 5 | Confirm anomalies for 75 seconds | 26 false incidents a day fell to about 1 in the [evaluation](../architecture/ml-methodology.md) | Real data shows a different balance |
| 6 | Keep Isolation Forest | It adds little on synthetic data, but costs little | Real data shows no benefit |
| 7 | Hashing embedder by default | Works offline, and repeated failures repeat their wording | A neural model can ship with the image |
| 8 | Evidence report instead of an error | An incident should never wait for an AI provider | Never |
| 9 | Only confirmed causes enter memory | Otherwise the model would learn from its own guesses | Never |
