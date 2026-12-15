import React, { useEffect, useMemo, useRef } from 'react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type ReactionRoundType = 'green_light' | 'stroop' | 'target';
type StroopColor = 'red' | 'blue' | 'green' | 'yellow';
type StroopAskMode = 'ink' | 'word';
type ReactionPhase = 'waiting' | 'active' | 'summary';

interface ReactionPlayerView {
  playerId: string;
  nickname: string;
  avatar: string;
  score: number;
  bestMs: number | null;
  avgMs: number | null;
  firstPlaces: number;
}

interface RoundResponseView {
  playerId: string;
  status: 'ok' | 'early' | 'wrong' | 'timeout';
  reactionMs: number | null;
  delta: number;
  isFirst: boolean;
  respondedAt: number;
}

interface ReactionPkView {
  totalRounds: number;
  roundIndex: number;
  roundSeq: number;
  phase: ReactionPhase;
  type: ReactionRoundType;
  stroop: {
    wordColor: StroopColor;
    inkColor: StroopColor;
    askMode: StroopAskMode;
    correctColor?: StroopColor;
  } | null;
  target: {
    tx: number;
    ty: number;
  } | null;
  activeElapsedMs: number;
  summaryLeftMs: number;
  players: ReactionPlayerView[];
  responses: Record<string, RoundResponseView>;
}

const COLOR_META: Record<
  StroopColor,
  { label: string; hex: string; btnClass: string; badgeClass: string }
> = {
  red: {
    label: '红',
    hex: '#ef4444',
    btnClass: 'bg-red-500 hover:bg-red-400 active:scale-95 border-red-300/60 text-white shadow-red-600/30',
    badgeClass: 'text-red-400',
  },
  blue: {
    label: '蓝',
    hex: '#3b82f6',
    btnClass: 'bg-blue-500 hover:bg-blue-400 active:scale-95 border-blue-300/60 text-white shadow-blue-600/30',
    badgeClass: 'text-blue-400',
  },
  green: {
    label: '绿',
    hex: '#22c55e',
    btnClass: 'bg-emerald-500 hover:bg-emerald-400 active:scale-95 border-emerald-300/60 text-white shadow-emerald-600/30',
    badgeClass: 'text-emerald-400',
  },
  yellow: {
    label: '黄',
    hex: '#facc15',
    btnClass: 'bg-amber-400 hover:bg-amber-300 active:scale-95 border-amber-200/70 text-slate-950 shadow-amber-500/30',
    badgeClass: 'text-amber-300',
  },
};

const COLOR_ORDER: StroopColor[] = ['red', 'blue', 'green', 'yellow'];

const MODE_LABELS: Record<ReactionRoundType, { icon: string; name: string }> = {
  green_light: { icon: '🚦', name: '绿灯抢拍' },
  stroop: { icon: '🎨', name: '色字陷阱' },
  target: { icon: '🎯', name: '极速靶心' },
};

