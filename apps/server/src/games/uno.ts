import crypto from 'node:crypto';
import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type UnoColor = 'red' | 'yellow' | 'green' | 'blue';
export type UnoCardColor = UnoColor | 'wild';
export type UnoCardValue =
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

export interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoCardValue;
}

interface UnoPlayerInternal {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  hand: UnoCard[];
  saidUno: boolean;
}

export interface UnoState {
  players: UnoPlayerInternal[];
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  activeColor: UnoColor;
  direction: 1 | -1;
  currentTurnIndex: number;
  lastEvent: string;
  actionSeq: number;
  winnerId: string | null;
}

export interface UnoPublicPlayer {
  playerId: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  cardCount: number;
  saidUno: boolean;
}

export interface UnoPlayerView {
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

const UNO_COLORS: readonly UnoColor[] = ['red', 'yellow', 'green', 'blue'];

const COLOR_LABELS: Record<UnoColor, string> = {
  red: '红',
  yellow: '黄',
  green: '绿',
  blue: '蓝',
};

const COLOR_SORT_ORDER: Record<UnoCardColor, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  blue: 3,
  wild: 4,
};

const VALUE_SORT_ORDER: Record<UnoCardValue, number> = {
  '0': 0,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  skip: 10,
  reverse: 11,
  draw2: 12,
  wild: 13,
  wild4: 14,
};

