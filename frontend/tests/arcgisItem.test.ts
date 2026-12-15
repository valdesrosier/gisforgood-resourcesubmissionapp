import { describe, expect, it } from 'vitest';
import {
  buildItemContext, fitBundle, formatForItemType, gatherArcgisItem, hubLookupHost, isArcgisOnlineRef,
  isPublicSharingItemUrl, resolveArcgisRef, sanitizeBundle, summarizeItemData, thumbnailUrlFor, type ArcgisBundle,
} from '@shared/arcgisItem';

const ID = '0123456789abcdef0123456789abcdef';
const ID2 = 'fedcba9876543210fedcba9876543210';
const WWW = 'https://www.arcgis.com/sharing/rest';
const ORG = 'https://myorg.maps.arcgis.com/sharing/rest';

describe('resolveArcgisRef', () => {
  it.each([
    [`https://www.arcgis.com/apps/dashboards/${ID}`, WWW],
    [`https://myorg.maps.arcgis.com/apps/dashboards/${ID}`, ORG],
    [`https://www.arcgis.com/apps/opsdashboard/index.html#/${ID}`, WWW],
    [`https://experience.arcgis.com/experience/${ID}/page/Home/`, WWW],
    [`https://myorg.maps.arcgis.com/apps/experiencebuilder/experience/?id=${ID}`, ORG],
    [`https://storymaps.arcgis.com/stories/${ID}`, WWW],
    [`https://storymaps.arcgis.com/collections/${ID}?item=3`, WWW],
    [`https://myorg.maps.arcgis.com/apps/instant/sidebar/index.html?appid=${ID}`, ORG],
    [`https://myorg.maps.arcgis.com/apps/webappviewer/index.html?id=${ID}`, ORG],
    [`https://www.arcgis.com/apps/mapviewer/index.html?webmap=${ID}`, WWW],
    [`https://myorg.maps.arcgis.com/apps/View/index.html?appid=${ID.toUpperCase()}`, ORG],
    [`https://www.arcgis.com/home/item.html?id=${ID}#overview`, WWW],
    [`https://myorg.maps.arcgis.com/home/webmap/viewer.html?webmap=${ID}`, ORG],
    [`https://hub.arcgis.com/datasets/${ID}_0/explore`, WWW],
    [`https://data-myorg.opendata.arcgis.com/maps/${ID}`, WWW],
    [`https://opendata.example.gov/datasets/${ID}_3/about`, WWW],
  ])('%s', (url, sharingUrl) => {
    expect(resolveArcgisRef(url)).toEqual({ sharingUrl, itemId: ID });
  });

  it('returns null for non-ArcGIS pages and ArcGIS pages without an item', () => {
    expect(resolveArcgisRef(`https://example.org/report/${ID}`)).toBeNull();
    expect(resolveArcgisRef('https://www.arcgis.com/apps/dashboards/not-an-id')).toBeNull();
    expect(resolveArcgisRef('https://storymaps.arcgis.com/')).toBeNull();
    expect(resolveArcgisRef('notaurl')).toBeNull();
  });

  it.each([
    [`https://geoportal.un.org/arcgis/apps/storymaps/stories/${ID}`, 'https://geoportal.un.org/arcgis/sharing/rest'],
    [`https://gis.example.org/portal/home/item.html?id=${ID}`, 'https://gis.example.org/portal/sharing/rest'],
    [`https://gis.example.org/portal/apps/dashboards/${ID}`, 'https://gis.example.org/portal/sharing/rest'],
    [`https://gis.example.org/portal/apps/experiencebuilder/experience/?id=${ID}`, 'https://gis.example.org/portal/sharing/rest'],
    [`https://gis.example.org/portal/sharing/rest/content/items/${ID}?f=json`, 'https://gis.example.org/portal/sharing/rest'],
    [`https://GIS.example.org/apps/webappviewer/index.html?id=${ID}`, 'https://gis.example.org/sharing/rest'],
  ])('Enterprise portal: %s', (url, sharingUrl) => {
    expect(resolveArcgisRef(url)).toEqual({ sharingUrl, itemId: ID });
  });

  it('keeps Hub custom-domain content on ArcGIS Online and needs https for Enterprise', () => {
    expect(resolveArcgisRef(`https://prep.example.org/apps/${ID}/explore`)).toEqual({ sharingUrl: WWW, itemId: ID });
    expect(resolveArcgisRef(`http://gis.example.org/portal/apps/dashboards/${ID}`)).toBeNull();
  });

  it('sends the user token to ArcGIS Online only; Enterprise items are read anonymously', () => {
    expect(isArcgisOnlineRef({ sharingUrl: WWW, itemId: ID })).toBe(true);
    expect(isArcgisOnlineRef({ sharingUrl: ORG, itemId: ID })).toBe(true);
    expect(isArcgisOnlineRef({ sharingUrl: 'https://geoportal.un.org/arcgis/sharing/rest', itemId: ID })).toBe(false);
    const base = `https://geoportal.un.org/arcgis/sharing/rest/content/items/${ID}`;
    expect(isPublicSharingItemUrl(base)).toBe(true);
    expect(isPublicSharingItemUrl(`${base}/data?f=json`)).toBe(true);
    expect(isPublicSharingItemUrl(`${base}/info/thumbnail/thumbnail.jpeg?w=800`)).toBe(true);
    expect(isPublicSharingItemUrl(`http://geoportal.un.org/arcgis/sharing/rest/content/items/${ID}`)).toBe(false);
    expect(isPublicSharingItemUrl(`https://gis.example.org/portal/sharing/rest/portals/self`)).toBe(false);
    expect(isPublicSharingItemUrl(`https://user:pw@gis.example.org/sharing/rest/content/items/${ID}`)).toBe(false);
  });

  it('sends only Hub-like hosts to the Hub domain lookup', () => {
    expect(hubLookupHost('https://prep.example.org/pages/about')).toBe('prep.example.org');
    expect(hubLookupHost('https://myorg.hub.arcgis.com/')).toBe('myorg.hub.arcgis.com');
    expect(hubLookupHost('https://www.arcgis.com/home/')).toBeNull();
    expect(hubLookupHost('https://storymaps.arcgis.com/')).toBeNull();
    expect(hubLookupHost('https://10.0.0.1/')).toBeNull();
  });
});

