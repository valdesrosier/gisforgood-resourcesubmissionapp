import { describe, expect, it } from 'vitest';
import { buildFeature } from '@shared/buildFeature';
import { centroidFor, canonicalRegionCountry, REGION_GLOBAL } from '@shared/countries';
import { dateToEpochMs, normalizeDate } from '@shared/dates';
import { emptyDraft, type ResourceDraft } from '@shared/draft';
import { patchForNewEvent, patchFromEvent } from '@shared/events';
import { findGlideInText, hazardForGlidePrefix, isValidGlide, parseGlide } from '@shared/glide';
import { validateDraft } from '@shared/validate';
import { llmTarget } from '../../api/extract/llmTarget';

const draft = (patch: Partial<ResourceDraft>): ResourceDraft => ({ ...emptyDraft(), ...patch });

describe('generic = blank (ADR-0004)', () => {
  it('writes no use-case or sector values when the resource is generic', () => {
    const { attributes: a } = buildFeature(draft({
      use_case_generic: 'yes', use_case_broad: ['describe'], use_case_describe: ['map_area_profile'],
      mission_sector_generic: 'yes', mission_sector_broad_type: ['health'], mission_sector_health: ['x'],
    }));
    expect(a.use_case_generic).toBe('yes');
    expect(a.use_case_broad).toBeNull();
    expect(a.use_case_describe).toBeNull();
    expect(a.mission_sector_generic).toBe('yes');
    expect(a.mission_sector_broad_type).toBeNull();
    expect(a.mission_sector_health).toBeNull();
  });

  it('writes subsets only for selected clusters of a specific resource', () => {
    const { attributes: a } = buildFeature(draft({
      use_case_generic: 'no', use_case_broad: ['describe'],
      use_case_describe: ['a', 'b'], use_case_monitor: ['stale'],
    }));
    expect(a.use_case_broad).toBe('describe');
    expect(a.use_case_describe).toBe('a,b');
    expect(a.use_case_monitor).toBeNull();
  });

  it.each(['all', 'none'] as const)('leaves hzrd_type / drm_phase blank when the gate is %s', (gate) => {
    const { attributes: a } = buildFeature(draft({
      hzrd_rlvnce: gate, hzrd_type: ['earthquake'], drm_rlvnce: gate, drm_phase: ['respond'],
    }));
    expect(a.hzrd_rlvnce).toBe(gate);
    expect(a.hzrd_type).toBeNull();
    expect(a.drm_rlvnce).toBe(gate);
    expect(a.drm_phase).toBeNull();
  });

  it('writes hazard values for select_own', () => {
    const { attributes: a } = buildFeature(draft({ hzrd_rlvnce: 'select_own', hzrd_type: ['earthquake', 'flood'] }));
    expect(a.hzrd_type).toBe('earthquake,flood');
  });
});

describe('optional priority and hub visibility', () => {
  it('writes null when unset, and forces drpHub_visibility = yes for DRP resources', () => {
    const plain = buildFeature(draft({ drp_YN: 'no' })).attributes;
    expect(plain.priority).toBeNull();
    expect(plain.npoHub_visibility).toBeNull();
    expect(plain.drpHub_visibility).toBeNull();
    const drp = buildFeature(draft({ drp_YN: 'yes', drpHub_visibility: 'no' })).attributes;
    expect(drp.drpHub_visibility).toBe('yes');
  });

  it('drops event fields when the resource is not DRP', () => {
    const { attributes: a } = buildFeature(draft({ drp_YN: 'no', glide_number: 'EQ-2023-000015-TUR', event_name: 'x' }));
    expect(a.glide_number).toBeNull();
    expect(a.event_name).toBeNull();
  });
});

describe('region centroids (ADR-0002)', () => {
  it('places regions on a representative point and Global at the origin', () => {
    expect(centroidFor(REGION_GLOBAL)).toEqual({ x: 0, y: 0 });
    const africa = centroidFor('Relevant to several countries in Africa');
    expect(africa.x).toBeCloseTo(17.49);
    expect(africa.y).toBeCloseTo(7.45);
    expect(centroidFor('Relevant to several countries in Northern America').x).toBeLessThan(-60);
  });

  it('uses the country centroid for countries and the origin for unknown values', () => {
    const lb = centroidFor('Lebanon');
    expect(lb.x).toBeCloseTo(35.89, 1);
    expect(lb.y).toBeCloseTo(33.92, 1);
    expect(centroidFor('Atlantis')).toEqual({ x: 0, y: 0 });
  });

  it('canonicalizes the v5 region label and common aliases', () => {
    expect(canonicalRegionCountry('Relevant to several countries in North America'))
      .toBe('Relevant to several countries in Northern America');
    expect(canonicalRegionCountry('Turkey')).toBe('Turkiye');
  });

  it('writes the region geometry with the feature', () => {
    const f = buildFeature(draft({ resource_type: 'inspiration', region_country: 'Relevant to several countries in Africa' }));
    expect(f.attributes.region_country).toBe('Relevant to several countries in Africa');
    expect(f.geometry.x).toBeCloseTo(17.49);
  });
});

