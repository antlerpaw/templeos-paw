import { chartHash } from "./chart.mjs";
import { playInputs } from "./engine.mjs";
import { hashChain, hashValue, stableStringify } from "./util.mjs";

export const REPLAY_VERSION = 1;
export class ReplayRecorder {
  constructor(chart, options = {}) {
    this.chartId = chart.id;
    this.chartHash = chartHash(chart);
    this.playerName = options.playerName ?? "osaka-cloud";
    this.seed = options.seed ?? 0;
    this.offsetSeconds = options.offsetSeconds ?? 0;
    this.inputs = [];
    this.chain = "00000000";
    this.startedAt = options.startedAt ?? null;
  }
  record(input) {
    const normalized = normalizeInput(input);
    this.inputs.push(normalized);
    this.chain = hashChain(this.chain, normalized);
    return normalized;
  }
  recordMany(inputs) {
    for (const input of inputs) this.record(input);
    return this;
  }
  build(results = null) {
    return {
      version: REPLAY_VERSION,
      chartId: this.chartId,
      chartHash: this.chartHash,
      playerName: this.playerName,
      seed: this.seed,
      offsetSeconds: this.offsetSeconds,
      inputs: [...this.inputs],
      inputHash: this.chain,
      results: results
        ? {
            score: results.score,
            maxCombo: results.maxCombo,
            counts: results.counts,
            accuracy: results.accuracy,
            grade: results.grade,
          }
        : null,
    };
  }
}
export function normalizeInput(input) {
  const normalized = {
    kind: input.kind,
    lane: input.lane,
    time: Math.round(input.time * 1000000) / 1000000,
  };
  if (input.kind === "flick") normalized.direction = input.direction ?? "up";
  return normalized;
}
export function inputHash(inputs) {
  let chain = "00000000";
  for (const input of inputs) chain = hashChain(chain, normalizeInput(input));
  return chain;
}
export function createReplay(chart, inputs, options = {}) {
  const recorder = new ReplayRecorder(chart, options);
  recorder.recordMany([...inputs].sort((a, b) => a.time - b.time));
  const { results, hash } = playInputs(chart, recorder.inputs, { offsetSeconds: recorder.offsetSeconds });
  const replay = recorder.build(results);
  replay.resultHash = hash;
  return replay;
}
export function serializeReplay(replay) {
  return JSON.stringify(replay);
}
export function parseReplay(text) {
  const replay = JSON.parse(text);
  const errors = validateReplay(replay);
  if (errors.length) throw new Error(`invalid replay: ${errors.join("; ")}`);
  return replay;
}
export function validateReplay(replay) {
  const errors = [];
  if (!replay || typeof replay !== "object") return ["replay must be an object"];
  if (replay.version !== REPLAY_VERSION) errors.push(`unsupported replay version ${replay.version}`);
  if (!replay.chartId) errors.push("missing chartId");
  if (!Array.isArray(replay.inputs)) errors.push("inputs must be an array");
  else {
    let previousTime = -Infinity;
    for (const input of replay.inputs) {
      if (!["down", "up", "flick", "slide"].includes(input.kind)) errors.push(`unknown input kind ${input.kind}`);
      if (!Number.isInteger(input.lane) || input.lane < 0) errors.push("input lane invalid");
      if (!Number.isFinite(input.time)) errors.push("input time invalid");
      if (input.time < previousTime) errors.push("inputs must be sorted by time");
      previousTime = input.time;
    }
  }
  return errors;
}
export function runReplay(chart, replay, options = {}) {
  const errors = validateReplay(replay);
  if (errors.length) throw new Error(errors.join("; "));
  const { game, results, hash } = playInputs(chart, replay.inputs, {
    offsetSeconds: replay.offsetSeconds ?? 0,
    windows: options.windows,
  });
  return { game, results, hash, inputHash: inputHash(replay.inputs) };
}
export function verifyReplay(chart, replay) {
  const problems = [];
  if (replay.chartHash && replay.chartHash !== chartHash(chart)) problems.push("chart hash mismatch");
  if (replay.inputHash && replay.inputHash !== inputHash(replay.inputs)) problems.push("input hash mismatch");
  const { results, hash } = runReplay(chart, replay);
  if (replay.resultHash && replay.resultHash !== hash) problems.push("result hash mismatch");
  if (replay.results) {
    if (replay.results.score !== results.score) problems.push("score mismatch");
    if (replay.results.maxCombo !== results.maxCombo) problems.push("max combo mismatch");
    if (stableStringify(replay.results.counts) !== stableStringify(results.counts)) problems.push("judge counts mismatch");
  }
  return { valid: problems.length === 0, problems, results, hash };
}
export function encodeInputsDelta(inputs) {
  const encoded = [];
  let previousTime = 0;
  const kindCode = { down: 0, up: 1, flick: 2, slide: 3 };
  const directionCode = { up: 0, down: 1, left: 2, right: 3 };
  for (const input of inputs) {
    const deltaMicros = Math.round((input.time - previousTime) * 1000000);
    encoded.push([deltaMicros, kindCode[input.kind], input.lane, directionCode[input.direction] ?? 0]);
    previousTime = input.time;
  }
  return encoded;
}
export function decodeInputsDelta(encoded) {
  const kinds = ["down", "up", "flick", "slide"];
  const directions = ["up", "down", "left", "right"];
  const inputs = [];
  let time = 0;
  for (const [deltaMicros, kind, lane, direction] of encoded) {
    time += deltaMicros / 1000000;
    const input = { kind: kinds[kind], lane, time: Math.round(time * 1000000) / 1000000 };
    if (input.kind === "flick") input.direction = directions[direction];
    inputs.push(input);
  }
  return inputs;
}
export function compareReplays(chart, replayA, replayB) {
  const a = runReplay(chart, replayA);
  const b = runReplay(chart, replayB);
  return {
    scoreDelta: a.results.score - b.results.score,
    accuracyDelta: a.results.accuracy - b.results.accuracy,
    maxComboDelta: a.results.maxCombo - b.results.maxCombo,
    winner: a.results.score === b.results.score ? "tie" : a.results.score > b.results.score ? "a" : "b",
    a: a.results,
    b: b.results,
  };
}
export function replayTimeline(chart, replay, stepSeconds = 1) {
  const { game } = runReplay(chart, replay);
  const timeline = [];
  let score = 0;
  let combo = 0;
  let index = 0;
  const log = game.judgmentLog;
  const duration = chart.bpmMap.beatToTime(Math.max(0, ...chart.notes.map((note) => note.beat + (note.durationBeats || 0))));
  for (let time = 0; time <= duration + stepSeconds; time += stepSeconds) {
    while (index < log.length && log[index].atTime <= time) {
      score += log[index].scoreGained;
      combo = log[index].combo;
      index += 1;
    }
    timeline.push({ time, score, combo, judged: index });
  }
  return timeline;
}
export function findFirstDivergence(replayA, replayB) {
  const length = Math.max(replayA.inputs.length, replayB.inputs.length);
  for (let i = 0; i < length; i += 1) {
    const a = replayA.inputs[i];
    const b = replayB.inputs[i];
    if (stableStringify(a) !== stableStringify(b)) return { index: i, a: a ?? null, b: b ?? null };
  }
  return null;
}
export function replayFingerprint(replay) {
  return hashValue({
    chartHash: replay.chartHash,
    inputHash: replay.inputHash ?? inputHash(replay.inputs),
    resultHash: replay.resultHash ?? null,
  });
}
export function trimReplay(replay, fromTime, toTime) {
  const inputs = replay.inputs.filter((input) => input.time >= fromTime && input.time <= toTime);
  return { ...replay, inputs, inputHash: inputHash(inputs), results: null, resultHash: null };
}
export function mergeReplayInputs(replayA, replayB) {
  const inputs = [...replayA.inputs, ...replayB.inputs].sort((a, b) => a.time - b.time);
  return { ...replayA, inputs, inputHash: inputHash(inputs), results: null, resultHash: null };
}
