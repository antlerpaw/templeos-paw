// Opening book: a set of named main lines replayed into a position-keyed
// map of weighted candidate moves.  Building the book replays every line
// through the legal move generator, so an illegal book move fails loudly
// at construction instead of at the board.
//
// Choice among candidates is weighted-random with a seedable RNG, which
// gives variety between games while staying reproducible in tests.

import { Position } from "./board.mjs";
import { START_FEN } from "./constants.mjs";
import { generateLegal } from "./movegen.mjs";
import { moveToUci } from "./move.mjs";
import { parseUciMove } from "./san.mjs";
import { epIsUsable, mulberry32 } from "./zobrist.mjs";

// [name, ECO, weight, UCI moves].  Weights are relative: main lines of
// popular openings outweigh sidelines when several lines share a position.
export const OPENING_LINES = [
  ["Ruy Lopez, Morphy Defence", "C70", 10, "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8"],
  ["Ruy Lopez, Berlin Defence", "C65", 8, "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5 d1d8 e8d8"],
  ["Ruy Lopez, Exchange Variation", "C69", 5, "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f7f6 d2d4 e5d4 f3d4 c6c5 d4b3 d8d1 f1d1 c8g4"],
  ["Italian Game, Giuoco Piano", "C50", 9, "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 a7a6 c4b3 c5a7 e1g1 d7d6"],
  ["Evans Gambit", "C51", 4, "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4 e5d4 e1g1 d7d6 c3d4 a5b6"],
  ["Scotch Game", "C45", 6, "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 b1c3 f8b4 d4c6 b7c6 f1d3 d7d5 e4d5 c6d5 e1g1 e8g8"],
  ["Petrov's Defence", "C42", 6, "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3 b8c6 e1g1 f8e7 c2c4 c6b4"],
  ["Philidor Defence", "C41", 4, "e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7 f1c4 f8e7 e1g1 e8g8 a2a4 c7c6"],
  ["Vienna Game", "C29", 4, "e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4 g1f3 b8c6 d1e2 e4c3 d2c3 c8g4 c1f4 d8d7"],
  ["King's Gambit Accepted", "C33", 4, "e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4 f3e5 g8f6 d2d4 d7d6 e5d3 f6e4 c1f4 f8g7"],
  ["Sicilian Defence, Najdorf Variation", "B90", 10, "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3 f8e7 f2f3 e8g8 d1d2 c8e6"],
  ["Sicilian Defence, Dragon Variation", "B70", 7, "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f2f3 e8g8 d1d2 b8c6 f1c4 c8d7 e1c1 a8c8"],
  ["Sicilian Defence, Classical Variation", "B56", 6, "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 d7d6 c1g5 e7e6 d1d2 a7a6 e1c1 c8d7"],
  ["Sicilian Defence, Sveshnikov Variation", "B33", 6, "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6 c1g5 a7a6 b5a3 b7b5 c3d5 f8e7 g5f6 e7f6 c2c3 e8g8"],
  ["Sicilian Defence, Alapin Variation", "B22", 5, "e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3 b8c6 c3d4 d7d6 f1c4 d5b6 c4b3 d6e5 d4d5 c6a5"],
  ["French Defence, Winawer Variation", "C15", 7, "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3 g8e7 g1f3 b8c6 a3a4 d8a5"],
  ["French Defence, Steinitz Variation", "C11", 6, "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7 f2f4 c7c5 g1f3 b8c6 c1e3 c5d4 f3d4 f8c5"],
  ["French Defence, Tarrasch Variation", "C03", 5, "e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5 d8d5 g1f3 c5d4 f1c4 d5d6 e1g1 g8f6 d2b3 b8c6"],
  ["Caro-Kann Defence, Classical Variation", "B18", 7, "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6 g1f3 b8d7 h4h5 g6h7 f1d3 h7d3 d1d3 e7e6"],
  ["Caro-Kann Defence, Advance Variation", "B12", 6, "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 b8d7 e1g1 g8e7 b1d2 c6c5 c2c3 e7c6"],
  ["Scandinavian Defence", "B01", 5, "e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c7c6 f1c4 c8f5 c1d2 e7e6 d1e2 f8b4 e1c1 b8d7"],
  ["Pirc Defence", "B07", 5, "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f2f4 f8g7 g1f3 e8g8 f1d3 b8a6 e1g1 c7c5"],
  ["Alekhine's Defence", "B03", 4, "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 d6e5 f3e5 c7c6 f1e2 c8f5 e1g1 e7e6 c2c4 d5b6 b1c3 f8e7"],
  ["Queen's Gambit Declined, Orthodox Defence", "D63", 8, "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 h7h6 g5h4 b7b6 c4d5 f6d5 h4e7 d8e7"],
  ["Queen's Gambit Accepted", "D20", 6, "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6 d1e2 b7b5 c4b3 c8b7"],
  ["Queen's Gambit Declined, Exchange Variation", "D35", 6, "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 c7c6 e2e3 f8e7 f1d3 b8d7 d1c2 e8g8"],
  ["Slav Defence", "D10", 7, "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5 e2e3 e7e6 f1c4 f8b4 e1g1 b8d7"],
  ["Catalan Opening", "E04", 7, "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8 e1g1 d5c4 d1c2 a7a6 c2c4 b7b5 c4c2 c8b7"],
  ["Nimzo-Indian Defence", "E32", 7, "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2 e8g8 a2a3 b4c3 c2c3 b7b6 c1g5 c8b7 e2e3 d7d6"],
  ["King's Indian Defence", "E97", 7, "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6 d4d5 c6e7 f3e1 f6d7 c1e3 f7f5"],
  ["Grünfeld Defence", "D85", 6, "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7 f1c4 c7c5 g1e2 b8c6 c1e3 e8g8"],
  ["Dutch Defence", "A90", 5, "d2d4 f7f5 g2g3 g8f6 f1g2 e7e6 c2c4 d7d5 g1f3 c7c6 e1g1 f8d6 b2b3 d8e7 c1b2 e8g8"],
  ["London System", "D02", 7, "d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 c7c5 c2c3 b8c6 b1d2 f8d6 f4g3 e8g8 f1d3 b7b6"],
  ["Trompowsky Attack", "A45", 4, "d2d4 g8f6 c1g5 f6e4 g5h4 c7c5 f2f3 g7g5 h4f2 c5d4 e2e3 b8c6"],
  ["English Opening", "A20", 6, "c2c4 e7e5 b1c3 g8f6 g2g3 d7d5 c4d5 f6d5 f1g2 d5b6 g1f3 b8c6 e1g1 f8e7 d2d3 e8g8"],
  ["English Opening, Four Knights Variation", "A28", 5, "c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 d7d5 c4d5 f6d5 f1g2 d5b6 e1g1 f8e7 d2d3 e8g8"],
  ["Réti Opening", "A09", 5, "g1f3 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 e1g1 e8g8 b2b3 c7c5 c1b2 b8c6 e2e3 d5d4 e3d4 c5d4"],
  ["Bird's Opening", "A03", 3, "f2f4 d7d5 g1f3 g8f6 e2e3 g7g6 b2b3 f8g7 c1b2 e8g8 f1e2 c7c5 e1g1 b8c6"],
].map(([name, eco, weight, moves]) => ({
  name, eco, weight, moves: moves.split(" "),
}));

