// Phoneme inventory for Polish and English formant synthesis.
// Formant values are adult-speaker starting targets in Hz (F1..F5);
// bandwidths are the corresponding resonator bandwidths in Hz.
// Values follow the classic Peterson/Barney and Klatt ranges, adapted
// for Polish vowels (a, epsilon, i, o-open, u, barred-i, nasal vowels).

function ph(symbol, kind, manner, place, voiced, f, bw, dur, amp, extra = {}) {
  return Object.freeze({
    symbol,
    kind,
    manner,
    place,
    voiced,
    f: Object.freeze([...f]),
    bw: Object.freeze([...bw]),
    durationMs: dur,
    amplitude: amp,
    nasal: extra.nasal ?? 0,
    frication: extra.frication ?? 0,
    aspiration: extra.aspiration ?? 0,
    burst: extra.burst ?? 0,
    fEnd: extra.fEnd ? Object.freeze([...extra.fEnd]) : null,
    bwEnd: extra.bwEnd ? Object.freeze([...extra.bwEnd]) : null,
    sonorant: extra.sonorant ?? (kind === 'vowel'),
    syllabic: extra.syllabic ?? (kind === 'vowel'),
    rounded: extra.rounded ?? false,
    height: extra.height ?? null,
    backness: extra.backness ?? null,
  });
}

