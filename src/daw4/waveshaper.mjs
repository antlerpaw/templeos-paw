import { assertSampleRate, clamp, clamp01, dbToGain, ensureOutput, DcBlocker } from './util.mjs';
import { Biquad } from './biquad.mjs';
export const SHAPER_TYPES = Object.freeze([
  'tanh', 'soft', 'hard', 'fuzz', 'diode', 'triode', 'pentode',
  'asymmetric', 'octave', 'foldback', 'sine', 'cubic', 'exponential',
]);
export function shapeTanh(x, drive = 1) {
  return Math.tanh(x * drive);
}
export function shapeSoft(x, drive = 1) {
  const v = x * drive;
  if (v > 1) return 1;
  if (v < -1) return -1;
  return v * (1.5 - 0.5 * v * v);
}
export function shapeHard(x, drive = 1) {
  return clamp(x * drive, -1, 1);
}
export function shapeCubic(x, drive = 1) {
  const v = clamp(x * drive, -1.5, 1.5);
  return v - (v * v * v) / 3;
}
export function shapeDiode(x, drive = 1) {
  const v = x * drive;
  const sign = v < 0 ? -1 : 1;
  const a = Math.abs(v);
  return sign * (1 - Math.exp(-a)) / (1 + 0.25 * a);
}
export function shapeFuzz(x, drive = 1, bias = 0.12) {
  const v = (x + bias) * drive * 3;
  const clipped = clamp(v, -1, 1);
  const gated = Math.abs(x) < 0.015 ? clipped * (Math.abs(x) / 0.015) : clipped;
  return gated - bias * 0.4;
}
export function shapeTriode(x, drive = 1, bias = 0.18) {
  const v = x * drive + bias;
  const shaped = v >= 0
    ? 1 - Math.exp(-1.6 * v)
    : -1 + Math.exp(1.15 * v);
  const offset = 1 - Math.exp(-1.6 * bias);
  return clamp((shaped - offset) * 1.25, -1.15, 1.15);
}
export function shapePentode(x, drive = 1) {
  const v = x * drive;
  const knee = 0.72;
  const a = Math.abs(v);
  const sign = v < 0 ? -1 : 1;
  if (a <= knee) return v * 1.08;
  const excess = a - knee;
  return sign * (knee * 1.08 + 0.24 * Math.tanh(excess * 3.2));
}
export function shapeAsymmetric(x, drive = 1, asymmetry = 0.35) {
  const positiveDrive = drive * (1 + asymmetry);
  const negativeDrive = drive * (1 - asymmetry * 0.6);
  if (x >= 0) return Math.tanh(x * positiveDrive);
  return Math.tanh(x * negativeDrive);
}
export function shapeOctave(x, drive = 1) {
  const driven = Math.tanh(x * drive * 1.5);
  const rectified = Math.abs(driven) * 2 - 0.55;
  return clamp(driven * 0.45 + rectified * 0.65, -1, 1);
}
export function shapeFoldback(x, drive = 1) {
  let v = x * drive;
  let guard = 0;
  while ((v > 1 || v < -1) && guard < 8) {
    if (v > 1) v = 2 - v;
    if (v < -1) v = -2 - v;
    guard++;
  }
  return clamp(v, -1, 1);
}
export function shapeSine(x, drive = 1) {
  return Math.sin(clamp(x * drive, -1.4, 1.4) * Math.PI * 0.5);
}
export function shapeExponential(x, drive = 1) {
  const v = x * drive;
  const sign = v < 0 ? -1 : 1;
  return sign * (1 - Math.exp(-Math.abs(v) * 1.8));
}
export function applyShaper(type, x, drive = 1, options = {}) {
  switch (type) {
    case 'tanh': return shapeTanh(x, drive);
    case 'soft': return shapeSoft(x, drive);
    case 'hard': return shapeHard(x, drive);
    case 'fuzz': return shapeFuzz(x, drive, options.bias ?? 0.12);
    case 'diode': return shapeDiode(x, drive);
    case 'triode': return shapeTriode(x, drive, options.bias ?? 0.18);
    case 'pentode': return shapePentode(x, drive);
    case 'asymmetric': return shapeAsymmetric(x, drive, options.asymmetry ?? 0.35);
    case 'octave': return shapeOctave(x, drive);
    case 'foldback': return shapeFoldback(x, drive);
    case 'sine': return shapeSine(x, drive);
    case 'cubic': return shapeCubic(x, drive) * 0.75;
    case 'exponential': return shapeExponential(x, drive);
    default: throw new RangeError(`unknown waveshaper type: ${type}`);
  }
}
export function transferCurve(type, drive = 1, points = 257, options = {}) {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    curve[i] = applyShaper(type, x, drive, options);
  }
  return curve;
}
export class Oversampler {
  constructor(factor = 4) {
    this.factor = [1, 2, 4, 8].includes(factor) ? factor : 4;
    this.history = new Float32Array(8);
  }
  reset() {
    this.history.fill(0);
  }
  upsampleSample(x) {
    const out = new Float32Array(this.factor);
    const prev = this.history[0];
    for (let i = 0; i < this.factor; i++) {
      const t = (i + 1) / this.factor;
      out[i] = prev + (x - prev) * t;
    }
    this.history[0] = x;
    return out;
  }
  downsampleBlock(block) {
    let sum = 0;
    let weightSum = 0;
    for (let i = 0; i < block.length; i++) {
      const weight = 1 - Math.abs(i - (block.length - 1) / 2) / block.length;
      sum += block[i] * weight;
      weightSum += weight;
    }
    return weightSum === 0 ? 0 : sum / weightSum;
  }
}
export class Waveshaper {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.type = options.type ?? 'tanh';
    this.driveDb = options.driveDb ?? 12;
    this.levelDb = options.levelDb ?? -6;
    this.bias = options.bias ?? 0.12;
    this.asymmetry = options.asymmetry ?? 0.3;
    this.oversampleFactor = options.oversample ?? 4;
    this.oversampler = new Oversampler(this.oversampleFactor);
    this.dcBlocker = new DcBlocker(sampleRate, 12);
    this.preHighpass = new Biquad(sampleRate, 'highpass', options.preHighpassHz ?? 75, 0.7071);
    this.postLowpass = new Biquad(sampleRate, 'lowpass', options.postLowpassHz ?? 9500, 0.7071);
    this.enabled = options.enabled ?? true;
    this.validateType();
  }
  validateType() {
    if (!SHAPER_TYPES.includes(this.type)) throw new RangeError(`unknown waveshaper type: ${this.type}`);
  }
  setType(type) {
    this.type = type;
    this.validateType();
    return this;
  }
  setDriveDb(db) {
    this.driveDb = clamp(db, -12, 60);
    return this;
  }
  setDriveNormalized(value) {
    this.driveDb = clamp01(value) * 48;
    return this;
  }
  driveNormalized() {
    return clamp01(this.driveDb / 48);
  }
  setLevelDb(db) {
    this.levelDb = clamp(db, -36, 12);
    return this;
  }
  setBias(bias) {
    this.bias = clamp(bias, -0.6, 0.6);
    return this;
  }
  setAsymmetry(value) {
    this.asymmetry = clamp(value, -0.9, 0.9);
    return this;
  }
  setOversample(factor) {
    this.oversampleFactor = factor;
    this.oversampler = new Oversampler(factor);
    return this;
  }
  setPreHighpassHz(hz) {
    this.preHighpass.setFrequency(hz);
    return this;
  }
  setPostLowpassHz(hz) {
    this.postLowpass.setFrequency(hz);
    return this;
  }
  reset() {
    this.oversampler.reset();
    this.dcBlocker.reset();
    this.preHighpass.reset();
    this.postLowpass.reset();
  }
  driveGain() {
    return dbToGain(this.driveDb);
  }
  processSample(x) {
    if (!this.enabled) return x;
    const filtered = this.preHighpass.processSample(x);
    const drive = this.driveGain();
    let shaped;
    if (this.oversampleFactor <= 1) {
      shaped = applyShaper(this.type, filtered, drive, this);
    } else {
      const up = this.oversampler.upsampleSample(filtered);
      const shapedBlock = new Float32Array(up.length);
      for (let i = 0; i < up.length; i++) {
        shapedBlock[i] = applyShaper(this.type, up[i], drive, this);
      }
      shaped = this.oversampler.downsampleBlock(shapedBlock);
    }
    const levelled = shaped * dbToGain(this.levelDb);
    const blocked = this.dcBlocker.processSample(levelled);
    return this.postLowpass.processSample(blocked);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return {
      type: this.type,
      driveDb: this.driveDb,
      levelDb: this.levelDb,
      bias: this.bias,
      asymmetry: this.asymmetry,
      oversample: this.oversampleFactor,
      preHighpassHz: this.preHighpass.frequency,
      postLowpassHz: this.postLowpass.frequency,
      enabled: this.enabled,
    };
  }
  setParams(params = {}) {
    if (params.type !== undefined) this.setType(params.type);
    if (params.driveDb !== undefined) this.setDriveDb(params.driveDb);
    if (params.levelDb !== undefined) this.setLevelDb(params.levelDb);
    if (params.bias !== undefined) this.setBias(params.bias);
    if (params.asymmetry !== undefined) this.setAsymmetry(params.asymmetry);
    if (params.oversample !== undefined) this.setOversample(params.oversample);
    if (params.preHighpassHz !== undefined) this.setPreHighpassHz(params.preHighpassHz);
    if (params.postLowpassHz !== undefined) this.setPostLowpassHz(params.postLowpassHz);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class GainStage {
  constructor(sampleRate = 48000, options = {}) {
    this.shaper = new Waveshaper(sampleRate, options);
    this.couplingHz = options.couplingHz ?? 55;
    this.coupling = new Biquad(sampleRate, 'highpass', this.couplingHz, 0.7071);
    this.brightCapHz = options.brightCapHz ?? 6500;
    this.brightAmount = options.brightAmount ?? 0;
    this.bright = new Biquad(sampleRate, 'highshelf', this.brightCapHz, 0.7071, 0);
  }
  setBright(amount) {
    this.brightAmount = clamp01(amount);
    this.bright.setGainDb(this.brightAmount * 7);
    return this;
  }
  reset() {
    this.shaper.reset();
    this.coupling.reset();
    this.bright.reset();
  }
  processSample(x) {
    const coupled = this.coupling.processSample(x);
    const shaped = this.shaper.processSample(coupled);
    return this.bright.processSample(shaped);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class Preamp {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.stages = [];
    const stageCount = clamp(Math.round(options.stages ?? 3), 1, 6);
    const type = options.type ?? 'triode';
    const totalDrive = options.driveDb ?? 24;
    for (let i = 0; i < stageCount; i++) {
      const driveShare = totalDrive / stageCount;
      const stage = new GainStage(sampleRate, {
        type,
        driveDb: driveShare,
        levelDb: -driveShare * 0.42,
        bias: 0.1 + i * 0.035,
        asymmetry: 0.22 + i * 0.05,
        oversample: options.oversample ?? 4,
        couplingHz: 48 + i * 22,
        preHighpassHz: 65 + i * 18,
        postLowpassHz: 10500 - i * 650,
      });
      this.stages.push(stage);
    }
    this.inputTrimDb = options.inputTrimDb ?? 0;
    this.outputTrimDb = options.outputTrimDb ?? 0;
    this.type = type;
    this.driveDb = totalDrive;
  }
  setDriveDb(totalDriveDb) {
    this.driveDb = clamp(totalDriveDb, 0, 72);
    const share = this.driveDb / this.stages.length;
    for (const stage of this.stages) {
      stage.shaper.setDriveDb(share);
      stage.shaper.setLevelDb(-share * 0.42);
    }
    return this;
  }
  setType(type) {
    this.type = type;
    for (const stage of this.stages) stage.shaper.setType(type);
    return this;
  }
  setBright(amount) {
    if (this.stages[0]) this.stages[0].setBright(amount);
    return this;
  }
  reset() {
    for (const stage of this.stages) stage.reset();
  }
  processSample(x) {
    let y = x * dbToGain(this.inputTrimDb);
    for (const stage of this.stages) y = stage.processSample(y);
    return y * dbToGain(this.outputTrimDb);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return {
      type: this.type,
      driveDb: this.driveDb,
      stages: this.stages.length,
      inputTrimDb: this.inputTrimDb,
      outputTrimDb: this.outputTrimDb,
    };
  }
  setParams(params = {}) {
    if (params.type !== undefined) this.setType(params.type);
    if (params.driveDb !== undefined) this.setDriveDb(params.driveDb);
    if (params.inputTrimDb !== undefined) this.inputTrimDb = clamp(params.inputTrimDb, -24, 24);
    if (params.outputTrimDb !== undefined) this.outputTrimDb = clamp(params.outputTrimDb, -24, 24);
    return this;
  }
}
export function distortionPedal(sampleRate, kind = 'overdrive') {
  const recipes = {
    overdrive: { type: 'soft', driveDb: 18, levelDb: -7, preHighpassHz: 110, postLowpassHz: 7200 },
    distortion: { type: 'diode', driveDb: 30, levelDb: -10, preHighpassHz: 95, postLowpassHz: 8200 },
    fuzz: { type: 'fuzz', driveDb: 26, levelDb: -11, preHighpassHz: 70, postLowpassHz: 6800 },
    metal: { type: 'hard', driveDb: 38, levelDb: -13, preHighpassHz: 130, postLowpassHz: 9800 },
    boost: { type: 'tanh', driveDb: 7, levelDb: 3, preHighpassHz: 60, postLowpassHz: 12000 },
    octaveFuzz: { type: 'octave', driveDb: 24, levelDb: -9, preHighpassHz: 85, postLowpassHz: 7600 },
  };
  const recipe = recipes[kind];
  if (!recipe) throw new RangeError(`unknown distortion pedal: ${kind}`);
  return new Waveshaper(sampleRate, recipe);
}
export const DISTORTION_PEDALS = Object.freeze(['overdrive', 'distortion', 'fuzz', 'metal', 'boost', 'octaveFuzz']);
