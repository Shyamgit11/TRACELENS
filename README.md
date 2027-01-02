<p align="center"><img src="docs/images/logo.svg" width="340" alt="TraceLens" /></p>

<p align="center"><b>Open-source observability that shows the evidence behind every diagnosis.</b></p>

<p align="center">
  <a href="https://github.com/Shyamgit11/TRACELENS/actions/workflows/ci.yml"><img src="https://github.com/Shyamgit11/TRACELENS/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-537bff" alt="MIT licence" /></a>
</p>

![The command centre during a simulated database failure](docs/images/command-centre.webp)

TraceLens collects logs and metrics from your services, notices when one leaves its normal range, opens an incident and gathers the evidence. An AI provider can then propose a probable cause, and every claim must cite stored telemetry. Without one, you still get an ordered evidence report.

> **Early release.** Tested with a simulated shop, not with real production traffic. All screenshots show simulated telemetry. See [known limitations](#known-limitations).

[Website](https://shyamgit11.github.io/TRACELENS/) · [Quick start](#quick-start) · [Film](#demonstration) · [Architecture](ARCHITECTURE.md) · [API](docs/api/README.md) · [Contributing](CONTRIBUTING.md)

## Why TraceLens?

When a service degrades, the evidence is spread out: logs in one place, metrics in another, deployments in a third, and the last similar incident in someone's memory. Before forming a theory, a developer has to line all of it up by time and by dependency.

TraceLens does the lining up and leaves the judgement to you.

- **It notices.** Each service is compared with its own recent behaviour, not with a fixed limit.
- **It groups.** When a database fails, its callers fail too. Connected anomalies become one incident, named after the deepest affected service.
- **It shows its work.** Evidence is numbered. A model must cite the numbers, and code rejects an answer that cites something that does not exist.
- **It admits doubt.** A result is a hypothesis. Thin evidence lowers its confidence, and "not enough evidence" is a valid answer.
- **It remembers.** Only causes that a person confirmed are used for later incidents.

## An example investigation

From a real run of the included simulator, with refused database connections in `payments`:

| Time | What happened |
| --- | --- |
| 0 s | `payments` starts to refuse charges. `orders` and `gateway` fail because they depend on it. |
| 10 s | First abnormal minute. The detector records it and waits. |
| 105 s | Still abnormal: one critical incident, "High error rate on payments", with six anomalies on three services |
| 150 s | Evidence report: `payments` is the deepest affected service, `inventory` stayed normal, and one new error group explains the rest. A similar past incident is attached. |
| after | The metrics recover and the incident notes it. An engineer confirms the cause. |

![Incident with its evidence](docs/images/incident.webp)

## Quick start

You need Docker with Compose and about 4 GB of free memory.

```bash
git clone https://github.com/Shyamgit11/TRACELENS.git
cd TRACELENS
scripts/setup-env.sh                              # Creates .env with random secrets
docker compose --profile demo up --build
```

Open <http://localhost:8080> and sign in as `demo@tracelens.dev` with the `TRACELENS_DEMO_PASSWORD` from `.env`. After about 15 minutes of normal traffic, break something:

```bash
docker compose --profile demo --profile tools run --rm simulate start payments database --seconds 300
```

Leave out `--profile demo` to start with an empty system. The [full guide](docs/development/quick-start.md) covers every failure, running without Docker, and what to do when something goes wrong.

## Connect a service

```bash
pip install ./sdk/python
```

```python
from tracelens_sdk import TraceLens

lens = TraceLens(
    endpoint="http://localhost:8080",
    api_key=os.environ["TRACELENS_API_KEY"],  # Settings > API keys
    service="payments",
    depends_on=["bank-gateway"],
)
lens.instrument(app)  # A FastAPI or Starlette application
lens.capture_logging()  # Standard library logging
```

Or send JSON from any language:

```bash
curl http://localhost:8080/api/v1/ingest/logs \
  -H "X-API-Key: $TRACELENS_API_KEY" -H "Content-Type: application/json" \
  -d '{"batch_id":"'"$(uuidgen)"'","service":"payments","items":[
       {"ts":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","level":"ERROR","message":"Charge failed"}]}'
```

More in the [API guide](docs/api/README.md) and the [SDK guide](sdk/python/README.md).

## Architecture

![Architecture](docs/images/architecture.svg)

One FastAPI application and one set of Celery workers share PostgreSQL. Ingestion returns before any analysis, so a slow detector or AI provider never slows your services.

| Part | Built with |
| --- | --- |
| API | Python, FastAPI, Pydantic, SQLAlchemy, Alembic |
| Storage | PostgreSQL with pgvector, daily partitions |
| Jobs and live updates | Redis, Celery, WebSockets |
| Detection | scikit-learn, NumPy |
| Interface | React, TypeScript, Vite, Tailwind CSS, Three.js |
| Own monitoring | OpenTelemetry, Prometheus, JSON logs |

Read more: [system architecture](docs/architecture/README.md), [database](docs/architecture/database.md), [AI pipeline](docs/architecture/ai-pipeline.md), [detection method](docs/architecture/ml-methodology.md), [security](docs/architecture/security.md), [delivery and recovery](docs/architecture/reliability.md), [decisions](docs/decisions/README.md).

## Configuration

`scripts/setup-env.sh` writes a working `.env`. The settings you are most likely to change:

| Variable | Default | Purpose |
| --- | --- | --- |
| `TRACELENS_JWT_SECRET`, `POSTGRES_PASSWORD` | Generated | Required secrets |
| `TRACELENS_ENVIRONMENT` | `development` | `production` refuses weak settings |
| `TRACELENS_LLM_PROVIDER` | `none` | `anthropic`, or `openai_compatible` for local and other models |
| `TRACELENS_LLM_MODEL`, `_API_KEY`, `_BASE_URL` | `claude-sonnet-5-6` | Which model to ask |
| `TRACELENS_INVESTIGATION_DAILY_LIMIT` | 50 | AI investigations per project and day |
| `TRACELENS_ALLOW_REGISTRATION` | `true` | Whether anyone can create an account |

All settings are in [`.env.example`](.env.example) and [`config.py`](backend/app/core/config.py). See [deployment](docs/development/deployment.md) before you put it on the internet.

## How well does it detect?

On **synthetic** data, with the settings in use: 94% of failures found, 97% of incidents real, about 1 false incident per service per day, and 90 seconds to detect. About a third of failures made of several mild changes are missed. Expect less on real systems. The [method and full results](docs/architecture/ml-methodology.md) are published with the script.

## Tests

```bash
pytest                          # 184 backend and SDK tests on real PostgreSQL and Redis
cd frontend && npm test         # 26 interface tests
cd frontend && npm run e2e      # The whole journey in a real browser, against a running system
TRACELENS_LIVE=1 pytest tests/integration -s    # Injects every failure into a running system
```

What was checked, what was not, and what is still missing: [production readiness report](docs/production-readiness.md).

## Demonstration

The [film](https://shyamgit11.github.io/TRACELENS/#film) explains the product in 90 seconds, with a spoken explanation. It shows the running application with simulated telemetry.

## Roadmap

**Completed**

- [x] Ingestion, Python SDK, log search and grouping
- [x] Live 3D service map, with a 2D map and a table that show the same data
- [x] Anomaly detection with a published evaluation
- [x] Automatic incidents, workflow, notes and history
- [x] Evidence reports, and validated AI investigations with two provider types
- [x] Memory of confirmed incidents
- [x] Audit log, session list, account lockout and API key replacement
- [x] Recovery of lost jobs, and tested backups

**In development**

- [ ] Measuring AI answer quality with a live model
- [ ] Measuring retrieval with a neural embedding model

**Planned**

- [ ] Accepting OpenTelemetry data
- [ ] Notifications by email and chat
- [ ] An incident when a service falls silent
- [ ] Daily and weekly patterns in the baseline
- [ ] Password reset and multi-factor authentication
- [ ] Row-Level Security in the database

**Requested by the community**

Nothing yet. Suggest something in [Discussions](https://github.com/Shyamgit11/TRACELENS/discussions).

## Known limitations

- Not yet run against real production traffic, and there has been no independent security review
- AI investigations are tested with simulated provider responses. No live model has been measured.
- The default incident memory matches wording, not meaning
- One PostgreSQL database holds everything, so very high volumes are out of scope, and there is no high availability
- No password reset, multi-factor authentication or single sign-on
- The SDK supports Python services built on FastAPI or Starlette
- Redaction uses patterns and cannot recognise every secret

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the issues labelled `good first issue`. Report vulnerabilities [privately](SECURITY.md).

## Licence

[MIT](LICENSE)
