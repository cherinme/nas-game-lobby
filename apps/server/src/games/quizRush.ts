import type { ServerGamePlugin, GameContext, ActionOutcome } from './types.js';

export interface QuizQuestionData {
  id: number;
  category: string;
  question: string;
  options: [string, string, string, string];
  answerIndex: number;
}

export interface PlayerAnswerRecord {
  playerId: string;
  choiceIndex: number;
  answeredAt: number;
  elapsedMs: number;
  remainingMs: number;
  correct: boolean;
  pointsEarned: number;
  streakBonus: number;
  resultingStreak: number;
}

export interface FastestCorrectInfo {
  playerId: string;
  nickname: string;
  elapsedMs: number;
  pointsEarned: number;
}

export type QuizRushPhase = 'question' | 'reveal' | 'finished';

export interface QuizRushState {
  phase: QuizRushPhase;
  questions: QuizQuestionData[];
  questionIndex: number;
  playerOrder: string[];
  scores: Record<string, number>;
  streaks: Record<string, number>;
  maxStreaks: Record<string, number>;
  correctCounts: Record<string, number>;
  currentAnswers: Record<string, PlayerAnswerRecord>;
  choiceCounts: [number, number, number, number];
  fastestCorrect: FastestCorrectInfo | null;
  phaseStartedAt: number;
  phaseEndsAt: number;
  phaseDurationMs: number;
  finished: boolean;
}

const QUESTION_MS = 15_000;
const REVEAL_MS = 3_500;

const FALLBACK_QUESTIONS: QuizQuestionData[] = [
  {
    id: 1,
    category: '科学',
    question: '太阳系中体积最大的行星是哪一颗？',
    options: ['土星', '木星', '天王星', '海王星'],
    answerIndex: 1,
  },
  {
    id: 2,
    category: '地理',
    question: '中国最长的河流是？',
    options: ['黄河', '珠江', '长江', '黑龙江'],
    answerIndex: 2,
  },
  {
    id: 3,
    category: '生活',
    question: 'HTTP 状态码 404 通常表示什么意思？',
    options: ['服务器内部错误', '未找到资源', '需要身份验证', '请求过于频繁'],
    answerIndex: 1,
  },
  {
    id: 4,
    category: '趣味',
    question: '什么东西越洗越脏，不洗反而干净？',
    options: ['衣服', '水', '肥皂', '毛巾'],
    answerIndex: 1,
  },
  {
    id: 5,
    category: '历史',
    question: '“草船借箭”的故事出自哪部名著？',
    options: ['水浒传', '三国演义', '西游记', '封神演义'],
    answerIndex: 1,
  },
  {
    id: 6,
    category: '数码',
    question: '1 KB 在计算机二进制传统换算中等于多少字节？',
    options: ['1000', '1024', '512', '2048'],
    answerIndex: 1,
  },
];

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function loadQuestions(ctx: GameContext, count: number): QuizQuestionData[] {
  const dbList = ctx.db.listQuizQuestions().filter(
    (q) =>
      q.question.trim().length > 0 &&
      Array.isArray(q.options) &&
      q.options.length === 4 &&
      q.answerIndex >= 0 &&
      q.answerIndex <= 3
  );

  const source: QuizQuestionData[] =
    dbList.length > 0
      ? dbList.map((q) => ({
          id: q.id,
          category: q.category.trim() || '百科',
          question: q.question.trim(),
          options: q.options,
          answerIndex: q.answerIndex,
        }))
      : FALLBACK_QUESTIONS;

  const picked = shuffle(source);
  return picked.slice(0, Math.min(count, picked.length));
}

function startQuestionPhase(state: QuizRushState, ctx: GameContext): void {
  state.phase = 'question';
  state.currentAnswers = {};
  state.choiceCounts = [0, 0, 0, 0];
  state.fastestCorrect = null;
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = QUESTION_MS;
  state.phaseEndsAt = ctx.now + QUESTION_MS;
}

