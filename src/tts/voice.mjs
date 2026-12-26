// Voice parameter sets and validation for the formant synthesizer.
import { clamp, semitonesToRatio } from './dsp.mjs';

export const VOICE_PARAM_RANGES = Object.freeze({
  baseF0: [50, 450],
  f0RangeSemitones: [0, 18],
  formantScale: [0.65, 1.55],
  rate: [0.4, 2.5],
  pitchScale: [0.5, 2.0],
  volumeDb: [-30, 6],
  breathiness: [0, 1],
  jitter: [0, 0.08],
  shimmer: [0, 0.25],
  spectralTiltDbPerOctave: [-18, 0],
  nasalAmount: [0, 1],
  glottalOpenQuotient: [0.25, 0.85],
  glottalAsymmetry: [0.3, 0.9],
  fricationGain: [0, 2],
  aspirationGain: [0, 2],
  vibratoRateHz: [0, 9],
  vibratoDepthSemitones: [0, 1.2],
  roughness: [0, 1],
  brightness: [0, 1],
});

const DEFAULTS = {
  name: 'neutral',
  lang: 'pl',
  baseF0: 165,
  f0RangeSemitones: 7,
  formantScale: 1.08,
  rate: 1,
  pitchScale: 1,
  volumeDb: 0,
  breathiness: 0.18,
  jitter: 0.006,
  shimmer: 0.03,
  spectralTiltDbPerOctave: -9,
  nasalAmount: 0.35,
  glottalOpenQuotient: 0.58,
  glottalAsymmetry: 0.68,
  fricationGain: 1,
  aspirationGain: 1,
  vibratoRateHz: 0,
  vibratoDepthSemitones: 0,
  roughness: 0.05,
  brightness: 0.5,
};

function defineVoice(overrides) {
  return Object.freeze({ ...DEFAULTS, ...overrides });
}

export const VOICES = Object.freeze({
  neutral: defineVoice({
    name: 'neutral',
  }),
  osaka: defineVoice({
    name: 'osaka',
    lang: 'pl',
    baseF0: 238,
    f0RangeSemitones: 8.5,
    formantScale: 1.22,
    rate: 0.88,
    breathiness: 0.3,
    jitter: 0.009,
    shimmer: 0.05,
    spectralTiltDbPerOctave: -10,
    nasalAmount: 0.3,
    glottalOpenQuotient: 0.62,
    brightness: 0.62,
  }),
  female: defineVoice({
    name: 'female',
    baseF0: 205,
    f0RangeSemitones: 8,
    formantScale: 1.15,
    breathiness: 0.22,
    brightness: 0.58,
  }),
  male: defineVoice({
    name: 'male',
    baseF0: 112,
    f0RangeSemitones: 6,
    formantScale: 0.92,
    breathiness: 0.1,
    jitter: 0.005,
    spectralTiltDbPerOctave: -11,
    glottalOpenQuotient: 0.52,
    brightness: 0.42,
  }),
  child: defineVoice({
    name: 'child',
    baseF0: 295,
    f0RangeSemitones: 9,
    formantScale: 1.38,
    rate: 0.96,
    breathiness: 0.26,
    jitter: 0.012,
    shimmer: 0.06,
    glottalOpenQuotient: 0.64,
    brightness: 0.7,
  }),
  elder: defineVoice({
    name: 'elder',
    baseF0: 128,
    f0RangeSemitones: 4.5,
    formantScale: 0.98,
    rate: 0.82,
    breathiness: 0.38,
    jitter: 0.02,
    shimmer: 0.11,
    roughness: 0.32,
    spectralTiltDbPerOctave: -13,
    brightness: 0.34,
  }),
  narrator: defineVoice({
    name: 'narrator',
    baseF0: 142,
    f0RangeSemitones: 6.5,
    formantScale: 1.0,
    rate: 0.94,
    breathiness: 0.08,
    jitter: 0.003,
    shimmer: 0.015,
    spectralTiltDbPerOctave: -8,
    brightness: 0.52,
  }),
  whisper: defineVoice({
    name: 'whisper',
    baseF0: 190,
    f0RangeSemitones: 3,
    formantScale: 1.1,
    rate: 0.9,
    volumeDb: -7,
    breathiness: 1,
    jitter: 0.02,
    shimmer: 0.12,
    aspirationGain: 1.9,
    fricationGain: 1.2,
    spectralTiltDbPerOctave: -6,
    brightness: 0.66,
  }),
  robot: defineVoice({
    name: 'robot',
    baseF0: 105,
    f0RangeSemitones: 0.4,
    formantScale: 0.95,
    rate: 0.92,
    breathiness: 0.02,
    jitter: 0,
    shimmer: 0,
    spectralTiltDbPerOctave: -4,
    glottalOpenQuotient: 0.42,
    roughness: 0.12,
    brightness: 0.78,
  }),
  temple: defineVoice({
    name: 'temple',
    baseF0: 180,
    f0RangeSemitones: 5,
    formantScale: 1.05,
    rate: 0.86,
    breathiness: 0.14,
    jitter: 0.001,
    shimmer: 0.01,
    nasalAmount: 0.5,
    brightness: 0.48,
  }),
});

