import "server-only";
import { logger } from "../logging";
import { searchHerePlaces } from "./here";
import type { Circle, PlaceResult } from "./tiles";

/**
 * Address and landmark search for placing map pins. Runs on the server only.
 *
 * Google Places provides strong business/address coverage, while Photon adds
 * OpenStreetMap results that may contain local names missing from Google.
 * Results from both providers are suggestions; the person still confirms the pin.
 */

const TIMEOUT_MS = 7000;

// QuickReach's current service area is Ibadan. Provider "bias" is soft, so
// explicitly keep results within the wider Ibadan search region to prevent
// unrelated cities (for example Lagos or New York) appearing in the picker.
const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947 };
const IBADAN_SEARCH_RADIUS_KM = 45;

// Generic category and locality words add little value when identifying a named POI.
// Stripping them lets a business search discover branches indexed under a shorter
// brand name, while retaining distinctive words such as estate names and landmarks.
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
  // Also recognise a short acronym entered directly, without maintaining a
  // place-by-place alias list for every institution in the service area.
  const directAcronym = words.length === 1
    && /^[\p{L}]{2,5}$/u.test(words[0] ?? "")
    && words[0] === words[0]?.toLocaleUpperCase()
    ? words[0]
    : undefined;
  const acronym = isInstitution && phraseAcronym.length >= 2 && phraseAcronym.length <= 6
    ? phraseAcronym
    : directAcronym;
  const variants = [
    query,
    ...(core && core.toLocaleLowerCase() !== query.toLocaleLowerCase()
      && !(isInstitution && core.split(/\s+/).length === 1)
      ? [core]
      : []),
    ...(acronym ? [acronym, `${acronym} Gate`] : []),
  ];

  // Keep provider fan-out bounded. The same rules work for institutions,
  // estates, commercial brands and multi-branch businesses across the service area.
  return [...new Set(variants)].slice(0, 4);
}
function relevanceScore(query: string, place: PlaceResult): number {
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const phrase = normalize(query);
  const label = normalize(place.label);
  const detail = normalize(place.detail);
  const tokens = phrase.split(/\s+/).filter((word) => word.length > 1 && !GENERIC_QUERY_WORDS.has(word));
  // Category-only searches (for example, "supermarket") remain location-ranked.
  if (tokens.length === 0) return 1;
  const labelMatches = tokens.filter((word) => label.split(" ").includes(word)).length;
  const detailMatches = tokens.filter((word) => detail.split(" ").includes(word)).length;
  const matched = new Set([...label.split(" "), ...detail.split(" ")]);
  const coverage = tokens.filter((word) => matched.has(word)).length;
  if (coverage === 0) return 0;
  const exactPhraseBonus = label.includes(phrase) ? 100 : 0;
  return exactPhraseBonus + labelMatches * 10 + detailMatches * 3 + (coverage / tokens.length);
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

async function searchGoogle(key: string, query: string, near: Circle): Promise<PlaceResult[]> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
      "x-goog-fieldmask": "places.displayName,places.formattedAddress,places.location",
    },
    body: JSON.stringify({
      textQuery: query,
      maxResultCount: 20,
      locationBias: { circle: { center: { latitude: near.latitude, longitude: near.longitude }, radius: 50_000 } },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: 86_400 },
  });
  if (!res.ok) throw new Error(`google places responded ${res.status}`);
  const body = (await res.json()) as { places?: { displayName?: { text?: string }; formattedAddress?: string; location?: { latitude: number; longitude: number } }[] };
  return (body.places ?? [])
    .filter((p) => p.location)
    .map((p) => ({ label: p.displayName?.text ?? p.formattedAddress ?? query, detail: p.formattedAddress ?? "", latitude: p.location!.latitude, longitude: p.location!.longitude }));
}

type TomTomResult = {
  title?: string;
  position?: { coordinates?: [number, number] };
  address?: {
    municipality?: string;
    municipalitySubdivision?: string;
    countrySubdivision?: string;
    street?: string;
    houseNumber?: string;
    freeformAddress?: string;
  };
};

