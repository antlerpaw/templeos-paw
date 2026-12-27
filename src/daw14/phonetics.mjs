import { clamp, lerp } from './dsp.mjs';

export const VOWELS = {
  a: { ipa: 'a', f: [730, 1090, 2440, 3400], bw: [90, 110, 170, 250], amp: [1, 0.55, 0.22, 0.08], height: 0, backness: 0.45, rounded: 0 },
  e: { ipa: 'ɛ', f: [530, 1840, 2480, 3400], bw: [80, 100, 160, 250], amp: [1, 0.5, 0.28, 0.08], height: 0.45, backness: 0.1, rounded: 0 },
  i: { ipa: 'i', f: [270, 2290, 3010, 3500], bw: [60, 90, 150, 250], amp: [0.9, 0.65, 0.35, 0.1], height: 1, backness: 0, rounded: 0 },
  o: { ipa: 'ɔ', f: [570, 840, 2410, 3400], bw: [80, 90, 160, 250], amp: [1, 0.6, 0.18, 0.06], height: 0.4, backness: 0.85, rounded: 0.8 },
  u: { ipa: 'u', f: [300, 870, 2240, 3400], bw: [70, 90, 160, 250], amp: [0.95, 0.55, 0.15, 0.05], height: 0.95, backness: 0.95, rounded: 1 },
  y: { ipa: 'ɨ', f: [400, 1600, 2600, 3400], bw: [70, 100, 160, 250], amp: [0.95, 0.5, 0.22, 0.07], height: 0.8, backness: 0.45, rounded: 0 },
  'ę': { ipa: 'ɛ̃', f: [530, 1840, 2480, 3400], bw: [110, 150, 200, 280], amp: [0.9, 0.42, 0.2, 0.06], nasal: 0.55, height: 0.45, backness: 0.1, rounded: 0 },
  'ą': { ipa: 'ɔ̃', f: [570, 840, 2410, 3400], bw: [110, 140, 200, 280], amp: [0.92, 0.5, 0.14, 0.05], nasal: 0.6, height: 0.4, backness: 0.85, rounded: 0.8 },
  ae: { ipa: 'æ', f: [660, 1720, 2410, 3400], bw: [90, 110, 170, 250], amp: [1, 0.52, 0.24, 0.07], height: 0.2, backness: 0.05, rounded: 0 },
  eh: { ipa: 'ɛ', f: [530, 1840, 2480, 3400], bw: [80, 100, 160, 250], amp: [1, 0.5, 0.28, 0.08], height: 0.45, backness: 0.1, rounded: 0 },
  ih: { ipa: 'ɪ', f: [440, 1800, 2570, 3400], bw: [70, 100, 160, 250], amp: [0.95, 0.55, 0.26, 0.08], height: 0.75, backness: 0.15, rounded: 0 },
  aa: { ipa: 'ɑ', f: [730, 940, 2440, 3400], bw: [90, 100, 170, 250], amp: [1, 0.58, 0.2, 0.07], height: 0.05, backness: 0.75, rounded: 0 },
  ao: { ipa: 'ɔ', f: [570, 840, 2410, 3400], bw: [80, 90, 160, 250], amp: [1, 0.6, 0.18, 0.06], height: 0.4, backness: 0.85, rounded: 0.8 },
  uh: { ipa: 'ʌ', f: [640, 1190, 2390, 3400], bw: [90, 110, 170, 250], amp: [1, 0.52, 0.2, 0.07], height: 0.3, backness: 0.5, rounded: 0 },
  uw: { ipa: 'u', f: [300, 870, 2240, 3400], bw: [70, 90, 160, 250], amp: [0.95, 0.55, 0.15, 0.05], height: 0.95, backness: 0.95, rounded: 1 },
  er: { ipa: 'ɚ', f: [490, 1350, 1690, 3400], bw: [80, 110, 180, 250], amp: [0.95, 0.48, 0.3, 0.07], rhotic: true, height: 0.55, backness: 0.45, rounded: 0.2 },
  ax: { ipa: 'ə', f: [500, 1400, 2500, 3400], bw: [90, 120, 180, 250], amp: [0.8, 0.4, 0.16, 0.05], height: 0.55, backness: 0.45, rounded: 0 },
  ay: { ipa: 'aɪ', f: [730, 1090, 2440, 3400], bw: [90, 110, 170, 250], amp: [1, 0.55, 0.22, 0.08], glideTo: 'ih', height: 0.05, backness: 0.4, rounded: 0 },
  aw: { ipa: 'aʊ', f: [730, 1090, 2440, 3400], bw: [90, 110, 170, 250], amp: [1, 0.55, 0.22, 0.08], glideTo: 'uw', height: 0.05, backness: 0.45, rounded: 0.3 },
  oy: { ipa: 'ɔɪ', f: [570, 840, 2410, 3400], bw: [80, 90, 160, 250], amp: [1, 0.6, 0.18, 0.06], glideTo: 'ih', height: 0.4, backness: 0.8, rounded: 0.6 },
  ey: { ipa: 'eɪ', f: [530, 1840, 2480, 3400], bw: [80, 100, 160, 250], amp: [1, 0.5, 0.28, 0.08], glideTo: 'ih', height: 0.55, backness: 0.1, rounded: 0 },
  ow: { ipa: 'oʊ', f: [500, 900, 2400, 3400], bw: [80, 95, 160, 250], amp: [1, 0.58, 0.17, 0.06], glideTo: 'uw', height: 0.6, backness: 0.85, rounded: 0.8 },
};

