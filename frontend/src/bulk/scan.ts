import type { ResourceDraft } from '@shared/draft';
import type { PageSource } from '@shared/pageAccess';
import { captureScreenshot, extractDraft } from '../api/client';
import { feedbackFor } from '../arcgis/feedback';
import { fetchItemThumbnail, prepareArcgis } from '../arcgis/itemContext';

export interface Thumbnail {
  blob: Blob;
  filename: string;
}

export interface ScanResult {
  draft: ResourceDraft;
  itemType: string | null;
  learnedFrom: number;
  pageSource: PageSource | null;
  thumb: Thumbnail | null;
}

function base64ToBlob(b64: string, contentType: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

/**
 * Draft one resource from its link: ArcGIS item context (browser-side for non-public items), past
 * corrections, /api/extract (or the submitter's pasted page text, ADR-0010), then a thumbnail (item thumbnail first, ScreenshotOne as the fallback).
 * Used by the single-link flow and by every bulk import row, so both draft identically.
 */
export async function scanResource(
  url: string,
  token: string | undefined,
  pageText?: string | null,
  pageImages?: string[] | null,
): Promise<ScanResult> {
  const prep = await prepareArcgis(url, token);
  const thumbToken = prep?.thumbnailNeedsToken ? token : undefined;
  // A few relevant past corrections (no usernames) teach the model; none when the table is unreadable.
  const feedback = await feedbackFor(url, prep?.itemType ?? null);
  const [res, itemThumb, early] = await Promise.all([
    extractDraft(url, prep?.bundle, feedback, pageText, pageImages),
    prep?.thumbnailUrl ? fetchItemThumbnail(prep.thumbnailUrl, thumbToken) : Promise.resolve(null),
    prep ? Promise.resolve(null) : captureScreenshot(url),
  ]);
  let thumb: Thumbnail | null = itemThumb;
  // The item thumbnail beats a speculative screenshot, which may show only an app's loading screen.
  if (!thumb && res.arcgis?.thumbnailUrl) thumb = await fetchItemThumbnail(res.arcgis.thumbnailUrl);
  if (!thumb) {
    const shot = early ?? (await captureScreenshot(url));
    if (shot.image) thumb = { blob: base64ToBlob(shot.image, shot.contentType ?? 'image/png'), filename: 'thumbnail.png' };
  }
  return { draft: res.draft, itemType: res.arcgis?.type ?? prep?.itemType ?? null, learnedFrom: res.learnedFrom, pageSource: res.pageSource, thumb };
}
