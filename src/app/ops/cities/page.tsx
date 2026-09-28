import type { Metadata } from "next";
import Link from "next/link";
import { listCitiesForAdmin } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { Alert, Card } from "@/ui";

export const metadata: Metadata = { title: "Cities and prices" };

export default async function OpsCitiesPage() {
  const actor = await getActor();
  if (!actor) return null;
  let cities;
  try {
    cities = await listCitiesForAdmin(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include city settings.</Alert>;
  }
  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-2xl font-bold">Cities and prices</h1>
      <ul className="grid gap-4 md:grid-cols-2">
        {cities.map((c) => (
          <li key={c.id}>
            <Link href={`/ops/cities/${c.slug}`}>
              <Card className="flex flex-col gap-1 hover:border-primary">
                <h2 className="text-lg font-semibold">{c.name}</h2>
                <p className="text-sm text-fg-muted">{c.region}</p>
                <p className="text-sm">
                  Status: <strong className="capitalize">{c.status}</strong>
                  {c.deliveryArea ? ` · delivers within ${c.deliveryArea.radiusKm} km` : " · no delivery area yet"}
                </p>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
