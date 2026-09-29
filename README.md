# QuickReach

Commerce, fulfillment and delivery infrastructure, launching in Ibadan, Oyo State, Nigeria.

Businesses can sell on the QuickReach marketplace, keep selling on WhatsApp, Instagram, their own site or in store and use QuickReach only for delivery, or do both.

- Engineering constitution: [docs/CONSTITUTION.md](docs/CONSTITUTION.md)
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- What is built and what is not yet: [docs/STATUS.md](docs/STATUS.md)
- Picking up the project in a new session: [docs/HANDOVER.md](docs/HANDOVER.md)

## Stack

Next.js 16 (App Router) and TypeScript in one modular monolith, PostgreSQL 16 with PostGIS on Supabase, Tailwind CSS 4, Zod, Vitest, pgTAP.

## Getting started

Requirements: Node 22.12+, and for database work PostgreSQL 16 with PostGIS and pgTAP (or the Supabase CLI).

```bash
npm install
cp .env.example .env.local   # fill in development values; never commit real keys
npm run dev
```

## Checks

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript in strict mode |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm run check:boundaries` | Module boundaries and circular dependencies |
| `npm test` | Unit tests |
| `npm run test:db` | Rebuilds a local `*_test` database from the migrations and runs the pgTAP security and integrity suite |
| `npm run verify` | Everything except the database suite, then a production build |

`npm run test:db` uses `TEST_DATABASE_URL` (default `postgresql://postgres@localhost:54322/quickreach_test`) and refuses to touch any database that is not local or whose name does not end in `_test`.

## Database changes

Migrations live in `supabase/migrations` and are applied in filename order. Never edit a migration that has been deployed; add a new one.

Permissions, roles and status transitions are defined once in TypeScript (`src/modules/*`). After changing them, run `npm run db:generate-reference`. A unit test fails if the generated SQL and the TypeScript disagree.
