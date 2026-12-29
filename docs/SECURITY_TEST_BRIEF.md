# Brief for an independent security test

Status: **not done.** This is the document to hand to a tester. The checks in this repository were written alongside the code, so they are not independent.

## What PlixFen is

A web portal for selling access to media servers. One installation holds several separate businesses (organisations). Inside one, an administrator sells to customers and can have resellers with customers of their own. Node.js and PostgreSQL, pages rendered on the server, one web process and one background worker.

| Role | Can | Must never |
|---|---|---|
| Platform operator | Run the installation, act as anyone below | Act as another operator |
| Administrator | Everything in their own organisation | See or change another organisation |
| Reseller | Their own customers, plans and payments | See the administrator's or another reseller's customers |
| Support staff | Look up customers and payments, answer problem reports | Change anything else, or act as someone |
| Customer | Their own account | See any other customer |

## In scope

The web portal, the worker, the read-only API (`/api/v1`), incoming payment webhooks, outgoing webhooks, custom domains, email links, and the Docker set-up with `compose.secure.yaml`.

## Out of scope

Stripe, PayPal, Plex, Jellyfin, Emby, Silo and Seerr themselves; denial of service by volume; social engineering; any installation with real customers. Live payments are disabled in this version: use Stripe and PayPal test accounts only.

## Set-up

1. Use a separate installation with made-up data: `compose.yaml` plus `compose.secure.yaml`, as described in README.md. The hardened overlay is the one to test, because it is the one meant for production.
2. Create two organisations. In the first: one administrator, two resellers, one support person, and two customers per seller. In the second: one administrator and one customer.
3. Give the tester a sign-in for every role, the source code, and `docs/OPERATIONS.md`. A test with source access finds more in the same time.
4. Send passwords separately from this document, and delete the installation afterwards.

## What to look at first

1. **Separation.** Read or change another organisation's data, by any route. Then the same between two sellers *inside* one organisation: that second boundary is enforced by application checks, not by the database, so it deserves the most time.
2. **Roles.** Reach a page or action above your role, including by unusual paths, methods and parallel requests. Support staff are meant to be refused by default.
3. **Acting as someone.** Escalate, act sideways, keep access after it ends, or do something it should block (passwords, erasure, exports, money).
4. **Sign-in.** Password reset, email verification and activation links; authenticator codes and recovery codes; asking for the password again before sensitive actions; session handling on custom domains.
5. **Money.** Get access without paying, or twice for one payment; forged or replayed webhooks; refunds and disputes; promotion codes; free trials; parallel checkouts.
6. **Refer a friend.** Earn free days without a real new paying customer. Known limit: one person with several genuine mailboxes and different internet connections is not detected.
7. **Requests PlixFen makes.** Media server addresses, outgoing webhooks, mail servers and custom domains: reach an internal address or leak a credential.
8. **Text people type.** Problem reports, service notices, names, plan titles, branding, imports, broadcast emails, exported spreadsheets, and the translated versions of customer pages (translation rewrites finished HTML, in `apps/web/i18n.ts`).
9. **Secrets.** Media server keys, mail passwords and webhook secrets in pages, logs, exports, backups, error messages or the diagnostics download.

## Already known

- Separation between sellers inside one organisation is not enforced by the database (see item 1).
- A media server keeps the email it was given when an account was created, even after the customer is erased in PlixFen.
- The web process and the worker hold the encryption keys: someone who controls the server can read the stored credentials.
- Outgoing webhooks look back 15 minutes; an event in a longer transaction could be missed. That is a reliability limit, not a leak.
- More in `docs/RELEASE_GATES.md`, under "Known unimplemented scope".

## What to ask for

- A written report: each finding with severity, the steps to repeat it, what it exposes, and a suggested fix.
- A list of what was tested and what was not, so that "nothing found" can be read correctly.
- Serious findings reported the same day, privately, never as a public GitHub issue.
- A second look after the fixes.

## Rules for the tester

- Written permission from the owner of the installation, with dates and addresses, before starting.
- Test installation only. Stop and report if real personal data appears.
- No lasting changes to third-party services.

## Choosing someone

Look for web application testing with source review, experience with systems that keep several businesses apart, and a sample report. A scanner alone will not cover items 1 to 6.
