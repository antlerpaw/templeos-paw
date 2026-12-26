// Position: mailbox + bitboards + incremental Zobrist hash, with
// make/unmake, FEN in/out, repetition tracking and validation.
//
// The undo stack stores everything needed to restore the exact previous
// state (captured piece, castling rights, ep square, clocks, hash), so
// unmakeMove is a pure inverse of makeMove — search and perft lean on that.

import { BIT } from "./bitboard.mjs";
import {
  BISHOP, BLACK, CASTLE_BLACK_KING, CASTLE_BLACK_QUEEN, CASTLE_MASK,
  CASTLE_WHITE_KING, CASTLE_WHITE_QUEEN, EMPTY, KING, KNIGHT, PAWN,
  PIECE_GLYPHS, PIECE_LETTERS, QUEEN, ROOK, SQ, START_FEN, WHITE,
  fileOf, makePiece, makeSquare, opponent, parseSquare, pieceColor,
  pieceType, rankOf, squareName,
} from "./constants.mjs";
import {
  FLAG_CASTLE_KING, FLAG_CASTLE_QUEEN, FLAG_DOUBLE_PUSH, FLAG_EN_PASSANT,
  moveFlags, moveFrom, movePromotion, moveTo,
} from "./move.mjs";
import {
  CASTLING_KEY, EP_FILE_KEY, PIECE_KEY, SIDE_KEY, computeHash, epKey,
} from "./zobrist.mjs";
import { isSquareAttacked } from "./movegen.mjs";

const FEN_PIECES = {
  p: -PAWN, n: -KNIGHT, b: -BISHOP, r: -ROOK, q: -QUEEN, k: -KING,
  P: PAWN, N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING,
};

export class Position {
  constructor(fen = START_FEN) {
    this.squares = new Int8Array(64);
    this.bb = [new Array(7).fill(0n), new Array(7).fill(0n)];
    this.occ = [0n, 0n];
    this.occAll = 0n;
    this.kingSq = [SQ.e1, SQ.e8];
    this.turn = WHITE;
    this.castling = 0;
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.hash = 0n;
    this.undoStack = [];
    this.repetitions = new Map();
    if (fen) this.setFen(fen);
  }

  static fromFen(fen) {
    return new Position(fen);
  }
  static start() {
    return new Position(START_FEN);
  }
  static empty() {
    const pos = new Position(null);
    pos.repetitions.set(pos.hash, 1);
    return pos;
  }

  clone() {
    const pos = new Position(null);
    pos.squares.set(this.squares);
    pos.bb = [this.bb[WHITE].slice(), this.bb[BLACK].slice()];
    pos.occ = this.occ.slice();
    pos.occAll = this.occAll;
    pos.kingSq = this.kingSq.slice();
    pos.turn = this.turn;
    pos.castling = this.castling;
    pos.ep = this.ep;
    pos.halfmove = this.halfmove;
    pos.fullmove = this.fullmove;
    pos.hash = this.hash;
    pos.repetitions = new Map(this.repetitions);
    return pos;
  }

  // ---- low-level piece placement (keeps mailbox/bitboards in sync) ----
  addPiece(piece, sq) {
    const color = pieceColor(piece);
    const type = pieceType(piece);
    this.squares[sq] = piece;
    this.bb[color][type] |= BIT[sq];
    this.occ[color] |= BIT[sq];
    this.occAll |= BIT[sq];
    if (type === KING) this.kingSq[color] = sq;
  }
  removePiece(sq) {
    const piece = this.squares[sq];
    if (piece === EMPTY) return EMPTY;
    const color = pieceColor(piece);
    const type = pieceType(piece);
    this.squares[sq] = EMPTY;
    this.bb[color][type] &= ~BIT[sq];
    this.occ[color] &= ~BIT[sq];
    this.occAll &= ~BIT[sq];
    return piece;
  }
  pieceAt(sq) { return this.squares[sq]; }
  pieceAtName(name) { return this.squares[parseSquare(name)]; }
  colorAt(sq) {
    const piece = this.squares[sq];
    return piece === EMPTY ? null : pieceColor(piece);
  }
  countPieces(color, type) {
    let bb = this.bb[color][type];
    let n = 0;
    while (bb) { bb &= bb - 1n; n++; }
    return n;
  }

