import { describe, expect, it } from 'vitest';
import { iso3ForRegionCountry } from '@shared/countries';
import { emptyDraft } from '@shared/draft';
import {
  findRelated, isSharedDomain, normalizeUrl, registrableDomain, sameOrganization, type CatalogRecord,
} from '@shared/duplicates';
import { eventFromDraft, findDuplicateEvent, type EventRecord } from '@shared/events';

const gichdHub: CatalogRecord = {
  id: 1,
  name: 'Innovation Hub - GICHD',
  url: 'https://www.gichd.org/what-we-do/mine-action/innovation-hub/',
  organization: 'GICHD (Geneva International Centre for Humanitarian Demining)',
  date: '2025-06-01',
};
const catalog: CatalogRecord[] = [
  gichdHub,
  { id: 2, name: 'About the GICHD', url: 'https://www.gichd.org/about-us/', organization: 'GICHD', date: null },
  { id: 3, name: 'Flood risk dashboard', url: 'https://www.arcgis.com/apps/dashboards/0123456789abcdef0123456789abcdef', organization: 'Esri', date: null },
  { id: 4, name: 'Global Landslide Catalog', url: 'https://data.nasa.gov/landslides', organization: 'NASA', date: '2019-01-01' },
];

describe('related-resource check', () => {
  it('flags a different page in the same section of the same website (GICHD example)', () => {
    const matches = findRelated({
      url: 'https://www.gichd.org/what-we-do/mine-action/innovation-in-the-gichd/innovation-session-2026/',
      name: 'Innovation Session 2026',
      organization: 'Geneva International Centre for Humanitarian Demining',
    }, catalog);
    expect(matches.map((m) => m.record.id)).toEqual([1]);
    expect(matches[0].reasons).toEqual(expect.arrayContaining(['Same website (gichd.org)']));
  });

  it('flags the GICHD pair on the link alone, before a name is drafted', () => {
    const matches = findRelated({
      url: 'https://gichd.org/what-we-do/mine-action/innovation-in-the-gichd/innovation-session-2026',
      name: null,
    }, catalog);
    expect(matches.map((m) => m.record.id)).toEqual([1]);
  });

  it('flags the same link written differently', () => {
    const [m] = findRelated({ url: 'http://gichd.org/what-we-do/mine-action/innovation-hub?utm_source=x#top', name: 'x' }, catalog);
    expect(m).toMatchObject({ score: 100, reasons: ['Same link'] });
  });

  it('flags the same ArcGIS item behind a different app URL', () => {
    const [m] = findRelated({ url: 'https://myorg.maps.arcgis.com/apps/dashboards/0123456789abcdef0123456789abcdef', name: 'x' }, catalog);
    expect(m).toMatchObject({ record: { id: 3 }, reasons: ['Same ArcGIS item'] });
  });

  it('does not flag an unrelated page of the same organization', () => {
    expect(findRelated({ url: 'https://www.gichd.org/resources/publications/detail/mine-action-standards/', name: 'IMAS standards', organization: 'GICHD' }, catalog)
      .map((m) => m.record.id)).not.toContain(2);
  });

  it('does not treat shared hosting sites as the same website', () => {
    expect(findRelated({ url: 'https://www.arcgis.com/apps/dashboards/fedcba9876543210fedcba9876543210', name: 'Drought monitor' }, catalog))
      .toEqual([]);
  });

  it('flags a very similar name on another website', () => {
    const [m] = findRelated({ url: 'https://example.org/glc', name: 'NASA Global Landslide Catalog', organization: 'NASA' }, catalog);
    expect(m.record.id).toBe(4);
  });
});

