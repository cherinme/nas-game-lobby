import React, { useEffect, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type UnoColor = 'red' | 'yellow' | 'green' | 'blue';
type UnoCardColor = UnoColor | 'wild';
type UnoCardValue =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4';

interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoCardValue;
}

interface UnoPublicPlayer {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  cardCount: number;
  saidUno: boolean;
}

interface UnoViewState {
  players: UnoPublicPlayer[];
  myHand: UnoCard[];
  topCard: UnoCard;
  activeColor: UnoColor;
  direction: 1 | -1;
  currentTurnIndex: number;
  currentPlayerId: string;
  drawPileCount: number;
  discardCount: number;
  lastEvent: string;
  actionSeq: number;
  winnerId: string | null;
}

const COLOR_STYLES: Record<
  UnoColor,
  {
    name: string;
    cardBg: string;
    pillBg: string;
    dot: string;
    btnBg: string;
    glow: string;
  }
> = {
  red: {
    name: '红色',
    cardBg: 'from-rose-500 via-red-600 to-red-700',
    pillBg: 'bg-rose-500/20 text-rose-200 border-rose-400/50',
    dot: 'bg-rose-500',
    btnBg: 'from-rose-500 to-red-600',
    glow: 'shadow-rose-500/40',
  },
  yellow: {
    name: '黄色',
    cardBg: 'from-amber-400 via-yellow-500 to-amber-600',
    pillBg: 'bg-amber-400/20 text-amber-200 border-amber-400/50',
    dot: 'bg-amber-400',
    btnBg: 'from-amber-400 to-yellow-500',
    glow: 'shadow-amber-400/40',
  },
  green: {
    name: '绿色',
    cardBg: 'from-emerald-400 via-green-500 to-emerald-700',
    pillBg: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50',
    dot: 'bg-emerald-500',
    btnBg: 'from-emerald-500 to-green-600',
    glow: 'shadow-emerald-500/40',
  },
  blue: {
    name: '蓝色',
    cardBg: 'from-sky-400 via-blue-500 to-indigo-700',
    pillBg: 'bg-sky-500/20 text-sky-200 border-sky-400/50',
    dot: 'bg-sky-500',
    btnBg: 'from-sky-500 to-blue-600',
    glow: 'shadow-sky-500/40',
  },
};

function getCardSymbol(value: UnoCardValue): { main: string; corner: string; sub?: string } {
  switch (value) {
    case 'skip':
      return { main: '⊘', corner: '⊘', sub: '跳过' };
    case 'reverse':
      return { main: '⇄', corner: '⇄', sub: '反转' };
    case 'draw2':
      return { main: '+2', corner: '+2', sub: '罚摸' };
    case 'wild':
      return { main: '✦', corner: 'W', sub: '变色' };
    case 'wild4':
      return { main: '+4', corner: '+4', sub: '王牌' };
    default:
      return { main: value, corner: value };
  }
}

function canPlayCard(card: UnoCard, topCard: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === 'wild') return true;
  return card.color === activeColor || card.value === topCard.value;
}

