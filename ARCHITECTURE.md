# Architecture

The short version. Details: [system](docs/architecture/README.md), [database](docs/architecture/database.md), [detection](docs/architecture/ml-methodology.md), [AI](docs/architecture/ai-pipeline.md), [security](docs/architecture/security.md), [decisions](docs/decisions/README.md).

```text
Service + SDK ──HTTP──▶ API ──▶ PostgreSQL ◀── detector ──▶ incident
                         │          ▲                          │
                         ▼          └────── investigator ◀─────┘
Browser ◀──WebSocket── Redis                     │
                                                 └──▶ AI provider (optional)
```

| Process | Job | If it stops |
| --- | --- | --- |
| `api` | Accepts telemetry, answers the interface | The SDK keeps up to 200 batches and retries |
| `worker` | Detection every 15 seconds, recovery, retention | No new incidents. Telemetry is still stored. |
| `investigator` | Collects evidence, asks the AI provider | Runs wait, and are sent again |
| `beat` | Starts scheduled jobs. Run exactly one. | As for `worker` |
| PostgreSQL | The only source of truth | Nothing works until it returns |
| Redis | Queue, live notices, rate limits | See [failure behaviour](docs/architecture/README.md#failure-behaviour) |

## Rules that hold everywhere

- A query lives in a repository and is limited to one project.
- A row in PostgreSQL records that work is due. A queue message only makes it happen sooner.
- A claim by the AI must cite stored evidence, and is called a hypothesis until a person confirms it.
- The interface shows what the API returned. When there is no data, it says so.

## Interface

React, with the 3D scene in `frontend/src/scene`. The scene is a view of the topology API and has no data of its own: height is p95 latency, size is request rate, red is failures, and distance from the centre is the number of calls from the entry service. Everything in it is also available as a 2D map and as text, and the 2D map is used when WebGL is missing or the visitor prefers it.
