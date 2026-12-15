import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bomb,
  CheckCircle2,
  Clock,
  Flag,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { SoloGameProps } from '../types';
import { loadSoloProgress, saveSoloProgress } from '../../lib/offlineDb';
import { playSound } from '../../lib/sound';

type DifficultyKey = 'easy' | 'medium' | 'hard';
type GameStatus = 'idle' | 'playing' | 'won' | 'lost';
type InteractionMode = 'dig' | 'flag';

interface DifficultyPreset {
  key: DifficultyKey;
  label: string;
  desc: string;
  cols: number;
  rows: number;
  mines: number;
}

interface Cell {
  row: number;
  col: number;
  isMine: boolean;
  isRevealed: boolean;
  isFlagged: boolean;
  adjacentMines: number;
  exploded?: boolean;
}

interface ActiveSavedBoard {
  difficulty: DifficultyKey;
  board: Cell[][];
  elapsedSec: number;
  sessionId: string;
}

interface SavedMinesweeperData {
  difficulty: DifficultyKey;
  bestTimes: Partial<Record<DifficultyKey, number>>;
  activeSave: ActiveSavedBoard | null;
}

const SAVE_KEY = 'minesweeper';
const LONG_PRESS_MS = 400;

const PRESETS: Record<DifficultyKey, DifficultyPreset> = {
  easy: {
    key: 'easy',
    label: '初级',
    desc: '9×9 · 10雷',
    cols: 9,
    rows: 9,
    mines: 10,
  },
  medium: {
    key: 'medium',
    label: '中级',
    desc: '12×12 · 24雷',
    cols: 12,
    rows: 12,
    mines: 24,
  },
  hard: {
    key: 'hard',
    label: '高级',
    desc: '14×18 · 45雷',
    cols: 14,
    rows: 18,
    mines: 45,
  },
};

const PRESET_ORDER: DifficultyKey[] = ['easy', 'medium', 'hard'];

const NUMBER_COLORS: Record<number, string> = {
  1: 'text-sky-400',
  2: 'text-emerald-400',
  3: 'text-rose-400',
  4: 'text-indigo-400',
  5: 'text-amber-400',
  6: 'text-cyan-300',
  7: 'text-fuchsia-400',
  8: 'text-slate-300',
};

