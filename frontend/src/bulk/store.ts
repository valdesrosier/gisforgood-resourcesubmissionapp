import type { BulkRow } from '@shared/bulk';
import type { Thumbnail } from './scan';

/**
 * Bulk import queue persistence (ADR-0009): one batch per ArcGIS username in this browser's
 * IndexedDB, with the scanned thumbnails, so a refresh or sign-out does not lose work in progress.
 * Nothing is stored on a server. Falls back to memory when IndexedDB is unavailable.
 */
const DB = 'g4g-bulk-import';
const BATCHES = 'batches';
const THUMBS = 'thumbs';

export interface StoredBatch {
  user: string;
  created: number;
  rows: BulkRow[];
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = { batches: new Map<string, StoredBatch>(), thumbs: new Map<string, Thumbnail>() };

function open(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BATCHES)) db.createObjectStore(BATCHES, { keyPath: 'user' });
        if (!db.objectStoreNames.contains(THUMBS)) db.createObjectStore(THUMBS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then((db) => new Promise<T | undefined>((resolve, reject) => {
    if (!db) return resolve(undefined);
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

const thumbKey = (user: string, rowId: string) => `${user}\u0000${rowId}`;

export async function loadBatch(user: string): Promise<StoredBatch | null> {
  if (!(await open())) return memory.batches.get(user) ?? null;
  return (await run<StoredBatch>(BATCHES, 'readonly', (s) => s.get(user))) ?? null;
}

export async function saveBatch(batch: StoredBatch): Promise<void> {
  if (!(await open())) { memory.batches.set(batch.user, batch); return; }
  await run(BATCHES, 'readwrite', (s) => s.put(batch));
}

export async function clearBatch(user: string, rowIds: string[]): Promise<void> {
  if (!(await open())) {
    memory.batches.delete(user);
    rowIds.forEach((id) => memory.thumbs.delete(thumbKey(user, id)));
    return;
  }
  await run(BATCHES, 'readwrite', (s) => s.delete(user));
  await run(THUMBS, 'readwrite', (s) => { rowIds.forEach((id) => s.delete(thumbKey(user, id))); });
}

export async function saveThumb(user: string, rowId: string, thumb: Thumbnail | null): Promise<void> {
  const key = thumbKey(user, rowId);
  if (!(await open())) { if (thumb) memory.thumbs.set(key, thumb); else memory.thumbs.delete(key); return; }
  await run(THUMBS, 'readwrite', (s) => { if (thumb) s.put({ blob: thumb.blob, filename: thumb.filename }, key); else s.delete(key); });
}

export async function loadThumb(user: string, rowId: string): Promise<Thumbnail | null> {
  const key = thumbKey(user, rowId);
  if (!(await open())) return memory.thumbs.get(key) ?? null;
  return ((await run<Thumbnail>(THUMBS, 'readonly', (s) => s.get(key))) as Thumbnail | undefined) ?? null;
}
