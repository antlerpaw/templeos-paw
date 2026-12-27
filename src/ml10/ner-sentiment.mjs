import {
  Counter, normalizeText, stripDiacritics, tokenizeWords,
} from "./core.mjs";

export const SENTIMENT_EN = {
  good: 2, great: 3, excellent: 4, amazing: 4, wonderful: 4, fantastic: 4,
  brilliant: 3, lovely: 3, happy: 3, love: 3, loved: 3, enjoy: 2, enjoyed: 2,
  best: 3, beautiful: 3, perfect: 4, awesome: 4, nice: 2, pleasant: 2,
  glad: 2, pleased: 2, satisfied: 2, recommend: 2, fast: 1, easy: 1,
  helpful: 2, friendly: 2, clean: 1, comfortable: 2, delicious: 3, fun: 2,
  interesting: 1, impressive: 3, superb: 4, outstanding: 4, delightful: 3,
  bad: -2, terrible: -4, awful: -4, horrible: -4, worst: -3, hate: -3,
  hated: -3, poor: -2, disappointing: -3, disappointed: -3, sad: -2,
  angry: -2, ugly: -2, boring: -2, slow: -1, difficult: -1, hard: -1,
  broken: -3, useless: -3, annoying: -2, frustrating: -3, dirty: -2,
  rude: -2, expensive: -1, cheap: -1, weak: -1, fail: -2, failed: -2,
  failure: -2, problem: -1, problems: -1, wrong: -2, disgusting: -4,
  dreadful: -4, mediocre: -1, okay: 0.5, fine: 0.5, decent: 1,
};
export const SENTIMENT_PL = {
  dobry: 2, dobra: 2, dobre: 2, świetny: 4, świetna: 4, świetne: 4,
  doskonały: 4, doskonała: 4, wspaniały: 4, wspaniała: 4, cudowny: 4,
  piękny: 3, piękna: 3, szczęśliwy: 3, szczęśliwa: 3, kocham: 3,
  uwielbiam: 3, lubię: 2, podoba: 2, najlepszy: 3, najlepsza: 3,
  miły: 2, miła: 2, przyjemny: 2, przyjemna: 2, zadowolony: 2,
  zadowolona: 2, polecam: 2, szybki: 1, szybka: 1, łatwy: 1, łatwa: 1,
  pomocny: 2, pomocna: 2, czysty: 1, czysta: 1, wygodny: 2, wygodna: 2,
  smaczny: 3, smaczna: 3, smaczne: 3, pyszny: 3, pyszna: 3, pyszne: 3, ciekawy: 1, ciekawa: 1,
  imponujący: 3, fantastyczny: 4, fantastyczna: 4, super: 3, fajny: 2,
  fajna: 2, genialny: 4, genialna: 4, rewelacyjny: 4, uroczy: 3,
  zły: -2, zła: -2, złe: -2, okropny: -4, okropna: -4, straszny: -4,
  straszna: -4, najgorszy: -3, najgorsza: -3, nienawidzę: -3, słaby: -2,
  słaba: -2, rozczarowujący: -3, rozczarowana: -3, rozczarowany: -3,
  smutny: -2, smutna: -2, zły_: -2, brzydki: -2, brzydka: -2, nudny: -2,
  nudna: -2, wolny: -1, wolna: -1, trudny: -1, trudna: -1, zepsuty: -3,
  zepsuta: -3, bezużyteczny: -3, denerwujący: -2, frustrujący: -3,
  brudny: -2, brudna: -2, niemiły: -2, niemiła: -2, drogi: -1, droga: -1,
  tani: -1, tania: -1, porażka: -2, problem: -1, problemy: -1,
  obrzydliwy: -4, obrzydliwa: -4, przeciętny: -1, koszmarny: -4,
  koszmarna: -4, tragiczny: -4, tragiczna: -4, beznadziejny: -4,
};
const NEGATIONS = new Set([
  "not", "no", "never", "n't", "cannot", "can't", "don't", "doesn't", "didn't",
  "isn't", "aren't", "wasn't", "won't", "without",
  "nie", "nigdy", "żaden", "żadna", "żadne", "bez", "ani",
]);
const INTENSIFIERS = {
  very: 1.5, really: 1.4, extremely: 2, incredibly: 1.8, absolutely: 1.7,
  so: 1.3, quite: 1.2, slightly: 0.6, somewhat: 0.7, barely: 0.5,
  bardzo: 1.5, naprawdę: 1.4, niezwykle: 1.8, absolutnie: 1.7, tak: 1.2,
  dość: 1.1, trochę: 0.7, lekko: 0.6, ogromnie: 1.8, strasznie: 1.6,
};
const EMOJI_SENTIMENT = {
  "😀": 2, "😁": 2, "😂": 2, "😍": 3, "🥰": 3, "😊": 2, "🙂": 1,
  "😢": -2, "😭": -3, "😡": -3, "🤬": -3, "😞": -2, "🙁": -1,
  "❤️": 3, "💔": -3, "👍": 2, "👎": -2, "🔥": 2, "💩": -3,
};
export class SentimentAnalyzer {
  constructor(options = {}) {
    this.lexicon = { ...SENTIMENT_EN, ...SENTIMENT_PL, ...(options.lexicon || {}) };
    this.negationWindow = options.negationWindow ?? 3;
  }
  analyze(text) {
    const raw = String(text);
    const tokens = tokenizeWords(raw);
    let score = 0;
    let positive = 0;
    let negative = 0;
    const hits = [];
    let negationRemaining = 0;
    let multiplier = 1;
    tokens.forEach((token, i) => {
      if (NEGATIONS.has(token)) {
        negationRemaining = this.negationWindow;
        return;
      }
      if (INTENSIFIERS[token]) {
        multiplier = INTENSIFIERS[token];
        return;
      }
      const base = this.lexicon[token] ?? this.lexicon[stripDiacritics(token)];
      if (base !== undefined) {
        let value = base * multiplier;
        if (negationRemaining > 0) value = -value * 0.9;
        score += value;
        if (value > 0) positive += value;
        else negative += -value;
        hits.push({ token, index: i, value, negated: negationRemaining > 0 });
      }
      multiplier = 1;
      if (negationRemaining > 0) negationRemaining--;
    });
    for (const [emoji, value] of Object.entries(EMOJI_SENTIMENT)) {
      const occurrences = raw.split(emoji).length - 1;
      if (occurrences) {
        score += value * occurrences;
        if (value > 0) positive += value * occurrences;
        else negative += -value * occurrences;
        hits.push({ token: emoji, value: value * occurrences, emoji: true });
      }
    }
    const exclamations = (raw.match(/!/g) || []).length;
    if (score !== 0) score *= 1 + Math.min(exclamations, 3) * 0.1;
    const comparative = tokens.length ? score / Math.sqrt(tokens.length) : 0;
    const label = comparative > 0.3 ? "positive" : comparative < -0.3 ? "negative" : "neutral";
    const magnitude = positive + negative;
    return {
      score,
      comparative,
      label,
      positive,
      negative,
      confidence: magnitude ? Math.min(1, Math.abs(score) / magnitude) : 0,
      hits,
      tokens: tokens.length,
    };
  }
  analyzeBatch(texts) {
    return texts.map((text) => this.analyze(text));
  }
  aspectSentiment(text, aspects) {
    const sentences = String(text).split(/[.!?;]+/).map((s) => s.trim()).filter(Boolean);
    const result = {};
    for (const aspect of aspects) {
      const relevant = sentences.filter((s) => normalizeText(s).includes(normalizeText(aspect)));
      if (!relevant.length) {
        result[aspect] = { label: "neutral", score: 0, mentions: 0 };
        continue;
      }
      const analyses = relevant.map((s) => this.analyze(s));
      const score = analyses.reduce((sum, a) => sum + a.comparative, 0) / analyses.length;
      result[aspect] = {
        label: score > 0.3 ? "positive" : score < -0.3 ? "negative" : "neutral",
        score,
        mentions: relevant.length,
      };
    }
    return result;
  }
  addWords(words) {
    Object.assign(this.lexicon, words);
    return this;
  }
}
export function detectLanguage(text) {
  const normalized = normalizeText(text);
  const tokens = tokenizeWords(normalized);
  const polishChars = (String(text).match(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g) || []).length;
  const polishWords = tokens.filter((t) =>
    ["i", "nie", "się", "to", "na", "jest", "z", "do", "w", "jak", "ale", "że", "po", "za", "dla"].includes(t),
  ).length;
  const englishWords = tokens.filter((t) =>
    ["the", "and", "is", "to", "of", "in", "a", "that", "it", "was", "for", "on", "are", "with"].includes(t),
  ).length;
  const polishScore = polishChars * 3 + polishWords * 2;
  const englishScore = englishWords * 2;
  if (!polishScore && !englishScore) return { language: "unknown", confidence: 0, scores: { pl: 0, en: 0 } };
  const language = polishScore >= englishScore ? "pl" : "en";
  const total = polishScore + englishScore;
  return {
    language,
    confidence: Math.max(polishScore, englishScore) / total,
    scores: { pl: polishScore, en: englishScore },
  };
}
const NER_PATTERNS = [
  { type: "EMAIL", regex: /[\w.+-]+@[\w-]+\.[\w.-]+/g },
  { type: "URL", regex: /https?:\/\/[^\s)]+|www\.[^\s)]+/g },
  { type: "PHONE", regex: /(?:\+48\s?)?(?:\d{3}[\s-]){2}\d{3}|\+\d{1,3}[\s-]?\d{3}[\s-]?\d{3}[\s-]?\d{3,4}/g },
  { type: "DATE", regex: /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d{1,2}\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia|january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/gi },
  { type: "TIME", regex: /\b\d{1,2}:\d{2}(?::\d{2})?\b/g },
  { type: "MONEY", regex: /\b\d+(?:[.,]\d{2})?\s*(?:zł|pln|eur|usd|gbp|€|\$|£)(?![\p{L}])|(?:€|\$|£)\s*\d+(?:[.,]\d{2})?/giu },
  { type: "PERCENT", regex: /\b\d+(?:[.,]\d+)?\s*%/g },
  { type: "NUMBER", regex: /\b\d+(?:[.,]\d+)?\b/g },
];
export const DEFAULT_GAZETTEER = {
  LOCATION: [
    "Warszawa", "Warszawie", "Kraków", "Krakowie", "Gdańsk", "Gdańsku", "Poznań", "Poznaniu", "Wrocław", "Wrocławiu", "Łódź", "Łodzi", "Szczecin",
    "Lublin", "Katowice", "Białystok", "Polska", "Niemcy", "Francja", "Anglia",
    "London", "Paris", "Berlin", "New York", "Tokyo", "Warsaw", "Poland",
  ],
  ORGANIZATION: [
    "Google", "Microsoft", "Apple", "Amazon", "Meta", "OpenAI", "Netflix",
    "Spotify", "GitHub", "Uniwersytet Warszawski", "Politechnika Warszawska",
  ],
  PERSON: [],
};
export class NERExtractor {
  constructor(options = {}) {
    this.gazetteer = options.gazetteer || DEFAULT_GAZETTEER;
    this.useCapitalized = options.useCapitalized !== false;
  }
  addGazetteer(type, entries) {
    if (!this.gazetteer[type]) this.gazetteer[type] = [];
    this.gazetteer[type].push(...entries);
    return this;
  }
  extract(text) {
    const entities = [];
    const occupied = [];
    const overlaps = (start, end) => occupied.some(([s, e]) => start < e && end > s);
    const add = (entity) => {
      if (overlaps(entity.start, entity.end)) return;
      entities.push(entity);
      occupied.push([entity.start, entity.end]);
    };
    for (const { type, regex } of NER_PATTERNS) {
      for (const match of String(text).matchAll(regex)) {
        add({ text: match[0], type, start: match.index, end: match.index + match[0].length, source: "pattern" });
      }
    }
    for (const [type, entries] of Object.entries(this.gazetteer)) {
      const sorted = [...entries].sort((a, b) => b.length - a.length);
      for (const entry of sorted) {
        const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
        for (const match of String(text).matchAll(regex)) {
          add({ text: match[0], type, start: match.index, end: match.index + match[0].length, source: "gazetteer" });
        }
      }
    }
    if (this.useCapitalized) {
      const regex = /(?<=\s|^)[\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+)+/gu;
      for (const match of String(text).matchAll(regex)) {
        add({
          text: match[0], type: "PERSON", start: match.index,
          end: match.index + match[0].length, source: "capitalized",
        });
      }
    }
    return entities.sort((a, b) => a.start - b.start);
  }
  extractByType(text) {
    const grouped = {};
    for (const entity of this.extract(text)) {
      if (!grouped[entity.type]) grouped[entity.type] = [];
      grouped[entity.type].push(entity);
    }
    return grouped;
  }
  toBIO(text) {
    const tokens = [];
    const regex = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu;
    for (const match of String(text).matchAll(regex)) {
      tokens.push({ token: match[0], start: match.index, end: match.index + match[0].length, tag: "O" });
    }
    for (const entity of this.extract(text)) {
      let first = true;
      for (const token of tokens) {
        if (token.start >= entity.start && token.end <= entity.end) {
          token.tag = `${first ? "B" : "I"}-${entity.type}`;
          first = false;
        }
      }
    }
    return tokens;
  }
  redact(text, replacement = "[REDACTED]") {
    let result = String(text);
    const entities = this.extract(text).sort((a, b) => b.start - a.start);
    for (const entity of entities) {
      const label = typeof replacement === "function" ? replacement(entity) : replacement;
      result = result.slice(0, entity.start) + label + result.slice(entity.end);
    }
    return result;
  }
}
export class HMMTagger {
  constructor(options = {}) {
    this.alpha = options.alpha ?? 0.1;
    this.tags = [];
    this.transition = new Map();
    this.emission = new Map();
    this.initial = new Map();
    this.vocab = new Set();
  }
  train(taggedSentences) {
    const tagCounts = new Counter();
    const transitionCounts = new Map();
    const emissionCounts = new Map();
    const initialCounts = new Counter();
    for (const sentence of taggedSentences) {
      sentence.forEach(([word, tag], i) => {
        this.vocab.add(word.toLowerCase());
        tagCounts.increment(tag);
        if (i === 0) initialCounts.increment(tag);
        if (!emissionCounts.has(tag)) emissionCounts.set(tag, new Counter());
        emissionCounts.get(tag).increment(word.toLowerCase());
        if (i > 0) {
          const prev = sentence[i - 1][1];
          if (!transitionCounts.has(prev)) transitionCounts.set(prev, new Counter());
          transitionCounts.get(prev).increment(tag);
        }
      });
    }
    this.tags = tagCounts.keys();
    const totalSentences = taggedSentences.length || 1;
    for (const tag of this.tags) {
      this.initial.set(tag, Math.log((initialCounts.get(tag) + this.alpha) / (totalSentences + this.alpha * this.tags.length)));
      const transitions = transitionCounts.get(tag) || new Counter();
      const transitionTotal = transitions.total();
      const row = new Map();
      for (const next of this.tags) {
        row.set(next, Math.log((transitions.get(next) + this.alpha) / (transitionTotal + this.alpha * this.tags.length)));
      }
      this.transition.set(tag, row);
      const emissions = emissionCounts.get(tag) || new Counter();
      const emissionTotal = emissions.total();
      const emissionRow = new Map();
      for (const [word, count] of emissions.entries()) {
        emissionRow.set(word, Math.log((count + this.alpha) / (emissionTotal + this.alpha * (this.vocab.size + 1))));
      }
      emissionRow.set("<unk>", Math.log(this.alpha / (emissionTotal + this.alpha * (this.vocab.size + 1))));
      this.emission.set(tag, emissionRow);
    }
    return this;
  }
  emissionLogProb(tag, word) {
    const row = this.emission.get(tag);
    if (!row) return Math.log(1e-10);
    return row.get(word.toLowerCase()) ?? row.get("<unk>") ?? Math.log(1e-10);
  }
  tag(tokens) {
    if (!tokens.length || !this.tags.length) return [];
    const dp = [];
    const back = [];
    const first = new Map();
    for (const tag of this.tags) {
      first.set(tag, (this.initial.get(tag) || -10) + this.emissionLogProb(tag, tokens[0]));
    }
    dp.push(first);
    back.push(new Map());
    for (let i = 1; i < tokens.length; i++) {
      const current = new Map();
      const currentBack = new Map();
      for (const tag of this.tags) {
        let bestScore = -Infinity;
        let bestPrev = this.tags[0];
        for (const prev of this.tags) {
          const score = dp[i - 1].get(prev) + (this.transition.get(prev)?.get(tag) || -10);
          if (score > bestScore) {
            bestScore = score;
            bestPrev = prev;
          }
        }
        current.set(tag, bestScore + this.emissionLogProb(tag, tokens[i]));
        currentBack.set(tag, bestPrev);
      }
      dp.push(current);
      back.push(currentBack);
    }
    let bestTag = this.tags[0];
    let bestScore = -Infinity;
    for (const tag of this.tags) {
      if (dp[dp.length - 1].get(tag) > bestScore) {
        bestScore = dp[dp.length - 1].get(tag);
        bestTag = tag;
      }
    }
    const result = [bestTag];
    for (let i = tokens.length - 1; i > 0; i--) {
      bestTag = back[i].get(bestTag);
      result.unshift(bestTag);
    }
    return tokens.map((token, i) => ({ token, tag: result[i] }));
  }
  tagText(text) {
    return this.tag(tokenizeWords(text, { lowercase: false, keepPunctuation: true }));
  }
  accuracy(taggedSentences) {
    let correct = 0;
    let total = 0;
    for (const sentence of taggedSentences) {
      const predicted = this.tag(sentence.map(([word]) => word));
      predicted.forEach((item, i) => {
        total++;
        if (item.tag === sentence[i][1]) correct++;
      });
    }
    return total ? correct / total : 0;
  }
  toJSON() {
    return {
      alpha: this.alpha,
      tags: this.tags,
      vocab: [...this.vocab],
      initial: Object.fromEntries(this.initial),
      transition: Object.fromEntries([...this.transition].map(([k, v]) => [k, Object.fromEntries(v)])),
      emission: Object.fromEntries([...this.emission].map(([k, v]) => [k, Object.fromEntries(v)])),
    };
  }
  static fromJSON(data) {
    const tagger = new HMMTagger(data);
    tagger.tags = data.tags;
    tagger.vocab = new Set(data.vocab);
    tagger.initial = new Map(Object.entries(data.initial));
    tagger.transition = new Map(Object.entries(data.transition).map(([k, v]) => [k, new Map(Object.entries(v))]));
    tagger.emission = new Map(Object.entries(data.emission).map(([k, v]) => [k, new Map(Object.entries(v))]));
    return tagger;
  }
}
const POS_RULES_EN = [
  [/^(the|a|an|this|that|these|those)$/, "DET"],
  [/^(i|you|he|she|it|we|they|me|him|her|us|them)$/, "PRON"],
  [/^(in|on|at|by|for|with|to|from|of|about|under|over)$/, "ADP"],
  [/^(and|or|but|so|because|if|when|while)$/, "CONJ"],
  [/^(is|are|was|were|be|been|has|have|had|do|does|did|will|would|can|could)$/, "AUX"],
  [/ly$/, "ADV"],
  [/(ing|ed)$/, "VERB"],
  [/(ous|ful|less|able|ible|ive|al|ic)$/, "ADJ"],
  [/^\d+$/, "NUM"],
];
const POS_RULES_PL = [
  [/^(i|a|ale|lub|czy|że|bo|więc|jednak)$/, "CONJ"],
  [/^(w|na|z|do|od|po|za|przy|dla|o|u|pod|nad|przed)$/, "ADP"],
  [/^(ja|ty|on|ona|ono|my|wy|oni|one|się|mnie|cię|go|ją)$/, "PRON"],
  [/^(jest|są|był|była|było|będzie|ma|mają)$/, "AUX"],
  [/(nie|wie|dnie)$/, "ADV"],
  [/(ować|ywać|iwać|ać|eć|ić|yć|uje|uję|asz|esz)$/, "VERB"],
  [/(owy|owa|owe|ny|na|ne|ski|ska|skie|cki|cka)$/, "ADJ"],
  [/^\d+$/, "NUM"],
];
export function ruleBasedPOSTag(text, lang = null) {
  const detected = lang || detectLanguage(text).language;
  const rules = detected === "pl" ? POS_RULES_PL : POS_RULES_EN;
  const tokens = tokenizeWords(text, { lowercase: false, keepPunctuation: true });
  return tokens.map((token, i) => {
    const lower = token.toLowerCase();
    if (/^[^\p{L}\p{N}]$/u.test(token)) return { token, tag: "PUNCT" };
    for (const [regex, tag] of rules) {
      if (regex.test(lower)) return { token, tag };
    }
    if (i > 0 && /^[\p{Lu}]/u.test(token)) return { token, tag: "PROPN" };
    return { token, tag: "NOUN" };
  });
}
export function extractKeywordsByPOS(text, lang = null) {
  return ruleBasedPOSTag(text, lang)
    .filter((item) => ["NOUN", "PROPN", "ADJ"].includes(item.tag))
    .map((item) => item.token.toLowerCase());
}
