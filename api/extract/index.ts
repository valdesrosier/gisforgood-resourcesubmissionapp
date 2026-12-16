import type { AzureFunction, Context, HttpRequest } from '@azure/functions';
import OpenAI, { AzureOpenAI } from 'openai';
import { llmTarget } from './llmTarget';
import { extractionJsonSchema } from '../../shared/extractionSchema';
import { emptyDraft, type ResourceDraft } from '../../shared/draft';
import { keepAllowed, isAllowedSingle, MULTI_FIELDS } from '../../shared/validate';
import {
  CHOICE_LISTS, GENERIC_YN, RELEVANCE, RESOURCE_TYPE, YES_NO, plainText, type ChoiceListName,
} from '../../shared/codes';
import { canonicalRegionCountry } from '../../shared/countries';
import { normalizeDate } from '../../shared/dates';
import { findGlideInText, isValidGlide, normalizeGlide } from '../../shared/glide';
import { fetchPublicPage } from './publicFetch';
import { screenshotOneFromEnv } from '../screenshot/screenshotProvider';
import { cleanPastedText, MIN_PASTED_TEXT, readPage, type PageRead } from '../../shared/pageAccess';
import { cleanPageImages } from '../../shared/pageImages';
import {
  buildItemContext, formatForItemType, gatherArcgisItem, hubLookupHost, isAllowedArcgisApiUrl,
  isPublicSharingItemUrl, resolveArcgisRef, resolveHubSite, sanitizeBundle, thumbnailUrlFor,
  type ArcgisBundle, type FetchJson,
} from '../../shared/arcgisItem';
import { RESOURCE_FORMAT } from '../../shared/codes';
import { registrableDomain } from '../../shared/duplicates';
import { feedbackGuidance, rankFeedback, sanitizeFeedback } from '../../shared/feedback';

/** Past corrections added to one prompt (ADR-0007). */
export const FEEDBACK_IN_PROMPT = 4;

/** Deterministic fallbacks from ArcGIS item metadata where the model left a field empty. */
export function applyItemDefaults(draft: ResourceDraft, bundle: ArcgisBundle): void {
  draft.resource_name = draft.resource_name || bundle.title || null;
  const format = formatForItemType(bundle.type, bundle.typeKeywords);
  if (format && (RESOURCE_FORMAT as readonly string[]).includes(format) && !draft.resource_format?.includes(format)) {
    draft.resource_format = [format, ...(draft.resource_format ?? [])];
  }
  if (!draft.publication_yr && bundle.modified != null) {
    draft.publication_yr = new Date(bundle.modified).toISOString().slice(0, 10);
  }
}

/** Re-validate every controlled-vocab code server-side, regardless of strict mode. */
export function sanitize(raw: any, warn: (msg: string) => void = () => undefined): ResourceDraft {
  const d = emptyDraft();
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  d.resource_type = isAllowedSingle(raw?.resource_type, RESOURCE_TYPE) ? raw.resource_type : null;
  d.resource_name = str(raw?.resource_name);
  d.resource_url = str(raw?.resource_url);
  d.short_desc_2000 = str(raw?.short_desc_2000)?.slice(0, 2000) ?? null;
  d.organization = str(raw?.organization);
  d.region_country = canonicalRegionCountry(str(raw?.region_country));
  d.publication_yr = normalizeDate(str(raw?.publication_yr));
  d.public_YN = isAllowedSingle(raw?.public_YN, YES_NO) ? raw.public_YN : null;
  d.use_case_generic = isAllowedSingle(raw?.use_case_generic, GENERIC_YN) ? raw.use_case_generic : null;
  d.mission_sector_generic = isAllowedSingle(raw?.mission_sector_generic, GENERIC_YN) ? raw.mission_sector_generic : null;
  d.hzrd_rlvnce = isAllowedSingle(raw?.hzrd_rlvnce, RELEVANCE) ? raw.hzrd_rlvnce : null;
  d.drm_rlvnce = isAllowedSingle(raw?.drm_rlvnce, RELEVANCE) ? raw.drm_rlvnce : null;

  const glide = normalizeGlide(str(raw?.glide_number));
  d.glide_number = isValidGlide(glide) ? glide : null;

  const keywords: string[] = Array.isArray(raw?.keywords)
    ? raw.keywords.map((k: unknown) => str(k)?.replace(/,/g, ' ')).filter(Boolean)
    : [];
  let joined = '';
  for (const k of new Set(keywords)) {
    const next = joined ? `${joined}, ${k}` : k;
    if (next.length > 500) break;
    joined = next;
  }
  d.keywords = joined || null;

  for (const [field, allowed] of MULTI_FIELDS) {
    const { value, dropped } = keepAllowed(raw?.[field], allowed);
    (d as any)[field] = value.length ? value : null;
    if (dropped.length) warn(`extract: dropped off-list codes for ${String(field)}: ${dropped.join(',')}`);
  }
  return d;
}

