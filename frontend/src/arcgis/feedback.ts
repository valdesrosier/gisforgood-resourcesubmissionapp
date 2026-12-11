import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import { registrableDomain } from '@shared/duplicates';
import {
  FEEDBACK_READ_FIELDS, MAX_FEEDBACK_SENT, feedbackAttributes, feedbackFromAttributes, rankFeedback,
  type FeedbackCapture, type FeedbackExample,
} from '@shared/feedback';
import { configuration } from '../config';

/** The G4G_AIFeedback hosted table (ADR-0007), read and written with the signed-in user's session. */
function feedbackTable(): FeatureLayer | null {
  const url = configuration.feedbackUrl?.trim();
  return url ? new FeatureLayer({ url }) : null;
}

/** Most recent corrections read for learning; ranking picks a few of them per scan. */
export const FEEDBACK_READ_LIMIT = 300;
const CACHE_MS = 10 * 60_000;
const READ_TIMEOUT_MS = 4000;

let cache: { at: number; promise: Promise<FeedbackExample[]> } | null = null;

async function fetchFeedback(): Promise<FeedbackExample[]> {
  const table = feedbackTable();
  if (!table) return [];
  const result = await table.queryFeatures({
    where: '1=1',
    outFields: [...FEEDBACK_READ_FIELDS],
    orderByFields: ['CreationDate DESC'],
    returnGeometry: false,
    num: FEEDBACK_READ_LIMIT,
  });
  return result.features
    .map((f) => feedbackFromAttributes(f.attributes))
    .filter((e): e is FeedbackExample => e != null);
}

/** Past corrections, cached for ten minutes; empty when the table can't be read in time. */
export function loadFeedback(): Promise<FeedbackExample[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const promise = fetchFeedback().catch((err: unknown) => {
      console.warn('feedback: could not read past corrections', err);
      cache = null;
      return [] as FeedbackExample[];
    });
    cache = { at: Date.now(), promise };
  }
  const timeout = new Promise<FeedbackExample[]>((resolve) => setTimeout(() => resolve([]), READ_TIMEOUT_MS));
  return Promise.race([cache.promise, timeout]);
}

/** The few corrections to send with a scan (the API re-ranks them with the actual item type). */
export async function feedbackFor(url: string, itemType: string | null): Promise<FeedbackExample[]> {
  const all = await loadFeedback();
  return rankFeedback(all, { domain: registrableDomain(url), itemType }, MAX_FEEDBACK_SENT);
}

/** Save an opted-in correction. Never throws: feedback must not block or fail a submission. */
export async function saveFeedback(capture: FeedbackCapture): Promise<boolean> {
  try {
    const table = feedbackTable();
    if (!table) return false;
    const edits = await table.applyEdits({ addFeatures: [new Graphic({ attributes: feedbackAttributes(capture) })] });
    const r = edits.addFeatureResults?.[0];
    if (!r || r.error) {
      console.warn('feedback: could not save', r?.error);
      return false;
    }
    cache = null; // the next scan sees this correction
    return true;
  } catch (err) {
    console.warn('feedback: could not save', err);
    return false;
  }
}
