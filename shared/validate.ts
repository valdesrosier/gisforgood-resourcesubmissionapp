/**
 * Validation.
 * - keepAllowed / isAllowedSingle: server-side re-validation of controlled-vocab codes after
 *   extraction (defence in depth, even though the model uses strict enums).
 * - validateDraft: the v6 XLSForm required/relevant/constraint/length rules, checked before
 *   any write. Submission stays disabled while it returns issues.
 */
import {
  CAPABILITIES, DRM_PHASE, FIELD_LENGTHS, HZRD_TYPE, INFO_MGMNT_PHASE, MISSION_SECTOR_BROAD,
  MISSION_SECTOR_SUBSETS, RESOURCE_FORMAT, USE_CASE_BROAD, USE_CASE_SUBSETS, codesOf,
} from './codes';
import {
  isDrp, showsDrmPhase, showsHazardTypes, showsMissionBroad, showsMissionSubset, showsRegionCountry,
  showsUseCaseBroad, showsUseCaseSubset,
} from './conditionals';
import { isKnownRegionCountry } from './countries';
import { isValidIsoDate } from './dates';
import type { ResourceDraft } from './draft';
import { buildFeature } from './buildFeature';
import { isValidGlide } from './glide';

export interface ValidationResult<T> {
  value: T;
  dropped: string[];
}

export function keepAllowed(
  codes: readonly string[] | null | undefined,
  allowed: readonly string[],
): ValidationResult<string[]> {
  const set = new Set(allowed);
  const value: string[] = [];
  const dropped: string[] = [];
  for (const c of codes ?? []) {
    if (set.has(c) && !value.includes(c)) value.push(c);
    else if (!set.has(c)) dropped.push(c);
  }
  return { value, dropped };
}

export function isAllowedSingle(
  code: string | null | undefined,
  allowed: readonly string[],
): boolean {
  return code != null && allowed.includes(code);
}

export interface DraftIssue {
  /** learn_explanation: the "Learn from my changes" note (ADR-0007). */
  field: keyof ResourceDraft | 'thumbnail' | 'learn_explanation';
  message: string;
}

const blank = (s: string | null | undefined) => !s || !s.trim();
const none = (a: readonly string[] | null | undefined) => !a || a.length === 0;

