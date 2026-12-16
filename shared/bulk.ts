/**
 * Bulk import (ADR-0009): parse a pasted list or a CSV/XLSX table into rows, normalize and dedupe
 * the URLs, and hold the pure queue state transitions. Every row is still reviewed and submitted one
 * at a time through the normal review form; nothing here writes to ArcGIS.
 */
import { isEmptyDraft, type ResourceDraft } from './draft';
import { findRelated, normalizeUrl, type CatalogRecord, type RelatedMatch } from './duplicates';
import type { LinkCheckResult } from './linkcheck';
import { isValidGlide, normalizeGlide } from './glide';

export const BULK_MAX_ROWS = 50;
/** Rows checked/scanned at the same time. Protects the LLM gateway and the screenshot provider. */
export const BULK_CONCURRENCY = 2;

export interface BulkInputRow {
  /** 1-based line (paste) or spreadsheet row number, for messages. */
  line: number;
  url: string;
  name: string | null;
  notes: string | null;
  drp: 'yes' | 'no' | null;
  glide: string | null;
}

export interface BulkSkipped {
  line: number;
  value: string;
  reason: string;
}

export interface BulkParseResult {
  rows: BulkInputRow[];
  /** Lines dropped before the batch starts (not a URL, duplicate within the batch). */
  skipped: BulkSkipped[];
  /** Set when the whole batch is rejected (too many rows, no url column). */
  error: string | null;
}

