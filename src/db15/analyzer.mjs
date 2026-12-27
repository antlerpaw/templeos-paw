const PL_STOP = [
  'a', 'aby', 'ach', 'acz', 'aczkolwiek', 'aj', 'albo', 'ale', 'ależ', 'ani',
  'aż', 'bardziej', 'bardzo', 'bez', 'bo', 'bowiem', 'by', 'być', 'był',
  'była', 'było', 'były', 'będzie', 'będą', 'cały', 'co', 'cokolwiek', 'coś',
  'czy', 'czyli', 'dla', 'dlaczego', 'dlatego', 'do', 'dobrze', 'dokąd',
  'dość', 'dużo', 'dwa', 'dwie', 'dwoje', 'dziś', 'gdy', 'gdyby', 'gdyż',
  'gdzie', 'go', 'i', 'ich', 'ile', 'im', 'inny', 'iż', 'ja', 'jak', 'jaki',
  'jakie', 'jakiej', 'jakim', 'jako', 'je', 'jeden', 'jedna', 'jedno', 'jego',
  'jej', 'jemu', 'jest', 'jestem', 'jeszcze', 'jeśli', 'jeżeli', 'już', 'każdy',
  'kiedy', 'kierunku', 'kto', 'która', 'które', 'którego', 'której', 'który',
  'którzy', 'ku', 'lub', 'ma', 'mają', 'mało', 'mam', 'mi', 'mimo', 'między',
  'mną', 'mnie', 'mogą', 'moi', 'moja', 'moje', 'można', 'może', 'mój', 'mu',
  'my', 'na', 'nad', 'nam', 'nas', 'nasz', 'natomiast', 'nawet', 'nią', 'nic',
  'nie', 'niego', 'niej', 'niemu', 'nigdy', 'nim', 'niż', 'no', 'o', 'od',
  'około', 'on', 'ona', 'one', 'oni', 'ono', 'oraz', 'oto', 'po', 'pod',
  'podczas', 'pomimo', 'ponad', 'ponieważ', 'przed', 'przez', 'przy', 'raz',
  'razem', 'są', 'sam', 'sama', 'same', 'sami', 'się', 'skąd', 'sobie', 'sobą',
  'sposób', 'swoje', 'ta', 'tak', 'taka', 'taki', 'takie', 'także', 'tam',
  'te', 'tego', 'tej', 'ten', 'teraz', 'też', 'to', 'tobą', 'tobie', 'toteż',
  'trzy', 'tu', 'tutaj', 'twój', 'ty', 'tych', 'tylko', 'tym', 'u', 'w',
  'wam', 'was', 'wasz', 'we', 'według', 'wiele', 'więc', 'więcej', 'właśnie',
  'wobec', 'wśród', 'wszystkie', 'wszystko', 'wtedy', 'wy', 'z', 'za', 'zawsze',
  'ze', 'znowu', 'znów', 'został', 'żaden', 'że', 'żeby',
];
const EN_STOP = [
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'could', 'did', 'do', 'does', 'doing', 'down',
  'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have',
  'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his',
  'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me',
  'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on',
  'once', 'only', 'or', 'other', 'our', 'ours', 'out', 'over', 'own', 'same',
  'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their',
  'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we',
  'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why',
  'will', 'with', 'you', 'your', 'yours', 'yourself', 'yourselves',
];
const DIACRITIC_MAP = {
  'ą': 'a', 'ć': 'c', 'ę': 'e', 'ł': 'l', 'ń': 'n', 'ó': 'o', 'ś': 's',
  'ź': 'z', 'ż': 'z', 'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a',
  'å': 'a', 'æ': 'ae', 'ç': 'c', 'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e',
  'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i', 'ñ': 'n', 'ò': 'o', 'ô': 'o',
  'õ': 'o', 'ö': 'o', 'ø': 'o', 'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u',
  'ý': 'y', 'ÿ': 'y', 'ß': 'ss', 'œ': 'oe', 'š': 's', 'č': 'c', 'ř': 'r',
  'ž': 'z', 'ď': 'd', 'ň': 'n', 'ť': 't', 'ő': 'o', 'ű': 'u', 'ş': 's',
  'ğ': 'g', 'ı': 'i', 'đ': 'd', 'þ': 'th', 'ð': 'd',
};
export function foldDiacritics(text) {
  let out = '';
  for (const ch of String(text)) {
    const lower = ch.toLowerCase();
    if (Object.hasOwn(DIACRITIC_MAP, lower)) {
      const folded = DIACRITIC_MAP[lower];
      out += ch === lower ? folded : folded.toUpperCase();
    } else {
      out += ch;
    }
  }
  return out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
export function normalizeText(text, options = {}) {
  let out = String(text ?? '');
  if (options.unicodeNormalize !== false) out = out.normalize('NFC');
  if (options.foldDiacritics) out = foldDiacritics(out);
  if (options.lowercase !== false) out = out.toLowerCase();
  if (options.collapseWhitespace) out = out.replace(/\s+/g, ' ').trim();
  return out;
}
const TOKEN_RE = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
export function tokenizeRaw(text) {
  const source = String(text ?? '');
  const tokens = [];
  let position = 0;
  for (const match of source.matchAll(TOKEN_RE)) {
    tokens.push({
      term: match[0],
      original: match[0],
      start: match.index,
      end: match.index + match[0].length,
      position: position++,
    });
  }
  return tokens;
}
const PL_SUFFIXES = [
  ['ościami', 'ość'], ['ością', 'ość'], ['ości', 'ość'], ['owie', ''],
  ['ami', ''], ['ach', ''], ['ego', ''], ['emu', ''], ['ymi', 'y'],
  ['ym', 'y'], ['ej', 'a'], ['ą', 'a'], ['ę', 'a'], ['ów', ''],
  ['om', ''], ['ie', ''], ['ia', ''], ['iu', ''], ['y', ''], ['i', ''],
  ['e', ''], ['a', ''], ['u', ''], ['o', ''],
];
const EN_SUFFIXES = [
  ['ational', 'ate'], ['tional', 'tion'], ['iveness', 'ive'],
  ['fulness', 'ful'], ['ousness', 'ous'], ['alities', 'al'],
  ['ivities', 'ive'], ['biliti', 'ble'], ['ies', 'y'], ['ied', 'y'],
  ['sses', 'ss'], ['ing', ''], ['edly', ''], ['ed', ''], ['ly', ''],
  ['ment', ''], ['ness', ''], ['able', ''], ['ible', ''], ['ful', ''],
  ['less', ''], ['ous', ''], ['ive', ''], ['ize', ''], ['ise', ''],
  ['es', ''], ['s', ''],
];
function undouble(word) {
  if (word.length >= 3) {
    const last = word[word.length - 1];
    const prev = word[word.length - 2];
    if (last === prev && !'aeiouszl'.includes(last)) return word.slice(0, -1);
  }
  return word;
}
export function stemEnglish(word) {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith("'s")) w = w.slice(0, -2);
  for (const [suffix, replacement] of EN_SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, w.length - suffix.length) + replacement;
      break;
    }
  }
  if (w.endsWith('e') && w.length > 4 && !w.endsWith('ee')) w = w.slice(0, -1);
  return undouble(w);
}
export function stemPolish(word) {
  let w = word;
  if (w.length <= 4) return w;
  for (const [suffix, replacement] of PL_SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, w.length - suffix.length) + replacement;
      break;
    }
  }
  if (w.endsWith('k') && w.length > 5 && w[w.length - 2] === 'e') {
    w = w.slice(0, -2) + 'k';
  }
  return w;
}
export function stemLite(word, language = 'auto') {
  const w = String(word).toLowerCase();
  if (language === 'pl') return stemPolish(w);
  if (language === 'en') return stemEnglish(w);
  if (/[ąćęłńóśźż]/.test(w)) return stemPolish(w);
  const pl = stemPolish(w);
  const en = stemEnglish(w);
  if (/(ami|ach|ego|emu|owie|ości)$/.test(w)) return pl;
  if (/(ing|edly|ness|ment|ies|ational)$/.test(w)) return en;
  return en.length <= pl.length ? en : pl;
}
export function charNgrams(term, minN = 2, maxN = 3, pad = true) {
  const word = pad ? `^${term}$` : String(term);
  const grams = [];
  for (let n = minN; n <= maxN; n++) {
    for (let i = 0; i + n <= word.length; i++) grams.push(word.slice(i, i + n));
  }
  return grams;
}
export function wordNgrams(terms, minN = 2, maxN = 2, separator = ' ') {
  const grams = [];
  for (let n = minN; n <= maxN; n++) {
    for (let i = 0; i + n <= terms.length; i++) {
      grams.push(terms.slice(i, i + n).join(separator));
    }
  }
  return grams;
}
export function edgeNgrams(term, minN = 1, maxN = 10) {
  const out = [];
  const limit = Math.min(maxN, term.length);
  for (let n = minN; n <= limit; n++) out.push(term.slice(0, n));
  return out;
}
export const DEFAULT_SYNONYMS = {
  kot: ['kocur', 'kotek', 'cat'],
  cat: ['kot', 'kitten'],
  pies: ['psisko', 'dog', 'szczeniak'],
  dog: ['pies', 'puppy'],
  szybki: ['prędki', 'fast', 'quick'],
  fast: ['szybki', 'quick', 'rapid'],
  duży: ['wielki', 'big', 'large'],
  big: ['duży', 'large', 'huge'],
  mały: ['niewielki', 'small', 'tiny'],
  small: ['mały', 'tiny'],
  dom: ['mieszkanie', 'house', 'home'],
  house: ['dom', 'home'],
  książka: ['publikacja', 'book'],
  book: ['książka', 'novel'],
  samochód: ['auto', 'car'],
  car: ['samochód', 'auto', 'vehicle'],
  praca: ['robota', 'job', 'work'],
  work: ['praca', 'job'],
  ładny: ['piękny', 'beautiful', 'pretty'],
  beautiful: ['ładny', 'piękny', 'pretty'],
  nowy: ['świeży', 'new', 'fresh'],
  new: ['nowy', 'fresh'],
};
export class Analyzer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.foldDiacritics = options.foldDiacritics === true;
    this.stemming = options.stemming !== false;
    this.language = options.language ?? 'auto';
    this.removeStopwords = options.removeStopwords !== false;
    this.minTokenLength = options.minTokenLength ?? 1;
    this.maxTokenLength = options.maxTokenLength ?? 64;
    this.stopwords = new Set();
    const langs = options.stopwordLanguages ?? ['pl', 'en'];
    if (langs.includes('pl')) for (const w of PL_STOP) this.stopwords.add(w);
    if (langs.includes('en')) for (const w of EN_STOP) this.stopwords.add(w);
    for (const w of options.extraStopwords ?? []) this.addStopword(w);
    for (const w of options.keepStopwords ?? []) this.stopwords.delete(this.normalizeWord(w));
    this.synonyms = new Map();
    if (options.synonyms !== false) {
      for (const [key, values] of Object.entries(DEFAULT_SYNONYMS)) {
        this.addSynonyms(key, values);
      }
    }
    for (const [key, values] of Object.entries(options.customSynonyms ?? {})) {
      this.addSynonyms(key, values);
    }
    this.charNgramRange = options.charNgrams ?? null;
    this.wordNgramRange = options.wordNgrams ?? null;
    this.edgeNgramRange = options.edgeNgrams ?? null;
  }
  normalizeWord(word) {
    let out = String(word);
    if (this.foldDiacritics) out = foldDiacritics(out);
    if (this.lowercase) out = out.toLowerCase();
    return out;
  }
  addStopword(word) {
    this.stopwords.add(this.normalizeWord(word));
    return this;
  }
  removeStopword(word) {
    return this.stopwords.delete(this.normalizeWord(word));
  }
  isStopword(word) {
    return this.stopwords.has(this.normalizeWord(word));
  }
  addSynonyms(word, synonyms) {
    const key = this.normalizeWord(word);
    if (!this.synonyms.has(key)) this.synonyms.set(key, new Set());
    for (const syn of synonyms) {
      const normalized = this.normalizeWord(syn);
      this.synonyms.get(key).add(normalized);
      if (!this.synonyms.has(normalized)) this.synonyms.set(normalized, new Set());
      this.synonyms.get(normalized).add(key);
    }
    return this;
  }
  synonymsFor(word) {
    const set = this.synonyms.get(this.normalizeWord(word));
    return set ? [...set].sort() : [];
  }
  stem(word) {
    return this.stemming ? stemLite(word, this.language) : word;
  }
  analyzeTerm(word) {
    const normalized = this.normalizeWord(word);
    if (!normalized) return null;
    if (this.removeStopwords && this.stopwords.has(normalized)) return null;
    return this.stem(normalized);
  }
  analyze(text, options = {}) {
    const raw = tokenizeRaw(text);
    const tokens = [];
    let position = 0;
    for (const item of raw) {
      const normalized = this.normalizeWord(item.term);
      if (normalized.length < this.minTokenLength) continue;
      if (normalized.length > this.maxTokenLength) continue;
      const isStop = this.stopwords.has(normalized);
      if (isStop && this.removeStopwords && !options.keepStopwords) {
        position++;
        continue;
      }
      const term = this.stem(normalized);
      tokens.push({
        term,
        original: item.original,
        normalized,
        start: item.start,
        end: item.end,
        position,
        isStopword: isStop,
        type: 'word',
      });
      position++;
    }
    if (options.expandSynonyms) {
      const extra = [];
      for (const token of tokens) {
        for (const syn of this.synonymsFor(token.normalized)) {
          const synTerm = this.stem(syn);
          if (synTerm === token.term) continue;
          extra.push({
            term: synTerm,
            original: token.original,
            normalized: syn,
            start: token.start,
            end: token.end,
            position: token.position,
            isStopword: false,
            type: 'synonym',
            synonymOf: token.term,
          });
        }
      }
      tokens.push(...extra);
      tokens.sort((a, b) => a.position - b.position || a.term.localeCompare(b.term));
    }
    if (options.charNgrams || this.charNgramRange) {
      const [minN, maxN] = options.charNgrams ?? this.charNgramRange;
      const extra = [];
      for (const token of tokens.filter((t) => t.type === 'word')) {
        for (const gram of charNgrams(token.term, minN, maxN)) {
          extra.push({
            term: gram, original: token.original, normalized: gram,
            start: token.start, end: token.end, position: token.position,
            isStopword: false, type: 'char-ngram',
          });
        }
      }
      tokens.push(...extra);
    }
    if (options.wordNgrams || this.wordNgramRange) {
      const [minN, maxN] = options.wordNgrams ?? this.wordNgramRange;
      const words = tokens.filter((t) => t.type === 'word');
      const extra = [];
      for (let n = minN; n <= maxN; n++) {
        for (let i = 0; i + n <= words.length; i++) {
          const slice = words.slice(i, i + n);
          extra.push({
            term: slice.map((t) => t.term).join(' '),
            original: slice.map((t) => t.original).join(' '),
            normalized: slice.map((t) => t.normalized).join(' '),
            start: slice[0].start,
            end: slice[slice.length - 1].end,
            position: slice[0].position,
            isStopword: false,
            type: 'word-ngram',
          });
        }
      }
      tokens.push(...extra);
    }
    if (options.edgeNgrams || this.edgeNgramRange) {
      const [minN, maxN] = options.edgeNgrams ?? this.edgeNgramRange;
      const extra = [];
      for (const token of tokens.filter((t) => t.type === 'word')) {
        for (const gram of edgeNgrams(token.term, minN, maxN)) {
          if (gram === token.term) continue;
          extra.push({
            term: gram, original: token.original, normalized: gram,
            start: token.start, end: token.end, position: token.position,
            isStopword: false, type: 'edge-ngram',
          });
        }
      }
      tokens.push(...extra);
    }
    return tokens;
  }
  terms(text, options = {}) {
    return this.analyze(text, options).map((t) => t.term);
  }
  uniqueTerms(text, options = {}) {
    return [...new Set(this.terms(text, options))];
  }
  termFrequencies(text, options = {}) {
    const counts = new Map();
    for (const term of this.terms(text, options)) {
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }
    return counts;
  }
  analyzeFields(fields, options = {}) {
    const result = {};
    for (const [field, value] of Object.entries(fields ?? {})) {
      if (Array.isArray(value)) {
        const all = [];
        let offset = 0;
        for (const item of value) {
          const tokens = this.analyze(String(item), options);
          for (const token of tokens) {
            all.push({ ...token, position: token.position + offset });
          }
          offset += tokens.filter((t) => t.type === 'word').length + 1;
        }
        result[field] = all;
      } else if (typeof value === 'string' || typeof value === 'number') {
        result[field] = this.analyze(String(value), options);
      } else {
        result[field] = [];
      }
    }
    return result;
  }
  clone(overrides = {}) {
    const copy = new Analyzer({
      lowercase: this.lowercase,
      foldDiacritics: this.foldDiacritics,
      stemming: this.stemming,
      language: this.language,
      removeStopwords: this.removeStopwords,
      minTokenLength: this.minTokenLength,
      maxTokenLength: this.maxTokenLength,
      stopwordLanguages: [],
      synonyms: false,
      charNgrams: this.charNgramRange,
      wordNgrams: this.wordNgramRange,
      edgeNgrams: this.edgeNgramRange,
      ...overrides,
    });
    copy.stopwords = new Set(this.stopwords);
    copy.synonyms = new Map(
      [...this.synonyms.entries()].map(([k, v]) => [k, new Set(v)]),
    );
    return copy;
  }
  toJSON() {
    return {
      lowercase: this.lowercase,
      foldDiacritics: this.foldDiacritics,
      stemming: this.stemming,
      language: this.language,
      removeStopwords: this.removeStopwords,
      minTokenLength: this.minTokenLength,
      maxTokenLength: this.maxTokenLength,
      stopwords: [...this.stopwords].sort(),
      synonyms: Object.fromEntries(
        [...this.synonyms.entries()].map(([k, v]) => [k, [...v].sort()]),
      ),
    };
  }
  static fromJSON(data) {
    const analyzer = new Analyzer({
      lowercase: data.lowercase,
      foldDiacritics: data.foldDiacritics,
      stemming: data.stemming,
      language: data.language,
      removeStopwords: data.removeStopwords,
      minTokenLength: data.minTokenLength,
      maxTokenLength: data.maxTokenLength,
      stopwordLanguages: [],
      synonyms: false,
    });
    analyzer.stopwords = new Set(data.stopwords ?? []);
    analyzer.synonyms = new Map(
      Object.entries(data.synonyms ?? {}).map(([k, v]) => [k, new Set(v)]),
    );
    return analyzer;
  }
}
export function createAnalyzer(options) {
  return new Analyzer(options);
}
export const STOPWORDS_PL = Object.freeze([...PL_STOP]);
export const STOPWORDS_EN = Object.freeze([...EN_STOP]);
