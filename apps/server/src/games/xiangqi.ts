import type { ActionOutcome, GameContext, ServerGamePlugin } from './types.js';

export type XqColor = 'red' | 'black';
export type XqPieceType = 'K' | 'A' | 'E' | 'H' | 'R' | 'C' | 'P';

export interface XqPiece {
  id: string;
  color: XqColor;
  type: XqPieceType;
  label: string;
}

export interface XqMoveRecord {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  moved: XqPiece;
  captured: XqPiece | null;
  moverSeat: 0 | 1;
}

export interface XqPendingUndo {
  requesterId: string;
  requesterSeat: 0 | 1;
  targetSeat: 0 | 1;
  stepsToUndo: number;
}

export interface XiangqiState {
  board: Array<Array<XqPiece | null>>; // 10 rows x 9 cols (row 0..4 black, row 5..9 red)
  seats: [string, string]; // seat 0 = red, seat 1 = black
  turnIndex: 0 | 1;
  history: XqMoveRecord[];
  captured: { red: XqPiece[]; black: XqPiece[] };
  lastMove: { fr: number; fc: number; tr: number; tc: number } | null;
  inCheck: XqColor | null;
  winner: 0 | 1 | null;
  winReason: 'checkmate' | 'stalemate' | 'resign' | null;
  pendingUndo: XqPendingUndo | null;
}

export interface XiangqiViewState {
  board: Array<Array<XqPiece | null>>;
  seats: [string, string];
  turnIndex: 0 | 1;
  moveCount: number;
  captured: { red: XqPiece[]; black: XqPiece[] };
  lastMove: { fr: number; fc: number; tr: number; tc: number } | null;
  inCheck: XqColor | null;
  winner: 0 | 1 | null;
  winReason: 'checkmate' | 'stalemate' | 'resign' | null;
  pendingUndo: XqPendingUndo | null;
  canUndo: boolean;
  legalMoves: Record<string, Array<[number, number]>>;
}

const ROWS = 10;
const COLS = 9;

const ORTHO_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const DIAG_1: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

const HORSE_STEPS: ReadonlyArray<{ dr: number; dc: number; lr: number; lc: number }> = [
  { dr: -2, dc: -1, lr: -1, lc: 0 },
  { dr: -2, dc: 1, lr: -1, lc: 0 },
  { dr: 2, dc: -1, lr: 1, lc: 0 },
  { dr: 2, dc: 1, lr: 1, lc: 0 },
  { dr: -1, dc: -2, lr: 0, lc: -1 },
  { dr: 1, dc: -2, lr: 0, lc: -1 },
  { dr: -1, dc: 2, lr: 0, lc: 1 },
  { dr: 1, dc: 2, lr: 0, lc: 1 },
];

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

function inPalace(r: number, c: number, color: XqColor): boolean {
  if (c < 3 || c > 5) return false;
  return color === 'red' ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
}

function onOwnSide(r: number, color: XqColor): boolean {
  return color === 'red' ? r >= 5 : r <= 4;
}

function seatColor(seat: 0 | 1): XqColor {
  return seat === 0 ? 'red' : 'black';
}

function oppositeColor(color: XqColor): XqColor {
  return color === 'red' ? 'black' : 'red';
}

function getOrderedSeats(ctx: GameContext): [string, string] {
  const sorted = [...ctx.players].sort((a, b) => a.seatIndex - b.seatIndex);
  return [sorted[0]?.playerId ?? '', sorted[1]?.playerId ?? ''];
}

function getSeatName(ctx: GameContext, playerId: string): string {
  return ctx.players.find((p) => p.playerId === playerId)?.nickname ?? '玩家';
}

