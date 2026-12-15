import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

const RINK_W = 400;
const RINK_H = 640;
const GOAL_W = 150;
const GOAL_LEFT = (RINK_W - GOAL_W) / 2; // 125
const GOAL_RIGHT = (RINK_W + GOAL_W) / 2; // 275
const PADDLE_R = 30;
const PUCK_R = 18;
const MAX_PUCK_SPEED = 860;
const MIN_HIT_SPEED = 270;
const HUMAN_PADDLE_MAX_SPEED = 1450;
const BOT_PADDLE_MAX_SPEED = 410;
const KICKOFF_DELAY_MS = 1000;

interface PaddleState {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  seat: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  score: number;
}

interface PuckState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface AirHockeyState {
  width: number;
  height: number;
  goalWidth: number;
  paddleRadius: number;
  puckRadius: number;
  winScore: number;
  paddles: [PaddleState, PaddleState];
  puck: PuckState;
  kickoffUntil: number;
  lastScorerSeat: 0 | 1 | null;
  hitSeq: number;
  bounceSeq: number;
  goalSeq: number;
  botBiasX: number;
  botBiasUntil: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function clampPaddlePos(seat: 0 | 1, x: number, y: number): { x: number; y: number } {
  const cx = clamp(x, PADDLE_R + 4, RINK_W - PADDLE_R - 4);
  if (seat === 0) {
    // Bottom half
    return {
      x: cx,
      y: clamp(y, RINK_H * 0.5 + PADDLE_R + 4, RINK_H - PADDLE_R - 4),
    };
  }
  // Top half
  return {
    x: cx,
    y: clamp(y, PADDLE_R + 4, RINK_H * 0.5 - PADDLE_R - 4),
  };
}

function resetPositionsForKickoff(state: AirHockeyState, serveToSeat: 0 | 1 | null): void {
  state.paddles[0].x = RINK_W / 2;
  state.paddles[0].y = RINK_H * 0.84;
  state.paddles[0].targetX = RINK_W / 2;
  state.paddles[0].targetY = RINK_H * 0.84;
  state.paddles[0].vx = 0;
  state.paddles[0].vy = 0;

  state.paddles[1].x = RINK_W / 2;
  state.paddles[1].y = RINK_H * 0.16;
  state.paddles[1].targetX = RINK_W / 2;
  state.paddles[1].targetY = RINK_H * 0.16;
  state.paddles[1].vx = 0;
  state.paddles[1].vy = 0;

  const offset = serveToSeat === 0 ? 55 : serveToSeat === 1 ? -55 : 0;
  state.puck.x = RINK_W / 2;
  state.puck.y = RINK_H / 2 + offset;
  state.puck.vx = 0;
  state.puck.vy = 0;
}

function updateBotTarget(bot: PaddleState, state: AirHockeyState, now: number): void {
  const puck = state.puck;
  const isTop = bot.seat === 1;
  const homeY = isTop ? 74 : RINK_H - 74;
  const inMyHalf = isTop ? puck.y < RINK_H * 0.52 : puck.y > RINK_H * 0.48;
  const headingToMe = isTop ? puck.vy < -25 : puck.vy > 25;

  if (now >= state.botBiasUntil) {
    state.botBiasX = (Math.random() - 0.5) * 44;
    state.botBiasUntil = now + 900 + Math.random() * 800;
  }

  let tx = RINK_W / 2;
  let ty = homeY;

  if (inMyHalf) {
    const behindBot = isTop ? puck.y < bot.y - 8 : puck.y > bot.y + 8;
    if (behindBot) {
      // Retreat safely to avoid knocking puck into own goal
      ty = isTop ? Math.max(PADDLE_R + 8, puck.y - 36) : Math.min(RINK_H - PADDLE_R - 8, puck.y + 36);
      tx = puck.x < RINK_W / 2 ? puck.x + 56 : puck.x - 56;
    } else {
      // Strike toward opponent goal mouth with subtle aim offset
      const oppGoalY = isTop ? RINK_H : 0;
      const aimX = RINK_W / 2 + state.botBiasX;
      const dx = aimX - puck.x;
      const dy = oppGoalY - puck.y;
      const len = Math.hypot(dx, dy) || 1;
      // Approach slightly from behind puck along strike line
      tx = puck.x - (dx / len) * 14;
      ty = puck.y - (dy / len) * 14;
    }
  } else if (headingToMe) {
    // Predict intercept X near defensive line
    const dtEst = clamp(Math.abs((homeY - puck.y) / (puck.vy || 1)), 0, 0.9);
    let predX = puck.x + puck.vx * dtEst;
    if (predX < PUCK_R) predX = PUCK_R + (PUCK_R - predX);
    if (predX > RINK_W - PUCK_R) predX = RINK_W - PUCK_R - (predX - (RINK_W - PUCK_R));
    tx = clamp(predX, GOAL_LEFT - 18, GOAL_RIGHT + 18);
    ty = isTop ? homeY + 26 : homeY - 26;
  } else {
    // Guard center goal arc
    tx = clamp(RINK_W / 2 + (puck.x - RINK_W / 2) * 0.42, GOAL_LEFT, GOAL_RIGHT);
    ty = homeY;
  }

  const clamped = clampPaddlePos(bot.seat, tx, ty);
  bot.targetX = clamped.x;
  bot.targetY = clamped.y;
}

function collideCircleCorner(puck: PuckState, cx: number, cy: number): boolean {
  const dx = puck.x - cx;
  const dy = puck.y - cy;
  const distSq = dx * dx + dy * dy;
  const minDist = PUCK_R + 4;
  if (distSq < minDist * minDist && distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    puck.x = cx + nx * minDist;
    puck.y = cy + ny * minDist;
    const vn = puck.vx * nx + puck.vy * ny;
    if (vn < 0) {
      puck.vx -= 1.92 * vn * nx;
      puck.vy -= 1.92 * vn * ny;
    }
    return true;
  }
  return false;
}

export const airHockeyPlugin: ServerGamePlugin<AirHockeyState> = {
  id: 'air-hockey',
  tickMs: 33,

  createInitialState(ctx: GameContext): AirHockeyState {
    const rawWin = Number(ctx.options.winScore);
    const winScore = Number.isFinite(rawWin) && rawWin >= 1 && rawWin <= 20 ? rawWin : 7;

    const p0 = ctx.players[0];
    const p1 = ctx.players[1] ?? ctx.players[0];

    const state: AirHockeyState = {
      width: RINK_W,
      height: RINK_H,
      goalWidth: GOAL_W,
      paddleRadius: PADDLE_R,
      puckRadius: PUCK_R,
      winScore,
      paddles: [
        {
          playerId: p0.playerId,
          nickname: p0.nickname,
          avatar: p0.avatar,
          isBot: p0.isBot,
          seat: 0,
          x: RINK_W / 2,
          y: RINK_H * 0.84,
          vx: 0,
          vy: 0,
          targetX: RINK_W / 2,
          targetY: RINK_H * 0.84,
          score: 0,
        },
        {
          playerId: p1.playerId,
          nickname: p1.nickname,
          avatar: p1.avatar,
          isBot: p1.isBot,
          seat: 1,
          x: RINK_W / 2,
          y: RINK_H * 0.16,
          vx: 0,
          vy: 0,
          targetX: RINK_W / 2,
          targetY: RINK_H * 0.16,
          score: 0,
        },
      ],
      puck: {
        x: RINK_W / 2,
        y: RINK_H / 2,
        vx: (Math.random() < 0.5 ? -1 : 1) * 110,
        vy: (Math.random() < 0.5 ? -1 : 1) * 150,
      },
      kickoffUntil: ctx.now + 900,
      lastScorerSeat: null,
      hitSeq: 0,
      bounceSeq: 0,
      goalSeq: 0,
      botBiasX: 0,
      botBiasUntil: 0,
    };

    return state;
  },

  onAction(state, playerId, action): ActionOutcome {
    const paddle = state.paddles.find((p) => p.playerId === playerId);
    if (!paddle) return { error: '未找到球拍席位' };

    if (action.type === 'paddle') {
      const nxRaw = action.x;
      const nyRaw = action.y;
      if (
        typeof nxRaw !== 'number' ||
        typeof nyRaw !== 'number' ||
        !Number.isFinite(nxRaw) ||
        !Number.isFinite(nyRaw)
      ) {
        return { error: '坐标无效' };
      }

      // Player's local normalized view: x in 0..1, y always bottom half 0.52..0.96
      const nx = clamp(nxRaw, 0.04, 0.96);
      const ny = clamp(nyRaw, 0.52, 0.96);

      // Automatically mirror 180 degrees for seat 1 (top half)
      const worldX = paddle.seat === 0 ? nx * RINK_W : (1 - nx) * RINK_W;
      const worldY = paddle.seat === 0 ? ny * RINK_H : (1 - ny) * RINK_H;
      const clamped = clampPaddlePos(paddle.seat, worldX, worldY);
      paddle.targetX = clamped.x;
      paddle.targetY = clamped.y;

      return { changed: false };
    }

    return { error: '无效操作' };
  },

  onTick(state, dtMs, ctx): ActionOutcome {
    const now = ctx.now;
    const totalDt = Math.min(dtMs, 80) / 1000;

    // Wait during kickoff freeze
    if (now < state.kickoffUntil) {
      return { changed: true };
    }

    // Update bot steering
    for (const paddle of state.paddles) {
      if (paddle.isBot) {
        updateBotTarget(paddle, state, now);
      }
    }

    // Sub-step physics for crisp, tunnel-free collisions
    const subSteps = 3;
    const dt = totalDt / subSteps;
    const puck = state.puck;

    for (let step = 0; step < subSteps; step++) {
      // Advance paddles toward targets and compute velocities
      for (const paddle of state.paddles) {
        const dx = paddle.targetX - paddle.x;
        const dy = paddle.targetY - paddle.y;
        const dist = Math.hypot(dx, dy);
        const maxMove = (paddle.isBot ? BOT_PADDLE_MAX_SPEED : HUMAN_PADDLE_MAX_SPEED) * dt;
        const prevX = paddle.x;
        const prevY = paddle.y;

        if (dist <= maxMove) {
          paddle.x = paddle.targetX;
          paddle.y = paddle.targetY;
        } else if (dist > 0.001) {
          paddle.x += (dx / dist) * maxMove;
          paddle.y += (dy / dist) * maxMove;
        }

        const clamped = clampPaddlePos(paddle.seat, paddle.x, paddle.y);
        paddle.x = clamped.x;
        paddle.y = clamped.y;
        paddle.vx = (paddle.x - prevX) / dt;
        paddle.vy = (paddle.y - prevY) / dt;
      }

      // Advance puck with light ice friction
      puck.x += puck.vx * dt;
      puck.y += puck.vy * dt;
      const friction = Math.pow(0.992, dt * 60);
      puck.vx *= friction;
      puck.vy *= friction;

      // Side wall collisions
      if (puck.x < PUCK_R) {
        puck.x = PUCK_R;
        puck.vx = Math.abs(puck.vx) * 0.96;
        state.bounceSeq += 1;
      } else if (puck.x > RINK_W - PUCK_R) {
        puck.x = RINK_W - PUCK_R;
        puck.vx = -Math.abs(puck.vx) * 0.96;
        state.bounceSeq += 1;
      }

      // Goalposts corner bounce
      if (
        collideCircleCorner(puck, GOAL_LEFT, 0) ||
        collideCircleCorner(puck, GOAL_RIGHT, 0) ||
        collideCircleCorner(puck, GOAL_LEFT, RINK_H) ||
        collideCircleCorner(puck, GOAL_RIGHT, RINK_H)
      ) {
        state.bounceSeq += 1;
      }

      // Top & bottom wall collisions (respecting goal mouths)
      const inGoalMouth = puck.x > GOAL_LEFT + PUCK_R * 0.35 && puck.x < GOAL_RIGHT - PUCK_R * 0.35;

      if (!inGoalMouth) {
        if (puck.y < PUCK_R) {
          puck.y = PUCK_R;
          puck.vy = Math.abs(puck.vy) * 0.96;
          state.bounceSeq += 1;
        } else if (puck.y > RINK_H - PUCK_R) {
          puck.y = RINK_H - PUCK_R;
          puck.vy = -Math.abs(puck.vy) * 0.96;
          state.bounceSeq += 1;
        }
      }

      // Paddle-Puck circle-circle collisions
      const minDist = PADDLE_R + PUCK_R;
      for (const paddle of state.paddles) {
        const dx = puck.x - paddle.x;
        const dy = puck.y - paddle.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.001;
          const nx = dx / dist;
          const ny = dy / dist;

          // Separate overlap
          puck.x = paddle.x + nx * (minDist + 0.5);
          puck.y = paddle.y + ny * (minDist + 0.5);

          // Relative velocity impulse
          const relVx = puck.vx - paddle.vx;
          const relVy = puck.vy - paddle.vy;
          const relNormal = relVx * nx + relVy * ny;

          if (relNormal < 0) {
            const restitution = 1.05;
            puck.vx -= (1 + restitution) * relNormal * nx;
            puck.vy -= (1 + restitution) * relNormal * ny;
          }

          // Transfer paddle momentum
          puck.vx += paddle.vx * 0.45;
          puck.vy += paddle.vy * 0.45;

          // Ensure crisp minimum knock speed
          const speed = Math.hypot(puck.vx, puck.vy);
          if (speed < MIN_HIT_SPEED) {
            puck.vx = nx * MIN_HIT_SPEED;
            puck.vy = ny * MIN_HIT_SPEED;
          } else if (speed > MAX_PUCK_SPEED) {
            const scale = MAX_PUCK_SPEED / speed;
            puck.vx *= scale;
            puck.vy *= scale;
          }

          state.hitSeq += 1;
        }
      }

      // Clamp max puck speed
      const speedNow = Math.hypot(puck.vx, puck.vy);
      if (speedNow > MAX_PUCK_SPEED) {
        const s = MAX_PUCK_SPEED / speedNow;
        puck.vx *= s;
        puck.vy *= s;
      }

      // Check goal scored!
      let scorerSeat: 0 | 1 | null = null;
      if (puck.y < -PUCK_R * 0.45) {
        scorerSeat = 0; // Top goal -> Seat 0 scores
      } else if (puck.y > RINK_H + PUCK_R * 0.45) {
        scorerSeat = 1; // Bottom goal -> Seat 1 scores
      }

      if (scorerSeat !== null) {
        const scorer = state.paddles[scorerSeat];
        const concededSeat: 0 | 1 = scorerSeat === 0 ? 1 : 0;
        scorer.score += 1;
        state.lastScorerSeat = scorerSeat;
        state.goalSeq += 1;

        if (scorer.score >= state.winScore) {
          const other = state.paddles[concededSeat];
          return {
            finished: {
              winnerIds: [scorer.playerId],
              summary: `${scorer.nickname} 以 ${scorer.score} : ${other.score} 击败 ${other.nickname} 赢得冰球对决！`,
            },
          };
        }

        resetPositionsForKickoff(state, concededSeat);
        state.kickoffUntil = now + KICKOFF_DELAY_MS;
        return { changed: true };
      }
    }

    return { changed: true };
  },

  getStateForPlayer(state, playerId, ctx) {
    const myPaddle = playerId ? state.paddles.find((p) => p.playerId === playerId) : undefined;
    return {
      width: state.width,
      height: state.height,
      goalWidth: state.goalWidth,
      paddleRadius: state.paddleRadius,
      puckRadius: state.puckRadius,
      winScore: state.winScore,
      mySeat: myPaddle ? myPaddle.seat : null,
      kickoffMs: Math.max(0, state.kickoffUntil - ctx.now),
      lastScorerSeat: state.lastScorerSeat,
      hitSeq: state.hitSeq,
      bounceSeq: state.bounceSeq,
      goalSeq: state.goalSeq,
      puck: {
        x: round1(state.puck.x),
        y: round1(state.puck.y),
        vx: round1(state.puck.vx),
        vy: round1(state.puck.vy),
      },
      paddles: state.paddles.map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        seat: p.seat,
        x: round1(p.x),
        y: round1(p.y),
        score: p.score,
      })),
    };
  },
};
