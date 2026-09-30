import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hoursSummary, isOpenAt, nextOpening } from "@/modules/catalog";
import { getShopHours, listProducts } from "@/modules/catalog/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { shopRatings, shopReviews } from "@/modules/reviews/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto, toMajorString } from "@/platform/money";
import { Alert, Card } from "@/ui";
import { ActionButton } from "../../../_components/action-button";
import { RatingBadge, Stars } from "../../../_components/stars";
import { ProductForm, ProductPhoto } from "../../_components/product-forms";
import { archiveProductAction, saveHoursAction, saveProductAction, setSoldOutAction } from "../../product-actions";
import { HoursForm } from "../../_components/hours-form";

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
    getShopHours(actor, business.id),
    shopRatings([business.id]).catch(() => new Map<string, { average: number | null; count: number }>()),
    shopReviews(business.id, 5).catch(() => []),
  ]);
  const rating = ratings.get(business.id) ?? { average: null, count: 0 };
  const listed = business.sellsOnMarketplace && hours.length > 0;
  const now = new Date();
  const open = listed && isOpenAt(hours, now);
  const next = nextOpening(hours, now);
  const live = products.filter((p) => p.active).length;

  return (
    <>
      <Card className={`flex flex-col gap-3 ${open ? "border-success/50 bg-success/5" : ""}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold">{!listed ? "Set your opening hours to start selling" : open ? "Your shop is open now" : "Your shop is closed now"}</p>
            <p className="text-sm text-fg-muted">
              {!listed
                ? "Customers see your shop once you save your opening hours below."
                : open
                  ? `Customers can order your ${live} available ${live === 1 ? "product" : "products"} until closing time.`
                  : `Customers can look, and order when you open${next ? ` ${next}` : ""}.`}
            </p>
            {hours.length > 0 && <p className="mt-1 text-sm font-semibold">{hoursSummary(hours)}</p>}
          </div>
          <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${open ? "bg-success" : "bg-border"}`} aria-hidden />
        </div>
        {business.status !== "active" && <Alert tone="info">Customers see your shop once QuickReach has verified your business.</Alert>}
        <details className="rounded-[var(--radius-md)] border border-border bg-bg p-3" open={!listed}>
          <summary className="cursor-pointer font-semibold text-primary">{listed ? "Change opening hours" : "Set opening hours"}</summary>
          <div className="mt-3">
            <HoursForm action={saveHoursAction.bind(null, business.id, business.slug)} initial={hours} />
          </div>
        </details>
      </Card>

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
                  <p className="text-sm">
                    Also: {p.options.map((o) => `${o.name} ${format(fromDto(o.price))}`).join(" · ")}
                  </p>
                )}
                <p className={`text-xs font-semibold ${!p.active ? "text-fg-muted" : p.soldOut ? "text-danger" : "text-success"}`}>
                  {!p.active ? "Hidden from customers" : p.soldOut ? "Sold out: customers see it but can't order it" : "Available"}
                </p>
                <ProductPhoto organizationId={business.id} slug={business.slug} productId={p.id} hasPhoto={Boolean(p.imageUrl)} />
              </div>
            </div>
            {p.active && (
              <ActionButton
                action={setSoldOutAction.bind(null, business.id, business.slug)}
                hidden={{ productId: p.id, soldOut: p.soldOut ? "0" : "1" }}
                label={p.soldOut ? "Back in stock" : "Mark as sold out"}
                pendingLabel="Saving..."
                variant={p.soldOut ? "primary" : "secondary"}
              />
            )}
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-primary">Edit</summary>
              <div className="mt-3 flex flex-col gap-3">
                <ProductForm
                  action={saveProductAction.bind(null, business.id, business.slug, p.id)}
                  initial={{ name: p.name, description: p.description, price: toMajorString(fromDto(p.price)).replace(/\.00$/, ""), sizeClass: p.sizeClass, active: p.active, options: p.options.map((o) => `${o.name}, ${toMajorString(fromDto(o.price)).replace(/\.00$/, "")}`).join("\n") }}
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
