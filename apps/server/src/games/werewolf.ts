import type { ServerGamePlugin, GameContext, ActionOutcome } from './types.js';

export type WerewolfRole = 'wolf' | 'seer' | 'witch' | 'hunter' | 'villager';
export type WerewolfPhase =
  | 'night_wolf'
  | 'night_seer'
  | 'night_witch'
  | 'day_announce'
  | 'hunter_shot'
  | 'day_discuss'
  | 'day_vote'
  | 'finished';

export interface SeerCheckRecord {
  night: number;
  targetId: string;
  isWolf: boolean;
}

export interface WerewolfEventItem {
  id: number;
  day: number;
  kind: 'judge' | 'death' | 'peace' | 'vote' | 'hunter' | 'chat';
  playerId?: string;
  nickname?: string;
  text: string;
  createdAt: number;
}

export interface DayVoteSummary {
  day: number;
  votes: Record<string, string>; // voterId -> targetId | 'skip'
  tally: Record<string, number>;
  exiledId: string | null;
  note: string;
}

export interface WerewolfState {
  phase: WerewolfPhase;
  dayNumber: number;
  nightSeconds: number;
  playerOrder: string[];
  roles: Record<string, WerewolfRole>;
  alive: Record<string, boolean>;
  // Night transient secrets
  wolfVotes: Record<string, string>;
  tonightWolfTarget: string | null;
  seerChecks: SeerCheckRecord[];
  seerCheckedTonight: boolean;
  witchHealLeft: boolean;
  witchPoisonLeft: boolean;
  witchActedTonight: boolean;
  witchSavedTonight: boolean;
  witchPoisonTarget: string | null;
  // Hunter & day state
  lastNightDeaths: string[];
  pendingHunterId: string | null;
  hunterAfterPhase: 'day_discuss' | 'night_wolf' | null;
  readyVoteIds: string[];
  dayVotes: Record<string, string>;
  lastVoteSummary: DayVoteSummary | null;
  // Public log
  events: WerewolfEventItem[];
  nextEventId: number;
  // Timing & end
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  finished: boolean;
  winnerSide: 'good' | 'wolf' | null;
}

const DECOY_NIGHT_MS = 5_000;
const SEER_RESULT_READ_MS = 3_500;
const DAY_ANNOUNCE_MS = 5_000;
const HUNTER_SHOT_MS = 20_000;
const DAY_DISCUSS_MS = 90_000;
const DAY_VOTE_MS = 30_000;
const MAX_EVENTS = 80;

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildRoleDeck(playerCount: number): WerewolfRole[] {
  if (playerCount <= 5) {
    const base: WerewolfRole[] = ['wolf', 'seer', 'witch', 'villager', 'villager'];
    return base.slice(0, playerCount);
  }
  const wolfCount = playerCount <= 7 ? 2 : playerCount <= 9 ? 3 : 4;
  const roles: WerewolfRole[] = [];
  for (let i = 0; i < wolfCount; i++) roles.push('wolf');
  roles.push('seer', 'witch', 'hunter');
  while (roles.length < playerCount) {
    roles.push('villager');
  }
  return roles;
}

function getNickname(ctx: GameContext, playerId: string): string {
  return ctx.players.find((p) => p.playerId === playerId)?.nickname ?? '玩家';
}

function getAliveIds(state: WerewolfState): string[] {
  return state.playerOrder.filter((id) => state.alive[id]);
}

function getAliveByRole(state: WerewolfState, role: WerewolfRole): string[] {
  return state.playerOrder.filter((id) => state.alive[id] && state.roles[id] === role);
}

function pushEvent(
  state: WerewolfState,
  item: Omit<WerewolfEventItem, 'id' | 'day' | 'createdAt'>,
  now: number
): void {
  state.events.push({
    ...item,
    id: state.nextEventId++,
    day: state.dayNumber,
    createdAt: now,
  });
  if (state.events.length > MAX_EVENTS) {
    state.events.splice(0, state.events.length - MAX_EVENTS);
  }
}

