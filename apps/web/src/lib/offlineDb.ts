import { api } from './api';

const DB_NAME = 'nas_game_lobby_offline';
const DB_VERSION = 1;
const STORE_SCORES = 'pending_scores';
const STORE_SAVES = 'solo_saves';

export interface PendingOfflineScore {
  clientRecordId: string;
  gameId: string;
  score: number;
  meta?: Record<string, unknown>;
  createdAt: number;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCORES)) {
        db.createObjectStore(STORE_SCORES, { keyPath: 'clientRecordId' });
      }
      if (!db.objectStoreNames.contains(STORE_SAVES)) {
        db.createObjectStore(STORE_SAVES, { keyPath: 'gameId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineScore(item: PendingOfflineScore): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SCORES, 'readwrite');
      tx.objectStore(STORE_SCORES).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // fallback localStorage
    const list = getFallbackQueue();
    list.push(item);
    localStorage.setItem('ngl_pending_scores_fb', JSON.stringify(list.slice(-50)));
  }
}

function getFallbackQueue(): PendingOfflineScore[] {
  try {
    return JSON.parse(localStorage.getItem('ngl_pending_scores_fb') || '[]') as PendingOfflineScore[];
  } catch {
    return [];
  }
}

export async function listPendingOfflineScores(): Promise<PendingOfflineScore[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<PendingOfflineScore[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SCORES, 'readonly');
      const req = tx.objectStore(STORE_SCORES).getAll();
      req.onsuccess = () => resolve((req.result as PendingOfflineScore[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return getFallbackQueue();
  }
}

async function removeSyncedScores(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SCORES, 'readwrite');
      const store = tx.objectStore(STORE_SCORES);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const rest = getFallbackQueue().filter((x) => !ids.includes(x.clientRecordId));
    localStorage.setItem('ngl_pending_scores_fb', JSON.stringify(rest));
  }
}

export async function submitOrQueueSoloScore(
  gameId: string,
  score: number,
  meta?: Record<string, unknown>
): Promise<{ synced: boolean }> {
  const clientRecordId = `${gameId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const item: PendingOfflineScore = {
    clientRecordId,
    gameId,
    score,
    meta,
    createdAt: Date.now(),
  };

  if (navigator.onLine) {
    try {
      await api.submitSoloScore(item);
      return { synced: true };
    } catch {
      // fall through to offline queue
    }
  }

  await enqueueOfflineScore(item);
  return { synced: false };
}

export async function flushOfflineScoreQueue(): Promise<number> {
  if (!navigator.onLine) return 0;
  const pending = await listPendingOfflineScores();
  if (pending.length === 0) return 0;
  try {
    const res = await api.syncSoloScoresBatch(pending);
    await removeSyncedScores(res.syncedIds);
    return res.syncedIds.length;
  } catch {
    return 0;
  }
}

export async function saveSoloProgress<T>(gameId: string, state: T): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SAVES, 'readwrite');
      tx.objectStore(STORE_SAVES).put({ gameId, state, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(`ngl_save_${gameId}`, JSON.stringify(state));
    } catch {
      // ignore quota error
    }
  }
}

export async function loadSoloProgress<T>(gameId: string): Promise<T | null> {
  try {
    const db = await openOfflineDb();
    const row = await new Promise<{ state?: T } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SAVES, 'readonly');
      const req = tx.objectStore(STORE_SAVES).get(gameId);
      req.onsuccess = () => resolve(req.result as { state?: T } | undefined);
      req.onerror = () => reject(req.error);
    });
    return row?.state ?? null;
  } catch {
    try {
      const raw = localStorage.getItem(`ngl_save_${gameId}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
}
