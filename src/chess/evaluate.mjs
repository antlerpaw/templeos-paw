// Static evaluation, in centipawns from White's point of view
// (positive = White is better).  `evaluateForTurn` flips the sign for
// negamax search.
//
// Terms, all tapered between middlegame and endgame by game phase:
//   material + piece-square tables
//   mobility (safe squares, i.e. not controlled by enemy pawns)
//   bishop pair, rook on open/semi-open file and on the 7th rank
//   knight outposts, bishop trapped-by-pawns flavour via mobility
//   pawn structure: passed, doubled, isolated, backward-ish, islands,
//     connected/supported pawns
//   king safety: pawn shield, open files next to the king, weighted
//     attackers in the king zone
//   endgame mop-up: drive a bare king to the corner, bring own king close
//   tempo for the side to move

import {
  FILE_BB, KING_ATTACK_BB, KNIGHT_ATTACK_BB, PASSED_MASK, pawnAttackSet,
  popcount, squaresOf, bishopAttacks, rookAttacks, queenAttacks,
} from "./bitboard.mjs";
import {
  BISHOP, BLACK, KING, MATERIAL_EG, MATERIAL_MG, MAX_PHASE, KNIGHT, PAWN,
  PHASE_WEIGHT, PST_EG, PST_MG, QUEEN, ROOK, WHITE, chebyshev, fileOf,
  opponent, pieceType, pstValue, rankOf,
} from "./constants.mjs";
import { hasInsufficientMaterial } from "./movegen.mjs";

export const TEMPO = 10;

// Mobility bonus per attacked safe square, by piece type [mg, eg].
const MOBILITY = {
  [KNIGHT]: [4, 4],
  [BISHOP]: [5, 5],
  [ROOK]: [2, 4],
  [QUEEN]: [1, 2],
};
// Passed-pawn bonus by rank from the pawn's own side (relative rank 1..6).
const PASSED_MG = [0, 5, 5, 15, 30, 55, 95, 0];
const PASSED_EG = [0, 10, 15, 25, 45, 75, 130, 0];
// King-zone attacker weights by piece type.
const ATTACK_WEIGHT = [0, 0, 2, 2, 3, 5, 0];

export function gamePhase(pos) {
  let phase = 0;
  for (const color of [WHITE, BLACK]) {
    for (let type = KNIGHT; type <= QUEEN; type++) {
      phase += PHASE_WEIGHT[type] * popcount(pos.bb[color][type]);
    }
  }
  return Math.min(phase, MAX_PHASE);
}

// Relative rank: 0 = own back rank, 7 = promotion rank.
function relativeRank(color, sq) {
  return color === WHITE ? rankOf(sq) : 7 - rankOf(sq);
}

class Score {
  constructor() { this.mg = 0; this.eg = 0; }
  add(color, mg, eg = mg) {
    const sign = color === WHITE ? 1 : -1;
    this.mg += sign * mg;
    this.eg += sign * eg;
  }
  tapered(phase) {
    return Math.round((this.mg * phase + this.eg * (MAX_PHASE - phase)) / MAX_PHASE);
  }
}

function evaluateMaterialAndPst(pos, score) {
  for (let sq = 0; sq < 64; sq++) {
    const piece = pos.squares[sq];
    if (piece === 0) continue;
    const type = pieceType(piece);
    const color = piece > 0 ? WHITE : BLACK;
    score.add(
      color,
      MATERIAL_MG[type] + pstValue(PST_MG[type], color, sq),
      MATERIAL_EG[type] + pstValue(PST_EG[type], color, sq),
    );
  }
}

function evaluateMobility(pos, score, pawnAttacks) {
  for (const color of [WHITE, BLACK]) {
    const own = pos.occ[color];
    const enemyPawnAttacks = pawnAttacks[opponent(color)];
    const safe = ~own & ~enemyPawnAttacks;
    const bb = pos.bb[color];
    for (const sq of squaresOf(bb[KNIGHT])) {
      const n = popcount(KNIGHT_ATTACK_BB[sq] & safe);
      score.add(color, MOBILITY[KNIGHT][0] * n, MOBILITY[KNIGHT][1] * n);
    }
    for (const sq of squaresOf(bb[BISHOP])) {
      const n = popcount(bishopAttacks(sq, pos.occAll) & safe);
      score.add(color, MOBILITY[BISHOP][0] * n, MOBILITY[BISHOP][1] * n);
    }
    for (const sq of squaresOf(bb[ROOK])) {
      const n = popcount(rookAttacks(sq, pos.occAll) & safe);
      score.add(color, MOBILITY[ROOK][0] * n, MOBILITY[ROOK][1] * n);
    }
    for (const sq of squaresOf(bb[QUEEN])) {
      const n = popcount(queenAttacks(sq, pos.occAll) & safe);
      score.add(color, MOBILITY[QUEEN][0] * n, MOBILITY[QUEEN][1] * n);
    }
  }
}

