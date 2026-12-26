import { clamp, clamp01, lerp } from './util.mjs';
export const MIDI_CC_NAMES = Object.freeze({
  0: 'bankSelect', 1: 'modWheel', 2: 'breath', 4: 'footPedal', 5: 'portamentoTime',
  6: 'dataEntryMsb', 7: 'volume', 8: 'balance', 10: 'pan', 11: 'expression',
  64: 'sustainPedal', 65: 'portamento', 66: 'sostenuto', 67: 'softPedal',
  71: 'resonance', 72: 'releaseTime', 73: 'attackTime', 74: 'brightness',
  91: 'reverbSend', 93: 'chorusSend', 120: 'allSoundOff', 121: 'resetControllers',
  123: 'allNotesOff',
});
export const DEFAULT_CC_MAP = Object.freeze({
  1: 'wah.position',
  7: 'masterVolume',
  11: 'expression',
  16: 'preamp.driveDb',
  17: 'tone.bass',
  18: 'tone.mid',
  19: 'tone.treble',
  20: 'tone.presence',
  21: 'power.master',
  22: 'gate.thresholdDb',
  23: 'delay.mix',
  24: 'delay.timeMs',
  25: 'delay.feedback',
  26: 'reverb.mix',
  27: 'chorus.mix',
  28: 'chorus.rateHz',
  29: 'compressor.thresholdDb',
  30: 'cabinet.mix',
  64: 'sustain',
  80: 'pedal.distortion.enabled',
  81: 'pedal.chorus.enabled',
  82: 'pedal.delay.enabled',
  83: 'pedal.reverb.enabled',
});
export const PARAM_RANGES = Object.freeze({
  'preamp.driveDb': { min: 0, max: 60 },
  'tone.bass': { min: 0, max: 1 },
  'tone.mid': { min: 0, max: 1 },
  'tone.treble': { min: 0, max: 1 },
  'tone.presence': { min: 0, max: 1 },
  'tone.depth': { min: 0, max: 1 },
  'power.master': { min: 0, max: 1 },
  'power.sagAmount': { min: 0, max: 1 },
  'gate.thresholdDb': { min: -80, max: -12 },
  'compressor.thresholdDb': { min: -48, max: 0 },
  'compressor.ratio': { min: 1, max: 20 },
  'delay.mix': { min: 0, max: 0.9 },
  'delay.timeMs': { min: 40, max: 1400 },
  'delay.feedback': { min: 0, max: 0.92 },
  'reverb.mix': { min: 0, max: 0.85 },
  'reverb.decay': { min: 0, max: 1 },
  'chorus.mix': { min: 0, max: 0.85 },
  'chorus.rateHz': { min: 0.05, max: 6 },
  'flanger.mix': { min: 0, max: 0.9 },
  'flanger.rateHz': { min: 0.03, max: 5 },
  'phaser.mix': { min: 0, max: 0.9 },
  'phaser.rateHz': { min: 0.03, max: 5 },
  'wah.position': { min: 0, max: 1 },
  'cabinet.mix': { min: 0, max: 1 },
  masterVolume: { min: 0, max: 1 },
  expression: { min: 0, max: 1 },
});
export function applyCurve(normalized, curve = 'linear') {
  const t = clamp01(normalized);
  switch (curve) {
    case 'linear': return t;
    case 'exponential': return t * t;
    case 'logarithmic': return Math.sqrt(t);
    case 'sCurve': return t * t * (3 - 2 * t);
    case 'inverse': return 1 - t;
    case 'toggle': return t >= 0.5 ? 1 : 0;
    default: throw new RangeError(`unknown MIDI curve: ${curve}`);
  }
}
export const MIDI_CURVES = Object.freeze(['linear', 'exponential', 'logarithmic', 'sCurve', 'inverse', 'toggle']);
export function ccToParamValue(ccValue, paramPath, curve = 'linear') {
  const range = PARAM_RANGES[paramPath] ?? { min: 0, max: 1 };
  const normalized = applyCurve(clamp(ccValue, 0, 127) / 127, curve);
  if (paramPath.endsWith('.enabled')) return normalized >= 0.5;
  if (paramPath === 'delay.timeMs' || paramPath.endsWith('rateHz')) {
    return range.min * Math.pow(range.max / range.min, normalized);
  }
  return lerp(range.min, range.max, normalized);
}
export function paramValueToCc(value, paramPath, curve = 'linear') {
  const range = PARAM_RANGES[paramPath] ?? { min: 0, max: 1 };
  let normalized;
  if (typeof value === 'boolean') {
    normalized = value ? 1 : 0;
  } else if (paramPath === 'delay.timeMs' || paramPath.endsWith('rateHz')) {
    normalized = Math.log(clamp(value, range.min, range.max) / range.min) / Math.log(range.max / range.min);
  } else {
    normalized = (clamp(value, range.min, range.max) - range.min) / (range.max - range.min);
  }
  if (curve === 'exponential') normalized = Math.sqrt(normalized);
  if (curve === 'logarithmic') normalized = normalized * normalized;
  if (curve === 'inverse') normalized = 1 - normalized;
  return Math.round(clamp01(normalized) * 127);
}
export class MidiCcMapper {
  constructor(options = {}) {
    this.mappings = new Map();
    this.channel = options.channel ?? null;
    this.learnTarget = null;
    this.smoothing = options.smoothing ?? 0.35;
    this.smoothedValues = new Map();
    if (options.useDefaults !== false) {
      for (const [cc, path] of Object.entries(DEFAULT_CC_MAP)) {
        this.map(Number(cc), path);
      }
    }
    if (options.mappings) {
      for (const mapping of options.mappings) {
        this.map(mapping.cc, mapping.path, mapping);
      }
    }
  }
  map(cc, path, options = {}) {
    const key = Math.round(clamp(cc, 0, 127));
    this.mappings.set(key, {
      cc: key,
      path,
      curve: options.curve ?? (path.endsWith('.enabled') ? 'toggle' : 'linear'),
      channel: options.channel ?? null,
      min: options.min,
      max: options.max,
    });
    return this;
  }
  unmap(cc) {
    return this.mappings.delete(Math.round(clamp(cc, 0, 127)));
  }
  mappingFor(cc) {
    return this.mappings.get(Math.round(clamp(cc, 0, 127))) ?? null;
  }
  listMappings() {
    return [...this.mappings.values()].sort((a, b) => a.cc - b.cc);
  }
  startLearn(path, options = {}) {
    this.learnTarget = { path, curve: options.curve ?? 'linear', channel: options.channel ?? null };
    return this;
  }
  cancelLearn() {
    this.learnTarget = null;
    return this;
  }
  isLearning() {
    return this.learnTarget !== null;
  }
  handleCc(cc, value, channel = 0) {
    const ccNumber = Math.round(clamp(cc, 0, 127));
    const ccValue = Math.round(clamp(value, 0, 127));
    if (this.learnTarget) {
      const target = this.learnTarget;
      this.learnTarget = null;
      this.map(ccNumber, target.path, { curve: target.curve, channel: target.channel });
      return { learned: true, cc: ccNumber, path: target.path, value: ccToParamValue(ccValue, target.path, target.curve), rawValue: ccValue };
    }
    const mapping = this.mappings.get(ccNumber);
    if (!mapping) return null;
    if (mapping.channel !== null && mapping.channel !== channel) return null;
    if (this.channel !== null && this.channel !== channel) return null;
    let paramValue = ccToParamValue(ccValue, mapping.path, mapping.curve);
    if (typeof paramValue === 'number' && mapping.min !== undefined && mapping.max !== undefined) {
      paramValue = lerp(mapping.min, mapping.max, clamp01(ccValue / 127));
    }
    if (typeof paramValue === 'number' && this.smoothing > 0) {
      const previous = this.smoothedValues.get(mapping.path);
      if (previous !== undefined) {
        paramValue = previous + (paramValue - previous) * (1 - this.smoothing);
      }
      this.smoothedValues.set(mapping.path, paramValue);
    }
    return { cc: ccNumber, path: mapping.path, value: paramValue, rawValue: ccValue, channel };
  }
  handleMessage(bytes) {
    if (!bytes || bytes.length < 1) return null;
    const status = bytes[0] & 0xf0;
    const channel = bytes[0] & 0x0f;
    if (status === 0xb0 && bytes.length >= 3) {
      return { type: 'controlChange', channel, ...this.handleCc(bytes[1], bytes[2], channel) };
    }
    if (status === 0xc0 && bytes.length >= 2) {
      return { type: 'programChange', channel, program: bytes[1] & 0x7f };
    }
    if (status === 0x90 && bytes.length >= 3) {
      return { type: bytes[2] === 0 ? 'noteOff' : 'noteOn', channel, note: bytes[1] & 0x7f, velocity: bytes[2] & 0x7f };
    }
    if (status === 0x80 && bytes.length >= 3) {
      return { type: 'noteOff', channel, note: bytes[1] & 0x7f, velocity: bytes[2] & 0x7f };
    }
    if (status === 0xe0 && bytes.length >= 3) {
      const value = ((bytes[2] & 0x7f) << 7) | (bytes[1] & 0x7f);
      return { type: 'pitchBend', channel, value, normalized: (value - 8192) / 8192 };
    }
    return { type: 'unknown', channel, status };
  }
  handleNrpn(msbCc, lsbCc, valueMsb, valueLsb) {
    const parameter = ((msbCc & 0x7f) << 7) | (lsbCc & 0x7f);
    const value = ((valueMsb & 0x7f) << 7) | (valueLsb & 0x7f);
    return { parameter, value, normalized: value / 16383 };
  }
  serialize() {
    return JSON.stringify({ channel: this.channel, mappings: this.listMappings() });
  }
  static deserialize(json) {
    const data = JSON.parse(json);
    const mapper = new MidiCcMapper({ useDefaults: false, channel: data.channel ?? null });
    for (const mapping of data.mappings ?? []) mapper.map(mapping.cc, mapping.path, mapping);
    return mapper;
  }
}
export function parseMidiMessage(bytes) {
  const mapper = new MidiCcMapper({ useDefaults: false });
  return mapper.handleMessage(bytes);
}
export function buildCcMessage(channel, cc, value) {
  return new Uint8Array([
    0xb0 | (clamp(Math.round(channel), 0, 15) & 0x0f),
    clamp(Math.round(cc), 0, 127) & 0x7f,
    clamp(Math.round(value), 0, 127) & 0x7f,
  ]);
}
export function buildProgramChange(channel, program) {
  return new Uint8Array([
    0xc0 | (clamp(Math.round(channel), 0, 15) & 0x0f),
    clamp(Math.round(program), 0, 127) & 0x7f,
  ]);
}
export class ProgramChangeBank {
  constructor(presetNames = []) {
    this.presetNames = [...presetNames];
    this.currentProgram = 0;
  }
  setPresets(names) {
    this.presetNames = [...names];
    return this;
  }
  select(program) {
    if (this.presetNames.length === 0) return null;
    this.currentProgram = clamp(Math.round(program), 0, this.presetNames.length - 1);
    return this.presetNames[this.currentProgram];
  }
  next() {
    return this.select((this.currentProgram + 1) % Math.max(1, this.presetNames.length));
  }
  previous() {
    const count = Math.max(1, this.presetNames.length);
    return this.select((this.currentProgram - 1 + count) % count);
  }
}
