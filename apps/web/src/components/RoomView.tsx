import React, { Suspense, useEffect, useState } from 'react';
import {
  GAME_MAP,
  QUICK_EMOTES,
  getAvatarPreset,
  type PlayerProfile,
  type QuickChatMessage,
  type RoomSnapshot,
} from '@nas-lobby/shared';
import {
  Bot,
  Check,
  Copy,
  Crown,
  LogOut,
  MessageCircle,
  Play,
  QrCode,
  RotateCcw,
  Send,
  Settings2,
  Trash2,
  Trophy,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { generateQrDataUrl } from '../lib/qrcode';
import { MULTIPLAYER_GAMES } from '../games/registry';
import { AudioControls } from './AudioControls';

interface RoomViewProps {
  room: RoomSnapshot;
  me: PlayerProfile;
  connected: boolean;
  bgmEnabled: boolean;
  bgmVolume: number;
  soundEnabled: boolean;
  chatMessages: QuickChatMessage[];
  onToggleBgm: () => void;
  onChangeBgmVolume: (vol: number) => void;
  onToggleSound: () => void;
  onLeave: () => void;
  onToggleReady: () => void;
  onAddBot: () => void;
  onKick: (targetId: string) => void;
  onUpdateOptions: (payload: { isPublic?: boolean; options?: Record<string, string | number | boolean> }) => void;
  onStart: () => void;
  onResetToWaiting: () => void;
  onSendAction: (action: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  onSendChat: (text: string) => void;
}

export const RoomView: React.FC<RoomViewProps> = ({
  room,
  me,
  connected,
  bgmEnabled,
  bgmVolume,
  soundEnabled,
  chatMessages,
  onToggleBgm,
  onChangeBgmVolume,
  onToggleSound,
  onLeave,
  onToggleReady,
  onAddBot,
  onKick,
  onUpdateOptions,
  onStart,
  onResetToWaiting,
  onSendAction,
  onSendChat,
}) => {
  const manifest = GAME_MAP[room.gameId];
  const isHost = room.hostId === me.id;
  const mySeat = room.players.find((p) => p.playerId === me.id);
  const isSpectator = !mySeat;

  const [showQr, setShowQr] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [chatText, setChatText] = useState('');
  const [unreadChat, setUnreadChat] = useState(0);

  const shareLink = `${window.location.origin}/join/${room.code}`;

  useEffect(() => {
    if (showQr) {
      generateQrDataUrl(shareLink).then(setQrUrl).catch(() => undefined);
    }
  }, [showQr, shareLink]);

  useEffect(() => {
    if (!showChat && chatMessages.length > 0) {
      setUnreadChat((c) => c + 1);
    }
  }, [chatMessages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // fallback
    }
  };

  const canStart =
    isHost &&
    room.players.length >= manifest.minPlayers &&
    room.players.every((p) => p.isHost || p.isBot || p.ready);

  const GameComponent = MULTIPLAYER_GAMES[room.gameId];

  const handleSendCustomChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    onSendChat(chatText.trim());
    setChatText('');
  };

  return (
    <div className="min-h-full flex flex-col bg-slate-950">
      {/* Compact Room Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-900/95 backdrop-blur border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={onLeave}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 active:scale-95"
            title="离开房间"
          >
            <LogOut className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-base">{manifest.icon}</span>
              <span className="font-bold text-sm text-white truncate">{manifest.shortName}</span>
              <span className="rounded-md bg-indigo-500/20 border border-indigo-500/30 px-1.5 py-0.5 font-mono text-xs font-bold text-indigo-300">
                #{room.code}
              </span>
            </div>
            {isSpectator && (
              <div className="text-[10px] text-amber-300">正在观战中</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!connected && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-1 text-[11px] text-rose-300">
              <WifiOff className="w-3.5 h-3.5" />
              重连中
            </span>
          )}
          <button
            onClick={() => setShowQr(true)}
            className="p-2 rounded-xl bg-slate-800 text-slate-200 active:scale-95"
            title="房间二维码"
          >
            <QrCode className="w-4 h-4" />
          </button>
          <AudioControls
            trackId={room.gameId}
            bgmEnabled={bgmEnabled}
            bgmVolume={bgmVolume}
            soundEnabled={soundEnabled}
            onToggleBgm={onToggleBgm}
            onChangeBgmVolume={onChangeBgmVolume}
            onToggleSound={onToggleSound}
          />
          <button
            onClick={() => {
              setShowChat(true);
              setUnreadChat(0);
            }}
            className="relative p-2 rounded-xl bg-slate-800 text-slate-200 active:scale-95"
            title="快捷弹幕"
          >
            <MessageCircle className="w-4 h-4" />
            {unreadChat > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center">
                {Math.min(9, unreadChat)}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Latest Chat Toast Strip */}
      {chatMessages.length > 0 && room.status === 'playing' && (
        <div className="px-3 py-1 bg-slate-900/60 border-b border-slate-800/70 text-[11px] text-slate-300 truncate">
          <span className="text-indigo-300 font-semibold">{chatMessages[chatMessages.length - 1].nickname}：</span>
          {chatMessages[chatMessages.length - 1].text}
        </div>
      )}

      {/* Main Content */}
      {room.status === 'waiting' ? (
        <div className="flex-1 p-4 max-w-xl w-full mx-auto space-y-4 pb-8">
          {/* Invite Banner */}
          <div className="rounded-3xl bg-gradient-to-br from-indigo-600/20 to-slate-900 border border-indigo-500/30 p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-400">房间号（好友输入即可加入）</div>
              <div className="text-3xl font-black tracking-widest font-mono text-white mt-0.5">
                {room.code}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-slate-800 hover:bg-slate-700 px-3.5 py-2.5 text-xs font-semibold text-white active:scale-95"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copied ? '已复制' : '复制链接'}
              </button>
              <button
                onClick={() => setShowQr(true)}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-500 px-3.5 py-2.5 text-xs font-semibold text-white active:scale-95"
              >
                <QrCode className="w-4 h-4" />
                扫码
              </button>
            </div>
          </div>

          {/* Seats List */}
          <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-400" />
                玩家席位 ({room.players.length}/{manifest.maxPlayers})
              </h3>
              {isHost && manifest.supportsBots && room.players.length < manifest.maxPlayers && (
                <button
                  onClick={onAddBot}
                  className="inline-flex items-center gap-1 rounded-xl bg-sky-500/15 border border-sky-500/30 px-2.5 py-1 text-xs font-semibold text-sky-300 active:scale-95"
                >
                  <Bot className="w-3.5 h-3.5" />
                  添加 AI 补位
                </button>
              )}
            </div>

            <div className="space-y-2">
              {room.players.map((seat) => {
                const av = getAvatarPreset(seat.avatar);
                return (
                  <div
                    key={seat.playerId}
                    className="flex items-center justify-between rounded-2xl bg-slate-950/80 border border-slate-800/90 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl bg-gradient-to-br ${av.bg} flex items-center justify-center text-xl shrink-0`}
                      >
                        {av.emoji}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-sm text-white truncate">{seat.nickname}</span>
                          {seat.isHost && <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          {seat.playerId === me.id && (
                            <span className="text-[10px] rounded bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5">我</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {!seat.connected ? '离线重连中...' : seat.isHost ? '房主' : seat.ready ? '已准备' : '等待准备'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          seat.ready || seat.isHost
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {seat.ready || seat.isHost ? '就绪' : '未准备'}
                      </span>
                      {isHost && seat.playerId !== me.id && (
                        <button
                          onClick={() => onKick(seat.playerId)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                          title="移出房间"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {room.spectators.length > 0 && (
              <div className="pt-2 border-t border-slate-800 text-xs text-slate-400">
                观战席：{room.spectators.map((s) => s.nickname).join('、')}
              </div>
            )}
          </div>

          {/* Room Rules / Options */}
          <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Settings2 className="w-4 h-4 text-indigo-400" />
              房间设置
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">在大厅公开展示房间</span>
              <button
                disabled={!isHost}
                onClick={() => onUpdateOptions({ isPublic: !room.isPublic })}
                className={`px-3 py-1 rounded-full font-semibold transition ${
                  room.isPublic ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {room.isPublic ? '公开可见' : '仅凭房号'}
              </button>
            </div>

            {manifest.options.map((opt) => {
              const current = room.options[opt.key] ?? opt.defaultValue;
              return (
                <div key={opt.key} className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-300">{opt.label}</span>
                  {opt.type === 'boolean' ? (
                    <button
                      disabled={!isHost}
                      onClick={() => onUpdateOptions({ options: { [opt.key]: !current } })}
                      className={`px-3 py-1 rounded-full font-semibold ${
                        current ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {current ? '开启' : '关闭'}
                    </button>
                  ) : (
                    <div className="flex gap-1.5 flex-wrap justify-end">
                      {opt.choices?.map((c) => (
                        <button
                          key={String(c.value)}
                          disabled={!isHost}
                          onClick={() => onUpdateOptions({ options: { [opt.key]: c.value } })}
                          className={`px-2.5 py-1 rounded-xl font-medium transition ${
                            String(current) === String(c.value)
                              ? 'bg-indigo-500 text-white'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom Action Button */}
          <div className="pt-1">
            {isHost ? (
              <button
                onClick={onStart}
                disabled={!canStart}
                className="w-full flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 py-3.5 text-base font-bold text-white shadow-lg shadow-indigo-500/25 active:scale-[0.98] disabled:opacity-40"
              >
                <Play className="w-5 h-5" />
                {room.players.length < manifest.minPlayers
                  ? `还需 ${manifest.minPlayers - room.players.length} 人（可邀好友或加 AI）`
                  : !canStart
                    ? '等待所有玩家点击准备'
                    : '开始对局'}
              </button>
            ) : !isSpectator ? (
              <button
                onClick={onToggleReady}
                className={`w-full rounded-2xl py-3.5 text-base font-bold text-white shadow-lg active:scale-[0.98] ${
                  mySeat?.ready
                    ? 'bg-slate-700 text-slate-200'
                    : 'bg-gradient-to-r from-emerald-500 to-teal-600'
                }`}
              >
                {mySeat?.ready ? '取消准备' : '我已准备'}
              </button>
            ) : (
              <div className="text-center text-xs text-slate-400 py-2">等待房主开始游戏，你可以全程观战</div>
            )}
          </div>
        </div>
      ) : (
        /* Playing or Finished Game Stage */
        <div className="flex-1 flex flex-col relative">
          {room.status === 'finished' && (
            <div className="mx-3 mt-3 rounded-2xl bg-gradient-to-r from-amber-500/20 via-purple-500/20 to-indigo-500/20 border border-amber-400/35 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-white">对局结束</div>
                    <div className="text-xs text-amber-200/90">{room.summaryText || '精彩对决！'}</div>
                  </div>
                </div>
                {isHost ? (
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={onResetToWaiting}
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white"
                    >
                      调配置
                    </button>
                    <button
                      onClick={onStart}
                      className="inline-flex items-center gap-1 rounded-xl bg-indigo-500 px-3 py-2 text-xs font-semibold text-white active:scale-95"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      再来一局
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-300">等待房主重开</span>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 flex flex-col">
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-8">
                  正在加载 {manifest.name} 游戏模块...
                </div>
              }
            >
              {GameComponent ? (
                <GameComponent
                  room={room}
                  me={me}
                  isSpectator={isSpectator}
                  isHost={isHost}
                  sendAction={onSendAction}
                  soundEnabled={soundEnabled}
                />
              ) : (
                <div className="p-6 text-center text-rose-400">未找到游戏渲染组件</div>
              )}
            </Suspense>
          </div>
        </div>
      )}

      {/* QR Share Modal */}
      {showQr && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setShowQr(false)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-slate-900 border border-slate-800 p-5 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">扫码加入 #{room.code}</span>
              <button onClick={() => setShowQr(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-white rounded-2xl p-3 inline-block mx-auto">
              {qrUrl ? (
                <img src={qrUrl} alt="房间二维码" className="w-52 h-52" />
              ) : (
                <div className="w-52 h-52 flex items-center justify-center text-slate-500 text-xs">生成中...</div>
              )}
            </div>
            <p className="text-xs text-slate-400 break-all">{shareLink}</p>
            <button
              onClick={handleCopyLink}
              className="w-full rounded-2xl bg-indigo-500 py-2.5 text-sm font-semibold text-white"
            >
              {copied ? '已复制房间链接' : '复制直达链接'}
            </button>
          </div>
        </div>
      )}

      {/* Quick Emote & Chat Drawer */}
      {showChat && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 backdrop-blur-sm"
          onClick={() => setShowChat(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-slate-900 border-t border-slate-800 p-4 space-y-3 max-h-[70vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">房间快捷互动</span>
              <button onClick={() => setShowChat(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 min-h-[120px] max-h-48 pr-1">
              {chatMessages.length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-6">发个表情活跃一下气氛吧</div>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="text-xs bg-slate-950/70 rounded-xl px-3 py-2">
                    <span className="font-semibold text-indigo-300">{m.nickname}：</span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {QUICK_EMOTES.map((emote) => (
                <button
                  key={emote}
                  onClick={() => onSendChat(emote)}
                  className="rounded-xl bg-slate-800 hover:bg-slate-700 px-2.5 py-2 text-xs text-slate-200 text-left active:scale-95"
                >
                  {emote}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendCustomChat} className="flex gap-2">
              <input
                type="text"
                maxLength={60}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="输入短消息..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              <button type="submit" className="rounded-xl bg-indigo-500 px-3.5 py-2 text-white">
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