function createSessionId(): string {
  return `ms_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyBoard(rows: number, cols: number): Cell[][] {
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => ({
      row,
      col,
      isMine: false,
      isRevealed: false,
      isFlagged: false,
      adjacentMines: 0,
    }))
  );
}

function cloneBoard(board: Cell[][]): Cell[][] {
  return board.map((row) => row.map((cell) => ({ ...cell })));
}

function forEachNeighbor(
  rows: number,
  cols: number,
  r: number,
  c: number,
  cb: (nr: number, nc: number) => void
): void {
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        cb(nr, nc);
      }
    }
  }
}

function populateMinesSafely(
  baseBoard: Cell[][],
  mineCount: number,
  safeR: number,
  safeC: number
): Cell[][] {
  const rows = baseBoard.length;
  const cols = baseBoard[0].length;
  const board = cloneBoard(baseBoard);

  // Exclude clicked cell and its 8 neighbors when possible
  const safeZone = new Set<string>();
  safeZone.add(`${safeR},${safeC}`);
  forEachNeighbor(rows, cols, safeR, safeC, (nr, nc) => {
    safeZone.add(`${nr},${nc}`);
  });

  let candidates: Array<[number, number]> = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!safeZone.has(`${r},${c}`)) {
        candidates.push([r, c]);
      }
    }
  }

  // Fallback if board were too small for full 3x3 safe zone
  if (candidates.length < mineCount) {
    candidates = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (r !== safeR || c !== safeC) {
          candidates.push([r, c]);
        }
      }
    }
  }

  // Fisher-Yates shuffle
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  const placed = Math.min(mineCount, candidates.length);
  for (let i = 0; i < placed; i += 1) {
    const [mr, mc] = candidates[i];
    board[mr][mc].isMine = true;
  }

  // Compute adjacent mine numbers
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (board[r][c].isMine) {
        board[r][c].adjacentMines = 0;
        continue;
      }
      let count = 0;
      forEachNeighbor(rows, cols, r, c, (nr, nc) => {
        if (board[nr][nc].isMine) count += 1;
      });
      board[r][c].adjacentMines = count;
    }
  }

  return board;
}

function floodReveal(board: Cell[][], startR: number, startC: number): number {
  const rows = board.length;
  const cols = board[0].length;
  const queue: Array<[number, number]> = [[startR, startC]];
  let revealedCount = 0;

  while (queue.length > 0) {
    const [r, c] = queue.shift() as [number, number];
    const cell = board[r][c];
    if (cell.isRevealed || cell.isFlagged || cell.isMine) continue;
    cell.isRevealed = true;
    revealedCount += 1;

    if (cell.adjacentMines === 0) {
      forEachNeighbor(rows, cols, r, c, (nr, nc) => {
        const nb = board[nr][nc];
        if (!nb.isRevealed && !nb.isFlagged && !nb.isMine) {
          queue.push([nr, nc]);
        }
      });
    }
  }

  return revealedCount;
}

function checkIsVictory(board: Cell[][]): boolean {
  for (const row of board) {
    for (const cell of row) {
      if (!cell.isMine && !cell.isRevealed) return false;
    }
  }
  return true;
}

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

interface PressTracker {
  row: number;
  col: number;
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  longPressed: boolean;
  timerId: number | null;
}

const MinesweeperGame: React.FC<SoloGameProps> = ({
  soundEnabled,
  onSubmitScore,
  onOpenLeaderboard,
}) => {
  const [difficulty, setDifficulty] = useState<DifficultyKey>('easy');
  const [board, setBoard] = useState<Cell[][]>(() =>
    createEmptyBoard(PRESETS.easy.rows, PRESETS.easy.cols)
  );
  const [status, setStatus] = useState<GameStatus>('idle');
  const [mode, setMode] = useState<InteractionMode>('dig');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [bestTimes, setBestTimes] = useState<Partial<Record<DifficultyKey, number>>>({});
  const [sessionId, setSessionId] = useState<string>(() => createSessionId());
  const [hydrated, setHydrated] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'submitting' | 'synced' | 'queued'>('idle');
  const [isNewRecord, setIsNewRecord] = useState(false);
  const [hardCompactFit, setHardCompactFit] = useState(false);

  const preset = PRESETS[difficulty];

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const onSubmitRef = useRef(onSubmitScore);
  onSubmitRef.current = onSubmitScore;
  const statusRef = useRef(status);
  statusRef.current = status;
  const latestSaveRef = useRef<SavedMinesweeperData | null>(null);

  const submittedSessionsRef = useRef<Set<string>>(new Set());
  const pressRef = useRef<PressTracker | null>(null);
  const timerAnchorRef = useRef<{ baseSec: number; startedAt: number } | null>(null);

  const clearPressTimer = useCallback(() => {
    if (pressRef.current?.timerId !== null && pressRef.current?.timerId !== undefined) {
      window.clearTimeout(pressRef.current.timerId);
      pressRef.current.timerId = null;
    }
  }, []);

  // Load saved records & in-progress board on mount
  useEffect(() => {
    let active = true;
    loadSoloProgress<SavedMinesweeperData>(SAVE_KEY)
      .then((saved) => {
        if (!active || !saved) return;
        const savedBest = saved.bestTimes || {};
        setBestTimes(savedBest);

        const diff: DifficultyKey =
          saved.difficulty && saved.difficulty in PRESETS ? saved.difficulty : 'easy';
        setDifficulty(diff);

        const activeBoard = saved.activeSave;
        if (
          activeBoard &&
          activeBoard.difficulty in PRESETS &&
          Array.isArray(activeBoard.board) &&
          activeBoard.board.length === PRESETS[activeBoard.difficulty].rows &&
          activeBoard.board[0]?.length === PRESETS[activeBoard.difficulty].cols
        ) {
          setDifficulty(activeBoard.difficulty);
          setBoard(activeBoard.board);
          const restoredSec = Math.max(0, Number(activeBoard.elapsedSec) || 0);
          setElapsedSec(restoredSec);
          setSessionId(activeBoard.sessionId || createSessionId());
          setStatus('playing');
          timerAnchorRef.current = { baseSec: restoredSec, startedAt: Date.now() };
        } else {
          const p = PRESETS[diff];
          setBoard(createEmptyBoard(p.rows, p.cols));
          setStatus('idle');
          setElapsedSec(0);
        }
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Live timer (starts on first click, pauses on win/loss/idle)
  useEffect(() => {
    if (status !== 'playing') {
      timerAnchorRef.current = null;
      return;
    }
    if (!timerAnchorRef.current) {
      timerAnchorRef.current = { baseSec: elapsedSec, startedAt: Date.now() };
    }
    const id = window.setInterval(() => {
      const anchor = timerAnchorRef.current;
      if (!anchor) return;
      const nextSec = anchor.baseSec + Math.floor((Date.now() - anchor.startedAt) / 1000);
      setElapsedSec((prev) => (prev === nextSec ? prev : nextSec));
    }, 250);
    return () => window.clearInterval(id);
  }, [status]);

  // Persist progress & best times offline (save on every board/state change, every 5s while playing, and on hide)
  useEffect(() => {
    if (!hydrated) return;
    const payload: SavedMinesweeperData = {
      difficulty,
      bestTimes,
      activeSave:
        status === 'playing'
          ? {
              difficulty,
              board,
              elapsedSec,
              sessionId,
            }
          : null,
    };
    latestSaveRef.current = payload;
    saveSoloProgress(SAVE_KEY, payload).catch(() => undefined);
  }, [hydrated, difficulty, bestTimes, status, board, sessionId]);

  useEffect(() => {
    if (!hydrated || status !== 'playing') return;
    const payload: SavedMinesweeperData = {
      difficulty,
      bestTimes,
      activeSave: { difficulty, board, elapsedSec, sessionId },
    };
    latestSaveRef.current = payload;
    if (elapsedSec > 0 && elapsedSec % 5 === 0) {
      saveSoloProgress(SAVE_KEY, payload).catch(() => undefined);
    }
  }, [hydrated, status, elapsedSec, difficulty, bestTimes, board, sessionId]);

  useEffect(() => {
    const flushSave = () => {
      if (latestSaveRef.current) {
        saveSoloProgress(SAVE_KEY, latestSaveRef.current).catch(() => undefined);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      flushSave();
    };
  }, []);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearPressTimer();
    };
  }, [clearPressTimer]);

  const flagCount = useMemo(() => {
    let count = 0;
    for (const row of board) {
      for (const cell of row) {
        if (cell.isFlagged) count += 1;
      }
    }
    return count;
  }, [board]);

  const remainingMines = preset.mines - flagCount;

  const startNewGame = useCallback(
    (nextDiff?: DifficultyKey) => {
      clearPressTimer();
      pressRef.current = null;
      const targetDiff = nextDiff ?? difficulty;
      const p = PRESETS[targetDiff];
      playSound('tap', soundRef.current);
      setDifficulty(targetDiff);
      setBoard(createEmptyBoard(p.rows, p.cols));
      setStatus('idle');
      setElapsedSec(0);
      setIsNewRecord(false);
      setSubmitStatus('idle');
      setSessionId(createSessionId());
      timerAnchorRef.current = null;
    },
    [clearPressTimer, difficulty]
  );

  const finalizeVictory = useCallback(
    (winningBoard: Cell[][], activeSessionId: string, activeDifficulty: DifficultyKey) => {
      // Auto-flag all remaining hidden mines
      for (const row of winningBoard) {
        for (const cell of row) {
          if (cell.isMine && !cell.isFlagged) {
            cell.isFlagged = true;
          }
        }
      }

      const anchor = timerAnchorRef.current;
      const preciseSec = anchor
        ? anchor.baseSec + Math.floor((Date.now() - anchor.startedAt) / 1000)
        : elapsedSec;
      const finalSec = Math.max(1, preciseSec);

      setElapsedSec(finalSec);
      setBoard(winningBoard);
      setStatus('won');
      playSound('win', soundRef.current);

      const currentBest = bestTimes[activeDifficulty];
      const beaten = currentBest === undefined || finalSec < currentBest;
      setIsNewRecord(beaten);
      if (beaten) {
        setBestTimes((prev) => {
          const latestBest = prev[activeDifficulty];
          if (latestBest === undefined || finalSec < latestBest) {
            return { ...prev, [activeDifficulty]: finalSec };
          }
          return prev;
        });
      }

      if (!submittedSessionsRef.current.has(activeSessionId)) {
        submittedSessionsRef.current.add(activeSessionId);
        setSubmitStatus('submitting');
        onSubmitRef
          .current(finalSec, { difficulty: activeDifficulty })
          .then((res) => setSubmitStatus(res.synced ? 'synced' : 'queued'))
          .catch(() => setSubmitStatus('queued'));
      }
    },
    [bestTimes, elapsedSec]
  );

  const finalizeLoss = useCallback((losingBoard: Cell[][]) => {
    for (const row of losingBoard) {
      for (const cell of row) {
        if (cell.isMine && !cell.isFlagged) {
          cell.isRevealed = true;
        }
      }
    }
    setBoard(losingBoard);
    setStatus('lost');
    playSound('lose', soundRef.current);
  }, []);

  const toggleFlagAt = useCallback((r: number, c: number) => {
    if (statusRef.current === 'won' || statusRef.current === 'lost') return;
    setBoard((prev) => {
      const target = prev[r]?.[c];
      if (!target || target.isRevealed) return prev;
      const nextBoard = cloneBoard(prev);
      nextBoard[r][c].isFlagged = !nextBoard[r][c].isFlagged;
      playSound('move', soundRef.current);
      return nextBoard;
    });
  }, []);

  const revealAt = useCallback(
    (r: number, c: number) => {
      if (status === 'won' || status === 'lost') return;
      const currentCell = board[r]?.[c];
      if (!currentCell || currentCell.isFlagged || currentCell.isRevealed) return;

      let workingBoard: Cell[][];
      if (status === 'idle') {
        workingBoard = populateMinesSafely(board, preset.mines, r, c);
        timerAnchorRef.current = { baseSec: 0, startedAt: Date.now() };
        setStatus('playing');
      } else {
        workingBoard = cloneBoard(board);
      }

      const cell = workingBoard[r][c];
      if (cell.isMine) {
        cell.isRevealed = true;
        cell.exploded = true;
        finalizeLoss(workingBoard);
        return;
      }

      const opened = floodReveal(workingBoard, r, c);
      if (checkIsVictory(workingBoard)) {
        finalizeVictory(workingBoard, sessionId, difficulty);
        return;
      }

      playSound(opened > 1 ? 'pop' : 'tap', soundRef.current);
      setBoard(workingBoard);
    },
    [board, difficulty, finalizeLoss, finalizeVictory, preset.mines, sessionId, status]
  );

  const chordRevealAt = useCallback(
    (r: number, c: number) => {
      if (status !== 'playing') return;
      const cell = board[r]?.[c];
      if (!cell || !cell.isRevealed || cell.adjacentMines <= 0) return;

      const rows = board.length;
      const cols = board[0].length;
      let adjacentFlags = 0;
      const unflaggedHidden: Array<[number, number]> = [];

      forEachNeighbor(rows, cols, r, c, (nr, nc) => {
        const nb = board[nr][nc];
        if (nb.isFlagged) adjacentFlags += 1;
        else if (!nb.isRevealed) unflaggedHidden.push([nr, nc]);
      });

      if (adjacentFlags !== cell.adjacentMines || unflaggedHidden.length === 0) return;

      const workingBoard = cloneBoard(board);
      let hitMine = false;
      let totalOpened = 0;

      for (const [nr, nc] of unflaggedHidden) {
        const nb = workingBoard[nr][nc];
        if (nb.isFlagged || nb.isRevealed) continue;
        if (nb.isMine) {
          nb.isRevealed = true;
          nb.exploded = true;
          hitMine = true;
        } else {
          totalOpened += floodReveal(workingBoard, nr, nc);
        }
      }

      if (hitMine) {
        finalizeLoss(workingBoard);
        return;
      }

      if (checkIsVictory(workingBoard)) {
        finalizeVictory(workingBoard, sessionId, difficulty);
        return;
      }

      if (totalOpened > 0) {
        playSound('pop', soundRef.current);
        setBoard(workingBoard);
      }
    },
    [board, difficulty, finalizeLoss, finalizeVictory, sessionId, status]
  );

  const handleCellPrimaryTap = useCallback(
    (r: number, c: number) => {
      if (status === 'won' || status === 'lost') return;
      const cell = board[r]?.[c];
      if (!cell) return;

      if (cell.isRevealed) {
        if (cell.adjacentMines > 0) {
          chordRevealAt(r, c);
        }
        return;
      }

      if (mode === 'flag') {
        toggleFlagAt(r, c);
      } else {
        revealAt(r, c);
      }
    },
    [board, chordRevealAt, mode, revealAt, status, toggleFlagAt]
  );

  const handleCellPointerDown = (r: number, c: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button === 2) return;
    if (status === 'won' || status === 'lost') return;

    clearPressTimer();
    const tracker: PressTracker = {
      row: r,
      col: c,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      longPressed: false,
      timerId: null,
    };

    const targetCell = board[r]?.[c];
    if (targetCell && !targetCell.isRevealed) {
      tracker.timerId = window.setTimeout(() => {
        if (pressRef.current && pressRef.current === tracker && !tracker.moved) {
          tracker.longPressed = true;
          tracker.timerId = null;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(18);
          }
          toggleFlagAt(r, c);
        }
      }, LONG_PRESS_MS);
    }

    pressRef.current = tracker;
  };

  const handleCellPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const tracker = pressRef.current;
    if (!tracker || tracker.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - tracker.startX, e.clientY - tracker.startY) > 10) {
      tracker.moved = true;
      clearPressTimer();
    }
  };

  const handleCellPointerUp = (r: number, c: number, e: React.PointerEvent<HTMLButtonElement>) => {
    const tracker = pressRef.current;
    clearPressTimer();
    pressRef.current = null;
    if (e.button === 2) return;
    if (!tracker || tracker.pointerId !== e.pointerId) return;
    if (tracker.moved || tracker.longPressed) return;
    if (tracker.row === r && tracker.col === c) {
      handleCellPrimaryTap(r, c);
    }
  };

  const handleCellPointerCancel = () => {
    clearPressTimer();
    pressRef.current = null;
  };

  const handleCellContextMenu = (r: number, c: number, e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (status === 'won' || status === 'lost') return;
    toggleFlagAt(r, c);
  };

  const currentBestForDiff = bestTimes[difficulty];
  const isHardScrollable = difficulty === 'hard' && !hardCompactFit;

  return (
    <div className="flex-1 flex flex-col max-w-lg w-full mx-auto px-3 py-3 gap-3 select-none">
      {/* Difficulty Preset Tabs */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-900 border border-slate-800">
        {PRESET_ORDER.map((key) => {
          const item = PRESETS[key];
          const active = difficulty === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => startNewGame(key)}
              className={`rounded-xl py-2 px-1.5 text-center transition active:scale-95 ${
                active
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-950/60'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="text-xs font-extrabold leading-none">{item.label}</div>
              <div className={`text-[10px] mt-1 leading-none ${active ? 'text-indigo-100' : 'text-slate-500'}`}>
                {item.desc}
              </div>
            </button>
          );
        })}
      </div>

      {/* Status HUD: Remaining Mines / Restart / Timer */}
      <div className="grid grid-cols-3 gap-2 items-center">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 px-3 py-2 flex items-center justify-center gap-2">
          <Bomb className="w-4 h-4 text-rose-400 shrink-0" />
          <div className="text-left">
            <div className="text-[10px] text-slate-500 leading-none">剩余雷数</div>
            <div className="text-base font-black text-white tabular-nums leading-tight mt-0.5">
              {remainingMines}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => startNewGame()}
          className="h-full rounded-2xl bg-slate-800 border border-slate-700/80 px-3 py-2 flex flex-col items-center justify-center gap-0.5 active:scale-95 transition"
        >
          <span className="text-base leading-none">
            {status === 'won' ? '😎' : status === 'lost' ? '😵' : status === 'playing' ? '🙂' : '🎯'}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-200">
            <RotateCcw className="w-3 h-3" />
            重开
          </span>
        </button>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 px-3 py-2 flex items-center justify-center gap-2">
          <Clock className="w-4 h-4 text-amber-300 shrink-0" />
          <div className="text-left">
            <div className="text-[10px] text-slate-500 leading-none">
              用时{currentBestForDiff !== undefined ? ` · 最佳${currentBestForDiff}s` : ''}
            </div>
            <div className="text-base font-black text-amber-300 tabular-nums leading-tight mt-0.5">
              {formatSeconds(elapsedSec)}
            </div>
          </div>
        </div>
      </div>

      {/* Big Mobile-First Mode Toggle: Dig vs Flag */}
      <div className="game-surface grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-900 border border-slate-800">
        <button
          type="button"
          onClick={() => {
            playSound('tap', soundEnabled);
            setMode('dig');
          }}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-black transition active:scale-95 ${
            mode === 'dig'
              ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-950/50'
              : 'bg-slate-800/60 text-slate-400'
          }`}
        >
          <span className="text-base leading-none">⛏️</span>
          <span>挖开模式</span>
        </button>
        <button
          type="button"
          onClick={() => {
            playSound('tap', soundEnabled);
            setMode('flag');
          }}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-black transition active:scale-95 ${
            mode === 'flag'
              ? 'bg-rose-500 text-white shadow-lg shadow-rose-950/50'
              : 'bg-slate-800/60 text-slate-400'
          }`}
        >
          <span className="text-base leading-none">🚩</span>
          <span>插旗模式</span>
        </button>
      </div>

      {/* Hard Mode View Density Toggle */}
      {difficulty === 'hard' && (
        <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
          <span>高级 14×18 雷区（支持左右滑动查看）</span>
          <button
            type="button"
            onClick={() => setHardCompactFit((v) => !v)}
            className="rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 active:scale-95"
          >
            {hardCompactFit ? '放大滚动' : '整屏适配'}
          </button>
        </div>
      )}

      {/* Win / Lose Result Banner */}
      {status === 'won' && (
        <div className="rounded-2xl bg-gradient-to-br from-emerald-500/20 via-slate-900 to-amber-500/15 border border-emerald-400/40 p-3.5 space-y-2.5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-black text-emerald-300 flex items-center gap-1.5">
                  排雷成功！通关用时 {elapsedSec} 秒
                  {isNewRecord && (
                    <span className="rounded-md bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-slate-950">
                      新纪录
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-300 flex items-center gap-1 mt-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  {submitStatus === 'submitting'
                    ? '正在提交竞速成绩...'
                    : submitStatus === 'queued'
                      ? '成绩已离线暂存，联网后自动同步'
                      : `已提交 ${preset.label} 成绩至全服榜`}
                </div>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenLeaderboard}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 py-2 text-xs font-black text-slate-950 active:scale-95 transition"
            >
              <Trophy className="w-4 h-4" />
              查看全服榜
            </button>
            <button
              type="button"
              onClick={() => startNewGame()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white active:scale-95 transition"
            >
              <RotateCcw className="w-4 h-4" />
              再来一局
            </button>
          </div>
        </div>
      )}

      {status === 'lost' && (
        <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldAlert className="w-6 h-6 text-rose-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-black text-rose-300">踩到地雷了！</div>
              <div className="text-[11px] text-slate-400">已标出全部地雷与误插旗帜</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => startNewGame()}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-bold text-white active:scale-95 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            再来一局
          </button>
        </div>
      )}

      {/* Minefield Grid */}
      <div
        className={`w-full rounded-2xl bg-slate-900 border border-slate-800 p-2 shadow-2xl shadow-black/50 ${
          isHardScrollable ? 'overflow-x-auto' : ''
        }`}
      >
        <div
          style={{
            gridTemplateColumns: isHardScrollable
              ? `repeat(${preset.cols}, minmax(28px, 1fr))`
              : `repeat(${preset.cols}, minmax(0, 1fr))`,
            minWidth: isHardScrollable ? `${preset.cols * 30}px` : undefined,
            ...(isHardScrollable
              ? { touchAction: 'pan-x pan-y', WebkitTouchCallout: 'none' as const }
              : {}),
          }}
          className={`grid gap-[2px] ${isHardScrollable ? 'select-none' : 'game-surface'}`}
        >
          {board.map((row, rIdx) =>
            row.map((cell, cIdx) => {
              const wrongFlag = status === 'lost' && cell.isFlagged && !cell.isMine;
              const fontSizeClass =
                difficulty === 'easy'
                  ? 'text-base sm:text-lg'
                  : difficulty === 'medium'
                    ? 'text-xs sm:text-sm'
                    : hardCompactFit
                      ? 'text-[10px] sm:text-xs'
                      : 'text-xs';

              let cellClasses =
                'aspect-square w-full rounded-[5px] flex items-center justify-center font-black leading-none transition-colors ';

              if (cell.isRevealed) {
                if (cell.exploded) {
                  cellClasses += 'bg-rose-600 text-white border border-rose-400 shadow-inner';
                } else if (cell.isMine) {
                  cellClasses += 'bg-slate-800 text-rose-300 border border-slate-700/80';
                } else {
                  cellClasses += 'bg-slate-950/85 border border-slate-800/80';
                }
              } else if (wrongFlag) {
                cellClasses += 'bg-rose-950/90 border border-rose-500/70 text-rose-300';
              } else if (cell.isFlagged) {
                cellClasses +=
                  'bg-slate-700/95 border-t border-l border-rose-400/50 border-b border-r border-slate-950 text-rose-400';
              } else {
                cellClasses +=
                  'bg-slate-700/85 hover:bg-slate-600/85 active:bg-slate-600 border-t border-l border-slate-500/45 border-b border-r border-slate-950/90';
              }

              return (
                <button
                  key={`${rIdx}-${cIdx}`}
                  type="button"
                  onPointerDown={(e) => handleCellPointerDown(rIdx, cIdx, e)}
                  onPointerMove={handleCellPointerMove}
                  onPointerUp={(e) => handleCellPointerUp(rIdx, cIdx, e)}
                  onPointerCancel={handleCellPointerCancel}
                  onPointerLeave={handleCellPointerCancel}
                  onContextMenu={(e) => handleCellContextMenu(rIdx, cIdx, e)}
                  className={`${cellClasses} ${fontSizeClass}`}
                  aria-label={`第${rIdx + 1}行第${cIdx + 1}列`}
                >
                  {cell.isRevealed ? (
                    cell.isMine ? (
                      <span className="leading-none">{cell.exploded ? '💥' : '💣'}</span>
                    ) : cell.adjacentMines > 0 ? (
                      <span className={NUMBER_COLORS[cell.adjacentMines] || 'text-white'}>
                        {cell.adjacentMines}
                      </span>
                    ) : null
                  ) : wrongFlag ? (
                    <span className="leading-none text-[11px]">❌</span>
                  ) : cell.isFlagged ? (
                    <Flag className="w-3.5 h-3.5 fill-rose-500 text-rose-400" />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Tips Footer */}
      <div className="text-center text-[11px] text-slate-500 leading-relaxed pb-2">
        首击必安全 · 长按格子（或右键）可快捷插旗 · 点击已满足旗数的数字可快速翻开周围格子
      </div>
    </div>
  );
};

export default MinesweeperGame;
