import React, { useEffect, useRef } from 'react';
import type { CustomGameManifest, PlayerProfile } from '@nas-lobby/shared';
import { ArrowLeft, Trophy } from 'lucide-react';

interface CustomGameViewProps {
  game: CustomGameManifest;
  me: PlayerProfile;
  onBack: () => void;
  onSubmitScore: (score: number) => Promise<{ synced: boolean }>;
  onOpenLeaderboard: () => void;
}

export const CustomGameView: React.FC<CustomGameViewProps> = ({
  game,
  me,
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
        <button onClick={onOpenLeaderboard} className="p-2 rounded-xl bg-slate-800 text-amber-300">
          <Trophy className="w-4 h-4" />
        </button>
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
