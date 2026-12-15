import type { PlayerProfile, RoomSnapshot } from '@nas-lobby/shared';

export interface MultiplayerGameProps {
  room: RoomSnapshot;
  me: PlayerProfile;
  isSpectator: boolean;
  isHost: boolean;
  sendAction: (action: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  soundEnabled: boolean;
}

export interface SoloGameProps {
  me: PlayerProfile;
  soundEnabled: boolean;
  onSubmitScore: (score: number, meta?: Record<string, unknown>) => Promise<{ synced: boolean }>;
  onOpenLeaderboard: () => void;
}
