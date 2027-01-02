# Deployment

This describes a small installation on one server. **It has not been run in production.** The larger design at the end is a plan.

## One server

An AWS Lightsail or EC2 instance with 4 GB of memory is a reasonable start for a demo. That size is an estimate.

1. Install Docker. Allow inbound traffic on ports 80 and 443 only.
2. Clone the repository and run `scripts/setup-env.sh`.
3. In `.env`:

   ```bash
   TRACELENS_ENVIRONMENT=production
   TRACELENS_COOKIE_SECURE=true
   TRACELENS_ALLOW_REGISTRATION=true   # false after your first account exists
   ```

4. Start an exact version. The web server listens on `127.0.0.1:8080` only.

   ```bash
   export TRACELENS_VERSION=$(git rev-parse --short HEAD)
   docker compose -f compose.yaml -f compose.production.yaml up --build -d
   ```

   The production file turns on strict settings, drops container privileges, and limits memory and log size.
5. Put a reverse proxy with HTTPS in front. With Caddy, this is the whole file:

   ```text
   tracelens.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

6. Create your account, set `TRACELENS_ALLOW_REGISTRATION=false`, and run `docker compose up -d`.

Behind a proxy, every visitor shares the proxy's address, so the sign-in limit applies to all of them together. To limit each visitor, set `real_ip_header` and `set_real_ip_from` in `infrastructure/docker/nginx.conf` for your proxy.

## Public demonstrations

Give visitors the viewer role. Set `TRACELENS_INVESTIGATION_DAILY_LIMIT` low, and set a spending limit with your AI provider. The demo seed does not run in production mode.

## Updates and rollback

```bash
scripts/backup.sh backups/before-update.dump
git pull && export TRACELENS_VERSION=$(git rev-parse --short HEAD)
docker compose -f compose.yaml -f compose.production.yaml up --build -d   # Migrations run first
```

To go back, set `TRACELENS_VERSION` to the earlier commit and start again with `--no-build`. Older images stay on the server until you remove them. If the update contained a migration, run `alembic downgrade` with the **newer** image first, or restore the backup.

## Backup and restore

```bash
scripts/backup.sh backups/monday.dump
docker compose stop api worker investigator beat
scripts/restore.sh backups/monday.dump --yes
docker compose start api worker investigator beat
```

A backup contains password hashes and logs, so store it encrypted and away from the server. Nothing makes backups on a schedule for you: add `scripts/backup.sh` to cron. Anything stored after the last backup is lost in a restore. Redis needs no backup.

## Environments

| | `development` | `staging` | `production` |
| --- | --- | --- | --- |
| Weak secrets, default database password | Allowed | Refused | Refused |
| API documentation at `/api/docs` | On | Off | Off |
| Demo data | Available | Available | Refused |

Use a separate `.env`, database and secrets for each one.

## Monitoring

Scrape `/metrics` from inside the network. Worth an alert:

| Signal | Meaning |
| --- | --- |
| `/health/ready` is not 200 | PostgreSQL or Redis cannot be reached |
| `time() - tracelens_job_last_success_timestamp_seconds{job="detect"}` above 120 | Detection has stopped |
| `tracelens_redis_up` is 0 | No live updates or jobs |

## Growing on AWS (a plan, not tested)

| Part | Service |
| --- | --- |
| API, worker, investigator, scheduler | ECS Fargate. Run exactly one scheduler. |
| Database | RDS for PostgreSQL with pgvector |
| Redis | ElastiCache |
| Web files | S3 with CloudFront, forwarding `/api` to a load balancer |
| Secrets | Secrets Manager, passed as environment variables |

The API keeps no state, so it can run several copies. Detection takes a lock and runs once.