export const PHONEMES = Object.freeze({
  // ---- Polish / shared monophthong vowels ----
  a: ph('a', 'vowel', 'vowel', 'central', true,
    [730, 1090, 2440, 3400, 4500], [80, 90, 120, 200, 250], 95, 1.0,
    { height: 'low', backness: 'central' }),
  'ɛ': ph('ɛ', 'vowel', 'vowel', 'front', true,
    [530, 1840, 2480, 3400, 4500], [70, 90, 120, 200, 250], 90, 0.95,
    { height: 'mid-low', backness: 'front' }),
  e: ph('e', 'vowel', 'vowel', 'front', true,
    [440, 1900, 2600, 3400, 4500], [60, 90, 120, 200, 250], 85, 0.92,
    { height: 'mid', backness: 'front' }),
  i: ph('i', 'vowel', 'vowel', 'front', true,
    [270, 2290, 3010, 3400, 4500], [50, 80, 120, 200, 250], 85, 0.85,
    { height: 'high', backness: 'front' }),
  'ɪ': ph('ɪ', 'vowel', 'vowel', 'front', true,
    [390, 1990, 2550, 3400, 4500], [60, 90, 120, 200, 250], 75, 0.88,
    { height: 'high-mid', backness: 'front' }),
  'ɨ': ph('ɨ', 'vowel', 'vowel', 'central', true,
    [380, 1450, 2400, 3400, 4500], [60, 100, 130, 200, 250], 80, 0.88,
    { height: 'high', backness: 'central' }),
  'ə': ph('ə', 'vowel', 'vowel', 'central', true,
    [500, 1400, 2500, 3400, 4500], [80, 110, 140, 200, 250], 60, 0.7,
    { height: 'mid', backness: 'central' }),
  'ʌ': ph('ʌ', 'vowel', 'vowel', 'central', true,
    [640, 1190, 2390, 3400, 4500], [80, 100, 130, 200, 250], 80, 0.95,
    { height: 'mid-low', backness: 'central' }),
  'æ': ph('æ', 'vowel', 'vowel', 'front', true,
    [660, 1720, 2410, 3400, 4500], [80, 90, 120, 200, 250], 100, 1.0,
    { height: 'low', backness: 'front' }),
  'ɑ': ph('ɑ', 'vowel', 'vowel', 'back', true,
    [730, 940, 2440, 3400, 4500], [80, 90, 120, 200, 250], 105, 1.0,
    { height: 'low', backness: 'back' }),
  'ɔ': ph('ɔ', 'vowel', 'vowel', 'back', true,
    [570, 840, 2410, 3400, 4500], [70, 90, 120, 200, 250], 95, 0.98,
    { height: 'mid-low', backness: 'back', rounded: true }),
  o: ph('o', 'vowel', 'vowel', 'back', true,
    [450, 800, 2400, 3400, 4500], [60, 90, 120, 200, 250], 90, 0.95,
    { height: 'mid', backness: 'back', rounded: true }),
  'ʊ': ph('ʊ', 'vowel', 'vowel', 'back', true,
    [440, 1020, 2240, 3400, 4500], [60, 90, 120, 200, 250], 75, 0.88,
    { height: 'high-mid', backness: 'back', rounded: true }),
  u: ph('u', 'vowel', 'vowel', 'back', true,
    [300, 870, 2240, 3400, 4500], [50, 80, 120, 200, 250], 90, 0.9,
    { height: 'high', backness: 'back', rounded: true }),
  'ɔ̃': ph('ɔ̃', 'vowel', 'vowel', 'back', true,
    [550, 900, 2350, 3400, 4500], [110, 140, 180, 220, 260], 120, 0.95,
    { height: 'mid-low', backness: 'back', rounded: true, nasal: 0.85 }),
  'ɛ̃': ph('ɛ̃', 'vowel', 'vowel', 'front', true,
    [520, 1750, 2450, 3400, 4500], [110, 140, 180, 220, 260], 115, 0.92,
    { height: 'mid-low', backness: 'front', nasal: 0.85 }),
  'ɚ': ph('ɚ', 'vowel', 'vowel', 'central', true,
    [490, 1350, 1690, 3400, 4500], [80, 110, 150, 200, 250], 85, 0.85,
    { height: 'mid', backness: 'central' }),
  // ---- Diphthongs (f = onset target, fEnd = offset target) ----
  'aɪ': ph('aɪ', 'vowel', 'diphthong', 'central', true,
    [730, 1090, 2440, 3400, 4500], [80, 90, 120, 200, 250], 150, 1.0,
    { fEnd: [350, 2100, 2900, 3400, 4500], height: 'low', backness: 'central' }),
  'aʊ': ph('aʊ', 'vowel', 'diphthong', 'central', true,
    [730, 1090, 2440, 3400, 4500], [80, 90, 120, 200, 250], 150, 1.0,
    { fEnd: [350, 900, 2300, 3400, 4500], height: 'low', backness: 'central' }),
  'ɔɪ': ph('ɔɪ', 'vowel', 'diphthong', 'back', true,
    [570, 840, 2410, 3400, 4500], [70, 90, 120, 200, 250], 150, 0.98,
    { fEnd: [350, 2100, 2900, 3400, 4500], height: 'mid-low', backness: 'back', rounded: true }),
  'eɪ': ph('eɪ', 'vowel', 'diphthong', 'front', true,
    [440, 1900, 2600, 3400, 4500], [60, 90, 120, 200, 250], 130, 0.92,
    { fEnd: [350, 2100, 2900, 3400, 4500], height: 'mid', backness: 'front' }),
  'oʊ': ph('oʊ', 'vowel', 'diphthong', 'back', true,
    [450, 800, 2400, 3400, 4500], [60, 90, 120, 200, 250], 135, 0.95,
    { fEnd: [350, 900, 2300, 3400, 4500], height: 'mid', backness: 'back', rounded: true }),
  // ---- Plosives ----
  p: ph('p', 'consonant', 'plosive', 'bilabial', false,
    [400, 1100, 2400, 3400, 4500], [120, 160, 220, 260, 300], 75, 0.25,
    { burst: 0.7, aspiration: 0.35 }),
  b: ph('b', 'consonant', 'plosive', 'bilabial', true,
    [350, 1050, 2350, 3400, 4500], [110, 150, 210, 250, 290], 65, 0.4,
    { burst: 0.45 }),
  t: ph('t', 'consonant', 'plosive', 'alveolar', false,
    [400, 1700, 2600, 3500, 4500], [120, 170, 230, 270, 300], 75, 0.25,
    { burst: 0.8, aspiration: 0.4 }),
  d: ph('d', 'consonant', 'plosive', 'alveolar', true,
    [350, 1600, 2550, 3450, 4500], [110, 160, 220, 260, 290], 65, 0.4,
    { burst: 0.5 }),
  k: ph('k', 'consonant', 'plosive', 'velar', false,
    [400, 1900, 2600, 3400, 4500], [120, 170, 230, 270, 300], 85, 0.25,
    { burst: 0.75, aspiration: 0.45 }),
  g: ph('g', 'consonant', 'plosive', 'velar', true,
    [350, 1800, 2550, 3400, 4500], [110, 160, 220, 260, 290], 70, 0.4,
    { burst: 0.5 }),
  // ---- Affricates ----
  ts: ph('ts', 'consonant', 'affricate', 'alveolar', false,
    [400, 1600, 2700, 3600, 4600], [130, 180, 240, 280, 310], 115, 0.55,
    { frication: 0.85, burst: 0.4 }),
  dz: ph('dz', 'consonant', 'affricate', 'alveolar', true,
    [350, 1550, 2650, 3550, 4550], [120, 170, 230, 270, 300], 105, 0.6,
    { frication: 0.65, burst: 0.3 }),
  'tʃ': ph('tʃ', 'consonant', 'affricate', 'postalveolar', false,
    [400, 1750, 2600, 3400, 4400], [130, 180, 240, 280, 310], 125, 0.6,
    { frication: 0.9, burst: 0.35 }),
  'dʒ': ph('dʒ', 'consonant', 'affricate', 'postalveolar', true,
    [350, 1700, 2550, 3350, 4350], [120, 170, 230, 270, 300], 115, 0.65,
    { frication: 0.7, burst: 0.25 }),
  'tɕ': ph('tɕ', 'consonant', 'affricate', 'alveolopalatal', false,
    [380, 2100, 2900, 3600, 4600], [120, 160, 220, 270, 300], 120, 0.58,
    { frication: 0.9, burst: 0.3 }),
  'dʑ': ph('dʑ', 'consonant', 'affricate', 'alveolopalatal', true,
    [340, 2050, 2850, 3550, 4550], [110, 150, 210, 260, 290], 110, 0.62,
    { frication: 0.7, burst: 0.2 }),
  // ---- Fricatives ----
  f: ph('f', 'consonant', 'fricative', 'labiodental', false,
    [450, 1300, 2500, 3600, 4700], [180, 240, 320, 380, 420], 105, 0.45,
    { frication: 0.8 }),
  v: ph('v', 'consonant', 'fricative', 'labiodental', true,
    [400, 1250, 2450, 3550, 4650], [160, 220, 300, 360, 400], 90, 0.55,
    { frication: 0.6 }),
  s: ph('s', 'consonant', 'fricative', 'alveolar', false,
    [450, 1600, 2800, 3800, 4900], [180, 240, 320, 400, 440], 120, 0.65,
    { frication: 1.0 }),
  z: ph('z', 'consonant', 'fricative', 'alveolar', true,
    [400, 1550, 2750, 3750, 4850], [160, 220, 300, 380, 420], 105, 0.7,
    { frication: 0.8 }),
  'ʃ': ph('ʃ', 'consonant', 'fricative', 'postalveolar', false,
    [450, 1750, 2600, 3500, 4500], [170, 230, 310, 370, 410], 125, 0.68,
    { frication: 0.95 }),
  'ʒ': ph('ʒ', 'consonant', 'fricative', 'postalveolar', true,
    [400, 1700, 2550, 3450, 4450], [150, 210, 290, 350, 390], 110, 0.72,
    { frication: 0.78 }),
  'ɕ': ph('ɕ', 'consonant', 'fricative', 'alveolopalatal', false,
    [420, 2150, 2950, 3700, 4700], [160, 210, 290, 360, 400], 120, 0.62,
    { frication: 0.95 }),
  'ʑ': ph('ʑ', 'consonant', 'fricative', 'alveolopalatal', true,
    [380, 2100, 2900, 3650, 4650], [140, 190, 270, 340, 380], 105, 0.66,
    { frication: 0.78 }),
  x: ph('x', 'consonant', 'fricative', 'velar', false,
    [450, 1400, 2400, 3400, 4400], [170, 230, 310, 370, 410], 105, 0.5,
    { frication: 0.75 }),
  h: ph('h', 'consonant', 'fricative', 'glottal', false,
    [500, 1400, 2500, 3400, 4500], [200, 260, 340, 400, 440], 80, 0.4,
    { frication: 0.35, aspiration: 0.9 }),
  'θ': ph('θ', 'consonant', 'fricative', 'dental', false,
    [450, 1400, 2600, 3700, 4800], [180, 240, 320, 390, 430], 100, 0.42,
    { frication: 0.7 }),
  'ð': ph('ð', 'consonant', 'fricative', 'dental', true,
    [400, 1350, 2550, 3650, 4750], [160, 220, 300, 370, 410], 85, 0.52,
    { frication: 0.5 }),
  // ---- Nasals ----
  m: ph('m', 'consonant', 'nasal', 'bilabial', true,
    [280, 1000, 2300, 3300, 4400], [90, 160, 240, 300, 340], 85, 0.65,
    { nasal: 1, sonorant: true }),
  n: ph('n', 'consonant', 'nasal', 'alveolar', true,
    [280, 1450, 2450, 3400, 4500], [90, 160, 240, 300, 340], 80, 0.65,
    { nasal: 1, sonorant: true }),
  'ɲ': ph('ɲ', 'consonant', 'nasal', 'palatal', true,
    [300, 1950, 2700, 3500, 4550], [90, 150, 230, 290, 330], 90, 0.65,
    { nasal: 1, sonorant: true }),
  'ŋ': ph('ŋ', 'consonant', 'nasal', 'velar', true,
    [290, 1750, 2500, 3400, 4500], [90, 160, 240, 300, 340], 90, 0.62,
    { nasal: 1, sonorant: true }),
  // ---- Liquids and glides ----
  l: ph('l', 'consonant', 'liquid', 'alveolar', true,
    [350, 1250, 2600, 3500, 4500], [80, 130, 200, 270, 310], 75, 0.7,
    { sonorant: true }),
  'ɫ': ph('ɫ', 'consonant', 'liquid', 'velarized', true,
    [380, 900, 2400, 3400, 4500], [90, 140, 210, 270, 310], 85, 0.68,
    { sonorant: true }),
  r: ph('r', 'consonant', 'liquid', 'alveolar', true,
    [400, 1300, 1800, 3300, 4400], [90, 140, 190, 260, 300], 70, 0.72,
    { sonorant: true }),
  'ɹ': ph('ɹ', 'consonant', 'liquid', 'alveolar', true,
    [400, 1200, 1650, 3300, 4400], [90, 140, 180, 260, 300], 80, 0.72,
    { sonorant: true }),
  w: ph('w', 'consonant', 'glide', 'labiovelar', true,
    [320, 750, 2200, 3300, 4400], [70, 110, 180, 260, 300], 70, 0.75,
    { sonorant: true, rounded: true }),
  j: ph('j', 'consonant', 'glide', 'palatal', true,
    [300, 2200, 3000, 3500, 4500], [60, 100, 170, 260, 300], 65, 0.75,
    { sonorant: true }),
  // ---- Silence / pause ----
  pau: ph('pau', 'silence', 'silence', 'none', false,
    [500, 1400, 2500, 3400, 4500], [200, 260, 340, 400, 440], 150, 0,
    {}),
});

