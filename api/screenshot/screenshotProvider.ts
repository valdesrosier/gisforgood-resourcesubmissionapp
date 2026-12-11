import { createHmac } from 'crypto';

/**
 * Thin, swappable screenshot provider interface. ScreenshotOne is the only implementation now.
 * Returns raw image bytes + content type so the client can feed addAttachment directly.
 */
export interface ScreenshotResult {
  bytes: Buffer;
  contentType: string;
}

export interface ScreenshotProvider {
  capture(targetUrl: string): Promise<ScreenshotResult>;
}

const ENDPOINT = 'https://api.screenshotone.com/take';
const RESPONSE_BYTE_LIMIT = 10 * 1024 * 1024;
/** Rendered page text is held to the same 2 MB as the direct page fetch. */
const TEXT_BYTE_LIMIT = 2 * 1024 * 1024;

/**
 * Visible text of bot-protection interstitials (Cloudflare, Akamai, Imperva). Specific phrases only:
 * ScreenshotOne matches them anywhere on the page, so generic words like "Access denied" would fail
 * real articles.
 */
const CHALLENGE_TEXT = [
  'Performing security verification',
  'Verifying you are human',
  'Verify you are human by completing',
  'Checking your browser before accessing',
  'errors.edgesuite.net',
  'Incapsula incident ID',
];

/** Options shared by screenshots and rendered text: same browser, same blocking, cached renders. */
const COMMON = {
  block_ads: 'true',
  block_cookie_banners: 'true',
  block_chats: 'true',
  cache: 'true',
  wait_until: 'networkidle2',
};

async function readCapped(res: Response, limit: number): Promise<Buffer> {
  const declaredSize = Number.parseInt(res.headers.get('content-length') || '', 10);
  if (Number.isFinite(declaredSize) && declaredSize > limit) throw new Error('ScreenshotOne response is too large');
  if (!res.body) throw new Error('ScreenshotOne returned an empty response');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new Error('ScreenshotOne response is too large');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

/**
 * Parameter names verified against https://screenshotone.com/docs/options (2026-08).
 * Viewport capture (NOT full_page), 1200x630 thumbnail, png, ad/cookie/chat blocking, cache on.
 * Signed requests are GET-only: HMAC-SHA256 of the query string, appended as `signature`.
 */
export class ScreenshotOneProvider implements ScreenshotProvider {
  constructor(
    private accessKey: string,
    private signingSecret?: string,
  ) {}

  private async take(params: Record<string, string>, timeoutMs: number, repeated: Array<[string, string]> = []): Promise<Response> {
    const search = new URLSearchParams({ access_key: this.accessKey, ...params });
    for (const [k, v] of repeated) search.append(k, v);
    let query = search.toString();
    if (this.signingSecret) {
      const signature = createHmac('sha256', this.signingSecret).update(query).digest('hex');
      query += `&signature=${signature}`;
    }
    const res = await fetch(`${ENDPOINT}?${query}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      let code = '';
      try { code = String(JSON.parse(detail)?.error_code ?? ''); } catch { /* not JSON */ }
      throw new Error(`ScreenshotOne ${res.status}${code ? ` ${code}` : ''}: ${detail.slice(0, 300)}`);
    }
    return res;
  }

  async capture(targetUrl: string): Promise<ScreenshotResult> {
    // A bot-challenge page is never a thumbnail; the submitter can use an uploaded screenshot instead.
    const res = await this.take({
      url: targetUrl,
      format: 'png',
      viewport_width: '1200',
      viewport_height: '630',
      full_page: 'false',
      ...COMMON,
      timeout: '60',
    }, 65_000, CHALLENGE_TEXT.map((s): [string, string] => ['fail_if_content_contains', s]));
    const bytes = await readCapped(res, RESPONSE_BYTE_LIMIT);
    return { bytes, contentType: res.headers.get('content-type') ?? 'image/png' };
  }

  /**
   * The page as a real browser renders it, converted to Markdown by ScreenshotOne (`format=markdown`).
   * Used by /api/extract when the direct fetch is refused by bot protection (ADR-0010). One credit
   * per uncached render; a timeout of 40 s keeps the whole extract call inside the client's patience.
   * A render that is still a challenge page fails via fail_if_content_contains, so it is neither
   * charged nor cached and a later retry gets a fresh browser.
   */
  async renderMarkdown(targetUrl: string): Promise<string> {
    // The host usually answers the browser's first request with the same 403/202 challenge;
    // ignore_host_errors lets a non-interactive challenge finish in the browser. No CAPTCHA solving.
    const res = await this.take(
      { url: targetUrl, format: 'markdown', ...COMMON, ignore_host_errors: 'true', timeout: '40' },
      45_000,
      CHALLENGE_TEXT.map((s): [string, string] => ['fail_if_content_contains', s]),
    );
    return (await readCapped(res, TEXT_BYTE_LIMIT)).toString('utf8');
  }
}

/** The configured provider, or null when ScreenshotOne is not configured. */
export function screenshotOneFromEnv(): ScreenshotOneProvider | null {
  const accessKey = process.env.SCREENSHOTONE_ACCESS_KEY;
  if (!accessKey) return null;
  return new ScreenshotOneProvider(accessKey, process.env.SCREENSHOTONE_SIGNING_SECRET || undefined);
}
