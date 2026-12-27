import { Rng, clamp } from "./rng.mjs";
export const MINIGAME_KINDS = ["sequence", "math", "memory", "pattern", "word", "logic-grid", "cloud-count", "balance"];
export function generateMinigame(kind, seed = 1, difficulty = 1) {
  const rng = new Rng("mini:" + kind + ":" + seed + ":" + difficulty);
  const d = clamp(Math.round(difficulty), 1, 5);
  switch (kind) {
    case "sequence": return sequenceGame(rng, d);
    case "math": return mathGame(rng, d);
    case "memory": return memoryGame(rng, d);
    case "pattern": return patternGame(rng, d);
    case "word": return wordGame(rng, d);
    case "logic-grid": return logicGridGame(rng, d);
    case "cloud-count": return cloudCountGame(rng, d);
    case "balance": return balanceGame(rng, d);
    default: throw new Error("unknown minigame " + kind);
  }
}
function base(kind, difficulty, prompt, answer, choices, explanation) {
  return { kind, difficulty, prompt, answer, choices, explanation, maxScore: 100, timeLimitSec: 30 + difficulty * 15 };
}
export function sequenceGame(rng, d) {
  const type = rng.pick(["arith", "geom", "square", "fib-like", "alternating"]);
  const len = 4 + d;
  const seq = [];
  let answer;
  let rule;
  if (type === "arith") {
    const start = rng.int(2, 20);
    const step = rng.int(2, 4 + d * 2) * rng.sign(0.85);
    for (let i = 0; i < len; i++) seq.push(start + step * i);
    answer = start + step * len;
    rule = "add " + step + " each time";
  } else if (type === "geom") {
    const start = rng.int(1, 5);
    const ratio = rng.int(2, 3);
    for (let i = 0; i < len; i++) seq.push(start * ratio ** i);
    answer = start * ratio ** len;
    rule = "multiply by " + ratio + " each time";
  } else if (type === "square") {
    const start = rng.int(1, 6);
    for (let i = 0; i < len; i++) seq.push((start + i) ** 2);
    answer = (start + len) ** 2;
    rule = "square numbers";
  } else if (type === "fib-like") {
    seq.push(rng.int(1, 6), rng.int(2, 8));
    while (seq.length < len) seq.push(seq[seq.length - 1] + seq[seq.length - 2]);
    answer = seq[len - 1] + seq[len - 2];
    rule = "each term is the sum of the two before";
  } else {
    const start = rng.int(3, 15);
    const up = rng.int(4, 9);
    const down = rng.int(1, 3);
    let v = start;
    for (let i = 0; i < len; i++) {
      seq.push(v);
      v += i % 2 === 0 ? up : -down;
    }
    answer = v;
    rule = "alternate +" + up + " and -" + down;
  }
  const choices = makeChoices(rng, answer, d);
  return { ...base("sequence", d, "What comes next? " + seq.join(", ") + ", ?", answer, choices, rule), sequence: seq };
}
export function mathGame(rng, d) {
  const ops = d <= 2 ? ["+", "-", "*"] : ["+", "-", "*", "mixed"];
  const op = rng.pick(ops);
  let prompt;
  let answer;
  if (op === "mixed") {
    const a = rng.int(3, 12 + d * 4);
    const b = rng.int(2, 9);
    const c = rng.int(2, 20);
    prompt = a + " * " + b + " - " + c + " = ?";
    answer = a * b - c;
  } else if (op === "*") {
    const a = rng.int(3, 9 + d * 3);
    const b = rng.int(3, 12);
    prompt = a + " * " + b + " = ?";
    answer = a * b;
  } else if (op === "-") {
    const a = rng.int(20, 60 + d * 40);
    const b = rng.int(5, a - 1);
    prompt = a + " - " + b + " = ?";
    answer = a - b;
  } else {
    const a = rng.int(15, 80 + d * 30);
    const b = rng.int(12, 90);
    prompt = a + " + " + b + " = ?";
    answer = a + b;
  }
  return base("math", d, prompt, answer, makeChoices(rng, answer, d), "careful arithmetic, one step at a time");
}
export function memoryGame(rng, d) {
  const symbols = ["☁", "★", "♡", "✿", "●", "✎", "◎", "☂"];
  const len = 3 + d;
  const sequence = Array.from({ length: len }, () => rng.pick(symbols));
  const answer = sequence.join("");
  const wrong = new Set();
  while (wrong.size < 3) {
    const copy = [...sequence];
    copy[rng.int(0, len - 1)] = rng.pick(symbols);
    if (copy.join("") !== answer) wrong.add(copy.join(""));
  }
  const choices = rng.shuffle([answer, ...wrong]);
  return { ...base("memory", d, "Memorize, then choose: " + sequence.join(" "), answer, choices, "the exact stamp sequence"), sequence };
}
export function patternGame(rng, d) {
  const size = 2 + Math.min(2, d);
  const shapes = ["☁", "●", "★", "♡"];
  const rowRule = rng.pick(shapes);
  const grid = [];
  for (let r = 0; r < size; r++) {
    const row = [];
    for (let c = 0; c < size; c++) row.push(shapes[(r + c) % shapes.length]);
    grid.push(row);
  }
  const answer = shapes[(size - 1 + size - 1) % shapes.length];
  const shown = grid.map((row, r) => row.map((cell, c) => (r === size - 1 && c === size - 1 ? "?" : cell)).join(" ")).join("\n");
  return { ...base("pattern", d, "Which symbol completes the pattern?\n" + shown, answer, rng.shuffle([...shapes]), "symbols drift diagonally like clouds"), grid, hint: rowRule };
}
const WORD_BANK = [
  { word: "cloud", clue: "it drifts slowly over the school roof" },
  { word: "stamp", clue: "you press it into a little book" },
  { word: "deer", clue: "a gentle guest in the courtyard" },
  { word: "ribbon", clue: "it flutters at the festival" },
  { word: "breeze", clue: "it moves the classroom curtains" },
  { word: "pencil", clue: "it writes soft grey lines" },
  { word: "garden", clue: "flowers and quiet grass" },
  { word: "bell", clue: "it rings when lessons change" },
];
export function wordGame(rng, d) {
  const entry = rng.pick(WORD_BANK);
  const letters = rng.shuffle(entry.word.split(""));
  const others = rng.sample(WORD_BANK.filter((w) => w.word !== entry.word), 3).map((w) => w.word);
  const choices = rng.shuffle([entry.word, ...others]);
  const masked = entry.word.split("").map((ch, i) => (i === 0 || i === entry.word.length - 1 ? ch : "_")).join(" ");
  return base("word", d, "Unscramble " + letters.join("") + " (" + masked + ") — " + entry.clue, entry.word, choices, "the word is " + entry.word);
}
export function logicGridGame(rng, d) {
  const names = rng.sample(["Momo", "Sora", "Hina", "Ren"], 3);
  const items = rng.sample(["sata andagi", "cloud milk", "deer cookie"], 3);
  const assignment = rng.shuffle(items);
  const clues = [
    names[0] + " does not have the " + items.find((i) => i !== assignment[0]),
    names[1] + " has the " + assignment[1],
    names[2] + " does not have the " + assignment[1],
  ];
  const askIndex = rng.int(0, 2);
  const answer = assignment[askIndex];
  return {
    ...base("logic-grid", d, "Clues: " + clues.join("; ") + ". What does " + names[askIndex] + " have?", answer, rng.shuffle([...items, "nothing"]), "eliminate with the clues"),
    names,
    items,
    assignment,
    clues,
  };
}
export function cloudCountGame(rng, d) {
  const rows = 3 + d;
  const cols = 6 + d;
  const grid = [];
  let count = 0;
  for (let r = 0; r < rows; r++) {
    let row = "";
    for (let c = 0; c < cols; c++) {
      const isCloud = rng.bool(0.32);
      row += isCloud ? "☁" : "·";
      if (isCloud) count++;
    }
    grid.push(row);
  }
  return { ...base("cloud-count", d, "How many clouds?\n" + grid.join("\n"), count, makeChoices(rng, count, d), "count row by row, slowly"), grid };
}
export function balanceGame(rng, d) {
  const left = rng.int(3, 9 + d * 3);
  const rightKnown = rng.int(1, left - 1);
  const answer = left - rightKnown;
  const prompt = "A scale balances: " + left + " sata andagi = ? + " + rightKnown + " sata andagi. What is ??";
  return base("balance", d, prompt, answer, makeChoices(rng, answer, d), "subtract the known side");
}
export function makeChoices(rng, answer, difficulty = 1) {
  const set = new Set([answer]);
  const spread = Math.max(3, Math.round(Math.abs(answer) * 0.18) + difficulty * 2);
  let guard = 0;
  while (set.size < 4 && guard++ < 100) {
    const delta = rng.int(1, spread) * rng.sign();
    set.add(answer + delta);
  }
  return rng.shuffle([...set]);
}
export function checkAnswer(game, given, secondsUsed = 10) {
  const correct = String(given).trim().toLowerCase() === String(game.answer).trim().toLowerCase();
  const timeBonus = correct ? clamp(Math.round((game.timeLimitSec - secondsUsed) / game.timeLimitSec * 25), 0, 25) : 0;
  const score = correct ? clamp(70 + game.difficulty * 5 + timeBonus, 0, 100) : 0;
  return { correct, score, answer: game.answer, explanation: game.explanation, coins: correct ? 15 + game.difficulty * 10 : 0 };
}
export function solveMinigame(game) {
  return game.answer;
}
export function botPlayMinigame(game, skill = 0.6, rng = new Rng(1)) {
  const pCorrect = clamp(0.25 + skill * 0.7 - game.difficulty * 0.07, 0.05, 0.97);
  const correct = rng.bool(pCorrect);
  const given = correct ? game.answer : rng.pick(game.choices.filter((c) => String(c) !== String(game.answer))) ?? "wrong";
  const seconds = clamp(rng.gaussian(game.timeLimitSec * (1.1 - skill * 0.6), 6), 2, game.timeLimitSec + 10);
  return { given, secondsUsed: Math.round(seconds), ...checkAnswer(game, given, seconds) };
}
export function minigameSession(seed = 1, rounds = 5, skill = 0.6) {
  const rng = new Rng("session:" + seed);
  const results = [];
  for (let i = 0; i < rounds; i++) {
    const kind = MINIGAME_KINDS[i % MINIGAME_KINDS.length];
    const difficulty = clamp(1 + Math.floor(i / 2), 1, 5);
    const game = generateMinigame(kind, seed + i * 31, difficulty);
    results.push({ kind, difficulty, ...botPlayMinigame(game, skill, rng) });
  }
  const wins = results.filter((r) => r.correct).length;
  return { results, wins, rounds, totalScore: results.reduce((a, r) => a + r.score, 0), coins: results.reduce((a, r) => a + r.coins, 0) };
}
export function difficultyForMastery(level) {
  if (level >= 85) return 5;
  if (level >= 70) return 4;
  if (level >= 55) return 3;
  if (level >= 38) return 2;
  return 1;
}
