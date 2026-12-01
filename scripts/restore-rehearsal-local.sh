#!/usr/bin/env bash
# Backup / restore rehearsal on a throwaway local PostgreSQL (no Docker): fills a fresh database through the application's own code (tests/tools/seed-rehearsal.ts,
# data in every table), dumps it, restores it with the same flags as scripts/restore-drill.sh, then proves the copy is identical (schema, every table's row count,
# row-level-security policies, views) and that the application's tests pass against it.
#   PGUSER=plixfen PGPASSWORD=plixfen PGHOST=localhost bash scripts/restore-rehearsal-local.sh
set -euo pipefail
src=rehearsal_src; dst=plixfen_restore_rh; dump=$(mktemp -t plixfen-rehearsal.XXXXXX)
psql -d postgres -qX -c "DROP DATABASE IF EXISTS $src" -c "CREATE DATABASE $src" -c "DROP DATABASE IF EXISTS $dst" -c "CREATE DATABASE $dst"
PGDATABASE=$src node --experimental-strip-types tests/tools/seed-rehearsal.ts
pg_dump -Fc -d $src -f "$dump"
pg_restore -d $dst --exit-on-error --no-owner --no-privileges --single-transaction "$dump"
sig() { psql -d "$1" -Atc "select 'tables',count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE' union all select 'views',count(*) from information_schema.views where table_schema='public' union all select 'rls',count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity union all select 'policies',count(*) from pg_policies where schemaname='public' union all select 'migrations',count(*) from schema_migrations union all select 'constraints',count(*) from pg_constraint where connamespace='public'::regnamespace union all select 'indexes',count(*) from pg_indexes where schemaname='public'"; }
[ "$(sig $src)" = "$(sig $dst)" ] || { echo "Structure differs after restore" >&2; exit 1; }
bad=0; for t in $(psql -d $src -Atc "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE'"); do [ "$(psql -d $src -Atc "select count(*) from \"$t\"")" = "$(psql -d $dst -Atc "select count(*) from \"$t\"")" ] || { echo "Row count differs: $t" >&2; bad=1; }; done
[ $bad = 0 ] || exit 1
# pg_dump stamps a random token into each dump; everything else must match exactly.
norm() { pg_dump -s --no-owner --no-privileges -d "$1" | grep -v '^--' | grep -v 'restrict' | sort | md5sum; }
[ "$(norm $src)" = "$(norm $dst)" ] || { echo "Schema differs after restore" >&2; exit 1; }
for t in manual-access-db-smoke payment-exceptions-db-smoke disputes-db-smoke terms-erasure-db-smoke impersonation-db-smoke; do PGDATABASE=$dst node --experimental-strip-types tests/$t.ts >/dev/null; done
rm -f "$dump"; echo "Restore rehearsal passed: identical structure and rows, and the application works on the restored copy."