async function searchTomTom(key: string, query: string, near: Circle): Promise<PlaceResult[]> {
  const res = await fetch("https://api.tomtom.com/maps/orbis/places/discover", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "TomTom-Api-Key": key,
      "TomTom-Api-Version": "3",
      "Attributes": "results(title,position,address)",
    },
    body: JSON.stringify({
      query,
      maxResults: 50,
      origin: { type: "point", coordinates: [near.longitude, near.latitude] },
      // Keep the search country-scoped. The application applies its own
      // 45 km Ibadan radius after results are returned. Omitting the API's
      // optional geometry filter avoids provider-specific circle schema errors.
      filters: { countryCodesIso2: ["NG"] },
      preferences: {
        geometry: { type: "point", coordinates: [near.longitude, near.latitude] },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: 86_400 },
  });
  if (!res.ok) throw new Error(`TomTom Places responded ${res.status}`);
  const body = (await res.json()) as { results?: TomTomResult[] };
  return (body.results ?? []).flatMap((place) => {
    const coordinates = place.position?.coordinates;
    if (!coordinates || coordinates.length < 2) return [];
    const address = place.address;
    const detail = address?.freeformAddress
      ?? [address?.street && [address.houseNumber, address.street].filter(Boolean).join(" "), address?.municipalitySubdivision, address?.municipality, address?.countrySubdivision].filter(Boolean).join(", ");
    return [{
      label: place.title ?? detail ?? query,
      detail: detail ?? "",
      latitude: coordinates[1],
      longitude: coordinates[0],
    }];
  });
}

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; district?: string; locality?: string; city?: string; county?: string; state?: string };
};