function evaluatePieces(pos, score, pawnAttacks) {
  for (const color of [WHITE, BLACK]) {
    const them = opponent(color);
    const bb = pos.bb[color];
    const ownPawns = bb[PAWN];
    const enemyPawns = pos.bb[them][PAWN];

    // Bishop pair.
    if (popcount(bb[BISHOP]) >= 2) score.add(color, 30, 50);

    // Knight outposts: advanced, supported by a pawn, and no enemy pawn
    // can chase it away from an adjacent file ahead of it.
    for (const sq of squaresOf(bb[KNIGHT])) {
      const rel = relativeRank(color, sq);
      const supported = (pawnAttacks[color] & (1n << BigInt(sq))) !== 0n;
      const chaseable = (PASSED_MASK[color][sq] & enemyPawns) !== 0n
        && (enemyPawns & (FILE_BB[Math.max(0, fileOf(sq) - 1)]
          | FILE_BB[Math.min(7, fileOf(sq) + 1)])) !== 0n;
      if (rel >= 3 && supported && !chaseable) score.add(color, 22, 12);
      else if (rel >= 3 && supported) score.add(color, 10, 6);
    }

    // Rooks: open / semi-open files, 7th rank, connected rooks.
    const rookSquares = [...squaresOf(bb[ROOK])];
    for (const sq of rookSquares) {
      const file = fileOf(sq);
      const ownPawnOnFile = (ownPawns & FILE_BB[file]) !== 0n;
      const enemyPawnOnFile = (enemyPawns & FILE_BB[file]) !== 0n;
      if (!ownPawnOnFile && !enemyPawnOnFile) score.add(color, 25, 12);
      else if (!ownPawnOnFile) score.add(color, 12, 6);
      if (relativeRank(color, sq) === 6) score.add(color, 20, 25);
    }
    if (rookSquares.length >= 2) {
      const [a, b] = rookSquares;
      if (fileOf(a) === fileOf(b) || rankOf(a) === rankOf(b)) {
        score.add(color, 8, 8);
      }
    }

    // Queen developed too early while minor pieces sleep at home is
    // mildly discouraged via PST already; penalise queen on the enemy
    // half with no support in the opening only through mobility tempo.
  }
}

