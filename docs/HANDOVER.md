# Handover notes

Read this first when picking up Deliverr (formerly QuickReach) in a new session. It records what
lives only in past conversations: who the owner is, how they like to work,
decisions already made, and what is still open. What is built (and what is
not) is in [STATUS.md](STATUS.md); the rules are in
[CONSTITUTION.md](CONSTITUTION.md).

Last updated: 25 November 2026.

## 15 December 2026: bank accounts and business withdrawals

Live evidence (audit log, Supabase): three "payout_account.saved" events today
created no business account. Two causes: (1) Paystack returns the same
recipient code for the same bank account, and savePayoutAccount upserted on
(provider, recipient code), so a business saving a rider's bank account
updated the rider's row; (2) payout_accounts_one_default_org counted branch
rows, so no branch could save an account once the business had one. Fixed in
payments/withdrawals.ts (owner-scoped save) and migration 20261215210019.
Deploy order matters: the old code fails against the new index (its ON
CONFLICT has no matching constraint), so ship the code first, then apply the
migration. Business/branch sales now wait 24 hours (order_fulfilled journal
time) before withdrawal, like rider pay.

## 28 November 2026

Cancel alerts: when a job is cancelled (business cancelDelivery, sender
cancelMySend, admin opsCancelDelivery) the assigned rider gets a
"rider.job_cancelled" phone alert (pushRiderJobCancelled in logistics/notify.ts)
and, for 30 minutes, a "Job QD-... was cancelled by ..." box on the rider page
(getRiderDashboard().cancelledJob, CancelledNotice; OK hides it for that job on
that phone). When a business cancels a shop order's delivery, the customer gets
a "cancelled, full refund" alert (it already cancelled the order and refunded).
Phone alerts only reach phones with "Get alerts on this phone" turned on.
Fix (same day): the business and sender cancel actions now call sendTextsSoon();
before, their alerts sat queued until someone opened a busy page.

