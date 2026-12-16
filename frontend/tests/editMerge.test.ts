import { describe, expect, it } from 'vitest';
import { emptyDraft, type ResourceDraft } from '@shared/draft';
import {
  buildUpdate, draftFromAttributes, droppedTags, editableFromAttributes, heldGates, mergeEdit,
  rebaseAfterConflict, withLockedTags,
} from '@shared/editMerge';

const draft = (patch: Partial<ResourceDraft>): ResourceDraft => ({ ...emptyDraft(), ...patch });

const record = draft({
  resource_type: 'inspiration',
  resource_name: 'Flood dashboard',
  resource_url: 'https://example.org/flood',
  drp_YN: 'no',
  short_desc_2000: 'A dashboard.',
  resource_format: ['dashboard'],
  keywords: 'flood, Rainfall',
  region_country: 'Lebanon',
  organization: 'Esri',
  publication_yr: '2024-01-01',
  data_type: ['imagery'],
  use_case_generic: 'no',
  use_case_broad: ['monitor'],
  use_case_monitor: ['m1'],
  mission_sector_generic: 'yes',
  hzrd_rlvnce: 'select_own',
  hzrd_type: ['flood'],
  drm_rlvnce: 'all',
  sdg: ['sdg_13'],
  capabilities: ['dashboards'],
  npoHub_visibility: 'yes',
});

describe('decoding a stored record', () => {
  it('turns comma strings into codes, epoch ms into dates and blanks into null', () => {
    const d = draftFromAttributes({
      resource_name: ' Name ', sdg: 'sdg_3,sdg_16', capabilities: '', publication_yr: Date.UTC(2023, 0, 1),
      keywords: 'a, b', priority: null,
    });
    expect(d.resource_name).toBe('Name');
    expect(d.sdg).toEqual(['sdg_3', 'sdg_16']);
    expect(d.capabilities).toBeNull();
    expect(d.publication_yr).toBe('2023-01-01');
    expect(d.keywords).toBe('a, b');
    expect(d.priority).toBeNull();
  });

  it('keeps the object ID, GlobalID and EditDate', () => {
    const r = editableFromAttributes({ objectid: 7, globalid: '{G}', EditDate: 123, resource_name: 'x' });
    expect(r).toMatchObject({ objectId: 7, globalId: '{G}', editDate: 123 });
    expect(r.draft.resource_name).toBe('x');
  });
});

describe('locked tags while editing', () => {
  it('puts back any existing tag the form dropped, and keeps additions', () => {
    const d = withLockedTags(record, { ...record, sdg: ['sdg_1'], hzrd_type: [], keywords: 'drought' });
    expect(d.sdg).toEqual(['sdg_1', 'sdg_13']);
    expect(d.hzrd_type).toEqual(['flood']);
    expect(d.keywords).toBe('flood, Rainfall, drought');
  });

  it('treats keywords case-insensitively', () => {
    expect(withLockedTags(record, { ...record, keywords: 'FLOOD, rainfall, heat' }).keywords).toBe('FLOOD, rainfall, heat');
  });

  it('holds gates at their specific state while tags sit behind them', () => {
    const d = withLockedTags(record, { ...record, use_case_generic: 'yes', hzrd_rlvnce: 'all' });
    expect(d.use_case_generic).toBe('no');
    expect(d.hzrd_rlvnce).toBe('select_own');
    expect([...heldGates(record)].sort()).toEqual(['hzrd_rlvnce', 'use_case_generic']);
  });

  it('lets a generic gate open and adds the parent cluster of a new subset value', () => {
    const d = withLockedTags(record, { ...record, mission_sector_generic: 'no', mission_sector_health: ['h1'] });
    expect(d.mission_sector_generic).toBe('no');
    expect(d.mission_sector_broad_type).toEqual(['health']);
  });
});