function pieceLabel(color: XqColor, type: XqPieceType): string {
  if (color === 'red') {
    switch (type) {
      case 'K':
        return '帅';
      case 'A':
        return '仕';
      case 'E':
        return '相';
      case 'H':
        return '马';
      case 'R':
        return '车';
      case 'C':
        return '炮';
      case 'P':
        return '兵';
    }
  } else {
    switch (type) {
      case 'K':
        return '将';
      case 'A':
        return '士';
      case 'E':
        return '象';
      case 'H':
        return '马';
      case 'R':
        return '车';
      case 'C':
        return '炮';
      case 'P':
        return '卒';
    }
  }
}

function createInitialBoard(): Array<Array<XqPiece | null>> {
  const board: Array<Array<XqPiece | null>> = Array.from({ length: ROWS }, () =>
    Array<XqPiece | null>(COLS).fill(null)
  );
  let seq = 0;
  const put = (r: number, c: number, color: XqColor, type: XqPieceType) => {
    board[r][c] = {
      id: `${color[0]}_${type}_${seq++}`,
      color,
      type,
      label: pieceLabel(color, type),
    };
  };

  const backRank: XqPieceType[] = ['R', 'H', 'E', 'A', 'K', 'A', 'E', 'H', 'R'];
  for (let c = 0; c < COLS; c++) {
    put(0, c, 'black', backRank[c]);
    put(9, c, 'red', backRank[c]);
  }
  put(2, 1, 'black', 'C');
  put(2, 7, 'black', 'C');
  put(7, 1, 'red', 'C');
  put(7, 7, 'red', 'C');

  for (const c of [0, 2, 4, 6, 8]) {
    put(3, c, 'black', 'P');
    put(6, c, 'red', 'P');
  }

  return board;
}

// ==================== Complete Move Generator & Validator ====================

function getPseudoLegalTargets(
  board: Array<Array<XqPiece | null>>,
  r: number,
  c: number
): Array<[number, number]> {
  const piece = board[r][c];
  if (!piece) return [];
  const targets: Array<[number, number]> = [];
  const { color, type } = piece;

  const canLand = (tr: number, tc: number): boolean => {
    if (!inBounds(tr, tc)) return false;
    const dst = board[tr][tc];
    return dst === null || dst.color !== color;
  };

  switch (type) {
    case 'K': {
      for (const [dr, dc] of ORTHO_DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (inPalace(nr, nc, color) && canLand(nr, nc)) {
          targets.push([nr, nc]);
        }
      }
      break;
    }

    case 'A': {
      for (const [dr, dc] of DIAG_1) {
        const nr = r + dr;
        const nc = c + dc;
        if (inPalace(nr, nc, color) && canLand(nr, nc)) {
          targets.push([nr, nc]);
        }
      }
      break;
    }

    case 'E': {
      for (const [dr, dc] of DIAG_1) {
        const eyeR = r + dr;
        const eyeC = c + dc;
        const nr = r + dr * 2;
        const nc = c + dc * 2;
        if (
          inBounds(nr, nc) &&
          onOwnSide(nr, color) &&
          board[eyeR][eyeC] === null &&
          canLand(nr, nc)
        ) {
          targets.push([nr, nc]);
        }
      }
      break;
    }

    case 'H': {
      for (const step of HORSE_STEPS) {
        const legR = r + step.lr;
        const legC = c + step.lc;
        const nr = r + step.dr;
        const nc = c + step.dc;
        if (inBounds(nr, nc) && board[legR][legC] === null && canLand(nr, nc)) {
          targets.push([nr, nc]);
        }
      }
      break;
    }

    case 'R': {
      for (const [dr, dc] of ORTHO_DIRS) {
        let nr = r + dr;
        let nc = c + dc;
        while (inBounds(nr, nc)) {
          const cell = board[nr][nc];
          if (cell === null) {
            targets.push([nr, nc]);
          } else {
            if (cell.color !== color) targets.push([nr, nc]);
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
      break;
    }

    case 'C': {
      for (const [dr, dc] of ORTHO_DIRS) {
        let nr = r + dr;
        let nc = c + dc;
        let screenFound = false;
        while (inBounds(nr, nc)) {
          const cell = board[nr][nc];
          if (!screenFound) {
            if (cell === null) {
              targets.push([nr, nc]);
            } else {
              screenFound = true;
            }
          } else {
            if (cell !== null) {
              if (cell.color !== color) targets.push([nr, nc]);
              break;
            }
          }
          nr += dr;
          nc += dc;
        }
      }
      break;
    }

    case 'P': {
      const forward = color === 'red' ? -1 : 1;
      if (canLand(r + forward, c)) {
        targets.push([r + forward, c]);
      }
      const crossedRiver = !onOwnSide(r, color);
      if (crossedRiver) {
        if (canLand(r, c - 1)) targets.push([r, c - 1]);
        if (canLand(r, c + 1)) targets.push([r, c + 1]);
      }
      break;
    }
  }

  return targets;
}

function findGeneral(board: Array<Array<XqPiece | null>>, color: XqColor): { r: number; c: number } | null {
  const rStart = color === 'red' ? 7 : 0;
  const rEnd = color === 'red' ? 9 : 2;
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = 3; c <= 5; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'K') {
        return { r, c };
      }
    }
  }
  return null;
}

