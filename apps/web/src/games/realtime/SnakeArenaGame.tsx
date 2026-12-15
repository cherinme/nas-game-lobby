import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface SnakeFoodView {
  id: number;
  x: number;
  y: number;
  value: number;
  radius: number;
  color: string;
  big?: boolean;
}

interface SnakeView {
  playerId: string;
  nickname: string;
  avatar: string;
  color: string;
  dir: number;
  length: number;
  score: number;
  kills: number;
  alive: boolean;
  respawnMs: number;
  invulnMs: number;
  boost: boolean;
  points: Array<[number, number]>;
}

interface KillFeedView {
  id: number;
  text: string;
  color: string;
}

interface SnakeArenaView {
  arenaSize: number;
  durationSec: number;
  timeLeftMs: number;
  foods: SnakeFoodView[];
  killFeed: KillFeedView[];
  snakes: SnakeView[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function SnakeArenaGame({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}: MultiplayerGameProps) {
  const state = room.gameState as SnakeArenaView | null;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const currStateRef = useRef<SnakeArenaView | null>(null);
  const prevStateRef = useRef<SnakeArenaView | null>(null);
  const snapTimeRef = useRef<number>(performance.now());
  const cameraRef = useRef<{ x: number; y: number; viewSpan: number }>({
    x: 400,
    y: 400,
    viewSpan: 520,
  });

  // Control refs
  const angleRef = useRef<number>(0);
  const boostRef = useRef<boolean>(false);
  const lastSendAtRef = useRef<number>(0);
  const sendActionRef = useRef(sendAction);
  sendActionRef.current = sendAction;

  // Virtual joystick UI state
  const joyPointerIdRef = useRef<number | null>(null);
  const joyCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const [boostingUi, setBoostingUi] = useState(false);

  // Sound delta tracking
  const prevScoreRef = useRef<number>(0);
  const prevAliveRef = useRef<boolean>(true);
  const prevStatusRef = useRef<string>(room.status);
  const lastWarnSecRef = useRef<number>(999);

  // Sync incoming snapshots
  useEffect(() => {
    if (!state) return;
    prevStateRef.current = currStateRef.current;
    currStateRef.current = state;
    snapTimeRef.current = performance.now();

    const mySnake = state.snakes.find((s) => s.playerId === me.id);
    if (mySnake) {
      if (mySnake.score < prevScoreRef.current) {
        // Rematch reset
        prevScoreRef.current = mySnake.score;
        lastWarnSecRef.current = 999;
      } else if (mySnake.score > prevScoreRef.current) {
        playSound('pop', soundEnabled);
        prevScoreRef.current = mySnake.score;
      }
      if (prevAliveRef.current && !mySnake.alive) {
        playSound('lose', soundEnabled);
      }
      prevAliveRef.current = mySnake.alive;
    }

    const secLeft = Math.ceil(state.timeLeftMs / 1000);
    if (secLeft > lastWarnSecRef.current + 5) {
      lastWarnSecRef.current = 999;
    }
    if (room.status === 'playing' && secLeft > 0 && secLeft <= 5 && secLeft < lastWarnSecRef.current) {
      lastWarnSecRef.current = secLeft;
      playSound('alert', soundEnabled);
    }
  }, [state, me.id, soundEnabled, room.status]);

  // Game finish sound
  useEffect(() => {
    if (prevStatusRef.current !== 'finished' && room.status === 'finished') {
      const won = room.winnerIds?.includes(me.id);
      playSound(won ? 'win' : 'lose', soundEnabled);
    }
    prevStatusRef.current = room.status;
  }, [room.status, room.winnerIds, me.id, soundEnabled]);

  const dispatchInput = (angle: number, boost: boolean, force = false) => {
    if (isSpectator || room.status !== 'playing') return;
    const now = performance.now();
    if (!force && now - lastSendAtRef.current < 48) return;
    lastSendAtRef.current = now;
    void sendActionRef.current({ type: 'input', angle, boost });
  };

  // Keyboard fallback (WASD / Arrows + Space/Shift for boost)
  useEffect(() => {
    if (isSpectator || room.status !== 'playing') return;
    const keys = new Set<string>();

    const applyKeys = (force = false) => {
      let kx = 0;
      let ky = 0;
      if (keys.has('ArrowUp') || keys.has('KeyW')) ky -= 1;
      if (keys.has('ArrowDown') || keys.has('KeyS')) ky += 1;
      if (keys.has('ArrowLeft') || keys.has('KeyA')) kx -= 1;
      if (keys.has('ArrowRight') || keys.has('KeyD')) kx += 1;
      const boost = keys.has('Space') || keys.has('ShiftLeft') || keys.has('ShiftRight');

      if (kx !== 0 || ky !== 0) {
        angleRef.current = Math.atan2(ky, kx);
      }
      if (boost !== boostRef.current) {
        boostRef.current = boost;
        setBoostingUi(boost);
        force = true;
      }
      if (kx !== 0 || ky !== 0 || force) {
        dispatchInput(angleRef.current, boostRef.current, force);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      keys.add(e.code);
      applyKeys(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
      applyKeys(true);
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isSpectator, room.status]);

  // 60fps Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth || 360;
    let height = container.clientHeight || 420;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(240, container.clientWidth);
      height = Math.max(280, container.clientHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const curr = currStateRef.current;
      if (!curr) return;
      const prev = prevStateRef.current;
      const alpha = clamp((now - snapTimeRef.current) / 50, 0, 1.15);
      const arena = curr.arenaSize;

      const prevSnakeMap = new Map<string, SnakeView>();
      if (prev) {
        for (const s of prev.snakes) prevSnakeMap.set(s.playerId, s);
      }

      // Compute interpolated points per snake
      const interpSnakes = curr.snakes.map((s) => {
        const ps = prevSnakeMap.get(s.playerId);
        const pts: Array<[number, number]> = s.points.map((pt, idx) => {
          if (ps && ps.alive && s.alive && ps.points[idx]) {
            const p0 = ps.points[idx];
            const distSq = (pt[0] - p0[0]) ** 2 + (pt[1] - p0[1]) ** 2;
            if (distSq < 90 * 90) {
              return [lerp(p0[0], pt[0], alpha), lerp(p0[1], pt[1], alpha)];
            }
          }
          return pt;
        });
        return { ...s, pts };
      });

      const mySnake = !isSpectator ? interpSnakes.find((s) => s.playerId === me.id) : undefined;
      const followMine = Boolean(mySnake && mySnake.alive && mySnake.pts.length > 0 && room.status === 'playing');

      const targetCamX = followMine && mySnake ? mySnake.pts[0][0] : arena / 2;
      const targetCamY = followMine && mySnake ? mySnake.pts[0][1] : arena / 2;
      const targetSpan = followMine ? 460 : arena + 56;

      cameraRef.current.x = lerp(cameraRef.current.x, targetCamX, 0.16);
      cameraRef.current.y = lerp(cameraRef.current.y, targetCamY, 0.16);
      cameraRef.current.viewSpan = lerp(cameraRef.current.viewSpan, targetSpan, 0.12);

      const minDim = Math.min(width, height);
      const scale = minDim / cameraRef.current.viewSpan;

      // Clear full background (outer hazard void)
      ctx.fillStyle = '#070a12';
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(scale, scale);
      ctx.translate(-cameraRef.current.x, -cameraRef.current.y);

      // Outer hazard glow outside arena
      ctx.fillStyle = '#180811';
      ctx.fillRect(-300, -300, arena + 600, arena + 600);

      // Arena playfield floor
      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, 0, arena, arena);

      // Cyber grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let g = 40; g < arena; g += 40) {
        ctx.moveTo(g, 0);
        ctx.lineTo(g, arena);
        ctx.moveTo(0, g);
        ctx.lineTo(arena, g);
      }
      ctx.stroke();

      // Glowing neon arena boundary
      ctx.save();
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 4;
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 16;
      ctx.strokeRect(2, 2, arena - 4, arena - 4);
      ctx.restore();

      // Draw glowing food orbs
      const pulse = 0.88 + 0.18 * Math.sin(now * 0.006);
      for (const food of curr.foods) {
        const r = food.radius * (food.big ? pulse * 1.06 : 1);
        ctx.save();
        ctx.beginPath();
        ctx.fillStyle = food.color;
        ctx.shadowColor = food.color;
        ctx.shadowBlur = food.big ? 16 : 9;
        ctx.arc(food.x, food.y, r, 0, Math.PI * 2);
        ctx.fill();

        // Bright core highlight
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.beginPath();
        ctx.arc(food.x - r * 0.25, food.y - r * 0.25, r * 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw snakes
      for (const snake of interpSnakes) {
        if (!snake.alive || snake.pts.length === 0) continue;
        const pts = snake.pts;
        const isInvuln = snake.invulnMs > 0;
        const blinkAlpha = isInvuln ? 0.55 + 0.35 * Math.sin(now * 0.025) : 1;

        ctx.save();
        ctx.globalAlpha = blinkAlpha;

        // Boost outer glow spine
        if (snake.boost && pts.length > 1) {
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i][0], pts[i][1]);
          }
          ctx.strokeStyle = snake.color;
          ctx.lineWidth = 24;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.globalAlpha = blinkAlpha * 0.24;
          ctx.stroke();
          ctx.globalAlpha = blinkAlpha;
        }

        // Draw body segments from tail to head
        for (let i = pts.length - 1; i >= 0; i--) {
          const [px, py] = pts[i];
          const t = i / Math.max(1, pts.length - 1);
          const radius = i === 0 ? 11.5 : lerp(9.5, 5.2, Math.pow(t, 1.5));

          ctx.beginPath();
          ctx.fillStyle = snake.color;
          ctx.arc(px, py, radius, 0, Math.PI * 2);
          ctx.fill();

          // Subtle glossy spine stripe
          if (i > 0 && i % 2 === 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.22)';
            ctx.beginPath();
            ctx.arc(px, py, radius * 0.52, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Draw head details (eyes + spawn shield ring)
        const [hx, hy] = pts[0];
        if (isInvuln) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(hx, hy, 17, 0, Math.PI * 2);
          ctx.stroke();
        }

        const dir = snake.dir;
        const perpX = -Math.sin(dir);
        const perpY = Math.cos(dir);
        const fwdX = Math.cos(dir);
        const fwdY = Math.sin(dir);

        for (const side of [-1, 1]) {
          const ex = hx + fwdX * 4.5 + perpX * side * 4.8;
          const ey = hy + fwdY * 4.5 + perpY * side * 4.8;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(ex + fwdX * 1.1, ey + fwdY * 1.1, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = 1;
        // Nickname tag above head
        ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
        const label = snake.nickname.slice(0, 8);
        const tw = ctx.measureText(label).width + 10;
        ctx.beginPath();
        ctx.roundRect(hx - tw / 2, hy - 29, tw, 16, 6);
        ctx.fill();
        ctx.fillStyle = snake.playerId === me.id ? '#fde047' : '#f8fafc';
        ctx.fillText(label, hx, hy - 17);

        ctx.restore();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [me.id, isSpectator, room.status]);

  // Joystick pointer handlers
  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSpectator || room.status !== 'playing') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPointerIdRef.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    joyCenterRef.current = { x: cx, y: cy };
    updateJoystick(e.clientX, e.clientY, true);
  };

  const updateJoystick = (clientX: number, clientY: number, force = false) => {
    const dx = clientX - joyCenterRef.current.x;
    const dy = clientY - joyCenterRef.current.y;
    const maxR = 38;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxR);
    const nx = dist > 0.01 ? (dx / dist) * clampedDist : 0;
    const ny = dist > 0.01 ? (dy / dist) * clampedDist : 0;
    setJoyKnob({ x: nx, y: ny, active: true });

    if (dist > 6) {
      const angle = Math.atan2(dy, dx);
      angleRef.current = angle;
      dispatchInput(angle, boostRef.current, force);
    }
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateJoystick(e.clientX, e.clientY, false);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    joyPointerIdRef.current = null;
    setJoyKnob({ x: 0, y: 0, active: false });
  };

  const handleBoostStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isSpectator || room.status !== 'playing') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    boostRef.current = true;
    setBoostingUi(true);
    dispatchInput(angleRef.current, true, true);
  };

  const handleBoostEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!boostRef.current) return;
    boostRef.current = false;
    setBoostingUi(false);
    dispatchInput(angleRef.current, false, true);
  };

  const leaderboard = useMemo(() => {
    if (!state) return [];
    return [...state.snakes].sort((a, b) => b.score - a.score || b.kills - a.kills);
  }, [state]);

  const mySnake = state?.snakes.find((s) => s.playerId === me.id);
  const lowTime = (state?.timeLeftMs ?? 99999) <= 10000;

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在进入贪吃蛇竞技场...
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col p-2.5 gap-2 select-none max-w-2xl w-full mx-auto">
      {/* Main Canvas Stage */}
      <div
        ref={containerRef}
        className="game-surface relative flex-1 min-h-[420px] max-h-[78dvh] w-full rounded-3xl overflow-hidden border border-slate-700/70 bg-slate-950 shadow-2xl"
      >
        <canvas ref={canvasRef} className="block w-full h-full" />

        {/* Top-left Mini Leaderboard */}
        <div className="pointer-events-none absolute top-2.5 left-2.5 w-36 sm:w-44 rounded-2xl bg-slate-950/75 backdrop-blur-md border border-white/10 px-2.5 py-2 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>实时积分榜</span>
            <span>🐍 {state.snakes.length}</span>
          </div>
          {leaderboard.slice(0, 5).map((s, idx) => (
            <div
              key={s.playerId}
              className={`flex items-center justify-between text-[11px] leading-tight ${
                s.playerId === me.id ? 'text-amber-300 font-bold' : 'text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 w-3">{idx + 1}</span>
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate">{s.nickname}</span>
              </div>
              <span className="tabular-nums font-semibold ml-1">{s.score}</span>
            </div>
          ))}
        </div>

        {/* Top-right Timer & Stats */}
        <div className="pointer-events-none absolute top-2.5 right-2.5 flex flex-col items-end gap-1.5">
          <div
            className={`rounded-2xl px-3 py-1.5 backdrop-blur-md border font-mono text-base font-black tabular-nums shadow-lg ${
              lowTime
                ? 'bg-rose-500/25 border-rose-400/60 text-rose-200 animate-pulse'
                : 'bg-slate-950/75 border-white/10 text-white'
            }`}
          >
            ⏱ {formatClock(state.timeLeftMs)}
          </div>
          {mySnake && (
            <div className="rounded-xl bg-slate-950/75 backdrop-blur-md border border-white/10 px-2.5 py-1 text-[11px] text-slate-200 flex items-center gap-2">
              <span>长度 <strong className="text-lime-400">{mySnake.length}</strong></span>
              <span className="text-slate-600">|</span>
              <span>击杀 <strong className="text-rose-400">{mySnake.kills}</strong></span>
            </div>
          )}
        </div>

        {/* Kill Feed */}
        {state.killFeed.length > 0 && (
          <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 w-64">
            {state.killFeed.slice(-2).map((k) => (
              <div
                key={k.id}
                className="rounded-full bg-slate-950/80 border border-white/10 px-3 py-0.5 text-[11px] font-medium text-slate-100 truncate max-w-full shadow"
              >
                <span style={{ color: k.color }}>●</span> {k.text}
              </div>
            ))}
          </div>
        )}

        {/* Respawn Overlay when dead */}
        {!isSpectator && room.status === 'playing' && mySnake && !mySnake.alive && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/35">
            <div className="rounded-3xl bg-slate-900/90 border border-rose-500/40 px-6 py-4 text-center shadow-2xl">
              <div className="text-xs font-semibold text-rose-400">已阵亡 · 全场俯瞰中</div>
              <div className="text-2xl font-black text-white mt-1 tabular-nums">
                {(mySnake.respawnMs / 1000).toFixed(1)}s 后复活
              </div>
              <div className="text-[11px] text-slate-400 mt-1">当前得分 {mySnake.score} 分保留！</div>
            </div>
          </div>
        )}

        {/* Mobile Virtual Controls (Bottom-Left Joystick + Bottom-Right Boost) */}
        {!isSpectator && room.status === 'playing' && (
          <>
            {/* Virtual Joystick */}
            <div
              onPointerDown={handleJoyDown}
              onPointerMove={handleJoyMove}
              onPointerUp={handleJoyUp}
              onPointerCancel={handleJoyUp}
              className="game-surface absolute bottom-4 left-4 w-32 h-32 rounded-full bg-slate-900/55 backdrop-blur-sm border-2 border-white/15 flex items-center justify-center shadow-xl active:border-lime-400/50"
            >
              <div className="w-16 h-16 rounded-full border border-dashed border-white/15 pointer-events-none" />
              <div
                className={`w-12 h-12 rounded-full pointer-events-none absolute shadow-lg transition-colors ${
                  joyKnob.active
                    ? 'bg-gradient-to-br from-lime-400 to-emerald-500 ring-4 ring-lime-400/30'
                    : 'bg-white/25 border border-white/30'
                }`}
                style={{
                  transform: `translate3d(${joyKnob.x}px, ${joyKnob.y}px, 0)`,
                }}
              />
              {!joyKnob.active && (
                <span className="pointer-events-none absolute bottom-1.5 text-[10px] font-semibold text-slate-400">
                  拖动转向
                </span>
              )}
            </div>

            {/* Big Boost Hold Button */}
            <button
              type="button"
              onPointerDown={handleBoostStart}
              onPointerUp={handleBoostEnd}
              onPointerCancel={handleBoostEnd}
              onLostPointerCapture={handleBoostEnd}
              disabled={!mySnake?.alive || (mySnake?.length ?? 0) <= 10}
              className={`game-surface absolute bottom-5 right-5 w-24 h-24 rounded-full font-black text-sm flex flex-col items-center justify-center gap-0.5 border-2 shadow-2xl transition-transform ${
                boostingUi
                  ? 'scale-95 bg-gradient-to-br from-amber-400 to-orange-600 border-amber-200 text-slate-950 shadow-amber-500/40'
                  : 'bg-gradient-to-br from-amber-500/85 to-orange-600/85 border-amber-300/60 text-white shadow-orange-600/30'
              } disabled:opacity-35 disabled:grayscale`}
            >
              <span className="text-2xl leading-none">⚡</span>
              <span>加速</span>
            </button>
          </>
        )}
      </div>

      {/* Footer Hint */}
      <div className="text-center text-[11px] text-slate-400 px-2">
        {isSpectator
          ? '👀 观战全景模式 · 实时追踪蛇场战况'
          : '📱 左下摇杆转向 / 右下按住加速 · ⌨️ 电脑支持 WASD / 方向键 + 空格加速'}
      </div>
    </div>
  );
}
