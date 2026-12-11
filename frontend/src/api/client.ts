import type { ResourceDraft } from '@shared/draft';
import type { ArcgisBundle } from '@shared/arcgisItem';
import type { FeedbackExample } from '@shared/feedback';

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
}

/**
 * Call /api/extract to auto-draft fields from a resource URL. `arcgis` is the item context the
 * browser gathered for a non-public ArcGIS item (never the user's token); `feedback` is a few
 * relevant past corrections (no usernames) for the prompt (ADR-0007).
 */
export async function extractDraft(
  url: string,
  arcgis?: ArcgisBundle | null,
  feedback?: FeedbackExample[],
): Promise<ExtractResponse> {
  const res = await fetch('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, ...(arcgis ? { arcgis } : {}), ...(feedback?.length ? { feedback } : {}) }),
  });
  if (!res.ok) throw new Error(`extract failed: ${res.status}`);
  const body = await res.json();
  return { draft: body.draft as ResourceDraft, arcgis: body.arcgis ?? null, learnedFrom: Number(body.learnedFrom) || 0 };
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
