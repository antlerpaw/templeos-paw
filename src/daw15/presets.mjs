import {
  clamp,
  clamp01,
  mulberry32,
} from './util.mjs';
import { TEMPERAMENTS } from './temperament.mjs';
import { HALL_PRESETS } from './reverb.mjs';

function preset(fields) {
  return Object.freeze({
    a4: 440,
    temperament: 'equal',
    stretch: 0.85,
    inharmonicityScale: 1,
    brightness: 1,
    hardness: 1,
    soundboard: 1,
    scaleLength: 1,
    velocityCurve: 'linear',
    stereoWidth: 0.62,
    sympatheticAmount: 0.5,
    pedalNoiseLevel: 0.012,
    hallPreset: 'concertHall',
    reverbWet: 0.24,
    masterGainDb: 0,
    eq: { lowShelfDb: 0, lowMidDb: 0, presenceDb: 0, highShelfDb: 0 },
    compressor: { thresholdDb: -16, ratio: 2.2, makeupDb: 1.2 },
    maxVoices: 64,
    ...fields,
  });
}

export const PRESETS = {
  concertGrand: preset({
    name: 'Concert Grand 9ft',
    description: 'Full-length grand, stretched octaves, concert hall',
    stretch: 0.9,
    brightness: 1.04,
    hardness: 1.02,
    hallPreset: 'concertHall',
    reverbWet: 0.26,
  }),
  recitalGrand: preset({
    name: 'Recital Grand',
    description: 'Warmer voicing for a smaller room',
    brightness: 0.92,
    hardness: 0.9,
    hallPreset: 'recital',
    reverbWet: 0.2,
    eq: { lowShelfDb: 0.8, lowMidDb: 0.4, presenceDb: -0.6, highShelfDb: -0.8 },
  }),
  chamberGrand: preset({
    name: 'Chamber Grand',
    description: 'Intimate, close, low sympathetic wash',
    brightness: 0.95,
    sympatheticAmount: 0.32,
    hallPreset: 'chamber',
    reverbWet: 0.15,
    stereoWidth: 0.5,
  }),
  upright: preset({
    name: 'Upright Studio',
    description: 'Short scale, stronger inharmonicity, boxier board',
    scaleLength: 0.78,
    inharmonicityScale: 1.55,
    stretch: 0.55,
    brightness: 0.88,
    soundboard: 0.8,
    hallPreset: 'chamber',
    reverbWet: 0.12,
    eq: { lowShelfDb: -1.2, lowMidDb: 1.4, presenceDb: 0.4, highShelfDb: -1.6 },
  }),
  feltPiano: preset({
    name: 'Felt Piano',
    description: 'Practice felt between hammers and strings',
    hardness: 0.42,
    brightness: 0.55,
    velocityCurve: 'soft',
    pedalNoiseLevel: 0.02,
    hallPreset: 'recital',
    reverbWet: 0.3,
    eq: { lowShelfDb: 0.6, lowMidDb: 0, presenceDb: -2.4, highShelfDb: -4.5 },
  }),
  honkyTonk: preset({
    name: 'Honky Tonk',
    description: 'Detuned trichords, hard hammers, bright and clangy',
    hardness: 1.45,
    brightness: 1.28,
    inharmonicityScale: 1.25,
    stretch: 0.4,
    hallPreset: 'chamber',
    reverbWet: 0.1,
    eq: { lowShelfDb: -0.6, lowMidDb: -1, presenceDb: 2.2, highShelfDb: 2.6 },
  }),
  baroque: preset({
    name: 'Baroque Temperament',
    description: 'Werckmeister III at A415, gentle stretch',
    a4: 415.3,
    temperament: 'werckmeister3',
    stretch: 0.25,
    hardness: 0.8,
    brightness: 0.9,
    hallPreset: 'recital',
    reverbWet: 0.22,
  }),
  meantone: preset({
    name: 'Meantone Chapel',
    description: 'Quarter-comma meantone in a cathedral',
    a4: 432,
    temperament: 'meantoneQuarter',
    stretch: 0.15,
    hardness: 0.85,
    hallPreset: 'cathedral',
    reverbWet: 0.38,
    sympatheticAmount: 0.65,
  }),
  cinematic: preset({
    name: 'Cinematic Grand',
    description: 'Huge hall, soft attack, wide stereo image',
    hardness: 0.78,
    brightness: 0.9,
    velocityCurve: 'soft',
    stereoWidth: 0.85,
    sympatheticAmount: 0.72,
    hallPreset: 'cathedral',
    reverbWet: 0.42,
    compressor: { thresholdDb: -20, ratio: 2.6, makeupDb: 2 },
  }),
  jazzClub: preset({
    name: 'Jazz Club',
    description: 'Bright, present, tight room, harder velocity curve',
    hardness: 1.18,
    brightness: 1.12,
    velocityCurve: 'hard',
    hallPreset: 'chamber',
    reverbWet: 0.13,
    eq: { lowShelfDb: 0.4, lowMidDb: -0.8, presenceDb: 1.6, highShelfDb: 1.2 },
    compressor: { thresholdDb: -14, ratio: 3, makeupDb: 1.6 },
  }),
  practiceRoom: preset({
    name: 'Practice Room',
    description: 'Dry, honest, almost no hall',
    hallPreset: 'studioPlate',
    reverbWet: 0.05,
    sympatheticAmount: 0.35,
    stereoWidth: 0.45,
  }),
  prepared: preset({
    name: 'Prepared Piano',
    description: 'Screws and rubber on the strings: clangy and damped',
    hardness: 1.6,
    brightness: 1.35,
    inharmonicityScale: 1.8,
    soundboard: 0.55,
    sympatheticAmount: 0.25,
    hallPreset: 'recital',
    reverbWet: 0.18,
    eq: { lowShelfDb: -2, lowMidDb: 1.8, presenceDb: 2.8, highShelfDb: 1.4 },
  }),
};

