import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronsDown,
  Layers,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Trophy,
} from 'lucide-react';
import type { SoloGameProps } from '../types';
import { loadSoloProgress, saveSoloProgress } from '../../lib/offlineDb';
import { playSound } from '../../lib/sound';

type TetrominoType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
type RotationState = 0 | 1 | 2 | 3;
type GameStatus = 'playing' | 'paused' | 'gameover';

interface ActivePiece {
  type: TetrominoType;
  rotation: RotationState;
  x: number;
  y: number;
}

interface FlashEffect {
  rows: number[];
  startedAt: number;
  duration: number;
}

interface SavedTetrisProgress {
  bestScore: number;
  bestLines?: number;
  bestLevel?: number;
}

interface HudState {
  score: number;
  bestScore: number;
  lines: number;
  level: number;
  status: GameStatus;
  hold: TetrominoType | null;
  canHold: boolean;
  nextPieces: TetrominoType[];
  combo: number;
  callout: { text: string; accent: string; tick: number } | null;
}

const COLS = 10;
const ROWS = 20;
const SAVE_KEY = 'tetris';
const LOCK_DELAY_MS = 450;
const MAX_LOCK_RESETS = 10;

const ALL_TYPES: TetrominoType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

const PIECE_COLORS: Record<TetrominoType, { fill: string; hi: string; lo: string; glow: string }> = {
  I: { fill: '#06b6d4', hi: '#67e8f9', lo: '#0e7490', glow: 'rgba(6, 182, 212, 0.35)' },
  O: { fill: '#facc15', hi: '#fef08a', lo: '#ca8a04', glow: 'rgba(250, 204, 21, 0.35)' },
  T: { fill: '#a855f7', hi: '#d8b4fe', lo: '#7e22ce', glow: 'rgba(168, 85, 247, 0.35)' },
  S: { fill: '#22c55e', hi: '#86efac', lo: '#15803d', glow: 'rgba(34, 197, 94, 0.35)' },
  Z: { fill: '#f43f5e', hi: '#fda4af', lo: '#be123c', glow: 'rgba(244, 63, 94, 0.35)' },
  J: { fill: '#3b82f6', hi: '#93c5fd', lo: '#1d4ed8', glow: 'rgba(59, 130, 246, 0.35)' },
  L: { fill: '#f97316', hi: '#fdba74', lo: '#c2410c', glow: 'rgba(249, 115, 22, 0.35)' },
};

