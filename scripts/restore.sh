#!/usr/bin/env bash
# Replace the database with a backup:   scripts/restore.sh backups/monday.dump --yes
# Everything stored since the backup is lost. Stop api, worker, investigator and beat first.
set -euo pipefail
file=${1:?usage: restore.sh FILE --yes}
[ "${2:-}" = --yes ] || { echo "This deletes the current data. Add --yes to continue."; exit 1; }
# One transaction: a damaged file leaves the current data as it was.
options=(--clean --if-exists --no-owner --single-transaction --exit-on-error)
if [ -n "${DATABASE_URL:-}" ]; then
  pg_restore "${options[@]}" --dbname="$DATABASE_URL" "$file"
else
  docker compose exec -T db pg_restore "${options[@]}" -U tracelens -d tracelens <"$file"
fi
echo "Restored $file"
