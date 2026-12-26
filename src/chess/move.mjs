// Packed-integer move representation.
//
//   bits  0..5   from square
//   bits  6..11  to square
//   bits 12..14  promotion piece type (0 = none, else KNIGHT..QUEEN)
//   bits 15..    flags (capture, double push, en passant, castling)
//
// Integers keep move lists allocation-light in search/perft, which matters
// far more than object ergonomics there.  `describeMove` expands a packed
// move into a plain object for APIs and tests.

import { KING, PAWN, PIECE_LETTERS, squareName, parseSquare } from "./constants.mjs";

export const FLAG_CAPTURE = 1;
export const FLAG_DOUBLE_PUSH = 2;
export const FLAG_EN_PASSANT = 4;
export const FLAG_CASTLE_KING = 8;
export const FLAG_CASTLE_QUEEN = 16;
export const FLAG_CASTLE = FLAG_CASTLE_KING | FLAG_CASTLE_QUEEN;

export const NULL_MOVE = 0;

export function encodeMove(from, to, promotion = 0, flags = 0) {
  return from | (to << 6) | (promotion << 12) | (flags << 15);
}
export function moveFrom(move) { return move & 63; }
export function moveTo(move) { return (move >> 6) & 63; }
export function movePromotion(move) { return (move >> 12) & 7; }
export function moveFlags(move) { return move >> 15; }
export function isCapture(move) { return (moveFlags(move) & FLAG_CAPTURE) !== 0; }
export function isEnPassant(move) { return (moveFlags(move) & FLAG_EN_PASSANT) !== 0; }
export function isCastle(move) { return (moveFlags(move) & FLAG_CASTLE) !== 0; }
export function isDoublePush(move) { return (moveFlags(move) & FLAG_DOUBLE_PUSH) !== 0; }
export function isPromotion(move) { return movePromotion(move) !== 0; }
// Quiet = neither capture nor promotion; search reductions/pruning key on it.
export function isQuiet(move) { return !isCapture(move) && !isPromotion(move); }

export function moveToUci(move) {
  const promo = movePromotion(move);
  const suffix = promo ? PIECE_LETTERS[promo].toLowerCase() : "";
  return squareName(moveFrom(move)) + squareName(moveTo(move)) + suffix;
}

// Parse a UCI string into {from, to, promotion}; legality/flags are the
// caller's job (match against the legal move list).
export function parseUci(text) {
  if (typeof text !== "string") throw new Error(`invalid UCI move: ${text}`);
  const t = text.trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(t)) {
    throw new Error(`invalid UCI move: ${text}`);
  }
  const promoLetter = t[4];
  const promotion = promoLetter
    ? { n: 2, b: 3, r: 4, q: 5 }[promoLetter]
    : 0;
  return {
    from: parseSquare(t.slice(0, 2)),
    to: parseSquare(t.slice(2, 4)),
    promotion,
  };
}

// Expand a packed move using the position it is played in.  `pos` is only
// read (mailbox + en-passant square), never mutated.
export function describeMove(pos, move) {
  const from = moveFrom(move);
  const to = moveTo(move);
  const piece = pos.squares[from];
  const flags = moveFlags(move);
  let captured = pos.squares[to];
  if (flags & FLAG_EN_PASSANT) {
    captured = pos.squares[to + (piece > 0 ? -8 : 8)];
  }
  return {
    move,
    from,
    to,
    fromName: squareName(from),
    toName: squareName(to),
    piece: Math.abs(piece),
    color: piece > 0 ? 0 : 1,
    captured: Math.abs(captured),
    promotion: movePromotion(move),
    capture: (flags & FLAG_CAPTURE) !== 0,
    enPassant: (flags & FLAG_EN_PASSANT) !== 0,
    doublePush: (flags & FLAG_DOUBLE_PUSH) !== 0,
    castle: (flags & FLAG_CASTLE_KING) ? "K" : (flags & FLAG_CASTLE_QUEEN) ? "Q" : null,
    uci: moveToUci(move),
    isPawnMove: Math.abs(piece) === PAWN,
    isKingMove: Math.abs(piece) === KING,
  };
}

// Find the packed legal move matching a {from,to,promotion} triple, or 0.
export function matchMove(legalMoves, from, to, promotion = 0) {
  for (const move of legalMoves) {
    if (moveFrom(move) === from && moveTo(move) === to
        && movePromotion(move) === promotion) {
      return move;
    }
  }
  return NULL_MOVE;
}