function checkVictory(state: WerewolfState, ctx: GameContext): ActionOutcome | null {
  const alive = getAliveIds(state);
  const aliveWolves = alive.filter((id) => state.roles[id] === 'wolf');
  const aliveGood = alive.filter((id) => state.roles[id] !== 'wolf');

  if (aliveWolves.length === 0) {
    state.phase = 'finished';
    state.finished = true;
    state.winnerSide = 'good';
    state.phaseEndsAt = ctx.now;
    state.phaseDurationMs = 0;
    pushEvent(state, { kind: 'judge', text: '🏆 所有狼人已出局，好人阵营获胜！' }, ctx.now);
    const winnerIds = state.playerOrder.filter((id) => state.roles[id] !== 'wolf');
    return {
      changed: true,
      finished: {
        winnerIds,
        summary: '好人阵营获胜！成功驱逐所有狼人',
      },
    };
  }

  if (aliveWolves.length >= aliveGood.length) {
    state.phase = 'finished';
    state.finished = true;
    state.winnerSide = 'wolf';
    state.phaseEndsAt = ctx.now;
    state.phaseDurationMs = 0;
    pushEvent(state, { kind: 'judge', text: '🐺 狼人数量已达控场，狼人阵营获胜！' }, ctx.now);
    const winnerIds = state.playerOrder.filter((id) => state.roles[id] === 'wolf');
    return {
      changed: true,
      finished: {
        winnerIds,
        summary: '狼人阵营获胜！夜幕彻底笼罩村庄',
      },
    };
  }

  return null;
}

function startNightWolf(state: WerewolfState, ctx: GameContext): void {
  state.phase = 'night_wolf';
  state.wolfVotes = {};
  state.tonightWolfTarget = null;
  state.seerCheckedTonight = false;
  state.witchActedTonight = false;
  state.witchSavedTonight = false;
  state.witchPoisonTarget = null;
  state.readyVoteIds = [];
  state.dayVotes = {};

  // Give +5s on Night 1 so everyone can peek at their role card calmly
  const durationMs = (state.nightSeconds + (state.dayNumber === 1 ? 5 : 0)) * 1000;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = durationMs;
  state.phaseEndsAt = ctx.now + durationMs;

  pushEvent(
    state,
    { kind: 'judge', text: `🌙 第 ${state.dayNumber} 夜降临，天黑请闭眼...` },
    ctx.now
  );
}

function resolveWolfAndStartSeer(state: WerewolfState, ctx: GameContext): void {
  const tally: Record<string, number> = {};
  for (const targetId of Object.values(state.wolfVotes)) {
    if (state.alive[targetId]) {
      tally[targetId] = (tally[targetId] ?? 0) + 1;
    }
  }
  const entries = Object.entries(tally);
  if (entries.length > 0) {
    let max = 0;
    for (const [, c] of entries) if (c > max) max = c;
    const tops = entries.filter(([, c]) => c === max).map(([id]) => id);
    state.tonightWolfTarget = tops[Math.floor(Math.random() * tops.length)];
  } else {
    state.tonightWolfTarget = null;
  }

  state.phase = 'night_seer';
  state.seerCheckedTonight = false;
  const seerAlive = getAliveByRole(state, 'seer').length > 0;
  const durationMs = seerAlive ? state.nightSeconds * 1000 : DECOY_NIGHT_MS;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = durationMs;
  state.phaseEndsAt = ctx.now + durationMs;
}

function startNightWitch(state: WerewolfState, ctx: GameContext): void {
  state.phase = 'night_witch';
  state.witchActedTonight = false;
  const witchAlive = getAliveByRole(state, 'witch').length > 0;
  const hasAnyPotion = state.witchHealLeft || state.witchPoisonLeft;
  const durationMs = witchAlive && hasAnyPotion ? state.nightSeconds * 1000 : DECOY_NIGHT_MS;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = durationMs;
  state.phaseEndsAt = ctx.now + durationMs;
}

