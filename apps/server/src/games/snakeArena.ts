import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

const ARENA_SIZE = 800;
const BASE_FOOD_COUNT = 35;
const MAX_FOOD_COUNT = 140;
const SEGMENT_SPACING = 8;
const INITIAL_LENGTH = 14;
const MIN_BOOST_LENGTH = 10;
const MAX_VISUAL_SEGMENTS = 85;
const BASE_SPEED = 145; // px/s
const BOOST_MULTIPLIER = 1.65;
const MAX_TURN_RATE = 6.2; // rad/s
const HEAD_RADIUS = 11;
const BODY_RADIUS = 9;
const WALL_MARGIN = 12;
const RESPAWN_MS = 3000;
const INVULN_MS = 2000;

const SNAKE_COLORS = [
  '#22c55e',
  '#38bdf8',
  '#f43f5e',
  '#f59e0b',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#eab308',
];

const FOOD_COLORS = [
  '#4ade80',
  '#60a5fa',
  '#fb7185',
  '#fbbf24',
  '#c084fc',
  '#22d3ee',
  '#f472b6',
  '#a3e635',
];

export interface SnakePoint {
  x: number;
  y: number;
}

export interface SnakeFood {
  id: number;
  x: number;
  y: number;
  value: number;
  radius: number;
  color: string;
  big?: boolean;
}

export interface SnakeEntity {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  color: string;
  points: SnakePoint[];
  dir: number;
  targetDir: number;
  length: number;
  score: number;
  kills: number;
  alive: boolean;
  respawnAt: number;
  invulnUntil: number;
  boost: boolean;
  boostDrainAcc: number;
  botWobblePhase: number;
}

export interface KillFeedItem {
  id: number;
  text: string;
  color: string;
  expiresAt: number;
}

