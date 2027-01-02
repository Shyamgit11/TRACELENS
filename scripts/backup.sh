#!/usr/bin/env bash
# Save the database to a file:   scripts/backup.sh backups/monday.dump
# Without Docker, set DATABASE_URL (postgresql://...) and it is used directly.
set -euo pipefail
file=${1:?usage: backup.sh FILE}
mkdir -p "$(dirname "$file")"
umask 077 # It holds password hashes and logs.
if [ -n "${DATABASE_URL:-}" ]; then
  pg_dump --format=custom --no-owner "$DATABASE_URL" >"$file.part"
else
  docker compose exec -T db pg_dump --format=custom --no-owner -U tracelens tracelens >"$file.part"
fi
mv "$file.part" "$file" # A stopped backup never looks finished.
echo "Saved $(du -h "$file" | cut -f1) to $file"
