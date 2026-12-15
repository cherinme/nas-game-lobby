import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import {
  CheckCircle2,
  Clock,
  Flame,
  Lock,
  Sparkles,
  Trophy,
  XCircle,
  Zap,
} from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface QuizQuestionPublic {
  category: string;
  question: string;
  options: [string, string, string, string];
}

interface FastestCorrectInfo {
  playerId: string;
  nickname: string;
  elapsedMs: number;
  pointsEarned: number;
}

interface RoundPlayerResult {
  choiceIndex: number;
  correct: boolean;
  pointsEarned: number;
  streakBonus: number;
  elapsedMs: number;
}

interface QuizRushViewState {
  phase: 'question' | 'reveal' | 'finished';
  questionIndex: number;
  totalQuestions: number;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  serverNow: number;
  question: QuizQuestionPublic | null;
  correctIndex: number | null;
  answeredIds: string[];
  myChoice: number | null;
  choiceCounts: [number, number, number, number] | null;
  fastestCorrect: FastestCorrectInfo | null;
  roundResults: Record<string, RoundPlayerResult> | null;
  scores: Record<string, number>;
  streaks: Record<string, number>;
  maxStreaks: Record<string, number>;
  correctCounts: Record<string, number>;
  finished: boolean;
}

const OPTION_STYLES = [
  {
    letter: 'A',
    idle: 'from-rose-600/90 to-pink-600/90 border-rose-400/50 hover:brightness-110',
    badge: 'bg-rose-950/45 text-rose-100',
  },
  {
    letter: 'B',
    idle: 'from-sky-600/90 to-blue-600/90 border-sky-400/50 hover:brightness-110',
    badge: 'bg-sky-950/45 text-sky-100',
  },
  {
    letter: 'C',
    idle: 'from-amber-500/90 to-orange-600/90 border-amber-300/50 hover:brightness-110',
    badge: 'bg-amber-950/45 text-amber-100',
  },
  {
    letter: 'D',
    idle: 'from-emerald-600/90 to-teal-600/90 border-emerald-400/50 hover:brightness-110',
    badge: 'bg-emerald-950/45 text-emerald-100',
  },
] as const;

const QuizRushGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as QuizRushViewState | null;

  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingChoice, setPendingChoice] = useState<number | null>(null);
  const prevPhaseRef = useRef<string | null>(null);

  useEffect(() => {
    if (state?.serverNow) {
      clockOffsetRef.current = state.serverNow - Date.now();
    }
  }, [state?.serverNow]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetRef.current);
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    if (state.phase === 'question') {
      setPendingChoice(null);
    }
    if (prevPhaseRef.current && prevPhaseRef.current !== state.phase) {
      if (state.phase === 'finished') {
        playSound('win', soundEnabled);
      } else if (state.phase === 'reveal') {
        const myRes = state.roundResults?.[me.id];
        if (myRes?.correct) {
          playSound('pop', soundEnabled);
        } else if (!isSpectator) {
          playSound('lose', soundEnabled);
        } else {
          playSound('alert', soundEnabled);
        }
      } else if (state.phase === 'question') {
        playSound('move', soundEnabled);
      }
    }
    prevPhaseRef.current = state.phase;
  }, [state, me.id, isSpectator, soundEnabled]);

  const rankedPlayers = useMemo(() => {
    if (!state) return [];
    return [...room.players]
      .map((p) => ({
        ...p,
        score: state.scores[p.playerId] ?? 0,
        streak: state.streaks[p.playerId] ?? 0,
        maxStreak: state.maxStreaks[p.playerId] ?? 0,
        correctCount: state.correctCounts[p.playerId] ?? 0,
        roundResult: state.roundResults?.[p.playerId] ?? null,
      }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.correctCount - a.correctCount ||
          a.seatIndex - b.seatIndex
      );
  }, [room.players, state]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在抽取题库准备抢答...
      </div>
    );
  }

  const remainingMs = Math.max(0, state.phaseEndsAt - nowMs);
  const remainingSec = (remainingMs / 1000).toFixed(1);
  const progressPct =
    state.phaseDurationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / state.phaseDurationMs) * 100))
      : 0;

  const lockedChoice = state.myChoice ?? pendingChoice;
  const myStreak = state.streaks[me.id] ?? 0;
  const myRoundResult = state.roundResults?.[me.id] ?? null;

  const handleSelectOption = async (choiceIndex: number) => {
    if (isSpectator || state.phase !== 'question' || lockedChoice !== null) return;
    setPendingChoice(choiceIndex);
    playSound('tap', soundEnabled);
    const res = await sendAction({ type: 'answer', choiceIndex });
    if (!res.ok) {
      setPendingChoice(null);
    }
  };

  // Final Podium Screen
  if (state.phase === 'finished' || room.status === 'finished') {
    const podium = [rankedPlayers[1], rankedPlayers[0], rankedPlayers[2]].filter(Boolean);
    return (
      <div className="flex-1 flex flex-col gap-3 p-3 max-w-2xl w-full mx-auto">
        <div className="rounded-3xl bg-gradient-to-br from-cyan-600/25 via-blue-700/25 to-slate-950 border border-cyan-400/40 p-5 text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/20 border border-cyan-400/35 px-3 py-1 text-xs font-bold text-cyan-200">
            <Trophy className="w-3.5 h-3.5 text-amber-300" />
            抢答竞猜 · 荣耀领奖台
          </div>
          <h2 className="text-xl font-black text-white">
            ⚡ {rankedPlayers[0]?.nickname ?? '冠军'} 斩获知识之王！
          </h2>

          {/* Top 3 Visual Podium */}
          {podium.length > 0 && (
            <div className="flex items-end justify-center gap-2.5 pt-3">
              {rankedPlayers[1] && (
                <div className="w-24 flex flex-col items-center">
                  <div
                    className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${
                      getAvatarPreset(rankedPlayers[1].avatar).bg
                    } flex items-center justify-center text-xl shadow-lg`}
                  >
                    {getAvatarPreset(rankedPlayers[1].avatar).emoji}
                  </div>
                  <div className="text-xs font-bold text-white truncate max-w-full mt-1">
                    {rankedPlayers[1].nickname}
                  </div>
                  <div className="text-[11px] font-mono font-bold text-slate-300">
                    {rankedPlayers[1].score} 分
                  </div>
                  <div className="w-full h-14 mt-1 rounded-t-xl bg-gradient-to-b from-slate-500/50 to-slate-800/80 border-t border-slate-400/40 flex items-center justify-center text-lg font-black">
                    🥈
                  </div>
                </div>
              )}

              {rankedPlayers[0] && (
                <div className="w-28 flex flex-col items-center">
                  <div
                    className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${
                      getAvatarPreset(rankedPlayers[0].avatar).bg
                    } flex items-center justify-center text-2xl ring-2 ring-amber-300 shadow-lg shadow-amber-500/20`}
                  >
                    {getAvatarPreset(rankedPlayers[0].avatar).emoji}
                  </div>
                  <div className="text-sm font-black text-amber-200 truncate max-w-full mt-1">
                    {rankedPlayers[0].nickname}
                  </div>
                  <div className="text-xs font-mono font-black text-amber-300">
                    {rankedPlayers[0].score} 分
                  </div>
                  <div className="w-full h-20 mt-1 rounded-t-xl bg-gradient-to-b from-amber-500/50 to-amber-900/50 border-t border-amber-300/60 flex items-center justify-center text-2xl font-black">
                    🥇
                  </div>
                </div>
              )}

              {rankedPlayers[2] && (
                <div className="w-24 flex flex-col items-center">
                  <div
                    className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${
                      getAvatarPreset(rankedPlayers[2].avatar).bg
                    } flex items-center justify-center text-xl shadow-lg`}
                  >
                    {getAvatarPreset(rankedPlayers[2].avatar).emoji}
                  </div>
                  <div className="text-xs font-bold text-white truncate max-w-full mt-1">
                    {rankedPlayers[2].nickname}
                  </div>
                  <div className="text-[11px] font-mono font-bold text-slate-300">
                    {rankedPlayers[2].score} 分
                  </div>
                  <div className="w-full h-11 mt-1 rounded-t-xl bg-gradient-to-b from-orange-700/50 to-slate-800/80 border-t border-orange-400/40 flex items-center justify-center text-lg font-black">
                    🥉
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Full Score Breakdown */}
        <div className="rounded-3xl bg-slate-900/95 border border-slate-800 p-3 space-y-2">
          {rankedPlayers.map((p, idx) => {
            const avatar = getAvatarPreset(p.avatar);
            return (
              <div
                key={p.playerId}
                className={`flex items-center justify-between gap-2.5 rounded-2xl p-2.5 border ${
                  idx === 0
                    ? 'bg-amber-500/15 border-amber-400/40'
                    : 'bg-slate-800/60 border-slate-700/60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 text-center font-black text-sm text-slate-300">
                    #{idx + 1}
                  </span>
                  <div
                    className={`w-9 h-9 rounded-xl bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-lg shrink-0`}
                  >
                    {avatar.emoji}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {p.nickname}
                      {p.playerId === me.id && (
                        <span className="ml-1 text-[10px] text-cyan-300">(我)</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      答对 {p.correctCount}/{state.totalQuestions} 题
                      {p.maxStreak >= 2 && (
                        <span className="ml-2 text-orange-300">🔥 最高 {p.maxStreak} 连击</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-black text-cyan-300 font-mono">{p.score}</div>
                  <div className="text-[10px] text-slate-400">总分</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-3 p-3 max-w-2xl w-full mx-auto">
      {/* Energetic Game-Show Header */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-cyan-950/60 to-slate-900 border border-cyan-500/35 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-xl bg-cyan-500/20 border border-cyan-400/40 px-2.5 py-1 text-xs font-black text-cyan-200">
              第 {state.questionIndex + 1} / {state.totalQuestions} 题
            </span>
            {state.question && (
              <span className="rounded-full bg-indigo-500/20 border border-indigo-400/35 px-2.5 py-0.5 text-[11px] font-bold text-indigo-200">
                {state.question.category}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!isSpectator && myStreak >= 2 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/25 border border-orange-400/50 px-2.5 py-0.5 text-xs font-black text-orange-200 animate-pulse">
                <Flame className="w-3.5 h-3.5 text-orange-400" />
                {myStreak}连击
              </span>
            )}
            <div
              className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-mono font-black ${
                state.phase === 'question' && remainingMs <= 4000
                  ? 'bg-rose-500/25 text-rose-300 animate-pulse'
                  : 'bg-slate-800 text-cyan-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {remainingSec}s
            </div>
          </div>
        </div>

        {/* Shrinking Timer Bar */}
        <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-75 ${
              state.phase === 'reveal'
                ? 'bg-emerald-400'
                : progressPct <= 25
                  ? 'bg-gradient-to-r from-rose-500 to-red-400'
                  : progressPct <= 55
                    ? 'bg-gradient-to-r from-amber-400 to-orange-400'
                    : 'bg-gradient-to-r from-cyan-400 to-blue-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Question Card */}
      {state.question && (
        <div className="rounded-3xl bg-slate-900/95 border border-slate-700/80 p-5 shadow-xl shadow-black/30 space-y-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 text-cyan-300 font-semibold">
              <Zap className="w-3.5 h-3.5" />
              {state.phase === 'question' ? '极速抢答中 · 越快答对分越高' : '本题答案揭晓'}
            </span>
            <span>
              已作答 {state.answeredIds.length}/{room.players.length}
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-black text-white leading-snug">
            {state.question.question}
          </h2>
        </div>
      )}

      {/* 4 Big Colored A/B/C/D Answer Buttons */}
      {state.question && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {state.question.options.map((optText, idx) => {
            const style = OPTION_STYLES[idx];
            const isLockedHere = lockedChoice === idx;
            const isRevealed = state.phase === 'reveal';
            const isCorrect = isRevealed && state.correctIndex === idx;
            const isMyWrong = isRevealed && isLockedHere && !isCorrect;
            const count = state.choiceCounts ? state.choiceCounts[idx] : 0;

            let cardClasses = `bg-gradient-to-r ${style.idle}`;
            if (isRevealed) {
              if (isCorrect) {
                cardClasses =
                  'bg-gradient-to-r from-emerald-500 to-teal-500 border-emerald-200 ring-2 ring-emerald-300 shadow-lg shadow-emerald-500/30';
              } else if (isMyWrong) {
                cardClasses =
                  'bg-gradient-to-r from-rose-700/85 to-red-800/85 border-rose-300 ring-2 ring-rose-400';
              } else {
                cardClasses = 'bg-slate-900/80 border-slate-800 opacity-45';
              }
            } else if (isLockedHere) {
              cardClasses = `bg-gradient-to-r ${style.idle} ring-2 ring-white scale-[1.01] shadow-lg`;
            } else if (lockedChoice !== null) {
              cardClasses = `bg-gradient-to-r ${style.idle} opacity-45`;
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={isSpectator || state.phase !== 'question' || lockedChoice !== null}
                onClick={() => handleSelectOption(idx)}
                className={`relative min-h-[58px] rounded-2xl border px-3.5 py-3 text-left flex items-center justify-between gap-2.5 transition active:scale-[0.98] ${cardClasses}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-xl flex items-center justify-center font-black text-sm shrink-0 ${style.badge}`}
                  >
                    {style.letter}
                  </span>
                  <span className="font-bold text-sm sm:text-base text-white leading-snug break-words">
                    {optText}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!isRevealed && isLockedHere && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/60 px-2 py-0.5 text-[11px] font-bold text-white">
                      <Lock className="w-3 h-3" />
                      已锁定
                    </span>
                  )}
                  {isRevealed && (
                    <span className="rounded-lg bg-slate-950/55 px-2 py-0.5 text-xs font-mono font-bold text-white">
                      {count}人
                    </span>
                  )}
                  {isCorrect && <CheckCircle2 className="w-5 h-5 text-white shrink-0" />}
                  {isMyWrong && <XCircle className="w-5 h-5 text-rose-200 shrink-0" />}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Reveal Feedback & Fastest Correct Banner */}
      {state.phase === 'reveal' && (
        <div className="rounded-2xl bg-slate-900/95 border border-slate-700/80 p-3 space-y-2">
          {!isSpectator && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-bold flex items-center justify-between ${
                myRoundResult?.correct
                  ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                  : 'bg-rose-500/15 border border-rose-400/35 text-rose-200'
              }`}
            >
              {myRoundResult?.correct ? (
                <>
                  <span>
                    🎉 回答正确！用时 {(myRoundResult.elapsedMs / 1000).toFixed(2)} 秒
                    {myRoundResult.streakBonus > 0 && ` · 连击 +${myRoundResult.streakBonus}`}
                  </span>
                  <span className="text-sm font-black text-amber-300">
                    +{myRoundResult.pointsEarned} 分
                  </span>
                </>
              ) : (
                <span>
                  {myRoundResult ? '😅 差一点点，下题稳住扳回来！' : '⏱️ 超时未作答，手速要加快哦！'}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-xs px-1">
            {state.fastestCorrect ? (
              <div className="flex items-center gap-1.5 text-amber-200 font-semibold">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                最快答对：
                <span className="font-black text-white">{state.fastestCorrect.nickname}</span>
                <span className="text-cyan-300 font-mono">
                  ({(state.fastestCorrect.elapsedMs / 1000).toFixed(2)}s)
                </span>
              </div>
            ) : (
              <div className="text-slate-400">本题全员遗憾翻车，无人答对！</div>
            )}
            <span className="text-[11px] text-slate-400 shrink-0">即将进入下一题...</span>
          </div>
        </div>
      )}

      {/* Live Leaderboard Strip */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            实时积分榜
          </span>
          <span className="text-[11px] font-normal text-slate-400">共 {room.players.length} 人</span>
        </div>

        <div className="space-y-1.5">
          {rankedPlayers.map((p, idx) => {
            const avatar = getAvatarPreset(p.avatar);
            const answeredNow = state.answeredIds.includes(p.playerId);
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
            return (
              <div
                key={p.playerId}
                className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 border ${
                  p.playerId === me.id
                    ? 'bg-cyan-500/15 border-cyan-400/40'
                    : 'bg-slate-800/50 border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-6 text-center text-xs font-black text-slate-300 shrink-0">
                    {medal}
                  </span>
                  <div
                    className={`w-7 h-7 rounded-lg bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-sm shrink-0`}
                  >
                    {avatar.emoji}
                  </div>
                  <span className="text-xs font-bold text-white truncate">{p.nickname}</span>
                  {p.streak >= 2 && (
                    <span className="inline-flex items-center gap-0.5 rounded-md bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-bold text-orange-300 shrink-0">
                      🔥{p.streak}
                    </span>
                  )}
                  {state.phase === 'question' && answeredNow && (
                    <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 shrink-0">
                      已锁答
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {state.phase === 'reveal' && p.roundResult && p.roundResult.pointsEarned > 0 && (
                    <span className="text-[11px] font-mono font-bold text-emerald-300">
                      +{p.roundResult.pointsEarned}
                    </span>
                  )}
                  <span className="text-sm font-mono font-black text-amber-300">{p.score}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default QuizRushGame;
