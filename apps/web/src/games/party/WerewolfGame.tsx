import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import {
  Check,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  FlaskConical,
  MessageSquare,
  Moon,
  Send,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Trophy,
  Vote,
} from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type WerewolfRole = 'wolf' | 'seer' | 'witch' | 'hunter' | 'villager';
type WerewolfPhase =
  | 'night_wolf'
  | 'night_seer'
  | 'night_witch'
  | 'day_announce'
  | 'hunter_shot'
  | 'day_discuss'
  | 'day_vote'
  | 'finished';

interface SeerCheckRecord {
  night: number;
  targetId: string;
  isWolf: boolean;
}

interface WerewolfEventItem {
  id: number;
  day: number;
  kind: 'judge' | 'death' | 'peace' | 'vote' | 'hunter' | 'chat';
  playerId?: string;
  nickname?: string;
  text: string;
  createdAt: number;
}

interface DayVoteSummary {
  day: number;
  votes: Record<string, string>;
  tally: Record<string, number>;
  exiledId: string | null;
  note: string;
}

interface WerewolfPrivateInfo {
  myRole: WerewolfRole;
  myAlive: boolean;
  fellowWolves: string[] | null;
  wolfPicks: Record<string, string> | null;
  seerChecks: SeerCheckRecord[] | null;
  seerCheckedTonight: boolean;
  witchState: {
    healLeft: boolean;
    poisonLeft: boolean;
    actedTonight: boolean;
    tonightAttackTarget: string | null;
  } | null;
  myDayVote: string | null;
}

interface WerewolfViewState {
  phase: WerewolfPhase;
  isNight: boolean;
  dayNumber: number;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  serverNow: number;
  players: Array<{ playerId: string; alive: boolean }>;
  events: WerewolfEventItem[];
  lastNightDeaths: string[];
  lastVoteSummary: DayVoteSummary | null;
  readyVoteIds: string[];
  votedIds: string[];
  pendingHunterId: string | null;
  finished: boolean;
  winnerSide: 'good' | 'wolf' | null;
  privateInfo: WerewolfPrivateInfo | null;
  reveal: {
    winnerSide: 'good' | 'wolf' | null;
    roles: Record<string, WerewolfRole>;
  } | null;
}

const ROLE_INFO: Record<
  WerewolfRole,
  {
    name: string;
    emoji: string;
    camp: '狼人阵营' | '好人阵营';
    desc: string;
    badgeClass: string;
    cardClass: string;
  }
> = {
  wolf: {
    name: '狼人',
    emoji: '🐺',
    camp: '狼人阵营',
    desc: '每晚与狼队友商议袭击一名玩家，白天伪装成好人混淆视听。',
    badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-400/40',
    cardClass: 'from-rose-950/80 via-slate-900 to-slate-950 border-rose-500/45',
  },
  seer: {
    name: '预言家',
    emoji: '🔮',
    camp: '好人阵营',
    desc: '每晚可查验一名存活玩家的真实阵营（好人 / 狼人）。',
    badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40',
    cardClass: 'from-cyan-950/80 via-slate-900 to-slate-950 border-cyan-500/45',
  },
  witch: {
    name: '女巫',
    emoji: '🧪',
    camp: '好人阵营',
    desc: '拥有 1 瓶解药和 1 瓶毒药（每晚最多用 1 瓶），解药可救当晚被袭者。',
    badgeClass: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
    cardClass: 'from-purple-950/80 via-slate-900 to-slate-950 border-purple-500/45',
  },
  hunter: {
    name: '猎人',
    emoji: '🔫',
    camp: '好人阵营',
    desc: '被狼人袭击或白天被放逐出局时可开枪带走一人（被女巫毒杀除外）。',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    cardClass: 'from-amber-950/80 via-slate-900 to-slate-950 border-amber-500/45',
  },
  villager: {
    name: '平民',
    emoji: '🏡',
    camp: '好人阵营',
    desc: '夜晚无特殊技能，白天通过逻辑推理与投票找出隐藏的狼人！',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    cardClass: 'from-emerald-950/70 via-slate-900 to-slate-950 border-emerald-500/40',
  },
};