function settleQuestionToReveal(state: QuizRushState, ctx: GameContext): void {
  const currentQ = state.questions[state.questionIndex];
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  let fastest: FastestCorrectInfo | null = null;

  for (const pid of state.playerOrder) {
    const ans = state.currentAnswers[pid];
    if (!ans) {
      // Unanswered breaks streak
      state.streaks[pid] = 0;
      continue;
    }

    if (ans.choiceIndex >= 0 && ans.choiceIndex <= 3) {
      counts[ans.choiceIndex] += 1;
    }

    if (ans.correct && currentQ) {
      const nextStreak = (state.streaks[pid] ?? 0) + 1;
      const streakBonus = nextStreak >= 2 ? (nextStreak - 1) * 20 : 0;
      const speedPoints = Math.round((ans.remainingMs / QUESTION_MS) * 100);
      const totalPoints = 100 + speedPoints + streakBonus;

      ans.streakBonus = streakBonus;
      ans.pointsEarned = totalPoints;
      ans.resultingStreak = nextStreak;

      state.streaks[pid] = nextStreak;
      state.maxStreaks[pid] = Math.max(state.maxStreaks[pid] ?? 0, nextStreak);
      state.correctCounts[pid] = (state.correctCounts[pid] ?? 0) + 1;
      state.scores[pid] = (state.scores[pid] ?? 0) + totalPoints;

      if (!fastest || ans.elapsedMs < fastest.elapsedMs) {
        const nickname = ctx.players.find((p) => p.playerId === pid)?.nickname ?? '玩家';
        fastest = {
          playerId: pid,
          nickname,
          elapsedMs: ans.elapsedMs,
          pointsEarned: totalPoints,
        };
      }
    } else {
      ans.pointsEarned = 0;
      ans.streakBonus = 0;
      ans.resultingStreak = 0;
      state.streaks[pid] = 0;
    }
  }

  state.choiceCounts = counts;
  state.fastestCorrect = fastest;
  state.phase = 'reveal';
  state.phaseStartedAt = ctx.now;
  state.phaseDurationMs = REVEAL_MS;
  state.phaseEndsAt = ctx.now + REVEAL_MS;
}

function finishQuiz(state: QuizRushState, ctx: GameContext): ActionOutcome {
  state.phase = 'finished';
  state.finished = true;
  state.phaseEndsAt = ctx.now;
  state.phaseDurationMs = 0;

  let maxScore = -Infinity;
  for (const pid of state.playerOrder) {
    const sc = state.scores[pid] ?? 0;
    if (sc > maxScore) maxScore = sc;
  }
  const winnerIds = state.playerOrder.filter((pid) => (state.scores[pid] ?? 0) === maxScore);
  const names = winnerIds
    .map((id) => ctx.players.find((p) => p.playerId === id)?.nickname ?? '玩家')
    .join('、');

  const summary =
    winnerIds.length > 1
      ? `⚡ 抢答平分秋色！${names} 同获 ${maxScore} 分`
      : `⚡ 知识竞速王！${names} 以 ${maxScore} 分夺冠`;

  return {
    changed: true,
    finished: {
      winnerIds,
      summary,
    },
  };
}

