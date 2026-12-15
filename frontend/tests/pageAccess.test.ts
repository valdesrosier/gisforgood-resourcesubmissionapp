import { describe, expect, it, vi } from 'vitest';
import {
  botProtection, cleanPastedText, isChallengeText, markdownToText, needsRenderedFallback, readPage,
  MIN_PASTED_TEXT, PAGE_TEXT_MAX, type PageReadDeps,
} from '@shared/pageAccess';
import { classifyLink } from '@shared/linkcheck';
import { afterScan, afterScanError, newRows, withPastedText, withScreenshots, type BulkRow } from '@shared/bulk';
import { emptyDraft } from '@shared/draft';

const AKAMAI_403 = '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY><H1>Access Denied</H1>'
  + "You don't have permission to access this server.<P>Reference&#32;&#35;18.abc<P>https&#58;&#47;&#47;errors&#46;edgesuite&#46;net</BODY></HTML>";
const CF_CHALLENGE = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script></body></html>';
const article = (words: number) => `<html><body><h1>Lebanese Red Cross</h1><p>${'data driven humanitarian response '.repeat(words)}</p></body></html>`;

describe('botProtection', () => {
  it('recognises Akamai, Cloudflare and challenge pages', () => {
    expect(botProtection(403, { server: 'AkamaiGHost' }, AKAMAI_403)).toBe('Akamai');
    expect(botProtection(403, { server: 'AkamaiGHost' }, '')).toBe('Akamai');
    expect(botProtection(403, { 'cf-mitigated': 'challenge', server: 'cloudflare' }, '')).toBe('Cloudflare');
    expect(botProtection(200, {}, CF_CHALLENGE)).toBe('Cloudflare');
    expect(botProtection(429, { 'x-datadome': 'protected' }, '')).toBe('DataDome');
    expect(botProtection(202, { 'x-amzn-waf-action': 'challenge', server: 'awselb/2.0' }, '')).toBe('AWS WAF');
  });

  it('does not flag ordinary pages or plain refusals', () => {
    expect(botProtection(200, { server: 'cloudflare' }, article(50))).toBeNull();
    expect(botProtection(200, {}, `<p>We use Cloudflare and Akamai for delivery.</p>${article(50)}`)).toBeNull();
    expect(botProtection(404, { server: 'AkamaiGHost' }, 'Not found')).toBeNull();
    expect(botProtection(403, { server: 'nginx' }, 'Forbidden')).toBeNull();
    expect(botProtection(503, { server: 'cloudflare' }, 'Service unavailable')).toBeNull();
  });
});

describe('needsRenderedFallback', () => {
  it('renders refused, timed-out and nearly empty pages', () => {
    expect(needsRenderedFallback({ kind: 'response', status: 403, text: '', protection: 'Akamai' })).toBe(true);
    expect(needsRenderedFallback({ kind: 'response', status: 403, text: '', protection: null })).toBe(true);
    expect(needsRenderedFallback({ kind: 'response', status: 200, text: 'Loading…', protection: null })).toBe(true);
    expect(needsRenderedFallback({ kind: 'error', message: 'page request timed out' })).toBe(true);
  });

  it('never spends a render on missing, unresolvable or non-public pages', () => {
    expect(needsRenderedFallback({ kind: 'response', status: 200, text: 'x'.repeat(500), protection: null })).toBe(false);
    expect(needsRenderedFallback({ kind: 'response', status: 404, text: '', protection: null })).toBe(false);
    expect(needsRenderedFallback({ kind: 'error', message: 'URL hostname did not resolve' })).toBe(false);
    expect(needsRenderedFallback({ kind: 'error', message: 'URL resolves to a non-public address' })).toBe(false);
  });
});

describe('text clean-up', () => {
  it('markdownToText keeps link text and drops link targets and images', () => {
    const md = '# Title\n\n![logo](https://x.org/logo.png) Read [the report](https://x.org/r?a=1&b=2) **now** &amp; later.';
    expect(markdownToText(md)).toBe('Title Read the report now & later.');
  });

  it('cleanPastedText needs enough text and caps it', () => {
    expect(cleanPastedText('too short')).toBeNull();
    expect(cleanPastedText(42)).toBeNull();
    expect(cleanPastedText('a '.repeat(MIN_PASTED_TEXT))).not.toBeNull();
    expect(cleanPastedText('word '.repeat(10000))!.length).toBe(PAGE_TEXT_MAX);
  });

  it('isChallengeText spots interstitials only at the start', () => {
    expect(isChallengeText('Just a moment... Verifying you are human')).toBe(true);
    expect(isChallengeText('Access Denied You do not have permission')).toBe(true);
    expect(isChallengeText('Annual report. Access denied to records is a common issue')).toBe(false);
  });
});