function resolveNightAndEnterDawn(state: WerewolfState, ctx: GameContext): ActionOutcome {
  const wolfKilledId =
    state.tonightWolfTarget && !state.witchSavedTonight ? state.tonightWolfTarget : null;
  const poisonKilledId = state.witchPoisonTarget ?? null;

  const deathSet = new Set<string>();
  if (wolfKilledId && state.alive[wolfKilledId]) deathSet.add(wolfKilledId);
  if (poisonKilledId && state.alive[poisonKilledId]) deathSet.add(poisonKilledId);

  // Order by seat index so death order never leaks wolf vs poison!
  const deaths = state.playerOrder.filter((id) => deathSet.has(id));
  for (const id of deaths) {
    state.alive[id] = false;
  }
  state.lastNightDeaths = deaths;

  if (deaths.length === 0) {
    pushEvent(
      state,
      { kind: 'peace', text: `☀️ 第 ${state.dayNumber} 天天亮了，昨晚是平安夜！` },
      ctx.now
    );
  } else {
    const names = deaths.map((id) => getNickname(ctx, id)).join('、');
    pushEvent(
      state,
      { kind: 'death', text: `☀️ 第 ${state.dayNumber} 天天亮了，昨晚倒牌的玩家是：${names}` },
      ctx.now
    );
  }

  // Hunter shoots ONLY if killed by wolf (not poisoned!)
  const hunterDiedByWolf = deaths.find(
    (id) => state.roles[id] === 'hunter' && id !== poisonKilledId
  );

  // Clear night scratch secrets before dawn
  state.wolfVotes = {};
  state.tonightWolfTarget = null;
  state.witchSavedTonight = false;
  state.witchPoisonTarget = null;

  if (hunterDiedByWolf) {
    // Let Hunter shoot before final win check (unless wolves are already 0)
    const aliveWolves = getAliveByRole(state, 'wolf');
    if (aliveWolves.length === 0) {
      const win = checkVictory(state, ctx);
      if (win) return win;
    }
    state.pendingHunterId = hunterDiedByWolf;
    state.hunterAfterPhase = 'day_discuss';
    state.phase = 'day_announce';
    state.phaseStartedAt = ctx.now;
    state.phaseDurationMs = 3_500;
    state.phaseEndsAt = ctx.now + 3_500;
    return { changed: true };
  }

  const win = checkVictory(state, ctx);
  if (win) return win;

  state.phase = 'day_announce';
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = DAY_ANNOUNCE_MS;
  state.phaseEndsAt = ctx.now + DAY_ANNOUNCE_MS;
  return { changed: true };
}

function enterHunterShot(state: WerewolfState, ctx: GameContext): void {
  state.phase = 'hunter_shot';
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = HUNTER_SHOT_MS;
  state.phaseEndsAt = ctx.now + HUNTER_SHOT_MS;
  const hunterName = state.pendingHunterId ? getNickname(ctx, state.pendingHunterId) : '猎人';
  pushEvent(
    state,
    { kind: 'hunter', text: `🔫 猎人 ${hunterName} 触发临终技能，正在选择开枪目标...` },
    ctx.now
  );
}

function enterDayDiscuss(state: WerewolfState, ctx: GameContext): void {
  state.phase = 'day_discuss';
  state.readyVoteIds = [];
  state.dayVotes = {};
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = DAY_DISCUSS_MS;
  state.phaseEndsAt = ctx.now + DAY_DISCUSS_MS;
  pushEvent(
    state,
    { kind: 'judge', text: `💬 第 ${state.dayNumber} 天自由讨论阶段开始，请推理发言！` },
    ctx.now
  );
}

function enterDayVote(state: WerewolfState, ctx: GameContext): void {
  state.phase = 'day_vote';
  state.dayVotes = {};
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = DAY_VOTE_MS;
  state.phaseEndsAt = ctx.now + DAY_VOTE_MS;
  pushEvent(
    state,
    { kind: 'vote', text: `🗳️ 进入放逐投票！存活玩家请在 ${DAY_VOTE_MS / 1000} 秒内选择放逐目标或弃票。` },
    ctx.now
  );
}

function finishHunterStep(state: WerewolfState, ctx: GameContext): ActionOutcome {
  const after = state.hunterAfterPhase ?? 'day_discuss';
  state.pendingHunterId = null;
  state.hunterAfterPhase = null;

  const win = checkVictory(state, ctx);
  if (win) return win;

  if (after === 'night_wolf') {
    state.dayNumber += 1;
    startNightWolf(state, ctx);
  } else {
    enterDayDiscuss(state, ctx);
  }
  return { changed: true };
}

