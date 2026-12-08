import { encodeMulti } from './encode';
import { valuesIfSelectOwn, valuesUnlessGeneric } from './gates';
import { centroidFor, canonicalRegionCountry, type Point } from './countries';
import { dateToEpochMs } from './dates';
import { MISSION_SECTOR_BROAD, MISSION_SECTOR_SUBSETS, USE_CASE_BROAD, USE_CASE_SUBSETS } from './codes';
import { isDrp, showsMissionSubset, showsRegionCountry, showsUseCaseSubset } from './conditionals';
import { HUB_FIELDS, type ResourceDraft } from './draft';
import { normalizeGlide } from './glide';

export interface FeatureForWrite {
  attributes: Record<string, unknown>;
  geometry: Point & { spatialReference: { wkid: 4326 } };
}

const text = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

/**
 * Assemble the applyEdits payload from a reviewed draft (schema v6):
 * - multi-selects -> comma-joined codes, null when empty
 * - fields that are not relevant (XLSForm `relevant`) -> null
 * - generic = blank: subsets written only for specific resources (ADR-0004)
 * - DRP: denormalized event fields; drpHub_visibility forced to yes (ADR-0005)
 * - optional priority / hub flags -> null unless set
 * - dates -> epoch ms at UTC midnight
 * - geometry = region_country representative point (ADR-0002)
 */
export function buildFeature(d: ResourceDraft): FeatureForWrite {
  const drp = isDrp(d);
  const region = showsRegionCountry(d) ? canonicalRegionCountry(d.region_country) ?? text(d.region_country) : null;

  const attributes: Record<string, unknown> = {
    resource_type: d.resource_type,
    resource_name: text(d.resource_name),
    resource_url: text(d.resource_url),
    drp_YN: d.drp_YN,
    glide_number: drp ? normalizeGlide(d.glide_number) || null : null,
    event_hzrd_type: drp ? d.event_hzrd_type : null,
    event_name: drp ? text(d.event_name) : null,
    event_start_date: drp ? dateToEpochMs(d.event_start_date) : null,
    event_desc: drp ? text(d.event_desc) : null,
    short_desc_2000: text(d.short_desc_2000),
    resource_format: encodeMulti(d.resource_format),
    keywords: text(d.keywords),
    region_country: region,
    organization: text(d.organization),
    publication_yr: dateToEpochMs(d.publication_yr),
    public_YN: d.public_YN,

    data_type: encodeMulti(d.data_type),

    use_case_generic: d.use_case_generic,
    use_case_broad: valuesUnlessGeneric(d.use_case_generic, d.use_case_broad),
    mission_sector_generic: d.mission_sector_generic,
    mission_sector_broad_type: valuesUnlessGeneric(d.mission_sector_generic, d.mission_sector_broad_type),

    hzrd_rlvnce: d.hzrd_rlvnce,
    hzrd_type: valuesIfSelectOwn(d.hzrd_rlvnce, d.hzrd_type),
    drm_rlvnce: d.drm_rlvnce,
    drm_phase: valuesIfSelectOwn(d.drm_rlvnce, d.drm_phase),

    sdg: encodeMulti(d.sdg),
    info_mgmnt_phase: encodeMulti(d.info_mgmnt_phase),
    sptl_analytics_broad_type: encodeMulti(d.sptl_analytics_broad_type),
    capabilities: encodeMulti(d.capabilities),

    priority: d.priority,
    status: 'active',
  };

  for (const cluster of USE_CASE_BROAD) {
    const { field } = USE_CASE_SUBSETS[cluster];
    attributes[field] = showsUseCaseSubset(d, cluster) ? encodeMulti(d[field]) : null;
  }
  for (const sector of MISSION_SECTOR_BROAD) {
    const { field } = MISSION_SECTOR_SUBSETS[sector];
    attributes[field] = showsMissionSubset(d, sector) ? encodeMulti(d[field]) : null;
  }
  for (const hub of HUB_FIELDS) attributes[hub] = d[hub] ?? null;
  if (drp) attributes.drpHub_visibility = 'yes';

  const c = centroidFor(region);
  return {
    attributes,
    geometry: { x: c.x, y: c.y, spatialReference: { wkid: 4326 } },
  };
}
