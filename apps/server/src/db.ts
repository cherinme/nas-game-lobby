import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type {
  MatchRecordEntry,
  PlayerProfile,
  QuizQuestionItem,
  SoloScoreEntry,
  WordBankItem,
} from '@nas-lobby/shared';
import { DEFAULT_DRAW_WORDS, DEFAULT_UNDERCOVER_PAIRS } from './data/defaultWords.js';
import { DEFAULT_QUIZ_QUESTIONS } from './data/defaultQuiz.js';
import { JsonLobbyStore } from './jsonDb.js';

interface SqliteStatementLike {
  run(...params: unknown[]): { lastInsertRowid: number | bigint; changes: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

function tryOpenNodeSqlite(dbPath: string): SqliteDatabaseLike | null {
  if ((process.env.STORAGE_DRIVER || '').toLowerCase() === 'json') {
    return null;
  }
  try {
    const req =
      typeof require === 'function'
        ? require
        : createRequire(typeof import.meta !== 'undefined' && import.meta.url ? import.meta.url : process.cwd() + '/');
    const mod = req('node:sqlite') as { DatabaseSync?: new (p: string) => SqliteDatabaseLike };
    if (typeof mod?.DatabaseSync === 'function') {
      return new mod.DatabaseSync(dbPath);
    }
    return null;
  } catch {
    return null;
  }
}

export class LobbyDatabase {
  private db: SqliteDatabaseLike | null;
  private jsonFallback: JsonLobbyStore | null;
  public readonly driver: 'sqlite' | 'json';

  constructor(dbPath: string) {
    const sqliteDb = tryOpenNodeSqlite(dbPath);
    if (sqliteDb) {
      this.db = sqliteDb;
      this.jsonFallback = null;
      this.driver = 'sqlite';
      this.initSchema();
      this.seedDefaults();
    } else {
      this.db = null;
      this.jsonFallback = new JsonLobbyStore(dbPath);
      this.driver = 'json';
    }
  }

  private initSchema(): void {
    this.db!.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        nickname TEXT NOT NULL,
        avatar TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS solo_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_record_id TEXT UNIQUE,
        game_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        avatar TEXT NOT NULL,
        score REAL NOT NULL,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_solo_scores_game_time ON solo_scores (game_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_solo_scores_game_score ON solo_scores (game_id, score DESC);

      CREATE TABLE IF NOT EXISTS match_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_code TEXT NOT NULL,
        game_id TEXT NOT NULL,
        players_json TEXT NOT NULL,
        winner_ids_json TEXT NOT NULL,
        summary TEXT NOT NULL,
        duration_sec INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_match_records_time ON match_records (created_at DESC);

      CREATE TABLE IF NOT EXISTS word_banks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bank_type TEXT NOT NULL,
        category TEXT NOT NULL,
        primary_text TEXT NOT NULL,
        secondary_text TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_word_banks_type ON word_banks (bank_type);

      CREATE TABLE IF NOT EXISTS quiz_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        question TEXT NOT NULL,
        options_json TEXT NOT NULL,
        answer_index INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  private seedDefaults(): void {
    const db = this.db!;
    const now = Date.now();
    const drawCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM word_banks WHERE bank_type = 'draw'`).get() as { cnt: number };
    if (drawCountRow.cnt === 0) {
      const insertWord = db.prepare(
        `INSERT INTO word_banks (bank_type, category, primary_text, secondary_text, created_at) VALUES (?, ?, ?, ?, ?)`
      );
      for (const item of DEFAULT_DRAW_WORDS) {
        insertWord.run('draw', item.category, item.word, null, now);
      }
    }

    const undercoverCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM word_banks WHERE bank_type = 'undercover'`).get() as { cnt: number };
    if (undercoverCountRow.cnt === 0) {
      const insertWord = db.prepare(
        `INSERT INTO word_banks (bank_type, category, primary_text, secondary_text, created_at) VALUES (?, ?, ?, ?, ?)`
      );
      for (const pair of DEFAULT_UNDERCOVER_PAIRS) {
        insertWord.run('undercover', pair.category, pair.civilian, pair.spy, now);
      }
    }

    const quizCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM quiz_questions`).get() as { cnt: number };
    if (quizCountRow.cnt === 0) {
      const insertQuiz = db.prepare(
        `INSERT INTO quiz_questions (category, question, options_json, answer_index, created_at) VALUES (?, ?, ?, ?, ?)`
      );
      for (const q of DEFAULT_QUIZ_QUESTIONS) {
        insertQuiz.run(q.category, q.question, JSON.stringify(q.options), q.answerIndex, now);
      }
    }
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  createOrUpdatePlayer(params: {
    token?: string;
    nickname: string;
    avatar: string;
  }): { player: PlayerProfile; token: string } {
    if (this.jsonFallback) return this.jsonFallback.createOrUpdatePlayer(params);
    const db = this.db!;
    const now = Date.now();
    const nickname = params.nickname.trim().slice(0, 16) || '玩家';
    const avatar = params.avatar.trim() || 'fox';

    if (params.token) {
      const existing = this.getPlayerByToken(params.token);
      if (existing) {
        db.prepare(`UPDATE players SET nickname = ?, avatar = ?, updated_at = ? WHERE id = ?`).run(
          nickname,
          avatar,
          now,
          existing.id
        );
        return {
          player: { ...existing, nickname, avatar },
          token: params.token,
        };
      }
    }

    const id = 'p_' + crypto.randomBytes(6).toString('hex');
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = this.hashToken(token);

    db.prepare(
      `INSERT INTO players (id, token_hash, nickname, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, tokenHash, nickname, avatar, now, now);

    return {
      player: { id, nickname, avatar, createdAt: now },
      token,
    };
  }

  getPlayerByToken(token: string): PlayerProfile | null {
    if (this.jsonFallback) return this.jsonFallback.getPlayerByToken(token);
    if (!token) return null;
    const tokenHash = this.hashToken(token);
    const row = this.db!
      .prepare(`SELECT id, nickname, avatar, created_at FROM players WHERE token_hash = ?`)
      .get(tokenHash) as { id: string; nickname: string; avatar: string; created_at: number } | undefined;
    if (!row) return null;
    return {
      id: row.id,
      nickname: row.nickname,
      avatar: row.avatar,
      createdAt: row.created_at,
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
    if (this.jsonFallback) return this.jsonFallback.submitSoloScore(params);
    const db = this.db!;
    const createdAt = params.createdAt && Number.isFinite(params.createdAt) ? params.createdAt : Date.now();
    const recordId = params.clientRecordId?.trim() || null;

    if (recordId) {
      const existing = db
        .prepare(
          `SELECT id, game_id, player_id, nickname, avatar, score, meta_json, created_at FROM solo_scores WHERE client_record_id = ?`
        )
        .get(recordId) as
        | {
            id: number;
            game_id: string;
            player_id: string;
            nickname: string;
            avatar: string;
            score: number;
            meta_json: string | null;
            created_at: number;
          }
        | undefined;
      if (existing) {
        return {
          id: existing.id,
          gameId: existing.game_id,
          playerId: existing.player_id,
          nickname: existing.nickname,
          avatar: existing.avatar,
          score: existing.score,
          meta: existing.meta_json ? JSON.parse(existing.meta_json) : undefined,
          createdAt: existing.created_at,
        };
      }
    }

    const res = db
      .prepare(
        `INSERT INTO solo_scores (client_record_id, game_id, player_id, nickname, avatar, score, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        recordId,
        params.gameId,
        params.player.id,
        params.player.nickname,
        params.player.avatar,
        params.score,
        params.meta ? JSON.stringify(params.meta) : null,
        createdAt
      );

    return {
      id: Number(res.lastInsertRowid),
      gameId: params.gameId,
      playerId: params.player.id,
      nickname: params.player.nickname,
      avatar: params.player.avatar,
      score: params.score,
      meta: params.meta,
      createdAt,
    };
  }

  getSoloLeaderboard(params: {
    gameId: string;
    scope: 'all' | 'today';
    direction: 'higher' | 'lower';
    limit?: number;
  }): SoloScoreEntry[] {
    if (this.jsonFallback) return this.jsonFallback.getSoloLeaderboard(params);
    const db = this.db!;
    const limit = Math.min(50, Math.max(1, params.limit ?? 20));
    const order = params.direction === 'lower' ? 'ASC' : 'DESC';
    const since = params.scope === 'today' ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : 0;

    const aggFn = params.direction === 'lower' ? 'MIN' : 'MAX';
    const rows = db
      .prepare(
        `SELECT s.id, s.game_id, s.player_id, s.nickname, s.avatar, s.score, s.meta_json, s.created_at
         FROM solo_scores s
         INNER JOIN (
           SELECT player_id, ${aggFn}(score) AS best_score
           FROM solo_scores
           WHERE game_id = ? AND created_at >= ?
           GROUP BY player_id
         ) b ON s.player_id = b.player_id AND s.score = b.best_score
         WHERE s.game_id = ? AND s.created_at >= ?
         GROUP BY s.player_id
         ORDER BY s.score ${order}, s.created_at ASC
         LIMIT ?`
      )
      .all(params.gameId, since, params.gameId, since, limit) as Array<{
      id: number;
      game_id: string;
      player_id: string;
      nickname: string;
      avatar: string;
      score: number;
      meta_json: string | null;
      created_at: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      gameId: row.game_id,
      playerId: row.player_id,
      nickname: row.nickname,
      avatar: row.avatar,
      score: row.score,
      meta: row.meta_json ? JSON.parse(row.meta_json) : undefined,
      createdAt: row.created_at,
    }));
  }

  recordMatch(params: {
    roomCode: string;
    gameId: string;
    players: Array<{ id: string; nickname: string; avatar: string; isBot?: boolean }>;
    winnerIds: string[];
    summary: string;
    durationSec: number;
  }): MatchRecordEntry {
    if (this.jsonFallback) return this.jsonFallback.recordMatch(params);
    const createdAt = Date.now();
    const res = this.db!
      .prepare(
        `INSERT INTO match_records (room_code, game_id, players_json, winner_ids_json, summary, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.roomCode,
        params.gameId,
        JSON.stringify(params.players),
        JSON.stringify(params.winnerIds),
        params.summary,
        Math.max(0, Math.round(params.durationSec)),
        createdAt
      );

    return {
      id: Number(res.lastInsertRowid),
      roomCode: params.roomCode,
      gameId: params.gameId,
      players: params.players,
      winnerIds: params.winnerIds,
      summary: params.summary,
      durationSec: Math.max(0, Math.round(params.durationSec)),
      createdAt,
    };
  }

  getRecentMatches(limit = 30, gameId?: string): MatchRecordEntry[] {
    if (this.jsonFallback) return this.jsonFallback.getRecentMatches(limit, gameId);
    const db = this.db!;
    const safeLimit = Math.min(100, Math.max(1, limit));
    const rows = (
      gameId
        ? db.prepare(`SELECT * FROM match_records WHERE game_id = ? ORDER BY created_at DESC LIMIT ?`).all(gameId, safeLimit)
        : db.prepare(`SELECT * FROM match_records ORDER BY created_at DESC LIMIT ?`).all(safeLimit)
    ) as Array<{
      id: number;
      room_code: string;
      game_id: string;
      players_json: string;
      winner_ids_json: string;
      summary: string;
      duration_sec: number;
      created_at: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      roomCode: row.room_code,
      gameId: row.game_id,
      players: JSON.parse(row.players_json),
      winnerIds: JSON.parse(row.winner_ids_json),
      summary: row.summary,
      durationSec: row.duration_sec,
      createdAt: row.created_at,
    }));
  }

  listWords(bankType: 'draw' | 'undercover'): WordBankItem[] {
    if (this.jsonFallback) return this.jsonFallback.listWords(bankType);
    const rows = this.db!
      .prepare(`SELECT id, bank_type, category, primary_text, secondary_text, created_at FROM word_banks WHERE bank_type = ? ORDER BY id DESC`)
      .all(bankType) as Array<{
      id: number;
      bank_type: 'draw' | 'undercover';
      category: string;
      primary_text: string;
      secondary_text: string | null;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      bankType: row.bank_type,
      category: row.category,
      primaryText: row.primary_text,
      secondaryText: row.secondary_text,
      createdAt: row.created_at,
    }));
  }

  addWord(params: {
    bankType: 'draw' | 'undercover';
    category: string;
    primaryText: string;
    secondaryText?: string;
  }): WordBankItem {
    if (this.jsonFallback) return this.jsonFallback.addWord(params);
    const now = Date.now();
    const res = this.db!
      .prepare(`INSERT INTO word_banks (bank_type, category, primary_text, secondary_text, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(
        params.bankType,
        params.category.trim() || '自定义',
        params.primaryText.trim(),
        params.bankType === 'undercover' ? (params.secondaryText?.trim() || '') : null,
        now
      );
    return {
      id: Number(res.lastInsertRowid),
      bankType: params.bankType,
      category: params.category.trim() || '自定义',
      primaryText: params.primaryText.trim(),
      secondaryText: params.bankType === 'undercover' ? (params.secondaryText?.trim() || '') : null,
      createdAt: now,
    };
  }

  deleteWord(id: number): boolean {
    if (this.jsonFallback) return this.jsonFallback.deleteWord(id);
    const res = this.db!.prepare(`DELETE FROM word_banks WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  listQuizQuestions(): QuizQuestionItem[] {
    if (this.jsonFallback) return this.jsonFallback.listQuizQuestions();
    const rows = this.db!
      .prepare(`SELECT id, category, question, options_json, answer_index, created_at FROM quiz_questions ORDER BY id DESC`)
      .all() as Array<{
      id: number;
      category: string;
      question: string;
      options_json: string;
      answer_index: number;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      category: row.category,
      question: row.question,
      options: JSON.parse(row.options_json) as [string, string, string, string],
      answerIndex: row.answer_index,
      createdAt: row.created_at,
    }));
  }

  addQuizQuestion(params: {
    category: string;
    question: string;
    options: [string, string, string, string];
    answerIndex: number;
  }): QuizQuestionItem {
    if (this.jsonFallback) return this.jsonFallback.addQuizQuestion(params);
    const now = Date.now();
    const res = this.db!
      .prepare(`INSERT INTO quiz_questions (category, question, options_json, answer_index, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(
        params.category.trim() || '自定义',
        params.question.trim(),
        JSON.stringify(params.options),
        Math.max(0, Math.min(3, Math.floor(params.answerIndex))),
        now
      );
    return {
      id: Number(res.lastInsertRowid),
      category: params.category.trim() || '自定义',
      question: params.question.trim(),
      options: params.options,
      answerIndex: Math.max(0, Math.min(3, Math.floor(params.answerIndex))),
      createdAt: now,
    };
  }

  deleteQuizQuestion(id: number): boolean {
    if (this.jsonFallback) return this.jsonFallback.deleteQuizQuestion(id);
    const res = this.db!.prepare(`DELETE FROM quiz_questions WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  close(): void {
    if (this.jsonFallback) this.jsonFallback.close();
    else this.db?.close();
  }
}