const UnoCardVisual: React.FC<{
  card: UnoCard;
  size?: 'md' | 'lg';
  activeWildColor?: UnoColor;
  playable?: boolean;
  dimmed?: boolean;
  onClick?: () => void;
}> = ({ card, size = 'md', activeWildColor, playable = false, dimmed = false, onClick }) => {
  const sym = getCardSymbol(card.value);
  const isWild = card.color === 'wild';
  const isLarge = size === 'lg';
  const bgClass = isWild
    ? 'bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950'
    : `bg-gradient-to-br ${COLOR_STYLES[card.color as UnoColor].cardBg}`;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`relative shrink-0 rounded-2xl border-2 p-1.5 text-white select-none transition-all duration-200 ${bgClass} ${
        isLarge ? 'w-24 h-36 sm:w-28 sm:h-40 shadow-2xl border-white/85' : 'w-[70px] h-[104px] sm:w-[76px] sm:h-[112px] shadow-lg'
      } ${
        playable
          ? 'border-amber-200 -translate-y-3 ring-2 ring-amber-300/80 shadow-amber-400/35 cursor-pointer active:scale-95 hover:-translate-y-4 z-10'
          : dimmed
          ? 'border-white/30 opacity-50 translate-y-1 cursor-not-allowed'
          : 'border-white/75'
      }`}
    >
      {/* Inner UNO tilted oval */}
      <div
        className={`absolute inset-2 rounded-[50%] border border-white/30 -rotate-12 pointer-events-none ${
          isWild
            ? 'bg-[conic-gradient(from_0deg,#ef4444_0deg_90deg,#eab308_90deg_180deg,#22c55e_180deg_270deg,#3b82f6_270deg_360deg)] opacity-30'
            : 'bg-white/15'
        }`}
      />

      {/* Top-left index */}
      <span
        className={`absolute top-1.5 left-2 font-black drop-shadow leading-none ${
          isLarge ? 'text-sm' : 'text-xs'
        }`}
      >
        {sym.corner}
      </span>

      {/* Center symbol */}
      <div className="relative z-10 h-full flex flex-col items-center justify-center">
        <span
          className={`font-black tracking-tight drop-shadow-[0_2px_4px_rgba(0,0,0,0.65)] leading-none ${
            isLarge ? 'text-4xl' : 'text-2xl'
          }`}
        >
          {sym.main}
        </span>
        {sym.sub && (
          <span
            className={`mt-1 rounded-full bg-black/45 px-1.5 py-0.5 font-bold tracking-wide ${
              isLarge ? 'text-[10px]' : 'text-[9px]'
            }`}
          >
            {sym.sub}
          </span>
        )}
        {isLarge && isWild && activeWildColor && (
          <span
            className={`mt-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${COLOR_STYLES[activeWildColor].pillBg}`}
          >
            <span className={`w-2 h-2 rounded-full ${COLOR_STYLES[activeWildColor].dot}`} />
            {COLOR_STYLES[activeWildColor].name}
          </span>
        )}
      </div>

      {/* Bottom-right index */}
      <span
        className={`absolute bottom-1.5 right-2 font-black drop-shadow leading-none rotate-180 ${
          isLarge ? 'text-sm' : 'text-xs'
        }`}
      >
        {sym.corner}
      </span>
    </button>
  );
};

