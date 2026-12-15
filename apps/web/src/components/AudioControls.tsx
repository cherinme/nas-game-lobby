import React, { useEffect, useRef, useState } from 'react';
import { Music, Volume2, VolumeX } from 'lucide-react';
import { getBgmTrackTitle, type BgmTrackId } from '../lib/bgm';

interface AudioControlsProps {
  trackId: BgmTrackId;
  bgmEnabled: boolean;
  bgmVolume: number;
  soundEnabled: boolean;
  onToggleBgm: () => void;
  onChangeBgmVolume: (vol: number) => void;
  onToggleSound: () => void;
}

export const AudioControls: React.FC<AudioControlsProps> = ({
  trackId,
  bgmEnabled,
  bgmVolume,
  soundEnabled,
  onToggleBgm,
  onChangeBgmVolume,
  onToggleSound,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const trackTitle = getBgmTrackTitle(trackId);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`relative p-2 rounded-xl border active:scale-95 transition ${
          bgmEnabled
            ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-200'
            : 'bg-slate-800 border-slate-700 text-slate-400'
        }`}
        title={`背景音乐：${trackTitle}`}
      >
        <Music className="w-4 h-4" />
        {bgmEnabled && (
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-slate-900/98 border border-slate-700 p-3.5 shadow-2xl z-50 space-y-3 backdrop-blur">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400">当前专属配乐</div>
              <div className="text-xs font-bold text-indigo-200 truncate mt-0.5">🎵 {trackTitle}</div>
            </div>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                bgmEnabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-500'
              }`}
            >
              {bgmEnabled ? '播放中' : '已静音'}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-200 font-medium">背景音乐 (BGM)</span>
              <button
                type="button"
                onClick={onToggleBgm}
                className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                  bgmEnabled ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {bgmEnabled ? '开启' : '关闭'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400 shrink-0">音量</span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={Math.round(bgmVolume * 100)}
                onChange={(e) => onChangeBgmVolume(Number(e.target.value) / 100)}
                disabled={!bgmEnabled}
                className="flex-1 accent-indigo-500 disabled:opacity-40"
              />
              <span className="text-[11px] text-slate-300 w-8 text-right font-mono">
                {Math.round(bgmVolume * 100)}%
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800">
            <span className="text-xs text-slate-200 font-medium inline-flex items-center gap-1.5">
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
              操作音效 (SFX)
            </span>
            <button
              type="button"
              onClick={onToggleSound}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                soundEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'
              }`}
            >
              {soundEnabled ? '开启' : '关闭'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
