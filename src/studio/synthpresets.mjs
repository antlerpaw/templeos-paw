import { clamp, seededRandom } from '../audio/util.mjs';
import { ENVELOPE_PRESETS } from '../audio/envelope.mjs';
import { SYNTH_PRESETS, WavetableSynth } from '../audio/synth.mjs';
import { WAVEFORMS } from '../audio/oscillator.mjs';
export const PARAM_SPECS = {
  cutoff: { min: 40, max: 18000, default: 3200, scale: 'log', unit: 'Hz', group: 'filter' },
  resonance: { min: 0.3, max: 12, default: 0.9, scale: 'log', unit: 'Q', group: 'filter' },
  filterEnvAmount: { min: 0, max: 1.5, default: 0.6, scale: 'linear', unit: '', group: 'filter' },
  subGain: { min: 0, max: 1, default: 0, scale: 'linear', unit: '', group: 'oscillator' },
  detuneCents: { min: -100, max: 100, default: 0, scale: 'linear', unit: 'cents', group: 'oscillator' },
  duty: { min: 0.05, max: 0.95, default: 0.5, scale: 'linear', unit: '', group: 'oscillator' },
  glideSeconds: { min: 0, max: 1, default: 0, scale: 'linear', unit: 's', group: 'oscillator' },
  vibratoCents: { min: 0, max: 100, default: 0, scale: 'linear', unit: 'cents', group: 'lfo' },
  lfoRate: { min: 0.05, max: 20, default: 5, scale: 'log', unit: 'Hz', group: 'lfo' },
  masterGain: { min: 0, max: 1.5, default: 0.8, scale: 'linear', unit: '', group: 'output' },
  attack: { min: 0.0005, max: 4, default: 0.01, scale: 'log', unit: 's', group: 'envelope' },
  decay: { min: 0.005, max: 4, default: 0.2, scale: 'log', unit: 's', group: 'envelope' },
  sustain: { min: 0, max: 1, default: 0.7, scale: 'linear', unit: '', group: 'envelope' },
  release: { min: 0.005, max: 6, default: 0.25, scale: 'log', unit: 's', group: 'envelope' },
};
export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch', 'peaking'];
export function clampParam(name, value) {
  const spec = PARAM_SPECS[name];
  if (!spec) throw new RangeError(`unknown synth param ${name}`);
  if (!Number.isFinite(value)) throw new RangeError(`param ${name} must be finite`);
  return clamp(value, spec.min, spec.max);
}
export function paramToNormalized(name, value) {
  const spec = PARAM_SPECS[name];
  if (!spec) throw new RangeError(`unknown synth param ${name}`);
  const clamped = clampParam(name, value);
  if (spec.scale === 'log') {
    return (Math.log(clamped) - Math.log(spec.min))
      / (Math.log(spec.max) - Math.log(spec.min));
  }
  return (clamped - spec.min) / (spec.max - spec.min);
}
export function normalizedToParam(name, normalized) {
  const spec = PARAM_SPECS[name];
  if (!spec) throw new RangeError(`unknown synth param ${name}`);
  const t = clamp(normalized, 0, 1);
  if (spec.scale === 'log') {
    return Math.exp(Math.log(spec.min) + t * (Math.log(spec.max) - Math.log(spec.min)));
  }
  return spec.min + t * (spec.max - spec.min);
}
export function formatParamValue(name, value) {
  const spec = PARAM_SPECS[name];
  if (!spec) throw new RangeError(`unknown synth param ${name}`);
  const rounded = Math.abs(value) >= 100
    ? Math.round(value).toString()
    : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return spec.unit ? `${rounded} ${spec.unit}` : rounded;
}
export function defaultPreset(name = 'custom') {
  return {
    name,
    waveform: 'sawtooth',
    wavetable: null,
    filterType: 'lowpass',
    cutoff: PARAM_SPECS.cutoff.default,
    resonance: PARAM_SPECS.resonance.default,
    filterEnvAmount: PARAM_SPECS.filterEnvAmount.default,
    subGain: 0,
    detuneCents: 0,
    duty: 0.5,
    glideSeconds: 0,
    vibratoCents: 0,
    lfoRate: 5,
    masterGain: 0.8,
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.25 },
    filterEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.3, release: 0.2 },
  };
}
export const STUDIO_PRESETS = {
  sataAndagiLead: {
    ...defaultPreset('sataAndagiLead'),
    waveform: 'square',
    cutoff: 5200,
    resonance: 0.8,
    duty: 0.42,
    vibratoCents: 7,
    lfoRate: 4.6,
    envelope: { ...ENVELOPE_PRESETS.sataAndagi },
  },
  cloudPad: {
    ...defaultPreset('cloudPad'),
    wavetable: 'pawPad',
    waveform: 'sine',
    cutoff: 2100,
    resonance: 0.55,
    vibratoCents: 5,
    lfoRate: 0.35,
    envelope: { ...ENVELOPE_PRESETS.pad },
  },
  pawBassStudio: {
    ...defaultPreset('pawBassStudio'),
    waveform: 'sawtooth',
    cutoff: 850,
    resonance: 2.4,
    subGain: 0.65,
    filterEnvAmount: 0.9,
    envelope: { attack: 0.004, decay: 0.18, sustain: 0.55, release: 0.12 },
  },
  templeBell: {
    ...defaultPreset('templeBell'),
    wavetable: 'bell',
    waveform: 'sine',
    cutoff: 9000,
    resonance: 0.5,
    envelope: { ...ENVELOPE_PRESETS.bell },
  },
  chipArp: {
    ...defaultPreset('chipArp'),
    waveform: 'pulse',
    duty: 0.25,
    cutoff: 6800,
    envelope: { ...ENVELOPE_PRESETS.chip },
  },
  softKeys: {
    ...defaultPreset('softKeys'),
    waveform: 'triangle',
    cutoff: 3400,
    resonance: 0.7,
    envelope: { ...ENVELOPE_PRESETS.pianoLike },
  },
  osakaDaydream: {
    ...defaultPreset('osakaDaydream'),
    wavetable: 'organ',
    waveform: 'sine',
    cutoff: 4600,
    vibratoCents: 11,
    lfoRate: 3.8,
    glideSeconds: 0.08,
    envelope: { attack: 0.09, decay: 0.3, sustain: 0.72, release: 0.9 },
  },
  noiseKit: {
    ...defaultPreset('noiseKit'),
    waveform: 'noise',
    filterType: 'highpass',
    cutoff: 7200,
    envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.04 },
  },
};
export function listPresetNames() {
  const names = new Set([
    ...Object.keys(STUDIO_PRESETS),
    ...Object.keys(SYNTH_PRESETS),
  ]);
  return [...names].sort();
}
export function getPreset(name) {
  if (STUDIO_PRESETS[name]) return structuredClone(STUDIO_PRESETS[name]);
  const base = SYNTH_PRESETS[name];
  if (!base) throw new RangeError(`unknown synth preset ${name}`);
  const preset = defaultPreset(name);
  for (const [key, value] of Object.entries(base)) {
    if (key === 'envelope') preset.envelope = { ...preset.envelope, ...value };
    else preset[key] = value;
  }
  return preset;
}
export class PresetEditor {
  constructor(preset = defaultPreset()) {
    this.preset = this.sanitize(preset);
    this.dirty = false;
  }
  static fromName(name) {
    return new PresetEditor(getPreset(name));
  }
  sanitize(input) {
    const preset = { ...defaultPreset(input.name ?? 'custom'), ...structuredClone(input) };
    preset.envelope = { ...defaultPreset().envelope, ...(input.envelope ?? {}) };
    preset.filterEnvelope = {
      ...defaultPreset().filterEnvelope,
      ...(input.filterEnvelope ?? {}),
    };
    if (!WAVEFORMS.includes(preset.waveform)) {
      throw new RangeError(`unknown waveform ${preset.waveform}`);
    }
    if (!FILTER_TYPES.includes(preset.filterType)) {
      throw new RangeError(`unknown filter type ${preset.filterType}`);
    }
    for (const name of Object.keys(PARAM_SPECS)) {
      if (['attack', 'decay', 'sustain', 'release'].includes(name)) continue;
      if (preset[name] !== undefined) preset[name] = clampParam(name, preset[name]);
    }
    for (const envName of ['envelope', 'filterEnvelope']) {
      for (const stage of ['attack', 'decay', 'sustain', 'release']) {
        preset[envName][stage] = clampParam(stage, preset[envName][stage]);
      }
    }
    return preset;
  }
  getParam(path) {
    const parts = path.split('.');
    let value = this.preset;
    for (const part of parts) {
      if (value === null || typeof value !== 'object' || !(part in value)) {
        throw new RangeError(`unknown param path ${path}`);
      }
      value = value[part];
    }
    return value;
  }
  setParam(path, value) {
    const parts = path.split('.');
    const leaf = parts[parts.length - 1];
    let target = this.preset;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!(parts[i] in target)) throw new RangeError(`unknown param path ${path}`);
      target = target[parts[i]];
    }
    if (!(leaf in target)) throw new RangeError(`unknown param path ${path}`);
    if (leaf === 'waveform') {
      if (!WAVEFORMS.includes(value)) throw new RangeError(`unknown waveform ${value}`);
      target.waveform = value;
      this.preset.wavetable = null;
    } else if (leaf === 'filterType') {
      if (!FILTER_TYPES.includes(value)) throw new RangeError(`unknown filter type ${value}`);
      target.filterType = value;
    } else if (leaf === 'wavetable') {
      target.wavetable = value;
    } else if (PARAM_SPECS[leaf]) {
      target[leaf] = clampParam(leaf, value);
    } else if (typeof target[leaf] === 'number') {
      if (!Number.isFinite(value)) throw new RangeError('value must be finite');
      target[leaf] = value;
    } else {
      target[leaf] = value;
    }
    this.dirty = true;
    return this.getParam(path);
  }
  setNormalized(path, normalized) {
    const leaf = path.split('.').pop();
    if (!PARAM_SPECS[leaf]) throw new RangeError(`param ${path} is not continuous`);
    return this.setParam(path, normalizedToParam(leaf, normalized));
  }
  getNormalized(path) {
    const leaf = path.split('.').pop();
    return paramToNormalized(leaf, this.getParam(path));
  }
  nudgeParam(path, deltaNormalized) {
    const current = this.getNormalized(path);
    return this.setNormalized(path, current + deltaNormalized);
  }
  setEnvelopeStage(stage, secondsOrLevel, which = 'envelope') {
    return this.setParam(`${which}.${stage}`, secondsOrLevel);
  }
  applyEnvelopePreset(name, which = 'envelope') {
    const env = ENVELOPE_PRESETS[name];
    if (!env) throw new RangeError(`unknown envelope preset ${name}`);
    this.preset[which] = { ...env };
    this.dirty = true;
    return { ...env };
  }
  envelopeCurvePoints(gateSeconds = 0.6, points = 32, which = 'envelope') {
    const env = this.preset[which];
    const total = gateSeconds + env.release;
    const out = [];
    for (let i = 0; i < points; i++) {
      const t = total * i / Math.max(1, points - 1);
      let value;
      if (t < env.attack) value = t / env.attack;
      else if (t < env.attack + env.decay) {
        const d = (t - env.attack) / env.decay;
        value = 1 - (1 - env.sustain) * d;
      } else if (t < gateSeconds) value = env.sustain;
      else {
        const r = (t - gateSeconds) / env.release;
        value = env.sustain * Math.max(0, 1 - r);
      }
      out.push({ time: t, value: clamp(value, 0, 1) });
    }
    return out;
  }
  filterResponseAt(freqHz, sampleRate = 44100) {
    const cutoff = this.preset.cutoff;
    const ratio = freqHz / cutoff;
    let magnitude;
    if (this.preset.filterType === 'lowpass') {
      magnitude = 1 / Math.sqrt(1 + Math.pow(ratio, 4));
    } else if (this.preset.filterType === 'highpass') {
      magnitude = Math.pow(ratio, 2) / Math.sqrt(1 + Math.pow(ratio, 4));
    } else if (this.preset.filterType === 'bandpass') {
      const q = this.preset.resonance;
      magnitude = 1 / Math.sqrt(1 + Math.pow(q * (ratio - 1 / Math.max(ratio, 1e-6)), 2));
    } else if (this.preset.filterType === 'notch') {
      magnitude = Math.abs(1 - ratio * ratio) / (1 + ratio * ratio);
    } else {
      magnitude = 1 + (this.preset.resonance - 0.7) * Math.exp(-Math.pow(Math.log2(ratio), 2));
    }
    const nyquist = sampleRate / 2;
    if (freqHz > nyquist) magnitude = 0;
    return { freqHz, magnitude, db: 20 * Math.log10(Math.max(magnitude, 1e-9)) };
  }
  filterResponseCurve(sampleRate = 44100, points = 24) {
    const out = [];
    for (let i = 0; i < points; i++) {
      const t = points === 1 ? 0 : i / (points - 1);
      const freq = 30 * Math.pow(16000 / 30, t);
      out.push(this.filterResponseAt(freq, sampleRate));
    }
    return out;
  }
  morphTo(otherPreset, amount) {
    const other = new PresetEditor(otherPreset).preset;
    const t = clamp(amount, 0, 1);
    const result = structuredClone(this.preset);
    const numericKeys = [
      'cutoff', 'resonance', 'filterEnvAmount', 'subGain', 'detuneCents',
      'duty', 'glideSeconds', 'vibratoCents', 'lfoRate', 'masterGain',
    ];
    for (const key of numericKeys) {
      const a = paramToNormalized(key, this.preset[key]);
      const b = paramToNormalized(key, other[key]);
      result[key] = normalizedToParam(key, a + (b - a) * t);
    }
    for (const envName of ['envelope', 'filterEnvelope']) {
      for (const stage of ['attack', 'decay', 'sustain', 'release']) {
        const a = paramToNormalized(stage, this.preset[envName][stage]);
        const b = paramToNormalized(stage, other[envName][stage]);
        result[envName][stage] = normalizedToParam(stage, a + (b - a) * t);
      }
    }
    if (t >= 0.5) {
      result.waveform = other.waveform;
      result.wavetable = other.wavetable;
      result.filterType = other.filterType;
    }
    result.name = `${this.preset.name}~${other.name}`;
    return new PresetEditor(result);
  }
  randomize(seed = 1, amount = 0.5) {
    const rand = seededRandom(seed);
    const strength = clamp(amount, 0, 1);
    const keys = [
      'cutoff', 'resonance', 'filterEnvAmount', 'subGain', 'detuneCents',
      'duty', 'vibratoCents', 'lfoRate',
    ];
    for (const key of keys) {
      const current = this.getNormalized(key);
      const target = rand();
      this.setNormalized(key, current + (target - current) * strength);
    }
    for (const stage of ['attack', 'decay', 'sustain', 'release']) {
      const current = this.getNormalized(`envelope.${stage}`);
      const target = rand();
      this.setNormalized(`envelope.${stage}`, current + (target - current) * strength);
    }
    if (rand() < strength * 0.5) {
      const waveforms = ['sine', 'square', 'sawtooth', 'triangle', 'pulse'];
      this.setParam('waveform', waveforms[Math.floor(rand() * waveforms.length)]);
    }
    this.preset.name = `${this.preset.name}-rand${seed}`;
    return this.preset;
  }
  describe() {
    const p = this.preset;
    return {
      name: p.name,
      oscillator: p.wavetable ? `wavetable:${p.wavetable}` : p.waveform,
      filter: `${p.filterType} ${formatParamValue('cutoff', p.cutoff)} Q ${p.resonance.toFixed(2)}`,
      envelope: `A${p.envelope.attack} D${p.envelope.decay} S${p.envelope.sustain} R${p.envelope.release}`,
      brightness: paramToNormalized('cutoff', p.cutoff),
      percussiveness: 1 - p.envelope.sustain,
    };
  }
  toSynthOpts(sampleRate = 44100) {
    const p = this.preset;
    const opts = {
      sampleRate,
      waveform: p.waveform,
      filterType: p.filterType,
      cutoff: p.cutoff,
      resonance: p.resonance,
      filterEnvAmount: p.filterEnvAmount,
      subGain: p.subGain,
      detuneCents: p.detuneCents,
      glideSeconds: p.glideSeconds,
      vibratoCents: p.vibratoCents,
      lfoRate: p.lfoRate,
      masterGain: p.masterGain,
      envelope: { ...p.envelope },
      filterEnvelope: { ...p.filterEnvelope },
    };
    if (p.wavetable) opts.wavetable = p.wavetable;
    return opts;
  }
  createSynth(sampleRate = 44100) {
    return new WavetableSynth(this.toSynthOpts(sampleRate));
  }
  renderPreview(midi = 69, gateSeconds = 0.45, sampleRate = 44100, velocity = 104) {
    const synth = this.createSynth(sampleRate);
    return synth.renderNote(midi, gateSeconds, { velocity, duty: this.preset.duty });
  }
  toJSON() {
    return structuredClone(this.preset);
  }
  static fromJSON(data) {
    return new PresetEditor(data);
  }
  clone() {
    return new PresetEditor(structuredClone(this.preset));
  }
}
export class PresetBank {
  constructor() {
    this.presets = new Map();
    for (const name of listPresetNames()) {
      this.presets.set(name, getPreset(name));
    }
  }
  names() {
    return [...this.presets.keys()].sort();
  }
  has(name) {
    return this.presets.has(name);
  }
  get(name) {
    const preset = this.presets.get(name);
    if (!preset) throw new RangeError(`unknown preset ${name}`);
    return structuredClone(preset);
  }
  editor(name) {
    return new PresetEditor(this.get(name));
  }
  save(preset, overwrite = false) {
    const clean = new PresetEditor(preset).preset;
    if (this.presets.has(clean.name) && !overwrite) {
      throw new RangeError(`preset ${clean.name} already exists`);
    }
    this.presets.set(clean.name, structuredClone(clean));
    return clean.name;
  }
  remove(name) {
    return this.presets.delete(name);
  }
  search(query) {
    const needle = String(query).toLowerCase();
    return this.names().filter((name) => {
      const preset = this.presets.get(name);
      return name.toLowerCase().includes(needle)
        || preset.waveform.includes(needle)
        || (preset.wavetable ?? '').toLowerCase().includes(needle);
    });
  }
  byGroup(group) {
    return Object.entries(PARAM_SPECS)
      .filter(([, spec]) => spec.group === group)
      .map(([name]) => name);
  }
  toJSON() {
    return Object.fromEntries(
      [...this.presets.entries()].map(([name, preset]) => [name, structuredClone(preset)]),
    );
  }
  static fromJSON(data) {
    const bank = new PresetBank();
    bank.presets.clear();
    for (const [name, preset] of Object.entries(data)) {
      bank.presets.set(name, new PresetEditor({ ...preset, name }).preset);
    }
    return bank;
  }
}
export function morphPresets(nameA, nameB, amount) {
  return PresetEditor.fromName(nameA).morphTo(getPreset(nameB), amount).preset;
}
