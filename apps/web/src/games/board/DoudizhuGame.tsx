import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarPreset } from '@nas-lobby/shared';
import type { MultiplayerGameProps } from '../types';
import { playSound } from '../../lib/sound';

type DdzSuit = 'S' | 'H' | 'C' | 'D' | 'J';

interface DdzCard {
  id: string;
  rank: number;
  suit: DdzSuit;
}

type DdzPatternType =
  | 'single'
  | 'pair'
  | 'triple'
  | 'triple_one'
  | 'triple_two'
  | 'straight'
  | 'double_straight'
  | 'plane'
  | 'plane_singles'
  | 'plane_pairs'
  | 'four_two_singles'
  | 'four_two_pairs'
  | 'bomb'
  | 'rocket';

interface DdzPattern {
  type: DdzPatternType;
  mainRank: number;
  length: number;
  cardCount: number;
}

interface DdzTablePlay {
  playerId: string;
  seatIndex: number;
  cards: DdzCard[];
  pattern: DdzPattern;
}

interface DdzPublicPlayer {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  seatIndex: number;
  cardCount: number;
  isLandlord: boolean;
  bid: number | null;
  lastPlayed: DdzCard[] | null;
  passed: boolean;
}

interface DoudizhuViewState {
  phase: 'bidding' | 'playing';
  players: DdzPublicPlayer[];
  myHand: DdzCard[];
  mySeatIndex: number;
  bottomCards: DdzCard[];
  bottomRevealed: boolean;
  highestBid: number;
  baseScore: number;
  bombCount: number;
  landlordIndex: number;
  currentTurnIndex: number;
  currentPlayerId: string;
  leadPlayerIndex: number;
  lastPlay: DdzTablePlay | null;
  lastEvent: string;
  actionSeq: number;
  winnerTeam: 'landlord' | 'farmers' | null;
}

const PATTERN_LABELS: Record<DdzPatternType, string> = {
  single: '单张',
  pair: '对子',
  triple: '三不带',
  triple_one: '三带一',
  triple_two: '三带二',
  straight: '顺子',
  double_straight: '连对',
  plane: '飞机',
  plane_singles: '飞机带单',
  plane_pairs: '飞机带对',
  four_two_singles: '四带二',
  four_two_pairs: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};

const PATTERN_PRIORITY: Record<DdzPatternType, number> = {
  rocket: 14,
  bomb: 13,
  plane: 12,
  double_straight: 11,
  straight: 10,
  four_two_pairs: 9,
  four_two_singles: 8,
  plane_pairs: 7,
  plane_singles: 6,
  triple_two: 5,
  triple_one: 4,
  triple: 3,
  pair: 2,
  single: 1,
};

function formatRank(rank: number): string {
  if (rank <= 10) return String(rank);
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  if (rank === 14) return 'A';
  if (rank === 15) return '2';
  if (rank === 16) return '小王';
  return '大王';
}

function suitSymbol(suit: DdzSuit): string {
  if (suit === 'S') return '♠';
  if (suit === 'H') return '♥';
  if (suit === 'C') return '♣';
  if (suit === 'D') return '♦';
  return '★';
}

// ===== Local Doudizhu Validator & Hint Engine =====
function groupByRank(cards: DdzCard[]): Map<number, DdzCard[]> {
  const map = new Map<number, DdzCard[]>();
  for (const c of cards) {
    const arr = map.get(c.rank) ?? [];
    arr.push(c);
    map.set(c.rank, arr);
  }
  return map;
}