function areGeneralsFacing(board: Array<Array<XqPiece | null>>): boolean {
  const redK = findGeneral(board, 'red');
  const blackK = findGeneral(board, 'black');
  if (!redK || !blackK || redK.c !== blackK.c) return false;

  const col = redK.c;
  for (let r = blackK.r + 1; r < redK.r; r++) {
    if (board[r][col] !== null) return false;
  }
  return true;
}

function isInCheck(board: Array<Array<XqPiece | null>>, color: XqColor): boolean {
  const king = findGeneral(board, color);
  if (!king) return true;
  if (areGeneralsFacing(board)) return true;

  const opp = oppositeColor(color);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p || p.color !== opp) continue;
      // Advisors and Elephants can never attack the opposing palace
      if (p.type === 'A' || p.type === 'E' || p.type === 'K') continue;
      const targets = getPseudoLegalTargets(board, r, c);
      for (const [tr, tc] of targets) {
        if (tr === king.r && tc === king.c) return true;
      }
    }
  }
  return false;
}

function getLegalTargetsForPiece(
  board: Array<Array<XqPiece | null>>,
  r: number,
  c: number
): Array<[number, number]> {
  const piece = board[r][c];
  if (!piece) return [];

  const pseudo = getPseudoLegalTargets(board, r, c);
  const legal: Array<[number, number]> = [];

  for (const [tr, tc] of pseudo) {
    const saved = board[tr][tc];
    board[tr][tc] = piece;
    board[r][c] = null;

    const safe = !isInCheck(board, piece.color);

    board[r][c] = piece;
    board[tr][tc] = saved;

    if (safe) {
      legal.push([tr, tc]);
    }
  }
  return legal;
}

interface LegalMove {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
}

function getAllLegalMoves(board: Array<Array<XqPiece | null>>, color: XqColor): LegalMove[] {
  const moves: LegalMove[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;
      const targets = getLegalTargetsForPiece(board, r, c);
      for (const [tr, tc] of targets) {
        moves.push({ fr: r, fc: c, tr, tc });
      }
    }
  }
  return moves;
}

function buildLegalMovesMap(
  board: Array<Array<XqPiece | null>>,
  color: XqColor
): Record<string, Array<[number, number]>> {
  const map: Record<string, Array<[number, number]>> = {};
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;
      const targets = getLegalTargetsForPiece(board, r, c);
      if (targets.length > 0) {
        map[`${r},${c}`] = targets;
      }
    }
  }
  return map;
}

function canPlayerUndo(state: XiangqiState, seat: 0 | 1): number {
  if (state.winner !== null || state.history.length === 0) return 0;
  const last = state.history[state.history.length - 1];
  if (last.moverSeat === seat) return 1;
  if (state.history.length >= 2 && state.history[state.history.length - 2].moverSeat === seat) {
    return 2;
  }
  return 0;
}

