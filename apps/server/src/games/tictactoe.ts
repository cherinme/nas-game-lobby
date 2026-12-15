import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export interface TicTacToeState {
  boardSize: 3 | 4;
  board: Array<0 | 1 | 2>; // 0 empty, 1 X (seat 0), 2 O (seat 1)
  seats: [string, string];
  turnIndex: 0 | 1;
  moveCount: number;
  lastMove: number | null;
  winLine: number[] | null;
  winner: 0 | 1 | 'draw' | null;
}

function getOrderedSeats(ctx: GameContext): [string, string] {
  const sorted = [...ctx.players].sort((a, b) => a.seatIndex - b.seatIndex);
  return [sorted[0]?.playerId ?? '', sorted[1]?.playerId ?? ''];
}

function getSeatName(ctx: GameContext, playerId: string): string {
  return ctx.players.find((p) => p.playerId === playerId)?.nickname ?? '玩家';
}

function buildWinLines(size: 3 | 4): number[][] {
  const lines: number[][] = [];
  // Rows
  for (let r = 0; r < size; r++) {
    const row: number[] = [];
    for (let c = 0; c < size; c++) row.push(r * size + c);
    lines.push(row);
  }
  // Cols
  for (let c = 0; c < size; c++) {
    const col: number[] = [];
    for (let r = 0; r < size; r++) col.push(r * size + c);
    lines.push(col);
  }
  // Main diagonal
  const d1: number[] = [];
  const d2: number[] = [];
  for (let i = 0; i < size; i++) {
    d1.push(i * size + i);
    d2.push(i * size + (size - 1 - i));
  }
  lines.push(d1, d2);
  return lines;
}

const WIN_LINES_3 = buildWinLines(3);
const WIN_LINES_4 = buildWinLines(4);

function getWinLines(size: 3 | 4): number[][] {
  return size === 4 ? WIN_LINES_4 : WIN_LINES_3;
}

function detectWinner(board: Array<0 | 1 | 2>, size: 3 | 4): { mark: 1 | 2; line: number[] } | null {
  const lines = getWinLines(size);
  for (const line of lines) {
    const first = board[line[0]];
    if (first === 0) continue;
    let allSame = true;
    for (let i = 1; i < line.length; i++) {
      if (board[line[i]] !== first) {
        allSame = false;
        break;
      }
    }
    if (allSame) {
      return { mark: first, line };
    }
  }
  return null;
}

// ==================== 3x3 Exact Minimax AI ====================

function minimax3(
  board: Array<0 | 1 | 2>,
  isMaximizing: boolean,
  botMark: 1 | 2,
  oppMark: 1 | 2,
  depth: number,
  alpha: number,
  beta: number
): number {
  const win = detectWinner(board, 3);
  if (win) {
    return win.mark === botMark ? 10 - depth : depth - 10;
  }
  if (!board.includes(0)) {
    return 0;
  }

  if (isMaximizing) {
    let best = -100;
    for (let i = 0; i < 9; i++) {
      if (board[i] !== 0) continue;
      board[i] = botMark;
      const val = minimax3(board, false, botMark, oppMark, depth + 1, alpha, beta);
      board[i] = 0;
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = 100;
    for (let i = 0; i < 9; i++) {
      if (board[i] !== 0) continue;
      board[i] = oppMark;
      const val = minimax3(board, true, botMark, oppMark, depth + 1, alpha, beta);
      board[i] = 0;
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha) break;
    }
    return best;
  }
}

function chooseBotMove3(board: Array<0 | 1 | 2>, botMark: 1 | 2): number {
  const emptyCount = board.filter((c) => c === 0).length;
  // Opening book fast path: center or corners are optimal on empty 3x3
  if (emptyCount === 9) {
    const openings = [4, 0, 2, 6, 8];
    return openings[Math.floor(Math.random() * openings.length)];
  }

  const oppMark: 1 | 2 = botMark === 1 ? 2 : 1;
  const copy = [...board];
  let bestScore = -100;
  let bestMoves: number[] = [];

  for (let i = 0; i < 9; i++) {
    if (copy[i] !== 0) continue;
    copy[i] = botMark;
    const score = minimax3(copy, false, botMark, oppMark, 0, -100, 100);
    copy[i] = 0;
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [i];
    } else if (score === bestScore) {
      bestMoves.push(i);
    }
  }

  return bestMoves[Math.floor(Math.random() * bestMoves.length)] ?? copy.indexOf(0);
}

// ==================== 4x4 Tactical Heuristic AI ====================

function evaluateBoard4(board: Array<0 | 1 | 2>, botMark: 1 | 2, oppMark: 1 | 2): number {
  let score = 0;
  let botThreats = 0;
  let oppThreats = 0;

  for (const line of WIN_LINES_4) {
    let botCount = 0;
    let oppCount = 0;
    for (const idx of line) {
      if (board[idx] === botMark) botCount++;
      else if (board[idx] === oppMark) oppCount++;
    }
    if (botCount > 0 && oppCount > 0) continue; // blocked line
    if (botCount === 4) return 100_000;
    if (oppCount === 4) return -100_000;
    if (botCount === 3) {
      score += 1_200;
      botThreats++;
    } else if (botCount === 2) {
      score += 110;
    } else if (botCount === 1) {
      score += 12;
    } else if (oppCount === 3) {
      score -= 1_400;
      oppThreats++;
    } else if (oppCount === 2) {
      score -= 100;
    } else if (oppCount === 1) {
      score -= 10;
    }
  }

  if (botThreats >= 2) score += 2_500;
  if (oppThreats >= 2) score -= 3_000;
  return score;
}

