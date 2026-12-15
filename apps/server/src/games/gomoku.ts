import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

const BOARD_SIZE = 15;

export interface GomokuMove {
  r: number;
  c: number;
  stone: 1 | 2;
  playerId: string;
}

export interface GomokuPendingUndo {
  requesterId: string;
  requesterSeat: 0 | 1;
  targetSeat: 0 | 1;
  stepsToUndo: number;
}

export interface GomokuState {
  board: number[][]; // 0 empty, 1 black (seat 0), 2 white (seat 1)
  seats: [string, string];
  turnIndex: 0 | 1;
  turnSeconds: number;
  turnDeadline: number | null;
  lastBroadcastSec: number | null;
  moves: GomokuMove[];
  lastMove: { r: number; c: number } | null;
  winLine: Array<{ r: number; c: number }> | null;
  winner: 0 | 1 | 'draw' | null;
  winReason: 'five' | 'timeout' | 'resign' | 'draw' | null;
  pendingUndo: GomokuPendingUndo | null;
}

export interface GomokuViewState {
  board: number[][];
  seats: [string, string];
  turnIndex: 0 | 1;
  turnSeconds: number;
  remainingMs: number | null;
  moveCount: number;
  lastMove: { r: number; c: number } | null;
  winLine: Array<{ r: number; c: number }> | null;
  winner: 0 | 1 | 'draw' | null;
  winReason: 'five' | 'timeout' | 'resign' | 'draw' | null;
  pendingUndo: GomokuPendingUndo | null;
  canUndo: boolean;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
}

function getOrderedSeats(ctx: GameContext): [string, string] {
  const sorted = [...ctx.players].sort((a, b) => a.seatIndex - b.seatIndex);
  return [sorted[0]?.playerId ?? '', sorted[1]?.playerId ?? ''];
}

function getSeatName(ctx: GameContext, playerId: string): string {
  return ctx.players.find((p) => p.playerId === playerId)?.nickname ?? '玩家';
}

function findWinLine(board: number[][], r: number, c: number, stone: number): Array<{ r: number; c: number }> | null {
  for (const [dr, dc] of DIRS) {
    const line: Array<{ r: number; c: number }> = [{ r, c }];
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc) && board[nr][nc] === stone) {
      line.push({ r: nr, c: nc });
      nr += dr;
      nc += dc;
    }
    nr = r - dr;
    nc = c - dc;
    while (inBounds(nr, nc) && board[nr][nc] === stone) {
      line.unshift({ r: nr, c: nc });
      nr -= dr;
      nc -= dc;
    }
    if (line.length >= 5) {
      return line;
    }
  }
  return null;
}

function canPlayerUndo(state: GomokuState, seatIndex: 0 | 1): number {
  if (state.winner !== null || state.moves.length === 0) return 0;
  const playerId = state.seats[seatIndex];
  const last = state.moves[state.moves.length - 1];
  if (last.playerId === playerId) {
    return 1;
  }
  if (state.moves.length >= 2 && state.moves[state.moves.length - 2].playerId === playerId) {
    return 2;
  }
  return 0;
}

function resetTimer(state: GomokuState, now: number): void {
  if (state.turnSeconds > 0 && state.winner === null) {
    state.turnDeadline = now + state.turnSeconds * 1000;
    state.lastBroadcastSec = state.turnSeconds;
  } else {
    state.turnDeadline = null;
    state.lastBroadcastSec = null;
  }
}

function placeStone(
  state: GomokuState,
  seatIndex: 0 | 1,
  playerId: string,
  r: number,
  c: number,
  ctx: GameContext
): ActionOutcome {
  const stone: 1 | 2 = seatIndex === 0 ? 1 : 2;
  state.board[r][c] = stone;
  state.moves.push({ r, c, stone, playerId });
  state.lastMove = { r, c };
  state.pendingUndo = null;

  const line = findWinLine(state.board, r, c, stone);
  if (line) {
    state.winLine = line;
    state.winner = seatIndex;
    state.winReason = 'five';
    state.turnDeadline = null;
    state.lastBroadcastSec = null;
    const name = getSeatName(ctx, playerId);
    return {
      changed: true,
      finished: {
        winnerIds: [playerId],
        summary: `${name}（${stone === 1 ? '黑棋' : '白棋'}）五子连珠获胜！`,
      },
    };
  }

  if (state.moves.length >= BOARD_SIZE * BOARD_SIZE) {
    state.winner = 'draw';
    state.winReason = 'draw';
    state.turnDeadline = null;
    state.lastBroadcastSec = null;
    return {
      changed: true,
      finished: {
        winnerIds: [],
        summary: '棋盘已满，双方握手言和！',
      },
    };
  }

  state.turnIndex = (1 - seatIndex) as 0 | 1;
  resetTimer(state, ctx.now);
  return { changed: true };
}

