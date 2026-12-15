import type { Metadata } from "next";
import { decide } from "@/modules/access";
import { notFound } from "next/navigation";
import { hoursSummary, isOpenAt, nextOpening } from "@/modules/catalog";
import { getGiftNotesEnabled, getShopHours, listProducts } from "@/modules/catalog/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { shopReviewSummary } from "@/modules/reviews/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto, toMajorString } from "@/platform/money";
import { Alert, Card } from "@/ui";
import { ActionButton } from "../../../_components/action-button";
import { RatingBadge, Stars } from "../../../_components/stars";
import { ProductForm, ProductPhoto } from "../../_components/product-forms";
import { archiveProductAction, saveHoursAction, saveProductAction, setGiftNotesAction, setSoldOutAction } from "../../product-actions";
import { HoursForm } from "../../_components/hours-form";

export const metadata: Metadata = { title: "Products" };

/** The business's shop: open or closed, customer ratings, and products. */
export default async function ProductsPage({ params }: PageProps<"/business/[slug]/products">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const membership = actor.memberships.find((m) => m.organizationId === business.id);
  const canManageCatalog = membership?.branchIds === null
    && decide(actor, "catalog.manage", { organizationId: business.id }).allowed;
  const giftBranches = business.branches.filter((branch) => membership?.branchIds === null || membership?.branchIds?.includes(branch.id));
  const giftSettings = await Promise.all(giftBranches.map(async (branch) => ({ branch, enabled: await getGiftNotesEnabled(actor, business.id, branch.id) })));
  const [products, hours, ratings, giftNotesEnabled] = await Promise.all([
    listProducts(actor, business.id),
    getShopHours(actor, business.id),
    shopReviewSummary(business.id, 5).catch(() => null),
  ]);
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
            <p className="text-lg font-bold">{!listed ? (canManageCatalog ? "Set your opening hours to start selling" : "Your shop is not listed yet") : open ? "Your shop is open now" : "Your shop is closed now"}</p>
            <p className="text-sm text-fg-muted">
              {!listed
                ? (canManageCatalog ? "Customers see your shop once you save your opening hours below." : "The business owner or an all-branch manager can set the shop opening hours.")
                : open
                  ? `Customers can order your ${live} available ${live === 1 ? "product" : "products"} until closing time.`
                  : `Customers can look, and order when you open${next ? ` ${next}` : ""}.`}
            </p>
            {hours.length > 0 && <p className="mt-1 text-sm font-semibold">{hoursSummary(hours)}</p>}
          </div>
          <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${open ? "bg-success" : "bg-border"}`} aria-hidden />
        </div>
        {business.status !== "active" && <Alert tone="info">Customers see your shop once Deliverr has verified your business.</Alert>}
        {canManageCatalog && (
          <details className="rounded-[var(--radius-md)] border border-border bg-bg p-3" open={!listed}>
            <summary className="cursor-pointer font-semibold text-primary">{listed ? "Change opening hours" : "Set opening hours"}</summary>
            <div className="mt-3"><HoursForm action={saveHoursAction.bind(null, business.id, business.slug)} initial={hours} /></div>
          </details>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <div><h2 className="font-semibold">Gift presentation</h2><p className="text-sm text-fg-muted">Each branch controls this separately. Enable it only where your team can print and attach gift messages.</p></div>
        {giftSettings.map(({ branch, enabled }) => (
          <div key={branch.id} className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <div><p className="font-semibold">{branch.name}</p><p className="text-sm text-fg-muted">{enabled ? "Printed gift messages are offered" : "Printed gift messages are off"}</p></div>
            <ActionButton action={setGiftNotesAction.bind(null, business.id, business.slug, branch.id)} hidden={{ enabled: enabled ? "0" : "1" }} label={enabled ? "Turn off" : "Enable"} pendingLabel="Saving..." variant="secondary" />
          </div>
        ))}
        {giftSettings.length === 0 && <p className="text-sm text-fg-muted">No branch is assigned to this account.</p>}
      </Card>

      {ratings && (
        <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-label="Customer ratings">
          <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Customer ratings</h2><RatingBadge average={ratings.average} count={ratings.count} /></div>
          {ratings.reviews.length === 0 ? <p className="text-sm text-fg-muted">No ratings yet.</p> : (
            <ul className="flex flex-col gap-2 text-sm">
              {ratings.reviews.map((review, index) => (
                <li key={`${review.at.toISOString()}-${index}`} className="border-t border-border pt-2">
                  <div className="flex items-center justify-between gap-2"><Stars rating={review.rating} /><span className="text-xs text-fg-muted">{review.author}</span></div>
                  {review.comment && <p className="mt-1">{review.comment}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canManageCatalog && (
        <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4" open={products.length === 0}>
          <summary className="cursor-pointer font-semibold text-primary">+ Add a product</summary>
          <div className="mt-4"><ProductForm action={saveProductAction.bind(null, business.id, business.slug, null)} submitLabel="Add product" /></div>
        </details>
      )}

      <section className="flex flex-col gap-3" aria-label="Your products">
        {products.length === 0 && <p className="text-sm text-fg-muted">{canManageCatalog ? "No products yet. Add your first one above." : "No products have been added yet."}</p>}
        {products.map((p) => (
          <Card key={p.id} className="flex flex-col gap-3">
            <div className="flex gap-3">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-surface">
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage; no image optimiser needed
                  <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">No photo</div>}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2"><p className="font-semibold">{p.name}</p><p className="shrink-0 font-bold tabular-nums">{format(fromDto(p.price))}</p></div>
                {p.description && <p className="text-sm text-fg-muted">{p.description}</p>}
                {p.options.length > 0 && <p className="text-sm">Also: {p.options.map((o) => `${o.name} ${format(fromDto(o.price))}`).join(" · ")}</p>}
                <p className={`text-xs font-semibold ${!p.active ? "text-fg-muted" : p.soldOut ? "text-danger" : "text-success"}`}>{!p.active ? "Hidden from customers" : p.soldOut ? "Sold out: customers see it but can't order it" : "Available"}</p>
                {canManageCatalog && <ProductPhoto organizationId={business.id} slug={business.slug} productId={p.id} hasPhoto={Boolean(p.imageUrl)} />}
              </div>
            </div>
            {canManageCatalog && (
              <>
                {p.active && <ActionButton action={setSoldOutAction.bind(null, business.id, business.slug)} hidden={{ productId: p.id, soldOut: p.soldOut ? "0" : "1" }} label={p.soldOut ? "Back in stock" : "Mark as sold out"} pendingLabel="Saving..." variant={p.soldOut ? "primary" : "secondary"} />}
                <details>
                  <summary className="cursor-pointer text-sm font-semibold text-primary">Edit</summary>
                  <div className="mt-3 flex flex-col gap-3">
                    <ProductForm action={saveProductAction.bind(null, business.id, business.slug, p.id)} initial={{ name: p.name, description: p.description, price: toMajorString(fromDto(p.price)).replace(/\.00$/, ""), sizeClass: p.sizeClass, active: p.active, options: p.options.map((o) => `${o.name}, ${toMajorString(fromDto(o.price)).replace(/\.00$/, "")}`).join("\n") }} submitLabel="Save changes" />
                    <ActionButton action={archiveProductAction.bind(null, business.id, business.slug)} hidden={{ productId: p.id }} label="Remove this product" pendingLabel="Removing..." variant="secondary" />
                  </div>
                </details>
              </>
            )}
          </Card>
        ))}
      </section>
    </>
  );
}
