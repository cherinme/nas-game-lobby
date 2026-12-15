import React, { useEffect, useRef } from 'react';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

interface PaddleView {
  playerId: string;
  nickname: string;
  avatar: string;
  seat: 0 | 1;
  x: number;
  y: number;
  score: number;
}

interface PuckView {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface AirHockeyView {
  width: number;
  height: number;
  goalWidth: number;
  paddleRadius: number;
  puckRadius: number;
  winScore: number;
  mySeat: 0 | 1 | null;
  kickoffMs: number;
  lastScorerSeat: 0 | 1 | null;
  hitSeq: number;
  bounceSeq: number;
  goalSeq: number;
  puck: PuckView;
  paddles: [PaddleView, PaddleView];
}

interface Ripple {
  x: number;
  y: number;
  color: string;
  bornAt: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export default function AirHockeyGame({
  room,
  me,
  isSpectator,
  sendAction,
  soundEnabled,
}: MultiplayerGameProps) {
  const state = room.gameState as AirHockeyView | null;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currRef = useRef<AirHockeyView | null>(null);
  const prevRef = useRef<AirHockeyView | null>(null);
  const snapTimeRef = useRef<number>(performance.now());

  // Local immediate prediction for own paddle (in view coordinates: bottom half)
  const localPaddleRef = useRef<{ x: number; y: number; active: boolean; updatedAt: number }>({
    x: 200,
    y: 538,
    active: false,
    updatedAt: 0,
  });

  const trailRef = useRef<Array<{ x: number; y: number }>>([]);
  const ripplesRef = useRef<Ripple[]>([]);

  const pointerIdRef = useRef<number | null>(null);
  const lastSendAtRef = useRef<number>(0);
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const sendTimerRef = useRef<number | null>(null);
  const sendActionRef = useRef(sendAction);
  sendActionRef.current = sendAction;

  const lastHitSeqRef = useRef<number>(0);
  const lastBounceSeqRef = useRef<number>(0);
  const lastGoalSeqRef = useRef<number>(0);
  const prevStatusRef = useRef<string>(room.status);

  useEffect(() => {
    if (!state) return;
    prevRef.current = currRef.current;
    currRef.current = state;
    snapTimeRef.current = performance.now();

    const isMirrored = state.mySeat === 1;
    const toView = (x: number, y: number) =>
      isMirrored ? { x: state.width - x, y: state.height - y } : { x, y };

    if (state.hitSeq < lastHitSeqRef.current) lastHitSeqRef.current = state.hitSeq;
    if (state.bounceSeq < lastBounceSeqRef.current) lastBounceSeqRef.current = state.bounceSeq;
    if (state.goalSeq < lastGoalSeqRef.current) lastGoalSeqRef.current = state.goalSeq;

    if (state.hitSeq > lastHitSeqRef.current) {
      lastHitSeqRef.current = state.hitSeq;
      playSound('bounce', soundEnabled);
      const pv = toView(state.puck.x, state.puck.y);
      ripplesRef.current.push({ x: pv.x, y: pv.y, color: '#38bdf8', bornAt: performance.now() });
    }
    if (state.bounceSeq > lastBounceSeqRef.current) {
      lastBounceSeqRef.current = state.bounceSeq;
      playSound('bounce', soundEnabled);
      const pv = toView(state.puck.x, state.puck.y);
      ripplesRef.current.push({ x: pv.x, y: pv.y, color: '#a855f7', bornAt: performance.now() });
    }
    if (state.goalSeq > lastGoalSeqRef.current) {
      lastGoalSeqRef.current = state.goalSeq;
      playSound('pop', soundEnabled);
      trailRef.current = [];
    }
  }, [state, soundEnabled]);

  useEffect(() => {
    if (prevStatusRef.current !== 'finished' && room.status === 'finished') {
      const won = room.winnerIds?.includes(me.id);
      playSound(won ? 'win' : 'lose', soundEnabled);
    }
    prevStatusRef.current = room.status;
  }, [room.status, room.winnerIds, me.id, soundEnabled]);

  useEffect(() => {
    return () => {
      if (sendTimerRef.current !== null) {
        window.clearTimeout(sendTimerRef.current);
      }
    };
  }, []);

  const flushPaddleSend = (nx: number, ny: number) => {
    const now = performance.now();
    const elapsed = now - lastSendAtRef.current;
    if (elapsed >= 32) {
      lastSendAtRef.current = now;
      pendingCoordsRef.current = null;
      void sendActionRef.current({ type: 'paddle', x: nx, y: ny });
    } else {
      pendingCoordsRef.current = { x: nx, y: ny };
      if (sendTimerRef.current === null) {
        sendTimerRef.current = window.setTimeout(() => {
          sendTimerRef.current = null;
          if (pendingCoordsRef.current) {
            const p = pendingCoordsRef.current;
            pendingCoordsRef.current = null;
            lastSendAtRef.current = performance.now();
            void sendActionRef.current({ type: 'paddle', x: p.x, y: p.y });
          }
        }, Math.max(8, 32 - elapsed));
      }
    }
  };

  const handlePointerInput = (e: React.PointerEvent<HTMLCanvasElement>, immediate = false) => {
    const curr = currRef.current;
    if (!curr || isSpectator || curr.mySeat === null || room.status !== 'playing') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0.53, 0.95);

    localPaddleRef.current = {
      x: nx * curr.width,
      y: ny * curr.height,
      active: true,
      updatedAt: performance.now(),
    };

    if (immediate) {
      lastSendAtRef.current = performance.now();
      pendingCoordsRef.current = null;
      void sendActionRef.current({ type: 'paddle', x: nx, y: ny });
    } else {
      flushPaddleSend(nx, ny);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isSpectator || room.status !== 'playing') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    handlePointerInput(e, true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    handlePointerInput(e, false);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    localPaddleRef.current.active = false;
  };

  // 60fps Neon Ice Rink Canvas Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 400;
    const H = 640;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const curr = currRef.current;
      if (!curr) return;
      const prev = prevRef.current;

      const isMirrored = curr.mySeat === 1;
      const toView = (x: number, y: number) =>
        isMirrored ? { x: W - x, y: H - y } : { x, y };

      const elapsedSec = clamp((now - snapTimeRef.current) / 1000, 0, 0.045);
      const alpha = clamp((now - snapTimeRef.current) / 33, 0, 1);

      // Ice surface background
      const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, '#091428');
      bgGrad.addColorStop(0.5, '#0c1c36');
      bgGrad.addColorStop(1, '#091428');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Subtle frosted ice sheen
      ctx.fillStyle = 'rgba(56, 189, 248, 0.03)';
      ctx.fillRect(10, 10, W - 20, H - 20);

