/**
 * Canonical controlled vocabularies for the GIS for Good catalog (schema v6).
 *
 * Codes, labels and definitions come from the XLSForm `choices` sheet via
 * scripts/gen_codes.py -> choices.generated.ts. Edit the XLSForm, regenerate, never hand-edit codes.
 * Multi-select fields are stored as comma-joined codes (no spaces); see encode.ts.
 */
import { CHOICE_LISTS, type Choice, type ChoiceListName } from './choices.generated';

export { CHOICE_LISTS, FIELD_LENGTHS, type Choice, type ChoiceListName } from './choices.generated';

type CodeOf<K extends ChoiceListName> = (typeof CHOICE_LISTS)[K][number]['code'];

function codes<K extends ChoiceListName>(list: K): readonly CodeOf<K>[] {
  return (CHOICE_LISTS[list] as readonly Choice[]).map((c) => c.code) as CodeOf<K>[];
}

export const RESOURCE_TYPE = codes('resource_type');
export const RESOURCE_FORMAT = codes('resource_format');
export const DATA_TYPE = codes('data_type');
export const YES_NO = codes('yes_no');
export const GENERIC_YN = codes('generic_yn');
export const RELEVANCE = codes('topic_relevance');
export const STATUS = codes('status');
export const PRIORITY = codes('priority');

export const USE_CASE_BROAD = codes('use_case_broad');
export const MISSION_SECTOR_BROAD = codes('sector_broad_type');
export const HZRD_TYPE = codes('hzrd_type');
export const DRM_PHASE = codes('drm_phase');
export const SDG = codes('sdgs');
export const INFO_MGMNT_PHASE = codes('info_mgmnt_phase');
export const SPTL_ANALYTICS_BROAD = codes('sptl_analytics_broad_type');
export const CAPABILITIES = codes('arcgis_capabilities');

export type ResourceType = (typeof RESOURCE_TYPE)[number];
export type YesNo = (typeof YES_NO)[number];
export type Relevance = (typeof RELEVANCE)[number];
export type Priority = (typeof PRIORITY)[number];
export type UseCaseCluster = (typeof USE_CASE_BROAD)[number];
export type MissionSector = (typeof MISSION_SECTOR_BROAD)[number];

/** Use-case cluster -> the layer field holding its subset and the choice list it draws from. */
export const USE_CASE_SUBSETS = {
  describe: { field: 'use_case_describe', list: 'uc_describe' },
  monitor: { field: 'use_case_monitor', list: 'uc_monitor' },
  assess: { field: 'use_case_assess', list: 'uc_assess' },
  plan: { field: 'use_case_plan', list: 'uc_plan' },
  act: { field: 'use_case_act', list: 'uc_act' },
  engage: { field: 'use_case_engage', list: 'uc_engage' },
} as const satisfies Record<UseCaseCluster, { field: string; list: ChoiceListName }>;

/** Broad sector -> the layer field holding its sub-sectors and the choice list it draws from. */
export const MISSION_SECTOR_SUBSETS = {
  conservation_environment: { field: 'mission_sector_environment', list: 'environment' },
  health: { field: 'mission_sector_health', list: 'health' },
  humanitarian: { field: 'mission_sector_humanitarian', list: 'humanitarian' },
  int_dev: { field: 'mission_sector_int_dev', list: 'int_dev' },
  society: { field: 'mission_sector_society', list: 'society' },
} as const satisfies Record<MissionSector, { field: string; list: ChoiceListName }>;

export type UseCaseSubsetField = (typeof USE_CASE_SUBSETS)[UseCaseCluster]['field'];
export type MissionSubsetField = (typeof MISSION_SECTOR_SUBSETS)[MissionSector]['field'];

export function codesOf(list: ChoiceListName): readonly string[] {
  return (CHOICE_LISTS[list] as readonly Choice[]).map((c) => c.code);
}

export function choicesOf(list: ChoiceListName): readonly Choice[] {
  return CHOICE_LISTS[list] as readonly Choice[];
}

/** Fallback display label: drop underscores and sentence-case a raw code. */
export function humanize(code: string): string {
  const s = code.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Display label for a code in a list (labels are scoped per list), falling back to humanize(). */
export function labelFor(list: ChoiceListName, code: string): string {
  return choicesOf(list).find((c) => c.code === code)?.label ?? humanize(code);
}

/** Definition text for a code in a list ('' when none). Shown as hints and fed to the extraction model. */
export function definitionFor(list: ChoiceListName, code: string): string {
  return choicesOf(list).find((c) => c.code === code)?.definition ?? '';
}

/** Labels may carry light HTML from the XLSForm (e.g. <b>); strip it for plain-text contexts. */
export function plainText(s: string): string {
  return s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}
