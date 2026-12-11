import type { ResourceDraft } from '@shared/draft';
import type { ArcgisBundle } from '@shared/arcgisItem';
import type { FeedbackExample } from '@shared/feedback';
import type { LinkCheckResult } from '@shared/linkcheck';
import { PAGE_TEXT_MAX, type PageSource } from '@shared/pageAccess';

export interface ExtractArcgisInfo {
  itemId: string | null;
  type: string | null;
  notPublic: boolean;
  /** Public item thumbnail URL, when the API read the item itself. */
  thumbnailUrl: string | null;
}

export interface ExtractResponse {
  draft: ResourceDraft;
  arcgis: ExtractArcgisInfo | null;
  /** Past corrections the API added to the prompt. */
  learnedFrom: number;
  /** Where the page text came from (ADR-0010). */
  pageSource: PageSource | null;
}

/** /api/extract failed. `unreadable`: the page could not be read; the submitter can paste its text. */
export class ExtractError extends Error {
  constructor(
    readonly status: number,
    readonly unreadable: boolean,
    readonly reason: string | null,
  ) {
    super(`extract failed: ${status}`);
  }
}

/**
 * Call /api/extract to auto-draft fields from a resource URL. `arcgis` is the item context the
 * browser gathered for a non-public ArcGIS item (never the user's token); `feedback` is a few
 * relevant past corrections (no usernames) for the prompt (ADR-0007); `pageText` is text the
 * submitter pasted from a page the API could not read, and `pageImages` are screenshots of it as
 * JPEG data URLs (ADR-0010; sent for this draft only, never stored).
 */
export async function extractDraft(
  url: string,
  arcgis?: ArcgisBundle | null,
  feedback?: FeedbackExample[],
  pageText?: string | null,
  pageImages?: string[] | null,
): Promise<ExtractResponse> {
  const pasted = pageText ? pageText.replace(/\s+/g, ' ').trim().slice(0, PAGE_TEXT_MAX) : null;
  const res = await fetch('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      ...(arcgis ? { arcgis } : {}),
      ...(feedback?.length ? { feedback } : {}),
      ...(pasted ? { pageText: pasted } : {}),
      ...(pageImages?.length ? { pageImages } : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ExtractError(res.status, body?.code === 'unreadable', typeof body?.reason === 'string' ? body.reason : null);
  }
  const body = await res.json();
  return {
    draft: body.draft as ResourceDraft,
    arcgis: body.arcgis ?? null,
    learnedFrom: Number(body.learnedFrom) || 0,
    pageSource: body.pageSource ?? null,
  };
}

/** Call /api/linkcheck (bulk import pre-check). A network failure is reported as unreachable, never thrown. */
export async function checkLink(url: string): Promise<LinkCheckResult> {
  try {
    const res = await fetch('/api/linkcheck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (res.status === 400) return { verdict: 'invalid', status: null, reason: 'Not a valid http(s) web address.', title: null };
    if (!res.ok) return { verdict: 'unreachable', status: null, reason: `The link check failed (HTTP ${res.status}).`, title: null };
    return (await res.json()) as LinkCheckResult;
  } catch {
    return { verdict: 'unreachable', status: null, reason: 'The link check could not run.', title: null };
  }
}

export interface ScreenshotResponse {
  image: string | null; // base64 PNG, or null on failure
  contentType?: string;
  error?: string;
}

/** Call /api/screenshot to capture a thumbnail. Never throws for a capture failure. */
export async function captureScreenshot(url: string): Promise<ScreenshotResponse> {
  try {
    const res = await fetch('/api/screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) return { image: null, error: `screenshot ${res.status}` };
    return (await res.json()) as ScreenshotResponse;
  } catch (err: any) {
    return { image: null, error: err?.message ?? 'screenshot failed' };
  }
}
