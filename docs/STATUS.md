# Build status

Last updated: 28 September 2026, Google and Apple sign-in, new brand mark.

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
| Business registration | Any signed-in person can register a business with its first branch (address, landmark, phone, GPS or pasted map pin checked to be inside the chosen city), becomes its owner, and can add branches; business page shows review status | integration + screen render tests |
| Rider applications | Apply with phone, city, vehicle and plate (only vehicle types switched on, motorcycles at launch); re-apply after a rejection; rider page shows status | integration + screen render tests |
| Admin approvals | `/ops/businesses` and `/ops/riders` queues: approve or reject with a note, riders only after confirming in-person document checks; city-limited reviewers only see their cities; decisions are one-time, audited and emitted as events | integration tests |
| Delivery area and prices | `/ops/cities`: admins draw a circular delivery area (centre + radius), set simple prices (base fee, per km, minimum, optional maximum and surcharges for express, large and bulky), and open a city for pilot or live. A city cannot open without both. Price changes need a fresh authenticator code, keep older versions for history, and are audited | integration + screen render tests |
| Pricing engine | Pure, itemised fee calculation in whole kobo: distance billed per started 100 m, surcharges, min and max, service fee. Distance is straight line x 1.35 until a maps provider is connected | 9 unit tests |
| Delivery requests | Approved businesses that use delivery pick a branch, enter the customer's address, landmark, phone and map pin, and get a price worked out on the server (valid 15 minutes). Confirming creates the delivery once even if pressed twice, refuses changed details or drop-offs outside the area, and creates pickup and delivery codes (with a WhatsApp share link). The business sees a list of its deliveries and each one's progress | integration + screen render tests |
| Rider jobs (pilot) | Approved riders go online at `/rider` and see waiting jobs in their city (pickup area, drop-off area, trip length, fee; the customer's street and phone only after accepting). First to accept gets the job, one job at a time. Collect with the business's pickup code, complete with the customer's delivery code (5 wrong tries locks the job); proof of delivery, status history, audit and events are recorded. A rider can hand a job back before pickup with a reason. The page refreshes itself | integration + screen render tests |
| Business delivery tracking | The delivery page shows the rider's name, phone and vehicle once assigned, updates by itself, and lets the business cancel until the package is collected | integration + screen render tests |
| Maps | OpenStreetMap maps (Leaflet): tap to place a pin, with the delivery area drawn as a circle and an instant warning for pins outside it; branch pins can be moved from the business page; admins tap to set the area centre; delivery and rider job pages show pickup and drop-off on a map. Out-of-area errors say how far the pin is from the city centre | integration + screen render tests; checked in a production build |
| One role per account | An account is an admin, a business, or a rider, never two. Enforced by the database (migration 1200, which also closed the admin's own test business, cancelled its open deliveries and removed its rider record) and with clear messages in the app. New accounts choose "I have a business" or "I want to deliver"; signing in sends each person to their own area | pgTAP + integration + screen render tests |
| Simpler screens | One frame for every area (logo, Admin / Business / Rider label, Account); business area with Deliveries and Branches tabs, deliveries first; delivery page with a 4-step progress bar; rider job page step by step; account page for settings and sign out; new front page. Marketplace choice hidden until it exists | screen render tests; screenshots reviewed |
| Admin deliveries | `/ops/deliveries`: everything happening now or in the last 24 hours, stuck and locked jobs first, updating every 20 seconds. Admins can unlock codes, remove an unresponsive rider, or cancel before pickup, each with a recorded reason | integration + screen render tests |
| Google and Apple sign-in | "Continue with Google / Apple" on sign-in and sign-up. Each button appears only once that provider is switched on in Supabase (read from Supabase's public settings). Names from Google/Apple fill the profile (migration 1300) | unit + pgTAP; hand-off to Supabase checked locally. Needs provider setup in Supabase (Google: free; Apple: paid Apple Developer account) |
| Brand | New mark (a parcel with motion lines) and bold two-tone wordmark, used in every header, the browser tab icon, and phone home-screen icons (web app manifest) | screenshots reviewed |
| Business verification | New businesses request deliveries straight away, up to 5 a day, until an admin verifies them ("Verify" gives a Verified badge and removes the limit; "Block" stops them with a reason) | integration + screen render tests |
| Rider pay | Riders earn a share of each delivery fee (80% to start, set per city with the prices), fixed when the delivery is booked and shown on every job. Completing a delivery posts the earning to the double-entry ledger; riders see today, this week, what they're owed, completed jobs and payments on an Earnings tab. Admins record bank-transfer payouts on "Rider pay" (fresh authenticator code required; can't pay more than owed). "Not for me" hides a job from one rider | integration + screen render tests |
| Address search | "Search an address or landmark" above every map pin: pick a result and the pin jumps there, then fine-tune by tapping. Uses free OpenStreetMap search (Photon) near the delivery area, or Google Places automatically once GOOGLE_MAPS_SERVER_KEY is set. Signed-in people only | unit tests; checked in a browser with sample results |
| Live tracking | Riders' phones share their location while online (about every 15 seconds, only with the rider page open). Each delivery has a secret tracking link (/t/...) that the business sends with the WhatsApp message; the customer sees progress, the rider's first name and vehicle, and the rider on a map, only while the job is active. No phone numbers, codes, prices or street address on that page. Businesses see the rider on their delivery map too | integration + screen render tests; screenshot reviewed |
| Rider documents | Riders upload a face photo, ID/NIN slip, rider's permit, motorcycle papers (and optionally a guarantor form) from their phone; photos are shrunk on the phone, then go straight to a private Supabase Storage bucket through a one-time link. The server records a document only after checking the file arrived in the rider's own folder. Admins open documents with 5-minute private links (each view audited) and approve or reject with a reason the rider sees | integration tests (storage stand-in) + screen render tests; storage rules apply on Supabase only |
| Online payment (Paystack) | When Paystack keys are set, a confirmed delivery waits ("Waiting for payment") while the business pays on Paystack's page (card, bank transfer, USSD). It goes to riders only after Paystack confirms: by signed webhook (/api/webhooks/paystack, signature checked, each event stored once, amount and currency must match exactly) or by our server asking Paystack when the business returns. Payments and refunds are posted to the ledger (Paystack fees recorded). Cancelling a paid delivery before pickup refunds it in full; cancelling an unpaid one closes the payment page. Without keys, deliveries go to riders at once as before | integration tests with a stand-in Paystack and real signatures |
| Text messages (SMS) | When a delivery goes to riders, the customer gets a text with the tracking link and delivery code, and free online riders in the city get a "new job" text (at most one per 10 minutes). The customer gets another text at pickup. Texts are queued in the same transaction as the change, built at send time (codes are never copied into the queue), sent right after the response, and retried up to 3 times. Provider: Termii (dnd route). Without Termii keys, texts are recorded as "not set up yet" and not sent | integration tests with a stand-in provider |
| Admin money and history | Admin "Money" page: kept today / last 7 days / this month, owed to riders, unfinished refunds; a 14-day chart of what QuickReach kept; a day-by-day table (requested, delivered, fees, rider pay, kept, paid online, Paystack fees, refunds, paid to riders); every rider payment; refunds with failed or stuck ones flagged. Admin Deliveries shows each fee, the rider's pay and payment status. Riders get a History tab (every job taken, by day, with outcome and pay). Business delivery screens update themselves every 8 seconds and at once when reopened | integration + screen render tests; screenshots reviewed |
| Design system (start) | Colour tokens with dark mode, buttons, form fields with accessible errors, alerts, cards | used by all screens |

## Not built yet

Nothing below exists in working form. It is planned in the later phases.

- Phone number + SMS code sign-in (needs an SMS provider).
- Our own rate limiting on sign-in (Supabase's built-in limits apply for now).
- Automatic dispatch (offering each job to the best nearby rider). The pilot uses an open job list, by the owner's choice.
- Paying riders automatically by Paystack transfer (admins pay by bank transfer and record it for now).
- Tracking while the rider's phone screen is off (needs the mobile app); failed-delivery and return flow (riders call QuickReach for now); photo proof; 
- Push notifications and WhatsApp messages (SMS only for now).
- Products and the marketplace, customer ordering.
- Unpaid deliveries are not yet cancelled automatically after the payment page expires (they wait until the business pays or cancels).
- Operations center live deliveries list, live map, orders and exceptions.
- Domain services for placing orders, dispatch, payments and settlements.
- The outbox worker and scheduled jobs.
- A commercial map tile provider (the free OpenStreetMap tiles are for light pilot use only).
- Delivery zones with their own prices, drawn (non-circular) areas, and commission rates. The actual Ibadan area and prices are set by the owner in `/ops`.

## Needs a decision or outside advice before launch

- Legal and tax advice: NDPA data protection obligations and retention periods, VAT on platform fees, PCN/NAFDAC rules before any pharmacy features.
- Emails: Supabase's built-in email only delivers to the Supabase account owner's address and a few per hour. Before friends test, connect an email service (for example Resend) in Supabase.
- Accounts in the owner's name: Supabase, Vercel and Paystack test mode are created. Still needed: an SMS provider, Google Maps, and Paystack live mode (needs CAC documents).
- Each new migration must be applied to Supabase with the "Deploy database migrations" workflow after it is pushed.
