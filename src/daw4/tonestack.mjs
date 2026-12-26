import { assertSampleRate, clamp, clamp01, ensureOutput, lerp } from './util.mjs';
import { Biquad, BiquadCascade } from './biquad.mjs';
export class ToneStack {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.bass = options.bass ?? 0.5;
    this.mid = options.mid ?? 0.5;
    this.treble = options.treble ?? 0.5;
    this.presence = options.presence ?? 0.5;
    this.depth = options.depth ?? 0.5;
    this.bassFilter = new Biquad(sampleRate, 'lowshelf', 110, 0.7071, 0);
    this.midFilter = new Biquad(sampleRate, 'peaking', 650, 0.85, 0);
    this.trebleFilter = new Biquad(sampleRate, 'highshelf', 3400, 0.7071, 0);
    this.presenceFilter = new Biquad(sampleRate, 'peaking', 5200, 0.9, 0);
    this.depthFilter = new Biquad(sampleRate, 'lowshelf', 75, 0.7071, 0);
    this.scoopFilter = new Biquad(sampleRate, 'peaking', 480, 1.1, 0);
    this.updateFilters();
  }
  knobToDb(value, rangeDb = 15) {
    return (clamp01(value) - 0.5) * 2 * rangeDb;
  }
  updateFilters() {
    const bassDb = this.knobToDb(this.bass, 13);
    const midDb = this.knobToDb(this.mid, 12);
    const trebleDb = this.knobToDb(this.treble, 14);
    const presenceDb = this.knobToDb(this.presence, 9);
    const depthDb = this.knobToDb(this.depth, 8);
    this.bassFilter.setGainDb(bassDb);
    this.bassFilter.setFrequency(95 + this.bass * 55);
    this.midFilter.setGainDb(midDb);
    this.midFilter.setFrequency(520 + this.mid * 420);
    this.trebleFilter.setGainDb(trebleDb);
    this.trebleFilter.setFrequency(2900 + this.treble * 1400);
    this.presenceFilter.setGainDb(presenceDb);
    this.depthFilter.setGainDb(depthDb);
    const scoop = Math.max(0, (this.bass + this.treble) / 2 - this.mid);
    this.scoopFilter.setGainDb(-scoop * 7);
    return this;
  }
  setBass(value) { this.bass = clamp01(value); return this.updateFilters(); }
  setMid(value) { this.mid = clamp01(value); return this.updateFilters(); }
  setTreble(value) { this.treble = clamp01(value); return this.updateFilters(); }
  setPresence(value) { this.presence = clamp01(value); return this.updateFilters(); }
  setDepth(value) { this.depth = clamp01(value); return this.updateFilters(); }
  setParams(params = {}) {
    if (params.bass !== undefined) this.bass = clamp01(params.bass);
    if (params.mid !== undefined) this.mid = clamp01(params.mid);
    if (params.treble !== undefined) this.treble = clamp01(params.treble);
    if (params.presence !== undefined) this.presence = clamp01(params.presence);
    if (params.depth !== undefined) this.depth = clamp01(params.depth);
    return this.updateFilters();
  }
  getParams() {
    return { bass: this.bass, mid: this.mid, treble: this.treble, presence: this.presence, depth: this.depth };
  }
  reset() {
    this.bassFilter.reset();
    this.midFilter.reset();
    this.trebleFilter.reset();
    this.presenceFilter.reset();
    this.depthFilter.reset();
    this.scoopFilter.reset();
  }
  processSample(x) {
    let y = this.depthFilter.processSample(x);
    y = this.bassFilter.processSample(y);
    y = this.scoopFilter.processSample(y);
    y = this.midFilter.processSample(y);
    y = this.trebleFilter.processSample(y);
    y = this.presenceFilter.processSample(y);
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  magnitudeDbAt(frequency) {
    const filters = [this.depthFilter, this.bassFilter, this.scoopFilter, this.midFilter, this.trebleFilter, this.presenceFilter];
    let db = 0;
    for (const filter of filters) db += filter.magnitudeDbAt(frequency);
    return db;
  }
  responseCurve(points = 64, lowHz = 40, highHz = 14000) {
    const curve = [];
    for (let i = 0; i < points; i++) {
      const t = i / (points - 1);
      const freq = lowHz * Math.pow(highHz / lowHz, t);
      curve.push({ frequency: freq, db: this.magnitudeDbAt(freq) });
    }
    return curve;
  }
}
export class GraphicEq {
  constructor(sampleRate = 48000, bandsHz = [80, 160, 320, 640, 1250, 2500, 5000, 10000]) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.bandsHz = [...bandsHz];
    this.gainsDb = bandsHz.map(() => 0);
    this.filters = bandsHz.map((freq, index) => {
      const type = index === 0 ? 'lowshelf' : index === bandsHz.length - 1 ? 'highshelf' : 'peaking';
      return new Biquad(sampleRate, type, freq, 1.05, 0);
    });
  }
  setBandDb(index, db) {
    if (index < 0 || index >= this.filters.length) throw new RangeError(`EQ band out of range: ${index}`);
    this.gainsDb[index] = clamp(db, -15, 15);
    this.filters[index].setGainDb(this.gainsDb[index]);
    return this;
  }
  setAllDb(gains) {
    gains.forEach((db, i) => {
      if (i < this.filters.length) this.setBandDb(i, db);
    });
    return this;
  }
  getGainsDb() {
    return [...this.gainsDb];
  }
  flatten() {
    return this.setAllDb(this.gainsDb.map(() => 0));
  }
  applyPreset(name) {
    const presets = {
      flat: [0, 0, 0, 0, 0, 0, 0, 0],
      scoop: [4, 3, 0, -6, -5, 0, 4, 5],
      midBoost: [-2, -1, 2, 6, 5, 2, 0, -1],
      bright: [-1, 0, 0, 1, 2, 4, 6, 7],
      warm: [5, 4, 2, 0, -1, -2, -4, -6],
      djent: [2, -2, -4, 1, 5, 3, 2, 1],
      blues: [3, 2, 1, 3, 2, 0, -2, -3],
    };
    const preset = presets[name];
    if (!preset) throw new RangeError(`unknown EQ preset: ${name}`);
    return this.setAllDb(preset.slice(0, this.filters.length));
  }
  reset() {
    for (const filter of this.filters) filter.reset();
  }
  processSample(x) {
    let y = x;
    for (const filter of this.filters) y = filter.processSample(y);
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  magnitudeDbAt(frequency) {
    let db = 0;
    for (const filter of this.filters) db += filter.magnitudeDbAt(frequency);
    return db;
  }
}
export const EQ_PRESETS = Object.freeze(['flat', 'scoop', 'midBoost', 'bright', 'warm', 'djent', 'blues']);
export class ParametricEq {
  constructor(sampleRate = 48000) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.bands = [];
  }
  addBand(type, frequency, q, gainDb) {
    const band = new Biquad(this.sampleRate, type, frequency, q, gainDb);
    this.bands.push(band);
    return band;
  }
  removeBand(index) {
    if (index < 0 || index >= this.bands.length) return null;
    return this.bands.splice(index, 1)[0];
  }
  clear() {
    this.bands.length = 0;
  }
  reset() {
    for (const band of this.bands) band.reset();
  }
  processSample(x) {
    let y = x;
    for (const band of this.bands) y = band.processSample(y);
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  describe() {
    return this.bands.map((band) => band.getParams());
  }
}
export function fmvToneStackResponse(bass, mid, treble, frequency) {
  const stack = new ToneStack(48000, { bass, mid, treble });
  return stack.magnitudeDbAt(frequency);
}
export function interpolateTone(a, b, t) {
  return {
    bass: lerp(a.bass ?? 0.5, b.bass ?? 0.5, t),
    mid: lerp(a.mid ?? 0.5, b.mid ?? 0.5, t),
    treble: lerp(a.treble ?? 0.5, b.treble ?? 0.5, t),
    presence: lerp(a.presence ?? 0.5, b.presence ?? 0.5, t),
    depth: lerp(a.depth ?? 0.5, b.depth ?? 0.5, t),
  };
}
export function guitarVoicingFilter(sampleRate, voicing = 'modern') {
  const cascade = new BiquadCascade(sampleRate);
  switch (voicing) {
    case 'vintage':
      cascade.addStage('highpass', 62, 0.7071);
      cascade.addStage('peaking', 420, 0.9, 2.5);
      cascade.addStage('lowpass', 6200, 0.7071);
      break;
    case 'modern':
      cascade.addStage('highpass', 82, 0.7071);
      cascade.addStage('peaking', 900, 0.8, 1.5);
      cascade.addStage('lowpass', 9800, 0.7071);
      break;
    case 'british':
      cascade.addStage('highpass', 74, 0.7071);
      cascade.addStage('peaking', 2400, 0.85, 3.2);
      cascade.addStage('lowpass', 8400, 0.7071);
      break;
    case 'american':
      cascade.addStage('highpass', 58, 0.7071);
      cascade.addStage('peaking', 480, 0.9, -2.8);
      cascade.addStage('highshelf', 4200, 0.7071, 2.4);
      cascade.addStage('lowpass', 10500, 0.7071);
      break;
    default:
      throw new RangeError(`unknown voicing: ${voicing}`);
  }
  return cascade;
}
export const VOICINGS = Object.freeze(['vintage', 'modern', 'british', 'american']);
