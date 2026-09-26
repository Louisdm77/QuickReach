# Architecture

This summarises how the code is organised. The full foundational plan (domain model, payments, dispatch, security, phases) is kept as a living document alongside this repository; the rules every change must follow are in [CONSTITUTION.md](CONSTITUTION.md).

## Shape

One Next.js application, organised as a modular monolith:

```
src/
  app/          routes only; thin, call module public APIs
  modules/      business domains, each with a public index.ts
    access/       permissions, roles, authorize(), city scoping
    identity/     sessions, actor loading, page guards, account input rules
    operations/   operations-center queries (overview, launch readiness)
    orders/       order state machine
    fulfillment/  fulfillment state machine
    logistics/    delivery state machine
    payments/     payment state machine
  platform/     domain-free infrastructure: money, errors, ids, logging,
                idempotency, state-machine engine, config, security headers
  db/           reference data shared between TypeScript and SQL
  ui/           design-system components (buttons, fields, alerts, cards)
  proxy.ts      request id, per-request CSP nonce, session refresh
supabase/
  migrations/   SQL schema, triggers, RLS policies, reference data
  tests/        pgTAP suite (local/CI only)
```

Boundaries are enforced in CI by dependency-cruiser (`.dependency-cruiser.cjs`): no circular imports, modules only import each other through `index.ts` (or `server.ts` for server-only code), and `platform` never imports a domain module.

Authentication uses Supabase Auth with httpOnly cookies (`@supabase/ssr`). The session only proves who someone is; what they may do comes from database roles loaded on every request into an `Actor` and checked with `authorize()`.

## Database

PostgreSQL schemas map to domains: `identity`, `geo`, `org`, `catalog`, `commerce`, `logistics`, `fleet`, `pricing`, `finance`, `engagement`, `platform`, plus `authz` for RLS helper functions.

Rules the database enforces on its own, so a bug in application code cannot break them:

- **Money** is `bigint` minor units plus a currency code. Order and settlement totals are checked by constraints.
- **Status changes** for orders, fulfillments, deliveries and payments must follow the state machine. A trigger rejects illegal jumps and writes a history row (with the actor and request id) for every change.
- **Deliveries** cannot be marked delivered without proof, cannot be failed without a recorded attempt, and cannot be assigned without an accepted offer. Only one rider can hold a job.
- **Payments** cannot be charged twice for the same order. Refunds cannot exceed what was paid, even under concurrent requests.
- **Ledger** journals must balance to zero per currency at commit. Ledger entries, histories and the audit log are append-only.
- **Webhooks** are stored once per provider event id; unverified payloads are rejected.
- **Tenant consistency**: composite foreign keys stop a row pointing at another organization's branch, order or product.

## Security model

- Browser clients (`anon`, `authenticated`) can only `SELECT`, and Row Level Security filters every row. There are no client write policies at all.
- All writes go through server-side domain services using the service role, which call `authorize(actor, permission, resource)` first. Identity and tenancy come from the verified session and database membership, never from ids sent by the client.
- Sensitive actions (refunds, payouts, role changes, pricing, API keys) require MFA within the last 15 minutes.
- Pages get a strict nonce-based Content-Security-Policy, HSTS, anti-framing and related headers.
- Logs are structured JSON with secrets and personal data redacted by field name.

## Markets

Ibadan is configured as data (`supabase/migrations/*_launch_market_config.sql`). No code refers to a city, state, country or currency by name. Service-area boundaries, zones, pricing rules and commission rates are deliberately not seeded: they come from operations and commercial decisions.
