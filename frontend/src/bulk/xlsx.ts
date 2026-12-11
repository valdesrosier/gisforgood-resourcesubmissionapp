import { strFromU8, unzipSync } from 'fflate';

/**
 * Minimal XLSX reader for the bulk import template: the first worksheet's cell values as rows of
 * strings. Shared strings, inline strings, numbers and booleans are read; formulas use their cached
 * value. Dates are not converted (the template has none). Size-limited to keep the browser safe.
 */
const MAX_XLSX_BYTES = 5 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024;

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

/** Concatenated text of all <t> runs inside an element (rich text has several). */
function runs(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decode(m[1]);
  return out;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function firstSheetPath(files: Record<string, Uint8Array>): string | null {
  const wb = files['xl/workbook.xml'] && strFromU8(files['xl/workbook.xml']);
  const rels = files['xl/_rels/workbook.xml.rels'] && strFromU8(files['xl/_rels/workbook.xml.rels']);
  const rid = wb && /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  if (rid && rels) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*/?>`).exec(rels)?.[0];
    const target = rel && /Target="([^"]+)"/.exec(rel)?.[1];
    if (target) {
      const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
      if (files[path]) return path;
    }
  }
  return Object.keys(files).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0] ?? null;
}

export function readXlsx(data: Uint8Array): string[][] {
  if (data.byteLength > MAX_XLSX_BYTES) throw new Error('The spreadsheet is larger than 5 MB.');
  let total = 0;
  const files = unzipSync(data, {
    filter: (f) => {
      const wanted = f.name === 'xl/workbook.xml' || f.name === 'xl/_rels/workbook.xml.rels'
        || f.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name);
      if (!wanted) return false;
      total += f.originalSize;
      if (total > MAX_UNZIPPED_BYTES) throw new Error('The spreadsheet is too large to read.');
      return true;
    },
  });
  const shared: string[] = [];
  if (files['xl/sharedStrings.xml']) {
    for (const m of strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(runs(m[1]));
  }
  const path = firstSheetPath(files);
  if (!path) throw new Error('The spreadsheet has no worksheet.');
  const sheet = strFromU8(files[path]);
  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number(/\br="(\d+)"/.exec(rm[1])?.[1] ?? rows.length + 1) - 1;
    const cells: string[] = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = runs(body);
      else if (t === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v != null) value = decode(v);
      const c = ref ? colIndex(ref) : cells.length;
      while (cells.length < c) cells.push('');
      cells[c] = value;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = cells;
  }
  return rows;
}
