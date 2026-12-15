import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Award, CheckCircle2, RotateCcw, Send, Sparkles, Trophy, Undo2 } from 'lucide-react';
import type { SoloGameProps } from '../types';
import { loadSoloProgress, saveSoloProgress } from '../../lib/offlineDb';
import { playSound } from '../../lib/sound';

type Direction = 'up' | 'down' | 'left' | 'right';

interface TileEntity {
  id: number;
  value: number;
  row: number;
  col: number;
  isNew?: boolean;
  isMerged?: boolean;
}

interface UndoSnapshot {
  board: number[][];
  score: number;
}

interface Saved2048State {
  board: number[][];
  score: number;
  bestScore: number;
  undo: UndoSnapshot | null;
  reached2048: boolean;
  keepPlaying: boolean;
  gameOver: boolean;
  submitted: boolean;
  sessionId: string;
}

interface Game2048State {
  tiles: TileEntity[];
  score: number;
  bestScore: number;
  undo: UndoSnapshot | null;
  reached2048: boolean;
  showWinBanner: boolean;
  keepPlaying: boolean;
  gameOver: boolean;
  submitted: boolean;
  sessionId: string;
  lastGain: number;
  gainTick: number;
}

const GRID_SIZE = 4;
const SAVE_KEY = 'game-2048';
const SWIPE_THRESHOLD = 24;

let tileIdCounter = 1;
function nextTileId(): number {
  tileIdCounter += 1;
  return tileIdCounter;
}

