// Move generation and attack tests over the mailbox.
//
// Generation is pseudo-legal first (every move a piece could make if pins
// did not exist, castling transit rules already enforced), then legality is
// decided the simple, bulletproof way: make the move and check whether the
// mover's king is attacked.  That automatically handles pins, discovered
// checks and the nasty en-passant pin where two pawns leave a rank at once.

import {
  BISHOP, BLACK, CASTLE_BLACK_KING, CASTLE_BLACK_QUEEN, CASTLE_WHITE_KING,
  CASTLE_WHITE_QUEEN, KING, KING_MOVES, KNIGHT, KNIGHT_MOVES, PAWN,
  PAWN_ATTACKS, QUEEN, RAYS, ROOK, SQ, WHITE, fileOf, makePiece, opponent,
  pieceColor, pieceType, rankOf,
} from "./constants.mjs";
import {
  FLAG_CAPTURE, FLAG_CASTLE_KING, FLAG_CASTLE_QUEEN, FLAG_DOUBLE_PUSH,
  FLAG_EN_PASSANT, encodeMove, isCapture, isPromotion, moveFrom, moveTo,
} from "./move.mjs";

const PROMOTIONS = [QUEEN, KNIGHT, ROOK, BISHOP];

// Is `sq` attacked by any piece of colour `by`?
export function isSquareAttacked(pos, sq, by) {
  const squares = pos.squares;
  // Pawns: a pawn of colour `by` attacks sq from the squares a pawn of the
  // opposite colour standing on sq would attack.
  const pawn = makePiece(by, PAWN);
  for (const from of PAWN_ATTACKS[opponent(by)][sq]) {
    if (squares[from] === pawn) return true;
  }
  const knight = makePiece(by, KNIGHT);
  for (const from of KNIGHT_MOVES[sq]) {
    if (squares[from] === knight) return true;
  }
  const king = makePiece(by, KING);
  for (const from of KING_MOVES[sq]) {
    if (squares[from] === king) return true;
  }
  const bishop = makePiece(by, BISHOP);
  const rook = makePiece(by, ROOK);
  const queen = makePiece(by, QUEEN);
  for (let dir = 0; dir < 8; dir++) {
    const diagonal = dir >= 4;
    for (const from of RAYS[sq][dir]) {
      const piece = squares[from];
      if (piece === 0) continue;
      if (piece === queen || piece === (diagonal ? bishop : rook)) return true;
      break; // any other piece blocks the ray
    }
  }
  return false;
}

// All squares holding a `by`-coloured piece that attacks `sq`.
// Used by SEE and king-safety evaluation.
export function attackersTo(pos, sq, by, squares = pos.squares) {
  const result = [];
  const pawn = makePiece(by, PAWN);
  for (const from of PAWN_ATTACKS[opponent(by)][sq]) {
    if (squares[from] === pawn) result.push(from);
  }
  const knight = makePiece(by, KNIGHT);
  for (const from of KNIGHT_MOVES[sq]) {
    if (squares[from] === knight) result.push(from);
  }
  const king = makePiece(by, KING);
  for (const from of KING_MOVES[sq]) {
    if (squares[from] === king) result.push(from);
  }
  const bishop = makePiece(by, BISHOP);
  const rook = makePiece(by, ROOK);
  const queen = makePiece(by, QUEEN);
  for (let dir = 0; dir < 8; dir++) {
    const diagonal = dir >= 4;
    for (const from of RAYS[sq][dir]) {
      const piece = squares[from];
      if (piece === 0) continue;
      if (piece === queen || piece === (diagonal ? bishop : rook)) {
        result.push(from);
      }
      break;
    }
  }
  return result;
}

export function isInCheck(pos, color = pos.turn) {
  return isSquareAttacked(pos, pos.kingSq[color], opponent(color));
}

// Squares of pieces giving check to `color`'s king (0, 1 or 2 of them).
export function checkingPieces(pos, color = pos.turn) {
  return attackersTo(pos, pos.kingSq[color], opponent(color));
}

function addPawnMove(moves, from, to, flags, promotes) {
  if (promotes) {
    for (const promo of PROMOTIONS) {
      moves.push(encodeMove(from, to, promo, flags));
    }
  } else {
    moves.push(encodeMove(from, to, 0, flags));
  }
}