function evaluatePawns(pos, score) {
  for (const color of [WHITE, BLACK]) {
    const them = opponent(color);
    const ownPawns = pos.bb[color][PAWN];
    const enemyPawns = pos.bb[them][PAWN];
    const pawnFiles = new Array(8).fill(0);
    for (const sq of squaresOf(ownPawns)) pawnFiles[fileOf(sq)]++;

    // Pawn islands: contiguous groups of files containing pawns.
    let islands = 0;
    let inIsland = false;
    for (let f = 0; f < 8; f++) {
      if (pawnFiles[f] > 0 && !inIsland) { islands++; inIsland = true; }
      if (pawnFiles[f] === 0) inIsland = false;
    }
    if (islands > 1) score.add(color, -8 * (islands - 1), -12 * (islands - 1));

    for (const sq of squaresOf(ownPawns)) {
      const file = fileOf(sq);
      const rel = relativeRank(color, sq);
      // Doubled.
      if (pawnFiles[file] > 1) score.add(color, -12, -18);
      // Isolated: no friendly pawn on a neighbouring file.
      const neighbours = (file > 0 ? pawnFiles[file - 1] : 0)
        + (file < 7 ? pawnFiles[file + 1] : 0);
      if (neighbours === 0) score.add(color, -14, -16);
      // Passed: no enemy pawn ahead on this or adjacent files.
      if ((PASSED_MASK[color][sq] & enemyPawns) === 0n) {
        score.add(color, PASSED_MG[rel], PASSED_EG[rel]);
        // Supported passer / king proximity in the endgame.
        const ownKingDist = chebyshev(pos.kingSq[color], sq);
        const enemyKingDist = chebyshev(pos.kingSq[them], sq);
        score.add(color, 0, (enemyKingDist - ownKingDist) * 4 * Math.max(0, rel - 2));
        // Rook/queen behind a passed pawn.
        const behind = color === WHITE ? sq - 8 : sq + 8;
        if (behind >= 0 && behind < 64) {
          const behindPiece = Math.abs(pos.squares[behind]);
          const behindColor = pos.squares[behind] > 0 ? WHITE : BLACK;
          if ((behindPiece === ROOK || behindPiece === QUEEN)
              && pos.squares[behind] !== 0 && behindColor === color) {
            score.add(color, 12, 18);
          }
        }
      }
      // Connected: defended by another pawn.
      const defenders = color === WHITE
        ? [sq - 9, sq - 7].filter((s, i) => s >= 0
            && fileOf(s) === file + (i === 0 ? -1 : 1))
        : [sq + 7, sq + 9].filter((s, i) => s < 64
            && fileOf(s) === file + (i === 0 ? -1 : 1));
      const pawnPiece = color === WHITE ? PAWN : -PAWN;
      if (defenders.some((s) => pos.squares[s] === pawnPiece)) {
        score.add(color, 6 + rel * 2, 8 + rel * 3);
      }
      // Blocked central pawn cramping bishops is left to mobility; a
      // pawn one step from promotion that is blockaded still threatens.
      if (rel === 6) score.add(color, 10, 20);
    }
  }
}

function evaluateKingSafety(pos, score, phase) {
  if (phase === 0) return;
  for (const color of [WHITE, BLACK]) {
    const them = opponent(color);
    const kingSq = pos.kingSq[color];
    const kingFile = fileOf(kingSq);
    const ownPawns = pos.bb[color][PAWN];
    const enemyPawns = pos.bb[them][PAWN];

    // Pawn shield: friendly pawns on the three squares in front of the
    // king (and the rank in front of those, worth half).
    const forward = color === WHITE ? 8 : -8;
    let shield = 0;
    for (const df of [-1, 0, 1]) {
      const f = kingFile + df;
      if (f < 0 || f > 7) continue;
      const front = kingSq + forward + df;
      if (front >= 0 && front < 64
          && pos.squares[front] === (color === WHITE ? PAWN : -PAWN)) {
        shield += 12;
      } else if ((ownPawns & FILE_BB[f]) !== 0n) {
        shield += 5; // pawn somewhere on that file still helps a bit
      }
    }
    // Only relevant while queens/rooks are around; scale by phase at
    // taper time by putting it all in the middlegame component.
    score.add(color, shield, 0);

    // Open files adjacent to / on the king.
    for (const df of [-1, 0, 1]) {
      const f = kingFile + df;
      if (f < 0 || f > 7) continue;
      const ownOnFile = (ownPawns & FILE_BB[f]) !== 0n;
      const enemyOnFile = (enemyPawns & FILE_BB[f]) !== 0n;
      if (!ownOnFile && !enemyOnFile) score.add(color, df === 0 ? -22 : -12, 0);
      else if (!ownOnFile) score.add(color, df === 0 ? -14 : -7, 0);
    }

    // Attackers in the king zone, weighted; danger grows quadratically.
    const zone = KING_ATTACK_BB[kingSq] | (1n << BigInt(kingSq));
    let attackUnits = 0;
    let attackers = 0;
    const enemyBb = pos.bb[them];
    const countAttacks = (type, attackFn) => {
      for (const sq of squaresOf(enemyBb[type])) {
        if ((attackFn(sq) & zone) !== 0n) {
          attackUnits += ATTACK_WEIGHT[type];
          attackers++;
        }
      }
    };
    countAttacks(KNIGHT, (sq) => KNIGHT_ATTACK_BB[sq]);
    countAttacks(BISHOP, (sq) => bishopAttacks(sq, pos.occAll));
    countAttacks(ROOK, (sq) => rookAttacks(sq, pos.occAll));
    countAttacks(QUEEN, (sq) => queenAttacks(sq, pos.occAll));
    if (attackers >= 2) {
      const danger = Math.min(180, attackUnits * attackUnits * 2);
      score.add(color, -danger, -Math.floor(danger / 4));
    }
    // Enemy queen still on the board makes everything above scarier.
    if (enemyBb[QUEEN] === 0n) score.add(color, 18, 0);
  }
}

