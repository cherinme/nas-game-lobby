import crypto from 'node:crypto';
import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type DdzSuit = 'S' | 'H' | 'C' | 'D' | 'J';

export interface DdzCard {
  id: string;
  rank: number; // 3..10, 11=J, 12=Q, 13=K, 14=A, 15=2, 16=SJ, 17=BJ
  suit: DdzSuit;
}

export type DdzPatternType =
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

export interface DdzPattern {
  type: DdzPatternType;
  mainRank: number;
  length: number;
  cardCount: number;
}

export interface DdzTablePlay {
  playerId: string;
  seatIndex: number;
  cards: DdzCard[];
  pattern: DdzPattern;
}

interface DdzPlayerInternal {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  seatIndex: number;
  hand: DdzCard[];
  lastPlayed: DdzCard[] | null;
  passed: boolean;
}

export interface DoudizhuState {
  phase: 'bidding' | 'playing';
  players: DdzPlayerInternal[];
  bottomCards: DdzCard[];
  bottomRevealed: boolean;
  bidStartIndex: number;
  bids: Array<number | null>;
  bidCount: number;
  highestBid: number;
  highestBidder: number;
  landlordIndex: number;
  baseScore: number;
  bombCount: number;
  currentTurnIndex: number;
  leadPlayerIndex: number;
  lastPlay: DdzTablePlay | null;
  passCount: number;
  lastEvent: string;
  actionSeq: number;
  winnerTeam: 'landlord' | 'farmers' | null;
}

export interface DdzPublicPlayer {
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

export interface DoudizhuPlayerView {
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

const SUIT_ORDER: Record<DdzSuit, number> = { J: 4, S: 3, H: 2, C: 1, D: 0 };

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

const PATTERN_LABELS: Record<DdzPatternType, string> = {
  single: '单张',
  pair: '对子',
  triple: '三不带',
  triple_one: '三带一',
  triple_two: '三带二',
  straight: '顺子',
  double_straight: '连对',
  plane: '飞机',
  plane_singles: '飞机带单翼',
  plane_pairs: '飞机带对翼',
  four_two_singles: '四带二',
  four_two_pairs: '四带两对',
  bomb: '💣 炸弹',
  rocket: '🚀 王炸',
};

function rankLabel(rank: number): string {
  if (rank <= 10) return String(rank);
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  if (rank === 14) return 'A';
  if (rank === 15) return '2';
  if (rank === 16) return '小王';
  return '大王';
}

function sortCardsDesc(cards: DdzCard[]): DdzCard[] {
  return [...cards].sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    return SUIT_ORDER[b.suit] - SUIT_ORDER[a.suit];
  });
}

