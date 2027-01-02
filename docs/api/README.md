# API

Generated from the application by `python scripts/generate_api_docs.py`. The complete schema is in
[openapi.json](openapi.json). A development server also shows it at `/api/docs`.

## Access

| Routes | Send |
| --- | --- |
| `/ingest/...` | `X-API-Key: tl_...`, created in Settings. It cannot read anything. |
| Everything else | `Authorization: Bearer ...`, from `/auth/login` |

## Send logs

```bash
curl http://localhost:8080/api/v1/ingest/logs \
  -H "X-API-Key: $TRACELENS_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "batch_id": "'"$(uuidgen)"'",
    "service": "payments",
    "environment": "production",
    "items": [{
      "ts": "'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'",
      "level": "ERROR",
      "message": "Charge failed for order 4412",
      "attributes": {"order_id": 4412}
    }]
  }'
```

```json
{"accepted": 1, "rejected": [], "duplicate": false}
```

Valid items are stored even when others are rejected. `rejected` holds the position and reason of
each. Sending the same `batch_id` again returns `"duplicate": true` and stores nothing.

## Send metrics

One item is a 10-second window for one endpoint. `latency_histogram` counts requests per bucket, with
upper bounds of 5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000 and
10000 ms, plus one last bucket for anything slower. An item without `endpoint` carries `cpu_pct` and
`memory_pct`.

## Read

```bash
curl "http://localhost:8080/api/v1/projects/$PROJECT/logs?level=ERROR&q=charge+failed" \
  -H "Authorization: Bearer $TOKEN"
```

Lists that cover a time range accept `from` and `to` (ISO 8601 with a time zone), `service_id` and
`environment`. The default is the last 30 minutes. For logs, pass `next_cursor` back as `cursor`.

## Errors

Every error has the same shape:

```json
{"error": {"code": "conflict", "message": "Someone else changed this incident...", "request_id": "..."}}
```

| Status | Meaning |
| --- | --- |
| 400, 422 | The request is not valid |
| 401 | Sign in again, or check the API key |
| 403 | Your role is too low |
| 404 | It does not exist, or it is in a project you cannot see |
| 409 | Someone else changed it first, or it already exists |
| 413 | More than 2 MB or 1000 items |
| 429 | Too many requests. Wait for `Retry-After` seconds. |

## Endpoints

`{project_id}` routes need membership of that project.

### Authentication

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Register |
| `POST` | `/api/v1/auth/login` | Login |
| `POST` | `/api/v1/auth/refresh` | Refresh |
| `POST` | `/api/v1/auth/logout` | Logout |
| `GET` | `/api/v1/auth/me` | Me |
| `GET` | `/api/v1/auth/sessions` | Every browser that is signed in to your account. |
| `DELETE` | `/api/v1/auth/sessions/{session_id}` | End Session |

### Projects

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/projects` | List Projects |
| `POST` | `/api/v1/projects` | Create Project |
| `GET` | `/api/v1/projects/{project_id}/members` | List Members |
| `POST` | `/api/v1/projects/{project_id}/members` | Add Member |
| `PATCH` | `/api/v1/projects/{project_id}/members/{user_id}` | Change Role |
| `DELETE` | `/api/v1/projects/{project_id}/members/{user_id}` | Remove Member |
| `GET` | `/api/v1/projects/{project_id}/api-keys` | List Keys |
| `POST` | `/api/v1/projects/{project_id}/api-keys` | Create Key |
| `POST` | `/api/v1/projects/{project_id}/api-keys/{key_id}/rotate` | Create a replacement. The old key keeps working for 24 hours. |
| `DELETE` | `/api/v1/projects/{project_id}/api-keys/{key_id}` | Revoke Key |
| `GET` | `/api/v1/projects/{project_id}/audit` | Changes to members and API keys, newest first. |

### Telemetry

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/projects/{project_id}/services` | Services |
| `GET` | `/api/v1/projects/{project_id}/services/topology` | Topology |
| `GET` | `/api/v1/projects/{project_id}/logs` | Newest first. Pass `next_cursor` back as `cursor` for the next page. |
| `GET` | `/api/v1/projects/{project_id}/log-groups` | Log Groups |
| `GET` | `/api/v1/projects/{project_id}/metrics/overview` | Overview |
| `GET` | `/api/v1/projects/{project_id}/metrics/series` | Series |
| `GET` | `/api/v1/projects/{project_id}/metrics/heatmap` | Heatmap |
| `GET` | `/api/v1/projects/{project_id}/metrics/endpoints` | Endpoints |
| `GET` | `/api/v1/projects/{project_id}/events` | Events |
| `GET` | `/api/v1/projects/{project_id}/anomalies` | Anomalies |
| `GET` | `/api/v1/projects/{project_id}/anomalies/quality` | How often people agreed with confirmed detections, per method. |
| `PUT` | `/api/v1/projects/{project_id}/anomalies/{anomaly_id}/verdict` | Say whether a detection was right. `null` withdraws the verdict. |
| `GET` | `/api/v1/projects/{project_id}/anomalies/{anomaly_id}` | Anomaly |

### System

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/projects/{project_id}/pipeline` | Pipeline Status |
| `GET` | `/health/live` | Live |
| `GET` | `/health/ready` | Ready |

### Incidents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/projects/{project_id}/incidents` | List Incidents |
| `POST` | `/api/v1/projects/{project_id}/incidents` | Open Incident |
| `GET` | `/api/v1/projects/{project_id}/incidents/{incident_id}` | Get Incident |
| `PATCH` | `/api/v1/projects/{project_id}/incidents/{incident_id}` | Update Incident |
| `GET` | `/api/v1/projects/{project_id}/incidents/{incident_id}/events` | List Events |
| `POST` | `/api/v1/projects/{project_id}/incidents/{incident_id}/events` | Add Note |
| `GET` | `/api/v1/projects/{project_id}/incidents/{incident_id}/similar` | Similar |
| `POST` | `/api/v1/projects/{project_id}/incidents/{incident_id}/memory` | Save the cause a person confirmed. Later investigations can retrieve it. |
| `GET` | `/api/v1/projects/{project_id}/memories` | Resolved incidents with a confirmed cause. `q` orders them by similarity to a description. |

### Investigations

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/projects/{project_id}/incidents/{incident_id}/investigations` | Start Investigation |
| `GET` | `/api/v1/projects/{project_id}/investigations` | List Investigations |
| `GET` | `/api/v1/projects/{project_id}/investigations/{investigation_id}` | Get Investigation |

### Ingestion

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/ingest/logs` | Store structured logs. Valid items are kept even when others are rejected. |
| `POST` | `/api/v1/ingest/metrics` | Store 10-second windows of request counts, latency histograms and resource usage. |
| `POST` | `/api/v1/ingest/heartbeats` | Send every 15 seconds. Also declares which services this one depends on. |
| `POST` | `/api/v1/ingest/deployments` | Record a release, so an investigation can relate it to a failure. |

### Live updates

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/projects/{project_id}/live-ticket` | Browsers cannot send headers on a WebSocket. A single-use ticket keeps the access token out of the URL and out of access logs. |

### WebSocket

Exchange a token for a ticket at `live-ticket`, then connect to `/api/v1/live?ticket=...` within 30 seconds. Messages only say what changed, for example `{"topic": "incidents"}`.
