import type {
  AuthStatus,
  CustomGameManifest,
  GameManifest,
  MatchRecordEntry,
  PlayerProfile,
  QuizQuestionItem,
  RoomSummary,
  SoloScoreEntry,
  WordBankItem,
} from '@nas-lobby/shared';

const STORAGE_UNLOCK = 'ngl_unlock_token';
const STORAGE_ADMIN = 'ngl_admin_token';
const STORAGE_PLAYER_TOKEN = 'ngl_player_token';
const STORAGE_PLAYER_PROFILE = 'ngl_player_profile';
const STORAGE_UNLOCKED_FLAG = 'ngl_unlocked_flag';

export const localStore = {
  getUnlockToken: () => localStorage.getItem(STORAGE_UNLOCK) || '',
  setUnlockToken: (token: string) => {
    localStorage.setItem(STORAGE_UNLOCK, token);
    localStorage.setItem(STORAGE_UNLOCKED_FLAG, '1');
  },
  isLocallyUnlocked: () => localStorage.getItem(STORAGE_UNLOCKED_FLAG) === '1',
  setLocallyUnlocked: (val: boolean) => {
    if (val) localStorage.setItem(STORAGE_UNLOCKED_FLAG, '1');
    else localStorage.removeItem(STORAGE_UNLOCKED_FLAG);
  },
  getAdminToken: () => localStorage.getItem(STORAGE_ADMIN) || '',
  setAdminToken: (token: string) => localStorage.setItem(STORAGE_ADMIN, token),
  getPlayerToken: () => localStorage.getItem(STORAGE_PLAYER_TOKEN) || '',
  setPlayerToken: (token: string) => localStorage.setItem(STORAGE_PLAYER_TOKEN, token),
  getCachedProfile: (): PlayerProfile | null => {
    try {
      const raw = localStorage.getItem(STORAGE_PLAYER_PROFILE);
      return raw ? (JSON.parse(raw) as PlayerProfile) : null;
    } catch {
      return null;
    }
  },
  setCachedProfile: (profile: PlayerProfile) => {
    localStorage.setItem(STORAGE_PLAYER_PROFILE, JSON.stringify(profile));
  },
};

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const unlockToken = localStore.getUnlockToken();
  if (unlockToken) headers.set('x-unlock-token', unlockToken);
  const adminToken = localStore.getAdminToken();
  if (adminToken) headers.set('x-admin-token', adminToken);
  const playerToken = localStore.getPlayerToken();
  if (playerToken) headers.set('x-player-token', playerToken);

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  getAuthStatus: () => apiFetch<AuthStatus>('/api/auth/status'),
  unlockPasscode: async (passcode: string) => {
    const res = await apiFetch<{ ok: boolean; unlocked: boolean; unlockToken?: string }>('/api/auth/unlock', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    if (res.unlockToken) localStore.setUnlockToken(res.unlockToken);
    else localStore.setLocallyUnlocked(true);
    return res;
  },
  unlockAdmin: async (passcode: string) => {
    const res = await apiFetch<{ ok: boolean; adminUnlocked: boolean; adminToken?: string }>('/api/auth/admin/unlock', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    if (res.adminToken) localStore.setAdminToken(res.adminToken);
    return res;
  },
  saveProfile: async (nickname: string, avatar: string) => {
    const res = await apiFetch<{ ok: boolean; player: PlayerProfile; playerToken: string }>('/api/player/profile', {
      method: 'POST',
      body: JSON.stringify({ token: localStore.getPlayerToken() || undefined, nickname, avatar }),
    });
    localStore.setPlayerToken(res.playerToken);
    localStore.setCachedProfile(res.player);
    return res.player;
  },
  getMe: () => apiFetch<{ ok: boolean; player: PlayerProfile | null; currentRoomCode: string | null }>('/api/player/me'),
  getCatalog: () => apiFetch<{ ok: boolean; builtin: GameManifest[]; custom: CustomGameManifest[] }>('/api/catalog'),
  getRooms: () => apiFetch<{ ok: boolean; onlineCount: number; rooms: RoomSummary[] }>('/api/rooms'),
  submitSoloScore: (payload: {
    gameId: string;
    score: number;
    clientRecordId?: string;
    meta?: Record<string, unknown>;
    createdAt?: number;
  }) =>
    apiFetch<{ ok: boolean; entry: SoloScoreEntry }>('/api/scores/solo', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncSoloScoresBatch: (
    items: Array<{
      gameId: string;
      score: number;
      clientRecordId: string;
      meta?: Record<string, unknown>;
      createdAt: number;
    }>
  ) =>
    apiFetch<{ ok: boolean; syncedCount: number; syncedIds: string[] }>('/api/scores/solo/batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  getLeaderboard: (gameId: string, scope: 'all' | 'today') =>
    apiFetch<{ ok: boolean; gameId: string; scope: string; direction: 'higher' | 'lower'; entries: SoloScoreEntry[] }>(
      `/api/leaderboard/${encodeURIComponent(gameId)}?scope=${scope}`
    ),
  getMatches: (gameId?: string) =>
    apiFetch<{ ok: boolean; matches: MatchRecordEntry[] }>(
      `/api/matches${gameId ? `?gameId=${encodeURIComponent(gameId)}` : ''}`
    ),
  // Admin
  adminListWords: (type: 'draw' | 'undercover') =>
    apiFetch<{ ok: boolean; items: WordBankItem[] }>(`/api/admin/words?type=${type}`),
  adminAddWord: (payload: { bankType: 'draw' | 'undercover'; category: string; primaryText: string; secondaryText?: string }) =>
    apiFetch<{ ok: boolean; item: WordBankItem }>('/api/admin/words', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminDeleteWord: (id: number) => apiFetch<{ ok: boolean }>(`/api/admin/words/${id}`, { method: 'DELETE' }),
  adminListQuiz: () => apiFetch<{ ok: boolean; items: QuizQuestionItem[] }>('/api/admin/quiz'),
  adminAddQuiz: (payload: { category: string; question: string; options: [string, string, string, string]; answerIndex: number }) =>
    apiFetch<{ ok: boolean; item: QuizQuestionItem }>('/api/admin/quiz', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminDeleteQuiz: (id: number) => apiFetch<{ ok: boolean }>(`/api/admin/quiz/${id}`, { method: 'DELETE' }),
  adminListRooms: () =>
    apiFetch<{ ok: boolean; rooms: RoomSummary[]; customGames: CustomGameManifest[] }>('/api/admin/rooms'),
  adminCloseRoom: (code: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/rooms/${encodeURIComponent(code)}`, { method: 'DELETE' }),
};
