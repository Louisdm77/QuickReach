"use client";

import { useActionState, useState } from "react";
import type { Product } from "@/modules/catalog";
import type { HomeAddress } from "@/modules/orders";
import type { Circle } from "@/platform/maps";
import { type CurrencyCode, format, fromDto, money } from "@/platform/money";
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
}) {
  const [cart, setCart] = useState<Cart>({});
  const [quoted, quoteAction, quoting] = useActionState(
    quoteOrderAction.bind(null, slug),
    {} as CheckoutState,
  );
  const [placed, placeAction, placing] = useActionState(
    placeOrderAction.bind(null, slug),
    {} as CheckoutState,
  );
  const latest = (placed.at ?? 0) > (quoted.at ?? 0) ? placed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;

  const lines = products
    .filter((p) => (cart[p.variantId] ?? 0) > 0)
    .map((p) => ({ product: p, quantity: cart[p.variantId] ?? 0 }));
  const items = JSON.stringify(
    lines.map((l) => ({
      variantId: l.product.variantId,
      quantity: l.quantity,
    })),
  );
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const currency = (products[0]?.price.currency ?? "NGN") as CurrencyCode;
  const subtotal = lines.reduce(
    (sum, l) => sum + fromDto(l.product.price).amountMinor * BigInt(l.quantity),
    0n,
  );
  // A price is only good for exactly the cart it was worked out for.
  const quote =
    quoted.quote && quoted.values?.items === items ? quoted.quote : null;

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
            const qty = cart[p.variantId] ?? 0;
            return (
              <li
                key={p.id}
                className={`flex gap-3 rounded-[var(--radius-lg)] border bg-bg p-3 ${qty > 0 ? "border-primary" : "border-border"} ${p.soldOut ? "opacity-60" : ""}`}
              >
                <div className="h-24 w-24 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-surface">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage
                    <img
                      src={p.imageUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">
                      No photo
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="font-semibold">{p.name}</p>
                  {p.description && (
                    <p className="line-clamp-2 text-sm text-fg-muted">
                      {p.description}
                    </p>
                  )}
                  <div className="mt-auto flex items-center justify-between gap-2">
                    <span className="font-bold tabular-nums">
                      {format(fromDto(p.price), "en-NG", {
                        hideZeroMinor: true,
                      })}
                    </span>
                    {p.soldOut ? (
                      <span className="flex items-center gap-2">
                        {qty > 0 && (
                          <Button type="button" variant="secondary" onClick={() => change(p.variantId, -qty)} aria-label={`Remove ${p.name}`}>
                            Remove
                          </Button>
                        )}
                        <span className="rounded-full bg-surface px-3 py-1 text-sm font-bold text-fg-muted">Sold out</span>
                      </span>
                    ) : qty === 0 ? (
                      <Button
                        type="button"
                        onClick={() => change(p.variantId, 1)}
                        aria-label={`Add ${p.name}`}
                      >
                        Add
                      </Button>
                    ) : (
                      <span className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => change(p.variantId, -1)}
                          aria-label={`One less ${p.name}`}
                        >
                          −
                        </Button>
                        <span
                          className="min-w-6 text-center font-bold tabular-nums"
                          aria-live="polite"
                        >
                          {qty}
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => change(p.variantId, 1)}
                          aria-label={`One more ${p.name}`}
                        >
                          +
                        </Button>
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {count > 0 && (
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

      {count > 0 && (
        <form
          id="checkout"
          action={quoteAction}
          className="flex scroll-mt-4 flex-col gap-5 rounded-[var(--radius-lg)] border border-border bg-bg p-4"
          noValidate
        >
          <h2 className="text-xl font-bold">Checkout</h2>
          {latest.error && <Alert tone="danger">{latest.error}</Alert>}
          {e?.items && <Alert tone="danger">{e.items}</Alert>}
          <input type="hidden" name="items" value={items} />

          <section className="flex flex-col gap-4">
            <h3 className="font-semibold">Deliver to</h3>
            <Field
              label="Name of the person receiving it"
              name="recipientName"
              required
              autoComplete="name"
              defaultValue={v?.recipientName ?? defaultName}
              error={e?.recipientName}
            />
            <Field
              label="Their phone number"
              name="recipientPhone"
              type="tel"
              required
              autoComplete="tel"
              hint="The rider calls this number on arrival."
              defaultValue={v?.recipientPhone ?? defaultPhone}
              error={e?.recipientPhone}
            />
            <Field
              label="Address"
              name="line1"
              required
              autoComplete="street-address"
              defaultValue={v?.line1 ?? home?.line1}
              error={e?.line1}
            />
            <Field
              label="Area (optional)"
              name="area"
              defaultValue={v?.area ?? home?.area ?? ""}
              error={e?.area}
            />
            <Field
              label="Landmark"
              name="landmark"
              required
              hint='For example "yellow gate opposite the church".'
              defaultValue={v?.landmark ?? home?.landmark ?? ""}
              error={e?.landmark}
            />
            <Field
              label="Instructions for the rider (optional)"
              name="instructions"
              defaultValue={v?.instructions}
              error={e?.instructions}
            />
            <LocationPicker
              search={searchPlacesAction}
              error={e?.latitude ?? e?.longitude}
              area={area}
              pickup={pickup}
              defaultValue={home ? { latitude: home.latitude, longitude: home.longitude, accuracyM: home.accuracyM } : null}
              intro="Search your address or a landmark near you, then check the pin is on the right place."
              gpsHint="Use this if you are at the delivery address now."
            />
            <Field
              label={`Note for ${shopName} (optional)`}
              name="note"
              placeholder="For example: no pepper, please"
              defaultValue={v?.note}
              error={e?.note}
            />
          </section>

          {!quote && (
            <SubmitButton pendingLabel="Working out the total...">
              See total
            </SubmitButton>
          )}

          {quote && (
            <section
              className="flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-primary p-4"
              aria-live="polite"
            >
              <h3 className="font-semibold">Your order</h3>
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
                  <span>Delivery</span>
                  <span className="tabular-nums">
                    {format(fromDto(quote.delivery))}
                  </span>
                </li>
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