async function searchPhoton(query: string, near: Circle): Promise<PlaceResult[]> {
  // Use the Ibadan-area centre to rank nearby matches, but do not send a
  // bounding box: a delivery-zone-sized box can hide valid places elsewhere
  // in the city (for example Oluyole Estate when the zone is around Moniya).
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=50&lang=en&lat=${near.latitude}&lon=${near.longitude}`;
  const res = await fetch(url, { headers: { "user-agent": "Deliverr (delivery app; address search)" }, signal: AbortSignal.timeout(TIMEOUT_MS), next: { revalidate: 86_400 } });
  if (!res.ok) throw new Error(`photon responded ${res.status}`);
  const body = (await res.json()) as { features?: PhotonFeature[] };
  return (body.features ?? []).map((f) => {
    const p = f.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    const label = p.name ?? (street || p.district || p.locality || query);
    const detail = [p.name ? street : null, p.district ?? p.locality, p.city ?? p.county, p.state].filter((x): x is string => Boolean(x) && x !== label).join(", ");
    return { label, detail, latitude: f.geometry.coordinates[1], longitude: f.geometry.coordinates[0] };
  });
}

function isDuplicate(candidate: PlaceResult, existing: PlaceResult[]): boolean {
  const label = candidate.label.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  return existing.some((place) => {
    const otherLabel = place.label.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
    if (label !== otherLabel) return false;
    // Keep branches with the same name when they are meaningfully far apart.
    const latDistance = (candidate.latitude - place.latitude) * 111;
    const lngDistance = (candidate.longitude - place.longitude) * 111 * Math.cos((candidate.latitude * Math.PI) / 180);
    return Math.hypot(latDistance, lngDistance) < 0.2;
  });
}

export async function searchPlaces(query: string, near: Circle): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  if (q.length < 3) return [];

  const key = process.env.GOOGLE_MAPS_SERVER_KEY;
  const hereKey = process.env.HERE_API_KEY;
  const tomtomKey = process.env.TOMTOM_API_KEY;
  // Never let a soft provider bias turn an Ibadan search into worldwide results.
  // Use the selected map area for ranking only when it is itself in Ibadan.
  const rankingOrigin = distanceKm(near, IBADAN_CENTER) <= IBADAN_SEARCH_RADIUS_KM ? near : IBADAN_CENTER;
  // Search the exact phrase plus bounded generic variants (short brand names
  // and institution acronyms) so branch coverage does not depend on hardcoded POIs.
  const queries = buildSearchQueries(q);
  const searchArea = { ...IBADAN_CENTER, radiusKm: IBADAN_SEARCH_RADIUS_KM };
  const [googleResults, hereResults, tomtomResults, photonResults] = await Promise.all([
    key
      ? Promise.all(queries.map((term) => searchGoogle(key, term, searchArea).catch((error: unknown) => {
          logger.warn({ module: "maps", operation: "place_search", provider: "google", query: term, err: error }, "Google Places search failed for a query variant");
          return [];
        }))).then((results) => results.flat())
      : Promise.resolve([]),
    hereKey
      ? Promise.all(queries.map((term) => searchHerePlaces(term, searchArea).catch((error: unknown) => {
          logger.warn({ module: "maps", operation: "place_search", provider: "here", query: term, err: error }, "HERE Discover search failed for a query variant");
          return [];
        }))).then((results) => results.flat())
      : Promise.resolve([]),
    tomtomKey
      ? Promise.all(queries.map((term) => searchTomTom(tomtomKey, term, searchArea).catch((error: unknown) => {
          logger.warn({ module: "maps", operation: "place_search", provider: "tomtom", query: term, err: error }, "TomTom Places search failed for a query variant");
          return [];
        }))).then((results) => results.flat())
      : Promise.resolve([]),
    Promise.all(queries.map((term) => searchPhoton(term, searchArea).catch((error: unknown) => {
      logger.warn({ module: "maps", operation: "place_search", provider: "photon", query: term, err: error }, "OpenStreetMap search failed for a query variant");
      return [];
    }))).then((results) => results.flat()),
  ]);

  // Log provider yield separately from ranking/filtering. This lets us distinguish
  // missing provider coverage from results discarded by application logic.
  const withinRadius = (items: PlaceResult[]) => items.filter((result) => distanceKm(result, IBADAN_CENTER) <= IBADAN_SEARCH_RADIUS_KM);
  const providerCounts = {
    google: googleResults.length,
    here: hereResults.length,
    tomtom: tomtomResults.length,
    photon: photonResults.length,
  };
  const inRadiusCounts = {
    google: withinRadius(googleResults).length,
    here: withinRadius(hereResults).length,
    tomtom: withinRadius(tomtomResults).length,
    photon: withinRadius(photonResults).length,
  };

  // HERE and TomTom results supplement Google; Photon fills gaps with OSM listings.
  const combined: PlaceResult[] = [];
  for (const result of googleResults) {
    if (!isDuplicate(result, combined)) combined.push(result);
  }
  for (const result of hereResults) {
    if (!isDuplicate(result, combined)) combined.push(result);
  }
  for (const result of tomtomResults) {
    if (!isDuplicate(result, combined)) combined.push(result);
  }
  for (const result of photonResults) {
    if (!isDuplicate(result, combined)) combined.push(result);
  }
  const inRadius = combined.filter((result) => distanceKm(result, IBADAN_CENTER) <= IBADAN_SEARCH_RADIUS_KM);
  const ranked = inRadius
    .map((result) => ({
      result,
      // A result can match a generated short-name or acronym variant even when
      // its indexed name differs from the full phrase the person typed.
      relevance: Math.max(...queries.map((term) => relevanceScore(term, result))),
    }));
  const relevant = ranked
    .filter(({ relevance }) => relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || distanceKm(a.result, rankingOrigin) - distanceKm(b.result, rankingOrigin));

  // Return only relevant matches, up to ten. This keeps the picker focused
  // while allowing multiple branches to appear when providers have them indexed.
  const sorted = relevant.slice(0, 10);

  logger.info({
    module: "maps",
    operation: "place_search_summary",
    query: q,
    queryVariants: queries.length,
    providerCandidates: providerCounts,
    providerCandidatesInIbadanRadius: inRadiusCounts,
    combinedAfterDeduplication: combined.length,
    candidatesInIbadanRadius: inRadius.length,
    rejectedByTextRelevance: ranked.length - relevant.length,
    retainedAsLowConfidenceFallback: 0,
    returned: sorted.length,
    returnedPlaces: sorted.map(({ result }) => ({ label: result.label, detail: result.detail, latitude: result.latitude, longitude: result.longitude })),
  }, "Place search provider and filtering summary");

  return sorted.map(({ result }) => result);
}
