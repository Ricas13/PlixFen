# PlixFen

Docker-first media subscription management platform. v0.2 development build.

## Start

```sh
git clone https://github.com/Ricas13/PlixFen.git
cd PlixFen
cp .env.example .env
```

Set a unique POSTGRES_PASSWORD, BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD (at least 16 characters) in .env. Then:

```sh
docker compose up --build -d
docker compose logs -f app
```

Open http://localhost:3000 using an SSH tunnel for remote servers. The default bind is loopback. Bootstrap creates the first admin only if users is empty. Remove bootstrap credentials from .env and recreate the app after successful setup. Set COOKIE_SECURE=true behind HTTPS with the original Host header retained.

PostgreSQL data persists. The startup migration runner applies new schema migrations without deleting existing volumes. Never delete your volume to upgrade.

## Implemented

Database-connected health, first administrator bootstrap, salted scrypt passwords, opaque hashed session tokens, login/logout, CSRF checks, tenant-scoped admin reads and draft creation for servers, library groups, plans with server and library selections, audit events, iOS-inspired responsive pages and existing domain logic.

## Not production ready

No public registration, account recovery, MFA, full role management, public storefront, plan publishing, actual provider connections, subscription provisioning, reseller credit persistence or payments. The administrator UI only creates drafts. The application database role is still a development owner role; row-level security and least-privilege database roles remain outstanding. Login throttling is per process and this deployment is intended for one instance. Keep private and do not enter real customer data yet.

```sh
docker compose run --rm --no-deps app npm test
```

CI runs typechecking, domain/password tests and an authenticated Docker/PostgreSQL smoke test.