export const VOWEL_SYMBOLS = Object.freeze(
  Object.values(PHONEMES).filter((p) => p.kind === 'vowel').map((p) => p.symbol),
);
export const CONSONANT_SYMBOLS = Object.freeze(
  Object.values(PHONEMES).filter((p) => p.kind === 'consonant').map((p) => p.symbol),
);

// Voiceless/voiced obstruent pairs, used by final-devoicing rules.
export const VOICING_PAIRS = Object.freeze({
  p: 'b', b: 'p', t: 'd', d: 't', k: 'g', g: 'k',
  f: 'v', v: 'f', s: 'z', z: 's', 'ʃ': 'ʒ', 'ʒ': 'ʃ',
  'ɕ': 'ʑ', 'ʑ': 'ɕ', ts: 'dz', dz: 'ts',
  'tʃ': 'dʒ', 'dʒ': 'tʃ', 'tɕ': 'dʑ', 'dʑ': 'tɕ',
  'θ': 'ð', 'ð': 'θ', x: 'x', h: 'h',
});

export function getPhoneme(symbol) {
  const p = PHONEMES[symbol];
  if (!p) throw new RangeError(`unknown phoneme: ${JSON.stringify(symbol)}`);
  return p;
}

export function hasPhoneme(symbol) {
  return Object.prototype.hasOwnProperty.call(PHONEMES, symbol);
}

