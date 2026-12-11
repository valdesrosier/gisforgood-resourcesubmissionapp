/**
 * region_country values and their representative points (ADR-0002).
 *
 * region_country stores the LABEL (name = label in the XLSForm), e.g. "Lebanon" or
 * "Relevant to several countries in Africa". Countries use the Esri World Countries Centroids
 * point; multi-country regions use a hand-picked representative point inside the region; Global
 * keeps the origin. Source data: regionCountry.generated.ts (scripts/gen_codes.py).
 */
import { REGION_COUNTRY, type RegionCountry } from './regionCountry.generated';

export { REGION_COUNTRY, type RegionCountry } from './regionCountry.generated';

export interface Point { x: number; y: number }

export const REGION_GLOBAL = 'Global or relevant to several regions';

/** Legacy or alternative spellings seen in data or model output -> canonical value. */
const ALIASES: Record<string, string> = {
  'relevant to several countries in north america': 'Relevant to several countries in Northern America',
  'relevant to several countries in latin america': 'Relevant to several countries in Latin America and the Caribbean',
  'relevant to several countries in south america': 'Relevant to several countries in Latin America and the Caribbean',
  global: REGION_GLOBAL,
  'united states of america': 'United States',
  usa: 'United States',
  turkey: 'Turkiye',
  'türkiye': 'Turkiye',
  palestine: 'Palestinian Territory',
  'state of palestine': 'Palestinian Territory',
  'democratic republic of the congo': 'Congo DRC',
  "cote d'ivoire": "Côte d'Ivoire",
};

export function normalize(name: string): string {
  return name.trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ');
}

const BY_NAME = new Map<string, RegionCountry>(REGION_COUNTRY.map((e) => [normalize(e.name), e]));
const BY_ISO3 = new Map<string, RegionCountry>(
  REGION_COUNTRY.filter((e) => e.iso3).map((e) => [e.iso3 as string, e]),
);

/** Resolve free text to a canonical region_country value, or null when unknown. */
export function canonicalRegionCountry(name: string | null | undefined): string | null {
  if (!name) return null;
  const n = normalize(name);
  const alias = ALIASES[n];
  if (alias) return alias;
  return BY_NAME.get(n)?.name ?? null;
}

export function isKnownRegionCountry(name: string | null | undefined): boolean {
  return name != null && BY_NAME.has(normalize(name));
}

/** Country value for an ISO 3166-1 alpha-3 code (e.g. the GLIDE suffix), or null. */
export function countryForIso3(iso3: string | null | undefined): string | null {
  return iso3 ? BY_ISO3.get(iso3.toUpperCase())?.name ?? null : null;
}

/** ISO3 code of a country value; null for regions, Global and unknown values. */
export function iso3ForRegionCountry(regionCountry: string | null | undefined): string | null {
  const canonical = canonicalRegionCountry(regionCountry);
  return (canonical ? BY_NAME.get(normalize(canonical))?.iso3 : null) ?? null;
}

/** Representative point for a region_country value. Blank, Global and unknown -> origin. */
export function centroidFor(regionCountry: string | null | undefined): Point {
  const canonical = canonicalRegionCountry(regionCountry);
  const e = canonical ? BY_NAME.get(normalize(canonical)) : undefined;
  return e ? { x: e.x, y: e.y } : { x: 0, y: 0 };
}
