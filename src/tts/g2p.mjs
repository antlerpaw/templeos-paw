// Text normalisation and language dispatch for grapheme-to-phoneme.
import {
  wordToPhonemesPl, stressSyllablePl, countSyllablesPl,
} from './g2p-pl.mjs';
import {
  wordToPhonemesEn, stressSyllableEn, countSyllablesEn,
} from './g2p-en.mjs';
import { expandNumbers } from './numbers.mjs';
import { hasPhoneme, isVowel } from './phonemes.mjs';

export const SUPPORTED_LANGS = Object.freeze(['pl', 'en']);

export function normalizeLang(lang) {
  const value = String(lang || 'pl').toLowerCase();
  if (value.startsWith('en')) return 'en';
  if (value.startsWith('pl')) return 'pl';
  return 'pl';
}

// Heuristic language detection from diacritics and stop-words.
export function detectLang(text) {
  const sample = String(text).toLowerCase();
  let plScore = 0;
  let enScore = 0;
  if (/[ąćęłńóśźż]/.test(sample)) plScore += 4;
  const words = sample.match(/[\p{L}']+/gu) || [];
  const plStops = new Set([
    'i', 'w', 'na', 'nie', 'to', 'się', 'jest', 'z', 'do', 'jak',
    'ale', 'po', 'za', 'co', 'tak', 'już', 'tylko', 'bardzo', 'może',
  ]);
  const enStops = new Set([
    'the', 'and', 'is', 'of', 'to', 'in', 'that', 'it', 'was', 'for',
    'on', 'are', 'with', 'as', 'his', 'they', 'be', 'at', 'one', 'have',
  ]);
  for (const word of words) {
    if (plStops.has(word)) plScore++;
    if (enStops.has(word)) enScore++;
    if (/(sz|cz|rz|dż|dź)/.test(word)) plScore++;
    if (/(th|wh|ough|tion)/.test(word)) enScore++;
  }
  return enScore > plScore ? 'en' : 'pl';
}

export function normalizeText(text, lang = 'pl') {
  let out = String(text ?? '');
  out = out.normalize('NFC');
  out = out.replace(/[„”«»]/g, '"');
  out = out.replace(/[‘’]/g, "'");
  out = out.replace(/[—–]/g, ' - ');
  out = out.replace(/…/g, '...');
  out = expandNumbers(out, normalizeLang(lang));
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

const LETTER_NAMES_PL = {
  a: 'a', b: 'be', c: 'ce', d: 'de', e: 'e', f: 'ef', g: 'gie',
  h: 'ha', i: 'i', j: 'jot', k: 'ka', l: 'el', m: 'em', n: 'en',
  o: 'o', p: 'pe', r: 'er', s: 'es', t: 'te', u: 'u', w: 'wu',
  y: 'igrek', z: 'zet',
};
const LETTER_NAMES_EN = {
  a: 'ay', b: 'bee', c: 'cee', d: 'dee', e: 'ee', f: 'ef', g: 'gee',
  h: 'aitch', i: 'eye', j: 'jay', k: 'kay', l: 'el', m: 'em', n: 'en',
  o: 'oh', p: 'pee', q: 'cue', r: 'ar', s: 'ess', t: 'tee', u: 'you',
  v: 'vee', w: 'double you', x: 'ex', y: 'why', z: 'zee',
};

export function spellOut(word, lang = 'pl') {
  const names = normalizeLang(lang) === 'en' ? LETTER_NAMES_EN : LETTER_NAMES_PL;
  return [...String(word).toLowerCase()]
    .map((ch) => names[ch] || ch)
    .join(' ');
}

export function wordToPhonemes(word, lang = 'pl') {
  const language = normalizeLang(lang);
  const clean = String(word).toLowerCase().replace(/[^\p{L}']/gu, '');
  if (!clean) return [];
  const phonemes = language === 'en'
    ? wordToPhonemesEn(clean)
    : wordToPhonemesPl(clean);
  return phonemes.filter((p) => hasPhoneme(p));
}

export function wordStress(word, phonemes, lang = 'pl') {
  return normalizeLang(lang) === 'en'
    ? stressSyllableEn(word, phonemes)
    : stressSyllablePl(word, phonemes);
}

export function countSyllables(phonemes, lang = 'pl') {
  return normalizeLang(lang) === 'en'
    ? countSyllablesEn(phonemes)
    : countSyllablesPl(phonemes);
}

// Split text into word / punctuation tokens, keeping sentence marks.
export function tokenizeText(text) {
  const tokens = [];
  const re = /([\p{L}][\p{L}'-]*|\.\.\.|[.!?;:,()\-—–"'])/gu;
  let match;
  while ((match = re.exec(String(text))) !== null) {
    const value = match[0];
    const isWord = /^[\p{L}]/u.test(value);
    tokens.push({ value, type: isWord ? 'word' : 'punct' });
  }
  return tokens;
}

export const PAUSE_MS = Object.freeze({
  ',': 180,
  ';': 260,
  ':': 260,
  '.': 420,
  '!': 420,
  '?': 460,
  '...': 550,
  '-': 160,
  '(': 120,
  ')': 120,
});

export function sentenceTypeOf(punct) {
  if (punct === '?') return 'question';
  if (punct === '!') return 'exclamation';
  return 'statement';
}

// Full text -> phoneme token stream with stress and pause markers.
// Token: {symbol, stress, word, wordIndex, syllableIndex, pauseMs?}
export function textToPhonemes(text, options = {}) {
  const lang = options.lang ? normalizeLang(options.lang) : detectLang(text);
  const normalized = normalizeText(text, lang);
  const tokens = tokenizeText(normalized);
  const out = [];
  let wordIndex = 0;
  let sentenceType = 'statement';
  for (const token of tokens) {
    if (token.type === 'punct') {
      const pause = PAUSE_MS[token.value];
      if (pause) {
        sentenceType = sentenceTypeOf(token.value);
        out.push({
          symbol: 'pau',
          stress: 0,
          word: '',
          wordIndex,
          syllableIndex: -1,
          pauseMs: pause,
          sentenceType,
          punct: token.value,
        });
      }
      continue;
    }
    const word = token.value.toLowerCase();
    // Hyphenated words are pronounced as their parts.
    const parts = word.split('-').filter(Boolean);
    for (const part of parts) {
      const phonemes = wordToPhonemes(part, lang);
      if (phonemes.length === 0) continue;
      const stressed = wordStress(part, phonemes, lang);
      let syllable = -1;
      phonemes.forEach((symbol, index) => {
        if (isVowel(symbol)) syllable++;
        const stress = isVowel(symbol)
          ? (syllable === stressed ? 1 : 0)
          : (syllable === stressed ? 1 : 0);
        out.push({
          symbol,
          stress,
          word: part,
          wordIndex,
          syllableIndex: Math.max(0, syllable),
          phonemeIndexInWord: index,
          isWordStart: index === 0,
          isWordEnd: index === phonemes.length - 1,
        });
      });
      wordIndex++;
    }
  }
  return { lang, normalized, tokens: out, sentenceType };
}

export function phonemesToString(tokens) {
  return tokens
    .map((t) => (t.symbol === 'pau' ? '|' : t.symbol))
    .join(' ');
}

// Parse a user-supplied phoneme string like "k ɔ t" or "kɔt" (IPA subset).
export function parsePhonemeString(input) {
  const known = [
    'tʃ', 'dʒ', 'tɕ', 'dʑ', 'ts', 'dz', 'aɪ', 'aʊ', 'ɔɪ', 'eɪ', 'oʊ',
    'ɔ̃', 'ɛ̃', 'pau',
  ];
  const text = String(input).trim();
  if (/\s/.test(text)) {
    return text.split(/\s+/).filter((p) => hasPhoneme(p));
  }
  const out = [];
  let i = 0;
  while (i < text.length) {
    const multi = known.find((k) => text.startsWith(k, i));
    if (multi) {
      out.push(multi);
      i += multi.length;
    } else if (hasPhoneme(text[i])) {
      out.push(text[i]);
      i++;
    } else {
      i++;
    }
  }
  return out;
}