/** Choice lists the model tags against, with the XLSForm definitions to steer tagging. */
const VOCABULARY_LISTS: Array<[string, ChoiceListName]> = [
  ['resource_type', 'resource_type'],
  ['resource_format', 'resource_format'],
  ['data_type', 'data_type'],
  ['use_case_generic / mission_sector_generic', 'generic_yn'],
  ['use_case_broad', 'use_case_broad'],
  ['use_case_describe', 'uc_describe'],
  ['use_case_monitor', 'uc_monitor'],
  ['use_case_assess', 'uc_assess'],
  ['use_case_plan', 'uc_plan'],
  ['use_case_act', 'uc_act'],
  ['use_case_engage', 'uc_engage'],
  ['mission_sector_broad_type', 'sector_broad_type'],
  ['mission_sector_environment', 'environment'],
  ['mission_sector_health', 'health'],
  ['mission_sector_humanitarian', 'humanitarian'],
  ['mission_sector_int_dev', 'int_dev'],
  ['mission_sector_society', 'society'],
  ['hzrd_rlvnce / drm_rlvnce', 'topic_relevance'],
  ['hzrd_type', 'hzrd_type'],
  ['drm_phase', 'drm_phase'],
  ['sdg', 'sdgs'],
  ['info_mgmnt_phase', 'info_mgmnt_phase'],
  ['sptl_analytics_broad_type', 'sptl_analytics_broad_type'],
  ['capabilities', 'arcgis_capabilities'],
];

function vocabularyBlock(): string {
  return VOCABULARY_LISTS.map(([fields, list]) => {
    const lines = CHOICE_LISTS[list].map((c) => {
      const def = plainText(c.definition);
      return `- ${c.code}: ${plainText(c.label)}${def ? ` (${def})` : ''}`;
    });
    return `### ${fields}\n${lines.join('\n')}`;
  }).join('\n\n');
}

export const SYSTEM_PROMPT = `You extract catalog metadata for the "GIS for Good" resource library from a web page's text.
Return one JSON object matching the schema. Rules:
- Use only the exact codes provided by the schema enums for controlled fields; never invent codes. Use the vocabulary definitions below to choose codes.
- Anything you cannot determine from the page must be null (or an empty array for multi-selects).
- short_desc_2000: describe the CHALLENGE the resource addresses, not the tools it uses. Max 2000 chars.
- resource_format: the primary format plus any component significant enough that someone might search for it.
- keywords: 5 to 15 search terms in everyday language (acronyms, synonyms, product and tool names, places, programmes) that are not already obvious from the name.
- region_country: the single country the resource is about; otherwise the matching "Relevant to several countries in ..." region; otherwise "Global or relevant to several regions".
- publication_yr: the publication or last-updated date as YYYY-MM-DD if stated; YYYY-MM or YYYY if only that is known; else null.
- glide_number: only a GLIDE number literally present in the text (format XX-YYYY-NNNNNN-ISO), else null.
- Generic versus specific (important): a facet is generic only when the resource is truly about the topic in general and applies to every value. A resource relevant to several specific values is NOT generic: list those values.
  - use_case_generic / mission_sector_generic: "yes" only if truly generic (then leave the subset arrays empty); "no" otherwise, and fill the broad array plus a subset array for every broad code chosen.
  - hzrd_rlvnce / drm_rlvnce: "none" if not about hazards / disaster risk management; "all" if about them in general (leave hzrd_type / drm_phase empty); "select_own" if about specific ones (fill hzrd_type / drm_phase).
- sdg, sptl_analytics_broad_type, data_type: tag every value that plainly applies; leave empty if none does. Stop short of values that are only a stretch.
- ArcGIS items: when an "ArcGIS item context" block is present, treat it as the main source (ArcGIS apps are JavaScript shells whose page text is nearly empty).
  - resource_name is the item title; organization comes from the credits or description, not the owner's username.
  - resource_format must include the format implied by the item type (Dashboard -> dashboard, Experience Builder / Instant Apps / Web AppBuilder -> web_app, StoryMap -> story, Web Map/Scene -> web_map, Hub site/page -> hub_site, hosted layers -> data_layer), plus significant components (e.g. a story or dashboard embedded in an Experience Builder app).
  - capabilities, sptl_analytics_broad_type and data_type come from the item type, the app content, and the maps and layers it uses (e.g. a dashboard of live incident layers implies real_time and mapping; a hazard-zone lookup implies understanding_where).
  - hazards, sectors and use cases come from the titles, text and layer names of the app and the items it uses.
  - publication_yr: a date stated in the description, else the item's last-modified date.
- Page screenshots: when screenshots of the page are attached, they are the page. Read the resource's title, organization, dates and content from them, and ignore browser chrome, cookie banners, menus and ads.
- Past corrections: a "PAST CORRECTIONS BY SUBMITTERS" block may list how submitters corrected earlier drafts, most relevant first. Use them to avoid repeating the same mistakes:
  - The submitter's note is authoritative. When it says only some things were wrong (for example "only the hazard was wrong"), learn only from those fields and do not generalize the other changes in that correction.
  - Apply a lesson only where the current resource is comparable (same website, same ArcGIS item type, or the same kind of content). The current page and item context still decide every value; never copy values that the current resource doesn't support.

## Vocabulary (code: label (definition))
${vocabularyBlock()}`;

