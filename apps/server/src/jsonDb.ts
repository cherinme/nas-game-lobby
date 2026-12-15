import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  MatchRecordEntry,
  PlayerProfile,
  QuizQuestionItem,
  SoloScoreEntry,
  WordBankItem,
} from '@nas-lobby/shared';
import { DEFAULT_DRAW_WORDS, DEFAULT_UNDERCOVER_PAIRS } from './data/defaultWords.js';
import { DEFAULT_QUIZ_QUESTIONS } from './data/defaultQuiz.js';

interface StoredPlayer {
  id: string;
  tokenHash: string;
  nickname: string;
  avatar: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredSoloScore extends SoloScoreEntry {
  clientRecordId: string | null;
}

interface JsonStoreData {
  nextScoreId: number;
  nextMatchId: number;
  nextWordId: number;
  nextQuizId: number;
  players: StoredPlayer[];
  soloScores: StoredSoloScore[];
  matchRecords: MatchRecordEntry[];
  wordBanks: WordBankItem[];
  quizQuestions: QuizQuestionItem[];
}

export class JsonLobbyStore {
  private filePath: string;
  private data: JsonStoreData;

  constructor(dbPath: string) {
    this.filePath = dbPath.endsWith('.json') ? dbPath : dbPath.replace(/\.db$/i, '') + '-store.json';
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    this.data = this.load();
    this.seedDefaults();
  }

  private emptyData(): JsonStoreData {
    return {
      nextScoreId: 1,
      nextMatchId: 1,
      nextWordId: 1,
      nextQuizId: 1,
      players: [],
      soloScores: [],
      matchRecords: [],
      wordBanks: [],
      quizQuestions: [],
    };
  }

  private load(): JsonStoreData {
    if (!fs.existsSync(this.filePath)) return this.emptyData();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<JsonStoreData>;
      return {
        ...this.emptyData(),
        ...parsed,
        players: Array.isArray(parsed.players) ? parsed.players : [],
        soloScores: Array.isArray(parsed.soloScores) ? parsed.soloScores : [],
        matchRecords: Array.isArray(parsed.matchRecords) ? parsed.matchRecords : [],
        wordBanks: Array.isArray(parsed.wordBanks) ? parsed.wordBanks : [],
        quizQuestions: Array.isArray(parsed.quizQuestions) ? parsed.quizQuestions : [],
      };
    } catch {
      return this.emptyData();
    }
  }

  private persist(): void {
    try {
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore transient write errors on mobile storage
    }
  }