function createDeck54(): DdzCard[] {
  const deck: DdzCard[] = [];
  const suits: DdzSuit[] = ['S', 'H', 'C', 'D'];
  for (let rank = 3; rank <= 15; rank++) {
    for (const suit of suits) {
      deck.push({ id: `${suit}-${rank}`, rank, suit });
    }
  }
  deck.push({ id: 'J-16', rank: 16, suit: 'J' });
  deck.push({ id: 'J-17', rank: 17, suit: 'J' });

  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function countByRank(cards: DdzCard[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const c of cards) {
    map.set(c.rank, (map.get(c.rank) ?? 0) + 1);
  }
  return map;
}

function groupByRank(cards: DdzCard[]): Map<number, DdzCard[]> {
  const map = new Map<number, DdzCard[]>();
  for (const c of cards) {
    const arr = map.get(c.rank) ?? [];
    arr.push(c);
    map.set(c.rank, arr);
  }
  return map;
}

// Complete standard Doudizhu pattern classifier (returns all valid interpretations)
export function classifyAllPatterns(cards: DdzCard[]): DdzPattern[] {
  const n = cards.length;
  if (n === 0) return [];

  const counts = countByRank(cards);
  const ranks = Array.from(counts.keys()).sort((a, b) => a - b);
  const results: DdzPattern[] = [];

  // 1. Rocket (小王 + 大王)
  if (n === 2 && counts.get(16) === 1 && counts.get(17) === 1) {
    results.push({ type: 'rocket', mainRank: 17, length: 1, cardCount: 2 });
  }

  // 2. Single
  if (n === 1) {
    results.push({ type: 'single', mainRank: ranks[0], length: 1, cardCount: 1 });
  }

  // 3. Pair
  if (n === 2 && ranks.length === 1) {
    results.push({ type: 'pair', mainRank: ranks[0], length: 1, cardCount: 2 });
  }

  // 4. Triple
  if (n === 3 && ranks.length === 1) {
    results.push({ type: 'triple', mainRank: ranks[0], length: 1, cardCount: 3 });
  }

  // 5. Bomb (4 of a kind)
  if (n === 4 && ranks.length === 1) {
    results.push({ type: 'bomb', mainRank: ranks[0], length: 1, cardCount: 4 });
  }

  // 6. Triple + Single
  if (n === 4 && ranks.length === 2) {
    const tripleRank = ranks.find((r) => counts.get(r) === 3);
    if (tripleRank !== undefined) {
      results.push({ type: 'triple_one', mainRank: tripleRank, length: 1, cardCount: 4 });
    }
  }

  // 7. Triple + Pair
  if (n === 5 && ranks.length === 2) {
    const tripleRank = ranks.find((r) => counts.get(r) === 3);
    const pairRank = ranks.find((r) => counts.get(r) === 2);
    if (tripleRank !== undefined && pairRank !== undefined) {
      results.push({ type: 'triple_two', mainRank: tripleRank, length: 1, cardCount: 5 });
    }
  }

  // 8. Straight (>=5 consecutive singles in 3..A)
  if (n >= 5 && ranks.length === n && ranks[n - 1] <= 14 && ranks[n - 1] - ranks[0] === n - 1) {
    results.push({ type: 'straight', mainRank: ranks[n - 1], length: n, cardCount: n });
  }

  // 9. Double straight (>=3 consecutive pairs in 3..A)
  if (
    n >= 6 &&
    n % 2 === 0 &&
    ranks.length === n / 2 &&
    ranks[ranks.length - 1] <= 14 &&
    ranks[ranks.length - 1] - ranks[0] === ranks.length - 1 &&
    ranks.every((r) => counts.get(r) === 2)
  ) {
    results.push({ type: 'double_straight', mainRank: ranks[ranks.length - 1], length: n / 2, cardCount: n });
  }

  // 10. Plane (>=2 consecutive triples in 3..A)
  if (
    n >= 6 &&
    n % 3 === 0 &&
    ranks.length === n / 3 &&
    ranks[ranks.length - 1] <= 14 &&
    ranks[ranks.length - 1] - ranks[0] === ranks.length - 1 &&
    ranks.every((r) => counts.get(r) === 3)
  ) {
    results.push({ type: 'plane', mainRank: ranks[ranks.length - 1], length: n / 3, cardCount: n });
  }

  // 11. Plane with single kickers (k triples + k singles, k >= 2)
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
      if (ok) {
        results.push({ type: 'plane_singles', mainRank: end, length: k, cardCount: n });
      }
    }
  }

  // 12. Plane with pair kickers (k triples + k pairs, k >= 2)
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

      let pairsValid = true;
      for (const [r, cnt] of counts.entries()) {
        const rem = r >= end - k + 1 && r <= end ? cnt - 3 : cnt;
        if (rem > 0 && (rem % 2 !== 0 || r > 15)) {
          pairsValid = false;
          break;
        }
      }
      if (pairsValid) {
        results.push({ type: 'plane_pairs', mainRank: end, length: k, cardCount: n });
      }
    }
  }

  // 13. Four with two singles (6 cards)
  if (n === 6) {
    for (let i = ranks.length - 1; i >= 0; i--) {
      const r = ranks[i];
      if (counts.get(r) === 4) {
        results.push({ type: 'four_two_singles', mainRank: r, length: 1, cardCount: 6 });
      }
    }
  }

  // 14. Four with two pairs (8 cards)
  if (n === 8) {
    for (let i = ranks.length - 1; i >= 0; i--) {
      const r = ranks[i];
      if (counts.get(r) !== 4) continue;
      let valid = true;
      for (const [otherRank, cnt] of counts.entries()) {
        if (otherRank === r) continue;
        if (cnt % 2 !== 0 || otherRank > 15) {
          valid = false;
          break;
        }
      }
      if (valid) {
        results.push({ type: 'four_two_pairs', mainRank: r, length: 1, cardCount: 8 });
      }
    }
  }

  return results;
}

