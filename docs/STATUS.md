# Build status

Last updated: 27 September 2026, accounts and admin access (phases 4 and 5, first part).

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
| Accounts | Sign up with email and password, email confirmation, sign in, sign out, forgot and reset password; a QuickReach profile is created automatically for every new login | unit + pgTAP; live flow to be confirmed on staging |
| Two-step verification | Authenticator-app (TOTP) setup and verification; required for all QuickReach staff before the operations center opens | unit; live flow to be confirmed on staging |
| Admin access | Operations center at `/ops`: 404 for anyone without a staff role; owner made super admin with the "Grant platform admin" GitHub workflow (audited) | integration tests |
| Operations overview | Live counts (orders, deliveries, riders, businesses, documents to review), "needs attention" list, and per-city launch readiness, all read from the database and limited to the staff member's cities | integration tests against a real database |
| Design system (start) | Colour tokens with dark mode, buttons, form fields with accessible errors, alerts, cards | used by all screens |

## Not built yet

Nothing below exists in working form. It is planned in the later phases.

- Phone number + SMS code sign-in (needs an SMS provider).
- Our own rate limiting on sign-in (Supabase's built-in limits apply for now).
- Operations center sections beyond the overview (live map, orders, riders, businesses, exceptions), customer app, business dashboard, rider app.
- Domain services that write data (placing orders, creating deliveries, dispatch, payments, settlements).
- Paystack, SMS, maps and notification provider integrations.
- The outbox worker and scheduled jobs.
- Ibadan service-area boundary, delivery zones, delivery pricing and commission rates (need operations and commercial input).

## Needs a decision or outside advice before launch

- Legal and tax advice: NDPA data protection obligations and retention periods, VAT on platform fees, PCN/NAFDAC rules before any pharmacy features.
- Emails: Supabase's built-in email only delivers to the Supabase account owner's address and a few per hour. Before friends test, connect an email service (for example Resend) in Supabase.
- Accounts in the owner's name: Supabase, Vercel and Paystack test mode are created. Still needed: an SMS provider, Google Maps, and Paystack live mode (needs CAC documents).
- The migrations have been tested on plain PostgreSQL + PostGIS. They have not yet been applied to the real Supabase project; the first run of the "Deploy database migrations" workflow will confirm it.
