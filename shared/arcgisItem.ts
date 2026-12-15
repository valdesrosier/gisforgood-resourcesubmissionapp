/**
 * ArcGIS-aware extraction. ArcGIS apps (Dashboards, Experience Builder, StoryMaps, Instant Apps,
 * Web AppBuilder, Map Viewer, Hub sites) are JavaScript shells whose HTML carries almost no text,
 * so the item metadata and app configuration are read from the portal's sharing REST API instead.
 *
 * Pure apart from the injected `fetchJson`: the API gathers public items anonymously, and the
 * browser gathers non-public items with the signed-in user's token and posts the compact bundle.
 */

const ITEM_ID = /^[0-9a-f]{32}$/i;
const ITEM_ID_IN_TEXT = /\b[0-9a-f]{32}\b/gi;
const WWW_SHARING = 'https://www.arcgis.com/sharing/rest';

export interface ArcgisRef {
  /** Sharing REST root to read the item from. */
  sharingUrl: string;
  itemId: string;
}

/** ArcGIS Online hosts (www, org *.maps, storymaps, experience, *.hub, *.opendata). */
export function isArcgisOnlineHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'arcgis.com' || h.endsWith('.arcgis.com');
}

/** https sharing REST URL on an ArcGIS Online host; the only URLs the gatherer may request. */
export function isAllowedArcgisApiUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && isArcgisOnlineHost(u.hostname)
      && (u.pathname.startsWith('/sharing/rest/') || (u.hostname === 'hub.arcgis.com' && u.pathname.startsWith('/utilities/domains/')));
  } catch {
    return false;
  }
}

/** Item, /data or thumbnail path under a portal's sharing API, behind an optional web adaptor (e.g. /portal). */
const SHARING_ITEM_PATH = /^(?:\/[\w.~-]+)?\/sharing\/rest\/content\/items\/[0-9a-f]{32}(?:\/data|\/info\/thumbnail\/[\w.-]+)?$/i;

/**
 * https item, /data or thumbnail URL on any portal (ArcGIS Online or Enterprise). For anonymous reads
 * of public items only: a token is never sent to these URLs, only to isAllowedArcgisApiUrl ones.
 */
export function isPublicSharingItemUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && SHARING_ITEM_PATH.test(u.pathname);
  } catch {
    return false;
  }
}

/** An ArcGIS Online item, which the signed-in user's token may be sent to (Enterprise items may not). */
export function isArcgisOnlineRef(ref: ArcgisRef): boolean {
  return isAllowedArcgisApiUrl(`${ref.sharingUrl}/content/items/${ref.itemId}`);
}

/**
 * ArcGIS Enterprise portal app and item paths: an optional web adaptor (/portal, /arcgis, ...), then
 * /apps/<app>/, /home/ or the sharing API. `/apps/<item id>` is a Hub content path, not a portal app.
 */
