import { useCallback, useEffect, useRef, useState } from 'react';
import {
  afterCheck, afterScan, afterScanError, BULK_CONCURRENCY, newRows, requeue, resumeRows, withPastedText, withScreenshots,
  type BulkInputRow, type BulkRow,
} from '@shared/bulk';
import type { ResourceDraft } from '@shared/draft';
import type { SignedInUser } from '../auth/arcgisAuth';
import { checkLink, ExtractError } from '../api/client';
import { loadCatalog } from '../arcgis/catalog';
import type { PageScreenshot } from '../api/pageScreenshots';
import { scanResource, type Thumbnail } from './scan';
import { clearBatch, loadBatch, loadThumb, saveBatch, saveThumb } from './store';

function scanError(err: unknown): string {
  if (err instanceof ExtractError && err.unreadable) {
    return `The page could not be read. ${err.reason ?? ''} Upload a screenshot of the page or paste its text to draft it anyway.`.replace(/\s+/g, ' ');
  }
  const msg = err instanceof Error ? err.message : String(err);
  const status = Number(/extract failed: (\d+)/.exec(msg)?.[1]);
  if (status === 502) return 'The page could not be read (the site may block automated access, or the page is empty).';
  if (status === 400) return 'Not a valid http(s) web address.';
  if (status === 429 || status >= 500) return 'The drafting service is busy or failed. Retry in a moment.';
  if (status) return `Drafting failed (HTTP ${status}).`;
  return 'Drafting failed (network error). Retry in a moment.';
}

/**
 * The bulk import queue (ADR-0009): rows persist in this browser per user; at most
 * BULK_CONCURRENCY rows are checked or scanned at a time, each through the same per-URL endpoints
 * as the single-link flow. Nothing is submitted here; rows are reviewed one by one in the review form.
 */