export function listPresets() {
  return Object.entries(PRESETS).map(([id, value]) => ({
    id,
    name: value.name,
    description: value.description,
  }));
}

export function getPreset(id) {
  const found = PRESETS[id];
  if (!found) {
    throw new RangeError(`unknown preset ${id}`);
  }
  return structuredClone(found);
}

const NUMERIC_RANGES = {
  a4: [380, 480],
  stretch: [0, 2],
  inharmonicityScale: [0.1, 4],
  brightness: [0.1, 2.5],
  hardness: [0.1, 2.5],
  soundboard: [0, 2.5],
  scaleLength: [0.4, 1.6],
  stereoWidth: [0, 1],
  sympatheticAmount: [0, 1.5],
  pedalNoiseLevel: [0, 0.2],
  reverbWet: [0, 0.9],
  masterGainDb: [-24, 24],
  maxVoices: [4, 256],
};

export function validatePreset(candidate) {
  const errors = [];
  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, errors: ['preset must be an object'] };
  }
  for (const [field, [lo, hi]] of Object.entries(NUMERIC_RANGES)) {
    if (candidate[field] !== undefined) {
      if (!Number.isFinite(candidate[field])) {
        errors.push(`${field} must be a finite number`);
      } else if (candidate[field] < lo || candidate[field] > hi) {
        errors.push(`${field} must be between ${lo} and ${hi}`);
      }
    }
  }
  if (candidate.temperament !== undefined
    && !(candidate.temperament in TEMPERAMENTS)) {
    errors.push(`unknown temperament ${candidate.temperament}`);
  }
  if (candidate.hallPreset !== undefined
    && !(candidate.hallPreset in HALL_PRESETS)) {
    errors.push(`unknown hall preset ${candidate.hallPreset}`);
  }
  if (candidate.velocityCurve !== undefined
    && !['linear', 'soft', 'hard', 'veryHard', 'sCurve', 'log', 'exp', 'compressed']
      .includes(candidate.velocityCurve)) {
    errors.push(`unknown velocity curve ${candidate.velocityCurve}`);
  }
  return { ok: errors.length === 0, errors };
}

