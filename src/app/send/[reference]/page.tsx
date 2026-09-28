import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { confirmSendPayment, getMySend } from "@/modules/logistics/server";
import { coreEnv } from "@/platform/config/env";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { currentRequestId } from "@/platform/request";
import { Alert, Card, DeliveryProgress, DeliveryStatusBadge, MapView } from "@/ui";
import { ActionButton, AutoRefresh } from "../../_components/action-button";
import { PageTitle } from "../../_components/app-shell";
import { customerOrGate } from "../../_components/customer-gate";
import { sendTextsSoon } from "../../_lib/send-texts";
import { cancelSendAction, paySendAgainAction } from "../actions";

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
  const trackingUrl = `${coreEnv().APP_URL}/t/${d.trackingToken}`;
  const dropoff = d.stops.find((s) => s.kind === "dropoff");

  return (
    <>
      {!done && <AutoRefresh seconds={8} />}
      <PageTitle back={{ href: "/send", label: "Your packages" }} sub={`${d.packageDescription ?? "Package"} · ${format(fromDto(d.fee))} · ${d.reference}`}>
        To {d.recipientName}
      </PageTitle>
      <div className="flex flex-col gap-3">
        {d.status === "pending" ? (
          <span className="w-fit rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning">Waiting for payment</span>
        ) : (
          <DeliveryStatusBadge status={d.status} />
        )}
        {d.status !== "pending" && <DeliveryProgress status={d.status} />}
      </div>

      {paymentCheck === "paid" && d.status !== "pending" && (
        <Alert tone="success" title="Payment received">
          We&apos;re finding a rider now. {d.recipientName} gets a text with a tracking link and their delivery code.
        </Alert>
      )}
      {d.status === "pending" && (
        <Card className="flex flex-col gap-3 border-primary/50">
          <p className="text-lg font-bold">Pay {format(fromDto(d.fee))} to send a rider</p>
          {query.payment === "return" && paymentCheck !== "paid" && (
            <Alert tone="info">
              {paymentCheck === "failed" ? "The payment didn't go through. You can try again." : "We haven't received the payment yet. If you've paid, this page updates in a minute."}
            </Alert>
          )}
          <ActionButton action={paySendAgainAction} hidden={{ reference: d.reference }} label="Pay now" pendingLabel="Opening payment page..." />
        </Card>
      )}
      {d.payment.status === "refund_pending" && <Alert tone="info">Your refund is on its way. It can take a few days to reach your account.</Alert>}
      {d.payment.status === "refunded" && <Alert tone="success">Refunded in full.</Alert>}

      {d.status !== "pending" && (d.pickupCode || d.dropoffCode) && (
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
              <p className="text-xs text-fg-muted">We text it to {d.recipientName}. They give it to the rider when they receive the package.</p>
              {dropoff && (
                <a
                  className="mt-1 text-sm font-medium text-primary underline"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={`https://wa.me/${dropoff.contactPhone.replace("+", "")}?text=${encodeURIComponent(
                    `Hello ${d.recipientName}, I've sent you a package with QuickReach. Follow it here: ${trackingUrl}\n\nWhen the rider arrives, give them this code: ${d.dropoffCode}`,
                  )}`}
                >
                  Also send on WhatsApp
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
        d.status === "searching_for_driver" &&
        (d.handedBack ? (
          <Alert tone="info" title="The rider couldn't do this one">
            It&apos;s not cancelled: it went straight back to the other riders, and we&apos;re finding a new rider now.
          </Alert>
        ) : (
          <p className="text-sm text-fg-muted">Finding a rider near you. This page updates by itself.</p>
        ))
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
            <p className="font-semibold">{s.kind === "pickup" ? "Pickup" : `Drop-off: ${s.contactName}`}</p>
            <p>
              {s.line1}
              {s.area ? `, ${s.area}` : ""}
            </p>
            {s.landmark && <p className="text-fg-muted">Landmark: {s.landmark}</p>}
            <p className="text-fg-muted">{formatPhoneNational(s.contactPhone)}</p>
          </div>
        ))}
      </Card>

      {d.canCancel && (
        <Card className="flex flex-col gap-2 text-sm">
          <p className="text-fg-muted">
            Changed your mind? You can cancel until the rider collects the package.{d.payment.status === "paid" ? " You'll get a full refund." : ""}
          </p>
          <ActionButton action={cancelSendAction} hidden={{ reference: d.reference }} label="Cancel" pendingLabel="Cancelling..." variant="secondary" fullWidth={false} />
        </Card>
      )}
    </>
  );
}
