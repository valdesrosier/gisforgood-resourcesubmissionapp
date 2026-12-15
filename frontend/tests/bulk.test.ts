import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  afterCheck, afterScan, afterScanError, BULK_MAX_ROWS, draftForReview, newRows, nextReviewable,
  parseCsv, parsePastedList, parseTable, requeue, resumeRows, summarize, type BulkRow,
} from '@shared/bulk';
import { emptyDraft } from '@shared/draft';
import type { CatalogRecord } from '@shared/duplicates';
import { classifyLink, type LinkCheckResult } from '@shared/linkcheck';
import { readXlsx } from '../src/bulk/xlsx';

const ok: LinkCheckResult = { verdict: 'ok', status: 200, reason: 'The page loaded.', title: 'A page' };
const dead: LinkCheckResult = { verdict: 'dead', status: 404, reason: 'The page does not exist (HTTP 404).', title: null };
const blocked: LinkCheckResult = { verdict: 'blocked', status: 403, reason: 'refused', title: null };

const catalog: CatalogRecord[] = [
  { id: 1, name: 'Innovation Hub - GICHD', url: 'https://www.gichd.org/what-we-do/mine-action/innovation-hub/', organization: 'GICHD', date: '2025-01-01' },
];

function row(url: string, extra: Partial<BulkRow> = {}): BulkRow {
  return { ...newRows([{ line: 1, url, name: null, notes: null, drp: null, glide: null }], 1)[0], ...extra };
}

describe('parsePastedList', () => {
  it('reads bare URLs, list items, Markdown links and "Name - URL" lines', () => {
    const r = parsePastedList([
      'https://a.org/one',
      '- https://b.org/two.',
      '1. [Flood Atlas](https://c.org/atlas)',
      'Mine action hub - https://d.org/hub',
      '2. **Innovation session** - https://e.org/s',
      '',
      'not a link',
    ].join('\n'));
    expect(r.error).toBeNull();
    expect(r.rows.map((x) => x.url)).toEqual(['https://a.org/one', 'https://b.org/two', 'https://c.org/atlas', 'https://d.org/hub', 'https://e.org/s']);
    expect(r.rows[2].name).toBe('Flood Atlas');
    expect(r.rows[3].name).toBe('Mine action hub');
    expect(r.rows[4].name).toBe('Innovation session');
    expect(r.skipped).toEqual([{ line: 7, value: 'not a link', reason: 'No http(s) link on this line.' }]);
  });

  it('drops exact duplicates within the batch after normalizing', () => {
    const r = parsePastedList('https://www.a.org/x/\nhttp://a.org/x?utm_source=chatgpt\nhttps://a.org/y');
    expect(r.rows.map((x) => x.url)).toEqual(['https://www.a.org/x/', 'https://a.org/y']);
    expect(r.skipped[0]).toMatchObject({ line: 2, reason: 'Same link as line 1; kept once.' });
  });

  it(`rejects more than ${BULK_MAX_ROWS} links with a clear message`, () => {
    const lines = Array.from({ length: BULK_MAX_ROWS + 1 }, (_, i) => `https://a.org/${i}`).join('\n');
    const r = parsePastedList(lines);
    expect(r.rows).toEqual([]);
    expect(r.error).toMatch(/51 links.*at most 50/);
    expect(parsePastedList(lines.split('\n').slice(0, BULK_MAX_ROWS).join('\n')).rows).toHaveLength(BULK_MAX_ROWS);
  });

  it('skips the template example rows', () => {
    const r = parsePastedList('https://www.example.org/flood-dashboard\nhttps://a.org');
    expect(r.rows.map((x) => x.url)).toEqual(['https://a.org']);
  });
});

describe('CSV and XLSX tables', () => {
  it('parses quoted CSV fields', () => {
    expect(parseCsv('\uFEFFurl,name\r\n"https://a.org","Atlas, ""v2"""\n')).toEqual([
      ['url', 'name'],
      ['https://a.org', 'Atlas, "v2"'],
    ]);
  });

  it('maps template columns, infers DRP from a GLIDE number and ignores bad GLIDEs', () => {
    const r = parseTable([
      ['URL', 'Name', 'Notes', 'DRP', 'GLIDE'],
      ['https://a.org/app', 'App', 'check', '', 'eq-2023-000015-tur'],
      ['https://b.org', '', '', 'no', ''],
      ['https://c.org', '', '', '', 'not-a-glide'],
      ['', '', '', '', ''],
      ['ftp://x', '', '', '', ''],
    ]);
    expect(r.rows[0]).toMatchObject({ line: 2, url: 'https://a.org/app', name: 'App', notes: 'check', drp: 'yes', glide: 'EQ-2023-000015-TUR' });
    expect(r.rows[1]).toMatchObject({ drp: 'no', glide: null });
    expect(r.rows[2]).toMatchObject({ drp: null, glide: null });
    expect(r.skipped.map((s) => s.line)).toEqual([4, 6]);
  });

  it('requires a url column', () => {
    expect(parseTable([['link_text'], ['x']]).error).toMatch(/"url" column/);
  });

  it('reads the shipped templates', () => {
    const dir = fileURLToPath(new URL('../public/', import.meta.url));
    const csv = parseTable(parseCsv(readFileSync(`${dir}bulk-import-template.csv`, 'utf8')));
    const xlsx = parseTable(readXlsx(new Uint8Array(readFileSync(`${dir}bulk-import-template.xlsx`))));
    for (const t of [csv, xlsx]) {
      expect(t.error).toBe('No usable links found.');
      expect(t.skipped.map((s) => s.reason)).toEqual(['Example row from the template; skipped.', 'Example row from the template; skipped.']);
    }
  });

  it('reads shared strings, inline strings, numbers and sparse cells from XLSX', () => {
    const sheet = '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>notes</t></is></c></row>'
      + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>42</v></c></row>'
      + '</sheetData></worksheet>';
    const zip = zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>url</t></si><si><r><t>https://a.org/?a=1&amp;</t></r><r><t>b=2</t></r></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    expect(readXlsx(zip)).toEqual([['url', '', 'notes'], [], ['https://a.org/?a=1&b=2', '42']]);
  });
});

