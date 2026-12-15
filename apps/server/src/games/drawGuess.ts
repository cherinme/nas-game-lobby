import type { ServerGamePlugin, GameContext, ActionOutcome } from './types.js';

export interface DrawPoint {
  x: number;
  y: number;
}

export interface DrawStroke {
  id: number;
  color: string;
  width: number;
  points: DrawPoint[];
}

export interface WordEntry {
  word: string;
  category: string;
}

export interface CorrectGuessRecord {
  playerId: string;
  nickname: string;
  points: number;
  rank: number;
  at: number;
}

export interface DrawFeedItem {
  id: number;
  type: 'guess' | 'correct' | 'system';
  playerId?: string;
  nickname?: string;
  text: string;
  close?: boolean;
  createdAt: number;
}

export type DrawGuessPhase = 'choosing' | 'drawing' | 'round_reveal' | 'finished';

export interface DrawGuessState {
  phase: DrawGuessPhase;
  rounds: number;
  drawSeconds: number;
  playerOrder: string[];
  turnIndex: number;
  totalTurns: number;
  drawerId: string;
  wordDeck: WordEntry[];
  wordChoices: WordEntry[];
  currentWord: string;
  currentCategory: string;
  revealCharIndex: number;
  hintLevel: 0 | 1 | 2;
  strokes: DrawStroke[];
  nextStrokeId: number;
  scores: Record<string, number>;
  turnScores: Record<string, number>;
  guessedCorrectly: CorrectGuessRecord[];
  feed: DrawFeedItem[];
  nextFeedId: number;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  finished: boolean;
}

const CHOOSING_MS = 15_000;
const REVEAL_MS = 4_000;
const MAX_STROKES = 300;
const MAX_POINTS_PER_STROKE = 450;
const MAX_FEED_ITEMS = 45;

const FALLBACK_WORDS: WordEntry[] = [
  { category: '美食', word: '火锅' },
  { category: '动物', word: '大熊猫' },
  { category: '物品', word: '雨伞' },
  { category: '交通', word: '热气球' },
  { category: '美食', word: '西瓜' },
  { category: '动物', word: '长颈鹿' },
  { category: '趣味', word: '打篮球' },
  { category: '交通', word: '火箭' },
];

const SAFE_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function loadWordPool(ctx: GameContext): WordEntry[] {
  const rows = ctx.db.listWords('draw');
  const parsed: WordEntry[] = [];
  for (const row of rows) {
    const word = row.primaryText.trim();
    if (!word) continue;
    parsed.push({
      word,
      category: row.category.trim() || '趣味',
    });
  }
  return shuffle(parsed.length >= 3 ? parsed : FALLBACK_WORDS);
}

