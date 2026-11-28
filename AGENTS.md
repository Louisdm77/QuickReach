<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# QuickReach engineering rules

New session? Read `docs/HANDOVER.md` first: it has the owner's preferences, past decisions and how changes are shipped.

Read `docs/CONSTITUTION.md` before any major change; it is the permanent engineering constitution. The essentials:

- Modular monolith. Domain code lives in `src/modules/<domain>` and is imported only through its `index.ts`. `src/platform` never imports domain modules. `npm run check:boundaries` enforces this.
- The server is authoritative for prices, totals, payment status, delivery fees, statuses and ownership. Never trust ids, roles or amounts from the client.
- Every protected operation calls `authorize()` from `@/modules/access`. RLS is defense in depth, not the primary check.
- Money is `Money` from `@/platform/money` (bigint minor units). No floating point for money, anywhere.
- Status changes go through the state machines; the database enforces the same edges. After changing a machine or permission, run `npm run db:generate-reference`.
- Never edit a deployed migration. Add a new one.
- No `any`, `@ts-ignore` or disabled checks to make a build pass.
- Report exactly what is complete and what is not (`docs/STATUS.md`). Never present mocked functionality as finished.
