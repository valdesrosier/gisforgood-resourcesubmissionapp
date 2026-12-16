import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import Graphic from '@arcgis/core/Graphic';
import esriRequest from '@arcgis/core/request';
import { isDrp } from '@shared/conditionals';
import type { ResourceDraft } from '@shared/draft';
import {
  buildUpdate, changedFieldLabels, editableFromAttributes, mergeEdit, type EditableRecord, type EditMerge,
} from '@shared/editMerge';
import { eventFromDraft, eventLabel, patchFromEvent } from '@shared/events';
import { configuration } from '../config';
import { createEvent } from './events';

/**
 * Editing an existing catalog record (ADR-0011), through the update-only `_edit` view
 * (ARCGIS_EDIT_URL) with the signed-in contributor's token. The view allows Query and Update only:
 * no new records, no deletes. Attachments are never deleted.
 */
const editUrl = () => configuration.editUrl.replace(/\/+$/, '');

let layerCache: { url: string; layer: Promise<FeatureLayer> } | null = null;
function editLayer(): Promise<FeatureLayer> {
  const url = editUrl();
  if (!layerCache || layerCache.url !== url) {
    const layer = new FeatureLayer({ url });
    layerCache = { url, layer: layer.load().then(() => layer) };
    layerCache.layer.catch(() => { layerCache = null; });
  }
  return layerCache.layer;
}

async function readRecord(layer: FeatureLayer, objectId: number): Promise<EditableRecord> {
  const oid = layer.objectIdField;
  const result = await layer.queryFeatures({
    where: `${oid} = ${Number(objectId)}`, outFields: ['*'], returnGeometry: false,
  });
  const feature = result.features[0];
  if (!feature) throw new Error('This resource is no longer in the catalog, or you do not have access to edit it.');
  return editableFromAttributes(feature.attributes, oid);
}

export interface ExistingThumbnail {
  /** Object URL of the first image attachment, for display. */
  previewUrl: string | null;
  /** Number of attachments on the record (any type); -1 when they couldn't be read. */
  count: number;
}

export interface OpenedRecord {
  record: EditableRecord;
  thumbnail: ExistingThumbnail;
}

/** Read a catalog record and its current thumbnail for editing. */
export async function openForEdit(objectId: number): Promise<OpenedRecord> {
  const layer = await editLayer();
  const record = await readRecord(layer, objectId);
  let thumbnail: ExistingThumbnail = { previewUrl: null, count: 0 };
  try {
    const byId = await layer.queryAttachments({ objectIds: [objectId] });
    const list: { id: number; contentType?: string | null }[] = byId[objectId] ?? [];
    thumbnail = { previewUrl: null, count: list.length };
    const image = list.find((a) => (a.contentType ?? '').startsWith('image/'));
    if (image) {
      try {
        const res = await esriRequest(`${editUrl()}/${objectId}/attachments/${image.id}`, { responseType: 'blob' });
        thumbnail = { previewUrl: URL.createObjectURL(res.data as Blob), count: list.length };
      } catch (err) {
        console.warn('Could not preview the record thumbnail.', err);
      }
    }
  } catch (err) {
    // Unknown: treat it as having a thumbnail, so a second one is never offered.
    thumbnail = { previewUrl: null, count: -1 };
    console.warn('Could not read the record thumbnail.', err);
  }
  return { record, thumbnail };
}

export type EditSaveResult =
  | {
    status: 'saved';
    objectId: number;
    /** Labels of the fields written. */
    changed: string[];
    /** Someone else saved this record while it was open; their changes were kept. */
    changedElsewhere: boolean;
    thumbnailAdded: boolean;
    eventCreated?: string;
    eventReused?: string;
  }
  | { status: 'unchanged'; thumbnailAdded: boolean }
  /** Someone else changed the same fields: nothing was written. Show the merge and the live record. */
  | { status: 'conflict'; live: EditableRecord; merge: EditMerge };

/**
 * Save an edit: re-read the live record, merge (tags add-only, single fields three-way), and write
 * only the changed attributes with applyEdits `updates`. Nothing is written when another
 * contributor changed one of the same fields meanwhile.
 */
export async function saveEdit(
  opened: EditableRecord,
  edited: ResourceDraft,
  opts: { newEvent: boolean; thumbnail: { blob: Blob; filename: string } | null },
): Promise<EditSaveResult> {
  const layer = await editLayer();
  const live = await readRecord(layer, opened.objectId);
  const merge = mergeEdit(opened.draft, edited, live.draft);
  if (merge.conflicts.length) return { status: 'conflict', live, merge };

  let merged = merge.merged;
  let eventCreated: string | undefined;
  let eventReused: string | undefined;
  if (isDrp(merged) && opts.newEvent) {
    const ev = eventFromDraft(merged);
    if (!ev) throw new Error('The GLIDE number is not valid.');
    const { created, event } = await createEvent(ev);
    if (created) eventCreated = eventLabel(event);
    else {
      merged = { ...merged, ...patchFromEvent(merged, event) };
      eventReused = eventLabel(event);
    }
  }

  const update = buildUpdate(live.draft, merged, live.objectId, layer.objectIdField);
  if (update) {
    const res = await esriRequest(`${editUrl()}/applyEdits`, {
      method: 'post',
      query: { f: 'json', updates: JSON.stringify([update]), rollbackOnFailure: true },
    });
    const r = (res.data as { updateResults?: Array<{ success: boolean; error?: { description?: string } }> })
      .updateResults?.[0];
    if (!r?.success) throw new Error(`Saving failed: ${r?.error?.description ?? 'unknown error'}`);
  }

  let thumbnailAdded = false;
  if (opts.thumbnail) {
    try {
      // Only when the record still has no attachment (someone may have added one meanwhile).
      const byId = await layer.queryAttachments({ objectIds: [live.objectId] });
      if ((byId[live.objectId] ?? []).length === 0) {
        const form = new FormData();
        form.append('attachment', opts.thumbnail.blob, opts.thumbnail.filename);
        await layer.addAttachment(new Graphic({ attributes: { [layer.objectIdField]: live.objectId } }), form);
        thumbnailAdded = true;
      }
    } catch (err) {
      console.warn('Could not add the thumbnail.', err);
    }
  }

  if (!update) return { status: 'unchanged', thumbnailAdded };
  return {
    status: 'saved',
    objectId: live.objectId,
    changed: changedFieldLabels(live.draft, merged),
    changedElsewhere: merge.changedElsewhere,
    thumbnailAdded,
    eventCreated,
    eventReused,
  };
}
