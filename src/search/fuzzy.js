import { normalizeTerm, ngrams } from './tokenizer.js';
export function levenshtein(a, b, maxDistance = Infinity) {
  const s = String(a);
  const t = String(b);
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  if (Math.abs(s.length - t.length) > maxDistance) return maxDistance + 1;
  let prev = new Array(t.length + 1);
  let curr = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[t.length];
}
export function damerauLevenshtein(a, b) {
  const s = String(a);
  const t = String(b);
  const rows = s.length + 1;
  const cols = t.length + 1;
  const d = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i][0] = i;
  for (let j = 0; j < cols; j++) d[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + cost);
      }
    }
  }
  return d[s.length][t.length];
}
export function jaro(a, b) {
  const s = String(a);
  const t = String(b);
  if (s === t) return 1;
  if (!s.length || !t.length) return 0;
  const matchDistance = Math.max(Math.floor(Math.max(s.length, t.length) / 2) - 1, 0);
  const sMatches = new Array(s.length).fill(false);
  const tMatches = new Array(t.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, t.length);
    for (let j = start; j < end; j++) {
      if (!tMatches[j] && s[i] === t[j]) {
        sMatches[i] = true;
        tMatches[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    if (!sMatches[i]) continue;
    while (!tMatches[k]) k++;
    if (s[i] !== t[k]) transpositions++;
    k++;
  }
  const m = matches;
  return (m / s.length + m / t.length + (m - transpositions / 2) / m) / 3;
}
export function jaroWinkler(a, b, prefixWeight = 0.1) {
  const j = jaro(a, b);
  let prefix = 0;
  const limit = Math.min(4, String(a).length, String(b).length);
  while (prefix < limit && String(a)[prefix] === String(b)[prefix]) prefix++;
  return j + prefix * prefixWeight * (1 - j);
}
export function trigramSimilarity(a, b) {
  const gramsA = new Set(ngrams(a, 3));
  const gramsB = new Set(ngrams(b, 3));
  let intersection = 0;
  for (const gram of gramsA) if (gramsB.has(gram)) intersection++;
  const union = gramsA.size + gramsB.size - intersection;
  return union === 0 ? 1 : intersection / union;
}
export function diceCoefficient(a, b) {
  const gramsA = new Set(ngrams(a, 2));
  const gramsB = new Set(ngrams(b, 2));
  let intersection = 0;
  for (const gram of gramsA) if (gramsB.has(gram)) intersection++;
  const total = gramsA.size + gramsB.size;
  return total === 0 ? 1 : (2 * intersection) / total;
}
export function longestCommonSubsequence(a, b) {
  const s = String(a);
  const t = String(b);
  let prev = new Array(t.length + 1).fill(0);
  for (let i = 1; i <= s.length; i++) {
    const curr = new Array(t.length + 1).fill(0);
    for (let j = 1; j <= t.length; j++) {
      curr[j] = s[i - 1] === t[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], curr[j - 1]);
    }
    prev = curr;
  }
  return prev[t.length];
}
export function defaultMaxDistance(term) {
  const len = normalizeTerm(term).length;
  if (len <= 3) return 0;
  if (len <= 5) return 1;
  if (len <= 8) return 2;
  return 3;
}
export class TrigramIndex {
  constructor() {
    this.gramToTerms = new Map();
    this.termGrams = new Map();
  }
  add(term) {
    const clean = normalizeTerm(term);
    if (!clean || this.termGrams.has(clean)) return;
    const grams = ngrams(clean, 3);
    this.termGrams.set(clean, grams);
    for (const gram of grams) {
      if (!this.gramToTerms.has(gram)) this.gramToTerms.set(gram, new Set());
      this.gramToTerms.get(gram).add(clean);
    }
  }
  addAll(terms) {
    for (const term of terms) this.add(term);
  }
  remove(term) {
    const clean = normalizeTerm(term);
    const grams = this.termGrams.get(clean);
    if (!grams) return false;
    for (const gram of grams) {
      const set = this.gramToTerms.get(gram);
      if (set) {
        set.delete(clean);
        if (!set.size) this.gramToTerms.delete(gram);
      }
    }
    this.termGrams.delete(clean);
    return true;
  }
  candidates(term, limit = 200) {
    const clean = normalizeTerm(term);
    const counts = new Map();
    for (const gram of ngrams(clean, 3)) {
      const set = this.gramToTerms.get(gram);
      if (!set) continue;
      for (const candidate of set) {
        counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([candidate, overlap]) => ({ term: candidate, overlap }));
  }
  get size() {
    return this.termGrams.size;
  }
  clear() {
    this.gramToTerms.clear();
    this.termGrams.clear();
  }
}
export function findFuzzyMatches(term, vocabulary, options = {}) {
  const clean = normalizeTerm(term);
  const maxDistance = options.maxDistance ?? defaultMaxDistance(clean);
  const limit = options.limit ?? 10;
  const minSimilarity = options.minSimilarity ?? 0;
  const frequencies = options.frequencies ?? null;
  let candidates;
  if (options.trigramIndex instanceof TrigramIndex && vocabulary.length > 500) {
    candidates = options.trigramIndex.candidates(clean, 500).map((c) => c.term);
    if (!candidates.includes(clean) && vocabulary.includes(clean)) candidates.push(clean);
  } else {
    candidates = vocabulary;
  }
  const results = [];
  for (const rawCandidate of candidates) {
    const candidate = normalizeTerm(rawCandidate);
    if (!candidate) continue;
    if (Math.abs(candidate.length - clean.length) > maxDistance + 1) continue;
    const distance = damerauLevenshtein(clean, candidate);
    if (distance > maxDistance) continue;
    const similarity = trigramSimilarity(clean, candidate);
    if (similarity < minSimilarity && distance !== 0) continue;
    const frequency = frequencies?.get?.(candidate) ?? frequencies?.[candidate] ?? 1;
    const score = (1 / (1 + distance)) * (0.6 + 0.4 * similarity)
      * (1 + Math.log1p(frequency) / 20);
    results.push({ term: candidate, distance, similarity, frequency, score });
  }
  results.sort((a, b) => a.distance - b.distance || b.score - a.score);
  return results.slice(0, limit);
}
export function expandPrefix(prefix, vocabulary, options = {}) {
  const clean = normalizeTerm(prefix);
  const limit = options.limit ?? 50;
  const frequencies = options.frequencies ?? null;
  const matches = [];
  for (const raw of vocabulary) {
    const term = normalizeTerm(raw);
    if (term.startsWith(clean)) {
      const frequency = frequencies?.get?.(term) ?? frequencies?.[term] ?? 1;
      matches.push({ term, frequency, exact: term === clean });
    }
  }
  matches.sort((a, b) => Number(b.exact) - Number(a.exact)
    || b.frequency - a.frequency || a.term.length - b.term.length);
  return matches.slice(0, limit);
}
export function expandWildcard(pattern, vocabulary, options = {}) {
  const clean = normalizeTerm(pattern.replace(/\*/g, ''));
  const hasLeading = pattern.startsWith('*');
  const hasTrailing = pattern.endsWith('*');
  const limit = options.limit ?? 50;
  const matches = [];
  for (const raw of vocabulary) {
    const term = normalizeTerm(raw);
    let ok;
    if (hasLeading && hasTrailing) ok = term.includes(clean);
    else if (hasLeading) ok = term.endsWith(clean);
    else if (hasTrailing) ok = term.startsWith(clean);
    else ok = term === clean;
    if (ok) matches.push({ term, frequency: 1 });
  }
  return matches.slice(0, limit);
}
export function soundex(word) {
  const clean = normalizeTerm(word).toUpperCase();
  if (!clean) return '';
  const codes = {
    B: '1', F: '1', P: '1', V: '1', C: '2', G: '2', J: '2', K: '2', Q: '2',
    S: '2', X: '2', Z: '2', D: '3', T: '3', L: '4', M: '5', N: '5', R: '6',
  };
  let result = clean[0];
  let prevCode = codes[clean[0]] ?? '';
  for (let i = 1; i < clean.length && result.length < 4; i++) {
    const code = codes[clean[i]] ?? '';
    if (code && code !== prevCode) result += code;
    if (!'HW'.includes(clean[i])) prevCode = code;
  }
  return result.padEnd(4, '0');
}
export function phoneticMatches(term, vocabulary, limit = 10) {
  const code = soundex(term);
  const matches = [];
  for (const candidate of vocabulary) {
    if (soundex(candidate) === code) matches.push(candidate);
    if (matches.length >= limit) break;
  }
  return matches;
}
export function keyboardDistancePenalty(a, b) {
  const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  const pos = (ch) => {
    for (let r = 0; r < rows.length; r++) {
      const c = rows[r].indexOf(ch);
      if (c >= 0) return [r, c];
    }
    return null;
  };
  const pa = pos(a);
  const pb = pos(b);
  if (!pa || !pb) return 1;
  return Math.abs(pa[0] - pb[0]) + Math.abs(pa[1] - pb[1]) * 0.5;
}
export function spellCandidates(term, vocabulary, options = {}) {
  const clean = normalizeTerm(term);
  const maxDistance = options.maxDistance ?? Math.max(2, defaultMaxDistance(clean));
  const fuzzy = findFuzzyMatches(clean, vocabulary, {
    ...options, maxDistance, limit: options.limit ?? 10,
  });
  return fuzzy.map((entry) => ({
    ...entry,
    jaroWinkler: jaroWinkler(clean, entry.term),
    combined: entry.score * 0.7 + jaroWinkler(clean, entry.term) * 0.3,
  })).sort((a, b) => b.combined - a.combined);
}
