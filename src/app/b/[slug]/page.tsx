import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublicBusiness } from "@/modules/organizations/server";
import { shopRatings } from "@/modules/reviews/server";
import { buttonClasses, Card } from "@/ui";
import { PublicFrame, VerifiedBadge } from "../../_components/public-frame";
import { RatingBadge } from "../../_components/stars";

export async function generateMetadata({ params }: PageProps<"/b/[slug]">): Promise<Metadata> {
  const b = await getPublicBusiness((await params).slug).catch(() => null);
  return { title: b ? `${b.name} on QuickReach` : "QuickReach", robots: { index: false } };
}

/** A business's public card (from its link or QR code), with a way into its shop. */
export default async function BusinessProfilePage({ params }: PageProps<"/b/[slug]">) {
  const b = await getPublicBusiness((await params).slug);
  if (!b) notFound();
  const rating = (await shopRatings([b.id])).get(b.id) ?? { average: null, count: 0 };
  return (
    <PublicFrame>
      <Card className="flex flex-col items-center gap-3 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-[var(--radius-lg)] bg-primary font-display text-4xl font-extrabold text-primary-fg" aria-hidden>
          {b.name.slice(0, 1)}
        </span>
        <h1 className="text-3xl">{b.name}</h1>
        <p className="text-fg-muted">
          {b.kind}
          {b.area ? ` · ${b.area}` : ""}
          {b.city ? `, ${b.city}` : ""}
        </p>
        <VerifiedBadge yes={b.verified} label={b.verified ? "Verified by QuickReach" : "Not verified yet"} />
        {b.hasShop && <RatingBadge average={rating.average} count={rating.count} />}
      </Card>
      {b.hasShop ? (
        <Link href={`/shop/${b.slug}` as Route} className={buttonClasses("primary", true)}>
          Order from {b.name}
        </Link>
      ) : (
        <p className="text-center text-sm text-fg-muted">{b.name} uses QuickReach riders for its deliveries.</p>
      )}
      <Link href="/sign-up?as=customer" className="text-center text-sm font-bold text-primary">
        New to QuickReach? Create an account
      </Link>
    </PublicFrame>
  );
}
