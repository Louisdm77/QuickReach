import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getShopHours, isOpenAt, listProducts, nextOpening } from "@/modules/catalog/server";
import { listShopReviews, shopRatings } from "@/modules/reviews/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { coreEnv } from "@/platform/config/env";
import { isAppError } from "@/platform/errors";
import { format, fromDto, toMajorString } from "@/platform/money";
import { qrDataUrl } from "@/platform/qr";
import { Alert, buttonClasses, Card } from "@/ui";
import { ActionButton } from "../../../_components/action-button";
import { ShareProfile } from "../../../_components/share-profile";
import { RatingBadge, Stars } from "../../../_components/stars";
import { HoursForm, ProductForm, ProductPhoto } from "../../_components/product-forms";
import { archiveProductAction, saveProductAction, saveShopHoursAction } from "../../product-actions";

export const metadata: Metadata = { title: "Products" };

/** The business's shop: open or closed, and the products customers can order. */
export default async function ProductsPage({ params }: PageProps<"/business/[slug]/products">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const [products, hours, ratings, reviews] = await Promise.all([
    listProducts(actor, business.id),
    getShopHours(business.id),
    shopRatings([business.id]),
    listShopReviews(business.id, 5),
  ]);
  const rating = ratings.get(business.id) ?? { average: null, count: 0 };
  const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const live = products.filter((p) => p.active && !p.soldOut).length;
  const now = new Date();
  const openNow = hours.length > 0 && isOpenAt(hours, now);
  const opensNext = nextOpening(hours, now);
  const profileUrl = `${coreEnv().APP_URL}/b/${business.slug}`;
  const qr = await qrDataUrl(profileUrl);
  const hoursText =
    hours.length === 0
      ? "Not set yet"
      : hours.length === 7 && hours.every((h) => h.opens === "00:00" && h.closes === "24:00")
        ? "Open 24 hours, every day"
        : hours.map((h) => `${DAY[h.weekday]} ${h.opens}-${h.closes === "24:00" ? "24:00" : h.closes}`).join(" · ");

  return (
    <>
      <Card className={`flex flex-col gap-2 ${openNow ? "border-success/50 bg-success/5" : ""}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold">{hours.length === 0 ? "Set your opening hours to open your shop" : openNow ? "Your shop is open now" : "Your shop is closed now"}</p>
            <p className="text-sm text-fg-muted">
              {hours.length === 0
                ? "Your shop opens and closes by itself at the times you set below."
                : openNow
                  ? `Customers can order your ${live} available ${live === 1 ? "product" : "products"}.`
                  : `It opens by itself${opensNext ? ` ${opensNext}` : ""}.`}
            </p>
          </div>
          <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${openNow ? "bg-success" : "bg-border"}`} aria-hidden />
        </div>
        <p className="flex items-center gap-2 text-sm">
          Your rating: <RatingBadge average={rating.average} count={rating.count} />
        </p>
        {business.status !== "active" && <Alert tone="info">Customers see your shop once QuickReach has verified your business.</Alert>}
      </Card>

      <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4" open={hours.length === 0}>
        <summary className="flex cursor-pointer flex-col gap-0.5 font-semibold">
          <span>Opening hours</span>
          <span className="text-sm font-normal text-fg-muted">{hoursText}</span>
        </summary>
        <div className="mt-4">
          <HoursForm action={saveShopHoursAction.bind(null, business.id, business.slug)} initial={hours} />
        </div>
      </details>

      <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="ratings-h">
        <div className="flex items-center justify-between gap-3">
          <h2 id="ratings-h" className="font-semibold">
            Customer ratings
          </h2>
          <RatingBadge average={rating.average} count={rating.count} />
        </div>
        {reviews.length === 0 ? (
          <p className="text-sm text-fg-muted">No ratings yet. Customers rate your shop after their order is delivered.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {reviews.map((r, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-t border-border pt-2">
                <span className="flex items-center justify-between gap-2">
                  <Stars rating={r.rating} />
                  <span className="text-xs text-fg-muted">{r.author}</span>
                </span>
                {r.comment && <span>{r.comment}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <summary className="flex cursor-pointer flex-col gap-0.5 font-semibold">
          <span>Your shop&apos;s QR code</span>
          <span className="text-sm font-normal text-fg-muted">Print it for your counter, or share the link with customers.</span>
        </summary>
        <div className="mt-4 flex flex-col gap-3">
          <ShareProfile url={profileUrl} qr={qr} name={business.name} what={business.name} />
          <a href={`/business/${business.slug}/qr-poster`} className={buttonClasses("primary", true)} download>
            Download poster to print (PDF)
          </a>
          <p className="text-xs text-fg-muted">Customers scan it with their phone camera and land on your shop, ready to order.</p>
        </div>
      </details>

      <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4" open={products.length === 0}>
        <summary className="cursor-pointer font-semibold text-primary">+ Add a product</summary>
        <div className="mt-4">
          <ProductForm action={saveProductAction.bind(null, business.id, business.slug, null)} submitLabel="Add product" />
        </div>
      </details>

      <section className="flex flex-col gap-3" aria-label="Your products">
        {products.length === 0 && <p className="text-sm text-fg-muted">No products yet. Add your first one above.</p>}
        {products.map((p) => (
          <Card key={p.id} className="flex flex-col gap-3">
            <div className="flex gap-3">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-surface">
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage; no image optimiser needed
                  <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">No photo</div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{p.name}</p>
                  <p className="shrink-0 font-bold tabular-nums">{format(fromDto(p.price))}</p>
                </div>
                {p.description && <p className="text-sm text-fg-muted">{p.description}</p>}
                {p.options.length > 0 && (
                  <p className="text-xs text-fg-muted">Options: {p.options.map((o) => `${o.name} ${format(fromDto(o.price))}`).join(" · ")}</p>
                )}
                <p className={`text-xs font-semibold ${p.soldOut ? "text-danger" : p.active ? "text-success" : "text-fg-muted"}`}>
                  {p.soldOut ? "Sold out" : p.active ? "Available" : "Hidden from customers"}
                </p>
                <ProductPhoto organizationId={business.id} slug={business.slug} productId={p.id} hasPhoto={Boolean(p.imageUrl)} />
              </div>
            </div>
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-primary">Edit</summary>
              <div className="mt-3 flex flex-col gap-3">
                <ProductForm
                  action={saveProductAction.bind(null, business.id, business.slug, p.id)}
                  initial={{
                    name: p.name,
                    description: p.description,
                    price: toMajorString(fromDto(p.price)).replace(/\.00$/, ""),
                    sizeClass: p.sizeClass,
                    active: p.active,
                    soldOut: p.soldOut,
                    options: p.options.map((o) => `${o.name}, ${toMajorString(fromDto(o.price)).replace(/\.00$/, "")}`).join("\n"),
                  }}
                  submitLabel="Save changes"
                />
                <ActionButton
                  action={archiveProductAction.bind(null, business.id, business.slug)}
                  hidden={{ productId: p.id }}
                  label="Remove this product"
                  pendingLabel="Removing..."
                  variant="secondary"
                />
              </div>
            </details>
          </Card>
        ))}
      </section>
    </>
  );
}
