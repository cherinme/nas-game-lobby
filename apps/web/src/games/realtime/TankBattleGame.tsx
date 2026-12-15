import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type TankDir = 0 | 1 | 2 | 3;

interface TankView {
  playerId: string;
  nickname: string;
  avatar: string;
  color: string;
  x: number;
  y: number;
  dir: TankDir;
  moving: boolean;
  hp: number;
  maxHp: number;
  score: number;
  kills: number;
  alive: boolean;
  respawnMs: number;
  invulnMs: number;
}

interface BulletView {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  dir: TankDir;
  color: string;
}

interface EffectView {
  id: number;
  kind: 'muzzle' | 'spark' | 'brick' | 'boom';
  x: number;
  y: number;
  color: string;
}

interface TankBattleView {
  gridSize: number;
  tileSize: number;
  arenaSize: number;
  durationSec: number;
  timeLeftMs: number;
  shotSeq: number;
  boomSeq: number;
  grid: number[][];
  tanks: TankView[];
  bullets: BulletView[];
  effects: EffectView[];
}

const DIR_ANGLES: Record<TankDir, number> = {
  0: -Math.PI / 2,
  1: 0,
  2: Math.PI / 2,
  3: Math.PI,
};

const DIR_DX: Record<TankDir, number> = { 0: 0, 1: 1, 2: 0, 3: -1 };
const DIR_DY: Record<TankDir, number> = { 0: -1, 1: 0, 2: 1, 3: 0 };

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function TankBattleGame({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}: MultiplayerGameProps) {
  const state = room.gameState as TankBattleView | null;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currRef = useRef<TankBattleView | null>(null);
  const prevRef = useRef<TankBattleView | null>(null);
  const snapTimeRef = useRef<number>(performance.now());

  const moveDirRef = useRef<-1 | TankDir>(-1);
  const fireRef = useRef<boolean>(false);
  const [activeDir, setActiveDir] = useState<-1 | TankDir>(-1);
  const [firingUi, setFiringUi] = useState(false);

  const dpadPointerIdRef = useRef<number | null>(null);
  const sendActionRef = useRef(sendAction);
  sendActionRef.current = sendAction;

  const lastShotSeqRef = useRef<number>(0);
  const lastBoomSeqRef = useRef<number>(0);
  const prevAliveRef = useRef<boolean>(true);
  const prevStatusRef = useRef<string>(room.status);

  useEffect(() => {
    if (!state) return;
    prevRef.current = currRef.current;
    currRef.current = state;
    snapTimeRef.current = performance.now();

    const myTank = state.tanks.find((t) => t.playerId === me.id);
    if (myTank) {
      if (prevAliveRef.current && !myTank.alive) {
        playSound('lose', soundEnabled);
      }
      prevAliveRef.current = myTank.alive;
    }

    if (state.boomSeq < lastBoomSeqRef.current) lastBoomSeqRef.current = state.boomSeq;
    if (state.shotSeq < lastShotSeqRef.current) lastShotSeqRef.current = state.shotSeq;

    if (state.boomSeq > lastBoomSeqRef.current) {
      lastBoomSeqRef.current = state.boomSeq;
      playSound('pop', soundEnabled);
    } else if (state.shotSeq > lastShotSeqRef.current) {
      lastShotSeqRef.current = state.shotSeq;
      playSound('shoot', soundEnabled);
    }
  }, [state, me.id, soundEnabled]);

  useEffect(() => {
    if (prevStatusRef.current !== 'finished' && room.status === 'finished') {
      const won = room.winnerIds?.includes(me.id);
      playSound(won ? 'win' : 'lose', soundEnabled);
    }
    prevStatusRef.current = room.status;
  }, [room.status, room.winnerIds, me.id, soundEnabled]);

  const sendControl = (moveDir: -1 | TankDir, fire: boolean) => {
    if (isSpectator || room.status !== 'playing') return;
    void sendActionRef.current({ type: 'control', moveDir, fire });
  };

  const setMoveDirection = (dir: -1 | TankDir) => {
    if (moveDirRef.current === dir) return;
    moveDirRef.current = dir;
    setActiveDir(dir);
    sendControl(dir, fireRef.current);
  };

  const setFiring = (firing: boolean) => {
    if (fireRef.current === firing && !firing) return;
    fireRef.current = firing;
    setFiringUi(firing);
    sendControl(moveDirRef.current, firing);
  };

  // Keyboard fallback (WASD / Arrows + Space / J)
  useEffect(() => {
    if (isSpectator || room.status !== 'playing') return;
    const dirStack: TankDir[] = [];

    const keyToDir = (code: string): TankDir | null => {
      if (code === 'ArrowUp' || code === 'KeyW') return 0;
      if (code === 'ArrowRight' || code === 'KeyD') return 1;
      if (code === 'ArrowDown' || code === 'KeyS') return 2;
      if (code === 'ArrowLeft' || code === 'KeyA') return 3;
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      const d = keyToDir(e.code);
      if (d !== null) {
        if (!dirStack.includes(d)) {
          dirStack.push(d);
        }
        setMoveDirection(dirStack[dirStack.length - 1]);
      }
      if (e.code === 'Space' || e.code === 'KeyJ') {
        setFiring(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const d = keyToDir(e.code);
      if (d !== null) {
        const idx = dirStack.indexOf(d);
        if (idx !== -1) dirStack.splice(idx, 1);
        setMoveDirection(dirStack.length > 0 ? dirStack[dirStack.length - 1] : -1);
      }
      if (e.code === 'Space' || e.code === 'KeyJ') {
        setFiring(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isSpectator, room.status]);

  // D-pad unified pointer drag handler (tap or glide smoothly across directions)
  const computeDpadDir = (clientX: number, clientY: number, el: HTMLDivElement): -1 | TankDir => {
    const rect = el.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    if (Math.hypot(dx, dy) < 12) return -1;
    if (Math.abs(dx) > Math.abs(dy)) {
      return dx > 0 ? 1 : 3;
    }
    return dy > 0 ? 2 : 0;
  };

  const handleDpadDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSpectator || room.status !== 'playing') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dpadPointerIdRef.current = e.pointerId;
    setMoveDirection(computeDpadDir(e.clientX, e.clientY, e.currentTarget));
  };

  const handleDpadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    setMoveDirection(computeDpadDir(e.clientX, e.clientY, e.currentTarget));
  };

  const handleDpadUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadPointerIdRef.current !== e.pointerId) return;
    dpadPointerIdRef.current = null;
    setMoveDirection(-1);
  };

  // 60fps Retro-Modern Canvas Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const SIZE = 520;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;

    const drawBrick = (x: number, y: number, ts: number) => {
      ctx.fillStyle = '#9a3412';
      ctx.fillRect(x + 1, y + 1, ts - 2, ts - 2);

      // Brick courses
      ctx.fillStyle = '#ea580c';
      const bh = (ts - 8) / 3;
      // Row 1
      ctx.fillRect(x + 2, y + 2, ts * 0.44, bh);
      ctx.fillRect(x + ts * 0.52, y + 2, ts * 0.43, bh);
      // Row 2 staggered
      ctx.fillRect(x + 2, y + 4 + bh, ts * 0.24, bh);
      ctx.fillRect(x + ts * 0.32, y + 4 + bh, ts * 0.4, bh);
      ctx.fillRect(x + ts * 0.78, y + 4 + bh, ts * 0.17, bh);
      // Row 3
      ctx.fillRect(x + 2, y + 6 + bh * 2, ts * 0.48, bh);
      ctx.fillRect(x + ts * 0.56, y + 6 + bh * 2, ts * 0.39, bh);

      // Subtle top bevel highlight
      ctx.fillStyle = 'rgba(255, 237, 213, 0.2)';
      ctx.fillRect(x + 2, y + 2, ts - 4, 2);
    };

    const drawSteel = (x: number, y: number, ts: number) => {
      ctx.fillStyle = '#475569';
      ctx.fillRect(x + 1, y + 1, ts - 2, ts - 2);

      // Metallic bevel plate
      const grad = ctx.createLinearGradient(x, y, x + ts, y + ts);
      grad.addColorStop(0, '#cbd5e1');
      grad.addColorStop(0.5, '#94a3b8');
      grad.addColorStop(1, '#64748b');
      ctx.fillStyle = grad;
      ctx.fillRect(x + 4, y + 4, ts - 8, ts - 8);

      // Center recessed square
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(x + 10, y + 10, ts - 20, ts - 20);

      // Rivets
      ctx.fillStyle = '#334155';
      for (const [rx, ry] of [
        [x + 7, y + 7],
        [x + ts - 7, y + 7],
        [x + 7, y + ts - 7],
        [x + ts - 7, y + ts - 7],
      ]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const curr = currRef.current;
      if (!curr) return;
      const prev = prevRef.current;
      const alpha = clamp((now - snapTimeRef.current) / 50, 0, 1.15);
      const ts = curr.tileSize;

      // Dark tactical battleground floor
      ctx.fillStyle = '#0b111e';
      ctx.fillRect(0, 0, SIZE, SIZE);

      // Subtle tile grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < curr.gridSize; i++) {
        ctx.moveTo(i * ts, 0);
        ctx.lineTo(i * ts, SIZE);
        ctx.moveTo(0, i * ts);
        ctx.lineTo(SIZE, i * ts);
      }
      ctx.stroke();

      // Draw Map Tiles
      for (let r = 0; r < curr.gridSize; r++) {
        for (let c = 0; c < curr.gridSize; c++) {
          const tile = curr.grid[r]?.[c] ?? 0;
          if (tile === 1) {
            drawBrick(c * ts, r * ts, ts);
          } else if (tile === 2) {
            drawSteel(c * ts, r * ts, ts);
          }
        }
      }

      // Draw Bullets with bright tracer tail
      const prevBulletMap = new Map<number, BulletView>();
      if (prev) {
        for (const b of prev.bullets) prevBulletMap.set(b.id, b);
      }
      for (const b of curr.bullets) {
        const pb = prevBulletMap.get(b.id);
        const bx = pb ? lerp(pb.x, b.x, alpha) : b.x;
        const by = pb ? lerp(pb.y, b.y, alpha) : b.y;

        ctx.save();
        // Tracer tail
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx - DIR_DX[b.dir] * 10, by - DIR_DY[b.dir] * 10);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Glowing shell core
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Tanks
      const prevTankMap = new Map<string, TankView>();
      if (prev) {
        for (const t of prev.tanks) prevTankMap.set(t.playerId, t);
      }

      const treadTick = Math.floor(now / 85) % 2;

      for (const t of curr.tanks) {
        if (!t.alive) continue;
        const pt = prevTankMap.get(t.playerId);
        let tx = t.x;
        let ty = t.y;
        if (pt && pt.alive && Math.hypot(t.x - pt.x, t.y - pt.y) < 50) {
          tx = lerp(pt.x, t.x, alpha);
          ty = lerp(pt.y, t.y, alpha);
        }

        const isInvuln = t.invulnMs > 0;

        ctx.save();
        ctx.translate(tx, ty);

        // Spawn shield aura
        if (isInvuln) {
          ctx.save();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.globalAlpha = 0.45 + 0.4 * Math.sin(now * 0.02);
          ctx.beginPath();
          ctx.arc(0, 0, 21, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Rotate tank hull to face dir
        ctx.save();
        ctx.rotate(DIR_ANGLES[t.dir]);

        // Treads (top & bottom when pointing right)
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.roundRect(-14, -14, 28, 7, 2);
        ctx.roundRect(-14, 7, 28, 7, 2);
        ctx.fill();

        // Tread cleats
        ctx.fillStyle = '#475569';
        const offset = t.moving && treadTick === 1 ? 3 : 0;
        for (let cx = -12 + offset; cx <= 10; cx += 6) {
          ctx.fillRect(cx, -14, 3, 7);
          ctx.fillRect(cx, 7, 3, 7);
        }

        // Main armored hull
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.roundRect(-11, -9, 22, 18, 4);
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Cannon barrel
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(2, -2.5, 16, 5);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(15, -3.5, 4, 7);

        // Turret dome
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.arc(-1, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.restore();

        // HP Pips above tank
        const pipW = 8;
        const pipGap = 2;
        const totalPipW = t.maxHp * pipW + (t.maxHp - 1) * pipGap;
        const startX = -totalPipW / 2;
        for (let i = 0; i < t.maxHp; i++) {
          ctx.fillStyle =
            i < t.hp
              ? t.hp === 1
                ? '#f43f5e'
                : t.hp === 2
                  ? '#facc15'
                  : '#4ade80'
              : 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(startX + i * (pipW + pipGap), -23, pipW, 4);
        }

        // Nickname tag
        ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = t.playerId === me.id ? '#fde047' : '#e2e8f0';
        const tag = (t.playerId === me.id ? '★ ' : '') + t.nickname.slice(0, 6);
        ctx.fillText(tag, 0, -27);

        ctx.restore();
      }

      // Draw Explosions & Muzzle Effects
      for (const ef of curr.effects) {
        ctx.save();
        if (ef.kind === 'boom') {
          ctx.shadowColor = '#f97316';
          ctx.shadowBlur = 22;
          ctx.fillStyle = 'rgba(249, 115, 22, 0.85)';
          ctx.beginPath();
          ctx.arc(ef.x, ef.y, 22, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(ef.x, ef.y, 11, 0, Math.PI * 2);
          ctx.fill();
        } else if (ef.kind === 'brick') {
          ctx.fillStyle = '#fb923c';
          for (const [ox, oy] of [
            [-9, -8],
            [8, -6],
            [-7, 9],
            [10, 8],
          ]) {
            ctx.fillRect(ef.x + ox, ef.y + oy, 5, 5);
          }
        } else if (ef.kind === 'muzzle') {
          ctx.shadowColor = '#fde047';
          ctx.shadowBlur = 12;
          ctx.fillStyle = '#fef9c3';
          ctx.beginPath();
          ctx.arc(ef.x, ef.y, 7, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = ef.color;
          ctx.beginPath();
          ctx.arc(ef.x, ef.y, 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Subtle arena inner border
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, SIZE - 2, SIZE - 2);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [me.id]);

  const sortedTanks = useMemo(() => {
    if (!state) return [];
    return [...state.tanks].sort((a, b) => b.score - a.score || b.kills - a.kills);
  }, [state]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在部署坦克战场...
      </div>
    );
  }

  const myTank = state.tanks.find((t) => t.playerId === me.id);
  const lowTime = state.timeLeftMs <= 10000;

  return (
    <div className="flex-1 flex flex-col items-center justify-between p-2.5 gap-2 select-none max-w-lg w-full mx-auto">
      {/* Top Tactical HUD */}
      <div className="w-full flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {sortedTanks.map((t) => (
            <div
              key={t.playerId}
              className={`shrink-0 flex items-center gap-1.5 rounded-xl px-2.5 py-1 border text-xs ${
                t.playerId === me.id
                  ? 'bg-slate-800 border-amber-400/50 text-white'
                  : 'bg-slate-900/90 border-slate-800 text-slate-300'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: t.color }}
              />
              <span className="max-w-[54px] truncate font-semibold">{t.nickname}</span>
              <span className="font-black text-amber-300 tabular-nums">{t.score}</span>
            </div>
          ))}
        </div>

        <div
          className={`shrink-0 rounded-xl px-3 py-1 font-mono text-sm font-black border tabular-nums ${
            lowTime
              ? 'bg-rose-500/20 border-rose-400/60 text-rose-200 animate-pulse'
              : 'bg-slate-900 border-slate-700 text-white'
          }`}
        >
          ⏱ {formatClock(state.timeLeftMs)}
        </div>
      </div>

      {/* Square 520x520 Arena Canvas */}
      <div className="relative w-full max-w-[440px] aspect-square max-h-[54dvh] rounded-2xl overflow-hidden border-2 border-slate-700/80 bg-slate-950 shadow-2xl">
        <canvas ref={canvasRef} className="game-surface block w-full h-full" />

        {/* Respawn Banner */}
        {!isSpectator && room.status === 'playing' && myTank && !myTank.alive && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/50">
            <div className="rounded-2xl bg-slate-900/95 border border-rose-500/50 px-5 py-3.5 text-center shadow-2xl">
              <div className="text-xs font-bold text-rose-400">💥 坦克被击毁!</div>
              <div className="text-xl font-black text-white mt-0.5 tabular-nums">
                {(myTank.respawnMs / 1000).toFixed(1)}s 后重返战场
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Arcade Controls Deck */}
      {!isSpectator && room.status === 'playing' ? (
        <div className="game-surface w-full flex items-center justify-between px-4 py-1.5 rounded-3xl bg-slate-900/85 border border-slate-800 shadow-xl">
          {/* Tactile Cross D-Pad */}
          <div
            onPointerDown={handleDpadDown}
            onPointerMove={handleDpadMove}
            onPointerUp={handleDpadUp}
            onPointerCancel={handleDpadUp}
            className="game-surface relative w-36 h-36 flex items-center justify-center"
          >
            {/* Up */}
            <div
              className={`pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 w-11 h-12 rounded-t-xl border flex items-center justify-center text-base font-black transition-colors ${
                activeDir === 0
                  ? 'bg-emerald-500 border-emerald-300 text-slate-950 shadow-lg shadow-emerald-500/40'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              ▲
            </div>
            {/* Down */}
            <div
              className={`pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 w-11 h-12 rounded-b-xl border flex items-center justify-center text-base font-black transition-colors ${
                activeDir === 2
                  ? 'bg-emerald-500 border-emerald-300 text-slate-950 shadow-lg shadow-emerald-500/40'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              ▼
            </div>
            {/* Left */}
            <div
              className={`pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 w-12 h-11 rounded-l-xl border flex items-center justify-center text-base font-black transition-colors ${
                activeDir === 3
                  ? 'bg-emerald-500 border-emerald-300 text-slate-950 shadow-lg shadow-emerald-500/40'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              ◀
            </div>
            {/* Right */}
            <div
              className={`pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 w-12 h-11 rounded-r-xl border flex items-center justify-center text-base font-black transition-colors ${
                activeDir === 1
                  ? 'bg-emerald-500 border-emerald-300 text-slate-950 shadow-lg shadow-emerald-500/40'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              ▶
            </div>
            {/* Center pivot */}
            <div className="pointer-events-none w-10 h-10 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center">
              <div className="w-3.5 h-3.5 rounded-full bg-slate-700" />
            </div>
          </div>

          {/* Center mini hint */}
          <div className="hidden sm:flex flex-col items-center text-[11px] text-slate-400 text-center px-2">
            <span>击杀 +100 分</span>
            <span>砖墙可炸毁</span>
            <span className="text-slate-500 mt-1">WASD + 空格</span>
          </div>

          {/* Big Red Fire Button */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setFiring(true);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              setFiring(false);
            }}
            onPointerCancel={() => setFiring(false)}
            onLostPointerCapture={() => setFiring(false)}
            disabled={!myTank?.alive}
            className={`game-surface w-24 h-24 rounded-full border-4 font-black text-base flex flex-col items-center justify-center gap-0.5 shadow-2xl transition-transform ${
              firingUi
                ? 'scale-95 bg-gradient-to-br from-orange-400 to-rose-600 border-amber-200 text-white shadow-rose-500/50'
                : 'bg-gradient-to-br from-rose-500 to-red-700 border-rose-300/70 text-white shadow-red-600/35'
            } disabled:opacity-40 disabled:grayscale`}
          >
            <span className="text-2xl leading-none">🔥</span>
            <span>开火</span>
          </button>
        </div>
      ) : (
        <div className="text-center text-xs text-slate-400 py-2">
          {isSpectator ? '👀 坦克大战观战模式' : '🏆 战斗已结束'}
        </div>
      )}
    </div>
  );
}