describe('merging an edit with the live record', () => {
  it('never drops a live tag, even one the contributor removed', () => {
    const edited = { ...record, sdg: [], capabilities: ['storytelling'] };
    const { merged, conflicts } = mergeEdit(record, edited, record);
    expect(conflicts).toEqual([]);
    expect(merged.sdg).toEqual(['sdg_13']);
    expect(merged.capabilities).toEqual(['dashboards', 'storytelling']);
  });

  it('keeps tags someone else added meanwhile, plus the contributor additions', () => {
    const live = { ...record, sdg: ['sdg_13', 'sdg_11'], keywords: 'flood, Rainfall, coast' };
    const edited = { ...record, sdg: ['sdg_13', 'sdg_6'], keywords: 'flood, Rainfall, river, COAST' };
    const m = mergeEdit(record, edited, live);
    expect(m.merged.sdg).toEqual(['sdg_13', 'sdg_11', 'sdg_6']);
    expect(m.merged.keywords).toBe('flood, Rainfall, coast, river');
    expect(m.changedElsewhere).toBe(true);
  });

  it('applies single-field changes and keeps fields the contributor left alone', () => {
    const live = { ...record, organization: 'UN OCHA' };
    const edited = { ...record, resource_name: 'Flood dashboard v2', publication_yr: '2025-03-01' };
    const m = mergeEdit(record, edited, live);
    expect(m.conflicts).toEqual([]);
    expect(m.merged.resource_name).toBe('Flood dashboard v2');
    expect(m.merged.publication_yr).toBe('2025-03-01');
    expect(m.merged.organization).toBe('UN OCHA');
  });

  it('reports a conflict when both sides changed the same field differently', () => {
    const live = { ...record, resource_name: 'Their name' };
    const edited = { ...record, resource_name: 'My name' };
    const m = mergeEdit(record, edited, live);
    expect(m.conflicts).toEqual([{ field: 'resource_name', label: expect.any(String), yours: 'My name', theirs: 'Their name' }]);
    expect(rebaseAfterConflict(m).resource_name).toBe('My name');
  });

  it('does not count the same change on both sides, or blank vs empty, as a conflict', () => {
    const live = { ...record, resource_name: 'Same', priority: null };
    const edited = { ...record, resource_name: ' Same ', priority: '' as unknown as null };
    expect(mergeEdit(record, edited, live).conflicts).toEqual([]);
  });

  it('allows hubs to be removed as well as added', () => {
    const edited = { ...record, npoHub_visibility: null, humHub_visibility: 'yes' as const };
    const { merged } = mergeEdit(record, edited, record);
    expect(merged.npoHub_visibility).toBeNull();
    expect(merged.humHub_visibility).toBe('yes');
  });

  it('leaves the stored keywords string untouched, appending only new keywords', () => {
    const stored = { ...record, keywords: 'flood,Rainfall ,' };
    const shown = withLockedTags(stored, stored);
    const untouched = mergeEdit(stored, shown, stored).merged;
    expect(untouched.keywords).toBe('flood,Rainfall ,');
    expect(buildUpdate(stored, untouched, 1)).toBeNull();
    const added = mergeEdit(stored, { ...shown, keywords: 'flood, Rainfall, river' }, stored).merged;
    expect(added.keywords).toBe('flood,Rainfall, river');
  });
});

describe('the update written to the catalog', () => {
  it('holds only the changed attributes, and never status or the thumbnail URL', () => {
    const merged = { ...record, resource_name: 'New name', sdg: ['sdg_13', 'sdg_1'] };
    const u = buildUpdate(record, merged, 42)!;
    expect(u.attributes).toEqual({ objectid: 42, resource_name: 'New name', sdg: 'sdg_13,sdg_1' });
    expect(u.geometry).toBeUndefined();
  });

  it('moves the point only when the region changes', () => {
    const u = buildUpdate(record, { ...record, region_country: 'Kenya' }, 1)!;
    expect(u.attributes.region_country).toBe('Kenya');
    expect(u.geometry).toMatchObject({ spatialReference: { wkid: 4326 } });
  });

  it('returns null when nothing changes', () => {
    expect(buildUpdate(record, { ...record }, 1)).toBeNull();
  });

  it('refuses to write anything that would remove an existing tag', () => {
    expect(() => buildUpdate(record, { ...record, sdg: null }, 1)).toThrow(/sdg:sdg_13/);
    expect(() => buildUpdate(record, { ...record, keywords: 'flood' }, 1)).toThrow(/keywords:Rainfall/);
    // A generic gate would blank the stored values when written.
    expect(() => buildUpdate(record, { ...record, hzrd_rlvnce: 'all' }, 1)).toThrow(/hzrd_type:flood/);
    expect(droppedTags(record, record)).toEqual([]);
  });

  it('writes the specific gate for older records that have values but no gate', () => {
    const live = { ...record, drm_rlvnce: null, drm_phase: ['response'] };
    const { merged } = mergeEdit(live, live, live);
    const u = buildUpdate(live, merged, 1)!;
    expect(u.attributes).toMatchObject({ drm_rlvnce: 'select_own', drm_phase: 'response' });
  });
});
