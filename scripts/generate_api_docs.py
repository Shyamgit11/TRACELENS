"""Write docs/api/README.md and docs/api/openapi.json from the application itself."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.main import app  # noqa: E402

INTRO = """# API

Generated from the application by `python scripts/generate_api_docs.py`. The complete schema is in
[openapi.json](openapi.json). A development server also shows it at `/api/docs`.

## Access

| Routes | Send |
| --- | --- |
| `/ingest/...` | `X-API-Key: tl_...`, created in Settings. It cannot read anything. |
| Everything else | `Authorization: Bearer ...`, from `/auth/login` |

## Send logs

```bash
curl http://localhost:8080/api/v1/ingest/logs \\
  -H "X-API-Key: $TRACELENS_API_KEY" -H "Content-Type: application/json" \\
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
curl "http://localhost:8080/api/v1/projects/$PROJECT/logs?level=ERROR&q=charge+failed" \\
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
"""


def main() -> None:
    schema = app.openapi()
    folder = ROOT / "docs/api"
    folder.mkdir(parents=True, exist_ok=True)
    groups: dict[str, list[str]] = {}
    for path, item in schema["paths"].items():
        for method, operation in item.items():
            text = operation.get("description") or operation["summary"]
            first = text.split("\n\n")[0].replace("\n", " ")
            groups.setdefault(operation["tags"][-1], []).append(
                f"| `{method.upper()}` | `{path}` | {first} |"
            )
    body = "".join(
        f"\n### {tag}\n\n| Method | Path | Purpose |\n| --- | --- | --- |\n"
        + "\n".join(rows)
        + "\n"
        for tag, rows in groups.items()
    )
    live = (
        "\n### WebSocket\n\nExchange a token for a ticket at `live-ticket`, then connect to "
        "`/api/v1/live?ticket=...` within 30 seconds. Messages only say what changed, for example "
        '`{"topic": "incidents"}`.\n'
    )
    (folder / "README.md").write_text(INTRO + body + live)
    (folder / "openapi.json").write_text(json.dumps(schema, indent=1) + "\n")
    print(f"{sum(map(len, groups.values()))} operations documented")


if __name__ == "__main__":
    main()
