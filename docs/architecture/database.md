# Database

Twenty-three tables. The project is the isolation boundary: every row belongs to one, directly or through its service.

![Entity relationship diagram](../images/database.svg)

## Tables worth knowing

| Table | Notes |
| --- | --- |
| `log_entries`, `metric_windows` | Partitioned by day on `ts`. PostgreSQL requires the partition key inside the primary key, so it is (`id`, `ts`). A default partition catches unexpected dates. |
| `log_groups` | Unique on (`service_id`, `fingerprint`). Counts are updated with an upsert, in sorted order, so that parallel batches cannot deadlock. |
| `ingest_batches` | Batch IDs seen in the last two days, for idempotent ingestion |
| `heartbeats` | One row per service and 15-second slot. Availability is healthy slots divided by expected slots. |
| `detector_models` | What each trained detector saw: range, sample count and threshold. Models take well under a second to fit, so they are refitted and never stored. |
| `incidents` | Numbered per project under a row lock. `version` prevents lost updates. |
| `incident_logs` | Redacted copies, because raw logs expire before incidents do |
| `investigations` | The full evidence, the result, the model, the prompt version and token counts, so any answer can be checked later |
| `audit_events` | Who changed members, keys and settings. Secrets are never written to it. |
| `job_runs` | The last start, success and error of each scheduled job |
| `incident_memories` | Confirmed causes with a 384-value embedding and the name of the model that made it. Vectors from different models are never compared. |

## Search

- **Logs:** a generated `tsvector` column with a GIN index and the `simple` configuration, which keeps identifiers intact. The last word matches as a prefix.
- **Pages:** the cursor is (`ts`, `id`), so new logs do not shift the results.
- **Incidents:** exact cosine search inside one project. Collections are small, and pgvector applies filters after an approximate index scan, so an index would cost accuracy and save little.

## Migrations

`alembic upgrade head` creates everything, including the `vector` extension. CI runs `alembic check` to confirm that models and migrations agree. Daily partitions are created by the application at startup and by an hourly task.
