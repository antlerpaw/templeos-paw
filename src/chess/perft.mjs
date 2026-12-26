// Perft: count leaf nodes of the legal move tree.  The standard
// correctness oracle for move generation — published counts for tricky
// positions (castling, en passant pins, promotions) are asserted in tests.

import { generateLegal, isInCheck } from "./movegen.mjs";
import { isCapture, isCastle, isEnPassant, isPromotion, moveToUci } from "./move.mjs";

export function perft(pos, depth) {
  if (depth < 0) throw new Error("perft depth must be >= 0");
  if (depth === 0) return 1;
  const moves = generateLegal(pos);
  if (depth === 1) return moves.length; // bulk counting
  let nodes = 0;
  for (const move of moves) {
    pos.makeMove(move);
    nodes += perft(pos, depth - 1);
    pos.unmakeMove();
  }
  return nodes;
}

// Per-move breakdown at the root; the first tool you reach for when a
// perft count disagrees with a reference engine.
export function perftDivide(pos, depth) {
  if (depth < 1) throw new Error("perftDivide depth must be >= 1");
  const result = new Map();
  for (const move of generateLegal(pos)) {
    pos.makeMove(move);
    result.set(moveToUci(move), perft(pos, depth - 1));
    pos.unmakeMove();
  }
  return result;
}

// Richer statistics gathered over the whole tree at `depth` leaves:
// captures, en passants, castles, promotions, checks and mates — the
// extended perft figures published for the standard test positions.
export function perftStats(pos, depth) {
  const stats = {
    depth,
    nodes: 0,
    captures: 0,
    enPassants: 0,
    castles: 0,
    promotions: 0,
    checks: 0,
    checkmates: 0,
  };
  const walk = (remaining) => {
    const moves = generateLegal(pos);
    if (remaining === 1) {
      for (const move of moves) {
        stats.nodes++;
        if (isCapture(move)) stats.captures++;
        if (isEnPassant(move)) stats.enPassants++;
        if (isCastle(move)) stats.castles++;
        if (isPromotion(move)) stats.promotions++;
        pos.makeMove(move);
        if (isInCheck(pos)) {
          stats.checks++;
          if (generateLegal(pos).length === 0) stats.checkmates++;
        }
        pos.unmakeMove();
      }
      return;
    }
    for (const move of moves) {
      pos.makeMove(move);
      walk(remaining - 1);
      pos.unmakeMove();
    }
  };
  if (depth === 0) {
    stats.nodes = 1;
    return stats;
  }
  walk(depth);
  return stats;
}

export function timedPerft(pos, depth) {
  const start = performance.now();
  const nodes = perft(pos, depth);
  const elapsedMs = performance.now() - start;
  return {
    depth,
    nodes,
    elapsedMs,
    nodesPerSecond: elapsedMs > 0 ? Math.round(nodes / (elapsedMs / 1000)) : Infinity,
  };
}