// ==================== Heuristic AI ====================

interface LineScoreResult {
  score: number;
  hasWin: boolean;
  liveFour: boolean;
  rushFour: number;
  liveThree: number;
}

function evaluateDirection(
  board: number[][],
  r: number,
  c: number,
  dr: number,
  dc: number,
  stone: number
): {
  score: number;
  isWin: boolean;
  isLiveFour: boolean;
  isRushFour: boolean;
  isLiveThree: boolean;
} {
  // Count immediate consecutive stones on both sides
  let posCount = 0;
  let nr = r + dr;
  let nc = c + dc;
  while (inBounds(nr, nc) && board[nr][nc] === stone) {
    posCount++;
    nr += dr;
    nc += dc;
  }
  const posOpen = inBounds(nr, nc) && board[nr][nc] === 0;
  let posJump = 0;
  let posJumpOpen = false;
  if (posOpen) {
    let jr = nr + dr;
    let jc = nc + dc;
    while (inBounds(jr, jc) && board[jr][jc] === stone) {
      posJump++;
      jr += dr;
      jc += dc;
    }
    posJumpOpen = inBounds(jr, jc) && board[jr][jc] === 0;
  }

  let negCount = 0;
  nr = r - dr;
  nc = c - dc;
  while (inBounds(nr, nc) && board[nr][nc] === stone) {
    negCount++;
    nr -= dr;
    nc -= dc;
  }
  const negOpen = inBounds(nr, nc) && board[nr][nc] === 0;
  let negJump = 0;
  let negJumpOpen = false;
  if (negOpen) {
    let jr = nr - dr;
    let jc = nc - dc;
    while (inBounds(jr, jc) && board[jr][jc] === stone) {
      negJump++;
      jr -= dr;
      jc -= dc;
    }
    negJumpOpen = inBounds(jr, jc) && board[jr][jc] === 0;
  }

  const total = 1 + posCount + negCount;
  const openEnds = (posOpen ? 1 : 0) + (negOpen ? 1 : 0);

  if (total >= 5) {
    return { score: 1_000_000, isWin: true, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }
  if (total === 4) {
    if (openEnds === 2) {
      return { score: 120_000, isWin: false, isLiveFour: true, isRushFour: false, isLiveThree: false };
    }
    if (openEnds === 1) {
      return { score: 18_000, isWin: false, isLiveFour: false, isRushFour: true, isLiveThree: false };
    }
    return { score: 20, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }

  // Check broken four (e.g., XXX_X or XX_XX)
  if ((posOpen && total + posJump >= 4) || (negOpen && total + negJump >= 4)) {
    return { score: 16_000, isWin: false, isLiveFour: false, isRushFour: true, isLiveThree: false };
  }

  if (total === 3) {
    if (openEnds === 2) {
      return { score: 11_000, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: true };
    }
    if (openEnds === 1) {
      return { score: 1_200, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
    }
    return { score: 10, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }

  // Check jump live-3 (e.g., _XX_X_ or _X_XX_)
  const posJumpThree = posOpen && total + posJump === 3 && negOpen && posJumpOpen;
  const negJumpThree = negOpen && total + negJump === 3 && posOpen && negJumpOpen;
  if (posJumpThree || negJumpThree) {
    return { score: 8_500, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: true };
  }

  if (total === 2) {
    if (openEnds === 2) {
      return { score: 750, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
    }
    if (openEnds === 1) {
      return { score: 120, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
    }
    return { score: 5, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }

  // Jump live-2 (e.g., _X_X_)
  if ((posOpen && posJump >= 1 && negOpen && posJumpOpen) || (negOpen && negJump >= 1 && posOpen && negJumpOpen)) {
    return { score: 420, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }

  if (openEnds === 2) {
    return { score: 35, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }
  if (openEnds === 1) {
    return { score: 10, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
  }
  return { score: 0, isWin: false, isLiveFour: false, isRushFour: false, isLiveThree: false };
}

function evaluatePoint(board: number[][], r: number, c: number, stone: number): LineScoreResult {
  let score = 0;
  let hasWin = false;
  let liveFour = false;
  let rushFour = 0;
  let liveThree = 0;

  for (const [dr, dc] of DIRS) {
    const res = evaluateDirection(board, r, c, dr, dc, stone);
    score += res.score;
    if (res.isWin) hasWin = true;
    if (res.isLiveFour) liveFour = true;
    if (res.isRushFour) rushFour++;
    if (res.isLiveThree) liveThree++;
  }

  // Combo threat bonuses
  if (rushFour >= 2 || (rushFour >= 1 && liveThree >= 1)) {
    score += 90_000;
  } else if (liveThree >= 2) {
    score += 55_000;
  }

  return { score, hasWin, liveFour, rushFour, liveThree };
}

function chooseBotMove(state: GomokuState, botSeat: 0 | 1): { r: number; c: number } | null {
  const { board, moves } = state;
  if (moves.length === 0) {
    return { r: 7, c: 7 };
  }

  if (moves.length === 1) {
    const first = moves[0];
    const offsets: ReadonlyArray<readonly [number, number]> = [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    const candidates = offsets
      .map(([dr, dc]) => ({ r: first.r + dr, c: first.c + dc }))
      .filter((p) => inBounds(p.r, p.c) && board[p.r][p.c] === 0)
      .sort(
        (a, b) =>
          Math.abs(a.r - 7) + Math.abs(a.c - 7) - (Math.abs(b.r - 7) + Math.abs(b.c - 7))
      );
    if (candidates.length > 0) {
      const top = candidates.slice(0, Math.min(3, candidates.length));
      return top[Math.floor(Math.random() * top.length)];
    }
  }

  const myStone = botSeat === 0 ? 1 : 2;
  const oppStone = botSeat === 0 ? 2 : 1;

  // Gather candidate empty cells within Chebyshev distance 2 of any existing stone
  const candidateMask = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  const candidates: Array<{ r: number; c: number }> = [];

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === 0) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc) || board[nr][nc] !== 0) continue;
          const idx = nr * BOARD_SIZE + nc;
          if (!candidateMask[idx]) {
            candidateMask[idx] = 1;
            candidates.push({ r: nr, c: nc });
          }
        }
      }
    }
  }

  if (candidates.length === 0) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c] === 0) return { r, c };
      }
    }
    return null;
  }

  let bestMove = candidates[0];
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const atk = evaluatePoint(board, cand.r, cand.c, myStone);
    if (atk.hasWin) {
      return cand;
    }
    const def = evaluatePoint(board, cand.r, cand.c, oppStone);

    let totalScore: number;
    if (def.hasWin) {
      // Must block opponent's immediate 5-in-a-row
      totalScore = 950_000 + atk.score * 0.1;
    } else if (atk.liveFour) {
      totalScore = 400_000 + def.score * 0.2;
    } else if (def.liveFour) {
      totalScore = 250_000 + atk.score * 0.4;
    } else {
      const centerBonus = (14 - Math.abs(cand.r - 7) - Math.abs(cand.c - 7)) * 4;
      totalScore = atk.score * 1.12 + def.score * 1.05 + centerBonus + Math.random() * 6;
    }

    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestMove = cand;
    }
  }

  return bestMove;
}

