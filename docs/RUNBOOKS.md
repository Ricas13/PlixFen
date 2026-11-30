# Runbooks: what to do when something breaks

Read `docs/OPERATIONS.md` for installation and `docs/HIGH_AVAILABILITY.md` for multi-server setups. This page is for the moment something is wrong.

## 1. Who gets told, and how
| Layer | What it catches | How you are told |
|---|---|---|
| **Built-in alerts** (platform → you) | Worker stopped, backups failed/stale, failed jobs, stuck notifications, reconciliation, database connections, stopped custom domains | Webhook (`ALERT_WEBHOOK_URL`, https; works with Slack/Discord/Teams-style hooks and pagers that accept JSON) and/or email (`ALERT_EMAIL_TO`). Critical alerts notify at once; warnings after 10 min (`ALERT_WARNING_AFTER_MIN`); reminders every 6 h (`ALERT_REPEAT_HOURS`) until someone acknowledges on **Platform → Needs attention**; one message when resolved. Set `ALERT_REQUIRE_BACKUPS=true` to be told if no backup was ever reported. |
| **Prometheus + Alertmanager** (`deploy/monitoring/`) | The same, plus nodes down, certificate expiry, and **the whole platform being down** | Alertmanager routes: critical → pager, warning → channel. |
| **External probe** | Everything down (the built-in alerts cannot deliver themselves then) | A probe outside your network hitting `/health` (blackbox exporter or a hosted uptime service). **This one is essential.** |

Decide before launch: who is on call, how they are reached at 3am, and who they escalate to. Write it in section 7.

## 2. Recovery targets
Pick targets, then check the "how" column actually delivers them. Defaults below describe what the repository gives you; improve the database layer to tighten them.

| Scenario | Data you can lose (RPO) | Time to recover (RTO) | What delivers it |
|---|---|---|---|
| One node lost | none | seconds–minutes | Several nodes behind the load balancer (HA guide) |
| Database primary lost | seconds–none with a replica and automatic failover; up to a day with only the nightly dump | minutes with failover; **1–several hours** restoring a dump | Managed/Patroni HA database; otherwise `scripts/backup-offsite.sh` nightly (timer in `deploy/`) |
| Database corrupted or deleted by mistake | up to a day (nightly dump). Minutes with WAL archiving / point-in-time recovery (pgBackRest or wal-g: not included, add it if a day is too much) | hours | Restore into a **new** database (`scripts/restore-drill.sh`), then switch over |
| Whole site / server loss | as above | hours | Rebuild from git + `.env` + latest offsite backup + **encryption keys** |
| Encryption keys lost | stored credentials (media/Stripe/PayPal/SMTP/TOTP secrets) are unrecoverable; customers and payments are intact | hours–days (people re-enter secrets) | Keep `AUTH_ENCRYPTION_KEY` / `MEDIA_ENCRYPTION_KEY` in a password manager **separate from the backups** |

**Measure your real RTO:** run the restore drill (section 5) on production-size data and write down how long it took. A target you have never timed is a guess.

## 3. Alert runbooks
Each section is linked from the alert. First: look at **Platform → Needs attention**, `docker compose logs --tail=200 app worker`, and `/ready`.

### Platform down
1. From outside: `curl -i https://your-domain/health`. 503 `draining` = a node is stopping (wait); no answer = load balancer or all nodes.
2. Load balancer healthy? Nodes healthy (`docker compose ps`, `docker compose logs app`)? Can nodes reach PostgreSQL (`pg_isready -h $PGHOST`)?
3. Database down → section 4 "Database". Disk full → free space (old logs, `docker system prune` is safe for unused images only), never delete the database volume.
4. Recent upgrade? → "Bad release" below.

### A node is down
It is out of rotation automatically. `docker compose logs app` on that node. `encryption_key_mismatch` = wrong key in its `.env`. Restart it; if it will not start, leave it out and rebuild it later.

### Worker stale
Renewals, emails and reconciliation are paused (customer access is not removed). `docker compose logs worker`, then `docker compose restart worker`. Repeated crash → read the first error line; a failing database connection is the common cause.