describe('GLIDE numbers', () => {
  it('validates the XX-YYYY-NNNNNN-ISO format', () => {
    expect(isValidGlide('EQ-2023-000015-TUR')).toBe(true);
    expect(isValidGlide(' eq-2023-000015-tur ')).toBe(true);
    for (const bad of ['EQ-2023-15-TUR', 'EQ-23-000015-TUR', 'EQ-2023-000015-TR', 'EVT-2023-0001', 'EQ2023000015TUR', '']) {
      expect(isValidGlide(bad)).toBe(false);
    }
  });

  it('parses the parts and maps the hazard prefix to an hzrd_type code', () => {
    expect(parseGlide('fl-2022-000254-pak')).toEqual({
      glide: 'FL-2022-000254-PAK', hazardPrefix: 'FL', year: 2022, sequence: '000254', iso3: 'PAK',
    });
    expect(hazardForGlidePrefix('EQ')).toBe('earthquake');
    expect(hazardForGlidePrefix('TC')).toBe('tropical_cyclone');
    expect(hazardForGlidePrefix('ZZ')).toBeNull();
  });

  it('finds a GLIDE number in page text', () => {
    expect(findGlideInText('Response to GLIDE EQ-2023-000015-TUR in Kahramanmaras')).toBe('EQ-2023-000015-TUR');
    expect(findGlideInText('no glide here')).toBeNull();
  });
});

describe('DRP event patches', () => {
  it('prefills hazard (select_own) and country for a new GLIDE number', () => {
    const p = patchForNewEvent(draft({ drp_YN: 'yes' }), 'EQ-2023-000015-TUR');
    expect(p.glide_number).toBe('EQ-2023-000015-TUR');
    expect(p.event_hzrd_type).toBe('earthquake');
    expect(p.hzrd_rlvnce).toBe('select_own');
    expect(p.hzrd_type).toEqual(['earthquake']);
    expect(p.region_country).toBe('Turkiye');
  });

  it("swaps the previous event hazard but keeps the contributor's own hazards", () => {
    const d = draft({ event_hzrd_type: 'earthquake', hzrd_rlvnce: 'select_own', hzrd_type: ['earthquake', 'landslide'] });
    const p = patchFromEvent(d, {
      id: 'abc', glide_number: 'FL-2022-000254-PAK', hzrd_type: 'flood', event_name: 'Pakistan floods',
      event_start_date: '2022-06-14', event_desc: 'Monsoon floods.', country_iso3: 'PAK',
    });
    expect(p.hzrd_type).toEqual(['flood', 'landslide']);
    expect(p.event_name).toBe('Pakistan floods');
  });

  it('requires the event name and hazard for DRP resources; GLIDE, start date and description are optional', () => {
    const fieldsOf = (d: Partial<ResourceDraft>) => validateDraft(draft(d), { hasThumbnail: true }).map((i) => i.field);
    const blank = fieldsOf({ drp_YN: 'yes' });
    expect(blank).toEqual(expect.arrayContaining(['event_name', 'event_hzrd_type']));
    expect(blank).not.toEqual(expect.arrayContaining(['glide_number']));
    expect(blank).not.toContain('event_start_date');
    expect(blank).not.toContain('event_desc');
    expect(fieldsOf({ drp_YN: 'yes', glide_number: 'EVT-2023-0001' })).toContain('glide_number');
    expect(fieldsOf({ drp_YN: 'yes', event_start_date: '2023-02-30' })).toContain('event_start_date');
    expect(fieldsOf({ drp_YN: 'no' })).not.toContain('glide_number');
  });
});

describe('publication dates', () => {
  it('uses 1 January when only the year is known', () => {
    expect(normalizeDate('2021')).toBe('2021-01-01');
    expect(normalizeDate(2019)).toBe('2019-01-01');
    expect(normalizeDate('2020-07')).toBe('2020-07-01');
    expect(normalizeDate('2020-07-15T10:00:00Z')).toBe('2020-07-15');
    expect(normalizeDate('2023-02-30')).toBeNull();
    expect(normalizeDate('n.d.')).toBeNull();
  });

  it('writes dates at UTC midnight', () => {
    expect(dateToEpochMs('2021-01-01')).toBe(Date.UTC(2021, 0, 1));
    expect(buildFeature(draft({ publication_yr: '2021-01-01' })).attributes.publication_yr).toBe(Date.UTC(2021, 0, 1));
  });
});

describe('extraction endpoint routing', () => {
  it('routes APIM and native Azure endpoints through deployment URLs, and /v1 gateways as OpenAI-compatible', () => {
    expect(llmTarget(undefined)).toBe('openai');
    expect(llmTarget('  ')).toBe('openai');
    expect(llmTarget('https://ist-apim-aoai.azure-api.net/load-balancing/gpt-5.2')).toBe('azure-deployment');
    expect(llmTarget('https://res.openai.azure.com/')).toBe('azure-deployment');
    expect(llmTarget('https://gw.example.com/openai/v1/')).toBe('openai-compatible');
    expect(llmTarget('https://gw.example.com/openai/v1/chat/completions')).toBe('openai-compatible');
  });
});
