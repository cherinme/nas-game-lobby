import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  GAME_MAP,
  getAvatarPreset,
  type BuiltinGameId,
  type CustomGameManifest,
  type LobbyStatsSnapshot,
  type PlayerProfile,
  type QuickChatMessage,
  type RoomSnapshot,
  type RoomSummary,
} from '@nas-lobby/shared';
import {
  ArrowLeft,
  Gamepad2,
  HardDrive,
  RefreshCw,
  Shield,
  Trophy,
} from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import { api, localStore } from './lib/api';
import { bgm, getBgmTrackTitle, type BgmTrackId } from './lib/bgm';
import { connectLobbySocket, emitAck, getLobbySocket } from './lib/socket';
import { flushOfflineScoreQueue, submitOrQueueSoloScore } from './lib/offlineDb';
import { inspectGameCaches, type GameCacheStatus } from './lib/pwaCache';
import { AudioControls } from './components/AudioControls';
import { PasscodeGate } from './components/PasscodeGate';
import { ProfileModal } from './components/ProfileModal';
import { LobbyView } from './components/LobbyView';
import { RoomView } from './components/RoomView';
import { CacheManagerView } from './components/CacheManagerView';
import { LeaderboardView } from './components/LeaderboardView';
import { AdminView } from './components/AdminView';
import { CustomGameView } from './components/CustomGameView';
import { SOLO_GAMES } from './games/registry';

type NavTab = 'lobby' | 'leaderboard' | 'cache' | 'admin';

function parseJoinCodeFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/join\/(\d{4,6})\/?$/);
  return m ? m[1] : null;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const [socketConnected, setSocketConnected] = useState(false);

  const [unlocked, setUnlocked] = useState(false);
  const [adminEnabled, setAdminEnabled] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState(false);

  const [profile, setProfile] = useState<PlayerProfile | null>(localStore.getCachedProfile());
  const [showProfileModal, setShowProfileModal] = useState(false);

  const [navTab, setNavTab] = useState<NavTab>('lobby');
  const [leaderboardGameId, setLeaderboardGameId] = useState<string | undefined>(undefined);
  const [bgmEnabled, setBgmEnabled] = useState(() => bgm.isEnabled());
  const [bgmVolume, setBgmVolume] = useState(() => bgm.getVolume());
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('ngl_sound') !== '0');

  const [onlineCount, setOnlineCount] = useState(0);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [customGames, setCustomGames] = useState<CustomGameManifest[]>([]);
  const [cacheStatuses, setCacheStatuses] = useState<Record<string, GameCacheStatus>>({});

  const [activeRoom, setActiveRoom] = useState<RoomSnapshot | null>(null);
  const [chatMessages, setChatMessages] = useState<QuickChatMessage[]>([]);
  const [activeSoloGame, setActiveSoloGame] = useState<BuiltinGameId | null>(null);
  const [activeCustomGame, setActiveCustomGame] = useState<CustomGameManifest | null>(null);

  const [toast, setToast] = useState<string>('');
  const [swNeedRefresh, setSwNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const pendingJoinCodeRef = useRef<string | null>(parseJoinCodeFromUrl());

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 2800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Register PWA Service Worker
  useEffect(() => {
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setSwNeedRefresh(true);
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // dev mode without SW
    }
  }, []);

  // Online / offline browser events + auto-flush score queue
  useEffect(() => {
    const onOnline = async () => {
      setOnline(true);
      const count = await flushOfflineScoreQueue();
      if (count > 0) showToast(`已自动同步 ${count} 条离线成绩到 NAS 排行榜`);
    };
    const onOffline = () => {
      setOnline(false);
      setSocketConnected(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [showToast]);

  // Inspect PWA caches on startup
  useEffect(() => {
    inspectGameCaches()
      .then((info) => setCacheStatuses(info.statuses))
      .catch(() => undefined);
  }, []);

  // Boot auth & player check
  const bootstrapSession = useCallback(async () => {
    if (!navigator.onLine) {
      if (localStore.isLocallyUnlocked()) {
        setUnlocked(true);
        const cached = localStore.getCachedProfile();
        if (cached) setProfile(cached);
        else setShowProfileModal(true);
      }
      setBooting(false);
      return;
    }

    try {
      const status = await api.getAuthStatus();
      setAdminEnabled(status.adminEnabled);
      setAdminUnlocked(status.adminUnlocked);
      setOnlineCount(status.onlineCount);

      if (!status.passcodeRequired || status.unlocked) {
        localStore.setLocallyUnlocked(true);
        setUnlocked(true);

        const [meRes, catRes] = await Promise.all([
          api.getMe().catch(() => ({ ok: false, player: null, currentRoomCode: null })),
          api.getCatalog().catch(() => ({ ok: false, builtin: [], custom: [] })),
        ]);
        setCustomGames(catRes.custom || []);

        if (meRes.player) {
          localStore.setCachedProfile(meRes.player);
          setProfile(meRes.player);
        } else {
          setShowProfileModal(true);
        }

        const synced = await flushOfflineScoreQueue();
        if (synced > 0) showToast(`已自动同步 ${synced} 条离线成绩`);
      } else {
        setUnlocked(false);
      }
    } catch {
      // Network unreachable even though navigator.onLine is true
      if (localStore.isLocallyUnlocked()) {
        setOnline(false);
        setUnlocked(true);
      }
    } finally {
      setBooting(false);
    }
  }, [showToast]);

  useEffect(() => {
    bootstrapSession();
  }, [bootstrapSession]);

  // Connect Socket.IO whenever unlocked & profile exists & online
  useEffect(() => {
    if (!unlocked || !profile || !online) return;
    const sock = connectLobbySocket();

    const onConnect = async () => {
      setSocketConnected(true);
      const sub = await emitAck<{ ok: boolean; onlineCount: number; rooms: RoomSummary[]; currentRoomCode: string | null }>(
        sock,
        'lobby:subscribe'
      );
      if (sub.ok) {
        setOnlineCount(sub.onlineCount);
        setRooms(sub.rooms);
        // Priority: deep-link join code or rejoin active room
        const targetCode = pendingJoinCodeRef.current || sub.currentRoomCode;
        if (targetCode) {
          pendingJoinCodeRef.current = null;
          if (window.location.pathname.startsWith('/join/')) {
            window.history.replaceState({}, '', '/');
          }
          const joinRes = await emitAck<{ ok: boolean; room?: RoomSnapshot; error?: string }>(sock, 'room:join', {
            code: targetCode,
          });
          if (joinRes.ok && joinRes.room) {
            setActiveRoom(joinRes.room);
          } else if (joinRes.error) {
            showToast(joinRes.error);
          }
        }
      }
    };

    const onDisconnect = () => setSocketConnected(false);
    const onLobbyStats = (stats: LobbyStatsSnapshot) => {
      setOnlineCount(stats.onlineCount);
      setRooms(stats.rooms);
    };
    const onRoomState = (snap: RoomSnapshot) => {
      setActiveRoom(snap);
    };
    const onRoomChat = (msg: QuickChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-49), msg]);
    };
    const onRoomClosed = (payload: { reason?: string }) => {
      setActiveRoom(null);
      setChatMessages([]);
      showToast(payload?.reason || '房间已关闭');
    };
    const onRoomKicked = (payload: { reason?: string }) => {
      setActiveRoom(null);
      setChatMessages([]);
      showToast(payload?.reason || '你已被移出房间');
    };

    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('lobby:stats', onLobbyStats);
    sock.on('room:state', onRoomState);
    sock.on('room:chat', onRoomChat);
    sock.on('room:closed', onRoomClosed);
    sock.on('room:kicked', onRoomKicked);

    if (sock.connected) {
      onConnect();
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (!sock.connected) sock.connect();
        else sock.emit('lobby:subscribe');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('lobby:stats', onLobbyStats);
      sock.off('room:state', onRoomState);
      sock.off('room:chat', onRoomChat);
      sock.off('room:closed', onRoomClosed);
      sock.off('room:kicked', onRoomKicked);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [unlocked, profile, online, showToast]);

  const activeBgmTrack: BgmTrackId = activeRoom
    ? activeRoom.gameId
    : activeSoloGame
      ? activeSoloGame
      : activeCustomGame
        ? 'custom'
        : 'lobby';

  useEffect(() => {
    if (!unlocked) return;
    bgm.setTrack(activeBgmTrack);
  }, [unlocked, activeBgmTrack]);

  const toggleBgm = useCallback(() => {
    setBgmEnabled((prev) => {
      const next = !prev;
      bgm.setEnabled(next);
      showToast(next ? `🎵 背景音乐已开启：${getBgmTrackTitle(activeBgmTrack)}` : '🔇 背景音乐已关闭');
      return next;
    });
  }, [activeBgmTrack, showToast]);

  const changeBgmVolume = useCallback((vol: number) => {
    setBgmVolume(vol);
    bgm.setVolume(vol);
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('ngl_sound', next ? '1' : '0');
      return next;
    });
  };

  // Room actions
  const handleCreateRoom = async (gameId: BuiltinGameId) => {
    const sock = getLobbySocket();
    if (!sock || !sock.connected) {
      showToast('尚未连接 NAS 服务器，请稍候重试');
      return;
    }
    const res = await emitAck<{ ok: boolean; room?: RoomSnapshot; error?: string }>(sock, 'room:create', {
      gameId,
      isPublic: true,
    });
    if (res.ok && res.room) {
      setChatMessages([]);
      setActiveRoom(res.room);
    } else {
      showToast(res.error || '建房失败');
    }
  };

  const handleJoinRoom = async (code: string, spectate = false) => {
    const sock = getLobbySocket();
    if (!sock || !sock.connected) {
      showToast('尚未连接 NAS 服务器');
      return;
    }
    const res = await emitAck<{ ok: boolean; room?: RoomSnapshot; error?: string }>(sock, 'room:join', {
      code,
      spectate,
    });
    if (res.ok && res.room) {
      setChatMessages([]);
      setActiveRoom(res.room);
    } else {
      showToast(res.error || '加入房间失败');
    }
  };

  const handleLeaveRoom = async () => {
    const sock = getLobbySocket();
    if (sock?.connected) {
      await emitAck(sock, 'room:leave');
    }
    setActiveRoom(null);
    setChatMessages([]);
  };

  const handleSendAction = useCallback(
    async (action: Record<string, unknown>) => {
      const sock = getLobbySocket();
      if (!sock || !sock.connected) {
        return { ok: false, error: '连接已断开，正在重连...' };
      }
      const res = await emitAck<{ ok: boolean; error?: string }>(sock, 'game:action', action);
      if (!res.ok && res.error) showToast(res.error);
      return res;
    },
    [showToast]
  );

  // Loading state
  if (booting) {
    return (
      <div className="min-h-full flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        正在连接 NAS 游戏大厅...
      </div>
    );
  }

  // Passcode gate
  if (!unlocked) {
    return (
      <PasscodeGate
        offlineHint={!online}
        onUnlocked={() => {
          setUnlocked(true);
          bootstrapSession();
        }}
      />
    );
  }

  // Active Multiplayer Room View
  if (activeRoom && profile) {
    return (
      <>
        <RoomView
          room={activeRoom}
          me={profile}
          connected={socketConnected}
          bgmEnabled={bgmEnabled}
          bgmVolume={bgmVolume}
          soundEnabled={soundEnabled}
          chatMessages={chatMessages}
          onToggleBgm={toggleBgm}
          onChangeBgmVolume={changeBgmVolume}
          onToggleSound={toggleSound}
          onLeave={handleLeaveRoom}
          onToggleReady={() => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:ready').then((r) => !r.ok && r.error && showToast(r.error));
          }}
          onAddBot={() => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:addBot').then((r) => !r.ok && r.error && showToast(r.error));
          }}
          onKick={(targetId) => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:kick', { targetId }).then((r) => !r.ok && r.error && showToast(r.error));
          }}
          onUpdateOptions={(payload) => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:options', payload);
          }}
          onStart={() => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:start').then((r) => !r.ok && r.error && showToast(r.error));
          }}
          onResetToWaiting={() => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:reset');
          }}
          onSendAction={handleSendAction}
          onSendChat={(text) => {
            const s = getLobbySocket();
            if (s) emitAck(s, 'room:chat', { text });
          }}
        />
        {toast && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 rounded-full bg-slate-800/95 border border-slate-700 px-4 py-2 text-xs font-medium text-white shadow-xl">
            {toast}
          </div>
        )}
      </>
    );
  }

  // Active Solo Game View (works offline!)
  if (activeSoloGame && profile) {
    const manifest = GAME_MAP[activeSoloGame];
    const SoloComp = SOLO_GAMES[activeSoloGame];
    return (
      <div className="min-h-full flex flex-col bg-slate-950">
        <header className="sticky top-0 z-30 flex items-center justify-between px-3 py-2.5 bg-slate-900/95 border-b border-slate-800">
          <button
            onClick={() => setActiveSoloGame(null)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200"
          >
            <ArrowLeft className="w-4 h-4" />
            返回大厅
          </button>
          <div className="text-sm font-bold text-white">
            {manifest.icon} {manifest.name}
          </div>
          <div className="flex items-center gap-1.5">
            <AudioControls
              trackId={activeSoloGame}
              bgmEnabled={bgmEnabled}
              bgmVolume={bgmVolume}
              soundEnabled={soundEnabled}
              onToggleBgm={toggleBgm}
              onChangeBgmVolume={changeBgmVolume}
              onToggleSound={toggleSound}
            />
            <button
              onClick={() => {
                setLeaderboardGameId(activeSoloGame);
                setActiveSoloGame(null);
                setNavTab('leaderboard');
              }}
              className="p-2 rounded-xl bg-slate-800 text-amber-300"
              title="查看排行榜"
            >
              <Trophy className="w-4 h-4" />
            </button>
          </div>
        </header>
        <div className="flex-1 flex flex-col">
          <Suspense
            fallback={<div className="p-8 text-center text-sm text-slate-400">正在加载 {manifest.name}...</div>}
          >
            {SoloComp && (
              <SoloComp
                me={profile}
                soundEnabled={soundEnabled}
                onSubmitScore={async (score, meta) => {
                  const res = await submitOrQueueSoloScore(activeSoloGame, score, meta);
                  showToast(res.synced ? '成绩已上传至 NAS 排行榜' : '离线成绩已保存，联网后自动上传');
                  return res;
                }}
                onOpenLeaderboard={() => {
                  setLeaderboardGameId(activeSoloGame);
                  setActiveSoloGame(null);
                  setNavTab('leaderboard');
                }}
              />
            )}
          </Suspense>
        </div>
        {toast && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 rounded-full bg-slate-800/95 border border-slate-700 px-4 py-2 text-xs text-white shadow-xl">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // Active Custom External H5 Game View
  if (activeCustomGame && profile) {
    return (
      <CustomGameView
        game={activeCustomGame}
        me={profile}
        bgmEnabled={bgmEnabled}
        bgmVolume={bgmVolume}
        soundEnabled={soundEnabled}
        onToggleBgm={toggleBgm}
        onChangeBgmVolume={changeBgmVolume}
        onToggleSound={toggleSound}
        onBack={() => setActiveCustomGame(null)}
        onSubmitScore={async (score) => {
          const res = await submitOrQueueSoloScore(activeCustomGame.id, score);
          showToast(res.synced ? '分数已上传 NAS 排行榜' : '分数已离线暂存');
          return res;
        }}
        onOpenLeaderboard={() => {
          setLeaderboardGameId(activeCustomGame.id);
          setActiveCustomGame(null);
          setNavTab('leaderboard');
        }}
      />
    );
  }

  const avatarPreset = getAvatarPreset(profile?.avatar || 'fox');

  return (
    <div className="min-h-full flex flex-col bg-slate-950">
      {/* Top App Bar */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur border-b border-slate-900 px-4 py-3">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="logo" className="w-9 h-9 rounded-xl shadow" />
            <div>
              <h1 className="text-base font-black tracking-tight text-white leading-none">NAS 游戏大厅</h1>
              <p className="text-[11px] text-slate-400 mt-0.5">手机 PWA · 局域网/公网联机</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <AudioControls
              trackId="lobby"
              bgmEnabled={bgmEnabled}
              bgmVolume={bgmVolume}
              soundEnabled={soundEnabled}
              onToggleBgm={toggleBgm}
              onChangeBgmVolume={changeBgmVolume}
              onToggleSound={toggleSound}
            />
            <button
              onClick={() => setShowProfileModal(true)}
              className="flex items-center gap-2 rounded-2xl bg-slate-900 border border-slate-800 pl-1.5 pr-3 py-1 active:scale-95"
            >
              <span
                className={`w-7 h-7 rounded-xl bg-gradient-to-br ${avatarPreset.bg} flex items-center justify-center text-base`}
              >
                {avatarPreset.emoji}
              </span>
              <span className="text-xs font-semibold text-white max-w-[84px] truncate">
                {profile?.nickname || '设置昵称'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* PWA New Version Banner */}
      {swNeedRefresh && (
        <div className="bg-indigo-600 px-4 py-2 text-xs text-white flex items-center justify-between">
          <span>发现 NAS 大厅新版本或新游戏，点击刷新即可生效</span>
          <button
            onClick={() => updateSwRef.current?.(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-white/20 px-2.5 py-1 font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            立即更新
          </button>
        </div>
      )}

      {/* Main Content Container */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 pt-4">
        {navTab === 'lobby' && (
          <LobbyView
            online={online}
            onlineCount={onlineCount}
            rooms={rooms}
            customGames={customGames}
            cacheStatuses={cacheStatuses}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onLaunchSolo={(id) => setActiveSoloGame(id)}
            onLaunchCustom={(cg) => setActiveCustomGame(cg)}
          />
        )}

        {navTab === 'leaderboard' && (
          <LeaderboardView initialGameId={leaderboardGameId} customGames={customGames} />
        )}

        {navTab === 'cache' && (
          <CacheManagerView
            online={online}
            onCacheUpdated={setCacheStatuses}
            onSyncComplete={(count) => showToast(count > 0 ? `已同步 ${count} 条成绩` : '没有待同步成绩')}
          />
        )}

        {navTab === 'admin' && (
          <AdminView
            adminEnabled={adminEnabled}
            adminUnlocked={adminUnlocked}
            onAdminUnlocked={() => setAdminUnlocked(true)}
          />
        )}
      </main>

      {/* Bottom Mobile Navigation Bar */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-slate-900/95 backdrop-blur border-t border-slate-800 pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-2xl mx-auto grid grid-cols-4">
          {[
            { id: 'lobby' as const, label: '游戏大厅', icon: Gamepad2 },
            { id: 'leaderboard' as const, label: '排行榜', icon: Trophy },
            { id: 'cache' as const, label: '离线缓存', icon: HardDrive },
            { id: 'admin' as const, label: '管理后台', icon: Shield },
          ].map((item) => {
            const Icon = item.icon;
            const active = navTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setNavTab(item.id)}
                className={`flex flex-col items-center justify-center py-2.5 gap-1 text-[11px] font-semibold transition ${
                  active ? 'text-indigo-400' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Profile Setup / Edit Modal */}
      {showProfileModal && (
        <ProfileModal
          initialProfile={profile}
          dismissible={Boolean(profile)}
          onClose={() => setShowProfileModal(false)}
          onSaved={(saved) => {
            setProfile(saved);
            setShowProfileModal(false);
            const sock = getLobbySocket();
            if (sock?.connected) {
              sock.emit('player:refresh', { nickname: saved.nickname, avatar: saved.avatar });
            }
          }}
        />
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 rounded-full bg-slate-800/95 border border-slate-700 px-4 py-2 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