      // Center ice lines & face-off circle
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(8, H / 2);
      ctx.lineTo(W - 8, H / 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 56, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 5, 0, Math.PI * 2);
      ctx.fill();

      // Goal creases
      const goalLeft = (W - curr.goalWidth) / 2;
      const goalRight = (W + curr.goalWidth) / 2;

      // Top crease (opponent)
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.35)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(W / 2, 0, curr.goalWidth / 2 + 12, 0, Math.PI);
      ctx.stroke();

      // Bottom crease (me)
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
      ctx.beginPath();
      ctx.arc(W / 2, H, curr.goalWidth / 2 + 12, Math.PI, Math.PI * 2);
      ctx.stroke();

      // Center ice watermark scores
      const bottomSeat = isMirrored ? 1 : 0;
      const topSeat = isMirrored ? 0 : 1;
      const topScore = curr.paddles[topSeat].score;
      const bottomScore = curr.paddles[bottomSeat].score;

      ctx.save();
      ctx.font = '900 44px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
      ctx.fillText(String(topScore), W / 2, H / 2 - 92);
      ctx.fillStyle = 'rgba(34, 211, 238, 0.18)';
      ctx.fillText(String(bottomScore), W / 2, H / 2 + 92);
      ctx.restore();

      // Neon rink walls (excluding goal mouths)
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 6;
      ctx.shadowColor = '#0ea5e9';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      // Left wall + top-left lip
      ctx.moveTo(goalLeft, 3);
      ctx.lineTo(6, 3);
      ctx.lineTo(3, 6);
      ctx.lineTo(3, H - 6);
      ctx.lineTo(6, H - 3);
      ctx.lineTo(goalLeft, H - 3);
      // Right wall + right lips
      ctx.moveTo(goalRight, 3);
      ctx.lineTo(W - 6, 3);
      ctx.lineTo(W - 3, 6);
      ctx.lineTo(W - 3, H - 6);
      ctx.lineTo(W - 6, H - 3);
      ctx.lineTo(goalRight, H - 3);
      ctx.stroke();
      ctx.restore();

