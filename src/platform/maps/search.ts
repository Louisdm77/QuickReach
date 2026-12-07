import "server-only";
import { logger } from "../logging";
import { searchHerePlaces } from "./here";
import type { Circle, PlaceResult } from "./tiles";

const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947 };
const IBADAN_SEARCH_RADIUS_KM = 45;

const GENERIC_QUERY_WORDS = new Set([
  "a", "an", "and", "at", "branch", "branches", "in", "near", "of", "on", "the",
  "shop", "store", "supermarket", "market", "mall", "outlet", "location",
  "estate", "estates", "ibadan", "nigeria", "oyo",
]);
const ACRONYM_STOP_WORDS = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "the", "to"]);
const INSTITUTION_WORDS = new Set([
  "college", "institute", "institution", "polytechnic", "school", "university", "campus",
]);

function buildSearchQueries(query: string): string[] {
  const words = query
    .split(/\\s+/)
    .map((word) => word.replace(/[^\\p{L}\\p{N}]/gu, ""))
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
    && /^[\\p{L}]{2,5}$/u.test(words[0] ?? "")
    && words[0] === words[0]?.toLocaleUpperCase()
    ? words[0]
    : undefined;
  const acronym = isInstitution && phraseAcronym.length >= 2 && phraseAcronym.length <= 6
    ? phraseAcronym
    : directAcronym;
  const variants = [
    query,
    ...(core && core.toLocaleLowerCase() !== query.toLocaleLowerCase()
      && !(isInstitution && core.split(/\\s+/).length === 1)
      ? [core]
      : []),
    ...(acronym ? [acronym, `${acronym} Gate`] : []),
  ];
  return [...new Set(variants)].slice(0, 4);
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

function relevanceScore(query: string, place: PlaceResult): number {
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
  const phrase = normalize(query);
  const label = normalize(place.label);
  const detail = normalize(place.detail);
  const tokens = phrase.split(/\\s+/).filter((word) => word.length > 1 && !GENERIC_QUERY_WORDS.has(word));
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
  const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ");
  const label = normalize(candidate.label);
  return existing.some((place) => {
    if (label !== normalize(place.label)) return false;
    const latDistance = (candidate.latitude - place.latitude) * 111;
    const lngDistance = (candidate.longitude - place.longitude) * 111 * Math.cos((candidate.latitude * Math.PI) / 180);
    return Math.hypot(latDistance, lngDistance) < 0.2;
  });
}

/**
 * HERE-only place search mode. Google, TomTom and Photon are intentionally
 * disconnected so returned results can be attributed exclusively to HERE.
 */
export async function searchPlaces(query: string, _near: Circle): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  if (q.length < 3) return [];

  if (!process.env.HERE_API_KEY) {
    logger.warn({ module: "maps", operation: "place_search", provider: "here" }, "HERE_API_KEY is not configured");
    return [];
  }

  const queries = buildSearchQueries(q);
  const searchArea = { ...IBADAN_CENTER, radiusKm: IBADAN_SEARCH_RADIUS_KM };
  const responses = await Promise.all(queries.map((term) =>
    searchHerePlaces(term, searchArea).catch((error: unknown) => {
      logger.warn({ module: "maps", operation: "place_search", provider: "here", query: term, err: error }, "HERE Discover search failed for a query variant");
      return [];
    }),
  ));
  const hereResults = responses.flat();
  const combined: PlaceResult[] = [];
  for (const result of hereResults) {
    if (distanceKm(result, IBADAN_CENTER) <= IBADAN_SEARCH_RADIUS_KM && !isDuplicate(result, combined)) {
      combined.push(result);
    }
  }

  const ranked = combined
    .map((result) => ({
      result,
      relevance: Math.max(...queries.map((term) => relevanceScore(term, result))),
    }))
    .filter(({ relevance }) => relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || distanceKm(a.result, IBADAN_CENTER) - distanceKm(b.result, IBADAN_CENTER));

  const sorted = ranked.slice(0, 10);
  logger.info({
    module: "maps",
    operation: "place_search_summary",
    providerMode: "here_only",
    query: q,
    queryVariants: queries,
    hereCandidates: hereResults.length,
    candidatesInIbadanRadius: combined.length,
    rejectedByTextRelevance: combined.length - ranked.length,
    returned: sorted.length,
    returnedPlaces: sorted.map(({ result }) => ({ label: result.label, detail: result.detail, latitude: result.latitude, longitude: result.longitude })),
  }, "HERE-only place search summary");

  return sorted.map(({ result }) => result);
}