export function mergePreset(baseId, overrides = {}) {
  const base = getPreset(baseId);
  const merged = {
    ...base,
    ...overrides,
    eq: { ...base.eq, ...(overrides.eq ?? {}) },
    compressor: { ...base.compressor, ...(overrides.compressor ?? {}) },
  };
  for (const [field, [lo, hi]] of Object.entries(NUMERIC_RANGES)) {
    if (merged[field] !== undefined) {
      merged[field] = clamp(merged[field], lo, hi);
    }
  }
  const check = validatePreset(merged);
  if (!check.ok) {
    throw new RangeError(check.errors.join('; '));
  }
  return merged;
}

export function presetToEngineOptions(presetValue, sampleRate = 44100) {
  return {
    sampleRate,
    a4: presetValue.a4,
    temperament: presetValue.temperament,
    stretch: presetValue.stretch,
    inharmonicityScale: presetValue.inharmonicityScale,
    brightness: presetValue.brightness,
    hardness: presetValue.hardness,
    soundboard: presetValue.soundboard,
    scaleLength: presetValue.scaleLength,
    velocityCurve: presetValue.velocityCurve,
    stereoWidth: presetValue.stereoWidth,
    sympatheticAmount: presetValue.sympatheticAmount,
    pedalNoiseLevel: presetValue.pedalNoiseLevel,
    hallPreset: presetValue.hallPreset,
    reverbWet: presetValue.reverbWet,
    masterGainDb: presetValue.masterGainDb,
    maxVoices: presetValue.maxVoices,
    eqBands: [
      { type: 'highpass', freq: 26, q: 0.707, gainDb: 0, enabled: true },
      {
        type: 'lowshelf',
        freq: 140,
        q: 0.8,
        gainDb: presetValue.eq?.lowShelfDb ?? 0,
        enabled: true,
      },
      {
        type: 'peaking',
        freq: 420,
        q: 0.9,
        gainDb: presetValue.eq?.lowMidDb ?? 0,
        enabled: true,
      },
      {
        type: 'peaking',
        freq: 2400,
        q: 0.9,
        gainDb: presetValue.eq?.presenceDb ?? 0,
        enabled: true,
      },
      {
        type: 'highshelf',
        freq: 8200,
        q: 0.8,
        gainDb: presetValue.eq?.highShelfDb ?? 0,
        enabled: true,
      },
    ],
    compressor: presetValue.compressor,
  };
}

export function serializePreset(presetValue) {
  return JSON.stringify(presetValue, null, 2);
}

export function deserializePreset(json) {
  const parsed = JSON.parse(json);
  const check = validatePreset(parsed);
  if (!check.ok) {
    throw new RangeError(check.errors.join('; '));
  }
  return mergePreset('concertGrand', parsed);
}

export function mutatePreset(baseId, amount = 0.18, seed = 5) {
  const rng = mulberry32(seed);
  const base = getPreset(baseId);
  const jitter = (value, scale) => value * (1 + (rng() * 2 - 1) * amount * scale);
  return mergePreset(baseId, {
    name: `${base.name} (mutated)`,
    brightness: jitter(base.brightness, 1),
    hardness: jitter(base.hardness, 1),
    inharmonicityScale: jitter(base.inharmonicityScale, 0.7),
    stretch: clamp(base.stretch + (rng() * 2 - 1) * amount, 0, 2),
    sympatheticAmount: clamp01(jitter(base.sympatheticAmount, 1)),
    reverbWet: clamp01(jitter(base.reverbWet, 1)),
    stereoWidth: clamp01(jitter(base.stereoWidth, 0.6)),
  });
}

export function presetDifference(idA, idB) {
  const a = getPreset(idA);
  const b = getPreset(idB);
  const differences = [];
  for (const field of Object.keys(NUMERIC_RANGES)) {
    if (a[field] !== b[field]) {
      differences.push({
        field,
        a: a[field],
        b: b[field],
        delta: b[field] - a[field],
      });
    }
  }
  for (const field of ['temperament', 'hallPreset', 'velocityCurve']) {
    if (a[field] !== b[field]) {
      differences.push({ field, a: a[field], b: b[field], delta: null });
    }
  }
  return differences;
}
