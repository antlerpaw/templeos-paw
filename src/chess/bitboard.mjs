// BigInt bitboards: one 64-bit word per (colour, piece type) plus
// occupancy words, maintained incrementally by Position alongside the
// mailbox.  The mailbox answers "what is on this square", bitboards answer
// "where are all the X" and make pawn-structure / attack-set work cheap.

import {
  BLACK, KING_MOVES, KNIGHT_MOVES, PAWN_ATTACKS, RAYS, WHITE,
  fileOf, makeSquare, rankOf,
} from "./constants.mjs";

export const BIT = Object.freeze(
  Array.from({ length: 64 }, (_, sq) => 1n << BigInt(sq)),
);
export const ALL_SQUARES = (1n << 64n) - 1n;
export const FILE_BB = Object.freeze(
  Array.from({ length: 8 }, (_, f) => {
    let bb = 0n;
    for (let r = 0; r < 8; r++) bb |= BIT[makeSquare(f, r)];
    return bb;
  }),
);
export const RANK_BB = Object.freeze(
  Array.from({ length: 8 }, (_, r) => 0xffn << BigInt(r * 8)),
);
export const LIGHT_SQUARES = (() => {
  let bb = 0n;
  for (let sq = 0; sq < 64; sq++) {
    if (((fileOf(sq) + rankOf(sq)) & 1) === 1) bb |= BIT[sq];
  }
  return bb;
})();
export const DARK_SQUARES = ALL_SQUARES ^ LIGHT_SQUARES;
export const CENTER_BB = BIT[27] | BIT[28] | BIT[35] | BIT[36]; // d4 e4 d5 e5

export function popcount(bb) {
  let n = 0;
  let x = bb;
  while (x) {
    x &= x - 1n; // clear lowest set bit
    n++;
  }
  return n;
}

// Index of the least significant set bit.  bb must be non-zero.
export function lsb(bb) {
  // Isolate the lowest bit, then count trailing zeros via its bit length
  // trick on the two 32-bit halves (Number() of a power of two is exact).
  const low = bb & -bb;
  if (low < (1n << 32n)) return 31 - Math.clz32(Number(low));
  return 63 - Math.clz32(Number(low >> 32n));
}

export function msb(bb) {
  if (bb === 0n) return -1;
  if (bb >= (1n << 32n)) return 63 - Math.clz32(Number(bb >> 32n));
  return 31 - Math.clz32(Number(bb));
}

// Iterate set-bit square indices, lowest first.
export function* squaresOf(bb) {
  let x = bb;
  while (x) {
    const sq = lsb(x);
    yield sq;
    x &= x - 1n;
  }
}
export function squareList(bb) {
  return [...squaresOf(bb)];
}
export function hasBit(bb, sq) { return (bb & BIT[sq]) !== 0n; }

// Precomputed leaper/pawn attack masks.
function attackTable(moveLists) {
  return Object.freeze(moveLists.map((targets) => {
    let bb = 0n;
    for (const t of targets) bb |= BIT[t];
    return bb;
  }));
}
export const KNIGHT_ATTACK_BB = attackTable(KNIGHT_MOVES);
export const KING_ATTACK_BB = attackTable(KING_MOVES);
export const PAWN_ATTACK_BB = Object.freeze([
  attackTable(PAWN_ATTACKS[WHITE]),
  attackTable(PAWN_ATTACKS[BLACK]),
]);

// Squares attacked by all pawns of `color` in `pawns`, via shifts with
// file wrap masked out.
export function pawnAttackSet(color, pawns) {
  if (color === WHITE) {
    return (((pawns & ~FILE_BB[0]) << 7n) | ((pawns & ~FILE_BB[7]) << 9n))
      & ALL_SQUARES;
  }
  return ((pawns & ~FILE_BB[7]) >> 7n) | ((pawns & ~FILE_BB[0]) >> 9n);
}

// Sliding attacks from `sq` given occupancy, walking the precomputed rays
// and stopping at (and including) the first blocker.
export function slidingAttacks(sq, occupancy, diagonal) {
  let attacks = 0n;
  const dirs = diagonal ? [4, 5, 6, 7] : [0, 1, 2, 3];
  for (const dir of dirs) {
    for (const target of RAYS[sq][dir]) {
      attacks |= BIT[target];
      if (occupancy & BIT[target]) break;
    }
  }
  return attacks;
}
export function bishopAttacks(sq, occupancy) {
  return slidingAttacks(sq, occupancy, true);
}
export function rookAttacks(sq, occupancy) {
  return slidingAttacks(sq, occupancy, false);
}
export function queenAttacks(sq, occupancy) {
  return bishopAttacks(sq, occupancy) | rookAttacks(sq, occupancy);
}

// Every square attacked by `color` in `pos` (bitboard union over pieces).
export function attackSet(pos, color) {
  const bb = pos.bb[color];
  const occ = pos.occAll;
  let attacks = pawnAttackSet(color, bb[1]);
  for (const sq of squaresOf(bb[2])) attacks |= KNIGHT_ATTACK_BB[sq];
  for (const sq of squaresOf(bb[3])) attacks |= bishopAttacks(sq, occ);
  for (const sq of squaresOf(bb[4])) attacks |= rookAttacks(sq, occ);
  for (const sq of squaresOf(bb[5])) attacks |= queenAttacks(sq, occ);
  attacks |= KING_ATTACK_BB[pos.kingSq[color]];
  return attacks;
}

export function bitboardToString(bb) {
  const lines = [];
  for (let rank = 7; rank >= 0; rank--) {
    let line = `${rank + 1} `;
    for (let file = 0; file < 8; file++) {
      line += hasBit(bb, makeSquare(file, rank)) ? "1 " : ". ";
    }
    lines.push(line.trimEnd());
  }
  lines.push("  a b c d e f g h");
  return lines.join("\n");
}

// Passed-pawn mask: squares in front of a pawn (same + adjacent files)
// that must be free of enemy pawns for the pawn to be passed.
export const PASSED_MASK = (() => {
  const byColor = [[], []];
  for (const color of [WHITE, BLACK]) {
    for (let sq = 0; sq < 64; sq++) {
      let mask = 0n;
      const f = fileOf(sq);
      const r = rankOf(sq);
      const ranks = color === WHITE
        ? Array.from({ length: 7 - r }, (_, i) => r + 1 + i)
        : Array.from({ length: r }, (_, i) => i);
      for (const rr of ranks) {
        for (const ff of [f - 1, f, f + 1]) {
          if (ff >= 0 && ff < 8) mask |= BIT[makeSquare(ff, rr)];
        }
      }
      byColor[color].push(mask);
    }
  }
  return byColor;
})();

// Squares in front of a pawn on its own file (for rook/queen file logic
// and pawn blockades).
export const FRONT_MASK = (() => {
  const byColor = [[], []];
  for (const color of [WHITE, BLACK]) {
    for (let sq = 0; sq < 64; sq++) {
      let mask = 0n;
      const step = color === WHITE ? 8 : -8;
      for (let t = sq + step; t >= 0 && t < 64; t += step) mask |= BIT[t];
      byColor[color].push(mask);
    }
  }
  return byColor;
})();