export default function ReactionPkGame({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}: MultiplayerGameProps) {
  const state = room.gameState as ReactionPkView | null;

  const lastTappedRoundRef = useRef<number>(-1);
  const prevPhaseRef = useRef<string>('');
  const prevMyRespRoundRef = useRef<number>(-1);
  const prevStatusRef = useRef<string>(room.status);

  // Sound cues on phase & response transitions
  useEffect(() => {
    if (!state) return;
    if (state.phase === 'active' && prevPhaseRef.current !== 'active') {
      playSound('alert', soundEnabled);
    }
    prevPhaseRef.current = state.phase;

    const myResp = state.responses[me.id];
    if (myResp && prevMyRespRoundRef.current !== state.roundSeq) {
      prevMyRespRoundRef.current = state.roundSeq;
      if (myResp.status === 'ok') {
        playSound('pop', soundEnabled);
      } else if (myResp.status === 'early' || myResp.status === 'wrong') {
        playSound('lose', soundEnabled);
      }
    }
  }, [state, me.id, soundEnabled]);

  // Reset local round refs on rematch
  useEffect(() => {
    if (prevStatusRef.current !== 'playing' && room.status === 'playing') {
      lastTappedRoundRef.current = -1;
      prevMyRespRoundRef.current = -1;
      prevPhaseRef.current = '';
    }
    if (prevStatusRef.current !== 'finished' && room.status === 'finished') {
      const won = room.winnerIds?.includes(me.id);
      playSound(won ? 'win' : 'lose', soundEnabled);
    }
    prevStatusRef.current = room.status;
  }, [room.status, room.winnerIds, me.id, soundEnabled]);

  const sortedStandings = useMemo(() => {
    if (!state) return [];
    return [...state.players].sort((a, b) => b.score - a.score);
  }, [state]);

  const sortedRoundResponses = useMemo(() => {
    if (!state) return [];
    return state.players
      .map((p) => ({
        player: p,
        resp: state.responses[p.playerId],
      }))
      .sort((a, b) => {
        const ra = a.resp;
        const rb = b.resp;
        const rank = (r?: RoundResponseView) => {
          if (!r) return 4;
          if (r.status === 'ok') return 0;
          if (r.status === 'timeout') return 1;
          if (r.status === 'wrong') return 2;
          return 3; // early
        };
        const diff = rank(ra) - rank(rb);
        if (diff !== 0) return diff;
        if (ra?.status === 'ok' && rb?.status === 'ok') {
          return (ra.reactionMs ?? 9999) - (rb.reactionMs ?? 9999);
        }
        return b.player.score - a.player.score;
      });
  }, [state]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在初始化反应力测试仪...
      </div>
    );
  }

  const myResponse = state.responses[me.id];
  const canInteract =
    !isSpectator &&
    room.status === 'playing' &&
    state.phase !== 'summary' &&
    !myResponse &&
    lastTappedRoundRef.current !== state.roundSeq;

  const triggerTap = (extra: Record<string, unknown> = {}) => {
    if (!canInteract) return;
    lastTappedRoundRef.current = state.roundSeq;
    void sendAction({ type: 'tap', ...extra });
  };

  const modeInfo = MODE_LABELS[state.type];
  const respondedCount = Object.keys(state.responses).length;

  return (
    <div className="flex-1 flex flex-col p-3 gap-2.5 select-none max-w-xl w-full mx-auto">
      {/* Round Header */}
      <div className="flex items-center justify-between rounded-2xl bg-slate-900/90 border border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-lg">{modeInfo.icon}</span>
          <div>
            <div className="text-sm font-extrabold text-white">{modeInfo.name}</div>
            <div className="text-[11px] text-slate-400">
              第 {state.roundIndex + 1} / {state.totalRounds} 回合
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="rounded-xl bg-slate-800/90 px-2.5 py-1 text-xs font-bold text-slate-200 tabular-nums">
            已响应 {respondedCount}/{state.players.length}
          </div>
        </div>
      </div>

      {/* Huge Zero-Latency Interactive Stage */}
      <div className="game-surface relative flex-1 min-h-[340px] flex flex-col rounded-3xl overflow-hidden border border-slate-700/80 bg-slate-950 shadow-2xl">
        {/* SUMMARY OVERLAY */}
        {state.phase === 'summary' ? (
          <div className="flex-1 flex flex-col justify-between p-4 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 px-3 py-0.5 text-xs font-bold text-indigo-300">
                第 {state.roundIndex + 1} 回合结算
              </div>
              <h3 className="text-lg font-black text-white">
                {modeInfo.icon} {modeInfo.name} 成绩单
              </h3>
              {state.type === 'stroop' && state.stroop?.correctColor && (
                <div className="text-xs text-slate-300">
                  正确答案：
                  <span className={`font-black ${COLOR_META[state.stroop.correctColor].badgeClass}`}>
                    【{COLOR_META[state.stroop.correctColor].label}】
                  </span>
                </div>
              )}
            </div>

            <div className="my-3 space-y-2 overflow-y-auto max-h-[240px]">
              {sortedRoundResponses.map(({ player, resp }, idx) => (
                <div
                  key={player.playerId}
                  className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 border ${
                    player.playerId === me.id
                      ? 'bg-indigo-500/15 border-indigo-400/45'
                      : 'bg-slate-900/90 border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-black text-slate-500 w-4">
                      {idx === 0 && resp?.status === 'ok' ? '🥇' : idx + 1}
                    </span>
                    <span className="font-bold text-sm text-white truncate">{player.nickname}</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 tabular-nums">
                    {resp?.status === 'ok' ? (
                      <>
                        <span className="font-mono text-sm font-black text-emerald-300">
                          {resp.reactionMs} ms ⚡
                        </span>
                        <span className="rounded-lg bg-emerald-500/20 px-2 py-0.5 text-xs font-extrabold text-emerald-300">
                          +{resp.delta}
                        </span>
                      </>
                    ) : resp?.status === 'early' ? (
                      <span className="rounded-lg bg-rose-500/20 px-2.5 py-0.5 text-xs font-extrabold text-rose-300">
                        🚫 抢跑 {resp.delta}
                      </span>
                    ) : resp?.status === 'wrong' ? (
                      <span className="rounded-lg bg-rose-500/20 px-2.5 py-0.5 text-xs font-extrabold text-rose-300">
                        ❌ 答错 {resp.delta}
                      </span>
                    ) : (
                      <span className="rounded-lg bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-400">
                        ⌛ 超时 +0
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="text-center text-xs text-slate-400">
              {state.roundIndex + 1 >= state.totalRounds
                ? '正在汇总最终排名...'
                : `即将进入第 ${state.roundIndex + 2} 回合...`}
            </div>
          </div>
        ) : myResponse ? (
          /* ALREADY RESPONDED THIS ROUND */
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-slate-900 to-slate-950 gap-3">
            {myResponse.status === 'ok' ? (
              <>
                <div className="text-5xl">⚡</div>
                <div className="font-mono text-5xl font-black text-emerald-400 tabular-nums tracking-tight">
                  {myResponse.reactionMs} <span className="text-2xl">ms</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3.5 py-1 text-sm font-black text-emerald-300">
                    +{myResponse.delta} 分
                  </span>
                  {myResponse.isFirst && (
                    <span className="rounded-full bg-amber-500/25 border border-amber-400/50 px-3 py-1 text-xs font-black text-amber-300">
                      🥇 全场最快 +30
                    </span>
                  )}
                </div>
              </>
            ) : myResponse.status === 'early' ? (
              <>
                <div className="text-5xl">🚫</div>
                <div className="text-2xl font-black text-rose-400">抢跑犯规!</div>
                <div className="rounded-full bg-rose-500/20 border border-rose-400/40 px-4 py-1 text-sm font-extrabold text-rose-300">
                  {myResponse.delta} 分
                </div>
              </>
            ) : (
              <>
                <div className="text-5xl">❌</div>
                <div className="text-2xl font-black text-rose-400">点错颜色啦!</div>
                <div className="rounded-full bg-rose-500/20 border border-rose-400/40 px-4 py-1 text-sm font-extrabold text-rose-300">
                  {myResponse.delta} 分
                </div>
              </>
            )}
            <div className="text-xs text-slate-400 mt-2 animate-pulse">
              等待其他玩家完成 ({respondedCount}/{state.players.length})...
            </div>
          </div>
        ) : state.type === 'green_light' ? (
          /* MODE 1: GREEN LIGHT */
          <button
            type="button"
            disabled={isSpectator || room.status !== 'playing'}
            onPointerDown={(e) => {
              e.preventDefault();
              triggerTap();
            }}
            className={`game-surface flex-1 w-full flex flex-col items-center justify-center p-6 text-center transition-colors duration-75 ${
              state.phase === 'waiting'
                ? 'bg-gradient-to-br from-rose-700 via-red-800 to-rose-950 active:brightness-110'
                : 'bg-gradient-to-br from-emerald-400 via-green-500 to-teal-600 active:brightness-110'
            }`}
          >
            {state.phase === 'waiting' ? (
              <>
                <div className="w-24 h-24 rounded-full bg-red-500/35 border-4 border-red-300/60 flex items-center justify-center text-5xl shadow-[0_0_40px_rgba(244,63,94,0.6)] animate-pulse">
                  ✋
                </div>
                <div className="mt-5 text-3xl font-black text-white tracking-wide">
                  准备... 别动!
                </div>
                <div className="mt-2 text-sm font-semibold text-rose-200/90">
                  变绿瞬间立刻拍下屏幕 · 提前拍扣 30 分
                </div>
              </>
            ) : (
              <>
                <div className="w-28 h-28 rounded-full bg-white/25 border-4 border-white flex items-center justify-center text-6xl shadow-[0_0_55px_rgba(255,255,255,0.7)] scale-105">
                  ⚡
                </div>
                <div className="mt-5 text-4xl font-black text-slate-950 tracking-wider">
                  快点拍!!
                </div>
                <div className="mt-2 text-sm font-extrabold text-emerald-950/80">
                  点哪里都可以 · 越快分越高!
                </div>
              </>
            )}
          </button>
        ) : state.type === 'stroop' ? (
          /* MODE 2: STROOP COLOR TRAP */
          state.phase === 'waiting' || !state.stroop ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-violet-950 via-slate-950 to-indigo-950">
              <div className="text-5xl animate-bounce">🎨</div>
              <div className="mt-4 text-2xl font-black text-white">色字陷阱即将出题...</div>
              <div className="mt-2 text-xs text-slate-300">
                看清要求选【字体颜色】还是【文字含义】！
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between p-4 bg-gradient-to-b from-slate-900 to-slate-950 gap-3">
              {/* Prompt */}
              <div className="text-center space-y-2">
                <div
                  className={`inline-block rounded-2xl px-4 py-1.5 text-base font-black border shadow-lg ${
                    state.stroop.askMode === 'ink'
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                  }`}
                >
                  {state.stroop.askMode === 'ink'
                    ? '点击字体的【颜色】'
                    : '点击文字的【含义】'}
                </div>

                {/* Big Stroop Character */}
                <div className="py-4 rounded-3xl bg-slate-950/90 border border-slate-800 shadow-inner">
                  <span
                    className="text-7xl sm:text-8xl font-black tracking-widest select-none"
                    style={{
                      color: COLOR_META[state.stroop.inkColor].hex,
                      textShadow: `0 0 28px ${COLOR_META[state.stroop.inkColor].hex}66`,
                    }}
                  >
                    {COLOR_META[state.stroop.wordColor].label}
                  </span>
                </div>
              </div>

              {/* 4 Giant Color Buttons */}
              <div className="grid grid-cols-2 gap-3">
                {COLOR_ORDER.map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={isSpectator || room.status !== 'playing'}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      triggerTap({ color: c });
                    }}
                    className={`game-surface h-20 rounded-2xl border-2 text-2xl font-black shadow-xl transition-transform ${COLOR_META[c].btnClass}`}
                  >
                    {COLOR_META[c].label}
                  </button>
                ))}
              </div>
            </div>
          )
        ) : (
          /* MODE 3: FLOATING TARGET BULLSEYE */
          <div
            onPointerDown={(e) => {
              if (state.phase === 'waiting') {
                e.preventDefault();
                triggerTap({ hit: false });
              }
            }}
            className={`game-surface relative flex-1 w-full overflow-hidden ${
              state.phase === 'waiting'
                ? 'bg-gradient-to-br from-slate-900 via-rose-950/40 to-slate-950'
                : 'bg-gradient-to-br from-slate-950 via-indigo-950/50 to-slate-950'
            }`}
          >
            {/* Subtle radar grid */}
            <div
              className="pointer-events-none absolute inset-0 opacity-20"
              style={{
                backgroundImage:
                  'radial-gradient(circle at center, rgba(56,189,248,0.4) 1px, transparent 1px)',
                backgroundSize: '28px 28px',
              }}
            />

            {state.phase === 'waiting' || !state.target ? (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <div className="w-24 h-24 rounded-full border-2 border-dashed border-rose-400/50 flex items-center justify-center text-4xl animate-spin [animation-duration:6s]">
                  🎯
                </div>
                <div className="mt-4 text-2xl font-black text-white">瞄准准备... 别提前点!</div>
                <div className="mt-1 text-xs text-rose-300/90">
                  靶心出现瞬间立刻戳中它 · 提前乱点扣 30 分
                </div>
              </div>
            ) : (
              <>
                <div className="pointer-events-none absolute top-3 inset-x-0 text-center text-xs font-bold text-cyan-300">
                  🎯 快戳发光靶心!!
                </div>
                <button
                  type="button"
                  disabled={isSpectator || room.status !== 'playing'}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    triggerTap({ hit: true });
                  }}
                  style={{
                    left: `${state.target.tx * 100}%`,
                    top: `${state.target.ty * 100}%`,
                  }}
                  className="game-surface absolute -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full flex items-center justify-center active:scale-90 transition-transform"
                >
                  <span className="absolute inset-0 rounded-full bg-rose-500/40 animate-ping" />
                  <span className="relative w-16 h-16 rounded-full bg-gradient-to-br from-rose-500 to-orange-500 border-4 border-white shadow-[0_0_30px_rgba(244,63,94,0.9)] flex items-center justify-center">
                    <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center">
                      <span className="w-3 h-3 rounded-full bg-rose-600" />
                    </span>
                  </span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Live Overall Leaderboard Strip */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-2.5">
        <div className="flex items-center justify-between px-1 mb-1.5">
          <span className="text-[11px] font-bold text-slate-400">实时总分榜</span>
          <span className="text-[11px] text-slate-500">手速越快分越高 · 抢跑扣分</span>
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {sortedStandings.map((p, idx) => (
            <div
              key={p.playerId}
              className={`shrink-0 rounded-xl px-3 py-1.5 border flex items-center gap-2 ${
                p.playerId === me.id
                  ? 'bg-indigo-500/15 border-indigo-400/50'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <span className="text-xs font-black text-slate-400">#{idx + 1}</span>
              <div>
                <div className="text-xs font-bold text-white max-w-[76px] truncate">
                  {p.nickname}
                </div>
                <div className="text-[10px] text-slate-400 tabular-nums">
                  {p.bestMs !== null ? `最快 ${p.bestMs}ms` : '待测速'}
                </div>
              </div>
              <div className="text-sm font-black text-amber-300 tabular-nums ml-1">
                {p.score}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