function resolveDayVote(state: WerewolfState, ctx: GameContext): ActionOutcome {
  const tally: Record<string, number> = {};
  for (const target of Object.values(state.dayVotes)) {
    if (target === 'skip') continue;
    if (state.alive[target]) {
      tally[target] = (tally[target] ?? 0) + 1;
    }
  }

  const entries = Object.entries(tally);
  let maxVotes = 0;
  for (const [, count] of entries) {
    if (count > maxVotes) maxVotes = count;
  }
  const topIds = maxVotes > 0 ? entries.filter(([, c]) => c === maxVotes).map(([id]) => id) : [];

  if (topIds.length !== 1) {
    const note =
      maxVotes === 0
        ? '本轮全员弃票，无人被放逐。'
        : `出现平票（最高 ${maxVotes} 票），无人被放逐。`;
    state.lastVoteSummary = {
      day: state.dayNumber,
      votes: { ...state.dayVotes },
      tally,
      exiledId: null,
      note,
    };
    pushEvent(state, { kind: 'vote', text: `⚖️ ${note}` }, ctx.now);
    const win = checkVictory(state, ctx);
    if (win) return win;

    state.dayNumber += 1;
    startNightWolf(state, ctx);
    return { changed: true };
  }

  const exiledId = topIds[0];
  const exiledName = getNickname(ctx, exiledId);
  state.alive[exiledId] = false;

  const note = `${exiledName} 获得 ${maxVotes} 票被放逐出局！`;
  state.lastVoteSummary = {
    day: state.dayNumber,
    votes: { ...state.dayVotes },
    tally,
    exiledId,
    note,
  };
  pushEvent(state, { kind: 'death', text: `🗳️ ${note}` }, ctx.now);

  if (state.roles[exiledId] === 'hunter') {
    const aliveWolves = getAliveByRole(state, 'wolf');
    if (aliveWolves.length === 0) {
      const win = checkVictory(state, ctx);
      if (win) return win;
    }
    state.pendingHunterId = exiledId;
    state.hunterAfterPhase = 'night_wolf';
    enterHunterShot(state, ctx);
    return { changed: true };
  }

  const win = checkVictory(state, ctx);
  if (win) return win;

  state.dayNumber += 1;
  startNightWolf(state, ctx);
  return { changed: true };
}

