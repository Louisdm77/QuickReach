# Handover notes

Read this first when picking up QuickReach in a new session. It records what
lives only in past conversations: who the owner is, how they like to work,
decisions already made, and what is still open. What is built (and what is
not) is in [STATUS.md](STATUS.md); the rules are in
[CONSTITUTION.md](CONSTITUTION.md).

Last updated: 30 September 2026.

## The owner and how to work with them

- The owner is not a developer. Explain things simply, step by step, in plain
  words. Say what they need to click, and where.
- Never use the long dash character (U+2014) in anything written to the owner. Use commas,
  brackets or full stops instead.
- Never ask for, paste or repeat passwords, API keys or database connection
  strings in chat. Secrets live only in GitHub secrets, Vercel environment
  variables, and the Supabase and Paystack dashboards. The owner has been told
  not to send the Google sign-in client secret either.
- Just build what is asked, test it, ship it, then tell the owner in a few
  lines what changed and anything they must do. Ask only when a request is
  truly unclear or expensive to redo.
- Be honest about what is finished and what is not (keep STATUS.md true).
  Never present something mocked or untested as done.

## Product decisions already made

- Launch city: Ibadan, Oyo State, Nigeria. Money is naira (kobo in code).
- Four account types, chosen before sign-up: customer ("buy or send"),
  business, rider, and QuickReach staff (admin). One role per account.
- Riders pick jobs from an open job list (no automatic dispatch for the pilot).
  If a rider hands a job back, it returns to the list for other riders.
- Individuals can send packages (a customer account, paid online first).
- Payments go through Paystack. Riders and businesses withdraw their balance to
  their own bank account from inside the app (Paystack transfers). Admin pay
  pages focus on these in-app withdrawals; recording a manual bank payment is
  a secondary option.
- Look: Chowdeck-inspired, green, taxi-yellow and cream, **always light mode**
  (the owner removed dark mode on purpose). Phone tab bar at the bottom.
- Receivers see their delivery code in the app (tracking page), not from the
  business on WhatsApp.
- Tabs show "(n)" counts for things waiting.
- Phone notifications are web push (no app store app yet). iPhone users must
  "Add to Home Screen" first.
- Opening hours decide when a shop is open (no switch). Riders have no QR code
  and there is no in-app scanner (owner's choice); shops have a QR poster.
- Senders and businesses can choose a rider (kept for them 5 minutes).
- Customer service: in-app Help page (call, WhatsApp, email buttons plus chat
  style support conversations) and an admin Support inbox.
- Admin PDF money reports by day or date range, with the company name at the
  top (currently "QuickReach").

## Accounts (all in the owner's name)

- GitHub: repository `Louisdm77/QuickReach`. Pushing to `main` deploys.
- Vercel: hosts the app, deploys every push to `main`. Environment variables
  are set there (see `.env.example` for the names).
- Supabase: the database (Postgres with PostGIS), sign-in and file storage.
  There is a production project and a staging/preview project.
- Paystack: test mode for now. Live mode needs the company's CAC documents.
- Not set up yet: an SMS provider (Termii), Google Maps keys, an email service
  for sign-up emails (for example Resend, connected in Supabase).

GitHub secrets used by the workflows: `SUPABASE_DB_URL_PRODUCTION` and
`SUPABASE_DB_URL_STAGING` (values are never shown in chat).

## How changes are shipped

1. Make the change, following AGENTS.md and the constitution (modules only
   through their `index.ts`/`server.ts`, `authorize()` on protected actions,
   money as bigint, never edit a deployed migration).
2. Check locally: `npm run lint`, `npm run typecheck`,
   `npm run check:boundaries`, `npm test`, the database tests (below) and
   `npm run build`.
3. Commit to `main` and push. Check that GitHub CI (four checks) and the
   Vercel deployment turn green.
4. If there is a new file in `supabase/migrations`, tell the owner to run the
   **"Deploy database migrations"** workflow: GitHub, Actions tab, choose it,
   Run workflow. New features that need the migration will not work on the
   live site until then.
5. Update STATUS.md, then tell the owner plainly what changed and what they
   need to do.

Other workflow: **"Grant platform admin"** makes an account a QuickReach admin.

### Database tests in a cloud session

- Start a local database: `bash scripts/local-postgres.sh` (it can stop
  between turns; run it again if you get "connection refused").
- Integration tests:
  `TEST_DATABASE_URL=postgresql://postgres@localhost:54322/quickreach_test npx vitest run --no-file-parallelism`
- Security and integrity tests (pgTAP): `npm run test:db`
- Screen tests live in `src/app/screens.db.test.tsx` (they render pages
  against the real test database).
- Do not run Prettier over the project; it reformats files in a style the
  project does not use.

## Migrations so far

When adding a migration, also update `EXPECTED_MIGRATION` in
`src/platform/db/schema-version.ts` (a test fails otherwise). The admin
Overview then warns in red if the live database is behind the app.


Up to `20260930002200_hours_open_shops.sql` (reviews by businesses, shop hours,
sold out; default hours for existing shops; rider profile codes removed). The owner has confirmed running the deploy workflow for
migrations up to 1700. Assume 1800 onward may still need the owner to run the
workflow; ask them to run it if unsure (running it again is safe, it only
applies what is missing).

## When the live site misbehaves

- Open `/api/health` on the live site (no sign-in needed). It shows whether the
  database and sign-in service answer, the database connections, whether the
  migrations are current, and `pageErrors`: the last errors phones reported
  from the "Something went wrong" screen (cleaned of emails and numbers).
- `/api/diag` times the customer home page's database steps and lists what
  each database connection is doing (query shapes only). WebFetch caches a URL
  for a while, so a repeat check may show an old answer.
- An error screen with a "Reference" came from the server (Vercel logs have
  it). One without a reference happened in the browser; the page reloads
  itself once (usually a phone holding an old copy of the app after a deploy).

## Open items to raise with the owner

- The registered company name for the PDF report header (now "QuickReach").
- Test phone notifications on a real Android phone and on an iPhone added to
  the Home Screen.
- Set the support phone, WhatsApp, email and hours in Admin, Support.
- Support staff get no phone alert for new support conversations yet (only
  the Support tab count).
- Before real customers: SMS provider, email service, Paystack live mode,
  Google Maps keys, legal and tax advice (see STATUS.md).
- Android app (later, not started): options explained to the owner on
  29 Sept 2026. Suggested path: first package the existing site as a Play Store
  app (Trusted Web Activity), later add native rider background location and
  push (Capacitor plus Firebase) if needed. Owner needs a Google Play developer
  account (personal accounts need 12 testers for 14 days before release) and
  should settle the final web address first.
