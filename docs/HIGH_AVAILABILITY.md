# High availability: running PlixFen on several servers

PlixFen is built to run as several identical **nodes** (web app + worker) behind a load balancer, all sharing one PostgreSQL. Everything a
request needs lives in the database, so any node can serve any request and a node can be added, removed or lost without logging anyone out.

```
            customers / staff
                   │  HTTPS
        ┌──────────┴──────────┐
        │  load balancer ×2   │   HAProxy + keepalived, or your cloud load balancer
        └─┬─────────┬───────┬─┘   health check: GET /health
          │         │       │
      ┌───┴──┐  ┌───┴──┐ ┌──┴───┐
      │node 1│  │node 2│ │node 3│  app + worker on each server (deploy/ha/node.compose.yaml)
      └───┬──┘  └───┬──┘ └──┬───┘
          └─────────┼───────┘
        ┌───────────┴───────────┐
        │ highly available      │   managed HA PostgreSQL, or Patroni (primary + replicas)
        │ PostgreSQL            │
        └───────────────────────┘
```

## What is shared, and what changed to make this safe
| Concern | How it behaves across nodes |
|---|---|
| Sessions, CSRF tokens | Stored in PostgreSQL. A session works on every node; no sticky sessions needed. |
| Login, password-reset and registration throttles | Shared through PostgreSQL (`rate_limits`), so an attacker does not get N× the attempts on N nodes. |
| Database migrations | Run at start under a database lock; several nodes starting together is safe. |
| Background worker | Run one per node if you like: a database lock lets one sweep at a time and the others take over within seconds if it stops. |
| Encryption keys | Every node must use the same `AUTH_ENCRYPTION_KEY` and `MEDIA_ENCRYPTION_KEY`. The first node records a one-way fingerprint; a node with a different key **refuses to start** (`encryption_key_mismatch`). After a deliberate rotation use `npm run rotate-keys` (it updates the fingerprint), or set `ACCEPT_KEY_CHANGE=true` once. |
| Seller custom-domain cache | Per node, 30 seconds. A newly verified or removed domain may take up to 30 s to take effect on every node. |
| Live-stream actions, payments, webhooks | Handled by whichever node receives them; payment settlement is idempotent in the database, so a retried or duplicated webhook cannot double-count. |
| Files on disk | None. Nodes are stateless and read-only containers. |

## Failure behaviour
| What fails | What happens |
|---|---|
| A node dies | Health checks fail (6 s with the reference settings), the balancer stops sending traffic to it; other nodes continue. Customers keep their sessions. |
| A node is stopped or upgraded | It returns 503 on `/health` for `DRAIN_SECONDS` (default 5, set ≥ the balancer's detection time; the reference node file uses 10) while still serving in-flight requests, then exits. No dropped requests. |
| The database primary fails over | Connections to the old primary break. Idle connections are dropped and re-created; connection attempts are retried (≈0.25 s, 0.75 s, 2.25 s) and plain reads are retried once. Writes in flight at that instant fail (their outcome is unknown) and the customer retries; nothing is half-applied because every change is transactional. Expect a few seconds of errors until the new primary is promoted and the endpoint moves. |
| The load balancer fails | Run two (VRRP/keepalived virtual IP, or two DNS records with health-checked failover). |
| The worker is down on every node | Web traffic continues; background jobs (renewals, emails, reconciliation) pause and `/ready` and the heartbeat metric report it. |

`/health` is for load balancers (200 = database reachable and not draining). `/ready` additionally reports worker liveness and is for monitoring, not for load balancing.

## Setting it up
1. **Database.** Use a managed highly available PostgreSQL, or run Patroni (leader + replicas, automatic failover) with `deploy/ha/haproxy-postgres.cfg` giving every node one stable endpoint that always points at the primary. Size `max_connections` above `nodes × PG_POOL_MAX` (default 10 per node, 2 pools in hardened mode). Take regular backups and test restores: replication is not a backup (see `docs/OPERATIONS.md`).
2. **Each server.** Install Docker, copy `deploy/ha/.env.node.example` to `deploy/ha/.env.node`, give the node a unique `INSTANCE_ID` and its private `NODE_BIND` address, use the **same** keys, database and `PUBLIC_ORIGIN` everywhere, then:
   ```bash
   docker compose -f deploy/ha/node.compose.yaml --env-file deploy/ha/.env.node up -d --build
   ```
   On the very first node only, set `BOOTSTRAP_EMAIL` / `BOOTSTRAP_PASSWORD` for the first start, then remove them. Never publish port 3000 to the internet; only the load balancer should reach it.
3. **Load balancer.** Start from `deploy/ha/haproxy.cfg` (round robin by least connections, `/health` checks, `X-Forwarded-For`). Leave `TRUSTED_PROXY_HOPS=1` when exactly one proxy sits in front of the nodes (set it to the real number of proxies you control, otherwise client addresses can be spoofed).
4. **TLS.** Terminate at a cloud load balancer, or at HAProxy with your certificates. For sellers' **custom domains** you need certificates issued per domain: the single-server Caddy overlay (`compose.domains.yaml`) keeps certificates on local disk, so with several Caddy instances you must give them shared certificate storage (a shared volume or a Caddy storage plugin) or issue certificates at a managed edge service. Whichever you use, only issue for names that `GET /internal/tls-allowed?token=…&domain=…` approves.
5. **Monitoring.** Scrape `/metrics` on each node (token-protected) and alert on any node failing `/health`, no worker heartbeat, database connection errors, and certificate expiry.

## Rolling upgrades
Upgrade one node at a time: stop it (it drains), start the new version (it migrates the database under a lock), wait for `/health`, then do the next. Keep database migrations **additive for one release** (add columns/tables, do not drop or rename in the same release that stops using them) so nodes running the previous version keep working while others are upgraded.

## What is and is not tested here
Automated (`tests/ha-smoke.mjs`, runs in CI): separate server processes on one database share sessions, share login throttles, start concurrently, refuse mismatched encryption keys, and drain gracefully while the remaining node keeps serving. A dropped database connection was exercised by restarting PostgreSQL under a running node (it logged the loss, stayed up and kept answering). **Not tested here:** a real multi-server network, Patroni/managed-database failover timing, HAProxy/keepalived behaviour and shared TLS storage. Treat `deploy/ha/` as a reference to adapt and rehearse (kill a node, fail over the database, upgrade a node) before relying on it, and record the results in the sign-off ledger in `docs/CERTIFICATION.md`.
