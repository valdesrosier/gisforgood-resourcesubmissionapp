/**
 * "Learn from my changes" (ADR-0007). When a submitter opts in, the app stores how they corrected
 * the AI draft in the G4G_AIFeedback table; later extractions get a few relevant past corrections as
 * guidance.
 *
 * Capture compares what would have been written had the submitter changed nothing
 * (buildFeature(aiDraft)) with what was written (buildFeature(finalDraft)), so values hidden by a
 * gate on either side don't count as corrections.
 *
 * The read path carries no usernames: only the whitelisted FEEDBACK_READ_FIELDS are queried, and
 * sanitizeFeedback rebuilds every example from scratch before anything reaches the model.
 */
import { buildFeature } from './buildFeature';
import { choicesOf, plainText, type ChoiceListName } from './codes';
import type { ResourceDraft } from './draft';
import { registrableDomain } from './duplicates';
import { extractionJsonSchema } from './extractionSchema';
import feedbackLabels from './feedbackLabels.json';

/** AI-drafted fields compared on capture (the extraction schema, minus the link and GLIDE number). */
export const FEEDBACK_FIELDS: readonly string[] = Object.keys(extractionJsonSchema.schema.properties)
  .filter((f) => f !== 'resource_url' && f !== 'glide_number');

const FEEDBACK_FIELD_SET = new Set(FEEDBACK_FIELDS);

/** G4G_AIFeedback text field lengths (scripts/feedback-table). */
export const FEEDBACK_LENGTHS = {
  resource_url: 2048,
  resource_domain: 255,
  item_type: 100,
  resource_name: 255,
  resource_globalid: 38,
  changed_fields: 1000,
  explanation: 2000,
  diff_json: 16000,
} as const;

/** Fields the browser reads for learning. Never Creator/Editor (usernames). */
export const FEEDBACK_READ_FIELDS = [
  'OBJECTID', 'resource_domain', 'item_type', 'changed_fields', 'explanation', 'diff_json', 'CreationDate',
] as const;

export const MIN_EXPLANATION = 10;

export type FeedbackValue = string | string[] | null;
export interface FieldChange { ai: FeedbackValue; final: FeedbackValue }
export type FeedbackDiff = Record<string, FieldChange>;

const MULTI = new Set(
  Object.entries(extractionJsonSchema.schema.properties as Record<string, { type?: unknown }>)
    .filter(([, p]) => p.type === 'array')
    .map(([f]) => f),
);
MULTI.delete('keywords'); // stored as one comma-separated text

function epochToDate(v: unknown): string | null {
  return typeof v === 'number' && Number.isFinite(v) ? new Date(v).toISOString().slice(0, 10) : null;
}

/** The written value of every AI-drafted field: sorted code arrays, trimmed text, YYYY-MM-DD dates. */
export function feedbackValues(d: ResourceDraft): Record<string, FeedbackValue> {
  const { attributes } = buildFeature(d);
  const out: Record<string, FeedbackValue> = {};
  for (const f of FEEDBACK_FIELDS) {
    const v = attributes[f];
    if (f === 'publication_yr') out[f] = epochToDate(v);
    else if (MULTI.has(f)) out[f] = typeof v === 'string' && v ? v.split(',').filter(Boolean).sort() : null;
    else out[f] = typeof v === 'string' && v.trim() ? v.trim() : null;
  }
  return out;
}

const same = (a: FeedbackValue, b: FeedbackValue) =>
  Array.isArray(a) && Array.isArray(b) ? a.join(',') === b.join(',') : a === b;

/** The AI-drafted fields the submitter changed, with the AI and the submitted value. */
export function diffDrafts(ai: ResourceDraft, final: ResourceDraft): FeedbackDiff {
  const a = feedbackValues(ai);
  const b = feedbackValues(final);
  const diff: FeedbackDiff = {};
  for (const f of FEEDBACK_FIELDS) if (!same(a[f], b[f])) diff[f] = { ai: a[f], final: b[f] };
  return diff;
}

