import crypto from 'node:crypto';
import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type FlipColor = 'red' | 'black';

export interface FlipPiece {
  id: string;
  color: FlipColor;
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
  faceUp: boolean;
}

export interface FlipPieceSummary {
  id: string;
  color: FlipColor;
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
}

export type FlipLastAction =
  | { type: 'flip'; r: number; c: number; piece: FlipPieceSummary; seat: 0 | 1 }
  | {
      type: 'move';
      fr: number;
      fc: number;
      tr: number;
      tc: number;
      piece: FlipPieceSummary;
      captured?: FlipPieceSummary;
      seat: 0 | 1;
    };

export interface FlipChessState {
  board: Array<Array<FlipPiece | null>>; // 4 rows x 8 cols
  seats: [string, string];
  seatColors: [FlipColor | null, FlipColor | null];
  turnIndex: 0 | 1;
  moveCount: number;
  captured: { red: FlipPieceSummary[]; black: FlipPieceSummary[] };
  lastAction: FlipLastAction | null;
  winner: 0 | 1 | null;
  winReason: 'eliminated' | 'no_moves' | 'resign' | null;
}

export type FlipViewCell =
  | null
  | { id: string; faceUp: false }
  | { id: string; faceUp: true; color: FlipColor; rank: 1 | 2 | 3 | 4 | 5 | 6 | 7; label: string };

export interface FlipChessViewState {
  board: FlipViewCell[][];
  seats: [string, string];
  seatColors: [FlipColor | null, FlipColor | null];
  turnIndex: 0 | 1;
  moveCount: number;
  captured: { red: FlipPieceSummary[]; black: FlipPieceSummary[] };
  remaining: { red: number; black: number };
  faceDownCount: number;
  lastAction: FlipLastAction | null;
  winner: 0 | 1 | null;
  winReason: 'eliminated' | 'no_moves' | 'resign' | null;
}

const ROWS = 4;
const COLS = 8;

const ORTHO_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const PIECE_SPEC: ReadonlyArray<{
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  count: number;
  redLabel: string;
  blackLabel: string;
}> = [
  { rank: 7, count: 1, redLabel: '帅', blackLabel: '将' },
  { rank: 6, count: 2, redLabel: '仕', blackLabel: '士' },
  { rank: 5, count: 2, redLabel: '相', blackLabel: '象' },
  { rank: 4, count: 2, redLabel: '车', blackLabel: '车' },
  { rank: 3, count: 2, redLabel: '马', blackLabel: '马' },
  { rank: 2, count: 2, redLabel: '炮', blackLabel: '炮' },
  { rank: 1, count: 5, redLabel: '兵', blackLabel: '卒' },
];

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

function oppositeColor(c: FlipColor): FlipColor {
  return c === 'red' ? 'black' : 'red';
}

function getOrderedSeats(ctx: GameContext): [string, string] {
  const sorted = [...ctx.players].sort((a, b) => a.seatIndex - b.seatIndex);
  return [sorted[0]?.playerId ?? '', sorted[1]?.playerId ?? ''];
}

function getSeatName(ctx: GameContext, playerId: string): string {
  return ctx.players.find((p) => p.playerId === playerId)?.nickname ?? '玩家';
}

function toSummary(p: FlipPiece): FlipPieceSummary {
  return { id: p.id, color: p.color, rank: p.rank, label: p.label };
}

function createShuffledBoard(): Array<Array<FlipPiece | null>> {
  const deck: FlipPiece[] = [];
  let seq = 0;
  for (const spec of PIECE_SPEC) {
    for (let i = 0; i < spec.count; i++) {
      deck.push({
        id: `r_${spec.rank}_${seq++}`,
        color: 'red',
        rank: spec.rank,
        label: spec.redLabel,
        faceUp: false,
      });
      deck.push({
        id: `b_${spec.rank}_${seq++}`,
        color: 'black',
        rank: spec.rank,
        label: spec.blackLabel,
        faceUp: false,
      });
    }
  }

  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }

  const board: Array<Array<FlipPiece | null>> = [];
  let idx = 0;
  for (let r = 0; r < ROWS; r++) {
    const row: Array<FlipPiece | null> = [];
    for (let c = 0; c < COLS; c++) {
      row.push(deck[idx++]);
    }
    board.push(row);
  }
  return board;
}

