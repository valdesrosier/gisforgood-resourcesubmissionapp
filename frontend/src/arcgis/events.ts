import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import { epochMsToDate } from '@shared/dates';
import { eventAttributes, type EventRecord } from '@shared/events';
import { isValidGlide, normalizeGlide } from '@shared/glide';
import { configuration } from '../config';

/** The Events hosted table (ADR-0005); defaults to G4G_Events, null only if the URL is somehow empty. */
function eventsTable(): FeatureLayer | null {
  const url = configuration.eventsUrl?.trim();
  return url ? new FeatureLayer({ url }) : null;
}

export const eventsConfigured = () => !!configuration.eventsUrl?.trim();

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

/** Look up one event by GLIDE number with the signed-in user's token. Null when not found. */
export async function findEvent(glide: string): Promise<EventRecord | null> {
  const table = eventsTable();
  if (!table) throw new Error('The Events table URL is not configured.');
  const g = normalizeGlide(glide);
  // The pattern check also guarantees the value is safe to inline in the where clause.
  if (!isValidGlide(g)) return null;
  const result = await table.queryFeatures({
    where: `glide_number = '${g}'`,
    outFields: ['glide_number', 'hzrd_type', 'event_name', 'event_start_date', 'event_desc', 'country_iso3'],
    returnGeometry: false,
    num: 1,
  });
  const a = result.features[0]?.attributes;
  if (!a) return null;
  return {
    glide_number: normalizeGlide(a.glide_number),
    hzrd_type: text(a.hzrd_type),
    event_name: text(a.event_name),
    event_start_date: typeof a.event_start_date === 'number' ? epochMsToDate(a.event_start_date) : null,
    event_desc: text(a.event_desc),
    country_iso3: text(a.country_iso3),
  };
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
