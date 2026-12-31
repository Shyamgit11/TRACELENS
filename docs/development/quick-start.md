# Quick start

You need Docker with Compose, about 4 GB of free memory, and Git.

```bash
git clone https://github.com/Shyamgit11/tracelens.git
cd tracelens
scripts/setup-env.sh
docker compose --profile demo up --build
```

`setup-env.sh` creates `.env` with random secrets. Open <http://localhost:8080> and sign in as `demo@tracelens.dev` with the `TRACELENS_DEMO_PASSWORD` from `.env`.

The sample shop is **simulated**: four small services that call each other and send real telemetry about themselves.

## Break something

Give the detector about 15 minutes to learn what normal looks like, then:

```bash
docker compose --profile demo --profile tools run --rm simulate start payments database --seconds 300
```

Within about two minutes an incident opens. The evidence report follows 45 seconds later.

| Command | Effect |
| --- | --- |
| `start payments database` | Refused database connections |
| `start inventory latency` | Slow queries |
| `start payments errors` | HTTP 500 responses |
| `start orders memory` | A growing cache that really uses memory |
| `traffic --factor 3` | Three times the requests |
| `stop` | Ends every failure |

## Use an AI provider

Set these in `.env`, then run `docker compose up -d`:

```bash
TRACELENS_LLM_PROVIDER=anthropic
TRACELENS_LLM_API_KEY=your-key
```

For a local model, use `openai_compatible` with `TRACELENS_LLM_BASE_URL`. Without a provider, everything else works.

## Without Docker

You need Python 3.12 or later, Node.js 22, PostgreSQL 16 with pgvector, and Redis 7.

```bash
python -m venv .venv && source .venv/bin/activate
pip install -e "backend[dev]" -e sdk/python
# Create the role and the databases tracelens and tracelens_test.
# Without superuser rights, run CREATE EXTENSION vector in both first.
scripts/dev.sh start
cd frontend && npm ci && npm run dev      # http://localhost:5173
```

## Tests

```bash
pytest                                    # Backend and SDK, against real PostgreSQL and Redis
cd frontend && npm test                   # Interface logic
TRACELENS_LIVE=1 pytest tests/integration -s   # Injects every failure. About 25 minutes.
python evaluation/detection.py            # Detection quality on synthetic data
```

The tests erase the database named in `TRACELENS_TEST_DATABASE_URL`, and refuse a name without "test" in it.

## If something goes wrong

- **Port 8080 is taken:** set `TRACELENS_PORT` in `.env`.
- **"run scripts/setup-env.sh first":** `.env` is missing or has no secrets.
- **No incident appears:** the baseline needs about 15 minutes. Check `docker compose logs worker`.
- **You are signed out at every reload:** `TRACELENS_COOKIE_SECURE=true` needs HTTPS.
