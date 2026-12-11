import { describe, expect, it } from 'vitest';
import { emptyDraft, type ResourceDraft } from '@shared/draft';
import {
  FEEDBACK_FIELDS, FEEDBACK_LENGTHS, describeChange, describeDiff, diffDrafts, feedbackAttributes, feedbackFromAttributes,
  feedbackGuidance, fieldLabel, rankFeedback, sanitizeFeedback, valueLabel, type FeedbackExample,
} from '@shared/feedback';

const ai: ResourceDraft = {
  ...emptyDraft(),
  resource_url: 'https://www.gichd.org/what-we-do/mine-action/innovation-hub/',
  resource_name: 'Innovation Hub',
  organization: 'GICHD',
  resource_format: ['web_app', 'dashboard'],
  hzrd_rlvnce: 'select_own',
  hzrd_type: ['earthquake'],
};

const example = (o: Partial<FeedbackExample>): FeedbackExample => ({
  domain: null, itemType: null, explanation: 'Only the hazard was wrong.', changes: {}, date: '2025-01-01', ...o,
});

describe('diffDrafts', () => {
  it('reports only the AI-drafted fields the submitter changed, ignoring code order', () => {
    const final = { ...ai, resource_format: ['dashboard', 'web_app'], hzrd_type: ['flood'], resource_name: 'Innovation Hub ' };
    expect(diffDrafts(ai, final)).toEqual({ hzrd_type: { ai: ['earthquake'], final: ['flood'] } });
  });

  it('compares written values, so subsets hidden by a gate count as cleared', () => {
    const final = { ...ai, hzrd_rlvnce: 'all' as const };
    expect(diffDrafts(ai, final)).toEqual({
      hzrd_rlvnce: { ai: 'select_own', final: 'all' },
      hzrd_type: { ai: ['earthquake'], final: null },
    });
  });
});

describe('describeDiff', () => {
  it('uses field and value labels and plain words', () => {
    const final: ResourceDraft = {
      ...ai,
      resource_type: 'inspiration',
      hzrd_rlvnce: 'none',
      sdg: ['sdg_1'],
      region_country: 'Kenya',
      short_desc_2000: 'A new description.',
      keywords: 'mines, innovation',
    };
    const base: ResourceDraft = {
      ...ai, resource_type: 'inspiration', sdg: ['sdg_13'], region_country: 'Relevant to several countries in Africa', short_desc_2000: 'Old.', keywords: 'Mines',
    };
    expect(describeDiff(diffDrafts(base, final))).toEqual([
      'Description: edited',
      'Keywords: added innovation',
      'Region: Relevant to several countries in Africa → Kenya',
      'Hazard relevance: Specific → Not relevant',
      'Hazards: changed from Earthquake to None',
      'SDGs: changed from SDG 13 Climate Action to SDG 1 No Poverty',
    ]);
  });

  it('lists added and removed values when several change, and set/cleared for single values', () => {
    expect(describeChange('sdg', { ai: ['sdg_13', 'sdg_2'], final: ['sdg_1', 'sdg_2'] }))
      .toBe('SDGs: added SDG 1 No Poverty; removed SDG 13 Climate Action');
    expect(describeChange('resource_format', { ai: null, final: ['dashboard'] })).toBe('Format: added Dashboard');
    expect(describeChange('resource_type', { ai: null, final: 'learning' }))
      .toBe('Resource type: set to Knowledge transfer or training material');
    expect(describeChange('organization', { ai: 'GICHD', final: null })).toBe('Organization: cleared (was GICHD)');
    expect(describeChange('publication_yr', { ai: '2021-01-01', final: '2023-05-01' }))
      .toBe('Publication date: 2021-01-01 → 2023-05-01');
  });

  it('has a short label and a valid choice list for every AI-drafted field', () => {
    for (const f of FEEDBACK_FIELDS) expect(fieldLabel(f), f).not.toBe(f);
    expect(valueLabel('capabilities', 'mapping')).not.toBe('mapping');
    expect(valueLabel('hzrd_type', 'flood')).toBe('Flood');
  });
});

