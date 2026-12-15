import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { Server as SocketIOServer } from 'socket.io';
import { GAME_CATALOG, getGameManifest, type AuthStatus, type BuiltinGameId } from '@nas-lobby/shared';
import { loadConfig, type AppConfig } from './config.js';
import { LobbyDatabase } from './db.js';
import { ADMIN_COOKIE, AuthService, UNLOCK_COOKIE } from './auth.js';
import { ensureCustomGamesReadme, resolveCustomGameFile, scanCustomGames } from './customGames.js';
import { RoomManager } from './roomManager.js';
import { registerAllBuiltinGames } from './games/registerAll.js';

const CURRENT_FILE =
  typeof import.meta !== 'undefined' && import.meta.url ? fileURLToPath(import.meta.url) : '';
const CURRENT_DIR = CURRENT_FILE ? path.dirname(CURRENT_FILE) : process.cwd();

function getLanIpv4Addresses(): string[] {
  const out: string[] = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        out.push(info.address);
      }
    }
  }
  return out;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

export interface LobbyServerHandle {
  app: FastifyInstance;
  io: SocketIOServer;
  db: LobbyDatabase;
  rooms: RoomManager;
  config: AppConfig;
  close(): Promise<void>;
}

export async function createLobbyServer(overrides: Partial<AppConfig> = {}): Promise<LobbyServerHandle> {
  const config = loadConfig(overrides);
  ensureCustomGamesReadme(config.customGamesDir);
  registerAllBuiltinGames();

  const db = new LobbyDatabase(config.dbPath);
  const auth = new AuthService(config);

  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' },
    trustProxy: true,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  const io = new SocketIOServer(app.server, {
    cors: { origin: true, credentials: true },
    pingTimeout: 25_000,
    pingInterval: 10_000,
    transports: ['websocket', 'polling'],
  });

  const rooms = new RoomManager(io, db, config);

  const getClientIp = (req: { ip?: string; headers: Record<string, unknown> }): string => {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length > 0) {
      return fwd.split(',')[0].trim();
    }
    return req.ip || 'unknown';
  };

  // ================= Public Health & Auth Endpoints =================
  app.get('/api/health', async () => ({
    ok: true,
    version: config.appVersion,
    mode: config.runtimeMode,
    storageDriver: db.driver,
    onlineCount: rooms.getOnlineCount(),
    activeRoomCount: rooms.getActiveRoomCount(),
    uptimeSec: Math.round(process.uptime()),
  }));

  app.get('/api/server/info', async () => ({
    ok: true,
    mode: config.runtimeMode,
    port: config.port,
    version: config.appVersion,
    passcodeRequired: auth.isPasscodeRequired(),
    lanAddresses: getLanIpv4Addresses(),
    onlineCount: rooms.getOnlineCount(),
    activeRoomCount: rooms.getActiveRoomCount(),
  }));

  app.get('/api/auth/status', async (req): Promise<AuthStatus> => ({
    passcodeRequired: auth.isPasscodeRequired(),
    unlocked: auth.isRequestUnlocked(req),
    adminEnabled: auth.isAdminEnabled(),
    adminUnlocked: auth.isRequestAdmin(req),
    appVersion: config.appVersion,
    onlineCount: rooms.getOnlineCount(),
    activeRoomCount: rooms.getActiveRoomCount(),
  }));

  app.post<{ Body: { passcode?: string } }>('/api/auth/unlock', async (req, reply) => {
    if (!auth.isPasscodeRequired()) {
      return { ok: true, unlocked: true };
    }
    const ip = getClientIp(req);
    const limit = auth.checkRateLimit(ip);
    if (!limit.allowed) {
      return reply.code(429).send({
        ok: false,
        error: `暗号输错次数过多，请 ${limit.retryAfterSec} 秒后再试`,
      });
    }
    const passcode = String(req.body?.passcode ?? '');
    if (!auth.verifyAccessPasscode(passcode)) {
      auth.recordFailure(ip);
      return reply.code(401).send({ ok: false, error: '大厅暗号不正确，请向房主/NAS 主人确认' });
    }
    auth.clearFailures(ip);
    const token = auth.createUnlockToken();
    auth.setAuthCookie(req, reply, UNLOCK_COOKIE, token);
    return { ok: true, unlocked: true, unlockToken: token };
  });

  app.post<{ Body: { passcode?: string } }>('/api/auth/admin/unlock', async (req, reply) => {
    if (!auth.isAdminEnabled()) {
      return reply.code(403).send({ ok: false, error: '未配置 ADMIN_PASSCODE，管理后台已禁用' });
    }
    const ip = `admin:${getClientIp(req)}`;
    const limit = auth.checkRateLimit(ip);
    if (!limit.allowed) {
      return reply.code(429).send({
        ok: false,
        error: `尝试过于频繁，请 ${limit.retryAfterSec} 秒后再试`,
      });
    }
    const passcode = String(req.body?.passcode ?? '');
    if (!auth.verifyAdminPasscode(passcode)) {
      auth.recordFailure(ip);
      return reply.code(401).send({ ok: false, error: '管理口令不正确' });
    }
    auth.clearFailures(ip);
    const token = auth.createAdminToken();
    auth.setAuthCookie(req, reply, ADMIN_COOKIE, token);
    return { ok: true, adminUnlocked: true, adminToken: token };
  });

  // Guard helper for unlocked APIs
  const requireUnlocked = async (req: Parameters<typeof auth.isRequestUnlocked>[0], reply: any) => {
    if (!auth.isRequestUnlocked(req)) {
      return reply.code(401).send({ ok: false, error: '请先输入大厅暗号解锁访问' });
    }
  };

  const requireAdmin = async (req: Parameters<typeof auth.isRequestAdmin>[0], reply: any) => {
    if (!auth.isRequestUnlocked(req) || !auth.isRequestAdmin(req)) {
      return reply.code(403).send({ ok: false, error: '需要管理员权限' });
    }
  };

  // ================= Protected Lobby APIs =================
  app.post<{ Body: { token?: string; nickname?: string; avatar?: string } }>(
    '/api/player/profile',
    { preHandler: requireUnlocked },
    async (req, reply) => {
      const nickname = String(req.body?.nickname ?? '').trim();
      if (!nickname || nickname.length > 16) {
        return reply.code(400).send({ ok: false, error: '请输入 1~16 字的昵称' });
      }
      const avatar = String(req.body?.avatar ?? 'fox').trim();
      const token = req.body?.token ?? (typeof req.headers['x-player-token'] === 'string' ? req.headers['x-player-token'] : undefined);
      const result = db.createOrUpdatePlayer({ token, nickname, avatar });
      return { ok: true, player: result.player, playerToken: result.token };
    }
  );

  app.get('/api/player/me', { preHandler: requireUnlocked }, async (req) => {
    const token = typeof req.headers['x-player-token'] === 'string' ? req.headers['x-player-token'] : '';
    const player = db.getPlayerByToken(token);
    if (!player) return { ok: true, player: null, currentRoomCode: null };
    return {
      ok: true,
      player,
      currentRoomCode: rooms.getPlayerCurrentRoomCode(player.id),
    };
  });

  app.get('/api/catalog', { preHandler: requireUnlocked }, async () => ({
    ok: true,
    builtin: GAME_CATALOG,
    custom: scanCustomGames(config.customGamesDir),
  }));

  app.get('/api/rooms', { preHandler: requireUnlocked }, async () => ({
    ok: true,
    ...rooms.getLobbyStats(),
  }));

  app.post<{
    Body: {
      gameId?: string;
      score?: number;
      clientRecordId?: string;
      meta?: Record<string, unknown>;
      createdAt?: number;
    };
  }>('/api/scores/solo', { preHandler: requireUnlocked }, async (req, reply) => {
    const playerToken = typeof req.headers['x-player-token'] === 'string' ? req.headers['x-player-token'] : '';
    const player = db.getPlayerByToken(playerToken);
    if (!player) return reply.code(401).send({ ok: false, error: '请先设置玩家昵称' });

    const gameId = String(req.body?.gameId ?? '').trim();
    const score = Number(req.body?.score);
    if (!gameId || !Number.isFinite(score) || score < 0) {
      return reply.code(400).send({ ok: false, error: '无效的分数数据' });
    }
    const entry = db.submitSoloScore({
      clientRecordId: req.body?.clientRecordId,
      gameId,
      player,
      score,
      meta: req.body?.meta,
      createdAt: req.body?.createdAt,
    });
    return { ok: true, entry };
  });

  app.post<{
    Body: {
      items?: Array<{
        gameId: string;
        score: number;
        clientRecordId?: string;
        meta?: Record<string, unknown>;
        createdAt?: number;
      }>;
    };
  }>('/api/scores/solo/batch', { preHandler: requireUnlocked }, async (req, reply) => {
    const playerToken = typeof req.headers['x-player-token'] === 'string' ? req.headers['x-player-token'] : '';
    const player = db.getPlayerByToken(playerToken);
    if (!player) return reply.code(401).send({ ok: false, error: '请先设置玩家昵称' });

    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 100) : [];
    const synced: string[] = [];
    for (const item of items) {
      if (!item?.gameId || !Number.isFinite(Number(item.score)) || Number(item.score) < 0) continue;
      db.submitSoloScore({
        clientRecordId: item.clientRecordId,
        gameId: String(item.gameId),
        player,
        score: Number(item.score),
        meta: item.meta,
        createdAt: item.createdAt,
      });
      if (item.clientRecordId) synced.push(item.clientRecordId);
    }
    return { ok: true, syncedCount: items.length, syncedIds: synced };
  });

  app.get<{ Params: { gameId: string }; Querystring: { scope?: string } }>(
    '/api/leaderboard/:gameId',
    { preHandler: requireUnlocked },
    async (req) => {
      const gameId = req.params.gameId;
      const scope = req.query.scope === 'today' ? 'today' : 'all';
      const manifest = getGameManifest(gameId);
      const custom = scanCustomGames(config.customGamesDir).find((g) => g.id === gameId);
      const direction = manifest?.scoreDirection ?? custom?.scoreDirection ?? 'higher';
      const entries = db.getSoloLeaderboard({ gameId, scope, direction, limit: 30 });
      return { ok: true, gameId, scope, direction, entries };
    }
  );

  app.get<{ Querystring: { gameId?: string; limit?: string } }>(
    '/api/matches',
    { preHandler: requireUnlocked },
    async (req) => {
      const limit = Number(req.query.limit ?? 30);
      return {
        ok: true,
        matches: db.getRecentMatches(Number.isFinite(limit) ? limit : 30, req.query.gameId || undefined),
      };
    }
  );

  // ================= Custom External H5 Games Mount =================
  app.get<{ Params: { slug: string; '*': string } }>(
    '/custom-games/:slug/*',
    { preHandler: requireUnlocked },
    async (req, reply) => {
      const filePath = resolveCustomGameFile(config.customGamesDir, req.params.slug, req.params['*'] || 'index.html');
      if (!filePath) return reply.code(404).send('Not Found');
      const ext = path.extname(filePath).toLowerCase();
      reply.type(MIME_MAP[ext] ?? 'application/octet-stream');
      return reply.send(fs.createReadStream(filePath));
    }
  );

  // ================= Admin APIs =================
  app.get<{ Querystring: { type?: string } }>('/api/admin/words', { preHandler: requireAdmin }, async (req) => {
    const bankType = req.query.type === 'undercover' ? 'undercover' : 'draw';
    return { ok: true, items: db.listWords(bankType) };
  });

  app.post<{ Body: { bankType?: 'draw' | 'undercover'; category?: string; primaryText?: string; secondaryText?: string } }>(
    '/api/admin/words',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const bankType = req.body?.bankType === 'undercover' ? 'undercover' : 'draw';
      const primaryText = String(req.body?.primaryText ?? '').trim();
      const secondaryText = String(req.body?.secondaryText ?? '').trim();
      if (!primaryText) return reply.code(400).send({ ok: false, error: '词条不能为空' });
      if (bankType === 'undercover' && !secondaryText) {
        return reply.code(400).send({ ok: false, error: '谁是卧底词条需要同时填写平民词和卧底词' });
      }
      const item = db.addWord({
        bankType,
        category: String(req.body?.category ?? '自定义'),
        primaryText,
        secondaryText,
      });
      return { ok: true, item };
    }
  );

  app.delete<{ Params: { id: string } }>('/api/admin/words/:id', { preHandler: requireAdmin }, async (req) => {
    const deleted = db.deleteWord(Number(req.params.id));
    return { ok: deleted };
  });

  app.get('/api/admin/quiz', { preHandler: requireAdmin }, async () => ({
    ok: true,
    items: db.listQuizQuestions(),
  }));

  app.post<{ Body: { category?: string; question?: string; options?: string[]; answerIndex?: number } }>(
    '/api/admin/quiz',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const question = String(req.body?.question ?? '').trim();
      const opts = Array.isArray(req.body?.options) ? req.body.options.map((s) => String(s).trim()) : [];
      if (!question || opts.length !== 4 || opts.some((o) => !o)) {
        return reply.code(400).send({ ok: false, error: '请填写完整题目和 4 个非空选项' });
      }
      const item = db.addQuizQuestion({
        category: String(req.body?.category ?? '自定义'),
        question,
        options: [opts[0], opts[1], opts[2], opts[3]],
        answerIndex: Number(req.body?.answerIndex ?? 0),
      });
      return { ok: true, item };
    }
  );

  app.delete<{ Params: { id: string } }>('/api/admin/quiz/:id', { preHandler: requireAdmin }, async (req) => {
    const deleted = db.deleteQuizQuestion(Number(req.params.id));
    return { ok: deleted };
  });

  app.get('/api/admin/rooms', { preHandler: requireAdmin }, async () => ({
    ok: true,
    rooms: rooms.listAllRooms(),
    customGames: scanCustomGames(config.customGamesDir),
  }));

  app.delete<{ Params: { code: string } }>('/api/admin/rooms/:code', { preHandler: requireAdmin }, async (req) => ({
    ok: rooms.forceCloseRoom(req.params.code),
  }));

  // ================= Socket.IO Authentication & Events =================
  io.use((socket, next) => {
    const cookies = auth.parseCookieHeader(socket.handshake.headers.cookie);
    const unlockToken =
      (typeof socket.handshake.auth?.unlockToken === 'string' ? socket.handshake.auth.unlockToken : undefined) ??
      cookies[UNLOCK_COOKIE];

    if (!auth.isUnlockTokenValid(unlockToken)) {
      return next(new Error('PASSCODE_REQUIRED'));
    }

    const playerToken = typeof socket.handshake.auth?.playerToken === 'string' ? socket.handshake.auth.playerToken : '';
    const player = db.getPlayerByToken(playerToken);
    if (!player) {
      return next(new Error('PROFILE_REQUIRED'));
    }

    socket.data.player = player;
    next();
  });

  io.on('connection', (socket) => {
    const player = socket.data.player as { id: string; nickname: string; avatar: string };
    rooms.registerSocket(socket, player);

    socket.on('lobby:subscribe', (ack?: (res: unknown) => void) => {
      ack?.({ ok: true, ...rooms.getLobbyStats(), currentRoomCode: rooms.getPlayerCurrentRoomCode(player.id) });
    });

    socket.on(
      'room:create',
      (
        payload: { gameId: BuiltinGameId; isPublic?: boolean; options?: Record<string, string | number | boolean> },
        ack?: (res: unknown) => void
      ) => {
        const latest = rooms.getPlayerForSocket(socket.id) ?? player;
        ack?.(rooms.createRoom(socket, latest, payload));
      }
    );

    socket.on(
      'room:join',
      (payload: { code: string; spectate?: boolean }, ack?: (res: unknown) => void) => {
        const latest = rooms.getPlayerForSocket(socket.id) ?? player;
        ack?.(rooms.joinRoom(socket, latest, String(payload?.code ?? ''), Boolean(payload?.spectate)));
      }
    );

    socket.on('room:leave', (ack?: (res: unknown) => void) => {
      rooms.leaveRoom(player.id, true);
      ack?.({ ok: true });
    });

    socket.on('room:ready', (ack?: (res: unknown) => void) => {
      ack?.(rooms.toggleReady(player.id));
    });

    socket.on(
      'room:options',
      (payload: { isPublic?: boolean; options?: Record<string, string | number | boolean> }, ack?: (res: unknown) => void) => {
        ack?.(rooms.updateRoomOptions(player.id, payload ?? {}));
      }
    );

    socket.on('room:addBot', (ack?: (res: unknown) => void) => {
      ack?.(rooms.addBot(player.id));
    });

    socket.on('room:kick', (payload: { targetId: string }, ack?: (res: unknown) => void) => {
      ack?.(rooms.kickPlayer(player.id, String(payload?.targetId ?? '')));
    });

    socket.on('room:start', (ack?: (res: unknown) => void) => {
      ack?.(rooms.startGame(player.id));
    });

    socket.on('room:reset', (ack?: (res: unknown) => void) => {
      ack?.(rooms.resetToWaiting(player.id));
    });

    socket.on('game:action', (action: Record<string, unknown>, ack?: (res: unknown) => void) => {
      ack?.(rooms.handleGameAction(player.id, action ?? {}));
    });

    socket.on('room:chat', (payload: { text: string }, ack?: (res: unknown) => void) => {
      ack?.(rooms.sendQuickChat(player.id, String(payload?.text ?? '')));
    });

    socket.on('player:refresh', (payload: { nickname: string; avatar: string }) => {
      const updated = { ...player, nickname: payload.nickname, avatar: payload.avatar };
      rooms.updateSocketPlayer(socket, updated);
    });

    socket.on('disconnect', () => {
      rooms.unregisterSocket(socket);
    });
  });

  // ================= Static PWA Web Assets =================
  const webDistDir = config.webDistDir ?? path.resolve(CURRENT_DIR, '../../web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
      cacheControl: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('game-chunks.json')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });

    // SPA fallback for client navigation routes (e.g., /join/1234, /admin, /cache)
    app.setNotFoundHandler((req, reply) => {
      const cleanPath = req.url.split('?')[0];
      if (
        cleanPath.startsWith('/api/') ||
        cleanPath.startsWith('/socket.io/') ||
        cleanPath.startsWith('/custom-games/') ||
        path.extname(cleanPath) !== ''
      ) {
        return reply.code(404).send({ ok: false, error: 'Not Found' });
      }
      reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return reply.sendFile('index.html');
    });
  }

  return {
    app,
    io,
    db,
    rooms,
    config,
    async close() {
      rooms.destroy();
      await io.close();
      await app.close();
      db.close();
    },
  };
}

// Start server when executed directly
const isDirectMain = Boolean(
  CURRENT_FILE && process.argv[1] && path.resolve(process.argv[1]) === CURRENT_FILE
);
if (isDirectMain) {
  createLobbyServer()
    .then(async (handle) => {
      await handle.app.listen({ port: handle.config.port, host: handle.config.host });
      console.log(`[NAS Game Lobby] listening on http://${handle.config.host}:${handle.config.port}`);
      console.log(`[NAS Game Lobby] storage driver: ${handle.db.driver}`);
      console.log(`[NAS Game Lobby] passcode protection: ${handle.config.accessPasscode ? 'ENABLED' : 'OPEN'}`);
      console.log(`[NAS Game Lobby] data dir: ${handle.config.dataDir}`);

      const shutdown = async () => {
        console.log('[NAS Game Lobby] shutting down...');
        await handle.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start NAS Game Lobby:', err);
      process.exit(1);
    });
}
