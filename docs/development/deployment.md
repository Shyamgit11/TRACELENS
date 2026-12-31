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

4. Start it with `docker compose up --build -d`. The web server listens on `127.0.0.1:8080` only.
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

## Updates

```bash
git pull
docker compose up --build -d      # Migrations run before the API starts
```

## Backup and restore

```bash
docker compose exec -T db pg_dump -U tracelens -Fc tracelens > tracelens.dump
docker compose exec -T db pg_restore -U tracelens -d tracelens --clean --if-exists < tracelens.dump
```

Store backups away from the server, and test a restore. Redis needs no backup.

## Growing on AWS (a plan, not tested)

| Part | Service |
| --- | --- |
| API, worker, scheduler | ECS Fargate. Run exactly one scheduler. |
| Database | RDS for PostgreSQL with pgvector |
| Redis | ElastiCache |
| Web files | S3 with CloudFront, forwarding `/api` to a load balancer |
| Secrets | Secrets Manager, passed as environment variables |

The API keeps no state, so it can run several copies. Detection takes a lock and runs once.