function generatePawnMoves(pos, moves, capturesOnly) {
  const us = pos.turn;
  const squares = pos.squares;
  const forward = us === WHITE ? 8 : -8;
  const startRank = us === WHITE ? 1 : 6;
  const promoRank = us === WHITE ? 7 : 0;
  const pawn = makePiece(us, PAWN);
  for (let from = 0; from < 64; from++) {
    if (squares[from] !== pawn) continue;
    const rank = rankOf(from);
    // Captures (including en passant).
    for (const to of PAWN_ATTACKS[us][from]) {
      const target = squares[to];
      if (target !== 0 && pieceColor(target) !== us) {
        addPawnMove(moves, from, to, FLAG_CAPTURE, rankOf(to) === promoRank);
      } else if (to === pos.ep) {
        moves.push(encodeMove(from, to, 0, FLAG_CAPTURE | FLAG_EN_PASSANT));
      }
    }
    // Pushes.  In captures-only mode only promotions are tactical enough
    // to belong in quiescence search.
    const one = from + forward;
    if (one >= 0 && one < 64 && squares[one] === 0) {
      const promotes = rankOf(one) === promoRank;
      if (!capturesOnly || promotes) {
        addPawnMove(moves, from, one, 0, promotes);
      }
      const two = from + 2 * forward;
      if (!capturesOnly && rank === startRank && squares[two] === 0) {
        moves.push(encodeMove(from, two, 0, FLAG_DOUBLE_PUSH));
      }
    }
  }
}

function generateLeaperMoves(pos, moves, type, table, capturesOnly) {
  const us = pos.turn;
  const piece = makePiece(us, type);
  for (let from = 0; from < 64; from++) {
    if (pos.squares[from] !== piece) continue;
    for (const to of table[from]) {
      const target = pos.squares[to];
      if (target === 0) {
        if (!capturesOnly) moves.push(encodeMove(from, to));
      } else if (pieceColor(target) !== us) {
        moves.push(encodeMove(from, to, 0, FLAG_CAPTURE));
      }
    }
  }
}

function generateSliderMoves(pos, moves, type, dirs, capturesOnly) {
  const us = pos.turn;
  const piece = makePiece(us, type);
  for (let from = 0; from < 64; from++) {
    if (pos.squares[from] !== piece) continue;
    for (const dir of dirs) {
      for (const to of RAYS[from][dir]) {
        const target = pos.squares[to];
        if (target === 0) {
          if (!capturesOnly) moves.push(encodeMove(from, to));
          continue;
        }
        if (pieceColor(target) !== us) {
          moves.push(encodeMove(from, to, 0, FLAG_CAPTURE));
        }
        break;
      }
    }
  }
}

// Castling needs more than the generic king-safety filter: the king may
// not castle out of, through, or into check, and the squares between king
// and rook must be empty (b1/b8 only needs to be empty, not unattacked).
function generateCastling(pos, moves) {
  const us = pos.turn;
  const them = opponent(us);
  const squares = pos.squares;
  const home = us === WHITE ? 0 : 56; // a1 / a8
  const kingSq = home + 4;
  if (squares[kingSq] !== makePiece(us, KING)) return;
  const kingRight = us === WHITE ? CASTLE_WHITE_KING : CASTLE_BLACK_KING;
  const queenRight = us === WHITE ? CASTLE_WHITE_QUEEN : CASTLE_BLACK_QUEEN;
  const rook = makePiece(us, ROOK);
  if ((pos.castling & kingRight)
      && squares[home + 7] === rook
      && squares[home + 5] === 0 && squares[home + 6] === 0
      && !isSquareAttacked(pos, kingSq, them)
      && !isSquareAttacked(pos, home + 5, them)
      && !isSquareAttacked(pos, home + 6, them)) {
    moves.push(encodeMove(kingSq, home + 6, 0, FLAG_CASTLE_KING));
  }
  if ((pos.castling & queenRight)
      && squares[home] === rook
      && squares[home + 1] === 0 && squares[home + 2] === 0
      && squares[home + 3] === 0
      && !isSquareAttacked(pos, kingSq, them)
      && !isSquareAttacked(pos, home + 3, them)
      && !isSquareAttacked(pos, home + 2, them)) {
    moves.push(encodeMove(kingSq, home + 2, 0, FLAG_CASTLE_QUEEN));
  }
}

export function generatePseudoLegal(pos, { capturesOnly = false } = {}) {
  const moves = [];
  generatePawnMoves(pos, moves, capturesOnly);
  generateLeaperMoves(pos, moves, KNIGHT, KNIGHT_MOVES, capturesOnly);
  generateSliderMoves(pos, moves, BISHOP, [4, 5, 6, 7], capturesOnly);
  generateSliderMoves(pos, moves, ROOK, [0, 1, 2, 3], capturesOnly);
  generateSliderMoves(pos, moves, QUEEN, [0, 1, 2, 3, 4, 5, 6, 7], capturesOnly);
  generateLeaperMoves(pos, moves, KING, KING_MOVES, capturesOnly);
  if (!capturesOnly) generateCastling(pos, moves);
  return moves;
}

