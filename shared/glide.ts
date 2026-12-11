/**
 * GLIDE numbers (https://glidenumber.net): XX-YYYY-NNNNNN-ISO, e.g. EQ-2023-000015-TUR.
 * XX = two-letter hazard code, YYYY = year, NNNNNN = sequence, ISO = ISO 3166-1 alpha-3 country.
 * The hzrd_type labels start with the same two-letter codes ("EQ - Earthquake"), which is how a
 * GLIDE prefix maps to a hazard code.
 */
import { CHOICE_LISTS } from './choices.generated';

export const GLIDE_PATTERN = /^[A-Z]{2}-\d{4}-\d{6}-[A-Z]{3}$/;
const GLIDE_IN_TEXT = /\b([A-Z]{2})-(\d{4})-(\d{6})-([A-Z]{3})\b/;

export interface Glide {
  glide: string;
  hazardPrefix: string;
  year: number;
  sequence: string;
  iso3: string;
}

/** Trim and upper-case user input; GLIDE numbers are case-insensitive in practice. */
export function normalizeGlide(input: string | null | undefined): string {
  return (input ?? '').trim().toUpperCase();
}

export function isValidGlide(input: string | null | undefined): boolean {
  return GLIDE_PATTERN.test(normalizeGlide(input));
}

export function parseGlide(input: string | null | undefined): Glide | null {
  const glide = normalizeGlide(input);
  if (!GLIDE_PATTERN.test(glide)) return null;
  const [hazardPrefix, year, sequence, iso3] = glide.split('-');
  return { glide, hazardPrefix, year: Number(year), sequence, iso3 };
}

const PREFIX_TO_HAZARD = new Map<string, string>(
  CHOICE_LISTS.hzrd_type.map((c) => [c.label.split(' - ')[0].trim(), c.code]),
);

/** hzrd_type code for a GLIDE hazard prefix (EQ -> earthquake), or null for an unknown prefix. */
export function hazardForGlidePrefix(prefix: string | null | undefined): string | null {
  return prefix ? PREFIX_TO_HAZARD.get(prefix.toUpperCase()) ?? null : null;
}

/** First GLIDE number appearing in free text, or null. */
export function findGlideInText(text: string | null | undefined): string | null {
  const m = text ? GLIDE_IN_TEXT.exec(text) : null;
  return m ? m[0] : null;
}
