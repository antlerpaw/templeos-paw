const SPACE_MARK = 'Ġ';
const NEWLINE_MARK = 'Ċ';
export function preTokenize(text) {
  const words = [];
  let current = '';
  for (const char of String(text)) {
    if (char === ' ') {
      if (current.length > 0) {
        words.push(current);
      }
      current = SPACE_MARK;
    } else if (char === '\n') {
      if (current.length > 0) {
        words.push(current);
      }
      words.push(NEWLINE_MARK);
      current = '';
    } else if (char === '\t') {
      if (current.length > 0) {
        words.push(current);
      }
      words.push('ĉ');
      current = '';
    } else {
      current += char;
    }
  }
  if (current.length > 0) {
    words.push(current);
  }
  return words;
}
export function wordFrequencies(texts) {
  const frequencies = new Map();
  for (const text of texts) {
    for (const word of preTokenize(text)) {
      frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
    }
  }
  return frequencies;
}
function pairKey(a, b) {
  return `${a}\u0001${b}`;
}
function countPairs(splits, frequencies) {
  const counts = new Map();
  for (const [word, symbols] of splits) {
    const frequency = frequencies.get(word);
    for (let i = 0; i + 1 < symbols.length; i++) {
      const key = pairKey(symbols[i], symbols[i + 1]);
      counts.set(key, (counts.get(key) ?? 0) + frequency);
    }
  }
  return counts;
}
function applyMergeToSymbols(symbols, first, second) {
  const merged = first + second;
  const out = [];
  let i = 0;
  while (i < symbols.length) {
    if (i + 1 < symbols.length && symbols[i] === first && symbols[i + 1] === second) {
      out.push(merged);
      i += 2;
    } else {
      out.push(symbols[i]);
      i += 1;
    }
  }
  return out;
}
export class BPETokenizer {
  constructor() {
    this.vocab = new Map();
    this.idToToken = [];
    this.merges = [];
    this.mergeRanks = new Map();
    this.specialTokens = new Map();
    this.unkToken = '<unk>';
    this.trained = false;
  }
  addToken(token) {
    if (this.vocab.has(token)) {
      return this.vocab.get(token);
    }
    const id = this.idToToken.length;
    this.vocab.set(token, id);
    this.idToToken.push(token);
    return id;
  }
  addSpecialToken(token) {
    const id = this.addToken(token);
    this.specialTokens.set(token, id);
    return id;
  }
  get vocabSize() {
    return this.idToToken.length;
  }
  train(texts, targetVocabSize, options = {}) {
    const corpus = Array.isArray(texts) ? texts : [texts];
    if (corpus.length === 0 || corpus.every((text) => text.length === 0)) {
      throw new RangeError('BPE training corpus must be non-empty');
    }
    this.vocab = new Map();
    this.idToToken = [];
    this.merges = [];
    this.mergeRanks = new Map();
    this.specialTokens = new Map();
    this.addSpecialToken(this.unkToken);
    for (const special of options.specialTokens ?? ['<bos>', '<eos>', '<pad>']) {
      this.addSpecialToken(special);
    }
    const frequencies = wordFrequencies(corpus);
    const splits = new Map();
    const alphabet = new Set();
    for (const word of frequencies.keys()) {
      const symbols = Array.from(word);
      splits.set(word, symbols);
      for (const symbol of symbols) {
        alphabet.add(symbol);
      }
    }
    alphabet.add(SPACE_MARK);
    alphabet.add(NEWLINE_MARK);
    alphabet.add('ĉ');
    for (const symbol of Array.from(alphabet).sort()) {
      this.addToken(symbol);
    }
    const minFrequency = options.minPairFrequency ?? 2;
    while (this.vocabSize < targetVocabSize) {
      const counts = countPairs(splits, frequencies);
      let bestKey = null;
      let bestCount = 0;
      for (const [key, count] of counts) {
        if (count > bestCount || (count === bestCount && bestKey !== null && key < bestKey)) {
          bestKey = key;
          bestCount = count;
        }
      }
      if (bestKey === null || bestCount < minFrequency) {
        break;
      }
      const separator = bestKey.indexOf('\u0001');
      const first = bestKey.slice(0, separator);
      const second = bestKey.slice(separator + 1);
      const merged = first + second;
      this.mergeRanks.set(pairKey(first, second), this.merges.length);
      this.merges.push([first, second]);
      this.addToken(merged);
      for (const [word, symbols] of splits) {
        splits.set(word, applyMergeToSymbols(symbols, first, second));
      }
    }
    this.trained = true;
    return this;
  }
  encodeWord(word) {
    let symbols = Array.from(word);
    if (symbols.length === 0) {
      return [];
    }
    while (symbols.length > 1) {
      let bestRank = Infinity;
      let bestIndex = -1;
      for (let i = 0; i + 1 < symbols.length; i++) {
        const rank = this.mergeRanks.get(pairKey(symbols[i], symbols[i + 1]));
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestIndex = i;
        }
      }
      if (bestIndex === -1) {
        break;
      }
      const first = symbols[bestIndex];
      const second = symbols[bestIndex + 1];
      symbols = applyMergeToSymbols(symbols, first, second);
    }
    return symbols;
  }
  encode(text, options = {}) {
    if (!this.trained && this.vocabSize === 0) {
      throw new Error('tokenizer is not trained');
    }
    const ids = [];
    if (options.addBos && this.specialTokens.has('<bos>')) {
      ids.push(this.specialTokens.get('<bos>'));
    }
    for (const word of preTokenize(text)) {
      for (const symbol of this.encodeWord(word)) {
        const id = this.vocab.get(symbol);
        if (id === undefined) {
          ids.push(this.vocab.get(this.unkToken));
        } else {
          ids.push(id);
        }
      }
    }
    if (options.addEos && this.specialTokens.has('<eos>')) {
      ids.push(this.specialTokens.get('<eos>'));
    }
    return ids;
  }
  encodeTokens(text) {
    return this.encode(text).map((id) => this.idToToken[id]);
  }
  decode(ids, options = {}) {
    let text = '';
    for (const id of ids) {
      const token = this.idToToken[id];
      if (token === undefined) {
        throw new RangeError(`token id ${id} out of range`);
      }
      if (this.specialTokens.has(token) && !options.keepSpecial) {
        continue;
      }
      text += token;
    }
    return text.split(SPACE_MARK).join(' ').split(NEWLINE_MARK).join('\n').split('ĉ').join('\t');
  }
  tokenId(token) {
    return this.vocab.get(token);
  }
  idToken(id) {
    return this.idToToken[id];
  }
  compressionRatio(text) {
    const ids = this.encode(text);
    if (ids.length === 0) {
      return 0;
    }
    return Array.from(text).length / ids.length;
  }
  toJSON() {
    return {
      format: 'ml2-bpe',
      version: 1,
      vocab: Array.from(this.idToToken),
      merges: this.merges.map((pair) => [pair[0], pair[1]]),
      specialTokens: Array.from(this.specialTokens.keys()),
      unkToken: this.unkToken,
    };
  }
  static fromJSON(data) {
    if (!data || data.format !== 'ml2-bpe') {
      throw new TypeError('invalid BPE tokenizer payload');
    }
    const tokenizer = new BPETokenizer();
    tokenizer.unkToken = data.unkToken ?? '<unk>';
    for (const token of data.vocab) {
      tokenizer.addToken(token);
    }
    for (const special of data.specialTokens ?? []) {
      const id = tokenizer.vocab.get(special);
      if (id !== undefined) {
        tokenizer.specialTokens.set(special, id);
      }
    }
    tokenizer.merges = data.merges.map((pair) => [pair[0], pair[1]]);
    tokenizer.merges.forEach((pair, rank) => {
      tokenizer.mergeRanks.set(pairKey(pair[0], pair[1]), rank);
    });
    tokenizer.trained = true;
    return tokenizer;
  }
}
export function trainBPE(texts, vocabSize, options) {
  return new BPETokenizer().train(texts, vocabSize, options);
}
export class CharTokenizer {
  constructor(text) {
    const chars = Array.from(new Set(Array.from(text))).sort();
    this.vocab = new Map();
    this.idToToken = [];
    for (const char of chars) {
      this.vocab.set(char, this.idToToken.length);
      this.idToToken.push(char);
    }
  }
  get vocabSize() {
    return this.idToToken.length;
  }
  encode(text) {
    const ids = [];
    for (const char of Array.from(text)) {
      const id = this.vocab.get(char);
      if (id === undefined) {
        throw new RangeError(`unknown character ${JSON.stringify(char)}`);
      }
      ids.push(id);
    }
    return ids;
  }
  decode(ids) {
    return ids.map((id) => {
      const token = this.idToToken[id];
      if (token === undefined) {
        throw new RangeError(`token id ${id} out of range`);
      }
      return token;
    }).join('');
  }
}
export function byteEncode(text) {
  return Array.from(new TextEncoder().encode(text));
}
export function byteDecode(ids) {
  return new TextDecoder().decode(Uint8Array.from(ids));
}
