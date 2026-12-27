import { seedToInt, nextRandom, randomInt, pick, shuffle, clamp } from "./rng.mjs";

export const MINIGAME_KINDS = ["cloud-catch", "rhythm-paws", "memory-stamps"];
export const CLOUD_LEVELS = [
  { level: 1, width: 9, height: 8, spawnEvery: 3, fallSpeed: 1, target: 5, goldenChance: 0.08 },
  { level: 2, width: 9, height: 8, spawnEvery: 3, fallSpeed: 1, target: 7, goldenChance: 0.09 },
  { level: 3, width: 11, height: 9, spawnEvery: 2, fallSpeed: 1, target: 9, goldenChance: 0.1 },
  { level: 4, width: 11, height: 9, spawnEvery: 2, fallSpeed: 2, target: 11, goldenChance: 0.11 },
  { level: 5, width: 13, height: 10, spawnEvery: 2, fallSpeed: 2, target: 14, goldenChance: 0.12 },
  { level: 6, width: 13, height: 10, spawnEvery: 2, fallSpeed: 2, target: 17, goldenChance: 0.13 },
  { level: 7, width: 15, height: 11, spawnEvery: 1, fallSpeed: 2, target: 20, goldenChance: 0.14 },
  { level: 8, width: 15, height: 11, spawnEvery: 1, fallSpeed: 3, target: 24, goldenChance: 0.15 },
  { level: 9, width: 17, height: 12, spawnEvery: 1, fallSpeed: 3, target: 28, goldenChance: 0.16 },
  { level: 10, width: 17, height: 12, spawnEvery: 1, fallSpeed: 3, target: 34, goldenChance: 0.18 },
];
export const RHYTHM_LEVELS = [
  { level: 1, bpm: 80, notes: 12, lanes: 3, windowMs: 220 },
  { level: 2, bpm: 90, notes: 16, lanes: 3, windowMs: 210 },
  { level: 3, bpm: 100, notes: 20, lanes: 4, windowMs: 200 },
  { level: 4, bpm: 110, notes: 24, lanes: 4, windowMs: 190 },
  { level: 5, bpm: 120, notes: 28, lanes: 4, windowMs: 180 },
  { level: 6, bpm: 128, notes: 32, lanes: 4, windowMs: 170 },
  { level: 7, bpm: 136, notes: 36, lanes: 5, windowMs: 160 },
  { level: 8, bpm: 144, notes: 40, lanes: 5, windowMs: 150 },
  { level: 9, bpm: 152, notes: 44, lanes: 5, windowMs: 140 },
  { level: 10, bpm: 160, notes: 48, lanes: 5, windowMs: 130 },
];
export const MEMORY_LEVELS = [
  { level: 1, length: 4, symbols: 4, showMs: 900 },
  { level: 2, length: 5, symbols: 4, showMs: 850 },
  { level: 3, length: 6, symbols: 5, showMs: 800 },
  { level: 4, length: 7, symbols: 5, showMs: 750 },
  { level: 5, length: 8, symbols: 6, showMs: 700 },
  { level: 6, length: 9, symbols: 6, showMs: 650 },
  { level: 7, length: 10, symbols: 7, showMs: 600 },
  { level: 8, length: 11, symbols: 7, showMs: 550 },
  { level: 9, length: 12, symbols: 8, showMs: 500 },
  { level: 10, length: 14, symbols: 8, showMs: 450 },
];
export const MEMORY_SYMBOLS = ["☁", "★", "♥", "✿", "☂", "♪", "●", "◆"];
export function levelConfig(kind, level) {
  const table = kind === "cloud-catch" ? CLOUD_LEVELS
    : kind === "rhythm-paws" ? RHYTHM_LEVELS : MEMORY_LEVELS;
  const index = clamp(Math.round(level) || 1, 1, table.length) - 1;
  return table[index];
}
export function createCloudCatch(seed, level = 1) {
  const config = levelConfig("cloud-catch", level);
  return {
    kind: "cloud-catch",
    rngState: seedToInt(seed),
    config: { ...config },
    tick: 0,
    basketX: Math.floor(config.width / 2),
    clouds: [],
    score: 0,
    caught: 0,
    missed: 0,
    goldenCaught: 0,
    lives: 3,
    done: false,
    won: false,
  };
}
export function stepCloudCatch(session, move = 0) {
  if (session.done) return session;
  const config = session.config;
  session.tick += 1;
  session.basketX = clamp(session.basketX + Math.sign(move), 0, config.width - 1);
  if (session.tick % config.spawnEvery === 0) {
    const golden = nextRandom(session) < config.goldenChance;
    const rainy = !golden && nextRandom(session) < 0.15;
    session.clouds.push({
      x: randomInt(session, 0, config.width - 1),
      y: 0,
      kind: golden ? "golden" : rainy ? "rainy" : "fluffy",
    });
  }
  const remaining = [];
  for (const cloud of session.clouds) {
    cloud.y += config.fallSpeed;
    if (cloud.y >= config.height - 1) {
      if (Math.abs(cloud.x - session.basketX) <= 1) {
        session.caught += 1;
        if (cloud.kind === "golden") {
          session.score += 5;
          session.goldenCaught += 1;
        } else if (cloud.kind === "rainy") {
          session.score += 1;
        } else {
          session.score += 2;
        }
      } else {
        session.missed += 1;
        if (cloud.kind !== "rainy") session.lives -= 1;
      }
    } else {
      remaining.push(cloud);
    }
  }
  session.clouds = remaining;
  if (session.caught >= config.target) {
    session.done = true;
    session.won = true;
  }
  if (session.lives <= 0) {
    session.done = true;
    session.won = false;
  }
  return session;
}
export function autoPlayCloudCatch(seed, level = 1, skill = 0.8) {
  const session = createCloudCatch(seed, level);
  const brain = { rngState: seedToInt(`${seed}:brain`) };
  let guard = 0;
  while (!session.done && guard < 600) {
    guard += 1;
    let move = 0;
    const sorted = [...session.clouds].sort((a, b) => b.y - a.y);
    const target = sorted.find((cloud) => cloud.kind !== "rainy") ?? sorted[0];
    if (target && nextRandom(brain) < skill) {
      move = Math.sign(target.x - session.basketX);
    } else if (nextRandom(brain) < 0.3) {
      move = randomInt(brain, -1, 1);
    }
    stepCloudCatch(session, move);
  }
  return {
    kind: "cloud-catch", score: session.score, caught: session.caught,
    missed: session.missed, goldenCaught: session.goldenCaught,
    won: session.won, ticks: session.tick,
  };
}
export function createRhythmChart(seed, level = 1) {
  const config = levelConfig("rhythm-paws", level);
  const box = { rngState: seedToInt(seed) };
  const beatMs = Math.round(60000 / config.bpm);
  const notes = [];
  let time = beatMs * 2;
  for (let i = 0; i < config.notes; i += 1) {
    notes.push({ index: i, time, lane: randomInt(box, 0, config.lanes - 1) });
    time += beatMs * (nextRandom(box) < 0.25 ? 0.5 : 1);
  }
  return { kind: "rhythm-paws", config: { ...config }, beatMs, notes, durationMs: time };
}
export function judgeRhythm(chart, hits) {
  const used = new Set();
  let perfect = 0;
  let good = 0;
  let miss = 0;
  let combo = 0;
  let maxCombo = 0;
  const sortedHits = [...(hits ?? [])].sort((a, b) => a.time - b.time);
  for (const note of chart.notes) {
    let bestIndex = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < sortedHits.length; i += 1) {
      if (used.has(i)) continue;
      const hit = sortedHits[i];
      if (hit.lane !== note.lane) continue;
      const diff = Math.abs(hit.time - note.time);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIndex = i;
      }
    }
    if (bestIndex >= 0 && bestDiff <= chart.config.windowMs) {
      used.add(bestIndex);
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      if (bestDiff <= chart.config.windowMs * 0.4) perfect += 1;
      else good += 1;
    } else {
      miss += 1;
      combo = 0;
    }
  }
  const score = perfect * 3 + good * 1;
  const accuracy = chart.notes.length === 0 ? 0 : (perfect + good * 0.5) / chart.notes.length;
  return {
    kind: "rhythm-paws", score, perfect, good, miss, maxCombo,
    accuracy: Math.round(accuracy * 1000) / 1000,
    grade: accuracy >= 0.95 ? "S" : accuracy >= 0.85 ? "A" : accuracy >= 0.7 ? "B" : accuracy >= 0.5 ? "C" : "D",
    won: accuracy >= 0.6,
  };
}
export function autoPlayRhythm(seed, level = 1, skill = 0.8) {
  const chart = createRhythmChart(seed, level);
  const box = { rngState: seedToInt(`${seed}:fingers`) };
  const hits = [];
  for (const note of chart.notes) {
    if (nextRandom(box) < skill) {
      const jitter = Math.round((nextRandom(box) * 2 - 1) * chart.config.windowMs * (1.1 - skill));
      hits.push({ time: note.time + jitter, lane: note.lane });
    }
  }
  return { ...judgeRhythm(chart, hits), chartNotes: chart.notes.length };
}
export function createMemoryGame(seed, level = 1) {
  const config = levelConfig("memory-stamps", level);
  const box = { rngState: seedToInt(seed) };
  const symbols = MEMORY_SYMBOLS.slice(0, config.symbols);
  const sequence = [];
  for (let i = 0; i < config.length; i += 1) sequence.push(pick(box, symbols));
  return {
    kind: "memory-stamps", config: { ...config }, symbols,
    sequence, answers: [], done: false,
  };
}
export function answerMemory(session, symbol) {
  if (session.done) return { correct: false, done: true, progress: session.answers.length };
  const index = session.answers.length;
  const correct = session.sequence[index] === symbol;
  session.answers.push(symbol);
  if (session.answers.length >= session.sequence.length) session.done = true;
  return { correct, done: session.done, progress: session.answers.length };
}
export function judgeMemory(session, answers) {
  const given = answers ?? session.answers;
  let correct = 0;
  let streak = 0;
  let maxStreak = 0;
  for (let i = 0; i < session.sequence.length; i += 1) {
    if (given[i] === session.sequence[i]) {
      correct += 1;
      streak += 1;
      maxStreak = Math.max(maxStreak, streak);
    } else {
      streak = 0;
    }
  }
  const accuracy = session.sequence.length === 0 ? 0 : correct / session.sequence.length;
  return {
    kind: "memory-stamps", score: correct * 2 + maxStreak, correct,
    total: session.sequence.length, maxStreak,
    accuracy: Math.round(accuracy * 1000) / 1000,
    won: accuracy >= 0.7,
  };
}
export function autoPlayMemory(seed, level = 1, skill = 0.8) {
  const session = createMemoryGame(seed, level);
  const box = { rngState: seedToInt(`${seed}:memory`) };
  const answers = session.sequence.map((symbol) => {
    if (nextRandom(box) < skill) return symbol;
    return pick(box, session.symbols);
  });
  return judgeMemory(session, answers);
}
export function simulateMinigame(kind, seed, level = 1, skill = 0.8) {
  const safeSkill = clamp(skill, 0.05, 1);
  if (kind === "cloud-catch") return autoPlayCloudCatch(seed, level, safeSkill);
  if (kind === "rhythm-paws") return autoPlayRhythm(seed, level, safeSkill);
  if (kind === "memory-stamps") return autoPlayMemory(seed, level, safeSkill);
  throw new Error(`unknown minigame: ${kind}`);
}
export function minigameReward(result) {
  const base = Math.round(result.score * 0.15);
  const bonus = result.won ? 8 : 2;
  return {
    coins: base + bonus,
    fun: clamp(8 + result.score * 0.5, 8, 32),
    xp: 4 + Math.round(result.score * 0.25),
    energyCost: 8,
  };
}
export function shuffledDeck(seed, symbols) {
  const box = { rngState: seedToInt(seed) };
  return shuffle(box, symbols ?? MEMORY_SYMBOLS);
}
