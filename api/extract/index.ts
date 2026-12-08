import type { AzureFunction, Context, HttpRequest } from '@azure/functions';
import OpenAI, { AzureOpenAI } from 'openai';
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

/** Strip HTML to readable-ish text and cap length for the model. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20000);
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

## Vocabulary (code: label (definition))
${vocabularyBlock()}`;

const httpTrigger: AzureFunction = async (context: Context, req: HttpRequest): Promise<void> => {
  const url: string | undefined = req.body?.url;
  if (!url || !/^https?:\/\//i.test(url)) {
    context.res = { status: 400, body: { error: 'A valid http(s) url is required.' } };
    return;
  }

  let text: string;
  try {
    const page = await fetchPublicPage(url);
    if (!page.ok) throw new Error(`fetch ${page.status}`);
    text = htmlToText(await page.text());
  } catch (err) {
    context.log.error('extract: page fetch failed', err);
    context.res = { status: 502, body: { error: 'Could not fetch the page.' } };
    return;
  }

  try {
    // Native Azure resources use deployment URLs; compatible gateways use their base URL directly.
    const azureEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL || process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-4o-mini';
    const isNativeAzureEndpoint = azureEndpoint
      ? new URL(azureEndpoint).hostname.endsWith('.openai.azure.com')
      : false;
    const client = azureEndpoint && isNativeAzureEndpoint
      ? new AzureOpenAI({
          endpoint: azureEndpoint,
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
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `URL: ${url}\n\nPAGE TEXT:\n${text}` },
      ],
      response_format: { type: 'json_schema', json_schema: extractionJsonSchema as any },
    });
    const parsed = JSON.parse(completion.choices[0]?.message?.content ?? '{}');
    const draft = sanitize(parsed, (msg) => context.log.warn(msg));

    draft.resource_url = draft.resource_url || url;
    draft.glide_number = draft.glide_number || findGlideInText(text);

    context.res = { status: 200, body: { draft } };
  } catch (err) {
    context.log.error('extract: OpenAI call failed', err);
    context.res = { status: 502, body: { error: 'Extraction failed.' } };
  }
};

export default httpTrigger;