export function isVowel(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].kind === 'vowel';
}

export function isConsonant(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].kind === 'consonant';
}

export function isSilence(symbol) {
  return symbol === 'pau' || symbol === '_' || symbol === '';
}

export function isVoiced(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].voiced;
}

export function isFricative(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'fricative';
}

export function isPlosive(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'plosive';
}

export function isAffricate(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'affricate';
}

export function isNasal(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'nasal';
}

export function isLiquid(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'liquid';
}

export function isGlide(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'glide';
}

export function isSonorant(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].sonorant;
}

export function isObstruent(symbol) {
  if (!hasPhoneme(symbol)) return false;
  const m = PHONEMES[symbol].manner;
  return m === 'plosive' || m === 'fricative' || m === 'affricate';
}

export function isDiphthong(symbol) {
  return hasPhoneme(symbol) && PHONEMES[symbol].manner === 'diphthong';
}

export function devoice(symbol) {
  if (!isVoiced(symbol)) return symbol;
  const pair = VOICING_PAIRS[symbol];
  if (!pair || pair === symbol) return symbol;
  return PHONEMES[pair].voiced ? symbol : pair;
}

export function voice(symbol) {
  if (isVoiced(symbol)) return symbol;
  const pair = VOICING_PAIRS[symbol];
  if (!pair || pair === symbol) return symbol;
  return PHONEMES[pair].voiced ? pair : symbol;
}