function createSessionId(): string {
  return `g2048_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyBoard(): number[][] {
  return Array.from({ length: GRID_SIZE }, () => Array<number>(GRID_SIZE).fill(0));
}

function tilesToBoard(tiles: TileEntity[]): number[][] {
  const board = createEmptyBoard();
  for (const t of tiles) {
    if (t.row >= 0 && t.row < GRID_SIZE && t.col >= 0 && t.col < GRID_SIZE) {
      board[t.row][t.col] = t.value;
    }
  }
  return board;
}

function boardToTiles(board: number[][]): TileEntity[] {
  const tiles: TileEntity[] = [];
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const value = board[r]?.[c] ?? 0;
      if (value > 0) {
        tiles.push({ id: nextTileId(), value, row: r, col: c });
      }
    }
  }
  return tiles;
}

function getMaxTile(tiles: TileEntity[]): number {
  let max = 0;
  for (const t of tiles) {
    if (t.value > max) max = t.value;
  }
  return max;
}

function spawnRandomTile(tiles: TileEntity[]): TileEntity[] {
  const occupied = new Set(tiles.map((t) => `${t.row},${t.col}`));
  const empty: Array<{ row: number; col: number }> = [];
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      if (!occupied.has(`${r},${c}`)) empty.push({ row: r, col: c });
    }
  }
  if (empty.length === 0) return tiles;
  const pick = empty[Math.floor(Math.random() * empty.length)];
  const value = Math.random() < 0.9 ? 2 : 4;
  return [...tiles, { id: nextTileId(), value, row: pick.row, col: pick.col, isNew: true }];
}

function hasMovesAvailable(board: number[][]): boolean {
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const v = board[r][c];
      if (v === 0) return true;
      if (c + 1 < GRID_SIZE && board[r][c + 1] === v) return true;
      if (r + 1 < GRID_SIZE && board[r + 1][c] === v) return true;
    }
  }
  return false;
}

function createFreshState(bestScore: number): Game2048State {
  let tiles: TileEntity[] = [];
  tiles = spawnRandomTile(tiles);
  tiles = spawnRandomTile(tiles);
  return {
    tiles,
    score: 0,
    bestScore,
    undo: null,
    reached2048: false,
    showWinBanner: false,
    keepPlaying: false,
    gameOver: false,
    submitted: false,
    sessionId: createSessionId(),
    lastGain: 0,
    gainTick: 0,
  };
}

function moveTiles(
  tiles: TileEntity[],
  dir: Direction
): { nextTiles: TileEntity[]; moved: boolean; gain: number; mergedAny: boolean } {
  const grid: Array<Array<TileEntity | null>> = Array.from({ length: GRID_SIZE }, () =>
    Array<TileEntity | null>(GRID_SIZE).fill(null)
  );
  for (const t of tiles) {
    grid[t.row][t.col] = { ...t, isNew: false, isMerged: false };
  }

  const nextTiles: TileEntity[] = [];
  let moved = false;
  let gain = 0;
  let mergedAny = false;

  const isHorizontal = dir === 'left' || dir === 'right';
  const isReverse = dir === 'right' || dir === 'down';

  for (let line = 0; line < GRID_SIZE; line += 1) {
    const ordered: TileEntity[] = [];
    for (let i = 0; i < GRID_SIZE; i += 1) {
      const idx = isReverse ? GRID_SIZE - 1 - i : i;
      const r = isHorizontal ? line : idx;
      const c = isHorizontal ? idx : line;
      const cell = grid[r][c];
      if (cell) ordered.push(cell);
    }

    let writePos = 0;
    let cursor = 0;
    while (cursor < ordered.length) {
      const targetIdx = isReverse ? GRID_SIZE - 1 - writePos : writePos;
      const targetRow = isHorizontal ? line : targetIdx;
      const targetCol = isHorizontal ? targetIdx : line;

      const current = ordered[cursor];
      const next = ordered[cursor + 1];

      if (next && current.value === next.value) {
        const mergedVal = current.value * 2;
        gain += mergedVal;
        mergedAny = true;
        moved = true;
        nextTiles.push({
          id: current.id,
          value: mergedVal,
          row: targetRow,
          col: targetCol,
          isMerged: true,
        });
        cursor += 2;
      } else {
        if (current.row !== targetRow || current.col !== targetCol) {
          moved = true;
        }
        nextTiles.push({
          id: current.id,
          value: current.value,
          row: targetRow,
          col: targetCol,
        });
        cursor += 1;
      }
      writePos += 1;
    }
  }

  return { nextTiles, moved, gain, mergedAny };
}

function getTileStyle(value: number): string {
  switch (value) {
    case 2:
      return 'bg-slate-200 text-slate-800 shadow-sm';
    case 4:
      return 'bg-amber-100 text-slate-900 shadow-sm';
    case 8:
      return 'bg-orange-400 text-white shadow-md shadow-orange-500/25';
    case 16:
      return 'bg-orange-500 text-white shadow-md shadow-orange-600/30';
    case 32:
      return 'bg-rose-500 text-white shadow-md shadow-rose-500/30';
    case 64:
      return 'bg-red-600 text-white shadow-md shadow-red-600/35';
    case 128:
      return 'bg-amber-400 text-slate-950 shadow-lg shadow-amber-400/35';
    case 256:
      return 'bg-amber-300 text-slate-950 shadow-lg shadow-amber-300/40';
    case 512:
      return 'bg-yellow-400 text-slate-950 shadow-lg shadow-yellow-400/40';
    case 1024:
      return 'bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-400/40';
    case 2048:
      return 'bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 text-slate-950 shadow-xl shadow-amber-400/50 ring-2 ring-amber-200/80';
    case 4096:
      return 'bg-gradient-to-br from-fuchsia-500 to-purple-600 text-white shadow-xl shadow-fuchsia-500/45 ring-2 ring-fuchsia-300/70';
    default:
      return 'bg-gradient-to-br from-cyan-400 via-indigo-500 to-purple-600 text-white shadow-xl shadow-cyan-400/45 ring-2 ring-cyan-200/70';
  }
}

function getTileFontSize(value: number): string {
  if (value < 100) return 'text-3xl sm:text-4xl';
  if (value < 1000) return 'text-2xl sm:text-3xl';
  if (value < 10000) return 'text-xl sm:text-2xl';
  return 'text-base sm:text-lg';
}

function isValidSavedBoard(board: unknown): board is number[][] {
  return (
    Array.isArray(board) &&
    board.length === GRID_SIZE &&
    board.every(
      (row) =>
        Array.isArray(row) &&
        row.length === GRID_SIZE &&
        row.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
    )
  );
}

const Game2048: React.FC<SoloGameProps> = ({
  soundEnabled,
  onSubmitScore,
  onOpenLeaderboard,
}) => {
  const [state, setState] = useState<Game2048State>(() => createFreshState(0));
  const [hydrated, setHydrated] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'submitting' | 'synced' | 'queued'>('idle');

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;

  const onSubmitRef = useRef(onSubmitScore);
  onSubmitRef.current = onSubmitScore;

  const submittedSessionsRef = useRef<Set<string>>(new Set());
  const pointerOriginRef = useRef<{ id: number; x: number; y: number } | null>(null);

  // Restore offline saved state on mount
  useEffect(() => {
    let active = true;
    loadSoloProgress<Saved2048State>(SAVE_KEY)
      .then((saved) => {
        if (!active) return;
        if (saved && isValidSavedBoard(saved.board)) {
          const restoredTiles = boardToTiles(saved.board);
          const hasAnyTile = restoredTiles.length > 0;
          const best = Math.max(0, Number(saved.bestScore) || 0);
          if (hasAnyTile) {
            const sessionId = saved.sessionId || createSessionId();
            if (saved.submitted) {
              submittedSessionsRef.current.add(sessionId);
            }
            setState({
              tiles: restoredTiles,
              score: Math.max(0, Number(saved.score) || 0),
              bestScore: best,
              undo:
                saved.undo && isValidSavedBoard(saved.undo.board)
                  ? { board: saved.undo.board, score: Math.max(0, Number(saved.undo.score) || 0) }
                  : null,
              reached2048: Boolean(saved.reached2048),
              showWinBanner: Boolean(saved.reached2048 && !saved.keepPlaying && !saved.gameOver),
              keepPlaying: Boolean(saved.keepPlaying),
              gameOver: Boolean(saved.gameOver),
              submitted: Boolean(saved.submitted),
              sessionId,
              lastGain: 0,
              gainTick: 0,
            });
          } else {
            setState(createFreshState(best));
          }
        }
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-save state to IndexedDB after hydration
  useEffect(() => {
    if (!hydrated) return;
    const payload: Saved2048State = {
      board: tilesToBoard(state.tiles),
      score: state.score,
      bestScore: state.bestScore,
      undo: state.undo,
      reached2048: state.reached2048,
      keepPlaying: state.keepPlaying,
      gameOver: state.gameOver,
      submitted: state.submitted,
      sessionId: state.sessionId,
    };
    saveSoloProgress(SAVE_KEY, payload).catch(() => undefined);
  }, [hydrated, state]);

  const maxTile = useMemo(() => getMaxTile(state.tiles), [state.tiles]);

  const submitCurrentScore = useCallback(
    async (scoreToSubmit: number, tileMax: number, sessionId: string) => {
      if (scoreToSubmit <= 0) return;
      if (submittedSessionsRef.current.has(sessionId)) return;
      submittedSessionsRef.current.add(sessionId);

      setSubmitStatus('submitting');
      setState((prev) =>
        prev.sessionId === sessionId ? { ...prev, submitted: true, gameOver: true, showWinBanner: false } : prev
      );

      try {
        const res = await onSubmitRef.current(scoreToSubmit, { maxTile: tileMax });
        setSubmitStatus(res.synced ? 'synced' : 'queued');
      } catch {
        setSubmitStatus('queued');
      }
    },
    []
  );

  // Auto-submit once when game ends naturally
  useEffect(() => {
    if (!hydrated) return;
    if (state.gameOver && !state.submitted && state.score > 0) {
      void submitCurrentScore(state.score, maxTile, state.sessionId);
    }
  }, [hydrated, state.gameOver, state.submitted, state.score, state.sessionId, maxTile, submitCurrentScore]);

  const performMove = useCallback((dir: Direction) => {
    setState((prev) => {
      if (prev.gameOver || prev.showWinBanner) return prev;

      const prevBoard = tilesToBoard(prev.tiles);
      const { nextTiles, moved, gain, mergedAny } = moveTiles(prev.tiles, dir);
      if (!moved) return prev;

      const spawned = spawnRandomTile(nextTiles);
      const nextBoard = tilesToBoard(spawned);
      const nextScore = prev.score + gain;
      const nextBest = Math.max(prev.bestScore, nextScore);
      const nextMax = getMaxTile(spawned);
      const newlyReached2048 = !prev.reached2048 && nextMax >= 2048;
      const isOver = !hasMovesAvailable(nextBoard);

      if (newlyReached2048) {
        playSound('win', soundRef.current);
      } else if (isOver) {
        playSound('lose', soundRef.current);
      } else if (mergedAny) {
        playSound('pop', soundRef.current);
      } else {
        playSound('move', soundRef.current);
      }

      return {
        ...prev,
        tiles: spawned,
        score: nextScore,
        bestScore: nextBest,
        undo: { board: prevBoard, score: prev.score },
        reached2048: prev.reached2048 || newlyReached2048,
        showWinBanner: newlyReached2048 ? true : prev.showWinBanner,
        gameOver: isOver,
        lastGain: gain,
        gainTick: gain > 0 ? prev.gainTick + 1 : prev.gainTick,
      };
    });
  }, []);

  // Keyboard support (Arrow keys + WASD)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      let dir: Direction | null = null;
      switch (e.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          dir = 'up';
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          dir = 'down';
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          dir = 'left';
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          dir = 'right';
          break;
      }
      if (dir) {
        e.preventDefault();
        performMove(dir);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [performMove]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointerOriginRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture not available
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = pointerOriginRef.current;
    if (!origin || origin.id !== e.pointerId) return;
    pointerOriginRef.current = null;

    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (Math.max(absX, absY) < SWIPE_THRESHOLD) return;
    if (absX >= absY) {
      performMove(dx > 0 ? 'right' : 'left');
    } else {
      performMove(dy > 0 ? 'down' : 'up');
    }
  };

  const handlePointerCancel = () => {
    pointerOriginRef.current = null;
  };

  const handleUndo = () => {
    if (!state.undo || state.gameOver || state.submitted) return;
    playSound('tap', soundEnabled);
    setState((prev) => {
      if (!prev.undo || prev.gameOver || prev.submitted) return prev;
      return {
        ...prev,
        tiles: boardToTiles(prev.undo.board),
        score: prev.undo.score,
        undo: null,
        showWinBanner: false,
      };
    });
  };

  const handleNewGame = () => {
    playSound('tap', soundEnabled);
    setSubmitStatus('idle');
    setState((prev) => createFreshState(prev.bestScore));
  };

  const handleContinueAfter2048 = () => {
    playSound('tap', soundEnabled);
    setState((prev) => ({
      ...prev,
      showWinBanner: false,
      keepPlaying: true,
    }));
  };

  const handleFinishAndSubmit = () => {
    if (state.score <= 0 || state.submitted) return;
    playSound('win', soundEnabled);
    void submitCurrentScore(state.score, maxTile, state.sessionId);
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-between max-w-md w-full mx-auto px-4 py-3 gap-3 select-none">
      <style>{`
        @keyframes g2048PopIn {
          0% { transform: scale(0.35); opacity: 0.2; }
          70% { transform: scale(1.06); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes g2048Merge {
          0% { transform: scale(0.92); }
          50% { transform: scale(1.14); }
          100% { transform: scale(1); }
        }
        @keyframes g2048FloatUp {
          0% { transform: translateY(0); opacity: 1; }
          100% { transform: translateY(-22px); opacity: 0; }
        }
      `}</style>

      {/* Top Scoreboard & Quick Actions */}
      <div className="w-full space-y-2.5">
        <div className="grid grid-cols-3 gap-2">
          <div className="relative rounded-2xl bg-slate-900 border border-slate-800 px-3 py-2 text-center">
            <div className="text-[11px] font-medium text-slate-400">当前得分</div>
            <div className="text-xl font-black text-white tabular-nums leading-tight mt-0.5">{state.score}</div>
            {state.lastGain > 0 && (
              <span
                key={state.gainTick}
                style={{ animation: 'g2048FloatUp 650ms ease-out forwards' }}
                className="pointer-events-none absolute -top-1 right-2 text-xs font-extrabold text-amber-300"
              >
                +{state.lastGain}
              </span>
            )}
          </div>
          <div className="rounded-2xl bg-slate-900 border border-slate-800 px-3 py-2 text-center">
            <div className="text-[11px] font-medium text-slate-400">本机最高</div>
            <div className="text-xl font-black text-amber-300 tabular-nums leading-tight mt-0.5">{state.bestScore}</div>
          </div>
          <div className="rounded-2xl bg-slate-900 border border-slate-800 px-3 py-2 text-center">
            <div className="text-[11px] font-medium text-slate-400">最大数字</div>
            <div className="text-xl font-black text-indigo-300 tabular-nums leading-tight mt-0.5">{maxTile}</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!state.undo || state.gameOver || state.submitted}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 border border-slate-700/80 py-2.5 text-xs font-bold text-slate-100 active:scale-95 transition disabled:opacity-40 disabled:active:scale-100"
          >
            <Undo2 className="w-4 h-4" />
            撤回一步
          </button>
          <button
            type="button"
            onClick={handleNewGame}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 border border-slate-700/80 py-2.5 text-xs font-bold text-slate-100 active:scale-95 transition"
          >
            <RotateCcw className="w-4 h-4" />
            新游戏
          </button>
          <button
            type="button"
            onClick={handleFinishAndSubmit}
            disabled={state.score <= 0 || state.submitted}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-bold text-white active:scale-95 transition disabled:opacity-40 disabled:active:scale-100"
          >
            <Send className="w-3.5 h-3.5" />
            结束并提交成绩
          </button>
        </div>
      </div>

      {/* 4x4 Interactive Swipe Board */}
      <div className="w-full flex-1 flex items-center justify-center">
        <div
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          className="game-surface relative w-full max-w-[390px] aspect-square rounded-3xl bg-slate-900 border border-slate-800 p-2.5 shadow-2xl shadow-black/50"
        >
          <div className="relative w-full h-full">
            {/* Static Background Grid Slots */}
            <div className="grid grid-cols-4 grid-rows-4 w-full h-full">
              {Array.from({ length: 16 }).map((_, idx) => (
                <div key={idx} className="p-1.5">
                  <div className="w-full h-full rounded-2xl bg-slate-800/75 border border-slate-700/30" />
                </div>
              ))}
            </div>

            {/* Animated Tile Layer */}
            <div className="absolute inset-0 pointer-events-none">
              {state.tiles.map((tile) => (
                <div
                  key={tile.id}
                  style={{
                    transform: `translate3d(${tile.col * 100}%, ${tile.row * 100}%, 0)`,
                    transition: 'transform 115ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                  className="absolute top-0 left-0 w-1/4 h-1/4 p-1.5 will-change-transform"
                >
                  <div
                    key={tile.isMerged ? `m-${tile.value}-${state.gainTick}` : `t-${tile.id}`}
                    style={
                      tile.isNew
                        ? { animation: 'g2048PopIn 160ms ease-out' }
                        : tile.isMerged
                          ? { animation: 'g2048Merge 170ms ease-out' }
                          : undefined
                    }
                    className={`w-full h-full rounded-2xl flex items-center justify-center font-black tracking-tight tabular-nums ${getTileStyle(
                      tile.value
                    )} ${getTileFontSize(tile.value)}`}
                  >
                    {tile.value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 2048 Milestone Celebration Overlay */}
          {state.showWinBanner && !state.gameOver && (
            <div className="absolute inset-0 z-20 rounded-3xl bg-slate-950/82 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-300 to-orange-500 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/40 mb-3">
                <Sparkles className="w-8 h-8" />
              </div>
              <h3 className="text-2xl font-black text-amber-300">恭喜合成 2048！</h3>
              <p className="text-xs text-slate-300 mt-1.5">
                当前得分 <span className="font-bold text-white">{state.score}</span>，可以继续挑战 4096+！
              </p>
              <div className="w-full max-w-[240px] flex flex-col gap-2.5 mt-5">
                <button
                  type="button"
                  onClick={handleContinueAfter2048}
                  className="w-full rounded-xl bg-amber-400 text-slate-950 py-2.5 text-sm font-black active:scale-95 transition"
                >
                  继续冲击高分
                </button>
                <button
                  type="button"
                  onClick={handleFinishAndSubmit}
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white py-2.5 text-xs font-bold active:scale-95 transition"
                >
                  结束并提交成绩
                </button>
              </div>
            </div>
          )}

          {/* Game Over / Submitted Summary Overlay */}
          {state.gameOver && (
            <div className="absolute inset-0 z-20 rounded-3xl bg-slate-950/86 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300 mb-3">
                <Award className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-black text-white">
                {state.submitted ? '本局已结算' : '棋盘已满 · 游戏结束'}
              </h3>
              <div className="mt-2 flex items-center gap-4 text-xs text-slate-300">
                <span>
                  最终得分 <strong className="text-base text-amber-300">{state.score}</strong>
                </span>
                <span className="text-slate-600">|</span>
                <span>
                  最大方块 <strong className="text-base text-indigo-300">{maxTile}</strong>
                </span>
              </div>

              {state.score > 0 && (
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {submitStatus === 'submitting'
                    ? '正在提交成绩...'
                    : submitStatus === 'queued'
                      ? '成绩已离线保存，联网自动同步'
                      : '成绩已提交至全服榜'}
                </div>
              )}

              <div className="w-full max-w-[240px] flex flex-col gap-2.5 mt-5">
                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 text-slate-950 py-2.5 text-sm font-black active:scale-95 transition"
                >
                  <Trophy className="w-4 h-4" />
                  查看全服榜
                </button>
                <button
                  type="button"
                  onClick={handleNewGame}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-bold active:scale-95 transition"
                >
                  <RotateCcw className="w-4 h-4" />
                  再来一局
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer Hint */}
      <div className="w-full text-center text-[11px] text-slate-500 pb-1">
        在棋盘上任意方向滑动（或使用方向键 / WASD），进度已自动离线保存
      </div>
    </div>
  );
};

export default Game2048;