export function canBeatPattern(candidate: DdzPattern, target: DdzPattern): boolean {
  if (candidate.type === 'rocket') return true;
  if (target.type === 'rocket') return false;
  if (candidate.type === 'bomb') {
    if (target.type !== 'bomb') return true;
    return candidate.mainRank > target.mainRank;
  }
  return (
    candidate.type === target.type &&
    candidate.length === target.length &&
    candidate.mainRank > target.mainRank
  );
}

function resolvePlayedPattern(cards: DdzCard[], target: DdzPattern | null): DdzPattern | null {
  const candidates = classifyAllPatterns(cards);
  if (candidates.length === 0) return null;

  if (!target) {
    candidates.sort((a, b) => {
      const pDiff = PATTERN_PRIORITY[b.type] - PATTERN_PRIORITY[a.type];
      if (pDiff !== 0) return pDiff;
      return b.mainRank - a.mainRank;
    });
    return candidates[0];
  }

  const beating = candidates.filter((p) => canBeatPattern(p, target));
  if (beating.length === 0) return null;
  beating.sort((a, b) => PATTERN_PRIORITY[b.type] - PATTERN_PRIORITY[a.type]);
  return beating[0];
}

function pickKickerSingles(byRank: Map<number, DdzCard[]>, exclude: Set<number>, count: number): DdzCard[] | null {
  const ranks = Array.from(byRank.keys())
    .filter((r) => !exclude.has(r))
    .sort((a, b) => a - b);

  // Prefer pure singles, then pairs, then triples; avoid breaking bombs or jokers unless needed
  const pool: DdzCard[] = [];
  const tiers = [
    (r: number) => (byRank.get(r)?.length ?? 0) === 1 && r <= 14,
    (r: number) => (byRank.get(r)?.length ?? 0) === 2 && r <= 14,
    (r: number) => (byRank.get(r)?.length ?? 0) === 1 && r > 14,
    (r: number) => (byRank.get(r)?.length ?? 0) === 2 && r > 14,
    (r: number) => (byRank.get(r)?.length ?? 0) === 3,
    (r: number) => (byRank.get(r)?.length ?? 0) === 4,
  ];

  const usedIds = new Set<string>();
  for (const pred of tiers) {
    for (const r of ranks) {
      if (!pred(r)) continue;
      for (const c of byRank.get(r) ?? []) {
        if (!usedIds.has(c.id)) {
          pool.push(c);
          usedIds.add(c.id);
          if (pool.length === count) return pool;
        }
      }
    }
  }
  return null;
}

function pickKickerPairs(byRank: Map<number, DdzCard[]>, exclude: Set<number>, count: number): DdzCard[] | null {
  const ranks = Array.from(byRank.keys())
    .filter((r) => !exclude.has(r) && r <= 15)
    .sort((a, b) => a - b);

  const pairs: DdzCard[] = [];
  // Prefer pure pairs first, then break triples (avoid bombs)
  for (const preferredSize of [2, 3]) {
    for (const r of ranks) {
      const group = byRank.get(r);
      if (!group || group.length !== preferredSize) continue;
      pairs.push(group[0], group[1]);
      if (pairs.length === count * 2) return pairs;
    }
  }
  return null;
}

