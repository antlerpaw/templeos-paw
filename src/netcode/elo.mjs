// ELO rating + leaderboard for multiplayer snake.
// Free-for-all matches are decomposed into pairwise comparisons by
// placement; K shrinks as a player gains experience and grows for
// provisional players, so new snakes settle quickly and veterans are stable.

export const DEFAULT_RATING = 1200;
export const RATING_FLOOR = 100;

export const TIERS = Object.freeze([
  { name: 'Sata Andagi', min: 2200 },
  { name: 'Diamond', min: 2000 },
  { name: 'Platinum', min: 1800 },
  { name: 'Gold', min: 1600 },
  { name: 'Silver', min: 1400 },
  { name: 'Bronze', min: 1200 },
  { name: 'Egg', min: 0 },
]);

export function tierForRating(rating) {
  for (const tier of TIERS) if (rating >= tier.min) return tier.name;
  return 'Egg';
}

export function expectedScore(ratingA, ratingB) {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export function kFactor(player) {
  const games = player.games ?? 0;
  const rating = player.rating ?? DEFAULT_RATING;
  if (games < 10) return 64;
  if (games < 30) return 48;
  if (rating >= 2200) return 16;
  if (rating >= 1800) return 24;
  return 32;
}

// One 1v1 update. scoreA is 1 (A wins), 0.5 (draw) or 0 (B wins).
// Returns new ratings; does not mutate.
export function eloUpdate(ratingA, ratingB, scoreA, kA = 32, kB = 32) {
  if (![0, 0.5, 1].includes(scoreA)) throw new RangeError('scoreA must be 0, 0.5 or 1');
  const expectedA = expectedScore(ratingA, ratingB);
  const expectedB = 1 - expectedA;
  return {
    ratingA: Math.max(RATING_FLOOR, ratingA + kA * (scoreA - expectedA)),
    ratingB: Math.max(RATING_FLOOR, ratingB + kB * ((1 - scoreA) - expectedB)),
    expectedA,
    deltaA: kA * (scoreA - expectedA),
    deltaB: kB * ((1 - scoreA) - expectedB),
  };
}

// Multiplayer: placements[i] is the finishing place (1 = best) of entrant
// i; equal placements are draws between those entrants. Each entrant's
// delta is the average pairwise delta scaled by (n-1) opponents capped so
// an 8-player win is not worth 7x a duel.
export function multiplayerEloDeltas(entrants) {
  const n = entrants.length;
  if (n < 2) return entrants.map(() => 0);
  const deltas = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const score = entrants[i].placement < entrants[j].placement ? 1
        : entrants[i].placement > entrants[j].placement ? 0 : 0.5;
      const expected = expectedScore(entrants[i].rating, entrants[j].rating);
      deltas[i] += score - expected;
    }
  }
  const scale = Math.min(n - 1, 4) / (n - 1);
  return entrants.map((entrant, i) => kFactor(entrant) * deltas[i] * scale);
}

function freshPlayer(name) {
  return {
    name,
    rating: DEFAULT_RATING,
    peakRating: DEFAULT_RATING,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    topHalf: 0,
    totalPlacement: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastPlayedAt: 0,
    history: [], // {at, rating, placement, delta}
  };
}

export class Leaderboard {
  constructor() {
    this.players = new Map();
    this.matchesPlayed = 0;
    this.headToHead = new Map(); // "a\0b" (a<b) -> {aWins, bWins, draws}
  }

  ensurePlayer(name) {
    const key = String(name);
    if (!this.players.has(key)) this.players.set(key, freshPlayer(key));
    return this.players.get(key);
  }

  getPlayer(name) {
    return this.players.get(String(name)) ?? null;
  }

  get size() {
    return this.players.size;
  }

  // results: [{name, placement}] for one match. Returns per-player deltas
  // in the same order. Ratings are updated simultaneously from pre-match
  // values so ordering inside the array cannot bias the outcome.
  recordMatch(results, at = 0) {
    if (!Array.isArray(results) || results.length < 2) {
      throw new RangeError('recordMatch needs at least 2 entrants');
    }
    const names = results.map((r) => String(r.name));
    if (new Set(names).size !== names.length) throw new RangeError('duplicate entrant in match');
    for (const r of results) {
      if (!Number.isInteger(r.placement) || r.placement < 1 || r.placement > results.length) {
        throw new RangeError(`bad placement ${r.placement} for ${r.name}`);
      }
    }
    const entrants = results.map((r) => {
      const player = this.ensurePlayer(r.name);
      return { name: player.name, rating: player.rating, games: player.games, placement: r.placement };
    });
    const deltas = multiplayerEloDeltas(entrants);
    const bestPlacement = Math.min(...results.map((r) => r.placement));
    const winners = results.filter((r) => r.placement === bestPlacement).length;

    results.forEach((result, i) => {
      const player = this.ensurePlayer(result.name);
      const delta = deltas[i];
      player.rating = Math.max(RATING_FLOOR, player.rating + delta);
      player.peakRating = Math.max(player.peakRating, player.rating);
      player.games++;
      player.totalPlacement += result.placement;
      player.lastPlayedAt = at;
      if (result.placement <= Math.ceil(results.length / 2)) player.topHalf++;
      if (result.placement === bestPlacement && winners === 1) {
        player.wins++;
        player.currentStreak = player.currentStreak > 0 ? player.currentStreak + 1 : 1;
      } else if (result.placement === bestPlacement) {
        player.draws++;
        player.currentStreak = 0;
      } else {
        player.losses++;
        player.currentStreak = player.currentStreak < 0 ? player.currentStreak - 1 : -1;
      }
      player.bestStreak = Math.max(player.bestStreak, player.currentStreak);
      player.history.push({ at, rating: player.rating, placement: result.placement, delta });
      if (player.history.length > 200) player.history.shift();
    });

    for (let i = 0; i < results.length; i++) {
      for (let j = i + 1; j < results.length; j++) {
        this.recordHeadToHead(results[i], results[j]);
      }
    }
    this.matchesPlayed++;
    return results.map((r, i) => ({
      name: String(r.name),
      placement: r.placement,
      delta: deltas[i],
      rating: this.ensurePlayer(r.name).rating,
    }));
  }

