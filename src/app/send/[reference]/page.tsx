import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { confirmSendPayment, getMySend, REQUEST_RIDER_MINUTES, ridersToChoose } from "@/modules/logistics/server";
import { coreEnv } from "@/platform/config/env";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { sendRatingState } from "@/modules/reviews/server";
import { formatPhoneNational } from "@/platform/phone";
import { currentRequestId } from "@/platform/request";
import { smsConfigured } from "@/platform/sms";
import { Alert, buttonClasses, deliveryStatusLabel } from "@/ui";
import { ActionButton, AutoRefresh } from "../../_components/action-button";
import { DeliveryChat } from "../../_components/delivery-chat";
import { DeliveryVoiceCall } from "../../_components/delivery-voice-call-provider";
import { customerOrGate } from "../../_components/customer-gate";
import { PageTitle } from "../../_components/app-shell";
import { CodeBox, RiderCard, TrackingHeadline, TrackingMap, TrackingPanel, TrackingSteps } from "../../_components/tracking-parts";
import { RatingForm } from "../../_components/rating-form";
import { Stars } from "../../_components/stars";
import { RiderPicker } from "../../_components/rider-picker";
import { sendTextsSoon } from "../../_lib/send-texts";
import { rateSendAction } from "../../_lib/rating-actions";
import { cancelSendAction, paySendAgainAction, requestSendRiderAction } from "../actions";

export const metadata: Metadata = { title: "Your package" };

