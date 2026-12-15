import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type ReactionRoundType = 'green_light' | 'stroop' | 'target';
export type StroopColor = 'red' | 'blue' | 'green' | 'yellow';
export type StroopAskMode = 'ink' | 'word';
export type ReactionPhase = 'waiting' | 'active' | 'summary';

const STROOP_COLORS: StroopColor[] = ['red', 'blue', 'green', 'yellow'];
const ROUND_TYPES: ReactionRoundType[] = ['green_light', 'stroop', 'target'];
const ACTIVE_TIMEOUT_MS = 4000;
const SUMMARY_DURATION_MS = 2200;

export interface ReactionPlayerStats {
  playerId: string;
  nickname: string;
  avatar: string;
  score: number;
  bestMs: number | null;
  totalValidMs: number;
  validCount: number;
  firstPlaces: number;
}

export interface RoundResponse {
  playerId: string;
  status: 'ok' | 'early' | 'wrong' | 'timeout';
  reactionMs: number | null;
  delta: number;
  isFirst: boolean;
  respondedAt: number;
}

export interface ActiveRoundConfig {
  type: ReactionRoundType;
  // Stroop fields
  wordColor?: StroopColor;
  inkColor?: StroopColor;
  askMode?: StroopAskMode;
  correctColor?: StroopColor;
  // Target fields (normalized 0..1)
  tx?: number;
  ty?: number;
}

