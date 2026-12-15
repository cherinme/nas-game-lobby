import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import { Sparkles } from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface TicTacToeViewState {
  boardSize: 3 | 4;
  board: Array<0 | 1 | 2>;
  seats: [string, string];
  turnIndex: 0 | 1;
  moveCount: number;
  lastMove: number | null;
  winLine: number[] | null;
  winner: 0 | 1 | 'draw' | null;
}

const NeonX: React.FC<{ glow?: boolean }> = ({ glow }) => (
  <svg viewBox="0 0 100 100" className="w-[62%] h-[62%] overflow-visible">
    <line
      x1="18"
      y1="18"
      x2="82"
      y2="82"
      stroke={glow ? '#7dd3fc' : '#38bdf8'}
      strokeWidth="14"
      strokeLinecap="round"
      style={{
        filter: glow
          ? 'drop-shadow(0 0 12px rgba(56, 189, 248, 0.95))'
          : 'drop-shadow(0 0 6px rgba(56, 189, 248, 0.55))',
      }}
    />
    <line
      x1="82"
      y1="18"
      x2="18"
      y2="82"
      stroke={glow ? '#7dd3fc' : '#38bdf8'}
      strokeWidth="14"
      strokeLinecap="round"
      style={{
        filter: glow
          ? 'drop-shadow(0 0 12px rgba(56, 189, 248, 0.95))'
          : 'drop-shadow(0 0 6px rgba(56, 189, 248, 0.55))',
      }}
    />
  </svg>
);

const NeonO: React.FC<{ glow?: boolean }> = ({ glow }) => (
  <svg viewBox="0 0 100 100" className="w-[62%] h-[62%] overflow-visible">
    <circle
      cx="50"
      cy="50"
      r="33"
      fill="none"
      stroke={glow ? '#fda4af' : '#fb7185'}
      strokeWidth="14"
      style={{
        filter: glow
          ? 'drop-shadow(0 0 12px rgba(251, 113, 133, 0.95))'
          : 'drop-shadow(0 0 6px rgba(251, 113, 133, 0.55))',
      }}
    />
  </svg>
);

const TicTacToeGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as TicTacToeViewState | null;
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const prevMoveCountRef = useRef<number>(0);
  const prevWinnerRef = useRef<TicTacToeViewState['winner']>(null);

  const mySeatIndex = useMemo(() => {
    if (!state || isSpectator) return -1;
    return state.seats.indexOf(me.id);
  }, [state, isSpectator, me.id]);

  useEffect(() => {
    if (!state) return;
    if (state.moveCount > prevMoveCountRef.current) {
      playSound('move', soundEnabled);
    }
    prevMoveCountRef.current = state.moveCount;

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
  }, [state?.moveCount, state?.winner, mySeatIndex, soundEnabled]);

  useEffect(() => {
    if (!errorMsg) return;
    const id = window.setTimeout(() => setErrorMsg(null), 2000);
    return () => window.clearTimeout(id);
  }, [errorMsg]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-8">
        正在准备井字棋盘...
      </div>
    );
  }

  const isFinished = room.status === 'finished' || state.winner !== null;
  const isMyTurn = !isFinished && !isSpectator && mySeatIndex === state.turnIndex;
  const winSet = new Set(state.winLine ?? []);
  const seatPlayers = state.seats.map((pid) => room.players.find((p) => p.playerId === pid));

  const handleCellClick = async (index: number) => {
    if (!isMyTurn || busy || state.board[index] !== 0) return;
    setBusy(true);
    const res = await sendAction({ type: 'place', index });
    setBusy(false);
    if (!res.ok && res.error) {
      setErrorMsg(res.error);
      playSound('alert', soundEnabled);
    }
  };

  // Compute SVG overlay coordinates for winning strike-through beam
  const strikeCoords = useMemo(() => {
    if (!state.winLine || state.winLine.length < 2) return null;
    const size = state.boardSize;
    const first = state.winLine[0];
    const last = state.winLine[state.winLine.length - 1];
    const r1 = Math.floor(first / size);
    const c1 = first % size;
    const r2 = Math.floor(last / size);
    const c2 = last % size;
    return {
      x1: ((c1 + 0.5) / size) * 100,
      y1: ((r1 + 0.5) / size) * 100,
      x2: ((c2 + 0.5) / size) * 100,
      y2: ((r2 + 0.5) / size) * 100,
    };
  }, [state.winLine, state.boardSize]);

  return (
    <div className="flex-1 flex flex-col items-center justify-center w-full max-w-md mx-auto px-4 py-4 gap-5 select-none">
      {/* Player Matchup Cards */}
      <div className="w-full grid grid-cols-2 gap-3">
        {[0, 1].map((idx) => {
          const seat = seatPlayers[idx];
          const av = getAvatarPreset(seat?.avatar ?? 'fox');
          const isX = idx === 0;
          const active = !isFinished && state.turnIndex === idx;
          const isWinner = state.winner === idx;

          return (
            <div
              key={idx}
              className={`rounded-2xl p-3 border transition flex items-center gap-2.5 ${
                isWinner
                  ? isX
                    ? 'bg-sky-500/20 border-sky-400 shadow-lg shadow-sky-500/20'
                    : 'bg-rose-500/20 border-rose-400 shadow-lg shadow-rose-500/20'
                  : active
                    ? isX
                      ? 'bg-slate-900 border-sky-400/75 shadow-md shadow-sky-500/15'
                      : 'bg-slate-900 border-rose-400/75 shadow-md shadow-rose-500/15'
                    : 'bg-slate-900/70 border-slate-800 opacity-75'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-xl bg-gradient-to-br ${av.bg} flex items-center justify-center text-xl shrink-0`}
              >
                {av.emoji}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-black text-sm ${isX ? 'text-sky-400' : 'text-rose-400'}`}
                  >
                    {isX ? 'X' : 'O'}
                  </span>
                  <span className="text-xs font-bold text-white truncate">
                    {seat?.nickname ?? (isX ? '先手 X' : '后手 O')}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                  <span>{isX ? '先手' : '后手'}</span>
                  {seat?.playerId === me.id && (
                    <span className="rounded bg-indigo-500/20 text-indigo-300 px-1 text-[10px]">我</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Turn Status Badge */}
      <div className="flex items-center justify-center">
        {isFinished ? (
          <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/40 px-4 py-1.5 text-xs font-bold text-amber-200">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            {state.winner === 'draw'
              ? '本局平局收场'
              : `${seatPlayers[state.winner ?? 0]?.nickname ?? '胜方'} 连成 ${state.boardSize} 子获胜！`}
          </div>
        ) : (
          <div
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold border transition ${
              isMyTurn
                ? state.turnIndex === 0
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 shadow-lg shadow-sky-500/15'
                  : 'bg-rose-500/20 border-rose-400/60 text-rose-200 shadow-lg shadow-rose-500/15'
                : 'bg-slate-900 border-slate-700 text-slate-300'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                state.turnIndex === 0 ? 'bg-sky-400 animate-pulse' : 'bg-rose-400 animate-pulse'
              }`}
            />
            {isMyTurn
              ? `轮到你落子（${state.turnIndex === 0 ? 'X' : 'O'}）`
              : `等待 ${seatPlayers[state.turnIndex]?.nickname ?? '对手'} 思考...`}
            <span className="text-[10px] text-slate-400 font-normal">
              · {state.boardSize}×{state.boardSize}
            </span>
          </div>
        )}
      </div>

      {/* Neon Grid Board */}
      <div className="w-full max-w-[360px] aspect-square relative rounded-3xl bg-slate-900/90 border border-slate-800 p-3 shadow-2xl shadow-black/60">
        <div
          className={`w-full h-full grid ${
            state.boardSize === 4 ? 'grid-cols-4 gap-2' : 'grid-cols-3 gap-3'
          }`}
        >
          {state.board.map((cell, idx) => {
            const isWin = winSet.has(idx);
            const isLast = state.lastMove === idx;
            const clickable = isMyTurn && !busy && cell === 0;

            return (
              <button
                key={idx}
                type="button"
                disabled={!clickable}
                onClick={() => void handleCellClick(idx)}
                className={`relative rounded-2xl flex items-center justify-center transition-all duration-150 border ${
                  isWin
                    ? cell === 1
                      ? 'bg-sky-500/25 border-sky-300 shadow-[0_0_24px_rgba(56,189,248,0.45)] scale-[1.03]'
                      : 'bg-rose-500/25 border-rose-300 shadow-[0_0_24px_rgba(251,113,133,0.45)] scale-[1.03]'
                    : cell !== 0
                      ? 'bg-slate-950/90 border-slate-700/90'
                      : clickable
                        ? 'bg-slate-950/60 border-slate-800 hover:border-indigo-400/60 hover:bg-slate-800/70 active:scale-95 cursor-pointer'
                        : 'bg-slate-950/40 border-slate-800/70'
                }`}
              >
                {cell === 1 && <NeonX glow={isWin} />}
                {cell === 2 && <NeonO glow={isWin} />}
                {isLast && !isWin && cell !== 0 && (
                  <span
                    className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                      cell === 1 ? 'bg-sky-400' : 'bg-rose-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Glowing Winning Beam Overlay */}
        {strikeCoords && (
          <svg
            viewBox="0 0 100 100"
            className="absolute inset-3 w-[calc(100%-1.5rem)] h-[calc(100%-1.5rem)] pointer-events-none"
          >
            <line
              x1={strikeCoords.x1}
              y1={strikeCoords.y1}
              x2={strikeCoords.x2}
              y2={strikeCoords.y2}
              stroke={state.winner === 0 ? '#38bdf8' : '#fb7185'}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeOpacity="0.85"
              style={{
                filter:
                  state.winner === 0
                    ? 'drop-shadow(0 0 5px #38bdf8)'
                    : 'drop-shadow(0 0 5px #fb7185)',
              }}
            />
          </svg>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-full bg-rose-500/20 border border-rose-500/40 px-3.5 py-1 text-xs font-semibold text-rose-200">
          {errorMsg}
        </div>
      )}

      <p className="text-[11px] text-slate-500 text-center">
        {state.boardSize === 3
          ? '经典 3×3：率先在横、竖、斜任意方向连成 3 子获胜'
          : '进阶 4×4：率先在横、竖、斜任意方向连成 4 子获胜'}
      </p>
    </div>
  );
};

export default TicTacToeGame;
