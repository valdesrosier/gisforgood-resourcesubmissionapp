/**
 * Conditional visibility rules for the review form, mirroring the XLSForm `relevant` column.
 * A field is shown (and written, and required) only when its predicate is true, so the form,
 * validateDraft and buildFeature agree on what is relevant.
 */
import type { MissionSector, UseCaseCluster } from './codes';
import type { ResourceDraft } from './draft';

/** region_country is only relevant for inspiration / op_service resources. */
export const showsRegionCountry = (d: ResourceDraft) =>
  d.resource_type === 'inspiration' || d.resource_type === 'op_service';

export const isDrp = (d: ResourceDraft) => d.drp_YN === 'yes';

export const showsUseCaseBroad = (d: ResourceDraft) => d.use_case_generic === 'no';
export const showsUseCaseSubset = (d: ResourceDraft, cluster: UseCaseCluster) =>
  showsUseCaseBroad(d) && (d.use_case_broad ?? []).includes(cluster);

export const showsMissionBroad = (d: ResourceDraft) => d.mission_sector_generic === 'no';
export const showsMissionSubset = (d: ResourceDraft, sector: MissionSector) =>
  showsMissionBroad(d) && (d.mission_sector_broad_type ?? []).includes(sector);

export const showsHazardTypes = (d: ResourceDraft) => d.hzrd_rlvnce === 'select_own';
export const showsDrmPhase = (d: ResourceDraft) => d.drm_rlvnce === 'select_own';