function executeMove(
  state: XiangqiState,
  seat: 0 | 1,
  playerId: string,
  fr: number,
  fc: number,
  tr: number,
  tc: number,
  ctx: GameContext
): ActionOutcome {
  const piece = state.board[fr][fc]!;
  const captured = state.board[tr][tc];

  state.board[tr][tc] = piece;
  state.board[fr][fc] = null;

  if (captured) {
    state.captured[captured.color].push(captured);
  }

  state.history.push({
    fr,
    fc,
    tr,
    tc,
    moved: piece,
    captured,
    moverSeat: seat,
  });
  state.lastMove = { fr, fc, tr, tc };
  state.pendingUndo = null;

  const nextSeat = (1 - seat) as 0 | 1;
  const nextColor = seatColor(nextSeat);
  const nextId = state.seats[nextSeat];

  const nextInCheck = isInCheck(state.board, nextColor);
  state.inCheck = nextInCheck ? nextColor : null;

  const nextLegalMoves = getAllLegalMoves(state.board, nextColor);
  if (nextLegalMoves.length === 0) {
    state.winner = seat;
    state.winReason = nextInCheck ? 'checkmate' : 'stalemate';
    const winnerName = getSeatName(ctx, playerId);
    const loserName = getSeatName(ctx, nextId);
    return {
      changed: true,
      finished: {
        winnerIds: [playerId],
        summary: nextInCheck
          ? `${winnerName} 绝杀将死 ${loserName}，赢得胜利！`
          : `${loserName} 陷入困毙无子可动，${winnerName} 获胜！`,
      },
    };
  }

  state.turnIndex = nextSeat;
  return { changed: true };
}

// ==================== Tactical AI ====================

const BASE_VALUE: Record<XqPieceType, number> = {
  K: 10000,
  R: 900,
  C: 460,
  H: 430,
  A: 210,
  E: 200,
  P: 100,
};

function positionalBonus(piece: XqPiece, r: number, c: number): number {
  // Normalize row so 0 = own back rank, 9 = enemy back rank
  const adv = piece.color === 'red' ? 9 - r : r;
  const centerDist = Math.abs(c - 4);
  const centerBonus = (4 - centerDist) * 6;

  switch (piece.type) {
    case 'P': {
      if (adv >= 5) {
        // Crossed river pawn is significantly stronger, especially near center/palace
        return 95 + Math.min(3, adv - 5) * 20 + (4 - centerDist) * 14;
      }
      return adv * 5;
    }
    case 'H': {
      return centerBonus * 1.5 + (adv >= 2 && adv <= 7 ? 24 : 0);
    }
    case 'C': {
      // Central cannon (当头炮) and active rank bonus
      return (c === 4 ? 32 : centerBonus) + (adv >= 2 && adv <= 7 ? 14 : 0);
    }
    case 'R': {
      // Encourage developing chariots off back rank and toward central/open files
      return (adv >= 1 ? 22 : 0) + (adv >= 4 && adv <= 8 ? 16 : 0) + centerBonus;
    }
    case 'A':
    case 'E': {
      // Keep defenders near palace center
      return adv === 1 || adv === 2 ? 18 : 6;
    }
    case 'K': {
      return adv === 0 && c === 4 ? 12 : 0;
    }
  }
}

function evaluateBoard(board: Array<Array<XqPiece | null>>, botColor: XqColor): number {
  let score = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p) continue;
      const val = BASE_VALUE[p.type] + positionalBonus(p, r, c);
      score += p.color === botColor ? val : -val;
    }
  }
  return score;
}

function worstOpponentCaptureValue(board: Array<Array<XqPiece | null>>, oppColor: XqColor): number {
  let worst = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p || p.color !== oppColor) continue;
      const pseudo = getPseudoLegalTargets(board, r, c);
      for (const [tr, tc] of pseudo) {
        const target = board[tr][tc];
        if (!target || target.color === oppColor) continue;
        const val = BASE_VALUE[target.type];
        if (val <= worst) continue;
        // Verify this capture is actually legal
        board[tr][tc] = p;
        board[r][c] = null;
        const legal = !isInCheck(board, oppColor);
        board[r][c] = p;
        board[tr][tc] = target;
        if (legal) {
          worst = val;
        }
      }
    }
  }
  return worst;
}

