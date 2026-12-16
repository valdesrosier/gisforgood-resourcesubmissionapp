import type { Priority, Relevance, ResourceType, YesNo } from './codes';

/**
 * ResourceDraft is the editable, in-memory shape the extraction step proposes and the review form
 * edits (schema v6). Multi-selects are arrays (serialized to comma strings only at write time);
 * dates are ISO `YYYY-MM-DD` strings (converted to epoch ms at write time); location is a
 * region_country value (geometry is derived at write time, see buildFeature.ts).
 */
export interface ResourceDraft {
  // Resource information
  resource_type: ResourceType | null;
  resource_name: string | null;
  resource_url: string | null;
  drp_YN: YesNo | null;

  // Disaster event (DRP only). Denormalized copy of the Events table row (ADR-0005).
  glide_number: string | null;
  event_hzrd_type: string | null; // single hzrd_type code
  event_name: string | null;
  event_start_date: string | null; // YYYY-MM-DD
  event_desc: string | null;

  short_desc_2000: string | null;
  resource_format: string[] | null;
  keywords: string | null; // comma-separated free-text search terms
  region_country: string | null; // stored label, e.g. "Lebanon" or "Relevant to several countries in Africa"
  organization: string | null;
  publication_yr: string | null; // YYYY-MM-DD; 1 January when only the year is known
  public_YN: YesNo | null;

  // Tags
  data_type: string[] | null;

  use_case_generic: YesNo | null; // yes = truly generic, all use-case subsets stay blank (ADR-0004)
  use_case_broad: string[] | null;
  use_case_describe: string[] | null;
  use_case_monitor: string[] | null;
  use_case_assess: string[] | null;
  use_case_plan: string[] | null;
  use_case_act: string[] | null;
  use_case_engage: string[] | null;

  mission_sector_generic: YesNo | null;
  mission_sector_broad_type: string[] | null;
  mission_sector_environment: string[] | null;
  mission_sector_health: string[] | null;
  mission_sector_humanitarian: string[] | null;
  mission_sector_int_dev: string[] | null;
  mission_sector_society: string[] | null;

  hzrd_rlvnce: Relevance | null; // all = generic, hzrd_type stays blank (ADR-0004)
  hzrd_type: string[] | null;
  drm_rlvnce: Relevance | null;
  drm_phase: string[] | null;

  sdg: string[] | null;
  info_mgmnt_phase: string[] | null;
  sptl_analytics_broad_type: string[] | null;
  capabilities: string[] | null;

  // Optional: blank unless the contributor sets them
  priority: Priority | null;
  npoHub_visibility: YesNo | null;
  humHub_visibility: YesNo | null;
  susdevHub_visibility: YesNo | null;
  salamaHub_visibility: YesNo | null;
  drpHub_visibility: YesNo | null;
}

export const HUB_FIELDS = [
  'npoHub_visibility', 'humHub_visibility', 'susdevHub_visibility', 'salamaHub_visibility', 'drpHub_visibility',
] as const satisfies readonly (keyof ResourceDraft)[];

/** A draft with no name, description or organization: the AI found next to nothing to draft from. */
export function isEmptyDraft(d: ResourceDraft): boolean {
  return !d.resource_name?.trim() && !d.short_desc_2000?.trim() && !d.organization?.trim();
}

export function emptyDraft(): ResourceDraft {
  return {
    resource_type: null, resource_name: null, resource_url: null, drp_YN: null,
    glide_number: null, event_hzrd_type: null, event_name: null, event_start_date: null, event_desc: null,
    short_desc_2000: null, resource_format: null, keywords: null, region_country: null,
    organization: null, publication_yr: null, public_YN: null,
    data_type: null,
    use_case_generic: null, use_case_broad: null, use_case_describe: null, use_case_monitor: null,
    use_case_assess: null, use_case_plan: null, use_case_act: null, use_case_engage: null,
    mission_sector_generic: null, mission_sector_broad_type: null, mission_sector_environment: null,
    mission_sector_health: null, mission_sector_humanitarian: null, mission_sector_int_dev: null,
    mission_sector_society: null,
    hzrd_rlvnce: null, hzrd_type: null, drm_rlvnce: null, drm_phase: null,
    sdg: null, info_mgmnt_phase: null, sptl_analytics_broad_type: null, capabilities: null,
    priority: null, npoHub_visibility: null, humHub_visibility: null, susdevHub_visibility: null,
    salamaHub_visibility: null, drpHub_visibility: null,
  };
}