function classifyAllLocal(cards: DdzCard[]): DdzPattern[] {
  const n = cards.length;
  if (n === 0) return [];
  const counts = new Map<number, number>();
  for (const c of cards) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
  const ranks = Array.from(counts.keys()).sort((a, b) => a - b);
  const out: DdzPattern[] = [];

  if (n === 2 && counts.get(16) === 1 && counts.get(17) === 1) {
    out.push({ type: 'rocket', mainRank: 17, length: 1, cardCount: 2 });
  }
  if (n === 1) out.push({ type: 'single', mainRank: ranks[0], length: 1, cardCount: 1 });
  if (n === 2 && ranks.length === 1) out.push({ type: 'pair', mainRank: ranks[0], length: 1, cardCount: 2 });
  if (n === 3 && ranks.length === 1) out.push({ type: 'triple', mainRank: ranks[0], length: 1, cardCount: 3 });
  if (n === 4 && ranks.length === 1) out.push({ type: 'bomb', mainRank: ranks[0], length: 1, cardCount: 4 });
  if (n === 4 && ranks.length === 2) {
    const t = ranks.find((r) => counts.get(r) === 3);
    if (t !== undefined) out.push({ type: 'triple_one', mainRank: t, length: 1, cardCount: 4 });
  }
  if (n === 5 && ranks.length === 2) {
    const t = ranks.find((r) => counts.get(r) === 3);
    const p = ranks.find((r) => counts.get(r) === 2);
    if (t !== undefined && p !== undefined) out.push({ type: 'triple_two', mainRank: t, length: 1, cardCount: 5 });
  }
  if (n >= 5 && ranks.length === n && ranks[n - 1] <= 14 && ranks[n - 1] - ranks[0] === n - 1) {
    out.push({ type: 'straight', mainRank: ranks[n - 1], length: n, cardCount: n });
  }
  if (
    n >= 6 &&
    n % 2 === 0 &&
    ranks.length === n / 2 &&
    ranks[ranks.length - 1] <= 14 &&
    ranks[ranks.length - 1] - ranks[0] === ranks.length - 1 &&
    ranks.every((r) => counts.get(r) === 2)
  ) {
    out.push({ type: 'double_straight', mainRank: ranks[ranks.length - 1], length: n / 2, cardCount: n });
  }
  if (
    n >= 6 &&
    n % 3 === 0 &&
    ranks.length === n / 3 &&
    ranks[ranks.length - 1] <= 14 &&
    ranks[ranks.length - 1] - ranks[0] === ranks.length - 1 &&
    ranks.every((r) => counts.get(r) === 3)
  ) {
    out.push({ type: 'plane', mainRank: ranks[ranks.length - 1], length: n / 3, cardCount: n });
  }
  if (n >= 8 && n % 4 === 0) {
    const k = n / 4;
    for (let end = 14; end >= 3 + k - 1; end--) {
      let ok = true;
      for (let r = end - k + 1; r <= end; r++) {
        if ((counts.get(r) ?? 0) < 3) {
          ok = false;
          break;
        }
      }
      if (ok) out.push({ type: 'plane_singles', mainRank: end, length: k, cardCount: n });
    }
  }
  if (n >= 10 && n % 5 === 0) {
    const k = n / 5;
    for (let end = 14; end >= 3 + k - 1; end--) {
      let ok = true;
      for (let r = end - k + 1; r <= end; r++) {
        if ((counts.get(r) ?? 0) < 3) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      let valid = true;
      for (const [r, cnt] of counts.entries()) {
        const rem = r >= end - k + 1 && r <= end ? cnt - 3 : cnt;
        if (rem > 0 && (rem % 2 !== 0 || r > 15)) {
          valid = false;
          break;
        }
      }
      if (valid) out.push({ type: 'plane_pairs', mainRank: end, length: k, cardCount: n });
    }
  }
  if (n === 6) {
    for (let i = ranks.length - 1; i >= 0; i--) {
      if (counts.get(ranks[i]) === 4) {
        out.push({ type: 'four_two_singles', mainRank: ranks[i], length: 1, cardCount: 6 });
      }
    }
  }
  if (n === 8) {
    for (let i = ranks.length - 1; i >= 0; i--) {
      const r = ranks[i];
      if (counts.get(r) !== 4) continue;
      let valid = true;
      for (const [other, cnt] of counts.entries()) {
        if (other === r) continue;
        if (cnt % 2 !== 0 || other > 15) {
          valid = false;
          break;
        }
      }
      if (valid) out.push({ type: 'four_two_pairs', mainRank: r, length: 1, cardCount: 8 });
    }
  }
  return out;
}

function canBeatLocal(cand: DdzPattern, target: DdzPattern): boolean {
  if (cand.type === 'rocket') return true;
  if (target.type === 'rocket') return false;
  if (cand.type === 'bomb') {
    return target.type !== 'bomb' || cand.mainRank > target.mainRank;
  }
  return cand.type === target.type && cand.length === target.length && cand.mainRank > target.mainRank;
}

function evaluateSelection(selected: DdzCard[], target: DdzPattern | null): DdzPattern | null {
  const list = classifyAllLocal(selected);
  if (list.length === 0) return null;
  if (!target) {
    list.sort((a, b) => PATTERN_PRIORITY[b.type] - PATTERN_PRIORITY[a.type] || b.mainRank - a.mainRank);
    return list[0];
  }
  const beats = list.filter((p) => canBeatLocal(p, target));
  if (beats.length === 0) return null;
  beats.sort((a, b) => PATTERN_PRIORITY[b.type] - PATTERN_PRIORITY[a.type]);
  return beats[0];
}

function pickLocalKickers(
  byRank: Map<number, DdzCard[]>,
  exclude: Set<number>,
  count: number,
  pairMode: boolean
): DdzCard[] | null {
  const ranks = Array.from(byRank.keys())
    .filter((r) => !exclude.has(r) && (!pairMode || r <= 15))
    .sort((a, b) => a - b);

  const out: DdzCard[] = [];
  if (pairMode) {
    for (const sz of [2, 3]) {
      for (const r of ranks) {
        const g = byRank.get(r)!;
        if (g.length !== sz) continue;
        out.push(g[0], g[1]);
        if (out.length === count * 2) return out;
      }
    }
    return null;
  }

  for (const sz of [1, 2, 3, 4]) {
    for (const r of ranks) {
      const g = byRank.get(r)!;
      if (g.length !== sz) continue;
      for (const c of g) {
        out.push(c);
        if (out.length === count) return out;
      }
    }
  }
  return null;
}

function buildHintOptions(hand: DdzCard[], target: DdzPattern | null): string[][] {
  const byRank = groupByRank(hand);
  const ranks = Array.from(byRank.keys()).sort((a, b) => a - b);
  const hints: string[][] = [];

  if (!target) {
    // Free lead hints: full hand if legal -> lowest straight -> lowest triple+kicker -> lowest pair -> lowest single
    if (evaluateSelection(hand, null)) {
      hints.push(hand.map((c) => c.id));
    }
    for (const r of ranks) {
      const g = byRank.get(r)!;
      if (g.length === 1) hints.push([g[0].id]);
    }
    for (const r of ranks) {
      const g = byRank.get(r)!;
      if (g.length === 2) hints.push(g.map((c) => c.id));
    }
    for (const r of ranks) {
      const g = byRank.get(r)!;
      if (g.length === 3) {
        const k1 = pickLocalKickers(byRank, new Set([r]), 1, false);
        if (k1) hints.push([...g, ...k1].map((c) => c.id));
        hints.push(g.map((c) => c.id));
      }
    }
    for (const r of ranks) {
      const g = byRank.get(r)!;
      if (g.length === 4) hints.push(g.map((c) => c.id));
    }
    return hints;
  }

  if (target.type === 'rocket') return [];

  if (target.type === 'single') {
    for (const sz of [1, 2, 3]) {
      for (const r of ranks) {
        if (r > target.mainRank && byRank.get(r)!.length === sz) {
          hints.push([byRank.get(r)![0].id]);
        }
      }
    }
  } else if (target.type === 'pair') {
    for (const sz of [2, 3]) {
      for (const r of ranks) {
        if (r > target.mainRank && r <= 15 && byRank.get(r)!.length === sz) {
          hints.push(byRank.get(r)!.slice(0, 2).map((c) => c.id));
        }
      }
    }
  } else if (target.type === 'triple' || target.type === 'triple_one' || target.type === 'triple_two') {
    for (const r of ranks) {
      if (r <= target.mainRank || r > 15) continue;
      const g = byRank.get(r)!;
      if (g.length < 3 || g.length === 4) continue;
      if (target.type === 'triple') {
        hints.push(g.slice(0, 3).map((c) => c.id));
      } else {
        const k = pickLocalKickers(byRank, new Set([r]), 1, target.type === 'triple_two');
        if (k) hints.push([...g.slice(0, 3), ...k].map((c) => c.id));
      }
    }
  } else if (target.type === 'straight') {
    for (let end = target.mainRank + 1; end <= 14; end++) {
      const start = end - target.length + 1;
      if (start < 3) continue;
      const pick: string[] = [];
      let ok = true;
      for (let r = start; r <= end; r++) {
        const g = byRank.get(r);
        if (!g || g.length === 0) {
          ok = false;
          break;
        }
        pick.push(g[0].id);
      }
      if (ok) hints.push(pick);
    }
  } else if (target.type === 'double_straight') {
    for (let end = target.mainRank + 1; end <= 14; end++) {
      const start = end - target.length + 1;
      if (start < 3) continue;
      const pick: string[] = [];
      let ok = true;
      for (let r = start; r <= end; r++) {
        const g = byRank.get(r);
        if (!g || g.length < 2) {
          ok = false;
          break;
        }
        pick.push(g[0].id, g[1].id);
      }
      if (ok) hints.push(pick);
    }
  } else if (target.type === 'plane' || target.type === 'plane_singles' || target.type === 'plane_pairs') {
    for (let end = target.mainRank + 1; end <= 14; end++) {
      const start = end - target.length + 1;
      if (start < 3) continue;
      const core: DdzCard[] = [];
      const used = new Set<number>();
      let ok = true;
      for (let r = start; r <= end; r++) {
        const g = byRank.get(r);
        if (!g || g.length < 3) {
          ok = false;
          break;
        }
        core.push(g[0], g[1], g[2]);
        used.add(r);
      }
      if (!ok) continue;
      if (target.type === 'plane') {
        hints.push(core.map((c) => c.id));
      } else {
        const k = pickLocalKickers(byRank, used, target.length, target.type === 'plane_pairs');
        if (k) hints.push([...core, ...k].map((c) => c.id));
      }
    }
  } else if (target.type === 'four_two_singles' || target.type === 'four_two_pairs') {
    for (const r of ranks) {
      if (r <= target.mainRank) continue;
      const g = byRank.get(r)!;
      if (g.length !== 4) continue;
      const k = pickLocalKickers(byRank, new Set([r]), 2, target.type === 'four_two_pairs');
      if (k) hints.push([...g, ...k].map((c) => c.id));
    }
  }

  // Bombs & Rocket
  for (const r of ranks) {
    const g = byRank.get(r)!;
    if (g.length === 4 && (target.type !== 'bomb' || r > target.mainRank)) {
      hints.push(g.map((c) => c.id));
    }
  }
  const sj = byRank.get(16)?.[0];
  const bj = byRank.get(17)?.[0];
  if (sj && bj) {
    hints.push([sj.id, bj.id]);
  }

  return hints;
}

// ===== Poker Card Visual Component =====
const PokerCard: React.FC<{
  card: DdzCard;
  size?: 'xs' | 'sm' | 'hand';
  selected?: boolean;
  onClick?: () => void;
}> = ({ card, size = 'hand', selected = false, onClick }) => {
  const isRed = card.suit === 'H' || card.suit === 'D' || card.rank === 17;
  const isJoker = card.suit === 'J';
  const label = formatRank(card.rank);
  const sym = suitSymbol(card.suit);

  if (size === 'xs') {
    return (
      <div
        className={`w-7 h-10 rounded-md border border-slate-300 bg-white shadow flex flex-col items-center justify-center leading-none select-none ${
          isRed ? 'text-rose-600' : isJoker ? 'text-indigo-700' : 'text-slate-900'
        }`}
      >
        <span className={isJoker ? 'text-[9px] font-black' : 'text-[11px] font-black'}>{label}</span>
        {!isJoker && <span className="text-[10px] mt-0.5">{sym}</span>}
      </div>
    );
  }

  if (size === 'sm') {
    return (
      <div
        className={`w-9 h-12 rounded-lg border border-slate-300 bg-white shadow-md flex flex-col items-start justify-between p-1 leading-none select-none ${
          isRed ? 'text-rose-600' : isJoker ? 'text-indigo-700' : 'text-slate-900'
        }`}
      >
        <div className="flex flex-col items-center">
          <span className={isJoker ? 'text-[9px] font-black tracking-tighter' : 'text-xs font-black'}>
            {isJoker ? (card.rank === 17 ? '大' : '小') : label}
          </span>
          <span className="text-[10px]">{isJoker ? '王' : sym}</span>
        </div>
        <div className="self-end text-xs opacity-85">{isJoker ? '🃏' : sym}</div>
      </div>
    );
  }

  // Hand card (interactive)
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative w-[50px] h-[74px] sm:w-[56px] sm:h-[82px] rounded-xl border bg-gradient-to-b from-white to-slate-100 shadow-lg flex flex-col justify-between p-1.5 text-left transition-all duration-150 select-none ${
        selected
          ? '-translate-y-4 border-amber-400 ring-2 ring-amber-400 shadow-amber-400/35 z-30'
          : 'border-slate-300/95 hover:-translate-y-1 active:scale-95'
      } ${isRed ? 'text-rose-600' : isJoker ? 'text-indigo-700' : 'text-slate-900'}`}
    >
      <div className="flex flex-col items-center w-4 leading-none">
        <span className={isJoker ? 'text-[11px] font-black leading-tight' : 'text-sm font-black'}>
          {isJoker ? (card.rank === 17 ? '大' : '小') : label}
        </span>
        <span className={isJoker ? 'text-[11px] font-black leading-tight' : 'text-xs mt-0.5'}>
          {isJoker ? '王' : sym}
        </span>
      </div>
      <div className="self-end text-lg leading-none opacity-85">
        {isJoker ? (card.rank === 17 ? '👑' : '🃏') : sym}
      </div>
    </button>
  );
};

const MiniCardRow: React.FC<{ cards: DdzCard[]; size?: 'xs' | 'sm' }> = ({ cards, size = 'xs' }) => (
  <div className="flex items-center justify-center flex-wrap">
    {cards.map((c, idx) => (
      <div key={c.id} className={idx === 0 ? '' : size === 'xs' ? '-ml-2.5' : '-ml-3.5'}>
        <PokerCard card={c} size={size} />
      </div>
    ))}
  </div>
);

const DoudizhuGame: React.FC<MultiplayerGameProps> = ({ room, me, isSpectator, sendAction, soundEnabled }) => {
  const state = room.gameState as DoudizhuViewState | null;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [hintCursor, setHintCursor] = useState<number>(0);
  const lastSeqRef = useRef<number>(0);

  // Clear invalid selected IDs whenever hand updates
  useEffect(() => {
    if (!state) return;
    const valid = new Set(state.myHand.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
    setHintCursor(0);
  }, [state?.myHand, state?.actionSeq]);

  // Sound effects on game progression
  useEffect(() => {
    if (!state) return;
    if (state.actionSeq > lastSeqRef.current) {
      lastSeqRef.current = state.actionSeq;
      if (state.winnerTeam) {
        const myPlayer = state.players.find((p) => p.playerId === me.id);
        const iWon =
          !!myPlayer &&
          ((state.winnerTeam === 'landlord' && myPlayer.isLandlord) ||
            (state.winnerTeam === 'farmers' && !myPlayer.isLandlord));
        playSound(iWon ? 'win' : 'lose', soundEnabled);
      } else if (
        state.lastPlay?.pattern.type === 'bomb' ||
        state.lastPlay?.pattern.type === 'rocket'
      ) {
        playSound('alert', soundEnabled);
      } else {
        playSound('pop', soundEnabled);
      }
    }
  }, [state?.actionSeq, state?.winnerTeam, state?.lastPlay, me.id, soundEnabled]);

  useEffect(() => {
    if (!errorToast) return;
    const t = window.setTimeout(() => setErrorToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [errorToast]);

  const mySeat = state && state.mySeatIndex >= 0 ? state.mySeatIndex : 0;
  const isMyTurn = !isSpectator && !!state && !state.winnerTeam && state.currentPlayerId === me.id;
  const isFreeLead =
    !!state &&
    state.phase === 'playing' &&
    (state.lastPlay === null || state.leadPlayerIndex === state.mySeatIndex);
  const targetPattern = isFreeLead ? null : state?.lastPlay?.pattern ?? null;

  const selectedCards = useMemo(() => {
    if (!state) return [];
    const set = new Set(selectedIds);
    return state.myHand.filter((c) => set.has(c.id));
  }, [state, selectedIds]);

  const previewPattern = useMemo(() => {
    if (!state || state.phase !== 'playing' || selectedCards.length === 0) return null;
    return evaluateSelection(selectedCards, targetPattern);
  }, [state, selectedCards, targetPattern]);

  const hintOptions = useMemo(() => {
    if (!state || !isMyTurn || state.phase !== 'playing') return [];
    return buildHintOptions(state.myHand, targetPattern);
  }, [state, isMyTurn, targetPattern]);

  if (!state) {
    return <div className="p-6 text-center text-sm text-slate-400">正在洗牌发牌...</div>;
  }

  // Seat perspective: bottom = me (or seat 0 for spectator), right = next seat, left = prev seat
  const leftPlayer = state.players[(mySeat + 2) % state.players.length];
  const rightPlayer = state.players[(mySeat + 1) % state.players.length];
  const bottomPlayer = state.players[mySeat];

  const multiplier = 2 ** state.bombCount;

  const submitAction = async (payload: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await sendAction(payload);
      if (!res.ok && res.error) {
        setErrorToast(res.error);
      } else if (payload.type === 'play') {
        setSelectedIds([]);
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleCard = (id: string) => {
    playSound('tap', soundEnabled);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleHint = () => {
    if (!isMyTurn || state.phase !== 'playing') return;
    if (hintOptions.length === 0) {
      setErrorToast('没有能管住上家的牌，请点击“不出”');
      playSound('tap', soundEnabled);
      return;
    }
    playSound('tap', soundEnabled);
    const pick = hintOptions[hintCursor % hintOptions.length];
    setSelectedIds(pick);
    setHintCursor((c) => (c + 1) % hintOptions.length);
  };

  // Split hand into 2 ergonomic rows on mobile when holding >10 cards
  const handRows: DdzCard[][] =
    state.myHand.length > 10
      ? [
          state.myHand.slice(0, Math.ceil(state.myHand.length / 2)),
          state.myHand.slice(Math.ceil(state.myHand.length / 2)),
        ]
      : [state.myHand];

  const renderRivalCard = (player: DdzPublicPlayer | undefined, sideLabel: string) => {
    if (!player) return null;
    const preset = getAvatarPreset(player.avatar);
    const isActive = !state.winnerTeam && state.currentPlayerId === player.playerId;

    return (
      <div
        className={`flex-1 min-w-0 rounded-2xl border p-2.5 flex flex-col gap-1.5 transition-all ${
          isActive
            ? 'bg-emerald-950/90 border-amber-400 ring-2 ring-amber-400/35 shadow-lg'
            : 'bg-slate-950/65 border-emerald-800/60'
        }`}
      >
        <div className="flex items-center gap-2">
          <div className="relative shrink-0">
            <div
              className={`w-9 h-9 rounded-full bg-gradient-to-br ${preset.bg} flex items-center justify-center text-base`}
            >
              {preset.emoji}
            </div>
            {state.landlordIndex !== -1 && (
              <span
                className={`absolute -top-1 -right-1 rounded-full px-1 text-[9px] font-black shadow ${
                  player.isLandlord
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-emerald-500 text-slate-950'
                }`}
              >
                {player.isLandlord ? '地主' : '农民'}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="text-xs font-bold text-white truncate">{player.nickname}</span>
              <span className="text-[10px] text-emerald-300/70 shrink-0">{sideLabel}</span>
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                  player.cardCount <= 2
                    ? 'bg-rose-500/30 text-rose-200 animate-pulse'
                    : 'bg-emerald-900/90 text-emerald-200'
                }`}
              >
                🃏 剩 {player.cardCount} 张
              </span>
              {isActive && (
                <span className="text-[10px] font-bold text-amber-300">思考中...</span>
              )}
            </div>
          </div>
        </div>

        {/* Rival status: bid / lastPlayed mini cards / 不出 */}
        <div className="min-h-[42px] rounded-xl bg-black/25 px-1.5 py-1 flex items-center justify-center">
          {state.phase === 'bidding' ? (
            <span className="text-xs font-bold text-amber-200">
              {player.bid === null ? '等待叫分' : player.bid === 0 ? '不叫' : `叫 ${player.bid} 分`}
            </span>
          ) : player.passed ? (
            <span className="rounded-full bg-slate-800/90 border border-slate-700 px-2.5 py-0.5 text-xs font-bold text-slate-400">
              不出
            </span>
          ) : player.lastPlayed && player.lastPlayed.length > 0 ? (
            <MiniCardRow cards={player.lastPlayed} size="xs" />
          ) : (
            <span className="text-[11px] text-emerald-300/40">—</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col flex-1 justify-between gap-2.5 px-2.5 pb-3 pt-1 max-w-xl mx-auto w-full select-none">
      {/* Green Felt Poker Table Container */}
      <div className="flex-1 flex flex-col justify-between gap-2.5 rounded-3xl bg-gradient-to-b from-emerald-950 via-emerald-900/95 to-slate-950 border border-emerald-700/50 p-2.5 shadow-2xl">
        {/* Top Row: Two Rivals */}
        <div className="flex gap-2">
          {renderRivalCard(leftPlayer, '上家')}
          {renderRivalCard(rightPlayer, '下家')}
        </div>

        {/* Center Kitty Cards + Score Multiplier + Table Play */}
        <div className="flex flex-col items-center gap-2 py-1">
          {/* Kitty Bar */}
          <div className="flex items-center justify-center gap-3 rounded-2xl bg-black/30 border border-emerald-700/40 px-3 py-1.5">
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-semibold text-emerald-200/80 mr-1">底牌</span>
              {state.bottomRevealed && state.bottomCards.length === 3 ? (
                <div className="flex gap-1">
                  {state.bottomCards.map((c) => (
                    <PokerCard key={c.id} card={c} size="xs" />
                  ))}
                </div>
              ) : (
                <div className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="w-7 h-10 rounded-md border border-amber-400/50 bg-gradient-to-br from-rose-800 to-amber-900 flex items-center justify-center text-xs text-amber-200/80 shadow"
                    >
                      🂠
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="h-6 w-px bg-emerald-700/50" />

            <div className="text-[11px] font-bold text-amber-200 leading-tight">
              <div>底分 {state.phase === 'bidding' ? Math.max(1, state.highestBid) : state.baseScore}</div>
              <div className="text-[10px] text-emerald-300">
                倍数 ×{multiplier}
                {state.bombCount > 0 ? ` (💣${state.bombCount})` : ''}
              </div>
            </div>
          </div>

          {/* Center Event Banner */}
          <div className="w-full rounded-xl bg-black/35 border border-emerald-800/60 px-3 py-1.5 text-center text-xs font-medium text-emerald-50">
            {errorToast ? <span className="text-rose-300 font-bold">{errorToast}</span> : state.lastEvent}
          </div>

          {/* Active Table Play Showcase */}
          <div className="min-h-[62px] flex flex-col items-center justify-center gap-1 py-1">
            {state.lastPlay ? (
              <>
                <MiniCardRow cards={state.lastPlay.cards} size="sm" />
                <span className="rounded-full bg-amber-400/20 border border-amber-400/40 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                  {state.players[state.lastPlay.seatIndex]?.nickname} ·{' '}
                  {PATTERN_LABELS[state.lastPlay.pattern.type]}
                </span>
              </>
            ) : state.phase === 'playing' ? (
              <span className="text-xs text-emerald-200/60">
                {isMyTurn ? '✨ 自由领出，请选择任意合法牌型' : '等待当前玩家领出...'}
              </span>
            ) : (
              <span className="text-xs text-amber-200/90 font-semibold">
                👑 叫分阶段 · 当前最高 {state.highestBid} 分
              </span>
            )}
          </div>
        </div>

        {/* Action Bar (Bidding or Playing) */}
        {!isSpectator && !state.winnerTeam && (
          <div className="flex flex-col items-center gap-1.5">
            {state.phase === 'bidding' ? (
              isMyTurn ? (
                <div className="flex items-center justify-center gap-2 w-full">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      playSound('tap', soundEnabled);
                      void submitAction({ type: 'bid', score: 0 });
                    }}
                    className="flex-1 rounded-xl bg-slate-800 border border-slate-600 py-2.5 text-xs font-extrabold text-slate-200 active:scale-95"
                  >
                    不叫
                  </button>
                  {([1, 2, 3] as const).map((sc) => {
                    const disabled = busy || sc <= state.highestBid;
                    return (
                      <button
                        key={sc}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          playSound('tap', soundEnabled);
                          void submitAction({ type: 'bid', score: sc });
                        }}
                        className={`flex-1 rounded-xl py-2.5 text-xs font-extrabold transition-all active:scale-95 ${
                          disabled
                            ? 'bg-slate-900/60 border border-slate-800 text-slate-600 cursor-not-allowed'
                            : sc === 3
                            ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow-lg shadow-amber-500/30'
                            : 'bg-amber-500/90 text-slate-950 shadow'
                        }`}
                      >
                        {sc} 分
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-emerald-200/75 py-1">
                  等待 {state.players[state.currentTurnIndex]?.nickname} 叫分...
                </div>
              )
            ) : isMyTurn ? (
              <div className="flex items-center justify-center gap-2 w-full">
                <button
                  type="button"
                  disabled={busy || isFreeLead}
                  onClick={() => {
                    playSound('tap', soundEnabled);
                    setSelectedIds([]);
                    void submitAction({ type: 'pass' });
                  }}
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold transition-all active:scale-95 ${
                    isFreeLead
                      ? 'bg-slate-900/50 border border-slate-800 text-slate-600 cursor-not-allowed'
                      : 'bg-slate-800 border border-slate-600 text-slate-100 hover:bg-slate-700'
                  }`}
                >
                  不出
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleHint}
                  className="rounded-xl bg-sky-600/90 hover:bg-sky-500 px-3.5 py-2.5 text-xs font-extrabold text-white shadow active:scale-95"
                >
                  提示
                </button>

                <button
                  type="button"
                  disabled={busy || selectedIds.length === 0}
                  onClick={() => {
                    playSound('tap', soundEnabled);
                    setSelectedIds([]);
                  }}
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold transition-all active:scale-95 ${
                    selectedIds.length === 0
                      ? 'bg-slate-900/50 border border-slate-800 text-slate-600 cursor-not-allowed'
                      : 'bg-slate-800 border border-slate-600 text-slate-200'
                  }`}
                >
                  重选
                </button>

                <button
                  type="button"
                  disabled={busy || !previewPattern}
                  onClick={() => {
                    playSound('tap', soundEnabled);
                    void submitAction({ type: 'play', cardIds: selectedIds });
                  }}
                  className={`flex-1 rounded-xl px-4 py-2.5 text-xs font-black transition-all active:scale-95 ${
                    previewPattern
                      ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 shadow-lg shadow-amber-500/35'
                      : 'bg-slate-800/80 border border-slate-700 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  {previewPattern ? `出牌 · ${PATTERN_LABELS[previewPattern.type]}` : '出牌'}
                </button>
              </div>
            ) : (
              <div className="text-xs text-emerald-200/75 py-1">
                {bottomPlayer?.passed
                  ? '你已选择不出 · '
                  : ''}
                等待 {state.players[state.currentTurnIndex]?.nickname} 出牌...
              </div>
            )}
          </div>
        )}

        {/* Bottom Player Identity & Hand */}
        {isSpectator ? (
          <div className="rounded-2xl bg-black/35 border border-emerald-800/50 py-3.5 text-center text-xs text-emerald-200/70">
            👁️ 观战模式：玩家底牌与手牌已私密隔离（{bottomPlayer?.nickname} 剩 {bottomPlayer?.cardCount ?? 0} 张）
          </div>
        ) : (
          <div className="rounded-2xl bg-black/35 border border-emerald-800/55 px-2 pt-2 pb-2.5">
            {/* My Identity Row */}
            <div className="flex items-center justify-between px-1 mb-1.5">
              <div className="flex items-center gap-1.5">
                {state.landlordIndex !== -1 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                      bottomPlayer?.isLandlord
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-emerald-500 text-slate-950'
                    }`}
                  >
                    {bottomPlayer?.isLandlord ? '👑 地主' : '🌾 农民'}
                  </span>
                )}
                <span className="text-xs font-bold text-white">{me.nickname}</span>
                <span className="text-[11px] text-emerald-300 font-semibold">
                  ({state.myHand.length} 张)
                </span>
              </div>
              {selectedIds.length > 0 && (
                <span className="text-[11px] font-bold text-amber-300">
                  已选 {selectedIds.length} 张
                  {previewPattern ? ` · ${PATTERN_LABELS[previewPattern.type]}` : ''}
                </span>
              )}
            </div>

            {/* Responsive 1- or 2-row Mobile-Friendly Overlapping Poker Hand */}
            <div className="flex flex-col items-center gap-1 pt-3 pb-1">
              {state.myHand.length === 0 ? (
                <div className="py-4 text-xs font-bold text-amber-300">手牌已出完！</div>
              ) : (
                handRows.map((row, rowIdx) => (
                  <div
                    key={rowIdx}
                    className={`flex items-end justify-center max-w-full ${
                      rowIdx > 0 ? '-mt-5' : ''
                    }`}
                  >
                    {row.map((card, cardIdx) => {
                      const isSel = selectedIds.includes(card.id);
                      return (
                        <div
                          key={card.id}
                          className={cardIdx === 0 ? '' : '-ml-[18px] sm:-ml-[16px]'}
                          style={{ zIndex: rowIdx * 20 + cardIdx }}
                        >
                          <PokerCard
                            card={card}
                            size="hand"
                            selected={isSel}
                            onClick={() => toggleCard(card.id)}
                          />
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DoudizhuGame;
