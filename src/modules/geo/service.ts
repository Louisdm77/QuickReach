import "server-only";
import { db } from "@/platform/db";

export type CityOption = { id: string; name: string; region: string; status: string };

/** Cities people can register in: every city in an active country, launched or not. */
export async function listCities(): Promise<CityOption[]> {
  const rows = await db()<CityOption[]>`
    select c.id, c.name, r.name as region, c.status
    from geo.cities c
    join geo.regions r on r.id = c.region_id
    join geo.countries co on co.code = r.country_code
    where co.is_active
    order by c.name`;
  return [...rows];
}