  recordHeadToHead(a, b) {
    const [first, second] = String(a.name) < String(b.name) ? [a, b] : [b, a];
    const key = `${first.name}\0${second.name}`;
    if (!this.headToHead.has(key)) this.headToHead.set(key, { aWins: 0, bWins: 0, draws: 0 });
    const record = this.headToHead.get(key);
    if (first.placement < second.placement) record.aWins++;
    else if (first.placement > second.placement) record.bWins++;
    else record.draws++;
  }

  headToHeadBetween(nameA, nameB) {
    const a = String(nameA);
    const b = String(nameB);
    if (a === b) return { wins: 0, losses: 0, draws: 0 };
    const flipped = a > b;
    const key = flipped ? `${b}\0${a}` : `${a}\0${b}`;
    const record = this.headToHead.get(key);
    if (!record) return { wins: 0, losses: 0, draws: 0 };
    return flipped
      ? { wins: record.bWins, losses: record.aWins, draws: record.draws }
      : { wins: record.aWins, losses: record.bWins, draws: record.draws };
  }

  // Sorted view: rating desc, then wins, then fewer games (efficiency),
  // then name, so ordering is total and stable.
  standings({ minGames = 0, limit = Infinity } = {}) {
    const rows = [...this.players.values()]
      .filter((p) => p.games >= minGames)
      .sort((a, b) =>
        b.rating - a.rating
        || b.wins - a.wins
        || a.games - b.games
        || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return rows.slice(0, limit).map((p, i) => ({
      rank: i + 1,
      name: p.name,
      rating: Math.round(p.rating),
      rawRating: p.rating,
      peakRating: Math.round(p.peakRating),
      tier: tierForRating(p.rating),
      games: p.games,
      wins: p.wins,
      losses: p.losses,
      draws: p.draws,
      winRate: p.games ? p.wins / p.games : 0,
      avgPlacement: p.games ? p.totalPlacement / p.games : 0,
      currentStreak: p.currentStreak,
      bestStreak: p.bestStreak,
      provisional: p.games < 10,
    }));
  }

  rankOf(name) {
    const rows = this.standings();
    const row = rows.find((r) => r.name === String(name));
    return row ? row.rank : -1;
  }

  percentileOf(name) {
    const player = this.getPlayer(name);
    if (!player || this.players.size === 0) return 0;
    let below = 0;
    for (const p of this.players.values()) if (p.rating < player.rating) below++;
    return below / this.players.size;
  }

  // Matchmaking helper: opponents whose rating is within `window` of the
  // player's, closest first. Widens automatically if nobody qualifies.
  findOpponents(name, count = 3, window = 150) {
    const player = this.ensurePlayer(name);
    let candidates = [];
    let currentWindow = window;
    while (candidates.length < count && currentWindow <= 2400) {
      candidates = [...this.players.values()]
        .filter((p) => p.name !== player.name && Math.abs(p.rating - player.rating) <= currentWindow)
        .sort((a, b) => Math.abs(a.rating - player.rating) - Math.abs(b.rating - player.rating));
      currentWindow *= 2;
    }
    return candidates.slice(0, count).map((p) => ({
      name: p.name,
      rating: Math.round(p.rating),
      ratingDiff: Math.round(p.rating - player.rating),
      expectedScore: expectedScore(player.rating, p.rating),
    }));
  }

  // Soft season reset: pull everyone halfway back to the default rating,
  // keep career stats, clear streaks.
  applySeasonReset(retention = 0.5) {
    if (retention < 0 || retention > 1) throw new RangeError('retention must be in [0,1]');
    for (const player of this.players.values()) {
      player.rating = DEFAULT_RATING + (player.rating - DEFAULT_RATING) * retention;
      player.currentStreak = 0;
    }
  }

  // Inactivity decay toward the mean for players idle past `graceMs`.
  applyInactivityDecay(nowMs, graceMs, decayPerDay = 2) {
    const dayMs = 86400000;
    for (const player of this.players.values()) {
      const idle = nowMs - player.lastPlayedAt;
      if (idle <= graceMs || player.rating <= DEFAULT_RATING) continue;
      const days = Math.floor((idle - graceMs) / dayMs);
      player.rating = Math.max(DEFAULT_RATING, player.rating - days * decayPerDay);
    }
  }

  toJSON() {
    return {
      version: 1,
      matchesPlayed: this.matchesPlayed,
      players: [...this.players.values()].map((p) => ({ ...p, history: p.history.slice(-50) })),
      headToHead: [...this.headToHead.entries()],
    };
  }

  static fromJSON(data) {
    if (!data || data.version !== 1) throw new RangeError('unsupported leaderboard format');
    const board = new Leaderboard();
    board.matchesPlayed = data.matchesPlayed ?? 0;
    for (const p of data.players ?? []) {
      board.players.set(p.name, { ...freshPlayer(p.name), ...p });
    }
    board.headToHead = new Map(data.headToHead ?? []);
    return board;
  }
}

// Placement points (for season ladders that are not pure ELO): exponential
// decay by place, winner takes a bonus.
export function placementPoints(placement, playerCount) {
  if (placement < 1 || placement > playerCount) throw new RangeError('bad placement');
  const base = Math.round(100 * Math.pow(0.65, placement - 1));
  return placement === 1 ? base + 25 : base;
}
