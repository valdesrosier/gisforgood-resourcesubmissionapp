import type { AzureFunction, Context, HttpRequest } from '@azure/functions';
import { classifyLink, type LinkOutcome } from '../../shared/linkcheck';
import { fetchPublicPage } from '../extract/publicFetch';

/**
 * POST { url } -> LinkCheckResult. One URL per request (bulk import calls it per row, ADR-0009).
 * Uses the same SSRF-safe fetch and limits as /api/extract. No LLM or screenshot cost.
 */
const httpTrigger: AzureFunction = async (context: Context, req: HttpRequest): Promise<void> => {
  const url: string | undefined = req.body?.url;
  if (!url || typeof url !== 'string' || url.length > 2000 || !/^https?:\/\//i.test(url)) {
    context.res = { status: 400, body: { error: 'A valid http(s) url is required.' } };
    return;
  }
  let outcome: LinkOutcome;
  try {
    const page = await fetchPublicPage(url);
    // Error bodies are kept too: a bot-protection interstitial identifies itself there.
    outcome = { kind: 'response', status: page.status, body: await page.text(), headers: page.headers };
  } catch (err: any) {
    outcome = { kind: 'error', message: String(err?.message ?? err) };
  }
  context.res = { status: 200, body: classifyLink(outcome) };
};

export default httpTrigger;
