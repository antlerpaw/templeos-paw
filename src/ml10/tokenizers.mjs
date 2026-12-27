import { Counter, Vocabulary, normalizeText, tokenizeWords } from "./core.mjs";

export class WhitespaceTokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.vocab = new Vocabulary();
  }
  tokenize(text) {
    const t = this.lowercase ? String(text).toLowerCase() : String(text);
    return t.split(/\s+/).filter(Boolean);
  }
  train(corpus, options = {}) {
    this.vocab.buildFromCorpus(corpus.map((d) => this.tokenize(d)), options);
    return this;
  }
  encode(text) {
    return this.vocab.encode(this.tokenize(text));
  }
  decode(ids) {
    return this.vocab.decode(ids).join(" ");
  }
  toJSON() {
    return { type: "whitespace", lowercase: this.lowercase, vocab: this.vocab.toJSON() };
  }
  static fromJSON(data) {
    const tok = new WhitespaceTokenizer(data);
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
export class RegexTokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.keepPunctuation = options.keepPunctuation !== false;
    this.vocab = new Vocabulary();
  }
  tokenize(text) {
    return tokenizeWords(text, {
      lowercase: this.lowercase,
      keepPunctuation: this.keepPunctuation,
    });
  }
  train(corpus, options = {}) {
    this.vocab.buildFromCorpus(corpus.map((d) => this.tokenize(d)), options);
    return this;
  }
  encode(text, options = {}) {
    return this.vocab.encode(this.tokenize(text), options);
  }
  decode(ids) {
    return detokenize(this.vocab.decode(ids));
  }
  toJSON() {
    return {
      type: "regex",
      lowercase: this.lowercase,
      keepPunctuation: this.keepPunctuation,
      vocab: this.vocab.toJSON(),
    };
  }
  static fromJSON(data) {
    const tok = new RegexTokenizer(data);
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
export function detokenize(tokens) {
  let out = "";
  for (const token of tokens) {
    if (!out) out = token;
    else if (/^[.,!?;:%")\]]/.test(token)) out += token;
    else if (/["(\[]$/.test(out)) out += token;
    else out += " " + token;
  }
  return out;
}
export class CharTokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.vocab = new Vocabulary();
  }
  tokenize(text) {
    const t = this.lowercase ? String(text).toLowerCase() : String(text);
    return [...t];
  }
  train(corpus, options = {}) {
    this.vocab.buildFromCorpus(corpus.map((d) => this.tokenize(d)), options);
    return this;
  }
  encode(text) {
    return this.vocab.encode(this.tokenize(text));
  }
  decode(ids) {
    return this.vocab.decode(ids).join("");
  }
  toJSON() {
    return { type: "char", lowercase: this.lowercase, vocab: this.vocab.toJSON() };
  }
  static fromJSON(data) {
    const tok = new CharTokenizer(data);
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
function wordFrequencies(corpus, lowercase) {
  const counter = new Counter();
  for (const doc of corpus) {
    for (const word of tokenizeWords(doc, { lowercase })) counter.increment(word);
  }
  return counter;
}
export class BPETokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.endOfWord = options.endOfWord || "</w>";
    this.merges = [];
    this.mergeRanks = new Map();
    this.vocab = new Vocabulary();
    this.cache = new Map();
  }
  train(corpus, options = {}) {
    const vocabSize = options.vocabSize ?? 1000;
    const minFrequency = options.minFrequency ?? 2;
    const frequencies = wordFrequencies(corpus, this.lowercase);
    let words = new Map();
    for (const [word, freq] of frequencies.entries()) {
      words.set([...word, this.endOfWord].join(" "), freq);
    }
    const alphabet = new Set();
    for (const word of words.keys()) for (const symbol of word.split(" ")) alphabet.add(symbol);
    for (const symbol of [...alphabet].sort()) this.vocab.add(symbol);
    this.merges = [];
    while (this.vocab.size < vocabSize) {
      const pairs = new Counter();
      for (const [word, freq] of words) {
        const symbols = word.split(" ");
        for (let i = 0; i + 1 < symbols.length; i++) {
          pairs.increment(symbols[i] + "\u0000" + symbols[i + 1], freq);
        }
      }
      if (!pairs.size) break;
      const [bestPair, bestCount] = pairs.mostCommon(1)[0];
      if (bestCount < minFrequency) break;
      const [a, b] = bestPair.split("\u0000");
      const merged = a + b;
      this.merges.push([a, b]);
      this.mergeRanks.set(bestPair, this.merges.length - 1);
      this.vocab.add(merged);
      const next = new Map();
      for (const [word, freq] of words) {
        const symbols = word.split(" ");
        const out = [];
        for (let i = 0; i < symbols.length; i++) {
          if (i + 1 < symbols.length && symbols[i] === a && symbols[i + 1] === b) {
            out.push(merged);
            i++;
          } else {
            out.push(symbols[i]);
          }
        }
        const key = out.join(" ");
        next.set(key, (next.get(key) || 0) + freq);
      }
      words = next;
    }
    this.cache.clear();
    return this;
  }
  encodeWord(word) {
    const normalized = this.lowercase ? word.toLowerCase() : word;
    if (this.cache.has(normalized)) return [...this.cache.get(normalized)];
    let symbols = [...normalized, this.endOfWord];
    while (symbols.length > 1) {
      let bestRank = Infinity;
      let bestIndex = -1;
      for (let i = 0; i + 1 < symbols.length; i++) {
        const rank = this.mergeRanks.get(symbols[i] + "\u0000" + symbols[i + 1]);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestIndex = i;
        }
      }
      if (bestIndex < 0) break;
      symbols.splice(bestIndex, 2, symbols[bestIndex] + symbols[bestIndex + 1]);
    }
    const pieces = symbols.map((s) => (this.vocab.has(s) ? s : this.vocab.unkToken));
    this.cache.set(normalized, pieces);
    return [...pieces];
  }
  tokenize(text) {
    const pieces = [];
    for (const word of tokenizeWords(text, { lowercase: this.lowercase })) {
      pieces.push(...this.encodeWord(word));
    }
    return pieces;
  }
  encode(text, options = {}) {
    return this.vocab.encode(this.tokenize(text), options);
  }
  decodePieces(pieces) {
    return pieces
      .filter((p) => p !== this.vocab.padToken && p !== this.vocab.bosToken && p !== this.vocab.eosToken)
      .join("")
      .split(this.endOfWord)
      .join(" ")
      .trim();
  }
  decode(ids) {
    return this.decodePieces(this.vocab.decode(ids, { keepSpecials: true }));
  }
  get vocabSize() {
    return this.vocab.size;
  }
  toJSON() {
    return {
      type: "bpe",
      lowercase: this.lowercase,
      endOfWord: this.endOfWord,
      merges: this.merges,
      vocab: this.vocab.toJSON(),
    };
  }
  static fromJSON(data) {
    const tok = new BPETokenizer(data);
    tok.merges = data.merges || [];
    tok.mergeRanks = new Map(tok.merges.map(([a, b], i) => [a + "\u0000" + b, i]));
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
export class WordPieceTokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.prefix = options.prefix || "##";
    this.maxWordLength = options.maxWordLength ?? 100;
    this.vocab = new Vocabulary();
  }
  train(corpus, options = {}) {
    const vocabSize = options.vocabSize ?? 1000;
    const frequencies = wordFrequencies(corpus, this.lowercase);
    let words = new Map();
    for (const [word, freq] of frequencies.entries()) {
      const symbols = [...word].map((c, i) => (i === 0 ? c : this.prefix + c));
      words.set(symbols.join(" "), freq);
    }
    const alphabet = new Set();
    for (const word of words.keys()) for (const symbol of word.split(" ")) alphabet.add(symbol);
    for (const symbol of [...alphabet].sort()) this.vocab.add(symbol);
    while (this.vocab.size < vocabSize) {
      const pairCounts = new Counter();
      const symbolCounts = new Counter();
      for (const [word, freq] of words) {
        const symbols = word.split(" ");
        for (const s of symbols) symbolCounts.increment(s, freq);
        for (let i = 0; i + 1 < symbols.length; i++) {
          pairCounts.increment(symbols[i] + "\u0000" + symbols[i + 1], freq);
        }
      }
      if (!pairCounts.size) break;
      let best = null;
      let bestScore = -Infinity;
      for (const [pair, count] of pairCounts.entries()) {
        const [a, b] = pair.split("\u0000");
        const score = count / (symbolCounts.get(a) * symbolCounts.get(b));
        if (score > bestScore) {
          bestScore = score;
          best = [a, b];
        }
      }
      if (!best) break;
      const [a, b] = best;
      const merged = a + b.slice(this.prefix.length);
      if (this.vocab.has(merged)) break;
      this.vocab.add(merged);
      const next = new Map();
      for (const [word, freq] of words) {
        const symbols = word.split(" ");
        const out = [];
        for (let i = 0; i < symbols.length; i++) {
          if (i + 1 < symbols.length && symbols[i] === a && symbols[i + 1] === b) {
            out.push(merged);
            i++;
          } else {
            out.push(symbols[i]);
          }
        }
        const key = out.join(" ");
        next.set(key, (next.get(key) || 0) + freq);
      }
      words = next;
    }
    return this;
  }
  encodeWord(word) {
    const normalized = this.lowercase ? word.toLowerCase() : word;
    if (normalized.length > this.maxWordLength) return [this.vocab.unkToken];
    const pieces = [];
    let start = 0;
    while (start < normalized.length) {
      let end = normalized.length;
      let found = null;
      while (start < end) {
        const sub = normalized.slice(start, end);
        const candidate = start === 0 ? sub : this.prefix + sub;
        if (this.vocab.has(candidate)) {
          found = candidate;
          break;
        }
        end--;
      }
      if (!found) return [this.vocab.unkToken];
      pieces.push(found);
      start = end;
    }
    return pieces;
  }
  tokenize(text) {
    const pieces = [];
    for (const word of tokenizeWords(text, { lowercase: this.lowercase })) {
      pieces.push(...this.encodeWord(word));
    }
    return pieces;
  }
  encode(text, options = {}) {
    return this.vocab.encode(this.tokenize(text), options);
  }
  decodePieces(pieces) {
    let out = "";
    for (const piece of pieces) {
      if ([this.vocab.padToken, this.vocab.bosToken, this.vocab.eosToken].includes(piece)) continue;
      if (piece.startsWith(this.prefix)) out += piece.slice(this.prefix.length);
      else out += (out ? " " : "") + piece;
    }
    return out;
  }
  decode(ids) {
    return this.decodePieces(this.vocab.decode(ids, { keepSpecials: true }));
  }
  get vocabSize() {
    return this.vocab.size;
  }
  toJSON() {
    return {
      type: "wordpiece",
      lowercase: this.lowercase,
      prefix: this.prefix,
      maxWordLength: this.maxWordLength,
      vocab: this.vocab.toJSON(),
    };
  }
  static fromJSON(data) {
    const tok = new WordPieceTokenizer(data);
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
export class UnigramTokenizer {
  constructor(options = {}) {
    this.lowercase = options.lowercase !== false;
    this.vocab = new Vocabulary();
    this.scores = new Map();
    this.maxPieceLength = options.maxPieceLength ?? 12;
  }
  train(corpus, options = {}) {
    const vocabSize = options.vocabSize ?? 1000;
    const frequencies = wordFrequencies(corpus, this.lowercase);
    const pieceCounts = new Counter();
    for (const [word, freq] of frequencies.entries()) {
      for (let i = 0; i < word.length; i++) {
        for (let len = 1; len <= Math.min(this.maxPieceLength, word.length - i); len++) {
          pieceCounts.increment(word.slice(i, i + len), freq);
        }
      }
    }
    const chars = new Set();
    for (const word of frequencies.keys()) for (const c of word) chars.add(c);
    for (const c of [...chars].sort()) this.vocab.add(c);
    const total = pieceCounts.total() || 1;
    for (const [piece, count] of pieceCounts.mostCommon()) {
      if (this.vocab.size >= vocabSize) break;
      this.vocab.add(piece);
      this.scores.set(piece, Math.log((count + 1) / total));
    }
    for (const c of chars) {
      if (!this.scores.has(c)) this.scores.set(c, Math.log(1 / total));
    }
    this.prune(corpus, Math.max(32, Math.floor(vocabSize * 0.9)));
    return this;
  }
  prune(corpus, targetSize) {
    if (this.vocab.size <= targetSize) return this;
    const usage = new Counter();
    for (const doc of corpus) {
      for (const piece of this.tokenize(doc)) usage.increment(piece);
    }
    const removable = this.vocab.idToToken
      .filter((t) => t.length > 1 && !t.startsWith("<"))
      .sort((a, b) => usage.get(a) - usage.get(b));
    const removeCount = Math.min(removable.length, this.vocab.size - targetSize);
    const removed = new Set(removable.slice(0, removeCount));
    const kept = this.vocab.idToToken.filter((t) => !removed.has(t));
    const vocab = new Vocabulary({ specials: false });
    for (const token of kept) vocab.add(token);
    this.vocab = vocab;
    for (const token of removed) this.scores.delete(token);
    return this;
  }
  encodeWord(word) {
    const normalized = this.lowercase ? word.toLowerCase() : word;
    const n = normalized.length;
    const best = new Array(n + 1).fill(-Infinity);
    const back = new Array(n + 1).fill(-1);
    best[0] = 0;
    for (let i = 0; i < n; i++) {
      if (best[i] === -Infinity) continue;
      for (let len = 1; len <= Math.min(this.maxPieceLength, n - i); len++) {
        const piece = normalized.slice(i, i + len);
        if (!this.vocab.has(piece)) continue;
        const score = best[i] + (this.scores.get(piece) ?? -10);
        if (score > best[i + len]) {
          best[i + len] = score;
          back[i + len] = i;
        }
      }
    }
    if (back[n] === -1 && n > 0) return [this.vocab.unkToken];
    const pieces = [];
    let pos = n;
    while (pos > 0) {
      const prev = back[pos];
      pieces.unshift(normalized.slice(prev, pos));
      pos = prev;
    }
    return pieces;
  }
  tokenize(text) {
    const pieces = [];
    for (const word of tokenizeWords(text, { lowercase: this.lowercase })) {
      pieces.push(...this.encodeWord(word));
    }
    return pieces;
  }
  encode(text, options = {}) {
    return this.vocab.encode(this.tokenize(text), options);
  }
  decode(ids) {
    const pieces = this.vocab.decode(ids);
    return pieces.join(" ");
  }
  toJSON() {
    return {
      type: "unigram",
      lowercase: this.lowercase,
      maxPieceLength: this.maxPieceLength,
      scores: Object.fromEntries(this.scores),
      vocab: this.vocab.toJSON(),
    };
  }
  static fromJSON(data) {
    const tok = new UnigramTokenizer(data);
    tok.scores = new Map(Object.entries(data.scores || {}));
    tok.vocab = Vocabulary.fromJSON(data.vocab);
    return tok;
  }
}
export function createTokenizer(type, options = {}) {
  if (type === "bpe") return new BPETokenizer(options);
  if (type === "wordpiece") return new WordPieceTokenizer(options);
  if (type === "unigram") return new UnigramTokenizer(options);
  if (type === "char") return new CharTokenizer(options);
  if (type === "whitespace") return new WhitespaceTokenizer(options);
  return new RegexTokenizer(options);
}
export function tokenizerFromJSON(data) {
  if (data.type === "bpe") return BPETokenizer.fromJSON(data);
  if (data.type === "wordpiece") return WordPieceTokenizer.fromJSON(data);
  if (data.type === "unigram") return UnigramTokenizer.fromJSON(data);
  if (data.type === "char") return CharTokenizer.fromJSON(data);
  if (data.type === "whitespace") return WhitespaceTokenizer.fromJSON(data);
  return RegexTokenizer.fromJSON(data);
}
export function fertility(tokenizer, corpus) {
  let pieces = 0;
  let words = 0;
  for (const doc of corpus) {
    pieces += tokenizer.tokenize(doc).length;
    words += tokenizeWords(doc).length;
  }
  return words ? pieces / words : 0;
}
export function unknownRate(tokenizer, corpus) {
  let total = 0;
  let unknown = 0;
  for (const doc of corpus) {
    for (const piece of tokenizer.tokenize(doc)) {
      total++;
      if (piece === "<unk>") unknown++;
    }
  }
  return total ? unknown / total : 0;
}
export function normalizeForTokenizer(text) {
  return normalizeText(text, { stripDiacritics: false });
}
