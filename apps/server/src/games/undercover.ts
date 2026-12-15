import type { ServerGamePlugin, GameContext, ActionOutcome } from './types.js';

export type UndercoverRole = 'civilian' | 'spy' | 'blank';
export type UndercoverPhase =
  | 'viewing'
  | 'speaking'
  | 'voting'
  | 'pk_vote'
  | 'round_result'
  | 'finished';

export interface UndercoverPlayerSecret {
  playerId: string;
  role: UndercoverRole;
  word: string | null;
  alive: boolean;
  eliminatedRound: number | null;
}

export interface UndercoverClue {
  id: number;
  round: number;
  playerId: string;
  nickname: string;
  text: string;
  isPk?: boolean;
  isVerbal?: boolean;
  createdAt: number;
}

export interface UndercoverVoteRecord {
  round: number;
  isPk: boolean;
  votes: Record<string, string>; // voterId -> targetId
  tally: Record<string, number>; // targetId -> count
  eliminatedId: string | null;
  note: string;
}

export interface UndercoverState {
  phase: UndercoverPhase;
  round: number;
  category: string;
  civilianWord: string;
  spyWord: string;
  includeBlank: boolean;
  playerOrder: string[];
  secrets: Record<string, UndercoverPlayerSecret>;
  viewedReadyIds: string[];
  speakOrder: string[];
  speakerIndex: number;
  spokenIds: string[];
  clues: UndercoverClue[];
  nextClueId: number;
  votes: Record<string, string>;
  pkCandidates: string[];
  pkEligibleVoters: string[];
  lastVoteResult: UndercoverVoteRecord | null;
  voteHistory: UndercoverVoteRecord[];
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  finished: boolean;
  winnerSide: 'civilian' | 'spy' | 'blank' | 'undercover' | null;
}

const VIEWING_MS = 12_000;
const SPEAKER_TURN_MS = 60_000;
const VOTING_MS = 30_000;
const PK_VOTING_MS = 25_000;
const ROUND_RESULT_MS = 4_500;

const FALLBACK_PAIRS: Array<{ category: string; primary: string; secondary: string }> = [
  { category: '饮品', primary: '奶茶', secondary: '咖啡' },
  { category: '美食', primary: '饺子', secondary: '馄饨' },
  { category: '美食', primary: '火锅', secondary: '麻辣烫' },
  { category: '日常', primary: '雨伞', secondary: '雨衣' },
  { category: '科技', primary: '微信', secondary: 'QQ' },
  { category: '动物', primary: '哈士奇', secondary: '萨摩耶' },
];

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickWordPair(ctx: GameContext): { category: string; civilianWord: string; spyWord: string } {
  const rows = ctx.db.listWords('undercover').filter(
    (w) => w.primaryText.trim().length > 0 && (w.secondaryText?.trim().length ?? 0) > 0
  );
  const pool =
    rows.length > 0
      ? rows.map((r) => ({
          category: r.category.trim() || '聚会',
          primary: r.primaryText.trim(),
          secondary: (r.secondaryText ?? '').trim(),
        }))
      : FALLBACK_PAIRS;

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  // Randomly swap civilian vs spy word 50% of the time so familiar pairs stay fresh
  const swap = Math.random() < 0.5;
  return {
    category: chosen.category,
    civilianWord: swap ? chosen.secondary : chosen.primary,
    spyWord: swap ? chosen.primary : chosen.secondary,
  };
}

function getAliveIds(state: UndercoverState): string[] {
  return state.playerOrder.filter((id) => state.secrets[id]?.alive);
}

function startSpeakingRound(state: UndercoverState, ctx: GameContext): void {
  const alive = getAliveIds(state);
  // Rotate starting speaker each round for fairness
  const offset = alive.length > 0 ? (state.round - 1) % alive.length : 0;
  state.speakOrder = [...alive.slice(offset), ...alive.slice(0, offset)];
  state.speakerIndex = 0;
  state.spokenIds = [];
  state.votes = {};
  state.pkCandidates = [];
  state.pkEligibleVoters = [];
  state.phase = 'speaking';
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = SPEAKER_TURN_MS;
  state.phaseEndsAt = ctx.now + SPEAKER_TURN_MS;
}

function startVotingPhase(state: UndercoverState, ctx: GameContext): void {
  state.phase = 'voting';
  state.votes = {};
  state.pkCandidates = [];
  state.pkEligibleVoters = [];
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = VOTING_MS;
  state.phaseEndsAt = ctx.now + VOTING_MS;
}

