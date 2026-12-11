/**
 * Related-resource check (duplicate warning after "Scan resource"). Deterministic and cheap: the
 * catalog's names, URLs and organizations are fetched once and scored in the browser.
 *
 * Signals, strongest first:
 * - the same normalized URL, or the same ArcGIS item
 * - the same website (registrable domain, excluding shared hosting sites such as arcgis.com or
 *   youtube.com) plus the same site section, a similar name or the same organization
 * - a very similar name on any site
 */
import { resolveArcgisRef } from './arcgisItem';

export interface CatalogRecord {
  id: number | string;
  name: string | null;
  url: string | null;
  organization: string | null;
  /** YYYY-MM-DD: publication date, else the date the record was added. */
  date: string | null;
}

export interface RelatedMatch {
  record: CatalogRecord;
  score: number;
  reasons: string[];
}

export interface Candidate {
  url: string | null | undefined;
  name: string | null | undefined;
  organization?: string | null;
}

/** Minimum score shown to the contributor. */
export const RELATED_THRESHOLD = 40;
export const MAX_RELATED = 5;

const TRACKING = /^(utm_\w+|fbclid|gclid|mc_[ce]id|_ga|_gl|ref|source|igshid|si)$/i;
const LANGUAGE_SEGMENT = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;
const INDEX_PAGE = /^(index|default|home)\.(html?|aspx?|php)$/i;

/** Hosts where one domain holds many unrelated resources, so "same site" means nothing. */
const SHARED_DOMAINS = new Set([
  'arcgis.com', 'esri.com', 'arcgis.io', 'youtube.com', 'youtu.be', 'vimeo.com', 'github.com', 'github.io',
  'google.com', 'medium.com', 'linkedin.com', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com',
  'wikipedia.org', 'doi.org', 'researchgate.net', 'sciencedirect.com', 'springer.com', 'wiley.com',
  'mdpi.com', 'arxiv.org', 'zenodo.org', 'figshare.com', 'reliefweb.int', 'humdata.org', 'sharepoint.com',
  'dropbox.com', 'box.com', 'microsoft.com', 'amazonaws.com', 'azurewebsites.net', 'wordpress.com',
  'blogspot.com', 'substack.com', 'eventbrite.com', 'slideshare.net', 'issuu.com', 'scribd.com', 'bit.ly',
]);

/** Second-level labels under which a registrable domain needs three labels (bbc.co.uk). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'or', 'ne', 'go', 'gob', 'gouv', 'int', 'nic']);

const STOPWORDS = new Set([
  'a', 'an', 'and', 'the', 'of', 'for', 'in', 'on', 'to', 'with', 'by', 'at', 'from', 'about', 'into', 'its',
  'is', 'are', 'how', 'what', 'our', 'your', 'de', 'la', 'le', 'les', 'des', 'du', 'et', 'el', 'los', 'las',
  'y', 'en', 'del', 'www', 'http', 'https', 'html', 'htm', 'php', 'aspx', 'page', 'home', 'index',
]);

function parse(input: string | null | undefined): URL | null {
  const raw = input?.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');

/** Meaningful path segments: lower-case, decoded, without language prefixes or index pages. */
export function pathSegments(input: string | null | undefined): string[] {
  const u = parse(input);
  if (!u) return [];
  const out: string[] = [];
  u.pathname.split('/').forEach((s, i) => {
    let seg = s;
    try { seg = decodeURIComponent(s); } catch { /* keep raw */ }
    seg = seg.toLowerCase().trim();
    if (!seg || INDEX_PAGE.test(seg)) return;
    if (i === 1 && LANGUAGE_SEGMENT.test(seg)) return;
    out.push(seg);
  });
  return out;
}

/**
 * Comparable form of a URL: no scheme, "www.", default port, fragment (except ArcGIS "#/" app
 * routes), tracking parameters, trailing slash or index page; remaining parameters sorted.
 */
