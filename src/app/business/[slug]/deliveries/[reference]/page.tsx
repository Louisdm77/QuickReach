import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { coreEnv } from "@/platform/config/env";
import { currentRequestId } from "@/platform/request";
import { SIZE_OPTIONS } from "@/modules/logistics";
import { confirmDeliveryPayment, getOrganizationDelivery, REQUEST_RIDER_MINUTES, ridersToChoose } from "@/modules/logistics/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { businessRiderRating } from "@/modules/reviews/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card, DeliveryProgress, DeliveryStatusBadge, deliveryStatusLabel, MapView } from "@/ui";
import { ActionButton, AutoRefresh } from "../../../../_components/action-button";
import { cancelDeliveryAction, payForDeliveryAction, requestBusinessRiderAction } from "../../../delivery-actions";
import { RatingForm } from "../../../../_components/rating-form";
import { RiderPicker } from "../../../../_components/rider-picker";
import { Stars } from "../../../../_components/stars";
import { rateBusinessRiderAction } from "../../../../_lib/rating-actions";
import { sendTextsSoon } from "../../../../_lib/send-texts";

export const metadata: Metadata = { title: "Delivery" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function DeliveryPage({ params, searchParams }: PageProps<"/business/[slug]/deliveries/[reference]">) {
  sendTextsSoon(); // also retries any texts that failed earlier
  const { slug, reference } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const orNotFound = (error: unknown): never => {
    if (isAppError(error) && (error.kind === "not_found" || error.kind === "forbidden")) notFound();
    throw error;
  };
  const business = await getBusinessOverview(actor, slug).catch(orNotFound);
  const query = await searchParams;
  // Back from Paystack: ask Paystack directly whether it's paid (never trust the browser).
  let paymentCheck: Awaited<ReturnType<typeof confirmDeliveryPayment>> | "error" | null = null;
  if (query.payment === "return") {
    paymentCheck = await confirmDeliveryPayment(actor, business.id, reference, await currentRequestId()).catch(() => "error" as const);
  }
  const d = await getOrganizationDelivery(actor, business.id, reference).catch(orNotFound);
  const rating = d.status === "delivered" ? await businessRiderRating(actor, business.id, reference).catch(() => null) : null;
  const choice = d.status === "searching_for_driver" ? await ridersToChoose(actor, reference, { organizationId: business.id }).catch(() => null) : null;
  const dropoff = d.stops.find((s) => s.kind === "dropoff");
  const trackingUrl = `${coreEnv().APP_URL}/t/${d.trackingToken}`;

  return (
    <>
      <div className="flex flex-col gap-3">
        <Link href={`/business/${slug}`} className="text-sm font-medium text-primary">
          ← All deliveries
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">To {d.recipientName}</h1>
          <DeliveryStatusBadge status={d.status} />
        </div>
        <DeliveryProgress status={d.status} />
        <p className="text-sm text-fg-muted">
          {SIZE_OPTIONS.find((o) => o.value === d.sizeClass)?.label ?? d.sizeClass}
          {d.priority === "express" ? " · Express" : ""}
          {d.packageDescription ? ` · ${d.packageDescription}` : ""} · {format(fromDto(d.fee))} · {d.reference}
        </p>
      </div>

      {!["delivered", "cancelled", "returned", "dispute_resolved"].includes(d.status) && <AutoRefresh seconds={8} />}

      {paymentCheck === "paid" && d.status !== "pending" && (
        <Alert tone="success" title="Payment received">
          We&apos;re finding a rider now. Send your customer the tracking link below.
        </Alert>
      )}
      {d.status === "pending" && d.payment.status === "unpaid" && (
        <Card className="flex flex-col gap-3 border-primary/50">
          <p className="text-lg font-bold">Pay {format(fromDto(d.fee))} to send a rider</p>
          <p className="text-sm text-fg-muted">Pay by card, bank transfer or USSD on Paystack&apos;s secure page. A rider is sent as soon as the payment is confirmed. Deliveries not paid within an hour are cancelled automatically.</p>
          {query.payment === "retry" && <Alert tone="warning">We couldn&apos;t open the payment page. Please try again.</Alert>}
          {query.payment === "return" && paymentCheck !== "paid" && (
            <Alert tone="info">{paymentCheck === "failed" ? "The payment didn't go through. You can try again." : "We haven't received the payment yet. If you've paid, this page updates in a minute."}</Alert>
          )}
          <ActionButton action={payForDeliveryAction.bind(null, business.id)} hidden={{ reference: d.reference }} label="Pay now" pendingLabel="Opening payment page..." />
        </Card>
      )}
      {d.payment.status === "paid" && <p className="text-sm font-medium text-success">✓ Paid {d.payment.amountMinor ? format(fromDto({ amount_minor: d.payment.amountMinor, currency: d.fee.currency })) : ""}</p>}
      {d.payment.status === "refund_pending" && <Alert tone="info">Your refund is on its way. It can take a few days to reach your account.</Alert>}
      {d.payment.status === "refunded" && <Alert tone="success">Refunded in full.</Alert>}

      {d.missed && d.status === "failed" && (
        <Alert tone="warning" title="The rider can't reach your customer">
          {d.missed.reason}. Please call {d.recipientName} and ask them to come out. If nobody comes in about 10 minutes, the rider brings the package back to you.
        </Alert>
      )}
      {d.missed && d.status === "returning" && (
        <Alert tone="warning" title="Coming back to you">
          It couldn&apos;t be delivered ({d.missed.reason.toLowerCase()}). When the rider arrives, take the package back and give them your pickup code. The delivery fee
          isn&apos;t refunded, because the rider made the trip.
        </Alert>
      )}
      {d.missed && d.status === "returned" && <Alert tone="info" title="Returned to you">It couldn&apos;t be delivered: {d.missed.reason.toLowerCase()}.</Alert>}

      {query.created && (
        <Alert tone="success" title="Delivery booked">
          We&apos;re finding a rider. Send your customer the tracking link below: their delivery code is on it.
        </Alert>
      )}

      {d.pickupCode && (
        <Card className="flex flex-col gap-1">
          <p className="text-sm text-fg-muted">Pickup code</p>
          <p className="font-mono text-3xl font-bold tracking-widest">{d.pickupCode}</p>
          <p className="text-xs text-fg-muted">
            {d.status === "failed" || d.status === "returning" ? "Give it to the rider when they bring the package back." : "Give it to the rider when you hand over the package."}
          </p>
        </Card>
      )}

      {!["delivered", "cancelled", "returned", "dispute_resolved"].includes(d.status) && (
        <Card className="flex flex-col gap-2 text-sm">
          <p className="font-semibold">Tracking link for your customer</p>
          <p className="break-all rounded-[var(--radius-md)] bg-surface px-3 py-2 font-mono text-xs">{trackingUrl}</p>
          <p className="text-fg-muted">
            They see the rider on a map, and their delivery code (only they can see it; they give it to the rider when the package arrives). We also text it to them.
          </p>
          {dropoff && (
            <a
              className="font-bold text-primary underline"
              target="_blank"
              rel="noopener noreferrer"
              href={`https://wa.me/${dropoff.contactPhone.replace("+", "")}?text=${encodeURIComponent(
                `Hello ${d.recipientName}, your order from ${business.name} is on its way with QuickReach. Follow it here, and you'll see your delivery code to give the rider: ${trackingUrl}`,
              )}`}
            >
              Send the tracking link on WhatsApp
            </a>
          )}
        </Card>
      )}

      {rating?.canRate && rating.rating === null && (
        <RatingForm
          action={rateBusinessRiderAction.bind(null, business.id, d.reference)}
          pickers={[{ name: "rating", label: `How was the rider${rating.riderName ? `, ${rating.riderName}` : ""}?` }]}
          title="Rate the rider"
        />
      )}
      {rating?.rating != null && (
        <p className="flex items-center gap-2 text-sm">
          You rated {rating.riderName ?? "the rider"} <Stars rating={rating.rating} />
        </p>
      )}

      {choice && (
        <RiderPicker
          riders={choice.riders}
          requested={choice.requested}
          reference={d.reference}
          action={requestBusinessRiderAction.bind(null, business.id, business.slug)}
          minutes={REQUEST_RIDER_MINUTES}
        />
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
          d.handedBack ? (
            <Alert tone="info" title="The rider couldn't do this one">
              It&apos;s not cancelled: it went straight back to the other riders, and we&apos;re finding a new rider now. This page updates by itself.
            </Alert>
          ) : (
            <p className="text-sm text-fg-muted">Looking for a rider near you. This page updates by itself.</p>
          )
        )
      )}

      {d.stops.length > 0 && (
        <MapView
          center={{ latitude: d.stops[0]!.latitude, longitude: d.stops[0]!.longitude }}
          markers={[
            ...d.stops.map((st) => ({ latitude: st.latitude, longitude: st.longitude, label: st.kind === "pickup" ? "Pickup" : "Drop-off", tone: st.kind === "pickup" ? ("pickup" as const) : ("dropoff" as const) })),
            ...(d.riderPosition ? [{ latitude: d.riderPosition.latitude, longitude: d.riderPosition.longitude, label: "Rider", tone: "rider" as const }] : []),
          ]}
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

      <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-5 text-sm">
        <summary className="cursor-pointer font-semibold">Price details</summary>
        <div className="mt-3 flex flex-col gap-2">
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
        {d.payment.status === "not_required" && (
          <p className="text-xs text-fg-muted">During the pilot no payment is taken in the app; QuickReach will settle delivery fees with you separately.</p>
        )}
        </div>
      </details>

      <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-5 text-sm">
        <summary className="cursor-pointer font-semibold">Full history</summary>
        <ol className="mt-3 flex flex-col gap-1">
          {d.history.map((h, i) => (
            <li key={`${h.status}-${i}`} className="flex justify-between gap-3">
              <span>{deliveryStatusLabel(h.status)}</span>
              <span className="text-fg-muted">{time.format(h.at)}</span>
            </li>
          ))}
        </ol>
      </details>

      {d.canCancel && (
        <Card className="flex flex-col gap-2 text-sm">
          <p className="text-fg-muted">
            Changed your mind? You can cancel until the rider collects the package.{d.payment.status === "paid" ? " You'll get a full refund." : ""}
          </p>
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
    </>
  );
}
