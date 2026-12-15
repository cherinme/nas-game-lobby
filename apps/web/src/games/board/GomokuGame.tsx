import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import { Check, Clock, Flag, ShieldCheck, Undo2, X } from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface GomokuPendingUndo {
  requesterId: string;
  requesterSeat: 0 | 1;
  targetSeat: 0 | 1;
  stepsToUndo: number;
}

interface GomokuViewState {
  board: number[][];
  seats: [string, string];
  turnIndex: 0 | 1;
  turnSeconds: number;
  remainingMs: number | null;
  moveCount: number;
  lastMove: { r: number; c: number } | null;
  winLine: Array<{ r: number; c: number }> | null;
  winner: 0 | 1 | 'draw' | null;
  winReason: 'five' | 'timeout' | 'resign' | 'draw' | null;
  pendingUndo: GomokuPendingUndo | null;
  canUndo: boolean;
}

const BOARD_SIZE = 15;
const STAR_POINTS: ReadonlyArray<readonly [number, number]> = [
  [3, 3],
  [3, 11],
  [7, 7],
  [11, 3],
  [11, 11],
];
const COL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return true;
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
}

const GomokuGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as GomokuViewState | null;

  const [confirmMode, setConfirmMode] = useState<boolean>(() => detectTouchDevice());
  const [preview, setPreview] = useState<{ r: number; c: number } | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [displayMs, setDisplayMs] = useState<number | null>(null);

  const prevMoveCountRef = useRef<number>(0);
  const prevWinnerRef = useRef<GomokuViewState['winner']>(null);
  const prevUndoRef = useRef<boolean>(false);

  const mySeatIndex = useMemo(() => {
    if (!state || isSpectator) return -1;
    return state.seats.indexOf(me.id);
  }, [state, isSpectator, me.id]);

  // Smooth local countdown synced from server remainingMs
  useEffect(() => {
    if (!state || state.remainingMs === null || state.winner !== null) {
      setDisplayMs(null);
      return;
    }
    const baseMs = state.remainingMs;
    const syncedAt = Date.now();
    setDisplayMs(baseMs);

    if (state.pendingUndo) return;

    const timer = window.setInterval(() => {
      const elapsed = Date.now() - syncedAt;
      setDisplayMs(Math.max(0, baseMs - elapsed));
    }, 200);
    return () => window.clearInterval(timer);
  }, [state?.remainingMs, state?.turnIndex, state?.winner, Boolean(state?.pendingUndo)]);

  // Clear preview on board change
  useEffect(() => {
    setPreview(null);
  }, [state?.moveCount, state?.turnIndex, state?.winner]);

  // Sound cues
  useEffect(() => {
    if (!state) return;
    if (state.moveCount > prevMoveCountRef.current) {
      playSound('move', soundEnabled);
    }
    prevMoveCountRef.current = state.moveCount;

    if (state.pendingUndo && !prevUndoRef.current) {
      playSound('alert', soundEnabled);
    }
    prevUndoRef.current = Boolean(state.pendingUndo);

    if (state.winner !== null && prevWinnerRef.current === null) {
      if (state.winner === 'draw') {
        playSound('pop', soundEnabled);
      } else if (mySeatIndex !== -1) {
        playSound(state.winner === mySeatIndex ? 'win' : 'lose', soundEnabled);
      } else {
        playSound('win', soundEnabled);
      }
    }
    prevWinnerRef.current = state.winner;
  }, [state?.moveCount, state?.winner, state?.pendingUndo, mySeatIndex, soundEnabled]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!confirmResign) return;
    const id = window.setTimeout(() => setConfirmResign(false), 3500);
    return () => window.clearTimeout(id);
  }, [confirmResign]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-8">
        正在初始化五子棋盘...
      </div>
    );
  }

  const isFinished = room.status === 'finished' || state.winner !== null;
  const isMyTurn = !isFinished && !isSpectator && mySeatIndex === state.turnIndex;
  const canInteract = isMyTurn && !state.pendingUndo && !busy;

  const winSet = new Set((state.winLine ?? []).map((p) => `${p.r},${p.c}`));

  const seatPlayers = state.seats.map((pid) => room.players.find((p) => p.playerId === pid));
  const remainingSec = displayMs !== null ? Math.ceil(displayMs / 1000) : null;
  const timerPct =
    state.turnSeconds > 0 && displayMs !== null
      ? Math.max(0, Math.min(100, (displayMs / (state.turnSeconds * 1000)) * 100))
      : 100;
  const timerDanger = remainingSec !== null && remainingSec <= 10;

  const submitPlace = async (r: number, c: number) => {
    if (!canInteract) return;
    setBusy(true);
    const res = await sendAction({ type: 'place', r, c });
    setBusy(false);
    setPreview(null);
    if (!res.ok && res.error) {
      setToast(res.error);
      playSound('alert', soundEnabled);
    }
  };

  const handleCellTap = (r: number, c: number) => {
    if (!canInteract) return;
    if (state.board[r][c] !== 0) return;

    if (confirmMode) {
      if (preview && preview.r === r && preview.c === c) {
        void submitPlace(r, c);
      } else {
        setPreview({ r, c });
        playSound('tap', soundEnabled);
      }
    } else {
      void submitPlace(r, c);
    }
  };

  const handleUndoRequest = async () => {
    if (!state.canUndo || busy) return;
    setBusy(true);
    const res = await sendAction({ type: 'undo_request' });
    setBusy(false);
    if (!res.ok && res.error) {
      setToast(res.error);
    } else {
      playSound('tap', soundEnabled);
    }
  };

  const handleUndoRespond = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    const res = await sendAction({ type: 'undo_respond', accept });
    setBusy(false);
    if (!res.ok && res.error) {
      setToast(res.error);
    } else {
      playSound('tap', soundEnabled);
    }
  };

  const handleResign = async () => {
    if (isFinished || isSpectator || busy) return;
    if (!confirmResign) {
      setConfirmResign(true);
      playSound('tap', soundEnabled);
      return;
    }
    setConfirmResign(false);
    setBusy(true);
    const res = await sendAction({ type: 'resign' });
    setBusy(false);
    if (!res.ok && res.error) setToast(res.error);
  };

  // Board geometry in SVG viewBox (0..1600)
  // Grid occupies margin 100..1500 -> step = 100
  const STEP = 100;
  const PAD = 100;
  const VIEW = PAD * 2 + STEP * (BOARD_SIZE - 1); // 1600

  return (
    <div className="flex-1 flex flex-col items-center justify-between w-full max-w-xl mx-auto px-3 py-3 gap-2.5 select-none">
      {/* Players & Turn Banner */}
      <div className="w-full space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {[0, 1].map((idx) => {
            const seat = seatPlayers[idx];
            const av = getAvatarPreset(seat?.avatar ?? 'fox');
            const active = !isFinished && state.turnIndex === idx;
            const isBlack = idx === 0;
            const isWinner = state.winner === idx;

            return (
              <div
                key={idx}
                className={`relative flex items-center gap-2 rounded-2xl px-2.5 py-2 border transition ${
                  isWinner
                    ? 'bg-amber-500/15 border-amber-400/60 shadow-lg shadow-amber-500/10'
                    : active
                      ? 'bg-slate-800/95 border-indigo-400/70 shadow-md shadow-indigo-500/15'
                      : 'bg-slate-900/80 border-slate-800/90 opacity-80'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl bg-gradient-to-br ${av.bg} flex items-center justify-center text-lg shrink-0`}
                >
                  {av.emoji}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span
                      className={`inline-block w-3 h-3 rounded-full shrink-0 border ${
                        isBlack
                          ? 'bg-slate-950 border-slate-500 shadow-inner'
                          : 'bg-stone-100 border-stone-400'
                      }`}
                    />
                    <span className="text-xs font-bold text-white truncate">
                      {seat?.nickname ?? (isBlack ? '黑方' : '白方')}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1">
                    <span>{isBlack ? '黑棋先手' : '白棋后手'}</span>
                    {seat?.playerId === me.id && (
                      <span className="rounded bg-indigo-500/20 text-indigo-300 px-1">我</span>
                    )}
                    {active && <span className="text-emerald-400 font-semibold">· 思考中</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Turn Countdown Bar */}
        {!isFinished && (
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-1.5 flex items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold shrink-0">
              <Clock className={`w-3.5 h-3.5 ${timerDanger ? 'text-rose-400 animate-pulse' : 'text-amber-400'}`} />
              <span className={isMyTurn ? 'text-emerald-300' : 'text-slate-300'}>
                {isMyTurn ? '轮到你落子' : `等待${state.turnIndex === 0 ? '黑方' : '白方'}落子`}
              </span>
            </div>

            {state.turnSeconds > 0 && remainingSec !== null ? (
              <>
                <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${
                      timerDanger
                        ? 'bg-gradient-to-r from-rose-500 to-orange-500'
                        : 'bg-gradient-to-r from-amber-400 to-emerald-400'
                    }`}
                    style={{ width: `${timerPct}%` }}
                  />
                </div>
                <span
                  className={`font-mono text-xs font-bold w-8 text-right ${
                    timerDanger ? 'text-rose-400' : 'text-slate-200'
                  }`}
                >
                  {remainingSec}s
                </span>
              </>
            ) : (
              <span className="ml-auto text-[11px] text-slate-500">第 {state.moveCount + 1} 手 · 不限时</span>
            )}
          </div>
        )}
      </div>

      {/* Pending Undo Approval Bar */}
      {state.pendingUndo && !isFinished && (
        <div className="w-full rounded-2xl bg-amber-500/15 border border-amber-400/40 px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="text-xs text-amber-100 font-medium">
            {state.pendingUndo.targetSeat === mySeatIndex
              ? '对方申请悔棋，是否同意撤回？'
              : state.pendingUndo.requesterSeat === mySeatIndex
                ? '已发送悔棋申请，等待对方确认...'
                : '双方正在协商悔棋...'}
          </div>
          {state.pendingUndo.targetSeat === mySeatIndex && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => void handleUndoRespond(false)}
                disabled={busy}
                className="rounded-xl bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 active:scale-95"
              >
                拒绝
              </button>
              <button
                onClick={() => void handleUndoRespond(true)}
                disabled={busy}
                className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950 active:scale-95"
              >
                同意
              </button>
            </div>
          )}
          {state.pendingUndo.requesterSeat === mySeatIndex && (
            <button
              onClick={() => void handleUndoRespond(false)}
              disabled={busy}
              className="rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 active:scale-95 shrink-0"
            >
              撤回申请
            </button>
          )}
        </div>
      )}

      {/* Warm Wood 15x15 SVG Board */}
      <div className="w-full max-w-[460px] aspect-square relative rounded-2xl p-1.5 bg-gradient-to-br from-[#8c5a2b] via-[#6e421c] to-[#4e2d12] shadow-2xl shadow-black/60 border border-amber-700/40">
        <svg
          viewBox={`0 0 ${VIEW} ${VIEW}`}
          className="w-full h-full rounded-xl block touch-manipulation"
        >
          <defs>
            <linearGradient id="gomoku-wood" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e5b974" />
              <stop offset="50%" stopColor="#d59e52" />
              <stop offset="100%" stopColor="#c48b3e" />
            </linearGradient>
            <radialGradient id="stone-black" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#5a606c" />
              <stop offset="35%" stopColor="#1e222a" />
              <stop offset="100%" stopColor="#07080b" />
            </radialGradient>
            <radialGradient id="stone-white" cx="35%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="65%" stopColor="#e7e5e0" />
              <stop offset="100%" stopColor="#b8b3a8" />
            </radialGradient>
            <filter id="stone-shadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="2" dy="4" stdDeviation="3.5" floodColor="#2b1706" floodOpacity="0.48" />
            </filter>
          </defs>

          {/* Wood surface */}
          <rect x="0" y="0" width={VIEW} height={VIEW} rx="24" fill="url(#gomoku-wood)" />
          {/* Subtle wood grain bands */}
          <rect x="24" y="24" width={VIEW - 48} height={VIEW - 48} rx="16" fill="none" stroke="#855220" strokeOpacity="0.35" strokeWidth="4" />

          {/* Coordinate labels */}
          {COL_LABELS.map((lbl, idx) => {
            const x = PAD + idx * STEP;
            return (
              <text
                key={`col-${lbl}`}
                x={x}
                y={52}
                textAnchor="middle"
                fontSize="26"
                fontWeight="700"
                fill="#5e3a16"
                fillOpacity="0.65"
              >
                {lbl}
              </text>
            );
          })}
          {Array.from({ length: BOARD_SIZE }, (_, idx) => {
            const y = PAD + idx * STEP + 9;
            return (
              <text
                key={`row-${idx}`}
                x={46}
                y={y}
                textAnchor="middle"
                fontSize="24"
                fontWeight="700"
                fill="#5e3a16"
                fillOpacity="0.65"
              >
                {BOARD_SIZE - idx}
              </text>
            );
          })}

          {/* Grid lines */}
          {Array.from({ length: BOARD_SIZE }, (_, i) => {
            const pos = PAD + i * STEP;
            const isEdge = i === 0 || i === BOARD_SIZE - 1;
            const strokeW = isEdge ? 4.5 : 2.6;
            return (
              <g key={`grid-${i}`}>
                <line x1={PAD} y1={pos} x2={VIEW - PAD} y2={pos} stroke="#4e2e0f" strokeWidth={strokeW} />
                <line x1={pos} y1={PAD} x2={pos} y2={VIEW - PAD} stroke="#4e2e0f" strokeWidth={strokeW} />
              </g>
            );
          })}

          {/* Star points (天元 & 星位) */}
          {STAR_POINTS.map(([r, c]) => (
            <circle
              key={`star-${r}-${c}`}
              cx={PAD + c * STEP}
              cy={PAD + r * STEP}
              r={11}
              fill="#4e2e0f"
            />
          ))}

          {/* Placed Stones */}
          {state.board.map((row, r) =>
            row.map((cell, c) => {
              if (cell === 0) return null;
              const cx = PAD + c * STEP;
              const cy = PAD + r * STEP;
              const isLast = state.lastMove?.r === r && state.lastMove?.c === c;
              const isWinCell = winSet.has(`${r},${c}`);

              return (
                <g key={`stone-${r}-${c}`}>
                  {isWinCell && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={47}
                      fill="none"
                      stroke="#facc15"
                      strokeWidth="9"
                      strokeOpacity="0.95"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={41}
                    fill={cell === 1 ? 'url(#stone-black)' : 'url(#stone-white)'}
                    filter="url(#stone-shadow)"
                  />
                  {isLast && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={11}
                      fill={cell === 1 ? '#fb7185' : '#e11d48'}
                      stroke="#ffffff"
                      strokeWidth="3"
                    />
                  )}
                </g>
              );
            })
          )}

          {/* Touch-confirm preview stone */}
          {preview && canInteract && state.board[preview.r][preview.c] === 0 && (
            <g>
              <circle
                cx={PAD + preview.c * STEP}
                cy={PAD + preview.r * STEP}
                r={45}
                fill="none"
                stroke="#10b981"
                strokeWidth="7"
                strokeDasharray="14 8"
              />
              <circle
                cx={PAD + preview.c * STEP}
                cy={PAD + preview.r * STEP}
                r={39}
                fill={mySeatIndex === 0 ? 'url(#stone-black)' : 'url(#stone-white)'}
                fillOpacity="0.62"
              />
            </g>
          )}

          {/* Invisible tap hit targets */}
          {Array.from({ length: BOARD_SIZE }, (_, r) =>
            Array.from({ length: BOARD_SIZE }, (_, c) => (
              <rect
                key={`hit-${r}-${c}`}
                x={PAD + c * STEP - STEP / 2}
                y={PAD + r * STEP - STEP / 2}
                width={STEP}
                height={STEP}
                fill="transparent"
                className={canInteract && state.board[r][c] === 0 ? 'cursor-pointer' : ''}
                onClick={() => handleCellTap(r, c)}
              />
            ))
          )}
        </svg>

        {/* Floating toast inside board area */}
        {toast && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/90 border border-rose-500/40 px-3.5 py-1.5 text-xs font-semibold text-rose-200 shadow-lg pointer-events-none whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>

      {/* Preview Confirm Bar (when confirmMode is ON and a square is selected) */}
      {preview && canInteract ? (
        <div className="w-full rounded-2xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-emerald-200">
            落点预览：{COL_LABELS[preview.c]}
            {BOARD_SIZE - preview.r}（再次点击或点右侧确认）
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setPreview(null)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 active:scale-95"
            >
              <X className="w-3.5 h-3.5" />
              取消
            </button>
            <button
              onClick={() => void submitPlace(preview.r, preview.c)}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-md shadow-emerald-500/25 active:scale-95"
            >
              <Check className="w-3.5 h-3.5" />
              确认落子
            </button>
          </div>
        </div>
      ) : (
        <div className="w-full flex items-center justify-between gap-2 pt-0.5">
          <button
            onClick={() => {
              setConfirmMode((v) => !v);
              setPreview(null);
              playSound('tap', soundEnabled);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold border transition active:scale-95 ${
              confirmMode
                ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            防误触确认：{confirmMode ? '开' : '关'}
          </button>

          {!isSpectator && !isFinished && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleUndoRequest()}
                disabled={!state.canUndo || busy}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 active:scale-95 disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
                悔棋
              </button>
              <button
                onClick={() => void handleResign()}
                disabled={busy}
                className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold border active:scale-95 ${
                  confirmResign
                    ? 'bg-rose-500 border-rose-400 text-white'
                    : 'bg-slate-900 border-slate-700 text-rose-300'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
                {confirmResign ? '确认认输?' : '认输'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default GomokuGame;
