import { clamp, lerp } from './util.mjs';
function vowel(id, ipa, lang, f, bw, amp, height, backness, rounded) {
  return { id, ipa, lang, formants: f, bandwidths: bw, amplitudes: amp, height, backness, rounded };
}
export const VOWELS = {
  a: vowel('a', 'a', 'pl', [730, 1090, 2440, 3400], [80, 90, 120, 180], [1, 0.55, 0.22, 0.08], 0.05, 0.45, false),
  e: vowel('e', 'ɛ', 'pl', [530, 1840, 2480, 3400], [70, 100, 130, 180], [1, 0.5, 0.28, 0.08], 0.45, 0.15, false),
  i: vowel('i', 'i', 'pl', [270, 2290, 3010, 3600], [50, 90, 140, 200], [1, 0.42, 0.3, 0.1], 0.95, 0.05, false),
  o: vowel('o', 'ɔ', 'pl', [570, 840, 2410, 3300], [70, 80, 120, 180], [1, 0.6, 0.18, 0.06], 0.4, 0.85, true),
  u: vowel('u', 'u', 'pl', [300, 870, 2240, 3300], [55, 80, 120, 180], [1, 0.5, 0.15, 0.05], 0.92, 0.95, true),
  y: vowel('y', 'ɨ', 'pl', [400, 1600, 2600, 3400], [60, 100, 140, 190], [1, 0.45, 0.2, 0.07], 0.8, 0.45, false),
  'ą': vowel('ą', 'ɔ̃', 'pl', [560, 900, 2400, 3300], [110, 130, 160, 200], [1, 0.5, 0.16, 0.05], 0.4, 0.8, true),
  'ę': vowel('ę', 'ɛ̃', 'pl', [520, 1750, 2500, 3400], [110, 140, 170, 200], [1, 0.45, 0.22, 0.06], 0.45, 0.2, false),
  'ó': vowel('ó', 'u', 'pl', [310, 860, 2250, 3300], [55, 80, 120, 180], [1, 0.5, 0.15, 0.05], 0.92, 0.95, true),
  ae: vowel('ae', 'æ', 'en', [860, 1720, 2410, 3400], [90, 110, 140, 190], [1, 0.55, 0.25, 0.08], 0.15, 0.1, false),
  eh: vowel('eh', 'ɛ', 'en', [610, 1900, 2480, 3400], [75, 105, 135, 185], [1, 0.5, 0.27, 0.08], 0.42, 0.12, false),
  ih: vowel('ih', 'ɪ', 'en', [440, 1800, 2500, 3400], [65, 100, 140, 190], [1, 0.45, 0.24, 0.08], 0.75, 0.15, false),
  ee: vowel('ee', 'iː', 'en', [280, 2250, 2890, 3600], [50, 90, 135, 200], [1, 0.42, 0.3, 0.1], 0.95, 0.05, false),
  ah: vowel('ah', 'ɑ', 'en', [850, 940, 2600, 3400], [90, 95, 140, 190], [1, 0.58, 0.2, 0.07], 0.08, 0.8, false),
  aw: vowel('aw', 'ɔː', 'en', [590, 880, 2540, 3300], [75, 85, 130, 185], [1, 0.58, 0.18, 0.06], 0.38, 0.85, true),
  oh: vowel('oh', 'oʊ', 'en', [450, 800, 2400, 3300], [65, 80, 125, 180], [1, 0.55, 0.17, 0.06], 0.62, 0.9, true),
  oo: vowel('oo', 'uː', 'en', [300, 870, 2240, 3300], [55, 80, 120, 180], [1, 0.5, 0.15, 0.05], 0.92, 0.95, true),
  uh: vowel('uh', 'ʌ', 'en', [640, 1190, 2390, 3400], [80, 95, 130, 190], [1, 0.52, 0.2, 0.07], 0.35, 0.55, false),
  er: vowel('er', 'ɜː', 'en', [490, 1350, 1690, 3200], [70, 100, 120, 180], [1, 0.48, 0.35, 0.08], 0.55, 0.5, false),
  schwa: vowel('schwa', 'ə', 'en', [500, 1400, 2500, 3400], [80, 110, 150, 200], [1, 0.42, 0.18, 0.06], 0.55, 0.5, false),
};
export const DIPHTHONGS = {
  ai: { id: 'ai', from: 'a', to: 'i', glideStart: 0.55 },
  ei: { id: 'ei', from: 'e', to: 'i', glideStart: 0.6 },
  oi: { id: 'oi', from: 'o', to: 'i', glideStart: 0.55 },
  au: { id: 'au', from: 'a', to: 'u', glideStart: 0.55 },
  ou: { id: 'ou', from: 'o', to: 'u', glideStart: 0.6 },
  ey: { id: 'ey', from: 'eh', to: 'ee', glideStart: 0.62 },
  ay: { id: 'ay', from: 'ah', to: 'ih', glideStart: 0.55 },
  oy: { id: 'oy', from: 'aw', to: 'ih', glideStart: 0.55 },
  ow: { id: 'ow', from: 'ah', to: 'oo', glideStart: 0.55 },
};
function consonant(id, ipa, type, voiced, noiseHz, durationMs, formantScale) {
  return { id, ipa, type, voiced, noiseHz, durationMs, formantScale };
}
export const CONSONANTS = {
  m: consonant('m', 'm', 'nasal', true, 250, 90, 0.82),
  n: consonant('n', 'n', 'nasal', true, 280, 80, 0.86),
  ng: consonant('ng', 'ŋ', 'nasal', true, 300, 90, 0.84),
  'ń': consonant('ń', 'ɲ', 'nasal', true, 320, 85, 0.9),
  l: consonant('l', 'l', 'liquid', true, 400, 70, 0.95),
  'ł': consonant('ł', 'w', 'approximant', true, 350, 60, 0.88),
  r: consonant('r', 'r', 'liquid', true, 450, 75, 0.96),
  w: consonant('w', 'w', 'approximant', true, 350, 55, 0.88),
  j: consonant('j', 'j', 'approximant', true, 600, 55, 1.02),
  s: consonant('s', 's', 'fricative', false, 6500, 110, 1),
  z: consonant('z', 'z', 'fricative', true, 5800, 95, 1),
  sz: consonant('sz', 'ʂ', 'fricative', false, 4200, 120, 1),
  'ż': consonant('ż', 'ʐ', 'fricative', true, 3800, 105, 1),
  'ś': consonant('ś', 'ɕ', 'fricative', false, 5200, 115, 1),
  'ź': consonant('ź', 'ʑ', 'fricative', true, 4700, 100, 1),
  sh: consonant('sh', 'ʃ', 'fricative', false, 4000, 120, 1),
  zh: consonant('zh', 'ʒ', 'fricative', true, 3600, 105, 1),
  f: consonant('f', 'f', 'fricative', false, 7000, 100, 1),
  v: consonant('v', 'v', 'fricative', true, 6200, 85, 1),
  h: consonant('h', 'h', 'fricative', false, 1800, 70, 1),
  ch: consonant('ch', 'x', 'fricative', false, 2600, 110, 1),
  th: consonant('th', 'θ', 'fricative', false, 6800, 95, 1),
  dh: consonant('dh', 'ð', 'fricative', true, 6000, 80, 1),
  p: consonant('p', 'p', 'plosive', false, 900, 70, 1),
  b: consonant('b', 'b', 'plosive', true, 800, 60, 1),
  t: consonant('t', 't', 'plosive', false, 2200, 70, 1),
  d: consonant('d', 'd', 'plosive', true, 1900, 60, 1),
  k: consonant('k', 'k', 'plosive', false, 1800, 75, 1),
  g: consonant('g', 'g', 'plosive', true, 1600, 65, 1),
  cz: consonant('cz', 'tʂ', 'affricate', false, 4200, 130, 1),
  'dż': consonant('dż', 'dʐ', 'affricate', true, 3800, 120, 1),
  'ć': consonant('ć', 'tɕ', 'affricate', false, 5200, 125, 1),
  'dź': consonant('dź', 'dʑ', 'affricate', true, 4700, 115, 1),
  c: consonant('c', 'ts', 'affricate', false, 6000, 120, 1),
  dz: consonant('dz', 'dz', 'affricate', true, 5400, 110, 1),
};
export function isVowel(id) {
  return Object.prototype.hasOwnProperty.call(VOWELS, id);
}
export function isDiphthong(id) {
  return Object.prototype.hasOwnProperty.call(DIPHTHONGS, id);
}
export function isConsonant(id) {
  return Object.prototype.hasOwnProperty.call(CONSONANTS, id);
}
export function getVowel(id) {
  const found = VOWELS[id];
  if (!found) throw new Error('unknown vowel: ' + id);
  return found;
}
export function getConsonant(id) {
  const found = CONSONANTS[id];
  if (!found) throw new Error('unknown consonant: ' + id);
  return found;
}
export function listVowels(lang = null) {
  const all = Object.values(VOWELS);
  return lang ? all.filter((v) => v.lang === lang) : all;
}
export function listConsonants() {
  return Object.values(CONSONANTS);
}
export function interpolateVowels(aId, bId, t) {
  const a = getVowel(aId);
  const b = getVowel(bId);
  const amount = clamp(t, 0, 1);
  const formants = a.formants.map((f, i) => Math.exp(lerp(Math.log(f), Math.log(b.formants[i]), amount)));
  const bandwidths = a.bandwidths.map((bw, i) => lerp(bw, b.bandwidths[i], amount));
  const amplitudes = a.amplitudes.map((amp, i) => lerp(amp, b.amplitudes[i], amount));
  return { formants, bandwidths, amplitudes };
}
export function diphthongAt(id, t) {
  const diphthong = DIPHTHONGS[id];
  if (!diphthong) throw new Error('unknown diphthong: ' + id);
  if (t <= diphthong.glideStart) {
    const base = getVowel(diphthong.from);
    return { formants: base.formants.slice(), bandwidths: base.bandwidths.slice(), amplitudes: base.amplitudes.slice() };
  }
  const local = (t - diphthong.glideStart) / (1 - diphthong.glideStart);
  return interpolateVowels(diphthong.from, diphthong.to, local * local);
}
export function vowelFormantsAt(vowelId, t = 0) {
  if (isDiphthong(vowelId)) return diphthongAt(vowelId, t);
  const base = getVowel(vowelId);
  return { formants: base.formants.slice(), bandwidths: base.bandwidths.slice(), amplitudes: base.amplitudes.slice() };
}
export function scaleFormants(formantSet, scale) {
  return {
    formants: formantSet.formants.map((f) => f * scale),
    bandwidths: formantSet.bandwidths.map((bw) => bw * Math.sqrt(scale)),
    amplitudes: formantSet.amplitudes.slice(),
  };
}
export function tuneFormantsForPitch(formantSet, f0, options = {}) {
  const sopranoTuning = options.sopranoTuning ?? 0.65;
  const formants = formantSet.formants.slice();
  const bandwidths = formantSet.bandwidths.slice();
  if (f0 > formants[0] * 0.8) {
    const target = f0 * 1.02;
    formants[0] = lerp(formants[0], target, sopranoTuning);
    bandwidths[0] = Math.max(bandwidths[0], f0 * 0.18);
  }
  if (f0 * 2 > formants[1] && f0 > 500) {
    formants[1] = Math.max(formants[1], f0 * 1.9);
  }
  return { formants, bandwidths, amplitudes: formantSet.amplitudes.slice() };
}
export function formantsForVoice(vowelId, options = {}) {
  const t = options.t ?? 0;
  const scale = options.formantScale ?? 1;
  const f0 = options.f0 ?? 220;
  let set = vowelFormantsAt(vowelId, t);
  set = scaleFormants(set, scale);
  set = tuneFormantsForPitch(set, f0, options);
  if (options.brightness) {
    const bright = clamp(options.brightness, -1, 1);
    set.amplitudes = set.amplitudes.map((amp, i) => amp * (1 + bright * i * 0.22));
  }
  if (options.nasalAmount) {
    const nasal = clamp01Amount(options.nasalAmount);
    set.bandwidths = set.bandwidths.map((bw) => bw * (1 + nasal * 0.7));
    set.amplitudes[0] *= 1 - nasal * 0.25;
  }
  return set;
}
function clamp01Amount(value) {
  return clamp(value, 0, 1);
}
export function vowelDistance(aId, bId) {
  const a = getVowel(aId);
  const b = getVowel(bId);
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const diff = Math.log2(a.formants[i] / b.formants[i]);
    sum += diff * diff * (1 / (i + 1));
  }
  return Math.sqrt(sum);
}
export function nearestVowel(formants, lang = null) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of listVowels(lang)) {
    let sum = 0;
    for (let i = 0; i < Math.min(4, formants.length); i++) {
      const diff = Math.log2(candidate.formants[i] / formants[i]);
      sum += diff * diff / (i + 1);
    }
    if (sum < bestDistance) {
      bestDistance = sum;
      best = candidate;
    }
  }
  return { vowel: best, distance: Math.sqrt(bestDistance) };
}
export function blendVowelIds(ids, weights) {
  if (!ids.length) throw new Error('blendVowelIds needs at least one vowel');
  const totalWeight = weights ? weights.reduce((s, w) => s + w, 0) : ids.length;
  const formants = [0, 0, 0, 0];
  const bandwidths = [0, 0, 0, 0];
  const amplitudes = [0, 0, 0, 0];
  ids.forEach((id, idx) => {
    const weight = (weights ? weights[idx] : 1) / totalWeight;
    const source = getVowel(id);
    for (let i = 0; i < 4; i++) {
      formants[i] += Math.log(source.formants[i]) * weight;
      bandwidths[i] += source.bandwidths[i] * weight;
      amplitudes[i] += source.amplitudes[i] * weight;
    }
  });
  return { formants: formants.map((f) => Math.exp(f)), bandwidths, amplitudes };
}
export function vowelOpenness(vowelId) {
  return 1 - getVowel(vowelId).height;
}
export function consonantVoicingGain(consonantId) {
  const item = getConsonant(consonantId);
  if (item.type === 'nasal' || item.type === 'liquid' || item.type === 'approximant') return 0.72;
  if (item.voiced) return 0.38;
  return 0.04;
}
export function consonantNoiseGain(consonantId) {
  const item = getConsonant(consonantId);
  if (item.type === 'fricative') return item.voiced ? 0.34 : 0.5;
  if (item.type === 'affricate') return item.voiced ? 0.3 : 0.46;
  if (item.type === 'plosive') return 0.42;
  if (item.type === 'nasal') return 0.03;
  return 0.06;
}
export const VOICE_FORMANT_SCALES = {
  soprano: 1.14,
  mezzo: 1.08,
  alto: 1.03,
  countertenor: 1.05,
  tenor: 0.97,
  baritone: 0.92,
  bass: 0.87,
  boy: 1.22,
  child: 1.28,
};
export function formantScaleForVoice(voiceType) {
  const scale = VOICE_FORMANT_SCALES[voiceType];
  if (scale === undefined) throw new Error('unknown voice type: ' + voiceType);
  return scale;
}
