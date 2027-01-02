# System architecture

TraceLens is one FastAPI application and one worker codebase that share a PostgreSQL database.

![Architecture diagram](../images/architecture.svg)

## Path of one failure

1. The SDK closes a 10-second window and sends request counts, errors, a latency histogram, resource usage and logs.
2. The API checks the key, removes sensitive values, stores the batch and publishes a notice.
3. Every 15 seconds the detector compares each service's last minute with its own baseline.
4. When a metric stays abnormal for 75 seconds, it opens an incident, or adds to the open one if the services are connected.
5. After a 45-second pause, so the evidence shows how the failure spread, the investigator collects numbered evidence.
6. If an AI provider is configured, it proposes a hypothesis. Code checks every citation. If anything fails, an evidence report without AI is shown.
7. When the metrics return to normal, the incident records it. A person resolves the incident and confirms the cause.

## Layers

| Layer | Folder | Rule |
| --- | --- | --- |
| Routes | `app/api` | Parse input, check access, call one service. No queries. |
| Services | `app/services` | Business rules and transactions |
| Repositories | `app/repositories` | The only place with queries. Each one is scoped by project. |
| Detection | `app/ml` | Pure functions on arrays. No database, so the evaluation can use the same code. |
| Investigation | `app/ai` | Evidence, redaction, providers, validation, memory |
| Workers | `app/workers` | Thin tasks that call services |

FastAPI dependencies supply the database session, the user and the project. Tests replace them, or pass a scripted AI provider to `InvestigationService`.

## Decisions and their cost

**PostgreSQL for all telemetry.** One database to run, join and back up. It will not match a dedicated time-series store at high volume. Daily partitions keep retention cheap: expired data is removed by dropping a partition.

**Latency as histograms.** Bucket counts can be added across windows, instances and endpoints, so a percentile over any range comes from merged counts. Averaging stored p95 values gives a wrong answer, and a test demonstrates it. The cost is accuracy: a percentile is only as exact as its bucket.

**Synchronous SQLAlchemy.** The API and the workers share the same services, which Celery needs to be synchronous. FastAPI runs these routes in a thread pool. Very high concurrency would favour an asynchronous stack.

**The WebSocket carries notices, not data.** A notice says "metrics changed" and the browser refetches over REST. Access rules and filters live in one place and reconnecting is simple. It costs one extra request per update.

**Single-use WebSocket tickets.** Browsers cannot send headers on a WebSocket. Exchanging the access token for a 30-second ticket keeps the token out of URLs and logs.

**Idempotent ingestion.** The client creates the batch ID, so a retry after a timeout is recognised and not counted twice.

**Rate limits fail open.** If Redis is down, requests are allowed. Losing telemetry during an outage would be worse than losing the limit.

**One incident per connected group.** A failing dependency breaks its callers, so all of them would alert. Anomalies in connected services within 15 minutes join one incident, named after the deepest affected service. Two unrelated failures in the same group are merged too, which is the cost.

## Failure behaviour

| What fails | What happens |
| --- | --- |
| AI provider | The incident gets an evidence report and the reason is shown |
| Redis | Ingestion and queries continue. Live updates, detection and jobs stop until it returns. |
| Worker | Jobs wait. A job lost with its worker is sent again. See [delivery and recovery](reliability.md). |
| PostgreSQL | `/health/ready` returns 503. The SDK keeps up to 200 batches and retries. |
| TraceLens itself | Monitored services are unaffected: the SDK only touches memory on the request path |

## Watching TraceLens

- JSON logs with request IDs, redacted like any other telemetry
- `/metrics` for Prometheus, on the internal network only
- OpenTelemetry traces across API, database and workers with `TRACELENS_OTEL_ENABLED=true` and `OTEL_EXPORTER_OTLP_ENDPOINT`
