import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { type LookupHit, searchOrdersAndDeliveries } from "@/modules/operations/server";
import { format, fromDto } from "@/platform/money";
import { Alert } from "@/ui";

export const metadata: Metadata = { title: "Search" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** Find any shop order or delivery, from any time. */
export default async function OpsLookupPage({ searchParams }: PageProps<"/ops/lookup">) {
  const actor = await getActor();
  if (!actor) return null;
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim() : "";
  let hits: LookupHit[] = [];
  try {
    hits = q ? await searchOrdersAndDeliveries(actor, q) : [];
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include orders or deliveries.</Alert>;
  }
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Search</h1>
        <p className="text-sm text-fg-muted">
          Any shop order or delivery, from any time: order (QR-), delivery (QD-) or request (DR-) reference, Paystack payment reference, or the
          customer&apos;s or recipient&apos;s name, email or phone.
        </p>
      </div>
      <form action="/ops/lookup" method="get" role="search" className="flex flex-wrap gap-2">
        <input
          name="q"
          defaultValue={q}
          autoFocus
          minLength={3}
          placeholder="QR-7K2M9PX, 0803 123 4567, ada@example.com..."
          aria-label="Search orders and deliveries"
          className="min-w-64 flex-1 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <button type="submit" className="rounded-[var(--radius-md)] bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">
          Search
        </button>
      </form>
      {q && q.length < 3 && <p className="text-sm text-fg-muted">Type at least 3 characters.</p>}
      {q.length >= 3 && hits.length === 0 && (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">Nothing found for &quot;{q}&quot;.</p>
      )}
      {hits.length > 0 && (
        <ul className="flex flex-col gap-2">
          {hits.map((h) => (
            <li key={`${h.kind}-${h.reference}`}>
              <Link
                href={`/ops/lookup/${h.reference}`}
                className="flex flex-col gap-1 rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm hover:border-primary"
              >
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono font-semibold">
                    {h.kind === "order" ? "Order" : "Delivery"} {h.reference}
                  </span>
                  <span className="font-bold tabular-nums">{format(fromDto(h.amount))}</span>
                </span>
                <span className="text-fg-muted">
                  {h.from} · {h.city} · {h.customer ?? "Unknown customer"} · {h.status.replaceAll("_", " ")} · {time.format(h.at)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {hits.length === 50 && <p className="text-sm text-fg-muted">Showing the latest 50. Search for something more specific to narrow it down.</p>}
    </>
  );
}
