// PGN import/export.
//
// The parser handles the parts of real-world PGN that matter for replaying
// games: tag pairs, move numbers (including "1..." black-to-move starts),
// brace and semicolon comments, NAGs ($1, !, ?), nested variations (skipped
// for the mainline but counted), results, and SetUp/FEN tags for games that
// do not start from the initial position.

import { Position } from "./board.mjs";
import { START_FEN, WHITE } from "./constants.mjs";
import { moveToUci } from "./move.mjs";
import { moveToSan, parseSan, parseUciMove } from "./san.mjs";

const RESULTS = new Set(["1-0", "0-1", "1/2-1/2", "*"]);
const SEVEN_TAG_ROSTER = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];

export function escapeTagValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
export function unescapeTagValue(value) {
  return value.replace(/\\(.)/g, "$1");
}

// Split a PGN text that may contain several games into individual chunks.
// A new game starts at a tag pair that follows movetext of a previous game.
export function splitPgnGames(text) {
  const games = [];
  let current = [];
  let sawMovetext = false;
  for (const line of String(text).split(/\r?\n/)) {
    const isTag = /^\s*\[[A-Za-z0-9_]+\s+"/.test(line);
    if (isTag && sawMovetext) {
      games.push(current.join("\n").trim());
      current = [];
      sawMovetext = false;
    }
    if (!isTag && line.trim() !== "") sawMovetext = true;
    current.push(line);
  }
  const last = current.join("\n").trim();
  if (last) games.push(last);
  return games.filter(Boolean);
}

// Tokenise movetext into SAN tokens, comments and results.
function tokenizeMovetext(text) {
  const tokens = [];
  let i = 0;
  let variationDepth = 0;
  let variations = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      const end = text.indexOf("}", i);
      const comment = text.slice(i + 1, end < 0 ? text.length : end).trim();
      if (variationDepth === 0 && comment) tokens.push({ type: "comment", text: comment });
      i = end < 0 ? text.length : end + 1;
    } else if (ch === ";") {
      const end = text.indexOf("\n", i);
      const comment = text.slice(i + 1, end < 0 ? text.length : end).trim();
      if (variationDepth === 0 && comment) tokens.push({ type: "comment", text: comment });
      i = end < 0 ? text.length : end + 1;
    } else if (ch === "(") {
      if (variationDepth === 0) variations++;
      variationDepth++;
      i++;
    } else if (ch === ")") {
      variationDepth = Math.max(0, variationDepth - 1);
      i++;
    } else if (/\s/.test(ch)) {
      i++;
    } else {
      let j = i;
      while (j < text.length && !/[\s(){};]/.test(text[j])) j++;
      const word = text.slice(i, j);
      i = j;
      if (variationDepth > 0) continue;
      if (/^\d+\.(\.\.)?$/.test(word)) continue; // move number
      const glued = word.match(/^(\d+)\.(\.\.)?(.+)$/); // "1.e4" / "1...e5"
      const token = glued ? glued[3] : word;
      if (/^\$\d+$/.test(token)) {
        tokens.push({ type: "nag", value: Number(token.slice(1)) });
      } else if (RESULTS.has(token)) {
        tokens.push({ type: "result", text: token });
      } else if (token) {
        tokens.push({ type: "san", text: token });
      }
    }
  }
  return { tokens, variations };
}

export class PgnGame {
  constructor({ headers = {}, sans = [], comments = [], result = "*",
    startFen = START_FEN, variations = 0 } = {}) {
    this.headers = headers;
    this.sans = sans; // mainline SAN, as written / generated
    this.comments = comments; // parallel to sans; string or null, plus preface at [-1] key
    this.result = result;
    this.startFen = startFen;
    this.variations = variations;
  }

  // Replay the mainline, returning packed moves and the final position.
  replay() {
    const pos = new Position(this.startFen);
    const moves = [];
    for (const san of this.sans) {
      const move = parseSan(pos, san);
      moves.push(move);
      pos.makeMove(move);
    }
    return { moves, position: pos, finalFen: pos.toFen() };
  }

  uciMoves() {
    return this.replay().moves.map(moveToUci);
  }

