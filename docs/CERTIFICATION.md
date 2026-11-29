# Live certification runbook

**Status: no integration is live-certified.** The build environment has no provider accounts and its network blocks
these services, so nothing here has been run against real Stripe, PayPal, Jellyfin, Emby, Plex, Silo or Seerr. This
document lists exactly what is needed, and `npm run certify` collects the automated evidence. A passing report is
evidence for a human sign-off; it enables nothing. Payment adapters are hard-wired to Stripe **test mode** and the PayPal
**sandbox**; going live is a separate, reviewed code change made only after the sign-offs below.

## How to run
```bash
# Put sandbox/test values in the environment (never live keys; live keys are refused outright), then:
npm run certify -- stripe     # or paypal | jellyfin | emby | plex | silo | seerr | all
```
Reports are written to `certification-reports/` (git-ignored). Exit code 1 means a check failed. Checks without
configuration are reported as SKIP, and steps that need a person or a real client are listed as MANUAL.
Creating objects is off unless `CERTIFY_CREATE=1`.

## What you need to provide

| Integration | Accounts and access | Variables |
|---|---|---|
| Stripe (test) | A Stripe platform account in test mode with Connect enabled, one connected test account with charges enabled, a test secret key, a webhook endpoint pointing at your public HTTPS origin and its signing secret, Stripe CLI or dashboard access for replaying events and test clocks | `CERTIFY_STRIPE_TEST_KEY`, `CERTIFY_STRIPE_ACCOUNT`, `CERTIFY_STRIPE_WEBHOOK_SECRET`, `CERTIFY_PUBLIC_ORIGIN`, `CERTIFY_CREATE` |
| PayPal (sandbox) | A sandbox business account (the seller), a sandbox personal account (the buyer), an app with client id and secret, a webhook registered at `<origin>/webhooks/paypal/test/<merchant id>` for `PAYMENT.CAPTURE.COMPLETED` | `CERTIFY_PAYPAL_MERCHANT`, `_CLIENT`, `_SECRET`, `_WEBHOOK`, `CERTIFY_PUBLIC_ORIGIN` |
| Jellyfin / Emby | A disposable server you can restart, an API key with permission to administer users and sessions, one test user, at least one library, a real client to play from | `CERTIFY_JELLYFIN_URL` / `_KEY`, `CERTIFY_EMBY_URL` / `_KEY`, `MEDIA_ALLOWED_ORIGINS` |
| Plex | A server with Plex Pass (needed to terminate sessions), an admin token, a client to play from | `CERTIFY_PLEX_URL` / `_KEY`, `MEDIA_ALLOWED_ORIGINS` |
| Silo Server | A disposable instance and an admin API key; its API documentation (not publicly available to us) so the adapter can be verified against it | `CERTIFY_SILO_URL` / `_KEY` |
| Seerr / Jellyseerr | An instance linked to the test Jellyfin, an admin API key, the test user's Seerr id and Jellyfin id | `CERTIFY_SEERR_URL` / `_KEY`, `CERTIFY_SEERR_USER_ID`, `_JELLYFIN_ID`, `_USERNAME`, `SEERR_ALLOWED_ORIGINS` |

The PlixFen deployment under test also needs `MEDIA_ENCRYPTION_KEY`, the relevant `ENABLE_*_SANDBOX` flags and a public
HTTPS origin reachable by Stripe and PayPal.

## Automated checks (what the tool does)
- **Stripe**: connected account verified and charges-enabled; optional hosted test Checkout Session creation; webhook
  signature accepts a valid, correctly shaped settlement event and rejects a tampered one.
- **PayPal**: sandbox OAuth; webhook registration matches this origin and includes `PAYMENT.CAPTURE.COMPLETED`;
  optional sandbox order creation.
- **Media servers**: discovery (identity and libraries) and a read-only session listing.
- **Seerr**: API key is valid and administrative; the test user is found and identity-checked; the request quota is readable.

## Manual steps that cannot be automated (each needs evidence attached)
**Stripe**: pay a Checkout Session with `4242 4242 4242 4242` and confirm exactly one settlement; replay the webhook and
confirm no duplicate; refund and confirm one refund record and reduced entitlement; recurring with a test clock
(renewal, upgrade charging the prorated difference, scheduled downgrade, revert, failed payment `4000 0000 0000 0341`).
**PayPal**: approve as the buyer, confirm one settlement and no duplicate on webhook replay; subscription approval, a
billing cycle, cancel and failure; record exactly when a revised plan bills (needed before plan changes can be built).
**Jellyfin / Emby**: pause, resume, message and stop a playing session from Live streams and check each is audited; create or
attach a test account, confirm it sees only mapped libraries, suspend and restore; Jellyfin watchdog with N+1 sessions
(it is not a hard limit and must not be advertised as one); Emby staged-account adoption.
**Plex**: stop and message (terminates with the reason shown). Invitation and sharing stay "not implemented" until Plex documents an API.
**Seerr**: suspend and restore moves permissions 0 then REQUEST, quotas apply, an administrative user is reported protected.
**Migration**: a staged cutover, rollback and post-cutover recovery on disposable servers.

## Gates beyond the technical evidence (cannot be done by code)
- Stripe: live-mode Connect platform approval and a reviewed platform agreement; live webhook endpoint.
- PayPal: live approval for the seller model you use (partner or direct) and the live webhook.
- Tax: verified tax registration details before invoices are issued; legal review of invoice wording and your terms.
- Privacy: privacy notice covering the activity log (client addresses), retention set, data processing terms with providers.
- Operations: a restore drill on production-like data, alert routing for `/metrics`, an on-call owner.

## Sign-off ledger
Record one row per item when its evidence report is attached. Nothing is certified until a person signs.

| Item | Report | Signed by | Date | Result |
|---|---|---|---|---|
| Stripe one-time | | | | not certified |
| Stripe recurring and plan changes | | | | not certified |
| PayPal one-time | | | | not certified |
| PayPal recurring | | | | not certified |
| Jellyfin | | | | not certified |
| Emby | | | | not certified |
| Plex (discovery, terminate) | | | | not certified |
| Silo | | | | not certified |
| Seerr | | | | not certified |
| Migration | | | | not certified |