function findSameTypeBeats(hand: DdzCard[], target: DdzPattern): DdzCard[][] {
  const byRank = groupByRank(hand);
  const ranks = Array.from(byRank.keys()).sort((a, b) => a - b);
  const results: DdzCard[][] = [];

  switch (target.type) {
    case 'single': {
      // Order: pure singles -> pairs -> triples (exclude bombs from normal follow)
      for (const size of [1, 2, 3]) {
        for (const r of ranks) {
          if (r <= target.mainRank) continue;
          const group = byRank.get(r)!;
          if (group.length === size) {
            results.push([group[0]]);
          }
        }
      }
      break;
    }
    case 'pair': {
      for (const size of [2, 3]) {
        for (const r of ranks) {
          if (r <= target.mainRank || r > 15) continue;
          const group = byRank.get(r)!;
          if (group.length === size) {
            results.push([group[0], group[1]]);
          }
        }
      }
      break;
    }
    case 'triple': {
      for (const r of ranks) {
        if (r <= target.mainRank || r > 15) continue;
        const group = byRank.get(r)!;
        if (group.length === 3) {
          results.push(group.slice(0, 3));
        }
      }
      break;
    }
    case 'triple_one': {
      for (const r of ranks) {
        if (r <= target.mainRank || r > 15) continue;
        const group = byRank.get(r)!;
        if (group.length === 3) {
          const kickers = pickKickerSingles(byRank, new Set([r]), 1);
          if (kickers) results.push([...group.slice(0, 3), ...kickers]);
        }
      }
      break;
    }
    case 'triple_two': {
      for (const r of ranks) {
        if (r <= target.mainRank || r > 15) continue;
        const group = byRank.get(r)!;
        if (group.length === 3) {
          const kickers = pickKickerPairs(byRank, new Set([r]), 1);
          if (kickers) results.push([...group.slice(0, 3), ...kickers]);
        }
      }
      break;
    }
    case 'straight': {
      const len = target.length;
      for (let end = target.mainRank + 1; end <= 14; end++) {
        const start = end - len + 1;
        if (start < 3) continue;
        let ok = true;
        const pick: DdzCard[] = [];
        for (let r = start; r <= end; r++) {
          const g = byRank.get(r);
          if (!g || g.length === 0 || g.length === 4) {
            ok = false;
            break;
          }
          pick.push(g[0]);
        }
        if (ok) results.push(pick);
      }
      break;
    }
    case 'double_straight': {
      const len = target.length;
      for (let end = target.mainRank + 1; end <= 14; end++) {
        const start = end - len + 1;
        if (start < 3) continue;
        let ok = true;
        const pick: DdzCard[] = [];
        for (let r = start; r <= end; r++) {
          const g = byRank.get(r);
          if (!g || g.length < 2 || g.length === 4) {
            ok = false;
            break;
          }
          pick.push(g[0], g[1]);
        }
        if (ok) results.push(pick);
      }
      break;
    }
    case 'plane':
    case 'plane_singles':
    case 'plane_pairs': {
      const len = target.length;
      for (let end = target.mainRank + 1; end <= 14; end++) {
        const start = end - len + 1;
        if (start < 3) continue;
        let ok = true;
        const core: DdzCard[] = [];
        const used = new Set<number>();
        for (let r = start; r <= end; r++) {
          const g = byRank.get(r);
          if (!g || g.length < 3 || g.length === 4) {
            ok = false;
            break;
          }
          core.push(g[0], g[1], g[2]);
          used.add(r);
        }
        if (!ok) continue;
        if (target.type === 'plane') {
          results.push(core);
        } else if (target.type === 'plane_singles') {
          const kickers = pickKickerSingles(byRank, used, len);
          if (kickers) results.push([...core, ...kickers]);
        } else {
          const kickers = pickKickerPairs(byRank, used, len);
          if (kickers) results.push([...core, ...kickers]);
        }
      }
      break;
    }
    case 'four_two_singles': {
      for (const r of ranks) {
        if (r <= target.mainRank) continue;
        const g = byRank.get(r)!;
        if (g.length === 4) {
          const kickers = pickKickerSingles(byRank, new Set([r]), 2);
          if (kickers) results.push([...g, ...kickers]);
        }
      }
      break;
    }
    case 'four_two_pairs': {
      for (const r of ranks) {
        if (r <= target.mainRank) continue;
        const g = byRank.get(r)!;
        if (g.length === 4) {
          const kickers = pickKickerPairs(byRank, new Set([r]), 2);
          if (kickers) results.push([...g, ...kickers]);
        }
      }
      break;
    }
    default:
      break;
  }

  return results;
}

function findBombAndRocketBeats(hand: DdzCard[], target: DdzPattern): DdzCard[][] {
  if (target.type === 'rocket') return [];
  const byRank = groupByRank(hand);
  const ranks = Array.from(byRank.keys()).sort((a, b) => a - b);
  const results: DdzCard[][] = [];

  for (const r of ranks) {
    const g = byRank.get(r)!;
    if (g.length === 4 && (target.type !== 'bomb' || r > target.mainRank)) {
      results.push([...g]);
    }
  }
  const sj = byRank.get(16)?.[0];
  const bj = byRank.get(17)?.[0];
  if (sj && bj) {
    results.push([sj, bj]);
  }
  return results;
}