/** The v6 submission rules. Returns [] when the draft can be written. */
export function validateDraft(d: ResourceDraft, opts: { hasThumbnail: boolean }): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const req = (ok: boolean, field: DraftIssue['field'], message: string) => {
    if (!ok) issues.push({ field, message });
  };

  req(d.resource_type != null, 'resource_type', 'Choose a resource type.');
  req(!blank(d.resource_name), 'resource_name', 'Enter the resource name.');
  req(!blank(d.resource_url) && /^https?:\/\/\S+$/i.test(d.resource_url!.trim()), 'resource_url', 'Enter the resource URL (http or https).');
  req(d.drp_YN != null, 'drp_YN', 'Say whether this is a Disaster Response Program (DRP) resource.');

  if (isDrp(d)) {
    // GLIDE number optional (ADR-0005), but must be well formed when given.
    req(blank(d.glide_number) || isValidGlide(d.glide_number), 'glide_number', 'Enter a GLIDE number in the format XX-YYYY-NNNNNN-ISO, for example EQ-2023-000015-TUR, or leave it blank.');
    req(d.event_hzrd_type != null && HZRD_TYPE.includes(d.event_hzrd_type as never), 'event_hzrd_type', 'Choose the event hazard type.');
    req(!blank(d.event_name), 'event_name', 'Enter the event name.');
    req(blank(d.event_start_date) || isValidIsoDate(d.event_start_date), 'event_start_date', 'Enter a valid event start date, or leave it blank.');
  }

  req(!blank(d.short_desc_2000), 'short_desc_2000', 'Enter a short description.');
  req(!none(d.resource_format), 'resource_format', 'Choose at least one resource format.');
  if (showsRegionCountry(d)) {
    req(isKnownRegionCountry(d.region_country), 'region_country', 'Choose a country, a region or Global from the list.');
  }
  req(!blank(d.organization), 'organization', 'Enter the organization.');
  req(isValidIsoDate(d.publication_yr), 'publication_yr', 'Enter the publication date (use 1 January if only the year is known).');
  req(d.public_YN != null, 'public_YN', 'Say whether the resource can be shared publicly.');
  req(opts.hasThumbnail, 'thumbnail', 'Add a thumbnail image.');

  req(d.use_case_generic != null, 'use_case_generic', 'Say whether the resource is use-case generic.');
  if (showsUseCaseBroad(d)) {
    req(!none(d.use_case_broad), 'use_case_broad', 'Choose at least one use-case cluster.');
    for (const cluster of USE_CASE_BROAD) {
      const { field } = USE_CASE_SUBSETS[cluster];
      if (showsUseCaseSubset(d, cluster)) req(!none(d[field]), field, `Choose at least one "${cluster}" use case.`);
    }
  }

  req(d.mission_sector_generic != null, 'mission_sector_generic', 'Say whether the resource is sector generic.');
  if (showsMissionBroad(d)) {
    req(!none(d.mission_sector_broad_type), 'mission_sector_broad_type', 'Choose at least one sector.');
    for (const sector of MISSION_SECTOR_BROAD) {
      const { field } = MISSION_SECTOR_SUBSETS[sector];
      if (showsMissionSubset(d, sector)) req(!none(d[field]), field, `Choose at least one sub-sector for "${sector}".`);
    }
  }

  req(d.hzrd_rlvnce != null, 'hzrd_rlvnce', 'Choose the relevance to hazard types.');
  if (showsHazardTypes(d)) req(!none(d.hzrd_type), 'hzrd_type', 'Choose at least one hazard type.');
  req(d.drm_rlvnce != null, 'drm_rlvnce', 'Choose the relevance to DRM phases.');
  if (showsDrmPhase(d)) req(!none(d.drm_phase), 'drm_phase', 'Choose at least one DRM phase.');

  req(!none(d.info_mgmnt_phase), 'info_mgmnt_phase', 'Choose at least one information management phase.');
  req(!none(d.capabilities), 'capabilities', 'Choose at least one ArcGIS capability.');

  // Field lengths (bind::esri:fieldLength), measured on what is actually written.
  const { attributes } = buildFeature(d);
  for (const [field, max] of Object.entries(FIELD_LENGTHS)) {
    const stored = attributes[field];
    if (typeof stored === 'string' && stored.length > max) {
      issues.push({ field: field as keyof ResourceDraft, message: `${field} is ${stored.length} characters; the limit is ${max}.` });
    }
  }
  return issues;
}

/** Every multi-select field with its allowed codes (sanitizing extraction output). */
export const MULTI_FIELDS: ReadonlyArray<[keyof ResourceDraft, readonly string[]]> = [
  ['resource_format', RESOURCE_FORMAT],
  ['data_type', codesOf('data_type')],
  ['use_case_broad', USE_CASE_BROAD],
  ...USE_CASE_BROAD.map((c) => [USE_CASE_SUBSETS[c].field, codesOf(USE_CASE_SUBSETS[c].list)] as [keyof ResourceDraft, readonly string[]]),
  ['mission_sector_broad_type', MISSION_SECTOR_BROAD],
  ...MISSION_SECTOR_BROAD.map((s) => [MISSION_SECTOR_SUBSETS[s].field, codesOf(MISSION_SECTOR_SUBSETS[s].list)] as [keyof ResourceDraft, readonly string[]]),
  ['hzrd_type', HZRD_TYPE],
  ['drm_phase', DRM_PHASE],
  ['sdg', codesOf('sdgs')],
  ['info_mgmnt_phase', INFO_MGMNT_PHASE],
  ['sptl_analytics_broad_type', codesOf('sptl_analytics_broad_type')],
  ['capabilities', CAPABILITIES],
];
