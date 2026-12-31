# Contributing

Thank you for helping. Small, focused changes are the easiest to review.

## Your first change

1. Start the system with the [quick start](docs/development/quick-start.md) and break the sample shop once.
2. Follow that failure through the code:
   - `sdk/python/tracelens_sdk/client.py` sends it
   - `backend/app/services/ingest.py` stores it
   - `backend/app/services/detection.py` notices it, using `backend/app/ml`
   - `backend/app/ai/evidence.py` collects the evidence
   - `frontend/src/components/Investigation.tsx` shows it
3. Pick an issue labelled `good first issue` and say that you are working on it.

For anything large, open a discussion first, so nobody builds something that cannot be merged.

## Before you open a pull request

These are the commands CI runs:

```bash
ruff check . && ruff format --check .
(cd backend && mypy app)
pytest
(cd frontend && npm run lint && npm run build && npm test)
(cd website && npm run lint && npm run build)
```

## What reviewers look for

- **A test that fails without your change.** Backend tests use a real PostgreSQL and Redis.
- **Layers:** queries belong in repositories, rules in services.
- **Project scope:** a new query must be limited to one project. The isolation test covers new routes automatically.
- **Honest wording:** the product says "probable cause" and "hypothesis". Simulated data is labelled.
- **No unproven numbers:** a figure in the documentation needs a script that produces it.
- **Migrations:** after a model change, run `alembic revision --autogenerate -m "..."` in `backend` and read the result.
- After an API change, run `npm run types` in `frontend` and `python scripts/generate_api_docs.py`.

## Labels

`good first issue`, `help wanted`, `bug`, `enhancement`, `documentation`, `security`. Use `security` for hardening work only. Real vulnerabilities are [reported privately](SECURITY.md).

By contributing you agree that your work is released under the MIT licence.
