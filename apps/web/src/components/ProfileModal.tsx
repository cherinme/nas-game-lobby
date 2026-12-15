import React, { useState } from 'react';
import { AVATAR_PRESETS, type PlayerProfile } from '@nas-lobby/shared';
import { Sparkles, X } from 'lucide-react';
import { api } from '../lib/api';

interface ProfileModalProps {
  initialProfile: PlayerProfile | null;
  dismissible: boolean;
  onSaved: (profile: PlayerProfile) => void;
  onClose?: () => void;
}

const RANDOM_ADJECTIVES = ['快乐', '闪电', '神秘', '暴走', '淡定', '欧皇', '无敌', '摸鱼', '熬夜', '机智'];
const RANDOM_NOUNS = ['小狐狸', '橘猫', '派大星', '棋圣', '牌王', '特工', '车神', '画伯', '勇者', '玩家'];

function makeRandomNickname(): string {
  const a = RANDOM_ADJECTIVES[Math.floor(Math.random() * RANDOM_ADJECTIVES.length)];
  const b = RANDOM_NOUNS[Math.floor(Math.random() * RANDOM_NOUNS.length)];
  return `${a}${b}`;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  initialProfile,
  dismissible,
  onSaved,
  onClose,
}) => {
  const [nickname, setNickname] = useState(initialProfile?.nickname || makeRandomNickname());
  const [avatar, setAvatar] = useState(initialProfile?.avatar || AVATAR_PRESETS[0].id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nickname.trim();
    if (!cleaned) {
      setError('请起一个响亮的昵称');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await api.saveProfile(cleaned, avatar);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-white">
            {initialProfile ? '修改玩家名片' : '设置你的游戏名片'}
          </h2>
          {dismissible && onClose && (
            <button onClick={onClose} className="p-1.5 rounded-full text-slate-400 hover:bg-slate-800">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-medium text-slate-400">昵称（免注册，自动记住本机）</label>
              <button
                type="button"
                onClick={() => setNickname(makeRandomNickname())}
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
              >
                <Sparkles className="w-3.5 h-3.5" />
                随机一个
              </button>
            </div>
            <input
              type="text"
              maxLength={16}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="输入昵称"
              className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-4 py-3 text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-2">选择头像</label>
            <div className="grid grid-cols-6 gap-2">
              {AVATAR_PRESETS.map((preset) => {
                const selected = preset.id === avatar;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAvatar(preset.id)}
                    className={`aspect-square rounded-2xl bg-gradient-to-br ${preset.bg} flex items-center justify-center text-2xl transition ${
                      selected ? 'ring-2 ring-white scale-105 shadow-lg' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    {preset.emoji}
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p className="text-xs text-rose-400 text-center">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3 font-semibold text-white shadow-lg shadow-indigo-500/25 active:scale-[0.98] disabled:opacity-60"
          >
            {saving ? '保存中...' : initialProfile ? '保存修改' : '进入游戏大厅'}
          </button>
        </form>
      </div>
    </div>
  );
};
