#!/usr/bin/env bash
# Replace the database with a backup:   scripts/restore.sh backups/monday.dump --yes
# Everything stored since the backup is lost. Stop api, worker, investigator and beat first.
set -euo pipefail
file=${1:?usage: restore.sh FILE --yes}
[ "${2:-}" = --yes ] || { echo "This deletes the current data. Add --yes to continue."; exit 1; }
run() {
  if [ -n "${DATABASE_URL:-}" ]; then "$@"; else docker compose exec -T db "$@"; fi
}
umask 077
sql=$(mktemp)
trap 'rm -f "$sql"' EXIT
# The backup is read to its end first, so a damaged file stops here and changes nothing.
run pg_restore --no-owner --file=- <"$file" >"$sql"
# "pg_restore --clean" cannot drop partitioned tables, so the schema is replaced as a whole. It is
# one transaction: after any error, the current data is still there.
{
  echo 'SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
  cat "$sql"
} | run psql --quiet --single-transaction --set=ON_ERROR_STOP=1 --output=/dev/null \
  "${DATABASE_URL:-postgresql://tracelens@/tracelens}"
echo "Restored $file"