// When one side is up decisive material and the other king is nearly bare,
// reward pushing that king to the edge/corner and approaching with ours.
// Without this, search can shuffle forever in won KQ-vs-K endings.
function evaluateMopup(pos, score, phase) {
  if (phase > 6) return;
  const material = [WHITE, BLACK].map((color) => {
    let total = 0;
    for (let type = PAWN; type <= QUEEN; type++) {
      total += MATERIAL_EG[type] * popcount(pos.bb[color][type]);
    }
    return total;
  });
  for (const color of [WHITE, BLACK]) {
    const them = opponent(color);
    if (material[color] - material[them] < 450) continue;
    if (pos.bb[them][PAWN] !== 0n) continue;
    const enemyKing = pos.kingSq[them];
    const centerDistance = Math.max(
      Math.abs(fileOf(enemyKing) - 3.5),
      Math.abs(rankOf(enemyKing) - 3.5),
    );
    const kingDistance = chebyshev(pos.kingSq[color], enemyKing);
    score.add(color, 0, Math.round(centerDistance * 14) + (7 - kingDistance) * 6);
  }
}

// Detailed breakdown, useful for tests and debugging UIs.
export function evaluateDetailed(pos) {
  const phase = gamePhase(pos);
  const pawnAttacks = [
    pawnAttackSet(WHITE, pos.bb[WHITE][PAWN]),
    pawnAttackSet(BLACK, pos.bb[BLACK][PAWN]),
  ];
  const parts = {};
  const run = (name, fn) => {
    const s = new Score();
    fn(s);
    parts[name] = { mg: s.mg, eg: s.eg, tapered: s.tapered(phase) };
    return s;
  };
  const total = new Score();
  const accumulate = (s) => { total.mg += s.mg; total.eg += s.eg; };
  accumulate(run("materialPst", (s) => evaluateMaterialAndPst(pos, s)));
  accumulate(run("mobility", (s) => evaluateMobility(pos, s, pawnAttacks)));
  accumulate(run("pieces", (s) => evaluatePieces(pos, s, pawnAttacks)));
  accumulate(run("pawns", (s) => evaluatePawns(pos, s)));
  accumulate(run("kingSafety", (s) => evaluateKingSafety(pos, s, phase)));
  accumulate(run("mopup", (s) => evaluateMopup(pos, s, phase)));
  const tempo = pos.turn === WHITE ? TEMPO : -TEMPO;
  parts.tempo = { mg: tempo, eg: tempo, tapered: tempo };
  total.mg += tempo;
  total.eg += tempo;
  return {
    score: hasInsufficientMaterial(pos) ? 0 : total.tapered(phase),
    mg: total.mg,
    eg: total.eg,
    phase,
    parts,
  };
}

export function evaluate(pos) {
  if (hasInsufficientMaterial(pos)) return 0;
  // Fast path for search: same terms as evaluateDetailed, no breakdown
  // objects allocated per node.
  const phase = gamePhase(pos);
  const pawnAttacks = [
    pawnAttackSet(WHITE, pos.bb[WHITE][PAWN]),
    pawnAttackSet(BLACK, pos.bb[BLACK][PAWN]),
  ];
  const total = new Score();
  evaluateMaterialAndPst(pos, total);
  evaluateMobility(pos, total, pawnAttacks);
  evaluatePieces(pos, total, pawnAttacks);
  evaluatePawns(pos, total);
  evaluateKingSafety(pos, total, phase);
  evaluateMopup(pos, total, phase);
  const tempo = pos.turn === WHITE ? TEMPO : -TEMPO;
  total.mg += tempo;
  total.eg += tempo;
  return total.tapered(phase);
}

// Score from the side-to-move's perspective (negamax convention).
export function evaluateForTurn(pos) {
  const score = evaluate(pos);
  return pos.turn === WHITE ? score : -score;
}

// Rough win-probability-ish mapping for display (sigmoid on centipawns).
export function centipawnsToWinPercent(cp) {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