// A pseudo-legal move is legal iff it does not leave the mover's king in
// check.  Castling transit was already validated during generation.
export function isLegalMove(pos, move) {
  const us = pos.turn;
  pos.makeMove(move);
  const ok = !isSquareAttacked(pos, pos.kingSq[us], opponent(us));
  pos.unmakeMove();
  return ok;
}

export function generateLegal(pos, options = {}) {
  const pseudo = generatePseudoLegal(pos, options);
  const legal = [];
  for (const move of pseudo) {
    if (isLegalMove(pos, move)) legal.push(move);
  }
  return legal;
}

export function generateLegalCaptures(pos) {
  return generateLegal(pos, { capturesOnly: true });
}

export function hasLegalMove(pos) {
  for (const move of generatePseudoLegal(pos)) {
    if (isLegalMove(pos, move)) return true;
  }
  return false;
}

// Legal moves for the piece on `from` (empty if none / opponent's piece).
export function legalMovesFrom(pos, from) {
  return generateLegal(pos).filter((m) => moveFrom(m) === from);
}

export function isCheckmate(pos) {
  return isInCheck(pos) && !hasLegalMove(pos);
}
export function isStalemate(pos) {
  return !isInCheck(pos) && !hasLegalMove(pos);
}

// Insufficient mating material: K-K, K+minor-K, or K+B-K+B with both
// bishops on the same colour (no mate position exists at all).
export function hasInsufficientMaterial(pos) {
  // Fast bitboard rejection: any pawn, rook or queen can mate.
  for (const color of [WHITE, BLACK]) {
    const bb = pos.bb[color];
    if ((bb[PAWN] | bb[ROOK] | bb[QUEEN]) !== 0n) return false;
  }
  const minors = [];
  for (const color of [WHITE, BLACK]) {
    for (const type of [KNIGHT, BISHOP]) {
      let bb = pos.bb[color][type];
      while (bb) {
        const lsbBit = bb & -bb;
        // Recover the square index of the isolated bit.
        let sq = 0;
        let probe = lsbBit;
        while (probe > 1n) { probe >>= 1n; sq++; }
        minors.push({ type, color, sq });
        bb &= bb - 1n;
      }
    }
  }
  if (minors.length <= 1) return true;
  if (minors.length === 2
      && minors.every((m) => m.type === BISHOP)
      && minors[0].color !== minors[1].color
      && ((fileOf(minors[0].sq) + rankOf(minors[0].sq)) & 1)
        === ((fileOf(minors[1].sq) + rankOf(minors[1].sq)) & 1)) {
    return true;
  }
  return false;
}

// Full game-state classification for the side to move.
export function gameStatus(pos) {
  const inCheck = isInCheck(pos);
  const legal = generateLegal(pos);
  const checkmate = inCheck && legal.length === 0;
  const stalemate = !inCheck && legal.length === 0;
  const fiftyMove = pos.halfmove >= 100;
  const insufficient = hasInsufficientMaterial(pos);
  const repetition = pos.repetitionCount() >= 3;
  const draw = stalemate || fiftyMove || insufficient || repetition;
  return {
    inCheck,
    legalMoveCount: legal.length,
    checkmate,
    stalemate,
    fiftyMove,
    insufficientMaterial: insufficient,
    threefoldRepetition: repetition,
    draw,
    over: checkmate || draw,
    winner: checkmate ? opponent(pos.turn) : null,
    result: checkmate
      ? (pos.turn === WHITE ? "0-1" : "1-0")
      : draw ? "1/2-1/2" : "*",
  };
}

// Does `color` have any non-pawn, non-king material?  Null-move pruning
// is unsafe in pure pawn endings (zugzwang), so search asks this.
export function hasNonPawnMaterial(pos, color) {
  const bb = pos.bb[color];
  return (bb[KNIGHT] | bb[BISHOP] | bb[ROOK] | bb[QUEEN]) !== 0n;
}

// Non-pawn material total (centipawn-ish scale) for pruning decisions.
export function nonPawnMaterial(pos, color) {
  const values = [0, 0, 320, 330, 500, 1000, 0];
  let total = 0;
  for (let type = KNIGHT; type <= QUEEN; type++) {
    let bb = pos.bb[color][type];
    while (bb) {
      bb &= bb - 1n;
      total += values[type];
    }
  }
  return total;
}

export { isCapture, isPromotion, moveFrom, moveTo, SQ };