function canRegularCapture(attackerRank: number, defenderRank: number): boolean {
  if (attackerRank === 1 && defenderRank === 7) return true;
  if (attackerRank === 7 && defenderRank === 1) return false;
  return attackerRank >= defenderRank;
}

function isLegalMove(
  board: Array<Array<FlipPiece | null>>,
  fr: number,
  fc: number,
  tr: number,
  tc: number,
  moverColor: FlipColor
): boolean {
  if (!inBounds(fr, fc) || !inBounds(tr, tc)) return false;
  if (fr === tr && fc === tc) return false;

  const src = board[fr][fc];
  if (!src || !src.faceUp || src.color !== moverColor) return false;

  const dst = board[tr][tc];
  const dist = Math.abs(fr - tr) + Math.abs(fc - tc);

  // Cannon (rank 2)
  if (src.rank === 2) {
    if (dst === null) {
      return dist === 1;
    }
    if (!dst.faceUp || dst.color === moverColor) return false;
    if (fr !== tr && fc !== tc) return false;
    if (dist < 2) return false;

    const dr = Math.sign(tr - fr);
    const dc = Math.sign(tc - fc);
    let r = fr + dr;
    let c = fc + dc;
    let screens = 0;
    while (r !== tr || c !== tc) {
      if (board[r][c] !== null) screens++;
      r += dr;
      c += dc;
    }
    return screens === 1;
  }

  // All non-cannon pieces: 1 step orthogonal
  if (dist !== 1) return false;
  if (dst === null) return true;
  if (!dst.faceUp || dst.color === moverColor) return false;
  return canRegularCapture(src.rank, dst.rank);
}

interface CandidateMove {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  captured: FlipPiece | null;
}

function getLegalMovesForPiece(
  board: Array<Array<FlipPiece | null>>,
  r: number,
  c: number
): CandidateMove[] {
  const src = board[r][c];
  if (!src || !src.faceUp) return [];
  const moves: CandidateMove[] = [];

  if (src.rank === 2) {
    // 1-step orthogonal to empty cell
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && board[nr][nc] === null) {
        moves.push({ fr: r, fc: c, tr: nr, tc: nc, captured: null });
      }
    }
    // Cannon jump capture over exactly 1 screen along row/col
    for (const [dr, dc] of ORTHO_DIRS) {
      let nr = r + dr;
      let nc = c + dc;
      let screenFound = false;
      while (inBounds(nr, nc)) {
        const cell = board[nr][nc];
        if (cell !== null) {
          if (!screenFound) {
            screenFound = true;
          } else {
            if (cell.faceUp && cell.color !== src.color) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc, captured: cell });
            }
            break;
          }
        }
        nr += dr;
        nc += dc;
      }
    }
    return moves;
  }

  for (const [dr, dc] of ORTHO_DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc)) continue;
    const dst = board[nr][nc];
    if (dst === null) {
      moves.push({ fr: r, fc: c, tr: nr, tc: nc, captured: null });
    } else if (dst.faceUp && dst.color !== src.color && canRegularCapture(src.rank, dst.rank)) {
      moves.push({ fr: r, fc: c, tr: nr, tc: nc, captured: dst });
    }
  }
  return moves;
}

function countRemainingOfColor(board: Array<Array<FlipPiece | null>>, color: FlipColor): number {
  let count = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (board[r][c]?.color === color) count++;
    }
  }
  return count;
}

function hasAnyLegalAction(board: Array<Array<FlipPiece | null>>, color: FlipColor | null): boolean {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      if (!cell.faceUp) return true; // flipping any face-down piece is always legal
      if (color && cell.color === color && getLegalMovesForPiece(board, r, c).length > 0) {
        return true;
      }
    }
  }
  return false;
}