export const quizRushPlugin: ServerGamePlugin<QuizRushState> = {
  id: 'quiz-rush',
  tickMs: 250,

  createInitialState(ctx: GameContext): QuizRushState {
    const rawCount = Number(ctx.options.questionCount);
    const questionCount = rawCount === 6 || rawCount === 8 || rawCount === 12 ? rawCount : 8;
    const questions = loadQuestions(ctx, questionCount);
    const playerOrder = ctx.players.map((p) => p.playerId);

    const scores: Record<string, number> = {};
    const streaks: Record<string, number> = {};
    const maxStreaks: Record<string, number> = {};
    const correctCounts: Record<string, number> = {};
    for (const pid of playerOrder) {
      scores[pid] = 0;
      streaks[pid] = 0;
      maxStreaks[pid] = 0;
      correctCounts[pid] = 0;
    }

    const state: QuizRushState = {
      phase: 'question',
      questions,
      questionIndex: 0,
      playerOrder,
      scores,
      streaks,
      maxStreaks,
      correctCounts,
      currentAnswers: {},
      choiceCounts: [0, 0, 0, 0],
      fastestCorrect: null,
      phaseStartedAt: ctx.now,
      phaseEndsAt: ctx.now + QUESTION_MS,
      phaseDurationMs: QUESTION_MS,
      finished: false,
    };

    startQuestionPhase(state, ctx);
    return state;
  },

  onAction(
    state: QuizRushState,
    playerId: string,
    action: Record<string, unknown>,
    ctx: GameContext
  ): ActionOutcome {
    if (state.finished) return { error: '竞答已结束' };
    const type = String(action.type ?? '');
    if (type !== 'answer') return { error: '未知操作' };

    if (state.phase !== 'question') return { error: '当前不在答题时间' };
    if (!state.playerOrder.includes(playerId)) return { error: '你不在答题玩家中' };
    if (state.currentAnswers[playerId]) return { error: '本题你已经提交过答案了' };

    const choiceIndex = Number(action.choiceIndex);
    if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3) {
      return { error: '无效的选项' };
    }

    const currentQ = state.questions[state.questionIndex];
    if (!currentQ) return { error: '题目不存在' };

    const elapsedMs = Math.max(0, Math.min(QUESTION_MS, ctx.now - state.phaseStartedAt));
    const remainingMs = Math.max(0, state.phaseEndsAt - ctx.now);
    const correct = choiceIndex === currentQ.answerIndex;

    state.currentAnswers[playerId] = {
      playerId,
      choiceIndex,
      answeredAt: ctx.now,
      elapsedMs,
      remainingMs,
      correct,
      pointsEarned: 0,
      streakBonus: 0,
      resultingStreak: 0,
    };

    const connectedPlayers = ctx.players.filter((p) => p.connected);
    const requiredPlayers = connectedPlayers.length > 0 ? connectedPlayers : ctx.players;
    const allAnswered = requiredPlayers.every((p) => Boolean(state.currentAnswers[p.playerId]));

    if (allAnswered) {
      settleQuestionToReveal(state, ctx);
    }

    return { changed: true };
  },

  onTick(state: QuizRushState, _dtMs: number, ctx: GameContext): ActionOutcome | void {
    if (state.finished) return;
    if (ctx.now < state.phaseEndsAt) return;

    if (state.phase === 'question') {
      settleQuestionToReveal(state, ctx);
      return { changed: true };
    }

    if (state.phase === 'reveal') {
      state.questionIndex += 1;
      if (state.questionIndex >= state.questions.length) {
        return finishQuiz(state, ctx);
      }
      startQuestionPhase(state, ctx);
      return { changed: true };
    }
  },

  getStateForPlayer(state: QuizRushState, playerId: string | null, ctx: GameContext) {
    const q = state.questions[Math.min(state.questionIndex, Math.max(0, state.questions.length - 1))];
    const isRevealed = state.phase === 'reveal' || state.phase === 'finished';

    return {
      phase: state.phase,
      questionIndex: state.questionIndex,
      totalQuestions: state.questions.length,
      phaseStartedAt: state.phaseStartedAt,
      phaseEndsAt: state.phaseEndsAt,
      phaseDurationMs: state.phaseDurationMs,
      serverNow: ctx.now,
      question: q
        ? {
            category: q.category,
            question: q.question,
            options: q.options,
          }
        : null,
      // Never leak correctIndex during question phase
      correctIndex: isRevealed && q ? q.answerIndex : null,
      answeredIds: Object.keys(state.currentAnswers),
      myChoice: playerId ? state.currentAnswers[playerId]?.choiceIndex ?? null : null,
      choiceCounts: isRevealed ? state.choiceCounts : null,
      fastestCorrect: isRevealed ? state.fastestCorrect : null,
      roundResults: isRevealed
        ? Object.fromEntries(
            Object.entries(state.currentAnswers).map(([pid, rec]) => [
              pid,
              {
                choiceIndex: rec.choiceIndex,
                correct: rec.correct,
                pointsEarned: rec.pointsEarned,
                streakBonus: rec.streakBonus,
                elapsedMs: rec.elapsedMs,
              },
            ])
          )
        : null,
      scores: state.scores,
      streaks: state.streaks,
      maxStreaks: state.maxStreaks,
      correctCounts: state.correctCounts,
      finished: state.finished,
    };
  },
};
