/**
 * Editing an existing catalog record (ADR-0011): decode it into a draft, lock its tags, and merge the
 * contributor's edits with the live record at save time.
 *
 * Rules:
 * - Tag fields (multi-selects and keywords) are add-only: every value already on the record is kept,
 *   and the contributor can only add values.
 * - Single-answer fields (name, date, description, resource type, priority, hub flags...) are editable.
 * - Three-way merge at save: `original` is the record as opened, `edited` the form, `live` the record
 *   re-read just before saving. Tags: live ∪ (edited − original). Single fields: the contributor's
 *   change wins unless someone else changed the same field to something else meanwhile (a conflict).
 * - Gates (use-case/sector generic, hazard/DRM relevance) are held at their specific state while tags
 *   sit behind them, so buildFeature's generic = blank rule (ADR-0004) never blanks existing tags.
 * - Only changed attributes are written; geometry only when the region changes.
 */
import { buildFeature } from './buildFeature';
import {
  MISSION_SECTOR_BROAD, MISSION_SECTOR_SUBSETS, USE_CASE_BROAD, USE_CASE_SUBSETS,
} from './codes';
import { epochMsToDate } from './dates';
import { emptyDraft, type ResourceDraft } from './draft';
import { decodeMulti } from './encode';
import { fieldLabel } from './feedback';

type Key = keyof ResourceDraft;
type TagKey = {
  [K in Key]: ResourceDraft[K] extends string[] | null ? K : never;
}[Key];

const USE_CASE_SUBSET_FIELDS = USE_CASE_BROAD.map((c) => USE_CASE_SUBSETS[c].field) as TagKey[];
const MISSION_SUBSET_FIELDS = MISSION_SECTOR_BROAD.map((s) => MISSION_SECTOR_SUBSETS[s].field) as TagKey[];

/** Multi-select fields whose existing values can't be removed in an edit. Keywords are add-only too. */
export const TAG_FIELDS: readonly TagKey[] = [
  'resource_format', 'data_type',
  'use_case_broad', ...USE_CASE_SUBSET_FIELDS,
  'mission_sector_broad_type', ...MISSION_SUBSET_FIELDS,
  'hzrd_type', 'drm_phase', 'sdg', 'info_mgmnt_phase', 'sptl_analytics_broad_type', 'capabilities',
];

const DATE_FIELDS = new Set<Key>(['publication_yr', 'event_start_date']);
const SINGLE_FIELDS = (Object.keys(emptyDraft()) as Key[]).filter(
  (k) => !(TAG_FIELDS as readonly Key[]).includes(k) && k !== 'keywords',
);