      // Neon Goal Mouths
      ctx.save();
      // Top Goal (opponent)
      ctx.strokeStyle = '#fb7185';
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(goalLeft, 2);
      ctx.lineTo(goalRight, 2);
      ctx.stroke();

      // Bottom Goal (mine)
      ctx.strokeStyle = '#22d3ee';
      ctx.shadowColor = '#06b6d4';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(goalLeft, H - 2);
      ctx.lineTo(goalRight, H - 2);
      ctx.stroke();
      ctx.restore();

      // Goalposts dots
      ctx.fillStyle = '#f8fafc';
      for (const [gx, gy] of [
        [goalLeft, 4],
        [goalRight, 4],
        [goalLeft, H - 4],
        [goalRight, H - 4],
      ]) {
        ctx.beginPath();
        ctx.arc(gx, gy, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Impact ripples
      ripplesRef.current = ripplesRef.current.filter((r) => now - r.bornAt < 320);
      for (const r of ripplesRef.current) {
        const p = (now - r.bornAt) / 320;
        ctx.save();
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = (1 - p) * 0.7;
        ctx.lineWidth = 3 * (1 - p);
        ctx.beginPath();
        ctx.arc(r.x, r.y, curr.puckRadius + p * 34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Puck predicted view position
      let px = curr.puck.x;
      let py = curr.puck.y;
      if (curr.kickoffMs <= 0 && room.status === 'playing') {
        px = clamp(px + curr.puck.vx * elapsedSec, curr.puckRadius, W - curr.puckRadius);
        py = clamp(py + curr.puck.vy * elapsedSec, -10, H + 10);
      }
      const puckView = toView(px, py);

      // Update glowing puck trail
      const trail = trailRef.current;
      const lastPt = trail[trail.length - 1];
      if (!lastPt || Math.hypot(puckView.x - lastPt.x, puckView.y - lastPt.y) > 2) {
        trail.push({ x: puckView.x, y: puckView.y });
        if (trail.length > 14) trail.shift();
      } else if (trail.length > 1) {
        trail.shift();
      }

      // Draw puck trail
      for (let i = 0; i < trail.length - 1; i++) {
        const t = (i + 1) / trail.length;
        ctx.fillStyle = `rgba(125, 211, 252, ${t * 0.34})`;
        ctx.beginPath();
        ctx.arc(trail[i].x, trail[i].y, curr.puckRadius * t * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw Puck
      ctx.save();
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(puckView.x, puckView.y, curr.puckRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(puckView.x - 4, puckView.y - 4, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Draw Paddles
      for (const pad of curr.paddles) {
        const prevPad = prev?.paddles[pad.seat];
        const wx = prevPad ? lerp(prevPad.x, pad.x, alpha) : pad.x;
        const wy = prevPad ? lerp(prevPad.y, pad.y, alpha) : pad.y;
        let pv = toView(wx, wy);

        const isMine = curr.mySeat === pad.seat;
        if (isMine && (localPaddleRef.current.active || now - localPaddleRef.current.updatedAt < 120)) {
          pv = {
            x: lerp(pv.x, localPaddleRef.current.x, 0.72),
            y: lerp(pv.y, localPaddleRef.current.y, 0.72),
          };
        }

        const isBottomView = pad.seat === bottomSeat;
        const mainColor = isBottomView ? '#22d3ee' : '#fb7185';
        const darkColor = isBottomView ? '#0e7490' : '#be123c';

        ctx.save();
        ctx.shadowColor = mainColor;
        ctx.shadowBlur = 20;
        ctx.fillStyle = darkColor;
        ctx.beginPath();
        ctx.arc(pv.x, pv.y, curr.paddleRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 5;
        ctx.stroke();

        // Inner tactile handle
        ctx.fillStyle = mainColor;
        ctx.beginPath();
        ctx.arc(pv.x, pv.y, curr.paddleRadius * 0.42, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.beginPath();
        ctx.arc(pv.x - 3, pv.y - 3, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Kickoff / Goal Flash Banner on canvas
      if (curr.kickoffMs > 0 && room.status === 'playing') {
        ctx.save();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.65)';
        ctx.beginPath();
        ctx.roundRect(W / 2 - 115, H / 2 - 36, 230, 72, 18);
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = '900 22px system-ui, -apple-system, sans-serif';
        if (curr.lastScorerSeat !== null) {
          const iScored = curr.lastScorerSeat === curr.mySeat;
          ctx.fillStyle = iScored ? '#34d399' : '#fb7185';
          ctx.fillText(
            curr.mySeat === null
              ? `${curr.paddles[curr.lastScorerSeat].nickname} 进球!`
              : iScored
                ? 'GOAL! 漂亮进球! 🎉'
                : '对方进球! 稳住!',
            W / 2,
            H / 2 - 4
          );
        } else {
          ctx.fillStyle = '#38bdf8';
          ctx.fillText('🏒 准备发球!', W / 2, H / 2 - 4);
        }
        ctx.font = '700 13px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`发球倒计时 ${(curr.kickoffMs / 1000).toFixed(1)}s`, W / 2, H / 2 + 20);
        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [room.status]);

  if (!state) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 text-sm p-6">
        正在准备冰球桌面...
      </div>
    );
  }

  const isMirrored = state.mySeat === 1;
  const topPlayer = state.paddles[isMirrored ? 0 : 1];
  const bottomPlayer = state.paddles[isMirrored ? 1 : 0];

  return (
    <div className="flex-1 flex flex-col items-center justify-between p-2.5 gap-2 select-none max-w-md w-full mx-auto">
      {/* Top Opponent Score Bar */}
      <div className="w-full flex items-center justify-between rounded-2xl bg-slate-900/90 border border-slate-800 px-3.5 py-2 shadow-lg">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185]" />
          <span className="text-xs font-bold text-rose-200 truncate">{topPlayer.nickname}</span>
          <span className="text-xl font-black text-rose-400 tabular-nums">{topPlayer.score}</span>
        </div>

        <div className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-bold text-slate-300 shrink-0">
          先得 {state.winScore} 分胜
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xl font-black text-cyan-300 tabular-nums">{bottomPlayer.score}</span>
          <span className="text-xs font-bold text-cyan-200 truncate">{bottomPlayer.nickname}</span>
          <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
        </div>
      </div>

      {/* Neon Ice Rink Canvas */}
      <div className="flex-1 w-full flex items-center justify-center min-h-0">
        <div className="relative h-full max-h-[73dvh] aspect-[5/8] max-w-full rounded-3xl overflow-hidden shadow-[0_0_35px_rgba(14,165,233,0.2)] border border-cyan-500/30 bg-slate-950">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="game-surface block w-full h-full cursor-pointer"
          />
        </div>
      </div>

      {/* Bottom Control Hint */}
      <div className="text-center text-[11px] text-slate-400">
        {isSpectator
          ? '👀 观战中 · 冰球实时物理对决'
          : '👆 手指直接在下方半场滑动推杆击球（双方均为己方在下视角）'}
      </div>
    </div>
  );
}