  toPgn({ wrap = 80 } = {}) {
    return formatPgn({
      headers: { ...this.headers, Result: this.result },
      sans: this.sans,
      comments: this.comments,
      result: this.result,
      startFen: this.startFen,
      wrap,
    });
  }
}

export function parsePgn(text) {
  const headers = {};
  const movetextLines = [];
  for (const line of String(text).split(/\r?\n/)) {
    const tag = line.match(/^\s*\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]\s*$/);
    if (tag && movetextLines.every((l) => l.trim() === "")) {
      headers[tag[1]] = unescapeTagValue(tag[2]);
    } else {
      movetextLines.push(line);
    }
  }
  const { tokens, variations } = tokenizeMovetext(movetextLines.join("\n"));
  const sans = [];
  const comments = [];
  let result = headers.Result || "*";
  let pendingComment = null;
  for (const token of tokens) {
    if (token.type === "san") {
      sans.push(token.text.replace(/[!?]+$/, ""));
      comments.push(pendingComment);
      pendingComment = null;
    } else if (token.type === "comment") {
      // A comment after a move annotates that move; before any move it is
      // kept as the preface (index -1 via a property on the array).
      if (sans.length > 0 && comments[comments.length - 1] === null
          && pendingComment === null) {
        comments[comments.length - 1] = token.text;
      } else {
        pendingComment = pendingComment
          ? `${pendingComment} ${token.text}`
          : token.text;
      }
    } else if (token.type === "result") {
      result = token.text;
    }
  }
  const startFen = headers.FEN && headers.SetUp === "1"
    ? headers.FEN
    : headers.FEN || START_FEN;
  const game = new PgnGame({
    headers, sans, comments, result, startFen, variations,
  });
  if (pendingComment && sans.length === 0) comments.preface = pendingComment;
  return game;
}

export function parsePgnGames(text) {
  return splitPgnGames(text).map(parsePgn);
}

// Format headers + SAN list as PGN.  Move numbering respects a black-to-
// move start position ("1... e5" style with the right fullmove number).
export function formatPgn({ headers = {}, sans = [], comments = [],
  result = "*", startFen = START_FEN, wrap = 80 } = {}) {
  const start = new Position(startFen);
  const merged = { ...headers };
  if (startFen !== START_FEN) {
    merged.SetUp = "1";
    merged.FEN = startFen;
  }
  const orderedKeys = [
    ...SEVEN_TAG_ROSTER.filter((k) => k in merged),
    ...Object.keys(merged).filter((k) => !SEVEN_TAG_ROSTER.includes(k)),
  ];
  const lines = orderedKeys.map(
    (key) => `[${key} "${escapeTagValue(merged[key])}"]`,
  );
  if (lines.length) lines.push("");

  const words = [];
  let moveNumber = start.fullmove;
  let turn = start.turn;
  sans.forEach((san, index) => {
    if (turn === WHITE) words.push(`${moveNumber}.`);
    else if (index === 0) words.push(`${moveNumber}...`);
    words.push(san);
    const comment = comments[index];
    if (comment) words.push(`{${comment.replace(/[{}]/g, "")}}`);
    if (turn === WHITE) turn = 1;
    else { turn = WHITE; moveNumber++; }
  });
  words.push(result);

  let line = "";
  for (const word of words) {
    if (line && line.length + 1 + word.length > wrap) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.join("\n") + "\n";
}

// Generate PGN by replaying packed/UCI moves from a start position,
// producing canonical SAN (with +/#) regardless of the input notation.
export function movesToPgn({ startFen = START_FEN, moves = [], headers = {},
  result = "*", comments = [] } = {}) {
  const pos = new Position(startFen);
  const sans = [];
  for (const input of moves) {
    const move = typeof input === "number"
      ? input
      : parseSanOrUci(pos, input);
    sans.push(moveToSan(pos, move));
    pos.makeMove(move);
  }
  return formatPgn({ headers, sans, comments, result, startFen });
}

function parseSanOrUci(pos, input) {
  if (/^[a-h][1-8][a-h][1-8][nbrq]?$/i.test(input)) {
    try {
      return parseUciMove(pos, input);
    } catch {
      return parseSan(pos, input);
    }
  }
  return parseSan(pos, input);
}
