import React, { useMemo, useState } from 'react';
import {
  CATEGORY_LABELS,
  GAME_CATALOG,
  GAME_MAP,
  type BuiltinGameId,
  type CustomGameManifest,
  type GameCategory,
  type GameManifest,
  type RoomSummary,
} from '@nas-lobby/shared';
import { CheckCircle2, DoorOpen, Eye, Play, Plus, Search, Users, WifiOff } from 'lucide-react';
import type { GameCacheStatus } from '../lib/pwaCache';

interface LobbyViewProps {
  online: boolean;
  onlineCount: number;
  rooms: RoomSummary[];
  customGames: CustomGameManifest[];
  cacheStatuses: Record<string, GameCacheStatus>;
  onCreateRoom: (gameId: BuiltinGameId) => void;
  onJoinRoom: (code: string, spectate?: boolean) => void;
  onLaunchSolo: (gameId: BuiltinGameId) => void;
  onLaunchCustom: (game: CustomGameManifest) => void;
}

const CATEGORIES: Array<GameCategory | 'all'> = ['all', 'board', 'party', 'realtime', 'solo'];

export const LobbyView: React.FC<LobbyViewProps> = ({
  online,
  onlineCount,
  rooms,
  customGames,
  cacheStatuses,
  onCreateRoom,
  onJoinRoom,
  onLaunchSolo,
  onLaunchCustom,
}) => {
  const [category, setCategory] = useState<GameCategory | 'all'>('all');
  const [joinCode, setJoinCode] = useState('');
  const [query, setQuery] = useState('');
  const [selectedGame, setSelectedGame] = useState<GameManifest | null>(null);

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GAME_CATALOG.filter((g) => {
      if (category !== 'all' && g.category !== category) return false;
      if (!q) return true;
      return g.name.toLowerCase().includes(q) || g.summary.toLowerCase().includes(q);
    });
  }, [category, query]);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    onJoinRoom(joinCode.trim(), false);
  };

  return (
    <div className="space-y-5 pb-24">
      {/* Quick Join + Status */}
      <div className="rounded-3xl bg-gradient-to-br from-indigo-600/25 via-purple-600/20 to-slate-900 border border-indigo-500/25 p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            {online ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-emerald-300 font-medium">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                NAS 在线 · {onlineCount} 人在线
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 text-amber-300 font-medium">
                <WifiOff className="w-3.5 h-3.5" />
                离线模式 · 单人游戏畅玩
              </span>
            )}
          </div>
          <span className="text-slate-400">内置 {GAME_CATALOG.length} 款</span>
        </div>

        <form onSubmit={handleJoinSubmit} className="flex gap-2">
          <input
            type="tel"
            inputMode="numeric"
            maxLength={6}
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, ''))}
            placeholder="输入 4 位房号快速进房"
            disabled={!online}
            className="flex-1 rounded-2xl bg-slate-950/90 border border-slate-700/80 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!online || !joinCode.trim()}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-500 hover:bg-indigo-400 px-4 py-2.5 text-sm font-semibold text-white active:scale-95 disabled:opacity-40 transition"
          >
            <DoorOpen className="w-4 h-4" />
            加入
          </button>
        </form>
      </div>

      {/* Live Public Rooms */}
      {online && rooms.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-400" />
              活跃公开房间 ({rooms.length})
            </h2>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {rooms.map((room) => {
              const g = GAME_MAP[room.gameId];
              const isPlaying = room.status === 'playing';
              return (
                <div
                  key={room.code}
                  className="min-w-[225px] rounded-2xl bg-slate-900 border border-slate-800 p-3.5 flex flex-col justify-between gap-3 shrink-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-2xl">{g.icon}</span>
                      <div>
                        <div className="text-sm font-bold text-white leading-tight">{g.name}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">房主：{room.hostName}</div>
                      </div>
                    </div>
                    <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold text-indigo-300">
                      #{room.code}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400">
                      {room.playerCount}/{room.maxPlayers} 人 · {isPlaying ? '对战中' : '等待中'}
                    </span>
                    <button
                      onClick={() => onJoinRoom(room.code, isPlaying)}
                      className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-white active:scale-95 ${
                        isPlaying ? 'bg-slate-700' : 'bg-emerald-600'
                      }`}
                    >
                      {isPlaying ? <Eye className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {isPlaying ? '观战' : '加入'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Search + Category Tabs */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索小游戏（如 UNO、斗地主、狼人杀、2048...）"
            className="w-full rounded-2xl bg-slate-900 border border-slate-800 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'bg-indigo-500 text-white shadow-md shadow-indigo-500/25'
                    : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Built-in 18 Games Grid */}
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {filteredGames.map((game) => {
          const cached = cacheStatuses[game.id]?.cached;
          const disabledOffline = !online && !game.supportsOffline;
          return (
            <button
              key={game.id}
              onClick={() => setSelectedGame(game)}
              className={`group relative text-left rounded-3xl bg-slate-900/90 border border-slate-800 p-3.5 flex flex-col justify-between gap-2.5 transition active:scale-[0.98] hover:border-indigo-500/50 ${
                disabledOffline ? 'opacity-55' : ''
              }`}
            >
              <div className="flex items-start justify-between">
                <div
                  className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${game.accent} flex items-center justify-center text-2xl shadow-lg`}
                >
                  {game.icon}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {game.minPlayers === game.maxPlayers
                      ? `${game.minPlayers}人`
                      : `${game.minPlayers}-${game.maxPlayers}人`}
                  </span>
                  {cached && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                      已缓存
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="font-bold text-sm text-white group-hover:text-indigo-300 transition">
                  {game.name}
                </div>
                <p className="text-[11px] text-slate-400 line-clamp-2 mt-1 leading-relaxed">
                  {game.summary}
                </p>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {game.supportsOffline && (
                  <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    离线可玩
                  </span>
                )}
                {game.supportsBots && (
                  <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                    含AI
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </section>

      {/* External Mounted NAS H5 Games */}
      {customGames.length > 0 && (
        <section className="space-y-2.5 pt-2">
          <h2 className="text-sm font-bold text-white px-1">NAS 外置挂载小游戏 ({customGames.length})</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {customGames.map((cg) => (
              <button
                key={cg.id}
                onClick={() => onLaunchCustom(cg)}
                className="text-left rounded-3xl bg-slate-900 border border-dashed border-indigo-500/40 p-3.5 space-y-2 active:scale-[0.98]"
              >
                <div className="text-2xl">{cg.icon}</div>
                <div className="font-bold text-sm text-white">{cg.name}</div>
                <p className="text-[11px] text-slate-400 line-clamp-2">{cg.summary}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Game Detail / Launch Bottom Sheet */}
      {selectedGame && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3"
          onClick={() => setSelectedGame(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3.5">
              <div
                className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${selectedGame.accent} flex items-center justify-center text-3xl shadow-lg shrink-0`}
              >
                {selectedGame.icon}
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">{selectedGame.name}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{selectedGame.summary}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-1.5">
              <div className="text-xs font-semibold text-slate-300">玩法要点</div>
              <ul className="space-y-1 text-xs text-slate-400 list-disc pl-4">
                {selectedGame.rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="flex gap-2.5">
              <button
                onClick={() => setSelectedGame(null)}
                className="px-4 py-3 rounded-2xl bg-slate-800 text-sm font-semibold text-slate-300"
              >
                取消
              </button>
              {selectedGame.syncMode === 'solo' ? (
                <button
                  onClick={() => {
                    const id = selectedGame.id;
                    setSelectedGame(null);
                    onLaunchSolo(id);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3 text-sm font-bold text-white shadow-lg active:scale-[0.98]"
                >
                  <Play className="w-4 h-4" />
                  立即开始（支持离线）
                </button>
              ) : (
                <button
                  disabled={!online}
                  onClick={() => {
                    const id = selectedGame.id;
                    setSelectedGame(null);
                    onCreateRoom(id);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3 text-sm font-bold text-white shadow-lg active:scale-[0.98] disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" />
                  {online ? '创建联机房间' : '需连接 NAS 才能联机'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
