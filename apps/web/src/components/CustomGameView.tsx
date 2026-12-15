import React, { useEffect, useRef } from 'react';
import type { CustomGameManifest, PlayerProfile } from '@nas-lobby/shared';
import { ArrowLeft, Trophy } from 'lucide-react';
import { AudioControls } from './AudioControls';

interface CustomGameViewProps {
  game: CustomGameManifest;
  me: PlayerProfile;
  bgmEnabled: boolean;
  bgmVolume: number;
  soundEnabled: boolean;
  onToggleBgm: () => void;
  onChangeBgmVolume: (vol: number) => void;
  onToggleSound: () => void;
  onBack: () => void;
  onSubmitScore: (score: number) => Promise<{ synced: boolean }>;
  onOpenLeaderboard: () => void;
}

export const CustomGameView: React.FC<CustomGameViewProps> = ({
  game,
  me,
  bgmEnabled,
  bgmVolume,
  soundEnabled,
  onToggleBgm,
  onChangeBgmVolume,
  onToggleSound,
  onBack,
  onSubmitScore,
  onOpenLeaderboard,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; score?: number } | null;
      if (data?.type === 'NGL_SUBMIT_SCORE' && Number.isFinite(Number(data.score))) {
        onSubmitScore(Number(data.score));
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [onSubmitScore]);

  return (
    <div className="h-full flex flex-col bg-slate-950">
      <header className="flex items-center justify-between px-3 py-2.5 bg-slate-900 border-b border-slate-800">
        <button onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <ArrowLeft className="w-4 h-4" />
          返回大厅
        </button>
        <div className="text-sm font-bold text-white">
          {game.icon} {game.name}
        </div>
        <div className="flex items-center gap-1.5">
          <AudioControls
            trackId="custom"
            bgmEnabled={bgmEnabled}
            bgmVolume={bgmVolume}
            soundEnabled={soundEnabled}
            onToggleBgm={onToggleBgm}
            onChangeBgmVolume={onChangeBgmVolume}
            onToggleSound={onToggleSound}
          />
          <button onClick={onOpenLeaderboard} className="p-2 rounded-xl bg-slate-800 text-amber-300">
            <Trophy className="w-4 h-4" />
          </button>
        </div>
      </header>
      <iframe
        ref={iframeRef}
        src={game.entryUrl}
        title={game.name}
        sandbox="allow-scripts allow-same-origin allow-pointer-lock"
        onLoad={() => {
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'NGL_PLAYER_INFO', player: { id: me.id, nickname: me.nickname, avatar: me.avatar } },
            window.location.origin
          );
        }}
        className="flex-1 w-full border-0 bg-black"
      />
    </div>
  );
};