function isUnoColor(value: unknown): value is UnoColor {
  return value === 'red' || value === 'yellow' || value === 'green' || value === 'blue';
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

// Build full standard 108-card UNO deck
function createFullDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}_${++seq}`;

  for (const color of UNO_COLORS) {
    deck.push({ id: nextId(`${color}_0`), color, value: '0' });
    const doubledValues: UnoCardValue[] = [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      'skip',
      'reverse',
      'draw2',
    ];
    for (const value of doubledValues) {
      deck.push({ id: nextId(`${color}_${value}`), color, value });
      deck.push({ id: nextId(`${color}_${value}`), color, value });
    }
  }

  for (let i = 0; i < 4; i++) {
    deck.push({ id: nextId('wild'), color: 'wild', value: 'wild' });
    deck.push({ id: nextId('wild4'), color: 'wild', value: 'wild4' });
  }

  return shuffle(deck);
}

function sortHand(hand: UnoCard[]): UnoCard[] {
  return [...hand].sort((a, b) => {
    const cDiff = COLOR_SORT_ORDER[a.color] - COLOR_SORT_ORDER[b.color];
    if (cDiff !== 0) return cDiff;
    return VALUE_SORT_ORDER[a.value] - VALUE_SORT_ORDER[b.value];
  });
}

function drawFromPile(state: UnoState, count: number): UnoCard[] {
  const drawn: UnoCard[] = [];
  for (let i = 0; i < count; i++) {
    if (state.drawPile.length === 0) {
      // Automatically reshuffle discard pile except top card
      if (state.discardPile.length <= 1) break;
      const top = state.discardPile.pop()!;
      const recycled = shuffle(state.discardPile.splice(0, state.discardPile.length));
      state.discardPile.push(top);
      state.drawPile.push(...recycled);
    }
    const card = state.drawPile.pop();
    if (!card) break;
    drawn.push(card);
  }
  return drawn;
}

function canPlayCard(card: UnoCard, topCard: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === 'wild') return true;
  return card.color === activeColor || card.value === topCard.value;
}

function stepTurn(currentIndex: number, direction: 1 | -1, steps: number, totalPlayers: number): number {
  return (((currentIndex + direction * steps) % totalPlayers) + totalPlayers) % totalPlayers;
}

function describeCard(card: UnoCard, chosenColor?: UnoColor): string {
  if (card.value === 'wild') {
    return `变色牌（指定${chosenColor ? COLOR_LABELS[chosenColor] : ''}色）`;
  }
  if (card.value === 'wild4') {
    return `王牌 +4（指定${chosenColor ? COLOR_LABELS[chosenColor] : ''}色）`;
  }
  const colorName = COLOR_LABELS[card.color as UnoColor];
  if (card.value === 'skip') return `${colorName}色跳过`;
  if (card.value === 'reverse') return `${colorName}色反转`;
  if (card.value === 'draw2') return `${colorName}色 +2`;
  return `${colorName}色 ${card.value}`;
}

function pickMostFrequentColor(hand: UnoCard[]): UnoColor {
  const counts: Record<UnoColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of hand) {
    if (c.color !== 'wild') {
      counts[c.color] += 1;
    }
  }
  let bestColor: UnoColor = UNO_COLORS[crypto.randomInt(0, 4)];
  let bestCount = -1;
  for (const col of UNO_COLORS) {
    if (counts[col] > bestCount) {
      bestCount = counts[col];
      bestColor = col;
    }
  }
  return bestColor;
}

export const unoPlugin: ServerGamePlugin<UnoState> = {
  id: 'uno',
  botIntervalMs: 750,

  createInitialState(ctx: GameContext): UnoState {
    const initialCards = Number(ctx.options.initialCards) === 5 ? 5 : 7;
    const deck = createFullDeck();

    const players: UnoPlayerInternal[] = ctx.players.slice(0, 8).map((seat) => {
      const hand = deck.splice(0, initialCards);
      return {
        playerId: seat.playerId,
        nickname: seat.nickname,
        avatar: seat.avatar,
        isBot: seat.isBot,
        hand,
        saidUno: false,
      };
    });

    // Pick a clean starting number card for the discard pile
    let startIdx = deck.findIndex(
      (c) => c.color !== 'wild' && c.value !== 'skip' && c.value !== 'reverse' && c.value !== 'draw2'
    );
    if (startIdx === -1) {
      startIdx = deck.findIndex((c) => c.color !== 'wild');
    }
    if (startIdx === -1) startIdx = 0;

    const [firstCard] = deck.splice(startIdx, 1);
    const activeColor: UnoColor = firstCard.color === 'wild' ? 'red' : firstCard.color;

    return {
      players,
      drawPile: deck,
      discardPile: [firstCard],
      activeColor,
      direction: 1,
      currentTurnIndex: 0,
      lastEvent: `牌局开始！起始牌为 ${describeCard(firstCard)}，由 ${players[0].nickname} 先出牌`,
      actionSeq: 1,
      winnerId: null,
    };
  },

  onAction(state: UnoState, playerId: string, action: Record<string, unknown>, _ctx: GameContext): ActionOutcome {
    if (state.winnerId) {
      return { error: '本局已结束' };
    }

    const actorIdx = state.players.findIndex((p) => p.playerId === playerId);
    if (actorIdx === -1) {
      return { error: '观战者无法操作' };
    }
    const actor = state.players[actorIdx];
    const type = typeof action.type === 'string' ? action.type : '';

    // 1. Call UNO (allowed when holding 1 card, or holding 2 cards on own turn right before playing)
    if (type === 'call_uno') {
      const canCall =
        (actor.hand.length === 1 && !actor.saidUno) ||
        (actor.hand.length === 2 && actorIdx === state.currentTurnIndex && !actor.saidUno);
      if (!canCall) {
        return { error: '仅在剩 1 张牌（或轮到自己且剩 2 张牌）时可喊 UNO' };
      }
      actor.saidUno = true;
      state.actionSeq += 1;
      state.lastEvent = `📣 ${actor.nickname} 大喊一声：UNO！`;
      return { changed: true };
    }

    // 2. Catch someone who forgot to say UNO while holding 1 card
    if (type === 'catch_uno') {
      const targetId = typeof action.targetId === 'string' ? action.targetId : '';
      if (!targetId || targetId === playerId) {
        return { error: '请选择漏喊 UNO 的对手' };
      }
      const target = state.players.find((p) => p.playerId === targetId);
      if (!target || target.hand.length !== 1 || target.saidUno) {
        return { error: '该玩家当前无法被抓漏喊 UNO' };
      }
      const penalty = drawFromPile(state, 2);
      target.hand.push(...penalty);
      target.saidUno = false;
      state.actionSeq += 1;
      state.lastEvent = `🚨 ${actor.nickname} 抓到 ${target.nickname} 漏喊 UNO，罚摸 ${penalty.length} 张牌！`;
      return { changed: true };
    }

    // All remaining actions require it to be actor's turn
    if (actorIdx !== state.currentTurnIndex) {
      return { error: '还没轮到你出牌' };
    }

    // 3. Draw 1 card and end turn
    if (type === 'draw') {
      const drawn = drawFromPile(state, 1);
      actor.hand.push(...drawn);
      actor.saidUno = false;
      state.currentTurnIndex = stepTurn(state.currentTurnIndex, state.direction, 1, state.players.length);
      state.actionSeq += 1;
      state.lastEvent = `${actor.nickname} 摸了 ${drawn.length} 张牌，轮到 ${state.players[state.currentTurnIndex].nickname}`;
      return { changed: true };
    }

    // 4. Play a card
    if (type === 'play') {
      const cardId = typeof action.cardId === 'string' ? action.cardId : '';
      const cardIdx = actor.hand.findIndex((c) => c.id === cardId);
      if (cardIdx === -1) {
        return { error: '手牌中找不到这张牌' };
      }

      const card = actor.hand[cardIdx];
      const topCard = state.discardPile[state.discardPile.length - 1];
      if (!canPlayCard(card, topCard, state.activeColor)) {
        return { error: '这张牌不符合当前颜色或数字/符号' };
      }

      let nextColor: UnoColor;
      if (card.color === 'wild') {
        if (!isUnoColor(action.chosenColor)) {
          return { error: '出王牌/变色牌必须选择新颜色' };
        }
        nextColor = action.chosenColor;
      } else {
        nextColor = card.color;
      }

      // Commit play
      actor.hand.splice(cardIdx, 1);
      state.discardPile.push(card);
      state.activeColor = nextColor;
      state.actionSeq += 1;

      if (actor.hand.length > 1) {
        actor.saidUno = false;
      }

      // Check immediate win (0 cards left)
      if (actor.hand.length === 0) {
        state.winnerId = actor.playerId;
        state.lastEvent = `🎉 ${actor.nickname} 打出 ${describeCard(card, nextColor)} 清空手牌，赢得 UNO 胜利！`;
        return {
          changed: true,
          finished: {
            winnerIds: [actor.playerId],
            summary: `${actor.nickname} 率先打完手牌赢得 UNO 胜利！`,
          },
        };
      }

      const n = state.players.length;
      const cardText = describeCard(card, nextColor);
      let eventMsg = `${actor.nickname} 打出 ${cardText}`;

      if (card.value === 'reverse') {
        state.direction = state.direction === 1 ? -1 : 1;
        if (n === 2) {
          // Standard 2-player UNO rule: Reverse acts as Skip
          state.currentTurnIndex = stepTurn(actorIdx, state.direction, 2, n);
          eventMsg += '（双人局等同跳过，继续出牌！）';
        } else {
          state.currentTurnIndex = stepTurn(actorIdx, state.direction, 1, n);
          eventMsg += `，方向${state.direction === 1 ? '顺时针' : '逆时针'}！`;
        }
      } else if (card.value === 'skip') {
        const skipped = state.players[stepTurn(actorIdx, state.direction, 1, n)];
        state.currentTurnIndex = stepTurn(actorIdx, state.direction, 2, n);
        eventMsg += `，跳过 ${skipped.nickname}！`;
      } else if (card.value === 'draw2') {
        const victimIdx = stepTurn(actorIdx, state.direction, 1, n);
        const victim = state.players[victimIdx];
        const drawn = drawFromPile(state, 2);
        victim.hand.push(...drawn);
        victim.saidUno = false;
        state.currentTurnIndex = stepTurn(actorIdx, state.direction, 2, n);
        eventMsg += `，${victim.nickname} 罚摸 ${drawn.length} 张并跳过！`;
      } else if (card.value === 'wild4') {
        const victimIdx = stepTurn(actorIdx, state.direction, 1, n);
        const victim = state.players[victimIdx];
        const drawn = drawFromPile(state, 4);
        victim.hand.push(...drawn);
        victim.saidUno = false;
        state.currentTurnIndex = stepTurn(actorIdx, state.direction, 2, n);
        eventMsg += `，${victim.nickname} 罚摸 ${drawn.length} 张并跳过！`;
      } else {
        state.currentTurnIndex = stepTurn(actorIdx, state.direction, 1, n);
      }

      if (actor.hand.length === 1 && actor.saidUno) {
        eventMsg += ' · UNO!';
      }

      state.lastEvent = eventMsg;
      return { changed: true };
    }

    return { error: '无效操作' };
  },

  onBotTick(state: UnoState, botId: string, ctx: GameContext): ActionOutcome | void {
    if (state.winnerId) return;

    const botIdx = state.players.findIndex((p) => p.playerId === botId);
    if (botIdx === -1) return;
    const bot = state.players[botIdx];

    // Ensure bot calls UNO if at 1 card and somehow hasn't called yet
    if (bot.hand.length === 1 && !bot.saidUno) {
      return this.onAction(state, botId, { type: 'call_uno' }, ctx);
    }

    // Occasionally catch a forgetful opponent (25% chance per tick so humans can race to call UNO too)
    const forgetful = state.players.find(
      (p) => p.playerId !== botId && p.hand.length === 1 && !p.saidUno
    );
    if (forgetful && crypto.randomInt(0, 4) === 0) {
      return this.onAction(state, botId, { type: 'catch_uno', targetId: forgetful.playerId }, ctx);
    }

    if (botIdx !== state.currentTurnIndex) return;

    const topCard = state.discardPile[state.discardPile.length - 1];
    const playable = bot.hand.filter((c) => canPlayCard(c, topCard, state.activeColor));
    if (playable.length === 0) {
      return this.onAction(state, botId, { type: 'draw' }, ctx);
    }

    // Auto-call UNO when playing down from 2 cards to 1 card
    if (bot.hand.length === 2 && !bot.saidUno) {
      bot.saidUno = true;
    }

    const n = state.players.length;
    const nextIdx = stepTurn(botIdx, state.direction, 1, n);
    const nextUrgent = state.players[nextIdx].hand.length <= 2;

    // Count colors in hand to prefer keeping dominant color or switching smartly
    const colorCounts: Record<UnoColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of bot.hand) {
      if (c.color !== 'wild') colorCounts[c.color] += 1;
    }

    const nonWilds = playable.filter((c) => c.color !== 'wild');
    let chosen: UnoCard;

    if (nonWilds.length > 0) {
      // Score each non-wild card
      const scored = nonWilds.map((c) => {
        let score = 0;
        if (c.value === 'draw2') score += nextUrgent ? 50 : 22;
        else if (c.value === 'skip') score += nextUrgent ? 42 : 18;
        else if (c.value === 'reverse') score += n === 2 && nextUrgent ? 42 : 14;
        else score += VALUE_SORT_ORDER[c.value]; // dump higher numbers first
        if (c.color !== 'wild') {
          score += colorCounts[c.color] * 3;
        }
        return { card: c, score };
      });
      scored.sort((a, b) => b.score - a.score);
      chosen = scored[0].card;
    } else {
      // Only wilds playable: prefer regular wild unless next player is about to win
      const regularWild = playable.find((c) => c.value === 'wild');
      const wild4 = playable.find((c) => c.value === 'wild4');
      chosen = nextUrgent && wild4 ? wild4 : regularWild ?? playable[0];
    }

    const remainingAfterPlay = bot.hand.filter((c) => c.id !== chosen.id);
    const chosenColor = chosen.color === 'wild' ? pickMostFrequentColor(remainingAfterPlay) : undefined;

    return this.onAction(
      state,
      botId,
      chosenColor ? { type: 'play', cardId: chosen.id, chosenColor } : { type: 'play', cardId: chosen.id },
      ctx
    );
  },

  getStateForPlayer(state: UnoState, playerId: string | null): UnoPlayerView {
    // STRICT PRIVATE STATE: never leak other players' hands!
    const me = playerId ? state.players.find((p) => p.playerId === playerId) : undefined;
    return {
      players: state.players.map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        isBot: p.isBot,
        cardCount: p.hand.length,
        saidUno: p.saidUno,
      })),
      myHand: me ? sortHand(me.hand) : [],
      topCard: state.discardPile[state.discardPile.length - 1],
      activeColor: state.activeColor,
      direction: state.direction,
      currentTurnIndex: state.currentTurnIndex,
      currentPlayerId: state.players[state.currentTurnIndex]?.playerId ?? '',
      drawPileCount: state.drawPile.length,
      discardCount: state.discardPile.length,
      lastEvent: state.lastEvent,
      actionSeq: state.actionSeq,
      winnerId: state.winnerId,
    };
  },
};
