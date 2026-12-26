// High-level API: `Chess` (a game you can play / replay / annotate) and
// `Engine` (book + search best-move service).  Everything below this layer
// works in packed moves and positions; this layer speaks SAN/UCI/objects.

import { OpeningBook, defaultBook } from "./book.mjs";
import { Position } from "./board.mjs";
import { BLACK, START_FEN, WHITE } from "./constants.mjs";
import { evaluate, evaluateDetailed } from "./evaluate.mjs";
import {
  gameStatus, generateLegal, isInCheck, legalMovesFrom,
} from "./movegen.mjs";
import { describeMove, moveToUci } from "./move.mjs";
import { perft, perftDivide } from "./perft.mjs";
import { PgnGame, formatPgn, parsePgn } from "./pgn.mjs";
import { moveToSan, parseMoveInput } from "./san.mjs";
import { Searcher } from "./search.mjs";

export class Chess {
  constructor(fen = START_FEN) {
    this.startFen = fen;
    this.position = new Position(fen);
    this.history = []; // {move, san, uci, fenBefore, fenAfter}
    this.headers = {};
    this.comments = [];
  }

  static fromPgn(text) {
    const game = parsePgn(text);
    const chess = new Chess(game.startFen);
    chess.headers = { ...game.headers };
    for (const san of game.sans) chess.move(san);
    chess.comments = game.comments.slice();
    return chess;
  }

  fen() { return this.position.toFen(); }
  turn() { return this.position.turn === WHITE ? "w" : "b"; }
  board() { return this.position; }
  ascii(options) { return this.position.toAscii(options); }
  hash() { return this.position.hash; }

  legalMoves({ verbose = false, from = null } = {}) {
    let moves = generateLegal(this.position);
    if (from != null) {
      const fromSq = typeof from === "string"
        ? "abcdefgh".indexOf(from[0]) + 8 * (Number(from[1]) - 1)
        : from;
      moves = moves.filter((m) => (m & 63) === fromSq);
    }
    if (!verbose) return moves.map((m) => moveToSan(this.position, m));
    return moves.map((m) => ({
      ...describeMove(this.position, m),
      san: moveToSan(this.position, m),
    }));
  }

  // Play a move given as SAN, UCI, packed int, or {from,to,promotion}.
  // Returns a verbose description including SAN; throws if illegal.
  move(input) {
    const move = parseMoveInput(this.position, input);
    const san = moveToSan(this.position, move);
    const described = { ...describeMove(this.position, move), san };
    const fenBefore = this.fen();
    this.position.makeMove(move);
    this.history.push({
      move,
      san,
      uci: described.uci,
      fenBefore,
      fenAfter: this.fen(),
    });
    this.comments.push(null);
    return described;
  }

  undo() {
    const last = this.history.pop();
    if (!last) return null;
    this.position.unmakeMove();
    this.comments.pop();
    return last;
  }

  reset(fen = START_FEN) {
    this.startFen = fen;
    this.position = new Position(fen);
    this.history = [];
    this.comments = [];
    return this;
  }

  loadFen(fen) { return this.reset(fen); }

  status() { return gameStatus(this.position); }
  inCheck() { return isInCheck(this.position); }
  isCheckmate() { return this.status().checkmate; }
  isStalemate() { return this.status().stalemate; }
  isDraw() { return this.status().draw; }
  isGameOver() { return this.status().over; }
  result() { return this.status().result; }

  // SAN/UCI history lists.
  sans() { return this.history.map((h) => h.san); }
  uciMoves() { return this.history.map((h) => h.uci); }
  moves({ verbose = false } = {}) {
    return verbose ? this.history.slice() : this.sans();
  }

  setHeader(key, value) {
    this.headers[key] = value;
    return this;
  }
  setComment(text, ply = this.history.length - 1) {
    if (ply >= 0) this.comments[ply] = text;
    return this;
  }