export function normalizeUrl(input: string | null | undefined): string | null {
  const u = parse(input);
  if (!u) return null;
  const params = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => [k.toLowerCase(), v]);
  params.sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join('&')}` : '';
  const hash = u.hash.startsWith('#/') ? u.hash.replace(/\/+$/, '') : '';
  const port = u.port && u.port !== '80' && u.port !== '443' ? `:${u.port}` : '';
  const path = pathSegments(input);
  return `${hostOf(u)}${port}${path.length ? `/${path.join('/')}` : ''}${query}${hash}`;
}

/** Registrable domain (gichd.org, bbc.co.uk), or null for an invalid URL or an IP address. */
export function registrableDomain(input: string | null | undefined): string | null {
  const u = parse(input);
  if (!u) return null;
  const host = hostOf(u);
  if (/^[\d.]+$/.test(host) || host.includes(':')) return null;
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const sld = labels[labels.length - 2];
  const take = SECOND_LEVEL.has(sld) && labels[labels.length - 1].length === 2 ? 3 : 2;
  return labels.slice(-take).join('.');
}

export function isSharedDomain(domain: string | null): boolean {
  return !domain || SHARED_DOMAINS.has(domain);
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Distinctive words of a name or path (no stop words, single letters or long numbers). */
export function nameTokens(input: string | null | undefined): Set<string> {
  const words = fold(input ?? '').split(/[^a-z0-9]+/);
  return new Set(words.filter((w) => w.length > 1 && !STOPWORDS.has(w) && !/^\d{5,}$/.test(w)));
}

/** Dice similarity of two token sets, 0..1. */
export function tokenSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return (2 * shared) / (a.size + b.size);
}

const sharedCount = (a: Set<string>, b: Set<string>) => [...a].filter((t) => b.has(t)).length;

/** Acronyms in an organization name: "GICHD (Geneva ...)" -> GICHD, plus the initials of long names. */
function orgKeys(org: string | null | undefined): Set<string> {
  const keys = new Set<string>();
  const s = org?.trim();
  if (!s) return keys;
  for (const m of s.matchAll(/\b[A-Z][A-Z0-9&]{1,9}\b/g)) keys.add(m[0].replace(/&/g, ''));
  const plain = s.replace(/\([^)]*\)/g, ' ');
  const words = fold(plain).split(/[^a-z0-9]+/).filter((w) => w && !STOPWORDS.has(w));
  if (words.length >= 3) keys.add(words.map((w) => w[0]).join('').toUpperCase());
  const full = words.join(' ');
  if (full) keys.add(full);
  return keys;
}

/** Same organization: a shared acronym or the same full name. */
export function sameOrganization(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = orgKeys(a);
  const kb = orgKeys(b);
  for (const k of ka) if (kb.has(k)) return true;
  return false;
}

function commonPrefix(a: string[], b: string[]): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Score one catalog record against the submission; 0 when unrelated. */
export function scoreRelated(c: Candidate, r: CatalogRecord): RelatedMatch {
  const reasons: string[] = [];
  let score = 0;
  const cu = normalizeUrl(c.url);
  const ru = normalizeUrl(r.url);
  if (cu && ru && cu === ru) {
    return { record: r, score: 100, reasons: ['Same link'] };
  }
  const ci = c.url ? resolveArcgisRef(c.url)?.itemId : undefined;
  const ri = r.url ? resolveArcgisRef(r.url)?.itemId : undefined;
  if (ci && ri && ci === ri) {
    return { record: r, score: 100, reasons: ['Same ArcGIS item'] };
  }

  const cn = nameTokens(c.name);
  const rn = nameTokens(r.name);
  const nameSim = tokenSimilarity(cn, rn);
  const org = sameOrganization(c.organization, r.organization);
  const domain = registrableDomain(c.url);
  const sameSite = domain != null && domain === registrableDomain(r.url) && !isSharedDomain(domain);

  if (sameSite) {
    const cp = pathSegments(c.url);
    const rp = pathSegments(r.url);
    const prefix = commonPrefix(cp, rp);
    const contains = prefix > 0 && prefix === Math.min(cp.length, rp.length);
    if (prefix >= 2 || contains) {
      score += 40;
      reasons.push(`Same section of ${domain}${prefix ? `/${cp.slice(0, prefix).join('/')}` : ''}`);
    } else {
      // Words shared between the two pages' addresses ("innovation" in both paths).
      const pathSim = tokenSimilarity(nameTokens(cp.join(' ')), nameTokens(rp.join(' ')));
      if (pathSim >= 0.3) { score += 25; reasons.push(`Similar page on ${domain}`); }
    }
    if (nameSim >= 0.25) { score += Math.round(60 * nameSim); reasons.push('Similar name'); }
    if (org) { score += 20; reasons.push('Same organization'); }
    if (!reasons.length) return { record: r, score: 0, reasons };
    reasons.unshift(`Same website (${domain})`);
    score += 5;
  } else if (nameSim >= 0.7 && sharedCount(cn, rn) >= 2) {
    score += Math.round(70 * nameSim);
    reasons.push('Very similar name');
    if (org) { score += 20; reasons.push('Same organization'); }
  }
  return { record: r, score: Math.min(score, 99), reasons };
}

/** Catalog records related to the submission, most related first. */
export function findRelated(c: Candidate, records: readonly CatalogRecord[], limit = MAX_RELATED): RelatedMatch[] {
  if (!normalizeUrl(c.url) && !nameTokens(c.name).size) return [];
  return records
    .map((r) => scoreRelated(c, r))
    .filter((m) => m.score >= RELATED_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
