import { clamp, insertionIndex, lerp, nextId } from "./util.mjs";
export const AUTOMATION_CURVES = ["linear", "step", "exp", "log", "smooth", "sine"];
export function interpolateCurve(curve, from, to, t) {
  const clamped = clamp(t, 0, 1);
  switch (curve) {
    case "step": return clamped < 1 ? from : to;
    case "exp": {
      if (from > 0 && to > 0) return from * Math.pow(to / from, clamped);
      return from + (to - from) * clamped * clamped;
    }
    case "log": {
      if (from > 0 && to > 0) return from * Math.pow(to / from, Math.sqrt(clamped));
      return from + (to - from) * Math.sqrt(clamped);
    }
    case "smooth": {
      const s = clamped * clamped * (3 - 2 * clamped);
      return lerp(from, to, s);
    }
    case "sine": {
      const s = 0.5 - 0.5 * Math.cos(Math.PI * clamped);
      return lerp(from, to, s);
    }
    case "linear":
    default:
      return lerp(from, to, clamped);
  }
}
export class AutomationLane {
  constructor({ id = null, target = "volume", min = 0, max = 1, defaultValue = 0, curve = "linear" } = {}) {
    if (min > max) throw new RangeError("AutomationLane: min must not exceed max");
    if (!AUTOMATION_CURVES.includes(curve)) throw new RangeError(`AutomationLane: unknown curve "${curve}"`);
    this.id = id ?? nextId("auto");
    this.target = target;
    this.min = min;
    this.max = max;
    this.defaultValue = clamp(defaultValue, min, max);
    this.curve = curve;
    this.points = [];
  }
  clampValue(value) {
    return clamp(value, this.min, this.max);
  }
  addPoint(tick, value, { curve = null } = {}) {
    if (!Number.isFinite(tick) || tick < 0) throw new RangeError(`addPoint: tick must be >= 0, got ${tick}`);
    const rounded = Math.round(tick);
    const point = { tick: rounded, value: this.clampValue(value), curve: curve ?? this.curve };
    if (!AUTOMATION_CURVES.includes(point.curve)) throw new RangeError(`addPoint: unknown curve "${point.curve}"`);
    const existing = this.points.findIndex((item) => item.tick === rounded);
    if (existing >= 0) this.points[existing] = point;
    else this.points.splice(insertionIndex(this.points, rounded, (item) => item.tick), 0, point);
    return { ...point };
  }
  removePoint(tick) {
    const rounded = Math.round(tick);
    const at = this.points.findIndex((point) => point.tick === rounded);
    if (at < 0) return false;
    this.points.splice(at, 1);
    return true;
  }
  movePoint(fromTick, toTick, newValue = null) {
    const at = this.points.findIndex((point) => point.tick === Math.round(fromTick));
    if (at < 0) throw new RangeError(`movePoint: no point at tick ${fromTick}`);
    const [point] = this.points.splice(at, 1);
    return this.addPoint(toTick, newValue ?? point.value, { curve: point.curve });
  }
  clear() {
    const count = this.points.length;
    this.points = [];
    return count;
  }
  valueAt(tick) {
    if (this.points.length === 0) return this.defaultValue;
    if (tick <= this.points[0].tick) return this.points[0].value;
    const last = this.points[this.points.length - 1];
    if (tick >= last.tick) return last.value;
    let index = 0;
    while (index < this.points.length - 1 && this.points[index + 1].tick <= tick) index += 1;
    const from = this.points[index];
    const to = this.points[index + 1];
    if (to.tick === from.tick) return to.value;
    const t = (tick - from.tick) / (to.tick - from.tick);
    return this.clampValue(interpolateCurve(from.curve, from.value, to.value, t));
  }
  normalizedAt(tick) {
    if (this.max === this.min) return 0;
    return (this.valueAt(tick) - this.min) / (this.max - this.min);
  }
  sample(fromTick, toTick, stepTicks) {
    if (stepTicks <= 0) throw new RangeError("sample: stepTicks must be positive");
    const out = [];
    for (let tick = fromTick; tick <= toTick; tick += stepTicks) {
      out.push({ tick, value: this.valueAt(tick) });
    }
    return out;
  }
  ramp(fromTick, toTick, fromValue, toValue, curve = "linear") {
    this.addPoint(fromTick, fromValue, { curve });
    this.addPoint(toTick, toValue, { curve: "linear" });
    return this;
  }
  fadeIn(fromTick, durationTicks, peakValue) {
    return this.ramp(fromTick, fromTick + durationTicks, this.min, peakValue, "smooth");
  }
  fadeOut(fromTick, durationTicks, startValue) {
    return this.ramp(fromTick, fromTick + durationTicks, startValue, this.min, "smooth");
  }
  drawSine({ fromTick = 0, toTick = 1920, cycles = 1, center = null, depth = null, resolution = 32 } = {}) {
    const mid = center ?? (this.min + this.max) / 2;
    const amp = depth ?? (this.max - this.min) / 2;
    const steps = Math.max(2, Math.round(resolution * cycles));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const tick = Math.round(fromTick + (toTick - fromTick) * t);
      const value = mid + amp * Math.sin(2 * Math.PI * cycles * t);
      this.addPoint(tick, value, { curve: "sine" });
    }
    return this;
  }
  drawSteps(values, { fromTick = 0, stepTicks = 120 } = {}) {
    values.forEach((value, index) => {
      this.addPoint(fromTick + index * stepTicks, value, { curve: "step" });
    });
    return this;
  }
  scaleValues(factor, offset = 0) {
    for (const point of this.points) point.value = this.clampValue(point.value * factor + offset);
    return this;
  }
  invert() {
    for (const point of this.points) point.value = this.min + this.max - point.value;
    return this;
  }
  shiftTicks(delta) {
    this.points = this.points
      .map((point) => ({ ...point, tick: Math.max(0, point.tick + delta) }))
      .sort((a, b) => a.tick - b.tick);
    return this;
  }
  thin(epsilon = 0.001) {
    if (this.points.length <= 2) return 0;
    const kept = [this.points[0]];
    let removed = 0;
    for (let i = 1; i < this.points.length - 1; i++) {
      const prev = kept[kept.length - 1];
      const current = this.points[i];
      const next = this.points[i + 1];
      const t = (current.tick - prev.tick) / Math.max(1, next.tick - prev.tick);
      const predicted = interpolateCurve(prev.curve, prev.value, next.value, t);
      if (Math.abs(predicted - current.value) <= epsilon) removed += 1;
      else kept.push(current);
    }
    kept.push(this.points[this.points.length - 1]);
    this.points = kept;
    return removed;
  }
  extrema(fromTick = 0, toTick = null, stepTicks = 10) {
    const end = toTick ?? (this.points[this.points.length - 1]?.tick ?? fromTick);
    let min = Infinity;
    let max = -Infinity;
    let minTick = fromTick;
    let maxTick = fromTick;
    for (let tick = fromTick; tick <= end; tick += stepTicks) {
      const value = this.valueAt(tick);
      if (value < min) { min = value; minTick = tick; }
      if (value > max) { max = value; maxTick = tick; }
    }
    return { min, max, minTick, maxTick };
  }
  clone() {
    const lane = new AutomationLane({
      target: this.target, min: this.min, max: this.max,
      defaultValue: this.defaultValue, curve: this.curve,
    });
    lane.points = this.points.map((point) => ({ ...point }));
    return lane;
  }
  toJSON() {
    return {
      id: this.id, target: this.target, min: this.min, max: this.max,
      defaultValue: this.defaultValue, curve: this.curve,
      points: this.points.map((point) => ({ ...point })),
    };
  }
  static fromJSON(data) {
    const lane = new AutomationLane({
      id: data.id, target: data.target, min: data.min, max: data.max,
      defaultValue: data.defaultValue, curve: data.curve,
    });
    for (const point of data.points ?? []) lane.addPoint(point.tick, point.value, { curve: point.curve });
    return lane;
  }
}
export const LFO_SHAPES = ["sine", "triangle", "saw", "ramp", "square", "randomHold", "randomSmooth"];
export class LFO {
  constructor({ shape = "sine", rateHz = 1, depth = 1, offset = 0, phase = 0, seed = 1 } = {}) {
    if (!LFO_SHAPES.includes(shape)) throw new RangeError(`LFO: unknown shape "${shape}"`);
    this.shape = shape;
    this.rateHz = rateHz;
    this.depth = depth;
    this.offset = offset;
    this.phase = phase;
    this.seed = seed;
  }
  rawAt(phaseCycles) {
    const phase = ((phaseCycles % 1) + 1) % 1;
    switch (this.shape) {
      case "triangle": return phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4;
      case "saw": return 1 - phase * 2;
      case "ramp": return phase * 2 - 1;
      case "square": return phase < 0.5 ? 1 : -1;
      case "randomHold": {
        const cycle = Math.floor(phaseCycles);
        const hashed = Math.sin(cycle * 127.1 + this.seed * 311.7) * 43758.5453;
        return (hashed - Math.floor(hashed)) * 2 - 1;
      }
      case "randomSmooth": {
        const cycle = Math.floor(phaseCycles);
        const frac = phaseCycles - cycle;
        const hash = (n) => {
          const hashed = Math.sin(n * 127.1 + this.seed * 311.7) * 43758.5453;
          return (hashed - Math.floor(hashed)) * 2 - 1;
        };
        const smooth = frac * frac * (3 - 2 * frac);
        return lerp(hash(cycle), hash(cycle + 1), smooth);
      }
      case "sine":
      default:
        return Math.sin(2 * Math.PI * phase);
    }
  }
  valueAtSeconds(seconds) {
    return this.offset + this.depth * this.rawAt(seconds * this.rateHz + this.phase);
  }
  valueAtTick(tick, tempoMap) {
    return this.valueAtSeconds(tempoMap.ticksToSeconds(tick));
  }
  setRateFromBpm(bpm, cyclesPerBeat = 0.25) {
    this.rateHz = (bpm / 60) * cyclesPerBeat;
    return this;
  }
  bakeToLane(lane, { fromTick = 0, toTick = 1920, stepTicks = 30, tempoMap = null, bpm = 120, ppq = 480, center = null, depth = null } = {}) {
    const mid = center ?? (lane.min + lane.max) / 2;
    const amp = depth ?? (lane.max - lane.min) / 2;
    for (let tick = fromTick; tick <= toTick; tick += stepTicks) {
      const seconds = tempoMap ? tempoMap.ticksToSeconds(tick) : (tick / ppq) * (60 / bpm);
      const value = mid + amp * this.rawAt(seconds * this.rateHz + this.phase);
      lane.addPoint(tick, value, { curve: "linear" });
    }
    return lane;
  }
  sampleBuffer(sampleRate, durationSeconds) {
    const count = Math.max(1, Math.round(sampleRate * durationSeconds));
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = this.valueAtSeconds(i / sampleRate);
    return out;
  }
  toJSON() {
    return { shape: this.shape, rateHz: this.rateHz, depth: this.depth, offset: this.offset, phase: this.phase, seed: this.seed };
  }
  static fromJSON(data) {
    return new LFO(data);
  }
}
export class AutomationSet {
  constructor() {
    this.lanes = new Map();
  }
  addLane(lane) {
    this.lanes.set(lane.target, lane);
    return lane;
  }
  laneFor(target, options = {}) {
    if (!this.lanes.has(target)) this.lanes.set(target, new AutomationLane({ target, ...options }));
    return this.lanes.get(target);
  }
  valueAt(target, tick, fallback = 0) {
    const lane = this.lanes.get(target);
    return lane ? lane.valueAt(tick) : fallback;
  }
  valuesAt(tick) {
    const out = {};
    for (const [target, lane] of this.lanes) out[target] = lane.valueAt(tick);
    return out;
  }
  removeLane(target) {
    return this.lanes.delete(target);
  }
  get size() {
    return this.lanes.size;
  }
  toJSON() {
    return { lanes: [...this.lanes.values()].map((lane) => lane.toJSON()) };
  }
  static fromJSON(data) {
    const set = new AutomationSet();
    for (const laneData of data.lanes ?? []) set.addLane(AutomationLane.fromJSON(laneData));
    return set;
  }
}
export function envelopeValueAt(attack, decay, sustain, release, noteOnSeconds, noteOffSeconds, timeSeconds) {
  if (timeSeconds < noteOnSeconds) return 0;
  const sinceOn = timeSeconds - noteOnSeconds;
  if (noteOffSeconds === null || timeSeconds < noteOffSeconds) {
    if (sinceOn < attack) return attack === 0 ? 1 : sinceOn / attack;
    const sinceAttack = sinceOn - attack;
    if (sinceAttack < decay) return 1 - (1 - sustain) * (decay === 0 ? 1 : sinceAttack / decay);
    return sustain;
  }
  const levelAtOff = envelopeValueAt(attack, decay, sustain, release, noteOnSeconds, null, noteOffSeconds);
  const sinceOff = timeSeconds - noteOffSeconds;
  if (release === 0 || sinceOff >= release) return 0;
  return levelAtOff * (1 - sinceOff / release);
}