function consonant(type, voiced, place, durationMs, extra = {}) {
  return { type, voiced, place, durationMs, ...extra };
}

export const CONSONANTS = {
  p: consonant('plosive', false, 'bilabial', 75, { burstFreq: 1200, aspiration: 0.7 }),
  b: consonant('plosive', true, 'bilabial', 65, { burstFreq: 1000, aspiration: 0.2 }),
  t: consonant('plosive', false, 'alveolar', 80, { burstFreq: 3500, aspiration: 0.8 }),
  d: consonant('plosive', true, 'alveolar', 65, { burstFreq: 3000, aspiration: 0.25 }),
  k: consonant('plosive', false, 'velar', 85, { burstFreq: 2200, aspiration: 0.85 }),
  g: consonant('plosive', true, 'velar', 70, { burstFreq: 2000, aspiration: 0.3 }),
  f: consonant('fricative', false, 'labiodental', 120, { noiseFreq: 6000, noiseQ: 0.7, noiseGain: 0.5 }),
  v: consonant('fricative', true, 'labiodental', 95, { noiseFreq: 5500, noiseQ: 0.7, noiseGain: 0.3 }),
  w_pl: consonant('fricative', true, 'labiodental', 95, { noiseFreq: 5500, noiseQ: 0.7, noiseGain: 0.3 }),
  s: consonant('fricative', false, 'alveolar', 135, { noiseFreq: 6800, noiseQ: 1.4, noiseGain: 0.85 }),
  z: consonant('fricative', true, 'alveolar', 110, { noiseFreq: 6200, noiseQ: 1.3, noiseGain: 0.5 }),
  sz: consonant('fricative', false, 'postalveolar', 140, { noiseFreq: 3800, noiseQ: 1.1, noiseGain: 0.8 }),
  'ż': consonant('fricative', true, 'postalveolar', 115, { noiseFreq: 3500, noiseQ: 1.0, noiseGain: 0.48 }),
  'ś': consonant('fricative', false, 'alveolopalatal', 140, { noiseFreq: 5200, noiseQ: 1.6, noiseGain: 0.75 }),
  'ź': consonant('fricative', true, 'alveolopalatal', 115, { noiseFreq: 5000, noiseQ: 1.5, noiseGain: 0.45 }),
  ch: consonant('fricative', false, 'velar', 120, { noiseFreq: 2600, noiseQ: 0.8, noiseGain: 0.55 }),
  h: consonant('fricative', false, 'glottal', 95, { noiseFreq: 1800, noiseQ: 0.5, noiseGain: 0.4 }),
  cz: consonant('affricate', false, 'postalveolar', 150, { noiseFreq: 3800, noiseQ: 1.1, noiseGain: 0.8 }),
  'dż': consonant('affricate', true, 'postalveolar', 130, { noiseFreq: 3500, noiseQ: 1.0, noiseGain: 0.5 }),
  c: consonant('affricate', false, 'alveolar', 135, { noiseFreq: 6500, noiseQ: 1.4, noiseGain: 0.8 }),
  dz: consonant('affricate', true, 'alveolar', 115, { noiseFreq: 6000, noiseQ: 1.3, noiseGain: 0.5 }),
  'ć': consonant('affricate', false, 'alveolopalatal', 140, { noiseFreq: 5200, noiseQ: 1.6, noiseGain: 0.75 }),
  'dź': consonant('affricate', true, 'alveolopalatal', 120, { noiseFreq: 5000, noiseQ: 1.5, noiseGain: 0.45 }),
  m: consonant('nasal', true, 'bilabial', 95, { nasalFreq: 280, antiformant: 900 }),
  n: consonant('nasal', true, 'alveolar', 90, { nasalFreq: 300, antiformant: 1400 }),
  'ń': consonant('nasal', true, 'palatal', 95, { nasalFreq: 320, antiformant: 2000 }),
  ng: consonant('nasal', true, 'velar', 100, { nasalFreq: 290, antiformant: 1100 }),
  l: consonant('liquid', true, 'alveolar', 80, { f: [360, 1300, 2600, 3400], bw: [80, 120, 200, 280] }),
  'ł': consonant('glide', true, 'labiovelar', 75, { f: [340, 800, 2300, 3400], bw: [80, 110, 200, 280] }),
  r: consonant('liquid', true, 'alveolar', 85, { f: [450, 1250, 1700, 3400], bw: [90, 130, 200, 280], trillHz: 26 }),
  j: consonant('glide', true, 'palatal', 70, { f: [300, 2200, 3000, 3500], bw: [70, 110, 180, 280] }),
  w: consonant('glide', true, 'labiovelar', 70, { f: [320, 750, 2300, 3400], bw: [75, 105, 190, 280] }),
  th: consonant('fricative', false, 'dental', 115, { noiseFreq: 6000, noiseQ: 0.6, noiseGain: 0.32 }),
  dh: consonant('fricative', true, 'dental', 90, { noiseFreq: 5500, noiseQ: 0.6, noiseGain: 0.2 }),
  sh: consonant('fricative', false, 'postalveolar', 140, { noiseFreq: 3800, noiseQ: 1.1, noiseGain: 0.8 }),
  zh: consonant('fricative', true, 'postalveolar', 115, { noiseFreq: 3500, noiseQ: 1.0, noiseGain: 0.48 }),
  tch: consonant('affricate', false, 'postalveolar', 150, { noiseFreq: 3800, noiseQ: 1.1, noiseGain: 0.8 }),
  dj: consonant('affricate', true, 'postalveolar', 130, { noiseFreq: 3500, noiseQ: 1.0, noiseGain: 0.5 }),
};

