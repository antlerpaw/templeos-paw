// Search: iterative-deepening negamax with alpha-beta pruning,
// principal-variation search, quiescence, transposition table, null-move
// pruning, late-move reductions, aspiration windows, and move ordering by
// TT move / MVV-LVA+SEE / killers / countermove / history heuristic.
//
// Scores are centipawns from the side-to-move's point of view inside the
// search (negamax convention); the public result converts mate scores to
// "mate in N moves" for display.

import {
  KING, PAWN, PIECE_VALUE, QUEEN, pieceType,
} from "./constants.mjs";
import { evaluateForTurn } from "./evaluate.mjs";
import {
  generateLegal, generateLegalCaptures, hasInsufficientMaterial,
  hasNonPawnMaterial, isInCheck,
} from "./movegen.mjs";
import {
  isCapture, isPromotion, isQuiet, moveFrom, movePromotion, moveTo,
  moveToUci,
} from "./move.mjs";
import { staticExchange } from "./see.mjs";
import { TimeManager } from "./time.mjs";
import {
  MATE_SCORE, MATE_THRESHOLD, TT_EXACT, TT_LOWER, TT_UPPER,
  TranspositionTable, isMateScore, mateInMoves, mateInPlies,
} from "./tt.mjs";

export { MATE_SCORE, isMateScore, mateInMoves };

const INF = 1000000;
const MAX_PLY = 128;

export class Searcher {
  constructor({ hashMb = 16, tt = null } = {}) {
    this.tt = tt || new TranspositionTable(hashMb);
    this.nodes = 0;
    this.selDepth = 0;
    this.stopped = false;
    this.time = new TimeManager();
    this.killers = Array.from({ length: MAX_PLY }, () => [0, 0]);
    this.history = new Int32Array(2 * 64 * 64);
    this.countermove = new Int32Array(2 * 64 * 64);
    this.pvTable = Array.from({ length: MAX_PLY }, () => new Int32Array(MAX_PLY));
    this.pvLength = new Int32Array(MAX_PLY);
  }

  clear() {
    this.tt.clear();
    this.history.fill(0);
    this.countermove.fill(0);
    for (const k of this.killers) { k[0] = 0; k[1] = 0; }
  }

