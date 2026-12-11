import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import Point from '@arcgis/core/geometry/Point';
import { buildFeature } from '@shared/buildFeature';
import { isDrp } from '@shared/conditionals';
import type { ResourceDraft } from '@shared/draft';
import { eventFromDraft, eventLabel, patchFromEvent } from '@shared/events';
import { configuration } from '../config';
import { createEvent } from './events';

const LAYER_URL = configuration.layerUrl;

export interface SubmitResult {
  objectId: number;
  /** GlobalID of the new resource record, when the service returns it. */
  globalId: string | null;
  attachmentId?: number;
  screenshotAttached: boolean;
  /** Set when a DRP submission registered a new event in the Events table. */
  eventCreated?: string;
  /** Set when the new disaster was already registered (same GLIDE number, or same name, hazard and date); that row was used. */
  eventReused?: string;
}

/**
 * Client-side write with the signed-in user's token (ADR-0003):
 *   0. DRP with a new disaster: add the Events row first, unless it is already registered (ADR-0005)
 *   1. applyEdits addFeatures  -> new objectId
 *   2. addAttachment (image)   -> thumbnail (authoritative; read by ExB + Sal)  [D6]
 *   3. best-effort patch thumbnailURL = attachment URL
 * An attachment failure after the feature is written does not fail the submission.
 */
export async function submitResource(
  draft: ResourceDraft,
  thumbnail: { blob: Blob; filename: string } | null,
  opts: { newEvent: boolean },
): Promise<SubmitResult> {
  let toWrite = draft;
  let eventCreated: string | undefined;
  let eventReused: string | undefined;
  if (isDrp(draft) && opts.newEvent) {
    const ev = eventFromDraft(draft);
    if (!ev) throw new Error('The GLIDE number is not valid.');
    const { created, event } = await createEvent(ev);
    if (created) eventCreated = eventLabel(event);
    else {
      // Keep the resource's denormalized copy consistent with the registered event.
      toWrite = { ...draft, ...patchFromEvent(draft, event) };
      eventReused = eventLabel(event);
    }
  }

  const layer = new FeatureLayer({ url: LAYER_URL });
  const { attributes, geometry } = buildFeature(toWrite);

  const graphic = new Graphic({
    attributes,
    geometry: new Point({ x: geometry.x, y: geometry.y, spatialReference: { wkid: 4326 } }),
  });

  const edits = await layer.applyEdits({ addFeatures: [graphic] });
  const addResult = edits.addFeatureResults?.[0];
  if (!addResult || addResult.error) {
    throw new Error(`applyEdits failed: ${addResult?.error?.message ?? 'unknown'}`);
  }
  const objectId = addResult.objectId as number;
  const globalId = typeof addResult.globalId === 'string' ? addResult.globalId : null;
  const base = { objectId, globalId, eventCreated, eventReused };

  if (!thumbnail) return { ...base, screenshotAttached: false };

  try {
    const form = new FormData();
    form.append('attachment', thumbnail.blob, thumbnail.filename);
    const target = new Graphic({ attributes: { [layer.objectIdField]: objectId } });
    const attach = await layer.addAttachment(target, form);
    const attachmentId = (attach as any)?.objectId as number | undefined;

    // Best-effort: point thumbnailURL at the attachment REST URL (D6).
    if (attachmentId != null) {
      const attachmentUrl = `${LAYER_URL}/${objectId}/attachments/${attachmentId}`;
      const patch = new Graphic({ attributes: { [layer.objectIdField]: objectId, thumbnailURL: attachmentUrl } });
      await layer.applyEdits({ updateFeatures: [patch] }).catch(() => undefined);
    }
    return { ...base, attachmentId, screenshotAttached: true };
  } catch {
    return { ...base, screenshotAttached: false };
  }
}
