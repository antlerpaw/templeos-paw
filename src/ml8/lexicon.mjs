export const PHONES = Object.freeze([
  'sil', 'a', 'e', 'i', 'o', 'u', 'y',
  'p', 'b', 't', 'd', 'k', 'g',
  'f', 'v', 's', 'z', 'sh', 'zh', 'h',
  'm', 'n', 'ng', 'l', 'r', 'w', 'j',
  'ts', 'dz', 'ch', 'dzh',
]);
export const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
export const PHONE_FEATURES = Object.freeze({
  sil: { voiced: false, manner: 'silence', place: 'none' },
  a: { voiced: true, manner: 'vowel', place: 'low-central' },
  e: { voiced: true, manner: 'vowel', place: 'mid-front' },
  i: { voiced: true, manner: 'vowel', place: 'high-front' },
  o: { voiced: true, manner: 'vowel', place: 'mid-back' },
  u: { voiced: true, manner: 'vowel', place: 'high-back' },
  y: { voiced: true, manner: 'vowel', place: 'high-central' },
  p: { voiced: false, manner: 'stop', place: 'bilabial' },
  b: { voiced: true, manner: 'stop', place: 'bilabial' },
  t: { voiced: false, manner: 'stop', place: 'alveolar' },
  d: { voiced: true, manner: 'stop', place: 'alveolar' },
  k: { voiced: false, manner: 'stop', place: 'velar' },
  g: { voiced: true, manner: 'stop', place: 'velar' },
  f: { voiced: false, manner: 'fricative', place: 'labiodental' },
  v: { voiced: true, manner: 'fricative', place: 'labiodental' },
  s: { voiced: false, manner: 'fricative', place: 'alveolar' },
  z: { voiced: true, manner: 'fricative', place: 'alveolar' },
  sh: { voiced: false, manner: 'fricative', place: 'postalveolar' },
  zh: { voiced: true, manner: 'fricative', place: 'postalveolar' },
  h: { voiced: false, manner: 'fricative', place: 'glottal' },
  m: { voiced: true, manner: 'nasal', place: 'bilabial' },
  n: { voiced: true, manner: 'nasal', place: 'alveolar' },
  ng: { voiced: true, manner: 'nasal', place: 'velar' },
  l: { voiced: true, manner: 'liquid', place: 'alveolar' },
  r: { voiced: true, manner: 'liquid', place: 'alveolar' },
  w: { voiced: true, manner: 'glide', place: 'bilabial' },
  j: { voiced: true, manner: 'glide', place: 'palatal' },
  ts: { voiced: false, manner: 'affricate', place: 'alveolar' },
  dz: { voiced: true, manner: 'affricate', place: 'alveolar' },
  ch: { voiced: false, manner: 'affricate', place: 'postalveolar' },
  dzh: { voiced: true, manner: 'affricate', place: 'postalveolar' },
});
const DIGRAPH_RULES = [
  ['szcz', ['sh', 'ch']],
  ['sz', ['sh']],
  ['cz', ['ch']],
  ['dż', ['dzh']],
  ['dź', ['dzh']],
  ['dz', ['dz']],
  ['rz', ['zh']],
  ['ch', ['h']],
  ['sh', ['sh']],
  ['zh', ['zh']],
  ['ng', ['ng']],
  ['ts', ['ts']],
];
const SINGLE_RULES = new Map([
  ['a', ['a']], ['ą', ['o', 'ng']], ['b', ['b']], ['c', ['ts']],
  ['ć', ['ch']], ['d', ['d']], ['e', ['e']], ['ę', ['e', 'ng']],
  ['f', ['f']], ['g', ['g']], ['h', ['h']], ['i', ['i']],
  ['j', ['j']], ['k', ['k']], ['l', ['l']], ['ł', ['w']],
  ['m', ['m']], ['n', ['n']], ['ń', ['n', 'j']], ['o', ['o']],
  ['ó', ['u']], ['p', ['p']], ['q', ['k']], ['r', ['r']],
  ['s', ['s']], ['ś', ['sh']], ['t', ['t']], ['u', ['u']],
  ['v', ['v']], ['w', ['v']], ['x', ['k', 's']], ['y', ['y']],
  ['z', ['z']], ['ź', ['zh']], ['ż', ['zh']],
]);
export function graphemeToPhoneme(word) {
  const normalized = word.toLowerCase().normalize('NFC');
  const phones = [];
  let index = 0;
  while (index < normalized.length) {
    let matched = false;
    for (const [grapheme, replacement] of DIGRAPH_RULES) {
      if (normalized.startsWith(grapheme, index)) {
        phones.push(...replacement);
        index += grapheme.length;
        matched = true;
        break;
      }
    }
    if (matched) {
      continue;
    }
    const char = normalized[index];
    if (char === 'i' && index + 1 < normalized.length && 'aeiouyąęó'.includes(normalized[index + 1])) {
      phones.push('j');
      index++;
      continue;
    }
    const rule = SINGLE_RULES.get(char);
    if (rule) {
      phones.push(...rule);
    }
    index++;
  }
  return applyPhonologicalRules(phones);
}
const DEVOICING = new Map([
  ['b', 'p'], ['d', 't'], ['g', 'k'], ['v', 'f'],
  ['z', 's'], ['zh', 'sh'], ['dz', 'ts'], ['dzh', 'ch'],
]);
const VOICING = new Map(Array.from(DEVOICING.entries(), ([voiced, voiceless]) => [voiceless, voiced]));
export function applyPhonologicalRules(phones) {
  const out = [...phones];
  if (out.length > 0 && DEVOICING.has(out[out.length - 1])) {
    out[out.length - 1] = DEVOICING.get(out[out.length - 1]);
  }
  for (let i = 0; i + 1 < out.length; i++) {
    const current = out[i];
    const next = out[i + 1];
    const nextFeatures = PHONE_FEATURES[next];
    if (!nextFeatures || VOWELS.has(next)) {
      continue;
    }
    if (nextFeatures.voiced && VOICING.has(current)) {
      out[i] = VOICING.get(current);
    } else if (!nextFeatures.voiced && DEVOICING.has(current)) {
      out[i] = DEVOICING.get(current);
    }
  }
  for (let i = 0; i + 1 < out.length; i++) {
    if (out[i] === 'n' && (out[i + 1] === 'k' || out[i + 1] === 'g')) {
      out[i] = 'ng';
    }
  }
  return out;
}
export class PronunciationTrie {
  constructor() {
    this.root = { children: new Map(), words: [] };
    this.maxDepth = 0;
  }
  insert(word, phones) {
    let node = this.root;
    for (const phone of phones) {
      if (!node.children.has(phone)) {
        node.children.set(phone, { children: new Map(), words: [] });
      }
      node = node.children.get(phone);
    }
    if (!node.words.includes(word)) {
      node.words.push(word);
    }
    this.maxDepth = Math.max(this.maxDepth, phones.length);
  }
  nodeFor(phones) {
    let node = this.root;
    for (const phone of phones) {
      if (!node.children.has(phone)) {
        return null;
      }
      node = node.children.get(phone);
    }
    return node;
  }
  nextPhones(prefixPhones) {
    const node = this.nodeFor(prefixPhones);
    if (node === null) {
      return new Set();
    }
    return new Set(node.children.keys());
  }
  wordsForPhones(phones) {
    const node = this.nodeFor(phones);
    return node === null ? [] : [...node.words];
  }
  hasPrefix(phones) {
    return this.nodeFor(phones) !== null;
  }
  completions(prefixPhones, limit = 20) {
    const startNode = this.nodeFor(prefixPhones);
    if (startNode === null) {
      return [];
    }
    const results = [];
    const stack = [{ node: startNode, phones: [...prefixPhones] }];
    while (stack.length > 0 && results.length < limit) {
      const { node, phones } = stack.pop();
      for (const word of node.words) {
        results.push({ word, phones: [...phones] });
        if (results.length >= limit) {
          break;
        }
      }
      for (const [phone, child] of node.children.entries()) {
        stack.push({ node: child, phones: [...phones, phone] });
      }
    }
    return results;
  }
}
export class Lexicon {
  constructor() {
    this.entries = new Map();
    this.trie = new PronunciationTrie();
    this.phoneToId = new Map();
    this.idToPhone = [];
    this.registerPhone('sil');
    for (const phone of PHONES) {
      this.registerPhone(phone);
    }
  }
  registerPhone(phone) {
    if (!this.phoneToId.has(phone)) {
      const id = this.idToPhone.length;
      this.phoneToId.set(phone, id);
      this.idToPhone.push(phone);
    }
    return this.phoneToId.get(phone);
  }
  add(word, phones = null, probability = 1) {
    const normalized = word.toLowerCase();
    const pronunciation = phones === null ? graphemeToPhoneme(normalized) : [...phones];
    for (const phone of pronunciation) {
      this.registerPhone(phone);
    }
    if (!this.entries.has(normalized)) {
      this.entries.set(normalized, []);
    }
    const variants = this.entries.get(normalized);
    const duplicate = variants.some((variant) => variant.phones.join(' ') === pronunciation.join(' '));
    if (!duplicate) {
      variants.push({ phones: pronunciation, probability });
      this.trie.insert(normalized, pronunciation);
    }
    return pronunciation;
  }
  addWords(words) {
    for (const word of words) {
      if (typeof word === 'string') {
        this.add(word);
      } else {
        this.add(word.word, word.phones, word.probability ?? 1);
      }
    }
    return this;
  }
  lookup(word) {
    const normalized = word.toLowerCase();
    if (this.entries.has(normalized)) {
      return this.entries.get(normalized).map((variant) => [...variant.phones]);
    }
    return [graphemeToPhoneme(normalized)];
  }
  has(word) {
    return this.entries.has(word.toLowerCase());
  }
  get size() {
    return this.entries.size;
  }
  get vocabSize() {
    return this.idToPhone.length;
  }
  wordsToPhones(words, addSilence = false) {
    const phones = [];
    if (addSilence) {
      phones.push('sil');
    }
    for (const word of words) {
      phones.push(...this.lookup(word)[0]);
    }
    if (addSilence) {
      phones.push('sil');
    }
    return phones;
  }
  wordsToIds(words, addSilence = false) {
    return this.wordsToPhones(words, addSilence).map((phone) => this.phoneToId.get(phone));
  }
  idsToPhones(ids) {
    return ids.map((id) => this.idToPhone[id] ?? 'sil');
  }
  homophones(word) {
    const target = this.lookup(word)[0].join(' ');
    const results = [];
    for (const [candidate, variants] of this.entries.entries()) {
      if (candidate === word.toLowerCase()) {
        continue;
      }
      if (variants.some((variant) => variant.phones.join(' ') === target)) {
        results.push(candidate);
      }
    }
    return results;
  }
  editDistancePhones(wordA, wordB) {
    const a = this.lookup(wordA)[0];
    const b = this.lookup(wordB)[0];
    const dp = [];
    for (let i = 0; i <= a.length; i++) {
      dp.push(new Float64Array(b.length + 1));
      dp[i][0] = i;
    }
    for (let j = 0; j <= b.length; j++) {
      dp[0][j] = j;
    }
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const substitution = phoneSubstitutionCost(a[i - 1], b[j - 1]);
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + substitution,
        );
      }
    }
    return dp[a.length][b.length];
  }
  nearestWords(phones, limit = 5) {
    const scored = [];
    for (const [word, variants] of this.entries.entries()) {
      let best = Infinity;
      for (const variant of variants) {
        const distance = phoneSequenceDistance(phones, variant.phones);
        best = Math.min(best, distance);
      }
      scored.push({ word, distance: best });
    }
    scored.sort((a, b) => a.distance - b.distance);
    return scored.slice(0, limit);
  }
  toText() {
    const lines = [];
    for (const [word, variants] of Array.from(this.entries.entries()).sort()) {
      for (const variant of variants) {
        lines.push(`${word}\t${variant.phones.join(' ')}`);
      }
    }
    return lines.join('\n');
  }
  static fromText(text) {
    const lexicon = new Lexicon();
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) {
        continue;
      }
      const parts = trimmed.split(/\s+/);
      const word = parts[0];
      const phones = parts.slice(1);
      lexicon.add(word, phones.length > 0 ? phones : null);
    }
    return lexicon;
  }
}
export function phoneSubstitutionCost(a, b) {
  if (a === b) {
    return 0;
  }
  const featuresA = PHONE_FEATURES[a];
  const featuresB = PHONE_FEATURES[b];
  if (!featuresA || !featuresB) {
    return 1;
  }
  let cost = 0.3;
  if (featuresA.manner !== featuresB.manner) {
    cost += 0.35;
  }
  if (featuresA.place !== featuresB.place) {
    cost += 0.25;
  }
  if (featuresA.voiced !== featuresB.voiced) {
    cost += 0.1;
  }
  return Math.min(cost, 1);
}
export function phoneSequenceDistance(a, b) {
  const dp = [];
  for (let i = 0; i <= a.length; i++) {
    dp.push(new Float64Array(b.length + 1));
    dp[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) {
    dp[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + phoneSubstitutionCost(a[i - 1], b[j - 1]),
      );
    }
  }
  return dp[a.length][b.length];
}
export function syllabify(phones) {
  const syllables = [];
  let current = [];
  for (let i = 0; i < phones.length; i++) {
    current.push(phones[i]);
    if (VOWELS.has(phones[i])) {
      const remainingConsonants = [];
      let j = i + 1;
      while (j < phones.length && !VOWELS.has(phones[j])) {
        remainingConsonants.push(phones[j]);
        j++;
      }
      if (j >= phones.length) {
        current.push(...remainingConsonants);
        i = j - 1;
      } else if (remainingConsonants.length > 1) {
        current.push(remainingConsonants[0]);
        i += 1;
      }
      syllables.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    if (syllables.length > 0) {
      syllables[syllables.length - 1].push(...current);
    } else {
      syllables.push(current);
    }
  }
  return syllables;
}
export const DEFAULT_WORDS = Object.freeze([
  'ala', 'kot', 'pies', 'dom', 'las', 'morze', 'słońce', 'księżyc',
  'woda', 'ogień', 'ziemia', 'wiatr', 'chleb', 'mleko', 'sata', 'andagi',
  'osaka', 'tokio', 'polska', 'warszawa', 'dzień', 'noc', 'rano', 'wieczór',
  'hello', 'world', 'speech', 'recognition', 'temple', 'paw',
]);
export function defaultLexicon() {
  const lexicon = new Lexicon();
  lexicon.addWords([...DEFAULT_WORDS]);
  return lexicon;
}