  // Rebuild bitboards/king squares from the mailbox (FEN load, tests).
  rebuildBitboards() {
    this.bb = [new Array(7).fill(0n), new Array(7).fill(0n)];
    this.occ = [0n, 0n];
    this.occAll = 0n;
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.squares[sq];
      if (piece === EMPTY) continue;
      const color = pieceColor(piece);
      this.bb[color][pieceType(piece)] |= BIT[sq];
      this.occ[color] |= BIT[sq];
      this.occAll |= BIT[sq];
      if (pieceType(piece) === KING) this.kingSq[color] = sq;
    }
  }

  // ---- FEN ----
  setFen(fen) {
    if (typeof fen !== "string") throw new Error("FEN must be a string");
    const fields = fen.trim().split(/\s+/);
    if (fields.length < 2 || fields.length > 6) {
      throw new Error(`invalid FEN (field count): ${fen}`);
    }
    const [placement, active, castlingField = "-", epField = "-",
      halfmoveField = "0", fullmoveField = "1"] = fields;
    const rows = placement.split("/");
    if (rows.length !== 8) throw new Error(`invalid FEN (ranks): ${fen}`);
    this.squares.fill(EMPTY);
    for (let row = 0; row < 8; row++) {
      const rank = 7 - row;
      let file = 0;
      for (const ch of rows[row]) {
        if (ch >= "1" && ch <= "8") {
          file += ch.charCodeAt(0) - 48;
        } else if (ch in FEN_PIECES) {
          if (file > 7) throw new Error(`invalid FEN (rank overflow): ${fen}`);
          this.squares[makeSquare(file, rank)] = FEN_PIECES[ch];
          file++;
        } else {
          throw new Error(`invalid FEN (piece '${ch}'): ${fen}`);
        }
      }
      if (file !== 8) throw new Error(`invalid FEN (rank width): ${fen}`);
    }
    if (active !== "w" && active !== "b") {
      throw new Error(`invalid FEN (active colour): ${fen}`);
    }
    this.turn = active === "w" ? WHITE : BLACK;
    this.castling = 0;
    if (castlingField !== "-") {
      for (const ch of castlingField) {
        if (ch === "K") this.castling |= CASTLE_WHITE_KING;
        else if (ch === "Q") this.castling |= CASTLE_WHITE_QUEEN;
        else if (ch === "k") this.castling |= CASTLE_BLACK_KING;
        else if (ch === "q") this.castling |= CASTLE_BLACK_QUEEN;
        else throw new Error(`invalid FEN (castling '${ch}'): ${fen}`);
      }
    }
    if (epField === "-") {
      this.ep = -1;
    } else {
      this.ep = parseSquare(epField);
      const expectedRank = this.turn === WHITE ? 5 : 2;
      if (rankOf(this.ep) !== expectedRank) {
        throw new Error(`invalid FEN (en-passant square): ${fen}`);
      }
    }
    this.halfmove = Number.parseInt(halfmoveField, 10);
    this.fullmove = Number.parseInt(fullmoveField, 10);
    if (!Number.isInteger(this.halfmove) || this.halfmove < 0
        || !Number.isInteger(this.fullmove) || this.fullmove < 1) {
      throw new Error(`invalid FEN (move counters): ${fen}`);
    }
    this.rebuildBitboards();
    const errors = this.validate();
    if (errors.length) throw new Error(`invalid position: ${errors.join("; ")}`);
    this.hash = computeHash(this);
    this.undoStack = [];
    this.repetitions = new Map([[this.hash, 1]]);
    return this;
  }

  toFen() {
    const rows = [];
    for (let rank = 7; rank >= 0; rank--) {
      let row = "";
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const piece = this.squares[makeSquare(file, rank)];
        if (piece === EMPTY) {
          empty++;
          continue;
        }
        if (empty) { row += String(empty); empty = 0; }
        const letter = PIECE_LETTERS[pieceType(piece)];
        row += piece > 0 ? letter : letter.toLowerCase();
      }
      if (empty) row += String(empty);
      rows.push(row);
    }
    let castling = "";
    if (this.castling & CASTLE_WHITE_KING) castling += "K";
    if (this.castling & CASTLE_WHITE_QUEEN) castling += "Q";
    if (this.castling & CASTLE_BLACK_KING) castling += "k";
    if (this.castling & CASTLE_BLACK_QUEEN) castling += "q";
    return [
      rows.join("/"),
      this.turn === WHITE ? "w" : "b",
      castling || "-",
      this.ep >= 0 ? squareName(this.ep) : "-",
      String(this.halfmove),
      String(this.fullmove),
    ].join(" ");
  }

  // Position identity without move counters (book / repetition key).
  fenKey() {
    return this.toFen().split(" ").slice(0, 4).join(" ");
  }

  // Structural sanity checks.  Returns a list of problems (empty = sane).
  // Deliberately does not require the side *not* to move to be out of
  // check to be reported separately — that is included, since such a
  // position can never arise from legal play.
  validate() {
    const errors = [];
    let whiteKings = 0;
    let blackKings = 0;
    const counts = [new Array(7).fill(0), new Array(7).fill(0)];
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.squares[sq];
      if (piece === EMPTY) continue;
      const type = pieceType(piece);
      const color = pieceColor(piece);
      counts[color][type]++;
      if (piece === KING) whiteKings++;
      if (piece === -KING) blackKings++;
      if (type === PAWN && (rankOf(sq) === 0 || rankOf(sq) === 7)) {
        errors.push(`pawn on back rank at ${squareName(sq)}`);
      }
    }
    if (whiteKings !== 1) errors.push(`expected 1 white king, found ${whiteKings}`);
    if (blackKings !== 1) errors.push(`expected 1 black king, found ${blackKings}`);
    for (const color of [WHITE, BLACK]) {
      if (counts[color][PAWN] > 8) {
        errors.push(`too many ${color === WHITE ? "white" : "black"} pawns`);
      }
      const total = counts[color].reduce((a, b) => a + b, 0);
      if (total > 16) errors.push("too many pieces for one side");
    }
    if (whiteKings === 1 && blackKings === 1) {
      const wk = this.kingSq[WHITE];
      const bk = this.kingSq[BLACK];
      if (Math.abs(fileOf(wk) - fileOf(bk)) <= 1
          && Math.abs(rankOf(wk) - rankOf(bk)) <= 1) {
        errors.push("kings are adjacent");
      }
    }
    // Castling rights must match king/rook placement.
    const castleChecks = [
      [CASTLE_WHITE_KING, SQ.e1, KING, SQ.h1, ROOK],
      [CASTLE_WHITE_QUEEN, SQ.e1, KING, SQ.a1, ROOK],
      [CASTLE_BLACK_KING, SQ.e8, -KING, SQ.h8, -ROOK],
      [CASTLE_BLACK_QUEEN, SQ.e8, -KING, SQ.a8, -ROOK],
    ];
    for (const [right, kingSq, king, rookSq, rook] of castleChecks) {
      if (this.castling & right) {
        if (this.squares[kingSq] !== king || this.squares[rookSq] !== rook) {
          errors.push("castling right without king/rook in place");
        }
      }
    }
    if (whiteKings === 1 && blackKings === 1
        && isSquareAttacked(this, this.kingSq[opponent(this.turn)], this.turn)) {
      errors.push("side not to move is in check");
    }
    if (this.ep >= 0) {
      const pawnSq = this.ep + (this.turn === WHITE ? -8 : 8);
      const expectedPawn = makePiece(opponent(this.turn), PAWN);
      if (this.squares[this.ep] !== EMPTY
          || this.squares[pawnSq] !== expectedPawn) {
        errors.push("en-passant square without the pawn that double-pushed");
      }
    }
    return errors;
  }

  // ---- make / unmake ----
  // Applies a (pseudo-)legal packed move.  Legality (own king safety) is
  // the generator's concern; this only checks the move is coherent.
  makeMove(move) {
    const from = moveFrom(move);
    const to = moveTo(move);
    const promotion = movePromotion(move);
    const flags = moveFlags(move);
    const us = this.turn;
    const them = opponent(us);
    const piece = this.squares[from];
    if (piece === EMPTY || pieceColor(piece) !== us) {
      throw new Error(`no ${us === WHITE ? "white" : "black"} piece on ${squareName(from)}`);
    }
    const type = pieceType(piece);
    const capturedSq = (flags & FLAG_EN_PASSANT)
      ? to + (us === WHITE ? -8 : 8)
      : to;
    const captured = this.squares[capturedSq];
    if (captured !== EMPTY && pieceColor(captured) === us) {
      throw new Error(`cannot capture own piece on ${squareName(to)}`);
    }
    if (promotion && type !== PAWN) {
      throw new Error("only pawns can promote");
    }
    this.undoStack.push({
      move,
      captured,
      capturedSq,
      castling: this.castling,
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      hash: this.hash,
      nullMove: false,
    });

    // Hash out the state components that are about to change.
    let hash = this.hash ^ SIDE_KEY ^ CASTLING_KEY[this.castling]
      ^ epKey(this.squares, this.turn, this.ep);

    if (captured !== EMPTY) {
      hash ^= PIECE_KEY[them][pieceType(captured)][capturedSq];
      this.removePiece(capturedSq);
    }
    hash ^= PIECE_KEY[us][type][from];
    this.removePiece(from);
    const placedType = promotion || type;
    hash ^= PIECE_KEY[us][placedType][to];
    this.addPiece(makePiece(us, placedType), to);

    if (flags & (FLAG_CASTLE_KING | FLAG_CASTLE_QUEEN)) {
      const home = us === WHITE ? 0 : 56;
      const rookFrom = (flags & FLAG_CASTLE_KING) ? home + 7 : home;
      const rookTo = (flags & FLAG_CASTLE_KING) ? home + 5 : home + 3;
      hash ^= PIECE_KEY[us][ROOK][rookFrom] ^ PIECE_KEY[us][ROOK][rookTo];
      this.removePiece(rookFrom);
      this.addPiece(makePiece(us, ROOK), rookTo);
    }

    this.castling &= CASTLE_MASK[from] & CASTLE_MASK[to];
    this.ep = (flags & FLAG_DOUBLE_PUSH) ? (from + to) / 2 : -1;
    this.halfmove = (type === PAWN || captured !== EMPTY)
      ? 0
      : this.halfmove + 1;
    if (us === BLACK) this.fullmove++;
    this.turn = them;

    hash ^= CASTLING_KEY[this.castling]
      ^ epKey(this.squares, this.turn, this.ep);
    this.hash = hash;
    this.repetitions.set(hash, (this.repetitions.get(hash) || 0) + 1);
    return move;
  }

  unmakeMove() {
    const undo = this.undoStack.pop();
    if (!undo) throw new Error("no move to take back");
    // The position we are leaving stops counting towards repetition.
    const count = this.repetitions.get(this.hash) || 0;
    if (count <= 1) this.repetitions.delete(this.hash);
    else this.repetitions.set(this.hash, count - 1);

    this.turn = opponent(this.turn);
    const us = this.turn;
    if (undo.nullMove) {
      this.castling = undo.castling;
      this.ep = undo.ep;
      this.halfmove = undo.halfmove;
      this.fullmove = undo.fullmove;
      this.hash = undo.hash;
      return undo.move;
    }
    const { move, captured, capturedSq } = undo;
    const from = moveFrom(move);
    const to = moveTo(move);
    const promotion = movePromotion(move);
    const flags = moveFlags(move);

    if (flags & (FLAG_CASTLE_KING | FLAG_CASTLE_QUEEN)) {
      const home = us === WHITE ? 0 : 56;
      const rookFrom = (flags & FLAG_CASTLE_KING) ? home + 7 : home;
      const rookTo = (flags & FLAG_CASTLE_KING) ? home + 5 : home + 3;
      this.removePiece(rookTo);
      this.addPiece(makePiece(us, ROOK), rookFrom);
    }
    const placed = this.removePiece(to);
    const originalType = promotion ? PAWN : pieceType(placed);
    this.addPiece(makePiece(us, originalType), from);
    if (captured !== EMPTY) this.addPiece(captured, capturedSq);

    this.castling = undo.castling;
    this.ep = undo.ep;
    this.halfmove = undo.halfmove;
    this.fullmove = undo.fullmove;
    this.hash = undo.hash;
    return move;
  }

  // Null move for null-move pruning in search: pass the turn, clear ep.
  makeNullMove() {
    this.undoStack.push({
      move: 0,
      captured: EMPTY,
      capturedSq: -1,
      castling: this.castling,
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      hash: this.hash,
      nullMove: true,
    });
    let hash = this.hash ^ SIDE_KEY ^ epKey(this.squares, this.turn, this.ep);
    this.ep = -1;
    this.halfmove++;
    if (this.turn === BLACK) this.fullmove++;
    this.turn = opponent(this.turn);
    this.hash = hash;
    this.repetitions.set(hash, (this.repetitions.get(hash) || 0) + 1);
  }

  repetitionCount() {
    return this.repetitions.get(this.hash) || 0;
  }
  isThreefoldRepetition() {
    return this.repetitionCount() >= 3;
  }
  isFiftyMoveDraw() {
    return this.halfmove >= 100;
  }

  // Mirror the position vertically and swap colours (evaluation tests,
  // data augmentation).  Returns a new Position.
  mirrored() {
    const pos = Position.empty();
    pos.squares.fill(EMPTY);
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.squares[sq];
      if (piece !== EMPTY) pos.squares[sq ^ 56] = -piece;
    }
    pos.turn = opponent(this.turn);
    pos.castling = 0;
    if (this.castling & CASTLE_WHITE_KING) pos.castling |= CASTLE_BLACK_KING;
    if (this.castling & CASTLE_WHITE_QUEEN) pos.castling |= CASTLE_BLACK_QUEEN;
    if (this.castling & CASTLE_BLACK_KING) pos.castling |= CASTLE_WHITE_KING;
    if (this.castling & CASTLE_BLACK_QUEEN) pos.castling |= CASTLE_WHITE_QUEEN;
    pos.ep = this.ep >= 0 ? this.ep ^ 56 : -1;
    pos.halfmove = this.halfmove;
    pos.fullmove = this.fullmove;
    pos.rebuildBitboards();
    pos.hash = computeHash(pos);
    pos.repetitions = new Map([[pos.hash, 1]]);
    return pos;
  }

  toAscii({ unicode = false } = {}) {
    const lines = [];
    for (let rank = 7; rank >= 0; rank--) {
      let line = `${rank + 1} `;
      for (let file = 0; file < 8; file++) {
        const piece = this.squares[makeSquare(file, rank)];
        if (piece === EMPTY) {
          line += ". ";
        } else if (unicode) {
          const glyphs = piece > 0 ? PIECE_GLYPHS.white : PIECE_GLYPHS.black;
          line += `${glyphs[pieceType(piece)]} `;
        } else {
          const letter = PIECE_LETTERS[pieceType(piece)];
          line += `${piece > 0 ? letter : letter.toLowerCase()} `;
        }
      }
      lines.push(line.trimEnd());
    }
    lines.push("  a b c d e f g h");
    lines.push(this.toFen());
    return lines.join("\n");
  }
}

export { EP_FILE_KEY, START_FEN };