describe('summarizeItemData', () => {
  it('keeps display text, drops markup, default names and template/basemap noise, and collects refs', () => {
    const data = {
      source: ID2,
      baseMap: { title: 'Topographic' },
      desktopView: {
        widgets: [
          { type: 'mapWidget', itemId: ID2, caption: 'Map 1' },
          { type: 'richTextWidget', text: '<p>Active <b>wildfire</b> incidents&nbsp;in Nevada</p>' },
          { type: 'indicatorWidget', caption: '<span>Acres burned</span>', datasets: [{ dataSource: { itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } }] },
          { type: 'listWidget', caption: 'Acres burned', text: '{IncidentName}' },
        ],
      },
      self: { url: `https://www.arcgis.com/apps/dashboards/${ID}` },
    };
    const { appText, refIds } = summarizeItemData(data, ID);
    expect(appText).toEqual(['Active wildfire incidents in Nevada', 'Acres burned']);
    expect(refIds).toEqual([ID2, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']);
  });
});

describe('gatherArcgisItem', () => {
  const ref = { sharingUrl: WWW, itemId: ID };

  it('reads the item, its app text and the web maps and layers it uses', async () => {
    const responses: Record<string, unknown> = {
      [`${WWW}/content/items/${ID}?f=json`]: {
        id: ID, type: 'Dashboard', title: 'Flood dashboard', description: '<p>Tracks <i>river</i> floods</p>',
        tags: ['flood'], access: 'public', modified: Date.UTC(2024, 4, 2), thumbnail: 'thumbnail/t.png',
      },
      [`${WWW}/content/items/${ID}/data?f=json`]: { widgets: [{ type: 'mapWidget', itemId: ID2, caption: 'River gauges' }] },
      [`${WWW}/content/items/${ID2}?f=json`]: { id: ID2, type: 'Web Map', title: 'Gauges map', snippet: 'Stream gauges' },
      [`${WWW}/content/items/${ID2}/data?f=json`]: { operationalLayers: [{ title: 'USGS stream gauges' }, { title: 'Flood warnings' }] },
    };
    const requested: string[] = [];
    const result = await gatherArcgisItem(ref, async (u) => {
      requested.push(u);
      return responses[u] ?? { error: { code: 400 } };
    });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.bundle.description).toBe('Tracks river floods');
    expect(result.bundle.appText).toEqual(['River gauges']);
    expect(result.bundle.related).toEqual([
      { id: ID2, title: 'Gauges map', type: 'Web Map', snippet: 'Stream gauges', tags: [], layerTitles: ['USGS stream gauges', 'Flood warnings'] },
    ]);
    expect(requested).toHaveLength(4);
    expect(thumbnailUrlFor(result.bundle)).toBe(`${WWW}/content/items/${ID}/info/thumbnail/t.png?w=800`);

    const ctx = buildItemContext(result.bundle);
    expect(ctx).toContain('Item type: Dashboard');
    expect(ctx).toContain('Format implied by item type (resource_format): dashboard');
    expect(ctx).toContain('Last modified: 2024-05-02');
    expect(ctx).toContain('- Gauges map (Web Map): Stream gauges [layers: USGS stream gauges; Flood warnings]');
  });

  it('distinguishes non-public items from unavailable ones', async () => {
    expect(await gatherArcgisItem(ref, async () => ({ error: { code: 403 } }))).toEqual({ status: 'not_public', itemId: ID });
    expect(await gatherArcgisItem(ref, async () => ({ error: { code: 498 } }))).toEqual({ status: 'not_public', itemId: ID });
    expect(await gatherArcgisItem(ref, async () => ({ error: { code: 403, messageCode: 'SB_0005' } }))).toEqual({ status: 'unavailable' });
    expect(await gatherArcgisItem(ref, async () => { throw new Error('network'); })).toEqual({ status: 'unavailable' });
  });
});

describe('item type to resource_format', () => {
  it.each([
    ['Dashboard', [], 'dashboard'],
    ['Web Experience', [], 'web_app'],
    ['Web Mapping Application', ['Story Map'], 'story'],
    ['StoryMap', [], 'story'],
    ['Web Map', [], 'web_map'],
    ['Hub Site Application', [], 'hub_site'],
    ['Feature Service', [], 'data_layer'],
    ['Survey123 Form' as string, [], 'field_form'],
    ['Code Attachment', [], null],
  ])('%s', (type, kw, expected) => {
    expect(formatForItemType(type, kw as string[])).toBe(expected);
  });
});

describe('browser-posted bundles', () => {
  const bundle = (patch: Partial<ArcgisBundle> = {}): ArcgisBundle => ({
    itemId: ID, sharingUrl: ORG, title: 'T', type: 'Dashboard', typeKeywords: [], snippet: null, description: null,
    tags: [], accessInformation: null, licenseInfo: null, owner: null, culture: null, access: 'org',
    created: null, modified: null, thumbnail: 'thumbnail/t.png', appText: [], related: [], ...patch,
  });

  it('accepts only ArcGIS Online sharing URLs and safe thumbnail paths', () => {
    expect(sanitizeBundle(bundle())?.itemId).toBe(ID);
    expect(sanitizeBundle(bundle({ sharingUrl: 'https://evil.example/sharing/rest' }))).toBeNull();
    expect(sanitizeBundle(bundle({ sharingUrl: 'http://myorg.maps.arcgis.com/sharing/rest' }))).toBeNull();
    expect(sanitizeBundle(bundle({ itemId: 'x' }))).toBeNull();
    expect(sanitizeBundle(bundle({ thumbnail: '../../evil' }))?.thumbnail).toBeNull();
  });

  it('trims oversized bundles to fit the API body limit', () => {
    const big = bundle({ appText: Array.from({ length: 400 }, (_, i) => `widget text ${i} `.repeat(30)) });
    const fitted = fitBundle(big, 20_000);
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(20_000);
    expect(fitted.appText.length).toBeGreaterThan(0);
    expect(big.appText).toHaveLength(400);
  });
});
