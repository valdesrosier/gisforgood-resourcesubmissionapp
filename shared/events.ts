/**
 * Disaster events (ADR-0005). The Events hosted table is the registry of DRP disaster events.
 * Each row is identified by its GlobalID; the GLIDE number is optional but never repeats when
 * given (the app checks before it creates an event). Resource records keep a denormalized copy of
 * the event fields (GLIDE when there is one, name, start date, hazard, description), so Experience
 * Builder and Sal can filter without a join.
 */
import { dateToEpochMs, epochMsToDate } from './dates';
import type { ResourceDraft } from './draft';
import { countryForIso3, iso3ForRegionCountry } from './countries';
import { hazardForGlidePrefix, normalizeGlide, parseGlide } from './glide';

/** One Events table row, in draft form (dates as YYYY-MM-DD). */
export interface EventRecord {
  /** GlobalID (lower case, no braces); null for an event not created yet. */
  id: string | null;
  glide_number: string | null;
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
  'OBJECTID', 'GlobalID', 'glide_number', 'hzrd_type', 'event_name', 'event_start_date', 'event_desc', 'country_iso3',
  'Creator', 'CreationDate',
] as const;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const day = (v: unknown) => (typeof v === 'number' ? epochMsToDate(v) : null);

function rowId(a: Record<string, unknown>): string | null {
  const gid = text(a.GlobalID)?.replace(/[{}]/g, '').toLowerCase();
  if (gid) return gid;
  return typeof a.OBJECTID === 'number' ? `oid:${a.OBJECTID}` : null;
}

/** An Events table row (query attributes) as an EventRecord; null when it has neither a GLIDE number nor a name. */
export function eventFromAttributes(a: Record<string, unknown> | null | undefined): EventRecord | null {
  if (!a) return null;
  const glide = normalizeGlide(text(a.glide_number)) || null;
  const name = text(a.event_name);
  if (!glide && !name) return null;
  return {
    id: rowId(a),
    glide_number: glide,
    hzrd_type: text(a.hzrd_type),
    event_name: name,
    event_start_date: day(a.event_start_date),
    event_desc: text(a.event_desc),
    country_iso3: text(a.country_iso3),
    created_by: text(a.Creator),
    created_on: day(a.CreationDate),
  };
}

/** Short display label: "GLIDE · name", or whichever of the two exists. */
export function eventLabel(ev: Pick<EventRecord, 'glide_number' | 'event_name'>): string {
  return [ev.glide_number, ev.event_name].filter(Boolean).join(' · ');
}

/** Event name compared without case, accents, punctuation or extra spaces. */
export function eventNameKey(name: string | null | undefined): string {
  return (name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

export interface EventDuplicate {
  event: EventRecord;
  /** glide: the same GLIDE number (never allowed twice); name: same name, hazard and compatible date. */
  reason: 'glide' | 'name';
}

/**
 * The registered event a new event would duplicate, if any. A GLIDE number may be registered only
 * once. A new event without a GLIDE number is the same as a registered event with the same name
 * and hazard and the same start date (or no date on either side). The earliest registered row wins.
 */
export function findDuplicateEvent(
  ev: Pick<EventRecord, 'glide_number' | 'event_name' | 'hzrd_type' | 'event_start_date'>,
  events: readonly EventRecord[],
): EventDuplicate | null {
  const ordered = [...events].sort((a, b) => (a.created_on ?? '').localeCompare(b.created_on ?? ''));
  const glide = normalizeGlide(ev.glide_number) || null;
  if (glide) {
    const same = ordered.find((e) => e.glide_number === glide);
    if (same) return { event: same, reason: 'glide' };
  }
  // A new event with its own GLIDE number is never merged into another by name.
  const name = eventNameKey(ev.event_name);
  if (glide || !name || !ev.hzrd_type) return null;
  const same = ordered.find((e) => eventNameKey(e.event_name) === name
    && e.hzrd_type === ev.hzrd_type
    && (!ev.event_start_date || !e.event_start_date || ev.event_start_date === e.event_start_date));
  return same ? { event: same, reason: 'name' } : null;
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

/** Patch for a registered event picked in the Events table: copy its fields (read-only in the UI). */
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

/** The draft's new event as an Events table row; null when a GLIDE number is given but not valid. */
export function eventFromDraft(d: ResourceDraft): EventRecord | null {
  const raw = normalizeGlide(d.glide_number);
  const g = raw ? parseGlide(raw) : null;
  if (raw && !g) return null;
  return {
    id: null,
    glide_number: g?.glide ?? null,
    hzrd_type: d.event_hzrd_type,
    event_name: d.event_name?.trim() || null,
    event_start_date: d.event_start_date || null,
    event_desc: d.event_desc?.trim() || null,
    country_iso3: g?.iso3 ?? iso3ForRegionCountry(d.region_country),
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