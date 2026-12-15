import React, { useCallback, useEffect, useState } from 'react';
import { GAME_MAP, type CustomGameManifest, type QuizQuestionItem, type RoomSummary, type WordBankItem } from '@nas-lobby/shared';
import { Lock, Plus, Shield, Trash2 } from 'lucide-react';
import { api } from '../lib/api';

interface AdminViewProps {
  adminEnabled: boolean;
  adminUnlocked: boolean;
  onAdminUnlocked: () => void;
}

export const AdminView: React.FC<AdminViewProps> = ({
  adminEnabled,
  adminUnlocked,
  onAdminUnlocked,
}) => {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'draw' | 'undercover' | 'quiz' | 'rooms'>('draw');

  const [words, setWords] = useState<WordBankItem[]>([]);
  const [quizItems, setQuizItems] = useState<QuizQuestionItem[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [customGames, setCustomGames] = useState<CustomGameManifest[]>([]);

  // Form inputs
  const [category, setCategory] = useState('熟人梗');
  const [primaryText, setPrimaryText] = useState('');
  const [secondaryText, setSecondaryText] = useState('');

  const [quizQuestion, setQuizQuestion] = useState('');
  const [quizOpts, setQuizOpts] = useState<[string, string, string, string]>(['', '', '', '']);
  const [quizAns, setQuizAns] = useState(0);

  const loadData = useCallback(async () => {
    if (!adminUnlocked) return;
    if (tab === 'draw' || tab === 'undercover') {
      const res = await api.adminListWords(tab);
      setWords(res.items);
    } else if (tab === 'quiz') {
      const res = await api.adminListQuiz();
      setQuizItems(res.items);
    } else {
      const res = await api.adminListRooms();
      setRooms(res.rooms);
      setCustomGames(res.customGames);
    }
  }, [adminUnlocked, tab]);

  useEffect(() => {
    loadData().catch(() => undefined);
  }, [loadData]);

  if (!adminEnabled) {
    return (
      <div className="rounded-3xl bg-slate-900 border border-slate-800 p-6 text-center space-y-2">
        <Shield className="w-8 h-8 text-slate-500 mx-auto" />
        <h3 className="font-bold text-white">管理后台未启用</h3>
        <p className="text-xs text-slate-400">
          在 Docker 环境变量中配置 <code className="text-indigo-300">ADMIN_PASSCODE</code> 后即可启用自定义词库、题库与房间管理。
        </p>
      </div>
    );
  }

  if (!adminUnlocked) {
    return (
      <div className="rounded-3xl bg-slate-900 border border-slate-800 p-6 max-w-sm mx-auto space-y-4">
        <div className="flex items-center gap-2 text-white font-bold">
          <Lock className="w-5 h-5 text-indigo-400" />
          管理员口令验证
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            try {
              await api.unlockAdmin(passcode);
              onAdminUnlocked();
            } catch (err) {
              setError(err instanceof Error ? err.message : '验证失败');
            }
          }}
          className="space-y-3"
        >
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="输入 ADMIN_PASSCODE"
            className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-4 py-3 text-sm text-white"
          />
          {error && <div className="text-xs text-rose-400">{error}</div>}
          <button type="submit" className="w-full rounded-2xl bg-indigo-500 py-3 text-sm font-bold text-white">
            解锁后台
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {[
          { id: 'draw', label: '你画我猜词库' },
          { id: 'undercover', label: '谁是卧底词库' },
          { id: 'quiz', label: '抢答题库' },
          { id: 'rooms', label: '房间与外置游戏' },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as typeof tab)}
            className={`px-3.5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap ${
              tab === item.id ? 'bg-indigo-500 text-white' : 'bg-slate-900 border border-slate-800 text-slate-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {(tab === 'draw' || tab === 'undercover') && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!primaryText.trim()) return;
              await api.adminAddWord({
                bankType: tab,
                category,
                primaryText,
                secondaryText: tab === 'undercover' ? secondaryText : undefined,
              });
              setPrimaryText('');
              setSecondaryText('');
              loadData();
            }}
            className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-2.5"
          >
            <div className="text-xs font-bold text-white">新增词条</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="分类"
                className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
              />
              <input
                value={primaryText}
                onChange={(e) => setPrimaryText(e.target.value)}
                placeholder={tab === 'draw' ? '画板词语（如：珍珠奶茶）' : '平民词（如：奶茶）'}
                className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
              />
            </div>
            {tab === 'undercover' && (
              <input
                value={secondaryText}
                onChange={(e) => setSecondaryText(e.target.value)}
                placeholder="卧底词（如：咖啡）"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
              />
            )}
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-500 py-2 text-xs font-bold text-white"
            >
              <Plus className="w-4 h-4" />
              添加到词库
            </button>
          </form>

          <div className="rounded-3xl bg-slate-900 border border-slate-800 divide-y divide-slate-800 max-h-[50vh] overflow-y-auto">
            {words.map((w) => (
              <div key={w.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <div>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 mr-2">{w.category}</span>
                  <span className="text-white font-semibold">{w.primaryText}</span>
                  {w.secondaryText && <span className="text-rose-300 ml-2">vs {w.secondaryText}</span>}
                </div>
                <button
                  onClick={async () => {
                    await api.adminDeleteWord(w.id);
                    loadData();
                  }}
                  className="p-1 text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'quiz' && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quizQuestion.trim() || quizOpts.some((o) => !o.trim())) return;
              await api.adminAddQuiz({
                category,
                question: quizQuestion,
                options: quizOpts,
                answerIndex: quizAns,
              });
              setQuizQuestion('');
              setQuizOpts(['', '', '', '']);
              loadData();
            }}
            className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-2.5"
          >
            <div className="text-xs font-bold text-white">新增抢答题目</div>
            <input
              value={quizQuestion}
              onChange={(e) => setQuizQuestion(e.target.value)}
              placeholder="输入题干..."
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              {quizOpts.map((val, i) => (
                <input
                  key={i}
                  value={val}
                  onChange={(e) => {
                    const next = [...quizOpts] as [string, string, string, string];
                    next[i] = e.target.value;
                    setQuizOpts(next);
                  }}
                  placeholder={`选项 ${String.fromCharCode(65 + i)}`}
                  className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              ))}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>正确答案：</span>
              <div className="flex gap-1.5">
                {[0, 1, 2, 3].map((i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setQuizAns(i)}
                    className={`w-8 h-8 rounded-lg font-bold ${quizAns === i ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-slate-400'}`}
                  >
                    {String.fromCharCode(65 + i)}
                  </button>
                ))}
              </div>
            </div>
            <button type="submit" className="w-full rounded-xl bg-indigo-500 py-2 text-xs font-bold text-white">
              添加题目
            </button>
          </form>

          <div className="rounded-3xl bg-slate-900 border border-slate-800 divide-y divide-slate-800 max-h-[50vh] overflow-y-auto">
            {quizItems.map((q) => (
              <div key={q.id} className="flex items-start justify-between gap-2 px-4 py-3 text-xs">
                <div>
                  <div className="text-white font-semibold">{q.question}</div>
                  <div className="text-slate-400 mt-1">
                    答案：{q.options[q.answerIndex]}
                  </div>
                </div>
                <button
                  onClick={async () => {
                    await api.adminDeleteQuiz(q.id);
                    loadData();
                  }}
                  className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'rooms' && (
        <div className="space-y-4">
          <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
            <div className="text-xs font-bold text-white">当前活跃房间 ({rooms.length})</div>
            {rooms.length === 0 ? (
              <div className="text-xs text-slate-500">暂无活跃房间</div>
            ) : (
              rooms.map((r) => (
                <div key={r.code} className="flex items-center justify-between bg-slate-950 rounded-xl px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono text-indigo-300 mr-2">#{r.code}</span>
                    <span className="text-white font-semibold">{GAME_MAP[r.gameId]?.name}</span>
                    <span className="text-slate-400 ml-2">({r.playerCount}人 · {r.status})</span>
                  </div>
                  <button
                    onClick={async () => {
                      await api.adminCloseRoom(r.code);
                      loadData();
                    }}
                    className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-rose-300 font-semibold"
                  >
                    强制关闭
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-2">
            <div className="text-xs font-bold text-white">NAS 外置挂载 H5 游戏 (/data/custom-games)</div>
            <p className="text-[11px] text-slate-400">
              将静态 HTML5 小游戏文件夹放入挂载目录 <code className="text-indigo-300">/data/custom-games/&lt;slug&gt;/</code>（含 <code className="text-indigo-300">index.html</code>），刷新大厅即可游玩。
            </p>
            {customGames.length === 0 ? (
              <div className="text-xs text-slate-500 pt-1">当前未检测到外置游戏目录</div>
            ) : (
              customGames.map((c) => (
                <div key={c.id} className="rounded-xl bg-slate-950 px-3 py-2 text-xs text-slate-200">
                  {c.icon} {c.name} <span className="text-slate-500">({c.slug})</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
