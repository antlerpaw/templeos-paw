import { CONSONANTS, DIPHTHONGS, VOWELS, isConsonant, isDiphthong, isVowel } from './vowels.mjs';
const PL_DIGRAPHS = [
  ['dż', 'dż'],
  ['dź', 'dź'],
  ['sz', 'sz'],
  ['cz', 'cz'],
  ['rz', 'ż'],
  ['ch', 'ch'],
  ['dz', 'dz'],
  ['au', 'au'],
  ['eu', 'eu'],
];
const PL_SINGLE = {
  a: 'a', ą: 'ą', b: 'b', c: 'c', ć: 'ć', d: 'd', e: 'e', ę: 'ę', f: 'f', g: 'g',
  h: 'h', i: 'i', j: 'j', k: 'k', l: 'l', ł: 'ł', m: 'm', n: 'n', ń: 'ń', o: 'o',
  ó: 'ó', p: 'p', r: 'r', s: 's', ś: 'ś', t: 't', u: 'u', w: 'v', y: 'y', z: 'z',
  ź: 'ź', ż: 'ż', v: 'v', x: 'ks', q: 'k',
};
const EN_DIGRAPHS = [
  ['sh', 'sh'], ['ch', 'cz'], ['th', 'th'], ['ph', 'f'], ['wh', 'w'], ['ng', 'ng'],
  ['ck', 'k'], ['qu', 'kw'], ['ee', 'ee'], ['ea', 'ee'], ['oo', 'oo'], ['ou', 'ow'],
  ['ow', 'ow'], ['ai', 'ay'], ['ay', 'ay'], ['ey', 'ey'], ['oi', 'oy'], ['oy', 'oy'],
  ['au', 'aw'], ['aw', 'aw'], ['er', 'er'], ['ir', 'er'], ['ur', 'er'], ['ar', 'ah'],
  ['or', 'aw'], ['ie', 'ee'], ['ei', 'ey'], ['oa', 'oh'], ['ue', 'oo'], ['ui', 'oo'],
];
const EN_SINGLE = {
  a: 'ae', b: 'b', c: 'k', d: 'd', e: 'eh', f: 'f', g: 'g', h: 'h', i: 'ih',
  j: 'dż', k: 'k', l: 'l', m: 'm', n: 'n', o: 'oh', p: 'p', r: 'r', s: 's',
  t: 't', u: 'uh', v: 'v', w: 'w', y: 'j', z: 'z',
};
function phonemeObject(id) {
  if (isVowel(id)) return { id, kind: 'vowel', vowel: id };
  if (isDiphthong(id)) return { id, kind: 'diphthong', vowel: id };
  if (isConsonant(id)) return { id, kind: 'consonant', consonant: CONSONANTS[id] };
  return { id, kind: 'unknown' };
}
export function normalizeText(text) {
  return String(text).toLowerCase().replace(/[.,!?;:"()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
}
export function splitWords(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}
function matchDigraph(word, index, table) {
  for (const [grapheme, phoneme] of table) {
    if (word.startsWith(grapheme, index)) return { grapheme, phoneme };
  }
  return null;
}
export function polishWordToPhonemes(word) {
  const ids = [];
  let i = 0;
  const clean = word.toLowerCase();
  while (i < clean.length) {
    const digraph = matchDigraph(clean, i, PL_DIGRAPHS);
    if (digraph && digraph.grapheme !== 'eu') {
      if (digraph.phoneme === 'au') ids.push('au');
      else ids.push(digraph.phoneme);
      i += digraph.grapheme.length;
      continue;
    }
    const ch = clean[i];
    const next = clean[i + 1] || '';
    if (ch === 'i' && 'aeiouyąęó'.includes(next)) {
      ids.push('j');
      i += 1;
      continue;
    }
    if (ch === 'n' && (next === 'k' || next === 'g')) {
      ids.push('ng');
      i += 1;
      continue;
    }
    const mapped = PL_SINGLE[ch];
    if (mapped === 'ks') {
      ids.push('k');
      ids.push('s');
    } else if (mapped) {
      ids.push(mapped);
    }
    i += 1;
  }
  return ids.map(phonemeObject);
}
export function englishWordToPhonemes(word) {
  const ids = [];
  let i = 0;
  let clean = word.toLowerCase().replace(/'s$/, 's').replace(/'/g, '');
  const silentE = clean.length > 2 && clean.endsWith('e') && !'aeiou'.includes(clean[clean.length - 2]);
  if (silentE && !clean.endsWith('le')) clean = clean.slice(0, -1);
  while (i < clean.length) {
    if (clean.startsWith('igh', i)) { ids.push('ay'); i += 3; continue; }
    if (clean.startsWith('eigh', i)) { ids.push('ey'); i += 4; continue; }
    if (clean.startsWith('gh', i)) { i += 2; continue; }
    const digraph = matchDigraph(clean, i, EN_DIGRAPHS);
    if (digraph) {
      if (digraph.phoneme === 'kw') {
        ids.push('k');
        ids.push('w');
      } else {
        ids.push(digraph.phoneme);
      }
      i += digraph.grapheme.length;
      continue;
    }
    const ch = clean[i];
    const next = clean[i + 1] || '';
    if (ch === 'c' && 'eiy'.includes(next)) ids.push('s');
    else if (ch === 'g' && 'eiy'.includes(next)) ids.push('dż');
    else if (ch === 'y' && i === clean.length - 1) ids.push('ee');
    else if (ch === 'x') {
      ids.push('k');
      ids.push('s');
    } else if (EN_SINGLE[ch]) ids.push(EN_SINGLE[ch]);
    i += 1;
  }
  return ids.map(phonemeObject);
}
export function wordToPhonemes(word, lang = 'pl') {
  if (lang === 'en') return englishWordToPhonemes(word);
  if (lang === 'pl') return polishWordToPhonemes(word);
  throw new Error('unsupported language: ' + lang);
}
export function textToPhonemes(text, options = {}) {
  const lang = options.lang ?? 'pl';
  const words = splitWords(text);
  const result = [];
  words.forEach((word, wordIndex) => {
    const phonemes = wordToPhonemes(word, lang);
    for (const phoneme of phonemes) result.push({ ...phoneme, word, wordIndex });
    if (wordIndex < words.length - 1) result.push({ id: ' ', kind: 'space', word, wordIndex });
  });
  return result;
}
export function phonemeIds(phonemes) {
  return phonemes.map((p) => p.id);
}
export function syllabifyPhonemes(phonemes) {
  const items = phonemes.filter((p) => p.kind !== 'space');
  const syllables = [];
  let current = [];
  let seenNucleus = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const isNucleus = item.kind === 'vowel' || item.kind === 'diphthong';
    if (isNucleus && seenNucleus) {
      const onset = [];
      while (current.length && current[current.length - 1].kind === 'consonant' && onset.length < 2) {
        onset.unshift(current.pop());
        if (current.some((p) => p.kind === 'vowel' || p.kind === 'diphthong')) break;
      }
      if (current.length) syllables.push(current);
      current = onset;
      seenNucleus = false;
    }
    current.push(item);
    if (isNucleus) seenNucleus = true;
  }
  if (current.length) syllables.push(current);
  return syllables.map((parts) => ({
    phonemes: parts,
    onset: parts.filter((p, idx) => p.kind === 'consonant' && idx < parts.findIndex((q) => q.kind !== 'consonant')),
    nucleus: parts.find((p) => p.kind === 'vowel' || p.kind === 'diphthong') || null,
    coda: parts.slice(parts.findIndex((p) => p.kind === 'vowel' || p.kind === 'diphthong') + 1).filter((p) => p.kind === 'consonant'),
    text: parts.map((p) => p.id).join(''),
  }));
}
export function syllabifyWord(word, lang = 'pl') {
  return syllabifyPhonemes(wordToPhonemes(word, lang));
}
export function syllabifyText(text, lang = 'pl') {
  const result = [];
  for (const word of splitWords(text)) {
    for (const syllable of syllabifyWord(word, lang)) result.push({ ...syllable, word });
  }
  return result;
}
export function countSyllables(text, lang = 'pl') {
  return syllabifyText(text, lang).length;
}
export function mainVowelOfSyllable(syllable) {
  if (!syllable) return 'a';
  if (typeof syllable === 'string') {
    const phonemes = wordToPhonemes(syllable, 'pl');
    const nucleus = phonemes.find((p) => p.kind === 'vowel' || p.kind === 'diphthong');
    return nucleus ? nucleus.id : 'a';
  }
  if (syllable.nucleus) return syllable.nucleus.id;
  if (Array.isArray(syllable.phonemes)) {
    const nucleus = syllable.phonemes.find((p) => p.kind === 'vowel' || p.kind === 'diphthong');
    if (nucleus) return nucleus.id;
  }
  return 'a';
}
export function phonemesForSyllableText(text, lang = 'pl') {
  const clean = normalizeText(text).replace(/-/g, '');
  if (!clean) return [phonemeObject('a')];
  if (isVowel(clean) || isDiphthong(clean)) return [phonemeObject(clean)];
  const phonemes = wordToPhonemes(clean, lang);
  return phonemes.length ? phonemes : [phonemeObject('a')];
}
export function segmentDurations(phonemes, totalDuration, options = {}) {
  const legato = options.legato ?? false;
  const weights = phonemes.map((phoneme) => {
    if (phoneme.kind === 'vowel' || phoneme.kind === 'diphthong') return legato ? 3.4 : 2.8;
    if (phoneme.kind === 'consonant') {
      const info = CONSONANTS[phoneme.id];
      const base = info ? info.durationMs / 55 : 1;
      return legato ? base * 0.62 : base;
    }
    return 0.4;
  });
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  let cursor = 0;
  return phonemes.map((phoneme, index) => {
    const duration = (weights[index] / totalWeight) * totalDuration;
    const segment = { phoneme, start: cursor, duration, end: cursor + duration };
    cursor += duration;
    return segment;
  });
}
export function assignSyllablesToNotes(syllables, noteCount, options = {}) {
  const melisma = options.melisma ?? 'extend-last';
  const assigned = [];
  for (let i = 0; i < noteCount; i++) {
    if (i < syllables.length) assigned.push(syllables[i]);
    else if (melisma === 'extend-last' && syllables.length) assigned.push(syllables[syllables.length - 1]);
    else assigned.push(null);
  }
  return assigned;
}
export function lyricLineToSyllables(line, lang = 'pl') {
  const explicit = String(line).split(/[\s-]+/).filter(Boolean);
  const looksExplicit = String(line).includes('-');
  if (looksExplicit) {
    return explicit.map((part) => {
      const phonemes = phonemesForSyllableText(part, lang);
      return { text: part, phonemes, nucleus: phonemes.find((p) => p.kind !== 'consonant') || null, onset: [], coda: [] };
    });
  }
  return syllabifyText(line, lang);
}
export function vowelSequence(text, lang = 'pl') {
  return textToPhonemes(text, { lang })
    .filter((p) => p.kind === 'vowel' || p.kind === 'diphthong')
    .map((p) => p.id);
}
export function consonantClusters(text, lang = 'pl') {
  const phonemes = textToPhonemes(text, { lang });
  const clusters = [];
  let current = [];
  for (const phoneme of phonemes) {
    if (phoneme.kind === 'consonant') current.push(phoneme.id);
    else if (current.length) {
      clusters.push(current);
      current = [];
    }
  }
  if (current.length) clusters.push(current);
  return clusters;
}
export function singabilityScore(text, lang = 'pl') {
  const phonemes = textToPhonemes(text, { lang }).filter((p) => p.kind !== 'space');
  if (!phonemes.length) return 0;
  const vowels = phonemes.filter((p) => p.kind === 'vowel' || p.kind === 'diphthong');
  const openVowels = vowels.filter((p) => {
    const info = VOWELS[p.id] || VOWELS[DIPHTHONGS[p.id]?.from];
    return info && info.height < 0.55;
  });
  const clusters = consonantClusters(text, lang);
  const maxCluster = clusters.reduce((max, c) => Math.max(max, c.length), 0);
  const vowelRatio = vowels.length / phonemes.length;
  const openRatio = vowels.length ? openVowels.length / vowels.length : 0;
  let score = vowelRatio * 55 + openRatio * 35 + 10;
  score -= Math.max(0, maxCluster - 2) * 7;
  return Math.max(0, Math.min(100, Math.round(score)));
}
export function describePhoneme(phoneme) {
  if (phoneme.kind === 'vowel') return phoneme.id + ' /' + VOWELS[phoneme.id].ipa + '/ vowel';
  if (phoneme.kind === 'diphthong') return phoneme.id + ' diphthong ' + DIPHTHONGS[phoneme.id].from + '->' + DIPHTHONGS[phoneme.id].to;
  if (phoneme.kind === 'consonant') {
    const info = CONSONANTS[phoneme.id];
    return phoneme.id + ' /' + info.ipa + '/ ' + info.type + (info.voiced ? ' voiced' : ' voiceless');
  }
  return phoneme.id + ' ' + phoneme.kind;
}