function startPkVotingPhase(state: UndercoverState, candidates: string[], ctx: GameContext): void {
  const alive = getAliveIds(state);
  const nonPk = alive.filter((id) => !candidates.includes(id));
  state.phase = 'pk_vote';
  state.votes = {};
  state.pkCandidates = candidates;
  state.pkEligibleVoters = nonPk.length > 0 ? nonPk : alive;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = PK_VOTING_MS;
  state.phaseEndsAt = ctx.now + PK_VOTING_MS;
}

function checkWinCondition(state: UndercoverState, ctx: GameContext): ActionOutcome | null {
  const alive = getAliveIds(state);
  const aliveCivilians = alive.filter((id) => state.secrets[id].role === 'civilian');
  const aliveSpies = alive.filter((id) => state.secrets[id].role === 'spy');
  const aliveBlanks = alive.filter((id) => state.secrets[id].role === 'blank');
  const aliveUndercoverCount = aliveSpies.length + aliveBlanks.length;

  if (aliveUndercoverCount === 0) {
    state.phase = 'finished';
    state.finished = true;
    state.winnerSide = 'civilian';
    state.phaseEndsAt = ctx.now;
    state.phaseDurationMs = 0;
    const winnerIds = state.playerOrder.filter((id) => state.secrets[id].role === 'civilian');
    return {
      changed: true,
      finished: {
        winnerIds,
        summary: `平民阵营大获全胜！平民词「${state.civilianWord}」vs 卧底词「${state.spyWord}」`,
      },
    };
  }

  if (
    aliveUndercoverCount >= aliveCivilians.length ||
    (alive.length <= 2 && aliveUndercoverCount > 0)
  ) {
    state.phase = 'finished';
    state.finished = true;
    state.phaseEndsAt = ctx.now;
    state.phaseDurationMs = 0;

    if (aliveBlanks.length > 0 && aliveSpies.length === 0) {
      state.winnerSide = 'blank';
      const winnerIds = state.playerOrder.filter((id) => state.secrets[id].role === 'blank');
      return {
        changed: true,
        finished: {
          winnerIds,
          summary: `白板极限逆袭获胜！平民词「${state.civilianWord}」vs 卧底词「${state.spyWord}」`,
        },
      };
    }

    if (aliveSpies.length > 0 && aliveBlanks.length === 0) {
      state.winnerSide = 'spy';
      const winnerIds = state.playerOrder.filter((id) => state.secrets[id].role === 'spy');
      return {
        changed: true,
        finished: {
          winnerIds,
          summary: `卧底隐藏至终局获胜！卧底词「${state.spyWord}」vs 平民词「${state.civilianWord}」`,
        },
      };
    }

    state.winnerSide = 'undercover';
    const winnerIds = state.playerOrder.filter((id) => state.secrets[id].role !== 'civilian');
    return {
      changed: true,
      finished: {
        winnerIds,
        summary: `卧底与白板阵营获胜！平民词「${state.civilianWord}」vs 卧底词「${state.spyWord}」`,
      },
    };
  }

  return null;
}