Businesses see new orders live: NewOrderWatcher (business/_components) in the
business layout calls checkNewOrdersAction every 20 s (newShopOrders in the
orders module), refreshes when the count changes and shows a banner for orders
placed after the newest known one. Owner noted alerts never came because no
business phone had push turned on (QR-YFJ2MJH is paid and still pending: the
business's cancel on 25 Nov never saved, during the freeze).

Account now has a layout (src/app/account/layout.tsx) holding its header, so the
header stays on screen while the page loads (it used to go blank with only
the spinner). Header data (area, tabs) is worked out there; AREA moved to
account/area.ts. Nothing else changed since the rollback below.

## 26 November 2026, 13:00: ROLLED BACK at the owner's request (read first)

The owner asked to go back to the version that was working. The code is now
exactly 0d08d47 (25 Nov morning, before that session) plus only the security
update (package.json and package-lock.json from b31966b: Next.js 16.4.6, sharp,
zod, source-map-js). Everything below from 25 and 26 Nov is in history and can
be brought back one piece at a time, each only with the owner's go-ahead:
forms point to missing fields (a11af60), notifications and bell (9372d02),
database time limits (2cafd21), proof-of-delivery photo (14b7393, plus its
migration 20261126002300, removed from the repo; if the owner ran it on
Supabase, the delivery-photos bucket exists and is unused), login service
time limit (80bb1bf), fresh connections after an idle pause (36947a4).

The freeze evidence gathered (below) still stands: pg_stat_activity during a
freeze showed an app connection "active" in ClientRead for minutes. If the
rolled-back version freezes too, that confirms it is not caused by any of the
new features, and 36947a4 is the first thing to bring back.

## 26 November 2026 (later): the freezes, cause found (dead connections)

The login-service fix below did NOT stop the freezes (no "login service" lines
in the logs during the next one). A pg_stat_activity snapshot taken WHILE
frozen showed the cause: an app connection "active", wait_event ClientRead,
for 3+ minutes, on a plain select. The database was waiting for the app, the
app for the database. Supabase's KB describes it: Vercel pauses the app
between requests; a postgres.js connection dies while paused; on resume the
next query goes down the dead connection and hangs (postgres.js has no query
timeout) until Vercel's limit. Fix (src/platform/db/client.ts): connections
not used for REUSE_WITHIN_MS (4 s) are not reused; the next db() opens fresh
ones and closes the old ones after their work finishes (30 s grace).
Rejected: max_pipeline 0 (postgres.js then refuses every sql.begin with
UNSAFE_TRANSACTION). Do not set statement_timeout as a connection startup
parameter: Supavisor rejects it. If freezes continue, get pg_stat_activity
WHILE frozen again.

## 26 November 2026: the freezes, first fix (login service time limit)

The freeze came back on 26 Nov (11:50 to 12:01) during a live delivery test
(rider and sender pages open). Vercel logs: only "Task timed out after 60
seconds", no database errors; a pg_stat_activity snapshot showed the database
idle. Every other outside call (Paystack, SMS, maps, push) had a time limit;
the Supabase login check (getClaims in src/proxy.ts and getSession) had none,
and supabase-js also retries a failed session refresh for up to 30 s. A stall
in Supabase Auth (free plan, small machine) therefore hung every signed-in
page while the database sat idle; public pages kept working; a redeploy
"fixed" it. Fix (src/platform/supabase/auth-fetch.ts): 5 s limit per call to
the login service, an overall deadline (proxy 3 s, page 6 s, then "try
again"), public pages treat a slow check as signed out, and every slow or
failed call is logged ("Supabase login service" in Vercel logs). Verified by
running the built app against a login service that never answers. If freezes
continue, search the Vercel logs for "login service". Notifications (eb58da4
revert) can be brought back once this has held for a while.

## 25 November 2026 (latest session): read this first

Shipped and live: forms point to what is missing (a11af60); security update
Next.js 16.4.6, sharp, zod, source-map-js (b31966b, needed for the CI audit
check); a database safety net (below).

Notifications and the bell (commit 9372d02) were shipped and REVERTED
(eb58da4): the app froze about 5 minutes after that deploy. Vercel logs: from
about 19:55 local every signed-in page hung until Vercel's 300 s timeout; one
query died with "canceling statement due to statement timeout" (57014). Public
pages and the database itself were fine. The rollback redeploy made it work
again. The notifications code passed all tests, including with ONE database
connection (max: 1 in platform/db/client.ts, set temporarily), so it is not
proven to be the cause: this matches the unexplained freezes of 29 Sept to
1 Oct (fresh deploy works, then hangs). Bring notifications back with
`git revert eb58da4` once the app has run a day without freezing on the
safety net, and only with the owner's go-ahead.

Safety net (25 Nov): withTransaction sets lock_timeout 5s, statement_timeout
15s and idle_in_transaction_session_timeout 20s (TRANSACTION_LIMITS), so a
stuck transaction can no longer hold locks for minutes; the root layout sets
maxDuration = 60 so a hung request fails in a minute and Vercel replaces the
server sooner. Tested in src/platform/db/limits.db.test.ts.

If it freezes again: ask the owner to run this in Supabase, SQL Editor, WHILE
it is frozen, and paste the result:
  select state, wait_event_type, wait_event, now() - xact_start as open_for,
         now() - state_change as in_state_for, left(query, 150) as query
  from pg_stat_activity where application_name like 'quickreach%'
  order by xact_start nulls last;
Also ask for the Vercel Logs (Error filter); Hobby keeps them about an hour.

Seen in those logs, still to fix with the owner: the live project reports
APP_ENV "staging", and DATABASE_URL uses the session pooler (5432; the code
switches it to 6543). Ask the owner to set APP_ENV=production and a 6543
DATABASE_URL in Vercel (never paste values in chat).

26 Nov: proof-of-delivery photos shipped (rider photo of the receiver with the
package + code; sender/business + staff see it for 90 days). Needs migration
20261126002300 run with the "Deploy database migrations" workflow before it
switches on. Photo files are hidden after 90 days but not deleted (needs the
Supabase service role key; ask the owner). The owner also wants the delivery
code removed from the tracking link and sent only by SMS once Termii is set
up (no SMS provider yet), and the business page wording fixed ("we also text
it to them" is not true without Termii).

Also open: admins blocking/unblocking any account (owner chose block only, no
delete). The mobile repo (quickreach-mobile) is a mock-up that does not start:
missing ProfileScreen, a bad import in TrackingScreen, react-native-screens
3.1 vs 3.31 expected for Expo 51.

## Where things stand (2 October 2026)

The app is now called **Deliverr** (renamed from QuickReach on 1 Oct; the repo,
web address and internal labels still say quickreach). Live site:
https://quickreach-three.vercel.app. The owner may continue from a different
Claude account: everything needed is in this repository, not in a chat.

Live and confirmed by the owner (in the order shipped): send-form step fix,
admin tabs with counts, delivery code only for the receiver, personal-send
code sharing, sold out, product options, opening hours, admin payment label,
several branches chosen at checkout, unpaid items cancelled after an hour,
choosing a rider, failed deliveries and returns, menu bars stay put.

Live, not yet confirmed by the owner:
- Servers moved to Dublin (vercel.json regions dub1), next to the Supabase
  database (West EU, Ireland). This is the fix for the freezes of 29 Sept to
  1 Oct (Supabase incident for clients in the Eastern US, where Vercel ran by
  default). The owner was asked to use the app through a full day; ask them
  whether it froze again. If it did: get the pg_stat_activity result while it
  is frozen (query further down) before changing any code.
- The Deliverr name, bolt logo and icons; Android link file and manifest.

Terms, Privacy and Refund pages are back (3 Oct, owner agreed): /terms,
/privacy, /refunds with the Deliverr name, small text and the support contact
block; linked from the landing footer and the sign-up form. Still drafts: a
lawyer must review them and the registered company name must be filled in.
/privacy is the privacy policy link for Google Play.
Reverted, do not bring back as is: the idle-connection change (a4f0ea6).
On hold: ratings and reviews.

Android app: the owner built the package on PWABuilder (package id
ng.deliverr.app). The .apk installed on one phone; two others said "problem
parsing the package" (likely the .aab was opened, a damaged download, or an
old Android version; not yet resolved). The upload key's SHA-256 fingerprint is in
src/app/.well-known/assetlinks.json/route.ts (added 3 Oct), so the app opens
without an address bar. STILL NEEDED later: Google Play's own app signing
fingerprint, once the app is uploaded to Play Console. Steps: docs/ANDROID.md.
iPhone: "Add to Home Screen" for now; a store app needs the hybrid
(Capacitor) route, not started.

Test day: the owner will test every feature with three friends (admin,
customer, business, rider). The first attempt failed because of the freeze.
A 52-step list was given to the owner in chat; it follows STATUS.md.

Name checks still open: Nigerian trademark search for "Deliverr" (a US
company used the name; CAC shows no Nigerian business with it), CAC
registration (also needed for Paystack live mode), a domain.

Automatic rider matching (3 Oct, owner's idea, refined together; live, not
yet confirmed by the owner): src/modules/logistics/auto-dispatch.ts. Owner
agreed to: nearest to the PICKUP, 3 riders at once, 30 seconds to answer,
open to all riders when nobody nearby takes it, the sender may choose a rider
after 1 minute, and the same for shop orders, business deliveries and sends.
No migration: offers are delivery_assignments rows with a
dispatch_decision_id; "open to everyone" is a dispatch_decisions row with
outcome no_candidates decided since the delivery's status_changed_at. There
is no background worker: advanceDispatch() runs from getRiderDashboard and
ridersToChoose (page refreshes). A rider needs the rider page open with
location on to be offered jobs first; others only see jobs once open to all.

Fees (3 Oct, owner agreed after seeing that Deliverr kept only 20% of the
delivery fee and paid Paystack's charge on the shop's item money, losing
money on large shop orders): service fee per order (pricing rule
"service_fee", SimplePriceSettings.serviceFeeMinor, set per city) and shop
commission (platform.settings key fees.shop_commission, read by
payments/fees.ts, written into the order quote's breakdown.commissionBps and
taken in recordOrderFulfilled into the platform "shop_commission" revenue
account). Riders stay at 80% of the delivery fee. Owner's intended values:
10% commission and N100 to N150 service fee; BOTH START AT ZERO and the owner
must set them (Admin, Money for commission; Admin, Cities for the service
fee). The owner asked whether the base fee should be theirs; advised against
(short trips would pay riders too little) and they agreed.

Next features, the owner picks one at a time by number (renumber from 1 each
time you show the list): email service, SMS provider, Paystack live mode,
Google Maps key and paid map tiles, sign-in rate limits, admin phone alert
for new support messages, admin live map and list, photo proof of delivery,
pay on delivery, delivery zones, shop QR poster, stock counts, different
hours per day and overnight hours, automatic payouts, phone-number sign-in,
WhatsApp messages, ratings (on hold), live updates in place of constant
refreshing, and a load test.

Lessons from 1 Oct: check status.supabase.com and vercel-status.com before
treating a freeze as a code bug; several deploys in one day made it harder
to tell what helped; reverting working code did not fix an outage.

## Rollback on 30 September 2026 (read this)

On 30 Sept the owner asked to go back to the code as it was on 29 Sept
(commit 5359772), because shop pages hung on loading and the admin "Verify
it's you" step stopped working after that day's changes. The code was restored
to 5359772 in a new commit (history kept: the 30 Sept work is in commits
32e1c8e to 76c1658 and can be brought back piece by piece).

Later on 30 Sept, ratings/reviews and choosing a rider were ported alone onto
the 29 Sept code (commit "Bring back ratings and reviews, and choosing a rider").
The owner said the app hung again soon after, so it was reverted too. Open
question: the hang may not be caused by any feature (each fresh deploy works
at first, then hangs later, which points at stale database connections on
Vercel; see the 30 Sept commits "Fresh database connections after an idle
pause"). If the 29 Sept code also starts hanging after some time, that is
the cause.

The two database migrations from 30 Sept were KEPT, because they are already
applied to the live database and deployed migrations are never removed:
`20260930002100_reviews_and_shop_extras.sql` and
`20260930002200_hours_open_shops.sql`. They only add things (reviews by
businesses, shop hours table, sold out flag); this code does not use them.
The live database is at 20260930002200. Running the deploy workflow again is
safe (nothing new to apply).

Rolled back (to redo carefully, one at a time, checking the live site after
each): returns after a failed delivery, tidy-up of unpaid items, delivery code
privacy changes, fuller default admin tabs, send screen blank fix, ratings and
reviews, shop options/sold out/opening hours, shop QR poster, choosing a rider,
sender sees both codes, steady nav, error screen and health page changes.

## How we add features now (owner's rule, 30 Sept 2026)

- One feature at a time, chosen by the owner from a numbered list.
- Write it fresh. Do NOT copy or port the rolled-back 30 Sept code
  (commits 32e1c8e to 76c1658, and the reverted "Bring back ratings..."
  commit); the owner believes the hang is in that code.
- Keep each change small and plain. Test, ship, tell the owner exactly what
  changed, then wait for them to confirm it works (and nothing hangs) before
  showing the list again for the next pick.

Done this way so far:
1. Send a package screen: a step no longer opens on empty space (hidden steps
   take no height; each step jumps to the top when shown).
2. Admin lists (Businesses, Riders, Support, Deliveries) open on the tab with
   the most in it unless a tab is picked; every tab shows its count and links
   with ?view= explicitly. Overview alerts link to the matching tab.
5. Delivery code only for the receiver: getOrganizationDelivery and
   listShopOrders return no delivery code; the business delivery page shows the
   pickup code and the tracking link (with the WhatsApp button) only. The
   customer's order page, the tracking link and the text still show it.
   Personal sends are unchanged (item 6 on the list).
6. Personal sends: the sender's page shows "<name>'s delivery code" with
   "send it to them" (says "we also text it" only when SMS is set up), a main
   WhatsApp button with the code and tracking link, and a text message (sms:)
   button. The send form wording no longer promises a text.
9a. Sold out: catalog.products.sold_out (column from migration 2100). Business
   "Mark as sold out" / "Back in stock" on each product; customers see it
   greyed with "Sold out" (listed last); priceItems refuses sold-out items.
9c. Opening hours decide when a shop takes orders (the open/close switch is
   gone). org.shop_hours (migration 2100; 2200 gave shops already selling Mon
   to Sat 8am to 8pm). Pure logic in catalog/hours.ts (Lagos time, no hours =
   closed, closing may be 24:00, no overnight). readHours(sql, ids) takes the
   connection explicitly: checkout passes its transaction (never db() inside a
   transaction). Saving hours also lists the shop (sells_on_marketplace = true).
   Tested with the pool at one connection.

Lists shown to the owner are renumbered from 1 each time (the chat renumbers
lists anyway, so gaps caused wrong picks).

Ratings (6a) were written fresh on 30 Sept evening and REVERTED the same
night: the owner said nothing worked after they went live. It is the second
time ratings coincided with the app hanging, and ratings are the only code
that reads engagement.reviews (changed by migration 2100). Suspect a lock
held on that table in the live database. The owner was asked to run, in the
Supabase SQL editor: select pid, state, now() - xact_start, left(query, 80)
from pg_stat_activity where pid in (select pid from pg_locks where relation =
'engagement.reviews'::regclass). Do not try ratings again until that is
understood. The code is in commit 4f6aae6.
Fix (1 Oct): admin Deliveries list said "Settled outside the app" for shop
order deliveries; it now uses the order's payment.
11 (1 Oct list). Several branches per shop: the owner wants the CUSTOMER to
   choose (not the app). Checkout input has branchId; with more than one open
   branch it's required (chosenBranch, same transaction) and part of the quote
   fingerprint. It's stored on the quote (pickup_branch_id), so the order,
   fulfilment and delivery use it. getShop returns branches; OrderView and the
   quote carry branchName. Shop card/page still show the first branch's area.
   Checkout hides an old total and shows a reminder when the branch changes.
3 (1 Oct list). Unpaid clean-up, written fresh: orders.expireUnpaidOrders and
   logistics.expireUnpaidDeliveries (logistics/unpaid.ts). One query to find
   items older than UNPAID_MINUTES (60) with no successful payment; for each,
   paidOrStillPaying asks Paystack WITHOUT holding a database connection
   (400/404 = never opened; network error = don't cancel); then one short
   transaction per item. Triggered from sendTextsSoon's after(), throttled by
   platform/settings claimInterval("tidy.unpaid", 300), 20 items and 25s max.
5 (1 Oct list). Choosing a rider, written fresh WITHOUT ratings (it never reads
   engagement.reviews): logistics/rider-choice.ts. A request is a
   delivery_assignments row 'offered' with offer_expires_at (5 min); it runs
   out lazily (every query checks offer_expires_at > now()), so no background
   job. acceptJob refuses others while held and closes all 'offered' rows;
   declineJob by the chosen rider reopens the job (alertFreeRiders) and
   notifies the booker (stage request_declined). Max 5 requests per delivery.
3 (1 Oct, second list). Failed deliveries and returns, written fresh:
   logistics/missed.ts (reasons, RETURN_WAIT_MINUTES=10, none for refused or
   unsafe), rider-jobs.ts reportCantDeliver / startReturn / confirmReturn (each
   one transaction; the refund is sent to Paystack after it commits).
   confirmDropoff works from "failed" (retry then deliver). "failed" and
   "returning" count as the rider's active job everywhere. Shop orders:
   order-deliveries.onOrderReturned cancels the order and payments.
   requestItemsRefund refunds the item money only (refund key :items).
2 (1 Oct, third list). Menu bar stays put: CSS only, overscroll-behavior-y:
   none on html and body (globals.css). The app frame itself was NOT changed
   (the 30 Sept version moved scrolling into an inner box; not repeated).
Connection fix (idle-release.ts, commit a4f0ea6) was shipped on 1 Oct and
   REVERTED the same day: the owner reported the app not loading after it.
   Code is back to b7887fb (= the confirmed menu-bar version d4fcbc4). The
   cause of the hangs is still unknown; when it happens, get the Supabase
   pg_stat_activity result (state, count, longest) while it is frozen.
Server region (1 Oct): the Supabase project is in West EU (Ireland). Vercel
   functions ran in the default Washington, D.C. (iad1), and Supabase had an
   open incident from 29 Sept, "Intermittent latency in Eastern US", hitting
   clients connecting from the Eastern US whatever the project region (its API
   gateway, used for sign-in checks, was also degraded). That matches the
   freezes since 29 Sept, including on code already confirmed working.
   vercel.json now sets "regions": ["dub1"] (Dublin, next to the database).
   Hobby plan allows one region. Do not move it back to the US.
Android app (1 Oct, branch android-app, NOT merged): owner picked it while
   waiting for the region test. Site-side prep only (manifest, assetlinks
   route, proxy skips /.well-known); the package is made by the owner on
   PWABuilder, see docs/ANDROID.md. Merge only after the owner confirms the
   Dublin region change held up for a day.
Rename (1 Oct, branch rename-deliverr, built on android-app, NOT merged):
   the owner renamed the app "Deliverr" and asked for a lightning bolt instead
   of the motion lines in the logo. Every on-screen "QuickReach" is now
   "Deliverr" (wordmark: "Deliver" + green "r"); icons, favicon and Apple icon
   redrawn; Android package id ng.deliverr.app. Left as they are on purpose:
   internal labels (logger service "quickreach", db application_name, test
   database names, the repo name) and the web address
   quickreach-three.vercel.app until a domain is bought. The database still
   names a user with no name "QuickReach user" (set by deployed migrations; a
   new migration can change it, rarely seen because sign-up needs a name).
   Owner to change: Paystack business name, SMS sender id when set up.
The old flaky test (notifications.db.test) is fixed (3 Oct): texts queued by
   other test files and earlier runs filled its 100-at-a-time send; its
   beforeAll now clears that backlog.
9b. Product options: extra catalog.product_variants per product (the main price
   stays the variant named 'Default', shown as "Regular"). Product form has an
   "Other sizes or choices" box, one "Name, price" per line (parseOptionLines);
   saving updates/adds matching variants and switches off removed ones (kept
   for old orders). Products are listed by their Default variant, options
   loaded in one query per page. Order lines read "Product (Option)".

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

Files up to `20260930002200_hours_open_shops.sql` (see the rollback note above; the code in use expects up to `20260929002000_support_and_push.sql`). The owner ran the deploy
workflow on 30 Sept and the live database has everything up to 2200. Ask them to run it after adding a new migration (running it again is safe, it only
applies what is missing).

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

## Database migration file names (18 Dec)

The repo's migration files must carry the **same version number the live database recorded**. Applying a migration with the Supabase MCP `apply_migration` tool (or the dashboard) stamps it with the current time, not the file's name, which made the "Supabase Preview" check fail. On 18 Dec five files were renamed or added to match production exactly (same SQL, checked). After applying a migration to production by any route other than the "Deploy database migrations" workflow, list the live versions (`supabase_migrations.schema_migrations`) and rename the file to the recorded version in the same PR.