  // ---- move ordering ----
  scoreMoves(pos, moves, ttMove, ply, prevMove) {
    const us = pos.turn;
    const killers = this.killers[Math.min(ply, MAX_PLY - 1)];
    const counter = prevMove
      ? this.countermove[us * 4096 + moveFrom(prevMove) * 64 + moveTo(prevMove)]
      : 0;
    const scored = new Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      let score;
      if (move === ttMove) {
        score = 10000000;
      } else if (isCapture(move)) {
        const victim = pos.squares[moveTo(move)];
        const victimValue = victim !== 0
          ? PIECE_VALUE[pieceType(victim)]
          : PIECE_VALUE[PAWN]; // en passant
        const attackerValue = PIECE_VALUE[pieceType(pos.squares[moveFrom(move)])];
        const see = staticExchange(pos, move);
        // Winning/equal captures first (MVV-LVA), losing captures after
        // quiet moves but still ordered among themselves by SEE.
        score = see >= 0
          ? 5000000 + victimValue * 16 - Math.floor(attackerValue / 16) + see
          : 1000000 + see;
        if (isPromotion(move)) score += PIECE_VALUE[movePromotion(move)];
      } else if (isPromotion(move)) {
        score = 4900000 + PIECE_VALUE[movePromotion(move)];
      } else if (move === killers[0]) {
        score = 4000000;
      } else if (move === killers[1]) {
        score = 3900000;
      } else if (move === counter) {
        score = 3800000;
      } else {
        score = this.history[us * 4096 + moveFrom(move) * 64 + moveTo(move)];
      }
      scored[i] = [score, move];
    }
    return scored;
  }

  // Selection-sort step: bring the best remaining move to position i.
  static pickNext(scored, i) {
    let best = i;
    for (let j = i + 1; j < scored.length; j++) {
      if (scored[j][0] > scored[best][0]) best = j;
    }
    if (best !== i) {
      const tmp = scored[i];
      scored[i] = scored[best];
      scored[best] = tmp;
    }
    return scored[i][1];
  }

  checkStop() {
    if ((this.nodes & 1023) === 0) {
      if (this.time.hardStop() || this.time.nodeLimitReached(this.nodes)) {
        this.stopped = true;
      }
    }
    return this.stopped;
  }

  isDraw(pos, ply) {
    if (pos.halfmove >= 100) return true;
    if (hasInsufficientMaterial(pos)) return true;
    // A second occurrence inside search is scored as a draw: the opponent
    // can force the third, and this stops the engine shuffling into
    // repetition when it is winning.
    if (ply > 0 && pos.repetitionCount() >= 2) return true;
    return false;
  }

  // ---- quiescence ----
  qsearch(pos, alpha, beta, ply) {
    this.nodes++;
    if (ply > this.selDepth) this.selDepth = ply;
    if (this.checkStop()) return 0;
    if (ply > 0 && this.isDraw(pos, ply)) return 0;
    if (ply >= MAX_PLY - 1) return evaluateForTurn(pos);

    const inCheck = isInCheck(pos);
    let best = -INF;
    if (!inCheck) {
      best = evaluateForTurn(pos); // stand pat
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    }
    // In check, every evasion is searched (no stand pat, no pruning):
    // this is what lets the engine see mates just past the horizon.
    const moves = inCheck ? generateLegal(pos) : generateLegalCaptures(pos);
    if (moves.length === 0) {
      return inCheck ? -MATE_SCORE + ply : best;
    }
    const scored = this.scoreMoves(pos, moves, 0, ply, 0);
    for (let i = 0; i < scored.length; i++) {
      const move = Searcher.pickNext(scored, i);
      if (!inCheck && isCapture(move) && !isPromotion(move)) {
        // Delta pruning: even winning the victim cannot raise alpha.
        const victim = pos.squares[moveTo(move)];
        const victimValue = victim !== 0
          ? PIECE_VALUE[pieceType(victim)]
          : PIECE_VALUE[PAWN];
        if (best + victimValue + 200 < alpha) continue;
        // Losing captures are not part of a sane capture sequence.
        if (staticExchange(pos, move) < -50) continue;
      }
      pos.makeMove(move);
      const score = -this.qsearch(pos, -beta, -alpha, ply + 1);
      pos.unmakeMove();
      if (this.stopped) return 0;
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  // ---- main negamax ----
  negamax(pos, depth, alpha, beta, ply, prevMove, allowNull = true) {
    this.pvLength[ply] = ply;
    if (ply > 0) {
      if (this.isDraw(pos, ply)) return 0;
      // Mate-distance pruning: no need to search for a mate slower than
      // one already found, or a loss slower than the fastest forced mate.
      alpha = Math.max(alpha, -MATE_SCORE + ply);
      beta = Math.min(beta, MATE_SCORE - ply - 1);
      if (alpha >= beta) return alpha;
    }
    if (depth <= 0) return this.qsearch(pos, alpha, beta, ply);

    this.nodes++;
    if (ply > this.selDepth) this.selDepth = ply;
    if (this.checkStop()) return 0;

    const inCheck = isInCheck(pos);
    const alphaOrig = alpha;

    // Transposition table probe (not at the root: the root needs a real
    // move list and a PV, and its entry is handled by iterative deepening).
    let ttMove = 0;
    if (ply > 0) {
      const entry = this.tt.probe(pos.hash, ply);
      if (entry) {
        ttMove = entry.move;
        if (entry.depth >= depth) {
          if (entry.flag === TT_EXACT) return entry.score;
          if (entry.flag === TT_LOWER && entry.score >= beta) return entry.score;
          if (entry.flag === TT_UPPER && entry.score <= alpha) return entry.score;
        }
      }
    } else {
      ttMove = this.tt.probeMove(pos.hash);
    }

    const staticEval = inCheck ? null : evaluateForTurn(pos);

    // Null-move pruning: if passing still leaves us >= beta, the position
    // is too good to need a full search.  Skipped in check, in pawn-only
    // endings (zugzwang), and when beta is a mate score.
    if (allowNull && !inCheck && depth >= 3 && beta < MATE_THRESHOLD
        && staticEval >= beta && hasNonPawnMaterial(pos, pos.turn)) {
      const reduction = 3 + Math.floor(depth / 4);
      pos.makeNullMove();
      const score = -this.negamax(
        pos, depth - 1 - reduction, -beta, -beta + 1, ply + 1, 0, false,
      );
      pos.unmakeMove();
      if (this.stopped) return 0;
      if (score >= beta) return isMateScore(score) ? beta : score;
    }

    const moves = generateLegal(pos);
    if (moves.length === 0) {
      return inCheck ? -MATE_SCORE + ply : 0;
    }
    const scored = this.scoreMoves(pos, moves, ttMove, ply, prevMove);
    let best = -INF;
    let bestMove = 0;
    const us = pos.turn;

    for (let i = 0; i < scored.length; i++) {
      const move = Searcher.pickNext(scored, i);
      pos.makeMove(move);
      const givesCheck = isInCheck(pos);
      let score;
      if (i === 0) {
        score = -this.negamax(pos, depth - 1, -beta, -alpha, ply + 1, move);
      } else {
        // Late-move reduction for quiet, non-checking moves tried late.
        let reduction = 0;
        if (depth >= 3 && i >= 3 && !inCheck && !givesCheck && isQuiet(move)) {
          reduction = 1 + Math.floor(
            (Math.log(depth) * Math.log(i)) / 2,
          );
          reduction = Math.min(reduction, depth - 2);
        }
        score = -this.negamax(
          pos, depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, move,
        );
        if (!this.stopped && score > alpha && reduction > 0) {
          score = -this.negamax(
            pos, depth - 1, -alpha - 1, -alpha, ply + 1, move,
          );
        }
        if (!this.stopped && score > alpha && score < beta) {
          score = -this.negamax(pos, depth - 1, -beta, -alpha, ply + 1, move);
        }
      }
      pos.unmakeMove();
      if (this.stopped) return 0;

      if (score > best) {
        best = score;
        bestMove = move;
      }
      if (score > alpha) {
        alpha = score;
        // Record principal variation.
        this.pvTable[ply][ply] = move;
        const childLength = this.pvLength[ply + 1] || ply + 1;
        for (let j = ply + 1; j < childLength; j++) {
          this.pvTable[ply][j] = this.pvTable[ply + 1][j];
        }
        this.pvLength[ply] = childLength;
        if (alpha >= beta) {
          if (isQuiet(move)) this.recordCutoff(us, move, depth, ply, prevMove);
          break;
        }
      }
    }

    if (!this.stopped) {
      const flag = best <= alphaOrig ? TT_UPPER
        : best >= beta ? TT_LOWER
          : TT_EXACT;
      this.tt.store(pos.hash, depth, flag, best, bestMove, ply);
    }
    return best;
  }

  recordCutoff(color, move, depth, ply, prevMove) {
    const killers = this.killers[Math.min(ply, MAX_PLY - 1)];
    if (killers[0] !== move) {
      killers[1] = killers[0];
      killers[0] = move;
    }
    const idx = color * 4096 + moveFrom(move) * 64 + moveTo(move);
    const bonus = depth * depth;
    // Gravity formula keeps history bounded without periodic clearing.
    this.history[idx] += bonus
      - Math.floor((this.history[idx] * Math.abs(bonus)) / 16384);
    if (prevMove) {
      this.countermove[color * 4096 + moveFrom(prevMove) * 64 + moveTo(prevMove)] = move;
    }
  }

  // One root search at a fixed depth/window.  Returns null if aborted
  // before any move completed (caller keeps the previous iteration).
  rootSearch(pos, depth, alpha, beta, excluded = null, preferredMove = 0) {
    const moves = generateLegal(pos)
      .filter((m) => !excluded || !excluded.has(m));
    if (moves.length === 0) return null;
    const ttMove = preferredMove || this.tt.probeMove(pos.hash);
    const scored = this.scoreMoves(pos, moves, ttMove, 0, 0);
    let best = -INF;
    let bestMove = scored.length ? Searcher.pickNext(scored, 0) : 0;
    // pickNext above already placed the favourite first; rewind by
    // treating index 0 as that move in the loop below.
    let completedAny = false;
    const alphaOrig = alpha;
    for (let i = 0; i < scored.length; i++) {
      const move = i === 0 ? bestMove : Searcher.pickNext(scored, i);
      pos.makeMove(move);
      let score;
      if (i === 0) {
        score = -this.negamax(pos, depth - 1, -beta, -alpha, 1, move);
      } else {
        score = -this.negamax(pos, depth - 1, -alpha - 1, -alpha, 1, move);
        if (!this.stopped && score > alpha && score < beta) {
          score = -this.negamax(pos, depth - 1, -beta, -alpha, 1, move);
        }
      }
      pos.unmakeMove();
      if (this.stopped) {
        return completedAny && best > alphaOrig
          ? { bestMove, score: best, partial: true }
          : null;
      }
      completedAny = true;
      if (score > best) {
        best = score;
        bestMove = move;
      }
      if (score > alpha) {
        alpha = score;
        this.pvTable[0][0] = move;
        const childLength = this.pvLength[1] || 1;
        for (let j = 1; j < childLength; j++) {
          this.pvTable[0][j] = this.pvTable[1][j];
        }
        this.pvLength[0] = childLength;
        if (alpha >= beta) break;
      }
    }
    if (!this.stopped) {
      const flag = best <= alphaOrig ? TT_UPPER
        : best >= beta ? TT_LOWER
          : TT_EXACT;
      this.tt.store(pos.hash, depth, flag, best, bestMove, 0);
    }
    return { bestMove, score: best, partial: false };
  }

  // Follow TT best moves from `pos` to reconstruct a PV.  This is more
  // complete than the triangular PV table when TT cutoffs truncated it.
  extractPv(pos, maxLength = 32) {
    const pv = [];
    const seen = new Set();
    while (pv.length < maxLength && !seen.has(pos.hash)) {
      seen.add(pos.hash);
      const move = this.tt.probeMove(pos.hash);
      if (!move) break;
      if (!generateLegal(pos).includes(move)) break;
      pv.push(move);
      pos.makeMove(move);
    }
    for (let i = 0; i < pv.length; i++) pos.unmakeMove();
    return pv;
  }

  pvFromTable() {
    const length = this.pvLength[0] || 0;
    return Array.from(this.pvTable[0].slice(0, length));
  }

  // Main entry point.  options mirror UCI `go`:
  // {depth, movetime, wtime, btime, winc, binc, movestogo, nodes,
  //  infinite, moveOverhead, onInfo}
  search(pos, options = {}) {
    const started = performance.now();
    this.tt.newSearch();
    this.nodes = 0;
    this.selDepth = 0;
    this.stopped = false;
    for (const k of this.killers) { k[0] = 0; k[1] = 0; }
    this.time = TimeManager.allocate(pos.turn, options).start(started);

    const legal = generateLegal(pos);
    if (legal.length === 0) {
      const mate = isInCheck(pos);
      return this.makeResult(pos, {
        bestMove: 0,
        score: mate ? -MATE_SCORE : 0,
        depth: 0,
        pv: [],
        started,
      });
    }

    let bestMove = this.scoreMoves(pos, legal, this.tt.probeMove(pos.hash), 0, 0)
      .sort((a, b) => b[0] - a[0])[0][1];
    let bestScore = evaluateForTurn(pos);
    let completedDepth = 0;
    let pv = [bestMove];
    const maxDepth = Math.min(options.depth ?? 64, MAX_PLY - 2);

    for (let depth = 1; depth <= maxDepth; depth++) {
      if (!this.time.shouldStartIteration(depth)) break;
      let alpha = -INF;
      let beta = INF;
      let window = 25;
      if (depth >= 4 && !isMateScore(bestScore)) {
        alpha = bestScore - window;
        beta = bestScore + window;
      }
      let result = null;
      // Aspiration loop: widen the window on fail-low / fail-high.
      for (;;) {
        this.stopped = false;
        result = this.rootSearch(pos, depth, alpha, beta, null, bestMove);
        if (!result || this.stopped) break;
        if (result.score <= alpha && alpha > -INF) {
          beta = Math.floor((alpha + beta) / 2);
          alpha = Math.max(-INF, alpha - window);
          window *= 4;
          continue;
        }
        if (result.score >= beta && beta < INF) {
          beta = Math.min(INF, beta + window);
          window *= 4;
          continue;
        }
        break;
      }
      if (!result) break; // aborted with nothing usable; keep prior depth
      const changed = result.bestMove !== bestMove;
      bestMove = result.bestMove;
      bestScore = result.score;
      completedDepth = depth;
      const tablePv = this.pvFromTable();
      const ttPv = this.extractPv(pos, depth + 8);
      pv = ttPv.length >= tablePv.length && ttPv[0] === bestMove
        ? ttPv
        : (tablePv[0] === bestMove ? tablePv : [bestMove]);
      if (options.onInfo) {
        options.onInfo(this.makeResult(pos, {
          bestMove, score: bestScore, depth, pv, started,
        }));
      }
      if (this.stopped) break;
      if (isMateScore(bestScore) && depth >= mateInPlies(bestScore)) break;
      if (this.time.nodeLimitReached(this.nodes)) break;
      // Spend a little longer when the best move is unstable, less when
      // the search has settled — always inside the hard deadline.
      if (depth >= 4) this.time.scaleSoft(changed ? 1.4 : 0.85);
    }

    return this.makeResult(pos, {
      bestMove, score: bestScore, depth: completedDepth, pv, started,
    });
  }

  // MultiPV: the top `count` root moves with scores and PVs, best first.
  searchMultiPv(pos, options = {}) {
    const count = Math.max(1, options.multipv ?? options.count ?? 3);
    if (count === 1) return [this.search(pos, options)];
    const started = performance.now();
    this.tt.newSearch();
    this.nodes = 0;
    this.selDepth = 0;
    this.stopped = false;
    this.time = TimeManager.allocate(pos.turn, options).start(started);
    const depth = Math.min(options.depth ?? 12, MAX_PLY - 2);
    const excluded = new Set();
    const lines = [];
    const legalCount = generateLegal(pos).length;
    for (let line = 0; line < Math.min(count, legalCount); line++) {
      // Each subsequent line is searched at the same depth with the
      // already-chosen moves excluded from the root.
      let result = null;
      for (let d = 1; d <= depth; d++) {
        if (d > 1 && !this.time.shouldStartIteration(d)) break;
        this.stopped = false;
        const r = this.rootSearch(pos, d, -INF, INF, excluded, 0);
        if (!r) break;
        result = r;
        if (this.stopped) break;
      }
      if (!result) break;
      excluded.add(result.bestMove);
      const pv = [result.bestMove];
      pos.makeMove(result.bestMove);
      pv.push(...this.extractPv(pos, depth + 8));
      pos.unmakeMove();
      lines.push(this.makeResult(pos, {
        bestMove: result.bestMove,
        score: result.score,
        depth,
        pv,
        started,
      }));
      if (this.stopped) break;
    }
    return lines.sort((a, b) => b.score - a.score);
  }

  makeResult(pos, { bestMove, score, depth, pv, started }) {
    const timeMs = Math.max(0, performance.now() - started);
    const mate = isMateScore(score);
    return {
      bestMove,
      bestMoveUci: bestMove ? moveToUci(bestMove) : null,
      score,
      scoreType: mate ? "mate" : "cp",
      mateIn: mate ? mateInMoves(score) : null,
      pv,
      pvUci: pv.map(moveToUci),
      depth,
      selDepth: this.selDepth,
      nodes: this.nodes,
      nps: timeMs > 0 ? Math.round(this.nodes / (timeMs / 1000)) : 0,
      timeMs: Math.round(timeMs * 10) / 10,
      hashfull: this.tt.hashfull(),
      fen: pos.toFen(),
    };
  }
}

// One-shot convenience wrapper.
export function searchPosition(pos, options = {}) {
  const searcher = new Searcher({ hashMb: options.hashMb ?? 16 });
  return searcher.search(pos, options);
}

export { KING, QUEEN };