export const IPA_OF = {
  a: 'a', e: 'ɛ', i: 'i', o: 'ɔ', u: 'u', y: 'ɨ', 'ę': 'ɛ̃', 'ą': 'ɔ̃',
  p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'g', f: 'f', v: 'v', w_pl: 'v',
  s: 's', z: 'z', sz: 'ʂ', 'ż': 'ʐ', 'ś': 'ɕ', 'ź': 'ʑ', ch: 'x', h: 'x',
  cz: 'tʂ', 'dż': 'dʐ', c: 'ts', dz: 'dz', 'ć': 'tɕ', 'dź': 'dʑ',
  m: 'm', n: 'n', 'ń': 'ɲ', ng: 'ŋ', l: 'l', 'ł': 'w', r: 'r', j: 'j', w: 'w',
  th: 'θ', dh: 'ð', sh: 'ʃ', zh: 'ʒ', tch: 'tʃ', dj: 'dʒ',
};

export function phonemeInfo(symbol) {
  if (VOWELS[symbol]) {
    return { symbol, kind: 'vowel', ...VOWELS[symbol] };
  }
  if (CONSONANTS[symbol]) {
    return { symbol, kind: 'consonant', ...CONSONANTS[symbol] };
  }
  return null;
}

export function isVowel(symbol) {
  return Boolean(VOWELS[symbol]);
}