function resolveVoting(state: UndercoverState, ctx: GameContext): ActionOutcome {
  const isPk = state.phase === 'pk_vote';
  const tally: Record<string, number> = {};
  for (const targetId of Object.values(state.votes)) {
    tally[targetId] = (tally[targetId] ?? 0) + 1;
  }

  const entries = Object.entries(tally);
  if (entries.length === 0) {
    const record: UndercoverVoteRecord = {
      round: state.round,
      isPk,
      votes: { ...state.votes },
      tally,
      eliminatedId: null,
      note: '本轮无人投票，无人出局',
    };
    state.lastVoteResult = record;
    state.voteHistory.push(record);
    state.phase = 'round_result';
    state.phaseStartedAt = ctx.now;
    state.phaseDurationMs = ROUND_RESULT_MS;
    state.phaseEndsAt = ctx.now + ROUND_RESULT_MS;
    return { changed: true };
  }

  let maxVotes = 0;
  for (const [, count] of entries) {
    if (count > maxVotes) maxVotes = count;
  }
  const topIds = entries.filter(([, count]) => count === maxVotes).map(([id]) => id);

  if (topIds.length > 1) {
    if (!isPk) {
      const names = topIds
        .map((id) => ctx.players.find((p) => p.playerId === id)?.nickname ?? '玩家')
        .join('、');
      const record: UndercoverVoteRecord = {
        round: state.round,
        isPk: false,
        votes: { ...state.votes },
        tally,
        eliminatedId: null,
        note: `${names} 同获 ${maxVotes} 票平票，进入 PK 复投！`,
      };
      state.lastVoteResult = record;
      state.voteHistory.push(record);
      startPkVotingPhase(state, topIds, ctx);
      return { changed: true };
    }

    const record: UndercoverVoteRecord = {
      round: state.round,
      isPk: true,
      votes: { ...state.votes },
      tally,
      eliminatedId: null,
      note: 'PK 投票再次平票，本轮无人出局，进入下一轮发言',
    };
    state.lastVoteResult = record;
    state.voteHistory.push(record);
    state.phase = 'round_result';
    state.phaseStartedAt = ctx.now;
    state.phaseDurationMs = ROUND_RESULT_MS;
    state.phaseEndsAt = ctx.now + ROUND_RESULT_MS;
    return { changed: true };
  }

  const eliminatedId = topIds[0];
  const eliminatedName =
    ctx.players.find((p) => p.playerId === eliminatedId)?.nickname ?? '玩家';
  state.secrets[eliminatedId].alive = false;
  state.secrets[eliminatedId].eliminatedRound = state.round;

  const record: UndercoverVoteRecord = {
    round: state.round,
    isPk,
    votes: { ...state.votes },
    tally,
    eliminatedId,
    note: `${eliminatedName} 获得 ${maxVotes} 票被淘汰出局！`,
  };
  state.lastVoteResult = record;
  state.voteHistory.push(record);

  const winOutcome = checkWinCondition(state, ctx);
  if (winOutcome) return winOutcome;

  state.phase = 'round_result';
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = ROUND_RESULT_MS;
  state.phaseEndsAt = ctx.now + ROUND_RESULT_MS;
  return { changed: true };
}

function advanceSpeaker(state: UndercoverState, ctx: GameContext): void {
  state.speakerIndex += 1;
  while (
    state.speakerIndex < state.speakOrder.length &&
    !state.secrets[state.speakOrder[state.speakerIndex]]?.alive
  ) {
    state.speakerIndex += 1;
  }

  if (state.speakerIndex >= state.speakOrder.length) {
    startVotingPhase(state, ctx);
  } else {
    state.phaseStartedAt = ctx.now;
    state.phaseDurationMs = SPEAKER_TURN_MS;
    state.phaseEndsAt = ctx.now + SPEAKER_TURN_MS;
  }
}

