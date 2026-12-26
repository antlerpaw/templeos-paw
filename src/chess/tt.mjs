// Transposition table: fixed-size, power-of-two, depth-preferred
// replacement with an age/generation counter so entries from previous
// searches are evicted first.
//
// Mate scores are stored relative to the root (adjusted by ply on store
// and probe) so a mate found deep in one line reads correctly when the
// same position is reached at a different depth in another line.

export const TT_EXACT = 0;
export const TT_LOWER = 1; // score is a lower bound (failed high)
export const TT_UPPER = 2; // score is an upper bound (failed low)

export const MATE_SCORE = 100000;
export const MATE_THRESHOLD = MATE_SCORE - 1000;

export function isMateScore(score) {
  return Math.abs(score) > MATE_THRESHOLD;
}
// Plies to mate from a mate score (positive = side to move mates).
export function mateInPlies(score) {
  return MATE_SCORE - Math.abs(score);
}
export function mateInMoves(score) {
  const plies = mateInPlies(score);
  return Math.ceil(plies / 2) * Math.sign(score);
}

function toTtScore(score, ply) {
  if (score > MATE_THRESHOLD) return score + ply;
  if (score < -MATE_THRESHOLD) return score - ply;
  return score;
}
function fromTtScore(score, ply) {
  if (score > MATE_THRESHOLD) return score - ply;
  if (score < -MATE_THRESHOLD) return score + ply;
  return score;
}

const ENTRY_BYTES_ESTIMATE = 32;

export class TranspositionTable {
  constructor(sizeMb = 16) {
    this.resize(sizeMb);
    this.generation = 0;
  }

  resize(sizeMb) {
    const wanted = Math.max(1024, Math.floor((sizeMb * 1024 * 1024) / ENTRY_BYTES_ESTIMATE));
    let size = 1;
    while (size * 2 <= wanted) size *= 2;
    this.size = size;
    this.mask = BigInt(size - 1);
    this.entries = new Array(size).fill(null);
    this.filled = 0;
  }

  clear() {
    this.entries.fill(null);
    this.filled = 0;
    this.generation = 0;
  }

  newSearch() {
    this.generation = (this.generation + 1) & 0xff;
  }

  index(hash) {
    return Number(hash & this.mask);
  }

  // Returns {depth, flag, score, move} with mate score adjusted to `ply`,
  // or null on a miss / key mismatch.
  probe(hash, ply = 0) {
    const entry = this.entries[this.index(hash)];
    if (!entry || entry.key !== hash) return null;
    return {
      depth: entry.depth,
      flag: entry.flag,
      score: fromTtScore(entry.score, ply),
      move: entry.move,
    };
  }

  // The stored best move for ordering, regardless of depth (0 if none).
  probeMove(hash) {
    const entry = this.entries[this.index(hash)];
    return entry && entry.key === hash ? entry.move : 0;
  }

  store(hash, depth, flag, score, move, ply = 0) {
    const idx = this.index(hash);
    const existing = this.entries[idx];
    if (existing && existing.key === hash) {
      // Same position: keep the deeper search, but always refresh the
      // move if this search found one.
      if (depth < existing.depth && flag !== TT_EXACT) {
        if (move) existing.move = move;
        existing.generation = this.generation;
        return;
      }
    } else if (existing
        && existing.generation === this.generation
        && depth < existing.depth - 2) {
      // Depth-preferred: don't let a shallow node evict a deep entry
      // from the current search.
      return;
    }
    if (!existing) this.filled++;
    this.entries[idx] = {
      key: hash,
      depth,
      flag,
      score: toTtScore(score, ply),
      move: move || (existing && existing.key === hash ? existing.move : 0),
      generation: this.generation,
    };
  }

  // Permille full, for UCI `info hashfull`.
  hashfull() {
    const sample = Math.min(this.size, 1000);
    let used = 0;
    for (let i = 0; i < sample; i++) {
      const entry = this.entries[i];
      if (entry && entry.generation === this.generation) used++;
    }
    return Math.round((used / sample) * 1000);
  }
}
