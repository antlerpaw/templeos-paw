import { clamp, clamp01, lerp } from './util.mjs';
function preset(id, label, config) {
  return { id, label, ...config };
}
export const CHOIR_PRESETS = {
  cathedral: preset('cathedral', 'Cathedral SATB', {
    singersPerSection: 10, hall: 'cathedral', wet: 0.42, breathiness: 0.12, brightness: -0.08,
    vibratoDepthCents: 30, vibratoRateHz: 5.3, humanizeTimingMs: 15, humanizePitchCents: 6,
    masterGainDb: -2, compressionRatio: 2.4, width: 1.12, defaultVowel: 'o', defaultDynamic: 'mf',
  }),
  chamber: preset('chamber', 'Chamber choir', {
    singersPerSection: 5, hall: 'chamber', wet: 0.26, breathiness: 0.16, brightness: 0.08,
    vibratoDepthCents: 24, vibratoRateHz: 5.5, humanizeTimingMs: 10, humanizePitchCents: 5,
    masterGainDb: -1, compressionRatio: 2, width: 0.96, defaultVowel: 'a', defaultDynamic: 'mp',
  }),
  gospel: preset('gospel', 'Gospel choir', {
    singersPerSection: 8, hall: 'concertHall', wet: 0.3, breathiness: 0.1, brightness: 0.32,
    vibratoDepthCents: 42, vibratoRateHz: 5.9, humanizeTimingMs: 18, humanizePitchCents: 9,
    masterGainDb: -1.5, compressionRatio: 3.4, width: 1.08, defaultVowel: 'a', defaultDynamic: 'f',
  }),
  boysChoir: preset('boysChoir', 'Boys choir', {
    singersPerSection: 7, hall: 'chapel', wet: 0.36, breathiness: 0.09, brightness: 0.18,
    vibratoDepthCents: 11, vibratoRateHz: 4.7, humanizeTimingMs: 12, humanizePitchCents: 5,
    masterGainDb: -2, compressionRatio: 2.2, width: 1, defaultVowel: 'e', defaultDynamic: 'mp',
    formantScaleFactor: 1.14,
  }),
  womens: preset('womens', 'Women SSAA', {
    singersPerSection: 7, hall: 'concertHall', wet: 0.32, breathiness: 0.15, brightness: 0.12,
    vibratoDepthCents: 31, vibratoRateHz: 5.6, humanizeTimingMs: 12, humanizePitchCents: 6,
    masterGainDb: -1.5, compressionRatio: 2.6, width: 1.05, defaultVowel: 'e', defaultDynamic: 'mf',
  }),
  mens: preset('mens', 'Men TTBB', {
    singersPerSection: 7, hall: 'chapel', wet: 0.34, breathiness: 0.11, brightness: -0.14,
    vibratoDepthCents: 26, vibratoRateHz: 5, humanizeTimingMs: 13, humanizePitchCents: 6,
    masterGainDb: -1.5, compressionRatio: 2.8, width: 1.02, defaultVowel: 'o', defaultDynamic: 'mf',
  }),
  filmEpic: preset('filmEpic', 'Film epic choir', {
    singersPerSection: 14, hall: 'cathedral', wet: 0.46, breathiness: 0.08, brightness: 0.22,
    vibratoDepthCents: 36, vibratoRateHz: 5.4, humanizeTimingMs: 17, humanizePitchCents: 8,
    masterGainDb: -3, compressionRatio: 3.8, width: 1.24, defaultVowel: 'a', defaultDynamic: 'ff',
  }),
  intimate: preset('intimate', 'Intimate consort', {
    singersPerSection: 2, hall: 'room', wet: 0.18, breathiness: 0.24, brightness: 0.04,
    vibratoDepthCents: 19, vibratoRateHz: 5.1, humanizeTimingMs: 8, humanizePitchCents: 4,
    masterGainDb: 0, compressionRatio: 1.7, width: 0.88, defaultVowel: 'u', defaultDynamic: 'p',
  }),
  madrigal: preset('madrigal', 'Madrigal', {
    singersPerSection: 3, hall: 'chamber', wet: 0.22, breathiness: 0.13, brightness: 0.16,
    vibratoDepthCents: 15, vibratoRateHz: 5, humanizeTimingMs: 9, humanizePitchCents: 4,
    masterGainDb: -0.5, compressionRatio: 1.9, width: 0.94, defaultVowel: 'e', defaultDynamic: 'mp',
  }),
  gregorian: preset('gregorian', 'Gregorian unison', {
    singersPerSection: 9, hall: 'cathedral', wet: 0.48, breathiness: 0.18, brightness: -0.18,
    vibratoDepthCents: 8, vibratoRateHz: 4.5, humanizeTimingMs: 21, humanizePitchCents: 7,
    masterGainDb: -2.5, compressionRatio: 2.1, width: 0.9, defaultVowel: 'o', defaultDynamic: 'mp',
  }),
};
export function listPresets() {
  return Object.values(CHOIR_PRESETS).map((item) => ({ id: item.id, label: item.label }));
}
export function getPreset(id) {
  const found = CHOIR_PRESETS[id];
  if (!found) throw new Error('unknown choir preset: ' + id);
  return { ...found };
}
export function validatePreset(candidate) {
  const problems = [];
  if (!candidate || typeof candidate !== 'object') return ['preset must be an object'];
  if (candidate.singersPerSection !== undefined && (candidate.singersPerSection < 1 || candidate.singersPerSection > 40)) {
    problems.push('singersPerSection out of range 1..40');
  }
  if (candidate.wet !== undefined && (candidate.wet < 0 || candidate.wet > 0.85)) problems.push('wet out of range 0..0.85');
  if (candidate.breathiness !== undefined && (candidate.breathiness < 0 || candidate.breathiness > 0.8)) {
    problems.push('breathiness out of range 0..0.8');
  }
  if (candidate.vibratoDepthCents !== undefined && (candidate.vibratoDepthCents < 0 || candidate.vibratoDepthCents > 90)) {
    problems.push('vibratoDepthCents out of range 0..90');
  }
  if (candidate.width !== undefined && (candidate.width < 0 || candidate.width > 2)) problems.push('width out of range 0..2');
  return problems;
}
export function blendPresets(aId, bId, amount) {
  const a = getPreset(aId);
  const b = getPreset(bId);
  const t = clamp01(amount);
  const numericKeys = [
    'singersPerSection', 'wet', 'breathiness', 'brightness', 'vibratoDepthCents', 'vibratoRateHz',
    'humanizeTimingMs', 'humanizePitchCents', 'masterGainDb', 'compressionRatio', 'width',
  ];
  const blended = { id: aId + '-' + bId, label: a.label + ' / ' + b.label, hall: t < 0.5 ? a.hall : b.hall };
  for (const key of numericKeys) {
    if (a[key] !== undefined || b[key] !== undefined) blended[key] = lerp(a[key] ?? b[key], b[key] ?? a[key], t);
  }
  blended.singersPerSection = Math.max(1, Math.round(blended.singersPerSection));
  blended.defaultVowel = t < 0.5 ? a.defaultVowel : b.defaultVowel;
  blended.defaultDynamic = t < 0.5 ? a.defaultDynamic : b.defaultDynamic;
  return blended;
}
export function resolvePreset(input) {
  if (!input) return getPreset('chamber');
  if (typeof input === 'string') return getPreset(input);
  const base = input.id && CHOIR_PRESETS[input.id] ? getPreset(input.id) : getPreset('chamber');
  const merged = { ...base, ...input };
  const problems = validatePreset(merged);
  if (problems.length) throw new Error('invalid preset: ' + problems.join('; '));
  merged.wet = clamp(merged.wet, 0, 0.85);
  merged.singersPerSection = clamp(Math.round(merged.singersPerSection), 1, 40);
  return merged;
}
export function presetForMood(mood) {
  const map = {
    sacred: 'cathedral',
    intimate: 'intimate',
    joyful: 'gospel',
    epic: 'filmEpic',
    ancient: 'gregorian',
    bright: 'boysChoir',
    warm: 'mens',
    light: 'womens',
    playful: 'madrigal',
  };
  const id = map[String(mood).toLowerCase()];
  if (!id) throw new Error('unknown mood: ' + mood);
  return getPreset(id);
}
