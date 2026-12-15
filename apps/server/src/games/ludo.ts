import crypto from 'node:crypto';
import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type LudoColorIndex = 0 | 1 | 2 | 3; // 0: Red, 1: Yellow, 2: Blue, 3: Green

export interface LudoPlayerState {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  colorIndex: LudoColorIndex;
  planes: number[]; // -1 = hangar, 0..49 = outer track, 50..55 = home stretch, 56 = finished
}

export interface LudoLastMove {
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

export interface LudoState {
  players: LudoPlayerState[];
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

const COLOR_NAMES: Record<LudoColorIndex, string> = {
  0: '红方',
  1: '黄方',
  2: '蓝方',
  3: '绿方',
};

const TRACK_LENGTH = 52;
const OUTER_MAX = 49;
const GOAL_PROGRESS = 56;
const SHORTCUT_FROM = 17;
const SHORTCUT_TO = 29;

function getColorAssignments(playerCount: number): LudoColorIndex[] {
  if (playerCount <= 2) return [0, 2]; // Red vs Blue (diagonally opposite)
  if (playerCount === 3) return [0, 1, 2];
  return [0, 1, 2, 3];
}

function getGlobalTrackIndex(colorIndex: LudoColorIndex, progress: number): number | null {
  if (progress < 0 || progress > OUTER_MAX) return null;
  return (colorIndex * 13 + progress) % TRACK_LENGTH;
}

function canPlaneMove(progress: number, dice: number, takeoffMode: '5or6' | '6only'): boolean {
  if (progress === GOAL_PROGRESS) return false;
  if (progress === -1) {
    return takeoffMode === '5or6' ? dice === 5 || dice === 6 : dice === 6;
  }
  return progress >= 0 && progress < GOAL_PROGRESS;
}

function getMovablePlanes(player: LudoPlayerState, dice: number, takeoffMode: '5or6' | '6only'): number[] {
  const res: number[] = [];
  for (let i = 0; i < player.planes.length; i++) {
    if (canPlaneMove(player.planes[i], dice, takeoffMode)) {
      res.push(i);
    }
  }
  return res;
}

interface SimulatedStepResult {
  finalProgress: number;
  jumped: boolean;
  shortcut: boolean;
  bounced: boolean;
  capturedTargets: Array<{ playerIdx: number; planeIdx: number; nickname: string; colorName: string }>;
  blockedStack: boolean;
}

function collectSingleCapturesAt(
  players: LudoPlayerState[],
  moverIdx: number,
  globalCell: number,
  alreadyCaptured: Set<string>,
  out: Array<{ playerIdx: number; planeIdx: number; nickname: string; colorName: string }>
): boolean {
  let hitProtectedStack = false;
  for (let pIdx = 0; pIdx < players.length; pIdx++) {
    if (pIdx === moverIdx) continue;
    const opp = players[pIdx];
    const matchingPlaneIndices: number[] = [];
    for (let i = 0; i < opp.planes.length; i++) {
      const key = `${pIdx}:${i}`;
      if (alreadyCaptured.has(key)) continue;
      const oppGlobal = getGlobalTrackIndex(opp.colorIndex, opp.planes[i]);
      if (oppGlobal === globalCell) {
        matchingPlaneIndices.push(i);
      }
    }
    if (matchingPlaneIndices.length === 1) {
      const planeIdx = matchingPlaneIndices[0];
      alreadyCaptured.add(`${pIdx}:${planeIdx}`);
      out.push({
        playerIdx: pIdx,
        planeIdx,
        nickname: opp.nickname,
        colorName: COLOR_NAMES[opp.colorIndex],
      });
    } else if (matchingPlaneIndices.length >= 2) {
      hitProtectedStack = true;
    }
  }
  return hitProtectedStack;
}

function simulateMove(
  state: LudoState,
  moverIdx: number,
  planeIdx: number,
  dice: number
): SimulatedStepResult {
  const player = state.players[moverIdx];
  const current = player.planes[planeIdx];
  const capturedTargets: Array<{ playerIdx: number; planeIdx: number; nickname: string; colorName: string }> = [];
  const alreadyCaptured = new Set<string>();
  let blockedStack = false;

  // Takeoff from hangar
  if (current === -1) {
    const startGlobal = getGlobalTrackIndex(player.colorIndex, 0)!;
    if (collectSingleCapturesAt(state.players, moverIdx, startGlobal, alreadyCaptured, capturedTargets)) {
      blockedStack = true;
    }
    return {
      finalProgress: 0,
      jumped: false,
      shortcut: false,
      bounced: false,
      capturedTargets,
      blockedStack,
    };
  }

  let next = current + dice;
  let bounced = false;
  let jumped = false;
  let shortcut = false;

  // Exact roll to reach 56; overshoot bounces back
  if (next > GOAL_PROGRESS) {
    next = GOAL_PROGRESS - (next - GOAL_PROGRESS);
    bounced = true;
  }

  if (next <= OUTER_MAX) {
    const landingGlobal = getGlobalTrackIndex(player.colorIndex, next)!;
    if (collectSingleCapturesAt(state.players, moverIdx, landingGlobal, alreadyCaptured, capturedTargets)) {
      blockedStack = true;
    }

    // Direct shortcut at step 17 -> 29
    if (next === SHORTCUT_FROM) {
      next = SHORTCUT_TO;
      shortcut = true;
      const afterShortcutGlobal = getGlobalTrackIndex(player.colorIndex, next)!;
      if (collectSingleCapturesAt(state.players, moverIdx, afterShortcutGlobal, alreadyCaptured, capturedTargets)) {
        blockedStack = true;
      }
    } else if (next < OUTER_MAX && next % 4 === 1) {
      // Same-color tile jump (+4 on outer track; tile color matches player whenever progress % 4 === 1)
      next = next + 4;
      jumped = true;
      const afterJumpGlobal = getGlobalTrackIndex(player.colorIndex, next)!;
      if (collectSingleCapturesAt(state.players, moverIdx, afterJumpGlobal, alreadyCaptured, capturedTargets)) {
        blockedStack = true;
      }
      // Chained shortcut if +4 jump lands directly on step 17!
      if (next === SHORTCUT_FROM) {
        next = SHORTCUT_TO;
        shortcut = true;
        const afterChainGlobal = getGlobalTrackIndex(player.colorIndex, next)!;
        if (collectSingleCapturesAt(state.players, moverIdx, afterChainGlobal, alreadyCaptured, capturedTargets)) {
          blockedStack = true;
        }
      }
    }
  }

  return {
    finalProgress: next,
    jumped,
    shortcut,
    bounced,
    capturedTargets,
    blockedStack,
  };
}

function advanceTurn(state: LudoState): void {
  state.currentTurnIndex = (state.currentTurnIndex + 1) % state.players.length;
  state.phase = 'roll';
  state.movablePlanes = [];
  state.consecutiveSixes = 0;
}

function scoreBotMove(state: LudoState, moverIdx: number, planeIdx: number, dice: number): number {
  const player = state.players[moverIdx];
  const from = player.planes[planeIdx];
  const sim = simulateMove(state, moverIdx, planeIdx, dice);
  let score = 0;

  // Reaching goal is top priority
  if (sim.finalProgress === GOAL_PROGRESS) {
    score += 1200;
  }

  // Capturing opponent single planes
  score += sim.capturedTargets.length * 480;

  // Shortcut jump 17 -> 29
  if (sim.shortcut) score += 360;

  // Same-color +4 jump
  if (sim.jumped) score += 190;

  // Taking off from hangar
  if (from === -1) {
    const activePlanes = player.planes.filter((p) => p >= 0 && p < GOAL_PROGRESS).length;
    score += activePlanes === 0 ? 320 : 210;
  }

  // Entering safe home stretch (50..55)
  if (from <= OUTER_MAX && sim.finalProgress > OUTER_MAX && sim.finalProgress < GOAL_PROGRESS) {
    score += 240;
  }

  // Prefer advancing the leading plane
  if (sim.finalProgress > from) {
    score += sim.finalProgress * 2.5 + (sim.finalProgress - from) * 6;
  }

  // Slight penalty for overshoot bounce
  if (sim.bounced) {
    score -= 45;
  }

  // Small tie-breaker noise
  score += Math.random() * 5;
  return score;
}

export const ludoPlugin: ServerGamePlugin<LudoState> = {
  id: 'ludo',
  botIntervalMs: 700,

  createInitialState(ctx: GameContext): LudoState {
    const planesPerPlayer: 2 | 4 = Number(ctx.options.planesPerPlayer) === 4 ? 4 : 2;
    const takeoffMode: '5or6' | '6only' = ctx.options.takeoffMode === '6only' ? '6only' : '5or6';
    const colors = getColorAssignments(ctx.players.length);

    const players: LudoPlayerState[] = ctx.players.slice(0, 4).map((seat, idx) => ({
      playerId: seat.playerId,
      nickname: seat.nickname,
      avatar: seat.avatar,
      isBot: seat.isBot,
      colorIndex: colors[idx],
      planes: Array.from({ length: planesPerPlayer }, () => -1),
    }));

    const first = players[0];
    return {
      players,
      planesPerPlayer,
      takeoffMode,
      currentTurnIndex: 0,
      phase: 'roll',
      dice: null,
      rollSeq: 0,
      consecutiveSixes: 0,
      movablePlanes: [],
      lastEvent: `对局开始！由 ${COLOR_NAMES[first.colorIndex]}（${first.nickname}）先掷骰子`,
      lastMove: null,
      winnerId: null,
    };
  },

  onAction(state: LudoState, playerId: string, action: Record<string, unknown>, _ctx: GameContext): ActionOutcome {
    if (state.winnerId) {
      return { error: '对局已结束' };
    }

    const currentPlayer = state.players[state.currentTurnIndex];
    if (!currentPlayer || currentPlayer.playerId !== playerId) {
      return { error: '还没轮到你行动' };
    }

    const colorName = COLOR_NAMES[currentPlayer.colorIndex];
    const type = typeof action.type === 'string' ? action.type : '';

    if (type === 'roll') {
      if (state.phase !== 'roll') {
        return { error: '已经掷过骰子了，请选择一架飞机移动' };
      }

      const dice = crypto.randomInt(1, 7);
      state.dice = dice;
      state.rollSeq += 1;

      if (dice === 6) {
        state.consecutiveSixes += 1;
        if (state.consecutiveSixes >= 3) {
          state.lastMove = null;
          advanceTurn(state);
          const nextP = state.players[state.currentTurnIndex];
          state.lastEvent = `${colorName}连续掷出 3 个 6，跳过回合！轮到 ${COLOR_NAMES[nextP.colorIndex]}`;
          return { changed: true };
        }
      }

      const movable = getMovablePlanes(currentPlayer, dice, state.takeoffMode);
      if (movable.length === 0) {
        state.lastMove = null;
        advanceTurn(state);
        const nextP = state.players[state.currentTurnIndex];
        state.lastEvent = `${colorName}掷出 ${dice} 点，无可移动飞机，换 ${COLOR_NAMES[nextP.colorIndex]} 掷骰`;
        return { changed: true };
      }

      state.movablePlanes = movable;
      state.phase = 'move';
      state.lastEvent = `${colorName}掷出 ${dice} 点，请选择飞机起飞或前进`;
      return { changed: true };
    }

    if (type === 'move') {
      if (state.phase !== 'move' || state.dice === null) {
        return { error: '请先掷骰子' };
      }
      const planeIndex = Number(action.planeIndex);
      if (!Number.isInteger(planeIndex) || !state.movablePlanes.includes(planeIndex)) {
        return { error: '该飞机当前无法移动' };
      }

      const dice = state.dice;
      const from = currentPlayer.planes[planeIndex];
      const sim = simulateMove(state, state.currentTurnIndex, planeIndex, dice);

      // Apply move & captures
      currentPlayer.planes[planeIndex] = sim.finalProgress;
      const capturedDesc: string[] = [];
      for (const cap of sim.capturedTargets) {
        state.players[cap.playerIdx].planes[cap.planeIdx] = -1;
        capturedDesc.push(`${cap.colorName}${cap.planeIdx + 1}号机`);
      }

      state.lastMove = {
        playerId: currentPlayer.playerId,
        colorIndex: currentPlayer.colorIndex,
        planeIndex,
        from,
        to: sim.finalProgress,
        jumped: sim.jumped,
        shortcut: sim.shortcut,
        captured: capturedDesc.length > 0 ? capturedDesc : undefined,
        bounced: sim.bounced,
      };

      const notes: string[] = [];
      if (from === -1) {
        notes.push(`${colorName}掷出 ${dice}，${planeIndex + 1}号机起飞`);
      } else {
        notes.push(`${colorName}掷出 ${dice}，移动${planeIndex + 1}号机`);
      }
      if (sim.jumped && sim.shortcut) {
        notes.push('同色跳跃并触发飞跃航线！');
      } else if (sim.shortcut) {
        notes.push('触发飞跃航线直飞！');
      } else if (sim.jumped) {
        notes.push('触发同色跳跃 +4 格！');
      }
      if (sim.bounced) {
        notes.push('点数超出终点折返');
      }
      if (sim.finalProgress === GOAL_PROGRESS) {
        notes.push('抵达终点！');
      }
      if (capturedDesc.length > 0) {
        notes.push(`撞回 ${capturedDesc.join('、')}！`);
      } else if (sim.blockedStack) {
        notes.push('敌方双机叠防未被撞回');
      }

      // Check victory
      const allFinished = currentPlayer.planes.every((p) => p === GOAL_PROGRESS);
      if (allFinished) {
        state.winnerId = currentPlayer.playerId;
        state.phase = 'roll';
        state.movablePlanes = [];
        state.lastEvent = `🎉 ${colorName}（${currentPlayer.nickname}）全部飞机抵达终点，赢得胜利！`;
        return {
          changed: true,
          finished: {
            winnerIds: [currentPlayer.playerId],
            summary: `${currentPlayer.nickname}（${colorName}）率先全机抵达终点获胜！`,
          },
        };
      }

      // Bonus roll on 6
      if (dice === 6) {
        state.phase = 'roll';
        state.movablePlanes = [];
        notes.push('掷出 6 点奖励再掷一次！');
        state.lastEvent = notes.join('，');
        return { changed: true };
      }

      advanceTurn(state);
      state.lastEvent = notes.join('，');
      return { changed: true };
    }

    return { error: '无效操作' };
  },

  onBotTick(state: LudoState, botId: string, ctx: GameContext): ActionOutcome | void {
    if (state.winnerId) return;
    const current = state.players[state.currentTurnIndex];
    if (!current || current.playerId !== botId) return;

    if (state.phase === 'roll') {
      return this.onAction(state, botId, { type: 'roll' }, ctx);
    }

    if (state.phase === 'move' && state.dice !== null && state.movablePlanes.length > 0) {
      let bestPlane = state.movablePlanes[0];
      let bestScore = -Infinity;
      for (const pIdx of state.movablePlanes) {
        const sc = scoreBotMove(state, state.currentTurnIndex, pIdx, state.dice);
        if (sc > bestScore) {
          bestScore = sc;
          bestPlane = pIdx;
        }
      }
      return this.onAction(state, botId, { type: 'move', planeIndex: bestPlane }, ctx);
    }
  },

  getStateForPlayer(state: LudoState): LudoState {
    // Public information game
    return state;
  },
};
