import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type LudoColorIndex = 0 | 1 | 2 | 3;

interface LudoPlayerView {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  colorIndex: LudoColorIndex;
  planes: number[];
}

interface LudoLastMove {
  playerId: string;
  colorIndex: LudoColorIndex;
  planeIndex: number;
  from: number;
  to: number;
  jumped?: boolean;
  shortcut?: boolean;
  captured?: string[];
  bounced?: boolean;
}

interface LudoGameState {
  players: LudoPlayerView[];
  planesPerPlayer: 2 | 4;
  takeoffMode: '5or6' | '6only';
  currentTurnIndex: number;
  phase: 'roll' | 'move';
  dice: number | null;
  rollSeq: number;
  consecutiveSixes: number;
  movablePlanes: number[];
  lastEvent: string;
  lastMove: LudoLastMove | null;
  winnerId: string | null;
}

const CELL = 40;
const BOARD_SIZE = 15 * CELL; // 600

// 52-cell clockwise outer loop matching server indices 0..51
const OUTER_TRACK: ReadonlyArray<[number, number]> = [
  [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0],
  [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7],
  [14, 8], [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14],
  [6, 14], [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7],
  [0, 6], [1, 6],
];

// 6-cell home stretch per color (progress 50..55)
const HOME_STRETCHES: Record<LudoColorIndex, ReadonlyArray<[number, number]>> = {
  0: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  1: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  2: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
  3: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
};

// Hangar top-left origin in grid cells (each hangar is 5x5)
const HANGAR_ORIGINS: Record<LudoColorIndex, [number, number]> = {
  0: [0, 0],
  1: [10, 0],
  2: [10, 10],
  3: [0, 10],
};

// 4 pad positions inside each 5x5 hangar (relative to origin, in grid cell units)
const HANGAR_PADS: ReadonlyArray<[number, number]> = [
  [1.45, 1.45],
  [3.55, 1.45],
  [1.45, 3.55],
  [3.55, 3.55],
];

// Shortcut flight paths (progress 17 -> 29)
const SHORTCUT_LANES: Array<{ color: LudoColorIndex; from: [number, number]; to: [number, number] }> = [
  { color: 0, from: [9, 6], to: [9, 8] },
  { color: 1, from: [8, 9], to: [6, 9] },
  { color: 2, from: [5, 8], to: [5, 6] },
  { color: 3, from: [6, 5], to: [8, 5] },
];

// Start cells (progress = 0)
const START_CELLS: Record<LudoColorIndex, [number, number]> = {
  0: OUTER_TRACK[0],
  1: OUTER_TRACK[13],
  2: OUTER_TRACK[26],
  3: OUTER_TRACK[39],
};

interface ColorTheme {
  name: string;
  tileBg: string;
  tileStroke: string;
  homeBg: string;
  hangarBg: string;
  tokenFill: string;
  tokenRing: string;
  shortcutStroke: string;
  badgeClass: string;
  dotClass: string;
  btnClass: string;
}

const COLOR_THEMES: Record<LudoColorIndex, ColorTheme> = {
  0: {
    name: '红方',
    tileBg: '#ef4444',
    tileStroke: '#fca5a5',
    homeBg: '#dc2626',
    hangarBg: '#7f1d1d',
    tokenFill: '#f43f5e',
    tokenRing: '#fecdd3',
    shortcutStroke: '#f87171',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    dotClass: 'bg-rose-500',
    btnClass: 'from-rose-500 to-red-600 shadow-rose-500/30',
  },
  1: {
    name: '黄方',
    tileBg: '#eab308',
    tileStroke: '#fde047',
    homeBg: '#ca8a04',
    hangarBg: '#713f12',
    tokenFill: '#facc15',
    tokenRing: '#fef9c3',
    shortcutStroke: '#facc15',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    dotClass: 'bg-amber-400',
    btnClass: 'from-amber-400 to-yellow-600 shadow-amber-500/30',
  },
  2: {
    name: '蓝方',
    tileBg: '#3b82f6',
    tileStroke: '#93c5fd',
    homeBg: '#2563eb',
    hangarBg: '#1e3a8a',
    tokenFill: '#38bdf8',
    tokenRing: '#bae6fd',
    shortcutStroke: '#60a5fa',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    dotClass: 'bg-sky-500',
    btnClass: 'from-sky-500 to-blue-600 shadow-sky-500/30',
  },
  3: {
    name: '绿方',
    tileBg: '#22c55e',
    tileStroke: '#86efac',
    homeBg: '#16a34a',
    hangarBg: '#14532d',
    tokenFill: '#34d399',
    tokenRing: '#a7f3d0',
    shortcutStroke: '#4ade80',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    dotClass: 'bg-emerald-500',
    btnClass: 'from-emerald-500 to-green-600 shadow-emerald-500/30',
  },
};

