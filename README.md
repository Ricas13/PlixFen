# PlixFen

Docker-first development foundation for a multi-tenant media subscription management platform.

## Start

```sh
git clone https://github.com/Ricas13/PlixFen.git
cd PlixFen
cp .env.example .env
# Change POSTGRES_PASSWORD in .env before starting.
docker compose up --build -d
docker compose logs -f app
```

Open http://localhost:3000. For remote Docker hosts use an SSH tunnel or a properly authenticated reverse proxy; the default bind is loopback.

```sh
docker compose run --rm --no-deps app npm test
docker compose down
```

The PostgreSQL volume persists data. The initial SQL is executed on first database initialization only. Do not delete the volume to apply future migrations.

## Current scope

Responsive iOS-inspired development dashboard, plans, media servers and storefront with synthetic fixtures; read-only catalogue API; TypeScript entitlement validation, reseller grants, pricing, and migration preflight; initial tenant-scoped PostgreSQL schema. Checkout and all external operations are deliberately disabled. The web preview is not yet connected to PostgreSQL. Authentication, persistent CRUD, migrations runner, real provider integrations and payments remain to be implemented. Do not expose this preview publicly or enter real customer data.

CI runs the domain tests and Docker smoke test.