export const undercoverPlugin: ServerGamePlugin<UndercoverState> = {
  id: 'undercover',
  tickMs: 500,

  createInitialState(ctx: GameContext): UndercoverState {
    const playerOrder = ctx.players.map((p) => p.playerId);
    const count = playerOrder.length;
    const includeBlank = Boolean(ctx.options.includeBlank) && count >= 4;
    const pair = pickWordPair(ctx);

    const spyCount = count <= 5 ? 1 : count <= 9 ? 2 : 3;
    const blankCount = includeBlank ? 1 : 0;
    const shuffled = shuffle(playerOrder);

    const secrets: Record<string, UndercoverPlayerSecret> = {};
    shuffled.forEach((pid, idx) => {
      let role: UndercoverRole = 'civilian';
      let word: string | null = pair.civilianWord;
      if (idx < spyCount) {
        role = 'spy';
        word = pair.spyWord;
      } else if (idx < spyCount + blankCount) {
        role = 'blank';
        word = null;
      }
      secrets[pid] = {
        playerId: pid,
        role,
        word,
        alive: true,
        eliminatedRound: null,
      };
    });

    return {
      phase: 'viewing',
      round: 1,
      category: pair.category,
      civilianWord: pair.civilianWord,
      spyWord: pair.spyWord,
      includeBlank,
      playerOrder,
      secrets,
      viewedReadyIds: [],
      speakOrder: [],
      speakerIndex: 0,
      spokenIds: [],
      clues: [],
      nextClueId: 1,
      votes: {},
      pkCandidates: [],
      pkEligibleVoters: [],
      lastVoteResult: null,
      voteHistory: [],
      phaseStartedAt: ctx.now,
      phaseEndsAt: ctx.now + VIEWING_MS,
      phaseDurationMs: VIEWING_MS,
      finished: false,
      winnerSide: null,
    };
  },

  onAction(
    state: UndercoverState,
    playerId: string,
    action: Record<string, unknown>,
    ctx: GameContext
  ): ActionOutcome {
    if (state.finished) return { error: '本局游戏已结束' };

    const type = String(action.type ?? '');
    const seat = ctx.players.find((p) => p.playerId === playerId);
    const isHost = Boolean(seat?.isHost);
    const mySecret = state.secrets[playerId];
    if (!mySecret) return { error: '你不在本局玩家名单中' };

    // Viewing phase actions
    if (type === 'ready_view') {
      if (state.phase !== 'viewing') return { error: '当前不在看词阶段' };
      if (!state.viewedReadyIds.includes(playerId)) {
        state.viewedReadyIds.push(playerId);
      }
      const connectedPlayers = ctx.players.filter((p) => p.connected);
      const targetPlayers = connectedPlayers.length > 0 ? connectedPlayers : ctx.players;
      if (targetPlayers.every((p) => state.viewedReadyIds.includes(p.playerId))) {
        startSpeakingRound(state, ctx);
      }
      return { changed: true };
    }

    if (type === 'start_speak' || type === 'next_phase') {
      if (!isHost) return { error: '仅房主可提前推进阶段' };
      if (state.phase === 'viewing') {
        startSpeakingRound(state, ctx);
        return { changed: true };
      }
      if (state.phase === 'round_result') {
        state.round += 1;
        startSpeakingRound(state, ctx);
        return { changed: true };
      }
      return { error: '当前阶段不支持该操作' };
    }

    if (type === 'next_round') {
      if (!isHost) return { error: '仅房主可提前进入下一轮' };
      if (state.phase !== 'round_result') return { error: '当前不在结果展示阶段' };
      state.round += 1;
      startSpeakingRound(state, ctx);
      return { changed: true };
    }

    // Speaking phase actions
    if (type === 'speak') {
      const rawText = typeof action.text === 'string' ? action.text.trim().slice(0, 80) : '';
      if (!rawText) return { error: '请输入你的词语描述' };

      if (state.phase === 'pk_vote') {
        if (!state.pkCandidates.includes(playerId)) {
          return { error: '当前仅平票 PK 玩家可补充拉票发言' };
        }
        state.clues.push({
          id: state.nextClueId++,
          round: state.round,
          playerId,
          nickname: seat?.nickname ?? '玩家',
          text: rawText,
          isPk: true,
          createdAt: ctx.now,
        });
        return { changed: true };
      }

      if (state.phase !== 'speaking') return { error: '当前不在发言阶段' };
      if (!mySecret.alive) return { error: '你已被淘汰，无法发言' };

      const currentSpeakerId = state.speakOrder[state.speakerIndex];
      if (playerId !== currentSpeakerId) {
        return { error: '请等待轮到你发言' };
      }

      state.clues.push({
        id: state.nextClueId++,
        round: state.round,
        playerId,
        nickname: seat?.nickname ?? '玩家',
        text: rawText,
        createdAt: ctx.now,
      });
      if (!state.spokenIds.includes(playerId)) {
        state.spokenIds.push(playerId);
      }
      advanceSpeaker(state, ctx);
      return { changed: true };
    }

    if (type === 'done_speak') {
      if (state.phase !== 'speaking') return { error: '当前不在发言阶段' };
      if (!mySecret.alive) return { error: '你已被淘汰' };

      const currentSpeakerId = state.speakOrder[state.speakerIndex];
      if (playerId !== currentSpeakerId && !isHost) {
        return { error: '还没轮到你发言' };
      }

      const targetSpeaker = currentSpeakerId;
      if (targetSpeaker) {
        const speakerName =
          ctx.players.find((p) => p.playerId === targetSpeaker)?.nickname ?? '玩家';
        if (!state.spokenIds.includes(targetSpeaker)) {
          state.spokenIds.push(targetSpeaker);
          state.clues.push({
            id: state.nextClueId++,
            round: state.round,
            playerId: targetSpeaker,
            nickname: speakerName,
            text: '已完成口头描述',
            isVerbal: true,
            createdAt: ctx.now,
          });
        }
      }
      advanceSpeaker(state, ctx);
      return { changed: true };
    }

    if (type === 'start_vote') {
      if (!isHost) return { error: '仅房主可直接开启投票' };
      if (state.phase !== 'speaking') return { error: '当前不在发言阶段' };
      startVotingPhase(state, ctx);
      return { changed: true };
    }

    // Voting & PK Voting actions
    if (type === 'vote') {
      if (state.phase !== 'voting' && state.phase !== 'pk_vote') {
        return { error: '当前不在投票阶段' };
      }
      if (!mySecret.alive) return { error: '已出局玩家不能投票' };

      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (!targetId || !state.secrets[targetId]?.alive) {
        return { error: '请选择一名存活玩家进行投票' };
      }
      if (targetId === playerId) {
        return { error: '不能投票给自己' };
      }

      if (state.phase === 'pk_vote') {
        if (!state.pkEligibleVoters.includes(playerId)) {
          return { error: 'PK 候选人本轮不参与投票，请等待其他玩家复投' };
        }
        if (!state.pkCandidates.includes(targetId)) {
          return { error: 'PK 阶段只能投票给平票候选人' };
        }
      }

      state.votes[playerId] = targetId;

      const expectedVoters =
        state.phase === 'pk_vote'
          ? state.pkEligibleVoters
          : getAliveIds(state);

      const connectedExpected = expectedVoters.filter(
        (id) => ctx.players.find((p) => p.playerId === id)?.connected !== false
      );
      const requiredVoters = connectedExpected.length > 0 ? connectedExpected : expectedVoters;

      if (requiredVoters.every((id) => Boolean(state.votes[id]))) {
        return resolveVoting(state, ctx);
      }

      return { changed: true };
    }

    return { error: '未知操作' };
  },

  onTick(state: UndercoverState, _dtMs: number, ctx: GameContext): ActionOutcome | void {
    if (state.finished) return;
    if (ctx.now < state.phaseEndsAt) return;

    if (state.phase === 'viewing') {
      startSpeakingRound(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'speaking') {
      const currentSpeakerId = state.speakOrder[state.speakerIndex];
      if (currentSpeakerId && !state.spokenIds.includes(currentSpeakerId)) {
        const speakerName =
          ctx.players.find((p) => p.playerId === currentSpeakerId)?.nickname ?? '玩家';
        state.spokenIds.push(currentSpeakerId);
        state.clues.push({
          id: state.nextClueId++,
          round: state.round,
          playerId: currentSpeakerId,
          nickname: speakerName,
          text: '发言超时跳过',
          isVerbal: true,
          createdAt: ctx.now,
        });
      }
      advanceSpeaker(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'voting' || state.phase === 'pk_vote') {
      return resolveVoting(state, ctx);
    }

    if (state.phase === 'round_result') {
      state.round += 1;
      startSpeakingRound(state, ctx);
      return { changed: true };
    }
  },

  getStateForPlayer(state: UndercoverState, playerId: string | null, ctx: GameContext) {
    const mySecret = playerId ? state.secrets[playerId] ?? null : null;
    const currentSpeakerId =
      state.phase === 'speaking' ? state.speakOrder[state.speakerIndex] ?? null : null;

    const spyTotal = Object.values(state.secrets).filter((s) => s.role === 'spy').length;
    const blankTotal = Object.values(state.secrets).filter((s) => s.role === 'blank').length;

    // STRICT PRIVATE STATE:
    // Before game finishes: ONLY return myWord and isBlank for seated player. Never return role or other words.
    // Spectators (playerId === null) receive myWord: null, isBlank: false until finished.
    return {
      phase: state.phase,
      round: state.round,
      includeBlank: state.includeBlank,
      spyTotal,
      blankTotal,
      phaseStartedAt: state.phaseStartedAt,
      phaseEndsAt: state.phaseEndsAt,
      phaseDurationMs: state.phaseDurationMs,
      serverNow: ctx.now,
      players: state.playerOrder.map((id) => ({
        playerId: id,
        alive: state.secrets[id].alive,
        eliminatedRound: state.secrets[id].eliminatedRound,
      })),
      viewedReadyIds: state.viewedReadyIds,
      speakOrder: state.speakOrder,
      currentSpeakerId,
      spokenIds: state.spokenIds,
      clues: state.clues,
      votedIds: Object.keys(state.votes),
      myVote: playerId ? state.votes[playerId] ?? null : null,
      pkCandidates: state.pkCandidates,
      pkEligibleVoters: state.pkEligibleVoters,
      lastVoteResult: state.lastVoteResult,
      finished: state.finished,
      // Personal secret slice (role NEVER exposed until finished!)
      myWord: mySecret ? mySecret.word : null,
      isBlank: mySecret ? mySecret.role === 'blank' : false,
      myAlive: mySecret ? mySecret.alive : false,
      // Full reveal ONLY when game is finished
      reveal: state.finished
        ? {
            category: state.category,
            civilianWord: state.civilianWord,
            spyWord: state.spyWord,
            winnerSide: state.winnerSide,
            roles: Object.fromEntries(
              state.playerOrder.map((id) => [
                id,
                {
                  role: state.secrets[id].role,
                  word: state.secrets[id].word,
                  alive: state.secrets[id].alive,
                },
              ])
            ),
          }
        : null,
    };
  },
};
