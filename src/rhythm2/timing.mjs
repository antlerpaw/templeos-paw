import { clamp, median, mean, stddev, percentile, assertFinite, assertRange, lowerBound } from "./util.mjs";

export const Judge = Object.freeze({
  PERFECT: "perfect",
  GREAT: "great",
  GOOD: "good",
  MISS: "miss",
});
export const JUDGE_ORDER = [Judge.PERFECT, Judge.GREAT, Judge.GOOD, Judge.MISS];
export const DEFAULT_WINDOWS = Object.freeze({ perfect: 0.045, great: 0.09, good: 0.14 });
export const STRICT_WINDOWS = Object.freeze({ perfect: 0.03, great: 0.065, good: 0.105 });
export const RELAXED_WINDOWS = Object.freeze({ perfect: 0.07, great: 0.13, good: 0.19 });
export const WINDOW_PRESETS = Object.freeze({
  strict: STRICT_WINDOWS,
  standard: DEFAULT_WINDOWS,
  relaxed: RELAXED_WINDOWS,
});
export function validateWindows(windows) {
  const errors = [];
  for (const key of ["perfect", "great", "good"]) {
    if (!Number.isFinite(windows?.[key]) || windows[key] <= 0) errors.push(`window ${key} must be positive`);
  }
  if (errors.length === 0) {
    if (!(windows.perfect < windows.great)) errors.push("perfect window must be smaller than great");
    if (!(windows.great < windows.good)) errors.push("great window must be smaller than good");
  }
  return errors;
}
export function judgeForDelta(deltaSeconds, windows = DEFAULT_WINDOWS) {
  const distance = Math.abs(deltaSeconds);
  if (distance <= windows.perfect) return Judge.PERFECT;
  if (distance <= windows.great) return Judge.GREAT;
  if (distance <= windows.good) return Judge.GOOD;
  return Judge.MISS;
}
export function judgeScoreValue(judge) {
  if (judge === Judge.PERFECT) return 300;
  if (judge === Judge.GREAT) return 200;
  if (judge === Judge.GOOD) return 100;
  return 0;
}
export function judgeAccuracyWeight(judge) {
  if (judge === Judge.PERFECT) return 1;
  if (judge === Judge.GREAT) return 0.75;
  if (judge === Judge.GOOD) return 0.4;
  return 0;
}
export function judgeHealthDelta(judge) {
  if (judge === Judge.PERFECT) return 2;
  if (judge === Judge.GREAT) return 1.2;
  if (judge === Judge.GOOD) return 0.4;
  return -6;
}
export function judgeFeverDelta(judge) {
  if (judge === Judge.PERFECT) return 4;
  if (judge === Judge.GREAT) return 3;
  if (judge === Judge.GOOD) return 1.5;
  return -10;
}
export function timingLabel(deltaSeconds, windows = DEFAULT_WINDOWS) {
  const judge = judgeForDelta(deltaSeconds, windows);
  if (judge === Judge.MISS) return "miss";
  if (Math.abs(deltaSeconds) <= 0.008) return "just";
  return deltaSeconds < 0 ? "early" : "late";
}
export class BpmMap {
  constructor(segments = [{ beat: 0, bpm: 120 }], offsetSeconds = 0) {
    this.offsetSeconds = offsetSeconds;
    this.segments = [];
    const sorted = [...segments].sort((a, b) => a.beat - b.beat);
    for (const segment of sorted) this.#insert(segment.beat, segment.bpm, false);
    if (this.segments.length === 0) this.#insert(0, 120, false);
    if (this.segments[0].beat > 0) this.#insert(0, this.segments[0].bpm, false);
    this.#recompute();
  }
  #insert(beat, bpm, recompute = true) {
    assertFinite("beat", beat);
    assertRange("bpm", bpm, 20, 400);
    const existing = this.segments.findIndex((segment) => segment.beat === beat);
    if (existing >= 0) this.segments[existing].bpm = bpm;
    else this.segments.push({ beat, bpm, time: 0 });
    this.segments.sort((a, b) => a.beat - b.beat);
    if (recompute) this.#recompute();
    return this;
  }
  #recompute() {
    let time = this.offsetSeconds;
    for (let i = 0; i < this.segments.length; i += 1) {
      const segment = this.segments[i];
      if (i === 0) {
        time = this.offsetSeconds + (segment.beat * 60) / segment.bpm;
        segment.time = time;
      } else {
        const previous = this.segments[i - 1];
        segment.time = previous.time + ((segment.beat - previous.beat) * 60) / previous.bpm;
      }
    }
  }
  addSegment(beat, bpm) {
    return this.#insert(beat, bpm, true);
  }
  removeSegment(beat) {
    if (beat === this.segments[0].beat) return false;
    const before = this.segments.length;
    this.segments = this.segments.filter((segment) => segment.beat !== beat);
    this.#recompute();
    return this.segments.length !== before;
  }
  setOffset(offsetSeconds) {
    this.offsetSeconds = assertFinite("offsetSeconds", offsetSeconds);
    this.#recompute();
    return this;
  }
  segmentAtBeat(beat) {
    let current = this.segments[0];
    for (const segment of this.segments) {
      if (segment.beat <= beat) current = segment;
      else break;
    }
    return current;
  }
  segmentAtTime(time) {
    let current = this.segments[0];
    for (const segment of this.segments) {
      if (segment.time <= time) current = segment;
      else break;
    }
    return current;
  }
  bpmAtBeat(beat) {
    return this.segmentAtBeat(beat).bpm;
  }
  bpmAtTime(time) {
    return this.segmentAtTime(time).bpm;
  }
  beatToTime(beat) {
    const segment = this.segmentAtBeat(beat);
    return segment.time + ((beat - segment.beat) * 60) / segment.bpm;
  }
  timeToBeat(time) {
    const segment = this.segmentAtTime(time);
    return segment.beat + ((time - segment.time) * segment.bpm) / 60;
  }
  durationBeatsToSeconds(startBeat, beats) {
    return this.beatToTime(startBeat + beats) - this.beatToTime(startBeat);
  }
  secondsPerBeatAt(beat) {
    return 60 / this.bpmAtBeat(beat);
  }
  averageBpm(fromBeat, toBeat) {
    const seconds = this.beatToTime(toBeat) - this.beatToTime(fromBeat);
    if (seconds <= 0) return this.bpmAtBeat(fromBeat);
    return ((toBeat - fromBeat) * 60) / seconds;
  }
  clone() {
    return new BpmMap(this.segments.map((s) => ({ beat: s.beat, bpm: s.bpm })), this.offsetSeconds);
  }
  toJSON() {
    return {
      offsetSeconds: this.offsetSeconds,
      segments: this.segments.map((s) => ({ beat: s.beat, bpm: s.bpm })),
    };
  }
  static fromJSON(data) {
    return new BpmMap(data.segments, data.offsetSeconds || 0);
  }
}
export class TimeSignatureMap {
  constructor(entries = [{ beat: 0, numerator: 4, denominator: 4 }]) {
    this.entries = [...entries].sort((a, b) => a.beat - b.beat);
    if (this.entries.length === 0) this.entries = [{ beat: 0, numerator: 4, denominator: 4 }];
  }
  add(beat, numerator, denominator) {
    assertRange("numerator", numerator, 1, 32);
    if (![2, 4, 8, 16].includes(denominator)) throw new RangeError("denominator must be 2, 4, 8 or 16");
    this.entries = this.entries.filter((entry) => entry.beat !== beat);
    this.entries.push({ beat, numerator, denominator });
    this.entries.sort((a, b) => a.beat - b.beat);
    return this;
  }
  atBeat(beat) {
    let current = this.entries[0];
    for (const entry of this.entries) {
      if (entry.beat <= beat) current = entry;
      else break;
    }
    return current;
  }
  beatsPerMeasureAt(beat) {
    const signature = this.atBeat(beat);
    return signature.numerator * (4 / signature.denominator);
  }
  measureInfo(beat) {
    let measure = 0;
    let cursor = 0;
    while (cursor <= beat) {
      const size = this.beatsPerMeasureAt(cursor);
      if (beat < cursor + size) {
        return { measure, beatInMeasure: beat - cursor, beatsPerMeasure: size, measureStartBeat: cursor };
      }
      cursor += size;
      measure += 1;
      if (measure > 100000) break;
    }
    return { measure, beatInMeasure: 0, beatsPerMeasure: 4, measureStartBeat: cursor };
  }
  measureStartBeat(measureIndex) {
    let cursor = 0;
    for (let i = 0; i < measureIndex; i += 1) cursor += this.beatsPerMeasureAt(cursor);
    return cursor;
  }
  isDownbeat(beat) {
    const info = this.measureInfo(beat);
    return Math.abs(info.beatInMeasure) < 1e-9;
  }
  toJSON() {
    return this.entries.map((entry) => ({ ...entry }));
  }
  static fromJSON(entries) {
    return new TimeSignatureMap(entries);
  }
}
export function snapBeat(beat, subdivision) {
  if (subdivision <= 0) return beat;
  return Math.round(beat * subdivision) / subdivision;
}
export function quantizeBeat(beat, subdivision, strength = 1) {
  const snapped = snapBeat(beat, subdivision);
  return beat + (snapped - beat) * clamp(strength, 0, 1);
}
export function applySwing(beat, swingAmount) {
  const whole = Math.floor(beat);
  const fraction = beat - whole;
  const isOffbeatEighth = Math.abs(fraction - 0.5) < 1e-9;
  if (!isOffbeatEighth) return beat;
  return beat + clamp(swingAmount, 0, 0.45) * 0.5;
}
export function subdivisionBeats(startBeat, endBeat, subdivision) {
  const beats = [];
  const step = 1 / subdivision;
  const first = Math.ceil(startBeat / step) * step;
  for (let beat = first; beat <= endBeat + 1e-9; beat += step) beats.push(Number(beat.toFixed(9)));
  return beats;
}
export class Metronome {
  constructor(bpmMap, signatures = new TimeSignatureMap()) {
    this.bpmMap = bpmMap;
    this.signatures = signatures;
    this.lastBeat = -Infinity;
  }
  reset() {
    this.lastBeat = -Infinity;
  }
  ticksBetween(fromTime, toTime) {
    const fromBeat = Math.ceil(this.bpmMap.timeToBeat(fromTime));
    const toBeat = Math.floor(this.bpmMap.timeToBeat(toTime));
    const ticks = [];
    for (let beat = fromBeat; beat <= toBeat; beat += 1) {
      ticks.push({
        beat,
        time: this.bpmMap.beatToTime(beat),
        accent: this.signatures.isDownbeat(beat),
        bpm: this.bpmMap.bpmAtBeat(beat),
      });
    }
    return ticks;
  }
  poll(time) {
    const beat = Math.floor(this.bpmMap.timeToBeat(time));
    if (beat <= this.lastBeat) return null;
    this.lastBeat = beat;
    return { beat, time: this.bpmMap.beatToTime(beat), accent: this.signatures.isDownbeat(beat) };
  }
  countInBeats(beats) {
    const ticks = [];
    for (let i = 0; i < beats; i += 1) {
      ticks.push({ beat: -beats + i, time: this.bpmMap.beatToTime(-beats + i), accent: i === 0 });
    }
    return ticks;
  }
}
export function calibrateOffset(samples) {
  if (samples.length === 0) {
    return { offset: 0, median: 0, mean: 0, stddev: 0, kept: 0, rejected: 0, confidence: 0 };
  }
  const med = median(samples);
  const deviations = samples.map((sample) => Math.abs(sample - med));
  const mad = median(deviations) || 0.01;
  const kept = samples.filter((sample) => Math.abs(sample - med) <= Math.max(0.05, mad * 4));
  const offset = median(kept);
  const spread = stddev(kept);
  const confidence = clamp(1 - spread / 0.08, 0, 1) * clamp(kept.length / 12, 0, 1);
  return {
    offset,
    median: med,
    mean: mean(kept),
    stddev: spread,
    kept: kept.length,
    rejected: samples.length - kept.length,
    confidence,
    p25: percentile(kept, 0.25),
    p75: percentile(kept, 0.75),
  };
}
export class OffsetCalibrator {
  constructor(targetIntervalSeconds = 0.5) {
    this.targetIntervalSeconds = targetIntervalSeconds;
    this.samples = [];
    this.startedAt = null;
  }
  start(atTime) {
    this.startedAt = atTime;
    this.samples = [];
    return this.expectedTimes(16);
  }
  expectedTimes(count) {
    const times = [];
    for (let i = 0; i < count; i += 1) times.push(this.startedAt + i * this.targetIntervalSeconds);
    return times;
  }
  tap(atTime) {
    if (this.startedAt === null) throw new Error("calibrator not started");
    const index = Math.round((atTime - this.startedAt) / this.targetIntervalSeconds);
    const expected = this.startedAt + index * this.targetIntervalSeconds;
    const delta = atTime - expected;
    this.samples.push(delta);
    return { index, expected, delta, count: this.samples.length };
  }
  result() {
    return calibrateOffset(this.samples);
  }
  reset() {
    this.samples = [];
    this.startedAt = null;
  }
}
export function estimateInputLatency(pairs) {
  const deltas = pairs.map((pair) => pair.receivedAt - pair.sentAt);
  const calibration = calibrateOffset(deltas);
  return { latencySeconds: Math.max(0, calibration.offset), ...calibration };
}
export function correctInputTime(rawTime, offsetSeconds, latencySeconds = 0) {
  return rawTime - offsetSeconds - latencySeconds;
}
export function gradeForAccuracy(accuracy, fullCombo = false, allPerfect = false) {
  if (allPerfect) return "SS";
  if (accuracy >= 0.98) return fullCombo ? "S+" : "S";
  if (accuracy >= 0.95) return "A";
  if (accuracy >= 0.9) return "B";
  if (accuracy >= 0.8) return "C";
  if (accuracy >= 0.7) return "D";
  return "F";
}
export function rankScore(grade) {
  const ranks = { SS: 7, "S+": 6, S: 5, A: 4, B: 3, C: 2, D: 1, F: 0 };
  return ranks[grade] ?? 0;
}
export function accuracyFromCounts(counts) {
  const total = counts.perfect + counts.great + counts.good + counts.miss;
  if (total === 0) return 1;
  const weighted =
    counts.perfect * judgeAccuracyWeight(Judge.PERFECT) +
    counts.great * judgeAccuracyWeight(Judge.GREAT) +
    counts.good * judgeAccuracyWeight(Judge.GOOD);
  return weighted / total;
}
export function timingStats(deltas) {
  if (deltas.length === 0) {
    return { count: 0, mean: 0, median: 0, stddev: 0, early: 0, late: 0, just: 0, unstableRate: 0 };
  }
  let early = 0;
  let late = 0;
  let just = 0;
  for (const delta of deltas) {
    if (Math.abs(delta) <= 0.008) just += 1;
    else if (delta < 0) early += 1;
    else late += 1;
  }
  const spread = stddev(deltas);
  return {
    count: deltas.length,
    mean: mean(deltas),
    median: median(deltas),
    stddev: spread,
    early,
    late,
    just,
    p95Abs: percentile(deltas.map(Math.abs), 0.95),
    unstableRate: clamp(spread / 0.06, 0, 1),
  };
}
export function nextBeatTime(bpmMap, time) {
  const beat = Math.ceil(bpmMap.timeToBeat(time) + 1e-9);
  return { beat, time: bpmMap.beatToTime(beat) };
}
export function beatPhase(bpmMap, time) {
  const beat = bpmMap.timeToBeat(time);
  return beat - Math.floor(beat);
}
export function pulseStrength(bpmMap, time, decay = 6) {
  const phase = beatPhase(bpmMap, time);
  return Math.exp(-phase * decay);
}
export function findNearestBeat(bpmMap, time, subdivision = 1) {
  const beat = bpmMap.timeToBeat(time);
  const snapped = snapBeat(beat, subdivision);
  return { beat: snapped, time: bpmMap.beatToTime(snapped), delta: time - bpmMap.beatToTime(snapped) };
}
export function tempoChangeSummary(bpmMap) {
  const changes = [];
  for (let i = 1; i < bpmMap.segments.length; i += 1) {
    const previous = bpmMap.segments[i - 1];
    const current = bpmMap.segments[i];
    changes.push({
      beat: current.beat,
      time: current.time,
      fromBpm: previous.bpm,
      toBpm: current.bpm,
      ratio: current.bpm / previous.bpm,
      kind: current.bpm > previous.bpm ? "speedup" : "slowdown",
    });
  }
  return changes;
}
export function validateBpmMap(bpmMap) {
  const errors = [];
  const seen = new Set();
  for (const segment of bpmMap.segments) {
    if (seen.has(segment.beat)) errors.push(`duplicate bpm segment at beat ${segment.beat}`);
    seen.add(segment.beat);
    if (segment.bpm < 20 || segment.bpm > 400) errors.push(`bpm out of range at beat ${segment.beat}`);
  }
  return errors;
}
export function segmentIndexAtBeat(bpmMap, beat) {
  const beats = bpmMap.segments.map((segment) => segment.beat);
  return Math.max(0, lowerBound(beats, beat + 1e-9) - 1);
}