export function isConsonant(symbol) {
  return Boolean(CONSONANTS[symbol]);
}

export function scaledFormants(symbol, formantScale = 1) {
  const info = phonemeInfo(symbol);
  if (!info) {
    throw new RangeError(`unknown phoneme ${symbol}`);
  }
  const baseF = info.f || [500, 1400, 2500, 3400];
  const baseBw = info.bw || [100, 140, 220, 300];
  const baseAmp = info.amp || [0.85, 0.45, 0.2, 0.07];
  return {
    f: baseF.map((value) => value * formantScale),
    bw: baseBw.map((value, index) => value * (1 + (formantScale - 1) * 0.5) * (1 + index * 0.04)),
    amp: baseAmp.slice(),
  };
}

export function interpolateFormants(fromSymbol, toSymbol, t, formantScale = 1) {
  const a = scaledFormants(fromSymbol, formantScale);
  const b = scaledFormants(toSymbol, formantScale);
  const out = { f: [], bw: [], amp: [] };
  for (let i = 0; i < 4; i++) {
    out.f.push(Math.exp(lerp(Math.log(a.f[i]), Math.log(b.f[i]), t)));
    out.bw.push(lerp(a.bw[i], b.bw[i], t));
    out.amp.push(lerp(a.amp[i], b.amp[i], t));
  }
  return out;
}

const PL_DIGRAPHS = [
  ['dż', 'dż'],
  ['dź', 'dź'],
  ['sz', 'sz'],
  ['cz', 'cz'],
  ['dz', 'dz'],
  ['rz', 'ż'],
  ['ch', 'ch'],
];

const PL_PALATAL = {
  s: 'ś',
  z: 'ź',
  c: 'ć',
  n: 'ń',
};

const PL_VOICED_PAIRS = {
  b: 'p',
  d: 't',
  g: 'k',
  v: 'f',
  w_pl: 'f',
  z: 's',
  'ż': 'sz',
  'ź': 'ś',
  dz: 'c',
  'dż': 'cz',
  'dź': 'ć',
};

const PL_SINGLE = {
  a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', y: 'y', 'ą': 'ą', 'ę': 'ę', 'ó': 'u',
  p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'g', f: 'f', w: 'w_pl',
  s: 's', z: 'z', 'ż': 'ż', 'ź': 'ź', 'ś': 'ś', 'ć': 'ć', 'ń': 'ń',
  c: 'c', m: 'm', n: 'n', l: 'l', 'ł': 'ł', r: 'r', j: 'j', h: 'ch', x: null,
};