export const werewolfPlugin: ServerGamePlugin<WerewolfState> = {
  id: 'werewolf',
  tickMs: 500,

  createInitialState(ctx: GameContext): WerewolfState {
    const rawNight = Number(ctx.options.nightSeconds);
    const nightSeconds = rawNight === 20 || rawNight === 25 || rawNight === 35 ? rawNight : 25;

    const playerOrder = ctx.players.map((p) => p.playerId);
    const deck = shuffle(buildRoleDeck(playerOrder.length));

    const roles: Record<string, WerewolfRole> = {};
    const alive: Record<string, boolean> = {};
    playerOrder.forEach((pid, idx) => {
      roles[pid] = deck[idx] ?? 'villager';
      alive[pid] = true;
    });

    const state: WerewolfState = {
      phase: 'night_wolf',
      dayNumber: 1,
      nightSeconds,
      playerOrder,
      roles,
      alive,
      wolfVotes: {},
      tonightWolfTarget: null,
      seerChecks: [],
      seerCheckedTonight: false,
      witchHealLeft: true,
      witchPoisonLeft: true,
      witchActedTonight: false,
      witchSavedTonight: false,
      witchPoisonTarget: null,
      lastNightDeaths: [],
      pendingHunterId: null,
      hunterAfterPhase: null,
      readyVoteIds: [],
      dayVotes: {},
      lastVoteSummary: null,
      events: [],
      nextEventId: 1,
      phaseStartedAt: ctx.now,
      phaseEndsAt: ctx.now + (nightSeconds + 5) * 1000,
      phaseDurationMs: (nightSeconds + 5) * 1000,
      finished: false,
      winnerSide: null,
    };

    const wolfCount = Object.values(roles).filter((r) => r === 'wolf').length;
    const hasHunter = Object.values(roles).includes('hunter');
    pushEvent(
      state,
      {
        kind: 'judge',
        text: `🎭 轻法官已就位！本局共 ${playerOrder.length} 人：${wolfCount} 狼人、预言家、女巫${
          hasHunter ? '、猎人' : ''
        }及平民。请按住查看你的身份卡。`,
      },
      ctx.now
    );

    startNightWolf(state, ctx);
    return state;
  },

  onAction(
    state: WerewolfState,
    playerId: string,
    action: Record<string, unknown>,
    ctx: GameContext
  ): ActionOutcome {
    if (state.finished) return { error: '游戏已结束' };
    const type = String(action.type ?? '');
    const seat = ctx.players.find((p) => p.playerId === playerId);
    const isHost = Boolean(seat?.isHost);
    const myRole = state.roles[playerId];
    if (!myRole) return { error: '你不在本局对局中' };
    const isAlive = Boolean(state.alive[playerId]);

    // 1. Wolf Kill
    if (type === 'wolf_kill') {
      if (state.phase !== 'night_wolf') return { error: '当前不是狼人行动时间' };
      if (!isAlive || myRole !== 'wolf') return { error: '只有存活的狼人才能执行袭击' };

      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (!targetId || !state.alive[targetId]) {
        return { error: '请选择一名存活玩家作为袭击目标' };
      }

      state.wolfVotes[playerId] = targetId;

      const aliveWolves = getAliveByRole(state, 'wolf');
      const connectedWolves = aliveWolves.filter(
        (id) => ctx.players.find((p) => p.playerId === id)?.connected !== false
      );
      const requiredWolves = connectedWolves.length > 0 ? connectedWolves : aliveWolves;

      const allVoted = requiredWolves.every((id) => Boolean(state.wolfVotes[id]));
      const uniqueTargets = new Set(requiredWolves.map((id) => state.wolfVotes[id]));

      if (allVoted && uniqueTargets.size === 1) {
        resolveWolfAndStartSeer(state, ctx);
      }
      return { changed: true };
    }

    // 2. Seer Check
    if (type === 'seer_check') {
      if (state.phase !== 'night_seer') return { error: '当前不是预言家验人时间' };
      if (!isAlive || myRole !== 'seer') return { error: '只有存活的预言家可以查验' };
      if (state.seerCheckedTonight) return { error: '今晚你已经查验过了' };

      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (!targetId || !state.alive[targetId] || targetId === playerId) {
        return { error: '请选择一名其他存活玩家进行查验' };
      }

      state.seerCheckedTonight = true;
      state.seerChecks.push({
        night: state.dayNumber,
        targetId,
        isWolf: state.roles[targetId] === 'wolf',
      });

      // Keep a brief window so seer clearly reads the result
      state.phaseStartedAt = ctx.now;
      state.phaseDurationMs = SEER_RESULT_READ_MS;
      state.phaseEndsAt = ctx.now + SEER_RESULT_READ_MS;
      return { changed: true };
    }

    if (type === 'seer_done') {
      if (state.phase !== 'night_seer') return { error: '当前不是预言家阶段' };
      if (!isAlive || myRole !== 'seer' || !state.seerCheckedTonight) {
        return { error: '请先查验一名玩家' };
      }
      startNightWitch(state, ctx);
      return { changed: true };
    }

    // 3. Witch Action / Skip
    if (type === 'witch_action') {
      if (state.phase !== 'night_witch') return { error: '当前不是女巫行动时间' };
      if (!isAlive || myRole !== 'witch') return { error: '只有存活的女巫可以使用药水' };
      if (state.witchActedTonight) return { error: '今晚已行动' };

      const save = Boolean(action.save);
      const poisonTargetId =
        typeof action.poisonTargetId === 'string' && action.poisonTargetId.trim()
          ? action.poisonTargetId.trim()
          : '';

      if (save && poisonTargetId) {
        return { error: '同一晚不能同时使用解药和毒药' };
      }

      if (save) {
        if (!state.witchHealLeft) return { error: '解药已经用完了' };
        if (!state.tonightWolfTarget) return { error: '今晚无人被袭击，无需使用解药' };
        state.witchSavedTonight = true;
        state.witchHealLeft = false;
      } else if (poisonTargetId) {
        if (!state.witchPoisonLeft) return { error: '毒药已经用完了' };
        if (!state.alive[poisonTargetId] || poisonTargetId === playerId) {
          return { error: '请选择一名其他存活玩家作为毒药目标' };
        }
        state.witchPoisonTarget = poisonTargetId;
        state.witchPoisonLeft = false;
      }

      state.witchActedTonight = true;
      return resolveNightAndEnterDawn(state, ctx);
    }

    if (type === 'witch_skip') {
      if (state.phase !== 'night_witch') return { error: '当前不是女巫行动时间' };
      if (!isAlive || myRole !== 'witch') return { error: '只有存活的女巫可以操作' };
      state.witchActedTonight = true;
      return resolveNightAndEnterDawn(state, ctx);
    }

    // 4. Day Announce skip by host
    if (type === 'next_phase') {
      if (!isHost) return { error: '仅房主可推进阶段' };
      if (state.phase === 'day_announce') {
        if (state.pendingHunterId) {
          enterHunterShot(state, ctx);
        } else {
          enterDayDiscuss(state, ctx);
        }
        return { changed: true };
      }
      return { error: '当前阶段不可跳过' };
    }

    // 5. Hunter Shot
    if (type === 'hunter_shoot') {
      if (state.phase !== 'hunter_shot') return { error: '当前不是猎人开枪阶段' };
      if (playerId !== state.pendingHunterId) return { error: '只有触发技能的猎人可以开枪' };

      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (!targetId || !state.alive[targetId]) {
        return { error: '请选择一名存活玩家作为开枪目标' };
      }

      state.alive[targetId] = false;
      pushEvent(
        state,
        {
          kind: 'hunter',
          text: `💥 猎人 ${getNickname(ctx, playerId)} 开枪带走了 ${getNickname(ctx, targetId)}！`,
        },
        ctx.now
      );
      return finishHunterStep(state, ctx);
    }

    if (type === 'hunter_skip') {
      if (state.phase !== 'hunter_shot') return { error: '当前不是猎人开枪阶段' };
      if (playerId !== state.pendingHunterId) return { error: '只有触发技能的猎人可以操作' };
      pushEvent(
        state,
        { kind: 'hunter', text: `🔫 猎人 ${getNickname(ctx, playerId)} 选择压枪不带人。` },
        ctx.now
      );
      return finishHunterStep(state, ctx);
    }

    // 6. Day Discuss: Chat / Ready Vote / Host Start Vote
    if (type === 'chat') {
      if (state.phase !== 'day_discuss') return { error: '仅白天讨论阶段可在场上发言' };
      if (!isAlive) return { error: '已出局玩家请保持沉默' };
      const text = typeof action.text === 'string' ? action.text.trim().slice(0, 100) : '';
      if (!text) return { error: '发言内容不能为空' };
      pushEvent(
        state,
        {
          kind: 'chat',
          playerId,
          nickname: seat?.nickname ?? '玩家',
          text,
        },
        ctx.now
      );
      return { changed: true };
    }

    if (type === 'ready_vote') {
      if (state.phase !== 'day_discuss') return { error: '当前不在讨论阶段' };
      if (!isAlive) return { error: '已出局玩家不能发起投票' };
      if (!state.readyVoteIds.includes(playerId)) {
        state.readyVoteIds.push(playerId);
      }
      const aliveCount = getAliveIds(state).length;
      if (state.readyVoteIds.length > aliveCount / 2) {
        enterDayVote(state, ctx);
      }
      return { changed: true };
    }

    if (type === 'start_vote') {
      if (state.phase !== 'day_discuss') return { error: '当前不在讨论阶段' };
      if (!isHost) return { error: '仅房主可立即开启放逐投票' };
      enterDayVote(state, ctx);
      return { changed: true };
    }

    // 7. Day Exile Vote
    if (type === 'vote') {
      if (state.phase !== 'day_vote') return { error: '当前不在放逐投票阶段' };
      if (!isAlive) return { error: '已出局玩家不能投票' };

      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (targetId !== 'skip') {
        if (!targetId || !state.alive[targetId]) {
          return { error: '请选择一名存活玩家或选择弃票' };
        }
      }

      state.dayVotes[playerId] = targetId;

      const alive = getAliveIds(state);
      const connectedAlive = alive.filter(
        (id) => ctx.players.find((p) => p.playerId === id)?.connected !== false
      );
      const required = connectedAlive.length > 0 ? connectedAlive : alive;

      if (required.every((id) => Boolean(state.dayVotes[id]))) {
        return resolveDayVote(state, ctx);
      }
      return { changed: true };
    }

    return { error: '未知操作' };
  },

  onTick(state: WerewolfState, _dtMs: number, ctx: GameContext): ActionOutcome | void {
    if (state.finished) return;
    if (ctx.now < state.phaseEndsAt) return;

    if (state.phase === 'night_wolf') {
      resolveWolfAndStartSeer(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'night_seer') {
      startNightWitch(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'night_witch') {
      return resolveNightAndEnterDawn(state, ctx);
    }

    if (state.phase === 'day_announce') {
      if (state.pendingHunterId) {
        enterHunterShot(state, ctx);
      } else {
        enterDayDiscuss(state, ctx);
      }
      return { changed: true };
    }

    if (state.phase === 'hunter_shot') {
      const hunterName = state.pendingHunterId ? getNickname(ctx, state.pendingHunterId) : '猎人';
      pushEvent(
        state,
        { kind: 'hunter', text: `🔫 猎人 ${hunterName} 超时未开枪。` },
        ctx.now
      );
      return finishHunterStep(state, ctx);
    }

    if (state.phase === 'day_discuss') {
      enterDayVote(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'day_vote') {
      return resolveDayVote(state, ctx);
    }
  },

  getStateForPlayer(state: WerewolfState, playerId: string | null, ctx: GameContext) {
    const isNight =
      state.phase === 'night_wolf' ||
      state.phase === 'night_seer' ||
      state.phase === 'night_witch';

    const myRole = playerId ? state.roles[playerId] ?? null : null;
    const myAlive = playerId ? Boolean(state.alive[playerId]) : false;

    // STRICT PRIVATE STATE ISOLATION:
    // Spectators receive privateInfo: null until game finishes.
    // Seated players ONLY see their own role & role-specific secrets.
    const privateInfo =
      playerId && myRole
        ? {
            myRole,
            myAlive,
            fellowWolves:
              myRole === 'wolf'
                ? state.playerOrder.filter((id) => state.roles[id] === 'wolf')
                : null,
            wolfPicks:
              myRole === 'wolf' && state.phase === 'night_wolf'
                ? { ...state.wolfVotes }
                : null,
            seerChecks: myRole === 'seer' ? [...state.seerChecks] : null,
            seerCheckedTonight: myRole === 'seer' ? state.seerCheckedTonight : false,
            witchState:
              myRole === 'witch'
                ? {
                    healLeft: state.witchHealLeft,
                    poisonLeft: state.witchPoisonLeft,
                    actedTonight: state.witchActedTonight,
                    // Witch ONLY sees tonight's wolf attack victim during night_witch if heal potion is unused
                    tonightAttackTarget:
                      state.phase === 'night_witch' && state.witchHealLeft
                        ? state.tonightWolfTarget
                        : null,
                  }
                : null,
            myDayVote: state.dayVotes[playerId] ?? null,
          }
        : null;

    return {
      phase: state.phase,
      isNight,
      dayNumber: state.dayNumber,
      phaseStartedAt: state.phaseStartedAt,
      phaseEndsAt: state.phaseEndsAt,
      phaseDurationMs: state.phaseDurationMs,
      serverNow: ctx.now,
      players: state.playerOrder.map((id) => ({
        playerId: id,
        alive: Boolean(state.alive[id]),
      })),
      events: state.events,
      lastNightDeaths: state.lastNightDeaths,
      lastVoteSummary: state.lastVoteSummary,
      readyVoteIds: state.readyVoteIds,
      votedIds: state.phase === 'day_vote' ? Object.keys(state.dayVotes) : [],
      // Only expose pendingHunterId once hunter_shot phase begins
      pendingHunterId: state.phase === 'hunter_shot' ? state.pendingHunterId : null,
      finished: state.finished,
      winnerSide: state.winnerSide,
      privateInfo,
      reveal: state.finished
        ? {
            winnerSide: state.winnerSide,
            roles: { ...state.roles },
          }
        : null,
    };
  },
};