export interface SnakeArenaState {
  arenaSize: number;
  durationSec: number;
  endsAt: number;
  nextFoodId: number;
  nextEventId: number;
  foods: SnakeFood[];
  snakes: SnakeEntity[];
  killFeed: KillFeedItem[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function normalizeAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function buildBodyFromHead(x: number, y: number, dir: number, segCount: number): SnakePoint[] {
  const pts: SnakePoint[] = [];
  const bx = -Math.cos(dir);
  const by = -Math.sin(dir);
  for (let i = 0; i < segCount; i++) {
    pts.push({
      x: clamp(x + bx * i * SEGMENT_SPACING, WALL_MARGIN + 4, ARENA_SIZE - WALL_MARGIN - 4),
      y: clamp(y + by * i * SEGMENT_SPACING, WALL_MARGIN + 4, ARENA_SIZE - WALL_MARGIN - 4),
    });
  }
  return pts;
}

function pickSafeSpawn(snakes: SnakeEntity[]): { x: number; y: number; dir: number } {
  let bestX = ARENA_SIZE / 2;
  let bestY = ARENA_SIZE / 2;
  let bestMinDistSq = -1;

  for (let attempt = 0; attempt < 16; attempt++) {
    const cx = 120 + Math.random() * (ARENA_SIZE - 240);
    const cy = 120 + Math.random() * (ARENA_SIZE - 240);
    let minDistSq = Infinity;

    for (const s of snakes) {
      if (!s.alive) continue;
      for (let i = 0; i < s.points.length; i += 2) {
        const dx = cx - s.points[i].x;
        const dy = cy - s.points[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDistSq) minDistSq = d2;
      }
    }

    if (minDistSq > bestMinDistSq) {
      bestMinDistSq = minDistSq;
      bestX = cx;
      bestY = cy;
    }
  }

  const dir = Math.atan2(ARENA_SIZE / 2 - bestY, ARENA_SIZE / 2 - bestX) + (Math.random() - 0.5) * 0.7;
  return { x: bestX, y: bestY, dir: normalizeAngle(dir) };
}

function spawnRegularFood(state: SnakeArenaState): void {
  if (state.foods.length >= MAX_FOOD_COUNT) return;
  const margin = 36;
  const x = margin + Math.random() * (ARENA_SIZE - margin * 2);
  const y = margin + Math.random() * (ARENA_SIZE - margin * 2);
  const color = FOOD_COLORS[state.nextFoodId % FOOD_COLORS.length];
  state.foods.push({
    id: state.nextFoodId++,
    x: Math.round(x),
    y: Math.round(y),
    value: 10,
    radius: 6,
    color,
  });
}

function steerBot(bot: SnakeEntity, state: SnakeArenaState, now: number): void {
  const head = bot.points[0];
  if (!head) return;

  let avoidX = 0;
  let avoidY = 0;
  let dangerLevel = 0;

  // Wall repulsion
  const wallSense = 120;
  if (head.x < wallSense) {
    const w = (wallSense - head.x) / wallSense;
    avoidX += w * w * 3.5;
    dangerLevel = Math.max(dangerLevel, w);
  } else if (head.x > ARENA_SIZE - wallSense) {
    const w = (head.x - (ARENA_SIZE - wallSense)) / wallSense;
    avoidX -= w * w * 3.5;
    dangerLevel = Math.max(dangerLevel, w);
  }
  if (head.y < wallSense) {
    const w = (wallSense - head.y) / wallSense;
    avoidY += w * w * 3.5;
    dangerLevel = Math.max(dangerLevel, w);
  } else if (head.y > ARENA_SIZE - wallSense) {
    const w = (head.y - (ARENA_SIZE - wallSense)) / wallSense;
    avoidY -= w * w * 3.5;
    dangerLevel = Math.max(dangerLevel, w);
  }

  // Other snake body avoidance
  const hx = Math.cos(bot.dir);
  const hy = Math.sin(bot.dir);
  let nearestThreatDist = Infinity;

  for (const other of state.snakes) {
    if (!other.alive || other.playerId === bot.playerId) continue;
    if (now < other.invulnUntil) continue;
    for (let i = 0; i < other.points.length; i += 2) {
      const pt = other.points[i];
      const dx = head.x - pt.x;
      const dy = head.y - pt.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < 140 * 140 && distSq > 0.01) {
        const dist = Math.sqrt(distSq);
        if (dist < nearestThreatDist) nearestThreatDist = dist;
        const nx = dx / dist;
        const ny = dy / dist;
        // Extra weight if obstacle is ahead of us
        const aheadDot = -(nx * hx + ny * hy);
        const weight = ((140 - dist) / 140) * (aheadDot > 0 ? 2.6 : 1.1);
        avoidX += nx * weight * 2.2;
        avoidY += ny * weight * 2.2;
        dangerLevel = Math.max(dangerLevel, (140 - dist) / 140);
      }
    }
  }

  // Find best food orb
  let bestFood: SnakeFood | null = null;
  let bestScore = -1;
  for (const food of state.foods) {
    const dx = food.x - head.x;
    const dy = food.y - head.y;
    const dist = Math.hypot(dx, dy);
    // Avoid food tucked right against edges if risky
    const edgeDist = Math.min(food.x, ARENA_SIZE - food.x, food.y, ARENA_SIZE - food.y);
    const edgePenalty = edgeDist < 55 ? 0.45 : 1;
    const score = ((food.big ? 3.2 : 1) * food.value * edgePenalty) / (dist + 35);
    if (score > bestScore) {
      bestScore = score;
      bestFood = food;
    }
  }

  let seekX = Math.cos(bot.dir);
  let seekY = Math.sin(bot.dir);
  if (bestFood) {
    const dx = bestFood.x - head.x;
    const dy = bestFood.y - head.y;
    const d = Math.hypot(dx, dy) || 1;
    seekX = dx / d;
    seekY = dy / d;
  }

  let targetX: number;
  let targetY: number;
  if (dangerLevel > 0.35) {
    targetX = avoidX * 2.5 + seekX * 0.35;
    targetY = avoidY * 2.5 + seekY * 0.35;
  } else {
    const wobble = Math.sin(now * 0.003 + bot.botWobblePhase) * 0.12;
    targetX = seekX + avoidX * 1.2 + Math.cos(bot.dir + Math.PI / 2) * wobble;
    targetY = seekY + avoidY * 1.2 + Math.sin(bot.dir + Math.PI / 2) * wobble;
  }

  bot.targetDir = Math.atan2(targetY, targetX);

  // Opportunistic boost for juicy corpse orbs or escaping tight threat
  const chasingBig =
    bestFood &&
    bestFood.big &&
    Math.hypot(bestFood.x - head.x, bestFood.y - head.y) < 170 &&
    dangerLevel < 0.45;
  const panicEscape = nearestThreatDist < 72 && dangerLevel > 0.65;
  bot.boost = bot.length > MIN_BOOST_LENGTH + 5 && Boolean(chasingBig || panicEscape);
}

function advanceSnake(snake: SnakeEntity, dt: number, state: SnakeArenaState): void {
  if (!snake.alive || snake.points.length === 0) return;

  // Smoothly rotate dir toward targetDir
  const diff = normalizeAngle(snake.targetDir - snake.dir);
  const maxTurn = MAX_TURN_RATE * dt;
  if (Math.abs(diff) <= maxTurn) {
    snake.dir = normalizeAngle(snake.targetDir);
  } else {
    snake.dir = normalizeAngle(snake.dir + Math.sign(diff) * maxTurn);
  }

  const canBoost = snake.boost && snake.length > MIN_BOOST_LENGTH;
  const speed = canBoost ? BASE_SPEED * BOOST_MULTIPLIER : BASE_SPEED;
  const moveDist = speed * dt;

  // Move head forward
  const head = snake.points[0];
  head.x += Math.cos(snake.dir) * moveDist;
  head.y += Math.sin(snake.dir) * moveDist;

  // Pull following segments to maintain smooth constant spacing
  for (let i = 1; i < snake.points.length; i++) {
    const prev = snake.points[i - 1];
    const curr = snake.points[i];
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    const dist = Math.hypot(dx, dy);
    if (dist > SEGMENT_SPACING) {
      const ratio = SEGMENT_SPACING / dist;
      curr.x = prev.x + dx * ratio;
      curr.y = prev.y + dy * ratio;
    }
  }

  // Shed length into glowing trail orbs when boosting
  if (canBoost) {
    snake.boostDrainAcc += dt;
    if (snake.boostDrainAcc >= 0.4) {
      snake.boostDrainAcc -= 0.4;
      snake.length = Math.max(MIN_BOOST_LENGTH, snake.length - 1);
      const tail = snake.points[snake.points.length - 1];
      if (tail && state.foods.length < MAX_FOOD_COUNT) {
        state.foods.push({
          id: state.nextFoodId++,
          x: Math.round(clamp(tail.x, 20, ARENA_SIZE - 20)),
          y: Math.round(clamp(tail.y, 20, ARENA_SIZE - 20)),
          value: 8,
          radius: 5,
          color: snake.color,
        });
      }
    }
  } else {
    snake.boostDrainAcc = 0;
  }

  // Sync polyline count with target segment length
  const targetSegs = clamp(Math.floor(snake.length), MIN_BOOST_LENGTH, MAX_VISUAL_SEGMENTS);
  while (snake.points.length < targetSegs) {
    const tail = snake.points[snake.points.length - 1];
    snake.points.push({ x: tail.x, y: tail.y });
  }
  if (snake.points.length > targetSegs) {
    snake.points.length = targetSegs;
  }
}

export const snakeArenaPlugin: ServerGamePlugin<SnakeArenaState> = {
  id: 'snake-arena',
  tickMs: 50,

  createInitialState(ctx: GameContext): SnakeArenaState {
    const rawDuration = Number(ctx.options.durationSec);
    const durationSec = Number.isFinite(rawDuration) && rawDuration >= 30 && rawDuration <= 300 ? rawDuration : 75;

    const state: SnakeArenaState = {
      arenaSize: ARENA_SIZE,
      durationSec,
      endsAt: ctx.now + durationSec * 1000,
      nextFoodId: 1,
      nextEventId: 1,
      foods: [],
      snakes: [],
      killFeed: [],
    };

    const count = ctx.players.length;
    const spawnRadius = 240;

    ctx.players.forEach((seat, idx) => {
      const angleOnRing = (idx / Math.max(1, count)) * Math.PI * 2;
      const sx = ARENA_SIZE / 2 + Math.cos(angleOnRing) * spawnRadius;
      const sy = ARENA_SIZE / 2 + Math.sin(angleOnRing) * spawnRadius;
      const dir = normalizeAngle(angleOnRing + Math.PI);
      state.snakes.push({
        playerId: seat.playerId,
        nickname: seat.nickname,
        avatar: seat.avatar,
        isBot: seat.isBot,
        color: SNAKE_COLORS[idx % SNAKE_COLORS.length],
        points: buildBodyFromHead(sx, sy, dir, INITIAL_LENGTH),
        dir,
        targetDir: dir,
        length: INITIAL_LENGTH,
        score: 0,
        kills: 0,
        alive: true,
        respawnAt: 0,
        invulnUntil: ctx.now + 1600,
        boost: false,
        boostDrainAcc: 0,
        botWobblePhase: Math.random() * Math.PI * 2,
      });
    });

    for (let i = 0; i < BASE_FOOD_COUNT; i++) {
      spawnRegularFood(state);
    }

    return state;
  },

  onAction(state, playerId, action): ActionOutcome {
    const snake = state.snakes.find((s) => s.playerId === playerId);
    if (!snake) return { error: '未找到你的蛇' };

    if (action.type === 'input') {
      const angle = action.angle;
      if (typeof angle === 'number' && Number.isFinite(angle)) {
        snake.targetDir = normalizeAngle(angle);
      }
      if (typeof action.boost === 'boolean') {
        snake.boost = action.boost;
      }
      return { changed: false };
    }

    return { error: '无效操作' };
  },

  onTick(state, dtMs, ctx): ActionOutcome {
    const now = ctx.now;
    const dt = Math.min(dtMs, 120) / 1000;

    // Prune expired kill feed
    if (state.killFeed.length > 0) {
      state.killFeed = state.killFeed.filter((k) => k.expiresAt > now);
    }

    // Check match timer
    if (now >= state.endsAt) {
      const sorted = [...state.snakes].sort(
        (a, b) => b.score - a.score || b.kills - a.kills || b.length - a.length
      );
      const topScore = sorted[0]?.score ?? 0;
      const winners = sorted.filter((s) => s.score === topScore);
      const winnerNames = winners.map((w) => w.nickname).join('、');
      return {
        finished: {
          winnerIds: winners.map((w) => w.playerId),
          summary:
            winners.length > 1
              ? `时间到！${winnerNames} 并列夺冠（${topScore} 分）`
              : `时间到！${winnerNames} 以 ${topScore} 分称霸蛇场！`,
        },
      };
    }

    // Handle respawns
    for (const snake of state.snakes) {
      if (!snake.alive && now >= snake.respawnAt) {
        const spawn = pickSafeSpawn(state.snakes);
        snake.points = buildBodyFromHead(spawn.x, spawn.y, spawn.dir, INITIAL_LENGTH);
        snake.dir = spawn.dir;
        snake.targetDir = spawn.dir;
        snake.length = INITIAL_LENGTH;
        snake.alive = true;
        snake.boost = false;
        snake.boostDrainAcc = 0;
        snake.invulnUntil = now + INVULN_MS;
      }
    }

    // Update bots & advance all alive snakes
    for (const snake of state.snakes) {
      if (!snake.alive) continue;
      if (snake.isBot) {
        steerBot(snake, state, now);
      }
      advanceSnake(snake, dt, state);
    }

    // Eat food orbs
    const eatenIds = new Set<number>();
    for (const snake of state.snakes) {
      if (!snake.alive || snake.points.length === 0) continue;
      const head = snake.points[0];
      for (const food of state.foods) {
        if (eatenIds.has(food.id)) continue;
        const pickR = HEAD_RADIUS + food.radius + 6;
        const dx = head.x - food.x;
        const dy = head.y - food.y;
        if (dx * dx + dy * dy <= pickR * pickR) {
          eatenIds.add(food.id);
          snake.score += food.value;
          snake.length = Math.min(MAX_VISUAL_SEGMENTS, snake.length + (food.big ? 1.5 : 0.7));
        }
      }
    }
    if (eatenIds.size > 0) {
      state.foods = state.foods.filter((f) => !eatenIds.has(f.id));
    }

    // Detect wall & body collisions (evaluate simultaneously before applying deaths)
    const deaths: Array<{ victim: SnakeEntity; killer: SnakeEntity | null; reason: 'wall' | 'snake' }> = [];
    const hitDistSq = (HEAD_RADIUS + BODY_RADIUS - 2) ** 2;

    for (const snake of state.snakes) {
      if (!snake.alive || snake.points.length === 0) continue;
      const head = snake.points[0];

      // Wall collision
      if (
        head.x < WALL_MARGIN ||
        head.x > ARENA_SIZE - WALL_MARGIN ||
        head.y < WALL_MARGIN ||
        head.y > ARENA_SIZE - WALL_MARGIN
      ) {
        deaths.push({ victim: snake, killer: null, reason: 'wall' });
        continue;
      }

      if (now < snake.invulnUntil) continue;

      // Other snake body collision
      let killer: SnakeEntity | null = null;
      for (const other of state.snakes) {
        if (!other.alive || other.playerId === snake.playerId) continue;
        if (now < other.invulnUntil) continue;
        for (let i = 0; i < other.points.length; i++) {
          const pt = other.points[i];
          const dx = head.x - pt.x;
          const dy = head.y - pt.y;
          if (dx * dx + dy * dy <= hitDistSq) {
            killer = other;
            break;
          }
        }
        if (killer) break;
      }

      if (killer) {
        deaths.push({ victim: snake, killer, reason: 'snake' });
      }
    }

    // Apply deaths & drop juicy corpse orbs
    for (const d of deaths) {
      const { victim, killer } = d;
      victim.alive = false;
      victim.boost = false;
      victim.respawnAt = now + RESPAWN_MS;

      // Drop juicy high-value orbs along corpse
      const step = Math.max(1, Math.floor(victim.points.length / 16));
      for (let i = 0; i < victim.points.length; i += step) {
        if (state.foods.length >= MAX_FOOD_COUNT) break;
        const pt = victim.points[i];
        const jx = (Math.random() - 0.5) * 10;
        const jy = (Math.random() - 0.5) * 10;
        state.foods.push({
          id: state.nextFoodId++,
          x: Math.round(clamp(pt.x + jx, 22, ARENA_SIZE - 22)),
          y: Math.round(clamp(pt.y + jy, 22, ARENA_SIZE - 22)),
          value: 25,
          radius: 9,
          color: victim.color,
          big: true,
        });
      }
      victim.points = [];

      if (killer) {
        killer.kills += 1;
        killer.score += 50;
        state.killFeed.push({
          id: state.nextEventId++,
          text: `${killer.nickname} 击杀了 ${victim.nickname} (+50)`,
          color: killer.color,
          expiresAt: now + 3200,
        });
      } else {
        state.killFeed.push({
          id: state.nextEventId++,
          text: `${victim.nickname} 撞墙阵亡`,
          color: '#f87171',
          expiresAt: now + 2600,
        });
      }
      if (state.killFeed.length > 4) {
        state.killFeed = state.killFeed.slice(-4);
      }
    }

    // Replenish baseline food orbs
    const regularCount = state.foods.filter((f) => !f.big).length;
    const toSpawn = Math.min(3, BASE_FOOD_COUNT - regularCount);
    for (let i = 0; i < toSpawn; i++) {
      spawnRegularFood(state);
    }

    return { changed: true };
  },

  getStateForPlayer(state, _playerId, ctx) {
    const now = ctx.now;
    return {
      arenaSize: state.arenaSize,
      durationSec: state.durationSec,
      timeLeftMs: Math.max(0, state.endsAt - now),
      foods: state.foods,
      killFeed: state.killFeed.map((k) => ({ id: k.id, text: k.text, color: k.color })),
      snakes: state.snakes.map((s) => ({
        playerId: s.playerId,
        nickname: s.nickname,
        avatar: s.avatar,
        color: s.color,
        dir: round1(s.dir),
        length: Math.floor(s.length),
        score: s.score,
        kills: s.kills,
        alive: s.alive,
        respawnMs: s.alive ? 0 : Math.max(0, s.respawnAt - now),
        invulnMs: s.alive ? Math.max(0, s.invulnUntil - now) : 0,
        boost: s.boost && s.length > MIN_BOOST_LENGTH,
        points: s.points.map((p) => [round1(p.x), round1(p.y)] as [number, number]),
      })),
    };
  },
};
