import type { BuiltinGameId, RoomSeat } from '@nas-lobby/shared';
import type { LobbyDatabase } from '../db.js';

export interface GameContext {
  roomCode: string;
  players: RoomSeat[];
  options: Record<string, string | number | boolean>;
  db: LobbyDatabase;
  now: number;
}

export interface GameResult {
  winnerIds: string[];
  summary: string;
}

export interface ActionOutcome {
  changed?: boolean;
  error?: string;
  finished?: GameResult;
  ephemeralEvent?: { event: string; payload: unknown };
}

export interface ServerGamePlugin<TState = unknown> {
  id: BuiltinGameId;
  tickMs?: number;
  botIntervalMs?: number;
  createInitialState(ctx: GameContext): TState;
  onAction(
    state: TState,
    playerId: string,
    action: Record<string, unknown>,
    ctx: GameContext
  ): ActionOutcome;
  onTick?(state: TState, dtMs: number, ctx: GameContext): ActionOutcome | void;
  onBotTick?(state: TState, botId: string, ctx: GameContext): ActionOutcome | void;
  getStateForPlayer(state: TState, playerId: string | null, ctx: GameContext): unknown;
}