export function listPhonemes(filter = {}) {
  return Object.values(PHONEMES).filter((p) => {
    if (filter.kind && p.kind !== filter.kind) return false;
    if (filter.manner && p.manner !== filter.manner) return false;
    if (filter.place && p.place !== filter.place) return false;
    if (filter.voiced !== undefined && p.voiced !== filter.voiced) return false;
    return true;
  });
}

// Formant targets scaled for vocal-tract length. scale > 1 means a
// shorter tract (child / higher voice): all formants move up.
export function formantTargets(symbol, scale = 1) {
  const p = getPhoneme(symbol);
  const s = Math.min(1.6, Math.max(0.6, scale));
  return {
    f: p.f.map((v) => v * s),
    bw: p.bw.map((v) => v * Math.sqrt(s)),
    fEnd: p.fEnd ? p.fEnd.map((v) => v * s) : null,
    bwEnd: p.bwEnd ? p.bwEnd.map((v) => v * Math.sqrt(s)) : null,
  };
}

// Nearest vowel by log-frequency distance in F1/F2 space (Bark-ish).
export function nearestVowel(f1, f2) {
  let best = null;
  let bestDist = Infinity;
  for (const sym of VOWEL_SYMBOLS) {
    const p = PHONEMES[sym];
    if (p.manner === 'diphthong') continue;
    const d1 = Math.log(f1 / p.f[0]);
    const d2 = Math.log(f2 / p.f[1]);
    const dist = d1 * d1 + d2 * d2;
    if (dist < bestDist) {
      bestDist = dist;
      best = sym;
    }
  }
  return { symbol: best, distance: Math.sqrt(bestDist) };
}

// Acoustic distance between two phonemes (formants + manner mismatch).
export function phonemeDistance(a, b) {
  const pa = getPhoneme(a);
  const pb = getPhoneme(b);
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.log(pa.f[i] / pb.f[i]);
    sum += d * d;
  }
  if (pa.manner !== pb.manner) sum += 0.35;
  if (pa.voiced !== pb.voiced) sum += 0.12;
  if (pa.kind !== pb.kind) sum += 0.6;
  return Math.sqrt(sum);
}

export function validateInventory() {
  const problems = [];
  for (const p of Object.values(PHONEMES)) {
    if (p.f.length !== 5) problems.push(`${p.symbol}: formant count`);
    if (p.bw.length !== 5) problems.push(`${p.symbol}: bandwidth count`);
    for (let i = 0; i < 5; i++) {
      if (!(p.f[i] > 80 && p.f[i] < 6000)) problems.push(`${p.symbol}: F${i + 1} range`);
      if (!(p.bw[i] >= 30 && p.bw[i] <= 600)) problems.push(`${p.symbol}: B${i + 1} range`);
      if (i > 0 && p.f[i] <= p.f[i - 1]) problems.push(`${p.symbol}: formants not increasing`);
    }
    if (!(p.durationMs >= 30 && p.durationMs <= 400)) {
      problems.push(`${p.symbol}: duration range`);
    }
    if (!(p.amplitude >= 0 && p.amplitude <= 1)) problems.push(`${p.symbol}: amplitude`);
    if (p.fEnd) {
      for (let i = 1; i < 5; i++) {
        if (p.fEnd[i] <= p.fEnd[i - 1]) problems.push(`${p.symbol}: fEnd not increasing`);
      }
    }
  }
  return { ok: problems.length === 0, problems, count: Object.keys(PHONEMES).length };
}
