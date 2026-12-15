export type GameCategory = 'board' | 'party' | 'realtime' | 'solo';

export type SyncMode = 'turn' | 'party' | 'realtime' | 'solo';

export type BuiltinGameId =
  | 'gomoku'
  | 'tictactoe'
  | 'flip-chess'
  | 'ludo'
  | 'xiangqi'
  | 'uno'
  | 'doudizhu'
  | 'draw-guess'
  | 'undercover'
  | 'werewolf'
  | 'quiz-rush'
  | 'snake-arena'
  | 'air-hockey'
  | 'reaction-pk'
  | 'tank-battle'
  | 'game-2048'
  | 'tetris'
  | 'minesweeper';

export interface GameOptionDef {
  key: string;
  label: string;
  type: 'select' | 'boolean';
  defaultValue: string | number | boolean;
  choices?: Array<{ label: string; value: string | number }>;
}

export interface GameManifest {
  id: BuiltinGameId;
  name: string;
  shortName: string;
  category: GameCategory;
  syncMode: SyncMode;
  icon: string;
  accent: string;
  summary: string;
  rules: string[];
  minPlayers: number;
  maxPlayers: number;
  supportsOffline: boolean;
  supportsBots: boolean;
  supportsSpectators: boolean;
  scoreDirection?: 'higher' | 'lower';
  scoreUnit?: string;
  options: GameOptionDef[];
}

export interface CustomGameManifest {
  id: string;
  slug: string;
  name: string;
  icon: string;
  summary: string;
  category: GameCategory;
  entryUrl: string;
  scoreDirection: 'higher' | 'lower';
  scoreUnit: string;
}

export interface PlayerProfile {
  id: string;
  nickname: string;
  avatar: string;
  createdAt?: number;
}

export interface RoomSeat {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  disconnectedAt?: number;
  seatIndex: number;
}

export interface RoomSpectator {
  playerId: string;
  nickname: string;
  avatar: string;
}

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface RoomSummary {
  code: string;
  gameId: BuiltinGameId;
  hostName: string;
  status: RoomStatus;
  isPublic: boolean;
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
  createdAt: number;
}

export interface RoomSnapshot {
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
  gameState: unknown;
  winnerIds?: string[];
  summaryText?: string;
}

export interface QuickChatMessage {
  id: string;
  roomCode: string;
  playerId: string;
  nickname: string;
  avatar: string;
  text: string;
  createdAt: number;
}

export interface AuthStatus {
  passcodeRequired: boolean;
  unlocked: boolean;
  adminEnabled: boolean;
  adminUnlocked: boolean;
  appVersion: string;
  onlineCount: number;
  activeRoomCount: number;
}

export interface SoloScoreEntry {
  id: number;
  gameId: string;
  playerId: string;
  nickname: string;
  avatar: string;
  score: number;
  meta?: Record<string, unknown>;
  createdAt: number;
}

export interface MatchRecordEntry {
  id: number;
  roomCode: string;
  gameId: string;
  players: Array<{ id: string; nickname: string; avatar: string; isBot?: boolean }>;
  winnerIds: string[];
  summary: string;
  durationSec: number;
  createdAt: number;
}

export interface WordBankItem {
  id: number;
  bankType: 'draw' | 'undercover';
  category: string;
  primaryText: string;
  secondaryText?: string | null;
  createdAt: number;
}

export interface QuizQuestionItem {
  id: number;
  category: string;
  question: string;
  options: [string, string, string, string];
  answerIndex: number;
  createdAt: number;
}

export interface LobbyStatsSnapshot {
  onlineCount: number;
  rooms: RoomSummary[];
}

export const QUICK_EMOTES = [
  '👍 干得漂亮',
  '😂 笑死我了',
  '🔥 稳住别浪',
  '😱 完了芭比Q',
  '⏱️ 快点出牌',
  '🎉 再来一局',
  '🤔 让我算算',
  '👏 大佬带飞',
] as const;
