import { TAU, clamp, clamp01, wrapPhase, SeededRandom, noteDivisionSeconds } from "./core.mjs";
export const LFO_SHAPES = ["sine", "triangle", "sawUp", "sawDown", "square", "pulse", "sampleHold", "smoothRandom", "exponential", "logarithmic"];
export function lfoShapeValue(shape, phase, pulseWidth = 0.5) {
  const p = wrapPhase(phase);
  if (shape === "sine") return Math.sin(TAU * p);
  if (shape === "triangle") return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  if (shape === "sawUp") return 2 * p - 1;
  if (shape === "sawDown") return 1 - 2 * p;
  if (shape === "square") return p < 0.5 ? 1 : -1;
  if (shape === "pulse") return p < pulseWidth ? 1 : -1;
  if (shape === "exponential") return Math.pow(p, 2) * 2 - 1;
  if (shape === "logarithmic") return Math.sqrt(p) * 2 - 1;
  if (shape === "halfSine") return Math.sin(Math.PI * p) * 2 - 1;
  if (shape === "absSine") return Math.abs(Math.sin(TAU * p)) * 2 - 1;
  throw new RangeError("unknown lfo shape " + shape);
}
export class Lfo {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = params.rateHz ?? 2;
    this.shape = params.shape ?? "sine";
    this.depth = params.depth ?? 1;
    this.phase = params.phase ?? 0;
    this.pulseWidth = params.pulseWidth ?? 0.5;
    this.fadeInSeconds = params.fadeIn ?? 0;
    this.delaySeconds = params.delay ?? 0;
    this.bipolar = params.bipolar ?? true;
    this.retrigger = params.retrigger ?? true;
    this.rng = new SeededRandom(params.seed ?? 777);
    this.heldValue = this.rng.bipolar();
    this.nextHeldValue = this.rng.bipolar();
    this.elapsed = 0;
    this.lastPhase = this.phase;
    this.value = 0;
  }
  setRateHz(hz) { this.rateHz = clamp(hz, 0.001, 100); }
  setRateFromDivision(bpm, division) {
    const seconds = noteDivisionSeconds(bpm, division);
    this.setRateHz(1 / seconds);
    return this.rateHz;
  }
  noteOn() {
    this.elapsed = 0;
    if (this.retrigger) {
      this.phase = 0;
      this.lastPhase = 0;
      this.heldValue = this.rng.bipolar();
      this.nextHeldValue = this.rng.bipolar();
    }
  }
  fadeGain() {
    if (this.elapsed < this.delaySeconds) return 0;
    if (this.fadeInSeconds <= 0) return 1;
    return clamp01((this.elapsed - this.delaySeconds) / this.fadeInSeconds);
  }
  rawValue() {
    if (this.shape === "sampleHold") return this.heldValue;
    if (this.shape === "smoothRandom") {
      const t = wrapPhase(this.phase);
      const smooth = t * t * (3 - 2 * t);
      return this.heldValue + (this.nextHeldValue - this.heldValue) * smooth;
    }
    return lfoShapeValue(this.shape, this.phase, this.pulseWidth);
  }
  process() {
    this.elapsed += 1 / this.sampleRate;
    const raw = this.rawValue();
    const shaped = this.bipolar ? raw : (raw + 1) / 2;
    this.value = shaped * this.depth * this.fadeGain();
    this.lastPhase = this.phase;
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    if (this.phase < this.lastPhase) {
      this.heldValue = this.nextHeldValue;
      this.nextHeldValue = this.rng.bipolar();
    }
    return this.value;
  }
  processBlock(out) {
    for (let i = 0; i < out.length; i++) out[i] = this.process();
    return out;
  }
  reset() {
    this.phase = 0;
    this.elapsed = 0;
    this.value = 0;
  }
}
export class ModulationMatrix {
  constructor() {
    this.routes = [];
  }
  addRoute(source, destination, amount) {
    if (!source || !destination) throw new RangeError("route needs source and destination");
    const route = { source, destination, amount: clamp(amount, -2, 2), enabled: true };
    this.routes.push(route);
    return route;
  }
  removeRoute(source, destination) {
    const before = this.routes.length;
    this.routes = this.routes.filter((r) => !(r.source === source && r.destination === destination));
    return before - this.routes.length;
  }
  clear() { this.routes = []; }
  evaluate(sourceValues) {
    const out = {};
    for (const route of this.routes) {
      if (!route.enabled) continue;
      const value = sourceValues[route.source] ?? 0;
      out[route.destination] = (out[route.destination] ?? 0) + value * route.amount;
    }
    return out;
  }
  routesFor(destination) {
    return this.routes.filter((r) => r.destination === destination);
  }
  setAmount(source, destination, amount) {
    const route = this.routes.find((r) => r.source === source && r.destination === destination);
    if (!route) return false;
    route.amount = clamp(amount, -2, 2);
    return true;
  }
}
export function vibratoCents(lfoValue, depthCents = 25) {
  return lfoValue * depthCents;
}
export function tremoloGain(lfoValue, depth = 0.5) {
  return 1 - clamp01(depth) * (0.5 - 0.5 * clamp(lfoValue, -1, 1));
}
export function autoPan(lfoValue, depth = 1) {
  return clamp(lfoValue * depth, -1, 1);
}
