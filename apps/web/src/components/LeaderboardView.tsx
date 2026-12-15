import React, { useEffect, useState } from 'react';
import {
  GAME_CATALOG,
  GAME_MAP,
  getAvatarPreset,
  type CustomGameManifest,
  type MatchRecordEntry,
  type SoloScoreEntry,
} from '@nas-lobby/shared';
import { History, Medal, Trophy } from 'lucide-react';
import { api } from '../lib/api';

interface LeaderboardViewProps {
  initialGameId?: string;
  customGames: CustomGameManifest[];
}

const SOLO_GAMES = GAME_CATALOG.filter((g) => g.syncMode === 'solo');

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({ initialGameId, customGames }) => {
  const [tab, setTab] = useState<'solo' | 'matches'>('solo');
  const [selectedGame, setSelectedGame] = useState(initialGameId || SOLO_GAMES[0].id);
  const [scope, setScope] = useState<'all' | 'today'>('all');
  const [entries, setEntries] = useState<SoloScoreEntry[]>([]);
  const [matches, setMatches] = useState<MatchRecordEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const allRankable = [
    ...SOLO_GAMES.map((g) => ({ id: g.id as string, name: g.name, icon: g.icon, unit: g.scoreUnit || '分' })),
    ...customGames.map((c) => ({ id: c.id, name: c.name, icon: c.icon, unit: c.scoreUnit || '分' })),
  ];

  const activeMeta = allRankable.find((g) => g.id === selectedGame) || allRankable[0];

  useEffect(() => {
    setLoading(true);
    if (tab === 'solo') {
      api
        .getLeaderboard(selectedGame, scope)
        .then((res) => setEntries(res.entries))
        .catch(() => setEntries([]))
        .finally(() => setLoading(false));
    } else {
      api
        .getMatches()
        .then((res) => setMatches(res.matches))
        .catch(() => setMatches([]))
        .finally(() => setLoading(false));
    }
  }, [tab, selectedGame, scope]);

  return (
    <div className="space-y-4 pb-24">
      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-900 border border-slate-800">
        <button
          onClick={() => setTab('solo')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition ${
            tab === 'solo' ? 'bg-indigo-500 text-white' : 'text-slate-400'
          }`}
        >
          <Trophy className="w-4 h-4" />
          单人冲榜
        </button>
        <button
          onClick={() => setTab('matches')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition ${
            tab === 'matches' ? 'bg-indigo-500 text-white' : 'text-slate-400'
          }`}
        >
          <History className="w-4 h-4" />
          联机战绩
        </button>
      </div>

      {tab === 'solo' ? (
        <div className="space-y-3">
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {allRankable.map((g) => (
              <button
                key={g.id}
                onClick={() => setSelectedGame(g.id)}
                className={`px-3.5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap border ${
                  selectedGame === g.id
                    ? 'bg-indigo-500/20 border-indigo-500 text-indigo-200'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                {g.icon} {g.name}
              </button>
            ))}
          </div>

          <div className="flex justify-end gap-1.5">
            {(['all', 'today'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setScope(s)}
                className={`px-3 py-1 rounded-full text-xs font-semibold ${
                  scope === s ? 'bg-slate-700 text-white' : 'bg-slate-900 text-slate-500'
                }`}
              >
                {s === 'all' ? '历史总榜' : '今日榜单'}
              </button>
            ))}
          </div>

          <div className="rounded-3xl bg-slate-900 border border-slate-800 divide-y divide-slate-800/80 overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">加载中...</div>
            ) : entries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">暂无上榜纪录，快去抢占榜一！</div>
            ) : (
              entries.map((entry, idx) => {
                const av = getAvatarPreset(entry.avatar);
                return (
                  <div key={entry.id} className="flex items-center justify-between px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                          idx === 0
                            ? 'bg-amber-400 text-slate-950'
                            : idx === 1
                              ? 'bg-slate-300 text-slate-950'
                              : idx === 2
                                ? 'bg-amber-700 text-white'
                                : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {idx + 1}
                      </div>
                      <div className={`w-9 h-9 rounded-xl bg-gradient-to-br ${av.bg} flex items-center justify-center text-lg`}>
                        {av.emoji}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{entry.nickname}</div>
                        <div className="text-[10px] text-slate-500">
                          {new Date(entry.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-black text-indigo-300">
                        {entry.score}
                        <span className="text-[11px] font-normal text-slate-400 ml-0.5">{activeMeta.unit}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">加载中...</div>
          ) : matches.length === 0 ? (
            <div className="rounded-3xl bg-slate-900 border border-slate-800 p-8 text-center text-xs text-slate-500">
              还没有联机对局记录，快邀好友建房开一局！
            </div>
          ) : (
            matches.map((m) => {
              const g = GAME_MAP[m.gameId as keyof typeof GAME_MAP];
              return (
                <div key={m.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">{g?.icon || '🎮'}</span>
                      <span className="font-bold text-sm text-white">{g?.name || m.gameId}</span>
                      <span className="text-[11px] text-slate-500 font-mono">#{m.roomCode}</span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {new Date(m.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div className="text-xs text-amber-300 flex items-center gap-1.5">
                    <Medal className="w-3.5 h-3.5 shrink-0" />
                    {m.summary}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.players.map((p) => {
                      const won = m.winnerIds.includes(p.id);
                      return (
                        <span
                          key={p.id}
                          className={`rounded-lg px-2 py-0.5 text-[11px] ${
                            won ? 'bg-amber-500/20 text-amber-200 font-semibold' : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {won ? '🏆 ' : ''}
                          {p.nickname}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