function chooseBotBid(hand: DdzCard[], highestBid: number): 0 | 1 | 2 | 3 {
  const byRank = groupByRank(hand);
  let strength = 0;
  const hasSJ = byRank.has(16);
  const hasBJ = byRank.has(17);
  if (hasSJ && hasBJ) {
    strength += 4.5;
  } else {
    if (hasBJ) strength += 2.2;
    if (hasSJ) strength += 1.4;
  }
  strength += (byRank.get(15)?.length ?? 0) * 1.4;
  strength += (byRank.get(14)?.length ?? 0) * 0.5;
  for (const [r, g] of byRank.entries()) {
    if (g.length === 4) strength += r >= 12 ? 3.5 : 2.8;
  }

  let desired: 0 | 1 | 2 | 3 = 0;
  if (strength >= 7.5) desired = 3;
  else if (strength >= 5.2) desired = 2;
  else if (strength >= 3.2) desired = 1;

  return desired > highestBid ? desired : 0;
}

function chooseBotLeadCards(hand: DdzCard[]): DdzCard[] {
  // 1. If the entire remaining hand can be played in one legal move, win immediately!
  const allMove = resolvePlayedPattern(hand, null);
  if (allMove) return hand;

  const byRank = groupByRank(hand);
  const ranks = Array.from(byRank.keys()).sort((a, b) => a - b);

  // 2. Try playing a low straight (>=5) without breaking bombs
  let runStart = -1;
  let runLen = 0;
  for (let r = 3; r <= 14; r++) {
    const g = byRank.get(r);
    if (g && g.length >= 1 && g.length <= 2) {
      if (runStart === -1) runStart = r;
      runLen += 1;
      if (runLen >= 5) {
        const straight: DdzCard[] = [];
        for (let k = runStart; k <= r; k++) {
          straight.push(byRank.get(k)![0]);
        }
        return straight;
      }
    } else {
      runStart = -1;
      runLen = 0;
    }
  }

  // 3. Try playing a low triple (with lowest single or pair kicker if available)
  for (const r of ranks) {
    if (r > 13) break;
    const g = byRank.get(r)!;
    if (g.length === 3) {
      const singleKicker = pickKickerSingles(byRank, new Set([r]), 1);
      if (singleKicker && singleKicker[0].rank <= 13) {
        return [...g, ...singleKicker];
      }
      const pairKicker = pickKickerPairs(byRank, new Set([r]), 1);
      if (pairKicker && pairKicker[0].rank <= 12) {
        return [...g, ...pairKicker];
      }
      return [...g];
    }
  }

  // 4. Try lowest pair (<= K)
  for (const r of ranks) {
    if (r > 13) break;
    const g = byRank.get(r)!;
    if (g.length === 2) return [...g];
  }

  // 5. Lowest pure single
  for (const r of ranks) {
    const g = byRank.get(r)!;
    if (g.length === 1) return [g[0]];
  }

  // 6. Lowest pair / triple / bomb fallback
  for (const r of ranks) {
    const g = byRank.get(r)!;
    if (g.length >= 1) return g.length === 4 ? [...g] : g.slice(0, g.length);
  }

  return [hand[hand.length - 1]];
}

function finalizeLandlord(state: DoudizhuState): void {
  if (state.highestBidder === -1) {
    state.landlordIndex = state.bidStartIndex;
    state.baseScore = 1;
  } else {
    state.landlordIndex = state.highestBidder;
    state.baseScore = state.highestBid;
  }

  const landlord = state.players[state.landlordIndex];
  landlord.hand = sortCardsDesc([...landlord.hand, ...state.bottomCards]);
  state.bottomRevealed = true;
  state.phase = 'playing';
  state.currentTurnIndex = state.landlordIndex;
  state.leadPlayerIndex = state.landlordIndex;
  state.lastPlay = null;
  state.passCount = 0;

  if (state.highestBidder === -1) {
    state.lastEvent = `三人均未叫分，默认由 ${landlord.nickname} 担任地主（底分 1 分），请地主先出牌！`;
  } else {
    state.lastEvent = `👑 ${landlord.nickname} 以 ${state.baseScore} 分成为地主，获得 3 张底牌，请率先出牌！`;
  }
}