describe('classifyLink', () => {
  it('calls missing hosts, 404/410 and "not found" pages dead', () => {
    expect(classifyLink({ kind: 'error', message: 'URL hostname did not resolve' }).verdict).toBe('dead');
    expect(classifyLink({ kind: 'response', status: 404, body: '' }).verdict).toBe('dead');
    expect(classifyLink({ kind: 'response', status: 410, body: '' }).verdict).toBe('dead');
    expect(classifyLink({ kind: 'response', status: 200, body: '<title>Page Not Found | UNDRR</title>' }).verdict).toBe('dead');
  });

  it('does not call refused, rate-limited or failing sites dead', () => {
    expect(classifyLink({ kind: 'response', status: 403, body: '' }).verdict).toBe('blocked');
    expect(classifyLink({ kind: 'response', status: 429, body: '' }).verdict).toBe('blocked');
    expect(classifyLink({ kind: 'response', status: 503, body: '' }).verdict).toBe('blocked');
    expect(classifyLink({ kind: 'error', message: 'page request timed out' }).verdict).toBe('unreachable');
    expect(classifyLink({ kind: 'error', message: 'URL resolves to a non-public address' }).verdict).toBe('invalid');
  });

  it('returns the page title for a live page, and ignores "404" outside the title', () => {
    const r = classifyLink({ kind: 'response', status: 200, body: '<title>Flood &amp; Drought Atlas</title><p>Error 404 codes explained</p>' });
    expect(r).toMatchObject({ verdict: 'ok', title: 'Flood & Drought Atlas' });
  });
});

describe('queue transitions', () => {
  it('spends no AI work on dead links or same-link duplicates unless forced', () => {
    expect(afterCheck(row('https://x.org/gone'), dead, catalog)).toMatchObject({ scan: false, row: { status: 'dead' } });
    const dup = afterCheck(row('https://gichd.org/what-we-do/mine-action/innovation-hub'), ok, catalog);
    expect(dup).toMatchObject({ scan: false, row: { status: 'duplicate' } });
    expect(afterCheck(row('https://x.org/gone', { force: true }), dead, catalog).scan).toBe(true);
    expect(afterCheck(row('https://x.org/blocked'), blocked, catalog).scan).toBe(true);
  });

  it('flags a related record found with the drafted name after the scan', () => {
    const r = row('https://www.gichd.org/what-we-do/mine-action/innovation-in-the-gichd/innovation-session-2026/');
    const checked = afterCheck(r, ok, catalog);
    expect(checked.scan).toBe(true);
    const draft = { ...emptyDraft(), resource_name: 'Innovation session 2026', organization: 'GICHD' };
    const scanned = afterScan(checked.row, { draft, itemType: null, learnedFrom: 0, hasThumb: true, thumbNote: null }, catalog);
    expect(scanned.status).toBe('duplicate');
    expect(scanned.related[0].record.id).toBe(1);
    expect(nextReviewable([scanned])?.id).toBe(scanned.id);
  });

  it('notes an empty AI draft on a scanned row', () => {
    const r = afterCheck(row('https://example.org/shell'), ok, catalog).row;
    const scanned = afterScan(r, { draft: emptyDraft(), itemType: null, learnedFrom: 0, hasThumb: false, thumbNote: null }, catalog);
    expect(scanned.status).toBe('ready');
    expect(scanned.message).toContain('almost nothing to read');
  });

  it('moves a failed scan to attention and lets it be retried; interrupted rows resume', () => {
    const failed = afterScanError(row('https://x.org', { link: blocked }), 'The page could not be read.');
    expect(failed).toMatchObject({ status: 'attention', attempts: 1 });
    expect(failed.message).toContain('refused');
    expect(requeue(failed).status).toBe('queued');
    expect(resumeRows([row('a', { status: 'scanning' }), row('b', { status: 'ready' })]).map((x) => x.status)).toEqual(['queued', 'ready']);
  });

  it('applies the file hints to the review draft and counts statuses', () => {
    const r = row('https://a.org', { name: 'Hint', drp: 'yes', glide: 'EQ-2023-000015-TUR', draft: emptyDraft(), status: 'ready' });
    expect(draftForReview(r)).toMatchObject({ resource_name: 'Hint', resource_url: 'https://a.org', drp_YN: 'yes', glide_number: 'EQ-2023-000015-TUR' });
    const s = summarize([r, row('b', { status: 'submitted' }), row('c', { status: 'dead' })]);
    expect(s).toMatchObject({ total: 3, open: 2, ready: 1, submitted: 1, dead: 1 });
  });
});
