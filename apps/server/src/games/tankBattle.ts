import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

const GRID_SIZE = 13;
const TILE_SIZE = 40;
const ARENA_SIZE = GRID_SIZE * TILE_SIZE; // 520
const TANK_HALF = 14; // 28x28 fits smoothly in 40px tile corridors
const TANK_SPEED = 118; // px/s
const BULLET_SPEED = 360; // px/s
const BULLET_RADIUS = 4;
const FIRE_COOLDOWN_MS = 420;
const MAX_BULLETS_PER_TANK = 2;
const RESPAWN_MS = 2500;
const INVULN_MS = 1800;

export type TankDir = 0 | 1 | 2 | 3; // 0=up, 1=right, 2=down, 3=left

const DIR_DX: Record<TankDir, number> = { 0: 0, 1: 1, 2: 0, 3: -1 };
const DIR_DY: Record<TankDir, number> = { 0: -1, 1: 0, 2: 1, 3: 0 };

const TANK_COLORS = ['#22c55e', '#38bdf8', '#f43f5e', '#f59e0b'];

// Classic symmetric 13x13 Battle City arena (0=empty, 1=brick, 2=steel)
const INITIAL_MAP: number[][] = [
  [0, 0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0, 0],
  [0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, 0, 0],
  [0, 1, 2, 0, 0, 1, 1, 1, 0, 0, 2, 1, 0],
  [1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  [0, 0, 0, 1, 2, 0, 1, 0, 2, 1, 0, 0, 0],
  [0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0],
  [2, 0, 1, 0, 1, 1, 2, 1, 1, 0, 1, 0, 2],
  [0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0],
  [0, 0, 0, 1, 2, 0, 1, 0, 2, 1, 0, 0, 0],
  [1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  [0, 1, 2, 0, 0, 1, 1, 1, 0, 0, 2, 1, 0],
  [0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, 0, 0],
  [0, 0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0, 0],
];

const SPAWN_CORNERS: Array<{ x: number; y: number; dir: TankDir }> = [
  { x: 0.5 * TILE_SIZE, y: 0.5 * TILE_SIZE, dir: 1 }, // top-left
  { x: 12.5 * TILE_SIZE, y: 12.5 * TILE_SIZE, dir: 3 }, // bottom-right
  { x: 12.5 * TILE_SIZE, y: 0.5 * TILE_SIZE, dir: 2 }, // top-right
  { x: 0.5 * TILE_SIZE, y: 12.5 * TILE_SIZE, dir: 0 }, // bottom-left
];

export interface TankEntity {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  color: string;
  x: number;
  y: number;
  dir: TankDir;
  moveDir: -1 | TankDir;
  wantFire: boolean;
  pendingFire: boolean;
  hp: number;
  maxHp: number;
  score: number;
  kills: number;
  hits: number;
  deaths: number;
  alive: boolean;
  respawnAt: number;
  invulnUntil: number;
  cooldownAt: number;
  botTurnAt: number;
  botFireAt: number;
}

export interface TankBullet {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  dir: TankDir;
  color: string;
}

export interface TankEffect {
  id: number;
  kind: 'muzzle' | 'spark' | 'brick' | 'boom';
  x: number;
  y: number;
  color: string;
  expiresAt: number;
}

export interface TankBattleState {
  gridSize: number;
  tileSize: number;
  arenaSize: number;
  durationSec: number;
  endsAt: number;
  grid: number[][];
  tanks: TankEntity[];
  bullets: TankBullet[];
  effects: TankEffect[];
  nextBulletId: number;
  nextEffectId: number;
  shotSeq: number;
  boomSeq: number;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function isSolidTile(grid: number[][], col: number, row: number): boolean {
  if (col < 0 || col >= GRID_SIZE || row < 0 || row >= GRID_SIZE) return true;
  return grid[row][col] !== 0;
}

function collidesWithTiles(grid: number[][], x: number, y: number, half: number): boolean {
  if (x - half < 0 || x + half > ARENA_SIZE || y - half < 0 || y + half > ARENA_SIZE) {
    return true;
  }
  const minCol = Math.floor((x - half) / TILE_SIZE);
  const maxCol = Math.floor((x + half - 0.001) / TILE_SIZE);
  const minRow = Math.floor((y - half) / TILE_SIZE);
  const maxRow = Math.floor((y + half - 0.001) / TILE_SIZE);

  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      if (isSolidTile(grid, c, r)) return true;
    }
  }
  return false;
}

function collidesWithOtherTank(tanks: TankEntity[], selfId: string, x: number, y: number): boolean {
  const minDist = TANK_HALF * 2 - 2;
  for (const t of tanks) {
    if (!t.alive || t.playerId === selfId) continue;
    if (Math.abs(t.x - x) < minDist && Math.abs(t.y - y) < minDist) {
      return true;
    }
  }
  return false;
}

function tryMoveTank(tank: TankEntity, state: TankBattleState, dt: number): boolean {
  if (tank.moveDir === -1) return false;
  const dir = tank.moveDir;
  tank.dir = dir;

  const dx = DIR_DX[dir] * TANK_SPEED * dt;
  const dy = DIR_DY[dir] * TANK_SPEED * dt;
  const nx = tank.x + dx;
  const ny = tank.y + dy;

  if (!collidesWithTiles(state.grid, nx, ny, TANK_HALF) && !collidesWithOtherTank(state.tanks, tank.playerId, nx, ny)) {
    tank.x = nx;
    tank.y = ny;
    return true;
  }

  // Arcade corner-assist: gently align perpendicular axis to nearest tile center if clipped by <= 10px
  if (dx !== 0) {
    const tileCenterY = (Math.floor(tank.y / TILE_SIZE) + 0.5) * TILE_SIZE;
    const diffY = tileCenterY - tank.y;
    if (Math.abs(diffY) > 0.5 && Math.abs(diffY) <= 12) {
      const nudgeY = tank.y + Math.sign(diffY) * Math.min(Math.abs(diffY), TANK_SPEED * dt * 1.1);
      if (
        !collidesWithTiles(state.grid, tank.x, nudgeY, TANK_HALF) &&
        !collidesWithOtherTank(state.tanks, tank.playerId, tank.x, nudgeY)
      ) {
        tank.y = nudgeY;
        if (
          !collidesWithTiles(state.grid, nx, tank.y, TANK_HALF) &&
          !collidesWithOtherTank(state.tanks, tank.playerId, nx, tank.y)
        ) {
          tank.x = nx;
          return true;
        }
      }
    }
  } else if (dy !== 0) {
    const tileCenterX = (Math.floor(tank.x / TILE_SIZE) + 0.5) * TILE_SIZE;
    const diffX = tileCenterX - tank.x;
    if (Math.abs(diffX) > 0.5 && Math.abs(diffX) <= 12) {
      const nudgeX = tank.x + Math.sign(diffX) * Math.min(Math.abs(diffX), TANK_SPEED * dt * 1.1);
      if (
        !collidesWithTiles(state.grid, nudgeX, tank.y, TANK_HALF) &&
        !collidesWithOtherTank(state.tanks, tank.playerId, nudgeX, tank.y)
      ) {
        tank.x = nudgeX;
        if (
          !collidesWithTiles(state.grid, tank.x, ny, TANK_HALF) &&
          !collidesWithOtherTank(state.tanks, tank.playerId, tank.x, ny)
        ) {
          tank.y = ny;
          return true;
        }
      }
    }
  }

  return false;
}

function addEffect(
  state: TankBattleState,
  kind: TankEffect['kind'],
  x: number,
  y: number,
  color: string,
  now: number,
  durMs = 260
): void {
  state.effects.push({
    id: state.nextEffectId++,
    kind,
    x: round1(x),
    y: round1(y),
    color,
    expiresAt: now + durMs,
  });
  if (state.effects.length > 24) {
    state.effects = state.effects.slice(-24);
  }
}

function tryFireTank(tank: TankEntity, state: TankBattleState, now: number): boolean {
  if (!tank.alive || now < tank.cooldownAt) return false;
  const activeCount = state.bullets.filter((b) => b.ownerId === tank.playerId).length;
  if (activeCount >= MAX_BULLETS_PER_TANK) return false;

  const muzzleX = tank.x + DIR_DX[tank.dir] * (TANK_HALF + 5);
  const muzzleY = tank.y + DIR_DY[tank.dir] * (TANK_HALF + 5);

  tank.cooldownAt = now + FIRE_COOLDOWN_MS;
  state.bullets.push({
    id: state.nextBulletId++,
    ownerId: tank.playerId,
    x: muzzleX,
    y: muzzleY,
    dir: tank.dir,
    color: tank.color,
  });
  state.shotSeq += 1;
  addEffect(state, 'muzzle', muzzleX, muzzleY, '#fde047', now, 150);
  return true;
}

function pickSafestCorner(tanks: TankEntity[], selfId: string): { x: number; y: number; dir: TankDir } {
  let best = SPAWN_CORNERS[0];
  let bestDistSq = -1;

  for (const corner of SPAWN_CORNERS) {
    let minEnemyDistSq = Infinity;
    for (const t of tanks) {
      if (!t.alive || t.playerId === selfId) continue;
      const dx = corner.x - t.x;
      const dy = corner.y - t.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < minEnemyDistSq) minEnemyDistSq = d2;
    }
    if (minEnemyDistSq > bestDistSq) {
      bestDistSq = minEnemyDistSq;
      best = corner;
    }
  }
  return best;
}