/**
 * Anonymous JSON GET against ArcGIS Online sharing/Hub hosts and public item URLs on Enterprise
 * portals, with the SSRF and size limits.
 */
async function fetchArcgisJson(target: string): Promise<any> {
  const res = await fetchPublicPage(target, { allowUrl: (u) => isAllowedArcgisApiUrl(u) || isPublicSharingItemUrl(u) });
  if (!res.ok) throw new Error(`arcgis ${res.status}`);
  return JSON.parse(await res.text());
}

export interface ArcgisEnrichment {
  bundle: ArcgisBundle | null;
  /** The URL is an ArcGIS item the API could not read anonymously. */
  notPublic: boolean;
}

/** Use the browser-supplied bundle when present; otherwise read the public item anonymously. */
export async function enrichFromArcgis(
  url: string,
  clientBundle: unknown,
  fetchJson: FetchJson = fetchArcgisJson,
): Promise<ArcgisEnrichment> {
  if (clientBundle != null) {
    const bundle = sanitizeBundle(clientBundle);
    if (bundle) return { bundle, notPublic: bundle.access !== 'public' };
  }
  let ref = resolveArcgisRef(url);
  if (!ref) {
    const host = hubLookupHost(url);
    ref = host ? await resolveHubSite(host, fetchJson) : null;
  }
  if (!ref) return { bundle: null, notPublic: false };
  const result = await gatherArcgisItem(ref, fetchJson);
  if (result.status === 'ok') return { bundle: result.bundle, notPublic: false };
  return { bundle: null, notPublic: result.status === 'not_public' };
}