// Normalised position key: an en-passant square that no pawn can use does
// not distinguish positions (same convention as the Zobrist hash).
export function positionKey(pos) {
  const [placement, turn, castling, ep] = pos.fenKey().split(" ");
  const epField = ep !== "-" && epIsUsable(pos.squares, pos.turn, pos.ep)
    ? ep
    : "-";
  return `${placement} ${turn} ${castling} ${epField}`;
}

export class OpeningBook {
  constructor(lines = OPENING_LINES) {
    this.lines = [];
    this.entries = new Map(); // key -> Map(uci -> {move, uci, weight, names})
    this.namesByKey = new Map(); // key -> {name, eco, ply}
    for (const line of lines) this.addLine(line);
  }

  addLine({ name, eco = "", weight = 1, moves }) {
    const line = { name, eco, weight, moves: [...moves] };
    this.lines.push(line);
    const pos = new Position(START_FEN);
    moves.forEach((uci, ply) => {
      const key = positionKey(pos);
      const move = parseUciMove(pos, uci); // throws if the line is illegal
      if (!this.entries.has(key)) this.entries.set(key, new Map());
      const byUci = this.entries.get(key);
      const existing = byUci.get(uci);
      if (existing) {
        existing.weight += weight;
        if (!existing.names.includes(name)) existing.names.push(name);
      } else {
        byUci.set(uci, { move, uci, weight, names: [name] });
      }
      const known = this.namesByKey.get(key);
      if (!known || ply > known.ply) {
        this.namesByKey.set(key, { name, eco, ply });
      }
      pos.makeMove(move);
    });
    const finalKey = positionKey(pos);
    const known = this.namesByKey.get(finalKey);
    if (!known || moves.length > known.ply) {
      this.namesByKey.set(finalKey, { name, eco, ply: moves.length });
    }
    return line;
  }

  get size() { return this.entries.size; }
  get lineCount() { return this.lines.length; }

  // Candidate book moves for `pos`, heaviest first.  Each entry's packed
  // move is re-validated against the current legal list.
  entriesFor(pos) {
    const byUci = this.entries.get(positionKey(pos));
    if (!byUci) return [];
    const legal = generateLegal(pos);
    const legalByUci = new Map(legal.map((m) => [moveToUci(m), m]));
    return [...byUci.values()]
      .filter((entry) => legalByUci.has(entry.uci))
      .map((entry) => ({ ...entry, move: legalByUci.get(entry.uci) }))
      .sort((a, b) => b.weight - a.weight);
  }

  has(pos) {
    return this.entriesFor(pos).length > 0;
  }

  // Weighted-random choice; pass {seed} for reproducibility or {rng}.
  // With {bestOnly:true} always returns the heaviest (main-line) move.
  choose(pos, { rng = null, seed = null, bestOnly = false } = {}) {
    const entries = this.entriesFor(pos);
    if (entries.length === 0) return null;
    if (bestOnly) return entries[0];
    const random = rng || (seed != null ? mulberry32(seed) : Math.random);
    const total = entries.reduce((sum, e) => sum + e.weight, 0);
    let roll = random() * total;
    for (const entry of entries) {
      roll -= entry.weight;
      if (roll < 0) return entry;
    }
    return entries[entries.length - 1];
  }

  // Longest book line that is a prefix of the played UCI moves.
  identify(uciMoves) {
    let best = null;
    for (const line of this.lines) {
      let matched = 0;
      while (matched < line.moves.length
          && matched < uciMoves.length
          && line.moves[matched] === uciMoves[matched]) {
        matched++;
      }
      if (matched === 0) continue;
      if (!best || matched > best.ply) {
        best = { name: line.name, eco: line.eco, ply: matched, line };
      }
    }
    return best;
  }

  nameForPosition(pos) {
    return this.namesByKey.get(positionKey(pos)) || null;
  }
}

let sharedBook = null;
export function defaultBook() {
  if (!sharedBook) sharedBook = new OpeningBook();
  return sharedBook;
}
