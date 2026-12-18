import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { confirmOrderPayment, getMyOrder, getMyOrderCancellationRequest } from "@/modules/orders/server";
import { orderRatingState } from "@/modules/reviews/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { currentRequestId } from "@/platform/request";
import { Alert, buttonClasses, Card } from "@/ui";
import { ActionButton, AutoRefresh } from "../../_components/action-button";
import { DeliveryChat } from "../../_components/delivery-chat";
import { DeliveryVoiceCall } from "../../_components/delivery-voice-call-provider";
import { PageTitle } from "../../_components/app-shell";
import { customerOrGate } from "../../_components/customer-gate";
import { OrderProgress, OrderStageBadge } from "../../_components/order-stage";
import { RatingForm } from "../../_components/rating-form";
import { Stars } from "../../_components/stars";
import { CodeBox } from "../../_components/tracking-parts";
import { rateOrderAction } from "../../_lib/rating-actions";
import { sendTextsSoon } from "../../_lib/send-texts";
import { payOrderAgainAction } from "../../shop/actions";
import { cancelMyOrderAction, confirmMyPickupCollectedAction, requestMyOrderCancellationAction, requestRiderReassignmentAction } from "../actions";
import { CancellationRequestForm } from "../_components/cancellation-request-form";

const acceptTime = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export const metadata: Metadata = { title: "Your order" };