const httpTrigger: AzureFunction = async (context: Context, req: HttpRequest): Promise<void> => {
  const url: string | undefined = req.body?.url;
  if (!url || !/^https?:\/\//i.test(url)) {
    context.res = { status: 400, body: { error: 'A valid http(s) url is required.' } };
    return;
  }

  const pasted = cleanPastedText(req.body?.pageText);
  const shots = cleanPageImages(req.body?.pageImages);
  if (shots.error) {
    context.res = { status: 400, body: { error: shots.error } };
    return;
  }
  const images = shots.images;
  if (req.body?.pageText != null && !pasted && !images.length) {
    context.res = { status: 400, body: { error: `Paste at least ${MIN_PASTED_TEXT} characters of the page text.` } };
    return;
  }

  const arcgisPromise = enrichFromArcgis(url, req.body?.arcgis).catch((err) => {
    context.log.warn('extract: ArcGIS enrichment failed', err);
    return { bundle: null, notPublic: false } as ArcgisEnrichment;
  });
  const renderer = screenshotOneFromEnv();
  const [page, arcgis] = await Promise.all([
    images.length
      ? Promise.resolve<PageRead>({ text: pasted, source: 'screenshots', protection: null, reason: null })
      : pasted
      ? Promise.resolve<PageRead>({ text: pasted, source: 'pasted', protection: null, reason: null })
      : readPage(url, {
          direct: async (target) => {
            const res = await fetchPublicPage(target);
            return { status: res.status, headers: res.headers, body: await res.text() };
          },
          render: renderer ? (target) => renderer.renderMarkdown(target) : null,
          // ArcGIS apps are JavaScript shells by design; their item context replaces the page text.
          shouldRender: async () => !(await arcgisPromise).bundle,
          log: (msg) => context.log.warn(`extract: ${msg}`),
        }),
    arcgisPromise,
  ]);
  if (page.source === 'rendered') context.log.info(`extract: read through the rendered-page fallback (${page.protection ?? 'thin page'})`);
  if (page.text == null && !arcgis.bundle && !images.length) {
    context.res = {
      status: 502,
      body: { error: 'Could not read the page.', code: 'unreadable', reason: page.reason, protection: page.protection },
    };
    return;
  }
  const text = page.text ?? '';
  const itemContext = arcgis.bundle ? buildItemContext(arcgis.bundle) : null;
  // Past corrections come from the browser (the table is private and the API holds no ArcGIS
  // credential); they are rebuilt from whitelisted fields, re-ranked here with the actual item type,
  // and capped in number and size.
  const target = { domain: registrableDomain(url), itemType: arcgis.bundle?.type ?? null };
  const learned = rankFeedback(sanitizeFeedback(req.body?.feedback), target, FEEDBACK_IN_PROMPT);
  const guidance = feedbackGuidance(learned, target);
  // ArcGIS app shells carry little page text, so give the item context the larger share.
  const pageText = itemContext ? text.slice(0, 8000) : text;

  try {
    const azureEndpoint = process.env.AZURE_OPENAI_ENDPOINT?.trim();
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL || process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-4o-mini';
    const client = azureEndpoint && llmTarget(azureEndpoint) === 'azure-deployment'
      ? new AzureOpenAI({
          endpoint: azureEndpoint.replace(/\/+$/, ''),
          apiKey,
          apiVersion: process.env.AZURE_OPENAI_API_VERSION || '2024-10-21',
          deployment: process.env.AZURE_OPENAI_DEPLOYMENT || model,
          timeout: 60_000,
          maxRetries: 0,
        })
      : new OpenAI({
          apiKey,
          baseURL: azureEndpoint
            ?.replace(/\/+$/, '')
            .replace(/\/chat\/completions$/i, ''),
          defaultHeaders: azureEndpoint ? { 'api-key': apiKey || '' } : undefined,
          timeout: 60_000,
          maxRetries: 0,
        });
    const prompt = [
      `URL: ${url}`,
      itemContext,
      guidance,
      images.length
        ? `PAGE SCREENSHOTS: ${images.length} screenshot(s) of the page, uploaded by the submitter, are attached. Read the resource from them.`
        : null,
      images.length && !pageText
        ? null
        : `${page.source === 'pasted' || page.source === 'screenshots' ? 'PAGE TEXT (pasted by the submitter from the page)' : 'PAGE TEXT'}:\n${pageText || '(no readable page text)'}`,
    ].filter(Boolean).join('\n\n');
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: images.length
            ? [
                { type: 'text' as const, text: prompt },
                ...images.map((image) => ({ type: 'image_url' as const, image_url: { url: image, detail: 'high' as const } })),
              ]
            : prompt,
        },
      ],
      response_format: { type: 'json_schema', json_schema: extractionJsonSchema as any },
    });
    const parsed = JSON.parse(completion.choices[0]?.message?.content ?? '{}');
    const draft = sanitize(parsed, (msg) => context.log.warn(msg));
    const bundle = arcgis.bundle;

    draft.resource_url = draft.resource_url || url;
    draft.glide_number = draft.glide_number
      || findGlideInText([text, bundle?.title, bundle?.snippet, bundle?.description].filter(Boolean).join(' '));
    if (bundle) applyItemDefaults(draft, bundle);

    context.res = {
      status: 200,
      body: {
        draft,
        /** Past corrections included in the prompt. */
        learnedFrom: guidance?.match(/^Correction \d+/gm)?.length ?? 0,
        /** Where the page text came from: the page itself, a real browser (bot-protected site), or the submitter. */
        pageSource: page.source,
        arcgis: bundle || arcgis.notPublic
          ? {
              itemId: bundle?.itemId ?? null,
              type: bundle?.type ?? null,
              notPublic: arcgis.notPublic,
              thumbnailUrl: bundle && bundle.access === 'public' ? thumbnailUrlFor(bundle) : null,
            }
          : null,
      },
    };
  } catch (err) {
    context.log.error('extract: OpenAI call failed', err);
    context.res = { status: 502, body: { error: 'Extraction failed.' } };
  }
};

export default httpTrigger;