function getTileColor(trackIndex: number): LudoColorIndex {
  return ((trackIndex + 3) % 4) as LudoColorIndex;
}

function getPlaneSvgCenter(colorIndex: LudoColorIndex, planeIndex: number, progress: number): [number, number] {
  if (progress === -1) {
    const [ox, oy] = HANGAR_ORIGINS[colorIndex];
    const [px, py] = HANGAR_PADS[planeIndex % 4];
    return [(ox + px) * CELL, (oy + py) * CELL];
  }
  if (progress >= 0 && progress <= 49) {
    const trackIdx = (colorIndex * 13 + progress) % 52;
    const [cx, cy] = OUTER_TRACK[trackIdx];
    return [(cx + 0.5) * CELL, (cy + 0.5) * CELL];
  }
  if (progress >= 50 && progress <= 55) {
    const [cx, cy] = HOME_STRETCHES[colorIndex][progress - 50];
    return [(cx + 0.5) * CELL, (cy + 0.5) * CELL];
  }
  // Goal (56) — place nicely in each color's corner of the center cell
  const centerX = 7.5 * CELL;
  const centerY = 7.5 * CELL;
  const goalOffsets: Record<LudoColorIndex, [number, number]> = {
    0: [-10, 0],
    1: [0, -10],
    2: [10, 0],
    3: [0, 10],
  };
  const [dx, dy] = goalOffsets[colorIndex];
  return [centerX + dx, centerY + dy];
}

const DiceFace: React.FC<{ value: number; rolling: boolean }> = ({ value, rolling }) => {
  const pipsMap: Record<number, Array<[number, number]>> = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
  };
  const pips = pipsMap[value] ?? pipsMap[1];

  return (
    <svg
      viewBox="0 0 100 100"
      className={`w-12 h-12 shrink-0 drop-shadow-md transition-transform duration-150 ${
        rolling ? 'scale-110 rotate-12' : 'scale-100 rotate-0'
      }`}
    >
      <rect x="6" y="6" width="88" height="88" rx="20" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="4" />
      {pips.map(([cx, cy], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r={value === 1 ? 12 : 8.5}
          fill={value === 1 || value === 4 ? '#ef4444' : '#0f172a'}
        />
      ))}
    </svg>
  );
};