function hasClearShot(grid: number[][], ax: number, ay: number, bx: number, by: number, dir: TankDir): boolean {
  const dx = DIR_DX[dir];
  const dy = DIR_DY[dir];
  const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 20);
  let brickCount = 0;
  for (let i = 1; i < steps; i++) {
    const px = ax + dx * i * 20;
    const py = ay + dy * i * 20;
    const col = Math.floor(px / TILE_SIZE);
    const row = Math.floor(py / TILE_SIZE);
    if (col < 0 || col >= GRID_SIZE || row < 0 || row >= GRID_SIZE) return false;
    const tile = grid[row][col];
    if (tile === 2) return false; // Steel blocks shot
    if (tile === 1) {
      brickCount += 1;
      if (brickCount > 2) return false;
    }
  }
  return true;
}

function updateBotTank(bot: TankEntity, state: TankBattleState, now: number): void {
  // Find nearest alive enemy
  let nearestEnemy: TankEntity | null = null;
  let nearestDist = Infinity;
  for (const other of state.tanks) {
    if (!other.alive || other.playerId === bot.playerId) continue;
    const d = Math.hypot(other.x - bot.x, other.y - bot.y);
    if (d < nearestDist) {
      nearestDist = d;
      nearestEnemy = other;
    }
  }

  bot.wantFire = false;

  // 1. Check line of sight to any alive enemy along cardinal axes
  if (nearestEnemy) {
    const dx = nearestEnemy.x - bot.x;
    const dy = nearestEnemy.y - bot.y;
    let aimDir: TankDir | null = null;
    if (Math.abs(dx) < 24) {
      aimDir = dy < 0 ? 0 : 2;
    } else if (Math.abs(dy) < 24) {
      aimDir = dx > 0 ? 1 : 3;
    }
    if (aimDir !== null && hasClearShot(state.grid, bot.x, bot.y, nearestEnemy.x, nearestEnemy.y, aimDir)) {
      bot.dir = aimDir;
      bot.moveDir = nearestDist > 120 ? aimDir : -1;
      bot.wantFire = true;
      return;
    }
  }

  // 2. Check if ahead is blocked
  const curDir: TankDir = bot.moveDir === -1 ? bot.dir : bot.moveDir;
  const probeX = bot.x + DIR_DX[curDir] * 14;
  const probeY = bot.y + DIR_DY[curDir] * 14;
  const blocked =
    collidesWithTiles(state.grid, probeX, probeY, TANK_HALF) ||
    collidesWithOtherTank(state.tanks, bot.playerId, probeX, probeY);

  // Check if brick directly in front
  const frontCol = Math.floor((bot.x + DIR_DX[curDir] * (TANK_HALF + 10)) / TILE_SIZE);
  const frontRow = Math.floor((bot.y + DIR_DY[curDir] * (TANK_HALF + 10)) / TILE_SIZE);
  const brickAhead =
    frontCol >= 0 &&
    frontCol < GRID_SIZE &&
    frontRow >= 0 &&
    frontRow < GRID_SIZE &&
    state.grid[frontRow][frontCol] === 1;

  if (brickAhead && now >= bot.botFireAt) {
    bot.wantFire = true;
    bot.botFireAt = now + 700 + Math.random() * 500;
  }

  // 3. Decide direction when blocked or turn timer expired
  if (blocked || now >= bot.botTurnAt) {
    const dirs: TankDir[] = [0, 1, 2, 3];
    const scored = dirs.map((d) => {
      const px = bot.x + DIR_DX[d] * 18;
      const py = bot.y + DIR_DY[d] * 18;
      const canGo =
        !collidesWithTiles(state.grid, px, py, TANK_HALF) &&
        !collidesWithOtherTank(state.tanks, bot.playerId, px, py);

      let score = canGo ? 10 : -50;
      if (nearestEnemy) {
        const distBefore = Math.abs(nearestEnemy.x - bot.x) + Math.abs(nearestEnemy.y - bot.y);
        const distAfter = Math.abs(nearestEnemy.x - px) + Math.abs(nearestEnemy.y - py);
        if (distAfter < distBefore) score += 8;
      }
      // Avoid immediate 180 reversal unless stuck
      if ((d + 2) % 4 === curDir) score -= 5;
      score += Math.random() * 6;
      return { d, score, canGo };
    });

    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0];
    bot.moveDir = chosen.canGo ? chosen.d : -1;
    bot.dir = chosen.d;
    bot.botTurnAt = now + 900 + Math.random() * 1400;
  } else {
    bot.moveDir = curDir;
  }

  // Periodic suppressive fire toward enemy quadrant
  if (now >= bot.botFireAt && Math.random() < 0.12) {
    bot.wantFire = true;
    bot.botFireAt = now + 950 + Math.random() * 750;
  }
}