describe('readPage', () => {
  const deps = (over: Partial<PageReadDeps>): PageReadDeps => ({
    direct: async () => ({ status: 200, headers: {}, body: article(50) }),
    render: vi.fn(async () => `# Rendered\n\n${'article body text '.repeat(40)}`),
    ...over,
  });

  it('uses the direct page and does not render when it is readable', async () => {
    const d = deps({});
    const r = await readPage('https://x.org', d);
    expect(r.source).toBe('page');
    expect(r.text).toContain('Lebanese Red Cross');
    expect(d.render).not.toHaveBeenCalled();
  });

  it('falls back to a browser render when Akamai refuses the fetch', async () => {
    const d = deps({ direct: async () => ({ status: 403, headers: { server: 'AkamaiGHost' }, body: AKAMAI_403 }) });
    const r = await readPage('https://www.esri.com/about/newsroom/blog/x/', d);
    expect(r).toMatchObject({ source: 'rendered', protection: 'Akamai', reason: null });
    expect(r.text).toMatch(/^Rendered article body text/);
  });

  it('reports a plain-language reason when the render fails or is challenged too', async () => {
    const blocked = async () => ({ status: 403, headers: { server: 'AkamaiGHost' }, body: AKAMAI_403 });
    const failed = await readPage('https://x.org', deps({ direct: blocked, render: async () => { throw new Error('HTTP 500'); } }));
    expect(failed.text).toBeNull();
    expect(failed.reason).toBe('The site blocks automated access (Akamai bot protection). Reading it through a real browser failed.');
    const challenged = await readPage('https://x.org', deps({ direct: blocked, render: async () => `Just a moment... ${'x '.repeat(200)}` }));
    expect(challenged.text).toBeNull();
    expect(challenged.reason).toMatch(/A real browser was challenged too\.$/);
    const refused = await readPage('https://x.org', deps({
      direct: blocked,
      render: async () => { throw new Error('ScreenshotOne 400: {"error_code":"content_contains_specified_string"}'); },
    }));
    expect(refused.reason).toMatch(/A real browser was challenged too\.$/);
    const missing = await readPage('https://x.org', deps({ direct: blocked, render: async () => `Page not found | ReliefWeb [Skip](#main)\n\n${'menu '.repeat(100)}` }));
    expect(missing.text).toBeNull();
    expect(missing.reason).toBe('The page does not exist (a browser got "Page not found | ReliefWeb Skip").');
  });

  it('skips the render when shouldRender says no, or when rendering is not configured', async () => {
    const d = deps({ direct: async () => ({ status: 403, headers: {}, body: '' }), shouldRender: async () => false });
    const r = await readPage('https://x.org', d);
    expect(r.text).toBeNull();
    expect(r.reason).toBe('The site refused the request (HTTP 403).');
    expect(d.render).not.toHaveBeenCalled();
    const none = await readPage('https://x.org', deps({ direct: async () => ({ status: 403, headers: {}, body: '' }), render: null }));
    expect(none.text).toBeNull();
  });

  it('keeps a thin direct page when the render does not help, unless it has almost no text', async () => {
    const page = (body: string) => async () => ({ status: 200, headers: {}, body });
    const words = 'A short page about flood mapping in coastal districts.';
    const kept = await readPage('https://x.org', deps({ direct: page(`<title>Flood</title><p>${words}</p>`), render: async () => 'short' }));
    expect(kept).toMatchObject({ source: 'page' });
    expect(kept.text).toContain(words);
    // A JavaScript shell (e.g. an ArcGIS StoryMap before it loads) is not a page to draft from.
    const shell = await readPage('https://x.org', deps({ direct: page('<title>App</title><div id="root"></div>'), render: async () => 'short' }));
    expect(shell).toMatchObject({ text: null, reason: 'The page has no readable text. A real browser found no readable text either.' });
  });

  it('does not render missing or unresolvable pages', async () => {
    const d404 = deps({ direct: async () => ({ status: 404, headers: {}, body: 'Not found' }) });
    expect((await readPage('https://x.org', d404)).reason).toBe('The page does not exist (HTTP 404).');
    const dns = deps({ direct: async () => { throw new Error('URL hostname did not resolve'); } });
    expect((await readPage('https://nope.example', dns)).reason).toBe('The website address does not exist.');
    expect(d404.render).not.toHaveBeenCalled();
    expect(dns.render).not.toHaveBeenCalled();
  });
});

describe('link check and bulk queue on bot-protected sites', () => {
  const row = (extra: Partial<BulkRow> = {}): BulkRow =>
    ({ ...newRows([{ line: 1, url: 'https://www.esri.com/blog/x/', name: null, notes: null, drp: null, glide: null }], 1)[0], ...extra });

  it('calls a bot-protected 403 "protected", not dead or blocked', () => {
    const r = classifyLink({ kind: 'response', status: 403, body: AKAMAI_403, headers: { server: 'AkamaiGHost' } });
    expect(r.verdict).toBe('protected');
    expect(r.reason).toMatch(/blocks automated checks \(Akamai/);
  });

  it('flags unreadable scans, and pasted text requeues the row with a forced scan', () => {
    const failed = afterScanError(row(), 'We could not read that page.', true);
    expect(failed).toMatchObject({ status: 'attention', unreadable: true });
    const pasted = withPastedText(failed, 'pasted article text');
    expect(pasted).toMatchObject({ status: 'queued', force: true, pageText: 'pasted article text', unreadable: false });
    const done = afterScan(pasted, { draft: emptyDraft(), itemType: null, learnedFrom: 0, hasThumb: false, thumbNote: null }, []);
    expect(done.status).toBe('ready');
    expect(done.pageText).toBeUndefined();
  });

  it('screenshots requeue the row with a forced scan and drop any earlier pasted text', () => {
    const failed = { ...afterScanError(row(), 'We could not read that page.', true), pageText: 'old paste' };
    const next = withScreenshots(failed);
    expect(next).toMatchObject({ status: 'queued', force: true, unreadable: false });
    expect(next.pageText).toBeUndefined();
  });

  it('does not add a link note for a protected site the browser read', () => {
    const link = classifyLink({ kind: 'response', status: 403, body: '', headers: { server: 'AkamaiGHost' } });
    const draft = { ...emptyDraft(), resource_name: 'Esri blog post' };
    const done = afterScan(row({ link }), { draft, itemType: null, learnedFrom: 0, hasThumb: false, thumbNote: null }, []);
    expect(done.message).toBeNull();
  });
});
