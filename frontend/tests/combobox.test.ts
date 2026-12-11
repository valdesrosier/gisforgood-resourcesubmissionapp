import { describe, expect, it } from 'vitest';
import { REGION_COUNTRY } from '@shared/countries';
import { eventFromAttributes, type EventRecord } from '@shared/events';
import { eventOption, filterOptions, type ComboOption } from '../src/components/comboFilter';

const regions: ComboOption[] = REGION_COUNTRY.map((r) => ({ value: r.name, label: r.name }));

describe('combobox filtering', () => {
  it('lists every option when nothing is typed, even with a value selected', () => {
    expect(filterOptions(regions, '')).toHaveLength(regions.length);
    expect(filterOptions(regions, null)).toHaveLength(regions.length);
  });

  it('puts label prefix matches first, then other matches in list order', () => {
    const names = filterOptions(regions, 'af').map((o) => o.value);
    expect(names[0]).toBe('Afghanistan');
    expect(names).toContain('Relevant to several countries in Africa');
    expect(names.indexOf('Afghanistan')).toBeLessThan(names.indexOf('Relevant to several countries in Africa'));
  });

  it('ignores case and accents and needs every typed word', () => {
    expect(filterOptions([{ value: 'x', label: 'Türkiye' }], 'TURK')).toHaveLength(1);
    expect(filterOptions(regions, 'several asia').map((o) => o.value)).toEqual(['Relevant to several countries in Asia']);
    expect(filterOptions(regions, 'zzzz')).toEqual([]);
  });
});

describe('GLIDE picker options', () => {
  const ev: EventRecord = {
    glide_number: 'EQ-2023-000015-TUR', hzrd_type: 'earthquake', event_name: 'Kahramanmaras earthquake',
    event_start_date: '2023-02-06', event_desc: null, country_iso3: 'TUR',
  };

  it('is searchable by GLIDE number, disaster name and hazard', () => {
    const options = [eventOption(ev), eventOption({ ...ev, glide_number: 'FL-2024-000100-PAK', hzrd_type: 'flood', event_name: 'Sindh floods' })];
    expect(filterOptions(options, 'eq-2023').map((o) => o.value)).toEqual(['EQ-2023-000015-TUR']);
    expect(filterOptions(options, 'sindh').map((o) => o.value)).toEqual(['FL-2024-000100-PAK']);
    expect(filterOptions(options, 'earthquake').map((o) => o.value)).toEqual(['EQ-2023-000015-TUR']);
    expect(eventOption(ev).detail).toContain('2023-02-06');
  });

  it('falls back to the GLIDE number when the event has no name', () => {
    expect(eventOption({ ...ev, event_name: null }).label).toBe('EQ-2023-000015-TUR');
  });

  it('maps Events table attributes, including editor tracking, and skips rows without a GLIDE number', () => {
    const rec = eventFromAttributes({
      glide_number: ' eq-2023-000015-tur ', hzrd_type: 'earthquake', event_name: 'Quake', event_desc: '  ',
      event_start_date: Date.UTC(2023, 1, 6), country_iso3: 'TUR', Creator: 'someone', CreationDate: Date.UTC(2024, 0, 2),
    });
    expect(rec).toMatchObject({
      glide_number: 'EQ-2023-000015-TUR', event_desc: null, event_start_date: '2023-02-06',
      created_by: 'someone', created_on: '2024-01-02',
    });
    expect(eventFromAttributes({ glide_number: null })).toBeNull();
  });
});