function drawChoicesFromDeck(state: DrawGuessState, ctx: GameContext): WordEntry[] {
  if (state.wordDeck.length < 3) {
    state.wordDeck.push(...loadWordPool(ctx));
  }
  const choices: WordEntry[] = [];
  const seen = new Set<string>();
  while (choices.length < 3 && state.wordDeck.length > 0) {
    const candidate = state.wordDeck.pop()!;
    if (seen.has(candidate.word)) continue;
    seen.add(candidate.word);
    choices.push(candidate);
  }
  while (choices.length < 3) {
    const fallback = FALLBACK_WORDS[choices.length % FALLBACK_WORDS.length];
    choices.push(fallback);
  }
  return choices;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function normalizeAnswer(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s\-_·.,!?;:'"`~，。！？、；：“”‘’（）()【】[\]]+/g, '');
}

function pushFeed(
  state: DrawGuessState,
  item: Omit<DrawFeedItem, 'id' | 'createdAt'>,
  now: number
): void {
  state.feed.push({
    ...item,
    id: state.nextFeedId++,
    createdAt: now,
  });
  if (state.feed.length > MAX_FEED_ITEMS) {
    state.feed.splice(0, state.feed.length - MAX_FEED_ITEMS);
  }
}

function buildHintText(word: string, category: string, hintLevel: 0 | 1 | 2, revealCharIndex: number): string {
  const chars = Array.from(word);
  const len = chars.length;
  if (len === 0) return '等待选题...';
  if (hintLevel === 0) {
    return `${len}个字`;
  }
  if (hintLevel === 1 || len < 2) {
    return `${len}个字 · ${category}`;
  }
  const idx = Math.max(0, Math.min(len - 1, revealCharIndex));
  const masked = chars.map((ch, i) => (i === idx ? ch : '＿')).join(' ');
  return `${len}个字 · ${category} · ${masked}`;
}

function startChoosingTurn(state: DrawGuessState, ctx: GameContext): void {
  state.phase = 'choosing';
  state.drawerId = state.playerOrder[state.turnIndex % state.playerOrder.length];
  state.wordChoices = drawChoicesFromDeck(state, ctx);
  state.currentWord = '';
  state.currentCategory = '';
  state.revealCharIndex = 0;
  state.hintLevel = 0;
  state.strokes = [];
  state.guessedCorrectly = [];
  state.turnScores = {};
  for (const pid of state.playerOrder) {
    state.turnScores[pid] = 0;
  }
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = CHOOSING_MS;
  state.phaseEndsAt = ctx.now + CHOOSING_MS;

  const drawerName = ctx.players.find((p) => p.playerId === state.drawerId)?.nickname ?? '画家';
  const round = Math.floor(state.turnIndex / state.playerOrder.length) + 1;
  pushFeed(
    state,
    {
      type: 'system',
      text: `第 ${round}/${state.rounds} 轮：由 ${drawerName} 选题作画`,
    },
    ctx.now
  );
}

function startDrawingWithChoice(state: DrawGuessState, choice: WordEntry, ctx: GameContext): void {
  state.phase = 'drawing';
  state.currentWord = choice.word;
  state.currentCategory = choice.category;
  const chars = Array.from(choice.word);
  state.revealCharIndex = chars.length > 0 ? Math.floor(Math.random() * chars.length) : 0;
  state.hintLevel = 0;
  state.strokes = [];
  state.guessedCorrectly = [];
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = state.drawSeconds * 1000;
  state.phaseEndsAt = ctx.now + state.phaseDurationMs;

  const drawerName = ctx.players.find((p) => p.playerId === state.drawerId)?.nickname ?? '画家';
  pushFeed(
    state,
    {
      type: 'system',
      text: `${drawerName} 已选题，开始作画！（提示：${chars.length}个字）`,
    },
    ctx.now
  );
}

function enterRoundReveal(state: DrawGuessState, reason: string, ctx: GameContext): void {
  state.phase = 'round_reveal';
  state.hintLevel = 2;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = REVEAL_MS;
  state.phaseEndsAt = ctx.now + REVEAL_MS;
  pushFeed(
    state,
    {
      type: 'system',
      text: `${reason} 本轮答案：${state.currentWord}（${state.currentCategory}）`,
    },
    ctx.now
  );
}

function finishGame(state: DrawGuessState, ctx: GameContext): ActionOutcome {
  state.phase = 'finished';
  state.finished = true;
  state.phaseEndsAt = ctx.now;
  state.phaseDurationMs = 0;

  let maxScore = -Infinity;
  for (const pid of state.playerOrder) {
    const s = state.scores[pid] ?? 0;
    if (s > maxScore) maxScore = s;
  }
  const winnerIds = state.playerOrder.filter((pid) => (state.scores[pid] ?? 0) === maxScore);
  const winnerNames = winnerIds
    .map((id) => ctx.players.find((p) => p.playerId === id)?.nickname ?? '玩家')
    .join('、');

  const summary =
    winnerIds.length > 1
      ? `灵魂画手并列夺冠！${winnerNames} 同获 ${maxScore} 分`
      : `画神诞生！${winnerNames} 以 ${maxScore} 分夺得冠军`;

  return {
    changed: true,
    finished: {
      winnerIds,
      summary,
    },
  };
}

function sanitizeStroke(raw: unknown, fallbackId: number): DrawStroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawColor = typeof obj.color === 'string' ? obj.color.trim() : '#111827';
  const color = SAFE_COLOR_RE.test(rawColor) ? rawColor : '#111827';
  const rawWidth = typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : 8;
  const width = Math.max(1.5, Math.min(36, rawWidth));
  if (!Array.isArray(obj.points) || obj.points.length === 0) return null;

  const points: DrawPoint[] = [];
  const step = obj.points.length > MAX_POINTS_PER_STROKE ? obj.points.length / MAX_POINTS_PER_STROKE : 1;
  for (let i = 0; i < obj.points.length && points.length < MAX_POINTS_PER_STROKE; i += step) {
    const pt = obj.points[Math.floor(i)];
    if (!pt || typeof pt !== 'object') continue;
    const p = pt as Record<string, unknown>;
    if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
    points.push({
      x: Math.round(clamp01(p.x) * 10000) / 10000,
      y: Math.round(clamp01(p.y) * 10000) / 10000,
    });
  }
  if (points.length === 0) return null;

  const explicitId =
    typeof obj.id === 'number' && Number.isInteger(obj.id) && obj.id > 0 ? obj.id : fallbackId;

  return {
    id: explicitId,
    color,
    width,
    points,
  };
}

