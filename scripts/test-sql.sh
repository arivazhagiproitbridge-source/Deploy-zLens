#!/usr/bin/env bash
# Applies the Supabase stand-in + all migrations to a scratch DB and runs the SQL tests.
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=pgrun scripts/test-sql.sh
set -e
DB=zlens_sqltest
P="psql -q -v ON_ERROR_STOP=1"
$P -d postgres -c "drop database if exists $DB" -c "create database $DB"
for f in supabase/tests/00_supabase_shim.sql supabase/migrations/*.sql; do $P -d $DB -f "$f" 2>&1 | grep -v NOTICE || true; done
$P -t -A -d $DB -f supabase/tests/01_sql_tests.sql 2>&1 | grep -E "PASSED|ERROR|ASSERT"