describe('URL and organization helpers', () => {
  it('normalizes scheme, www, trailing slashes, tracking parameters and index pages', () => {
    expect(normalizeUrl('HTTPS://www.Example.org/a/b/index.html?utm_campaign=x&b=2&a=1#section'))
      .toBe('example.org/a/b?a=1&b=2');
    expect(normalizeUrl('https://example.org/app/#/view/1/')).toBe('example.org/app#/view/1');
    expect(normalizeUrl('not a url')).toBeNull();
  });

  it('finds the registrable domain, including two-part country suffixes', () => {
    expect(registrableDomain('https://news.bbc.co.uk/x')).toBe('bbc.co.uk');
    expect(registrableDomain('https://www.gichd.org/x')).toBe('gichd.org');
    expect(isSharedDomain(registrableDomain('https://storymaps.arcgis.com/stories/abc'))).toBe(true);
  });

  it('matches organizations by acronym or full name', () => {
    expect(sameOrganization('GICHD', 'Geneva International Centre for Humanitarian Demining (GICHD)')).toBe(true);
    expect(sameOrganization('GICHD', 'Geneva International Centre for Humanitarian Demining')).toBe(true);
    expect(sameOrganization('NASA', 'GICHD')).toBe(false);
  });
});

describe('disaster events without a GLIDE number', () => {
  const registered: EventRecord[] = [
    { id: 'b', glide_number: 'EQ-2023-000015-TUR', hzrd_type: 'earthquake', event_name: 'Türkiye earthquake', event_start_date: '2023-02-06', event_desc: null, country_iso3: 'TUR', created_on: '2024-02-01' },
    { id: 'a', glide_number: null, hzrd_type: 'cyclone', event_name: 'Cyclone Freddy', event_start_date: '2023-02-21', event_desc: null, country_iso3: 'MOZ', created_on: '2024-01-01' },
  ];
  const ev = (e: Partial<EventRecord>) => ({ glide_number: null, event_name: null, hzrd_type: null, event_start_date: null, ...e });

  it('blocks a GLIDE number that is already registered', () => {
    expect(findDuplicateEvent(ev({ glide_number: 'eq-2023-000015-tur', event_name: 'Other name' }), registered))
      .toMatchObject({ reason: 'glide', event: { id: 'b' } });
  });

  it('matches a GLIDE-less event by name, hazard and compatible start date', () => {
    expect(findDuplicateEvent(ev({ event_name: '  cyclone FREDDY ', hzrd_type: 'cyclone' }), registered))
      .toMatchObject({ reason: 'name', event: { id: 'a' } });
    expect(findDuplicateEvent(ev({ event_name: 'Cyclone Freddy', hzrd_type: 'cyclone', event_start_date: '2023-02-21' }), registered))
      .not.toBeNull();
    expect(findDuplicateEvent(ev({ event_name: 'Cyclone Freddy', hzrd_type: 'cyclone', event_start_date: '2023-03-11' }), registered)).toBeNull();
    expect(findDuplicateEvent(ev({ event_name: 'Cyclone Freddy', hzrd_type: 'flood' }), registered)).toBeNull();
  });

  it('never merges a new GLIDE number into another event by name', () => {
    expect(findDuplicateEvent(ev({ glide_number: 'TC-2023-000020-MOZ', event_name: 'Cyclone Freddy', hzrd_type: 'cyclone' }), registered))
      .toBeNull();
  });

  it('builds a new event from the draft with or without a GLIDE number', () => {
    const base = { ...emptyDraft(), drp_YN: 'yes', event_name: ' Cyclone Freddy ', event_hzrd_type: 'cyclone' } as const;
    expect(eventFromDraft({ ...base, region_country: 'Mozambique' }))
      .toMatchObject({ id: null, glide_number: null, event_name: 'Cyclone Freddy', country_iso3: 'MOZ' });
    expect(eventFromDraft({ ...base, glide_number: 'tc-2023-000020-moz' }))
      .toMatchObject({ glide_number: 'TC-2023-000020-MOZ', country_iso3: 'MOZ' });
    expect(eventFromDraft({ ...base, glide_number: 'EVT-2023-0001' })).toBeNull();
  });

  it('finds the ISO3 code of a country value, not of a region', () => {
    expect(iso3ForRegionCountry('Mozambique')).toBe('MOZ');
    expect(iso3ForRegionCountry('Global or relevant to several regions')).toBeNull();
    expect(iso3ForRegionCountry(null)).toBeNull();
  });
});