import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import {
  EVENT_OUT_FIELDS, eventAttributes, eventFromAttributes, findDuplicateEvent, type EventDuplicate, type EventRecord,
} from '@shared/events';
import { isValidGlide } from '@shared/glide';
import { configuration } from '../config';

/** The Events hosted table (ADR-0005); defaults to G4G_Events, null only if the URL is somehow empty. */
function eventsTable(): FeatureLayer | null {
  const url = configuration.eventsUrl?.trim();
  return url ? new FeatureLayer({ url }) : null;
}

export const eventsConfigured = () => !!configuration.eventsUrl?.trim();

/** Upper bound on events loaded into the picker; far above the expected table size. */
export const EVENT_LIST_LIMIT = 2000;

const toEvents = (features: { attributes: Record<string, unknown> }[]) =>
  features.map((f) => eventFromAttributes(f.attributes)).filter((e): e is EventRecord => e != null);

/** All registered events, newest first, for the disaster picker. */
export async function listEvents(): Promise<EventRecord[]> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const result = await table.queryFeatures({
    where: '1=1',
    outFields: [...EVENT_OUT_FIELDS],
    orderByFields: ['event_start_date DESC', 'event_name'],
    returnGeometry: false,
    num: EVENT_LIST_LIMIT,
  });
  return toEvents(result.features);
}

const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * The registered event a new one would duplicate (same GLIDE number, or same name, hazard and
 * date when the new event has no GLIDE), read fresh from the table just before creating it.
 */
export async function findExistingEvent(ev: EventRecord): Promise<EventDuplicate | null> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const clauses: string[] = [];
  // The pattern check also guarantees the GLIDE number is safe to inline.
  if (ev.glide_number && isValidGlide(ev.glide_number)) clauses.push(`glide_number = '${ev.glide_number}'`);
  if (ev.event_name) clauses.push(`UPPER(event_name) = UPPER(${sqlString(ev.event_name.slice(0, 255))})`);
  if (!clauses.length) return null;
  const result = await table.queryFeatures({
    where: clauses.join(' OR '),
    outFields: [...EVENT_OUT_FIELDS],
    orderByFields: ['OBJECTID'],
    returnGeometry: false,
    num: 50,
  });
  return findDuplicateEvent(ev, toEvents(result.features));
}

/**
 * Create an event row unless it is already registered. A GLIDE number may be registered only once
 * (blank is allowed), so the table is checked just before the insert and an existing event is
 * returned instead of creating a duplicate.
 */
export async function createEvent(ev: EventRecord): Promise<{ created: boolean; event: EventRecord }> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const existing = await findExistingEvent(ev);
  if (existing) return { created: false, event: existing.event };
  const edits = await table.applyEdits({ addFeatures: [new Graphic({ attributes: eventAttributes(ev) })] });
  const r = edits.addFeatureResults?.[0];
  if (!r || r.error) throw new Error(`Could not create the disaster event: ${r?.error?.message ?? 'unknown error'}`);
  const id = typeof r.globalId === 'string' ? r.globalId.replace(/[{}]/g, '').toLowerCase() : null;
  return { created: true, event: { ...ev, id } };
}