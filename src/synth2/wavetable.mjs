import { TAU, clamp, clamp01, wrapPhase, wrapIndex, cubicInterp, SeededRandom } from "./core.mjs";
export const WAVETABLE_SIZE = 2048;
export const HARMONIC_RECIPES = {
  sine: [[1, 1, 0]],
  sawBright: [[1, 1.0, 0], [2, 0.5, 0], [3, 0.333333, 0], [4, 0.25, 0], [5, 0.2, 0], [6, 0.166667, 0], [7, 0.142857, 0], [8, 0.125, 0], [9, 0.111111, 0], [10, 0.1, 0], [11, 0.090909, 0], [12, 0.083333, 0], [13, 0.076923, 0], [14, 0.071429, 0], [15, 0.066667, 0], [16, 0.0625, 0], [17, 0.058824, 0], [18, 0.055556, 0], [19, 0.052632, 0], [20, 0.05, 0], [21, 0.047619, 0], [22, 0.045455, 0], [23, 0.043478, 0], [24, 0.041667, 0], [25, 0.04, 0], [26, 0.038462, 0], [27, 0.037037, 0], [28, 0.035714, 0], [29, 0.034483, 0], [30, 0.033333, 0], [31, 0.032258, 0], [32, 0.03125, 0]],
  sawMellow: [[1, 1.0, 0], [2, 0.25, 0], [3, 0.111111, 0], [4, 0.0625, 0], [5, 0.04, 0], [6, 0.027778, 0], [7, 0.020408, 0], [8, 0.015625, 0], [9, 0.012346, 0], [10, 0.01, 0], [11, 0.008264, 0], [12, 0.006944, 0], [13, 0.005917, 0], [14, 0.005102, 0], [15, 0.004444, 0], [16, 0.003906, 0]],
  square: [[1, 1.0, 0], [3, 0.333333, 0], [5, 0.2, 0], [7, 0.142857, 0], [9, 0.111111, 0], [11, 0.090909, 0], [13, 0.076923, 0], [15, 0.066667, 0], [17, 0.058824, 0], [19, 0.052632, 0], [21, 0.047619, 0], [23, 0.043478, 0], [25, 0.04, 0], [27, 0.037037, 0], [29, 0.034483, 0], [31, 0.032258, 0]],
  squareSoft: [[1, 1.0, 0], [3, 0.111111, 0], [5, 0.04, 0], [7, 0.020408, 0], [9, 0.012346, 0], [11, 0.008264, 0], [13, 0.005917, 0], [15, 0.004444, 0]],
  triangle: [[1, 1.0, 0], [3, -0.111111, 0], [5, 0.04, 0], [7, -0.020408, 0], [9, 0.012346, 0], [11, -0.008264, 0], [13, 0.005917, 0], [15, -0.004444, 0], [17, 0.00346, 0], [19, -0.00277, 0], [21, 0.002268, 0], [23, -0.00189, 0], [25, 0.0016, 0], [27, -0.001372, 0], [29, 0.001189, 0], [31, -0.001041, 0]],
  pulse25: [[1, 0.707107, 0], [2, 0.5, 0], [3, 0.235702, 0], [4, 0.0, 0], [5, 0.141421, 0], [6, 0.166667, 0], [7, 0.101015, 0], [8, 0.0, 0], [9, 0.078567, 0], [10, 0.1, 0], [11, 0.064282, 0], [12, 0.0, 0], [13, 0.054393, 0], [14, 0.071429, 0], [15, 0.04714, 0], [16, 0.0, 0], [17, 0.041595, 0], [18, 0.055556, 0], [19, 0.037216, 0], [20, 0.0, 0], [21, 0.033672, 0], [22, 0.045455, 0], [23, 0.030744, 0], [24, 0.0, 0]],
  pulse10: [[1, 0.309017, 0], [2, 0.293893, 0], [3, 0.269672, 0], [4, 0.237764, 0], [5, 0.2, 0], [6, 0.158509, 0], [7, 0.115574, 0], [8, 0.073473, 0], [9, 0.034335, 0], [10, 0.0, 0], [11, 0.028092, 0], [12, 0.048982, 0], [13, 0.062232, 0], [14, 0.067933, 0], [15, 0.066667, 0], [16, 0.059441, 0], [17, 0.047589, 0], [18, 0.032655, 0], [19, 0.016264, 0], [20, 0.0, 0], [21, 0.014715, 0], [22, 0.026718, 0], [23, 0.035175, 0], [24, 0.039627, 0]],
  organ: [[1, 1, 0], [2, 0.7, 0], [3, 0.45, 0], [4, 0.6, 0], [6, 0.3, 0], [8, 0.35, 0], [12, 0.15, 0], [16, 0.1, 0]],
  bell: [[1, 1, 0], [2.76, 0.6, 0.3], [5.4, 0.35, 1.1], [8.9, 0.2, 2.0]],
  electricPiano: [[1, 1, 0], [2, 0.35, 0], [3, 0.18, 0], [4, 0.08, 0], [7, 0.05, 0.5]],
  formantA: [[1, 0.4, 0], [3, 0.7, 0], [5, 1, 0], [7, 0.6, 0], [9, 0.3, 0], [12, 0.15, 0]],
  formantE: [[1, 0.3, 0], [4, 0.5, 0], [8, 1, 0], [11, 0.6, 0], [15, 0.25, 0]],
  formantO: [[1, 0.8, 0], [2, 0.6, 0], [4, 1, 0], [6, 0.4, 0], [8, 0.18, 0]],
  brass: [[1, 0.822109, 0], [2, 0.496362, 0], [3, 0.310535, 0], [4, 0.166874, 0], [5, 0.064922, 0], [6, 0.010702, 0], [7, 0.001253, 0], [8, 0.023046, 0], [9, 0.05649, 0], [10, 0.082849, 0], [11, 0.090371, 0], [12, 0.077275, 0], [13, 0.050735, 0], [14, 0.022626, 0], [15, 0.00401, 0], [16, 0.000651, 0], [17, 0.011231, 0], [18, 0.028712, 0], [19, 0.043936, 0], [20, 0.049765, 0]],
  strings: [[1, 1.0, 0.12], [2, 0.406126, 0.24], [3, 0.239741, 0.36], [4, 0.164938, 0.48], [5, 0.123407, 0.6], [6, 0.097365, 0.72], [7, 0.079684, 0.84], [8, 0.066986, 0.96], [9, 0.057476, 1.08], [10, 0.050119, 1.2], [11, 0.044278, 1.3199999999999998], [12, 0.039543, 1.44], [13, 0.035635, 1.56], [14, 0.032362, 1.68], [15, 0.029586, 1.7999999999999998], [16, 0.027205, 1.92], [17, 0.025143, 2.04], [18, 0.023342, 2.16], [19, 0.021758, 2.28], [20, 0.020355, 2.4], [21, 0.019104, 2.52], [22, 0.017983, 2.6399999999999997], [23, 0.016973, 2.76], [24, 0.016059, 2.88]],
  clarinet: [[1, 1.0, 0], [3, 0.19245, 0], [5, 0.089443, 0], [7, 0.053995, 0], [9, 0.037037, 0], [11, 0.02741, 0], [13, 0.021335, 0], [15, 0.017213, 0], [17, 0.014267, 0], [19, 0.012075, 0], [21, 0.010391, 0], [23, 0.009066, 0]],
  oboe: [[1, 1.0, 0], [2, 0.535887, 0], [3, 0.372041, 0], [4, 0.287175, 0], [5, 0.234924, 0], [6, 0.199372, 0], [7, 0.173545, 0], [8, 0.153893, 0], [9, 0.138415, 0], [10, 0.125893, 0], [11, 0.115544, 0], [12, 0.106841, 0], [13, 0.099415, 0], [14, 0.093, 0], [15, 0.087401, 0], [16, 0.082469, 0], [17, 0.07809, 0], [18, 0.074175, 0]],
  bassSaw: [[1, 1, 0], [2, 0.55, 0], [3, 0.33, 0], [4, 0.2, 0], [5, 0.12, 0]],
  subSineHarmonic: [[1, 1, 0], [2, 0.25, 0], [3, 0.06, 0]],
  metallic: [[1, 0.7, 0], [3.01, 0.5, 0.4], [4.16, 0.4, 1.2], [6.79, 0.25, 2.2], [9.5, 0.12, 0.8]],
  hollow: [[1, 1, 0], [3, 0.15, 0], [5, 0.45, 0], [7, 0.1, 0], [9, 0.25, 0]],
  reed: [[1, 1.0, 0], [2, 0.5, 0], [3, 0.066667, 0], [4, 0.25, 0], [5, 0.2, 0], [6, 0.033333, 0], [7, 0.142857, 0], [8, 0.125, 0], [9, 0.022222, 0], [10, 0.1, 0], [11, 0.090909, 0], [12, 0.016667, 0], [13, 0.076923, 0], [14, 0.071429, 0], [15, 0.013333, 0], [16, 0.0625, 0], [17, 0.058824, 0], [18, 0.011111, 0]],
  chipArp: [[1, 1, 0], [2, 0.5, 0], [4, 0.5, 0], [8, 0.25, 0], [16, 0.12, 0]],
};