export const tankBattlePlugin: ServerGamePlugin<TankBattleState> = {
  id: 'tank-battle',
  tickMs: 50,

  createInitialState(ctx: GameContext): TankBattleState {
    const rawDuration = Number(ctx.options.durationSec);
    const durationSec = Number.isFinite(rawDuration) && rawDuration >= 30 && rawDuration <= 300 ? rawDuration : 75;

    const grid = INITIAL_MAP.map((row) => [...row]);

    const tanks: TankEntity[] = ctx.players.map((seat, idx) => {
      const spawn = SPAWN_CORNERS[idx % SPAWN_CORNERS.length];
      return {
        playerId: seat.playerId,
        nickname: seat.nickname,
        avatar: seat.avatar,
        isBot: seat.isBot,
        color: TANK_COLORS[idx % TANK_COLORS.length],
        x: spawn.x,
        y: spawn.y,
        dir: spawn.dir,
        moveDir: -1,
        wantFire: false,
        pendingFire: false,
        hp: 3,
        maxHp: 3,
        score: 0,
        kills: 0,
        hits: 0,
        deaths: 0,
        alive: true,
        respawnAt: 0,
        invulnUntil: ctx.now + 1500,
        cooldownAt: 0,
        botTurnAt: ctx.now + 600,
        botFireAt: ctx.now + 800,
      };
    });

    return {
      gridSize: GRID_SIZE,
      tileSize: TILE_SIZE,
      arenaSize: ARENA_SIZE,
      durationSec,
      endsAt: ctx.now + durationSec * 1000,
      grid,
      tanks,
      bullets: [],
      effects: [],
      nextBulletId: 1,
      nextEffectId: 1,
      shotSeq: 0,
      boomSeq: 0,
    };
  },

  onAction(state, playerId, action, ctx): ActionOutcome {
    const tank = state.tanks.find((t) => t.playerId === playerId);
    if (!tank) return { error: '未找到你的坦克' };

    if (action.type === 'control') {
      const md = action.moveDir;
      if (md === -1 || md === 0 || md === 1 || md === 2 || md === 3) {
        tank.moveDir = md;
        if (md !== -1) {
          tank.dir = md;
        }
      }
      if (typeof action.fire === 'boolean') {
        tank.wantFire = action.fire;
        if (action.fire) {
          tank.pendingFire = true;
          // Instant trigger if off cooldown for snappy arcade feel
          if (tryFireTank(tank, state, ctx.now)) {
            tank.pendingFire = false;
            return { changed: true };
          }
        }
      }
      return { changed: false };
    }

    return { error: '无效操作' };
  },

  onTick(state, dtMs, ctx): ActionOutcome {
    const now = ctx.now;
    const dt = Math.min(dtMs, 120) / 1000;

    // Clean expired effects
    if (state.effects.length > 0) {
      state.effects = state.effects.filter((e) => e.expiresAt > now);
    }

    // Match timer check
    if (now >= state.endsAt) {
      const sorted = [...state.tanks].sort(
        (a, b) => b.score - a.score || b.hits - a.hits || a.deaths - b.deaths
      );
      const topScore = sorted[0]?.score ?? 0;
      const winners = sorted.filter((t) => t.score === topScore);
      const names = winners.map((w) => w.nickname).join('、');
      return {
        finished: {
          winnerIds: winners.map((w) => w.playerId),
          summary:
            winners.length > 1
              ? `战斗结束！${names} 并列王牌车长（${topScore} 分）`
              : `战斗结束！${names} 以 ${topScore} 分成为王牌坦克手！`,
        },
      };
    }

    // Respawn dead tanks at safest corner
    for (const tank of state.tanks) {
      if (!tank.alive && now >= tank.respawnAt) {
        const corner = pickSafestCorner(state.tanks, tank.playerId);
        tank.x = corner.x;
        tank.y = corner.y;
        tank.dir = corner.dir;
        tank.hp = tank.maxHp;
        tank.alive = true;
        tank.invulnUntil = now + INVULN_MS;
        tank.pendingFire = false;
      }
    }

    // Update bots, move tanks, handle fire
    for (const tank of state.tanks) {
      if (!tank.alive) continue;
      if (tank.isBot) {
        updateBotTank(tank, state, now);
      }
      tryMoveTank(tank, state, dt);
      if (tank.wantFire || tank.pendingFire) {
        if (tryFireTank(tank, state, now)) {
          tank.pendingFire = false;
        }
      }
    }

    // Advance bullets in 2 substeps to avoid skipping thin walls/tanks
    const deadBulletIds = new Set<number>();
    const subSteps = 2;
    const subDt = dt / subSteps;

    for (let step = 0; step < subSteps; step++) {
      for (const b of state.bullets) {
        if (deadBulletIds.has(b.id)) continue;
        b.x += DIR_DX[b.dir] * BULLET_SPEED * subDt;
        b.y += DIR_DY[b.dir] * BULLET_SPEED * subDt;

        // Out of bounds
        if (b.x < 2 || b.x > ARENA_SIZE - 2 || b.y < 2 || b.y > ARENA_SIZE - 2) {
          deadBulletIds.add(b.id);
          addEffect(state, 'spark', b.x, b.y, '#94a3b8', now, 180);
          continue;
        }

        // Tile collision
        const col = Math.floor(b.x / TILE_SIZE);
        const row = Math.floor(b.y / TILE_SIZE);
        if (col >= 0 && col < GRID_SIZE && row >= 0 && row < GRID_SIZE) {
          const tile = state.grid[row][col];
          if (tile === 1) {
            state.grid[row][col] = 0; // Destroy brick!
            deadBulletIds.add(b.id);
            addEffect(state, 'brick', (col + 0.5) * TILE_SIZE, (row + 0.5) * TILE_SIZE, '#fb923c', now, 280);
            continue;
          }
          if (tile === 2) {
            deadBulletIds.add(b.id); // Stop on steel!
            addEffect(state, 'spark', b.x, b.y, '#e2e8f0', now, 200);
            continue;
          }
        }

        // Tank collision
        for (const tank of state.tanks) {
          if (!tank.alive || tank.playerId === b.ownerId) continue;
          const hitRange = TANK_HALF + BULLET_RADIUS;
          if (Math.abs(tank.x - b.x) <= hitRange && Math.abs(tank.y - b.y) <= hitRange) {
            deadBulletIds.add(b.id);
            if (now < tank.invulnUntil) {
              addEffect(state, 'spark', b.x, b.y, '#38bdf8', now, 220);
              break;
            }
            tank.hp -= 1;
            const owner = state.tanks.find((t) => t.playerId === b.ownerId);
            if (owner) owner.hits += 1;

            if (tank.hp <= 0) {
              tank.alive = false;
              tank.deaths += 1;
              tank.respawnAt = now + RESPAWN_MS;
              if (owner) {
                owner.score += 100;
                owner.kills += 1;
              }
              state.boomSeq += 1;
              addEffect(state, 'boom', tank.x, tank.y, '#f97316', now, 420);
            } else {
              addEffect(state, 'spark', b.x, b.y, '#f43f5e', now, 240);
            }
            break;
          }
        }
      }

      // Bullet-vs-bullet cancel
      for (let i = 0; i < state.bullets.length; i++) {
        const a = state.bullets[i];
        if (deadBulletIds.has(a.id)) continue;
        for (let j = i + 1; j < state.bullets.length; j++) {
          const b = state.bullets[j];
          if (deadBulletIds.has(b.id) || a.ownerId === b.ownerId) continue;
          if (Math.abs(a.x - b.x) < 10 && Math.abs(a.y - b.y) < 10) {
            deadBulletIds.add(a.id);
            deadBulletIds.add(b.id);
            addEffect(state, 'spark', (a.x + b.x) / 2, (a.y + b.y) / 2, '#fde047', now, 180);
          }
        }
      }
    }

    if (deadBulletIds.size > 0) {
      state.bullets = state.bullets.filter((b) => !deadBulletIds.has(b.id));
    }

    return { changed: true };
  },

  getStateForPlayer(state, _playerId, ctx) {
    const now = ctx.now;
    return {
      gridSize: state.gridSize,
      tileSize: state.tileSize,
      arenaSize: state.arenaSize,
      durationSec: state.durationSec,
      timeLeftMs: Math.max(0, state.endsAt - now),
      shotSeq: state.shotSeq,
      boomSeq: state.boomSeq,
      grid: state.grid,
      tanks: state.tanks.map((t) => ({
        playerId: t.playerId,
        nickname: t.nickname,
        avatar: t.avatar,
        color: t.color,
        x: round1(t.x),
        y: round1(t.y),
        dir: t.dir,
        moving: t.alive && t.moveDir !== -1,
        hp: t.hp,
        maxHp: t.maxHp,
        score: t.score,
        kills: t.kills,
        alive: t.alive,
        respawnMs: t.alive ? 0 : Math.max(0, t.respawnAt - now),
        invulnMs: t.alive ? Math.max(0, t.invulnUntil - now) : 0,
      })),
      bullets: state.bullets.map((b) => ({
        id: b.id,
        ownerId: b.ownerId,
        x: round1(b.x),
        y: round1(b.y),
        dir: b.dir,
        color: b.color,
      })),
      effects: state.effects.map((e) => ({
        id: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        color: e.color,
      })),
    };
  },
};
