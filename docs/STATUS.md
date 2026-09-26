# Build status

Last updated: 26 September 2026, end of the foundation stage (phases 1 to 3).

## Done and tested

| Area | What exists | Tests |
| --- | --- | --- |
| Project | Next.js 16 + TypeScript strict, ESLint (no `any`, no `@ts-ignore`), module boundary checks, CI workflow, Dependabot | CI runs all checks |
| Money | Integer minor-unit arithmetic, basis-point rates, rounding modes, allocation, NGN formatting, safe wire format | 24 unit tests |
| Errors | Typed application errors and one safe mapping to HTTP responses (no stack traces or SQL leak) | unit tests |
| Platform | UUIDv7 and reference codes, idempotency fingerprints and replay decisions, redacting logger, validated environment config | unit tests |
| State machines | Order, fulfillment, delivery and payment machines with replay-safe transitions | unit tests |
| Authorization | Permission catalog, platform/organization/driver/customer roles, branch and city scoping, MFA step-up | unit tests |
| Database schema | Identity, geography (PostGIS), organizations and branches, catalog and inventory, orders, fulfillment, deliveries and dispatch records, fleet, pricing, payments, double-entry ledger, settlements and payouts, notifications, reviews, support, integrations, audit log | 59 pgTAP tests |
| Row Level Security | Enabled on every table; read-only policies per role; cross-tenant isolation proven for vendors, branch staff, riders, customers and city-scoped ops staff | pgTAP |
| Integrity rules | Illegal status jumps, missing proof of delivery, double assignment, double charging, over-refunding, unbalanced ledger journals, webhook replays all rejected by the database | pgTAP |
| Security headers | Nonce-based CSP, HSTS, anti-framing, permissions policy, request ids | unit tests + manual check |
| Launch config | Nigeria, Oyo State, Ibadan (status `planned`), vendor types, launch feature flags | pgTAP |

## Not built yet

Nothing below exists in working form. It is planned in the later phases.

- Sign-in, sign-up, sessions and MFA screens (phase 5). The database and `authorize()` are ready for them.
- Any user-facing screens beyond the holding page: customer app, vendor dashboard, rider app, admin operations center (phases 4 to 9).
- Domain services that write data (placing orders, creating deliveries, dispatch, payments, settlements).
- Paystack, SMS, maps and notification provider integrations.
- The outbox worker and scheduled jobs.
- Ibadan service-area boundary, delivery zones, delivery pricing and commission rates (need operations and commercial input).

## Needs a decision or outside advice before launch

- Legal and tax advice: NDPA data protection obligations and retention periods, VAT on platform fees, PCN/NAFDAC rules before any pharmacy features.
- Accounts in the owner's name: Supabase, Vercel and Paystack test mode are created. Still needed: an SMS provider, Google Maps, and Paystack live mode (needs CAC documents).
- The migrations have been tested on plain PostgreSQL + PostGIS. They have not yet been applied to the real Supabase project; the first run of the "Deploy database migrations" workflow will confirm it.