const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** One order: where it is, what was bought, and the rider's live location once it's on the way. */
export default async function OrderPage({ params, searchParams }: PageProps<"/orders/[reference]">) {
  const { reference } = await params;
  const { actor, gate } = await customerOrGate(`/orders/${reference}`);
  if (!actor) return gate;
  const query = await searchParams;

  const load = () =>
    getMyOrder(actor, reference).catch((error: unknown) => {
      if (isAppError(error) && error.kind === "not_found") notFound();
      throw error;
    });
  let order = await load();
  let payment: "paid" | "pending" | "failed" | "none" | null = null;
  // Back from Paystack: ask them directly instead of waiting for their message.
  if (query.payment === "return" && order.stage === "awaiting_payment") {
    payment = await confirmOrderPayment(actor, reference, await currentRequestId()).catch(() => "pending" as const);
    if (payment === "paid") {
      sendTextsSoon(); // tells the shop there's a new order
      order = await load();
    }
  }
  const cancellationRequest = await getMyOrderCancellationRequest(actor, reference);
  const live = !["delivered", "returned", "cancelled"].includes(order.stage);
  const readyBy = order.acceptedAt && order.prepMinutes !== null ? new Date(order.acceptedAt.getTime() + order.prepMinutes * 60_000) : null;
  // Reviews are optional page data: if this query fails, the order screen still renders.
  const rating = order.stage === "delivered" ? await orderRatingState(actor, reference).catch(() => null) : null;
  const showShopRating = Boolean(rating?.canRate && rating.shopRating === null);
  const showRiderRating = Boolean(rating?.canRate && rating.riderName && rating.riderRating === null);

  return (
    <>
      {live && <AutoRefresh seconds={8} />}
      <PageTitle back={{ href: "/orders", label: "My orders" }} sub={`${order.reference} · from ${order.shopName}`}>
        {order.stage === "delivered" ? order.fulfillmentMethod === "pickup" ? "Collected" : "Delivered" : order.stage === "returned" ? "Returned to shop" : order.stage === "cancelled" ? "Order cancelled" : "Your order"}
      </PageTitle>

      {payment === "paid" && <Alert tone="success">Payment received. {order.shopName} has your order.</Alert>}
      {payment === "pending" && <Alert tone="info">We&apos;re still waiting for Paystack to confirm your payment. This page updates by itself.</Alert>}
      {payment === "failed" && <Alert tone="danger">The payment didn&apos;t go through. You can try again below.</Alert>}

      <Card className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <p className="text-lg font-bold">
            {order.stage === "preparing" && readyBy ? `Ready by about ${time.format(readyBy)}` : <>&nbsp;</>}
          </p>
          <OrderStageBadge stage={order.stage} fulfillmentMethod={order.fulfillmentMethod} />
        </div>
        <OrderProgress stage={order.stage} fulfillmentMethod={order.fulfillmentMethod} />
        {order.isGift && <Alert tone="info" title="🎁 Gift order">This order is clearly marked as a gift for {order.recipientName ?? "the recipient"}.</Alert>}
        {order.isGift && order.giftNote && <Card className="flex flex-col gap-2"><h2 className="font-semibold">Your gift message</h2><p className="whitespace-pre-wrap text-sm">{order.giftNote}</p></Card>}
        {order.stage === "returned" && <Alert tone="warning" title="Returned to the shop">The delivery could not be completed and the package has been returned to the shop.</Alert>}

        {order.stage === "awaiting_payment" && (
          <>
            <ActionButton action={payOrderAgainAction} hidden={{ reference: order.reference }} label={`Pay ${format(fromDto(order.total))}`} pendingLabel="Opening payment..." />
            <p className="text-sm text-fg-muted">Orders not paid within an hour are cancelled automatically.</p>
          </>
        )}
        {["awaiting_payment", "awaiting_shop"].includes(order.stage) && (
          <div className="flex flex-col gap-2">
            <ActionButton action={cancelMyOrderAction} hidden={{ reference: order.reference }} label="Cancel order" pendingLabel="Cancelling order..." variant="secondary" />
            <p className="text-xs text-fg-muted">You can cancel directly until the business accepts. Any confirmed payment will be refunded.</p>
          </div>
        )}
        {(order.stage === "preparing" || (order.stage === "ready_for_pickup" && order.fulfillmentMethod === "pickup")) && (
          cancellationRequest?.status === "pending_business" ? (
            <Alert tone="info" title="Cancellation request sent">The branch is checking whether preparation has started. We&apos;ll update you when it responds.</Alert>
          ) : cancellationRequest?.status === "declined" ? (
            <Alert tone="warning" title="The branch cannot cancel this order">
              {cancellationRequest.businessReason ?? "The branch has declined the request."}{" "}
              <Link className="font-semibold underline" href={`/help?topic=order_issue&ref=${order.reference}#message`}>Ask Dehlivar Support to review</Link>.
            </Alert>
          ) : (
            <CancellationRequestForm action={requestMyOrderCancellationAction} reference={order.reference} />
          )
        )}
        {["finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning", "delivered"].includes(order.stage) && (
          <p className="text-sm text-fg-muted">
            Something wrong with this order? <Link className="font-semibold underline" href={`/help?topic=order_issue&ref=${order.reference}#message`}>Report an issue to support</Link>.
          </p>
        )}
        {order.stage === "ready_for_pickup" && (
          <>
            <Alert tone="success" title="Your order is ready for collection">
              Collect your order from {order.dropoff}. No rider is coming; please visit the branch. The status will change to collected as soon as the branch confirms handover, or after you confirm collection below.
            </Alert>
            <Alert tone="info" title="Already collected it?">
              Only confirm after the branch has handed your order to you. This completes the order.
            </Alert>
            <ActionButton action={confirmMyPickupCollectedAction} hidden={{ reference: order.reference }} label="I have collected my order" pendingLabel="Confirming collection..." />
          </>
        )}
        {order.fulfillmentMethod === "pickup" && order.stage === "preparing" && <Alert tone="info">You chose pickup. We will let you know when your order is ready at the branch.</Alert>}
        {order.stage === "rider_to_shop" && order.riderOnWayAt && <Alert tone="info">Your rider has confirmed they are on the way to the pickup.</Alert>}
        {order.stage === "rider_arrived" && <Alert tone="success" title="Your rider has arrived at the pickup">They are collecting your order now.</Alert>}
        {["rider_assigned", "rider_to_shop"].includes(order.stage) && !order.riderAtPickup && order.riderReassignmentAvailable && (
          <div className="flex flex-col gap-2">
            <Alert tone="warning" title="Rider taking too long?">If the rider has not reached the pickup, you can ask us to find someone else. This option is available after 10 minutes and before the package is collected.</Alert>
            <ActionButton action={requestRiderReassignmentAction} hidden={{ reference: order.deliveryReference ?? "" }} label="Find another rider" pendingLabel="Finding another rider..." variant="secondary" />
          </div>
        )}
        {order.stage === "rider_waiting" && (
          <Alert tone="warning" title="Your rider is at your address">
            They couldn&apos;t reach you. Call them now from your tracking link, or the order goes back to the shop in a few minutes.
          </Alert>
        )}
        {order.stage === "returning" && (
          <Alert tone="warning" title="Going back to the shop">
            Your rider couldn&apos;t reach you, so the order is going back to the shop. You&apos;ll get the item money back; the delivery fee isn&apos;t refunded.
          </Alert>
        )}
        {order.stage === "awaiting_shop" && (
          <p className="text-sm text-fg-muted">
            We&apos;ve told {order.shopName}. You&apos;ll see here when they accept.
            {order.acceptBy && <> If they haven&apos;t accepted by {acceptTime.format(order.acceptBy)}, we&apos;ll cancel it and refund you in full automatically.</>}
          </p>
        )}
        {order.deliveryCode && <CodeBox label="Your delivery code" hint="Give it to the rider only once you have your order" code={order.deliveryCode} />}
        {order.trackingToken && ["rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way"].includes(order.stage) && (
          <Link href={`/t/${order.trackingToken}`} className={buttonClasses("primary", true)}>
            See the rider on the map
          </Link>
        )}
        {order.stage === "cancelled" && (
          <Alert tone="info" title={order.cancelReason ? `Reason: ${order.cancelReason}` : "This order was cancelled"}>
            {order.refund === "done"
              ? "Your money has been refunded. Banks can take a few days to show it."
              : order.refund === "pending"
                ? "Your refund is on its way. Banks can take a few days to show it."
                : "You were not charged."}
          </Alert>
        )}
      </Card>

      {order.deliveryReference && ["rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning"].includes(order.stage) && (
        <>
          <DeliveryChat reference={order.deliveryReference} />
          <DeliveryVoiceCall reference={order.deliveryReference} />
        </>
      )}

      {showShopRating || showRiderRating ? (
        <RatingForm
          action={rateOrderAction.bind(null, order.reference)}
          shopName={order.shopName}
          riderName={rating?.riderName ?? null}
          showShop={showShopRating}
          showRider={showRiderRating}
        />
      ) : rating && (rating.shopRating !== null || rating.riderRating !== null) ? (
        <Card className="flex flex-col gap-2">
          <h2 className="font-semibold">Your rating</h2>
          {rating.shopRating !== null && <p className="text-sm">{order.shopName} <Stars rating={rating.shopRating} /></p>}
          {rating.riderRating !== null && <p className="text-sm">Your rider <Stars rating={rating.riderRating} /></p>}
        </Card>
      ) : null}

      <Card className="flex flex-col gap-2">
        <h2 className="font-semibold">What you ordered</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {order.items.map((i) => (
            <li key={i.name} className="flex justify-between gap-3">
              <span>{i.quantity} × {i.name}</span>
              <span className="tabular-nums">{format(fromDto(i.total))}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 border-t border-border pt-1">
            <span>Delivery</span>
            <span className="tabular-nums">{format(fromDto(order.delivery))}</span>
          </li>
          {order.serviceFee.amount_minor !== "0" && (
            <li className="flex justify-between gap-3">
              <span>Service fee</span>
              <span className="tabular-nums">{format(fromDto(order.serviceFee))}</span>
            </li>
          )}
          <li className="flex justify-between gap-3 text-base font-bold">
            <span>Total</span>
            <span className="tabular-nums">{format(fromDto(order.total))}</span>
          </li>
        </ul>
      </Card>

      <Card className="flex flex-col gap-1 text-sm">
        <h2 className="font-semibold">Delivering to</h2>
        <p>{order.recipientName}{order.recipientPhone ? ` · ${formatPhoneNational(order.recipientPhone)}` : ""}</p>
        <p className="text-fg-muted">{order.dropoff}</p>
        {order.note && <p className="text-fg-muted">Your note: &quot;{order.note}&quot;</p>}
      </Card>
    </>
  );
}