// ---------------------------------------------------------------------------------------------
// Plain-words description of a diff (review form, summarize_feedback.py mirrors it)

interface FieldLabel { label: string; list?: string }
const FIELD_LABELS = feedbackLabels.fields as Record<string, FieldLabel>;
const VALUE_LABELS = feedbackLabels.values as Record<string, Record<string, string>>;

/** Short label for an AI-drafted field ("SDGs", "Hazards"), falling back to the field name. */
export function fieldLabel(field: string): string {
  return FIELD_LABELS[field]?.label ?? field;
}

/** Readable label for a stored value: short override, then the XLSForm label, then the value itself. */
export function valueLabel(field: string, value: string): string {
  const list = FIELD_LABELS[field]?.list;
  if (!list) return value;
  const short = VALUE_LABELS[list]?.[value];
  if (short) return short;
  const label = choicesOf(list as ChoiceListName).find((c) => c.code === value)?.label;
  if (!label) return value;
  const text = plainText(label);
  return list === 'hzrd_type' ? text.replace(/^[A-Z]{2} - /, '') : text;
}

const LONG_TEXT = 80;
const NONE = 'None';
const listOf = (v: FeedbackValue) => (Array.isArray(v) ? v : []);
const keywordList = (v: FeedbackValue) =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((k) => k.trim()).filter(Boolean);

function addedRemoved(ai: string[], final: string[], label: (v: string) => string, key = (v: string) => v): string {
  const a = new Set(ai.map(key));
  const b = new Set(final.map(key));
  const added = final.filter((x) => !a.has(key(x))).map(label);
  const removed = ai.filter((x) => !b.has(key(x))).map(label);
  if (!added.length && !removed.length) return 'reordered';
  return [added.length && `added ${added.join(', ')}`, removed.length && `removed ${removed.join(', ')}`]
    .filter(Boolean).join('; ');
}

/** What happened to one field, in plain words (without the field label). */
function describeValue(field: string, c: FieldChange): string {
  const label = (v: string) => valueLabel(field, v);
  if (field === 'keywords') {
    return addedRemoved(keywordList(c.ai), keywordList(c.final), (k) => k, (k) => k.toLowerCase());
  }
  if (Array.isArray(c.ai) || Array.isArray(c.final)) {
    const a = listOf(c.ai);
    const b = listOf(c.final);
    if (a.length === 1 && b.length <= 1) return `changed from ${label(a[0])} to ${b.length ? label(b[0]) : NONE}`;
    return addedRemoved(a, b, label);
  }
  const ai = typeof c.ai === 'string' ? c.ai : null;
  const final = typeof c.final === 'string' ? c.final : null;
  const long = field === 'short_desc_2000' || (ai?.length ?? 0) > LONG_TEXT || (final?.length ?? 0) > LONG_TEXT;
  if (ai == null) return long ? 'added' : `set to ${final == null ? NONE : label(final)}`;
  if (final == null) return long ? 'cleared' : `cleared (was ${label(ai)})`;
  return long ? 'edited' : `${label(ai)} → ${label(final)}`;
}

/** One correction in plain words: "SDGs: added SDG 1 No Poverty; removed SDG 13 Climate Action". */
export function describeChange(field: string, c: FieldChange): string {
  return `${fieldLabel(field)}: ${describeValue(field, c)}`;
}

/** Every correction in a diff, in form order. */
export function describeDiff(diff: FeedbackDiff): string[] {
  const order = new Map(FEEDBACK_FIELDS.map((f, i) => [f, i]));
  return Object.keys(diff)
    .sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99))
    .map((f) => describeChange(f, diff[f]));
}

const clip = (s: string | null | undefined, n: number) => (s ? s.trim().slice(0, n) || null : null);

function capDiff(diff: FeedbackDiff, maxChars: number, textCap: number): FeedbackDiff {
  const trim = (v: FeedbackValue): FeedbackValue => (typeof v === 'string' && v.length > textCap ? `${v.slice(0, textCap)}…` : v);
  const out: FeedbackDiff = {};
  for (const [f, c] of Object.entries(diff)) out[f] = { ai: trim(c.ai), final: trim(c.final) };
  if (JSON.stringify(out).length <= maxChars) return out;
  return textCap > 100 ? capDiff(diff, maxChars, Math.floor(textCap / 2)) : {};
}