export function useBulkQueue(user: SignedInUser | null) {
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const active = useRef(new Set<string>());
  const created = useRef(0);
  /** Page screenshots per row, in memory only (ADR-0010): sent to the AI, offered as the thumbnail, never saved. */
  const shots = useRef(new Map<string, PageScreenshot[]>());
  const username = user?.username ?? null;
  const token = user?.token;

  useEffect(() => {
    if (!username) return;
    let live = true;
    loadBatch(username)
      .then((b) => {
        if (!live) return;
        created.current = b?.created ?? 0;
        setRows(b ? resumeRows(b.rows) : []);
      })
      .catch(() => undefined)
      .finally(() => live && setLoaded(true));
    return () => { live = false; };
  }, [username]);

  useEffect(() => {
    if (!username || !loaded) return;
    const saved = rows.length
      ? saveBatch({ user: username, created: created.current, rows })
      : clearBatch(username, []);
    saved.catch((err) => console.warn('Bulk import: could not save the queue.', err));
  }, [rows, username, loaded]);

  const update = useCallback((id: string, fn: (r: BulkRow) => BulkRow) => {
    setRows((rs) => rs.map((r) => (r.id === id ? fn(r) : r)));
  }, []);

  const processRow = useCallback(async (id: string) => {
    const current = () => rowsRef.current.find((r) => r.id === id) ?? null;
    try {
      const start = current();
      if (!start || start.status !== 'queued' || !username) return;
      update(id, (r) => ({ ...r, status: 'checking', message: null, updated: Date.now() }));
      const [link, catalog] = await Promise.all([checkLink(start.url), loadCatalog(false)]);
      const checkedFrom = current();
      if (!checkedFrom || checkedFrom.status !== 'checking') return; // skipped or removed meanwhile
      const { row: checked, scan } = afterCheck(checkedFrom, link, catalog);
      update(id, () => checked);
      if (!scan) return;
      try {
        const res = await scanResource(start.url, token, start.pageText, shots.current.get(id)?.map((s) => s.dataUrl));
        await saveThumb(username, id, res.thumb).catch(() => undefined);
        update(id, (r) => (r.status === 'scanning'
          ? afterScan(r, { draft: res.draft, itemType: res.itemType, learnedFrom: res.learnedFrom, hasThumb: !!res.thumb, thumbNote: res.thumb ? null : 'No thumbnail could be captured; upload one in the review.' }, catalog)
          : r));
      } catch (err) {
        update(id, (r) => (r.status === 'scanning'
          ? afterScanError(r, scanError(err), err instanceof ExtractError && err.unreadable)
          : r));
      }
    } finally {
      active.current.delete(id);
      setRows((rs) => [...rs]); // wake the runner for the next queued row
    }
  }, [token, update, username]);

  // Runner: start queued rows while there is capacity.
  useEffect(() => {
    if (!username || !loaded) return;
    const free = BULK_CONCURRENCY - active.current.size;
    if (free <= 0) return;
    rows.filter((r) => r.status === 'queued' && !active.current.has(r.id)).slice(0, free).forEach((r) => {
      active.current.add(r.id);
      void processRow(r.id);
    });
  }, [rows, username, loaded, processRow]);

  const start = useCallback((input: BulkInputRow[]) => {
    created.current = Date.now();
    setRows(newRows(input, created.current));
  }, []);

  const clear = useCallback(async () => {
    const ids = rowsRef.current.map((r) => r.id);
    shots.current.clear();
    setRows([]);
    if (username) await clearBatch(username, ids).catch(() => undefined);
  }, [username]);

  return {
    rows,
    loaded,
    start,
    clear,
    retry: (id: string) => update(id, (r) => requeue(r)),
    scanAnyway: (id: string) => update(id, (r) => requeue(r, true)),
    /** Scan again from page text the reviewer pasted (the API could not read the page). */
    pasteText: (id: string, text: string) => {
      shots.current.delete(id);
      update(id, (r) => withPastedText(r, text));
    },
    /** Scan again from screenshots of the page the reviewer uploaded. */
    pasteScreenshots: (id: string, list: PageScreenshot[]) => {
      shots.current.set(id, list);
      update(id, (r) => withScreenshots(r));
    },
    /** The row's uploaded page screenshots (empty after a refresh), offered as its thumbnail. */
    shotsFor: (id: string): PageScreenshot[] => shots.current.get(id) ?? [],
    skip: (id: string) => update(id, (r) => ({ ...r, status: 'skipped', updated: Date.now() })),
    /** Undo a skip: back to review if it was drafted, else back to the queue. */
    restore: (id: string) => update(id, (r) => (r.draft
      ? { ...r, status: r.related.length ? 'duplicate' : 'ready', updated: Date.now() }
      : requeue(r))),
    remove: (id: string) => {
      shots.current.delete(id);
      setRows((rs) => rs.filter((r) => r.id !== id));
      if (username) void saveThumb(username, id, null).catch(() => undefined);
    },
    markSubmitted: (id: string, objectId: number) => {
      shots.current.delete(id);
      update(id, (r) => ({ ...r, status: 'submitted', objectId, updated: Date.now() }));
    },
    /** Keep the reviewer's edits when they go back to the queue without submitting. */
    saveDraft: (id: string, draft: ResourceDraft) => update(id, (r) => ({
      ...r, draft, drp: draft.drp_YN === 'yes' || draft.drp_YN === 'no' ? draft.drp_YN : r.drp,
      glide: draft.glide_number, updated: Date.now(),
    })),
    loadThumb: (id: string): Promise<Thumbnail | null> => (username ? loadThumb(username, id) : Promise.resolve(null)),
    saveThumb: (id: string, thumb: Thumbnail | null) => {
      update(id, (r) => ({ ...r, hasThumb: !!thumb }));
      return username ? saveThumb(username, id, thumb) : Promise.resolve();
    },
  };
}

export type BulkQueue = ReturnType<typeof useBulkQueue>;