export function listVoices() {
  return Object.values(VOICES).map((v) => ({
    name: v.name,
    lang: v.lang,
    baseF0: v.baseF0,
    formantScale: v.formantScale,
    rate: v.rate,
  }));
}

export function getVoice(name = 'neutral') {
  const key = String(name || 'neutral').toLowerCase();
  const voice = VOICES[key];
  if (!voice) {
    throw new RangeError(
      `unknown voice ${JSON.stringify(name)}; known: ${Object.keys(VOICES).join(', ')}`,
    );
  }
  return { ...voice };
}

// Merge a preset name / partial object / full object into a validated voice.
export function resolveVoice(input = 'neutral', overrides = {}) {
  let base;
  if (typeof input === 'string') base = getVoice(input);
  else if (input && typeof input === 'object') base = { ...DEFAULTS, ...input };
  else base = { ...DEFAULTS };
  const merged = { ...base, ...overrides };
  return validateVoice(merged);
}

export function validateVoice(voice) {
  const out = { ...DEFAULTS, ...voice };
  const problems = [];
  for (const [key, [lo, hi]] of Object.entries(VOICE_PARAM_RANGES)) {
    const value = Number(out[key]);
    if (!Number.isFinite(value)) {
      problems.push(`${key} is not a number`);
      out[key] = DEFAULTS[key];
    } else if (value < lo || value > hi) {
      problems.push(`${key}=${value} clamped to [${lo}, ${hi}]`);
      out[key] = clamp(value, lo, hi);
    } else {
      out[key] = value;
    }
  }
  if (typeof out.name !== 'string' || !out.name) out.name = 'custom';
  if (!['pl', 'en'].includes(out.lang)) out.lang = 'pl';
  out.problems = problems;
  return out;
}

// Effective F0 for a normalized pitch value in [-1, 1] (prosody output).
export function f0ForPitch(voice, normalizedPitch) {
  const semis = clamp(normalizedPitch, -1.4, 1.4)
    * (voice.f0RangeSemitones / 2);
  return voice.baseF0 * voice.pitchScale * semitonesToRatio(semis);
}

// Scale a formant set for this voice, with a brightness tilt on F3+.
export function scaleFormantsForVoice(voice, formants, bandwidths) {
  const f = formants.map((value, i) => {
    const brightnessLift = i >= 2 ? 1 + (voice.brightness - 0.5) * 0.08 : 1;
    return value * voice.formantScale * brightnessLift;
  });
  const bw = bandwidths.map((value) => value * (0.85 + voice.breathiness * 0.5));
  return { f, bw };
}

export function transposeVoice(voiceInput, semitones) {
  const voice = resolveVoice(voiceInput);
  voice.pitchScale = clamp(
    voice.pitchScale * semitonesToRatio(semitones),
    VOICE_PARAM_RANGES.pitchScale[0],
    VOICE_PARAM_RANGES.pitchScale[1],
  );
  // Formants follow pitch only partially, like a real tract change.
  voice.formantScale = clamp(
    voice.formantScale * Math.pow(semitonesToRatio(semitones), 0.35),
    VOICE_PARAM_RANGES.formantScale[0],
    VOICE_PARAM_RANGES.formantScale[1],
  );
  return validateVoice(voice);
}

export function withRate(voiceInput, rate) {
  const voice = resolveVoice(voiceInput);
  voice.rate = clamp(rate, ...VOICE_PARAM_RANGES.rate);
  return validateVoice(voice);
}

export function describeVoice(voiceInput) {
  const v = resolveVoice(voiceInput);
  const register = v.baseF0 < 130 ? 'low'
    : v.baseF0 < 180 ? 'mid'
      : v.baseF0 < 250 ? 'high' : 'very high';
  const tract = v.formantScale < 0.97 ? 'long tract'
    : v.formantScale > 1.18 ? 'short tract' : 'average tract';
  return {
    name: v.name,
    register,
    tract,
    baseF0: v.baseF0,
    summary: `${v.name}: ${register} voice, ${tract}, `
      + `rate ${v.rate.toFixed(2)}, breathiness ${v.breathiness.toFixed(2)}`,
  };
}