export interface FeedbackCapture {
  aiDraft: ResourceDraft;
  finalDraft: ResourceDraft;
  explanation: string;
  url: string | null;
  itemType: string | null;
  globalId: string | null;
  objectId: number | null;
}

/** The G4G_AIFeedback row for an opted-in submission. Username and date come from editor tracking. */
export function feedbackAttributes(c: FeedbackCapture): Record<string, unknown> {
  const diff = diffDrafts(c.aiDraft, c.finalDraft);
  const url = c.finalDraft.resource_url || c.url;
  return {
    resource_url: clip(url, FEEDBACK_LENGTHS.resource_url),
    resource_domain: clip(registrableDomain(url), FEEDBACK_LENGTHS.resource_domain),
    item_type: clip(c.itemType, FEEDBACK_LENGTHS.item_type),
    resource_name: clip(c.finalDraft.resource_name, FEEDBACK_LENGTHS.resource_name),
    resource_globalid: c.globalId ? c.globalId.replace(/[{}]/g, '').toLowerCase() : null,
    resource_objectid: c.objectId,
    changed_fields: clip(Object.keys(diff).join(','), FEEDBACK_LENGTHS.changed_fields),
    explanation: clip(c.explanation, FEEDBACK_LENGTHS.explanation),
    diff_json: JSON.stringify(capDiff(diff, FEEDBACK_LENGTHS.diff_json, 2000)),
  };
}

// ---------------------------------------------------------------------------------------------
// Read path

/** A past correction as sent to /api/extract: no usernames, no record IDs. */
export interface FeedbackExample {
  domain: string | null;
  itemType: string | null;
  explanation: string;
  changes: FeedbackDiff;
  /** YYYY-MM-DD the correction was saved. */
  date: string | null;
}

/** Upper bounds on what the browser sends and the API accepts. */
export const MAX_FEEDBACK_SENT = 8;
const MAX_TEXT_SENT = 400;
const MAX_EXPLANATION_SENT = 600;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const text = (v: unknown, n: number) =>
  typeof v === 'string' && v.trim() ? v.trim().replace(EMAIL, '[email]').slice(0, n) : null;

function cleanValue(v: unknown): FeedbackValue {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 80)).slice(0, 40);
  return text(v, MAX_TEXT_SENT);
}

function cleanChanges(raw: unknown): FeedbackDiff {
  const out: FeedbackDiff = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [f, c] of Object.entries(raw as Record<string, unknown>)) {
    if (!FEEDBACK_FIELD_SET.has(f) || !c || typeof c !== 'object') continue;
    const { ai, final } = c as Record<string, unknown>;
    out[f] = { ai: cleanValue(ai), final: cleanValue(final) };
  }
  return out;
}

function cleanExample(raw: unknown): FeedbackExample | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const explanation = text(r.explanation, MAX_EXPLANATION_SENT);
  if (!explanation) return null;
  const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
  return {
    domain: text(r.domain, 255)?.toLowerCase() ?? null,
    itemType: text(r.itemType, 100),
    explanation,
    changes: cleanChanges(r.changes),
    date,
  };
}

/** Rebuild client-supplied examples from whitelisted, length-capped parts. */
export function sanitizeFeedback(raw: unknown, max = MAX_FEEDBACK_SENT): FeedbackExample[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, max).map(cleanExample).filter((e): e is FeedbackExample => e != null);
}

/** A G4G_AIFeedback row (FEEDBACK_READ_FIELDS) as an example; null when unusable. */
export function feedbackFromAttributes(a: Record<string, unknown>): FeedbackExample | null {
  let changes: unknown = null;
  try {
    changes = typeof a.diff_json === 'string' ? JSON.parse(a.diff_json) : null;
  } catch {
    changes = null;
  }
  return cleanExample({
    domain: a.resource_domain,
    itemType: a.item_type,
    explanation: a.explanation,
    changes,
    date: epochToDate(a.CreationDate),
  });
}

