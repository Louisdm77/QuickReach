import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { getOperationsOverview, launchReadiness } from "@/modules/operations/server";
import { appliedMigration, EXPECTED_MIGRATION } from "@/platform/db";
import { Alert, Card } from "@/ui";
import { sendTextsSoon } from "../_lib/send-texts";

export const metadata: Metadata = { title: "Overview" };

const numberFormat = new Intl.NumberFormat("en-NG");

function Stat({ label, value, note, attention = false }: { label: string; value: number; note?: string; attention?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className={`text-2xl font-bold tabular-nums ${attention && value > 0 ? "text-warning" : ""}`}>{numberFormat.format(value)}</dd>
      {note && <dd className="text-xs text-fg-muted">{note}</dd>}
    </div>
  );
}

export default async function OpsOverviewPage() {
  sendTextsSoon(); // background jobs: queued messages and tidy-up
  const actor = await getActor();
  if (!actor) return null; // the layout already guarantees a staff actor

  const applied = await appliedMigration();
  const behind = applied !== null && applied < EXPECTED_MIGRATION;
  const behindAlert = behind ? (
    <Alert tone="danger" title="The live database needs updating">
      The app is newer than the database, so some pages will fail. On GitHub, open Actions, then &quot;Deploy database migrations&quot;, then Run workflow, and choose
      the database this site uses. (Database is at {applied}; the app needs {EXPECTED_MIGRATION}.)
    </Alert>
  ) : null;

  let overview;
  try {
    overview = await getOperationsOverview(actor);
  } catch {
    return (
      <>
      {behindAlert}
      <Alert tone="info" title="Nothing to show for your role yet">
        Your role&apos;s tools (support, compliance or finance) will appear here as they are built.
      </Alert>
      </>
    );
  }

  type Href = "/ops/businesses" | "/ops/riders" | "/ops/deliveries";
  const candidates: ({ text: string; href?: Href } | null)[] = [
    overview.businesses.pendingVerification > 0
      ? { text: `${overview.businesses.pendingVerification} new businesses to verify`, href: "/ops/businesses" as const }
      : null,
    overview.riders.pendingVerification > 0
      ? { text: `${overview.riders.pendingVerification} riders waiting for review`, href: "/ops/riders" as const }
      : null,
    overview.deliveries.unassigned > 0 ? { text: `${overview.deliveries.unassigned} deliveries waiting for a rider`, href: "/ops/deliveries" as const } : null,
    overview.deliveries.failedToday > 0 ? { text: `${overview.deliveries.failedToday} failed deliveries today`, href: "/ops/deliveries" as const } : null,
    overview.documentsAwaitingReview > 0 ? { text: `${overview.documentsAwaitingReview} rider documents to check`, href: "/ops/riders" as const } : null,
  ];
  const needsAttention = candidates.filter((x): x is { text: string; href?: Href } => x !== null);

  return (
    <div className="flex flex-col gap-6">
      {behindAlert}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Overview</h1>
          <p className="text-sm text-fg-muted">
            {overview.scope === "cities" ? "For your cities. " : ""}Updated{" "}
            {overview.generatedAt.toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })}.
          </p>
        </div>
      </div>

      <section aria-labelledby="attention-heading" className="flex flex-col gap-3">
        <h2 id="attention-heading" className="font-semibold">
          Needs attention
        </h2>
        {needsAttention.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {needsAttention.map((item) => (
              <li key={item.text}>
                <Alert tone="warning">
                  {item.href ? (
                    <Link href={item.href} className="font-medium underline underline-offset-4">
                      {item.text}
                    </Link>
                  ) : (
                    item.text
                  )}
                </Alert>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Nothing needs attention right now.</p>
        )}
      </section>

      <section aria-labelledby="today-heading" className="flex flex-col gap-3">
        <h2 id="today-heading" className="font-semibold">
          Today
        </h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Stat label="Deliveries requested" value={overview.deliveries.today} />
          <Stat label="Deliveries in progress" value={overview.deliveries.active} />
          <Stat label="Waiting for a rider" value={overview.deliveries.unassigned} attention />
        </dl>
      </section>

      <section aria-labelledby="network-heading" className="flex flex-col gap-3">
        <h2 id="network-heading" className="font-semibold">
          Businesses and riders
        </h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Stat label="Verified businesses" value={overview.businesses.active} note={`${overview.businesses.pendingVerification} not verified yet`} />
          <Stat label="Approved riders" value={overview.riders.active} note={`${overview.riders.pendingVerification} waiting for review`} />
          <Stat label="Riders online now" value={overview.riders.online} />
        </dl>
      </section>

      <section aria-labelledby="readiness-heading" className="flex flex-col gap-3">
        <h2 id="readiness-heading" className="font-semibold">
          Is each city ready?
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          {overview.cities.map((city) => {
            const items = launchReadiness(city, overview);
            const done = items.filter((i) => i.done).length;
            return (
              <Card key={city.id} className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-lg font-semibold">{city.name}</h3>
                  <span className="text-sm text-fg-muted">
                    {done} of {items.length} ready
                  </span>
                </div>
                <ul className="flex flex-col gap-2">
                  {items.map((item) => (
                    <li key={item.key} className="flex gap-3 text-sm">
                      <span aria-hidden className={item.done ? "text-success" : "text-fg-muted"}>
                        {item.done ? "✓" : "○"}
                      </span>
                      <span>
                        <span className="font-medium">{item.label}</span>
                        <span className="sr-only">{item.done ? " (done)" : " (not done)"}</span>
                        <br />
                        <span className="text-fg-muted">{item.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
