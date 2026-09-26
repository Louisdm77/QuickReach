import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError } from "@/platform/errors";

export type CityReadiness = {
  id: string;
  name: string;
  status: string;
  activeServiceAreas: number;
  activeZones: number;
  activePricingRuleSets: number;
};

export type OperationsOverview = {
  scope: "all" | "cities";
  cities: CityReadiness[];
  businesses: { pendingVerification: number; active: number; suspended: number };
  riders: { applicants: number; pendingVerification: number; active: number; online: number };
  documentsAwaitingReview: number;
  orders: { today: number; open: number };
  deliveries: { today: number; active: number; unassigned: number; failedToday: number };
  generatedAt: Date;
};

type Count = { n: number };

/**
 * Live counts for the operations center overview. Every number comes from the
 * database at request time; nothing is estimated or sample data.
 * City-limited staff only see their cities.
 */
export async function getOperationsOverview(actor: Actor): Promise<OperationsOverview> {
  const scope = platformCityScope(actor, "analytics.view");
  if (scope === "none") throw ForbiddenError("operations.overview_forbidden", { userId: actor.userId });

  const sql = db();
  const all = scope === "all";
  const cityIds = all ? [] : scope;
  const inScope = (column: string) => sql`(${all} or ${sql(column)} = any(${sql.array(cityIds)}::uuid[]))`;
  // "Today" is the business day in each city's own time zone (Ibadan: Africa/Lagos).
  const todayStart = sql`date_trunc('day', now() at time zone c.time_zone) at time zone c.time_zone`;

  const [cities, orgs, riders, online, docs, orders, deliveries] = await Promise.all([
    sql<CityReadiness[]>`
      select c.id, c.name, c.status,
        (select count(*)::int from geo.service_areas sa where sa.city_id = c.id and sa.is_active) as "activeServiceAreas",
        (select count(*)::int from geo.zones z join geo.service_areas sa on sa.id = z.service_area_id
           where sa.city_id = c.id and z.is_active) as "activeZones",
        (select count(*)::int from pricing.rule_sets r where r.city_id = c.id and r.status = 'active'
           and r.effective_from <= now() and (r.effective_to is null or r.effective_to > now())) as "activePricingRuleSets"
      from geo.cities c
      where ${inScope("c.id")}
      order by c.name`,
    sql<{ status: string; n: number }[]>`
      select o.status, count(*)::int as n from org.organizations o
      where o.is_demo = false and (${all} or exists (
        select 1 from org.vendor_branches b where b.organization_id = o.id and b.city_id = any(${sql.array(cityIds)}::uuid[])))
      group by o.status`,
    sql<{ status: string; n: number }[]>`
      select d.status, count(*)::int as n from fleet.drivers d
      where d.is_demo = false and ${inScope("d.home_city_id")}
      group by d.status`,
    sql<Count[]>`
      select count(*)::int as n from fleet.driver_availability a
      where a.state = 'online' and ${inScope("a.city_id")}`,
    sql<Count[]>`
      select count(*)::int as n from fleet.driver_documents dd join fleet.drivers d on d.id = dd.driver_id
      where dd.status = 'submitted' and ${inScope("d.home_city_id")}`,
    sql<{ today: number; open: number }[]>`
      select
        count(*) filter (where o.created_at >= ${todayStart})::int as today,
        count(*) filter (where o.status in ('pending', 'confirmed', 'preparing', 'ready'))::int as open
      from commerce.orders o
      join org.vendor_branches b on b.id = o.branch_id
      join geo.cities c on c.id = b.city_id
      where o.is_demo = false and ${inScope("b.city_id")}`,
    sql<{ today: number; active: number; unassigned: number; failed_today: number }[]>`
      select
        count(*) filter (where d.created_at >= ${todayStart})::int as today,
        count(*) filter (where d.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))::int as active,
        count(*) filter (where d.status = 'searching_for_driver')::int as unassigned,
        count(*) filter (where d.status = 'failed' and d.status_changed_at >= ${todayStart})::int as failed_today
      from logistics.deliveries d
      join geo.cities c on c.id = d.city_id
      where d.is_demo = false and ${inScope("d.city_id")}`,
  ]);

  const byStatus = (rows: readonly { status: string; n: number }[], status: string) => rows.find((r) => r.status === status)?.n ?? 0;
  const o = orders[0];
  const d = deliveries[0];

  return {
    scope: all ? "all" : "cities",
    cities: [...cities],
    businesses: {
      pendingVerification: byStatus(orgs, "pending_verification"),
      active: byStatus(orgs, "active"),
      suspended: byStatus(orgs, "suspended"),
    },
    riders: {
      applicants: byStatus(riders, "applicant"),
      pendingVerification: byStatus(riders, "pending_verification"),
      active: byStatus(riders, "active"),
      online: online[0]?.n ?? 0,
    },
    documentsAwaitingReview: docs[0]?.n ?? 0,
    orders: { today: o?.today ?? 0, open: o?.open ?? 0 },
    deliveries: { today: d?.today ?? 0, active: d?.active ?? 0, unassigned: d?.unassigned ?? 0, failedToday: d?.failed_today ?? 0 },
    generatedAt: new Date(),
  };
}

export type ReadinessItem = { key: string; label: string; done: boolean; detail: string };

/** What still stands between a city and taking real deliveries. Derived from the data above. */
export function launchReadiness(city: CityReadiness, overview: OperationsOverview): ReadinessItem[] {
  return [
    {
      key: "service_area",
      label: "Service area drawn and active",
      done: city.activeServiceAreas > 0,
      detail: city.activeServiceAreas > 0 ? `${city.activeServiceAreas} active` : "Addresses cannot be accepted until the delivery area is drawn.",
    },
    {
      key: "zones",
      label: "Delivery zones defined",
      done: city.activeZones > 0,
      detail: city.activeZones > 0 ? `${city.activeZones} zones` : "Zones drive pricing bands and rider pools.",
    },
    {
      key: "pricing",
      label: "Delivery pricing active",
      done: city.activePricingRuleSets > 0,
      detail: city.activePricingRuleSets > 0 ? "Pricing rules in force" : "No delivery price can be quoted yet.",
    },
    {
      key: "riders",
      label: "Verified riders",
      done: overview.riders.active > 0,
      detail: `${overview.riders.active} verified, ${overview.riders.pendingVerification} awaiting review`,
    },
    {
      key: "businesses",
      label: "Verified businesses",
      done: overview.businesses.active > 0,
      detail: `${overview.businesses.active} verified, ${overview.businesses.pendingVerification} awaiting review`,
    },
    {
      key: "status",
      label: "City opened for orders",
      done: city.status === "pilot" || city.status === "live",
      detail: `Current status: ${city.status}`,
    },
  ];
}