export const gomokuPlugin: ServerGamePlugin<GomokuState> = {
  id: 'gomoku',
  tickMs: 500,
  botIntervalMs: 600,

  createInitialState(ctx: GameContext): GomokuState {
    const seats = getOrderedSeats(ctx);
    const rawSec = Number(ctx.options.turnSeconds ?? 45);
    const turnSeconds = Number.isFinite(rawSec) && rawSec >= 0 ? Math.floor(rawSec) : 45;

    const board = Array.from({ length: BOARD_SIZE }, () => Array<number>(BOARD_SIZE).fill(0));
    const state: GomokuState = {
      board,
      seats,
      turnIndex: 0,
      turnSeconds,
      turnDeadline: turnSeconds > 0 ? ctx.now + turnSeconds * 1000 : null,
      lastBroadcastSec: turnSeconds > 0 ? turnSeconds : null,
      moves: [],
      lastMove: null,
      winLine: null,
      winner: null,
      winReason: null,
      pendingUndo: null,
    };
    return state;
  },

  onAction(state, playerId, action, ctx): ActionOutcome {
    if (state.winner !== null) {
      return { error: '对局已结束' };
    }

    const seatIdx = state.seats.indexOf(playerId);
    if (seatIdx !== 0 && seatIdx !== 1) {
      return { error: '你不是当前对局玩家' };
    }
    const seat: 0 | 1 = seatIdx;
    const type = typeof action.type === 'string' ? action.type : '';

    if (type === 'resign') {
      const winnerSeat = (1 - seat) as 0 | 1;
      const winnerId = state.seats[winnerSeat];
      state.winner = winnerSeat;
      state.winReason = 'resign';
      state.pendingUndo = null;
      state.turnDeadline = null;
      state.lastBroadcastSec = null;
      return {
        changed: true,
        finished: {
          winnerIds: [winnerId],
          summary: `${getSeatName(ctx, playerId)} 主动认输，${getSeatName(ctx, winnerId)} 获胜！`,
        },
      };
    }

    if (type === 'undo_request') {
      if (state.pendingUndo) {
        return { error: '已有待处理的悔棋申请' };
      }
      const stepsToUndo = canPlayerUndo(state, seat);
      if (stepsToUndo === 0) {
        return { error: '你尚未落子，暂时无法悔棋' };
      }
      state.pendingUndo = {
        requesterId: playerId,
        requesterSeat: seat,
        targetSeat: (1 - seat) as 0 | 1,
        stepsToUndo,
      };
      return { changed: true };
    }

    if (type === 'undo_respond') {
      if (!state.pendingUndo) {
        return { error: '当前没有悔棋申请' };
      }
      const accept = Boolean(action.accept);
      // Requester can cancel their own pending request with accept=false
      if (seat === state.pendingUndo.requesterSeat) {
        if (!accept) {
          state.pendingUndo = null;
          return { changed: true };
        }
        return { error: '请等待对方同意悔棋' };
      }
      if (seat !== state.pendingUndo.targetSeat) {
        return { error: '无权处理该悔棋申请' };
      }

      if (!accept) {
        state.pendingUndo = null;
        return { changed: true };
      }

      const { stepsToUndo, requesterSeat } = state.pendingUndo;
      const actualSteps = Math.min(stepsToUndo, state.moves.length);
      for (let i = 0; i < actualSteps; i++) {
        const popped = state.moves.pop();
        if (popped) {
          state.board[popped.r][popped.c] = 0;
        }
      }
      const prev = state.moves[state.moves.length - 1];
      state.lastMove = prev ? { r: prev.r, c: prev.c } : null;
      state.turnIndex = requesterSeat;
      state.pendingUndo = null;
      resetTimer(state, ctx.now);
      return { changed: true };
    }

    if (type === 'place') {
      if (state.pendingUndo) {
        return { error: '请先处理当前的悔棋请求' };
      }
      if (state.turnIndex !== seat) {
        return { error: '还没轮到你落子' };
      }
      const r = Number(action.r);
      const c = Number(action.c);
      if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, c)) {
        return { error: '落子坐标无效' };
      }
      if (state.board[r][c] !== 0) {
        return { error: '该位置已有棋子' };
      }
      return placeStone(state, seat, playerId, r, c, ctx);
    }

    return { error: '未知操作指令' };
  },

  onTick(state, dtMs, ctx): ActionOutcome | void {
    if (state.winner !== null || state.turnSeconds <= 0 || state.turnDeadline === null) {
      return;
    }

    // Pause turn countdown while an undo request awaits response
    if (state.pendingUndo) {
      state.turnDeadline += dtMs;
      return;
    }

    const remainingMs = state.turnDeadline - ctx.now;
    if (remainingMs <= 0) {
      const loserSeat = state.turnIndex;
      const winnerSeat = (1 - loserSeat) as 0 | 1;
      const loserId = state.seats[loserSeat];
      const winnerId = state.seats[winnerSeat];
      state.winner = winnerSeat;
      state.winReason = 'timeout';
      state.turnDeadline = null;
      state.lastBroadcastSec = 0;
      return {
        changed: true,
        finished: {
          winnerIds: [winnerId],
          summary: `${getSeatName(ctx, loserId)} 思考超时判负，${getSeatName(ctx, winnerId)} 获胜！`,
        },
      };
    }

    const sec = Math.ceil(remainingMs / 1000);
    if (sec !== state.lastBroadcastSec) {
      state.lastBroadcastSec = sec;
      return { changed: true };
    }
  },

  onBotTick(state, botId, ctx): ActionOutcome | void {
    if (state.winner !== null) return;
    const seatIdx = state.seats.indexOf(botId);
    if (seatIdx !== 0 && seatIdx !== 1) return;
    const botSeat: 0 | 1 = seatIdx;

    // Bot graciously accepts pending undo requests directed at it
    if (state.pendingUndo && state.pendingUndo.targetSeat === botSeat) {
      return gomokuPlugin.onAction(state, botId, { type: 'undo_respond', accept: true }, ctx);
    }

    if (state.pendingUndo || state.turnIndex !== botSeat) return;

    const move = chooseBotMove(state, botSeat);
    if (!move) return;

    return placeStone(state, botSeat, botId, move.r, move.c, ctx);
  },

  getStateForPlayer(state, playerId, ctx): GomokuViewState {
    const seatIdx = playerId ? state.seats.indexOf(playerId) : -1;
    const canUndo =
      (seatIdx === 0 || seatIdx === 1) &&
      state.winner === null &&
      !state.pendingUndo &&
      canPlayerUndo(state, seatIdx) > 0;

    const remainingMs =
      state.turnDeadline !== null && state.winner === null
        ? Math.max(0, state.turnDeadline - ctx.now)
        : null;

    return {
      board: state.board,
      seats: state.seats,
      turnIndex: state.turnIndex,
      turnSeconds: state.turnSeconds,
      remainingMs,
      moveCount: state.moves.length,
      lastMove: state.lastMove,
      winLine: state.winLine,
      winner: state.winner,
      winReason: state.winReason,
      pendingUndo: state.pendingUndo,
      canUndo,
    };
  },
};
