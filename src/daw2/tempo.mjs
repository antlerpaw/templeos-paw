import { DEFAULT_PPQ, clamp, insertionIndex } from "./util.mjs";
import { bpmToMicrosecondsPerQuarter, microsecondsPerQuarterToBpm } from "./midi.mjs";
export class TempoMap {
  #entries;
  #ppq;
  constructor({ ppq = DEFAULT_PPQ, bpm = 120 } = {}) {
    if (!Number.isInteger(ppq) || ppq <= 0) throw new RangeError(`TempoMap: ppq must be positive integer, got ${ppq}`);
    this.#ppq = ppq;
    this.#entries = [{ tick: 0, bpm, microsecondsPerQuarter: bpmToMicrosecondsPerQuarter(bpm), seconds: 0 }];
  }
  get ppq() {
    return this.#ppq;
  }
  get entries() {
    return this.#entries.map((entry) => ({ ...entry }));
  }
  get length() {
    return this.#entries.length;
  }
  #recomputeSeconds() {
    let seconds = 0;
    for (let i = 0; i < this.#entries.length; i++) {
      const entry = this.#entries[i];
      if (i > 0) {
        const prev = this.#entries[i - 1];
        seconds += ((entry.tick - prev.tick) / this.#ppq) * (60 / prev.bpm);
      }
      entry.seconds = seconds;
    }
  }
  setTempoAt(tick, bpm) {
    if (!Number.isFinite(tick) || tick < 0) throw new RangeError(`setTempoAt: tick must be >= 0, got ${tick}`);
    const rounded = Math.round(tick);
    const mpq = bpmToMicrosecondsPerQuarter(bpm);
    const existing = this.#entries.findIndex((entry) => entry.tick === rounded);
    if (existing >= 0) {
      this.#entries[existing].bpm = bpm;
      this.#entries[existing].microsecondsPerQuarter = mpq;
    } else {
      const at = insertionIndex(this.#entries, rounded, (entry) => entry.tick);
      this.#entries.splice(at, 0, { tick: rounded, bpm, microsecondsPerQuarter: mpq, seconds: 0 });
    }
    this.#recomputeSeconds();
    return this;
  }
  setMicrosecondsAt(tick, mpq) {
    return this.setTempoAt(tick, microsecondsPerQuarterToBpm(mpq));
  }
  removeTempoAt(tick) {
    const rounded = Math.round(tick);
    if (rounded === 0) throw new RangeError("removeTempoAt: cannot remove the initial tempo at tick 0");
    const at = this.#entries.findIndex((entry) => entry.tick === rounded);
    if (at < 0) return false;
    this.#entries.splice(at, 1);
    this.#recomputeSeconds();
    return true;
  }
  clear(bpm = 120) {
    this.#entries = [{ tick: 0, bpm, microsecondsPerQuarter: bpmToMicrosecondsPerQuarter(bpm), seconds: 0 }];
    return this;
  }
  entryAtTick(tick) {
    let current = this.#entries[0];
    for (const entry of this.#entries) {
      if (entry.tick <= tick) current = entry;
      else break;
    }
    return { ...current };
  }
  bpmAtTick(tick) {
    return this.entryAtTick(tick).bpm;
  }
  bpmAtSeconds(seconds) {
    return this.entryAtSeconds(seconds).bpm;
  }
  entryAtSeconds(seconds) {
    let current = this.#entries[0];
    for (const entry of this.#entries) {
      if (entry.seconds <= seconds) current = entry;
      else break;
    }
    return { ...current };
  }
  secondsPerTickAt(tick) {
    return 60 / (this.bpmAtTick(tick) * this.#ppq);
  }
  ticksToSeconds(tick) {
    if (tick <= 0) return tick * this.secondsPerTickAt(0);
    const entry = this.entryAtTick(tick);
    return entry.seconds + ((tick - entry.tick) / this.#ppq) * (60 / entry.bpm);
  }
  secondsToTicks(seconds) {
    if (seconds <= 0) return seconds / this.secondsPerTickAt(0);
    const entry = this.entryAtSeconds(seconds);
    return entry.tick + ((seconds - entry.seconds) / 60) * entry.bpm * this.#ppq;
  }
  durationSeconds(fromTick, toTick) {
    return this.ticksToSeconds(toTick) - this.ticksToSeconds(fromTick);
  }
  ticksForDuration(seconds, atTick = 0) {
    return this.secondsToTicks(this.ticksToSeconds(atTick) + seconds) - atTick;
  }
  rampTempo(fromTick, toTick, fromBpm, toBpm, steps = 16) {
    if (toTick <= fromTick) throw new RangeError("rampTempo: toTick must exceed fromTick");
    if (!Number.isInteger(steps) || steps < 1) throw new RangeError("rampTempo: steps must be positive integer");
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const tick = Math.round(fromTick + (toTick - fromTick) * t);
      const bpm = fromBpm + (toBpm - fromBpm) * t;
      this.setTempoAt(tick, bpm);
    }
    return this;
  }
  averageBpm(fromTick, toTick) {
    if (toTick <= fromTick) throw new RangeError("averageBpm: toTick must exceed fromTick");
    const beats = (toTick - fromTick) / this.#ppq;
    const seconds = this.durationSeconds(fromTick, toTick);
    return (beats / seconds) * 60;
  }
  toJSON() {
    return { ppq: this.#ppq, entries: this.#entries.map(({ tick, bpm }) => ({ tick, bpm })) };
  }
  static fromJSON(data) {
    const map = new TempoMap({ ppq: data.ppq ?? DEFAULT_PPQ, bpm: data.entries?.[0]?.bpm ?? 120 });
    for (const entry of data.entries ?? []) {
      if (entry.tick > 0) map.setTempoAt(entry.tick, entry.bpm);
      else map.setTempoAt(0, entry.bpm);
    }
    return map;
  }
  static fromTempoEvents(events, ppq = DEFAULT_PPQ) {
    const sorted = [...events].sort((a, b) => a.tick - b.tick);
    const initial = sorted.find((event) => event.tick === 0);
    const map = new TempoMap({ ppq, bpm: initial?.bpm ?? 120 });
    for (const event of sorted) map.setTempoAt(event.tick, event.bpm);
    return map;
  }
  clone() {
    return TempoMap.fromJSON(this.toJSON());
  }
}
export class TimeSignatureMap {
  #entries;
  #ppq;
  constructor({ ppq = DEFAULT_PPQ, numerator = 4, denominator = 4 } = {}) {
    this.#ppq = ppq;
    this.#entries = [{ tick: 0, numerator, denominator }];
    TimeSignatureMap.assertSignature(numerator, denominator);
  }
  static assertSignature(numerator, denominator) {
    if (!Number.isInteger(numerator) || numerator < 1 || numerator > 32) {
      throw new RangeError(`time signature numerator must be 1..32, got ${numerator}`);
    }
    if (![1, 2, 4, 8, 16, 32].includes(denominator)) {
      throw new RangeError(`time signature denominator must be power of two up to 32, got ${denominator}`);
    }
  }
  get ppq() {
    return this.#ppq;
  }
  get entries() {
    return this.#entries.map((entry) => ({ ...entry }));
  }
  setAt(tick, numerator, denominator) {
    TimeSignatureMap.assertSignature(numerator, denominator);
    const rounded = Math.round(tick);
    const existing = this.#entries.findIndex((entry) => entry.tick === rounded);
    if (existing >= 0) {
      this.#entries[existing] = { tick: rounded, numerator, denominator };
    } else {
      const at = insertionIndex(this.#entries, rounded, (entry) => entry.tick);
      this.#entries.splice(at, 0, { tick: rounded, numerator, denominator });
    }
    return this;
  }
  removeAt(tick) {
    const rounded = Math.round(tick);
    if (rounded === 0) throw new RangeError("removeAt: cannot remove initial time signature");
    const at = this.#entries.findIndex((entry) => entry.tick === rounded);
    if (at < 0) return false;
    this.#entries.splice(at, 1);
    return true;
  }
  signatureAt(tick) {
    let current = this.#entries[0];
    for (const entry of this.#entries) {
      if (entry.tick <= tick) current = entry;
      else break;
    }
    return { ...current };
  }
  ticksPerBarAt(tick) {
    const sig = this.signatureAt(tick);
    return Math.round(this.#ppq * 4 * (sig.numerator / sig.denominator));
  }
  ticksPerBeatAt(tick) {
    const sig = this.signatureAt(tick);
    return Math.round((this.#ppq * 4) / sig.denominator);
  }
  isCompoundAt(tick) {
    const sig = this.signatureAt(tick);
    return sig.numerator > 3 && sig.numerator % 3 === 0 && sig.denominator === 8;
  }
  barStartTick(tick) {
    let barStart = 0;
    let cursor = 0;
    while (cursor <= tick) {
      const barLength = this.ticksPerBarAt(cursor);
      if (cursor + barLength > tick) {
        barStart = cursor;
        break;
      }
      cursor += barLength;
      barStart = cursor;
      if (barLength <= 0) break;
    }
    return barStart;
  }
  nextBarTick(tick) {
    return this.barStartTick(tick) + this.ticksPerBarAt(this.barStartTick(tick));
  }
  barNumberAt(tick) {
    let bar = 0;
    let cursor = 0;
    while (cursor <= tick) {
      const barLength = this.ticksPerBarAt(cursor);
      if (cursor + barLength > tick) break;
      cursor += barLength;
      bar += 1;
    }
    return bar;
  }
  positionAt(tick) {
    const barStart = this.barStartTick(tick);
    const beatLength = this.ticksPerBeatAt(tick);
    const within = tick - barStart;
    return {
      bar: this.barNumberAt(tick),
      beat: Math.floor(within / beatLength),
      tickInBeat: within % beatLength,
      tickInBar: within,
      signature: this.signatureAt(tick),
    };
  }
  tickAtBar(bar) {
    if (!Number.isInteger(bar) || bar < 0) throw new RangeError(`tickAtBar: bar must be >= 0 integer, got ${bar}`);
    let cursor = 0;
    for (let i = 0; i < bar; i++) cursor += this.ticksPerBarAt(cursor);
    return cursor;
  }
  barTicks(fromBar, count) {
    const out = [];
    let cursor = this.tickAtBar(fromBar);
    for (let i = 0; i < count; i++) {
      out.push(cursor);
      cursor += this.ticksPerBarAt(cursor);
    }
    return out;
  }
  beatTicksInBar(bar) {
    const start = this.tickAtBar(bar);
    const sig = this.signatureAt(start);
    const beatLength = this.ticksPerBeatAt(start);
    return Array.from({ length: sig.numerator }, (_, i) => start + i * beatLength);
  }
  accentPatternAt(tick) {
    const sig = this.signatureAt(tick);
    if (this.isCompoundAt(tick)) {
      return Array.from({ length: sig.numerator }, (_, i) => (i % 3 === 0 ? 1 : 0.45));
    }
    if (sig.numerator === 4) return [1, 0.5, 0.75, 0.5];
    if (sig.numerator === 3) return [1, 0.5, 0.5];
    if (sig.numerator === 2) return [1, 0.5];
    return Array.from({ length: sig.numerator }, (_, i) => (i === 0 ? 1 : 0.5));
  }
  toJSON() {
    return { ppq: this.#ppq, entries: this.entries };
  }
  static fromJSON(data) {
    const first = data.entries?.[0] ?? { numerator: 4, denominator: 4 };
    const map = new TimeSignatureMap({ ppq: data.ppq ?? DEFAULT_PPQ, numerator: first.numerator, denominator: first.denominator });
    for (const entry of data.entries ?? []) map.setAt(entry.tick, entry.numerator, entry.denominator);
    return map;
  }
  clone() {
    return TimeSignatureMap.fromJSON(this.toJSON());
  }
}
export function applySwing(tick, { grid = 120, amount = 0.5, ppq = DEFAULT_PPQ } = {}) {
  const swung = clamp(amount, 0, 0.75);
  const stepIndex = Math.round(tick / grid);
  const snapped = stepIndex * grid;
  if (Math.abs(tick - snapped) > grid * 0.25) return tick;
  if (stepIndex % 2 === 1) return Math.round(snapped + grid * swung * 0.5);
  return snapped;
}
export function swingOffset(stepIndex, grid, amount) {
  if (stepIndex % 2 === 0) return 0;
  return Math.round(grid * clamp(amount, 0, 0.75) * 0.5);
}
export function metronomeTicks(tempoMap, signatureMap, bars, { accentsOnly = false } = {}) {
  const out = [];
  for (let bar = 0; bar < bars; bar++) {
    const beats = signatureMap.beatTicksInBar(bar);
    const accents = signatureMap.accentPatternAt(signatureMap.tickAtBar(bar));
    beats.forEach((tick, index) => {
      if (accentsOnly && accents[index] < 0.7) return;
      out.push({ tick, bar, beat: index, accent: accents[index], seconds: tempoMap.ticksToSeconds(tick), bpm: tempoMap.bpmAtTick(tick) });
    });
  }
  return out;
}
export function tapTempo(tapTimesSeconds, { maxTaps = 8 } = {}) {
  if (!Array.isArray(tapTimesSeconds) || tapTimesSeconds.length < 2) {
    throw new RangeError("tapTempo: need at least two tap times");
  }
  const taps = tapTimesSeconds.slice(-maxTaps);
  const intervals = [];
  for (let i = 1; i < taps.length; i++) intervals.push(taps[i] - taps[i - 1]);
  const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  if (mean <= 0) throw new RangeError("tapTempo: tap times must increase");
  const variance = intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / intervals.length;
  return { bpm: 60 / mean, intervalSeconds: mean, jitterSeconds: Math.sqrt(variance), tapsUsed: taps.length };
}
export function bpmForLoop(ticks, seconds, ppq = DEFAULT_PPQ) {
  if (seconds <= 0) throw new RangeError("bpmForLoop: seconds must be positive");
  return ((ticks / ppq) / seconds) * 60;
}
export function delayTimeSeconds(bpm, divisionBeats = 0.75) {
  return (60 / bpm) * divisionBeats;
}
export function lfoRateHz(bpm, cyclesPerBeat = 0.25) {
  return (bpm / 60) * cyclesPerBeat;
}