  private seedDefaults(): void {
    const now = Date.now();
    let changed = false;

    if (!this.data.wordBanks.some((w) => w.bankType === 'draw')) {
      for (const item of DEFAULT_DRAW_WORDS) {
        this.data.wordBanks.push({
          id: this.data.nextWordId++,
          bankType: 'draw',
          category: item.category,
          primaryText: item.word,
          secondaryText: null,
          createdAt: now,
        });
      }
      changed = true;
    }

    if (!this.data.wordBanks.some((w) => w.bankType === 'undercover')) {
      for (const pair of DEFAULT_UNDERCOVER_PAIRS) {
        this.data.wordBanks.push({
          id: this.data.nextWordId++,
          bankType: 'undercover',
          category: pair.category,
          primaryText: pair.civilian,
          secondaryText: pair.spy,
          createdAt: now,
        });
      }
      changed = true;
    }

    if (this.data.quizQuestions.length === 0) {
      for (const q of DEFAULT_QUIZ_QUESTIONS) {
        this.data.quizQuestions.push({
          id: this.data.nextQuizId++,
          category: q.category,
          question: q.question,
          options: q.options,
          answerIndex: q.answerIndex,
          createdAt: now,
        });
      }
      changed = true;
    }

    if (changed) this.persist();
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  createOrUpdatePlayer(params: {
    token?: string;
    nickname: string;
    avatar: string;
  }): { player: PlayerProfile; token: string } {
    const now = Date.now();
    const nickname = params.nickname.trim().slice(0, 16) || '玩家';
    const avatar = params.avatar.trim() || 'fox';

    if (params.token) {
      const tokenHash = this.hashToken(params.token);
      const existing = this.data.players.find((p) => p.tokenHash === tokenHash);
      if (existing) {
        existing.nickname = nickname;
        existing.avatar = avatar;
        existing.updatedAt = now;
        this.persist();
        return {
          player: { id: existing.id, nickname, avatar, createdAt: existing.createdAt },
          token: params.token,
        };
      }
    }

    const id = 'p_' + crypto.randomBytes(6).toString('hex');
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = this.hashToken(token);
    this.data.players.push({ id, tokenHash, nickname, avatar, createdAt: now, updatedAt: now });
    this.persist();
    return {
      player: { id, nickname, avatar, createdAt: now },
      token,
    };
  }

  getPlayerByToken(token: string): PlayerProfile | null {
    if (!token) return null;
    const tokenHash = this.hashToken(token);
    const found = this.data.players.find((p) => p.tokenHash === tokenHash);
    if (!found) return null;
    return {
      id: found.id,
      nickname: found.nickname,
      avatar: found.avatar,
      createdAt: found.createdAt,
    };
  }

  submitSoloScore(params: {
    clientRecordId?: string;
    gameId: string;
    player: PlayerProfile;
    score: number;
    meta?: Record<string, unknown>;
    createdAt?: number;
  }): SoloScoreEntry {
    const createdAt = params.createdAt && Number.isFinite(params.createdAt) ? params.createdAt : Date.now();
    const recordId = params.clientRecordId?.trim() || null;

    if (recordId) {
      const existing = this.data.soloScores.find((s) => s.clientRecordId === recordId);
      if (existing) {
        const { clientRecordId: _ignored, ...rest } = existing;
        return rest;
      }
    }

    const entry: StoredSoloScore = {
      id: this.data.nextScoreId++,
      clientRecordId: recordId,
      gameId: params.gameId,
      playerId: params.player.id,
      nickname: params.player.nickname,
      avatar: params.player.avatar,
      score: params.score,
      meta: params.meta,
      createdAt,
    };
    this.data.soloScores.push(entry);
    if (this.data.soloScores.length > 5000) {
      this.data.soloScores = this.data.soloScores.slice(-5000);
    }
    this.persist();
    const { clientRecordId: _ignored, ...publicEntry } = entry;
    return publicEntry;
  }

  getSoloLeaderboard(params: {
    gameId: string;
    scope: 'all' | 'today';
    direction: 'higher' | 'lower';
    limit?: number;
  }): SoloScoreEntry[] {
    const limit = Math.min(50, Math.max(1, params.limit ?? 20));
    const since = params.scope === 'today' ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : 0;

    const bestByPlayer = new Map<string, SoloScoreEntry>();
    for (const s of this.data.soloScores) {
      if (s.gameId !== params.gameId || s.createdAt < since) continue;
      const prev = bestByPlayer.get(s.playerId);
      const isBetter =
        !prev ||
        (params.direction === 'lower' ? s.score < prev.score : s.score > prev.score) ||
        (s.score === prev.score && s.createdAt < prev.createdAt);
      if (isBetter) {
        const { clientRecordId: _ignored, ...clean } = s;
        bestByPlayer.set(s.playerId, clean);
      }
    }

    return Array.from(bestByPlayer.values())
      .sort((a, b) => {
        const diff = params.direction === 'lower' ? a.score - b.score : b.score - a.score;
        return diff !== 0 ? diff : a.createdAt - b.createdAt;
      })
      .slice(0, limit);
  }

  recordMatch(params: {
    roomCode: string;
    gameId: string;
    players: Array<{ id: string; nickname: string; avatar: string; isBot?: boolean }>;
    winnerIds: string[];
    summary: string;
    durationSec: number;
  }): MatchRecordEntry {
    const entry: MatchRecordEntry = {
      id: this.data.nextMatchId++,
      roomCode: params.roomCode,
      gameId: params.gameId,
      players: params.players,
      winnerIds: params.winnerIds,
      summary: params.summary,
      durationSec: Math.max(0, Math.round(params.durationSec)),
      createdAt: Date.now(),
    };
    this.data.matchRecords.unshift(entry);
    if (this.data.matchRecords.length > 500) {
      this.data.matchRecords.length = 500;
    }
    this.persist();
    return entry;
  }

  getRecentMatches(limit = 30, gameId?: string): MatchRecordEntry[] {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const list = gameId
      ? this.data.matchRecords.filter((m) => m.gameId === gameId)
      : this.data.matchRecords;
    return list.slice(0, safeLimit);
  }

  listWords(bankType: 'draw' | 'undercover'): WordBankItem[] {
    return this.data.wordBanks
      .filter((w) => w.bankType === bankType)
      .sort((a, b) => b.id - a.id);
  }

  addWord(params: {
    bankType: 'draw' | 'undercover';
    category: string;
    primaryText: string;
    secondaryText?: string;
  }): WordBankItem {
    const item: WordBankItem = {
      id: this.data.nextWordId++,
      bankType: params.bankType,
      category: params.category.trim() || '自定义',
      primaryText: params.primaryText.trim(),
      secondaryText: params.bankType === 'undercover' ? (params.secondaryText?.trim() || '') : null,
      createdAt: Date.now(),
    };
    this.data.wordBanks.push(item);
    this.persist();
    return item;
  }

  deleteWord(id: number): boolean {
    const before = this.data.wordBanks.length;
    this.data.wordBanks = this.data.wordBanks.filter((w) => w.id !== id);
    if (this.data.wordBanks.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  listQuizQuestions(): QuizQuestionItem[] {
    return [...this.data.quizQuestions].sort((a, b) => b.id - a.id);
  }

  addQuizQuestion(params: {
    category: string;
    question: string;
    options: [string, string, string, string];
    answerIndex: number;
  }): QuizQuestionItem {
    const item: QuizQuestionItem = {
      id: this.data.nextQuizId++,
      category: params.category.trim() || '自定义',
      question: params.question.trim(),
      options: params.options,
      answerIndex: Math.max(0, Math.min(3, Math.floor(params.answerIndex))),
      createdAt: Date.now(),
    };
    this.data.quizQuestions.push(item);
    this.persist();
    return item;
  }

  deleteQuizQuestion(id: number): boolean {
    const before = this.data.quizQuestions.length;
    this.data.quizQuestions = this.data.quizQuestions.filter((q) => q.id !== id);
    if (this.data.quizQuestions.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  close(): void {
    this.persist();
  }
}
