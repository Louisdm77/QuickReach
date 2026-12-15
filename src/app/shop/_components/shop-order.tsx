"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { Product } from "@/modules/catalog";
import type { HomeAddress } from "@/modules/orders";
import type { Circle } from "@/platform/maps";
import { type CurrencyCode, format, fromDto, money, type MoneyDto } from "@/platform/money";
import { Alert, Button, Field, LocationPicker, SubmitButton } from "@/ui";
import { searchPlacesAction } from "../../_lib/place-actions";
import {
  type CheckoutState,
  placeOrderAction,
  quoteOrderAction,
} from "../actions";

type Cart = Record<string, number>;

/**
 * A shop's products with a cart, and checkout underneath. Prices shown here
 * are for guidance; the server prices the order again before payment.
 */
export function ShopOrder({
  slug,
  shopName,
  products,
  pickup,
  area,
  defaultName,
  defaultPhone = "",
  home = null,
  closed = false,
  branches = [],
}: {
  slug: string;
  shopName: string;
  products: Product[];
  pickup: { latitude: number; longitude: number; label: string };
  area: Circle | null;
  defaultName: string;
  /** Filled in from the customer's profile and saved address. */
  defaultPhone?: string;
  home?: HomeAddress | null;
  /** The shop is outside its opening hours: customers can look but not order. */
  closed?: boolean;
  /** When the shop has more than one branch, the customer chooses one. */
  branches?: { id: string; name: string; area: string | null; line1: string; landmark: string | null; latitude: number; longitude: number; supportsGiftNotes: boolean }[];
}) {
  const [cart, setCart] = useState<Cart>({});
  // The branch ticked right now (a total is only good for the branch it was worked out for).
  const [branch, setBranch] = useState<string>(branches[0]?.id ?? "");
  const [deliveryLocation, setDeliveryLocation] = useState<{ latitude: number; longitude: number; accuracyM: number | null } | null>(home ? { latitude: home.latitude, longitude: home.longitude, accuracyM: home.accuracyM } : null);
  const [fulfillmentMethod, setFulfillmentMethod] = useState<"delivery" | "pickup">("delivery");
  const [isGift, setIsGift] = useState(false);
  const [giftNote, setGiftNote] = useState<string | null>(null);
  const selectedBranch = branches.find((item) => item.id === branch) ?? branches[0] ?? null;
  const supportsGiftNotes = selectedBranch?.supportsGiftNotes ?? false;
  const [quoted, quoteAction, quoting] = useActionState(
    quoteOrderAction.bind(null, slug),
    {} as CheckoutState,
  );
  const [placed, placeAction, placing] = useActionState(
    placeOrderAction.bind(null, slug),
    {} as CheckoutState,
  );
  const latest = placed.at !== undefined && placed.at >= (quoted.at ?? 0) ? placed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;
  const checkout = useRef<HTMLFormElement>(null);

  // Server-side validation errors must return the customer to the actual
  // invalid control, including the map's hidden coordinate fields.
  useEffect(() => {
    if (!e || Object.keys(e).length === 0) return;
    const firstField = Object.keys(e)[0]!;
    const targetId =
      firstField === "latitude" || firstField === "longitude" || firstField === "accuracyM"
        ? "field-location"
        : `field-${firstField}`;
    const target =
      firstField === "branchId"
        ? checkout.current?.querySelector<HTMLInputElement>('input[name="branchId"]')
        : document.getElementById(targetId);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    const control =
      firstField === "latitude" || firstField === "longitude" || firstField === "accuracyM"
        ? document.getElementById("location-map")
        : target;
    if (control instanceof HTMLElement) {
      window.setTimeout(() => control.focus({ preventScroll: true }), 350);
    }
  }, [latest.at, e]);

  const errorLabels: Record<string, string> = {
    recipientName: "Recipient name",
    recipientPhone: "Recipient phone number",
    line1: "Delivery address",
    landmark: "Landmark",
    latitude: "Delivery map location",
    longitude: "Delivery map location",
    accuracyM: "Delivery map location",
    branchId: "Pickup branch",
    items: "Your cart",
  };
  const missingLabels = e ? [...new Set(Object.keys(e).map((key) => errorLabels[key] ?? key))] : [];

  // Every choice that can go in the cart: each product's main price, and its options.
  const choices = products.flatMap((p) => [
    { variantId: p.variantId, price: p.price },
    ...p.options.map((o) => ({ variantId: o.variantId, price: o.price })),
  ]);
  const lines = choices
    .filter((c) => (cart[c.variantId] ?? 0) > 0)
    .map((c) => ({ choice: c, quantity: cart[c.variantId] ?? 0 }));
  const items = JSON.stringify(
    lines.map((l) => ({
      variantId: l.choice.variantId,
      quantity: l.quantity,
    })),
  );
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const currency = (products[0]?.price.currency ?? "NGN") as CurrencyCode;
  const subtotal = lines.reduce(
    (sum, l) => sum + fromDto(l.choice.price).amountMinor * BigInt(l.quantity),
    0n,
  );
  // A price is only good for exactly the cart it was worked out for.
  const quotedBranch = quoted.values?.branchId ?? "";
  const currentLatitude = fulfillmentMethod === "delivery"
    ? (deliveryLocation ? String(deliveryLocation.latitude) : "")
    : String(selectedBranch?.latitude ?? pickup.latitude);
  const currentLongitude = fulfillmentMethod === "delivery"
    ? (deliveryLocation ? String(deliveryLocation.longitude) : "")
    : String(selectedBranch?.longitude ?? pickup.longitude);
  const branchChanged = branches.length > 1 && Boolean(quoted.quote) && branch !== quotedBranch;
  const quote =
    quoted.quote &&
    quoted.values?.items === items &&
    quoted.values?.fulfillmentMethod === fulfillmentMethod &&
    quoted.values?.isGift === (isGift ? "true" : "false") &&
    (!isGift || quoted.values?.giftNote === (giftNote ?? v?.giftNote ?? "")) &&
    quoted.values?.latitude === currentLatitude &&
    quoted.values?.longitude === currentLongitude &&
    !branchChanged
      ? quoted.quote
      : null;

  const change = (variantId: string, by: number) =>
    setCart((c) => {
      const next = Math.min(50, Math.max(0, (c[variantId] ?? 0) + by));
      const copy = { ...c };
      if (next === 0) delete copy[variantId];
      else copy[variantId] = next;
      return copy;
    });

  return (
    <>
      {/* The cart bar stays in view only while scrolling the products, never over the checkout. */}
      <div className="flex flex-col gap-3">
        <ul
          className="grid gap-3 sm:grid-cols-2"
          aria-label={`${shopName} products`}
        >
          {products.map((p) => {
            // A product with options shows one row per choice; its main price is "Regular".
            const rows =
              p.options.length > 0
                ? [{ variantId: p.variantId, label: "Regular", price: p.price }, ...p.options.map((o) => ({ variantId: o.variantId, label: o.name, price: o.price }))]
                : [{ variantId: p.variantId, label: null, price: p.price }];
            const inCart = rows.some((r) => (cart[r.variantId] ?? 0) > 0);
            return (
              <li
                key={p.id}
                className={`flex gap-3 rounded-[var(--radius-lg)] border bg-bg p-3 ${inCart ? "border-primary" : "border-border"} ${p.soldOut ? "opacity-60" : ""}`}
              >
                <div className="h-24 w-24 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-surface">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage
                    <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">No photo</div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="font-semibold">{p.name}</p>
                  {p.description && <p className="line-clamp-2 text-sm text-fg-muted">{p.description}</p>}
                  <div className="mt-auto flex flex-col gap-2">
                    {rows.map((r) => (
                      <ChoiceRow
                        key={r.variantId}
                        name={r.label ? `${p.name}, ${r.label}` : p.name}
                        label={r.label}
                        price={r.price}
                        qty={cart[r.variantId] ?? 0}
                        soldOut={p.soldOut}
                        closed={closed}
                        onChange={(by) => change(r.variantId, by)}
                      />
                    ))}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {count > 0 && !closed && (
          <a
            href="#checkout"
            className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-primary px-4 py-3 font-semibold text-bg shadow-lg"
          >
            <span>
              {count} {count === 1 ? "item" : "items"} ·{" "}
              {format(money(subtotal, currency), "en-NG", {
                hideZeroMinor: true,
              })}
            </span>
            <span>Checkout ↓</span>
          </a>
        )}
      </div>

      {count > 0 && !closed && (
        <form
          ref={checkout}
          id="checkout"
          action={quoteAction}
          className="flex scroll-mt-4 flex-col gap-5 rounded-[var(--radius-lg)] border border-border bg-bg p-4"
          noValidate
        >
          <h2 className="text-xl font-bold">Checkout</h2>
          {missingLabels.length > 0 && (
            <Alert tone="danger" title="Please complete the missing information">
              We need: {missingLabels.join(", ")}. We&apos;ve taken you back to the first field that needs attention.
            </Alert>
          )}
          {e?.items && <Alert tone="danger">{e.items}</Alert>}
          <input type="hidden" name="items" value={items} />
          <input type="hidden" name="fulfillmentMethod" value={fulfillmentMethod} />
          {/* Submit controlled choices explicitly so browser form resets cannot swap them. */}
          <input type="hidden" name="isGift" value={isGift ? "true" : "false"} />
          <input type="hidden" name="giftNote" value={isGift && supportsGiftNotes ? (giftNote ?? v?.giftNote ?? "") : ""} />
          {branches.length > 0 && <input type="hidden" name="branchId" value={branch} />}

          <fieldset className="flex flex-col gap-2">
            <legend className="font-semibold">How would you like to receive your order?</legend>
            <label className="flex items-start gap-3 rounded-[var(--radius-md)] border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
              <input type="radio" name="fulfillmentChoice" value="delivery" checked={fulfillmentMethod === "delivery"} onChange={() => setFulfillmentMethod("delivery")} className="mt-1" />
              <span><strong>Delivery</strong><span className="block text-sm text-fg-muted">A rider brings it to your address.</span></span>
            </label>
            <label className="flex items-start gap-3 rounded-[var(--radius-md)] border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
              <input type="radio" name="fulfillmentChoice" value="pickup" checked={fulfillmentMethod === "pickup"} onChange={() => setFulfillmentMethod("pickup")} className="mt-1" />
              <span><strong>Pickup</strong><span className="block text-sm text-fg-muted">You collect it from the selected branch. No rider or delivery fee.</span></span>
            </label>
          </fieldset>

          <section key={latest.at ?? "initial"} className={`flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 ${isGift ? "border-primary bg-primary-soft/30" : "border-border"} p-4`}>
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" value="true" checked={isGift} onChange={(event) => setIsGift(event.target.checked)} className="mt-1 h-5 w-5 accent-[var(--color-primary)]" />
              <span className="flex flex-col gap-1"><strong className="text-base">🎁 Send this order as a gift</strong><span className="text-sm text-fg-muted">We’ll identify it clearly as a gift for the store and recipient.</span></span>
            </label>
            {isGift && (supportsGiftNotes ? (
              <label className="flex flex-col gap-1.5 text-sm font-semibold">Message to print and attach to the gift<textarea maxLength={240} rows={3} value={giftNote ?? v?.giftNote ?? ""} onChange={(event) => setGiftNote(event.target.value)} placeholder="Write a short personal message..." className="w-full rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 font-normal" /><span className="text-xs font-normal text-fg-muted">The store will print this message and attach it to your gift.</span></label>
            ) : <p className="text-sm text-fg-muted">This store hasn’t enabled printed gift messages. Your order will still be clearly marked as a gift.</p>)}
          </section>

          {fulfillmentMethod === "delivery" ? (
            <section className="flex flex-col gap-4">
              <h3 className="font-semibold">Deliver to</h3>
              <Field label="Name of the person receiving it" name="recipientName" required autoComplete="name" defaultValue={v?.recipientName ?? defaultName} error={e?.recipientName} />
              <Field label="Recipient’s phone number" name="recipientPhone" type="tel" required autoComplete="tel" hint="The rider will call this number on arrival." defaultValue={v?.recipientPhone ?? defaultPhone} error={e?.recipientPhone} />
              
              <Field label="Address" name="line1" required autoComplete="street-address" defaultValue={v?.line1 ?? home?.line1} error={e?.line1} />
              <Field label="Area (optional)" name="area" defaultValue={v?.area ?? home?.area ?? ""} error={e?.area} />
              <Field label="Landmark" name="landmark" required hint='For example "yellow gate opposite the church".' defaultValue={v?.landmark ?? home?.landmark ?? ""} error={e?.landmark} />
              <Field label="Instructions for the rider (optional)" name="instructions" defaultValue={v?.instructions} error={e?.instructions} />
              <LocationPicker search={searchPlacesAction} onLocationChange={setDeliveryLocation} error={e?.latitude ?? e?.longitude} area={area} pickup={pickup} gpsFirst gpsActionLabel="Confirm my location" defaultValue={home ? { latitude: home.latitude, longitude: home.longitude, accuracyM: home.accuracyM } : null} intro="Your saved home address is preselected when available. Confirm your current location or search for a different delivery address, then check the pin is on the right place." gpsHint="Only confirm this if you are at the recipient’s delivery address now." />
              <Field label={`Note for ${shopName} (optional)`} name="note" placeholder="For example: no pepper, please" defaultValue={v?.note} error={e?.note} />
            </section>
          ) : (
            <section className="flex flex-col gap-3">
              <h3 className="font-semibold">Pickup contact</h3>
              <Field label="Name of the person collecting" name="recipientName" required autoComplete="name" defaultValue={v?.recipientName ?? defaultName} error={e?.recipientName} />
              <Field label="Contact phone number" name="recipientPhone" type="tel" required autoComplete="tel" defaultValue={v?.recipientPhone ?? defaultPhone} error={e?.recipientPhone} />
              <p className="text-sm text-fg-muted">Collect from {selectedBranch?.name ?? shopName}: {[selectedBranch?.line1, selectedBranch?.area].filter(Boolean).join(", ") || pickup.label}.</p>
              <input type="hidden" name="line1" value={selectedBranch?.line1 ?? pickup.label} />
              <input type="hidden" name="area" value={selectedBranch?.area ?? ""} />
              <input type="hidden" name="landmark" value={selectedBranch?.landmark ?? "Collect from the selected branch"} />
              <input type="hidden" name="instructions" value="" />
              <input type="hidden" name="latitude" value={selectedBranch?.latitude ?? pickup.latitude} />
              <input type="hidden" name="longitude" value={selectedBranch?.longitude ?? pickup.longitude} />
              <input type="hidden" name="accuracyM" value="" />
              <Field label={`Note for ${shopName} (optional)`} name="note" placeholder="For example: no pepper, please" defaultValue={v?.note} error={e?.note} />
            </section>
          )}

          {branches.length > 1 && (
            <fieldset key={latest.at ?? "initial"} className="flex flex-col gap-2">
              <legend className="mb-1 font-semibold">Which branch should make your order?</legend>
              {e?.branchId && <p className="text-sm text-danger">{e.branchId}</p>}
              {branches.map((b) => (
                <label key={b.id} className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-border bg-bg p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
                  <input
                    type="radio"
                    value={b.id}
                    checked={branch === b.id}
                    onChange={() => { setBranch(b.id); setGiftNote(""); }}
                    className="mt-1 h-5 w-5 accent-[var(--color-primary)]"
                  />
                  <span className="flex flex-col">
                    <span className="font-bold">{b.name}</span>
                    <span className="text-sm text-fg-muted">{[b.line1, b.area].filter(Boolean).join(", ")}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {branchChanged && (
            <Alert tone="warning" title="You changed the branch">
              The delivery price depends on the branch. Tap &quot;See total&quot; to get the new total before you pay.
            </Alert>
          )}

          {!quote && (
            <>
              {latest.error && <Alert tone="danger">{latest.error}</Alert>}
              <SubmitButton pendingLabel="Working out the total...">
                See total
              </SubmitButton>
            </>
          )}

          {quote && (
            <section
              className="flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-primary p-4"
              aria-live="polite"
            >
              <h3 className="font-semibold">Your order</h3>
              {latest.error && <Alert tone="danger">{latest.error}</Alert>}
              <p className="text-sm text-fg-muted">
                From {shopName}
                {branches.length > 1 ? `, ${quote.branchName} branch` : ""}
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {quote.lines.map((l) => (
                  <li key={l.name} className="flex justify-between gap-4">
                    <span>
                      {l.quantity} × {l.name}
                    </span>
                    <span className="tabular-nums">
                      {format(fromDto(l.total))}
                    </span>
                  </li>
                ))}
                <li className="flex justify-between gap-4 border-t border-border pt-1">
                  <span>{fulfillmentMethod === "pickup" ? "Collection" : "Delivery"}</span>
                  <span className="tabular-nums">
                    {fulfillmentMethod === "pickup" ? "No delivery fee" : format(fromDto(quote.delivery))}
                  </span>
                </li>
                {quote.serviceFee.amount_minor !== "0" && (
                  <li className="flex justify-between gap-4">
                    <span>Service fee</span>
                    <span className="tabular-nums">
                      {format(fromDto(quote.serviceFee))}
                    </span>
                  </li>
                )}
              </ul>
              <p className="flex justify-between border-t border-border pt-2 text-lg font-bold">
                <span>Total</span>
                <span className="tabular-nums">
                  {format(fromDto(quote.total))}
                </span>
              </p>
              <p className="text-xs text-fg-muted">
                You pay on Paystack&apos;s secure page. If {shopName} can&apos;t
                do your order, you get all your money back.
              </p>
              <input type="hidden" name="quoteId" value={quote.quoteId} />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  formAction={placeAction}
                  disabled={placing || quoting || !quote.canPay}
                >
                  {placing
                    ? "Opening payment..."
                    : `Pay ${format(fromDto(quote.total))}`}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={placing || quoting}
                >
                  {quoting ? "Updating..." : "Update total"}
                </Button>
              </div>
            </section>
          )}
        </form>
      )}
    </>
  );
}

/** One price line of a product: its price (and choice name), and Add or the − and + buttons. */
function ChoiceRow({
  name,
  label,
  price,
  qty,
  soldOut,
  closed,
  onChange,
}: {
  name: string;
  label: string | null;
  price: MoneyDto;
  qty: number;
  soldOut: boolean;
  closed: boolean;
  onChange: (by: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex flex-col leading-tight">
        {label && <span className="text-sm">{label}</span>}
        <span className="font-bold tabular-nums">{format(fromDto(price), "en-NG", { hideZeroMinor: true })}</span>
      </span>
      {closed && !soldOut ? null : soldOut ? (
        <span className="flex items-center gap-2">
          {qty > 0 && (
            <Button type="button" variant="secondary" onClick={() => onChange(-qty)} aria-label={`Remove ${name}`}>
              Remove
            </Button>
          )}
          {!label || label === "Regular" ? <span className="rounded-full bg-surface px-3 py-1 text-sm font-bold text-fg-muted">Sold out</span> : null}
        </span>
      ) : qty === 0 ? (
        <Button type="button" onClick={() => onChange(1)} aria-label={`Add ${name}`}>
          Add
        </Button>
      ) : (
        <span className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={() => onChange(-1)} aria-label={`One less ${name}`}>
            −
          </Button>
          <span className="min-w-6 text-center font-bold tabular-nums" aria-live="polite">
            {qty}
          </span>
          <Button type="button" variant="secondary" onClick={() => onChange(1)} aria-label={`One more ${name}`}>
            +
          </Button>
        </span>
      )}
    </div>
  );
}