function polishWordToPhonemes(word) {
  const w = word.toLowerCase();
  const out = [];
  let i = 0;
  while (i < w.length) {
    let matchedDigraph = false;
    for (const [grapheme, phoneme] of PL_DIGRAPHS) {
      if (w.startsWith(grapheme, i)) {
        let ph = phoneme;
        if (grapheme === 'rz' && i > 0 && 'ptkfsch'.includes(w[i - 1])) {
          ph = 'sz';
        }
        out.push(ph);
        i += grapheme.length;
        matchedDigraph = true;
        break;
      }
    }
    if (matchedDigraph) {
      continue;
    }
    const ch = w[i];
    const next = w[i + 1] || '';
    if (PL_PALATAL[ch] && next === 'i') {
      const afterI = w[i + 2] || '';
      out.push(PL_PALATAL[ch]);
      if ('aeouyąęó'.includes(afterI)) {
        out.push('j');
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === 'i' && next && 'aeouyąęó'.includes(next) && i > 0) {
      out.push('j');
      i += 1;
      continue;
    }
    if (ch === 'x') {
      out.push('k', 's');
      i += 1;
      continue;
    }
    if (ch === 'ą' || ch === 'ę') {
      const oral = ch === 'ą' ? 'o' : 'e';
      const nasalConsonant = { p: 'm', b: 'm', t: 'n', d: 'n', k: 'ng', g: 'ng', c: 'n', 'ć': 'ń' }[next];
      if (nasalConsonant) {
        out.push(oral, nasalConsonant);
      } else if (next === '' && ch === 'ę') {
        out.push('e');
      } else {
        out.push(ch);
      }
      i += 1;
      continue;
    }
    if (ch === 'n' && (next === 'k' || next === 'g')) {
      out.push('ng');
      i += 1;
      continue;
    }
    const mapped = PL_SINGLE[ch];
    if (mapped) {
      out.push(mapped);
    }
    i += 1;
  }
  if (out.length > 0) {
    const last = out[out.length - 1];
    if (PL_VOICED_PAIRS[last]) {
      out[out.length - 1] = PL_VOICED_PAIRS[last];
    }
  }
  for (let j = 0; j + 1 < out.length; j++) {
    const current = out[j];
    const following = out[j + 1];
    const followingInfo = CONSONANTS[following];
    if (PL_VOICED_PAIRS[current] && followingInfo && !followingInfo.voiced) {
      out[j] = PL_VOICED_PAIRS[current];
    }
  }
  return out;
}

const EN_DICTIONARY = {
  the: ['dh', 'ax'], a: ['ax'], and: ['ae', 'n', 'd'], of: ['uh', 'v'], to: ['t', 'uw'],
  in: ['ih', 'n'], is: ['ih', 'z'], you: ['j', 'uw'], that: ['dh', 'ae', 't'], it: ['ih', 't'],
  love: ['l', 'uh', 'v'], light: ['l', 'ay', 't'], night: ['n', 'ay', 't'], heart: ['h', 'aa', 'r', 't'],
  sing: ['s', 'ih', 'ng'], song: ['s', 'ao', 'ng'], choir: ['k', 'w', 'ay', 'er'], angel: ['ey', 'n', 'dj', 'ax', 'l'],
  holy: ['h', 'ow', 'l', 'i'], glory: ['g', 'l', 'ao', 'r', 'i'], heaven: ['h', 'eh', 'v', 'ax', 'n'],
  earth: ['er', 'th'], peace: ['p', 'i', 's'], joy: ['dj', 'oy'], star: ['s', 't', 'aa', 'r'],
  moon: ['m', 'uw', 'n'], sun: ['s', 'uh', 'n'], dream: ['d', 'r', 'i', 'm'], soul: ['s', 'ow', 'l'],
  fire: ['f', 'ay', 'er'], water: ['w', 'ao', 't', 'er'], wind: ['w', 'ih', 'n', 'd'], sky: ['s', 'k', 'ay'],
  beautiful: ['b', 'j', 'uw', 't', 'ih', 'f', 'ax', 'l'], hallelujah: ['h', 'ae', 'l', 'ih', 'l', 'uw', 'j', 'ax'],
  amen: ['aa', 'm', 'eh', 'n'], lord: ['l', 'ao', 'r', 'd'], king: ['k', 'ih', 'ng'], queen: ['k', 'w', 'i', 'n'],
  child: ['tch', 'ay', 'l', 'd'], children: ['tch', 'ih', 'l', 'd', 'r', 'ax', 'n'], voice: ['v', 'oy', 's'],
  voices: ['v', 'oy', 's', 'ih', 'z'], music: ['m', 'j', 'uw', 'z', 'ih', 'k'], river: ['r', 'ih', 'v', 'er'],
  mountain: ['m', 'aw', 'n', 't', 'ax', 'n'], valley: ['v', 'ae', 'l', 'i'], morning: ['m', 'ao', 'r', 'n', 'ih', 'ng'],
  evening: ['i', 'v', 'n', 'ih', 'ng'], winter: ['w', 'ih', 'n', 't', 'er'], summer: ['s', 'uh', 'm', 'er'],
  spring: ['s', 'p', 'r', 'ih', 'ng'], autumn: ['ao', 't', 'ax', 'm'], forever: ['f', 'er', 'eh', 'v', 'er'],
  together: ['t', 'ax', 'g', 'eh', 'dh', 'er'], shadow: ['sh', 'ae', 'd', 'ow'], silver: ['s', 'ih', 'l', 'v', 'er'],
  golden: ['g', 'ow', 'l', 'd', 'ax', 'n'], gentle: ['dj', 'eh', 'n', 't', 'ax', 'l'], silent: ['s', 'ay', 'l', 'ax', 'n', 't'],
};

const EN_VOWEL_TEAMS = [
  ['eigh', 'ey'], ['igh', 'ay'], ['tion', null], ['sion', null],
  ['ea', 'i'], ['ee', 'i'], ['ey', 'ey'], ['ai', 'ey'], ['ay', 'ey'],
  ['oa', 'ow'], ['ow', 'ow'], ['ou', 'aw'], ['oo', 'uw'], ['oi', 'oy'],
  ['oy', 'oy'], ['au', 'ao'], ['aw', 'ao'], ['ie', 'i'], ['ei', 'ey'],
  ['eu', 'j'], ['ue', 'uw'], ['ui', 'uw'],
];

const EN_CONSONANT_TEAMS = [
  ['tch', 'tch'], ['dge', 'dj'], ['sh', 'sh'], ['ch', 'tch'], ['th', 'th'],
  ['ph', 'f'], ['ck', 'k'], ['ng', 'ng'], ['wh', 'w'], ['qu', null],
  ['gh', null], ['kn', 'n'], ['wr', 'r'], ['gn', 'n'],
];

const EN_SINGLE = {
  b: 'b', d: 'd', f: 'f', h: 'h', k: 'k', l: 'l', m: 'm', n: 'n',
  p: 'p', r: 'r', t: 't', v: 'v', w: 'w', z: 'z',
};

const EN_LONG_VOWEL = { a: 'ey', e: 'i', i: 'ay', o: 'ow', u: 'j' };
const EN_SHORT_VOWEL = { a: 'ae', e: 'eh', i: 'ih', o: 'aa', u: 'uh' };

function englishWordToPhonemes(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) {
    return [];
  }
  if (EN_DICTIONARY[w]) {
    return EN_DICTIONARY[w].slice();
  }
  const out = [];
  let i = 0;
  const silentE = w.length > 2 && w.endsWith('e') && !'aeiou'.includes(w[w.length - 2]);
  const body = silentE ? w.slice(0, -1) : w;
  while (i < body.length) {
    if (body.startsWith('tion', i)) {
      out.push('sh', 'ax', 'n');
      i += 4;
      continue;
    }
    if (body.startsWith('sion', i)) {
      out.push('zh', 'ax', 'n');
      i += 4;
      continue;
    }
    if (body.startsWith('qu', i)) {
      out.push('k', 'w');
      i += 2;
      continue;
    }
    let matched = false;
    for (const [grapheme, phoneme] of EN_CONSONANT_TEAMS) {
      if (grapheme.length > 1 && body.startsWith(grapheme, i) && phoneme) {
        if (grapheme === 'th' && i > 0 && i + 2 < body.length) {
          out.push('dh');
        } else {
          out.push(phoneme);
        }
        i += grapheme.length;
        matched = true;
        break;
      }
    }
    if (matched) {
      continue;
    }
    for (const [grapheme, phoneme] of EN_VOWEL_TEAMS) {
      if (phoneme && body.startsWith(grapheme, i)) {
        if (grapheme === 'eu') {
          out.push('j', 'uw');
        } else {
          out.push(phoneme);
        }
        i += grapheme.length;
        matched = true;
        break;
      }
    }
    if (matched) {
      continue;
    }
    const ch = body[i];
    const next = body[i + 1] || '';
    if ('aeiou'.includes(ch)) {
      const singleConsonantThenVowel = next && !'aeiou'.includes(next) && body[i + 2] && 'aeiou'.includes(body[i + 2]);
      if (silentE && i === body.length - 2) {
        if (ch === 'u') {
          out.push('j', 'uw');
        } else {
          out.push(EN_LONG_VOWEL[ch]);
        }
      } else if (singleConsonantThenVowel && ch !== 'e') {
        if (ch === 'u') {
          out.push('j', 'uw');
        } else {
          out.push(EN_LONG_VOWEL[ch]);
        }
      } else if (ch === 'e' && i === body.length - 1 && out.length > 0) {
        break;
      } else {
        out.push(EN_SHORT_VOWEL[ch]);
      }
      i += 1;
      continue;
    }
    if (ch === 'y') {
      if (i === 0) {
        out.push('j');
      } else if (i === body.length - 1) {
        out.push('i');
      } else {
        out.push('ih');
      }
      i += 1;
      continue;
    }
    if (ch === 'c') {
      out.push('eiy'.includes(next) ? 's' : 'k');
      i += 1;
      continue;
    }
    if (ch === 'g') {
      out.push('eiy'.includes(next) ? 'dj' : 'g');
      i += 1;
      continue;
    }
    if (ch === 'j') {
      out.push('dj');
      i += 1;
      continue;
    }
    if (ch === 'x') {
      out.push('k', 's');
      i += 1;
      continue;
    }
    if (ch === 's' && next === 's') {
      out.push('s');
      i += 2;
      continue;
    }
    if (EN_SINGLE[ch]) {
      if (out[out.length - 1] !== EN_SINGLE[ch] || 'aeiou'.includes(body[i - 1] || '')) {
        out.push(EN_SINGLE[ch]);
      }
    }
    i += 1;
  }
  return out;
}