  pgn({ wrap = 80 } = {}) {
    return formatPgn({
      headers: this.headers,
      sans: this.sans(),
      comments: this.comments,
      result: this.result(),
      startFen: this.startFen,
      wrap,
    });
  }
  loadPgn(text) {
    const fresh = Chess.fromPgn(text);
    this.startFen = fresh.startFen;
    this.position = fresh.position;
    this.history = fresh.history;
    this.headers = fresh.headers;
    this.comments = fresh.comments;
    return this;
  }

  perft(depth) { return perft(this.position, depth); }
  perftDivide(depth) { return perftDivide(this.position, depth); }
  evaluate() { return evaluate(this.position); }
  evaluateDetailed() { return evaluateDetailed(this.position); }

  // Clone the whole game (position + history) for analysis branches.
  clone() {
    const chess = new Chess(this.startFen);
    chess.position = this.position.clone();
    // Rebuild undo stack by replaying so undo() works on the clone too.
    chess.position = new Position(this.startFen);
    for (const h of this.history) chess.position.makeMove(h.move);
    chess.history = this.history.slice();
    chess.headers = { ...this.headers };
    chess.comments = this.comments.slice();
    return chess;
  }
}

export class Engine {
  constructor({ hashMb = 16, useBook = true, book = null, bookSeed = null } = {}) {
    this.searcher = new Searcher({ hashMb });
    this.useBook = useBook;
    this.book = book || (useBook ? defaultBook() : null);
    this.bookSeed = bookSeed;
    this.bookRngState = bookSeed;
  }

  setHashMb(mb) { this.searcher.tt.resize(mb); }
  clearHash() { this.searcher.clear(); }
  newGame() { this.searcher.clear(); }

  // Accepts a FEN string, a Position, or a Chess game.  Returns the
  // search result plus {fromBook, san, opening} annotations.  The input
  // position is left exactly as it was found.
  bestMove(input, options = {}) {
    const pos = Engine.toPosition(input);
    if (this.useBook && options.useBook !== false && this.book) {
      const entry = this.book.choose(pos, {
        seed: options.bookSeed ?? this.bookSeed,
        bestOnly: options.bookBestOnly,
      });
      if (entry) {
        return {
          bestMove: entry.move,
          bestMoveUci: entry.uci,
          san: moveToSan(pos, entry.move),
          score: null,
          scoreType: "book",
          mateIn: null,
          pv: [entry.move],
          pvUci: [entry.uci],
          depth: 0,
          selDepth: 0,
          nodes: 0,
          nps: 0,
          timeMs: 0,
          fromBook: true,
          opening: entry.names[0] || null,
          fen: pos.toFen(),
        };
      }
    }
    const result = this.searcher.search(pos, options);
    return {
      ...result,
      san: result.bestMove ? moveToSan(pos, result.bestMove) : null,
      fromBook: false,
      opening: this.book?.nameForPosition(pos)?.name || null,
    };
  }

  // MultiPV analysis lines (never from book: analysis wants scores).
  analyze(input, options = {}) {
    const pos = Engine.toPosition(input);
    const lines = this.searcher.searchMultiPv(pos, {
      depth: 12,
      multipv: 3,
      ...options,
    });
    return lines.map((line) => ({
      ...line,
      san: line.bestMove ? moveToSan(pos, line.bestMove) : null,
      pvSan: Engine.pvToSan(pos, line.pv),
      fromBook: false,
    }));
  }

  static pvToSan(pos, pv) {
    const sans = [];
    let played = 0;
    for (const move of pv) {
      if (!generateLegal(pos).includes(move)) break;
      sans.push(moveToSan(pos, move));
      pos.makeMove(move);
      played++;
    }
    for (let i = 0; i < played; i++) pos.unmakeMove();
    return sans;
  }

  static toPosition(input) {
    if (typeof input === "string") return new Position(input);
    if (input instanceof Chess) return input.position;
    if (input instanceof Position) return input;
    if (input && input.position instanceof Position) return input.position;
    throw new Error("expected a FEN string, Position, or Chess game");
  }
}

export { OpeningBook, PgnGame, BLACK, WHITE, legalMovesFrom, moveToUci };