### Backups
`plixfen_backup_last_run_ok == 0` or stale: run `bash scripts/backup-offsite.sh` by hand and read the error (storage credentials, disk, network). Then verify with a restore drill. Do not delete old backups until a new one is verified.

### Failed jobs
Provisioning or reconciliation jobs against a media server failed. Operations screen of the affected workspace: read the error, check the server is reachable and its API key valid, then retry. Customers who paid keep their paid state; access is applied when the job succeeds.

### Payment differences
**Reconciliation** screen: compare with the processor dashboard. Missing events: wait for the PayPal contract sweep (15 min) or the processor sweep (12 h); still missing: fix manually and acknowledge with a note. Never edit payment rows by hand.

### Notifications stuck
Email/chat deliveries ended without a confirmed result (held, not resent). Check SMTP credentials/webhook URLs, then re-queue from the screen after confirming the customer did not get the message.

### Database connections
Too many connections: lower `PG_POOL_MAX`, add a pooler (PgBouncer in transaction mode is not supported because tenant isolation uses session settings; use session pooling), or raise `max_connections`. Find the culprit in `pg_stat_activity` (`application_name` shows the node).

### Custom domains stopped
DNS no longer matches. Tell the seller; the domain resumes by itself within 10 minutes of the records being fixed.

### Certificate expiring
Renewal failed. Caddy: check port 80 is reachable for the ACME challenge and `docker compose logs caddy`. Cloud/edge: renew there.

## 4. Disaster procedures
### Database
1. Stop writes: stop all app and worker containers.
2. If a replica/standby exists and is current, promote it and repoint `PGHOST`. Otherwise restore: `bash scripts/restore-drill.sh <backup.dump> plixfen_restore_<date>` (or the encrypted variant) into a **new** database.
3. Point the stack at the restored database (`PGDATABASE`), start one node, check `/health`, log in, open Reconciliation.
4. Payments made after the backup exist only at the processors: run reconciliation and re-issue missing settlements before telling customers it is fixed.

### Bad release
1. `bash scripts/upgrade.sh` already rolls the code back when no migration ran. Otherwise: `git checkout <previous>` and `docker compose up -d --build` (migrations are additive for one release, so the previous code works on the new schema).
2. Only if the data itself is damaged: restore the pre-upgrade backup (it is in `BACKUP_DIR`, default `/var/backups/plixfen`) per "Database".

### Payment or media provider outage
Nothing is suspended or deleted. Webhooks retry; reconciliation closes gaps afterwards. Tell affected sellers; check provider status pages.

### Suspected credential or key leak
Rotate (OPERATIONS §7), review `audit_events`, revoke the provider-side keys, tell affected sellers. For a leaked database dump, rotate the encryption keys **and** every provider secret: the dump contains them encrypted, but assume the keys may follow.

## 5. Drills (do these; an untested plan is a hope)
| When | Drill | Record |
|---|---|---|
| Monthly | Restore the latest offsite backup into a new database; log in to it; compare row counts | date, backup age, minutes taken |
| Quarterly | Kill one node during traffic; fail over the database (if HA); upgrade with `scripts/upgrade.sh` on staging including a deliberate failure | what was slow or surprising |
| Yearly | Rebuild everything from scratch on a clean server from git + `.env` + keys + backup | total hours = your real RTO |

## 6. Upgrading
`bash scripts/upgrade.sh <tag-or-commit>` takes a verified backup, deploys, waits for `/health`, and rolls the code back automatically if nothing was migrated. Keep migrations additive (a CI test enforces it; a deliberate destructive change needs a `-- destructive-approved:` comment explaining when the old code was retired).

## 7. Fill this in before launch
- On call (primary / backup):
- How they are reached out of hours:
- Escalation (who decides about customer communication, refunds, shutting the service):
- Status page / where customers are told about incidents:
- Where the offsite backups and the encryption keys are stored, and who can read them:
- Measured restore time (RTO) and the date measured:

## 8. Incident record (copy per incident)
Time detected / by whom / how · Impact (who, what, how long) · Cause · What was done, with times · Data affected · Customer and seller communication · What will change so it does not recur.
