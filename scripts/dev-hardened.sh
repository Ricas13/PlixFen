#!/usr/bin/env bash
# Runs the web server locally the way the hardened Docker stack does: a separate non-superuser runtime role that is subject to row-level security, and a
# system role for platform actions. Use it to run the HTTP smokes (tests/*-web-smoke.ts) and the fuzzer against RLS without Docker.
# Needs a local PostgreSQL with the dev database and the two roles (the migration service creates them; for a throwaway database see apps/migrate/main.ts).
set -euo pipefail
export PGHOST=${PGHOST:-localhost} PGDATABASE=${PGDATABASE:-plixfen}
ADMIN_USER=${ADMIN_USER:-plixfen} ADMIN_PASSWORD=${ADMIN_PASSWORD:-plixfen}
PGUSER=$ADMIN_USER PGPASSWORD=$ADMIN_PASSWORD psql -qX -v ON_ERROR_STOP=1 -c "ALTER ROLE plixfen_runtime PASSWORD 'rt-local'" -c "ALTER ROLE plixfen_system PASSWORD 'sys-local'" \
  -c "GRANT USAGE ON SCHEMA public TO plixfen_runtime, plixfen_system" -c "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO plixfen_runtime, plixfen_system" \
  -c "GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO plixfen_runtime, plixfen_system"
pkill -f "apps/web/admin.ts" 2>/dev/null || true; sleep 1
exec env PGUSER=plixfen_system PGPASSWORD=sys-local PG_TENANT_USER=plixfen_runtime PG_TENANT_PASSWORD=rt-local PG_RUNTIME_ROLE=true LOG_ERROR_DETAIL=true node --experimental-strip-types apps/web/admin.ts
