#!/usr/bin/env bash
# Create .env from .env.example with random secrets. Never overwrites an existing file.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -e .env ] && { echo ".env already exists, leaving it alone"; exit 0; }
random() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1" || true; }
umask 077
sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(random 32)/" \
    -e "s/^TRACELENS_JWT_SECRET=.*/TRACELENS_JWT_SECRET=$(random 48)/" \
    -e "s/^TRACELENS_DEMO_PASSWORD=.*/TRACELENS_DEMO_PASSWORD=$(random 16)/" .env.example >.env
echo "Created .env. Your demo password is on the TRACELENS_DEMO_PASSWORD line."