function finalizeTurnOrWin(
  state: FlipChessState,
  moverSeat: 0 | 1,
  moverId: string,
  ctx: GameContext
): ActionOutcome {
  const nextSeat = (1 - moverSeat) as 0 | 1;
  const nextColor = state.seatColors[nextSeat];
  const nextId = state.seats[nextSeat];

  if (nextColor) {
    const remainingOpp = countRemainingOfColor(state.board, nextColor);
    if (remainingOpp === 0) {
      state.winner = moverSeat;
      state.winReason = 'eliminated';
      return {
        changed: true,
        finished: {
          winnerIds: [moverId],
          summary: `${getSeatName(ctx, moverId)} 吃光对手全部棋子，获得胜利！`,
        },
      };
    }

    if (!hasAnyLegalAction(state.board, nextColor)) {
      state.winner = moverSeat;
      state.winReason = 'no_moves';
      return {
        changed: true,
        finished: {
          winnerIds: [moverId],
          summary: `${getSeatName(ctx, nextId)} 无路可走，${getSeatName(ctx, moverId)} 获胜！`,
        },
      };
    }
  }

  state.turnIndex = nextSeat;
  return { changed: true };
}

// ==================== Bot AI ====================

function pieceValue(rank: number, enemyGeneralAlive: boolean): number {
  switch (rank) {
    case 7:
      return 100;
    case 6:
      return 60;
    case 5:
      return 42;
    case 4:
      return 52;
    case 3:
      return 36;
    case 2:
      return 68;
    case 1:
      return enemyGeneralAlive ? 32 : 18;
    default:
      return 20;
  }
}

function isThreatenedAt(
  board: Array<Array<FlipPiece | null>>,
  r: number,
  c: number,
  myColor: FlipColor,
  myRank: number
): boolean {
  const oppColor = oppositeColor(myColor);
  // Check adjacent non-cannon enemies
  for (const [dr, dc] of ORTHO_DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc)) continue;
    const p = board[nr][nc];
    if (p && p.faceUp && p.color === oppColor && p.rank !== 2) {
      if (canRegularCapture(p.rank, myRank)) return true;
    }
  }
  // Check enemy face-up Cannons along row/col with 1 screen
  for (const [dr, dc] of ORTHO_DIRS) {
    let nr = r + dr;
    let nc = c + dc;
    let screens = 0;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p !== null) {
        if (screens === 0) {
          screens = 1;
        } else {
          if (p.faceUp && p.color === oppColor && p.rank === 2) return true;
          break;
        }
      }
      nr += dr;
      nc += dc;
    }
  }
  return false;
}

type BotDecision =
  | { type: 'flip'; r: number; c: number; score: number }
  | { type: 'move'; fr: number; fc: number; tr: number; tc: number; score: number };

