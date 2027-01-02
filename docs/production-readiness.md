# Production readiness report

Version 0.1.0, 2 January 2027. Written by the author of the code, not by an independent reviewer.

**In short:** ready for a demonstration, for development and for a trial on a service that you can afford to watch twice. Not ready to be the only monitoring of something important. No production installation exists.

## What works

Ingestion, Python SDK, log search and grouping, metrics, live 2D and 3D service map, detection, automatic incidents, evidence reports, checked citations, incident memory, roles, API key replacement, sessions, audit log, recovery of lost jobs, backup and restore.

## What was tested

| Check | Result |
| --- | --- |
| Backend and SDK tests, on real PostgreSQL and Redis | 184 passed |
| Interface tests | 26 passed |
| One complete journey in a real browser: register, create a key, send telemetry, wait for the incident, open the evidence, resolve it, find the cause again | Passed. It runs in CI against the Docker installation. |
| Every project route called by an outsider and without a token | Refused, as it should be |
| Simulated database failure in the sample shop | Incident after about 95 seconds, evidence report 45 seconds later |
| Redis outage, lost job, damaged backup, restore | See [delivery and recovery](architecture/reliability.md) |
| Detection on 125 hours of synthetic data | 94% of failures found, 97% of incidents real. [Method](architecture/ml-methodology.md). |
| Known vulnerabilities in Python and JavaScript packages | None reported on 2 January 2027 |

## What was not tested

- Real production traffic, and detection on real failures
- A live AI model. The AI path is tested with simulated provider answers, so the quality of its answers is unknown.
- Load. No throughput or latency figure is claimed anywhere.
- More than one API server, and days of continuous use
- The 3D map on a range of real graphics cards. It was tested with software rendering. It lowers its own detail when frames are slow, and the 2D map does not need a graphics card.
- The production Compose file on a public server. CI checks only that it is valid.
- Hosting on AWS. It is a plan.

## Security risks that remain

- Projects are separated by application code only. A mistake in a query could show one project to another.
- No multi-factor authentication, password reset or single sign-on
- Redaction uses patterns and will miss secrets in unknown formats
- Telemetry is not encrypted at rest by TraceLens
- No independent review

The full list is in the [security design](architecture/security.md#known-gaps).

## Operational risks that remain

- One database, one Redis and one server. If the server is lost, so is everything since the last backup.
- Backups run only if you schedule them
- No alerts by email or chat. You see an incident when you look.
- A service that falls silent is shown as "Down" and does not open an incident
- One maintainer

## Before you depend on it

1. Run it beside your current monitoring for some weeks, and mark each anomaly as real or a false alarm.
2. Schedule backups, copy them to another place, and practise one restore.
3. Watch `/metrics` and `/health/ready` from outside.
4. If you use an AI provider, set its spending limit, and read a month of its answers against the evidence before you trust them.
