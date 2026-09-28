import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { SIZE_OPTIONS } from "@/modules/logistics";
import { getOrganizationDelivery } from "@/modules/logistics/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card, DeliveryStatusBadge, deliveryStatusLabel, MapView } from "@/ui";
import { ActionButton, AutoRefresh } from "../../../../_components/action-button";
import { cancelDeliveryAction } from "../../../delivery-actions";

export const metadata: Metadata = { title: "Delivery" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function DeliveryPage({ params, searchParams }: PageProps<"/business/[slug]/deliveries/[reference]">) {
  const { slug, reference } = await params;
  await requireSession(`/business/${slug}/deliveries/${reference}`);
  const actor = await getActor();
  if (!actor) return null;
  const orNotFound = (error: unknown): never => {
    if (isAppError(error) && (error.kind === "not_found" || error.kind === "forbidden")) notFound();
    throw error;
  };
  const business = await getBusinessOverview(actor, slug).catch(orNotFound);
  const [d, query] = await Promise.all([getOrganizationDelivery(actor, business.id, reference).catch(orNotFound), searchParams]);
  const dropoff = d.stops.find((s) => s.kind === "dropoff");

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-4 py-8">
      <header className="flex flex-col gap-2">
        <Link href={`/business/${slug}`} className="text-sm text-primary">
          ← {business.name}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">Delivery {d.reference}</h1>
          <DeliveryStatusBadge status={d.status} />
        </div>
        <p className="text-sm text-fg-muted">
          To {d.recipientName} · {format(fromDto(d.fee))}
        </p>
        <p className="text-sm">
          {SIZE_OPTIONS.find((o) => o.value === d.sizeClass)?.label ?? d.sizeClass}
          {d.priority === "express" ? " · Express" : ""}
          {d.packageDescription ? ` · ${d.packageDescription}` : ""}
        </p>
      </header>

      {!["delivered", "cancelled", "returned", "dispute_resolved"].includes(d.status) && <AutoRefresh seconds={20} />}

      {query.created && (
        <Alert tone="success" title="Delivery booked">
          We&apos;re finding a rider. Share the delivery code with your customer now.
        </Alert>
      )}

      {(d.pickupCode || d.dropoffCode) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {d.pickupCode && (
            <Card className="flex flex-col gap-1">
              <p className="text-sm text-fg-muted">Pickup code</p>
              <p className="font-mono text-3xl font-bold tracking-widest">{d.pickupCode}</p>
              <p className="text-xs text-fg-muted">Give it to the rider when you hand over the package.</p>
            </Card>
          )}
          {d.dropoffCode && (
            <Card className="flex flex-col gap-1">
              <p className="text-sm text-fg-muted">Delivery code</p>
              <p className="font-mono text-3xl font-bold tracking-widest">{d.dropoffCode}</p>
              <p className="text-xs text-fg-muted">Send it to your customer. They tell the rider when they receive the package.</p>
              {dropoff && (
                <a
                  className="mt-1 text-sm font-medium text-primary underline"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={`https://wa.me/${dropoff.contactPhone.replace("+", "")}?text=${encodeURIComponent(
                    `Hello ${d.recipientName}, your order from ${business.name} is on its way with QuickReach (delivery ${d.reference}). When the rider arrives, give them this code: ${d.dropoffCode}`,
                  )}`}
                >
                  Send on WhatsApp
                </a>
              )}
            </Card>
          )}
        </div>
      )}

      {d.rider ? (
        <Card className="flex flex-col gap-1 text-sm">
          <p className="text-fg-muted">Your rider</p>
          <p className="text-base font-semibold">{d.rider.name}</p>
          {d.rider.vehicle && <p>{d.rider.vehicle}</p>}
          {d.rider.phone && (
            <a className="font-medium text-primary underline" href={`tel:${d.rider.phone}`}>
              Call {formatPhoneNational(d.rider.phone)}
            </a>
          )}
        </Card>
      ) : (
        d.status === "searching_for_driver" && (
          <p className="text-sm text-fg-muted">Looking for a rider near you. This page updates by itself.</p>
        )
      )}

      {d.stops.length > 0 && (
        <MapView
          center={{ latitude: d.stops[0]!.latitude, longitude: d.stops[0]!.longitude }}
          markers={d.stops.map((st) => ({ latitude: st.latitude, longitude: st.longitude, label: st.kind === "pickup" ? "Pickup" : "Drop-off", tone: st.kind === "pickup" ? "pickup" : "dropoff" }))}
          fit
          label="Map of pickup and drop-off"
          className="h-56"
        />
      )}

      <Card className="flex flex-col gap-3 text-sm">
        {d.stops.map((s) => (
          <div key={s.kind}>
            <p className="font-semibold">{s.kind === "pickup" ? `Pickup: ${d.branchName ?? s.contactName}` : `Drop-off: ${s.contactName}`}</p>
            <p>
              {s.line1}
              {s.area ? `, ${s.area}` : ""}
            </p>
            {s.landmark && <p className="text-fg-muted">Landmark: {s.landmark}</p>}
            {s.instructions && <p className="text-fg-muted">Note: {s.instructions}</p>}
            <p className="text-fg-muted">
              {formatPhoneNational(s.contactPhone)} ·{" "}
              <a className="text-primary underline" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${s.latitude},${s.longitude}`}>
                map
              </a>
            </p>
          </div>
        ))}
      </Card>

      <Card className="flex flex-col gap-2 text-sm">
        <h2 className="font-semibold">Price</h2>
        {d.breakdown.map((l) => (
          <p key={l.label} className="flex justify-between">
            <span>{l.label}</span>
            <span className="tabular-nums">{format(fromDto(l.amount))}</span>
          </p>
        ))}
        <p className="flex justify-between border-t border-border pt-2 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{format(fromDto(d.fee))}</span>
        </p>
        <p className="text-xs text-fg-muted">During the pilot no payment is taken in the app; QuickReach will settle delivery fees with you separately.</p>
      </Card>

      <Card className="flex flex-col gap-2 text-sm">
        <h2 className="font-semibold">Progress</h2>
        <ol className="flex flex-col gap-1">
          {d.history.map((h, i) => (
            <li key={`${h.status}-${i}`} className="flex justify-between gap-3">
              <span>{deliveryStatusLabel(h.status)}</span>
              <span className="text-fg-muted">{time.format(h.at)}</span>
            </li>
          ))}
        </ol>
      </Card>

      {d.canCancel && (
        <Card className="flex flex-col gap-2 text-sm">
          <p className="text-fg-muted">Changed your mind? You can cancel until the rider collects the package.</p>
          <ActionButton
            action={cancelDeliveryAction.bind(null, business.id, slug)}
            hidden={{ reference: d.reference }}
            label="Cancel this delivery"
            pendingLabel="Cancelling..."
            variant="secondary"
            fullWidth={false}
          />
        </Card>
      )}
    </main>
  );
}