/** One package: pay, codes, the rider, the map, and cancelling before pickup. */
export default async function SendDetailPage({ params, searchParams }: PageProps<"/send/[reference]">) {
  sendTextsSoon(); // the receiver's text, once paid (and retries of any that failed)
  const { reference } = await params;
  const { actor, gate } = await customerOrGate(`/send/${reference}`);
  if (!actor) return gate;
  const query = await searchParams;
  let paymentCheck: Awaited<ReturnType<typeof confirmSendPayment>> | "error" | null = null;
  // Back from Paystack: ask Paystack directly whether it's paid (never trust the browser).
  if (query.payment === "return") paymentCheck = await confirmSendPayment(actor, reference, await currentRequestId()).catch(() => "error" as const);
  const d = await getMySend(actor, reference).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const done = ["delivered", "cancelled", "returned", "dispute_resolved"].includes(d.status);
  // Personal-send rider ratings are optional page data; a review query must not hide delivery details.
  const rating = d.status === "delivered" ? await sendRatingState(actor, reference).catch(() => null) : null;
  const showRiderRating = Boolean(rating?.canRate && rating.riderName && rating.riderRating === null);
  // Choosing a rider is an extra: if it can't load, the page still shows.
  const choice = d.status === "searching_for_driver" ? await ridersToChoose(actor, reference).catch(() => null) : null;
  const trackingUrl = `${coreEnv().APP_URL}/t/${d.trackingToken}`;
  const dropoff = d.stops.find((s) => s.kind === "dropoff");
  // The receiver may not have Deliverr, so the sender passes their code on.
  const texted = smsConfigured();
  const forReceiver = `Hello ${d.recipientName}, I've sent you a package with Deliverr. Follow it here: ${trackingUrl}${
    d.dropoffCode ? `\n\nWhen the rider arrives with it, give them this delivery code: ${d.dropoffCode}` : ""
  }`;

  const sender = d.stops.find((s) => s.kind === "pickup");
  const markers = [
    ...d.stops.map((st) => ({ latitude: st.latitude, longitude: st.longitude, label: st.kind === "pickup" ? "Pickup" : d.recipientName, tone: st.kind === "pickup" ? ("pickup" as const) : ("dropoff" as const) })),
    ...(d.riderPosition ? [{ latitude: d.riderPosition.latitude, longitude: d.riderPosition.longitude, label: "Rider", tone: "rider" as const }] : []),
  ];

  return (
    <>
      {!done && <AutoRefresh seconds={8} />}
      <TrackingMap markers={markers} back={{ href: "/send", label: "Your packages" }} label="Map of the pickup, the drop-off and the rider" />
      <TrackingPanel>
        <TrackingHeadline kicker={`${d.status === "delivered" ? "Delivered to" : "To"} ${d.recipientName}`}>{HEADLINE[d.status] ?? deliveryStatusLabel(d.status)}</TrackingHeadline>
        <TrackingSteps status={d.status} />
        {showRiderRating ? (
          <RatingForm
            action={rateSendAction.bind(null, d.reference)}
            shopName="Deliverr"
            riderName={rating?.riderName ?? null}
            showShop={false}
            showRider
            heading="How was your delivery?"
          />
        ) : rating?.riderRating !== null && rating?.riderRating !== undefined ? (
          <div className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
            <h2 className="mb-1 font-semibold">Your rider rating</h2>
            <p className="text-sm">{rating.riderName ?? "Your rider"} <Stars rating={rating.riderRating} /></p>
          </div>
        ) : null}

        {paymentCheck === "paid" && d.status !== "pending" && (
          <Alert tone="success" title="Payment received">
            We&apos;re finding a rider now. Send {d.recipientName} their delivery code below: they give it to the rider when the package arrives.
          </Alert>
        )}
        {d.status === "pending" && (
          <div className="flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-fg bg-bg p-4">
            <p className="flex items-baseline justify-between">
              <span className="font-bold">Pay to send a rider</span>
              <span className="font-display text-2xl font-extrabold tabular-nums">{format(fromDto(d.fee))}</span>
            </p>
            {query.payment === "return" && paymentCheck !== "paid" && (
              <Alert tone="info">
                {paymentCheck === "failed" ? "The payment didn't go through. You can try again." : "We haven't received the payment yet. If you've paid, this page updates in a minute."}
              </Alert>
            )}
            <ActionButton action={paySendAgainAction} hidden={{ reference: d.reference }} label="Pay now" pendingLabel="Opening payment page..." />
            <p className="text-sm text-fg-muted">If it isn&apos;t paid within an hour, it&apos;s cancelled automatically.</p>
          </div>
        )}
        {d.payment.status === "refund_pending" && <Alert tone="info">Your refund is on its way. It can take a few days to reach your account.</Alert>}
        {d.payment.status === "refunded" && <Alert tone="success">Refunded in full.</Alert>}

        {d.rider && !done && ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"].includes(d.status) && (
          <>
            <DeliveryChat reference={d.reference} />
            <DeliveryVoiceCall reference={d.reference} />
          </>
        )}
        {d.rider ? (
          <RiderCard name={d.rider.name} photoUrl={d.rider.photoUrl} vehicle={d.rider.vehicle} phone={done ? null : d.rider.phone} ratingAverage={d.rider.ratingAverage} ratingCount={d.rider.ratingCount} profileHref={`/riders/${d.rider.driverId}?from=${encodeURIComponent(`/send/${d.reference}`)}`} />
        ) : (
          d.status === "searching_for_driver" &&
          (d.handedBack ? (
            <Alert tone="info" title="The rider couldn't do this one">
              It&apos;s not cancelled: it went straight back to the other riders, and we&apos;re finding a new rider now.
            </Alert>
          ) : (
            <p className="text-sm text-fg-muted">Finding a rider near you. This page updates by itself.</p>
          ))
        )}
        {choice && <RiderPicker riders={choice.riders} request={choice.request} reference={d.reference} action={requestSendRiderAction} minutes={REQUEST_RIDER_MINUTES} chooseAt={choice.chooseAt} canChoose={choice.canChoose} />}

        {d.missed && d.status === "failed" && (
          <Alert tone="warning" title="The rider is at the drop-off">
            {d.missed.reason}. Please call {d.recipientName} and ask them to come out. If nobody comes in about 10 minutes, the rider brings the package back to you.
          </Alert>
        )}
        {d.missed && d.status === "returning" && (
          <Alert tone="warning" title="Coming back to you">
            It couldn&apos;t be delivered ({d.missed.reason.toLowerCase()}). When the rider arrives, take the package and give them your pickup code below. The delivery fee
            isn&apos;t refunded, because the rider made the trip.
          </Alert>
        )}
        {d.missed && d.status === "returned" && <Alert tone="info" title="Returned to you">It couldn&apos;t be delivered: {d.missed.reason.toLowerCase()}. You can send it again any time.</Alert>}
        {d.status !== "pending" && d.pickupCode && (
          <CodeBox
            label="Pickup code"
            hint={d.status === "failed" || d.status === "returning" ? "Give it to the rider when they bring the package back" : "Give it to the rider when you hand over the package"}
            code={d.pickupCode}
            tone="plain"
          />
        )}
        {d.status !== "pending" && d.dropoffCode && (
          <CodeBox
            label={`${d.recipientName}'s delivery code`}
            hint={`Send it to ${d.recipientName}${texted ? " (we also text it)" : ""}. They give it to the rider when the package arrives.`}
            code={d.dropoffCode}
          />
        )}
        {!done && d.status !== "pending" && dropoff && (
          <div className="flex flex-col gap-2">
            <a
              className={buttonClasses("primary", true)}
              target="_blank"
              rel="noopener noreferrer"
              href={`https://wa.me/${dropoff.contactPhone.replace("+", "")}?text=${encodeURIComponent(forReceiver)}`}
            >
              {d.dropoffCode ? "Send the code and tracking link on WhatsApp" : "Send the tracking link on WhatsApp"}
            </a>
            <a className={buttonClasses("secondary", true)} href={`sms:${dropoff.contactPhone}?&body=${encodeURIComponent(forReceiver)}`}>
              Send by text message instead
            </a>
          </div>
        )}

        <div className="flex flex-col rounded-[var(--radius-lg)] border border-border bg-bg px-4 text-sm">
          {sender && <StopRow title="Pickup" line={[sender.line1, sender.area].filter(Boolean).join(", ")} landmark={sender.landmark} />}
          {dropoff && <StopRow title={`Drop-off: ${dropoff.contactName}`} line={[dropoff.line1, dropoff.area].filter(Boolean).join(", ")} landmark={dropoff.landmark} phone={formatPhoneNational(dropoff.contactPhone)} />}
          <div className="flex justify-between border-t border-border py-3">
            <span className="text-fg-muted">
              {d.packageDescription ?? "Package"} · {d.reference}
            </span>
            <span className="font-bold tabular-nums">{format(fromDto(d.fee))}</span>
          </div>
        </div>

        {d.canCancel && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-fg-muted">
              Changed your mind? You can cancel until the rider collects the package.{d.payment.status === "paid" ? " You'll get a full refund." : ""}
            </p>
            <ActionButton action={cancelSendAction} hidden={{ reference: d.reference }} label="Cancel this package" pendingLabel="Cancelling..." variant="secondary" />
          </div>
        )}
      </TrackingPanel>
    </>
  );
}

const HEADLINE: Partial<Record<string, string>> = {
  pending: "Waiting for payment",
  searching_for_driver: "Finding a rider",
  assigned: "A rider is coming to collect it",
  at_pickup: "The rider is at the pickup",
  picked_up: "Your rider has the package",
  in_transit: "Your rider has the package",
  failed: "The rider can't reach the receiver",
  returning: "Coming back to you",
  returned: "Returned to you",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function StopRow({ title, line, landmark, phone }: { title: string; line: string; landmark: string | null; phone?: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border py-3 last:border-b-0">
      <span className="font-bold">{title}</span>
      <span>{line}</span>
      {landmark && <span className="text-fg-muted">Landmark: {landmark}</span>}
      {phone && <span className="text-fg-muted">{phone}</span>}
    </div>
  );
}
