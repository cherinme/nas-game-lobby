import React, { useCallback, useEffect, useState } from 'react';
import { GAME_CATALOG } from '@nas-lobby/shared';
import { CheckCircle2, CloudUpload, Download, HardDrive, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import {
  clearAllGameCaches,
  formatBytes,
  inspectGameCaches,
  precacheAllGames,
  precacheGame,
  type GameCacheStatus,
} from '../lib/pwaCache';
import { flushOfflineScoreQueue, listPendingOfflineScores } from '../lib/offlineDb';

interface CacheManagerViewProps {
  online: boolean;
  onCacheUpdated: (statuses: Record<string, GameCacheStatus>) => void;
  onSyncComplete: (count: number) => void;
}

export const CacheManagerView: React.FC<CacheManagerViewProps> = ({
  online,
  onCacheUpdated,
  onSyncComplete,
}) => {
  const [supported, setSupported] = useState(true);
  const [statuses, setStatuses] = useState<Record<string, GameCacheStatus>>({});
  const [totalBytes, setTotalBytes] = useState(0);
  const [cachedCount, setCachedCount] = useState(0);
  const [pendingScores, setPendingScores] = useState(0);
  const [busyText, setBusyText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const refresh = useCallback(async () => {
    const info = await inspectGameCaches();
    setSupported(info.supported);
    setStatuses(info.statuses);
    setTotalBytes(info.totalBytes);
    setCachedCount(info.cachedCount);
    onCacheUpdated(info.statuses);
    const pending = await listPendingOfflineScores();
    setPendingScores(pending.length);
  }, [onCacheUpdated]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleCacheAll = async () => {
    if (!online) return;
    setBusyText('正在将全部 18 款小游戏缓存到手机本地...');
    setProgress({ done: 0, total: GAME_CATALOG.length });
    try {
      await precacheAllGames((done, total, name) => {
        setProgress({ done, total });
        setBusyText(`正在缓存 (${done}/${total})：${name}`);
      });
    } finally {
      setBusyText('');
      setProgress(null);
      await refresh();
    }
  };

  const handleCacheSingle = async (gameId: (typeof GAME_CATALOG)[number]['id']) => {
    if (!online) return;
    setBusyText('正在缓存游戏包...');
    try {
      await precacheGame(gameId);
    } finally {
      setBusyText('');
      await refresh();
    }
  };

  const handleClear = async () => {
    await clearAllGameCaches();
    await refresh();
  };

  const handleSyncScores = async () => {
    const synced = await flushOfflineScoreQueue();
    onSyncComplete(synced);
    await refresh();
  };

  return (
    <div className="space-y-4 pb-24">
      <div className="rounded-3xl bg-gradient-to-br from-indigo-600/20 to-slate-900 border border-indigo-500/25 p-5 space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-indigo-400" />
              手机端 PWA 离线缓存中心
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              缓存后的游戏包常驻手机本地，进房秒开省流量；单人游戏无网照常玩。
            </p>
          </div>
          <button onClick={refresh} className="p-2 rounded-xl bg-slate-800 text-slate-300">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-2xl bg-slate-950/70 p-3">
            <div className="text-xl font-black text-white">
              {cachedCount}/{GAME_CATALOG.length}
            </div>
            <div className="text-[11px] text-slate-400">已缓存游戏</div>
          </div>
          <div className="rounded-2xl bg-slate-950/70 p-3">
            <div className="text-xl font-black text-indigo-300">{formatBytes(totalBytes)}</div>
            <div className="text-[11px] text-slate-400">本地占用</div>
          </div>
          <div className="rounded-2xl bg-slate-950/70 p-3">
            <div className="text-xl font-black text-amber-300">{pendingScores}</div>
            <div className="text-[11px] text-slate-400">待同步成绩</div>
          </div>
        </div>

        {!supported && (
          <div className="rounded-2xl bg-amber-500/15 border border-amber-500/30 p-3 text-xs text-amber-200">
            当前浏览环境不支持 CacheStorage（请确认通过 HTTPS 域名访问 NAS 以启用完整 PWA 离线缓存）。
          </div>
        )}

        {progress && (
          <div className="space-y-1.5">
            <div className="text-xs text-indigo-300">{busyText}</div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={handleCacheAll}
            disabled={!online || !supported || !!busyText}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3 text-sm font-bold text-white shadow-lg active:scale-[0.98] disabled:opacity-40"
          >
            <Download className="w-4 h-4" />
            一键缓存全部 18 款游戏
          </button>
          <button
            onClick={handleClear}
            disabled={!supported || !!busyText || cachedCount === 0}
            className="px-4 rounded-2xl bg-slate-800 text-rose-300 text-xs font-semibold disabled:opacity-40"
            title="清除本地游戏缓存"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {pendingScores > 0 && (
          <button
            onClick={handleSyncScores}
            disabled={!online}
            className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500/20 border border-amber-500/40 py-2.5 text-xs font-semibold text-amber-200 disabled:opacity-40"
          >
            <CloudUpload className="w-4 h-4" />
            立即上传 {pendingScores} 条离线成绩到 NAS 排行榜
          </button>
        )}
      </div>

      {/* Add to Home Screen Tip */}
      <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 flex gap-3">
        <Smartphone className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-300 space-y-1">
          <div className="font-bold text-white">像原生 App 一样安装到手机桌面</div>
          <p className="text-slate-400 leading-relaxed">
            iPhone Safari 点击底部“分享” → “添加到主屏幕”；Android Chrome/Edge 点击菜单 → “安装应用”。安装后全屏无地址栏，体验最佳。
          </p>
        </div>
      </div>

      {/* Per-game Cache List */}
      <div className="rounded-3xl bg-slate-900 border border-slate-800 divide-y divide-slate-800/80 overflow-hidden">
        {GAME_CATALOG.map((g) => {
          const st = statuses[g.id];
          return (
            <div key={g.id} className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xl">{g.icon}</span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{g.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {st?.cached ? `已缓存 · ${formatBytes(st.bytes)}` : '未缓存（首次打开自动缓存）'}
                  </div>
                </div>
              </div>
              {st?.cached ? (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  就绪
                </span>
              ) : (
                <button
                  disabled={!online || !supported || !!busyText}
                  onClick={() => handleCacheSingle(g.id)}
                  className="rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-indigo-300 disabled:opacity-40"
                >
                  缓存
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
