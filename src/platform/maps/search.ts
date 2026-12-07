import "server-only";
import { db } from "@/platform/db";
import { logger } from "../logging";
import { searchHerePlaces } from "./here";
import { searchTomTomPlaces } from "./tomtom";
import type { Circle, PlaceResult } from "./tiles";

const GENERIC_QUERY_WORDS = new Set([
  "a", "an", "and", "at", "branch", "branches", "in", "near", "of", "on", "the",
  "shop", "store", "supermarket", "market", "mall", "outlet", "location",
  "estate", "estates", "ibadan", "nigeria", "oyo",
]);
const ACRONYM_STOP_WORDS = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "the", "to"]);
const INSTITUTION_WORDS = new Set([
  "college", "institute", "institution", "polytechnic", "school", "university", "campus",
]);

/**
 * Common Ibadan names people use in conversation. Search both the familiar
 * name and its expanded form so a sender does not need to know a formal POI name.
 */
const IBADAN_PLACE_ALIASES: Record<string, string> = {
  ui: "University of Ibadan",
  iita: "International Institute of Tropical Agriculture",
};

function buildSearchQueries(query: string): string[] {
  const words = query
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const normalizedWords = words.map((word) => word.toLocaleLowerCase());
  const core = words
    .filter((word) => !GENERIC_QUERY_WORDS.has(word.toLocaleLowerCase()))
    .join(" ")
    .trim();
  const isInstitution = normalizedWords.some((word) => INSTITUTION_WORDS.has(word));
  const phraseAcronym = words
    .filter((word) => !ACRONYM_STOP_WORDS.has(word.toLocaleLowerCase()))
    .map((word) => [...word][0] ?? "")
    .join("")
    .toLocaleUpperCase();
  const directAcronym = words.length === 1
    && /^[\p{L}]{2,5}$/u.test(words[0] ?? "")
    && words[0] === words[0]?.toLocaleUpperCase()
    ? words[0]
    : undefined;
  const acronym = isInstitution && phraseAcronym.length >= 2 && phraseAcronym.length <= 6
    ? phraseAcronym
    : directAcronym;

  const expandedWords = words.map((word) => IBADAN_PLACE_ALIASES[word.toLocaleLowerCase()] ?? word);
  const aliasExpansion = expandedWords.some((word, index) => word !== words[index])
    ? expandedWords.join(" ")
    : undefined;
  const aliasMainGate = aliasExpansion && normalizedWords.includes("gate")
    ? aliasExpansion.replace(/\bgate\b/i, "Main Gate")
    : undefined;

  const variants = [
    query,
    ...(aliasExpansion ? [aliasExpansion] : []),
    ...(aliasMainGate ? [aliasMainGate] : []),
    ...(core && core.toLocaleLowerCase() !== query.toLocaleLowerCase()
      && !(isInstitution && core.split(/\s+/).length === 1)
      ? [core]
      : []),
    ...(acronym ? [acronym, `${acronym} Gate`] : []),
  ];
  return [...new Set(variants)].slice(0, 5);
}

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