const UnoGame: React.FC<MultiplayerGameProps> = ({ room, me, isSpectator, sendAction, soundEnabled }) => {
  const state = room.gameState as UnoViewState | null;
  const [busy, setBusy] = useState(false);
  const [pendingWildCard, setPendingWildCard] = useState<UnoCard | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!state) return;
    if (state.actionSeq > lastSeqRef.current) {
      lastSeqRef.current = state.actionSeq;
      if (state.winnerId) {
        playSound(state.winnerId === me.id ? 'win' : 'lose', soundEnabled);
      } else if (state.lastEvent.includes('UNO') || state.lastEvent.includes('罚摸')) {
        playSound('alert', soundEnabled);
      } else {
        playSound('pop', soundEnabled);
      }
    }
  }, [state?.actionSeq, state?.winnerId, state?.lastEvent, me.id, soundEnabled]);

  useEffect(() => {
    if (!errorToast) return;
    const t = window.setTimeout(() => setErrorToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [errorToast]);

  if (!state) {
    return <div className="p-6 text-center text-sm text-slate-400">正在洗牌发牌...</div>;
  }

  const isMyTurn = !isSpectator && !state.winnerId && state.currentPlayerId === me.id;
  const mySeat = state.players.find((p) => p.playerId === me.id) ?? null;
  const opponents = state.players.filter((p) => p.playerId !== me.id);
  const playableIds = new Set(
    isMyTurn
      ? state.myHand
          .filter((c) => canPlayCard(c, state.topCard, state.activeColor))
          .map((c) => c.id)
      : []
  );

  const canCallUno =
    !isSpectator &&
    !state.winnerId &&
    !!mySeat &&
    !mySeat.saidUno &&
    (state.myHand.length === 1 || (isMyTurn && state.myHand.length === 2));

  const submitAction = async (payload: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await sendAction(payload);
      if (!res.ok && res.error) {
        setErrorToast(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCardClick = (card: UnoCard) => {
    if (!isMyTurn || busy) return;
    if (!playableIds.has(card.id)) return;
    playSound('tap', soundEnabled);
    if (card.color === 'wild') {
      setPendingWildCard(card);
    } else {
      void submitAction({ type: 'play', cardId: card.id });
    }
  };

  const handleChooseWildColor = (color: UnoColor) => {
    if (!pendingWildCard) return;
    const cardId = pendingWildCard.id;
    setPendingWildCard(null);
    playSound('tap', soundEnabled);
    void submitAction({ type: 'play', cardId, chosenColor: color });
  };

  const activeColorStyle = COLOR_STYLES[state.activeColor];

  return (
    <div className="flex flex-col flex-1 justify-between gap-2.5 px-2.5 pb-3 pt-1 max-w-xl mx-auto w-full select-none">
      {/* Top Opponent Ring */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 border border-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
            <span className="text-amber-300 text-sm leading-none">
              {state.direction === 1 ? '↻' : '↺'}
            </span>
            <span>{state.direction === 1 ? '顺时针出牌' : '逆时针出牌'}</span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${activeColorStyle.pillBg}`}
          >
            <span className={`w-2.5 h-2.5 rounded-full ${activeColorStyle.dot}`} />
            当前色：{activeColorStyle.name}
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {opponents.map((opp) => {
            const isActive = !state.winnerId && state.currentPlayerId === opp.playerId;
            const preset = getAvatarPreset(opp.avatar);
            const canCatch = !isSpectator && !state.winnerId && opp.cardCount === 1 && !opp.saidUno;

            return (
              <div
                key={opp.playerId}
                className={`shrink-0 min-w-[106px] rounded-2xl border px-2.5 py-2 transition-all ${
                  isActive
                    ? 'bg-slate-800/95 border-amber-400 ring-2 ring-amber-400/35 shadow-lg'
                    : 'bg-slate-900/85 border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-full bg-gradient-to-br ${preset.bg} flex items-center justify-center text-base shrink-0`}
                  >
                    {preset.emoji}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">{opp.nickname}</div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                          opp.cardCount <= 1
                            ? 'bg-rose-500/25 text-rose-300'
                            : opp.cardCount <= 2
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        🃏 {opp.cardCount}张
                      </span>
                      {opp.cardCount === 1 && opp.saidUno && (
                        <span className="rounded-md bg-amber-400 text-slate-950 px-1 py-0.5 text-[9px] font-black">
                          UNO
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {canCatch && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => submitAction({ type: 'catch_uno', targetId: opp.playerId })}
                    className="mt-1.5 w-full rounded-xl bg-gradient-to-r from-rose-600 to-orange-500 py-1 text-[11px] font-extrabold text-white shadow animate-pulse active:scale-95"
                  >
                    🚨 抓漏喊UNO!
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Event Banner */}
      <div className="rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2 text-center text-xs font-medium text-slate-100">
        {errorToast ? <span className="text-rose-400">{errorToast}</span> : state.lastEvent}
      </div>

      {/* Center Play Table */}
      <div className="relative rounded-3xl bg-gradient-to-b from-slate-900 via-slate-900/95 to-slate-950 border border-slate-800/90 px-4 py-5 flex flex-col items-center gap-4 shadow-2xl overflow-hidden">
        {/* Ambient color aura behind center pile */}
        <div
          className={`pointer-events-none absolute w-48 h-48 rounded-full blur-3xl opacity-20 ${activeColorStyle.dot}`}
        />

        <div className="relative z-10 flex items-center justify-center gap-6 sm:gap-9">
          {/* Draw Pile Stack */}
          <button
            type="button"
            disabled={!isMyTurn || busy}
            onClick={() => {
              playSound('tap', soundEnabled);
              void submitAction({ type: 'draw' });
            }}
            className={`group relative w-20 h-32 sm:w-24 sm:h-36 rounded-2xl border-2 bg-gradient-to-br from-slate-800 via-slate-900 to-black flex flex-col items-center justify-center transition-all ${
              isMyTurn
                ? playableIds.size === 0
                  ? 'border-amber-400 ring-2 ring-amber-400/60 shadow-xl shadow-amber-500/20 animate-pulse cursor-pointer active:scale-95'
                  : 'border-slate-500 hover:border-slate-300 cursor-pointer active:scale-95'
                : 'border-slate-700/70 opacity-75 cursor-not-allowed'
            }`}
          >
            {/* Card stack effect */}
            <div className="absolute -inset-1 -z-10 rounded-2xl bg-slate-800/60 translate-x-1 translate-y-1 border border-slate-700" />
            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-rose-500 to-amber-500 flex items-center justify-center font-black italic text-white text-sm tracking-tighter shadow-inner -rotate-12">
              UNO
            </div>
            <span className="mt-2 text-[11px] font-bold text-slate-300">
              {isMyTurn ? '点击摸牌' : '牌堆'}
            </span>
            <span className="text-[10px] font-mono text-slate-400">剩 {state.drawPileCount} 张</span>
          </button>

          {/* Current Top Discard Card */}
          <div className="flex flex-col items-center gap-1.5">
            <UnoCardVisual
              card={state.topCard}
              size="lg"
              activeWildColor={state.topCard.color === 'wild' ? state.activeColor : undefined}
            />
            <span className="text-[10px] text-slate-400">弃牌堆 · {state.discardCount} 张</span>
          </div>
        </div>

        {/* Turn Status + Call UNO Action Row */}
        <div className="relative z-10 flex items-center justify-center gap-3 w-full">
          <div
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold border ${
              isMyTurn
                ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                : 'bg-slate-800/90 border-slate-700 text-slate-300'
            }`}
          >
            {state.winnerId
              ? '本局已结束'
              : isMyTurn
              ? playableIds.size > 0
                ? '✨ 轮到你出牌！点击高亮手牌'
                : '😅 无牌可出，请点击左侧牌堆摸牌'
              : `等待 ${state.players[state.currentTurnIndex]?.nickname ?? ''} 出牌...`}
          </div>

          {!isSpectator && !state.winnerId && (
            <button
              type="button"
              disabled={!canCallUno || busy}
              onClick={() => {
                playSound('alert', soundEnabled);
                void submitAction({ type: 'call_uno' });
              }}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-black tracking-wide transition-all active:scale-95 ${
                canCallUno
                  ? 'bg-gradient-to-r from-rose-500 via-amber-500 to-yellow-400 text-slate-950 shadow-lg shadow-amber-500/40 animate-bounce'
                  : mySeat?.saidUno && state.myHand.length <= 2
                  ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-300'
                  : 'bg-slate-800/80 text-slate-500 border border-slate-700/70 cursor-not-allowed'
              }`}
            >
              {mySeat?.saidUno && state.myHand.length <= 2 ? '✓ 已喊 UNO' : '📣 喊 UNO!'}
            </button>
          )}
        </div>
      </div>

      {/* Bottom Hand Area */}
      {isSpectator ? (
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 py-4 text-center text-xs text-slate-400">
          👁️ 观战模式：玩家手牌已严格私密隔离
        </div>
      ) : (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-2.5 pt-2.5 pb-3">
          <div className="flex items-center justify-between px-1 mb-2 text-[11px]">
            <span className="font-semibold text-slate-300">
              我的手牌 <span className="text-amber-300 font-bold">({state.myHand.length} 张)</span>
            </span>
            {isMyTurn && (
              <span className="text-emerald-300 font-medium">
                {playableIds.size > 0 ? `${playableIds.size} 张可出` : '无匹配牌，需摸牌'}
              </span>
            )}
          </div>

          {/* Scrollable overlapping UNO hand */}
          <div className="flex items-end overflow-x-auto no-scrollbar pt-5 pb-2 px-2">
            {state.myHand.length === 0 ? (
              <div className="w-full py-4 text-center text-xs text-emerald-300 font-bold">
                手牌已清空！
              </div>
            ) : (
              state.myHand.map((card, idx) => {
                const isPlayable = playableIds.has(card.id);
                const isDimmed = isMyTurn && !isPlayable;
                return (
                  <div
                    key={card.id}
                    className={idx === 0 ? '' : '-ml-5 sm:-ml-4'}
                    style={{ zIndex: isPlayable ? 20 + idx : idx }}
                  >
                    <UnoCardVisual
                      card={card}
                      size="md"
                      playable={isPlayable}
                      dimmed={isDimmed}
                      onClick={isPlayable ? () => handleCardClick(card) : undefined}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 4-Color Chooser Modal for Wild / Wild +4 */}
      {pendingWildCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setPendingWildCard(null)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-slate-900 border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-center">
              <div className="text-base font-extrabold text-white">
                {pendingWildCard.value === 'wild4' ? '王牌 +4 · 指定新颜色' : '变色牌 · 指定新颜色'}
              </div>
              <p className="text-xs text-slate-400 mt-1">请选择接下来要匹配的颜色</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {(['red', 'yellow', 'green', 'blue'] as UnoColor[]).map((col) => {
                const style = COLOR_STYLES[col];
                return (
                  <button
                    key={col}
                    type="button"
                    onClick={() => handleChooseWildColor(col)}
                    className={`rounded-2xl bg-gradient-to-br ${style.btnBg} py-4 text-base font-black text-white shadow-lg ${style.glow} active:scale-95 transition-transform`}
                  >
                    {style.name}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPendingWildCard(null)}
              className="w-full rounded-xl bg-slate-800 py-2 text-xs font-semibold text-slate-300"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default UnoGame;