export interface FeedbackTarget { domain: string | null; itemType: string | null }

/**
 * The most relevant corrections: same website first, then same ArcGIS item type, then the most
 * recent. At most `maxUnrelated` of them may match neither.
 */
export function rankFeedback(
  examples: readonly FeedbackExample[],
  target: FeedbackTarget,
  limit: number,
  maxUnrelated = Math.ceil(limit / 2),
): FeedbackExample[] {
  const domain = target.domain?.toLowerCase() ?? null;
  const type = target.itemType?.toLowerCase() ?? null;
  const scored = examples.map((e) => ({
    e,
    d: domain != null && e.domain === domain ? 1 : 0,
    t: type != null && e.itemType?.toLowerCase() === type ? 1 : 0,
  }));
  scored.sort((x, y) => y.d - x.d || y.t - x.t || (y.e.date ?? '').localeCompare(x.e.date ?? ''));
  const out: FeedbackExample[] = [];
  let unrelated = 0;
  for (const s of scored) {
    if (out.length >= limit) break;
    if (!s.d && !s.t) {
      if (unrelated >= maxUnrelated) continue;
      unrelated++;
    }
    out.push(s.e);
  }
  return out;
}

const show = (v: FeedbackValue) =>
  v == null || (Array.isArray(v) && !v.length) ? '(blank)' : Array.isArray(v) ? `[${v.join(', ')}]` : JSON.stringify(v);

function changeLine(field: string, c: FieldChange): string {
  if (Array.isArray(c.ai) || Array.isArray(c.final)) {
    const a = new Set(Array.isArray(c.ai) ? c.ai : []);
    const b = new Set(Array.isArray(c.final) ? c.final : []);
    const added = [...b].filter((x) => !a.has(x));
    const removed = [...a].filter((x) => !b.has(x));
    const parts = [added.length && `added ${added.join(', ')}`, removed.length && `removed ${removed.join(', ')}`].filter(Boolean);
    return `- ${field} (${fieldLabel(field)}): AI ${show(c.ai)} -> submitted ${show(c.final)}${parts.length ? ` (${parts.join('; ')})` : ''}`;
  }
  const cut = (v: FeedbackValue) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v);
  return `- ${field} (${fieldLabel(field)}): AI ${show(cut(c.ai))} -> submitted ${show(cut(c.final))}`;
}

/** Default size of the guidance block, in characters (roughly 1,000 tokens). */
export const FEEDBACK_BUDGET = 4000;

/** The prompt block for past corrections, or null when there are none. */
export function feedbackGuidance(
  examples: readonly FeedbackExample[],
  target: FeedbackTarget,
  budget = FEEDBACK_BUDGET,
): string | null {
  const blocks: string[] = [];
  let used = 0;
  examples.forEach((e) => {
    const why = [
      target.domain && e.domain === target.domain.toLowerCase() ? `same website (${e.domain})` : e.domain && `website ${e.domain}`,
      e.itemType && (target.itemType && e.itemType.toLowerCase() === target.itemType.toLowerCase()
        ? `same ArcGIS item type (${e.itemType})` : `ArcGIS item type ${e.itemType}`),
      e.date,
    ].filter(Boolean).join('; ');
    const lines = Object.entries(e.changes).map(([f, c]) => changeLine(f, c));
    let block = `Correction ${blocks.length + 1} (${why || 'other resource'})\nSubmitter's note: ${JSON.stringify(e.explanation)}\n`
      + (lines.length ? `Changes:\n${lines.join('\n')}` : 'Changes: none');
    if (block.length > 1200) block = `${block.slice(0, 1200)}…`;
    if (used + block.length > budget) return;
    used += block.length;
    blocks.push(block);
  });
  return blocks.length ? `PAST CORRECTIONS BY SUBMITTERS (guidance; see the rules):\n\n${blocks.join('\n\n')}` : null;
}
