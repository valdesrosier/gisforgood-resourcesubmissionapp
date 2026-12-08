/**
 * Date-only values. The draft holds ISO `YYYY-MM-DD` strings; the layer stores esriFieldTypeDate
 * as epoch milliseconds, written at UTC midnight so the calendar date does not shift.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Accept YYYY, YYYY-MM or YYYY-MM-DD (or a longer ISO timestamp) and return YYYY-MM-DD, else null. */
export function normalizeDate(input: string | number | null | undefined): string | null {
  if (input == null || input === '') return null;
  const s = String(input).trim();
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : 1;
  const day = m[3] ? Number(m[3]) : 1;
  const iso = `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoDate(iso) && year >= 1900 && year <= 2100 ? iso : null;
}

export function isValidIsoDate(iso: string | null | undefined): boolean {
  const m = iso ? ISO_DATE.exec(iso) : null;
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** YYYY-MM-DD -> epoch ms at UTC midnight, or null. */
export function dateToEpochMs(iso: string | null | undefined): number | null {
  if (!isValidIsoDate(iso)) return null;
  const [y, mo, d] = (iso as string).split('-').map(Number);
  return Date.UTC(y, mo - 1, d);
}

/** Epoch ms (as returned by a feature service) -> YYYY-MM-DD (UTC), or null. */
export function epochMsToDate(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}