const LudoGame: React.FC<MultiplayerGameProps> = ({ room, me, isSpectator, sendAction, soundEnabled }) => {
  const state = room.gameState as LudoGameState | null;
  const [busy, setBusy] = useState(false);
  const [animDice, setAnimDice] = useState<number>(1);
  const [isRollingAnim, setIsRollingAnim] = useState(false);
  const lastRollSeqRef = useRef<number>(0);
  const lastEventRef = useRef<string>('');

  // Dice roll animation + sound feedback
  useEffect(() => {
    if (!state) return;
    if (state.rollSeq > lastRollSeqRef.current) {
      lastRollSeqRef.current = state.rollSeq;
      playSound('bounce', soundEnabled);
      setIsRollingAnim(true);
      let ticks = 0;
      const timer = window.setInterval(() => {
        ticks += 1;
        if (ticks >= 6) {
          window.clearInterval(timer);
          setAnimDice(state.dice ?? 1);
          setIsRollingAnim(false);
        } else {
          setAnimDice(1 + Math.floor(Math.random() * 6));
        }
      }, 45);
      return () => window.clearInterval(timer);
    }
    if (state.dice !== null) {
      setAnimDice(state.dice);
    }
  }, [state?.rollSeq, state?.dice, soundEnabled]);

  // Move / capture / victory sound feedback
  useEffect(() => {
    if (!state) return;
    if (state.lastEvent && state.lastEvent !== lastEventRef.current) {
      lastEventRef.current = state.lastEvent;
      if (state.winnerId) {
        playSound(state.winnerId === me.id ? 'win' : 'lose', soundEnabled);
      } else if (state.lastMove?.captured?.length) {
        playSound('pop', soundEnabled);
      } else if (state.lastMove?.shortcut || state.lastMove?.jumped) {
        playSound('pop', soundEnabled);
      } else if (state.lastMove) {
        playSound('move', soundEnabled);
      }
    }
  }, [state?.lastEvent, state?.winnerId, state?.lastMove, me.id, soundEnabled]);

  const currentPlayer = state ? state.players[state.currentTurnIndex] : null;
  const isMyTurn = !isSpectator && !!currentPlayer && currentPlayer.playerId === me.id && !state?.winnerId;
  const myPlayer = state?.players.find((p) => p.playerId === me.id) ?? null;

  // Group planes by approximate coordinate to offset overlapping tokens cleanly
  const renderedPlanes = useMemo(() => {
    if (!state) return [];
    interface TokenItem {
      key: string;
      playerId: string;
      colorIndex: LudoColorIndex;
      planeIndex: number;
      progress: number;
      baseX: number;
      baseY: number;
      movable: boolean;
      isLastMoved: boolean;
    }

    const items: TokenItem[] = [];
    for (const p of state.players) {
      for (let i = 0; i < p.planes.length; i++) {
        const progress = p.planes[i];
        const [baseX, baseY] = getPlaneSvgCenter(p.colorIndex, i, progress);
        const movable =
          isMyTurn &&
          state.phase === 'move' &&
          p.playerId === me.id &&
          state.movablePlanes.includes(i);
        const isLastMoved =
          state.lastMove?.playerId === p.playerId && state.lastMove.planeIndex === i;

        items.push({
          key: `${p.playerId}-${i}`,
          playerId: p.playerId,
          colorIndex: p.colorIndex,
          planeIndex: i,
          progress,
          baseX,
          baseY,
          movable,
          isLastMoved,
        });
      }
    }

    // Group tokens sharing the exact same cell center (excluding hangars which already have distinct pads)
    const buckets = new Map<string, TokenItem[]>();
    for (const item of items) {
      const bucketKey = item.progress === -1 ? item.key : `${Math.round(item.baseX)},${Math.round(item.baseY)}`;
      const list = buckets.get(bucketKey) ?? [];
      list.push(item);
      buckets.set(bucketKey, list);
    }

    const clusterOffsets: Array<[number, number]> = [
      [-8, -7],
      [8, -7],
      [-8, 7],
      [8, 7],
    ];

    const positioned = items.map((item) => {
      const bucketKey = item.progress === -1 ? item.key : `${Math.round(item.baseX)},${Math.round(item.baseY)}`;
      const group = buckets.get(bucketKey) ?? [item];
      let x = item.baseX;
      let y = item.baseY;
      let scale = 1;
      if (group.length > 1) {
        const idx = group.indexOf(item);
        const [ox, oy] = clusterOffsets[idx % clusterOffsets.length];
        x += ox;
        y += oy;
        scale = 0.84;
      }
      return { ...item, x, y, scale };
    });

    // Draw movable planes on top so they are always easiest to tap
    positioned.sort((a, b) => Number(a.movable) - Number(b.movable));
    return positioned;
  }, [state, isMyTurn, me.id]);

  if (!state) {
    return <div className="p-6 text-center text-sm text-slate-400">正在初始化飞行棋棋盘...</div>;
  }

  const handleRoll = async () => {
    if (!isMyTurn || state.phase !== 'roll' || busy) return;
    setBusy(true);
    playSound('tap', soundEnabled);
    try {
      await sendAction({ type: 'roll' });
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (planeIndex: number) => {
    if (!isMyTurn || state.phase !== 'move' || busy) return;
    if (!state.movablePlanes.includes(planeIndex)) return;
    setBusy(true);
    playSound('tap', soundEnabled);
    try {
      await sendAction({ type: 'move', planeIndex });
    } finally {
      setBusy(false);
    }
  };

  const activeTheme = currentPlayer ? COLOR_THEMES[currentPlayer.colorIndex] : COLOR_THEMES[0];

  return (
    <div className="flex flex-col gap-2.5 px-2.5 pb-4 pt-1 max-w-lg mx-auto w-full select-none">
      {/* Player Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {state.players.map((p, idx) => {
          const theme = COLOR_THEMES[p.colorIndex];
          const isActive = idx === state.currentTurnIndex && !state.winnerId;
          const finishedCount = p.planes.filter((prog) => prog === 56).length;
          const preset = getAvatarPreset(p.avatar);
          return (
            <div
              key={p.playerId}
              className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 border transition-all ${
                isActive
                  ? 'bg-slate-800/95 border-amber-400/80 ring-1 ring-amber-400/40 shadow-md'
                  : 'bg-slate-900/80 border-slate-800/90 opacity-85'
              }`}
            >
              <div className="relative shrink-0">
                <div className={`w-7 h-7 rounded-full bg-gradient-to-br ${preset.bg} flex items-center justify-center text-sm`}>
                  {preset.emoji}
                </div>
                <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-900 ${theme.dotClass}`} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-semibold text-white truncate">
                    {p.nickname}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>{theme.name}</span>
                  <span className="font-mono text-emerald-300 font-semibold">
                    ✈ {finishedCount}/{state.planesPerPlayer}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Event Banner */}
      <div className="rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-100 font-medium leading-snug">{state.lastEvent}</span>
        {state.consecutiveSixes > 0 && !state.winnerId && (
          <span className="shrink-0 rounded-full bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-bold text-amber-300">
            连6 ×{state.consecutiveSixes}
          </span>
        )}
      </div>

      {/* Classic 15x15 Aeroplane Chess SVG Board */}
      <div className="w-full aspect-square rounded-2xl bg-slate-950 border border-slate-800 p-1.5 shadow-2xl overflow-hidden">
        <svg viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} className="w-full h-full block">
          {/* Board Background */}
          <rect x="0" y="0" width={BOARD_SIZE} height={BOARD_SIZE} rx="14" fill="#0f172a" />

          {/* 4 Corner Hangars */}
          {([0, 1, 2, 3] as LudoColorIndex[]).map((cIdx) => {
            const [ox, oy] = HANGAR_ORIGINS[cIdx];
            const theme = COLOR_THEMES[cIdx];
            const owner = state.players.find((p) => p.colorIndex === cIdx);
            const activeHangar = currentPlayer?.colorIndex === cIdx && !state.winnerId;

            return (
              <g key={`hangar-${cIdx}`}>
                <rect
                  x={ox * CELL + 4}
                  y={oy * CELL + 4}
                  width={5 * CELL - 8}
                  height={5 * CELL - 8}
                  rx="18"
                  fill={theme.hangarBg}
                  fillOpacity={owner ? 0.92 : 0.35}
                  stroke={activeHangar ? '#fbbf24' : theme.tileStroke}
                  strokeWidth={activeHangar ? 3.5 : 1.8}
                  strokeOpacity={owner ? 0.95 : 0.3}
                />
                {/* Inner runway box */}
                <rect
                  x={ox * CELL + 18}
                  y={oy * CELL + 18}
                  width={5 * CELL - 36}
                  height={5 * CELL - 36}
                  rx="12"
                  fill="#0f172a"
                  fillOpacity="0.48"
                />
                {/* Hangar color label */}
                <text
                  x={(ox + 2.5) * CELL}
                  y={(oy + 2.58) * CELL}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="700"
                  fill={theme.tileStroke}
                  fillOpacity={owner ? 0.75 : 0.3}
                >
                  {theme.name}基地
                </text>
                {/* 4 Plane Landing Pads */}
                {HANGAR_PADS.slice(0, state.planesPerPlayer).map(([px, py], padIdx) => (
                  <circle
                    key={padIdx}
                    cx={(ox + px) * CELL}
                    cy={(oy + py) * CELL}
                    r="16"
                    fill="#1e293b"
                    stroke={theme.tileStroke}
                    strokeWidth="2"
                    strokeOpacity={owner ? 0.75 : 0.25}
                  />
                ))}
              </g>
            );
          })}

          {/* Outer Track (52 color-coded cells) */}
          {OUTER_TRACK.map(([col, row], idx) => {
            const tileColor = getTileColor(idx);
            const theme = COLOR_THEMES[tileColor];
            const isShortcutOrigin = idx === 17 || idx === 30 || idx === 43 || idx === 4;
            const isStartCell = idx === 0 || idx === 13 || idx === 26 || idx === 39;

            return (
              <g key={`track-${idx}`}>
                <rect
                  x={col * CELL + 2.5}
                  y={row * CELL + 2.5}
                  width={CELL - 5}
                  height={CELL - 5}
                  rx="7"
                  fill={theme.tileBg}
                  fillOpacity="0.88"
                  stroke="#0f172a"
                  strokeWidth="1.5"
                />
                {isShortcutOrigin && (
                  <circle
                    cx={(col + 0.5) * CELL}
                    cy={(row + 0.5) * CELL}
                    r="6"
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="2"
                    strokeDasharray="3 2"
                    opacity="0.9"
                  />
                )}
                {isStartCell && (
                  <text
                    x={(col + 0.5) * CELL}
                    y={(row + 0.62) * CELL}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="800"
                    fill="#ffffff"
                    opacity="0.95"
                  >
                    起
                  </text>
                )}
              </g>
            );
          })}

          {/* Start pad indicator tags */}
          {([0, 1, 2, 3] as LudoColorIndex[]).map((cIdx) => {
            const [col, row] = START_CELLS[cIdx];
            const theme = COLOR_THEMES[cIdx];
            return (
              <rect
                key={`start-ring-${cIdx}`}
                x={col * CELL + 2.5}
                y={row * CELL + 2.5}
                width={CELL - 5}
                height={CELL - 5}
                rx="7"
                fill="none"
                stroke={theme.tileStroke}
                strokeWidth="2.5"
              />
            );
          })}

          {/* 4 Home Stretches (6 cells each) */}
          {([0, 1, 2, 3] as LudoColorIndex[]).map((cIdx) => {
            const theme = COLOR_THEMES[cIdx];
            return HOME_STRETCHES[cIdx].map(([col, row], stepIdx) => (
              <g key={`home-${cIdx}-${stepIdx}`}>
                <rect
                  x={col * CELL + 3}
                  y={row * CELL + 3}
                  width={CELL - 6}
                  height={CELL - 6}
                  rx="7"
                  fill={theme.homeBg}
                  fillOpacity="0.95"
                  stroke={theme.tileStroke}
                  strokeWidth="1.4"
                />
                <circle
                  cx={(col + 0.5) * CELL}
                  cy={(row + 0.5) * CELL}
                  r="4"
                  fill="#ffffff"
                  fillOpacity="0.45"
                />
              </g>
            ));
          })}

          {/* Dashed Shortcut Flight Lines (step 17 -> 29) */}
          {SHORTCUT_LANES.map(({ color, from, to }) => {
            const theme = COLOR_THEMES[color];
            const x1 = (from[0] + 0.5) * CELL;
            const y1 = (from[1] + 0.5) * CELL;
            const x2 = (to[0] + 0.5) * CELL;
            const y2 = (to[1] + 0.5) * CELL;
            return (
              <line
                key={`shortcut-${color}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={theme.shortcutStroke}
                strokeWidth="3.5"
                strokeDasharray="6 5"
                strokeLinecap="round"
                opacity="0.85"
              />
            );
          })}

          {/* Center Goal Cross (7,7) */}
          <g>
            {/* Red left triangle */}
            <polygon
              points={`${7 * CELL},${7 * CELL} ${7 * CELL},${8 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={COLOR_THEMES[0].tileBg}
            />
            {/* Yellow top triangle */}
            <polygon
              points={`${7 * CELL},${7 * CELL} ${8 * CELL},${7 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={COLOR_THEMES[1].tileBg}
            />
            {/* Blue right triangle */}
            <polygon
              points={`${8 * CELL},${7 * CELL} ${8 * CELL},${8 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={COLOR_THEMES[2].tileBg}
            />
            {/* Green bottom triangle */}
            <polygon
              points={`${7 * CELL},${8 * CELL} ${8 * CELL},${8 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
              fill={COLOR_THEMES[3].tileBg}
            />
            <rect
              x={7 * CELL + 1}
              y={7 * CELL + 1}
              width={CELL - 2}
              height={CELL - 2}
              rx="6"
              fill="none"
              stroke="#fbbf24"
              strokeWidth="2.5"
            />
            <circle cx={7.5 * CELL} cy={7.5 * CELL} r="7" fill="#0f172a" stroke="#fbbf24" strokeWidth="1.5" />
            <text
              x={7.5 * CELL}
              y={7.5 * CELL + 3.5}
              textAnchor="middle"
              fontSize="9"
              fontWeight="800"
              fill="#fde047"
            >
              ★
            </text>
          </g>

          {/* Airplane Tokens */}
          {renderedPlanes.map((token) => {
            const theme = COLOR_THEMES[token.colorIndex];
            const radius = token.movable ? 16 : 13.5;

            return (
              <g
                key={token.key}
                transform={`translate(${token.x}, ${token.y}) scale(${token.scale})`}
                onClick={() => token.movable && handleMove(token.planeIndex)}
                style={{
                  cursor: token.movable ? 'pointer' : 'default',
                  transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {/* Pulsing ring for movable planes */}
                {token.movable && (
                  <>
                    <circle
                      r={radius + 6}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="3"
                      opacity="0.9"
                    >
                      <animate
                        attributeName="r"
                        values={`${radius + 2};${radius + 9};${radius + 2}`}
                        dur="1.1s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.95;0.2;0.95"
                        dur="1.1s"
                        repeatCount="indefinite"
                      />
                    </circle>
                    {/* Generous invisible hit area for mobile touch */}
                    <circle r={24} fill="transparent" />
                  </>
                )}

                {/* Highlight ring on last moved token */}
                {token.isLastMoved && !token.movable && (
                  <circle r={radius + 3.5} fill="none" stroke="#ffffff" strokeWidth="2" opacity="0.75" />
                )}

                {/* Token Disc */}
                <circle
                  r={radius}
                  fill={theme.tokenFill}
                  stroke={token.movable ? '#fef08a' : '#ffffff'}
                  strokeWidth={token.movable ? 2.8 : 2}
                />
                {/* Crisp Airplane Glyph */}
                <path
                  d="M0,-8 L2.5,-2 L8,1 L8,3 L2.5,1.5 L2,6 L4.5,7.5 L4.5,9 L0,8 L-4.5,9 L-4.5,7.5 L-2,6 L-2.5,1.5 L-8,3 L-8,1 L-2.5,-2 Z"
                  fill="#0f172a"
                  fillOpacity="0.88"
                  transform="scale(0.9)"
                />
                {/* Plane index mini badge */}
                <circle cx="9.5" cy="-9.5" r="6" fill="#0f172a" stroke="#ffffff" strokeWidth="1" />
                <text
                  x="9.5"
                  y="-6.5"
                  textAnchor="middle"
                  fontSize="8.5"
                  fontWeight="800"
                  fill="#ffffff"
                >
                  {token.planeIndex + 1}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Bottom Controls: Dice + Quick Plane Selection */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          {/* Dice Display */}
          <div className="flex items-center gap-3">
            <DiceFace value={animDice} rolling={isRollingAnim} />
            <div>
              <div className="text-xs text-slate-400">
                {state.winnerId
                  ? '本局已结束'
                  : currentPlayer
                  ? `当前回合：${activeTheme.name}（${currentPlayer.nickname}）`
                  : '等待中'}
              </div>
              <div className="text-sm font-bold text-white mt-0.5">
                {state.dice ? `骰子点数：${state.dice} 点` : '点击右侧按钮掷骰子'}
              </div>
            </div>
          </div>

          {/* Tactile Roll CTA */}
          {!isSpectator && !state.winnerId && (
            <button
              type="button"
              disabled={!isMyTurn || state.phase !== 'roll' || busy}
              onClick={handleRoll}
              className={`shrink-0 rounded-2xl px-5 py-3 text-sm font-extrabold text-white shadow-lg transition-all active:scale-95 ${
                isMyTurn && state.phase === 'roll'
                  ? `bg-gradient-to-br ${myPlayer ? COLOR_THEMES[myPlayer.colorIndex].btnClass : 'from-indigo-500 to-purple-600'} animate-pulse`
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed shadow-none'
              }`}
            >
              {isMyTurn && state.phase === 'roll'
                ? '🎲 掷骰子'
                : isMyTurn && state.phase === 'move'
                ? '选飞机 ✈️'
                : '等待对方'}
            </button>
          )}
        </div>

        {/* Quick Plane Tap Bar when it's your turn to move */}
        {isMyTurn && state.phase === 'move' && myPlayer && state.movablePlanes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/80">
            <span className="text-[11px] text-amber-300 font-semibold">点击棋盘飞机或快捷选择：</span>
            {state.movablePlanes.map((pIdx) => {
              const prog = myPlayer.planes[pIdx];
              const label =
                prog === -1
                  ? `${pIdx + 1}号机（起飞）`
                  : prog >= 50
                  ? `${pIdx + 1}号机（冲刺 ${prog - 49}/6）`
                  : `${pIdx + 1}号机（航线 ${prog + 1}步）`;
              return (
                <button
                  key={pIdx}
                  type="button"
                  disabled={busy}
                  onClick={() => handleMove(pIdx)}
                  className="rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 px-3 py-1.5 text-xs font-bold text-amber-200 active:scale-95 transition-transform"
                >
                  ✈️ {label}
                </button>
              );
            })}
          </div>
        )}

        {/* Rule Hint Footer */}
        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
          <span>起飞条件：{state.takeoffMode === '5or6' ? '掷出 5 或 6' : '仅掷出 6'}</span>
          <span>同色 +4 跳 · 虚线直飞 · 撞单机回巢</span>
        </div>
      </div>
    </div>
  );
};

export default LudoGame;
