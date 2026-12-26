import { clamp, clamp01, deepClone, deepFreeze, lerp, SeededRandom } from './util.mjs';
export function defaultAmpParams() {
  return {
    name: 'Init',
    category: 'clean',
    inputTrimDb: 0,
    masterVolume: 0.8,
    expression: 1,
    gate: { thresholdDb: -46, attackMs: 1.5, holdMs: 45, releaseMs: 110, rangeDb: -72, enabled: true },
    compressor: { thresholdDb: -20, ratio: 3, attackMs: 8, releaseMs: 140, kneeDb: 6, makeupDb: 2, mix: 0.85, enabled: false },
    wah: { position: 0.45, q: 4.2, minHz: 320, maxHz: 2400, mix: 1, enabled: false, mode: 'manual', sensitivity: 0.65 },
    distortion: { type: 'soft', driveDb: 14, levelDb: -7, enabled: false },
    preamp: { type: 'triode', driveDb: 22, stages: 3, inputTrimDb: 0, outputTrimDb: 0 },
    tone: { bass: 0.55, mid: 0.52, treble: 0.55, presence: 0.52, depth: 0.5 },
    eq: { gainsDb: [0, 0, 0, 0, 0, 0, 0, 0], enabled: false },
    power: { tubeType: '6L6', master: 0.55, sagAmount: null, bias: 0.5, presence: 0.52, resonance: 0.52, enabled: true },
    cabinet: { model: '4x12-modern', micPosition: 'capEdge', mix: 1, enabled: true },
    chorus: { rateHz: 0.45, depthMs: 4.5, mix: 0.32, feedback: 0.1, voices: 2, enabled: false },
    flanger: { rateHz: 0.28, depthMs: 1.8, feedback: 0.5, mix: 0.42, enabled: false },
    phaser: { rateHz: 0.35, depth: 0.72, feedback: 0.4, mix: 0.45, stages: 6, enabled: false },
    tremolo: { rateHz: 4.6, depth: 0.5, shape: 'sine', enabled: false },
    delay: { timeMs: 375, feedback: 0.38, mix: 0.3, lowpassHz: 5200, highpassHz: 180, duckAmount: 0.2, enabled: false },
    reverb: { type: 'hall', mix: 0.26, decay: 0.62, damping: 0.38, preDelayMs: 18, size: 0.65, enabled: true },
  };
}
function preset(name, category, overrides) {
  const base = defaultAmpParams();
  base.name = name;
  base.category = category;
  for (const [section, values] of Object.entries(overrides)) {
    if (values !== null && typeof values === 'object' && !Array.isArray(values) && typeof base[section] === 'object') {
      Object.assign(base[section], values);
    } else {
      base[section] = values;
    }
  }
  return base;
}
export const AMP_PRESETS = deepFreeze([
  preset('Crystal Clean', 'clean', {
    preamp: { type: 'triode', driveDb: 7, stages: 2 },
    tone: { bass: 0.58, mid: 0.44, treble: 0.62, presence: 0.58, depth: 0.48 },
    power: { tubeType: '6L6', master: 0.48 },
    cabinet: { model: '2x12-open', micPosition: 'capEdge' },
    chorus: { enabled: true, mix: 0.24, rateHz: 0.32 },
    reverb: { type: 'hall', mix: 0.3, decay: 0.6 },
    compressor: { enabled: true, thresholdDb: -22, ratio: 2.5, makeupDb: 2 },
  }),
  preset('Tweed Breakup', 'crunch', {
    preamp: { type: 'triode', driveDb: 20, stages: 2 },
    tone: { bass: 0.52, mid: 0.64, treble: 0.5, presence: 0.46, depth: 0.42 },
    power: { tubeType: '6V6', master: 0.74, sagAmount: 0.68 },
    cabinet: { model: '1x12-open', micPosition: 'cone' },
    reverb: { type: 'spring', mix: 0.24, decay: 0.48 },
  }),
  preset('British Crunch', 'crunch', {
    preamp: { type: 'triode', driveDb: 30, stages: 3 },
    tone: { bass: 0.48, mid: 0.68, treble: 0.6, presence: 0.62, depth: 0.44 },
    power: { tubeType: 'EL34', master: 0.68, sagAmount: 0.36 },
    cabinet: { model: '4x12-vintage', micPosition: 'capEdge' },
    reverb: { type: 'room', mix: 0.16, decay: 0.4 },
    gate: { thresholdDb: -50 },
  }),
  preset('Vox Chime', 'clean', {
    preamp: { type: 'triode', driveDb: 15, stages: 2 },
    tone: { bass: 0.42, mid: 0.56, treble: 0.72, presence: 0.7, depth: 0.36 },
    power: { tubeType: 'EL84', master: 0.62, sagAmount: 0.55 },
    cabinet: { model: '2x10-vox', micPosition: 'center' },
    tremolo: { enabled: true, rateHz: 5.1, depth: 0.42 },
    reverb: { type: 'plate', mix: 0.22 },
  }),
  preset('Modern High Gain', 'metal', {
    distortion: { type: 'diode', driveDb: 10, levelDb: -4, enabled: true },
    preamp: { type: 'pentode', driveDb: 44, stages: 4 },
    tone: { bass: 0.62, mid: 0.38, treble: 0.66, presence: 0.68, depth: 0.66 },
    power: { tubeType: '6L6', master: 0.58, sagAmount: 0.22 },
    cabinet: { model: '4x12-modern', micPosition: 'capEdge' },
    gate: { thresholdDb: -38, releaseMs: 80 },
    eq: { gainsDb: [2, -1, -3, 1, 4, 2, 1, 0], enabled: true },
    reverb: { type: 'room', mix: 0.1, decay: 0.35 },
  }),
  preset('Djent Tight', 'metal', {
    distortion: { type: 'hard', driveDb: 8, levelDb: -5, enabled: true },
    preamp: { type: 'pentode', driveDb: 40, stages: 4 },
    tone: { bass: 0.44, mid: 0.58, treble: 0.62, presence: 0.72, depth: 0.38 },
    power: { tubeType: 'KT88', master: 0.52, sagAmount: 0.14 },
    cabinet: { model: '4x12-modern', micPosition: 'center' },
    gate: { thresholdDb: -34, holdMs: 25, releaseMs: 60 },
    compressor: { enabled: true, thresholdDb: -16, ratio: 5, makeupDb: 1 },
    reverb: { enabled: false, mix: 0.06 },
  }),
  preset('Blues Lead', 'lead', {
    distortion: { type: 'soft', driveDb: 16, levelDb: -6, enabled: true },
    preamp: { type: 'triode', driveDb: 26, stages: 3 },
    tone: { bass: 0.56, mid: 0.66, treble: 0.54, presence: 0.5, depth: 0.5 },
    power: { tubeType: '6V6', master: 0.66, sagAmount: 0.6 },
    cabinet: { model: '2x12-open', micPosition: 'cone' },
    delay: { enabled: true, timeMs: 430, feedback: 0.34, mix: 0.28, duckAmount: 0.45 },
    reverb: { type: 'spring', mix: 0.28 },
  }),
  preset('Shred Lead', 'lead', {
    preamp: { type: 'asymmetric', driveDb: 38, stages: 4 },
    tone: { bass: 0.5, mid: 0.62, treble: 0.68, presence: 0.7, depth: 0.48 },
    power: { tubeType: 'EL34', master: 0.6, sagAmount: 0.3 },
    cabinet: { model: '4x12-vintage', micPosition: 'capEdge' },
    delay: { enabled: true, timeMs: 375, feedback: 0.4, mix: 0.32, duckAmount: 0.35 },
    reverb: { type: 'hall', mix: 0.3, decay: 0.66 },
    gate: { thresholdDb: -42 },
  }),
  preset('Fuzz Doom', 'fuzz', {
    distortion: { type: 'fuzz', driveDb: 28, levelDb: -11, enabled: true },
    preamp: { type: 'triode', driveDb: 16, stages: 2 },
    tone: { bass: 0.74, mid: 0.42, treble: 0.38, presence: 0.34, depth: 0.72 },
    power: { tubeType: '6550', master: 0.72, sagAmount: 0.48 },
    cabinet: { model: '4x12-vintage', micPosition: 'offAxis' },
    reverb: { type: 'cathedral', mix: 0.36, decay: 0.82 },
    gate: { enabled: false },
  }),
  preset('Octave Fuzz Funk', 'fuzz', {
    distortion: { type: 'octave', driveDb: 24, levelDb: -9, enabled: true },
    preamp: { type: 'triode', driveDb: 14, stages: 2 },
    tone: { bass: 0.48, mid: 0.6, treble: 0.64, presence: 0.6, depth: 0.42 },
    cabinet: { model: '1x12-closed', micPosition: 'center' },
    wah: { enabled: true, mode: 'auto', sensitivity: 0.78, q: 6 },
    reverb: { type: 'room', mix: 0.14 },
  }),
  preset('Ambient Wash', 'ambient', {
    preamp: { type: 'triode', driveDb: 12, stages: 2 },
    tone: { bass: 0.54, mid: 0.5, treble: 0.58, presence: 0.54, depth: 0.56 },
    cabinet: { model: '2x12-open', micPosition: 'room' },
    chorus: { enabled: true, rateHz: 0.24, depthMs: 7, mix: 0.42, voices: 3 },
    delay: { enabled: true, timeMs: 640, feedback: 0.6, mix: 0.42, lowpassHz: 3800 },
    reverb: { type: 'cathedral', mix: 0.48, decay: 0.88, size: 0.95 },
    compressor: { enabled: true, thresholdDb: -26, ratio: 4, makeupDb: 5 },
  }),
  preset('Surf Spring', 'clean', {
    preamp: { type: 'triode', driveDb: 10, stages: 2 },
    tone: { bass: 0.46, mid: 0.42, treble: 0.74, presence: 0.68, depth: 0.4 },
    power: { tubeType: '6L6', master: 0.56 },
    cabinet: { model: '2x12-open', micPosition: 'capEdge' },
    reverb: { type: 'spring', mix: 0.44, decay: 0.58 },
    tremolo: { enabled: true, rateHz: 6.2, depth: 0.36 },
  }),
  preset('Jazz Box', 'clean', {
    preamp: { type: 'triode', driveDb: 6, stages: 2 },
    tone: { bass: 0.62, mid: 0.58, treble: 0.34, presence: 0.3, depth: 0.58 },
    power: { tubeType: '6L6', master: 0.44 },
    cabinet: { model: '1x12-open', micPosition: 'offAxis' },
    reverb: { type: 'chamber', mix: 0.2 },
    compressor: { enabled: true, thresholdDb: -20, ratio: 3, makeupDb: 2 },
  }),
  preset('Plexi Roar', 'crunch', {
    preamp: { type: 'triode', driveDb: 34, stages: 3 },
    tone: { bass: 0.52, mid: 0.72, treble: 0.66, presence: 0.74, depth: 0.46 },
    power: { tubeType: 'EL34', master: 0.82, sagAmount: 0.42 },
    cabinet: { model: '4x12-vintage', micPosition: 'cone' },
    reverb: { type: 'room', mix: 0.12 },
    gate: { thresholdDb: -52 },
  }),
  preset('Stoner Sludge', 'fuzz', {
    distortion: { type: 'fuzz', driveDb: 22, levelDb: -9, enabled: true },
    preamp: { type: 'pentode', driveDb: 28, stages: 3 },
    tone: { bass: 0.8, mid: 0.5, treble: 0.34, presence: 0.3, depth: 0.8 },
    power: { tubeType: 'KT88', master: 0.78, sagAmount: 0.52 },
    cabinet: { model: '4x12-vintage', micPosition: 'cone' },
    phaser: { enabled: true, rateHz: 0.18, depth: 0.6, mix: 0.35 },
    reverb: { type: 'hall', mix: 0.3, decay: 0.7 },
  }),
  preset('Funk Clean', 'clean', {
    preamp: { type: 'triode', driveDb: 8, stages: 2 },
    tone: { bass: 0.5, mid: 0.38, treble: 0.7, presence: 0.66, depth: 0.44 },
    cabinet: { model: '1x12-closed', micPosition: 'center' },
    wah: { enabled: true, mode: 'auto', sensitivity: 0.85, q: 6.5 },
    compressor: { enabled: true, thresholdDb: -18, ratio: 6, makeupDb: 4, attackMs: 3 },
    reverb: { type: 'room', mix: 0.14 },
  }),
]);
export function listPresets(category) {
  if (!category) return AMP_PRESETS.map((p) => ({ name: p.name, category: p.category }));
  return AMP_PRESETS.filter((p) => p.category === category).map((p) => ({ name: p.name, category: p.category }));
}
export function presetCategories() {
  return [...new Set(AMP_PRESETS.map((p) => p.category))];
}
export function findPreset(name) {
  const found = AMP_PRESETS.find((p) => p.name.toLowerCase() === String(name).toLowerCase());
  return found ? deepClone(found) : null;
}
export function searchPresets(query) {
  const q = String(query).toLowerCase();
  return AMP_PRESETS
    .filter((p) => p.name.toLowerCase().includes(q) || p.category.includes(q))
    .map((p) => ({ name: p.name, category: p.category }));
}
export function validatePreset(params) {
  const errors = [];
  if (!params || typeof params !== 'object') return ['preset must be an object'];
  if (typeof params.name !== 'string' || params.name.length === 0) errors.push('name is required');
  const numericChecks = [
    ['preamp.driveDb', 0, 72], ['tone.bass', 0, 1], ['tone.mid', 0, 1],
    ['tone.treble', 0, 1], ['power.master', 0, 1], ['delay.timeMs', 8, 2000],
    ['delay.feedback', 0, 0.94], ['reverb.mix', 0, 1], ['gate.thresholdDb', -90, 0],
  ];
  for (const [path, min, max] of numericChecks) {
    const parts = path.split('.');
    let value = params;
    for (const part of parts) value = value?.[part];
    if (value !== undefined && (typeof value !== 'number' || value < min || value > max)) {
      errors.push(`${path} must be between ${min} and ${max}`);
    }
  }
  return errors;
}
export function normalizePreset(params) {
  const base = defaultAmpParams();
  const input = deepClone(params ?? {});
  for (const key of Object.keys(base)) {
    if (input[key] === undefined) continue;
    if (base[key] !== null && typeof base[key] === 'object' && !Array.isArray(base[key])) {
      base[key] = { ...base[key], ...input[key] };
    } else {
      base[key] = input[key];
    }
  }
  base.tone.bass = clamp01(base.tone.bass);
  base.tone.mid = clamp01(base.tone.mid);
  base.tone.treble = clamp01(base.tone.treble);
  base.tone.presence = clamp01(base.tone.presence);
  base.preamp.driveDb = clamp(base.preamp.driveDb, 0, 72);
  base.power.master = clamp01(base.power.master);
  base.delay.timeMs = clamp(base.delay.timeMs, 8, 2000);
  base.delay.feedback = clamp(base.delay.feedback, 0, 0.94);
  base.reverb.mix = clamp01(base.reverb.mix);
  return base;
}
export function serializePreset(params) {
  return JSON.stringify(normalizePreset(params), null, 2);
}
export function deserializePreset(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  const errors = validatePreset(parsed);
  if (errors.length > 0) throw new RangeError(`invalid preset: ${errors.join('; ')}`);
  return normalizePreset(parsed);
}
function morphValue(a, b, t) {
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.map((value, i) => morphValue(value, b[i] ?? value, t));
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const out = {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) out[key] = morphValue(a[key], b[key], t);
    return out;
  }
  return t < 0.5 ? a : b;
}
export function morphPresets(a, b, t) {
  const amount = clamp01(t);
  const morphed = morphValue(normalizePreset(a), normalizePreset(b), amount);
  morphed.name = `${a.name ?? 'A'} / ${b.name ?? 'B'} ${Math.round(amount * 100)}%`;
  return morphed;
}
export function randomPreset(seed = 1, category) {
  const random = new SeededRandom(seed);
  const pool = category ? AMP_PRESETS.filter((p) => p.category === category) : AMP_PRESETS;
  const base = deepClone(random.pick(pool.length ? pool : AMP_PRESETS));
  base.name = `Random ${seed}`;
  base.preamp.driveDb = clamp(base.preamp.driveDb + random.range(-9, 9), 2, 58);
  base.tone.bass = clamp01(base.tone.bass + random.range(-0.18, 0.18));
  base.tone.mid = clamp01(base.tone.mid + random.range(-0.18, 0.18));
  base.tone.treble = clamp01(base.tone.treble + random.range(-0.18, 0.18));
  base.tone.presence = clamp01(base.tone.presence + random.range(-0.15, 0.15));
  base.power.master = clamp01(base.power.master + random.range(-0.14, 0.14));
  base.delay.mix = clamp01(base.delay.mix + random.range(-0.08, 0.08));
  base.reverb.mix = clamp01(base.reverb.mix + random.range(-0.08, 0.1));
  return base;
}
export class PresetBank {
  constructor() {
    this.userPresets = new Map();
    this.currentName = AMP_PRESETS[0].name;
  }
  save(params) {
    const normalized = normalizePreset(params);
    this.userPresets.set(normalized.name, normalized);
    this.currentName = normalized.name;
    return deepClone(normalized);
  }
  load(name) {
    if (this.userPresets.has(name)) {
      this.currentName = name;
      return deepClone(this.userPresets.get(name));
    }
    const factory = findPreset(name);
    if (!factory) return null;
    this.currentName = factory.name;
    return factory;
  }
  remove(name) {
    return this.userPresets.delete(name);
  }
  list() {
    const factory = listPresets().map((p) => ({ ...p, factory: true }));
    const user = [...this.userPresets.values()].map((p) => ({ name: p.name, category: p.category, factory: false }));
    return [...factory, ...user];
  }
  exportJson() {
    return JSON.stringify([...this.userPresets.values()], null, 2);
  }
  importJson(json) {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) throw new RangeError('preset bank import must be an array');
    let count = 0;
    for (const entry of parsed) {
      this.save(deserializePreset(entry));
      count++;
    }
    return count;
  }
}
