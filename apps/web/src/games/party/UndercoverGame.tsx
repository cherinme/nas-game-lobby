import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  FastForward,
  MessageSquare,
  Mic,
  Send,
  ShieldAlert,
  Skull,
  Sparkles,
  Trophy,
  Vote,
} from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type UndercoverRole = 'civilian' | 'spy' | 'blank';
type UndercoverPhase =
  | 'viewing'
  | 'speaking'
  | 'voting'
  | 'pk_vote'
  | 'round_result'
  | 'finished';

interface UndercoverPlayerPublic {
  playerId: string;
  alive: boolean;
  eliminatedRound: number | null;
}

interface UndercoverClue {
  id: number;
  round: number;
  playerId: string;
  nickname: string;
  text: string;
  isPk?: boolean;
  isVerbal?: boolean;
  createdAt: number;
}

interface UndercoverVoteRecord {
  round: number;
  isPk: boolean;
  votes: Record<string, string>;
  tally: Record<string, number>;
  eliminatedId: string | null;
  note: string;
}

interface UndercoverReveal {
  category: string;
  civilianWord: string;
  spyWord: string;
  winnerSide: 'civilian' | 'spy' | 'blank' | 'undercover' | null;
  roles: Record<string, { role: UndercoverRole; word: string | null; alive: boolean }>;
}

interface UndercoverViewState {
  phase: UndercoverPhase;
  round: number;
  includeBlank: boolean;
  spyTotal: number;
  blankTotal: number;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  serverNow: number;
  players: UndercoverPlayerPublic[];
  viewedReadyIds: string[];
  speakOrder: string[];
  currentSpeakerId: string | null;
  spokenIds: string[];
  clues: UndercoverClue[];
  votedIds: string[];
  myVote: string | null;
  pkCandidates: string[];
  pkEligibleVoters: string[];
  lastVoteResult: UndercoverVoteRecord | null;
  finished: boolean;
  myWord: string | null;
  isBlank: boolean;
  myAlive: boolean;
  reveal: UndercoverReveal | null;
}

const PHASE_LABELS: Record<UndercoverPhase, string> = {
  viewing: '秘密看词',
  speaking: '轮流描述',
  voting: '匿名投票',
  pk_vote: '平票 PK',
  round_result: '投票结果',
  finished: '真相揭晓',
};

const ROLE_META: Record<
  UndercoverRole,
  { label: string; emoji: string; badgeClass: string; borderClass: string }
> = {
  civilian: {
    label: '平民',
    emoji: '🙂',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    borderClass: 'border-emerald-500/35 bg-emerald-500/10',
  },
  spy: {
    label: '卧底',
    emoji: '🕵️',
    badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-400/40',
    borderClass: 'border-rose-500/40 bg-rose-500/10',
  },
  blank: {
    label: '白板',
    emoji: '⬜',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    borderClass: 'border-amber-500/40 bg-amber-500/10',
  },
};

const UndercoverGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  isHost,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as UndercoverViewState | null;

  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [holdingCard, setHoldingCard] = useState(false);
  const [pinnedCard, setPinnedCard] = useState(false);
  const [clueInput, setClueInput] = useState('');
  const [selectedVoteTarget, setSelectedVoteTarget] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const clueEndRef = useRef<HTMLDivElement | null>(null);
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
      setSelectedVoteTarget(null);
      setActionError(null);
      if (state.phase === 'finished') {
        playSound('win', soundEnabled);
      } else if (state.phase === 'voting' || state.phase === 'pk_vote' || state.phase === 'round_result') {
        playSound('alert', soundEnabled);
      }
    }
    prevPhaseRef.current = state.phase;
  }, [state, soundEnabled]);

  useEffect(() => {
    clueEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [state?.clues.length]);

  const playerMap = useMemo(() => {
    const map = new Map(room.players.map((p) => [p.playerId, p]));
    return map;
  }, [room.players]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在秘密分发词语卡牌...
      </div>
    );
  }

  const remainingMs = Math.max(0, state.phaseEndsAt - nowMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const progressPct =
    state.phaseDurationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / state.phaseDurationMs) * 100))
      : 0;

  const isMyTurnToSpeak =
    !isSpectator && state.phase === 'speaking' && state.currentSpeakerId === me.id;
  const isPkCandidate = state.pkCandidates.includes(me.id);
  const canVoteNow =
    !isSpectator &&
    state.myAlive &&
    !state.myVote &&
    (state.phase === 'voting' ||
      (state.phase === 'pk_vote' && state.pkEligibleVoters.includes(me.id)));

  const cardVisible = holdingCard || pinnedCard;
  const myViewReady = state.viewedReadyIds.includes(me.id);

  const runAction = async (payload: Record<string, unknown>, sound: 'tap' | 'pop' = 'tap') => {
    setActionError(null);
    playSound(sound, soundEnabled);
    const res = await sendAction(payload);
    if (!res.ok && res.error) {
      setActionError(res.error);
    }
  };

  const handleSpeakSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = clueInput.trim();
    if (!text) return;
    setClueInput('');
    await runAction({ type: 'speak', text }, 'pop');
  };

  const handleConfirmVote = async () => {
    if (!selectedVoteTarget) return;
    await runAction({ type: 'vote', targetId: selectedVoteTarget }, 'pop');
    setSelectedVoteTarget(null);
  };

  // Dramatic End-of-Game Reveal Screen
  if ((state.phase === 'finished' || room.status === 'finished') && state.reveal) {
    const { reveal } = state;
    const winnerTitle =
      reveal.winnerSide === 'civilian'
        ? '🎉 平民阵营大获全胜！'
        : reveal.winnerSide === 'blank'
          ? '⬜ 白板极限逆袭获胜！'
          : reveal.winnerSide === 'spy'
            ? '🕵️ 卧底完美潜伏获胜！'
            : '🕵️ 卧底与白板阵营获胜！';

    return (
      <div className="flex-1 flex flex-col gap-3 p-3 max-w-2xl w-full mx-auto">
        <div className="rounded-3xl bg-gradient-to-br from-violet-600/30 via-indigo-600/20 to-slate-900 border border-violet-400/40 p-5 text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/20 border border-violet-400/35 px-3 py-1 text-xs font-semibold text-violet-200">
            <Trophy className="w-3.5 h-3.5 text-amber-300" />
            谁是卧底 · 真相揭晓（{reveal.category}）
          </div>
          <h2 className="text-xl font-black text-white">{winnerTitle}</h2>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/40 p-3">
              <div className="text-[11px] font-semibold text-emerald-300">平民词语</div>
              <div className="text-xl font-black text-white mt-0.5">{reveal.civilianWord}</div>
            </div>
            <div className="rounded-2xl bg-rose-500/15 border border-rose-400/40 p-3">
              <div className="text-[11px] font-semibold text-rose-300">卧底词语</div>
              <div className="text-xl font-black text-white mt-0.5">{reveal.spyWord}</div>
            </div>
          </div>
        </div>

        {/* Full Player Role Reveal */}
        <div className="rounded-3xl bg-slate-900/95 border border-slate-800 p-3.5 space-y-2.5">
          <div className="text-xs font-bold text-slate-300 px-1">全员身份与底牌揭秘</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {state.players.map((p, idx) => {
              const seat = playerMap.get(p.playerId);
              const avatar = getAvatarPreset(seat?.avatar ?? 'fox');
              const info = reveal.roles[p.playerId];
              const meta = ROLE_META[info?.role ?? 'civilian'];
              return (
                <div
                  key={p.playerId}
                  className={`flex items-center justify-between gap-2.5 rounded-2xl border p-2.5 ${meta.borderClass}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-lg shrink-0`}
                    >
                      {avatar.emoji}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        #{idx + 1} {seat?.nickname ?? '玩家'}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        底牌：
                        <span className="font-bold text-white">
                          {info?.word ? info.word : '（白板无词）'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span
                      className={`inline-block rounded-lg border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      {meta.emoji} {meta.label}
                    </span>
                    <div className="text-[10px] text-slate-400">
                      {p.alive ? '存活至终局' : `第 ${p.eliminatedRound ?? '?'} 轮出局`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const aliveCount = state.players.filter((p) => p.alive).length;
  const currentSpeakerSeat = state.currentSpeakerId
    ? playerMap.get(state.currentSpeakerId)
    : undefined;

  return (
    <div className="flex-1 flex flex-col gap-2.5 p-2.5 max-w-2xl w-full mx-auto">
      {/* Top Phase Header */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="rounded-lg bg-violet-500/20 border border-violet-400/35 px-2 py-0.5 text-xs font-bold text-violet-200 shrink-0">
              第 {state.round} 轮
            </span>
            <span className="font-bold text-sm text-white truncate">
              {PHASE_LABELS[state.phase]}
            </span>
            <span className="text-[11px] text-slate-400 shrink-0">
              存活 {aliveCount}/{state.players.length}
            </span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1 text-xs font-mono font-bold text-slate-200 shrink-0">
            <Clock className="w-3.5 h-3.5 text-violet-300" />
            {remainingSec}s
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            本局配置：{state.spyTotal} 名卧底
            {state.blankTotal > 0 ? ` + ${state.blankTotal} 名白板` : ''}
          </span>
          {state.phase === 'speaking' && currentSpeakerSeat && (
            <span className="text-amber-300 font-semibold">
              当前发言：{currentSpeakerSeat.nickname}
            </span>
          )}
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-150 ${
              state.phase === 'pk_vote'
                ? 'bg-rose-500'
                : state.phase === 'voting'
                  ? 'bg-amber-400'
                  : 'bg-gradient-to-r from-violet-500 to-indigo-400'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Anti-Peek Privacy Word Card */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-violet-950/50 to-slate-900 border border-violet-500/35 p-3">
        {isSpectator ? (
          <div className="flex items-center justify-center gap-2 py-2.5 text-xs text-slate-300">
            <EyeOff className="w-4 h-4 text-violet-400" />
            观战视角：所有玩家底牌已严格加密，终局后统一揭晓
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                setHoldingCard(true);
                playSound('tap', soundEnabled);
              }}
              onPointerUp={() => setHoldingCard(false)}
              onPointerLeave={() => setHoldingCard(false)}
              onPointerCancel={() => setHoldingCard(false)}
              onContextMenu={(e) => e.preventDefault()}
              className={`flex-1 game-surface rounded-2xl border px-4 py-3.5 text-left transition active:scale-[0.99] ${
                cardVisible
                  ? state.isBlank
                    ? 'bg-amber-500/20 border-amber-400/60'
                    : 'bg-violet-500/25 border-violet-400/60'
                  : 'bg-slate-950/90 border-slate-700/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold text-violet-300 flex items-center gap-1">
                    {cardVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    {cardVisible ? '我的神秘词语（松手自动遮挡）' : '防偷窥底牌'}
                  </div>
                  {cardVisible ? (
                    state.isBlank ? (
                      <div className="text-xl font-black text-amber-300 tracking-wide">
                        ⬜ 白板（你没有词语）
                      </div>
                    ) : (
                      <div className="text-2xl font-black text-white tracking-wider">
                        {state.myWord}
                      </div>
                    )
                  ) : (
                    <div className="text-base font-bold text-slate-300 tracking-wide">
                      按住这里查看我的词语
                    </div>
                  )}
                </div>
                <span className="rounded-xl bg-slate-800/90 px-2.5 py-1 text-[11px] font-semibold text-slate-300 shrink-0">
                  {cardVisible ? '已显示' : '按住'}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setPinnedCard((v) => !v);
                playSound('tap', soundEnabled);
              }}
              className={`rounded-xl px-2.5 py-2.5 text-[11px] font-semibold border shrink-0 active:scale-95 ${
                pinnedCard
                  ? 'bg-violet-500 text-white border-violet-300'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
              title="切换常亮显示"
            >
              {pinnedCard ? '隐藏' : '常显'}
            </button>
          </div>
        )}
      </div>

      {/* Phase Contextual Banner / Host Quick Controls */}
      {state.phase === 'viewing' && (
        <div className="rounded-2xl bg-indigo-500/15 border border-indigo-400/35 p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-indigo-100">
            <Sparkles className="w-3.5 h-3.5 inline mr-1 text-amber-300" />
            请先记住自己的词语，准备就绪后点击确认（{state.viewedReadyIds.length}/{state.players.length}）
          </div>
          <div className="flex gap-2">
            {!isSpectator && !myViewReady && (
              <button
                type="button"
                onClick={() => runAction({ type: 'ready_view' }, 'pop')}
                className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white active:scale-95"
              >
                记住了
              </button>
            )}
            {isHost && (
              <button
                type="button"
                onClick={() => runAction({ type: 'start_speak' })}
                className="inline-flex items-center gap-1 rounded-xl bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white active:scale-95"
              >
                <FastForward className="w-3.5 h-3.5" />
                立即开始发言
              </button>
            )}
          </div>
        </div>
      )}

      {state.phase === 'pk_vote' && (
        <div className="rounded-2xl bg-rose-500/15 border border-rose-400/45 p-3 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            平票进入 PK 复投！
          </div>
          <div className="text-[11px] text-rose-100/90">
            PK 候选人：
            {state.pkCandidates
              .map((id) => playerMap.get(id)?.nickname ?? '玩家')
              .join('、')}
            。{canVoteNow ? '请在下方点击你想淘汰的 PK 候选人！' : '等待具备投票权的玩家完成复投...'}
          </div>
        </div>
      )}

      {state.phase === 'round_result' && state.lastVoteResult && (
        <div className="rounded-2xl bg-amber-500/15 border border-amber-400/45 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-black text-amber-200">{state.lastVoteResult.note}</div>
            {isHost && (
              <button
                type="button"
                onClick={() => runAction({ type: 'next_round' })}
                className="rounded-xl bg-amber-500 px-3 py-1 text-xs font-bold text-slate-950 active:scale-95 shrink-0"
              >
                下一轮
              </button>
            )}
          </div>
          {Object.keys(state.lastVoteResult.tally).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(state.lastVoteResult.tally)
                .sort((a, b) => b[1] - a[1])
                .map(([targetId, cnt]) => (
                  <span
                    key={targetId}
                    className="rounded-lg bg-slate-900/90 border border-slate-700 px-2 py-0.5 text-[11px] text-slate-200"
                  >
                    {playerMap.get(targetId)?.nickname ?? '玩家'}：{cnt} 票
                  </span>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Player Grid (Status + Anonymous Vote Tap Cards) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {state.players.map((p, idx) => {
          const seat = playerMap.get(p.playerId);
          const avatar = getAvatarPreset(seat?.avatar ?? 'fox');
          const isMe = p.playerId === me.id;
          const isSpeaking = state.phase === 'speaking' && state.currentSpeakerId === p.playerId;
          const hasSpoken = state.phase === 'speaking' && state.spokenIds.includes(p.playerId);
          const hasVoted =
            (state.phase === 'voting' || state.phase === 'pk_vote') &&
            state.votedIds.includes(p.playerId);
          const isPk = state.phase === 'pk_vote' && state.pkCandidates.includes(p.playerId);
          const isSelectableForVote =
            canVoteNow &&
            p.alive &&
            !isMe &&
            (state.phase === 'voting' || (state.phase === 'pk_vote' && isPk));
          const isSelected = selectedVoteTarget === p.playerId;
          const isMySubmittedTarget = state.myVote === p.playerId;

          return (
            <button
              key={p.playerId}
              type="button"
              disabled={!isSelectableForVote}
              onClick={() => {
                if (!isSelectableForVote) return;
                setSelectedVoteTarget((prev) => (prev === p.playerId ? null : p.playerId));
                playSound('tap', soundEnabled);
              }}
              className={`relative text-left rounded-2xl border p-2.5 transition ${
                !p.alive
                  ? 'bg-slate-900/40 border-slate-800/70 opacity-50'
                  : isSelected
                    ? 'bg-rose-500/25 border-rose-400 ring-2 ring-rose-400/50 scale-[1.01]'
                    : isMySubmittedTarget
                      ? 'bg-amber-500/20 border-amber-400/70'
                      : isSpeaking
                        ? 'bg-violet-500/20 border-violet-400 ring-1 ring-violet-400/40'
                        : isPk
                          ? 'bg-rose-500/10 border-rose-500/50'
                          : isSelectableForVote
                            ? 'bg-slate-900/95 border-slate-700 hover:border-rose-400/60 active:scale-[0.98]'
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
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {!p.alive ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-300">
                        <Skull className="w-3 h-3" />
                        第{p.eliminatedRound}轮出局
                      </span>
                    ) : isSpeaking ? (
                      <span className="text-[10px] font-semibold text-violet-300">🎙️ 正在描述</span>
                    ) : hasSpoken ? (
                      <span className="text-[10px] text-emerald-300">✓ 已发言</span>
                    ) : isPk ? (
                      <span className="text-[10px] font-bold text-rose-300">⚔️ PK 候选</span>
                    ) : hasVoted ? (
                      <span className="text-[10px] text-emerald-300">✓ 已投票</span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        {isMe ? '我自己' : '存活中'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Vote Confirm Action Bar */}
      {(state.phase === 'voting' || state.phase === 'pk_vote') && (
        <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3 space-y-2">
          {canVoteNow ? (
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-slate-300">
                {selectedVoteTarget ? (
                  <>
                    已选中：
                    <span className="font-bold text-rose-300">
                      {playerMap.get(selectedVoteTarget)?.nickname}
                    </span>
                  </>
                ) : (
                  '点击上方任意可疑玩家头像进行匿名投票'
                )}
              </div>
              <button
                type="button"
                disabled={!selectedVoteTarget}
                onClick={handleConfirmVote}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 px-4 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-35 shrink-0"
              >
                <Vote className="w-4 h-4" />
                确认投票
              </button>
            </div>
          ) : state.myVote ? (
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-300 py-1">
              <Check className="w-4 h-4" />
              你已匿名投给「{playerMap.get(state.myVote)?.nickname ?? '玩家'}」，等待其他人投票（
              {state.votedIds.length}/
              {state.phase === 'pk_vote' ? state.pkEligibleVoters.length : aliveCount}）
            </div>
          ) : (
            <div className="text-center text-xs text-slate-400 py-1">
              等待投票完成（{state.votedIds.length}/
              {state.phase === 'pk_vote' ? state.pkEligibleVoters.length : aliveCount}）
            </div>
          )}
        </div>
      )}

      {/* Clue Feed & Speaking Controls (supports typing OR face-to-face voice play) */}
      <div className="flex-1 min-h-[150px] flex flex-col rounded-2xl bg-slate-900/95 border border-slate-800 overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <MessageSquare className="w-3.5 h-3.5 text-violet-400" />
            发言线索记录
          </div>
          {isHost && state.phase === 'speaking' && (
            <button
              type="button"
              onClick={() => runAction({ type: 'start_vote' })}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500/20 border border-amber-400/45 px-2.5 py-1 text-[11px] font-bold text-amber-200 active:scale-95"
            >
              <Vote className="w-3.5 h-3.5" />
              口头聊完 · 进入投票
            </button>
          )}
        </div>

        <div className="flex-1 max-h-44 overflow-y-auto p-2.5 space-y-1.5 text-xs">
          {state.clues.length === 0 ? (
            <div className="text-center text-slate-500 py-5">
              线下聚会可直接口头轮流描述，线上可输入文字线索
            </div>
          ) : (
            state.clues.map((c) => (
              <div
                key={c.id}
                className={`rounded-xl px-2.5 py-1.5 ${
                  c.isPk
                    ? 'bg-rose-500/15 border border-rose-500/30 text-rose-100'
                    : c.isVerbal
                      ? 'bg-slate-800/40 text-slate-400 italic'
                      : 'bg-slate-800/80 text-slate-100'
                }`}
              >
                <span className="text-[10px] text-violet-300 font-semibold mr-1.5">
                  [R{c.round}{c.isPk ? ' PK' : ''}]
                </span>
                <span className="font-bold text-white mr-1.5">{c.nickname}:</span>
                <span>{c.text}</span>
              </div>
            ))
          )}
          <div ref={clueEndRef} />
        </div>

        {/* Speaking Input or PK Defense Input */}
        {(isMyTurnToSpeak || (state.phase === 'pk_vote' && isPkCandidate && state.myAlive)) && (
          <div className="border-t border-slate-800 p-2.5 bg-slate-950/70 space-y-2">
            <form onSubmit={handleSpeakSubmit} className="flex gap-2">
              <input
                type="text"
                value={clueInput}
                onChange={(e) => setClueInput(e.target.value)}
                placeholder={
                  state.phase === 'pk_vote'
                    ? 'PK 拉票补充描述（可发送文字）...'
                    : '用一句话描述你的词语（别直接说出来）...'
                }
                maxLength={80}
                className="flex-1 rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-400"
              />
              <button
                type="submit"
                disabled={!clueInput.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-violet-500 px-3.5 py-2 text-xs font-bold text-white active:scale-95 disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                发送
              </button>
            </form>

            {isMyTurnToSpeak && (
              <button
                type="button"
                onClick={() => runAction({ type: 'done_speak' })}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 py-2 text-xs font-semibold text-slate-200 active:scale-[0.99]"
              >
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                我已口头说完，轮到下一位
              </button>
            )}
          </div>
        )}
      </div>

      {actionError && (
        <div className="rounded-xl bg-rose-500/20 border border-rose-500/40 px-3 py-2 text-xs text-rose-200 text-center">
          {actionError}
        </div>
      )}
    </div>
  );
};

export default UndercoverGame;