// Standard SRS piece coordinates [col, row] for each rotation state (0, 1=R, 2=180, 3=L)
const SRS_SHAPES: Record<TetrominoType, Record<RotationState, ReadonlyArray<readonly [number, number]>>> = {
  I: {
    0: [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ],
    1: [
      [2, 0],
      [2, 1],
      [2, 2],
      [2, 3],
    ],
    2: [
      [0, 2],
      [1, 2],
      [2, 2],
      [3, 2],
    ],
    3: [
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3],
    ],
  },
  O: {
    0: [
      [1, 0],
      [2, 0],
      [1, 1],
      [2, 1],
    ],
    1: [
      [1, 0],
      [2, 0],
      [1, 1],
      [2, 1],
    ],
    2: [
      [1, 0],
      [2, 0],
      [1, 1],
      [2, 1],
    ],
    3: [
      [1, 0],
      [2, 0],
      [1, 1],
      [2, 1],
    ],
  },
  T: {
    0: [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    1: [
      [1, 0],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
    2: [
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
    3: [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
  },
  S: {
    0: [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
    ],
    1: [
      [1, 0],
      [1, 1],
      [2, 1],
      [2, 2],
    ],
    2: [
      [1, 1],
      [2, 1],
      [0, 2],
      [1, 2],
    ],
    3: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
  },
  Z: {
    0: [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
    ],
    1: [
      [2, 0],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
    2: [
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
    ],
    3: [
      [1, 0],
      [0, 1],
      [1, 1],
      [0, 2],
    ],
  },
  J: {
    0: [
      [0, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    1: [
      [1, 0],
      [2, 0],
      [1, 1],
      [1, 2],
    ],
    2: [
      [0, 1],
      [1, 1],
      [2, 1],
      [2, 2],
    ],
    3: [
      [1, 0],
      [1, 1],
      [0, 2],
      [1, 2],
    ],
  },
  L: {
    0: [
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    1: [
      [1, 0],
      [1, 1],
      [1, 2],
      [2, 2],
    ],
    2: [
      [0, 1],
      [1, 1],
      [2, 1],
      [0, 2],
    ],
    3: [
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 2],
    ],
  },
};

// SRS wall kick offsets [dx, dy] in screen coordinates (+y = down)
const JLSTZ_KICKS: Record<string, ReadonlyArray<readonly [number, number]>> = {
  '0>1': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '1>0': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '1>2': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '2>1': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '2>3': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
  '3>2': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '3>0': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '0>3': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
};

const I_KICKS: Record<string, ReadonlyArray<readonly [number, number]>> = {
  '0>1': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '1>0': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '1>2': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
  '2>1': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '2>3': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '3>2': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '3>0': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '0>3': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
};

function createEmptyGrid(): Array<Array<TetrominoType | null>> {
  return Array.from({ length: ROWS }, () => Array<TetrominoType | null>(COLS).fill(null));
}

function createShuffledBag(): TetrominoType[] {
  const bag = [...ALL_TYPES];
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

function getDropIntervalMs(level: number): number {
  return Math.max(85, Math.round(820 * Math.pow(0.84, Math.max(0, level - 1))));
}

function getPieceCells(piece: ActivePiece): Array<[number, number]> {
  return SRS_SHAPES[piece.type][piece.rotation].map(([dx, dy]) => [piece.x + dx, piece.y + dy]);
}

function collides(grid: Array<Array<TetrominoType | null>>, piece: ActivePiece): boolean {
  const cells = getPieceCells(piece);
  for (const [cx, cy] of cells) {
    if (cx < 0 || cx >= COLS || cy >= ROWS) return true;
    if (cy >= 0 && grid[cy][cx] !== null) return true;
  }
  return false;
}

function createSpawnPiece(type: TetrominoType): ActivePiece {
  return {
    type,
    rotation: 0,
    x: 3,
    y: type === 'I' ? -1 : 0,
  };
}

interface EngineState {
  grid: Array<Array<TetrominoType | null>>;
  bagQueue: TetrominoType[];
  current: ActivePiece;
  hold: TetrominoType | null;
  canHold: boolean;
  score: number;
  bestScore: number;
  lines: number;
  level: number;
  combo: number;
  status: GameStatus;
  gravityAcc: number;
  lockAcc: number;
  lockResets: number;
  flash: FlashEffect | null;
  calloutTick: number;
  gameSessionId: string;
  submitted: boolean;
}

function createInitialEngine(bestScore: number): EngineState {
  const bagQueue = [...createShuffledBag(), ...createShuffledBag()];
  const firstType = bagQueue.shift() as TetrominoType;
  return {
    grid: createEmptyGrid(),
    bagQueue,
    current: createSpawnPiece(firstType),
    hold: null,
    canHold: true,
    score: 0,
    bestScore,
    lines: 0,
    level: 1,
    combo: -1,
    status: 'playing',
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
    flash: null,
    calloutTick: 0,
    gameSessionId: `tetris_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    submitted: false,
  };
}

const MiniPiecePreview: React.FC<{
  type: TetrominoType | null;
  dimmed?: boolean;
  size?: 'md' | 'sm';
}> = ({ type, dimmed = false, size = 'md' }) => {
  const cellPx = size === 'md' ? 11 : 8;
  const gapPx = size === 'md' ? 2 : 1.5;

  if (!type) {
    return (
      <div
        className="flex items-center justify-center text-[10px] text-slate-600"
        style={{ height: size === 'md' ? 36 : 24 }}
      >
        —
      </div>
    );
  }

  const cells = SRS_SHAPES[type][0];
  let minX = 4;
  let maxX = 0;
  let minY = 4;
  let maxY = 0;
  for (const [x, y] of cells) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;
  const width = cols * cellPx + (cols - 1) * gapPx;
  const height = rows * cellPx + (rows - 1) * gapPx;
  const palette = PIECE_COLORS[type];

  return (
    <div
      className={`flex items-center justify-center transition-opacity ${dimmed ? 'opacity-35' : 'opacity-100'}`}
      style={{ height: size === 'md' ? 36 : 24 }}
    >
      <div className="relative" style={{ width, height }}>
        {cells.map(([x, y], i) => (
          <div
            key={i}
            style={{
              left: (x - minX) * (cellPx + gapPx),
              top: (y - minY) * (cellPx + gapPx),
              width: cellPx,
              height: cellPx,
              backgroundColor: palette.fill,
              borderTop: `1.5px solid ${palette.hi}`,
              borderLeft: `1.5px solid ${palette.hi}`,
              borderBottom: `1.5px solid ${palette.lo}`,
              borderRight: `1.5px solid ${palette.lo}`,
            }}
            className="absolute rounded-[2px]"
          />
        ))}
      </div>
    </div>
  );
};

const TetrisGame: React.FC<SoloGameProps> = ({
  soundEnabled,
  onSubmitScore,
  onOpenLeaderboard,
}) => {
  const engineRef = useRef<EngineState>(createInitialEngine(0));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);

  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 200, h: 400 });
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'submitting' | 'synced' | 'queued'>('idle');
  const [hud, setHud] = useState<HudState>(() => {
    const e = engineRef.current;
    return {
      score: e.score,
      bestScore: e.bestScore,
      lines: e.lines,
      level: e.level,
      status: e.status,
      hold: e.hold,
      canHold: e.canHold,
      nextPieces: e.bagQueue.slice(0, 3),
      combo: 0,
      callout: null,
    };
  });

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const onSubmitRef = useRef(onSubmitScore);
  onSubmitRef.current = onSubmitScore;

  const submittedSessionsRef = useRef<Set<string>>(new Set());
  const repeatTimeoutRef = useRef<number | null>(null);
  const repeatIntervalRef = useRef<number | null>(null);
  const calloutTimerRef = useRef<number | null>(null);
  const touchSwipeRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const stopRepeat = useCallback(() => {
    if (repeatTimeoutRef.current !== null) {
      window.clearTimeout(repeatTimeoutRef.current);
      repeatTimeoutRef.current = null;
    }
    if (repeatIntervalRef.current !== null) {
      window.clearInterval(repeatIntervalRef.current);
      repeatIntervalRef.current = null;
    }
  }, []);

  const syncHud = useCallback((callout?: { text: string; accent: string } | null) => {
    const e = engineRef.current;
    setHud((prev) => ({
      score: e.score,
      bestScore: e.bestScore,
      lines: e.lines,
      level: e.level,
      status: e.status,
      hold: e.hold,
      canHold: e.canHold,
      nextPieces: e.bagQueue.slice(0, 3),
      combo: Math.max(0, e.combo),
      callout:
        callout === undefined
          ? prev.callout
          : callout === null
            ? null
            : { text: callout.text, accent: callout.accent, tick: e.calloutTick },
    }));

    if (callout) {
      if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
      calloutTimerRef.current = window.setTimeout(() => {
        setHud((prev) => ({ ...prev, callout: null }));
      }, 900);
    }
  }, []);

  const persistBest = useCallback((score: number, lines: number, level: number) => {
    saveSoloProgress<SavedTetrisProgress>(SAVE_KEY, {
      bestScore: score,
      bestLines: lines,
      bestLevel: level,
    }).catch(() => undefined);
  }, []);

  // Load saved local best score
  useEffect(() => {
    let active = true;
    loadSoloProgress<SavedTetrisProgress>(SAVE_KEY).then((saved) => {
      if (!active || !saved) return;
      const savedBest = Math.max(0, Number(saved.bestScore) || 0);
      if (savedBest > engineRef.current.bestScore) {
        engineRef.current.bestScore = savedBest;
        syncHud();
      }
    });
    return () => {
      active = false;
    };
  }, [syncHud]);

  // Measure available stage container so 10x20 board fits mobile viewport without vertical scroll
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const maxH = Math.min(rect.height - 4, 520);
      const maxW = rect.width - 4;
      let boardH = Math.min(maxH, maxW * 2);
      boardH = Math.max(220, Math.floor(boardH));
      const boardW = Math.floor(boardH / 2);
      setCanvasDims((prev) => (prev.w === boardW && prev.h === boardH ? prev : { w: boardW, h: boardH }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const triggerGameOver = useCallback(() => {
    const e = engineRef.current;
    if (e.status === 'gameover') return;
    e.status = 'gameover';
    stopRepeat();
    playSound('lose', soundRef.current);

    if (e.score > e.bestScore) {
      e.bestScore = e.score;
      persistBest(e.bestScore, e.lines, e.level);
    }

    syncHud(null);

    if (e.score > 0 && !e.submitted && !submittedSessionsRef.current.has(e.gameSessionId)) {
      e.submitted = true;
      submittedSessionsRef.current.add(e.gameSessionId);
      setSubmitStatus('submitting');
      onSubmitRef
        .current(e.score, { lines: e.lines, level: e.level })
        .then((res) => setSubmitStatus(res.synced ? 'synced' : 'queued'))
        .catch(() => setSubmitStatus('queued'));
    }
  }, [persistBest, stopRepeat, syncHud]);

  const ensureQueue = (e: EngineState) => {
    while (e.bagQueue.length < 7) {
      e.bagQueue.push(...createShuffledBag());
    }
  };

  const spawnNextPiece = useCallback(
    (forcedType?: TetrominoType) => {
      const e = engineRef.current;
      ensureQueue(e);
      const nextType = forcedType ?? (e.bagQueue.shift() as TetrominoType);
      ensureQueue(e);

      const candidate = createSpawnPiece(nextType);
      if (collides(e.grid, candidate)) {
        const lifted = { ...candidate, y: candidate.y - 1 };
        if (collides(e.grid, lifted)) {
          e.current = candidate;
          triggerGameOver();
          return;
        }
        e.current = lifted;
      } else {
        e.current = candidate;
      }
      e.gravityAcc = 0;
      e.lockAcc = 0;
      e.lockResets = 0;
    },
    [triggerGameOver]
  );

  const lockCurrentPiece = useCallback(() => {
    const e = engineRef.current;
    const cells = getPieceCells(e.current);
    let lockedAboveTop = true;

    for (const [cx, cy] of cells) {
      if (cy >= 0 && cy < ROWS && cx >= 0 && cx < COLS) {
        e.grid[cy][cx] = e.current.type;
        lockedAboveTop = false;
      }
    }

    if (lockedAboveTop) {
      triggerGameOver();
      return;
    }

    // Detect completed rows
    const fullRows: number[] = [];
    for (let r = 0; r < ROWS; r += 1) {
      if (e.grid[r].every((cell) => cell !== null)) {
        fullRows.push(r);
      }
    }

    let callout: { text: string; accent: string } | undefined;

    if (fullRows.length > 0) {
      e.flash = { rows: fullRows, startedAt: performance.now(), duration: 240 };
      const clearedSet = new Set(fullRows);
      const remaining = e.grid.filter((_, idx) => !clearedSet.has(idx));
      while (remaining.length < ROWS) {
        remaining.unshift(Array<TetrominoType | null>(COLS).fill(null));
      }
      e.grid = remaining;

      const clearCount = fullRows.length;
      const basePoints = [0, 100, 300, 500, 800][clearCount] ?? 800;
      e.combo += 1;
      const comboBonus = e.combo > 0 ? 50 * e.combo * e.level : 0;
      e.score += basePoints * e.level + comboBonus;
      e.lines += clearCount;
      e.level = Math.floor(e.lines / 10) + 1;

      if (e.score > e.bestScore) {
        e.bestScore = e.score;
        persistBest(e.bestScore, e.lines, e.level);
      }

      e.calloutTick += 1;
      const labels: Record<number, { text: string; accent: string }> = {
        1: { text: '单消 +100×Lv', accent: 'text-sky-300' },
        2: { text: '双消 DOUBLE!', accent: 'text-emerald-300' },
        3: { text: '三消 TRIPLE!', accent: 'text-purple-300' },
        4: { text: '四消 TETRIS!', accent: 'text-amber-300' },
      };
      const baseLabel = labels[clearCount] || labels[4];
      callout = {
        text: e.combo > 0 ? `${baseLabel.text} · 连击×${e.combo + 1}` : baseLabel.text,
        accent: baseLabel.accent,
      };
      playSound(clearCount >= 4 ? 'win' : 'pop', soundRef.current);
    } else {
      e.combo = -1;
      playSound('bounce', soundRef.current);
    }

    e.canHold = true;
    spawnNextPiece();
    syncHud(callout);
  }, [persistBest, spawnNextPiece, syncHud, triggerGameOver]);

  const moveHorizontal = useCallback((dx: -1 | 1): boolean => {
    const e = engineRef.current;
    if (e.status !== 'playing') return false;
    const candidate: ActivePiece = { ...e.current, x: e.current.x + dx };
    if (collides(e.grid, candidate)) return false;

    e.current = candidate;
    if (collides(e.grid, { ...candidate, y: candidate.y + 1 }) && e.lockResets < MAX_LOCK_RESETS) {
      e.lockAcc = 0;
      e.lockResets += 1;
    }
    playSound('tap', soundRef.current);
    return true;
  }, []);

  const rotatePiece = useCallback((dir: 1 | -1): boolean => {
    const e = engineRef.current;
    if (e.status !== 'playing') return false;
    const from = e.current.rotation;
    const to = (((from + dir) % 4) + 4) % 4 as RotationState;

    if (e.current.type === 'O') {
      playSound('tap', soundRef.current);
      return true;
    }

    const key = `${from}>${to}`;
    const kicks = e.current.type === 'I' ? I_KICKS[key] : JLSTZ_KICKS[key];
    for (const [kx, ky] of kicks) {
      const candidate: ActivePiece = {
        ...e.current,
        rotation: to,
        x: e.current.x + kx,
        y: e.current.y + ky,
      };
      if (!collides(e.grid, candidate)) {
        e.current = candidate;
        if (collides(e.grid, { ...candidate, y: candidate.y + 1 }) && e.lockResets < MAX_LOCK_RESETS) {
          e.lockAcc = 0;
          e.lockResets += 1;
        }
        playSound('move', soundRef.current);
        return true;
      }
    }
    return false;
  }, []);

  const softDrop = useCallback((): boolean => {
    const e = engineRef.current;
    if (e.status !== 'playing') return false;
    const candidate: ActivePiece = { ...e.current, y: e.current.y + 1 };
    if (!collides(e.grid, candidate)) {
      e.current = candidate;
      e.gravityAcc = 0;
      e.score += 1;
      if (e.score > e.bestScore) {
        e.bestScore = e.score;
        persistBest(e.bestScore, e.lines, e.level);
      }
      syncHud();
      return true;
    }
    return false;
  }, [persistBest, syncHud]);

  const hardDrop = useCallback(() => {
    const e = engineRef.current;
    if (e.status !== 'playing') return;
    let dropped = 0;
    while (!collides(e.grid, { ...e.current, y: e.current.y + 1 })) {
      e.current.y += 1;
      dropped += 1;
    }
    if (dropped > 0) {
      e.score += dropped * 2;
      if (e.score > e.bestScore) {
        e.bestScore = e.score;
        persistBest(e.bestScore, e.lines, e.level);
      }
    }
    lockCurrentPiece();
  }, [lockCurrentPiece, persistBest]);

  const holdPiece = useCallback(() => {
    const e = engineRef.current;
    if (e.status !== 'playing' || !e.canHold) return;
    const currentType = e.current.type;
    const previousHold = e.hold;
    e.hold = currentType;
    e.canHold = false;
    playSound('move', soundRef.current);

    if (previousHold) {
      spawnNextPiece(previousHold);
    } else {
      spawnNextPiece();
    }
    syncHud();
  }, [spawnNextPiece, syncHud]);

  const togglePause = useCallback(() => {
    const e = engineRef.current;
    if (e.status === 'gameover') return;
    stopRepeat();
    e.status = e.status === 'playing' ? 'paused' : 'playing';
    playSound('tap', soundRef.current);
    syncHud();
  }, [stopRepeat, syncHud]);

  const restartGame = useCallback(() => {
    stopRepeat();
    playSound('tap', soundRef.current);
    setSubmitStatus('idle');
    const keepBest = engineRef.current.bestScore;
    engineRef.current = createInitialEngine(keepBest);
    syncHud(null);
  }, [stopRepeat, syncHud]);

  // Auto-pause when tab/app goes background
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && engineRef.current.status === 'playing') {
        engineRef.current.status = 'paused';
        stopRepeat();
        syncHud();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [stopRepeat, syncHud]);

  // Keyboard support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          moveHorizontal(-1);
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          moveHorizontal(1);
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          softDrop();
          break;
        case 'ArrowUp':
        case 'w':
        case 'W':
        case 'x':
        case 'X':
          e.preventDefault();
          rotatePiece(1);
          break;
        case 'z':
        case 'Z':
          e.preventDefault();
          rotatePiece(-1);
          break;
        case ' ':
          e.preventDefault();
          hardDrop();
          break;
        case 'c':
        case 'C':
        case 'Shift':
          e.preventDefault();
          holdPiece();
          break;
        case 'p':
        case 'P':
        case 'Escape':
          e.preventDefault();
          togglePause();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hardDrop, holdPiece, moveHorizontal, rotatePiece, softDrop, togglePause]);

  // Cleanup repeat timers on unmount
  useEffect(() => {
    return () => {
      stopRepeat();
      if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
    };
  }, [stopRepeat]);

  // Main requestAnimationFrame loop: gravity + lock delay + crisp Canvas rendering
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const roundedRectPath = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number
    ) => {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    };

    const drawBlock = (
      ctx: CanvasRenderingContext2D,
      gx: number,
      gy: number,
      cellSize: number,
      type: TetrominoType,
      alpha = 1
    ) => {
      const palette = PIECE_COLORS[type];
      const pad = Math.max(1, cellSize * 0.06);
      const x = gx * cellSize + pad;
      const y = gy * cellSize + pad;
      const s = cellSize - pad * 2;
      const r = Math.max(2, cellSize * 0.14);

      ctx.save();
      ctx.globalAlpha = alpha;

      roundedRectPath(ctx, x, y, s, s, r);
      ctx.fillStyle = palette.fill;
      ctx.fill();

      // Subtle inner highlight bevel
      ctx.fillStyle = palette.hi;
      ctx.globalAlpha = alpha * 0.48;
      ctx.fillRect(x + 1.5, y + 1.5, s - 3, Math.max(2, s * 0.18));

      // Bottom inner shade
      ctx.fillStyle = palette.lo;
      ctx.globalAlpha = alpha * 0.55;
      ctx.fillRect(x + 1.5, y + s - Math.max(2, s * 0.2), s - 3, Math.max(2, s * 0.18));

      // Border crispness
      ctx.globalAlpha = alpha * 0.7;
      ctx.strokeStyle = palette.hi;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.restore();
    };

    const drawGhostBlock = (
      ctx: CanvasRenderingContext2D,
      gx: number,
      gy: number,
      cellSize: number,
      type: TetrominoType
    ) => {
      const palette = PIECE_COLORS[type];
      const pad = Math.max(1.5, cellSize * 0.08);
      const x = gx * cellSize + pad;
      const y = gy * cellSize + pad;
      const s = cellSize - pad * 2;
      const r = Math.max(2, cellSize * 0.14);

      ctx.save();
      roundedRectPath(ctx, x, y, s, s, r);
      ctx.fillStyle = palette.glow;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = palette.hi;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.restore();
    };

    const tick = (now: number) => {
      const dt = Math.min(100, now - lastTs);
      lastTs = now;
      const e = engineRef.current;

      if (e.status === 'playing') {
        const interval = getDropIntervalMs(e.level);
        const grounded = collides(e.grid, { ...e.current, y: e.current.y + 1 });

        if (!grounded) {
          e.lockAcc = 0;
          e.gravityAcc += dt;
          while (e.gravityAcc >= interval) {
            e.gravityAcc -= interval;
            const next = { ...e.current, y: e.current.y + 1 };
            if (!collides(e.grid, next)) {
              e.current = next;
            } else {
              break;
            }
          }
        } else {
          e.gravityAcc = 0;
          e.lockAcc += dt;
          if (e.lockAcc >= LOCK_DELAY_MS) {
            lockCurrentPiece();
          }
        }
      }

      // Render Canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const targetW = Math.round(canvasDims.w * dpr);
        const targetH = Math.round(canvasDims.h * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = canvasDims.w;
          const h = canvasDims.h;
          const cellSize = w / COLS;

          // Dark background
          ctx.fillStyle = '#090e1c';
          ctx.fillRect(0, 0, w, h);

          // Crisp subtle grid lines
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let c = 1; c < COLS; c += 1) {
            const x = Math.round(c * cellSize) + 0.5;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
          }
          for (let r = 1; r < ROWS; r += 1) {
            const y = Math.round(r * cellSize) + 0.5;
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
          }
          ctx.stroke();

          // Locked blocks
          for (let r = 0; r < ROWS; r += 1) {
            for (let c = 0; c < COLS; c += 1) {
              const cell = e.grid[r][c];
              if (cell) {
                drawBlock(ctx, c, r, cellSize, cell, 1);
              }
            }
          }

          // Ghost piece preview
          if (e.status !== 'gameover') {
            let ghostY = e.current.y;
            while (!collides(e.grid, { ...e.current, y: ghostY + 1 })) {
              ghostY += 1;
            }
            if (ghostY !== e.current.y) {
              const ghostCells = getPieceCells({ ...e.current, y: ghostY });
              for (const [gx, gy] of ghostCells) {
                if (gy >= 0 && gy < ROWS) {
                  drawGhostBlock(ctx, gx, gy, cellSize, e.current.type);
                }
              }
            }

            // Active piece
            const activeCells = getPieceCells(e.current);
            for (const [ax, ay] of activeCells) {
              if (ay >= 0 && ay < ROWS) {
                drawBlock(ctx, ax, ay, cellSize, e.current.type, 1);
              }
            }
          }

          // Line clear sweep flash effect
          if (e.flash) {
            const elapsed = now - e.flash.startedAt;
            if (elapsed >= e.flash.duration) {
              e.flash = null;
            } else {
              const progress = 1 - elapsed / e.flash.duration;
              ctx.save();
              ctx.fillStyle = `rgba(251, 191, 36, ${progress * 0.55})`;
              for (const row of e.flash.rows) {
                ctx.fillRect(0, row * cellSize, w, cellSize);
              }
              ctx.restore();
            }
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [canvasDims, lockCurrentPiece]);

  // Tactile DAS/ARR repeat bindings for Left / Right / Soft Drop touch buttons
  const bindRepeatButton = (action: () => void, intervalMs: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      stopRepeat();
      action();
      repeatTimeoutRef.current = window.setTimeout(() => {
        repeatIntervalRef.current = window.setInterval(action, intervalMs);
      }, 160);
    },
    onPointerUp: stopRepeat,
    onPointerCancel: stopRepeat,
    onPointerLeave: stopRepeat,
  });

  // Light touch gestures directly on the playfield canvas (tap = rotate, swipe = move / drop)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    touchSwipeRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = touchSwipeRef.current;
    touchSwipeRef.current = null;
    if (!start || engineRef.current.status !== 'playing') return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const dist = Math.hypot(dx, dy);
    const dt = performance.now() - start.time;

    if (dist < 14 && dt < 260) {
      rotatePiece(1);
      return;
    }
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) >= 24) {
      moveHorizontal(dx > 0 ? 1 : -1);
    } else if (dy >= 42 && dt < 320) {
      hardDrop();
    } else if (dy >= 24) {
      softDrop();
    }
  };

  return (
    <div className="h-[calc(100dvh-56px)] min-h-[480px] flex flex-col max-w-md w-full mx-auto px-3 py-2 gap-2 select-none overflow-hidden">
      <style>{`
        @keyframes tetrisCallout {
          0% { transform: translate(-50%, 6px) scale(0.85); opacity: 0; }
          20% { transform: translate(-50%, 0) scale(1.05); opacity: 1; }
          80% { transform: translate(-50%, -6px) scale(1); opacity: 1; }
          100% { transform: translate(-50%, -14px) scale(0.95); opacity: 0; }
        }
      `}</style>

      {/* Compact Top HUD */}
      <div className="grid grid-cols-4 gap-1.5 shrink-0">
        <div className="rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-center">
          <div className="text-[10px] text-slate-400 leading-none">得分</div>
          <div className="text-sm font-black text-white tabular-nums mt-1 leading-none">{hud.score}</div>
        </div>
        <div className="rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-center">
          <div className="text-[10px] text-slate-400 leading-none">最高</div>
          <div className="text-sm font-black text-amber-300 tabular-nums mt-1 leading-none">{hud.bestScore}</div>
        </div>
        <div className="rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-center">
          <div className="text-[10px] text-slate-400 leading-none">等级</div>
          <div className="text-sm font-black text-indigo-300 tabular-nums mt-1 leading-none">Lv.{hud.level}</div>
        </div>
        <div className="rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-center">
          <div className="text-[10px] text-slate-400 leading-none">消行</div>
          <div className="text-sm font-black text-emerald-300 tabular-nums mt-1 leading-none">{hud.lines}</div>
        </div>
      </div>

      {/* Center Playfield + Side Hold / Next Columns */}
      <div className="flex-1 min-h-0 flex items-stretch gap-2">
        {/* Left Column: Hold Slot */}
        <div className="w-[66px] shrink-0 flex flex-col gap-2">
          <button
            type="button"
            onClick={holdPiece}
            disabled={!hud.canHold || hud.status !== 'playing'}
            className="game-surface rounded-2xl bg-slate-900 border border-slate-800 p-2 flex flex-col items-center gap-1 active:scale-95 transition disabled:opacity-60"
          >
            <span className="text-[10px] font-bold tracking-wide text-slate-400">暂存</span>
            <MiniPiecePreview type={hud.hold} dimmed={!hud.canHold} size="md" />
          </button>

          {hud.combo > 0 && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-500/30 px-1.5 py-1.5 text-center">
              <div className="text-[10px] font-bold text-amber-300">连击</div>
              <div className="text-sm font-black text-amber-200 leading-tight">×{hud.combo + 1}</div>
            </div>
          )}

          <div className="mt-auto rounded-xl bg-slate-900/70 border border-slate-800/70 px-1.5 py-2 text-center text-[10px] text-slate-500 leading-snug">
            每 10 行<br />自动加速
          </div>
        </div>

        {/* Center 10x20 Canvas Stage */}
        <div ref={stageWrapRef} className="flex-1 min-h-0 flex items-center justify-center relative overflow-hidden">
          <div
            style={{ width: canvasDims.w + 4, height: canvasDims.h + 4 }}
            className="absolute rounded-2xl p-[2px] bg-gradient-to-b from-slate-700/80 to-slate-800/90 shadow-2xl shadow-black/60"
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerUp={handleCanvasPointerUp}
              style={{ width: canvasDims.w, height: canvasDims.h }}
              className="game-surface block rounded-[14px]"
            />

            {/* Floating Line Clear Callout */}
            {hud.callout && (
              <div
                key={hud.callout.tick}
                style={{ animation: 'tetrisCallout 880ms ease-out forwards' }}
                className={`pointer-events-none absolute top-1/3 left-1/2 whitespace-nowrap rounded-full bg-slate-950/90 border border-slate-700/80 px-3 py-1 text-xs font-black shadow-lg ${hud.callout.accent}`}
              >
                {hud.callout.text}
              </div>
            )}

            {/* Pause Overlay */}
            {hud.status === 'paused' && (
              <div className="absolute inset-0 z-10 rounded-[14px] bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center">
                <div className="text-lg font-black text-white">已暂停</div>
                <p className="text-[11px] text-slate-400 mt-1">随时点击继续当前对局</p>
                <button
                  type="button"
                  onClick={togglePause}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-5 py-2.5 text-xs font-bold text-white active:scale-95 transition"
                >
                  <Play className="w-4 h-4" />
                  继续游戏
                </button>
              </div>
            )}

            {/* Game Over Overlay */}
            {hud.status === 'gameover' && (
              <div className="absolute inset-0 z-10 rounded-[14px] bg-slate-950/88 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center">
                <div className="text-lg font-black text-rose-400">游戏结束</div>
                <div className="mt-2 space-y-0.5 text-xs text-slate-300">
                  <div>
                    最终得分 <strong className="text-base text-amber-300">{hud.score}</strong>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    消行 {hud.lines} · 等级 Lv.{hud.level}
                  </div>
                </div>

                {hud.score > 0 && (
                  <div className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    {submitStatus === 'submitting'
                      ? '正在上传成绩...'
                      : submitStatus === 'queued'
                        ? '已离线缓存，联网同步'
                        : '成绩已上传全服榜'}
                  </div>
                )}

                <div className="w-full max-w-[170px] flex flex-col gap-2 mt-4">
                  <button
                    type="button"
                    onClick={restartGame}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white active:scale-95 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    再来一局
                  </button>
                  <button
                    type="button"
                    onClick={onOpenLeaderboard}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 py-2 text-xs font-black text-slate-950 active:scale-95 transition"
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    查看全服榜
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Next Queue */}
        <div className="w-[66px] shrink-0 flex flex-col gap-2">
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-2 flex flex-col items-center gap-1.5">
            <span className="text-[10px] font-bold tracking-wide text-slate-400">下一个</span>
            <MiniPiecePreview type={hud.nextPieces[0] ?? null} size="md" />
            <div className="w-full border-t border-slate-800/90 my-0.5" />
            <MiniPiecePreview type={hud.nextPieces[1] ?? null} size="sm" />
            <MiniPiecePreview type={hud.nextPieces[2] ?? null} size="sm" />
          </div>
        </div>
      </div>

      {/* Bottom Tactile Mobile Controls */}
      <div className="game-surface shrink-0 space-y-2 pb-1">
        {/* Utility Row: Hold / Pause / Restart */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              holdPiece();
            }}
            disabled={!hud.canHold || hud.status !== 'playing'}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 border border-slate-800 py-2 text-xs font-bold text-slate-200 active:scale-95 transition disabled:opacity-40"
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            暂存 Hold
          </button>
          <button
            type="button"
            onClick={togglePause}
            disabled={hud.status === 'gameover'}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 border border-slate-800 py-2 text-xs font-bold text-slate-200 active:scale-95 transition disabled:opacity-40"
          >
            {hud.status === 'paused' ? (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-400" />
                继续
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 text-amber-400" />
                暂停
              </>
            )}
          </button>
          <button
            type="button"
            onClick={restartGame}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 border border-slate-800 py-2 text-xs font-bold text-slate-200 active:scale-95 transition"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
            重开
          </button>
        </div>

        {/* Main Thumb Controls: Left / Soft Drop / Right + Rotate / Hard Drop */}
        <div className="grid grid-cols-5 gap-2">
          <button
            type="button"
            {...bindRepeatButton(() => moveHorizontal(-1), 55)}
            className="h-14 rounded-2xl bg-slate-800 border border-slate-700/90 flex flex-col items-center justify-center gap-0.5 text-white active:bg-slate-700 active:scale-95 transition"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="text-[10px] font-bold text-slate-300">左</span>
          </button>
          <button
            type="button"
            {...bindRepeatButton(() => softDrop(), 48)}
            className="h-14 rounded-2xl bg-slate-800 border border-slate-700/90 flex flex-col items-center justify-center gap-0.5 text-white active:bg-slate-700 active:scale-95 transition"
          >
            <ArrowDown className="w-5 h-5" />
            <span className="text-[10px] font-bold text-slate-300">软降</span>
          </button>
          <button
            type="button"
            {...bindRepeatButton(() => moveHorizontal(1), 55)}
            className="h-14 rounded-2xl bg-slate-800 border border-slate-700/90 flex flex-col items-center justify-center gap-0.5 text-white active:bg-slate-700 active:scale-95 transition"
          >
            <ArrowRight className="w-5 h-5" />
            <span className="text-[10px] font-bold text-slate-300">右</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              rotatePiece(1);
            }}
            className="h-14 rounded-2xl bg-indigo-600 border border-indigo-400/50 flex flex-col items-center justify-center gap-0.5 text-white shadow-lg shadow-indigo-900/40 active:bg-indigo-500 active:scale-95 transition"
          >
            <RotateCw className="w-5 h-5" />
            <span className="text-[10px] font-bold">旋转</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              hardDrop();
            }}
            className="h-14 rounded-2xl bg-amber-500 border border-amber-300/60 flex flex-col items-center justify-center gap-0.5 text-slate-950 shadow-lg shadow-amber-900/40 active:bg-amber-400 active:scale-95 transition"
          >
            <ChevronsDown className="w-5 h-5" />
            <span className="text-[10px] font-black">硬降</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default TetrisGame;