function chooseBotMove(state: XiangqiState, botSeat: 0 | 1): LegalMove | null {
  const botColor = seatColor(botSeat);
  const oppColor = oppositeColor(botColor);
  const moves = getAllLegalMoves(state.board, botColor);
  if (moves.length === 0) return null;

  // Check previous bot move to avoid mindless shuffling
  let prevBotMove: XqMoveRecord | null = null;
  for (let i = state.history.length - 1; i >= 0; i--) {
    if (state.history[i].moverSeat === botSeat) {
      prevBotMove = state.history[i];
      break;
    }
  }

  let bestMove = moves[0];
  let bestScore = -Infinity;

  for (const m of moves) {
    const moved = state.board[m.fr][m.fc]!;
    const captured = state.board[m.tr][m.tc];

    // Make move in-place
    state.board[m.tr][m.tc] = moved;
    state.board[m.fr][m.fc] = null;

    const givesCheck = isInCheck(state.board, oppColor);

    // Quick checkmate / stalemate detection when giving check or capturing high piece
    let score: number;
    const oppMoves = givesCheck ? getAllLegalMoves(state.board, oppColor) : null;
    if (oppMoves && oppMoves.length === 0) {
      // Immediate checkmate!
      state.board[m.fr][m.fc] = moved;
      state.board[m.tr][m.tc] = captured;
      return m;
    }

    const materialEval = evaluateBoard(state.board, botColor);
    const maxOppCap = worstOpponentCaptureValue(state.board, oppColor);

    score = materialEval - maxOppCap * 0.85;
    if (givesCheck) score += 38;
    if (captured) score += 18; // slight preference for forcing captures

    // Discourage immediately reversing own last move
    if (
      prevBotMove &&
      !captured &&
      prevBotMove.fr === m.tr &&
      prevBotMove.fc === m.tc &&
      prevBotMove.tr === m.fr &&
      prevBotMove.tc === m.fc
    ) {
      score -= 45;
    }

    score += Math.random() * 10;

    // Undo move in-place
    state.board[m.fr][m.fc] = moved;
    state.board[m.tr][m.tc] = captured;

    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
  }

  return bestMove;
}