describe('feedbackAttributes', () => {
  it('builds a row without usernames and keeps diff_json within the field length', () => {
    const long = 'x'.repeat(12000);
    const row = feedbackAttributes({
      aiDraft: { ...ai, short_desc_2000: long },
      finalDraft: { ...ai, short_desc_2000: `${long}y`, hzrd_type: ['flood'] },
      explanation: '  Only the hazard was wrong.  ',
      url: null, itemType: 'Dashboard', globalId: '{ABC-123}', objectId: 7,
    });
    expect(row.resource_domain).toBe('gichd.org');
    expect(row.resource_globalid).toBe('abc-123');
    expect(row.changed_fields).toBe('short_desc_2000,hzrd_type');
    expect(row.explanation).toBe('Only the hazard was wrong.');
    expect((row.diff_json as string).length).toBeLessThanOrEqual(FEEDBACK_LENGTHS.diff_json);
    expect(JSON.parse(row.diff_json as string).hzrd_type).toEqual({ ai: ['earthquake'], final: ['flood'] });
    expect(Object.keys(row)).not.toContain('Creator');
  });
});

describe('read path', () => {
  it('rebuilds examples from whitelisted fields and masks emails', () => {
    const [e] = sanitizeFeedback([{
      domain: 'GICHD.org', itemType: 'Dashboard', date: '2025-02-03', Creator: 'someone_org', username: 'x',
      explanation: 'Wrong hazard, ask jane.doe@example.org',
      changes: { hzrd_type: { ai: ['earthquake'], final: ['flood'], who: 'x' }, Creator: { ai: 'a', final: 'b' } },
    }]);
    expect(e).toEqual({
      domain: 'gichd.org', itemType: 'Dashboard', date: '2025-02-03',
      explanation: 'Wrong hazard, ask [email]',
      changes: { hzrd_type: { ai: ['earthquake'], final: ['flood'] } },
    });
    expect(sanitizeFeedback('nope')).toEqual([]);
    expect(sanitizeFeedback([{ explanation: '' }])).toEqual([]);
  });

  it('parses a table row and drops rows with unreadable JSON changes', () => {
    const e = feedbackFromAttributes({
      resource_domain: 'gichd.org', item_type: null, explanation: 'Only the hazard.', diff_json: '{bad',
      CreationDate: Date.UTC(2025, 4, 6),
    });
    expect(e).toMatchObject({ domain: 'gichd.org', changes: {}, date: '2025-05-06' });
  });

  it('ranks same website, then same item type, then recency, with few unrelated examples', () => {
    const all = [
      example({ explanation: 'old other', date: '2024-01-01' }),
      example({ explanation: 'new other', date: '2025-06-01' }),
      example({ explanation: 'newer other', date: '2025-07-01' }),
      example({ explanation: 'type', itemType: 'Dashboard', date: '2023-01-01' }),
      example({ explanation: 'domain', domain: 'gichd.org', date: '2022-01-01' }),
    ];
    const ranked = rankFeedback(all, { domain: 'gichd.org', itemType: 'dashboard' }, 4);
    expect(ranked.map((e) => e.explanation)).toEqual(['domain', 'type', 'newer other', 'new other']);
    expect(rankFeedback(all, { domain: 'gichd.org', itemType: null }, 4, 0).map((e) => e.explanation)).toEqual(['domain']);
  });

  it('builds a bounded guidance block that carries the submitter note', () => {
    const e = example({
      domain: 'gichd.org', explanation: 'Only the hazard was wrong.',
      changes: { hzrd_type: { ai: ['earthquake'], final: ['flood'] } },
    });
    const block = feedbackGuidance([e], { domain: 'gichd.org', itemType: null })!;
    expect(block).toContain('same website (gichd.org)');
    expect(block).toContain('Submitter\'s note: "Only the hazard was wrong."');
    expect(block).toContain('added flood; removed earthquake');
    expect(feedbackGuidance([], { domain: null, itemType: null })).toBeNull();
    const many = Array.from({ length: 20 }, () => ({ ...e, explanation: 'z'.repeat(600) }));
    expect(feedbackGuidance(many, { domain: null, itemType: null }, 2000)!.length).toBeLessThanOrEqual(2100);
  });
});
