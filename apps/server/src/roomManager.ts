import crypto from 'node:crypto';
import type { Server as SocketIOServer, Socket } from 'socket.io';
import {
  AVATAR_PRESETS,
  GAME_MAP,
  type BuiltinGameId,
  type LobbyStatsSnapshot,
  type PlayerProfile,
  type QuickChatMessage,
  type RoomSeat,
  type RoomSnapshot,
  type RoomSpectator,
  type RoomStatus,
  type RoomSummary,
} from '@nas-lobby/shared';
import type { AppConfig } from './config.js';
import type { LobbyDatabase } from './db.js';
import { getGamePlugin } from './games/registry.js';
import type { ActionOutcome, GameContext, GameResult, ServerGamePlugin } from './games/types.js';

interface ActiveRoom {
  code: string;
  gameId: BuiltinGameId;
  status: RoomStatus;
  isPublic: boolean;
  hostId: string;
  options: Record<string, string | number | boolean>;
  players: RoomSeat[];
  spectators: RoomSpectator[];
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  gameState: unknown;
  winnerIds?: string[];
  summaryText?: string;
  lastTickAt: number;
  lastBotTickAt: number;
}

const BOT_NAMES = ['机甲阿尔法', '棋圣小宝', '派对达人', '闪电喵', '战术大师', '快乐柴犬', '超级瓦力'];

export class RoomManager {
  private rooms = new Map<string, ActiveRoom>();
  private playerRoom = new Map<string, string>();
  private socketPlayer = new Map<string, PlayerProfile>();
  private playerSockets = new Map<string, Set<string>>();
  private tickHandle: NodeJS.Timeout | null = null;
  private cleanupHandle: NodeJS.Timeout | null = null;

  constructor(
    private io: SocketIOServer,
    private db: LobbyDatabase,
    private config: AppConfig
  ) {
    this.tickHandle = setInterval(() => this.runTicks(), 33);
    this.cleanupHandle = setInterval(() => this.cleanupIdleRooms(), 30_000);
  }

  destroy(): void {
    if (this.tickHandle) clearInterval(this.tickHandle);
    if (this.cleanupHandle) clearInterval(this.cleanupHandle);
  }

  registerSocket(socket: Socket, player: PlayerProfile): void {
    this.socketPlayer.set(socket.id, player);
    let set = this.playerSockets.get(player.id);
    if (!set) {
      set = new Set();
      this.playerSockets.set(player.id, set);
    }
    set.add(socket.id);

    // Auto-reconnect if player already belongs to a room
    const existingCode = this.playerRoom.get(player.id);
    if (existingCode) {
      const room = this.rooms.get(existingCode);
      if (room) {
        const seat = room.players.find((p) => p.playerId === player.id);
        if (seat) {
          seat.connected = true;
          seat.disconnectedAt = undefined;
          seat.nickname = player.nickname;
          seat.avatar = player.avatar;
          socket.join(this.roomChannel(room.code));
          this.broadcastRoomState(room);
        }
      }
    }

    this.broadcastLobbyStats();
  }

  updateSocketPlayer(socket: Socket, player: PlayerProfile): void {
    this.socketPlayer.set(socket.id, player);
    const code = this.playerRoom.get(player.id);
    if (code) {
      const room = this.rooms.get(code);
      if (room) {
        const seat = room.players.find((p) => p.playerId === player.id);
        if (seat) {
          seat.nickname = player.nickname;
          seat.avatar = player.avatar;
        }
        const spec = room.spectators.find((s) => s.playerId === player.id);
        if (spec) {
          spec.nickname = player.nickname;
          spec.avatar = player.avatar;
        }
        this.broadcastRoomState(room);
      }
    }
  }

