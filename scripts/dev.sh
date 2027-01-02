#!/usr/bin/env bash
# Run everything without Docker. Needs PostgreSQL with pgvector and Redis already running.
#   scripts/dev.sh start | stop | status
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=.run; mkdir -p "$RUN"
start() { # name, directory, command...
  local name=$1 dir=$2; shift 2
  (cd "$dir" && exec setsid nohup "$@" >"$OLDPWD/$RUN/$name.log" 2>&1) &
  echo $! >"$RUN/$name.pid"
}
case "${1:-}" in
  start)
    source .venv/bin/activate
    (cd backend && alembic upgrade head)
    if [ ! -f "$RUN/api-key" ]; then
      (cd backend && python -m app.seed_demo) | tee "$RUN/demo.txt"
      grep 'API key' "$RUN/demo.txt" | awk '{print $3}' >"$RUN/api-key"
    fi
    TRACELENS_API_KEY=$(cat "$RUN/api-key"); export TRACELENS_API_KEY
    start api backend uvicorn app.main:app --port 8000
    start worker backend celery -A app.workers.celery_app worker -Q detection -n detection@%h --concurrency 2
    start investigator backend celery -A app.workers.celery_app worker -Q investigations -n investigations@%h --concurrency 2
    start beat backend celery -A app.workers.celery_app beat --schedule "/tmp/tracelens-beat"
    sleep 4
    port=9101
    for service in gateway orders payments inventory; do
      SERVICE_NAME=$service start "$service" examples/shop uvicorn service:app --port $port --log-level warning
      port=$((port + 1))
    done
    start traffic examples/shop uvicorn traffic:app --port 9100 --log-level warning
    echo "API http://localhost:8000/api/docs  Logs in $RUN/" ;;
  stop) for f in "$RUN"/*.pid; do [ -e "$f" ] && kill -- "-$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done ;;
  status) for f in "$RUN"/*.pid; do n=$(basename "$f" .pid); kill -0 "$(cat "$f")" 2>/dev/null && echo "$n up" || echo "$n DOWN"; done ;;
  *) echo "usage: $0 start|stop|status"; exit 1 ;;
esac
