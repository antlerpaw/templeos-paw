export const ENGLISH_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'while', 'with', 'of', 'at', 'by',
  'for', 'in', 'into', 'on', 'to', 'from', 'up', 'down', 'out', 'over', 'under',
  'again', 'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why',
  'how', 'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some',
  'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',
  'can', 'will', 'just', 'should', 'now', 'i', 'me', 'my', 'we', 'our', 'you',
  'your', 'he', 'him', 'his', 'she', 'her', 'it', 'its', 'they', 'them', 'their',
  'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those', 'am', 'is',
  'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having',
  'do', 'does', 'did', 'doing', 'would', 'shall', 'may', 'might', 'must', 'as',
  'about', 'between', 'through', 'during', 'before', 'after', 'above', 'below',
  'because', 'until', 'per', 'via',
]);
export const POLISH_STOPWORDS = new Set([
  'i', 'w', 'z', 'na', 'do', 'nie', 'to', 'sie', 'ze', 'a', 'jak', 'ale', 'po',
  'o', 'od', 'za', 'dla', 'przez', 'przy', 'nad', 'pod', 'przed', 'bez', 'tylko',
  'juz', 'tez', 'bardzo', 'jest', 'sa', 'byl', 'byla', 'bylo', 'byc', 'ma', 'maja',
  'ten', 'ta', 'te', 'tego', 'tej', 'tych', 'ktory', 'ktora', 'ktore', 'co', 'kiedy',
  'gdzie', 'dlaczego', 'jakie', 'jaki', 'jaka', 'oraz', 'lub', 'albo', 'czy', 'ani',
  'wiec', 'jesli', 'gdy', 'aby', 'bo', 'lecz', 'jednak', 'natomiast', 'rowniez',
]);
export const ALL_STOPWORDS = new Set([...ENGLISH_STOPWORDS, ...POLISH_STOPWORDS]);
const DIACRITIC_MAP = new Map([
  ['ą', 'a'], ['ć', 'c'], ['ę', 'e'], ['ł', 'l'], ['ń', 'n'], ['ó', 'o'],
  ['ś', 's'], ['ź', 'z'], ['ż', 'z'], ['ß', 'ss'], ['æ', 'ae'], ['œ', 'oe'],
  ['ø', 'o'], ['å', 'a'], ['ð', 'd'], ['þ', 'th'],
]);
export function foldDiacritics(text) {
  let out = '';
  for (const ch of String(text).toLowerCase()) {
    out += DIACRITIC_MAP.get(ch) ?? ch;
  }
  return out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
export function normalizeTerm(raw) {
  return foldDiacritics(String(raw)).replace(/[^a-z0-9]+/g, '');
}
function isVowel(ch) {
  return 'aeiouy'.includes(ch);
}
function measure(word) {
  let m = 0;
  let prevVowel = false;
  for (let i = 0; i < word.length; i++) {
    const vowel = isVowel(word[i]) && !(word[i] === 'y' && i === 0);
    if (prevVowel && !vowel) m++;
    prevVowel = vowel;
  }
  return m;
}
function containsVowel(word) {
  for (let i = 0; i < word.length; i++) {
    if (isVowel(word[i]) && !(word[i] === 'y' && i === 0)) return true;
  }
  return false;
}
function endsDoubleConsonant(word) {
  if (word.length < 2) return false;
  const a = word[word.length - 1];
  const b = word[word.length - 2];
  return a === b && !isVowel(a);
}
function endsCvc(word) {
  if (word.length < 3) return false;
  const a = word[word.length - 3];
  const b = word[word.length - 2];
  const c = word[word.length - 1];
  return !isVowel(a) && isVowel(b) && !isVowel(c) && !'wxy'.includes(c);
}
const STEP2_RULES = [
  ['ational', 'ate'], ['tional', 'tion'], ['enci', 'ence'], ['anci', 'ance'],
  ['izer', 'ize'], ['bli', 'ble'], ['alli', 'al'], ['entli', 'ent'],
  ['eli', 'e'], ['ousli', 'ous'], ['ization', 'ize'], ['ation', 'ate'],
  ['ator', 'ate'], ['alism', 'al'], ['iveness', 'ive'], ['fulness', 'ful'],
  ['ousness', 'ous'], ['aliti', 'al'], ['iviti', 'ive'], ['biliti', 'ble'],
  ['logi', 'log'],
];
const STEP3_RULES = [
  ['icate', 'ic'], ['ative', ''], ['alize', 'al'], ['iciti', 'ic'],
  ['ical', 'ic'], ['ful', ''], ['ness', ''],
];
const STEP4_SUFFIXES = [
  'al', 'ance', 'ence', 'er', 'ic', 'able', 'ible', 'ant', 'ement', 'ment',
  'ent', 'ion', 'ism', 'ate', 'iti', 'ous', 'ive', 'ize',
];
function applyRules(word, rules, minMeasure) {
  let best = null;
  for (const [suffix, replacement] of rules) {
    if (word.endsWith(suffix) && (!best || suffix.length > best[0].length)) {
      best = [suffix, replacement];
    }
  }
  if (!best) return word;
  const stemPart = word.slice(0, word.length - best[0].length);
  if (measure(stemPart) > minMeasure) return stemPart + best[1];
  return word;
}
export function stemEnglish(input) {
  let word = normalizeTerm(input);
  if (word.length <= 2) return word;
  if (word.endsWith('sses')) word = word.slice(0, -2);
  else if (word.endsWith('ies') || word.endsWith('ied')) word = word.slice(0, -2);
  else if (word.endsWith('us') || word.endsWith('ss')) word = word;
  else if (word.endsWith('s')) word = word.slice(0, -1);
  let trimmed = false;
  if (word.endsWith('eedly')) {
    const stemPart = word.slice(0, -5);
    if (measure(stemPart) > 0) word = stemPart + 'ee';
  } else if (word.endsWith('eed')) {
    const stemPart = word.slice(0, -3);
    if (measure(stemPart) > 0) word = stemPart + 'ee';
  } else {
    for (const suffix of ['ingly', 'edly', 'ing', 'ed']) {
      if (word.endsWith(suffix)) {
        const stemPart = word.slice(0, word.length - suffix.length);
        if (containsVowel(stemPart)) {
          word = stemPart;
          trimmed = true;
        }
        break;
      }
    }
    if (trimmed) {
      if (/(at|bl|iz)$/.test(word)) word += 'e';
      else if (endsDoubleConsonant(word) && !/[lsz]$/.test(word)) word = word.slice(0, -1);
      else if (measure(word) === 1 && endsCvc(word)) word += 'e';
    }
  }
  if (word.endsWith('y') && word.length > 2 && !isVowel(word[word.length - 2])) {
    word = word.slice(0, -1) + 'i';
  }
  word = applyRules(word, STEP2_RULES, 0);
  word = applyRules(word, STEP3_RULES, 0);
  let best4 = null;
  for (const suffix of STEP4_SUFFIXES) {
    if (word.endsWith(suffix) && (!best4 || suffix.length > best4.length)) best4 = suffix;
  }
  if (best4) {
    const stemPart = word.slice(0, word.length - best4.length);
    const ionOk = best4 !== 'ion' || /[st]$/.test(stemPart);
    if (measure(stemPart) > 1 && ionOk) word = stemPart;
  }
  if (word.endsWith('e')) {
    const stemPart = word.slice(0, -1);
    const m = measure(stemPart);
    if (m > 1 || (m === 1 && !endsCvc(stemPart))) word = stemPart;
  }
  if (measure(word) > 1 && endsDoubleConsonant(word) && word.endsWith('l')) {
    word = word.slice(0, -1);
  }
  return word;
}
const POLISH_SUFFIXES = [
  'owskiego', 'owskiej', 'owskich', 'owskim', 'owskiego', 'owskimi',
  'iczego', 'icznej', 'icznych', 'icznym', 'icznego', 'icznymi',
  'owania', 'owanie', 'owaniu', 'owaniem', 'owac', 'ujac', 'ujaca', 'ujacy',
  'eniem', 'enia', 'eniu', 'enie', 'ania', 'anie', 'aniu', 'aniem',
  'osci', 'oscia', 'osc', 'stwa', 'stwo', 'stwem', 'owie', 'owych', 'owym',
  'ami', 'ach', 'ego', 'emu', 'ych', 'ym', 'ej', 'ow', 'om', 'ie', 'ia',
  'iu', 'y', 'i', 'a', 'e', 'u', 'o',
];
export function stemPolish(input) {
  let word = normalizeTerm(input);
  if (word.length <= 4) return word;
  for (const suffix of POLISH_SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      word = word.slice(0, word.length - suffix.length);
      break;
    }
  }
  if (word.endsWith('rz')) word = word.slice(0, -2) + 'r';
  if (word.endsWith('dz')) word = word.slice(0, -2) + 'd';
  return word;
}
export function stem(term, language = 'en') {
  if (language === 'pl') return stemPolish(term);
  if (language === 'none') return normalizeTerm(term);
  return stemEnglish(term);
}
export class Tokenizer {
  constructor(options = {}) {
    this.language = options.language ?? 'en';
    this.stopwords = options.stopwords === false
      ? new Set()
      : options.stopwords instanceof Set
        ? options.stopwords
        : Array.isArray(options.stopwords)
          ? new Set(options.stopwords.map(normalizeTerm))
          : this.language === 'pl' ? POLISH_STOPWORDS : ALL_STOPWORDS;
    this.removeStopwords = options.removeStopwords ?? true;
    this.stemming = options.stemming ?? true;
    this.minLength = options.minLength ?? 1;
    this.keepNumbers = options.keepNumbers ?? true;
  }
  processTerm(raw) {
    const normalized = normalizeTerm(raw);
    if (!normalized || normalized.length < this.minLength) return null;
    if (!this.keepNumbers && /^[0-9]+$/.test(normalized)) return null;
    if (this.removeStopwords && this.stopwords.has(normalized)) return null;
    const stemmed = this.stemming ? stem(normalized, this.language) : normalized;
    return stemmed || null;
  }
  tokenize(text, options = {}) {
    const tokens = [];
    if (text === null || text === undefined) return tokens;
    const str = Array.isArray(text) ? text.join(' ') : String(text);
    const pattern = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
    let match;
    let position = 0;
    while ((match = pattern.exec(str)) !== null) {
      const raw = match[0];
      const normalized = normalizeTerm(raw);
      const processed = this.processTerm(raw);
      const token = {
        term: processed ?? normalized,
        raw,
        normalized,
        stem: processed ?? normalized,
        position,
        start: match.index,
        end: match.index + raw.length,
        isStopword: this.stopwords.has(normalized),
      };
      position++;
      if (processed === null && !options.keepStopwords) continue;
      if (processed === null) token.term = normalized;
      tokens.push(token);
    }
    return tokens;
  }
  terms(text, options = {}) {
    return this.tokenize(text, options).map((t) => t.term);
  }
  analyzeField(value) {
    if (Array.isArray(value)) {
      const all = [];
      let offset = 0;
      for (const item of value) {
        const toks = this.tokenize(item);
        for (const tok of toks) {
          all.push({ ...tok, position: tok.position + offset });
        }
        offset += toks.length + 1;
      }
      return all;
    }
    return this.tokenize(value ?? '');
  }
}
export const defaultTokenizer = new Tokenizer();
export function tokenize(text, options) {
  return new Tokenizer(options).tokenize(text);
}
export function ngrams(term, n = 3) {
  const padded = `^${normalizeTerm(term)}$`;
  const grams = [];
  if (padded.length <= n) return [padded];
  for (let i = 0; i + n <= padded.length; i++) grams.push(padded.slice(i, i + n));
  return grams;
}
export function charNgrams(text, n = 3) {
  const clean = foldDiacritics(text).replace(/\s+/g, ' ').trim();
  const grams = new Set();
  for (let i = 0; i + n <= clean.length; i++) grams.add(clean.slice(i, i + n));
  return grams;
}
export function wordNgrams(terms, n = 2) {
  const out = [];
  for (let i = 0; i + n <= terms.length; i++) out.push(terms.slice(i, i + n).join(' '));
  return out;
}
export function shingles(text, n = 2, tokenizer = defaultTokenizer) {
  return wordNgrams(tokenizer.terms(text), n);
}
export function termFrequencies(terms) {
  const freq = new Map();
  for (const term of terms) freq.set(term, (freq.get(term) ?? 0) + 1);
  return freq;
}
export function splitSentences(text) {
  const str = String(text ?? '').trim();
  if (!str) return [];
  const parts = str.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [str];
  return parts.map((s) => s.trim()).filter(Boolean);
}
export function detectLanguage(text) {
  const words = foldDiacritics(text).split(/[^a-z]+/).filter(Boolean);
  if (!words.length) return 'en';
  let pl = 0;
  let en = 0;
  for (const word of words) {
    if (POLISH_STOPWORDS.has(word)) pl++;
    if (ENGLISH_STOPWORDS.has(word)) en++;
  }
  const hasPolishChars = /[ąćęłńóśźż]/i.test(String(text));
  if (hasPolishChars) pl += 3;
  return pl > en ? 'pl' : 'en';
}
