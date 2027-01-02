# Delivery and recovery

## What is guaranteed

| Step | Guarantee |
| --- | --- |
| Service to SDK | None. The SDK keeps a limited queue in memory. When it is full, the oldest logs are dropped and counted. When the process dies, its queue is lost. |
| SDK to database | At least once while the SDK runs. It sends a batch again until it gets an answer, and the batch ID stops it from being counted twice. IDs are kept for two days. |
| Anomaly to incident | Repeated every 15 seconds from stored data, so a missed run is caught up by the next one |
| Incident to investigation | At least once. The same run may start twice after a crash, and a claim in the database stops two workers from doing it together. |
| Live updates | None. A notice can be lost, so the interface also refreshes on a timer. |

Nothing here is exactly once, and there is no high availability: one database, one Redis, one server.

## How a lost job comes back

An investigation is a row in PostgreSQL before it is a message in Redis. Every minute, `recover` looks for rows that have waited or run for too long and sends them again. After several attempts the run fails with a reason that the interface shows.

## Outages that were tested

On a development machine, January 2027:

| Test | Result |
| --- | --- |
| Redis stopped for about a minute | Telemetry kept arriving at its normal rate. `/health/ready` returned 503 and `/health/live` 200. Detection paused, and continued by itself. |
| Worker killed and its message deleted from Redis | The run was sent again after about three minutes and finished. It was counted as one redelivery. |
| Backup restored into an empty database, and over existing data | Row counts matched and migrations agreed. CI repeats the second case with Docker. |
| Damaged backup restored | Refused. The existing data stayed. |

`tests/backend/test_operations.py` repeats the recovery rules on every change.

**Not tested:** failure of the whole server, a full disk, loss of the PostgreSQL volume, and days of continuous load.
