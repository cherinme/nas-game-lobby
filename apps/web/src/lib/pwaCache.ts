import { GAME_CATALOG, type BuiltinGameId } from '@nas-lobby/shared';

export const GAMES_CACHE_NAME = 'ngl-games-v1';

interface GameChunksManifest {
  version: string;
  generatedAt: number;
  games: Record<string, string[]>;
}

export interface GameCacheStatus {
  gameId: BuiltinGameId;
  cached: boolean;
  bytes: number;
  urls: string[];
}

export async function fetchGameChunksManifest(): Promise<GameChunksManifest | null> {
  try {
    const res = await fetch('/game-chunks.json', { cache: 'no-cache' });
    if (!res.ok) return null;
    return (await res.json()) as GameChunksManifest;
  } catch {
    return null;
  }
}

export async function inspectGameCaches(): Promise<{
  supported: boolean;
  statuses: Record<string, GameCacheStatus>;
  totalBytes: number;
  cachedCount: number;
}> {
  const emptyStatuses: Record<string, GameCacheStatus> = {};
  for (const g of GAME_CATALOG) {
    emptyStatuses[g.id] = { gameId: g.id, cached: false, bytes: 0, urls: [] };
  }

  if (!('caches' in window)) {
    return { supported: false, statuses: emptyStatuses, totalBytes: 0, cachedCount: 0 };
  }

  const manifest = await fetchGameChunksManifest();
  const cache = await caches.open(GAMES_CACHE_NAME);
  let totalBytes = 0;
  let cachedCount = 0;

  for (const g of GAME_CATALOG) {
    const urls = manifest?.games?.[g.id] ?? [];
    if (urls.length === 0) continue;
    let allPresent = true;
    let gameBytes = 0;
    for (const url of urls) {
      const match = await cache.match(url);
      if (!match) {
        allPresent = false;
      } else {
        const lenHeader = match.headers.get('content-length');
        if (lenHeader) {
          gameBytes += Number(lenHeader) || 0;
        } else {
          const buf = await match.clone().arrayBuffer();
          gameBytes += buf.byteLength;
        }
      }
    }
    emptyStatuses[g.id] = { gameId: g.id, cached: allPresent, bytes: gameBytes, urls };
    if (allPresent) {
      cachedCount += 1;
      totalBytes += gameBytes;
    }
  }

  return { supported: true, statuses: emptyStatuses, totalBytes, cachedCount };
}

export async function precacheGame(gameId: BuiltinGameId): Promise<boolean> {
  if (!('caches' in window)) return false;
  const manifest = await fetchGameChunksManifest();
  const urls = manifest?.games?.[gameId] ?? [];
  if (urls.length === 0) return false;
  const cache = await caches.open(GAMES_CACHE_NAME);
  for (const url of urls) {
    const res = await fetch(url);
    if (res.ok) {
      await cache.put(url, res.clone());
    }
  }
  return true;
}

export async function precacheAllGames(
  onProgress?: (done: number, total: number, currentName: string) => void
): Promise<{ done: number; total: number }> {
  if (!('caches' in window)) return { done: 0, total: GAME_CATALOG.length };
  const manifest = await fetchGameChunksManifest();
  const cache = await caches.open(GAMES_CACHE_NAME);
  const total = GAME_CATALOG.length;
  let done = 0;

  for (const g of GAME_CATALOG) {
    const urls = manifest?.games?.[g.id] ?? [];
    for (const url of urls) {
      const exists = await cache.match(url);
      if (!exists) {
        const res = await fetch(url);
        if (res.ok) {
          await cache.put(url, res.clone());
        }
      }
    }
    done += 1;
    onProgress?.(done, total, g.name);
  }
  return { done, total };
}

export async function clearAllGameCaches(): Promise<void> {
  if (!('caches' in window)) return;
  await caches.delete(GAMES_CACHE_NAME);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
