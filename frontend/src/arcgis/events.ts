import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import { EVENT_OUT_FIELDS, eventAttributes, eventFromAttributes, type EventRecord } from '@shared/events';
import { isValidGlide, normalizeGlide } from '@shared/glide';
import { configuration } from '../config';

/** The Events hosted table (ADR-0005); defaults to G4G_Events, null only if the URL is somehow empty. */
function eventsTable(): FeatureLayer | null {
  const url = configuration.eventsUrl?.trim();
  return url ? new FeatureLayer({ url }) : null;
}

export const eventsConfigured = () => !!configuration.eventsUrl?.trim();

/** Upper bound on events loaded into the picker; far above the expected table size. */
export const EVENT_LIST_LIMIT = 2000;

/** All registered events, newest first, for the GLIDE picker. */
export async function listEvents(): Promise<EventRecord[]> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const result = await table.queryFeatures({
    where: '1=1',
    outFields: [...EVENT_OUT_FIELDS],
    orderByFields: ['event_start_date DESC', 'glide_number'],
    returnGeometry: false,
    num: EVENT_LIST_LIMIT,
  });
  return result.features.map((f) => eventFromAttributes(f.attributes)).filter((e): e is EventRecord => e != null);
}

/** Look up one event by GLIDE number with the signed-in user's token. Null when not found. */
export async function findEvent(glide: string): Promise<EventRecord | null> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const g = normalizeGlide(glide);
  // The pattern check also guarantees the value is safe to inline in the where clause.
  if (!isValidGlide(g)) return null;
  const result = await table.queryFeatures({
    where: `glide_number = '${g}'`,
    outFields: [...EVENT_OUT_FIELDS],
    returnGeometry: false,
    num: 1,
  });
  return eventFromAttributes(result.features[0]?.attributes);
}

/**
 * Create an event row. If the GLIDE number already exists (someone else created it since the
 * lookup, so the unique index rejects the insert), the existing row is returned instead.
 */
export async function createEvent(ev: EventRecord): Promise<{ created: boolean; event: EventRecord }> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  let failure: string | undefined;
  try {
    const edits = await table.applyEdits({ addFeatures: [new Graphic({ attributes: eventAttributes(ev) })] });
    const r = edits.addFeatureResults?.[0];
    if (r && !r.error) return { created: true, event: ev };
    failure = r?.error?.message;
  } catch (err: any) {
    failure = err?.message;
  }
  const existing = await findEvent(ev.glide_number).catch(() => null);
  if (existing) return { created: false, event: existing };
  throw new Error(`Could not create the event ${ev.glide_number}: ${failure ?? 'unknown error'}`);
}
