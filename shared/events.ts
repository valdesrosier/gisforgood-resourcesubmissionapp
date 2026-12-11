/**
 * Disaster events (ADR-0005). The Events hosted table is the registry of DRP disaster events,
 * keyed by GLIDE number. Resource records keep a denormalized copy of the event fields so
 * Experience Builder and Sal can filter without a join.
 */
import { dateToEpochMs, epochMsToDate } from './dates';
import type { ResourceDraft } from './draft';
import { countryForIso3 } from './countries';
import { hazardForGlidePrefix, normalizeGlide, parseGlide } from './glide';

/** One Events table row, in draft form (dates as YYYY-MM-DD). */
export interface EventRecord {
  glide_number: string;
  hzrd_type: string | null;
  event_name: string | null;
  event_start_date: string | null;
  event_desc: string | null;
  country_iso3: string | null;
  /** Editor-tracking metadata, read-only (absent on a new event). */
  created_by?: string | null;
  created_on?: string | null;
}

/** Events table fields the app reads. */
export const EVENT_OUT_FIELDS = [
  'glide_number', 'hzrd_type', 'event_name', 'event_start_date', 'event_desc', 'country_iso3', 'Creator', 'CreationDate',
] as const;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const day = (v: unknown) => (typeof v === 'number' ? epochMsToDate(v) : null);

/** An Events table row (query attributes) as an EventRecord; null when it has no usable GLIDE number. */
export function eventFromAttributes(a: Record<string, unknown> | null | undefined): EventRecord | null {
  const glide = normalizeGlide(text(a?.glide_number));
  if (!a || !glide) return null;
  return {
    glide_number: glide,
    hzrd_type: text(a.hzrd_type),
    event_name: text(a.event_name),
    event_start_date: day(a.event_start_date),
    event_desc: text(a.event_desc),
    country_iso3: text(a.country_iso3),
    created_by: text(a.Creator),
    created_on: day(a.CreationDate),
  };
}

/**
 * Replace the event hazard on the draft: the event hazard is kept in hzrd_type (select_own),
 * swapping out the previous event hazard so the contributor's own extra hazards survive.
 */
export function withEventHazard(d: ResourceDraft, hazard: string | null): Partial<ResourceDraft> {
  const previous = d.event_hzrd_type;
  if (!hazard) return { event_hzrd_type: null };
  const current = d.hzrd_rlvnce === 'select_own' ? d.hzrd_type ?? [] : [];
  const next = current.filter((h) => h !== previous && h !== hazard);
  return { event_hzrd_type: hazard, hzrd_rlvnce: 'select_own', hzrd_type: [hazard, ...next] };
}

/** Patch for a GLIDE number found in the Events table: copy its fields (read-only in the UI). */
export function patchFromEvent(d: ResourceDraft, ev: EventRecord): Partial<ResourceDraft> {
  return {
    ...withEventHazard(d, ev.hzrd_type),
    glide_number: ev.glide_number,
    event_name: ev.event_name,
    event_start_date: ev.event_start_date,
    event_desc: ev.event_desc,
    region_country: d.region_country ?? countryForIso3(ev.country_iso3 ?? parseGlide(ev.glide_number)?.iso3),
  };
}

/**
 * Patch for a valid GLIDE number not yet in the Events table: prefill the hazard from the GLIDE
 * prefix and the country from its ISO3 suffix, leaving name/date/description for the contributor.
 */
export function patchForNewEvent(d: ResourceDraft, glide: string): Partial<ResourceDraft> {
  const g = parseGlide(glide);
  if (!g) return {};
  const hazard = hazardForGlidePrefix(g.hazardPrefix) ?? d.event_hzrd_type;
  return {
    ...withEventHazard(d, hazard),
    glide_number: g.glide,
    region_country: d.region_country ?? countryForIso3(g.iso3),
  };
}

/** The draft's event as an Events table row. */
export function eventFromDraft(d: ResourceDraft): EventRecord | null {
  const g = parseGlide(d.glide_number);
  if (!g) return null;
  return {
    glide_number: g.glide,
    hzrd_type: d.event_hzrd_type,
    event_name: d.event_name?.trim() || null,
    event_start_date: d.event_start_date,
    event_desc: d.event_desc?.trim() || null,
    country_iso3: g.iso3,
  };
}

/** Events table attributes for applyEdits. */
export function eventAttributes(ev: EventRecord): Record<string, unknown> {
  return {
    glide_number: ev.glide_number,
    hzrd_type: ev.hzrd_type,
    event_name: ev.event_name,
    event_start_date: dateToEpochMs(ev.event_start_date),
    event_desc: ev.event_desc,
    country_iso3: ev.country_iso3,
  };
}