export function wordToPhonemes(word, language = 'pl') {
  const clean = String(word).trim().toLowerCase();
  if (!clean) {
    return [];
  }
  if (language === 'en') {
    return englishWordToPhonemes(clean);
  }
  if (language === 'pl') {
    return polishWordToPhonemes(clean);
  }
  throw new RangeError(`unsupported language ${language}`);
}

export function textToPhonemes(text, language = 'pl') {
  const words = String(text).toLowerCase().match(/[\p{L}']+/gu) || [];
  const result = [];
  words.forEach((word, wordIndex) => {
    const phonemes = wordToPhonemes(word, language);
    phonemes.forEach((symbol, phonemeIndex) => {
      const info = phonemeInfo(symbol);
      result.push({
        symbol,
        ipa: IPA_OF[symbol] || (VOWELS[symbol] ? VOWELS[symbol].ipa : symbol),
        kind: info ? info.kind : 'unknown',
        word,
        wordIndex,
        phonemeIndex,
        wordFinal: phonemeIndex === phonemes.length - 1,
      });
    });
  });
  return result;
}

export function phonemesToIpa(phonemes) {
  return phonemes
    .map((entry) => (typeof entry === 'string' ? IPA_OF[entry] || entry : entry.ipa))
    .join('');
}

export function syllabify(phonemes) {
  const symbols = phonemes.map((entry) => (typeof entry === 'string' ? entry : entry.symbol));
  const vowelIndices = [];
  symbols.forEach((symbol, index) => {
    if (isVowel(symbol)) {
      vowelIndices.push(index);
    }
  });
  if (vowelIndices.length === 0) {
    return symbols.length ? [{ onset: symbols.slice(), nucleus: null, coda: [] }] : [];
  }
  const syllables = [];
  let cursor = 0;
  vowelIndices.forEach((vowelIndex, vi) => {
    const nextVowel = vowelIndices[vi + 1];
    let syllableEnd;
    if (nextVowel === undefined) {
      syllableEnd = symbols.length;
    } else {
      const consonantsBetween = nextVowel - vowelIndex - 1;
      const codaCount = consonantsBetween >= 2 ? 1 : 0;
      syllableEnd = vowelIndex + 1 + codaCount;
    }
    const chunk = symbols.slice(cursor, syllableEnd);
    const nucleusPos = chunk.findIndex((symbol) => isVowel(symbol));
    syllables.push({
      onset: chunk.slice(0, nucleusPos),
      nucleus: chunk[nucleusPos],
      coda: chunk.slice(nucleusPos + 1),
      symbols: chunk,
    });
    cursor = syllableEnd;
  });
  return syllables;
}

export function phonemeDurationMs(symbol, options = {}) {
  const tempoScale = options.tempoScale ?? 1;
  const singing = options.singing ?? true;
  const info = phonemeInfo(symbol);
  if (!info) {
    return 60 * tempoScale;
  }
  if (info.kind === 'vowel') {
    const base = info.glideTo ? 220 : 170;
    return (singing ? base : 95) * tempoScale;
  }
  const base = info.durationMs || 80;
  return base * (singing ? 0.82 : 1) * tempoScale;
}

export function allocatePhonemeDurations(symbols, totalSec, options = {}) {
  if (symbols.length === 0) {
    return [];
  }
  const minConsonantSec = options.minConsonantSec ?? 0.028;
  const weights = symbols.map((symbol) => phonemeDurationMs(symbol, options));
  const vowelIndices = symbols.map((s, i) => (isVowel(s) ? i : -1)).filter((i) => i >= 0);
  const consonantTotal = symbols.reduce((sum, symbol, i) => {
    return isVowel(symbol) ? sum : sum + clamp(weights[i] / 1000, minConsonantSec, totalSec * 0.22);
  }, 0);
  const cappedConsonants = Math.min(consonantTotal, totalSec * 0.65);
  const vowelBudget = Math.max(totalSec - cappedConsonants, totalSec * 0.3);
  const durations = new Array(symbols.length).fill(0);
  const consonantScale = consonantTotal > 0 ? cappedConsonants / consonantTotal : 1;
  symbols.forEach((symbol, i) => {
    if (!isVowel(symbol)) {
      durations[i] = clamp(weights[i] / 1000, minConsonantSec, totalSec * 0.22) * consonantScale;
    }
  });
  if (vowelIndices.length > 0) {
    const vowelWeightSum = vowelIndices.reduce((sum, i) => sum + weights[i], 0);
    vowelIndices.forEach((i) => {
      durations[i] = (vowelBudget * weights[i]) / vowelWeightSum;
    });
  } else {
    const each = totalSec / symbols.length;
    durations.fill(each);
  }
  const actual = durations.reduce((a, b) => a + b, 0);
  const correction = totalSec / Math.max(actual, 1e-9);
  return durations.map((duration) => duration * correction);
}

export function vowelForPitch(symbol, f0) {
  const info = VOWELS[symbol];
  if (!info) {
    return symbol;
  }
  if (f0 > 620 && (symbol === 'i' || symbol === 'ih')) {
    return 'e';
  }
  if (f0 > 950 && symbol === 'e') {
    return 'ae';
  }
  if (f0 > 560 && (symbol === 'u' || symbol === 'uw')) {
    return 'o';
  }
  return symbol;
}

export function describePhoneme(symbol) {
  const info = phonemeInfo(symbol);
  if (!info) {
    return `${symbol}: unknown`;
  }
  if (info.kind === 'vowel') {
    return `${symbol} /${info.ipa}/ F1=${info.f[0]} F2=${info.f[1]} F3=${info.f[2]} F4=${info.f[3]}`;
  }
  return `${symbol} /${IPA_OF[symbol] || symbol}/ ${info.voiced ? 'voiced' : 'voiceless'} ${info.type} (${info.place})`;
}