const ENTERPRISE_PATH = /^((?:\/[\w.~-]+)?)\/(?:apps\/(?![0-9a-f]{32}(?:[/_?#]|$))[a-z][\w-]*(?:\/|$)|home\/|sharing\/rest\/content\/items\/)/i;

function sharingUrlFor(hostname: string): string {
  const h = hostname.toLowerCase();
  return h.endsWith('.maps.arcgis.com') ? `https://${h}/sharing/rest` : WWW_SHARING;
}

function idFrom(value: string | null | undefined): string | null {
  const v = value?.trim().replace(/_\d+$/, '') ?? '';
  return ITEM_ID.test(v) ? v.toLowerCase() : null;
}

const ID_PARAMS = ['appid', 'id', 'webmap', 'webscene', 'itemid', 'item'];
const HUB_PATH = /\/(?:datasets|maps|apps|documents|content|items|pages)\/([0-9a-f]{32})(?:_\d+)?(?:[/?#]|$)/i;

/**
 * Resolve an ArcGIS Online or ArcGIS Enterprise app or item URL to its item. Returns null for other
 * URLs, including Hub sites without an item in the path (see hubLookupHost).
 */
export function resolveArcgisRef(input: string): ArcgisRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const hash = url.hash.replace(/^#/, '');
  const hashQuery = hash.includes('?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)) : null;
  const param = (name: string) => {
    for (const [k, v] of url.searchParams) if (k.toLowerCase() === name) return v;
    if (hashQuery) for (const [k, v] of hashQuery) if (k.toLowerCase() === name) return v;
    return null;
  };

  let sharingUrl: string;
  if (isArcgisOnlineHost(url.hostname)) {
    sharingUrl = sharingUrlFor(url.hostname);
  } else {
    // ArcGIS Enterprise portal (https only): its own sharing API, behind the same web adaptor.
    const portal = url.protocol === 'https:' ? url.pathname.match(ENTERPRISE_PATH) : null;
    if (!portal) {
      // Hub sites on a custom domain still expose AGOL items in their content paths.
      const m = url.pathname.match(HUB_PATH);
      return m ? { sharingUrl: WWW_SHARING, itemId: m[1].toLowerCase() } : null;
    }
    sharingUrl = `https://${url.host.toLowerCase()}${portal[1]}/sharing/rest`;
  }
  for (const name of ID_PARAMS) {
    const id = idFrom(param(name));
    if (id) return { sharingUrl, itemId: id };
  }
  // Path or hash segments: /apps/dashboards/<id>, #/<id>, /experience/<id>, /stories/<id>, /datasets/<id>_0 ...
  for (const segment of [...url.pathname.split('/'), ...hash.split(/[/?&]/)]) {
    const id = idFrom(segment);
    if (id) return { sharingUrl, itemId: id };
  }
  return null;
}

/** Host to try against the Hub domain registry when the URL has no item (a Hub site home page). */
export function hubLookupHost(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const h = url.hostname.toLowerCase();
    if (h === 'www.arcgis.com' || h === 'arcgis.com' || h.endsWith('.maps.arcgis.com')
      || h === 'storymaps.arcgis.com' || h === 'experience.arcgis.com' || h === 'hub.arcgis.com') return null;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

/** Minimal HTML to text for descriptions and rich-text widgets. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export interface RelatedItem {
  id: string;
  title: string;
  type: string;
  snippet: string | null;
  tags: string[];
  /** Operational layer titles, for referenced web maps and scenes. */
  layerTitles: string[];
}

export interface ArcgisBundle {
  itemId: string;
  sharingUrl: string;
  title: string;
  type: string;
  typeKeywords: string[];
  snippet: string | null;
  description: string | null;
  tags: string[];
  accessInformation: string | null;
  licenseInfo: string | null;
  owner: string | null;
  culture: string | null;
  access: string | null;
  created: number | null;
  modified: number | null;
  /** Relative thumbnail path, e.g. "thumbnail/thumbnail.png". */
  thumbnail: string | null;
  /** Human-readable text from the app configuration: widget, page and section titles and text. */
  appText: string[];
  related: RelatedItem[];
}

export const LIMITS = {
  textItem: 600,
  appTextItems: 120,
  appTextChars: 8000,
  description: 4000,
  related: 6,
  relatedMaps: 3,
  layerTitles: 25,
  tags: 30,
};

const TEXT_KEYS = new Set([
  'title', 'label', 'text', 'caption', 'description', 'summary', 'subtitle', 'heading', 'markdown', 'alt',
]);
const MAP_TYPES = new Set(['Web Map', 'Web Scene']);
/** Subtrees with no subject-matter content (basemaps, styling) or template references. */
const SKIP_KEYS = new Set(['baseMap', 'basemap', 'drawingInfo', 'renderer', 'symbol', 'theme', 'themes', 'style', 'styles', 'folderId']);
/** Item types whose /data holds an app or map configuration worth reading. */
const DATA_TYPES = new Set([
  'Dashboard', 'Web Experience', 'StoryMap', 'Web Mapping Application', 'Web Map', 'Web Scene',
  'Hub Site Application', 'Hub Page', 'Site Application', 'Site Page', 'Application',
]);

function cleanText(value: string): string | null {
  const t = htmlToPlain(value);
  if (t.length < 3) return null;
  if (/^(https?:|data:|\{|\$|#[0-9a-f]{3,8}$)/i.test(t)) return null;
  if (/^[\w.-]+$/.test(t) && /[_.]|\d/.test(t)) return null; // ids such as widget_12 or layer_3.1
  if (/\{[A-Za-z_][\w ]*\}/.test(t) && t.replace(/\{[^}]*\}/g, '').trim().length < 3) return null; // bare field tokens
  // Default widget/page names such as "Embed 2", "Text 3", "Default", "Page".
  if (/^(default|untitled|new|page|section|sidebar|column|row|header|footer|menu|button|card|image|text|embed|map|widget|view|list|table|chart|gauge|indicator|details|legend|block|layout|placeholder|controller)( ?\d+)?$/i.test(t)) return null;
  return t.slice(0, LIMITS.textItem);
}

/** Walk app/map configuration JSON for display text and referenced item IDs. */
export function summarizeItemData(data: unknown, selfId?: string): { appText: string[]; refIds: string[] } {
  const texts: string[] = [];
  const seen = new Set<string>();
  const refs = new Set<string>();
  let chars = 0;
  const visit = (node: unknown, key: string | null, depth: number) => {
    if (depth > 40 || node == null) return;
    if (typeof node === 'string') {
      for (const m of node.match(ITEM_ID_IN_TEXT) ?? []) refs.add(m.toLowerCase());
      if (key && TEXT_KEYS.has(key) && texts.length < LIMITS.appTextItems && chars < LIMITS.appTextChars) {
        const t = cleanText(node);
        if (t && !seen.has(t.toLowerCase())) {
          seen.add(t.toLowerCase());
          texts.push(t);
          chars += t.length;
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const v of node) visit(v, key, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        // Instant Apps and other configurable apps name their Esri template item in a string `source`.
        if (SKIP_KEYS.has(k) || (k === 'source' && typeof v === 'string')) continue;
        visit(v, k, depth + 1);
      }
    }
  };
  visit(data, null, 0);
  if (selfId) refs.delete(selfId.toLowerCase());
  return { appText: texts, refIds: [...refs] };
}

export type FetchJson = (url: string) => Promise<any>;

export type GatherResult =
  | { status: 'ok'; bundle: ArcgisBundle }
  | { status: 'not_public'; itemId: string }
  | { status: 'unavailable' };

const str = (v: unknown, max = 2000): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && !/^(null|undefined)$/i.test(t) && !/\{\{.*\}\}/.test(t) ? t.slice(0, max) : null;
};
const strList = (v: unknown, maxItems: number, maxLen = 200): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter((x): x is string => !!x).slice(0, maxItems) : [];
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

function isAccessError(json: any): boolean {
  const code = json?.error?.code;
  // SB_* message codes (e.g. SB_0005 "subscription is disabled") also use 403 but no token helps.
  if (/^SB_/.test(String(json?.error?.messageCode ?? ''))) return false;
  return code === 403 || code === 498 || code === 499 || code === 401;
}

/** Resolve a Hub site's domain to its site item, if the host is a registered Hub site. */
export async function resolveHubSite(host: string, fetchJson: FetchJson): Promise<ArcgisRef | null> {
  const domain = await safe(fetchJson(`https://hub.arcgis.com/utilities/domains/${encodeURIComponent(host)}`));
  const id = idFrom(domain?.siteId);
  return id ? { sharingUrl: WWW_SHARING, itemId: id } : null;
}

/**
 * Read an item, its app/map configuration, and (one level deep, bounded) the items it references.
 * At most 2 + related + relatedMaps requests, issued in parallel per level.
 */
export async function gatherArcgisItem(ref: ArcgisRef, fetchJson: FetchJson): Promise<GatherResult> {
  const base = `${ref.sharingUrl}/content/items/${ref.itemId}`;
  const item = await safe(fetchJson(`${base}?f=json`));
  if (!item) return { status: 'unavailable' };
  if (item.error) return isAccessError(item) ? { status: 'not_public', itemId: ref.itemId } : { status: 'unavailable' };
  if (!str(item.id) || !str(item.type)) return { status: 'unavailable' };

  let appText: string[] = [];
  let refIds: string[] = [];
  if (DATA_TYPES.has(item.type)) {
    const data = await safe(fetchJson(`${base}/data?f=json`));
    if (data && !data.error) ({ appText, refIds } = summarizeItemData(data, ref.itemId));
  }
  if (typeof item.url === 'string') {
    for (const m of item.url.match(ITEM_ID_IN_TEXT) ?? []) if (m.toLowerCase() !== ref.itemId) refIds.unshift(m.toLowerCase());
  }
  refIds = [...new Set(refIds)].slice(0, LIMITS.related);

  const relatedRaw = await Promise.all(refIds.map((id) => safe(fetchJson(`${ref.sharingUrl}/content/items/${id}?f=json`))));
  const related: RelatedItem[] = [];
  for (const r of relatedRaw) {
    const id = idFrom(r?.id);
    if (!r || r.error || !id) continue;
    related.push({
      id, title: str(r.title, 300) ?? '', type: str(r.type, 100) ?? '', snippet: str(r.snippet, 400),
      tags: strList(r.tags, 15, 80), layerTitles: [],
    });
  }
  const maps = related.filter((r) => MAP_TYPES.has(r.type)).slice(0, LIMITS.relatedMaps);
  await Promise.all(maps.map(async (m) => {
    const data = await safe(fetchJson(`${ref.sharingUrl}/content/items/${m.id}/data?f=json`));
    const layers = Array.isArray(data?.operationalLayers) ? data.operationalLayers : [];
    m.layerTitles = strList(layers.map((l: any) => l?.title), LIMITS.layerTitles, 200);
  }));

  return {
    status: 'ok',
    bundle: {
      itemId: ref.itemId,
      sharingUrl: ref.sharingUrl,
      title: str(item.title, 300) ?? '',
      type: str(item.type, 100) ?? '',
      typeKeywords: strList(item.typeKeywords, 40, 100),
      snippet: str(item.snippet, 500),
      description: item.description ? str(htmlToPlain(String(item.description)), LIMITS.description) : null,
      tags: strList(item.tags, LIMITS.tags, 80),
      accessInformation: item.accessInformation ? str(htmlToPlain(String(item.accessInformation)), 500) : null,
      licenseInfo: item.licenseInfo ? str(htmlToPlain(String(item.licenseInfo)), 500) : null,
      owner: str(item.owner, 100),
      culture: str(item.culture, 20),
      access: str(item.access, 20),
      created: num(item.created),
      modified: num(item.modified),
      thumbnail: str(item.thumbnail, 200),
      appText,
      related,
    },
  };
}

/** Validate and cap a bundle posted by the browser; returns null if it is not a usable bundle. */
export function sanitizeBundle(raw: any): ArcgisBundle | null {
  const itemId = idFrom(raw?.itemId);
  const sharingUrl = str(raw?.sharingUrl, 200);
  if (!itemId || !sharingUrl || !isAllowedArcgisApiUrl(`${sharingUrl}/content/items/${itemId}`)) return null;
  const type = str(raw?.type, 100);
  if (!type) return null;
  const thumbnail = str(raw?.thumbnail, 200);
  let chars = 0;
  const appText = strList(raw?.appText, LIMITS.appTextItems, LIMITS.textItem).filter((t) => (chars += t.length) <= LIMITS.appTextChars);
  const related: RelatedItem[] = (Array.isArray(raw?.related) ? raw.related : []).slice(0, LIMITS.related)
    .map((r: any) => ({
      id: idFrom(r?.id) ?? '', title: str(r?.title, 300) ?? '', type: str(r?.type, 100) ?? '',
      snippet: str(r?.snippet, 400), tags: strList(r?.tags, 15, 80), layerTitles: strList(r?.layerTitles, LIMITS.layerTitles, 200),
    }))
    .filter((r: RelatedItem) => r.id);
  return {
    itemId, sharingUrl, type,
    title: str(raw?.title, 300) ?? '',
    typeKeywords: strList(raw?.typeKeywords, 40, 100),
    snippet: str(raw?.snippet, 500),
    description: str(raw?.description, LIMITS.description),
    tags: strList(raw?.tags, LIMITS.tags, 80),
    accessInformation: str(raw?.accessInformation, 500),
    licenseInfo: str(raw?.licenseInfo, 500),
    owner: str(raw?.owner, 100),
    culture: str(raw?.culture, 20),
    access: str(raw?.access, 20),
    created: num(raw?.created),
    modified: num(raw?.modified),
    thumbnail: thumbnail && /^thumbnail\/[\w.-]+$/i.test(thumbnail) ? thumbnail : null,
    appText,
    related,
  };
}

/**
 * Trim a bundle until its JSON fits in `maxBytes` (the API accepts 64 KB request bodies), dropping
 * the least useful text first.
 */
export function fitBundle(bundle: ArcgisBundle, maxBytes = 48_000): ArcgisBundle {
  const size = (b: ArcgisBundle) => new TextEncoder().encode(JSON.stringify(b)).length;
  const b: ArcgisBundle = { ...bundle, appText: [...bundle.appText], related: bundle.related.map((r) => ({ ...r })) };
  while (size(b) > maxBytes) {
    if (b.appText.length > 10) b.appText = b.appText.slice(0, Math.floor(b.appText.length / 2));
    else if (b.related.some((r) => r.layerTitles.length || r.tags.length)) b.related.forEach((r) => { r.layerTitles = []; r.tags = []; });
    else if (b.description && b.description.length > 500) b.description = b.description.slice(0, 500);
    else if (b.appText.length) b.appText = [];
    else if (b.related.length) b.related = [];
    else break;
  }
  return b;
}

/** Item thumbnail URL at a usable size (the sharing API scales up to 800 px wide). */
export function thumbnailUrlFor(bundle: Pick<ArcgisBundle, 'sharingUrl' | 'itemId' | 'thumbnail'>): string | null {
  if (!bundle.thumbnail || !/^thumbnail\/[\w.-]+$/i.test(bundle.thumbnail)) return null;
  return `${bundle.sharingUrl}/content/items/${bundle.itemId}/info/${bundle.thumbnail}?w=800`;
}

/** resource_format code implied by the ArcGIS item type, or null when the type says nothing. */
export function formatForItemType(type: string, typeKeywords: string[] = []): string | null {
  const kw = typeKeywords.map((k) => k.toLowerCase());
  if (type === 'StoryMap' || kw.includes('story map') || kw.includes('storymap')) return 'story';
  if (type === 'Dashboard') return 'dashboard';
  if (/^(Hub|Site) (Site Application|Application|Page)$/.test(type)) return 'hub_site';
  if (type === 'Web Map' || type === 'Web Scene') return 'web_map';
  if (/^(Web Experience|Web Mapping Application|Application|Mobile Application|Native Application)$/.test(type)) return 'web_app';
  if (/(Feature|Map|Image|Vector Tile|Scene|Stream|WMS|WFS|WMTS|OGCFeatureServer) Service$|^(Feature Collection|Scene Layer|Tile Layer)$/.test(type)) return 'data_layer';
  if (/^(Survey123 Form|Form|QuickCapture Project|Workforce Project)$/.test(type)) return 'field_form';
  if (/^(Notebook|Geoprocessing Service|Python Notebook)$/.test(type)) return 'notebook_script';
  if (/^(Solution)$/.test(type)) return 'solution_package';
  if (/^(Deep Learning Package)$/.test(type)) return 'ai_model';
  if (/^(CSV|Shapefile|File Geodatabase|GeoJson|GeoPackage|Microsoft Excel|KML|Image Collection)$/.test(type)) return 'dataset';
  if (/^(PDF|Microsoft Word|Microsoft Powerpoint|Document Link)$/.test(type)) return 'document';
  return null;
}

const isoDate = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString().slice(0, 10));

/** Text block for the model describing the ArcGIS item, its app content and the data it uses. */
export function buildItemContext(b: ArcgisBundle): string {
  const lines: string[] = ['## ArcGIS item context (authoritative metadata from the ArcGIS sharing API)'];
  const add = (label: string, value: string | null | undefined) => { if (value) lines.push(`${label}: ${value}`); };
  add('Item type', b.type);
  add('Format implied by item type (resource_format)', formatForItemType(b.type, b.typeKeywords));
  add('Type keywords', b.typeKeywords.join(', '));
  add('Title', b.title);
  add('Summary', b.snippet);
  add('Description', b.description);
  add('Tags', b.tags.join(', '));
  add('Credits', b.accessInformation);
  add('License / terms of use', b.licenseInfo);
  add('Owner', b.owner);
  add('Language', b.culture);
  add('Sharing', b.access);
  add('Created', isoDate(b.created));
  add('Last modified', isoDate(b.modified));
  if (b.appText.length) {
    lines.push('', '### App content (widget, page and section titles and text)');
    for (const t of b.appText) lines.push(`- ${t}`);
  }
  if (b.related.length) {
    lines.push('', '### Items the app uses (maps, layers and embedded apps)');
    for (const r of b.related) {
      const parts = [`- ${r.title || r.id} (${r.type || 'item'})`];
      if (r.snippet) parts.push(`: ${r.snippet}`);
      if (r.tags.length) parts.push(` [tags: ${r.tags.join(', ')}]`);
      if (r.layerTitles.length) parts.push(` [layers: ${r.layerTitles.join('; ')}]`);
      lines.push(parts.join(''));
    }
  }
  return lines.join('\n').slice(0, 16000);
}
