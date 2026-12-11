import { botProtection, type HeaderBag } from './pageAccess';

/**
 * Link pre-check for bulk import (ADR-0009). The API fetches each URL once (the browser cannot, because
 * of CORS) and this pure function turns the outcome into a verdict the queue can act on.
 *
 * - ok: the page loaded.
 * - dead: the link does not exist (host does not resolve, 404/410, or a "page not found" page served
 *   with 200). Typical of made-up links in LLM-generated lists. No AI work is spent on it.
 * - blocked: the site answered but refused or failed (401/403/429/5xx). The page may well exist (bot
 *   protection, rate limits), so the row needs attention rather than being called dead.
 * - protected: a bot-protection service (Akamai, Cloudflare, ...) refused the automated check. The page
 *   almost certainly exists; the scan reads it through a real browser (ADR-0010).
 * - unreachable: timeout or connection error. Possibly temporary; retry later.
 * - invalid: not a public http(s) URL.
 */
export type LinkVerdict = 'ok' | 'dead' | 'blocked' | 'protected' | 'unreachable' | 'invalid';

export interface LinkCheckResult {
  verdict: LinkVerdict;
  /** HTTP status of the final response, when there was one. */
  status: number | null;
  /** Short reason shown in the queue. */
  reason: string;
  /** Page title, when the page loaded (helps the reviewer recognise the resource). */
  title: string | null;
}

export type LinkOutcome =
  | { kind: 'response'; status: number; body: string; headers?: HeaderBag }
  | { kind: 'error'; message: string };

const SOFT_404 = [
  /\b404\b/,
  /\bpage (?:was )?not found\b/,
  /\bnot found\b/,
  /\bpage (?:does not|doesn't|no longer) exists?\b/,
  /\bpage (?:is )?unavailable\b/,
  /\bpage cannot be found\b/,
  /\bpage you (?:are|were) looking for\b/,
  /\bpage introuvable\b/,
  /\bpágina no encontrada\b/,
];

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, ' ');
}

export function pageTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  const title = decodeEntities(m[1]).replace(/\s+/g, ' ').trim();
  return title ? title.slice(0, 200) : null;
}

/** A 200 page whose title says it is an error page. Only the title is used, so body text that merely mentions "404" does not count. */
export function isSoft404(title: string | null): boolean {
  if (!title) return false;
  const t = title.toLowerCase();
  return SOFT_404.some((re) => re.test(t));
}

export function classifyLink(outcome: LinkOutcome): LinkCheckResult {
  if (outcome.kind === 'error') {
    const msg = outcome.message.toLowerCase();
    if (msg.includes('did not resolve'))
      return { verdict: 'dead', status: null, reason: 'The website address does not exist.', title: null };
    if (msg.includes('non-public') || msg.includes('must be public') || msg.includes('invalid url') || msg.includes('invalid address'))
      return { verdict: 'invalid', status: null, reason: 'Not a public web address.', title: null };
    if (msg.includes('too large'))
      return { verdict: 'ok', status: null, reason: 'The page loaded (very large page).', title: null };
    if (msg.includes('timed out'))
      return { verdict: 'unreachable', status: null, reason: 'The site did not answer in time.', title: null };
    if (msg.includes('too many redirects'))
      return { verdict: 'unreachable', status: null, reason: 'The link redirects too many times.', title: null };
    return { verdict: 'unreachable', status: null, reason: 'Could not connect to the site.', title: null };
  }
  const { status, body } = outcome;
  const protection = botProtection(status, outcome.headers, body);
  if (protection)
    return {
      verdict: 'protected', status,
      reason: `The site blocks automated checks (${protection} bot protection${status >= 200 && status < 300 ? '' : `, HTTP ${status}`}); the scan reads it through a real browser.`,
      title: null,
    };
  if (status >= 200 && status < 300) {
    const title = pageTitle(body);
    if (isSoft404(title))
      return { verdict: 'dead', status, reason: `The page says it was not found ("${title}").`, title };
    return { verdict: 'ok', status, reason: 'The page loaded.', title };
  }
  if (status === 404 || status === 410)
    return { verdict: 'dead', status, reason: `The page does not exist (HTTP ${status}).`, title: null };
  if (status === 401 || status === 403)
    return { verdict: 'blocked', status, reason: `The site refused the check (HTTP ${status}); it may block automated requests or need a sign-in.`, title: null };
  if (status === 429)
    return { verdict: 'blocked', status, reason: 'The site is rate-limiting requests (HTTP 429). Retry later.', title: null };
  if (status >= 300 && status < 400)
    return { verdict: 'unreachable', status, reason: `The link redirects without a target (HTTP ${status}).`, title: null };
  if (status >= 500)
    return { verdict: 'blocked', status, reason: `The site had an error (HTTP ${status}). Retry later.`, title: null };
  return { verdict: 'blocked', status, reason: `The site answered HTTP ${status}.`, title: null };
}
