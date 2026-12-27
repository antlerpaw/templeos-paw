export class SeededRNG {
  constructor(seed = 42) {
    let z = (seed >>> 0) + 0x9e3779b9;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    this.state = (z ^ (z >>> 15)) >>> 0 || 1;
  }
  next() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }
  choice(items) {
    if (!items.length) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }
  shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  gaussian(mean = 0, std = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * std;
  }
  sampleWeighted(items, weights) {
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return this.choice(items);
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
}
export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
export function sigmoid(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}
export function tanh(x) {
  return Math.tanh(x);
}
export function relu(x) {
  return Math.max(0, x);
}
export function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)));
}
export function softmax(xs, temperature = 1) {
  if (!xs.length) return [];
  const t = temperature > 0 ? temperature : 1;
  const scaled = xs.map((x) => x / t);
  const m = Math.max(...scaled);
  const exps = scaled.map((x) => Math.exp(x - m));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((x) => x / sum);
}
export function logSoftmax(xs) {
  const m = Math.max(...xs);
  const sum = xs.reduce((a, x) => a + Math.exp(x - m), 0);
  const logSum = m + Math.log(sum);
  return xs.map((x) => x - logSum);
}
export function logSumExp(xs) {
  const m = Math.max(...xs);
  return m + Math.log(xs.reduce((a, x) => a + Math.exp(x - m), 0));
}
export function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}
export function norm(a) {
  return Math.sqrt(dot(a, a));
}
export function cosineSimilarity(a, b) {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  return dot(a, b) / (na * nb);
}
export function euclidean(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}
export function manhattan(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i]);
  return s;
}
export function normalizeVector(a) {
  const n = norm(a);
  if (n === 0) return [...a];
  return a.map((x) => x / n);
}
export function addVec(a, b) {
  return a.map((x, i) => x + (b[i] || 0));
}
export function subVec(a, b) {
  return a.map((x, i) => x - (b[i] || 0));
}
export function scaleVec(a, s) {
  return a.map((x) => x * s);
}
export function meanVec(vectors) {
  if (!vectors.length) return [];
  const dim = vectors[0].length;
  const out = new Array(dim).fill(0);
  for (const v of vectors) for (let i = 0; i < dim; i++) out[i] += v[i] || 0;
  return out.map((x) => x / vectors.length);
}
export function weightedMeanVec(vectors, weights) {
  if (!vectors.length) return [];
  const dim = vectors[0].length;
  const out = new Array(dim).fill(0);
  let total = 0;
  vectors.forEach((v, k) => {
    const w = weights[k] ?? 1;
    total += w;
    for (let i = 0; i < dim; i++) out[i] += (v[i] || 0) * w;
  });
  if (total === 0) return out;
  return out.map((x) => x / total);
}
export function zeros(n) {
  return new Array(n).fill(0);
}
export function ones(n) {
  return new Array(n).fill(1);
}
export function zerosMatrix(rows, cols) {
  return Array.from({ length: rows }, () => zeros(cols));
}
export function randomVector(dim, rng, scale = 0.1) {
  return Array.from({ length: dim }, () => rng.gaussian(0, scale));
}
export function randomMatrix(rows, cols, rng, scale = null) {
  const s = scale ?? Math.sqrt(2 / Math.max(1, rows + cols));
  return Array.from({ length: rows }, () => randomVector(cols, rng, s));
}
export function matVec(matrix, vec) {
  return matrix.map((row) => dot(row, vec));
}
export function matMul(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = inner ? b[0].length : 0;
  const out = zerosMatrix(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < cols; j++) out[i][j] += aik * b[k][j];
    }
  }
  return out;
}
export function transpose(matrix) {
  if (!matrix.length) return [];
  return matrix[0].map((_, j) => matrix.map((row) => row[j]));
}
export function argmax(xs) {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] > xs[best]) best = i;
  return best;
}
export function argmin(xs) {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] < xs[best]) best = i;
  return best;
}
export function topK(xs, k) {
  return xs
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value)
    .slice(0, k);
}
export function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
export function variance(xs) {
  if (!xs.length) return 0;
  const m = mean(xs);
  return mean(xs.map((x) => (x - m) ** 2));
}
export function stddev(xs) {
  return Math.sqrt(variance(xs));
}
export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export function stripDiacritics(text) {
  const map = { ł: "l", Ł: "L", đ: "d", ø: "o", æ: "ae", œ: "oe", ß: "ss" };
  return String(text)
    .replace(/[łŁđøæœß]/g, (c) => map[c] || c)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
export function normalizeText(text, options = {}) {
  let out = String(text ?? "");
  if (options.lowercase !== false) out = out.toLowerCase();
  if (options.stripDiacritics) out = stripDiacritics(out);
  if (options.normalizeQuotes !== false) {
    out = out.replace(/[„”«»]/g, '"').replace(/[‘’]/g, "'");
  }
  if (options.normalizeDashes !== false) out = out.replace(/[–—]/g, "-");
  if (options.collapseWhitespace !== false) out = out.replace(/\s+/g, " ").trim();
  return out;
}
export function tokenizeWords(text, options = {}) {
  const normalized = normalizeText(text, options);
  const pattern = options.keepPunctuation
    ? /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu
    : /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;
  return normalized.match(pattern) || [];
}
export function splitSentences(text) {
  const cleaned = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const abbreviations = ["np.", "itd.", "itp.", "dr.", "prof.", "mgr.", "inż.", "ul.", "al.", "nr.", "e.g.", "i.e.", "mr.", "mrs.", "dr.", "vs."];
  let protectedText = cleaned;
  const placeholders = [];
  abbreviations.forEach((abbr, i) => {
    const re = new RegExp(abbr.replace(/\./g, "\\."), "gi");
    protectedText = protectedText.replace(re, (m) => {
      placeholders.push(m);
      return `\u0001${placeholders.length - 1}\u0002`;
    });
  });
  protectedText = protectedText.replace(/(\d)\.(\d)/g, "$1\u0003$2");
  const parts = protectedText.match(/[^.!?…]+[.!?…]+["')\]]*|[^.!?…]+$/g) || [];
  return parts
    .map((part) =>
      part
        .replace(/\u0001(\d+)\u0002/g, (_, i) => placeholders[Number(i)])
        .replace(/\u0003/g, ".")
        .trim(),
    )
    .filter(Boolean);
}
export function splitParagraphs(text) {
  return String(text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}
export function ngrams(tokens, n, options = {}) {
  const out = [];
  const padded = options.pad
    ? [...new Array(n - 1).fill(options.padToken || "<s>"), ...tokens, options.endToken || "</s>"]
    : tokens;
  for (let i = 0; i + n <= padded.length; i++) out.push(padded.slice(i, i + n));
  return out;
}
export function charNgrams(word, minN = 3, maxN = 6) {
  const padded = `<${word}>`;
  const out = [];
  for (let n = minN; n <= maxN; n++) {
    for (let i = 0; i + n <= padded.length; i++) out.push(padded.slice(i, i + n));
  }
  return out;
}
export const STOPWORDS_EN = new Set(
  "a an the and or but if while with of at by for in on to from is are was were be been being have has had do does did will would could should may might must shall can i you he she it we they me him her us them my your his its our their this that these those am as so than too very just not no yes".split(" "),
);
export const STOPWORDS_PL = new Set(
  "i a ale albo lub czy że to się nie na w z do od po za przy dla o u jest są był była było być ma mają jak który która które ten ta te tego tej temu tych ich jego jej my wy oni one ja ty on ona ono nas was mnie cię go ją nam wam im mój twój nasz wasz swój już jeszcze też tylko bardzo więcej mniej gdy kiedy gdzie dlaczego dlatego więc jednak oraz bądź ani niż przez przed pod nad między bez ku przeciwko".split(" "),
);
export function stopwordsFor(lang) {
  if (lang === "pl") return STOPWORDS_PL;
  if (lang === "en") return STOPWORDS_EN;
  return new Set([...STOPWORDS_EN, ...STOPWORDS_PL]);
}
export function isStopword(word, lang = "both") {
  return stopwordsFor(lang).has(word.toLowerCase());
}
export function removeStopwords(tokens, lang = "both") {
  const stop = stopwordsFor(lang);
  return tokens.filter((t) => !stop.has(t.toLowerCase()));
}
const EN_SUFFIXES = [
  ["ational", "ate"], ["fulness", "ful"], ["ousness", "ous"], ["iveness", "ive"],
  ["ization", "ize"], ["isation", "ise"], ["abilities", "able"], ["ability", "able"],
  ["ingly", ""], ["edly", ""], ["ing", ""], ["edly", ""], ["ed", ""], ["ly", ""],
  ["ies", "y"], ["ied", "y"], ["sses", "ss"], ["es", ""], ["s", ""],
];
export function stemEn(word) {
  let w = word.toLowerCase();
  if (w.length <= 3) return w;
  for (const [suffix, replacement] of EN_SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length) + replacement;
      break;
    }
  }
  if (/(.)\1$/.test(w) && !"aeious".includes(w[w.length - 1])) w = w.slice(0, -1);
  if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);
  return w;
}
const PL_SUFFIXES = [
  "owskiego", "owskiej", "owskich", "owemu", "owymi", "owych", "owym", "owej", "owie",
  "ami", "ach", "ów", "om", "ego", "emu", "ej", "ym", "ych", "ymi", "ie", "ia", "iu",
  "a", "ą", "ę", "y", "i", "u", "e", "o",
];
export function stemPl(word) {
  let w = stripDiacritics(word.toLowerCase());
  if (w.length <= 4) return w;
  for (const suffix of PL_SUFFIXES) {
    const plain = stripDiacritics(suffix);
    if (w.endsWith(plain) && w.length - plain.length >= 4) {
      w = w.slice(0, -plain.length);
      break;
    }
  }
  return w;
}
export function stem(word, lang = "en") {
  return lang === "pl" ? stemPl(word) : stemEn(word);
}
export class Counter {
  constructor(iterable = []) {
    this.map = new Map();
    for (const item of iterable) this.increment(item);
  }
  increment(key, by = 1) {
    this.map.set(key, (this.map.get(key) || 0) + by);
    return this;
  }
  get(key) {
    return this.map.get(key) || 0;
  }
  get size() {
    return this.map.size;
  }
  total() {
    let s = 0;
    for (const v of this.map.values()) s += v;
    return s;
  }
  mostCommon(k = Infinity) {
    return [...this.map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, k);
  }
  keys() {
    return [...this.map.keys()];
  }
  entries() {
    return [...this.map.entries()];
  }
  merge(other) {
    for (const [k, v] of other.entries()) this.increment(k, v);
    return this;
  }
  toJSON() {
    return Object.fromEntries(this.map);
  }
  static fromJSON(obj) {
    const c = new Counter();
    for (const [k, v] of Object.entries(obj || {})) c.map.set(k, v);
    return c;
  }
}
export function frequencyMap(tokens) {
  return new Counter(tokens);
}
export class Vocabulary {
  constructor(options = {}) {
    this.unkToken = options.unkToken || "<unk>";
    this.padToken = options.padToken || "<pad>";
    this.bosToken = options.bosToken || "<s>";
    this.eosToken = options.eosToken || "</s>";
    this.tokenToId = new Map();
    this.idToToken = [];
    this.counts = new Counter();
    for (const special of [this.padToken, this.unkToken, this.bosToken, this.eosToken]) {
      if (options.specials !== false) this.add(special);
    }
  }
  add(token) {
    if (!this.tokenToId.has(token)) {
      this.tokenToId.set(token, this.idToToken.length);
      this.idToToken.push(token);
    }
    return this.tokenToId.get(token);
  }
  buildFromCorpus(corpus, options = {}) {
    const minFreq = options.minFreq ?? 1;
    const maxSize = options.maxSize ?? Infinity;
    const counter = new Counter();
    for (const doc of corpus) {
      const tokens = Array.isArray(doc) ? doc : tokenizeWords(doc, options);
      for (const t of tokens) counter.increment(t);
    }
    this.counts = counter;
    for (const [token, count] of counter.mostCommon()) {
      if (count < minFreq) continue;
      if (this.idToToken.length >= maxSize) break;
      this.add(token);
    }
    return this;
  }
  encode(tokens, options = {}) {
    const unk = this.tokenToId.get(this.unkToken);
    const ids = tokens.map((t) => (this.tokenToId.has(t) ? this.tokenToId.get(t) : unk));
    if (options.addBos) ids.unshift(this.tokenToId.get(this.bosToken));
    if (options.addEos) ids.push(this.tokenToId.get(this.eosToken));
    return ids;
  }
  decode(ids, options = {}) {
    const specials = new Set([this.padToken, this.bosToken, this.eosToken]);
    return ids
      .map((id) => this.idToToken[id] ?? this.unkToken)
      .filter((t) => options.keepSpecials || !specials.has(t));
  }
  get size() {
    return this.idToToken.length;
  }
  has(token) {
    return this.tokenToId.has(token);
  }
  id(token) {
    return this.tokenToId.get(token) ?? this.tokenToId.get(this.unkToken);
  }
  token(id) {
    return this.idToToken[id] ?? this.unkToken;
  }
  toJSON() {
    return {
      unkToken: this.unkToken,
      padToken: this.padToken,
      bosToken: this.bosToken,
      eosToken: this.eosToken,
      idToToken: this.idToToken,
      counts: this.counts.toJSON(),
    };
  }
  static fromJSON(data) {
    const vocab = new Vocabulary({ ...data, specials: false });
    for (const token of data.idToToken || []) vocab.add(token);
    vocab.counts = Counter.fromJSON(data.counts || {});
    return vocab;
  }
}
export function oneHot(id, size) {
  const out = zeros(size);
  if (id >= 0 && id < size) out[id] = 1;
  return out;
}
export function padSequence(ids, length, padId = 0, side = "right") {
  if (ids.length >= length) return side === "left" ? ids.slice(-length) : ids.slice(0, length);
  const pad = new Array(length - ids.length).fill(padId);
  return side === "left" ? [...pad, ...ids] : [...ids, ...pad];
}
export function batchify(items, batchSize) {
  const batches = [];
  for (let i = 0; i < items.length; i += batchSize) batches.push(items.slice(i, i + batchSize));
  return batches;
}
export function splitDataset(items, options = {}) {
  const rng = new SeededRNG(options.seed ?? 42);
  const shuffled = options.shuffle === false ? [...items] : rng.shuffle(items);
  const testRatio = options.testRatio ?? 0.2;
  const testSize = Math.round(shuffled.length * testRatio);
  return { train: shuffled.slice(testSize), test: shuffled.slice(0, testSize) };
}
export function stratifiedSplit(items, labelFn, options = {}) {
  const rng = new SeededRNG(options.seed ?? 42);
  const groups = new Map();
  for (const item of items) {
    const label = labelFn(item);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  const train = [];
  const test = [];
  for (const group of groups.values()) {
    const shuffled = rng.shuffle(group);
    const nTest = Math.max(group.length > 1 ? 1 : 0, Math.round(group.length * (options.testRatio ?? 0.2)));
    test.push(...shuffled.slice(0, nTest));
    train.push(...shuffled.slice(nTest));
  }
  return { train: rng.shuffle(train), test: rng.shuffle(test) };
}
export function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...zeros(n)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}
export function jaro(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const matchDistance = Math.max(Math.floor(Math.max(a.length, b.length) / 2) - 1, 0);
  const aMatches = new Array(a.length).fill(false);
  const bMatches = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j++) {
      if (!bMatches[j] && a[i] === b[j]) {
        aMatches[i] = true;
        bMatches[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  return (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
}
export function jaroWinkler(a, b, prefixWeight = 0.1) {
  const j = jaro(a, b);
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  return j + prefix * prefixWeight * (1 - j);
}
export function jaccard(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  const intersection = [...setA].filter((x) => setB.has(x)).length;
  const union = new Set([...setA, ...setB]).size;
  return union ? intersection / union : 1;
}
export function diceCoefficient(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  const intersection = [...setA].filter((x) => setB.has(x)).length;
  return setA.size + setB.size ? (2 * intersection) / (setA.size + setB.size) : 1;
}
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function fnvChecksum(str) {
  return hashString(str).toString(16).padStart(8, "0");
}
export function sparseDot(a, b) {
  let s = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of small) if (big.has(k)) s += v * big.get(k);
  return s;
}
export function sparseNorm(a) {
  let s = 0;
  for (const v of a.values()) s += v * v;
  return Math.sqrt(s);
}
export function sparseCosine(a, b) {
  const na = sparseNorm(a);
  const nb = sparseNorm(b);
  return na && nb ? sparseDot(a, b) / (na * nb) : 0;
}
export function densify(sparse, size) {
  const out = zeros(size);
  for (const [k, v] of sparse) if (k < size) out[k] = v;
  return out;
}
export function sparsify(dense, threshold = 0) {
  const out = new Map();
  dense.forEach((v, i) => {
    if (Math.abs(v) > threshold) out.set(i, v);
  });
  return out;
}
