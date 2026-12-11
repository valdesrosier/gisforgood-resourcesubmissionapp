import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import { epochMsToDate } from '@shared/dates';
import type { CatalogRecord } from '@shared/duplicates';
import { configuration } from '../config';

const PAGE = 2000;
/** Upper bound on records read for the duplicate check; far above the expected catalog size. */
export const CATALOG_LIMIT = 10000;

const WANTED = ['resource_name', 'resource_url', 'organization', 'publication_yr', 'CreationDate'] as const;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A catalog row (query attributes) for the duplicate check; null when it has neither a name nor a URL. */
export function catalogRecordFromAttributes(a: Record<string, unknown>, oidField: string): CatalogRecord | null {
  const name = text(a.resource_name);
  const url = text(a.resource_url);
  if (!name && !url) return null;
  const date = typeof a.publication_yr === 'number' ? a.publication_yr : a.CreationDate;
  return {
    id: (a[oidField] as number | string | undefined) ?? `${name ?? ''}|${url ?? ''}`,
    name,
    url,
    organization: text(a.organization),
    date: typeof date === 'number' ? epochMsToDate(date) : null,
  };
}

async function fetchCatalog(url: string): Promise<CatalogRecord[]> {
  const layer = new FeatureLayer({ url });
  await layer.load();
  const oid = layer.objectIdField;
  const present = new Set((layer.fields ?? []).map((f) => f.name));
  const outFields = [oid, ...WANTED.filter((f) => present.has(f))];
  if (!present.has('resource_name') && !present.has('resource_url')) return [];
  const records: CatalogRecord[] = [];
  let start = 0;
  while (start < CATALOG_LIMIT) {
    const result = await layer.queryFeatures({
      where: '1=1', outFields, orderByFields: [oid], returnGeometry: false, start, num: PAGE,
    });
    for (const f of result.features) {
      const r = catalogRecordFromAttributes(f.attributes, oid);
      if (r) records.push(r);
    }
    const n = result.features.length;
    start += n;
    if (!n || (n < PAGE && !result.exceededTransferLimit)) break;
  }
  return records;
}

let cache: { url: string; promise: Promise<CatalogRecord[] | null> } | null = null;

/**
 * Catalog names, links and organizations for the duplicate check, read from the `_results` view
 * (ARCGIS_RESULTS_URL) with the signed-in submitter's token, once per session (and again after
 * "Submit another", so a just-submitted resource is included). Resolves to null when the view
 * cannot be read (not configured, not shared with the user, or offline): the check is then
 * skipped, never blocking a submission.
 */
export function loadCatalog(refresh = false): Promise<CatalogRecord[] | null> {
  const url = configuration.resultsUrl?.trim();
  if (!url) return Promise.resolve(null);
  if (!cache || cache.url !== url || refresh) {
    cache = {
      url,
      promise: fetchCatalog(url).catch((err: unknown) => {
        console.warn('Duplicate check skipped: could not read the results view.', err);
        return null;
      }),
    };
  }
  return cache.promise;
}