  unregisterSocket(socket: Socket): void {
    const player = this.socketPlayer.get(socket.id);
    this.socketPlayer.delete(socket.id);
    if (!player) return;

    const set = this.playerSockets.get(player.id);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        this.playerSockets.delete(player.id);
        this.handlePlayerDisconnect(player.id);
      }
    }
    this.broadcastLobbyStats();
  }

  getPlayerForSocket(socketId: string): PlayerProfile | undefined {
    return this.socketPlayer.get(socketId);
  }

  getOnlineCount(): number {
    return this.playerSockets.size;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  listPublicRooms(): RoomSummary[] {
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      list.push(this.toRoomSummary(room));
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  }

  listAllRooms(): RoomSummary[] {
    return Array.from(this.rooms.values())
      .map((r) => this.toRoomSummary(r))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  getLobbyStats(): LobbyStatsSnapshot {
    return {
      onlineCount: this.getOnlineCount(),
      rooms: this.listPublicRooms(),
    };
  }

  getPlayerCurrentRoomCode(playerId: string): string | null {
    const code = this.playerRoom.get(playerId);
    if (code && this.rooms.has(code)) return code;
    return null;
  }

  private roomChannel(code: string): string {
    return `room:${code}`;
  }

  private generateRoomCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = String(1000 + crypto.randomInt(9000));
      if (!this.rooms.has(code)) return code;
    }
    return String(100000 + crypto.randomInt(900000));
  }

  private toRoomSummary(room: ActiveRoom): RoomSummary {
    const manifest = GAME_MAP[room.gameId];
    const host = room.players.find((p) => p.playerId === room.hostId) ?? room.players[0];
    return {
      code: room.code,
      gameId: room.gameId,
      hostName: host?.nickname ?? '未知房主',
      status: room.status,
      isPublic: room.isPublic,
      playerCount: room.players.length,
      maxPlayers: manifest.maxPlayers,
      spectatorCount: room.spectators.length,
      createdAt: room.createdAt,
    };
  }

  private buildDefaultOptions(gameId: BuiltinGameId, overrides?: Record<string, string | number | boolean>): Record<string, string | number | boolean> {
    const manifest = GAME_MAP[gameId];
    const opts: Record<string, string | number | boolean> = {};
    for (const def of manifest.options) {
      opts[def.key] = def.defaultValue;
    }
    if (overrides) {
      for (const def of manifest.options) {
        if (overrides[def.key] !== undefined) {
          opts[def.key] = overrides[def.key];
        }
      }
    }
    return opts;
  }

  createRoom(
    socket: Socket,
    player: PlayerProfile,
    params: { gameId: BuiltinGameId; isPublic?: boolean; options?: Record<string, string | number | boolean> }
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const manifest = GAME_MAP[params.gameId];
    if (!manifest || manifest.syncMode === 'solo') {
      return { ok: false, error: '该游戏为单人模式或暂不支持创建联机房间' };
    }
    if (!getGamePlugin(params.gameId)) {
      return { ok: false, error: '游戏插件未注册' };
    }

    // Leave any existing room first
    this.leaveRoom(player.id, true);

    const code = this.generateRoomCode();
    const now = Date.now();
    const room: ActiveRoom = {
      code,
      gameId: params.gameId,
      status: 'waiting',
      isPublic: params.isPublic !== false,
      hostId: player.id,
      options: this.buildDefaultOptions(params.gameId, params.options),
      players: [
        {
          playerId: player.id,
          nickname: player.nickname,
          avatar: player.avatar,
          isBot: false,
          isHost: true,
          ready: true,
          connected: true,
          seatIndex: 0,
        },
      ],
      spectators: [],
      createdAt: now,
      updatedAt: now,
      gameState: null,
      lastTickAt: now,
      lastBotTickAt: now,
    };

    this.rooms.set(code, room);
    this.playerRoom.set(player.id, code);
    this.joinPlayerSocketsToChannel(player.id, code);
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();

    return { ok: true, room: this.buildSnapshotForPlayer(room, player.id) };
  }

  joinRoom(
    socket: Socket,
    player: PlayerProfile,
    codeRaw: string,
    preferSpectate = false
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const code = codeRaw.trim();
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: `未找到房号 ${code}，请检查房号或重新建房` };
    }

    // Reconnect / already inside
    const existingSeat = room.players.find((p) => p.playerId === player.id);
    if (existingSeat) {
      existingSeat.connected = true;
      existingSeat.disconnectedAt = undefined;
      existingSeat.nickname = player.nickname;
      existingSeat.avatar = player.avatar;
      this.playerRoom.set(player.id, code);
      this.joinPlayerSocketsToChannel(player.id, code);
      this.broadcastRoomState(room);
      return { ok: true, room: this.buildSnapshotForPlayer(room, player.id) };
    }

    const existingSpec = room.spectators.find((s) => s.playerId === player.id);
    if (existingSpec) {
      this.playerRoom.set(player.id, code);
      this.joinPlayerSocketsToChannel(player.id, code);
      return { ok: true, room: this.buildSnapshotForPlayer(room, null) };
    }

    // Leave any other room first
    const prevCode = this.playerRoom.get(player.id);
    if (prevCode && prevCode !== code) {
      this.leaveRoom(player.id, true);
    }

    const manifest = GAME_MAP[room.gameId];
    const canTakeSeat = !preferSpectate && room.status === 'waiting' && room.players.length < manifest.maxPlayers;

    if (canTakeSeat) {
      room.players.push({
        playerId: player.id,
        nickname: player.nickname,
        avatar: player.avatar,
        isBot: false,
        isHost: false,
        ready: false,
        connected: true,
        seatIndex: room.players.length,
      });
    } else if (manifest.supportsSpectators) {
      room.spectators.push({
        playerId: player.id,
        nickname: player.nickname,
        avatar: player.avatar,
      });
    } else {
      return { ok: false, error: '房间已满或游戏已开始' };
    }

    room.updatedAt = Date.now();
    this.playerRoom.set(player.id, code);
    this.joinPlayerSocketsToChannel(player.id, code);
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();

    return { ok: true, room: this.buildSnapshotForPlayer(room, canTakeSeat ? player.id : null) };
  }

  leaveRoom(playerId: string, explicit = true): void {
    const code = this.playerRoom.get(playerId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) {
      this.playerRoom.delete(playerId);
      return;
    }

    // Check spectator first
    const specIdx = room.spectators.findIndex((s) => s.playerId === playerId);
    if (specIdx !== -1) {
      room.spectators.splice(specIdx, 1);
      this.playerRoom.delete(playerId);
      this.leavePlayerSocketsFromChannel(playerId, code);
      this.broadcastRoomState(room);
      this.broadcastLobbyStats();
      return;
    }

    const seatIdx = room.players.findIndex((p) => p.playerId === playerId);
    if (seatIdx === -1) {
      this.playerRoom.delete(playerId);
      return;
    }

    if (!explicit && room.status === 'playing') {
      // Disconnected mid-game: keep seat alive for reconnect grace period!
      room.players[seatIdx].connected = false;
      room.players[seatIdx].disconnectedAt = Date.now();
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
      return;
    }

    // Explicit leave (or waiting/finished state)
    this.playerRoom.delete(playerId);
    this.leavePlayerSocketsFromChannel(playerId, code);

    if (room.status === 'playing') {
      // Mark as disconnected / forfeited if mid-game explicit exit
      room.players[seatIdx].connected = false;
      room.players[seatIdx].disconnectedAt = Date.now();
      const aliveHumans = room.players.filter((p) => !p.isBot && p.connected);
      if (aliveHumans.length === 0) {
        this.closeRoomInternal(room.code, '所有玩家已离开房间');
        return;
      }
      if (room.hostId === playerId) {
        room.hostId = aliveHumans[0].playerId;
        room.players.forEach((p) => (p.isHost = p.playerId === room.hostId));
      }
      this.broadcastRoomState(room);
      this.broadcastLobbyStats();
      return;
    }

    room.players.splice(seatIdx, 1);
    room.players.forEach((p, idx) => (p.seatIndex = idx));

    const remainingHumans = room.players.filter((p) => !p.isBot);
    if (remainingHumans.length === 0) {
      this.closeRoomInternal(room.code, '房间已解散');
      return;
    }

    if (room.hostId === playerId) {
      room.hostId = remainingHumans[0].playerId;
      room.players.forEach((p) => {
        p.isHost = p.playerId === room.hostId;
        if (p.isHost) p.ready = true;
      });
    }

    room.updatedAt = Date.now();
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
  }

  private handlePlayerDisconnect(playerId: string): void {
    const code = this.playerRoom.get(playerId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;

    const seat = room.players.find((p) => p.playerId === playerId);
    if (seat) {
      seat.connected = false;
      seat.disconnectedAt = Date.now();
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
    } else {
      // Spectators simply leave on disconnect
      this.leaveRoom(playerId, true);
    }
  }

  toggleReady(playerId: string): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(playerId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.status !== 'waiting') return { ok: false, error: '游戏已开始' };
    const seat = room.players.find((p) => p.playerId === playerId);
    if (!seat) return { ok: false, error: '观战者无需准备' };
    seat.ready = seat.isHost ? true : !seat.ready;
    room.updatedAt = Date.now();
    this.broadcastRoomState(room);
    return { ok: true };
  }

  updateRoomOptions(
    hostId: string,
    payload: { isPublic?: boolean; options?: Record<string, string | number | boolean> }
  ): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(hostId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.hostId !== hostId) return { ok: false, error: '仅房主可修改设置' };
    if (room.status !== 'waiting') return { ok: false, error: '对局进行中无法修改规则' };

    if (typeof payload.isPublic === 'boolean') {
      room.isPublic = payload.isPublic;
    }
    if (payload.options) {
      room.options = this.buildDefaultOptions(room.gameId, { ...room.options, ...payload.options });
    }
    room.updatedAt = Date.now();
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
    return { ok: true };
  }

  addBot(hostId: string): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(hostId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.hostId !== hostId) return { ok: false, error: '仅房主可添加 AI 机器人' };
    if (room.status !== 'waiting') return { ok: false, error: '仅等待阶段可添加 AI' };

    const manifest = GAME_MAP[room.gameId];
    if (!manifest.supportsBots) return { ok: false, error: '该游戏暂不支持 AI 补位' };
    if (room.players.length >= manifest.maxPlayers) return { ok: false, error: '房间人数已满' };

    const botIndex = room.players.filter((p) => p.isBot).length;
    const botId = `bot_${crypto.randomBytes(4).toString('hex')}`;
    const avatar = AVATAR_PRESETS[(botIndex + 9) % AVATAR_PRESETS.length].id;
    const nickname = `${BOT_NAMES[botIndex % BOT_NAMES.length]} [AI]`;

    room.players.push({
      playerId: botId,
      nickname,
      avatar,
      isBot: true,
      isHost: false,
      ready: true,
      connected: true,
      seatIndex: room.players.length,
    });
    room.updatedAt = Date.now();
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
    return { ok: true };
  }

  kickPlayer(hostId: string, targetId: string): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(hostId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.hostId !== hostId) return { ok: false, error: '仅房主可移出玩家' };
    if (targetId === hostId) return { ok: false, error: '不能移出自己' };
    if (room.status !== 'waiting') return { ok: false, error: '仅等待阶段可移出玩家' };

    const idx = room.players.findIndex((p) => p.playerId === targetId);
    if (idx === -1) return { ok: false, error: '目标不在房间中' };

    const target = room.players[idx];
    room.players.splice(idx, 1);
    room.players.forEach((p, i) => (p.seatIndex = i));

    if (!target.isBot) {
      this.playerRoom.delete(targetId);
      this.leavePlayerSocketsFromChannel(targetId, room.code);
      this.emitToPlayer(targetId, 'room:kicked', { code: room.code, reason: '你已被房主请出房间' });
    }

    room.updatedAt = Date.now();
    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
    return { ok: true };
  }

  startGame(hostId: string): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(hostId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.hostId !== hostId) return { ok: false, error: '仅房主可开始游戏' };
    if (room.status === 'playing') return { ok: false, error: '游戏已经在进行中' };

    const manifest = GAME_MAP[room.gameId];
    if (room.players.length < manifest.minPlayers) {
      return { ok: false, error: `至少需要 ${manifest.minPlayers} 名玩家才能开局` };
    }
    const notReady = room.players.find((p) => !p.isHost && !p.isBot && !p.ready);
    if (notReady) {
      return { ok: false, error: `${notReady.nickname} 尚未准备` };
    }

    const plugin = getGamePlugin(room.gameId);
    if (!plugin) return { ok: false, error: '游戏引擎未就绪' };

    const now = Date.now();
    const ctx = this.makeGameContext(room, now);
    room.gameState = plugin.createInitialState(ctx);
    room.status = 'playing';
    room.startedAt = now;
    room.updatedAt = now;
    room.lastTickAt = now;
    room.lastBotTickAt = now;
    room.winnerIds = undefined;
    room.summaryText = undefined;

    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
    return { ok: true };
  }

  resetToWaiting(hostId: string): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(hostId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.hostId !== hostId) return { ok: false, error: '仅房主可重开房间' };

    // Prune long-disconnected humans when returning to waiting room
    room.players = room.players.filter((p) => p.isBot || p.connected);
    room.players.forEach((p, idx) => {
      p.seatIndex = idx;
      p.ready = p.isHost || p.isBot;
    });
    if (room.players.filter((p) => !p.isBot).length === 0) {
      this.closeRoomInternal(room.code, '房间已结束');
      return { ok: true };
    }

    room.status = 'waiting';
    room.gameState = null;
    room.winnerIds = undefined;
    room.summaryText = undefined;
    room.updatedAt = Date.now();

    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
    return { ok: true };
  }

  handleGameAction(
    playerId: string,
    action: Record<string, unknown>
  ): { ok: boolean; error?: string } {
    const room = this.getRoomByPlayer(playerId);
    if (!room) return { ok: false, error: '不在房间内' };
    if (room.status !== 'playing') return { ok: false, error: '当前不在对局中' };
    if (!room.players.some((p) => p.playerId === playerId)) {
      return { ok: false, error: '观战者不能执行游戏操作' };
    }

    const plugin = getGamePlugin(room.gameId);
    if (!plugin) return { ok: false, error: '游戏引擎未注册' };

    const now = Date.now();
    const outcome = plugin.onAction(room.gameState, playerId, action, this.makeGameContext(room, now));
    return this.applyOutcome(room, outcome, now);
  }

  sendQuickChat(playerId: string, rawText: string): { ok: boolean; error?: string } {
    const code = this.playerRoom.get(playerId);
    if (!code) return { ok: false, error: '不在房间内' };
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: '房间不存在' };

    const text = rawText.trim().slice(0, 60);
    if (!text) return { ok: false, error: '消息不能为空' };

    const seat = room.players.find((p) => p.playerId === playerId);
    const spec = room.spectators.find((s) => s.playerId === playerId);
    const sender = seat ?? spec;
    if (!sender) return { ok: false, error: '无效发送者' };

    const msg: QuickChatMessage = {
      id: crypto.randomBytes(4).toString('hex'),
      roomCode: code,
      playerId,
      nickname: sender.nickname,
      avatar: sender.avatar,
      text,
      createdAt: Date.now(),
    };
    this.io.to(this.roomChannel(code)).emit('room:chat', msg);
    return { ok: true };
  }

  forceCloseRoom(code: string): boolean {
    if (!this.rooms.has(code)) return false;
    this.closeRoomInternal(code, '房间已被管理员关闭');
    return true;
  }

  private closeRoomInternal(code: string, reason: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    this.io.to(this.roomChannel(code)).emit('room:closed', { code, reason });
    for (const p of room.players) {
      if (!p.isBot) {
        this.playerRoom.delete(p.playerId);
        this.leavePlayerSocketsFromChannel(p.playerId, code);
      }
    }
    for (const s of room.spectators) {
      this.playerRoom.delete(s.playerId);
      this.leavePlayerSocketsFromChannel(s.playerId, code);
    }
    this.rooms.delete(code);
    this.broadcastLobbyStats();
  }

  private getRoomByPlayer(playerId: string): ActiveRoom | undefined {
    const code = this.playerRoom.get(playerId);
    if (!code) return undefined;
    return this.rooms.get(code);
  }

  private makeGameContext(room: ActiveRoom, now: number): GameContext {
    return {
      roomCode: room.code,
      players: room.players,
      options: room.options,
      db: this.db,
      now,
    };
  }

  private applyOutcome(room: ActiveRoom, outcome: ActionOutcome | void, now: number): { ok: boolean; error?: string } {
    if (!outcome) return { ok: true };
    if (outcome.error) {
      return { ok: false, error: outcome.error };
    }
    if (outcome.ephemeralEvent) {
      this.io.to(this.roomChannel(room.code)).emit(outcome.ephemeralEvent.event, outcome.ephemeralEvent.payload);
    }
    if (outcome.finished) {
      this.finishGame(room, outcome.finished, now);
      return { ok: true };
    }
    if (outcome.changed) {
      room.updatedAt = now;
      this.broadcastRoomState(room);
    }
    return { ok: true };
  }

  private finishGame(room: ActiveRoom, result: GameResult, now: number): void {
    room.status = 'finished';
    room.winnerIds = result.winnerIds;
    room.summaryText = result.summary;
    room.updatedAt = now;

    const durationSec = room.startedAt ? Math.max(1, Math.round((now - room.startedAt) / 1000)) : 0;
    try {
      this.db.recordMatch({
        roomCode: room.code,
        gameId: room.gameId,
        players: room.players.map((p) => ({
          id: p.playerId,
          nickname: p.nickname,
          avatar: p.avatar,
          isBot: p.isBot,
        })),
        winnerIds: result.winnerIds,
        summary: result.summary,
        durationSec,
      });
    } catch {
      // don't crash game finish if db log fails
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyStats();
  }

  private runTicks(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.status !== 'playing') continue;
      const plugin: ServerGamePlugin<any> | undefined = getGamePlugin(room.gameId);
      if (!plugin) continue;

      if (plugin.onTick && plugin.tickMs) {
        const dt = now - room.lastTickAt;
        if (dt >= plugin.tickMs) {
          room.lastTickAt = now;
          try {
            const outcome = plugin.onTick(room.gameState, dt, this.makeGameContext(room, now));
            this.applyOutcome(room, outcome, now);
          } catch {
            // isolate tick error per room
          }
          if (room.status !== 'playing') continue;
        }
      }

      if (plugin.onBotTick) {
        const botInterval = plugin.botIntervalMs ?? 700;
        if (now - room.lastBotTickAt >= botInterval) {
          room.lastBotTickAt = now;
          const bots = room.players.filter((p) => p.isBot);
          for (const bot of bots) {
            if (room.status !== 'playing') break;
            try {
              const outcome = plugin.onBotTick(room.gameState, bot.playerId, this.makeGameContext(room, now));
              this.applyOutcome(room, outcome, now);
              if (outcome?.changed || outcome?.finished) break;
            } catch {
              // isolate bot error
            }
          }
        }
      }
    }
  }

  private cleanupIdleRooms(): void {
    const now = Date.now();
    for (const room of Array.from(this.rooms.values())) {
      const humans = room.players.filter((p) => !p.isBot);
      const anyConnected = humans.some((p) => p.connected);
      if (!anyConnected) {
        const latestDisconnect = Math.max(
          room.updatedAt,
          ...humans.map((p) => p.disconnectedAt ?? room.updatedAt)
        );
        if (now - latestDisconnect > this.config.reconnectGraceMs) {
          this.closeRoomInternal(room.code, '所有玩家断线超时，房间已回收');
          continue;
        }
      }
      if (now - room.updatedAt > this.config.roomIdleTimeoutMs) {
        this.closeRoomInternal(room.code, '房间长时间无活动，已自动回收');
      }
    }
  }

  private buildSnapshotForPlayer(room: ActiveRoom, playerId: string | null): RoomSnapshot {
    const plugin = getGamePlugin(room.gameId);
    const ctx = this.makeGameContext(room, Date.now());
    const viewState =
      room.gameState && plugin
        ? plugin.getStateForPlayer(room.gameState, playerId, ctx)
        : null;

    return {
      code: room.code,
      gameId: room.gameId,
      status: room.status,
      isPublic: room.isPublic,
      hostId: room.hostId,
      options: room.options,
      players: room.players,
      spectators: room.spectators,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      gameState: viewState,
      winnerIds: room.winnerIds,
      summaryText: room.summaryText,
    };
  }

  broadcastRoomState(room: ActiveRoom): void {
    // Personalized state per seated player (ensures strict secret isolation for UNO/Doudizhu/Undercover/Werewolf)
    for (const seat of room.players) {
      if (seat.isBot || !seat.connected) continue;
      const snap = this.buildSnapshotForPlayer(room, seat.playerId);
      this.emitToPlayer(seat.playerId, 'room:state', snap);
    }
    if (room.spectators.length > 0) {
      const specSnap = this.buildSnapshotForPlayer(room, null);
      for (const spec of room.spectators) {
        this.emitToPlayer(spec.playerId, 'room:state', specSnap);
      }
    }
  }

  private emitToPlayer(playerId: string, event: string, payload: unknown): void {
    const socketIds = this.playerSockets.get(playerId);
    if (!socketIds) return;
    for (const sid of socketIds) {
      this.io.to(sid).emit(event, payload);
    }
  }

  private joinPlayerSocketsToChannel(playerId: string, code: string): void {
    const socketIds = this.playerSockets.get(playerId);
    if (!socketIds) return;
    const channel = this.roomChannel(code);
    for (const sid of socketIds) {
      const sock = this.io.sockets.sockets.get(sid);
      sock?.join(channel);
    }
  }

  private leavePlayerSocketsFromChannel(playerId: string, code: string): void {
    const socketIds = this.playerSockets.get(playerId);
    if (!socketIds) return;
    const channel = this.roomChannel(code);
    for (const sid of socketIds) {
      const sock = this.io.sockets.sockets.get(sid);
      sock?.leave(channel);
    }
  }

  private broadcastLobbyStats(): void {
    this.io.emit('lobby:stats', this.getLobbyStats());
  }
}