/** A catalog record opened for editing, as read from the edit view. */
export interface EditableRecord {
  objectId: number;
  globalId: string | null;
  /** EditDate (epoch ms) when read: a different value at save time means someone else saved meanwhile. */
  editDate: number | null;
  draft: ResourceDraft;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Decode a record's attributes (as stored on the layer) into a draft. */
export function draftFromAttributes(a: Record<string, unknown>): ResourceDraft {
  const d = emptyDraft() as unknown as Record<string, unknown>;
  for (const k of Object.keys(d) as Key[]) {
    const v = a[k];
    if ((TAG_FIELDS as readonly Key[]).includes(k)) {
      const codes = typeof v === 'string' ? decodeMulti(v) : [];
      d[k] = codes.length ? codes : null;
    } else if (DATE_FIELDS.has(k)) {
      d[k] = typeof v === 'number' ? epochMsToDate(v) : str(v);
    } else {
      d[k] = str(v);
    }
  }
  return d as unknown as ResourceDraft;
}

export function editableFromAttributes(a: Record<string, unknown>, oidField = 'objectid'): EditableRecord {
  const oid = a[oidField] ?? a.objectid ?? a.OBJECTID;
  if (typeof oid !== 'number') throw new Error('The record has no object ID.');
  return {
    objectId: oid,
    globalId: str(a.globalid ?? a.GlobalID),
    editDate: typeof a.EditDate === 'number' ? a.EditDate : null,
    draft: draftFromAttributes(a),
  };
}

/** Keywords as a list: comma-separated, trimmed, blanks dropped. */
export function splitKeywords(value: string | null | undefined): string[] {
  return (value ?? '').split(',').map((k) => k.trim()).filter(Boolean);
}

const lower = (s: string) => s.toLowerCase();

/** `base` plus every value of `extra` it doesn't have yet (case-insensitive for keywords). */
function union(base: readonly string[], extra: readonly string[], key: (s: string) => string = (s) => s): string[] {
  const seen = new Set(base.map(key));
  const out = [...base];
  for (const v of extra) {
    if (!seen.has(key(v))) { seen.add(key(v)); out.push(v); }
  }
  return out;
}

const minus = (a: readonly string[], b: readonly string[], key: (s: string) => string = (s) => s) => {
  const drop = new Set(b.map(key));
  return a.filter((v) => !drop.has(key(v)));
};

const joinKeywords = (k: readonly string[]) => (k.length ? k.join(', ') : null);

/** The stored keywords string with `extra` appended (without re-joining the stored ones). */
function appendKeywords(stored: string | null | undefined, extra: readonly string[]): string {
  const base = (stored ?? '').replace(/[\s,]+$/, '');
  return base ? `${base}, ${extra.join(', ')}` : extra.join(', ');
}

/** Hold each gate at its specific state while the draft has tags behind it, and keep parent clusters for subsets. */
export function holdGates(d: ResourceDraft): ResourceDraft {
  const out = { ...d };
  const has = (k: TagKey) => (out[k]?.length ?? 0) > 0;

  for (const c of USE_CASE_BROAD) {
    if (has(USE_CASE_SUBSETS[c].field as TagKey)) out.use_case_broad = union(out.use_case_broad ?? [], [c]);
  }
  if ((has('use_case_broad') || USE_CASE_SUBSET_FIELDS.some(has)) && out.use_case_generic !== 'no') out.use_case_generic = 'no';

  for (const s of MISSION_SECTOR_BROAD) {
    if (has(MISSION_SECTOR_SUBSETS[s].field as TagKey)) out.mission_sector_broad_type = union(out.mission_sector_broad_type ?? [], [s]);
  }
  if ((has('mission_sector_broad_type') || MISSION_SUBSET_FIELDS.some(has)) && out.mission_sector_generic !== 'no') {
    out.mission_sector_generic = 'no';
  }

  if (has('hzrd_type') && out.hzrd_rlvnce !== 'select_own') out.hzrd_rlvnce = 'select_own';
  if (has('drm_phase') && out.drm_rlvnce !== 'select_own') out.drm_rlvnce = 'select_own';
  return out;
}

/** Gate fields that can't change because tags already sit behind them on the record. */
export function heldGates(original: ResourceDraft): Set<Key> {
  const out = new Set<Key>();
  const has = (k: TagKey) => (original[k]?.length ?? 0) > 0;
  if (has('use_case_broad') || USE_CASE_SUBSET_FIELDS.some(has)) out.add('use_case_generic');
  if (has('mission_sector_broad_type') || MISSION_SUBSET_FIELDS.some(has)) out.add('mission_sector_generic');
  if (has('hzrd_type')) out.add('hzrd_rlvnce');
  if (has('drm_phase')) out.add('drm_rlvnce');
  return out;
}

/**
 * Put back any tag of `original` missing from `d` (the form never shows a locked tag as removed,
 * whatever changed it), then hold the gates. Used on every form change while editing.
 */
export function withLockedTags(original: ResourceDraft, d: ResourceDraft): ResourceDraft {
  const out = { ...d } as Record<string, unknown>;
  for (const k of TAG_FIELDS) {
    const kept = original[k] ?? [];
    if (!kept.length) continue;
    out[k] = union((d[k] ?? []) as string[], kept);
  }
  const keepKw = splitKeywords(original.keywords);
  if (keepKw.length) {
    const now = splitKeywords(d.keywords);
    const missing = minus(keepKw, now, lower);
    if (missing.length) out.keywords = joinKeywords([...keepKw, ...minus(now, keepKw, lower)]);
  }
  return holdGates(out as unknown as ResourceDraft);
}

export interface EditConflict {
  field: Key;
  label: string;
  /** The contributor's value. */
  yours: unknown;
  /** The value someone else saved while the record was open. */
  theirs: unknown;
}

export interface EditMerge {
  /** What to write: the live record plus the contributor's changes. */
  merged: ResourceDraft;
  /** Single-answer fields both sides changed differently. Nothing is written while there are conflicts. */
  conflicts: EditConflict[];
  /** True when the live record differs from the one opened (someone else saved meanwhile). */
  changedElsewhere: boolean;
}

const norm = (v: unknown) => (typeof v === 'string' ? v.trim() || null : v ?? null);
const same = (a: unknown, b: unknown) => norm(a) === norm(b);

/** Short field label for messages. */
export function editFieldLabel(k: Key): string {
  const extra: Partial<Record<Key, string>> = {
    resource_url: 'URL', drp_YN: 'DRP', glide_number: 'GLIDE number', event_hzrd_type: 'Event hazard',
    event_name: 'Event name', event_start_date: 'Event start date', event_desc: 'Event description',
    priority: 'Priority', npoHub_visibility: 'Nonprofit Hub', humHub_visibility: 'Humanitarian Hub',
    susdevHub_visibility: 'Sustainable Development Hub', salamaHub_visibility: 'SALAMA',
    drpHub_visibility: 'DRP Hub',
  };
  return extra[k] ?? fieldLabel(k);
}

/** Three-way merge of an edit (see the module comment). Never drops a tag that is on the live record. */
export function mergeEdit(original: ResourceDraft, edited: ResourceDraft, live: ResourceDraft): EditMerge {
  const merged = { ...live } as Record<string, unknown>;
  const conflicts: EditConflict[] = [];
  let changedElsewhere = false;

  for (const k of TAG_FIELDS) {
    const o = original[k] ?? [];
    const l = live[k] ?? [];
    const added = minus(edited[k] ?? [], o);
    const next = union(l, added);
    merged[k] = next.length ? next : null;
    if (minus(l, o).length || minus(o, l).length) changedElsewhere = true;
  }

  const kwOriginal = splitKeywords(original.keywords);
  const kwLive = splitKeywords(live.keywords);
  const kwNew = minus(union([], minus(splitKeywords(edited.keywords), kwOriginal, lower), lower), kwLive, lower);
  // Keep the stored string exactly as it is, appending any new keywords, so an untouched record isn't rewritten.
  merged.keywords = kwNew.length ? appendKeywords(live.keywords, kwNew) : live.keywords;
  if (minus(kwLive, kwOriginal, lower).length || minus(kwOriginal, kwLive, lower).length) changedElsewhere = true;

  for (const k of SINGLE_FIELDS) {
    const o = original[k];
    const e = edited[k];
    const l = live[k];
    if (!same(o, l)) changedElsewhere = true;
    if (same(e, o)) continue; // untouched: keep live
    if (same(l, o) || same(l, e)) { merged[k] = e; continue; }
    conflicts.push({ field: k, label: editFieldLabel(k), yours: e, theirs: l });
  }

  return { merged: holdGates(merged as unknown as ResourceDraft), conflicts, changedElsewhere };
}

/**
 * After a conflict: the form to show next (the merge, with the contributor's values in the
 * conflicting fields). Reopen it against the live record so saving again keeps the contributor's values.
 */
export function rebaseAfterConflict(m: EditMerge): ResourceDraft {
  const out = { ...m.merged } as Record<string, unknown>;
  for (const c of m.conflicts) out[c.field] = c.yours;
  return holdGates(out as unknown as ResourceDraft);
}

/** Tags (and keywords) on `live` that `merged` would drop; must be empty before anything is written. */
export function droppedTags(live: ResourceDraft, merged: ResourceDraft): string[] {
  const out: string[] = [];
  for (const k of TAG_FIELDS) {
    for (const v of minus(live[k] ?? [], merged[k] ?? [])) out.push(`${k}:${v}`);
  }
  for (const v of minus(splitKeywords(live.keywords), splitKeywords(merged.keywords), lower)) out.push(`keywords:${v}`);
  return out;
}

export interface FeatureUpdate {
  attributes: Record<string, unknown>;
  geometry?: { x: number; y: number; spatialReference: { wkid: 4326 } };
}

/** Attributes the app never writes when editing. */
const NEVER_WRITE = new Set(['status', 'thumbnailURL']);

/**
 * The applyEdits update for an edit: the object ID and only the attributes that change between the
 * live record and the merge (encoded as for a new submission). Null when nothing changes.
 */
export function buildUpdate(live: ResourceDraft, merged: ResourceDraft, objectId: number, oidField = 'objectid'): FeatureUpdate | null {
  const before = buildFeature(live);
  const after = buildFeature(merged);
  // Check what would actually be written, not just the draft: buildFeature blanks values behind a generic gate.
  const dropped = droppedTags(live, draftFromAttributes(after.attributes));
  if (dropped.length) throw new Error(`Refusing to remove existing tags: ${dropped.join(', ')}`);
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after.attributes)) {
    if (NEVER_WRITE.has(k)) continue;
    if (!same(v, before.attributes[k])) changed[k] = v;
  }
  if (!Object.keys(changed).length) return null;
  const update: FeatureUpdate = { attributes: { [oidField]: objectId, ...changed } };
  if ('region_country' in changed) update.geometry = after.geometry;
  return update;
}

/** Fields whose values differ between two drafts, as labels (for the "saved" summary). */
export function changedFieldLabels(from: ResourceDraft, to: ResourceDraft): string[] {
  const out: string[] = [];
  for (const k of Object.keys(emptyDraft()) as Key[]) {
    const a = from[k];
    const b = to[k];
    const differs = Array.isArray(a) || Array.isArray(b)
      ? (a as string[] | null ?? []).join(',') !== (b as string[] | null ?? []).join(',')
      : !same(a, b);
    if (differs) out.push(editFieldLabel(k));
  }
  return out;
}