export interface ReactionPkState {
  totalRounds: number;
  roundIndex: number; // 0-based
  roundOrder: ReactionRoundType[];
  phase: ReactionPhase;
  roundConfig: ActiveRoundConfig;
  signalScheduledAt: number;
  actualSignalAt: number;
  summaryEndsAt: number;
  firstBonusClaimed: boolean;
  players: ReactionPlayerStats[];
  responses: Record<string, RoundResponse>;
  roundSeq: number;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildRoundOrder(totalRounds: number): ReactionRoundType[] {
  const order: ReactionRoundType[] = [];
  while (order.length < totalRounds) {
    const bag = shuffle(ROUND_TYPES);
    // Avoid immediate back-to-back duplicate across bag boundary when possible
    if (order.length > 0 && bag[0] === order[order.length - 1]) {
      const swapIdx = bag.findIndex((t) => t !== order[order.length - 1]);
      if (swapIdx > 0) {
        [bag[0], bag[swapIdx]] = [bag[swapIdx], bag[0]];
      }
    }
    order.push(...bag);
  }
  return order.slice(0, totalRounds);
}

function createRoundConfig(type: ReactionRoundType): { config: ActiveRoundConfig; delayMs: number } {
  if (type === 'green_light') {
    const delayMs = 1500 + Math.floor(Math.random() * 2500); // 1.5s ~ 4.0s
    return {
      config: { type: 'green_light' },
      delayMs,
    };
  }

  if (type === 'stroop') {
    const wordColor = STROOP_COLORS[Math.floor(Math.random() * STROOP_COLORS.length)];
    const otherColors = STROOP_COLORS.filter((c) => c !== wordColor);
    const inkColor = otherColors[Math.floor(Math.random() * otherColors.length)];
    const askMode: StroopAskMode = Math.random() < 0.5 ? 'ink' : 'word';
    const correctColor = askMode === 'ink' ? inkColor : wordColor;
    const delayMs = 1300 + Math.floor(Math.random() * 700); // 1.3s ~ 2.0s ready cue
    return {
      config: {
        type: 'stroop',
        wordColor,
        inkColor,
        askMode,
        correctColor,
      },
      delayMs,
    };
  }

  // target
  const tx = Math.round((0.18 + Math.random() * 0.64) * 1000) / 1000;
  const ty = Math.round((0.2 + Math.random() * 0.6) * 1000) / 1000;
  const delayMs = 1200 + Math.floor(Math.random() * 1800); // 1.2s ~ 3.0s
  return {
    config: {
      type: 'target',
      tx,
      ty,
    },
    delayMs,
  };
}

function startRound(state: ReactionPkState, roundIndex: number, now: number): void {
  const type = state.roundOrder[roundIndex] ?? 'green_light';
  const { config, delayMs } = createRoundConfig(type);
  state.roundIndex = roundIndex;
  state.phase = 'waiting';
  state.roundConfig = config;
  state.signalScheduledAt = now + delayMs;
  state.actualSignalAt = 0;
  state.summaryEndsAt = 0;
  state.firstBonusClaimed = false;
  state.responses = {};
  state.roundSeq += 1;
}

function allActiveResponded(state: ReactionPkState, ctx: GameContext): boolean {
  const connectedIds = ctx.players.filter((p) => p.connected).map((p) => p.playerId);
  const checkIds = connectedIds.length > 0 ? connectedIds : state.players.map((p) => p.playerId);
  return checkIds.every((id) => Boolean(state.responses[id]));
}

function enterSummary(state: ReactionPkState, now: number): void {
  for (const p of state.players) {
    if (!state.responses[p.playerId]) {
      state.responses[p.playerId] = {
        playerId: p.playerId,
        status: 'timeout',
        reactionMs: null,
        delta: 0,
        isFirst: false,
        respondedAt: now,
      };
    }
  }
  state.phase = 'summary';
  state.summaryEndsAt = now + SUMMARY_DURATION_MS;
}

export const reactionPkPlugin: ServerGamePlugin<ReactionPkState> = {
  id: 'reaction-pk',
  tickMs: 100,

  createInitialState(ctx: GameContext): ReactionPkState {
    const rawRounds = Number(ctx.options.rounds);
    const totalRounds = Number.isFinite(rawRounds) && rawRounds >= 1 && rawRounds <= 20 ? rawRounds : 7;
    const roundOrder = buildRoundOrder(totalRounds);

    const state: ReactionPkState = {
      totalRounds,
      roundIndex: 0,
      roundOrder,
      phase: 'waiting',
      roundConfig: { type: roundOrder[0] },
      signalScheduledAt: ctx.now + 2000,
      actualSignalAt: 0,
      summaryEndsAt: 0,
      firstBonusClaimed: false,
      players: ctx.players.map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        score: 0,
        bestMs: null,
        totalValidMs: 0,
        validCount: 0,
        firstPlaces: 0,
      })),
      responses: {},
      roundSeq: 0,
    };

    startRound(state, 0, ctx.now);
    return state;
  },

  onAction(state, playerId, action, ctx): ActionOutcome {
    const player = state.players.find((p) => p.playerId === playerId);
    if (!player) return { error: '未找到你的席位' };
    if (action.type !== 'tap') return { error: '无效操作' };

    if (state.phase === 'summary') {
      return { changed: false };
    }
    if (state.responses[playerId]) {
      return { changed: false };
    }

    const now = ctx.now;
    const type = state.roundConfig.type;

    // Tapped before signal appeared -> false start!
    if (state.phase === 'waiting') {
      // Stroop has a ready countdown before buttons appear; ignore accidental pre-show clicks on stroop
      if (type === 'stroop') {
        return { changed: false };
      }
      const penalty = -30;
      player.score += penalty;
      state.responses[playerId] = {
        playerId,
        status: 'early',
        reactionMs: null,
        delta: penalty,
        isFirst: false,
        respondedAt: now,
      };
      if (allActiveResponded(state, ctx)) {
        enterSummary(state, now);
      }
      return { changed: true };
    }

    // Active phase!
    const reactionMs = Math.max(1, now - (state.actualSignalAt || state.signalScheduledAt));

    if (type === 'stroop') {
      const color = action.color;
      if (typeof color !== 'string' || !STROOP_COLORS.includes(color as StroopColor)) {
        return { error: '请选择有效颜色' };
      }
      if (color !== state.roundConfig.correctColor) {
        const penalty = -25;
        player.score += penalty;
        state.responses[playerId] = {
          playerId,
          status: 'wrong',
          reactionMs,
          delta: penalty,
          isFirst: false,
          respondedAt: now,
        };
      } else {
        const isFirst = !state.firstBonusClaimed;
        state.firstBonusClaimed = true;
        const basePts = Math.max(25, 220 - Math.floor(reactionMs / 8));
        const delta = basePts + (isFirst ? 30 : 0);
        player.score += delta;
        player.validCount += 1;
        player.totalValidMs += reactionMs;
        if (player.bestMs === null || reactionMs < player.bestMs) {
          player.bestMs = reactionMs;
        }
        if (isFirst) player.firstPlaces += 1;
        state.responses[playerId] = {
          playerId,
          status: 'ok',
          reactionMs,
          delta,
          isFirst,
          respondedAt: now,
        };
      }
    } else if (type === 'target') {
      // If client explicitly tapped the target (hit: true) or sent coordinates close to (tx, ty)
      let isHit = action.hit === true;
      if (!isHit && typeof action.x === 'number' && typeof action.y === 'number') {
        const tx = state.roundConfig.tx ?? 0.5;
        const ty = state.roundConfig.ty ?? 0.5;
        const dist = Math.hypot(action.x - tx, action.y - ty);
        isHit = dist <= 0.16;
      }
      if (!isHit) {
        // Missed target click: ignore so player can still tap the target accurately
        return { changed: false };
      }
      const isFirst = !state.firstBonusClaimed;
      state.firstBonusClaimed = true;
      const basePts = Math.max(20, 200 - Math.floor(reactionMs / 6));
      const delta = basePts + (isFirst ? 30 : 0);
      player.score += delta;
      player.validCount += 1;
      player.totalValidMs += reactionMs;
      if (player.bestMs === null || reactionMs < player.bestMs) {
        player.bestMs = reactionMs;
      }
      if (isFirst) player.firstPlaces += 1;
      state.responses[playerId] = {
        playerId,
        status: 'ok',
        reactionMs,
        delta,
        isFirst,
        respondedAt: now,
      };
    } else {
      // green_light
      const isFirst = !state.firstBonusClaimed;
      state.firstBonusClaimed = true;
      const basePts = Math.max(20, 200 - Math.floor(reactionMs / 6));
      const delta = basePts + (isFirst ? 30 : 0);
      player.score += delta;
      player.validCount += 1;
      player.totalValidMs += reactionMs;
      if (player.bestMs === null || reactionMs < player.bestMs) {
        player.bestMs = reactionMs;
      }
      if (isFirst) player.firstPlaces += 1;
      state.responses[playerId] = {
        playerId,
        status: 'ok',
        reactionMs,
        delta,
        isFirst,
        respondedAt: now,
      };
    }

    if (allActiveResponded(state, ctx)) {
      enterSummary(state, now);
    }

    return { changed: true };
  },

  onTick(state, _dtMs, ctx): ActionOutcome {
    const now = ctx.now;

    if (state.phase === 'waiting') {
      if (now >= state.signalScheduledAt) {
        state.phase = 'active';
        state.actualSignalAt = now;
        if (allActiveResponded(state, ctx)) {
          enterSummary(state, now);
        }
        return { changed: true };
      }
      return { changed: false };
    }

    if (state.phase === 'active') {
      if (allActiveResponded(state, ctx) || now >= state.actualSignalAt + ACTIVE_TIMEOUT_MS) {
        enterSummary(state, now);
        return { changed: true };
      }
      return { changed: false };
    }

    // phase === 'summary'
    if (now >= state.summaryEndsAt) {
      if (state.roundIndex + 1 >= state.totalRounds) {
        const sorted = [...state.players].sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const avgA = a.validCount > 0 ? a.totalValidMs / a.validCount : 99999;
          const avgB = b.validCount > 0 ? b.totalValidMs / b.validCount : 99999;
          return avgA - avgB;
        });
        const topScore = sorted[0]?.score ?? 0;
        const winners = sorted.filter((p) => p.score === topScore);
        const names = winners.map((w) => w.nickname).join('、');
        const fastest = sorted[0]?.bestMs ? `，最快 ${sorted[0].bestMs} ms` : '';
        return {
          finished: {
            winnerIds: winners.map((w) => w.playerId),
            summary:
              winners.length > 1
                ? `${names} 并列手速王（${topScore} 分）！`
                : `${names} 以 ${topScore} 分加冕今晚手速王${fastest}！`,
          },
        };
      }

      startRound(state, state.roundIndex + 1, now);
      return { changed: true };
    }

    return { changed: false };
  },

  getStateForPlayer(state, _playerId, ctx) {
    const now = ctx.now;
    const hidePromptDetails = state.phase === 'waiting';
    return {
      totalRounds: state.totalRounds,
      roundIndex: state.roundIndex,
      roundSeq: state.roundSeq,
      phase: state.phase,
      type: state.roundConfig.type,
      stroop:
        !hidePromptDetails && state.roundConfig.type === 'stroop'
          ? {
              wordColor: state.roundConfig.wordColor,
              inkColor: state.roundConfig.inkColor,
              askMode: state.roundConfig.askMode,
              correctColor: state.phase === 'summary' ? state.roundConfig.correctColor : undefined,
            }
          : null,
      target:
        !hidePromptDetails && state.roundConfig.type === 'target'
          ? {
              tx: state.roundConfig.tx,
              ty: state.roundConfig.ty,
            }
          : null,
      activeElapsedMs: state.phase === 'active' ? Math.max(0, now - state.actualSignalAt) : 0,
      summaryLeftMs: state.phase === 'summary' ? Math.max(0, state.summaryEndsAt - now) : 0,
      players: state.players.map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        score: p.score,
        bestMs: p.bestMs,
        avgMs: p.validCount > 0 ? Math.round(p.totalValidMs / p.validCount) : null,
        firstPlaces: p.firstPlaces,
      })),
      responses: state.responses,
    };
  },
};
