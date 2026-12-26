// Static Exchange Evaluation: what does the capture sequence on the
// target square net, assuming both sides recapture with their least
// valuable attacker?  Used for move ordering and quiescence pruning.
//
// Implemented as a swap-off on a scratch copy of the mailbox so x-ray
// attackers (a rook behind a rook, a bishop behind a queen) appear as
// pieces in front of them are removed.

import {
  KING, PAWN, PIECE_VALUE, opponent, pieceColor, pieceType,
} from "./constants.mjs";
import { attackersTo } from "./movegen.mjs";
import {
  FLAG_EN_PASSANT, isCapture, moveFlags, moveFrom, movePromotion, moveTo,
} from "./move.mjs";

// Least valuable attacker of `sq` for `color` on the scratch board,
// or -1.  The king is only used when nothing else attacks.
function leastValuableAttacker(pos, squares, sq, color) {
  const attackers = attackersTo(pos, sq, color, squares);
  let best = -1;
  let bestValue = Infinity;
  for (const from of attackers) {
    const value = PIECE_VALUE[pieceType(squares[from])];
    if (value < bestValue) {
      bestValue = value;
      best = from;
    }
  }
  return best;
}

// SEE in centipawns from the mover's point of view.  Non-captures return
// 0, except promotions which return the promotion gain.
export function staticExchange(pos, move) {
  const from = moveFrom(move);
  const to = moveTo(move);
  const promotion = movePromotion(move);
  const mover = pos.squares[from];
  if (mover === 0) return 0;
  const us = pieceColor(mover);
  const squares = Int8Array.from(pos.squares);

  let capturedValue = 0;
  if (moveFlags(move) & FLAG_EN_PASSANT) {
    const capturedSq = to + (us === 0 ? -8 : 8);
    capturedValue = PIECE_VALUE[PAWN];
    squares[capturedSq] = 0;
  } else if (squares[to] !== 0) {
    capturedValue = PIECE_VALUE[pieceType(squares[to])];
  } else if (!isCapture(move) && !promotion) {
    return 0;
  }

  // gain[d] = material balance if the exchange stops after d captures.
  const gain = [capturedValue + (promotion
    ? PIECE_VALUE[promotion] - PIECE_VALUE[PAWN]
    : 0)];
  // The piece now sitting on `to` (promoted type if applicable).
  let standingType = promotion || pieceType(mover);
  squares[from] = 0;
  squares[to] = us === 0 ? standingType : -standingType;

  let side = opponent(us);
  let depth = 0;
  for (;;) {
    const attackerSq = leastValuableAttacker(pos, squares, to, side);
    if (attackerSq < 0) break;
    const attackerType = pieceType(squares[attackerSq]);
    depth++;
    gain[depth] = PIECE_VALUE[standingType] - gain[depth - 1];
    squares[attackerSq] = 0;
    squares[to] = side === 0 ? attackerType : -attackerType;
    standingType = attackerType;
    side = opponent(side);
    if (attackerType === KING) break;
  }
  // Minimax the gain list backwards: each side may stop capturing, so
  // the value of continuing is the negation of the opponent's best reply.
  for (let d = depth; d > 0; d--) {
    gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  }
  return gain[0] === 0 ? 0 : gain[0]; // normalise -0
}

// Convenience predicate used by quiescence pruning.
export function isLosingCapture(pos, move, margin = 0) {
  return isCapture(move) && staticExchange(pos, move) < -margin;
}
