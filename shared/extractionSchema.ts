/**
 * JSON Schema for OpenAI Structured Outputs. Controlled-vocab fields are enums (or arrays of
 * enums) so the model cannot emit an off-list code; free text is nullable. The Function
 * re-validates every code server-side regardless (validate.ts).
 *
 * With `strict: true`, every property must be listed in `required`; use `null` for "not found".
 * Fields the contributor must decide (DRP yes/no, event details, priority, hub visibility) are
 * not extracted.
 */
import {
  CAPABILITIES, DRM_PHASE, GENERIC_YN, HZRD_TYPE, INFO_MGMNT_PHASE, MISSION_SECTOR_BROAD,
  MISSION_SECTOR_SUBSETS, RELEVANCE, RESOURCE_FORMAT, RESOURCE_TYPE, USE_CASE_BROAD, USE_CASE_SUBSETS,
  YES_NO, codesOf,
} from './codes';
import { REGION_COUNTRY } from './countries';

const arr = (codes: readonly string[]) => ({ type: 'array', items: { type: 'string', enum: [...codes] } });
const one = (codes: readonly string[]) => ({ type: ['string', 'null'], enum: [...codes, null] });
const nstr = { type: ['string', 'null'] } as const;

const properties: Record<string, unknown> = {
  resource_type: one(RESOURCE_TYPE),
  resource_name: nstr,
  resource_url: nstr,
  glide_number: { ...nstr, description: 'GLIDE number (e.g. EQ-2023-000015-TUR) only if one appears in the page text.' },
  short_desc_2000: { ...nstr, maxLength: 2000 },
  resource_format: arr(RESOURCE_FORMAT),
  keywords: { type: 'array', items: { type: 'string' }, description: '5 to 15 search terms.' },
  region_country: one(REGION_COUNTRY.map((r) => r.name)),
  organization: nstr,
  publication_yr: { ...nstr, description: 'Publication or last-updated date as YYYY-MM-DD, YYYY-MM or YYYY.' },
  public_YN: one(YES_NO),
  data_type: arr(codesOf('data_type')),
  use_case_generic: one(GENERIC_YN),
  use_case_broad: arr(USE_CASE_BROAD),
  ...Object.fromEntries(Object.values(USE_CASE_SUBSETS).map(({ field, list }) => [field, arr(codesOf(list))])),
  mission_sector_generic: one(GENERIC_YN),
  mission_sector_broad_type: arr(MISSION_SECTOR_BROAD),
  ...Object.fromEntries(Object.values(MISSION_SECTOR_SUBSETS).map(({ field, list }) => [field, arr(codesOf(list))])),
  hzrd_rlvnce: one(RELEVANCE),
  hzrd_type: arr(HZRD_TYPE),
  drm_rlvnce: one(RELEVANCE),
  drm_phase: arr(DRM_PHASE),
  sdg: arr(codesOf('sdgs')),
  info_mgmnt_phase: arr(INFO_MGMNT_PHASE),
  sptl_analytics_broad_type: arr(codesOf('sptl_analytics_broad_type')),
  capabilities: arr(CAPABILITIES),
};

export const extractionJsonSchema = {
  name: 'resource_draft',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  },
};
