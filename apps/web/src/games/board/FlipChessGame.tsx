import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import { Flag, RotateCw } from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type FlipColor = 'red' | 'black';

interface FlipPieceSummary {
  id: string;
  color: FlipColor;
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
}

type FlipViewCell =
  | null
  | { id: string; faceUp: false }
  | { id: string; faceUp: true; color: FlipColor; rank: 1 | 2 | 3 | 4 | 5 | 6 | 7; label: string };

type FlipLastAction =
  | { type: 'flip'; r: number; c: number; piece: FlipPieceSummary; seat: 0 | 1 }
  | {
      type: 'move';
      fr: number;
      fc: number;
      tr: number;
      tc: number;
      piece: FlipPieceSummary;
      captured?: FlipPieceSummary;
      seat: 0 | 1;
    };

interface FlipChessViewState {
  board: FlipViewCell[][];
  seats: [string, string];
  seatColors: [FlipColor | null, FlipColor | null];
  turnIndex: 0 | 1;
  moveCount: number;
  captured: { red: FlipPieceSummary[]; black: FlipPieceSummary[] };
  remaining: { red: number; black: number };
  faceDownCount: number;
  lastAction: FlipLastAction | null;
  winner: 0 | 1 | null;
  winReason: 'eliminated' | 'no_moves' | 'resign' | null;
}

const ROWS = 4;
const COLS = 8;
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

function canRegularCapture(attackerRank: number, defenderRank: number): boolean {
  if (attackerRank === 1 && defenderRank === 7) return true;
  if (attackerRank === 7 && defenderRank === 1) return false;
  return attackerRank >= defenderRank;
}

function computeValidTargets(
  board: FlipViewCell[][],
  r: number,
  c: number
): Map<string, 'move' | 'capture'> {
  const result = new Map<string, 'move' | 'capture'>();
  const src = board[r]?.[c];
  if (!src || !src.faceUp) return result;

  if (src.rank === 2) {
    // 1-step empty move
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && board[nr][nc] === null) {
        result.set(`${nr},${nc}`, 'move');
      }
    }
    // Jump capture with exactly 1 screen
    for (const [dr, dc] of DIRS) {
      let nr = r + dr;
      let nc = c + dc;
      let screenFound = false;
      while (inBounds(nr, nc)) {
        const cell = board[nr][nc];
        if (cell !== null) {
          if (!screenFound) {
            screenFound = true;
          } else {
            if (cell.faceUp && cell.color !== src.color) {
              result.set(`${nr},${nc}`, 'capture');
            }
            break;
          }
        }
        nr += dr;
        nc += dc;
      }
    }
    return result;
  }

  for (const [dr, dc] of DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc)) continue;
    const dst = board[nr][nc];
    if (dst === null) {
      result.set(`${nr},${nc}`, 'move');
    } else if (dst.faceUp && dst.color !== src.color && canRegularCapture(src.rank, dst.rank)) {
      result.set(`${nr},${nc}`, 'capture');
    }
  }
  return result;
}

const FlipChessGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as FlipChessViewState | null;

  const [vertical, setVertical] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 560 : true
  );
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const prevMoveCountRef = useRef(0);
  const prevWinnerRef = useRef<0 | 1 | null>(null);

  const mySeatIndex = useMemo(() => {
    if (!state || isSpectator) return -1;
    return state.seats.indexOf(me.id);
  }, [state, isSpectator, me.id]);

  const myColor: FlipColor | null =
    state && (mySeatIndex === 0 || mySeatIndex === 1) ? state.seatColors[mySeatIndex] : null;

  // Clear selection whenever state progresses
  useEffect(() => {
    setSelected(null);
  }, [state?.moveCount, state?.turnIndex, state?.winner]);

  // Sound feedback
  useEffect(() => {
    if (!state) return;
    if (state.moveCount > prevMoveCountRef.current) {
      if (state.lastAction?.type === 'move' && state.lastAction.captured) {
        playSound('pop', soundEnabled);
      } else {
        playSound('move', soundEnabled);
      }
    }
    prevMoveCountRef.current = state.moveCount;

    if (state.winner !== null && prevWinnerRef.current === null) {
      if (mySeatIndex !== -1) {
        playSound(state.winner === mySeatIndex ? 'win' : 'lose', soundEnabled);
      } else {
        playSound('win', soundEnabled);
      }
    }
    prevWinnerRef.current = state.winner;
  }, [state?.moveCount, state?.winner, state?.lastAction, mySeatIndex, soundEnabled]);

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

  const validTargets = useMemo(() => {
    if (!state || !selected) return new Map<string, 'move' | 'capture'>();
    return computeValidTargets(state.board, selected.r, selected.c);
  }, [state, selected]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-8">
        正在洗牌布置暗棋...
      </div>
    );
  }

  const isFinished = room.status === 'finished' || state.winner !== null;
  const isMyTurn = !isFinished && !isSpectator && mySeatIndex === state.turnIndex;
  const seatPlayers = state.seats.map((pid) => room.players.find((p) => p.playerId === pid));

  const handleCellTap = async (r: number, c: number) => {
    if (!isMyTurn || busy) return;
    const cell = state.board[r][c];
    const key = `${r},${c}`;

    // If a piece is currently selected and tapped cell is a legal move/capture destination
    if (selected && validTargets.has(key)) {
      setBusy(true);
      const res = await sendAction({ type: 'move', fr: selected.r, fc: selected.c, tr: r, tc: c });
      setBusy(false);
      setSelected(null);
      if (!res.ok && res.error) {
        setToast(res.error);
        playSound('alert', soundEnabled);
      }
      return;
    }

    // Clicking a face-down tile flips it
    if (cell && !cell.faceUp) {
      setSelected(null);
      setBusy(true);
      const res = await sendAction({ type: 'flip', r, c });
      setBusy(false);
      if (!res.ok && res.error) {
        setToast(res.error);
        playSound('alert', soundEnabled);
      }
      return;
    }

    // Selecting or switching own face-up piece
    if (cell && cell.faceUp && myColor && cell.color === myColor) {
      if (selected && selected.r === r && selected.c === c) {
        setSelected(null);
      } else {
        setSelected({ r, c });
        playSound('tap', soundEnabled);
      }
      return;
    }

    // Clicking anywhere else clears selection
    if (selected) {
      setSelected(null);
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

  // Visual grid coordinates:
  // Horizontal (default wide): 4 visual rows x 8 visual cols -> (r = vr, c = vc)
  // Vertical (mobile portrait): 8 visual rows x 4 visual cols -> 90deg CW rotation (r = 3 - vc, c = vr)
  // Both preserve strict orthogonal adjacency and straight cannon lines!
  const visRows = vertical ? 8 : 4;
  const visCols = vertical ? 4 : 8;

  const isLastTarget = (r: number, c: number): boolean => {
    if (!state.lastAction) return false;
    if (state.lastAction.type === 'flip') return state.lastAction.r === r && state.lastAction.c === c;
    return state.lastAction.tr === r && state.lastAction.tc === c;
  };

  const isLastOrigin = (r: number, c: number): boolean => {
    return (
      state.lastAction?.type === 'move' && state.lastAction.fr === r && state.lastAction.fc === c
    );
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-between w-full max-w-2xl mx-auto px-3 py-3 gap-2.5 select-none">
      {/* Player Matchup Strip */}
      <div className="w-full grid grid-cols-2 gap-2">
        {[0, 1].map((idx) => {
          const seat = seatPlayers[idx];
          const av = getAvatarPreset(seat?.avatar ?? 'fox');
          const color = state.seatColors[idx];
          const active = !isFinished && state.turnIndex === idx;
          const isWinner = state.winner === idx;
          const remainingCount = color ? state.remaining[color] : 16;

          return (
            <div
              key={idx}
              className={`rounded-2xl px-2.5 py-2 border flex items-center gap-2 transition ${
                isWinner
                  ? 'bg-amber-500/20 border-amber-400/70'
                  : active
                    ? color === 'red'
                      ? 'bg-rose-950/60 border-rose-400/70 shadow-md shadow-rose-500/15'
                      : color === 'black'
                        ? 'bg-slate-800 border-amber-400/70 shadow-md shadow-amber-500/10'
                        : 'bg-slate-800 border-indigo-400/70'
                    : 'bg-slate-900/80 border-slate-800 opacity-80'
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
                    className={`rounded px-1.5 py-0.5 text-[10px] font-black shrink-0 ${
                      color === 'red'
                        ? 'bg-red-600 text-white'
                        : color === 'black'
                          ? 'bg-zinc-900 border border-zinc-500 text-zinc-100'
                          : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    {color === 'red' ? '红方' : color === 'black' ? '黑方' : '待定'}
                  </span>
                  <span className="text-xs font-bold text-white truncate">
                    {seat?.nickname ?? `玩家${idx + 1}`}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                  <span>余子 {remainingCount}</span>
                  {seat?.playerId === me.id && (
                    <span className="rounded bg-indigo-500/20 text-indigo-300 px-1">我</span>
                  )}
                  {active && <span className="text-emerald-400 font-semibold">· 回合中</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Action Status Strip */}
      <div className="w-full flex items-center justify-between gap-2 rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-1.5 text-xs">
        <span className={isMyTurn ? 'text-emerald-300 font-bold' : 'text-slate-300'}>
          {isFinished
            ? '本局已分胜负'
            : !state.seatColors[0]
              ? isMyTurn
                ? '请你先翻开任意一颗棋子定红黑'
                : '等待先手翻开第一颗棋子'
              : isMyTurn
                ? selected
                  ? '请点击高亮格移动或吃子'
                  : '轮到你：翻开暗子或选己方棋子走动'
                : `等待 ${seatPlayers[state.turnIndex]?.nickname ?? '对手'} 行动...`}
        </span>
        <span className="text-[11px] text-slate-500 shrink-0">暗子 {state.faceDownCount}</span>
      </div>

      {/* Carved Wood Board */}
      <div className="relative w-full flex justify-center">
        <div
          className={`w-full rounded-2xl p-2 bg-gradient-to-br from-[#7c4d25] via-[#5e3618] to-[#3f220d] border-2 border-amber-700/50 shadow-2xl shadow-black/60 ${
            vertical ? 'max-w-[340px]' : 'max-w-[600px]'
          }`}
        >
          <div
            className="grid gap-1.5 bg-[#3b200d]/70 p-1.5 rounded-xl"
            style={{
              gridTemplateColumns: `repeat(${visCols}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: visRows }, (_, vr) =>
              Array.from({ length: visCols }, (_, vc) => {
                const r = vertical ? ROWS - 1 - vc : vr;
                const c = vertical ? vr : vc;
                const cell = state.board[r][c];
                const key = `${r},${c}`;
                const targetKind = validTargets.get(key);
                const isSelected = selected?.r === r && selected?.c === c;
                const lastTgt = isLastTarget(r, c);
                const lastOrg = isLastOrigin(r, c);

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!isMyTurn || busy}
                    onClick={() => void handleCellTap(r, c)}
                    className={`relative aspect-square rounded-xl flex items-center justify-center transition-all duration-150 touch-manipulation border ${
                      targetKind === 'capture'
                        ? 'bg-rose-500/25 border-rose-400 ring-2 ring-rose-400/70'
                        : targetKind === 'move'
                          ? 'bg-emerald-500/20 border-emerald-400/75 cursor-pointer active:scale-95'
                          : lastOrg
                            ? 'bg-amber-900/40 border-amber-500/45'
                            : 'bg-[#cfa063]/20 border-[#a9763c]/35'
                    }`}
                  >
                    {/* Subtle carved slot cross */}
                    {!cell && (
                      <span className="w-2 h-2 rounded-full bg-amber-200/15 pointer-events-none" />
                    )}

                    {/* Valid empty move dot */}
                    {!cell && targetKind === 'move' && (
                      <span className="w-3.5 h-3.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse" />
                    )}

                    {/* Face-down jade/wood tile */}
                    {cell && !cell.faceUp && (
                      <div
                        className={`w-[86%] h-[86%] rounded-full bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-950 border-2 border-emerald-400/45 shadow-[0_4px_10px_rgba(0,0,0,0.55)] flex items-center justify-center transition ${
                          isMyTurn ? 'hover:brightness-110 active:scale-90 cursor-pointer' : ''
                        }`}
                      >
                        <div className="w-[74%] h-[74%] rounded-full border border-emerald-300/35 flex items-center justify-center">
                          <span className="text-emerald-200/75 text-xs font-serif font-bold">棋</span>
                        </div>
                      </div>
                    )}

                    {/* Face-up carved Chinese chess piece */}
                    {cell && cell.faceUp && (
                      <div
                        className={`w-[88%] h-[88%] rounded-full flex items-center justify-center transition-transform duration-150 shadow-[0_4px_10px_rgba(0,0,0,0.6)] ${
                          isSelected
                            ? 'scale-105 ring-3 ring-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.75)]'
                            : lastTgt
                              ? 'ring-2 ring-amber-400/90'
                              : ''
                        } ${
                          cell.color === 'red'
                            ? 'bg-gradient-to-br from-[#fef3dc] via-[#f5dcb0] to-[#d9b276] border-2 border-red-800/80'
                            : 'bg-gradient-to-br from-[#f3ead8] via-[#e2d0b0] to-[#bfa57a] border-2 border-slate-900'
                        }`}
                      >
                        <div
                          className={`w-[82%] h-[82%] rounded-full border flex items-center justify-center ${
                            cell.color === 'red' ? 'border-red-700/65' : 'border-slate-800/70'
                          }`}
                        >
                          <span
                            className={`font-serif font-black leading-none ${
                              vertical ? 'text-2xl' : 'text-xl sm:text-2xl'
                            } ${cell.color === 'red' ? 'text-red-700' : 'text-slate-900'}`}
                          >
                            {cell.label}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Capture crosshair badge */}
                    {targetKind === 'capture' && (
                      <span className="absolute -top-1 -right-1 rounded-full bg-rose-500 text-[9px] font-black text-white px-1.5 py-0.5 shadow">
                        吃
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {toast && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/95 border border-rose-500/40 px-3.5 py-1.5 text-xs font-semibold text-rose-200 shadow-lg pointer-events-none whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>

      {/* Captured Pieces Strip */}
      <div className="w-full rounded-2xl bg-slate-900/85 border border-slate-800 px-3 py-2 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
          <span className="text-rose-400 font-bold shrink-0">阵亡红子 ({state.captured.red.length})：</span>
          {state.captured.red.length === 0 ? (
            <span className="text-slate-500">暂无</span>
          ) : (
            state.captured.red.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-red-950/80 border border-red-700/60 text-red-300 font-serif font-bold text-[11px]"
              >
                {p.label}
              </span>
            ))
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
          <span className="text-slate-300 font-bold shrink-0">阵亡黑子 ({state.captured.black.length})：</span>
          {state.captured.black.length === 0 ? (
            <span className="text-slate-500">暂无</span>
          ) : (
            state.captured.black.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-800 border border-slate-600 text-slate-200 font-serif font-bold text-[11px]"
              >
                {p.label}
              </span>
            ))
          )}
        </div>
      </div>

      {/* Bottom Rule Hint & Controls */}
      <div className="w-full flex items-center justify-between gap-2">
        <button
          onClick={() => {
            setVertical((v) => !v);
            playSound('tap', soundEnabled);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 active:scale-95"
        >
          <RotateCw className="w-3.5 h-3.5" />
          {vertical ? '竖屏 8×4' : '横屏 4×8'}
        </button>

        <span className="text-[10px] text-slate-500 text-center truncate">
          帅&gt;仕&gt;相&gt;车&gt;马&gt;炮&gt;兵 · 兵吃帅 · 炮隔子打
        </span>

        {!isSpectator && !isFinished && (
          <button
            onClick={() => void handleResign()}
            disabled={busy}
            className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold border active:scale-95 shrink-0 ${
              confirmResign
                ? 'bg-rose-500 border-rose-400 text-white'
                : 'bg-slate-900 border-slate-700 text-rose-300'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            {confirmResign ? '确认认输?' : '认输'}
          </button>
        )}
      </div>
    </div>
  );
};

export default FlipChessGame;
