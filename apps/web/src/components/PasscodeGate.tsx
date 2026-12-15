import React, { useState } from 'react';
import { Lock, ShieldCheck, WifiOff } from 'lucide-react';
import { api } from '../lib/api';

interface PasscodeGateProps {
  onUnlocked: () => void;
  offlineHint?: boolean;
}

export const PasscodeGate: React.FC<PasscodeGateProps> = ({ onUnlocked, offlineHint }) => {
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setError('请输入大厅暗号');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await api.unlockPasscode(passcode.trim());
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : '暗号验证失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex flex-col items-center justify-center p-6 bg-gradient-to-b from-slate-950 via-indigo-950/60 to-slate-950">
      <div className="w-full max-w-sm rounded-3xl bg-slate-900/90 border border-slate-800 p-7 shadow-2xl">
        <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 flex items-center justify-center shadow-lg shadow-indigo-500/30">
          <Lock className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-2xl font-bold text-center text-white">NAS 联机游戏大厅</h1>
        <p className="text-sm text-slate-400 text-center mt-2">
          此大厅已开启访问暗号保护，输入一次本机即永久记住
        </p>

        {offlineHint && (
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-amber-500/15 border border-amber-500/30 px-3 py-2 text-xs text-amber-300">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>当前处于离线状态，需先联网输入一次暗号解锁</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="请输入大厅暗号"
            autoFocus
            autoComplete="current-password"
            className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-4 py-3.5 text-center text-lg tracking-widest text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3 py-2 text-xs text-rose-300 text-center">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3.5 font-semibold text-white shadow-lg shadow-indigo-500/25 active:scale-[0.98] disabled:opacity-60 transition"
          >
            <ShieldCheck className="w-5 h-5" />
            <span>{loading ? '正在验证...' : '验证并进入大厅'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
