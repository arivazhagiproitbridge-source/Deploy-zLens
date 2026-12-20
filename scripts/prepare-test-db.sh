#!/usr/bin/env bash
# Developer test helper: creates a scratch database with the Supabase stand-in + all migrations, for the backend tests.
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=pgrun scripts/prepare-test-db.sh zlens_api_test
set -e
DB=${1:-zlens_api_test}
P="psql -q -v ON_ERROR_STOP=1"
$P -d postgres -c "drop database if exists $DB" -c "create database $DB"
for f in supabase/tests/00_supabase_shim.sql supabase/migrations/*.sql; do $P -d "$DB" -f "$f" 2>&1 | grep -v NOTICE || true; done
echo "database $DB ready"