const CENTER_4 = new Set([5, 6, 9, 10]);
const CORNER_4 = new Set([0, 3, 12, 15]);

function chooseBotMove4(board: Array<0 | 1 | 2>, botMark: 1 | 2): number {
  const oppMark: 1 | 2 = botMark === 1 ? 2 : 1;
  const empty: number[] = [];
  for (let i = 0; i < 16; i++) {
    if (board[i] === 0) empty.push(i);
  }
  if (empty.length === 0) return -1;

  const copy = [...board];

  // 1. Immediate win
  for (const idx of empty) {
    copy[idx] = botMark;
    if (detectWinner(copy, 4)) {
      return idx;
    }
    copy[idx] = 0;
  }

  // 2. Immediate block against opponent 3-in-a-row
  for (const idx of empty) {
    copy[idx] = oppMark;
    if (detectWinner(copy, 4)) {
      return idx;
    }
    copy[idx] = 0;
  }

  // 3. Heuristic evaluation with 1-ply opponent danger check
  let bestScore = -Infinity;
  let bestMoves: number[] = [];

  for (const idx of empty) {
    copy[idx] = botMark;
    let score = evaluateBoard4(copy, botMark, oppMark);

    // Check if opponent has a strong fork reply
    let worstOppReply = 0;
    for (const oppIdx of empty) {
      if (oppIdx === idx) continue;
      copy[oppIdx] = oppMark;
      const replyEval = evaluateBoard4(copy, botMark, oppMark);
      if (replyEval < worstOppReply) worstOppReply = replyEval;
      copy[oppIdx] = 0;
    }
    score += worstOppReply * 0.45;

    if (CENTER_4.has(idx)) score += 35;
    else if (CORNER_4.has(idx)) score += 20;

    copy[idx] = 0;

    if (score > bestScore + 1e-6) {
      bestScore = score;
      bestMoves = [idx];
    } else if (Math.abs(score - bestScore) <= 5) {
      bestMoves.push(idx);
    }
  }

  return bestMoves[Math.floor(Math.random() * bestMoves.length)] ?? empty[0];
}

function applyPlace(
  state: TicTacToeState,
  seatIndex: 0 | 1,
  playerId: string,
  index: number,
  ctx: GameContext
): ActionOutcome {
  const mark: 1 | 2 = seatIndex === 0 ? 1 : 2;
  state.board[index] = mark;
  state.moveCount++;
  state.lastMove = index;

  const win = detectWinner(state.board, state.boardSize);
  if (win) {
    state.winLine = win.line;
    state.winner = seatIndex;
    const name = getSeatName(ctx, playerId);
    return {
      changed: true,
      finished: {
        winnerIds: [playerId],
        summary: `${name}（${mark === 1 ? 'X' : 'O'}）率先连成 ${state.boardSize} 子获胜！`,
      },
    };
  }

  if (state.moveCount >= state.board.length) {
    state.winner = 'draw';
    return {
      changed: true,
      finished: {
        winnerIds: [],
        summary: '旗鼓相当，本局平局！',
      },
    };
  }

  state.turnIndex = (1 - seatIndex) as 0 | 1;
  return { changed: true };
}

export const tictactoePlugin: ServerGamePlugin<TicTacToeState> = {
  id: 'tictactoe',
  botIntervalMs: 500,

  createInitialState(ctx: GameContext): TicTacToeState {
    const boardSize: 3 | 4 = Number(ctx.options.boardSize) === 4 ? 4 : 3;
    return {
      boardSize,
      board: Array<0 | 1 | 2>(boardSize * boardSize).fill(0),
      seats: getOrderedSeats(ctx),
      turnIndex: 0,
      moveCount: 0,
      lastMove: null,
      winLine: null,
      winner: null,
    };
  },

  onAction(state, playerId, action, ctx): ActionOutcome {
    if (state.winner !== null) {
      return { error: '本局已结束' };
    }
    const seatIdx = state.seats.indexOf(playerId);
    if (seatIdx !== 0 && seatIdx !== 1) {
      return { error: '你不是当前对局玩家' };
    }
    if (state.turnIndex !== seatIdx) {
      return { error: '还没轮到你落子' };
    }

    const type = typeof action.type === 'string' ? action.type : '';
    if (type !== 'place') {
      return { error: '无效操作类型' };
    }

    const index = Number(action.index);
    if (!Number.isInteger(index) || index < 0 || index >= state.board.length) {
      return { error: '落子位置越界' };
    }
    if (state.board[index] !== 0) {
      return { error: '该格子已被占用' };
    }

    return applyPlace(state, seatIdx, playerId, index, ctx);
  },

  onBotTick(state, botId, ctx): ActionOutcome | void {
    if (state.winner !== null) return;
    const seatIdx = state.seats.indexOf(botId);
    if (seatIdx !== 0 && seatIdx !== 1) return;
    if (state.turnIndex !== seatIdx) return;

    const botMark: 1 | 2 = seatIdx === 0 ? 1 : 2;
    const index =
      state.boardSize === 3
        ? chooseBotMove3(state.board, botMark)
        : chooseBotMove4(state.board, botMark);

    if (index < 0 || index >= state.board.length || state.board[index] !== 0) return;

    return applyPlace(state, seatIdx, botId, index, ctx);
  },

  getStateForPlayer(state): TicTacToeState {
    return state;
  },
};