export const drawGuessPlugin: ServerGamePlugin<DrawGuessState> = {
  id: 'draw-guess',
  tickMs: 500,

  createInitialState(ctx: GameContext): DrawGuessState {
    const rawRounds = Number(ctx.options.rounds);
    const rounds = rawRounds === 1 || rawRounds === 2 ? rawRounds : 2;
    const rawDrawSeconds = Number(ctx.options.drawSeconds);
    const drawSeconds =
      rawDrawSeconds === 45 || rawDrawSeconds === 65 || rawDrawSeconds === 90
        ? rawDrawSeconds
        : 65;

    const playerOrder = ctx.players.map((p) => p.playerId);
    const scores: Record<string, number> = {};
    const turnScores: Record<string, number> = {};
    for (const pid of playerOrder) {
      scores[pid] = 0;
      turnScores[pid] = 0;
    }

    const state: DrawGuessState = {
      phase: 'choosing',
      rounds,
      drawSeconds,
      playerOrder,
      turnIndex: 0,
      totalTurns: playerOrder.length * rounds,
      drawerId: playerOrder[0] ?? '',
      wordDeck: loadWordPool(ctx),
      wordChoices: [],
      currentWord: '',
      currentCategory: '',
      revealCharIndex: 0,
      hintLevel: 0,
      strokes: [],
      nextStrokeId: 1,
      scores,
      turnScores,
      guessedCorrectly: [],
      feed: [],
      nextFeedId: 1,
      phaseStartedAt: ctx.now,
      phaseEndsAt: ctx.now + CHOOSING_MS,
      phaseDurationMs: CHOOSING_MS,
      finished: false,
    };

    startChoosingTurn(state, ctx);
    return state;
  },

  onAction(
    state: DrawGuessState,
    playerId: string,
    action: Record<string, unknown>,
    ctx: GameContext
  ): ActionOutcome {
    if (state.finished) return { error: '游戏已结束' };
    const type = String(action.type ?? '');

    if (type === 'choose_word') {
      if (state.phase !== 'choosing') return { error: '当前不在选题阶段' };
      if (playerId !== state.drawerId) return { error: '只有当前画家可以选题' };

      let chosen: WordEntry | undefined;
      if (typeof action.index === 'number' && Number.isInteger(action.index)) {
        chosen = state.wordChoices[action.index];
      } else if (typeof action.word === 'string') {
        chosen = state.wordChoices.find((w) => w.word === action.word);
      }
      if (!chosen) return { error: '无效的词语选择' };

      startDrawingWithChoice(state, chosen, ctx);
      return { changed: true };
    }

    if (type === 'stroke') {
      if (state.phase !== 'drawing') return { error: '当前不在作画阶段' };
      if (playerId !== state.drawerId) return { error: '只有当前画家可以作画' };

      const stroke = sanitizeStroke(action.stroke, state.nextStrokeId);
      if (!stroke) return { error: '笔画数据无效' };

      // If matching an in-progress stroke id (live incremental update), replace in-place
      const existingIdx = state.strokes.findIndex((s) => s.id === stroke.id);
      if (existingIdx !== -1) {
        state.strokes[existingIdx] = stroke;
      } else {
        if (state.strokes.length >= MAX_STROKES) {
          return { error: '画布笔画已达上限，请清空后再画' };
        }
        state.nextStrokeId = Math.max(state.nextStrokeId + 1, stroke.id + 1);
        state.strokes.push(stroke);
      }
      return { changed: true };
    }

    if (type === 'undo') {
      if (state.phase !== 'drawing') return { error: '当前不在作画阶段' };
      if (playerId !== state.drawerId) return { error: '只有当前画家可以撤销' };
      if (state.strokes.length === 0) return { changed: false };
      state.strokes.pop();
      return { changed: true };
    }

    if (type === 'clear') {
      if (state.phase !== 'drawing') return { error: '当前不在作画阶段' };
      if (playerId !== state.drawerId) return { error: '只有当前画家可以清空画板' };
      if (state.strokes.length === 0) return { changed: false };
      state.strokes = [];
      return { changed: true };
    }

    if (type === 'guess') {
      if (state.phase !== 'drawing') return { error: '当前不在猜词阶段' };
      if (playerId === state.drawerId) return { error: '画家不能自己猜词哦' };
      if (state.guessedCorrectly.some((g) => g.playerId === playerId)) {
        return { error: '你已经猜中啦，请等待其他玩家' };
      }

      const rawText = typeof action.text === 'string' ? action.text.trim().slice(0, 40) : '';
      if (!rawText) return { error: '请输入猜测内容' };

      const player = ctx.players.find((p) => p.playerId === playerId);
      const nickname = player?.nickname ?? '玩家';
      const normalizedGuess = normalizeAnswer(rawText);
      const normalizedAnswer = normalizeAnswer(state.currentWord);

      if (normalizedGuess === normalizedAnswer && normalizedAnswer.length > 0) {
        const rank = state.guessedCorrectly.length + 1;
        const remainingMs = Math.max(0, state.phaseEndsAt - ctx.now);
        const remainingRatio = state.phaseDurationMs > 0 ? remainingMs / state.phaseDurationMs : 0;
        const orderBase = Math.max(40, 75 - (rank - 1) * 12);
        const timeBonus = Math.round(remainingRatio * 25);
        const points = Math.max(40, Math.min(100, orderBase + timeBonus));
        const drawerBonus = 25;

        state.scores[playerId] = (state.scores[playerId] ?? 0) + points;
        state.turnScores[playerId] = (state.turnScores[playerId] ?? 0) + points;
        state.scores[state.drawerId] = (state.scores[state.drawerId] ?? 0) + drawerBonus;
        state.turnScores[state.drawerId] = (state.turnScores[state.drawerId] ?? 0) + drawerBonus;

        state.guessedCorrectly.push({
          playerId,
          nickname,
          points,
          rank,
          at: ctx.now,
        });

        // Exact answer is strictly omitted from feed!
        pushFeed(
          state,
          {
            type: 'correct',
            playerId,
            nickname,
            text: `第 ${rank} 个猜中了答案！+${points}分（画家 +${drawerBonus}分）`,
          },
          ctx.now
        );

        const connectedGuessers = ctx.players.filter(
          (p) => p.playerId !== state.drawerId && p.connected
        );
        const activeGuessers =
          connectedGuessers.length > 0
            ? connectedGuessers
            : ctx.players.filter((p) => p.playerId !== state.drawerId);

        const allGuessed =
          activeGuessers.length > 0 &&
          activeGuessers.every((g) => state.guessedCorrectly.some((r) => r.playerId === g.playerId));

        if (allGuessed) {
          enterRoundReveal(state, '全员猜中！', ctx);
        }

        return { changed: true };
      }

      // Prevent accidental partial spoilers if a wrong phrase contains the exact answer
      let displayText = rawText;
      let isClose = false;
      if (normalizedAnswer.length >= 2 && normalizedGuess.includes(normalizedAnswer)) {
        displayText = '（内容含关键词已自动隐藏，非常接近！）';
        isClose = true;
      }

      pushFeed(
        state,
        {
          type: 'guess',
          playerId,
          nickname,
          text: displayText,
          close: isClose,
        },
        ctx.now
      );
      return { changed: true };
    }

    return { error: '未知操作' };
  },

  onTick(state: DrawGuessState, _dtMs: number, ctx: GameContext): ActionOutcome | void {
    if (state.finished) return;

    if (state.phase === 'choosing') {
      if (ctx.now >= state.phaseEndsAt) {
        const autoChoice = state.wordChoices[0] ?? FALLBACK_WORDS[0];
        startDrawingWithChoice(state, autoChoice, ctx);
        return { changed: true };
      }
      return;
    }

    if (state.phase === 'drawing') {
      const elapsed = ctx.now - state.phaseStartedAt;
      const total = state.phaseDurationMs;
      let changed = false;

      if (state.hintLevel < 1 && elapsed >= total * 0.5) {
        state.hintLevel = 1;
        changed = true;
        pushFeed(
          state,
          {
            type: 'system',
            text: `💡 提示升级：${Array.from(state.currentWord).length}个字 · ${state.currentCategory}`,
          },
          ctx.now
        );
      }

      if (state.hintLevel < 2 && elapsed >= total * 0.75) {
        state.hintLevel = 2;
        changed = true;
        const hintStr = buildHintText(
          state.currentWord,
          state.currentCategory,
          2,
          state.revealCharIndex
        );
        pushFeed(
          state,
          {
            type: 'system',
            text: `💡 终极提示：${hintStr}`,
          },
          ctx.now
        );
      }

      if (ctx.now >= state.phaseEndsAt) {
        enterRoundReveal(state, '时间到！', ctx);
        return { changed: true };
      }

      if (changed) return { changed: true };
      return;
    }

    if (state.phase === 'round_reveal') {
      if (ctx.now >= state.phaseEndsAt) {
        state.turnIndex += 1;
        if (state.turnIndex >= state.totalTurns) {
          return finishGame(state, ctx);
        }
        startChoosingTurn(state, ctx);
        return { changed: true };
      }
      return;
    }
  },

  getStateForPlayer(state: DrawGuessState, playerId: string | null, ctx: GameContext) {
    const isDrawer = playerId !== null && playerId === state.drawerId;
    const canSeeWord =
      isDrawer || state.phase === 'round_reveal' || state.phase === 'finished';

    const round = Math.min(
      state.rounds,
      Math.floor(state.turnIndex / Math.max(1, state.playerOrder.length)) + 1
    );

    return {
      phase: state.phase,
      round,
      totalRounds: state.rounds,
      turnIndex: state.turnIndex,
      totalTurns: state.totalTurns,
      drawerId: state.drawerId,
      drawSeconds: state.drawSeconds,
      phaseStartedAt: state.phaseStartedAt,
      phaseEndsAt: state.phaseEndsAt,
      phaseDurationMs: state.phaseDurationMs,
      serverNow: ctx.now,
      word: canSeeWord && state.currentWord ? state.currentWord : null,
      category:
        canSeeWord || state.hintLevel >= 1
          ? state.currentCategory || null
          : null,
      wordChoices: isDrawer && state.phase === 'choosing' ? state.wordChoices : null,
      wordLength: Array.from(state.currentWord).length,
      hintLevel: state.hintLevel,
      hint: state.currentWord
        ? buildHintText(
            state.currentWord,
            state.currentCategory,
            state.hintLevel,
            state.revealCharIndex
          )
        : '画家选题中...',
      strokes: state.strokes,
      scores: state.scores,
      turnScores: state.turnScores,
      guessedIds: state.guessedCorrectly.map((g) => g.playerId),
      guessedList: state.guessedCorrectly,
      feed: state.feed,
      finished: state.finished,
    };
  },
};
