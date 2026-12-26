// SAN (Standard Algebraic Notation) and UCI conversion.
//
// SAN generation needs the legal move list for disambiguation and for the
// check/checkmate suffix; SAN parsing matches the input against generated
// SAN for every legal move, which is slower than a hand parser but cannot
// drift out of sync with the generator.  A tolerant normaliser accepts the
// variations real-world PGNs contain (0-0 vs O-O, missing +, "e8Q", etc.).

import {
  KING, PAWN, PIECE_LETTERS, fileOf, pieceType, rankOf, squareName,
} from "./constants.mjs";
import { generateLegal, isInCheck } from "./movegen.mjs";
import {
  FLAG_CASTLE_KING, FLAG_CASTLE_QUEEN, isCapture, matchMove, moveFlags,
  moveFrom, movePromotion, moveTo, moveToUci, parseUci,
} from "./move.mjs";

// SAN without the +/# suffix (used for matching during parsing).
export function moveToSanCore(pos, move, legalMoves = null) {
  const flags = moveFlags(move);
  if (flags & FLAG_CASTLE_KING) return "O-O";
  if (flags & FLAG_CASTLE_QUEEN) return "O-O-O";
  const from = moveFrom(move);
  const to = moveTo(move);
  const type = pieceType(pos.squares[from]);
  const capture = isCapture(move);
  let san = "";
  if (type === PAWN) {
    if (capture) san += "abcdefgh"[fileOf(from)] + "x";
    san += squareName(to);
    const promo = movePromotion(move);
    if (promo) san += "=" + PIECE_LETTERS[promo];
    return san;
  }
  san += PIECE_LETTERS[type];
  // Disambiguation: other pieces of the same type that can also legally
  // move to `to`.  Prefer file, then rank, then both (FIDE rules).
  const legal = legalMoves || generateLegal(pos);
  const rivals = legal.filter((m) => m !== move
    && moveTo(m) === to
    && pieceType(pos.squares[moveFrom(m)]) === type);
  if (rivals.length > 0) {
    const sameFile = rivals.some((m) => fileOf(moveFrom(m)) === fileOf(from));
    const sameRank = rivals.some((m) => rankOf(moveFrom(m)) === rankOf(from));
    if (!sameFile) san += "abcdefgh"[fileOf(from)];
    else if (!sameRank) san += String(rankOf(from) + 1);
    else san += squareName(from);
  }
  if (capture) san += "x";
  san += squareName(to);
  return san;
}

export function moveToSan(pos, move, legalMoves = null) {
  const core = moveToSanCore(pos, move, legalMoves);
  pos.makeMove(move);
  let suffix = "";
  if (isInCheck(pos)) {
    suffix = generateLegal(pos).length === 0 ? "#" : "+";
  }
  pos.unmakeMove();
  return core + suffix;
}

export function normalizeSan(text) {
  return String(text)
    .trim()
    .replace(/[!?]+$/g, "")
    .replace(/[+#]$/g, "")
    .replace(/^0-0-0$/, "O-O-O")
    .replace(/^0-0$/, "O-O")
    .replace(/=([nbrq])$/i, (_, p) => "=" + p.toUpperCase())
    .replace(/([a-h][18])([NBRQ])$/, "$1=$2"); // e8Q -> e8=Q
}

// Parse SAN in `pos`; returns the packed move or throws with context.
export function parseSan(pos, text) {
  const wanted = normalizeSan(text);
  const legal = generateLegal(pos);
  for (const move of legal) {
    if (moveToSanCore(pos, move, legal) === wanted) return move;
  }
  // Tolerant fallback: some sources write pawn captures without the file
  // ("xd5") or omit disambiguation when it is not needed for a human.
  const loose = legal.filter((move) => {
    const core = moveToSanCore(pos, move, legal);
    return core.replace(/^[a-h]x/, "x") === wanted
      || core.replace(/^([NBRQK])[a-h1-8]{1,2}(x?[a-h][1-8])$/, "$1$2") === wanted;
  });
  if (loose.length === 1) return loose[0];
  throw new Error(`illegal or ambiguous SAN '${text}' in position ${pos.toFen()}`);
}

export function parseUciMove(pos, text) {
  const { from, to, promotion } = parseUci(text);
  const legal = generateLegal(pos);
  // UCI castling is king-from/to (e1g1); some GUIs send king-captures-rook
  // (e1h1, Chess960 style).  Accept both for standard chess too.
  let move = matchMove(legal, from, to, promotion);
  if (!move && pieceType(pos.squares[from]) === KING) {
    const file = fileOf(to);
    if (file === 7) move = matchMove(legal, from, from + 2, 0);
    if (file === 0) move = matchMove(legal, from, from - 2, 0);
  }
  if (!move) {
    throw new Error(`illegal UCI move '${text}' in position ${pos.toFen()}`);
  }
  return move;
}

// Accept SAN, UCI, or a {from,to,promotion} object (squares as names or
// indices, promotion as letter or type).  Returns the packed move.
export function parseMoveInput(pos, input) {
  if (typeof input === "number") {
    if (generateLegal(pos).includes(input)) return input;
    throw new Error(`illegal packed move ${input} in position ${pos.toFen()}`);
  }
  if (typeof input === "string") {
    const text = input.trim();
    if (/^[a-h][1-8][a-h][1-8][nbrq]?$/i.test(text)) {
      try {
        return parseUciMove(pos, text);
      } catch {
        return parseSan(pos, text);
      }
    }
    return parseSan(pos, text);
  }
  if (input && typeof input === "object") {
    const toIndex = (v) => (typeof v === "string"
      ? "abcdefgh".indexOf(v[0]) + 8 * (Number(v[1]) - 1)
      : v);
    const promo = typeof input.promotion === "string"
      ? { n: 2, b: 3, r: 4, q: 5 }[input.promotion.toLowerCase()] || 0
      : input.promotion || 0;
    const move = matchMove(
      generateLegal(pos), toIndex(input.from), toIndex(input.to), promo,
    );
    if (!move) throw new Error(`illegal move ${JSON.stringify(input)}`);
    return move;
  }
  throw new Error(`unsupported move input: ${input}`);
}

export { moveToUci };
