import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import {
  CheckCircle2,
  Clock,
  Eraser,
  Paintbrush,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  Undo2,
} from 'lucide-react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface DrawPoint {
  x: number;
  y: number;
}

interface DrawStroke {
  id: number;
  color: string;
  width: number;
  points: DrawPoint[];
}

interface WordChoice {
  word: string;
  category: string;
}

interface CorrectGuessRecord {
  playerId: string;
  nickname: string;
  points: number;
  rank: number;
  at: number;
}

interface DrawFeedItem {
  id: number;
  type: 'guess' | 'correct' | 'system';
  playerId?: string;
  nickname?: string;
  text: string;
  close?: boolean;
  createdAt: number;
}

interface DrawGuessViewState {
  phase: 'choosing' | 'drawing' | 'round_reveal' | 'finished';
  round: number;
  totalRounds: number;
  turnIndex: number;
  totalTurns: number;
  drawerId: string;
  drawSeconds: number;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  serverNow: number;
  word: string | null;
  category: string | null;
  wordChoices: WordChoice[] | null;
  wordLength: number;
  hintLevel: 0 | 1 | 2;
  hint: string;
  strokes: DrawStroke[];
  scores: Record<string, number>;
  turnScores: Record<string, number>;
  guessedIds: string[];
  guessedList: CorrectGuessRecord[];
  feed: DrawFeedItem[];
  finished: boolean;
}

const PALETTE = [
  { hex: '#111827', label: '墨黑' },
  { hex: '#ef4444', label: '红' },
  { hex: '#f97316', label: '橙' },
  { hex: '#eab308', label: '黄' },
  { hex: '#22c55e', label: '绿' },
  { hex: '#3b82f6', label: '蓝' },
  { hex: '#a855f7', label: '紫' },
  { hex: '#ec4899', label: '粉' },
] as const;

const BRUSH_SIZES = [
  { label: '细', value: 4, dot: 'w-2 h-2' },
  { label: '中', value: 9, dot: 'w-3.5 h-3.5' },
  { label: '粗', value: 18, dot: 'w-5 h-5' },
] as const;

function drawStrokeOnCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: DrawStroke,
  widthPx: number,
  heightPx: number
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;

  const scale = widthPx / 400;
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(1.5, stroke.width * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x * widthPx, pts[0].y * heightPx, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x * widthPx, pts[0].y * heightPx);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = ((pts[i].x + pts[i + 1].x) / 2) * widthPx;
    const midY = ((pts[i].y + pts[i + 1].y) / 2) * heightPx;
    ctx.quadraticCurveTo(pts[i].x * widthPx, pts[i].y * heightPx, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x * widthPx, last.y * heightPx);
  ctx.stroke();
  ctx.restore();
}

