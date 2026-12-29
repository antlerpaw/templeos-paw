import { addStamps, createStampCard } from "./customers.mjs";
import { clamp, roundMoney } from "./rng.mjs";
export function createFryingGame(rng, pieces = 6) {
  const batch = [];
  for (let i = 0; i < pieces; i += 1) {
    batch.push({ id: i + 1, idealSeconds: Math.round(rng.range(42, 68)), size: Math.round(rng.range(34, 52)), turned: false, removedAt: null });
  }
  return { type: "sata-frying", batch, startedAt: 0, oilTemp: 172, score: null };
}
export function fryingStateAt(game, seconds) {
  return game.batch.map((piece) => {
    const ratio = seconds / piece.idealSeconds;
    let stage = "surowe";
    if (ratio >= 1.35) stage = "przypalone";
    else if (ratio >= 1.12) stage = "ciemnozłote";
    else if (ratio >= 0.88) stage = "złote";
    else if (ratio >= 0.55) stage = "jasne";
    return { id: piece.id, ratio: Math.round(ratio * 100) / 100, stage, color: colorForRatio(ratio) };
  });
}
export function colorForRatio(ratio) {
  if (ratio < 0.4) return "#f7e3b0";
  if (ratio < 0.7) return "#f2c879";
  if (ratio < 0.9) return "#e8a94e";
  if (ratio <= 1.12) return "#d98a2b";
  if (ratio <= 1.35) return "#a85f1d";
  return "#5e3512";
}
export function turnPiece(game, pieceId, seconds) {
  const piece = game.batch.find((item) => item.id === pieceId);
  if (!piece) return { ok: false, reason: "no-piece" };
  piece.turned = true;
  piece.turnedAt = seconds;
  const timing = Math.abs(seconds - piece.idealSeconds / 2);
  return { ok: true, pieceId, timingError: Math.round(timing), good: timing <= 8 };
}
export function finishFrying(game, seconds) {
  let total = 0;
  const pieces = game.batch.map((piece) => {
    const ratio = seconds / piece.idealSeconds;
    const distance = Math.abs(1 - ratio);
    let points = clamp(100 - distance * 180, 0, 100);
    if (piece.turned) points += 6;
    if (ratio > 1.35) points *= 0.35;
    points = Math.round(clamp(points, 0, 106));
    total += points;
    piece.removedAt = seconds;
    return { id: piece.id, ratio: Math.round(ratio * 100) / 100, points, stage: fryingStateAt(game, seconds).find((s) => s.id === piece.id).stage };
  });
  const average = Math.round(total / game.batch.length);
  game.score = average;
  return { score: average, grade: gradeForScore(average), pieces, rewardStamps: average >= 90 ? 3 : average >= 75 ? 2 : average >= 55 ? 1 : 0 };
}
export function gradeForScore(score) {
  if (score >= 95) return "S";
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 52) return "C";
  return "D";
}
export function createLatteArtGame(pattern = "jelonek") {
  const patterns = {
    jelonek: { points: [[0.5, 0.42], [0.38, 0.3], [0.62, 0.3], [0.44, 0.55], [0.56, 0.55], [0.5, 0.68]], difficulty: 1.25 },
    cloud: { points: [[0.32, 0.52], [0.45, 0.4], [0.6, 0.42], [0.7, 0.55], [0.5, 0.62]], difficulty: 0.9 },
    heart: { points: [[0.5, 0.68], [0.34, 0.5], [0.4, 0.34], [0.5, 0.44], [0.6, 0.34], [0.66, 0.5]], difficulty: 1 },
    star: { points: [[0.5, 0.28], [0.58, 0.48], [0.74, 0.5], [0.6, 0.6], [0.66, 0.76], [0.5, 0.66], [0.34, 0.76], [0.4, 0.6], [0.26, 0.5], [0.42, 0.48]], difficulty: 1.4 },
  };
  const chosen = patterns[pattern];
  if (!chosen) throw new RangeError(`unknown latte pattern: ${pattern}`);
  return { type: "latte-art", pattern, target: chosen.points, difficulty: chosen.difficulty, strokes: [] };
}
export function addStroke(game, points) {
  const clean = points.filter((point) => Array.isArray(point) && point.length >= 2).map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)]);
  game.strokes.push(clean);
  return { strokes: game.strokes.length, points: clean.length };
}
export function scoreLatteArt(game) {
  const drawn = game.strokes.flat();
  if (!drawn.length) return { score: 0, grade: "D", coverage: 0, precision: 0 };
  let covered = 0;
  for (const target of game.target) {
    const nearest = Math.min(...drawn.map((point) => Math.hypot(point[0] - target[0], point[1] - target[1])));
    if (nearest <= 0.12) covered += 1;
  }
  let precise = 0;
  for (const point of drawn) {
    const nearest = Math.min(...game.target.map((target) => Math.hypot(point[0] - target[0], point[1] - target[1])));
    if (nearest <= 0.16) precise += 1;
  }
  const coverage = covered / game.target.length;
  const precision = precise / drawn.length;
  const score = Math.round(clamp((coverage * 0.62 + precision * 0.38) * 100 * (2 - game.difficulty * 0.32), 0, 100));
  return { score, grade: gradeForScore(score), coverage: Math.round(coverage * 100) / 100, precision: Math.round(precision * 100) / 100 };
}
export function autoLatteStrokes(game, rng, skill = 0.8) {
  const points = game.target.map(([x, y]) => [clamp(x + rng.gaussian(0, 0.09 * (1.25 - skill)), 0, 1), clamp(y + rng.gaussian(0, 0.09 * (1.25 - skill)), 0, 1)]);
  addStroke(game, points);
  return scoreLatteArt(game);
}
export function createStampRally(rng, stops = 6) {
  const places = ["okno jelonek", "ściana pieczątek", "lampa chmurka", "sofa Kiko", "bar Momo", "piec Piko", "kącik herbaty", "dywan chmurka"];
  const chosen = rng.pickMany(places, Math.min(stops, places.length));
  return { type: "stamp-rally", stops: chosen.map((place, index) => ({ place, index, found: false, hint: hintForPlace(place) })), startedDay: 1, completed: false };
}
export function hintForPlace(place) {
  const hints = {
    "okno jelonek": "tam, gdzie jelonek patrzy na las",
    "ściana pieczątek": "kolorowe kółka i ślady kopytek",
    "lampa chmurka": "światło miękkie jak pianka",
    "sofa Kiko": "cicho, kotka śpi",
    "bar Momo": "pachnie kawą i mlekiem",
    "piec Piko": "ciepło i złoto",
    "kącik herbaty": "babcia Yuki wie wszystko",
    "dywan chmurka": "pod stopami jak niebo",
  };
  return hints[place] ?? "szukaj miękko";
}
export function visitRallyStop(rally, place) {
  const stop = rally.stops.find((item) => item.place === place);
  if (!stop) return { ok: false, reason: "not-a-stop" };
  if (stop.found) return { ok: false, reason: "already-found", stop };
  stop.found = true;
  rally.completed = rally.stops.every((item) => item.found);
  return { ok: true, stop, found: rally.stops.filter((item) => item.found).length, total: rally.stops.length, completed: rally.completed, reward: rally.completed ? "free-jelonek-parfait" : null };
}
export function rallyProgress(rally) {
  const found = rally.stops.filter((stop) => stop.found).length;
  return { found, total: rally.stops.length, percent: Math.round((found / rally.stops.length) * 100), nextHint: rally.stops.find((stop) => !stop.found)?.hint ?? null };
}
export function createCloudWatching(rng, rounds = 5) {
  const shapes = ["jelonek", "sata andagi", "kotka", "statek", "serce", "grzybek", "księżyc", "króliczek"];
  const roundsData = [];
  for (let i = 0; i < rounds; i += 1) {
    const answer = rng.pick(shapes);
    const options = rng.shuffle([answer, ...rng.pickMany(shapes.filter((shape) => shape !== answer), 3)]);
    roundsData.push({ answer, options, puffiness: Math.round(rng.range(0.35, 1) * 100) / 100, guessed: null, correct: null });
  }
  return { type: "cloud-watching", rounds: roundsData, index: 0, score: 0 };
}
export function guessCloud(game, guess) {
  const round = game.rounds[game.index];
  if (!round) return { ok: false, reason: "finished", score: game.score };
  round.guessed = guess;
  round.correct = guess === round.answer;
  if (round.correct) game.score += Math.round(20 * round.puffiness) + 10;
  game.index += 1;
  return { ok: true, correct: round.correct, answer: round.answer, score: game.score, finished: game.index >= game.rounds.length };
}
export function cloudWatchingResult(game) {
  const correct = game.rounds.filter((round) => round.correct).length;
  return { correct, total: game.rounds.length, score: game.score, grade: gradeForScore((correct / game.rounds.length) * 100), text: correct >= 4 ? "Osaka byłaby dumna. chmurki mówią do ciebie." : "chmurki są dziś nieśmiałe." };
}
export function createMemoryGame(rng, pairs = 6) {
  const symbols = ["☁", "●", "✦", "♡", "◍", "☆", "◐", "✿"];
  const chosen = symbols.slice(0, pairs);
  const deck = rng.shuffle([...chosen, ...chosen].map((symbol, index) => ({ id: index, symbol, faceUp: false, matched: false })));
  return { type: "memory", deck, moves: 0, matchedPairs: 0, pairs, firstPick: null };
}
export function flipMemoryCard(game, cardId) {
  const card = game.deck.find((item) => item.id === cardId);
  if (!card || card.matched || card.faceUp) return { ok: false, reason: "cannot-flip" };
  card.faceUp = true;
  if (game.firstPick === null) {
    game.firstPick = cardId;
    return { ok: true, card, waiting: true };
  }
  const first = game.deck.find((item) => item.id === game.firstPick);
  game.moves += 1;
  game.firstPick = null;
  if (first.symbol === card.symbol) {
    first.matched = true;
    card.matched = true;
    game.matchedPairs += 1;
    return { ok: true, matched: true, symbol: card.symbol, matchedPairs: game.matchedPairs, finished: game.matchedPairs >= game.pairs };
  }
  first.faceUp = false;
  card.faceUp = false;
  return { ok: true, matched: false, symbols: [first.symbol, card.symbol] };
}
export function memoryResult(game) {
  const efficiency = game.moves ? game.pairs / game.moves : 0;
  const score = Math.round(clamp(efficiency * 130, 0, 100));
  return { moves: game.moves, matchedPairs: game.matchedPairs, finished: game.matchedPairs >= game.pairs, score, grade: gradeForScore(score) };
}
export function tournament(rng, players = ["Osaka", "Momo", "Piko", "Sora"], rounds = 3) {
  const table = players.map((name) => ({ name, points: 0, wins: 0, games: [] }));
  for (let round = 0; round < rounds; round += 1) {
    for (const player of table) {
      const frying = finishFrying(createFryingGame(rng, 5), rng.range(48, 66));
      const latte = autoLatteStrokes(createLatteArtGame(rng.pick(["jelonek", "cloud", "heart"])), rng, rng.range(0.55, 0.95));
      const points = frying.score + latte.score;
      player.points += points;
      player.games.push({ round: round + 1, frying: frying.score, latte: latte.score, points });
    }
    const best = [...table].sort((a, b) => b.games[round].points - a.games[round].points)[0];
    best.wins += 1;
  }
  const ranking = [...table].sort((a, b) => b.points - a.points).map((player, index) => ({ rank: index + 1, ...player, prize: index === 0 ? roundMoney(120) : index === 1 ? 60 : index === 2 ? 30 : 0 }));
  return { rounds, ranking, winner: ranking[0].name };
}
export function minigameReward(score) {
  if (score >= 90) return { stamps: 3, cash: 45, reputation: 2 };
  if (score >= 75) return { stamps: 2, cash: 28, reputation: 1 };
  if (score >= 55) return { stamps: 1, cash: 14, reputation: 0 };
  return { stamps: 0, cash: 4, reputation: 0 };
}
export function applyMinigameReward(state, score, customerName = "Osaka") {
  const reward = minigameReward(score);
  if (reward.stamps) {
    const card = state.stampCards[customerName] ??= createStampCard(customerName);
    addStamps(card, reward.stamps, "minigame", state.day);
  }
  state.economy.cash = roundMoney(state.economy.cash + reward.cash);
  state.economy.ledger.push({ day: state.day, type: "minigame", amount: reward.cash, note: `score-${score}`, balanceAfter: state.economy.cash });
  state.economy.reputation = clamp(state.economy.reputation + reward.reputation, 0, 100);
  state.events.push({ day: state.day, type: "minigame", text: `${customerName} zdobyła ${score} pkt w minigrze` });
  return reward;
}
