export class NGramLM {
  constructor(order = 3, options = {}) {
    if (!Number.isInteger(order) || order < 1 || order > 6) {
      throw new RangeError('n-gram order must be an integer in [1,6]');
    }
    this.order = order;
    this.discount = options.discount ?? 0.75;
    this.bos = options.bos ?? '<s>';
    this.eos = options.eos ?? '</s>';
    this.unk = options.unk ?? '<unk>';
    this.counts = new Map();
    this.contextCounts = new Map();
    this.vocabulary = new Set([this.bos, this.eos, this.unk]);
    this.totalTokens = 0;
    this.continuationCounts = new Map();
    this.seenBigrams = new Set();
  }
  key(tokens) {
    return tokens.join('\u0001');
  }
  normalizeToken(token) {
    return this.vocabulary.has(token) ? token : this.unk;
  }
  trainSentence(tokens) {
    const padded = [];
    for (let i = 0; i < this.order - 1; i++) {
      padded.push(this.bos);
    }
    for (const token of tokens) {
      padded.push(token);
      this.vocabulary.add(token);
    }
    padded.push(this.eos);
    this.totalTokens += tokens.length + 1;
    for (let n = 1; n <= this.order; n++) {
      for (let i = 0; i + n <= padded.length; i++) {
        const gram = padded.slice(i, i + n);
        const gramKey = this.key(gram);
        this.counts.set(gramKey, (this.counts.get(gramKey) ?? 0) + 1);
        if (n > 1) {
          const contextKey = this.key(gram.slice(0, n - 1));
          this.contextCounts.set(contextKey, (this.contextCounts.get(contextKey) ?? 0) + 1);
        }
        if (n === 2) {
          const bigramKey = this.key(gram);
          if (!this.seenBigrams.has(bigramKey)) {
            this.seenBigrams.add(bigramKey);
            const word = gram[1];
            this.continuationCounts.set(word, (this.continuationCounts.get(word) ?? 0) + 1);
          }
        }
      }
    }
    return this;
  }
  train(sentences) {
    for (const sentence of sentences) {
      const tokens = typeof sentence === 'string' ? tokenizeText(sentence) : sentence;
      this.trainSentence(tokens);
    }
    return this;
  }
  count(tokens) {
    return this.counts.get(this.key(tokens)) ?? 0;
  }
  contextCount(context) {
    if (context.length === 0) {
      return this.totalTokens;
    }
    return this.contextCounts.get(this.key(context)) ?? 0;
  }
  distinctFollowers(context) {
    const prefix = `${this.key(context)}\u0001`;
    let distinct = 0;
    for (const gramKey of this.counts.keys()) {
      if (gramKey.startsWith(prefix)) {
        const rest = gramKey.slice(prefix.length);
        if (!rest.includes('\u0001')) {
          distinct++;
        }
      }
    }
    return distinct;
  }
  probability(word, context = []) {
    const normalizedWord = this.normalizeToken(word);
    const trimmed = context.slice(-(this.order - 1)).map((token) => this.normalizeToken(token));
    return this.kneserNey(normalizedWord, trimmed);
  }
  kneserNey(word, context) {
    if (context.length === 0) {
      const continuation = this.continuationCounts.get(word) ?? 0;
      const totalContinuations = Math.max(this.seenBigrams.size, 1);
      const unigramCount = this.count([word]);
      const vocabSize = Math.max(this.vocabulary.size, 1);
      const continuationProb = continuation / totalContinuations;
      const addOneProb = (unigramCount + 1) / (this.totalTokens + vocabSize);
      return 0.7 * continuationProb + 0.3 * addOneProb;
    }
    const gramCount = this.count([...context, word]);
    const contextTotal = this.contextCount(context);
    if (contextTotal === 0) {
      return this.kneserNey(word, context.slice(1));
    }
    const discounted = Math.max(gramCount - this.discount, 0) / contextTotal;
    const distinct = this.distinctFollowers(context);
    const lambda = (this.discount * distinct) / contextTotal;
    const backoff = this.kneserNey(word, context.slice(1));
    return discounted + lambda * backoff;
  }
  logProbability(word, context = []) {
    const prob = this.probability(word, context);
    return Math.log(Math.max(prob, 1e-12));
  }
  scoreSentence(tokens) {
    const context = [];
    for (let i = 0; i < this.order - 1; i++) {
      context.push(this.bos);
    }
    let total = 0;
    for (const token of tokens) {
      total += this.logProbability(token, context);
      context.push(token);
    }
    total += this.logProbability(this.eos, context);
    return total;
  }
  perplexity(sentences) {
    let totalLog = 0;
    let totalCount = 0;
    for (const sentence of sentences) {
      const tokens = typeof sentence === 'string' ? tokenizeText(sentence) : sentence;
      totalLog += this.scoreSentence(tokens);
      totalCount += tokens.length + 1;
    }
    if (totalCount === 0) {
      throw new RangeError('perplexity requires tokens');
    }
    return Math.exp(-totalLog / totalCount);
  }
  predictNext(context, topK = 5) {
    const candidates = [];
    for (const word of this.vocabulary) {
      if (word === this.bos) {
        continue;
      }
      candidates.push({ word, probability: this.probability(word, context) });
    }
    candidates.sort((a, b) => b.probability - a.probability);
    return candidates.slice(0, topK);
  }
  generate(rng, maxLength = 20, startContext = []) {
    const context = [];
    for (let i = 0; i < this.order - 1; i++) {
      context.push(this.bos);
    }
    for (const token of startContext) {
      context.push(token);
    }
    const output = [...startContext];
    for (let step = 0; step < maxLength; step++) {
      const candidates = this.predictNext(context, this.vocabulary.size);
      const words = candidates.map((item) => item.word);
      const weights = candidates.map((item) => item.probability);
      const next = rng.weightedChoice(words, weights);
      if (next === this.eos) {
        break;
      }
      output.push(next);
      context.push(next);
    }
    return output;
  }
  toJSON() {
    return {
      order: this.order,
      discount: this.discount,
      bos: this.bos,
      eos: this.eos,
      unk: this.unk,
      vocabulary: Array.from(this.vocabulary),
      totalTokens: this.totalTokens,
      counts: Array.from(this.counts.entries()),
      contextCounts: Array.from(this.contextCounts.entries()),
      continuationCounts: Array.from(this.continuationCounts.entries()),
      seenBigrams: Array.from(this.seenBigrams),
    };
  }
  static fromJSON(data) {
    const lm = new NGramLM(data.order, data);
    lm.vocabulary = new Set(data.vocabulary);
    lm.totalTokens = data.totalTokens;
    lm.counts = new Map(data.counts);
    lm.contextCounts = new Map(data.contextCounts);
    lm.continuationCounts = new Map(data.continuationCounts);
    lm.seenBigrams = new Set(data.seenBigrams);
    return lm;
  }
}
export function tokenizeText(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0);
}
export class CharNGramLM extends NGramLM {
  constructor(order = 5, options = {}) {
    super(order, { bos: '^', eos: '$', unk: '?', ...options });
  }
  trainText(text) {
    return this.trainSentence(Array.from(text.toLowerCase()));
  }
  scoreText(text) {
    return this.scoreSentence(Array.from(text.toLowerCase()));
  }
}
export function interpolateLMs(models, weights) {
  if (models.length !== weights.length || models.length === 0) {
    throw new RangeError('interpolation length mismatch');
  }
  let totalWeight = 0;
  for (const weight of weights) {
    totalWeight += weight;
  }
  return {
    logProbability(word, context) {
      let prob = 0;
      for (let i = 0; i < models.length; i++) {
        prob += (weights[i] / totalWeight) * models[i].probability(word, context);
      }
      return Math.log(Math.max(prob, 1e-12));
    },
    scoreSentence(tokens) {
      let total = 0;
      const context = [];
      for (const token of tokens) {
        total += this.logProbability(token, context);
        context.push(token);
      }
      return total;
    },
  };
}