const DrawGuessGame: React.FC<MultiplayerGameProps> = ({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}) => {
  const state = room.gameState as DrawGuessViewState | null;
  const isDrawer = !isSpectator && state?.drawerId === me.id;
  const alreadyGuessed = Boolean(state?.guessedIds.includes(me.id));

  // Clock skew compensation for smooth accurate timer
  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (state?.serverNow) {
      clockOffsetRef.current = state.serverNow - Date.now();
    }
  }, [state?.serverNow]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetRef.current);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  // Sound feedback triggers
  const prevGuessedCountRef = useRef(0);
  const prevPhaseRef = useRef<string | null>(null);
  const prevHintLevelRef = useRef<number>(0);

  useEffect(() => {
    if (!state) return;
    if (state.guessedIds.length > prevGuessedCountRef.current) {
      playSound('pop', soundEnabled);
    }
    prevGuessedCountRef.current = state.guessedIds.length;

    if (prevPhaseRef.current && prevPhaseRef.current !== state.phase) {
      if (state.phase === 'finished') {
        playSound('win', soundEnabled);
      } else if (state.phase === 'round_reveal' || state.phase === 'drawing') {
        playSound('alert', soundEnabled);
      }
    }
    prevPhaseRef.current = state.phase;

    if (state.hintLevel > prevHintLevelRef.current && state.phase === 'drawing') {
      playSound('alert', soundEnabled);
    }
    prevHintLevelRef.current = state.hintLevel;
  }, [state, soundEnabled]);

  // Drawing tool state
  const [color, setColor] = useState<string>(PALETTE[0].hex);
  const [brushWidth, setBrushWidth] = useState<number>(BRUSH_SIZES[1].value);
  const [isEraser, setIsEraser] = useState(false);

  // Local active stroke & canvas refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const activeStrokeRef = useRef<DrawStroke | null>(null);
  const localStrokeSeqRef = useRef(1);
  const lastSyncAtRef = useRef(0);
  const [canvasTick, setCanvasTick] = useState(0);

  // Guess input state
  const [guessText, setGuessText] = useState('');
  const [guessError, setGuessError] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  // Reset active stroke when turn changes
  useEffect(() => {
    activeStrokeRef.current = null;
    setGuessText('');
    setGuessError(null);
  }, [state?.turnIndex, state?.phase]);

  // Auto-scroll guess feed
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [state?.feed.length]);

  // Render strokes onto canvas
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !state) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle paper dot grid for nice drawing feel
    ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
    const step = 24;
    for (let x = step; x < cssW; x += step) {
      for (let y = step; y < cssH; y += step) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    const active = activeStrokeRef.current;
    for (const s of state.strokes) {
      if (active && s.id === active.id) continue;
      drawStrokeOnCanvas(ctx, s, cssW, cssH);
    }
    if (active) {
      drawStrokeOnCanvas(ctx, active, cssW, cssH);
    }
  }, [state]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, canvasTick, state?.strokes]);

  useEffect(() => {
    const box = canvasBoxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setCanvasTick((t) => t + 1);
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): DrawPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return {
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!state || !isDrawer || state.phase !== 'drawing') return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    const strokeId = (state.turnIndex + 1) * 10_000 + localStrokeSeqRef.current++;
    const stroke: DrawStroke = {
      id: strokeId,
      color: isEraser ? '#ffffff' : color,
      width: isEraser ? Math.max(20, brushWidth * 1.8) : brushWidth,
      points: [pt],
    };
    activeStrokeRef.current = stroke;
    lastSyncAtRef.current = Date.now();
    renderCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active || !state || !isDrawer || state.phase !== 'drawing') return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    const last = active.points[active.points.length - 1];
    const dx = pt.x - last.x;
    const dy = pt.y - last.y;
    if (dx * dx + dy * dy < 0.000018) return; // filter micro jitter

    active.points.push(pt);
    renderCanvas();

    const now = Date.now();
    if (now - lastSyncAtRef.current >= 90) {
      lastSyncAtRef.current = now;
      void sendAction({
        type: 'stroke',
        stroke: {
          id: active.id,
          color: active.color,
          width: active.width,
          points: [...active.points],
        },
      });
    }
  };

  const finishStroke = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    const payload = {
      id: active.id,
      color: active.color,
      width: active.width,
      points: [...active.points],
    };
    activeStrokeRef.current = null;
    void sendAction({ type: 'stroke', stroke: payload });
    renderCanvas();
  };

  const handleChooseWord = async (index: number) => {
    playSound('tap', soundEnabled);
    await sendAction({ type: 'choose_word', index });
  };

  const handleUndo = async () => {
    playSound('tap', soundEnabled);
    await sendAction({ type: 'undo' });
  };

  const handleClear = async () => {
    playSound('tap', soundEnabled);
    await sendAction({ type: 'clear' });
  };

  const handleGuessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = guessText.trim();
    if (!text) return;
    setGuessText('');
    setGuessError(null);
    playSound('tap', soundEnabled);
    const res = await sendAction({ type: 'guess', text });
    if (!res.ok && res.error) {
      setGuessError(res.error);
    }
  };

  const rankedPlayers = useMemo(() => {
    if (!state) return [];
    return [...room.players]
      .map((p) => ({
        ...p,
        score: state.scores[p.playerId] ?? 0,
        turnGain: state.turnScores[p.playerId] ?? 0,
      }))
      .sort((a, b) => b.score - a.score || a.seatIndex - b.seatIndex);
  }, [room.players, state]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在准备画板与词库...
      </div>
    );
  }

  const drawer = room.players.find((p) => p.playerId === state.drawerId);
  const remainingMs = Math.max(0, state.phaseEndsAt - nowMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const progressPct =
    state.phaseDurationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / state.phaseDurationMs) * 100))
      : 0;

  // Finished Podium Screen
  if (state.phase === 'finished' || room.status === 'finished') {
    return (
      <div className="flex-1 flex flex-col gap-3 p-3 max-w-2xl w-full mx-auto">
        <div className="rounded-3xl bg-gradient-to-br from-fuchsia-600/25 via-purple-600/20 to-slate-900 border border-fuchsia-500/35 p-5 text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-fuchsia-500/20 border border-fuchsia-400/30 px-3 py-1 text-xs font-semibold text-fuchsia-200">
            <Trophy className="w-3.5 h-3.5 text-amber-300" />
            你画我猜 · 最终排行榜
          </div>
          <h2 className="text-xl font-black text-white">
            {rankedPlayers[0]?.nickname ?? '灵魂画手'} 登顶画神榜！
          </h2>
          {state.word && (
            <p className="text-xs text-slate-300">
              最后一题答案：<span className="font-bold text-amber-300">{state.word}</span>
            </p>
          )}
        </div>

        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-3 space-y-2">
          {rankedPlayers.map((p, idx) => {
            const avatar = getAvatarPreset(p.avatar);
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
            return (
              <div
                key={p.playerId}
                className={`flex items-center justify-between gap-3 rounded-2xl p-3 border ${
                  idx === 0
                    ? 'bg-amber-500/15 border-amber-400/40'
                    : 'bg-slate-800/60 border-slate-700/60'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 text-center font-black text-base">{medal}</span>
                  <div
                    className={`w-9 h-9 rounded-2xl bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-lg shrink-0`}
                  >
                    {avatar.emoji}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-white truncate">
                      {p.nickname}
                      {p.playerId === me.id && (
                        <span className="ml-1.5 text-[10px] text-indigo-300 font-semibold">(我)</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-black text-amber-300">{p.score}</div>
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
    <div className="flex-1 flex flex-col gap-2.5 p-2.5 max-w-2xl w-full mx-auto">
      {/* Top Status & Hint Bar */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/30 px-2 py-0.5 text-[11px] font-bold text-fuchsia-200 shrink-0">
              第 {state.round}/{state.totalRounds} 轮
            </span>
            <span className="text-xs text-slate-400 truncate">
              {isDrawer ? (
                <span className="text-emerald-300 font-semibold">🎨 轮到你画</span>
              ) : (
                <>
                  画家：<span className="text-white font-semibold">{drawer?.nickname ?? '...'}</span>
                </>
              )}
            </span>
          </div>

          <div
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-mono font-bold shrink-0 ${
              remainingSec <= 10 && state.phase === 'drawing'
                ? 'bg-rose-500/25 text-rose-300 animate-pulse'
                : 'bg-slate-800 text-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {remainingSec}s
          </div>
        </div>

        {/* Word / Hint Pill */}
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
          {state.phase === 'choosing' ? (
            <div className="flex items-center gap-2 text-xs text-amber-200 font-semibold">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              {isDrawer ? '请从下方 3 个词中挑选题目开始作画！' : `等待 ${drawer?.nickname ?? '画家'} 选题中...`}
            </div>
          ) : isDrawer && state.word ? (
            <div className="flex items-center justify-between w-full gap-2">
              <span className="text-xs text-slate-400">你要画的词：</span>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-black tracking-wide text-amber-300">{state.word}</span>
                {state.category && (
                  <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                    {state.category}
                  </span>
                )}
              </div>
            </div>
          ) : state.phase === 'round_reveal' && state.word ? (
            <div className="flex items-center justify-between w-full gap-2">
              <span className="text-xs text-emerald-300 font-semibold">本轮揭晓</span>
              <span className="text-base font-black text-amber-300">
                {state.word} {state.category ? `· ${state.category}` : ''}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between w-full gap-2">
              <span className="text-xs text-slate-400">线索提示</span>
              <span className="text-sm font-bold text-cyan-300 tracking-wide">{state.hint}</span>
            </div>
          )}
        </div>

        {/* Countdown Progress Bar */}
        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-100 ${
              state.phase === 'choosing'
                ? 'bg-amber-400'
                : state.phase === 'round_reveal'
                  ? 'bg-emerald-400'
                  : progressPct <= 25
                    ? 'bg-rose-500'
                    : progressPct <= 50
                      ? 'bg-amber-400'
                      : 'bg-gradient-to-r from-fuchsia-500 to-indigo-400'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Compact Always-Visible Scoreboard Strip */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {rankedPlayers.map((p) => {
          const avatar = getAvatarPreset(p.avatar);
          const drawingNow = p.playerId === state.drawerId;
          const guessed = state.guessedIds.includes(p.playerId);
          return (
            <div
              key={p.playerId}
              className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 border shrink-0 transition ${
                drawingNow
                  ? 'bg-fuchsia-500/20 border-fuchsia-400/50'
                  : guessed
                    ? 'bg-emerald-500/15 border-emerald-400/40'
                    : 'bg-slate-900/90 border-slate-800'
              }`}
            >
              <div
                className={`w-6 h-6 rounded-lg bg-gradient-to-br ${avatar.bg} flex items-center justify-center text-xs shrink-0`}
              >
                {avatar.emoji}
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1 text-[11px] font-semibold text-white max-w-[74px] truncate">
                  <span className="truncate">{p.nickname}</span>
                  {drawingNow && <Paintbrush className="w-3 h-3 text-fuchsia-300 shrink-0" />}
                  {guessed && <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />}
                </div>
                <div className="text-[10px] font-mono text-amber-300 font-bold">
                  {p.score} 分
                  {state.phase === 'round_reveal' && p.turnGain > 0 && (
                    <span className="text-emerald-300 ml-1">+{p.turnGain}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Canvas Stage */}
      <div
        ref={canvasBoxRef}
        className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden border-2 border-slate-700/90 bg-white shadow-xl shadow-black/40"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`w-full h-full block game-surface ${
            isDrawer && state.phase === 'drawing' ? 'cursor-crosshair' : 'cursor-default'
          }`}
        />

        {/* Choosing Word Overlay */}
        {state.phase === 'choosing' && (
          <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center">
            {isDrawer && state.wordChoices ? (
              <div className="w-full max-w-sm space-y-3">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-fuchsia-300">
                    请在 {remainingSec} 秒内选择题目
                  </div>
                  <div className="text-lg font-black text-white">你想画哪一个？</div>
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  {state.wordChoices.map((choice, idx) => (
                    <button
                      key={`${choice.word}-${idx}`}
                      onClick={() => handleChooseWord(idx)}
                      className="flex items-center justify-between rounded-2xl bg-slate-800/95 hover:bg-fuchsia-600/30 border border-slate-700 hover:border-fuchsia-400 px-4 py-3.5 text-left active:scale-[0.98] transition"
                    >
                      <span className="text-base font-black text-white">{choice.word}</span>
                      <span className="rounded-full bg-fuchsia-500/20 border border-fuchsia-400/30 px-2.5 py-0.5 text-xs font-semibold text-fuchsia-200">
                        {choice.category}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-fuchsia-500/20 border border-fuchsia-400/40 flex items-center justify-center text-2xl animate-bounce">
                  🎨
                </div>
                <div className="text-base font-bold text-white">
                  {drawer?.nickname ?? '画家'} 正在挑选题目...
                </div>
                <div className="text-xs text-slate-400">准备好看画抢答，越早猜中分越高！</div>
              </div>
            )}
          </div>
        )}

        {/* Round Reveal Overlay */}
        {state.phase === 'round_reveal' && (
          <div className="absolute inset-x-3 bottom-3 rounded-2xl bg-slate-950/92 backdrop-blur border border-amber-400/45 p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-amber-300 font-semibold">本轮正确答案</div>
                <div className="text-xl font-black text-white">
                  {state.word}
                  {state.category && (
                    <span className="ml-2 text-xs font-medium text-slate-300">({state.category})</span>
                  )}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-400">猜中人数</div>
                <div className="text-sm font-bold text-emerald-300">
                  {state.guessedList.length} / {Math.max(1, room.players.length - 1)}
                </div>
              </div>
            </div>
            {state.guessedList.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {state.guessedList.map((g) => (
                  <span
                    key={g.playerId}
                    className="rounded-lg bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 text-[11px] text-emerald-200 font-semibold"
                  >
                    #{g.rank} {g.nickname} +{g.points}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Drawer Toolbar */}
      {isDrawer && state.phase === 'drawing' && (
        <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-2.5 space-y-2.5">
          {/* 8 Vibrant Colors */}
          <div className="flex items-center justify-between gap-1.5">
            {PALETTE.map((c) => {
              const selected = !isEraser && color === c.hex;
              return (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => {
                    setIsEraser(false);
                    setColor(c.hex);
                    playSound('tap', soundEnabled);
                  }}
                  title={c.label}
                  className={`w-8 h-8 rounded-full border-2 transition active:scale-90 ${
                    selected ? 'border-white scale-110 ring-2 ring-fuchsia-400/70' : 'border-slate-700'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              );
            })}
          </div>

          {/* Brush Sizes + Eraser + Undo + Clear */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {BRUSH_SIZES.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  onClick={() => {
                    setBrushWidth(b.value);
                    playSound('tap', soundEnabled);
                  }}
                  className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    brushWidth === b.value
                      ? 'bg-fuchsia-500/25 border-fuchsia-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  <span className={`rounded-full bg-current ${b.dot}`} />
                  <span>{b.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsEraser((v) => !v);
                  playSound('tap', soundEnabled);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border active:scale-95 ${
                  isEraser
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-slate-800 text-slate-200 border-slate-700'
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
                橡皮
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={state.strokes.length === 0}
                className="p-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 active:scale-95 disabled:opacity-40"
                title="撤销"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleClear}
                disabled={state.strokes.length === 0}
                className="p-2 rounded-xl bg-rose-500/20 border border-rose-500/35 text-rose-300 active:scale-95 disabled:opacity-40"
                title="清空画板"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Guess Feed + Input Box */}
      <div className="flex-1 min-h-[140px] flex flex-col rounded-2xl bg-slate-900/95 border border-slate-800 overflow-hidden">
        <div className="flex-1 max-h-40 overflow-y-auto p-2.5 space-y-1.5 text-xs">
          {state.feed.length === 0 ? (
            <div className="text-center text-slate-500 py-4">暂无猜词记录</div>
          ) : (
            state.feed.map((item) => (
              <div
                key={item.id}
                className={`rounded-xl px-2.5 py-1.5 leading-relaxed ${
                  item.type === 'correct'
                    ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 font-semibold'
                    : item.type === 'system'
                      ? 'bg-indigo-500/10 text-indigo-200/90'
                      : item.close
                        ? 'bg-amber-500/15 text-amber-200'
                        : 'bg-slate-800/70 text-slate-200'
                }`}
              >
                {item.nickname && (
                  <span className="font-bold text-white mr-1.5">{item.nickname}:</span>
                )}
                <span>{item.text}</span>
              </div>
            ))
          )}
          <div ref={feedEndRef} />
        </div>

        {/* Guesser Input */}
        {!isDrawer && !isSpectator && state.phase === 'drawing' && (
          <div className="border-t border-slate-800 p-2 bg-slate-950/60">
            {alreadyGuessed ? (
              <div className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 py-2 text-xs font-bold text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                太棒了！你已猜中答案，安静看大家脑洞大开吧
              </div>
            ) : (
              <form onSubmit={handleGuessSubmit} className="space-y-1">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={guessText}
                    onChange={(e) => setGuessText(e.target.value)}
                    placeholder={`输入你的猜测（${state.wordLength || '?'}个字）...`}
                    maxLength={40}
                    className="flex-1 rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400"
                  />
                  <button
                    type="submit"
                    disabled={!guessText.trim()}
                    className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-fuchsia-500 to-purple-600 px-4 py-2 text-sm font-bold text-white active:scale-95 disabled:opacity-40"
                  >
                    <Send className="w-4 h-4" />
                    猜词
                  </button>
                </div>
                {guessError && <div className="text-[11px] text-rose-400 px-1">{guessError}</div>}
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default DrawGuessGame;