async function searchRegisteredBranches(query: string, near: Circle): Promise<PlaceResult[]> {
  try {
    const sql = db();
    const tokens = query.toLocaleLowerCase().split(/\s+/).map((token) => token.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
    if (tokens.length === 0) return [];
    const rows = await sql<{
      organizationName: string;
      branchName: string;
      line1: string;
      area: string | null;
      city: string;
      latitude: number;
      longitude: number;
    }[]>`
      select o.display_name as "organizationName", b.name as "branchName",
             a.line1, a.area, c.name as city,
             extensions.st_y(b.point)::float8 as latitude,
             extensions.st_x(b.point)::float8 as longitude
      from org.vendor_branches b
      join org.organizations o on o.id = b.organization_id
      join org.vendors v on v.id = b.vendor_id
      join geo.addresses a on a.id = b.address_id
      join geo.cities c on c.id = b.city_id
      where b.is_active
        and o.status = 'active'
        and v.status = 'active'
        and not exists (
          select 1
          from unnest(${sql.array(tokens)}::text[]) as terms(term)
          where lower(concat_ws(' ', o.display_name, b.name, a.line1, a.area, a.landmark, c.name)) not like '%' || term || '%'
        )
      order by o.display_name, b.name
      limit 100
    `;
    return rows
      .filter((row) => distanceKm(row, near) <= near.radiusKm)
      .map((row) => ({
        label: row.organizationName.toLocaleLowerCase() === row.branchName.toLocaleLowerCase()
          ? row.organizationName
          : `${row.organizationName} — ${row.branchName}`,
        detail: [row.line1, row.area, row.city].filter(Boolean).join(", "),
        latitude: row.latitude,
        longitude: row.longitude,
      }))
      .slice(0, 10);
  } catch (error) {
    // A branch-directory lookup must never prevent external place search from working.
    logger.warn({ module: "maps", operation: "registered_branch_search", err: error }, "Registered branch lookup failed");
    return [];
  }
}
function relevanceScore(query: string, place: PlaceResult): number {
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const phrase = normalize(query);
  const label = normalize(place.label);
  const detail = normalize(place.detail);
  const tokens = phrase.split(/\s+/).filter((word) => word.length > 1 && !GENERIC_QUERY_WORDS.has(word));
  if (tokens.length === 0) return 1;
  const labelWords = label.split(" ");
  const detailWords = detail.split(" ");
  const matched = new Set([...labelWords, ...detailWords]);
  const coverage = tokens.filter((word) => matched.has(word)).length;
  if (coverage === 0) return 0;
  const exactPhraseBonus = label.includes(phrase) ? 100 : 0;
  const labelMatches = tokens.filter((word) => labelWords.includes(word)).length;
  const detailMatches = tokens.filter((word) => detailWords.includes(word)).length;
  return exactPhraseBonus + labelMatches * 10 + detailMatches * 3 + coverage / tokens.length;
}

function isDuplicate(candidate: PlaceResult, existing: PlaceResult[]): boolean {
  const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const label = normalize(candidate.label);
  return existing.some((place) => {
    if (label !== normalize(place.label)) return false;
    const latDistance = (candidate.latitude - place.latitude) * 111;
    const lngDistance = (candidate.longitude - place.longitude) * 111 * Math.cos((candidate.latitude * Math.PI) / 180);
    return Math.hypot(latDistance, lngDistance) < 0.2;
  });
}

/**
 * Registered, verified QuickReach branches are searched first. HERE remains
 * primary; TomTom is queried only when HERE has no sufficiently strong match.
 * Both external providers are constrained to the delivery area selected by
 * the sender, and the final list is relevance-ranked and capped at ten.
 */
export async function searchPlaces(query: string, near: Circle): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  if (q.length < 3) return [];

  const registered = await searchRegisteredBranches(q, near);
  const queries = buildSearchQueries(q);
  const combined: PlaceResult[] = [...registered];
  let hereResults: PlaceResult[] = [];
  let tomTomResults: PlaceResult[] = [];

  if (process.env.HERE_API_KEY) {
    const responses = await Promise.all(queries.map((term) =>
      searchHerePlaces(term, near).catch((error: unknown) => {
        logger.warn({ module: "maps", operation: "place_search", provider: "here", query: term, err: error }, "HERE Discover search failed for a query variant");
        return [];
      }),
    ));
    hereResults = responses.flat();
  }

  for (const result of hereResults) {
    if (distanceKm(result, near) <= near.radiusKm && !isDuplicate(result, combined)) combined.push(result);
  }

  const queryTokens = q.toLocaleLowerCase().split(/\s+/).filter((word) => word.length > 1 && !GENERIC_QUERY_WORDS.has(word));
  const strongMatchThreshold = Math.max(1, queryTokens.length) * 10 + 1;
  const hereStrength = hereResults.reduce(
    (best, place) => Math.max(best, ...queries.map((term) => relevanceScore(term, place))),
    0,
  );
  const shouldUseTomTom = Boolean(process.env.TOMTOM_API_KEY)
    && (!process.env.HERE_API_KEY || hereStrength < strongMatchThreshold);

  if (shouldUseTomTom) {
    const responses = await Promise.all(queries.map((term) =>
      searchTomTomPlaces(term, near).catch((error: unknown) => {
        logger.warn({ module: "maps", operation: "place_search", provider: "tomtom", query: term, err: error }, "TomTom Search failed for a query variant");
        return [];
      }),
    ));
    tomTomResults = responses.flat();
    for (const result of tomTomResults) {
      if (distanceKm(result, near) <= near.radiusKm && !isDuplicate(result, combined)) combined.push(result);
    }
  }

  const ranked = combined
    .map((result) => ({
      result,
      relevance: Math.max(...queries.map((term) => relevanceScore(term, result))),
      isRegistered: registered.includes(result),
    }))
    .filter(({ relevance }) => relevance > 0)
    .sort((a, b) => Number(b.isRegistered) - Number(a.isRegistered)
      || b.relevance - a.relevance
      || distanceKm(a.result, near) - distanceKm(b.result, near));

  const sorted = ranked.slice(0, 10);
  logger.info({
    module: "maps",
    operation: "place_search_summary",
    providerMode: shouldUseTomTom ? "registered_branches_here_tomtom_fallback" : process.env.HERE_API_KEY ? "registered_branches_plus_here" : "registered_branches_plus_tomtom",
    query: q,
    queryVariants: queries,
    registeredBranchCandidates: registered.length,
    hereCandidates: hereResults.length,
    tomTomCandidates: tomTomResults.length,
    returned: sorted.length,
    returnedPlaces: sorted.map(({ result }) => ({ label: result.label, detail: result.detail, latitude: result.latitude, longitude: result.longitude })),
  }, "Registered-branch plus external place search summary");

  return sorted.map(({ result }) => result);
}