export function tableFromHarmonics(harmonics, size = WAVETABLE_SIZE) {
  const table = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const phase = i / size;
    let sum = 0;
    for (const [ratio, amp, phaseOff] of harmonics) {
      sum += amp * Math.sin(TAU * ratio * phase + phaseOff);
    }
    table[i] = sum;
  }
  return normalizeTable(table);
}
export function normalizeTable(table, peak = 1) {
  let max = 0;
  for (let i = 0; i < table.length; i++) max = Math.max(max, Math.abs(table[i]));
  const out = new Float32Array(table.length);
  if (max === 0) return out;
  const g = peak / max;
  for (let i = 0; i < table.length; i++) out[i] = table[i] * g;
  return out;
}
export function removeDc(table) {
  let mean = 0;
  for (let i = 0; i < table.length; i++) mean += table[i];
  mean /= table.length;
  const out = new Float32Array(table.length);
  for (let i = 0; i < table.length; i++) out[i] = table[i] - mean;
  return out;
}
export function naiveWaveform(shape, phase) {
  const p = wrapPhase(phase);
  if (shape === "sine") return Math.sin(TAU * p);
  if (shape === "saw") return 2 * p - 1;
  if (shape === "square") return p < 0.5 ? 1 : -1;
  if (shape === "triangle") return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  if (shape === "pulse") return p < 0.25 ? 1 : -1 / 3;
  if (shape === "rampDown") return 1 - 2 * p;
  throw new RangeError("unknown shape " + shape);
}
export function tableFromShape(shape, size = WAVETABLE_SIZE, pulseWidth = 0.5) {
  const table = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const p = i / size;
    if (shape === "pulseWidth") table[i] = p < pulseWidth ? 1 : -pulseWidth / (1 - pulseWidth);
    else table[i] = naiveWaveform(shape, p);
  }
  return normalizeTable(removeDc(table));
}
export function polyBlep(phase, phaseInc) {
  const p = wrapPhase(phase);
  const dt = Math.abs(phaseInc);
  if (dt === 0) return 0;
  if (p < dt) {
    const t = p / dt;
    return 2 * t - t * t - 1;
  }
  if (p > 1 - dt) {
    const t = (p - 1) / dt;
    return t * t + 2 * t + 1;
  }
  return 0;
}
export function blepSaw(phase, phaseInc) {
  return 2 * wrapPhase(phase) - 1 - polyBlep(phase, phaseInc);
}
export function blepSquare(phase, phaseInc, pulseWidth = 0.5) {
  const p = wrapPhase(phase);
  let y = p < pulseWidth ? 1 : -1;
  y += polyBlep(p, phaseInc);
  y -= polyBlep(wrapPhase(p - pulseWidth), phaseInc);
  return y;
}
export function dftMagnitudes(table, maxHarmonic = 32) {
  const n = table.length;
  const out = new Float32Array(maxHarmonic + 1);
  for (let h = 0; h <= maxHarmonic; h++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const angle = TAU * h * i / n;
      re += table[i] * Math.cos(angle);
      im -= table[i] * Math.sin(angle);
    }
    out[h] = Math.sqrt(re * re + im * im) * 2 / n;
  }
  return out;
}
export function bandlimitTable(table, maxHarmonic) {
  const n = table.length;
  const harmonics = [];
  for (let h = 1; h <= maxHarmonic; h++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const angle = TAU * h * i / n;
      re += table[i] * Math.cos(angle);
      im -= table[i] * Math.sin(angle);
    }
    const amp = Math.sqrt(re * re + im * im) * 2 / n;
    const phase = Math.atan2(im, re) + Math.PI / 2;
    if (amp > 1e-9) harmonics.push([h, amp, phase]);
  }
  return tableFromHarmonics(harmonics, n);
}
export function morphTables(a, b, t) {
  if (a.length !== b.length) throw new RangeError("table size mismatch");
  const x = clamp01(t);
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] * (1 - x) + b[i] * x;
  return out;
}
export function spectralMorph(a, b, t, maxHarmonic = 48) {
  const x = clamp01(t);
  const magA = dftMagnitudes(a, maxHarmonic);
  const magB = dftMagnitudes(b, maxHarmonic);
  const harmonics = [];
  for (let h = 1; h <= maxHarmonic; h++) {
    const amp = Math.sqrt(Math.max(0, magA[h] * magB[h])) * (1 - Math.abs(x - 0.5) * 2) + (magA[h] * (1 - x) + magB[h] * x) * Math.abs(x - 0.5) * 2;
    if (amp > 1e-7) harmonics.push([h, amp, 0]);
  }
  return tableFromHarmonics(harmonics, a.length);
}
export function waveshapeTable(table, drive, kind = "tanh") {
  const out = new Float32Array(table.length);
  for (let i = 0; i < table.length; i++) {
    const x = table[i] * drive;
    if (kind === "tanh") out[i] = Math.tanh(x);
    else if (kind === "cubic") out[i] = clamp(x - x * x * x / 3, -1, 1);
    else if (kind === "fold") out[i] = Math.sin(x * Math.PI / 2);
    else if (kind === "rectify") out[i] = Math.abs(x) * 2 - 1;
    else throw new RangeError("unknown waveshape " + kind);
  }
  return normalizeTable(removeDc(out));
}
export function phaseDistortTable(table, amount) {
  const out = new Float32Array(table.length);
  const a = clamp(amount, -0.95, 0.95);
  for (let i = 0; i < table.length; i++) {
    const p = i / table.length;
    const warped = p + a * Math.sin(TAU * p) / TAU;
    out[i] = sampleTable(table, warped, "cubic");
  }
  return normalizeTable(removeDc(out));
}
export function sampleTable(table, phase, interpolation = "linear") {
  const n = table.length;
  const pos = wrapPhase(phase) * n;
  const idx = Math.floor(pos);
  const frac = pos - idx;
  if (interpolation === "none") return table[wrapIndex(idx, n)];
  if (interpolation === "linear") {
    const a = table[wrapIndex(idx, n)];
    const b = table[wrapIndex(idx + 1, n)];
    return a + (b - a) * frac;
  }
  if (interpolation === "cubic") {
    return cubicInterp(table[wrapIndex(idx - 1, n)], table[wrapIndex(idx, n)], table[wrapIndex(idx + 1, n)], table[wrapIndex(idx + 2, n)], frac);
  }
  throw new RangeError("unknown interpolation " + interpolation);
}
export class Wavetable {
  constructor(frames, size = WAVETABLE_SIZE) {
    if (!frames.length) throw new RangeError("wavetable needs frames");
    this.size = size;
    this.frames = frames.map((f) => f.length === size ? Float32Array.from(f) : resampleTable(f, size));
  }
  static fromRecipeNames(names, size = WAVETABLE_SIZE) {
    const frames = names.map((name) => {
      const recipe = HARMONIC_RECIPES[name];
      if (!recipe) throw new RangeError("unknown recipe " + name);
      return tableFromHarmonics(recipe, size);
    });
    return new Wavetable(frames, size);
  }
  static morphPair(nameA, nameB, frameCount = 16, size = WAVETABLE_SIZE) {
    const a = tableFromHarmonics(HARMONIC_RECIPES[nameA], size);
    const b = tableFromHarmonics(HARMONIC_RECIPES[nameB], size);
    const frames = [];
    for (let i = 0; i < frameCount; i++) frames.push(morphTables(a, b, frameCount === 1 ? 0 : i / (frameCount - 1)));
    return new Wavetable(frames, size);
  }
  frameCount() { return this.frames.length; }
  sample(phase, morph = 0, interpolation = "linear") {
    const pos = clamp01(morph) * (this.frames.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = sampleTable(this.frames[idx], phase, interpolation);
    if (frac === 0 || idx + 1 >= this.frames.length) return a;
    const b = sampleTable(this.frames[idx + 1], phase, interpolation);
    return a + (b - a) * frac;
  }
  frameAt(morph) {
    const pos = clamp01(morph) * (this.frames.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    if (frac === 0 || idx + 1 >= this.frames.length) return Float32Array.from(this.frames[idx]);
    return morphTables(this.frames[idx], this.frames[idx + 1], frac);
  }
  addFrame(table) { this.frames.push(resampleTable(table, this.size)); }
  reversed() { return new Wavetable(this.frames.slice().reverse(), this.size); }
  brightness(morph = 0) {
    const mags = dftMagnitudes(this.frameAt(morph), 32);
    let weighted = 0;
    let total = 0;
    for (let h = 1; h < mags.length; h++) { weighted += h * mags[h]; total += mags[h]; }
    return total === 0 ? 0 : weighted / total;
  }
}
export function resampleTable(table, newSize) {
  const out = new Float32Array(newSize);
  for (let i = 0; i < newSize; i++) out[i] = sampleTable(table, i / newSize, "cubic");
  return out;
}
export class WavetableOscillator {
  constructor(wavetable, sampleRate = 44100) {
    this.wavetable = wavetable;
    this.sampleRate = sampleRate;
    this.frequency = 440;
    this.phase = 0;
    this.morph = 0;
    this.detuneCents = 0;
    this.interpolation = "linear";
    this.phaseModAmount = 0;
  }
  setFrequency(freq) { this.frequency = clamp(freq, 0.01, this.sampleRate / 2); }
  setNote(note, tuning = 440) { this.setFrequency(tuning * Math.pow(2, (note - 69) / 12)); }
  reset(phase = 0) { this.phase = wrapPhase(phase); }
  phaseIncrement() {
    return this.frequency * Math.pow(2, this.detuneCents / 1200) / this.sampleRate;
  }
  process(phaseMod = 0, morphMod = 0) {
    const out = this.wavetable.sample(this.phase + phaseMod * this.phaseModAmount, clamp01(this.morph + morphMod), this.interpolation);
    this.phase = wrapPhase(this.phase + this.phaseIncrement());
    return out;
  }
  processBlock(out, morphMod = 0) {
    for (let i = 0; i < out.length; i++) out[i] = this.process(0, morphMod);
    return out;
  }
  syncTo(masterPhase) { this.phase = wrapPhase(masterPhase); }
}
export class NoiseGenerator {
  constructor(seed = 12345, sampleRate = 44100) {
    this.rng = new SeededRandom(seed);
    this.sampleRate = sampleRate;
    this.pinkState = [0, 0, 0, 0, 0, 0, 0];
    this.brownState = 0;
    this.lastWhite = 0;
  }
  white() { this.lastWhite = this.rng.bipolar(); return this.lastWhite; }
  pink() {
    const white = this.white();
    const s = this.pinkState;
    s[0] = 0.99886 * s[0] + white * 0.0555179;
    s[1] = 0.99332 * s[1] + white * 0.0750759;
    s[2] = 0.96900 * s[2] + white * 0.1538520;
    s[3] = 0.86650 * s[3] + white * 0.3104856;
    s[4] = 0.55000 * s[4] + white * 0.5329522;
    s[5] = -0.7616 * s[5] - white * 0.0168980;
    const out = s[0] + s[1] + s[2] + s[3] + s[4] + s[5] + s[6] + white * 0.5362;
    s[6] = white * 0.115926;
    return clamp(out * 0.11, -1, 1);
  }
  brown() {
    const white = this.white();
    this.brownState = (this.brownState + 0.02 * white) / 1.02;
    return clamp(this.brownState * 3.5, -1, 1);
  }
  blue() {
    const white = this.white();
    const out = white - this.lastWhite;
    return clamp(out * 0.5, -1, 1);
  }
  process(kind = "white") {
    if (kind === "pink") return this.pink();
    if (kind === "brown") return this.brown();
    if (kind === "blue") return this.blue();
    return this.white();
  }
  reset(seed) {
    if (seed !== undefined) this.rng.reseed(seed);
    this.pinkState = [0, 0, 0, 0, 0, 0, 0];
    this.brownState = 0;
  }
}
export function buildDefaultWavetable(size = WAVETABLE_SIZE) {
  return Wavetable.fromRecipeNames(["sine", "triangle", "squareSoft", "sawMellow", "sawBright", "formantA", "brass", "metallic"], size);
}
export function buildVocalWavetable(size = WAVETABLE_SIZE) {
  return Wavetable.fromRecipeNames(["formantO", "formantA", "formantE", "reed"], size);
}
export function buildBassWavetable(size = WAVETABLE_SIZE) {
  return Wavetable.fromRecipeNames(["subSineHarmonic", "bassSaw", "square", "sawBright"], size);
}
export function mipLevels(table, levels = 6) {
  const out = [];
  let maxHarmonic = 256;
  for (let i = 0; i < levels; i++) {
    out.push(bandlimitTable(table, Math.max(1, maxHarmonic)));
    maxHarmonic = Math.floor(maxHarmonic / 2);
  }
  return out;
}
export function chooseMipLevel(frequency, sampleRate, levels) {
  const nyquistHarmonic = sampleRate / 2 / Math.max(1, frequency);
  let level = 0;
  let cap = 256;
  while (level < levels - 1 && cap > nyquistHarmonic) { level++; cap /= 2; }
  return level;
}
