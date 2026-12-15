import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import { AlertTriangle, Flag, Undo2 } from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type XqColor = 'red' | 'black';
type XqPieceType = 'K' | 'A' | 'E' | 'H' | 'R' | 'C' | 'P';

interface XqPiece {
  id: string;
  color: XqColor;
  type: XqPieceType;
  label: string;
}

interface XqPendingUndo {
  requesterId: string;
  requesterSeat: 0 | 1;
  targetSeat: 0 | 1;
  stepsToUndo: number;
}

interface XiangqiViewState {
  board: Array<Array<XqPiece | null>>;
  seats: [string, string];
  turnIndex: 0 | 1;
  moveCount: number;
  captured: { red: XqPiece[]; black: XqPiece[] };
  lastMove: { fr: number; fc: number; tr: number; tc: number } | null;
  inCheck: XqColor | null;
  winner: 0 | 1 | null;
  winReason: 'checkmate' | 'stalemate' | 'resign' | null;
  pendingUndo: XqPendingUndo | null;
  canUndo: boolean;
  legalMoves: Record<string, Array<[number, number]>>;
}

const ROWS = 10;
const COLS = 9;
const STEP = 100;
const PAD_X = 50;
const PAD_Y = 50;
const VIEW_W = PAD_X * 2 + STEP * (COLS - 1); // 900
const VIEW_H = PAD_Y * 2 + STEP * (ROWS - 1); // 1000

// Standard Xiangqi cannon & pawn position markers (180-deg symmetric!)
const MARKER_POINTS: ReadonlyArray<readonly [number, number]> = [
  [2, 1],
  [2, 7],
  [3, 0],
  [3, 2],
  [3, 4],
  [3, 6],
  [3, 8],
  [6, 0],
  [6, 2],
  [6, 4],
  [6, 6],
  [6, 8],
  [7, 1],
  [7, 7],
];

function renderStarMarker(r: number, c: number): React.ReactNode {
  const cx = PAD_X + c * STEP;
  const cy = PAD_Y + r * STEP;
  const g = 10;
  const len = 18;
  const paths: string[] = [];

  if (c > 0) {
    paths.push(`M ${cx - g - len} ${cy - g} L ${cx - g} ${cy - g} L ${cx - g} ${cy - g - len}`);
    paths.push(`M ${cx - g - len} ${cy + g} L ${cx - g} ${cy + g} L ${cx - g} ${cy + g + len}`);
  }
  if (c < COLS - 1) {
    paths.push(`M ${cx + g + len} ${cy - g} L ${cx + g} ${cy - g} L ${cx + g} ${cy - g - len}`);
    paths.push(`M ${cx + g + len} ${cy + g} L ${cx + g} ${cy + g} L ${cx + g} ${cy + g + len}`);
  }

  return (
    <path
      key={`mk-${r}-${c}`}
      d={paths.join(' ')}
      fill="none"
      stroke="#5d3616"
      strokeWidth="3"
      strokeLinecap="square"
    />
  );
}

const XiangqiGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as XiangqiViewState | null;

  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const prevMoveCountRef = useRef(0);
  const prevCheckRef = useRef<XqColor | null>(null);
  const prevWinnerRef = useRef<0 | 1 | null>(null);
  const prevUndoRef = useRef(false);

  const mySeatIndex = useMemo(() => {
    if (!state || isSpectator) return -1;
    return state.seats.indexOf(me.id);
  }, [state, isSpectator, me.id]);

  // Auto-flip board for Black player so own pieces are always at the bottom
  const flipped = mySeatIndex === 1;
  const myColor: XqColor | null = mySeatIndex === 0 ? 'red' : mySeatIndex === 1 ? 'black' : null;

  useEffect(() => {
    setSelected(null);
  }, [state?.moveCount, state?.turnIndex, state?.winner]);

  useEffect(() => {
    if (!state) return;
    if (state.moveCount > prevMoveCountRef.current) {
      if (state.inCheck) {
        playSound('alert', soundEnabled);
      } else {
        playSound('move', soundEnabled);
      }
    }
    prevMoveCountRef.current = state.moveCount;
    prevCheckRef.current = state.inCheck;

    if (state.pendingUndo && !prevUndoRef.current) {
      playSound('alert', soundEnabled);
    }
    prevUndoRef.current = Boolean(state.pendingUndo);

    if (state.winner !== null && prevWinnerRef.current === null) {
      if (mySeatIndex !== -1) {
        playSound(state.winner === mySeatIndex ? 'win' : 'lose', soundEnabled);
      } else {
        playSound('win', soundEnabled);
      }
    }
    prevWinnerRef.current = state.winner;
  }, [state?.moveCount, state?.inCheck, state?.winner, state?.pendingUndo, mySeatIndex, soundEnabled]);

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

  const legalTargetSet = useMemo(() => {
    const set = new Set<string>();
    if (!state || !selected) return set;
    const list = state.legalMoves[`${selected.r},${selected.c}`] ?? [];
    for (const [tr, tc] of list) {
      set.add(`${tr},${tc}`);
    }
    return set;
  }, [state, selected]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-8">
        正在摆设中国象棋盘...
      </div>
    );
  }

  const isFinished = room.status === 'finished' || state.winner !== null;
  const isMyTurn = !isFinished && !isSpectator && mySeatIndex === state.turnIndex;
  const canMove = isMyTurn && !state.pendingUndo && !busy;

  const seatPlayers = state.seats.map((pid) => room.players.find((p) => p.playerId === pid));
  const topSeatIdx: 0 | 1 = flipped ? 0 : 1;
  const bottomSeatIdx: 0 | 1 = flipped ? 1 : 0;

  const toVis = (r: number, c: number) =>
    flipped ? { vr: ROWS - 1 - r, vc: COLS - 1 - c } : { vr: r, vc: c };

  const handleIntersectionClick = async (r: number, c: number) => {
    if (!canMove) return;

    const clickedPiece = state.board[r][c];
    const key = `${r},${c}`;

    // If a piece is selected and destination is legal, execute move
    if (selected && legalTargetSet.has(key)) {
      setBusy(true);
      const res = await sendAction({
        type: 'move',
        fr: selected.r,
        fc: selected.c,
        tr: r,
        tc: c,
      });
      setBusy(false);
      setSelected(null);
      if (!res.ok && res.error) {
        setToast(res.error);
        playSound('alert', soundEnabled);
      }
      return;
    }

    // Select or switch to own piece
    if (clickedPiece && myColor && clickedPiece.color === myColor) {
      if (selected && selected.r === r && selected.c === c) {
        setSelected(null);
      } else {
        setSelected({ r, c });
        playSound('tap', soundEnabled);
      }
      return;
    }

    if (selected) {
      setSelected(null);
    }
  };

  const handleUndoRequest = async () => {
    if (!state.canUndo || busy) return;
    setBusy(true);
    const res = await sendAction({ type: 'undo_request' });
    setBusy(false);
    if (!res.ok && res.error) setToast(res.error);
    else playSound('tap', soundEnabled);
  };

  const handleUndoRespond = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    const res = await sendAction({ type: 'undo_respond', accept });
    setBusy(false);
    if (!res.ok && res.error) setToast(res.error);
    else playSound('tap', soundEnabled);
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

  const renderPlayerBar = (seatIdx: 0 | 1) => {
    const seat = seatPlayers[seatIdx];
    const av = getAvatarPreset(seat?.avatar ?? 'fox');
    const isRed = seatIdx === 0;
    const active = !isFinished && state.turnIndex === seatIdx;
    const isWinner = state.winner === seatIdx;
    const lostPieces = isRed ? state.captured.black : state.captured.red; // pieces captured BY this player

    return (
      <div
        className={`w-full rounded-2xl px-3 py-2 border flex items-center justify-between gap-2 transition ${
          isWinner
            ? 'bg-amber-500/20 border-amber-400/70'
            : active
              ? isRed
                ? 'bg-rose-950/60 border-rose-400/70 shadow-md shadow-rose-500/15'
                : 'bg-slate-800 border-amber-400/65 shadow-md shadow-amber-500/10'
              : 'bg-slate-900/80 border-slate-800 opacity-85'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl bg-gradient-to-br ${av.bg} flex items-center justify-center text-base shrink-0`}
          >
            {av.emoji}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-black shrink-0 ${
                  isRed
                    ? 'bg-red-600 text-white'
                    : 'bg-zinc-900 border border-zinc-500 text-zinc-100'
                }`}
              >
                {isRed ? '红方' : '黑方'}
              </span>
              <span className="text-xs font-bold text-white truncate">
                {seat?.nickname ?? (isRed ? '红方' : '黑方')}
              </span>
              {seat?.playerId === me.id && (
                <span className="rounded bg-indigo-500/20 text-indigo-300 px-1 text-[10px]">我</span>
              )}
            </div>
            {lostPieces.length > 0 && (
              <div className="flex items-center gap-0.5 mt-0.5 flex-wrap">
                <span className="text-[10px] text-slate-500 mr-0.5">吃子:</span>
                {lostPieces.slice(-9).map((p) => (
                  <span
                    key={p.id}
                    className={`text-[10px] font-serif font-bold ${
                      p.color === 'red' ? 'text-rose-400' : 'text-slate-300'
                    }`}
                  >
                    {p.label}
                  </span>
                ))}
                {lostPieces.length > 9 && (
                  <span className="text-[10px] text-slate-500">+{lostPieces.length - 9}</span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right">
          {active ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              行棋中
            </span>
          ) : isWinner ? (
            <span className="rounded-full bg-amber-500/25 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
              胜方
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">等待</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-between w-full max-w-md mx-auto px-3 py-2.5 gap-2 select-none">
      {/* Opponent (Top) Bar */}
      {renderPlayerBar(topSeatIdx)}

      {/* Check ("将军!") Alert Banner */}
      {state.inCheck && !isFinished && (
        <div className="w-full rounded-2xl bg-gradient-to-r from-rose-600/30 via-red-600/35 to-amber-600/30 border border-rose-400/70 px-3 py-1.5 flex items-center justify-center gap-2 shadow-lg shadow-rose-500/20 animate-pulse">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          <span className="text-sm font-black tracking-wider text-amber-200">
            将军！（{state.inCheck === 'red' ? '红帅' : '黑将'}正受威胁）
          </span>
        </div>
      )}

      {/* Pending Undo Banner */}
      {state.pendingUndo && !isFinished && (
        <div className="w-full rounded-2xl bg-amber-500/15 border border-amber-400/45 px-3 py-2 flex items-center justify-between gap-2">
          <span className="text-xs text-amber-100 font-medium">
            {state.pendingUndo.targetSeat === mySeatIndex
              ? '对方申请悔棋，是否同意？'
              : state.pendingUndo.requesterSeat === mySeatIndex
                ? '已申请悔棋，等待对方确认...'
                : '双方正在协商悔棋...'}
          </span>
          {state.pendingUndo.targetSeat === mySeatIndex && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => void handleUndoRespond(false)}
                disabled={busy}
                className="rounded-xl bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 active:scale-95"
              >
                拒绝
              </button>
              <button
                onClick={() => void handleUndoRespond(true)}
                disabled={busy}
                className="rounded-xl bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950 active:scale-95"
              >
                同意
              </button>
            </div>
          )}
          {state.pendingUndo.requesterSeat === mySeatIndex && (
            <button
              onClick={() => void handleUndoRespond(false)}
              disabled={busy}
              className="rounded-xl bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-300 active:scale-95 shrink-0"
            >
              取消
            </button>
          )}
        </div>
      )}

      {/* Standard 9x10 Xiangqi SVG Board */}
      <div className="w-full max-w-[430px] aspect-[9/10] relative rounded-2xl p-1.5 bg-gradient-to-br from-[#8c5726] via-[#6b3e17] to-[#49280d] shadow-2xl shadow-black/70 border border-amber-700/50">
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="w-full h-full rounded-xl block touch-manipulation"
        >
          <defs>
            <linearGradient id="xq-wood" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ebd09b" />
              <stop offset="50%" stopColor="#dfbc7c" />
              <stop offset="100%" stopColor="#cca05c" />
            </linearGradient>
            <radialGradient id="xq-piece-red" cx="35%" cy="30%" r="72%">
              <stop offset="0%" stopColor="#fff8ea" />
              <stop offset="68%" stopColor="#f4dfb8" />
              <stop offset="100%" stopColor="#d1ae75" />
            </radialGradient>
            <radialGradient id="xq-piece-black" cx="35%" cy="30%" r="72%">
              <stop offset="0%" stopColor="#f8f1e3" />
              <stop offset="68%" stopColor="#e6d4b3" />
              <stop offset="100%" stopColor="#bfa272" />
            </radialGradient>
            <filter id="xq-shadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="2" dy="4" stdDeviation="3.5" floodColor="#2d1706" floodOpacity="0.55" />
            </filter>
          </defs>

          {/* Board Background */}
          <rect x="0" y="0" width={VIEW_W} height={VIEW_H} rx="18" fill="url(#xq-wood)" />
          {/* Outer Double Border */}
          <rect
            x={PAD_X - 12}
            y={PAD_Y - 12}
            width={STEP * (COLS - 1) + 24}
            height={STEP * (ROWS - 1) + 24}
            fill="none"
            stroke="#593212"
            strokeWidth="5"
          />

          {/* Horizontal Lines (10) */}
          {Array.from({ length: ROWS }, (_, vr) => {
            const y = PAD_Y + vr * STEP;
            return (
              <line
                key={`h-${vr}`}
                x1={PAD_X}
                y1={y}
                x2={VIEW_W - PAD_X}
                y2={y}
                stroke="#593212"
                strokeWidth={vr === 0 || vr === ROWS - 1 ? 3.8 : 2.6}
              />
            );
          })}

          {/* Vertical Lines (9, split at river for inner 7 columns) */}
          {Array.from({ length: COLS }, (_, vc) => {
            const x = PAD_X + vc * STEP;
            if (vc === 0 || vc === COLS - 1) {
              return (
                <line
                  key={`v-${vc}`}
                  x1={x}
                  y1={PAD_Y}
                  x2={x}
                  y2={VIEW_H - PAD_Y}
                  stroke="#593212"
                  strokeWidth="3.8"
                />
              );
            }
            return (
              <g key={`v-${vc}`}>
                <line x1={x} y1={PAD_Y} x2={x} y2={PAD_Y + 4 * STEP} stroke="#593212" strokeWidth="2.6" />
                <line
                  x1={x}
                  y1={PAD_Y + 5 * STEP}
                  x2={x}
                  y2={VIEW_H - PAD_Y}
                  stroke="#593212"
                  strokeWidth="2.6"
                />
              </g>
            );
          })}

          {/* Palace Diagonals (Top & Bottom) */}
          <line
            x1={PAD_X + 3 * STEP}
            y1={PAD_Y}
            x2={PAD_X + 5 * STEP}
            y2={PAD_Y + 2 * STEP}
            stroke="#593212"
            strokeWidth="2.6"
          />
          <line
            x1={PAD_X + 5 * STEP}
            y1={PAD_Y}
            x2={PAD_X + 3 * STEP}
            y2={PAD_Y + 2 * STEP}
            stroke="#593212"
            strokeWidth="2.6"
          />
          <line
            x1={PAD_X + 3 * STEP}
            y1={PAD_Y + 7 * STEP}
            x2={PAD_X + 5 * STEP}
            y2={PAD_Y + 9 * STEP}
            stroke="#593212"
            strokeWidth="2.6"
          />
          <line
            x1={PAD_X + 5 * STEP}
            y1={PAD_Y + 7 * STEP}
            x2={PAD_X + 3 * STEP}
            y2={PAD_Y + 9 * STEP}
            stroke="#593212"
            strokeWidth="2.6"
          />

          {/* Cannon & Soldier Position Star Markers */}
          {MARKER_POINTS.map(([r, c]) => renderStarMarker(r, c))}

          {/* Chu River & Han Border Calligraphy */}
          <text
            x={PAD_X + 2 * STEP}
            y={PAD_Y + 4.5 * STEP + 17}
            textAnchor="middle"
            fontSize="46"
            fontWeight="700"
            fontFamily="serif"
            fill="#593212"
            fillOpacity="0.72"
            letterSpacing="12"
          >
            {flipped ? '汉界' : '楚河'}
          </text>
          <text
            x={PAD_X + 6 * STEP}
            y={PAD_Y + 4.5 * STEP + 17}
            textAnchor="middle"
            fontSize="46"
            fontWeight="700"
            fontFamily="serif"
            fill="#593212"
            fillOpacity="0.72"
            letterSpacing="12"
          >
            {flipped ? '楚河' : '汉界'}
          </text>

          {/* Last-move origin square marker */}
          {state.lastMove &&
            (() => {
              const orig = toVis(state.lastMove.fr, state.lastMove.fc);
              const ox = PAD_X + orig.vc * STEP;
              const oy = PAD_Y + orig.vr * STEP;
              return (
                <rect
                  x={ox - 34}
                  y={oy - 34}
                  width={68}
                  height={68}
                  rx="14"
                  fill="rgba(245, 158, 11, 0.16)"
                  stroke="#d97706"
                  strokeWidth="4"
                  strokeDasharray="10 7"
                />
              );
            })()}

          {/* Pieces */}
          {state.board.map((row, r) =>
            row.map((piece, c) => {
              if (!piece) return null;
              const { vr, vc } = toVis(r, c);
              const cx = PAD_X + vc * STEP;
              const cy = PAD_Y + vr * STEP;
              const isSelected = selected?.r === r && selected?.c === c;
              const isLastDest = state.lastMove?.tr === r && state.lastMove?.tc === c;
              const isCaptureTarget = legalTargetSet.has(`${r},${c}`);
              const isCheckedKing = state.inCheck === piece.color && piece.type === 'K';

              const strokeColor = piece.color === 'red' ? '#b91c1c' : '#1e293b';
              const textColor = piece.color === 'red' ? '#b91c1c' : '#111827';

              return (
                <g
                  key={piece.id}
                  transform={isSelected ? `translate(${cx}, ${cy - 4}) scale(1.07)` : `translate(${cx}, ${cy})`}
                >
                  {isCheckedKing && (
                    <circle
                      cx="0"
                      cy="0"
                      r="48"
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth="7"
                      strokeOpacity="0.9"
                    />
                  )}
                  {isSelected && (
                    <circle
                      cx="0"
                      cy="0"
                      r="47"
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="7"
                    />
                  )}
                  {isLastDest && !isSelected && (
                    <circle
                      cx="0"
                      cy="0"
                      r="46"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="5.5"
                    />
                  )}

                  {/* Wooden piece disc */}
                  <circle
                    cx="0"
                    cy="0"
                    r="42"
                    fill={piece.color === 'red' ? 'url(#xq-piece-red)' : 'url(#xq-piece-black)'}
                    stroke={strokeColor}
                    strokeWidth="3.5"
                    filter="url(#xq-shadow)"
                  />
                  {/* Inner carved ring */}
                  <circle
                    cx="0"
                    cy="0"
                    r="35"
                    fill="none"
                    stroke={strokeColor}
                    strokeOpacity="0.6"
                    strokeWidth="2"
                  />
                  {/* Piece Chinese character */}
                  <text
                    x="0"
                    y="15"
                    textAnchor="middle"
                    fontSize="44"
                    fontWeight="900"
                    fontFamily="serif"
                    fill={textColor}
                  >
                    {piece.label}
                  </text>

                  {/* Capturable enemy target ring */}
                  {isCaptureTarget && (
                    <circle
                      cx="0"
                      cy="0"
                      r="45"
                      fill="rgba(244, 63, 94, 0.16)"
                      stroke="#f43f5e"
                      strokeWidth="7"
                      strokeDasharray="14 8"
                    />
                  )}
                </g>
              );
            })
          )}

          {/* Legal empty destination dots */}
          {selected &&
            Array.from(legalTargetSet).map((key) => {
              const [rStr, cStr] = key.split(',');
              const r = Number(rStr);
              const c = Number(cStr);
              if (state.board[r]?.[c] !== null) return null; // capture ring already rendered on piece
              const { vr, vc } = toVis(r, c);
              const cx = PAD_X + vc * STEP;
              const cy = PAD_Y + vr * STEP;
              return (
                <g key={`dot-${key}`} className="pointer-events-none">
                  <circle cx={cx} cy={cy} r="22" fill="rgba(16, 185, 129, 0.22)" />
                  <circle
                    cx={cx}
                    cy={cy}
                    r="13"
                    fill="#10b981"
                    stroke="#ecfdf5"
                    strokeWidth="3"
                  />
                </g>
              );
            })}

          {/* Tap Hit Targets */}
          {Array.from({ length: ROWS }, (_, r) =>
            Array.from({ length: COLS }, (_, c) => {
              const { vr, vc } = toVis(r, c);
              const cx = PAD_X + vc * STEP;
              const cy = PAD_Y + vr * STEP;
              const isInteractive =
                canMove &&
                (legalTargetSet.has(`${r},${c}`) ||
                  (myColor !== null && state.board[r][c]?.color === myColor));

              return (
                <rect
                  key={`hit-${r}-${c}`}
                  x={cx - STEP / 2}
                  y={cy - STEP / 2}
                  width={STEP}
                  height={STEP}
                  fill="transparent"
                  className={isInteractive ? 'cursor-pointer' : ''}
                  onClick={() => void handleIntersectionClick(r, c)}
                />
              );
            })
          )}
        </svg>

        {toast && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/95 border border-rose-500/45 px-3.5 py-1.5 text-xs font-semibold text-rose-200 shadow-lg pointer-events-none whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>

      {/* Self (Bottom) Bar */}
      {renderPlayerBar(bottomSeatIdx)}

      {/* Action Footer */}
      <div className="w-full flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-slate-400">
          第 {state.moveCount} 回合 · {flipped ? '黑方视角（己方在下）' : '红方视角（己方在下）'}
        </span>

        {!isSpectator && !isFinished && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleUndoRequest()}
              disabled={!state.canUndo || busy}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 active:scale-95 disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              悔棋
            </button>
            <button
              onClick={() => void handleResign()}
              disabled={busy}
              className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold border active:scale-95 ${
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
    </div>
  );
};

export default XiangqiGame;