export const xiangqiPlugin: ServerGamePlugin<XiangqiState> = {
  id: 'xiangqi',
  botIntervalMs: 750,

  createInitialState(ctx: GameContext): XiangqiState {
    return {
      board: createInitialBoard(),
      seats: getOrderedSeats(ctx),
      turnIndex: 0,
      history: [],
      captured: { red: [], black: [] },
      lastMove: null,
      inCheck: null,
      winner: null,
      winReason: null,
      pendingUndo: null,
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
      state.pendingUndo = null;
      return {
        changed: true,
        finished: {
          winnerIds: [winnerId],
          summary: `${getSeatName(ctx, playerId)} 投子认负，${getSeatName(ctx, winnerId)} 获胜！`,
        },
      };
    }

    if (type === 'undo_request') {
      if (state.pendingUndo) {
        return { error: '已有待处理的悔棋请求' };
      }
      const stepsToUndo = canPlayerUndo(state, seat);
      if (stepsToUndo === 0) {
        return { error: '你尚未走棋，无法悔棋' };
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
        return { error: '当前没有悔棋请求' };
      }
      const accept = Boolean(action.accept);
      if (seat === state.pendingUndo.requesterSeat) {
        if (!accept) {
          state.pendingUndo = null;
          return { changed: true };
        }
        return { error: '请等待对方同意悔棋' };
      }
      if (seat !== state.pendingUndo.targetSeat) {
        return { error: '无权处理该悔棋请求' };
      }

      if (!accept) {
        state.pendingUndo = null;
        return { changed: true };
      }

      const { stepsToUndo, requesterSeat } = state.pendingUndo;
      const actual = Math.min(stepsToUndo, state.history.length);
      for (let i = 0; i < actual; i++) {
        const rec = state.history.pop();
        if (!rec) break;
        state.board[rec.fr][rec.fc] = rec.moved;
        state.board[rec.tr][rec.tc] = rec.captured;
        if (rec.captured) {
          const capList = state.captured[rec.captured.color];
          const idx = capList.findIndex((p) => p.id === rec.captured!.id);
          if (idx !== -1) capList.splice(idx, 1);
        }
      }

      const prev = state.history[state.history.length - 1];
      state.lastMove = prev ? { fr: prev.fr, fc: prev.fc, tr: prev.tr, tc: prev.tc } : null;
      state.turnIndex = requesterSeat;
      const currentColor = seatColor(state.turnIndex);
      state.inCheck = isInCheck(state.board, currentColor) ? currentColor : null;
      state.pendingUndo = null;
      return { changed: true };
    }

    if (type === 'move') {
      if (state.pendingUndo) {
        return { error: '请先处理当前的悔棋请求' };
      }
      if (state.turnIndex !== seat) {
        return { error: '还没轮到你走棋' };
      }

      const fr = Number(action.fr);
      const fc = Number(action.fc);
      const tr = Number(action.tr);
      const tc = Number(action.tc);
      if (
        !Number.isInteger(fr) ||
        !Number.isInteger(fc) ||
        !Number.isInteger(tr) ||
        !Number.isInteger(tc) ||
        !inBounds(fr, fc) ||
        !inBounds(tr, tc)
      ) {
        return { error: '棋子坐标无效' };
      }

      const myColor = seatColor(seat);
      const piece = state.board[fr][fc];
      if (!piece || piece.color !== myColor) {
        return { error: '请选择己方棋子' };
      }

      const legalTargets = getLegalTargetsForPiece(state.board, fr, fc);
      const isLegal = legalTargets.some(([lr, lc]) => lr === tr && lc === tc);
      if (!isLegal) {
        return { error: '不合法的走法（请检查走子规则或是否被将军）' };
      }

      return executeMove(state, seat, playerId, fr, fc, tr, tc, ctx);
    }

    return { error: '无效操作指令' };
  },

  onBotTick(state, botId, ctx): ActionOutcome | void {
    if (state.winner !== null) return;
    const seatIdx = state.seats.indexOf(botId);
    if (seatIdx !== 0 && seatIdx !== 1) return;
    const botSeat: 0 | 1 = seatIdx;

    // Bot graciously accepts undo requests directed at it
    if (state.pendingUndo && state.pendingUndo.targetSeat === botSeat) {
      return xiangqiPlugin.onAction(state, botId, { type: 'undo_respond', accept: true }, ctx);
    }

    if (state.pendingUndo || state.turnIndex !== botSeat) return;

    const move = chooseBotMove(state, botSeat);
    if (!move) return;

    return executeMove(state, botSeat, botId, move.fr, move.fc, move.tr, move.tc, ctx);
  },

  getStateForPlayer(state, playerId): XiangqiViewState {
    const seatIdx = playerId ? state.seats.indexOf(playerId) : -1;
    const canUndo =
      (seatIdx === 0 || seatIdx === 1) &&
      state.winner === null &&
      !state.pendingUndo &&
      canPlayerUndo(state, seatIdx) > 0;

    const legalMoves =
      state.winner === null ? buildLegalMovesMap(state.board, seatColor(state.turnIndex)) : {};

    return {
      board: state.board,
      seats: state.seats,
      turnIndex: state.turnIndex,
      moveCount: state.history.length,
      captured: state.captured,
      lastMove: state.lastMove,
      inCheck: state.inCheck,
      winner: state.winner,
      winReason: state.winReason,
      pendingUndo: state.pendingUndo,
      canUndo,
      legalMoves,
    };
  },
};