const URL_RE = /https?:\/\/[^\s<>"'\])]+/i;
const MD_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/i;
/** The template's example rows (example.org, RFC 2606) are skipped if left in. */
const isExample = (url: string) => /^https?:\/\/(?:www\.)?example\.(?:org|com|net)(?:[/:?#]|$)/i.test(url);
const EXAMPLE_REASON = 'Example row from the template; skipped.';

function cleanUrl(raw: string): string {
  // Trailing punctuation from prose or lists ("see https://x.org/a." or "(https://x.org/a)").
  return raw.trim().replace(/[.,;:!?*_]+$/, '');
}

function text(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s : null;
}

function yesNo(v: unknown): 'yes' | 'no' | null {
  const s = text(v)?.toLowerCase();
  if (!s) return null;
  if (['yes', 'y', 'true', '1', 'x', 'drp'].includes(s)) return 'yes';
  if (['no', 'n', 'false', '0'].includes(s)) return 'no';
  return null;
}

function tooMany(n: number): string {
  return `This batch has ${n} links. A batch can hold at most ${BULK_MAX_ROWS}; split the list and import the rest in another batch.`;
}

/**
 * Pasted text: one resource per line. A line may be a bare URL, a list item ("- https://..."), a
 * Markdown link ("[Name](https://...)") or "Name - https://..." as LLM-generated lists often are;
 * the text around the URL becomes the name hint.
 */
export function parsePastedList(input: string): BulkParseResult {
  const lines = input.split(/\r?\n/);
  const rows: BulkInputRow[] = [];
  const skipped: BulkSkipped[] = [];
  lines.forEach((raw, i) => {
    const line = i + 1;
    const value = raw.trim();
    if (!value) return;
    const md = MD_LINK_RE.exec(value);
    const m = md ? null : URL_RE.exec(value);
    const url = md ? cleanUrl(md[2]) : m ? cleanUrl(m[0]) : null;
    if (!url) {
      skipped.push({ line, value: value.slice(0, 200), reason: 'No http(s) link on this line.' });
      return;
    }
    if (isExample(url)) {
      skipped.push({ line, value: url, reason: EXAMPLE_REASON });
      return;
    }
    let name: string | null;
    if (md) name = text(md[1]);
    else {
      const rest = value.replace(m![0], ' ')
        .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
        .replace(/[\s\-–—:|()]+$/g, '')
        .replace(/^[\s\-–—:|()]+/g, '')
        .replace(/(\*\*|__|`)(.+?)\1/g, '$2');
      name = text(rest);
    }
    rows.push({ line, url, name, notes: null, drp: null, glide: null });
  });
  return finish(rows, skipped);
}

/** Minimal RFC 4180 CSV reader (quoted fields, doubled quotes, CRLF/LF, a leading BOM). */
export function parseCsv(input: string): string[][] {
  const s = input.replace(/^\uFEFF/, '');
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      out.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); out.push(row); }
  return out;
}

const HEADER_ALIASES: Record<keyof Omit<BulkInputRow, 'line'>, string[]> = {
  url: ['url', 'link', 'resource_url', 'resource url', 'website'],
  name: ['name', 'title', 'resource_name', 'resource name'],
  notes: ['notes', 'note', 'comment', 'comments', 'description'],
  drp: ['drp', 'drp_yn', 'is drp', 'drp resource'],
  glide: ['glide', 'glide_number', 'glide number'],
};

/**
 * Rows from a CSV/XLSX table. The first row is the header; `url` is required, `name`, `notes`, `drp`
 * and `glide` are optional (see the downloadable template). Blank rows are ignored.
 */
export function parseTable(table: unknown[][]): BulkParseResult {
  const header = (table[0] ?? []).map((h) => (text(h) ?? '').toLowerCase());
  const col = (key: keyof typeof HEADER_ALIASES) => header.findIndex((h) => HEADER_ALIASES[key].includes(h));
  const iUrl = col('url');
  if (iUrl < 0) {
    return { rows: [], skipped: [], error: 'The file needs a "url" column in its first row. Download the template to see the layout.' };
  }
  const iName = col('name'), iNotes = col('notes'), iDrp = col('drp'), iGlide = col('glide');
  const rows: BulkInputRow[] = [];
  const skipped: BulkSkipped[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (!cells || cells.every((c) => text(c) == null)) return;
    const rawUrl = text(cells[iUrl]);
    const m = rawUrl ? URL_RE.exec(rawUrl) : null;
    if (!m) {
      skipped.push({ line, value: (rawUrl ?? '').slice(0, 200), reason: rawUrl ? 'Not an http(s) link.' : 'The url cell is empty.' });
      return;
    }
    if (isExample(m[0])) {
      skipped.push({ line, value: m[0], reason: EXAMPLE_REASON });
      return;
    }
    const glideRaw = iGlide >= 0 ? text(cells[iGlide]) : null;
    const glide = glideRaw ? normalizeGlide(glideRaw) : null;
    const glideOk = !!glide && isValidGlide(glide);
    let drp = iDrp >= 0 ? yesNo(cells[iDrp]) : null;
    if (glideOk && drp == null) drp = 'yes';
    rows.push({
      line,
      url: cleanUrl(m[0]),
      name: iName >= 0 ? text(cells[iName]) : null,
      notes: iNotes >= 0 ? text(cells[iNotes]) : null,
      drp,
      glide: glideOk ? glide : null,
    });
    if (glideRaw && !glideOk) {
      skipped.push({ line, value: glideRaw, reason: 'GLIDE number ignored: not a valid GLIDE number (the row is kept).' });
    }
  });
  return finish(rows, skipped);
}

/** Enforce the batch limit and drop exact duplicates (same normalized URL) within the batch. */
function finish(rows: BulkInputRow[], skipped: BulkSkipped[]): BulkParseResult {
  if (rows.length > BULK_MAX_ROWS) return { rows: [], skipped, error: tooMany(rows.length) };
  const seen = new Map<string, number>();
  const kept: BulkInputRow[] = [];
  for (const r of rows) {
    const key = normalizeUrl(r.url) ?? r.url;
    const first = seen.get(key);
    if (first != null) {
      skipped.push({ line: r.line, value: r.url, reason: `Same link as line ${first}; kept once.` });
      continue;
    }
    seen.set(key, r.line);
    kept.push(r);
  }
  skipped.sort((a, b) => a.line - b.line);
  if (!kept.length && !skipped.length) return { rows: [], skipped, error: 'No links found.' };
  return { rows: kept, skipped, error: kept.length ? null : 'No usable links found.' };
}

// ---------------------------------------------------------------------------------------------
// Queue rows

export type BulkStatus =
  | 'queued'      // waiting for the pre-check
  | 'checking'    // link check + duplicate check
  | 'scanning'    // /api/extract + thumbnail
  | 'ready'       // drafted; ready to review
  | 'attention'   // the scan failed or the site refused the check; retry or scan anyway
  | 'duplicate'   // possible duplicate of a catalog record
  | 'dead'        // the link does not exist; no AI work was spent
  | 'submitted'
  | 'skipped';

export const STATUS_LABEL: Record<BulkStatus, string> = {
  queued: 'Queued',
  checking: 'Checking link',
  scanning: 'Scanning',
  ready: 'Ready to review',
  attention: 'Needs attention',
  duplicate: 'Possible duplicate',
  dead: 'Dead link',
  submitted: 'Submitted',
  skipped: 'Skipped',
};

export interface BulkRow {
  id: string;
  line: number;
  url: string;
  name: string | null;
  notes: string | null;
  drp: 'yes' | 'no' | null;
  glide: string | null;
  status: BulkStatus;
  /** Why the row has this status, in plain words. */
  message: string | null;
  link: LinkCheckResult | null;
  related: RelatedMatch[];
  /** Set by "Scan anyway" on a dead link or a same-link duplicate. */
  force: boolean;
  draft: ResourceDraft | null;
  aiDraft: ResourceDraft | null;
  itemType: string | null;
  learnedFrom: number;
  /** A thumbnail blob is stored with the row (IndexedDB). */
  hasThumb: boolean;
  thumbNote: string | null;
  objectId: number | null;
  attempts: number;
  /** The scan could not read the page; the reviewer can paste its text (ADR-0010). */
  unreadable?: boolean;
  /** Page text the reviewer pasted; the scan drafts from it instead of fetching the page. */
  pageText?: string | null;
  updated: number;
}

export function newRows(input: BulkInputRow[], now = Date.now()): BulkRow[] {
  return input.map((r, i) => ({
    id: `${now.toString(36)}-${i}`,
    ...r,
    status: 'queued',
    message: null,
    link: null,
    related: [],
    force: false,
    draft: null,
    aiDraft: null,
    itemType: null,
    learnedFrom: 0,
    hasThumb: false,
    thumbNote: null,
    objectId: null,
    attempts: 0,
    updated: now,
  }));
}

/** Rows interrupted mid-work (page refresh, sign-out) go back to the queue. */
export function resumeRows(rows: BulkRow[]): BulkRow[] {
  return rows.map((r) => (r.status === 'checking' || r.status === 'scanning'
    ? { ...r, status: 'queued' as const, message: null } : r));
}

export const isSameLink = (m: RelatedMatch) => m.score >= 100;

/**
 * After the link and duplicate checks: decide whether the row is worth an AI scan.
 * Dead/invalid links and records already in the catalog under the same link stop here unless the
 * reviewer chose "Scan anyway". Blocked, protected or unreachable links are still scanned: ArcGIS items
 * and bot-protected sites can still be drafted (ADR-0010), and a failed fetch costs no LLM call.
 */
export function afterCheck(row: BulkRow, link: LinkCheckResult, catalog: readonly CatalogRecord[] | null):
  { row: BulkRow; scan: boolean } {
  const related = catalog ? findRelated({ url: row.url, name: row.name }, catalog) : [];
  const base = { ...row, link, related, updated: Date.now() };
  if (!row.force && (link.verdict === 'dead' || link.verdict === 'invalid')) {
    return { row: { ...base, status: 'dead', message: link.reason }, scan: false };
  }
  if (!row.force && related.some(isSameLink)) {
    return { row: { ...base, status: 'duplicate', message: 'This link is already in the catalog.' }, scan: false };
  }
  return { row: { ...base, status: 'scanning', message: null }, scan: true };
}

/** After a successful scan: re-run the duplicate check with the drafted name and organization. */
export function afterScan(
  row: BulkRow,
  scan: { draft: ResourceDraft; itemType: string | null; learnedFrom: number; hasThumb: boolean; thumbNote: string | null },
  catalog: readonly CatalogRecord[] | null,
): BulkRow {
  const related = catalog
    ? findRelated({ url: row.url, name: scan.draft.resource_name || row.name, organization: scan.draft.organization }, catalog)
    : row.related;
  const notes: string[] = [];
  // A protected site that the browser fallback read is not worth a note; other refusals are.
  if (row.link && row.link.verdict !== 'ok' && row.link.verdict !== 'protected') notes.push(row.link.reason);
  if (catalog == null) notes.push('The duplicate check could not read the catalog.');
  if (isEmptyDraft(scan.draft)) notes.push('The AI found almost nothing to read at this link; most fields are empty.');
  return {
    ...row,
    unreadable: false,
    pageText: undefined,
    draft: scan.draft,
    aiDraft: scan.draft,
    itemType: scan.itemType,
    learnedFrom: scan.learnedFrom,
    hasThumb: scan.hasThumb,
    thumbNote: scan.thumbNote,
    related,
    status: related.length ? 'duplicate' : 'ready',
    message: related.length
      ? `Related to ${related.length === 1 ? 'a catalog record' : `${related.length} catalog records`}.`
      : notes.join(' ') || null,
    attempts: row.attempts + 1,
    updated: Date.now(),
  };
}

export function afterScanError(row: BulkRow, error: string, unreadable = false): BulkRow {
  const linkNote = row.link && row.link.verdict !== 'ok' && !unreadable ? ` Link check: ${row.link.reason}` : '';
  return { ...row, status: 'attention', message: `${error}${linkNote}`, unreadable, attempts: row.attempts + 1, updated: Date.now() };
}

/** "Paste the page text": scan again from the pasted text (forced past the link check). */
export function withPastedText(row: BulkRow, pageText: string): BulkRow {
  return { ...requeue(row, true), pageText, unreadable: false };
}

/**
 * "Upload a screenshot of the page": scan again (forced past the link check). The images stay in the
 * browser's memory, never in the saved row, so a refresh drops them and the row asks again.
 */
export function withScreenshots(row: BulkRow): BulkRow {
  return { ...requeue(row, true), pageText: undefined, unreadable: false };
}

/** "Retry" or "Scan anyway": back to the queue, keeping the reviewer's decision to force a scan. */
export function requeue(row: BulkRow, force = row.force): BulkRow {
  return { ...row, status: 'queued', message: null, force, updated: Date.now() };
}

/** Rows that can be opened in the review form. */
export const canReview = (r: BulkRow) => r.draft != null && (r.status === 'ready' || r.status === 'duplicate');

export function nextReviewable(rows: BulkRow[], afterId?: string | null): BulkRow | null {
  const start = afterId ? rows.findIndex((r) => r.id === afterId) + 1 : 0;
  return rows.slice(start).find(canReview) ?? rows.slice(0, start).find(canReview) ?? null;
}

export const isFinished = (r: BulkRow) => r.status === 'submitted' || r.status === 'skipped';

export function summarize(rows: BulkRow[]): Record<BulkStatus, number> & { total: number; open: number } {
  const counts = Object.fromEntries(Object.keys(STATUS_LABEL).map((k) => [k, 0])) as Record<BulkStatus, number>;
  for (const r of rows) counts[r.status] += 1;
  return { ...counts, total: rows.length, open: rows.filter((r) => !isFinished(r)).length };
}

/**
 * A draft for the review form: the scanned draft with the row's hints applied where the scan left
 * gaps. The DRP flag and GLIDE from the file are applied as given; the review form validates them.
 */
export function draftForReview(row: BulkRow): ResourceDraft | null {
  if (!row.draft) return null;
  const d: ResourceDraft = { ...row.draft, resource_url: row.draft.resource_url || row.url };
  if (!d.resource_name && row.name) d.resource_name = row.name;
  if (row.drp) d.drp_YN = row.drp;
  if (row.drp === 'yes' && row.glide) d.glide_number = row.glide;
  return d;
}