export const doudizhuPlugin: ServerGamePlugin<DoudizhuState> = {
  id: 'doudizhu',
  botIntervalMs: 800,

  createInitialState(ctx: GameContext): DoudizhuState {
    const deck = createDeck54();
    const players: DdzPlayerInternal[] = ctx.players.slice(0, 3).map((seat, idx) => ({
      playerId: seat.playerId,
      nickname: seat.nickname,
      avatar: seat.avatar,
      isBot: seat.isBot,
      seatIndex: idx,
      hand: sortCardsDesc(deck.slice(idx * 17, (idx + 1) * 17)),
      lastPlayed: null,
      passed: false,
    }));

    const bottomCards = sortCardsDesc(deck.slice(51, 54));
    const bidStartIndex = crypto.randomInt(0, Math.max(1, players.length));

    return {
      phase: 'bidding',
      players,
      bottomCards,
      bottomRevealed: false,
      bidStartIndex,
      bids: players.map(() => null),
      bidCount: 0,
      highestBid: 0,
      highestBidder: -1,
      landlordIndex: -1,
      baseScore: 1,
      bombCount: 0,
      currentTurnIndex: bidStartIndex,
      leadPlayerIndex: -1,
      lastPlay: null,
      passCount: 0,
      lastEvent: `发牌完毕！请 ${players[bidStartIndex]?.nickname ?? ''} 开始叫分抢地主`,
      actionSeq: 1,
      winnerTeam: null,
    };
  },

  onAction(state: DoudizhuState, playerId: string, action: Record<string, unknown>, _ctx: GameContext): ActionOutcome {
    if (state.winnerTeam) {
      return { error: '本局已结束' };
    }

    const seatIdx = state.players.findIndex((p) => p.playerId === playerId);
    if (seatIdx === -1) {
      return { error: '观战者无法操作' };
    }
    if (seatIdx !== state.currentTurnIndex) {
      return { error: '还没轮到你行动' };
    }

    const actor = state.players[seatIdx];
    const type = typeof action.type === 'string' ? action.type : '';

    // ===== Phase 1: Bidding =====
    if (state.phase === 'bidding') {
      if (type !== 'bid') {
        return { error: '当前处于叫分抢地主阶段' };
      }
      const score = Number(action.score);
      if (!Number.isInteger(score) || score < 0 || score > 3) {
        return { error: '叫分必须为 0、1、2 或 3 分' };
      }
      if (score > 0 && score <= state.highestBid) {
        return { error: `叫分必须高于当前最高分（${state.highestBid} 分）` };
      }

      state.bids[seatIdx] = score;
      state.bidCount += 1;
      state.actionSeq += 1;

      if (score > state.highestBid) {
        state.highestBid = score;
        state.highestBidder = seatIdx;
      }

      if (score === 3 || state.bidCount >= state.players.length) {
        finalizeLandlord(state);
        return { changed: true };
      }

      state.currentTurnIndex = (seatIdx + 1) % state.players.length;
      const nextP = state.players[state.currentTurnIndex];
      state.lastEvent = `${actor.nickname} ${score === 0 ? '不叫' : `叫 ${score} 分`}，轮到 ${nextP.nickname} 叫分`;
      return { changed: true };
    }

    // ===== Phase 2: Playing =====
    if (type === 'pass') {
      const isFreeLead = state.lastPlay === null || state.leadPlayerIndex === seatIdx;
      if (isFreeLead) {
        return { error: '本轮由你领出，不能不出' };
      }

      actor.passed = true;
      actor.lastPlayed = null;
      state.passCount += 1;
      state.actionSeq += 1;

      const nextIdx = (seatIdx + 1) % state.players.length;
      state.currentTurnIndex = nextIdx;

      if (state.passCount >= 2) {
        // Back to round leader — free lead!
        state.lastPlay = null;
        state.passCount = 0;
        const leader = state.players[nextIdx];
        leader.passed = false;
        state.lastEvent = `${actor.nickname} 不出，${leader.nickname} 获得自由出牌权！`;
      } else {
        const nextP = state.players[nextIdx];
        nextP.passed = false;
        nextP.lastPlayed = null;
        state.lastEvent = `${actor.nickname} 不出，轮到 ${nextP.nickname}`;
      }
      return { changed: true };
    }

    if (type === 'play') {
      const rawIds = action.cardIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        return { error: '请选择要出的牌' };
      }

      const uniqueIds = new Set<string>();
      const selectedCards: DdzCard[] = [];
      for (const raw of rawIds) {
        if (typeof raw !== 'string' || uniqueIds.has(raw)) {
          return { error: '出牌包含无效或重复牌' };
        }
        const found = actor.hand.find((c) => c.id === raw);
        if (!found) {
          return { error: '手牌中不存在所选牌' };
        }
        uniqueIds.add(raw);
        selectedCards.push(found);
      }

      const isFreeLead = state.lastPlay === null || state.leadPlayerIndex === seatIdx;
      const targetPattern = isFreeLead ? null : state.lastPlay!.pattern;
      const matched = resolvePlayedPattern(selectedCards, targetPattern);
      if (!matched) {
        return {
          error: targetPattern ? '所选牌型不合法或管不上上家' : '所选组合不是合法斗地主牌型',
        };
      }

      const sortedPlayed = sortCardsDesc(selectedCards);

      // Clear previous round visual states on a fresh lead
      if (isFreeLead) {
        for (const p of state.players) {
          p.lastPlayed = null;
          p.passed = false;
        }
      }

      // Remove played cards from hand
      actor.hand = actor.hand.filter((c) => !uniqueIds.has(c.id));
      actor.lastPlayed = sortedPlayed;
      actor.passed = false;

      state.lastPlay = {
        playerId: actor.playerId,
        seatIndex: seatIdx,
        cards: sortedPlayed,
        pattern: matched,
      };
      state.leadPlayerIndex = seatIdx;
      state.passCount = 0;
      state.actionSeq += 1;

      if (matched.type === 'bomb' || matched.type === 'rocket') {
        state.bombCount += 1;
      }

      const patName = PATTERN_LABELS[matched.type];
      const rankHint =
        matched.type === 'rocket'
          ? ''
          : matched.type === 'single' || matched.type === 'pair' || matched.type === 'triple' || matched.type === 'bomb'
          ? ` ${rankLabel(matched.mainRank)}`
          : '';

      // Check victory!
      if (actor.hand.length === 0) {
        const mult = 2 ** state.bombCount;
        if (seatIdx === state.landlordIndex) {
          state.winnerTeam = 'landlord';
          state.lastEvent = `👑 地主 ${actor.nickname} 打出${patName}${rankHint}，率先出完手牌获胜！`;
          return {
            changed: true,
            finished: {
              winnerIds: [actor.playerId],
              summary: `👑 地主 ${actor.nickname} 获胜！（底分 ${state.baseScore} × ${mult} 倍）`,
            },
          };
        }

        const farmers = state.players.filter((_, idx) => idx !== state.landlordIndex);
        state.winnerTeam = 'farmers';
        state.lastEvent = `🌾 农民 ${actor.nickname} 出完手牌，农民阵营大获全胜！`;
        return {
          changed: true,
          finished: {
            winnerIds: farmers.map((f) => f.playerId),
            summary: `🌾 农民阵营（${farmers.map((f) => f.nickname).join('、')}）获胜！（底分 ${state.baseScore} × ${mult} 倍）`,
          },
        };
      }

      const nextIdx = (seatIdx + 1) % state.players.length;
      state.currentTurnIndex = nextIdx;
      state.players[nextIdx].lastPlayed = null;
      state.players[nextIdx].passed = false;

      const warn =
        actor.hand.length === 1
          ? '（⚠️ 报单！）'
          : actor.hand.length === 2
          ? '（⚠️ 报双！）'
          : '';
      state.lastEvent = `${actor.nickname} 打出 ${patName}${rankHint}${warn}`;
      return { changed: true };
    }

    return { error: '无效操作' };
  },

  onBotTick(state: DoudizhuState, botId: string, ctx: GameContext): ActionOutcome | void {
    if (state.winnerTeam) return;
    const seatIdx = state.players.findIndex((p) => p.playerId === botId);
    if (seatIdx === -1 || seatIdx !== state.currentTurnIndex) return;

    const bot = state.players[seatIdx];

    if (state.phase === 'bidding') {
      const score = chooseBotBid(bot.hand, state.highestBid);
      return this.onAction(state, botId, { type: 'bid', score }, ctx);
    }

    const isFreeLead = state.lastPlay === null || state.leadPlayerIndex === seatIdx;
    if (isFreeLead) {
      const cards = chooseBotLeadCards(bot.hand);
      return this.onAction(state, botId, { type: 'play', cardIds: cards.map((c) => c.id) }, ctx);
    }

    const target = state.lastPlay!.pattern;
    const isBotLandlord = seatIdx === state.landlordIndex;
    const isTeammateLeading =
      !isBotLandlord && state.leadPlayerIndex !== state.landlordIndex && state.leadPlayerIndex !== seatIdx;

    // If bot can win in one move right now, always do it
    const fullHandWin = resolvePlayedPattern(bot.hand, target);
    if (fullHandWin) {
      return this.onAction(state, botId, { type: 'play', cardIds: bot.hand.map((c) => c.id) }, ctx);
    }

    const normalBeats = findSameTypeBeats(bot.hand, target);
    if (normalBeats.length > 0) {
      const bestNormal = normalBeats[0];
      // Farmer cooperation: don't over-crush teammate's high card unless bot is nearly out
      if (isTeammateLeading && bot.hand.length > 4) {
        const beatPattern = resolvePlayedPattern(bestNormal, target);
        if (target.mainRank >= 13 || (beatPattern && beatPattern.mainRank >= 15)) {
          return this.onAction(state, botId, { type: 'pass' }, ctx);
        }
      }
      return this.onAction(state, botId, { type: 'play', cardIds: bestNormal.map((c) => c.id) }, ctx);
    }

    // Check bomb / rocket when fighting an enemy (never bomb teammate)
    if (!isTeammateLeading) {
      const bombs = findBombAndRocketBeats(bot.hand, target);
      if (bombs.length > 0) {
        const enemies = state.players.filter((_, idx) =>
          isBotLandlord ? idx !== state.landlordIndex : idx === state.landlordIndex
        );
        const enemyDanger = enemies.some((e) => e.hand.length <= 5);
        const botClose = bot.hand.length <= 6;
        if (enemyDanger || botClose || target.cardCount >= 5) {
          return this.onAction(state, botId, { type: 'play', cardIds: bombs[0].map((c) => c.id) }, ctx);
        }
      }
    }

    return this.onAction(state, botId, { type: 'pass' }, ctx);
  },

  getStateForPlayer(state: DoudizhuState, playerId: string | null): DoudizhuPlayerView {
    // STRICT PRIVATE STATE: only send myHand to playerId; hide bottomCards during bidding!
    const mySeatIndex = playerId ? state.players.findIndex((p) => p.playerId === playerId) : -1;
    const myPlayer = mySeatIndex !== -1 ? state.players[mySeatIndex] : undefined;

    return {
      phase: state.phase,
      players: state.players.map((p, idx) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        isBot: p.isBot,
        seatIndex: p.seatIndex,
        cardCount: p.hand.length,
        isLandlord: idx === state.landlordIndex,
        bid: state.bids[idx],
        lastPlayed: p.lastPlayed,
        passed: p.passed,
      })),
      myHand: myPlayer ? sortCardsDesc(myPlayer.hand) : [],
      mySeatIndex,
      bottomCards: state.bottomRevealed ? state.bottomCards : [],
      bottomRevealed: state.bottomRevealed,
      highestBid: state.highestBid,
      baseScore: state.baseScore,
      bombCount: state.bombCount,
      landlordIndex: state.landlordIndex,
      currentTurnIndex: state.currentTurnIndex,
      currentPlayerId: state.players[state.currentTurnIndex]?.playerId ?? '',
      leadPlayerIndex: state.leadPlayerIndex,
      lastPlay: state.lastPlay,
      lastEvent: state.lastEvent,
      actionSeq: state.actionSeq,
      winnerTeam: state.winnerTeam,
    };
  },
};