const PHASE_TITLES: Record<WerewolfPhase, string> = {
  night_wolf: '狼人请睁眼',
  night_seer: '预言家请睁眼',
  night_witch: '女巫请睁眼',
  day_announce: '天亮公告',
  hunter_shot: '猎人开枪时刻',
  day_discuss: '白天自由讨论',
  day_vote: '放逐投票',
  finished: '全员身份揭晓',
};

const WerewolfGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  isHost,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as WerewolfViewState | null;

  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [holdingRole, setHoldingRole] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [witchPoisonMode, setWitchPoisonMode] = useState(false);
  const [chatText, setChatText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const prevPhaseRef = useRef<string | null>(null);

  useEffect(() => {
    if (state?.serverNow) {
      clockOffsetRef.current = state.serverNow - Date.now();
    }
  }, [state?.serverNow]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetRef.current);
    }, 150);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    if (prevPhaseRef.current && prevPhaseRef.current !== state.phase) {
      setSelectedTarget(null);
      setWitchPoisonMode(false);
      setErrorMsg(null);
      if (state.phase === 'finished') {
        playSound('win', soundEnabled);
      } else if (state.phase === 'day_announce' || state.phase === 'hunter_shot' || state.phase === 'day_vote') {
        playSound('alert', soundEnabled);
      } else if (state.phase === 'night_wolf') {
        playSound('move', soundEnabled);
      }
    }
    prevPhaseRef.current = state.phase;
  }, [state, soundEnabled]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [state?.events.length]);

  const playerMap = useMemo(
    () => new Map(room.players.map((p) => [p.playerId, p])),
    [room.players]
  );

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        轻法官正在分配身份牌...
      </div>
    );
  }

  const remainingMs = Math.max(0, state.phaseEndsAt - nowMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const progressPct =
    state.phaseDurationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / state.phaseDurationMs) * 100))
      : 0;

  const priv = state.privateInfo;
  const myRole = priv?.myRole ?? null;
  const myAlive = Boolean(priv?.myAlive);

  // Determine if the local player has an interactive target-picking action right now
  const isWolfTurn =
    !isSpectator && state.phase === 'night_wolf' && myAlive && myRole === 'wolf';
  const isSeerTurn =
    !isSpectator &&
    state.phase === 'night_seer' &&
    myAlive &&
    myRole === 'seer' &&
    !priv?.seerCheckedTonight;
  const isSeerViewingResult =
    !isSpectator &&
    state.phase === 'night_seer' &&
    myAlive &&
    myRole === 'seer' &&
    Boolean(priv?.seerCheckedTonight);
  const isWitchTurn =
    !isSpectator &&
    state.phase === 'night_witch' &&
    myAlive &&
    myRole === 'witch' &&
    !priv?.witchState?.actedTonight;
  const isHunterTurn =
    !isSpectator && state.phase === 'hunter_shot' && state.pendingHunterId === me.id;
  const isDayVoteTurn =
    !isSpectator && state.phase === 'day_vote' && myAlive && !priv?.myDayVote;

  const canPickSeatTarget =
    isWolfTurn ||
    isSeerTurn ||
    (isWitchTurn && witchPoisonMode && Boolean(priv?.witchState?.poisonLeft)) ||
    isHunterTurn ||
    isDayVoteTurn;

  const runAction = async (payload: Record<string, unknown>, sfx: 'tap' | 'pop' | 'shoot' = 'tap') => {
    setErrorMsg(null);
    playSound(sfx, soundEnabled);
    const res = await sendAction(payload);
    if (!res.ok && res.error) {
      setErrorMsg(res.error);
    }
  };

  const handleSeatTap = (targetId: string, targetAlive: boolean) => {
    if (!canPickSeatTarget || !targetAlive) return;
    if ((isSeerTurn || witchPoisonMode) && targetId === me.id) return;
    setSelectedTarget((prev) => (prev === targetId ? null : targetId));
    playSound('tap', soundEnabled);
  };

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    setChatText('');
    await runAction({ type: 'chat', text }, 'tap');
  };

  // Finished Full Role Reveal Table
  if ((state.phase === 'finished' || room.status === 'finished') && state.reveal) {
    const goodWon = state.reveal.winnerSide === 'good';
    return (
      <div className="flex-1 flex flex-col gap-3 p-3 max-w-2xl w-full mx-auto">
        <div
          className={`rounded-3xl border p-5 text-center space-y-2 ${
            goodWon
              ? 'bg-gradient-to-br from-amber-500/25 via-emerald-600/20 to-slate-900 border-amber-400/45'
              : 'bg-gradient-to-br from-rose-700/30 via-purple-900/35 to-slate-950 border-rose-500/45'
          }`}
        >
          <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/60 border border-white/15 px-3 py-1 text-xs font-semibold text-amber-200">
            <Trophy className="w-3.5 h-3.5 text-amber-300" />
            狼人杀 · 终局复盘
          </div>
          <h2 className="text-2xl font-black text-white">
            {goodWon ? '☀️ 好人阵营大获全胜！' : '🐺 狼人阵营掌控黑夜！'}
          </h2>
          <p className="text-xs text-slate-300">共历经 {state.dayNumber} 天，所有玩家底牌已全部公开</p>
        </div>

        <div className="rounded-3xl bg-slate-900/95 border border-slate-800 p-3.5 space-y-2">
          <div className="text-xs font-bold text-slate-300 px-1">全员身份总览</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {state.players.map((p, idx) => {
              const seat = playerMap.get(p.playerId);
              const avatar = getAvatarPreset(seat?.avatar ?? 'fox');
              const role = state.reveal!.roles[p.playerId] ?? 'villager';
              const meta = ROLE_INFO[role];
              return (
                <div
                  key={p.playerId}
                  className={`flex items-center justify-between gap-2.5 rounded-2xl border p-2.5 bg-gradient-to-r ${meta.cardClass}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-lg shrink-0 ${
                        !p.alive ? 'opacity-60 grayscale' : ''
                      }`}
                    >
                      {avatar.emoji}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        #{idx + 1} {seat?.nickname ?? '玩家'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {p.alive ? '存活至终局' : '已阵亡 / 出局'}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold shrink-0 ${meta.badgeClass}`}
                  >
                    {meta.emoji} {meta.name}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const aliveCount = state.players.filter((p) => p.alive).length;
  const latestSeerCheck =
    priv?.seerChecks && priv.seerChecks.length > 0
      ? priv.seerChecks[priv.seerChecks.length - 1]
      : null;

  return (
    <div className="flex-1 flex flex-col gap-2.5 p-2.5 max-w-2xl w-full mx-auto">
      {/* Atmospheric Midnight / Dawn Header */}
      <div
        className={`rounded-2xl border p-3 space-y-2 transition-colors duration-500 ${
          state.isNight
            ? 'bg-gradient-to-br from-indigo-950 via-slate-950 to-purple-950/90 border-indigo-500/40 shadow-lg shadow-indigo-950/50'
            : 'bg-gradient-to-br from-amber-950/60 via-slate-900 to-rose-950/50 border-amber-500/40 shadow-lg shadow-amber-950/30'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                state.isNight
                  ? 'bg-indigo-500/25 text-indigo-300 border border-indigo-400/35'
                  : 'bg-amber-500/25 text-amber-300 border border-amber-400/35'
              }`}
            >
              {state.isNight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-300">
                  第 {state.dayNumber} {state.isNight ? '夜' : '天'}
                </span>
                <span className="text-sm font-black text-white truncate">
                  {PHASE_TITLES[state.phase]}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                存活 {aliveCount} / {state.players.length} 人
              </div>
            </div>
          </div>

          <div
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-mono font-bold shrink-0 ${
              remainingSec <= 5
                ? 'bg-rose-500/25 text-rose-200 animate-pulse'
                : 'bg-slate-900/80 text-slate-200 border border-white/10'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {remainingSec}s
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-900/80 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-150 ${
              state.isNight
                ? 'bg-gradient-to-r from-indigo-400 via-purple-400 to-fuchsia-400'
                : 'bg-gradient-to-r from-amber-400 to-rose-400'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Hold-to-Reveal Private Role Card */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-2.5">
        {isSpectator || !myRole ? (
          <div className="flex items-center justify-center gap-2 py-2 text-xs text-slate-400">
            <EyeOff className="w-4 h-4 text-slate-500" />
            观战视角：所有玩家身份与夜晚操作已严格隐藏，终局后公开
          </div>
        ) : (
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              setHoldingRole(true);
              playSound('tap', soundEnabled);
            }}
            onPointerUp={() => setHoldingRole(false)}
            onPointerLeave={() => setHoldingRole(false)}
            onPointerCancel={() => setHoldingRole(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-full game-surface rounded-xl border p-3 text-left transition ${
              holdingRole
                ? `bg-gradient-to-r ${ROLE_INFO[myRole].cardClass}`
                : 'bg-slate-950/85 border-slate-700/80'
            }`}
          >
            {holdingRole ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{ROLE_INFO[myRole].emoji}</span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-base font-black text-white">
                          {ROLE_INFO[myRole].name}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${ROLE_INFO[myRole].badgeClass}`}
                        >
                          {ROLE_INFO[myRole].camp}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        {ROLE_INFO[myRole].desc}
                      </div>
                    </div>
                  </div>
                  <Eye className="w-4 h-4 text-slate-300 shrink-0" />
                </div>

                {/* Role-Specific Persistent Secret Info */}
                {myRole === 'wolf' && priv?.fellowWolves && priv.fellowWolves.length > 1 && (
                  <div className="rounded-lg bg-rose-500/15 border border-rose-400/30 px-2.5 py-1.5 text-[11px] text-rose-200">
                    🐺 狼队友：
                    {priv.fellowWolves
                      .filter((id) => id !== me.id)
                      .map((id) => playerMap.get(id)?.nickname ?? '狼人')
                      .join('、')}
                  </div>
                )}

                {myRole === 'seer' && priv?.seerChecks && priv.seerChecks.length > 0 && (
                  <div className="rounded-lg bg-cyan-500/15 border border-cyan-400/30 px-2.5 py-1.5 text-[11px] text-cyan-100 space-y-0.5">
                    <div className="font-bold text-cyan-200">🔮 查验记录：</div>
                    {priv.seerChecks.map((c) => (
                      <div key={`${c.night}-${c.targetId}`}>
                        第 {c.night} 夜 · {playerMap.get(c.targetId)?.nickname ?? '玩家'} →{' '}
                        <span className={c.isWolf ? 'text-rose-300 font-bold' : 'text-emerald-300 font-bold'}>
                          {c.isWolf ? '🐺 狼人' : '✅ 好人'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {myRole === 'witch' && priv?.witchState && (
                  <div className="flex gap-2 text-[11px]">
                    <span
                      className={`rounded-lg px-2 py-1 border ${
                        priv.witchState.healLeft
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                          : 'bg-slate-800 border-slate-700 text-slate-500 line-through'
                      }`}
                    >
                      🧪 解药：{priv.witchState.healLeft ? '可用' : '已用'}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-1 border ${
                        priv.witchState.poisonLeft
                          ? 'bg-purple-500/20 border-purple-400/40 text-purple-200'
                          : 'bg-slate-800 border-slate-700 text-slate-500 line-through'
                      }`}
                    >
                      ☠️ 毒药：{priv.witchState.poisonLeft ? '可用' : '已用'}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
                  <Shield className="w-4 h-4 text-indigo-400" />
                  <span>
                    按住查看我的身份卡{!myAlive ? '（你已出局）' : ''}
                  </span>
                </div>
                <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                  松手隐藏
                </span>
              </div>
            )}
          </button>
        )}
      </div>

      {/* Contextual Private Action Panel */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3 space-y-2.5">
        {state.isNight ? (
          isWolfTurn ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-rose-300">
                  🐺 狼人私密行动：点击下方座位选择今晚袭击目标
                </div>
              </div>
              {priv?.wolfPicks && Object.keys(priv.wolfPicks).length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {Object.entries(priv.wolfPicks).map(([wid, tid]) => (
                    <span
                      key={wid}
                      className="rounded-lg bg-rose-500/15 border border-rose-400/35 px-2 py-0.5 text-rose-200"
                    >
                      {playerMap.get(wid)?.nickname ?? '狼人'} →{' '}
                      <span className="font-bold">{playerMap.get(tid)?.nickname ?? '目标'}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  {selectedTarget
                    ? `目标：${playerMap.get(selectedTarget)?.nickname}`
                    : '多狼时需与队友选择同一目标，或等待倒计时自动结算'}
                </span>
                <button
                  type="button"
                  disabled={!selectedTarget}
                  onClick={() => selectedTarget && runAction({ type: 'wolf_kill', targetId: selectedTarget }, 'shoot')}
                  className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-35 shrink-0"
                >
                  锁定刀人
                </button>
              </div>
            </div>
          ) : isSeerTurn ? (
            <div className="space-y-2">
              <div className="text-xs font-bold text-cyan-300">
                🔮 预言家私密行动：点击下方一名其他存活玩家查验阵营
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  {selectedTarget
                    ? `查验目标：${playerMap.get(selectedTarget)?.nickname}`
                    : '请从下方座位中选择查验对象'}
                </span>
                <button
                  type="button"
                  disabled={!selectedTarget}
                  onClick={() => selectedTarget && runAction({ type: 'seer_check', targetId: selectedTarget }, 'pop')}
                  className="rounded-xl bg-cyan-600 px-4 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-35 shrink-0"
                >
                  立即查验
                </button>
              </div>
            </div>
          ) : isSeerViewingResult && latestSeerCheck ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-cyan-500/15 border border-cyan-400/40 p-2.5">
              <div>
                <div className="text-[11px] text-cyan-200">今晚查验结果</div>
                <div className="text-sm font-black text-white">
                  {playerMap.get(latestSeerCheck.targetId)?.nickname ?? '玩家'} 是{' '}
                  <span className={latestSeerCheck.isWolf ? 'text-rose-400' : 'text-emerald-300'}>
                    {latestSeerCheck.isWolf ? '🐺 狼人！' : '✅ 好人！'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => runAction({ type: 'seer_done' })}
                className="rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 active:scale-95 shrink-0"
              >
                闭眼
              </button>
            </div>
          ) : isWitchTurn && priv?.witchState ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-purple-300">
                <FlaskConical className="w-4 h-4" />
                女巫私密行动（每晚最多使用 1 瓶药）
              </div>
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2 text-xs text-slate-200">
                {priv.witchState.healLeft ? (
                  priv.witchState.tonightAttackTarget ? (
                    <>
                      今晚被狼人袭击的是：
                      <span className="font-black text-rose-300 mx-1">
                        {playerMap.get(priv.witchState.tonightAttackTarget)?.nickname ?? '玩家'}
                      </span>
                    </>
                  ) : (
                    '今晚无人被狼人袭击。'
                  )
                ) : (
                  '解药已耗尽，无法获知今晚遇袭者。'
                )}
              </div>

              {witchPoisonMode ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-purple-200">
                    {selectedTarget
                      ? `毒杀目标：${playerMap.get(selectedTarget)?.nickname}`
                      : '点击下方座位选择毒杀目标'}
                  </span>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setWitchPoisonMode(false);
                        setSelectedTarget(null);
                      }}
                      className="rounded-xl bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!selectedTarget}
                      onClick={() =>
                        selectedTarget &&
                        runAction({ type: 'witch_action', poisonTargetId: selectedTarget }, 'shoot')
                      }
                      className="rounded-xl bg-purple-600 px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-35"
                    >
                      确认下毒
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!priv.witchState.healLeft || !priv.witchState.tonightAttackTarget}
                    onClick={() => runAction({ type: 'witch_action', save: true }, 'pop')}
                    className="rounded-xl bg-emerald-600/90 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-30"
                  >
                    🧪 使用解药
                  </button>
                  <button
                    type="button"
                    disabled={!priv.witchState.poisonLeft}
                    onClick={() => {
                      setWitchPoisonMode(true);
                      setSelectedTarget(null);
                      playSound('tap', soundEnabled);
                    }}
                    className="rounded-xl bg-purple-600/90 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-30"
                  >
                    ☠️ 使用毒药
                  </button>
                  <button
                    type="button"
                    onClick={() => runAction({ type: 'witch_skip' })}
                    className="rounded-xl bg-slate-800 border border-slate-700 py-2 text-xs font-semibold text-slate-200 active:scale-95"
                  >
                    不用药跳过
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Identical neutral waiting panel for everyone else at night to protect privacy */
            <div className="flex items-center justify-center gap-2.5 py-3 text-xs text-indigo-200/80">
              <Moon className="w-4 h-4 text-indigo-400 animate-pulse" />
              <span>闭眼等待中... 请保持安静，不要观察他人屏幕</span>
            </div>
          )
        ) : state.phase === 'day_announce' ? (
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-amber-100 font-semibold">
              <Sparkles className="w-4 h-4 inline mr-1.5 text-amber-400" />
              {state.lastNightDeaths.length === 0
                ? '昨晚是平安夜，无人倒牌！'
                : `昨晚倒牌：${state.lastNightDeaths
                    .map((id) => playerMap.get(id)?.nickname ?? '玩家')
                    .join('、')}`}
            </div>
            {isHost && (
              <button
                type="button"
                onClick={() => runAction({ type: 'next_phase' })}
                className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 shrink-0 active:scale-95"
              >
                继续
              </button>
            )}
          </div>
        ) : state.phase === 'hunter_shot' ? (
          isHunterTurn ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-black text-rose-300">
                <Crosshair className="w-4 h-4" />
                你是猎人！点击下方任意存活玩家开枪带走，或选择压枪
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-200">
                  {selectedTarget
                    ? `开枪目标：${playerMap.get(selectedTarget)?.nickname}`
                    : '请选择开枪目标'}
                </span>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => runAction({ type: 'hunter_skip' })}
                    className="rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-300"
                  >
                    压枪不射
                  </button>
                  <button
                    type="button"
                    disabled={!selectedTarget}
                    onClick={() =>
                      selectedTarget && runAction({ type: 'hunter_shoot', targetId: selectedTarget }, 'shoot')
                    }
                    className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-35"
                  >
                    💥 开枪！
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-2 text-xs font-semibold text-amber-200">
              🔫 猎人 {state.pendingHunterId ? playerMap.get(state.pendingHunterId)?.nickname : ''} 正在瞄准目标...
            </div>
          )
        ) : state.phase === 'day_discuss' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-200">
              自由推理发言（过半数请求投票或由房主开启放逐）
            </div>
            <div className="flex gap-2">
              {!isSpectator && myAlive && (
                <button
                  type="button"
                  disabled={state.readyVoteIds.includes(me.id)}
                  onClick={() => runAction({ type: 'ready_vote' }, 'pop')}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-500/25 border border-indigo-400/45 px-3 py-1.5 text-xs font-bold text-indigo-200 disabled:opacity-50"
                >
                  <Vote className="w-3.5 h-3.5" />
                  请求投票 ({state.readyVoteIds.length}/{Math.floor(aliveCount / 2) + 1})
                </button>
              )}
              {isHost && (
                <button
                  type="button"
                  onClick={() => runAction({ type: 'start_vote' })}
                  className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 active:scale-95"
                >
                  直接进入投票
                </button>
              )}
            </div>
          </div>
        ) : state.phase === 'day_vote' ? (
          isDayVoteTurn ? (
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-slate-200">
                {selectedTarget ? (
                  <>
                    放逐目标：
                    <span className="font-bold text-rose-300">
                      {playerMap.get(selectedTarget)?.nickname}
                    </span>
                  </>
                ) : (
                  '点击下方存活玩家座位选择放逐目标，或弃票'
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => runAction({ type: 'vote', targetId: 'skip' })}
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 active:scale-95"
                >
                  弃票
                </button>
                <button
                  type="button"
                  disabled={!selectedTarget}
                  onClick={() =>
                    selectedTarget && runAction({ type: 'vote', targetId: selectedTarget }, 'pop')
                  }
                  className="rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-35"
                >
                  投票放逐
                </button>
              </div>
            </div>
          ) : priv?.myDayVote ? (
            <div className="flex items-center justify-center gap-1.5 py-1 text-xs font-semibold text-emerald-300">
              <Check className="w-4 h-4" />
              你已投票（
              {priv.myDayVote === 'skip'
                ? '弃票'
                : `放逐 ${playerMap.get(priv.myDayVote)?.nickname ?? '玩家'}`}
              ），等待其他玩家 ({state.votedIds.length}/{aliveCount})
            </div>
          ) : (
            <div className="text-center py-1 text-xs text-slate-400">
              放逐投票进行中 ({state.votedIds.length}/{aliveCount})...
            </div>
          )
        ) : null}
      </div>

      {/* Player Seat Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {state.players.map((p, idx) => {
          const seat = playerMap.get(p.playerId);
          const avatar = getAvatarPreset(seat?.avatar ?? 'fox');
          const isMe = p.playerId === me.id;
          const isSelected = selectedTarget === p.playerId;
          const hasVoted = state.phase === 'day_vote' && state.votedIds.includes(p.playerId);
          const isFellowWolf = Boolean(priv?.fellowWolves?.includes(p.playerId)) && !isMe;
          const selectable =
            canPickSeatTarget &&
            p.alive &&
            !((isSeerTurn || witchPoisonMode) && isMe);

          return (
            <button
              key={p.playerId}
              type="button"
              disabled={!selectable}
              onClick={() => handleSeatTap(p.playerId, p.alive)}
              className={`rounded-2xl border p-2.5 text-left transition ${
                !p.alive
                  ? 'bg-slate-900/40 border-slate-800/70 opacity-50'
                  : isSelected
                    ? 'bg-rose-500/25 border-rose-400 ring-2 ring-rose-400/50 scale-[1.01]'
                    : selectable
                      ? 'bg-slate-900/95 border-slate-700 hover:border-indigo-400/70 active:scale-[0.98]'
                      : 'bg-slate-900/90 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-9 h-9 rounded-xl bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-lg shrink-0 ${
                    !p.alive ? 'grayscale' : ''
                  }`}
                >
                  {p.alive ? avatar.emoji : '💀'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-mono text-slate-400">#{idx + 1}</span>
                    <span className="text-xs font-bold text-white truncate">
                      {seat?.nickname ?? '玩家'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                    {!p.alive ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-300">
                        <Skull className="w-3 h-3" />
                        已出局
                      </span>
                    ) : hasVoted ? (
                      <span className="text-[10px] text-emerald-300">✓ 已投票</span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        {isMe ? '我自己' : '存活'}
                      </span>
                    )}
                    {isFellowWolf && holdingRole && (
                      <span className="text-[10px] text-rose-300 font-bold">🐺队友</span>
                    )}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Judge Event Log & Day Discussion Feed */}
      <div className="flex-1 min-h-[140px] flex flex-col rounded-2xl bg-slate-900/95 border border-slate-800 overflow-hidden">
        <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-800 bg-slate-950/40 text-xs font-bold text-slate-200">
          <MessageSquare className="w-3.5 h-3.5 text-indigo-400" />
          轻法官播报与讨论记录
        </div>

        <div className="flex-1 max-h-44 overflow-y-auto p-2.5 space-y-1.5 text-xs">
          {state.events.map((ev) => (
            <div
              key={ev.id}
              className={`rounded-xl px-2.5 py-1.5 leading-relaxed ${
                ev.kind === 'death'
                  ? 'bg-rose-500/15 border border-rose-500/30 text-rose-200 font-semibold'
                  : ev.kind === 'peace'
                    ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 font-semibold'
                    : ev.kind === 'hunter'
                      ? 'bg-amber-500/15 border border-amber-500/35 text-amber-200 font-semibold'
                      : ev.kind === 'chat'
                        ? 'bg-slate-800/80 text-slate-100'
                        : 'bg-indigo-500/10 text-indigo-200/90'
              }`}
            >
              {ev.nickname && <span className="font-bold text-white mr-1.5">{ev.nickname}:</span>}
              <span>{ev.text}</span>
            </div>
          ))}
          <div ref={logEndRef} />
        </div>

        {!isSpectator && myAlive && state.phase === 'day_discuss' && (
          <form onSubmit={handleChatSubmit} className="border-t border-slate-800 p-2 bg-slate-950/60 flex gap-2">
            <input
              type="text"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="输入你的发言或推理（线下可直接口头聊）..."
              maxLength={100}
              className="flex-1 rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={!chatText.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 active:scale-95 disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" />
              发言
            </button>
          </form>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/20 border border-rose-500/40 px-3 py-2 text-xs text-rose-200 text-center">
          {errorMsg}
        </div>
      )}
    </div>
  );
};

export default WerewolfGame;
