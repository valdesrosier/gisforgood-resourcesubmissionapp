/**
 * Reading a resource page when the direct fetch is refused (ADR-0010).
 *
 * Bot-management services (Akamai, Cloudflare, Imperva, DataDome, ...) refuse plain server fetches by
 * TLS/browser fingerprint, not by user agent, so the API cannot get past them by changing headers.
 * The chain is: direct fetch -> a real browser through ScreenshotOne (`format=markdown`) when the
 * direct fetch was refused or nearly empty -> text the submitter pastes from the page.
 */

import { isSoft404 } from './linkcheck';

/** Page text sent to the model, after HTML/Markdown clean-up. */
export const PAGE_TEXT_MAX = 20000;
/** Less readable text than this means a JavaScript shell or an interstitial, not the page. */
export const MIN_PAGE_TEXT = 200;
/** Pasted page text shorter than this is not enough to draft from. */
export const MIN_PASTED_TEXT = 50;

export type HeaderBag = Record<string, string | string[] | undefined>;

function header(headers: HeaderBag | undefined, name: string): string {
  const v = headers?.[name] ?? headers?.[name.toLowerCase()];
  return (Array.isArray(v) ? v.join(' ') : v ?? '').toLowerCase();
}

const CHALLENGE_BODY: Array<[RegExp, string]> = [
  [/<title>\s*just a moment/i, 'Cloudflare'],
  [/<title>\s*attention required!? \| cloudflare/i, 'Cloudflare'],
  [/cf-chl-|challenge-platform|cf_chl_opt/i, 'Cloudflare'],
  [/errors\.edgesuite\.net|<title>\s*access denied\s*<\/title>[\s\S]*reference\s*#/i, 'Akamai'],
  [/_incapsula_resource|incapsula incident id/i, 'Imperva'],
  [/captcha-delivery\.com/i, 'DataDome'],
  [/px-captcha/i, 'PerimeterX'],
  [/sucuri website firewall/i, 'Sucuri'],
  [/ddos-guard/i, 'DDoS-Guard'],
  [/please enable (?:javascript and )?cookies to continue|checking (?:if the site connection is secure|your browser)/i, 'bot protection'],
];

/** The bot-protection service that refused the request, from the response itself, or null. */
export function botProtection(status: number, headers: HeaderBag | undefined, body = ''): string | null {
  // Interstitials are small; a full 200 page that merely mentions a vendor is not one.
  const ok = status >= 200 && status < 300;
  if (!ok || body.length < 60000) {
    const head = body.slice(0, 20000);
    for (const [re, vendor] of CHALLENGE_BODY) if (re.test(head)) return vendor;
  }
  // AWS WAF challenges answer 202 (challenge) or 405 (captcha) with an empty body (ReliefWeb, HDX).
  if (/challenge|captcha/.test(header(headers, 'x-amzn-waf-action'))) return 'AWS WAF';
  if (status !== 403 && status !== 429 && status !== 503) return null;
  const server = header(headers, 'server');
  if (server.includes('akamaighost') || header(headers, 'akamai-grn')) return 'Akamai';
  if (header(headers, 'cf-mitigated') || (server.includes('cloudflare') && status !== 503)) return 'Cloudflare';
  if (header(headers, 'x-iinfo') || header(headers, 'x-cdn').includes('imperva')) return 'Imperva';
  if (header(headers, 'x-datadome') || server.includes('datadome')) return 'DataDome';
  if (server.includes('ddos-guard')) return 'DDoS-Guard';
  if (header(headers, 'x-sucuri-id')) return 'Sucuri';
  return null;
}

/** Outcome of the direct (server) fetch, as far as the fallback decision needs it. */
export type DirectFetch =
  | { kind: 'response'; status: number; text: string; protection: string | null }
  | { kind: 'error'; message: string };

/**
 * Whether to try the browser-rendered fallback. It costs a ScreenshotOne credit and a few seconds,
 * so only when the direct fetch was refused, timed out, or returned next to no text. Never for
 * addresses that do not resolve, are not public, or do not exist (404/410).
 */
export function needsRenderedFallback(direct: DirectFetch): boolean {
  if (direct.kind === 'error') {
    const m = direct.message.toLowerCase();
    return m.includes('timed out') || m.includes('socket hang up') || m.includes('econnreset');
  }
  if (direct.protection) return true;
  const { status, text } = direct;
  if (status === 403 || status === 429 || status === 503) return true;
  if (status >= 200 && status < 300) return text.length < MIN_PAGE_TEXT;
  return false;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

/** Strip HTML to readable text and cap the length for the model. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PAGE_TEXT_MAX);
}

/**
 * Markdown from the rendered page to plain text: images and link targets go (they are most of the
 * size of a site menu), link text stays. Keeps the article within PAGE_TEXT_MAX on typical pages.
 */
export function markdownToText(md: string): string {
  return decodeEntities(
    md
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^\s{0,3}(?:#{1,6}|[-=]{3,}|[*+-]\s|>\s?)/gm, ' ')
      .replace(/[*_`]{1,3}/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PAGE_TEXT_MAX);
}

/** Text the submitter pasted from the page: a string, whitespace-collapsed and capped, or null. */
export function cleanPastedText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim().slice(0, PAGE_TEXT_MAX);
  return text.length >= MIN_PASTED_TEXT ? text : null;
}

/** A rendered page that is still an interstitial ("Just a moment...", "Access Denied", ...). */
export function isChallengeText(text: string): boolean {
  return /^(?:\W*)(?:just a moment|attention required|access denied|verifying you are (?:a )?human|checking (?:your browser|if the site)|please verify you are a human|request unsuccessful)/i
    .test(text.slice(0, 300));
}

export type PageSource = 'page' | 'rendered' | 'pasted' | 'screenshots';

export interface PageRead {
  /** Readable text for the model, or null when the page could not be read. */
  text: string | null;
  source: PageSource | null;
  /** Bot-protection service that refused the direct fetch, if recognised. */
  protection: string | null;
  /** Why the page could not be read (shown to the submitter), when text is null. */
  reason: string | null;
}

export interface PageReadDeps {
  /** Direct server fetch (SSRF-safe, size-capped). Throws on network errors. */
  direct(url: string): Promise<{ status: number; headers?: HeaderBag; body: string }>;
  /** Browser-rendered Markdown (ScreenshotOne), or null when not configured. */
  render: ((url: string) => Promise<string>) | null;
  /** Asked only when the fallback is needed; false skips it (e.g. ArcGIS item context covers the page). */
  shouldRender?: () => Promise<boolean>;
  log?: (msg: string) => void;
}

function unreadableReason(direct: DirectFetch): string {
  if (direct.kind === 'error') {
    const m = direct.message.toLowerCase();
    if (m.includes('did not resolve')) return 'The website address does not exist.';
    if (m.includes('timed out')) return 'The site did not answer in time.';
    if (m.includes('non-public') || m.includes('must be public')) return 'Not a public web address.';
    if (m.includes('too large')) return 'The page is too large to read.';
    return 'Could not connect to the site.';
  }
  if (direct.protection) return `The site blocks automated access (${direct.protection} bot protection).`;
  if (direct.status === 404 || direct.status === 410) return `The page does not exist (HTTP ${direct.status}).`;
  if (direct.status >= 200 && direct.status < 300) return 'The page has no readable text.';
  return `The site refused the request (HTTP ${direct.status}).`;
}

/**
 * Direct fetch first; the browser-rendered fallback only when needsRenderedFallback says so.
 * A thin but successful direct read is still used when the fallback is unavailable or fails, as
 * long as it holds at least MIN_PASTED_TEXT characters; less is not enough to draft from.
 */
export async function readPage(url: string, deps: PageReadDeps): Promise<PageRead> {
  let direct: DirectFetch;
  try {
    const res = await deps.direct(url);
    const ok = res.status >= 200 && res.status < 300;
    direct = {
      kind: 'response',
      status: res.status,
      text: ok ? htmlToText(res.body) : '',
      protection: botProtection(res.status, res.headers, res.body),
    };
  } catch (err) {
    direct = { kind: 'error', message: String((err as Error)?.message ?? err) };
  }
  const protection = direct.kind === 'response' ? direct.protection : null;
  if (!needsRenderedFallback(direct) && direct.kind === 'response' && direct.status >= 200 && direct.status < 300) {
    return { text: direct.text, source: 'page', protection: null, reason: null };
  }

  let renderFailed: string | null = null;
  if (needsRenderedFallback(direct) && deps.render && (await (deps.shouldRender?.() ?? Promise.resolve(true)))) {
    try {
      const md = await deps.render(url);
      const text = markdownToText(md);
      const firstLine = md.split('\n').find((l) => l.trim()) ?? '';
      const title = markdownToText(firstLine).slice(0, 100) || null;
      if (isSoft404(title)) {
        return { text: null, source: null, protection, reason: `The page does not exist (a browser got "${title}").` };
      }
      if (text.length >= MIN_PAGE_TEXT && !isChallengeText(text)) {
        return { text, source: 'rendered', protection, reason: null };
      }
      renderFailed = isChallengeText(text) ? 'A real browser was challenged too.' : 'A real browser found no readable text either.';
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      // ScreenshotOne fails (uncharged) when the render is still a challenge page: fail_if_content_contains.
      renderFailed = /content_contains_specified_string/.test(message)
        ? 'A real browser was challenged too.'
        : 'Reading it through a real browser failed.';
      deps.log?.(`page: rendered fallback failed: ${message}`);
    }
  }
  const thin = direct.kind === 'response' && !direct.protection && direct.status >= 200 && direct.status < 300;
  if (thin && direct.kind === 'response' && direct.text.length >= MIN_PASTED_TEXT) {
    return { text: direct.text, source: 'page', protection: null, reason: null };
  }
  const reason = unreadableReason(direct);
  return { text: null, source: null, protection, reason: renderFailed ? `${reason} ${renderFailed}` : reason };
}