function chooseBotAction(state: FlipChessState, botSeat: 0 | 1): BotDecision | null {
  const { board } = state;
  const botColor = state.seatColors[botSeat];

  const faceDownCells: Array<{ r: number; c: number }> = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (board[r][c] && !board[r][c]!.faceUp) {
        faceDownCells.push({ r, c });
      }
    }
  }

  // First flip of the match
  if (!botColor) {
    if (faceDownCells.length === 0) return null;
    const pick = faceDownCells[Math.floor(Math.random() * faceDownCells.length)];
    return { type: 'flip', r: pick.r, c: pick.c, score: 100 };
  }

  const oppColor = oppositeColor(botColor);
  const enemyGeneralAlive = !state.captured[oppColor].some((p) => p.rank === 7);
  const myGeneralAlive = !state.captured[botColor].some((p) => p.rank === 7);

  const decisions: BotDecision[] = [];

  // 1. Evaluate all face-down flips
  for (const cell of faceDownCells) {
    let score = 36 + Math.random() * 8;
    // Slightly prefer tiles not sitting directly next to a strong enemy piece
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = cell.r + dr;
      const nc = cell.c + dc;
      if (!inBounds(nr, nc)) continue;
      const nb = board[nr][nc];
      if (nb && nb.faceUp) {
        if (nb.color === oppColor && nb.rank >= 4) score -= 7;
        if (nb.color === botColor && nb.rank >= 4) score += 3;
      }
    }
    decisions.push({ type: 'flip', r: cell.r, c: cell.c, score });
  }

  // 2. Evaluate all legal moves & captures for bot's face-up pieces
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const piece = board[r][c];
      if (!piece || !piece.faceUp || piece.color !== botColor) continue;

      const myVal = pieceValue(piece.rank, enemyGeneralAlive);
      const currentlyThreatened = isThreatenedAt(board, r, c, botColor, piece.rank);
      const moves = getLegalMovesForPiece(board, r, c);

      for (const m of moves) {
        // Temporarily simulate move
        const savedDst = board[m.tr][m.tc];
        board[m.tr][m.tc] = piece;
        board[r][c] = null;

        const threatenedAfter = isThreatenedAt(board, m.tr, m.tc, botColor, piece.rank);

        let score = 0;
        if (m.captured) {
          const capVal = pieceValue(m.captured.rank, myGeneralAlive);
          score = 65 + capVal * 2.4;
          if (currentlyThreatened) score += myVal * 0.9;
          if (threatenedAfter) score -= myVal * 1.5;
        } else {
          // Non-capture move: valuable for escaping danger or chasing prey
          if (currentlyThreatened && !threatenedAfter) {
            score = 48 + myVal * 1.65;
          } else if (threatenedAfter) {
            score = -80 - myVal * 2;
          } else {
            score = 8;
            // Bonus if moving adjacent to an enemy we can capture (or closer to enemy when few flips left)
            let preyBonus = 0;
            if (piece.rank !== 2) {
              for (const [dr, dc] of ORTHO_DIRS) {
                const nr = m.tr + dr;
                const nc = m.tc + dc;
                if (!inBounds(nr, nc)) continue;
                const nb = board[nr][nc];
                if (nb && nb.faceUp && nb.color === oppColor && canRegularCapture(piece.rank, nb.rank)) {
                  preyBonus = Math.max(preyBonus, pieceValue(nb.rank, myGeneralAlive) * 0.55);
                }
              }
            }
            // Endgame pursuit: when no face-down tiles remain, approach capturable enemies
            if (faceDownCells.length === 0) {
              let bestDist = 99;
              for (let er = 0; er < ROWS; er++) {
                for (let ec = 0; ec < COLS; ec++) {
                  const ep = board[er][ec];
                  if (ep && ep.faceUp && ep.color === oppColor) {
                    const canEat = piece.rank === 2 || canRegularCapture(piece.rank, ep.rank);
                    if (canEat) {
                      const d = Math.abs(er - m.tr) + Math.abs(ec - m.tc);
                      if (d < bestDist) bestDist = d;
                    }
                  }
                }
              }
              if (bestDist < 99) {
                score += Math.max(0, 22 - bestDist * 3);
              }
            }
            score += preyBonus;
          }

          // Discourage immediate backtracking
          if (
            state.lastAction?.type === 'move' &&
            state.lastAction.seat === botSeat &&
            state.lastAction.fr === m.tr &&
            state.lastAction.fc === m.tc &&
            state.lastAction.tr === r &&
            state.lastAction.tc === c
          ) {
            score -= 25;
          }
        }

        // Restore board
        board[r][c] = piece;
        board[m.tr][m.tc] = savedDst;

        decisions.push({
          type: 'move',
          fr: r,
          fc: c,
          tr: m.tr,
          tc: m.tc,
          score: score + Math.random() * 5,
        });
      }
    }
  }

  if (decisions.length === 0) return null;
  decisions.sort((a, b) => b.score - a.score);
  return decisions[0];
}

export const flipChessPlugin: ServerGamePlugin<FlipChessState> = {
  id: 'flip-chess',
  botIntervalMs: 700,

  createInitialState(ctx: GameContext): FlipChessState {
    return {
      board: createShuffledBoard(),
      seats: getOrderedSeats(ctx),
      seatColors: [null, null],
      turnIndex: 0,
      moveCount: 0,
      captured: { red: [], black: [] },
      lastAction: null,
      winner: null,
      winReason: null,
    };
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
      return {
        changed: true,
        finished: {
          winnerIds: [winnerId],
          summary: `${getSeatName(ctx, playerId)} 认输，${getSeatName(ctx, winnerId)} 获胜！`,
        },
      };
    }

    if (state.turnIndex !== seat) {
      return { error: '还没轮到你行动' };
    }

    if (type === 'flip') {
      const r = Number(action.r);
      const c = Number(action.c);
      if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, c)) {
        return { error: '棋格坐标无效' };
      }
      const cell = state.board[r][c];
      if (!cell || cell.faceUp) {
        return { error: '该位置没有可翻开的暗子' };
      }

      cell.faceUp = true;
      if (state.seatColors[seat] === null) {
        state.seatColors[seat] = cell.color;
        state.seatColors[(1 - seat) as 0 | 1] = oppositeColor(cell.color);
      }

      state.moveCount++;
      state.lastAction = {
        type: 'flip',
        r,
        c,
        piece: toSummary(cell),
        seat,
      };
      return finalizeTurnOrWin(state, seat, playerId, ctx);
    }

    if (type === 'move') {
      const fr = Number(action.fr);
      const fc = Number(action.fc);
      const tr = Number(action.tr);
      const tc = Number(action.tc);
      if (
        !Number.isInteger(fr) ||
        !Number.isInteger(fc) ||
        !Number.isInteger(tr) ||
        !Number.isInteger(tc)
      ) {
        return { error: '移动坐标无效' };
      }

      const myColor = state.seatColors[seat];
      if (!myColor) {
        return { error: '请先翻开第一颗棋子确定阵营' };
      }

      if (!isLegalMove(state.board, fr, fc, tr, tc, myColor)) {
        return { error: '不符合翻翻棋走子或吃子规则' };
      }

      const src = state.board[fr][fc]!;
      const dst = state.board[tr][tc];
      let capturedSummary: FlipPieceSummary | undefined;
      if (dst) {
        capturedSummary = toSummary(dst);
        state.captured[dst.color].push(capturedSummary);
      }

      state.board[tr][tc] = src;
      state.board[fr][fc] = null;
      state.moveCount++;
      state.lastAction = {
        type: 'move',
        fr,
        fc,
        tr,
        tc,
        piece: toSummary(src),
        captured: capturedSummary,
        seat,
      };

      return finalizeTurnOrWin(state, seat, playerId, ctx);
    }

    return { error: '无效操作指令' };
  },

  onBotTick(state, botId, ctx): ActionOutcome | void {
    if (state.winner !== null) return;
    const seatIdx = state.seats.indexOf(botId);
    if (seatIdx !== 0 && seatIdx !== 1) return;
    if (state.turnIndex !== seatIdx) return;

    const decision = chooseBotAction(state, seatIdx);
    if (!decision) return;

    if (decision.type === 'flip') {
      return flipChessPlugin.onAction(state, botId, { type: 'flip', r: decision.r, c: decision.c }, ctx);
    }
    return flipChessPlugin.onAction(
      state,
      botId,
      { type: 'move', fr: decision.fr, fc: decision.fc, tr: decision.tr, tc: decision.tc },
      ctx
    );
  },

  getStateForPlayer(state): FlipChessViewState {
    let faceDownCount = 0;
    const viewBoard: FlipViewCell[][] = state.board.map((row) =>
      row.map((cell) => {
        if (!cell) return null;
        if (!cell.faceUp) {
          faceDownCount++;
          // Never expose hidden piece identity to clients
          return { id: cell.id, faceUp: false };
        }
        return {
          id: cell.id,
          faceUp: true,
          color: cell.color,
          rank: cell.rank,
          label: cell.label,
        };
      })
    );

    return {
      board: viewBoard,
      seats: state.seats,
      seatColors: state.seatColors,
      turnIndex: state.turnIndex,
      moveCount: state.moveCount,
      captured: state.captured,
      remaining: {
        red: 16 - state.captured.red.length,
        black: 16 - state.captured.black.length,
      },
      faceDownCount,
      lastAction: state.lastAction,
      winner: state.winner,
      winReason: state.winReason,
    };
  },
};
