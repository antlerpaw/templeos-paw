import { SparseVector, mean } from './linalg.mjs';
import { clamp } from './rng.mjs';
export const STOPWORDS = new Set(('the a an and or of to in is it for on with as at by from this that be are was were has have had not but they you he she we them his her their our your my me him us i if then than so such into over under between about after before when where which who whom what how all any both each few more most other some no nor only own same too very can will just should now').split(' '));
export function tokenize(text, { lowercase = true, minLength = 2, stopwords = true, stem = false } = {}) {
  let s = String(text ?? '');
  if (lowercase) s = s.toLowerCase();
  const raw = s.match(/[a-z0-9]+/g) ?? [];
  const out = [];
  for (let tok of raw) {
    if (tok.length < minLength) continue;
    if (stopwords && STOPWORDS.has(tok)) continue;
    if (stem) tok = stemWord(tok);
    out.push(tok);
  }
  return out;
}
export function stemWord(word) {
  let w = word;
  const rules = [
    [/ies$/, 'y'], [/sses$/, 'ss'], [/ing$/, ''], [/edly$/, ''], [/ed$/, ''],
    [/ly$/, ''], [/ment$/, ''], [/ness$/, ''], [/ful$/, ''], [/ous$/, ''],
    [/ive$/, ''], [/es$/, ''], [/s$/, ''],
  ];
  for (const [re, rep] of rules) {
    if (w.length > 4 && re.test(w)) { w = w.replace(re, rep); break; }
  }
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2]) w = w.slice(0, -1);
  return w;
}
export function ngrams(tokens, n = 2) {
  const out = [];
  for (let i = 0; i + n <= tokens.length; i++) out.push(tokens.slice(i, i + n).join('_'));
  return out;
}
export class TfidfVectorizer {
  constructor({ minDf = 1, maxDfRatio = 1, sublinearTf = true, ngramRange = [1, 1], stem = false, smoothIdf = true } = {}) {
    Object.assign(this, { minDf, maxDfRatio, sublinearTf, ngramRange, stem, smoothIdf });
    this.vocab = new Map();
    this.idf = new Map();
  }
  _tokens(doc) {
    const base = tokenize(doc, { stem: this.stem });
    const out = [];
    for (let n = this.ngramRange[0]; n <= this.ngramRange[1]; n++) {
      if (n === 1) out.push(...base);
      else out.push(...ngrams(base, n));
    }
    return out;
  }
  fit(documents) {
    const df = new Map();
    const tokenized = documents.map((d) => this._tokens(d));
    for (const toks of tokenized) {
      for (const tok of new Set(toks)) df.set(tok, (df.get(tok) ?? 0) + 1);
    }
    const N = documents.length;
    this.vocab = new Map();
    this.idf = new Map();
    for (const [tok, count] of df) {
      if (count < this.minDf) continue;
      if (count / N > this.maxDfRatio) continue;
      this.vocab.set(tok, this.vocab.size);
      this.idf.set(tok, this.smoothIdf ? Math.log((1 + N) / (1 + count)) + 1 : Math.log(N / count) + 1);
    }
    this.documentCount = N;
    this._df = df;
    return this;
  }
  transformOne(doc) {
    const toks = this._tokens(doc);
    const counts = new Map();
    for (const tok of toks) if (this.vocab.has(tok)) counts.set(tok, (counts.get(tok) ?? 0) + 1);
    const vec = new SparseVector();
    for (const [tok, count] of counts) {
      const tf = this.sublinearTf ? 1 + Math.log(count) : count / Math.max(1, toks.length);
      vec.set(tok, tf * (this.idf.get(tok) ?? 0));
    }
    return vec.normalize();
  }
  transform(documents) { return documents.map((d) => this.transformOne(d)); }
  fitTransform(documents) { this.fit(documents); return this.transform(documents); }
  topTerms(vec, k = 10) { return vec.topK(k).map(([term, weight]) => ({ term, weight })); }
  vocabulary() { return [...this.vocab.keys()]; }
  toJSON() {
    return {
      type: 'tfidf', minDf: this.minDf, maxDfRatio: this.maxDfRatio,
      sublinearTf: this.sublinearTf, ngramRange: this.ngramRange, stem: this.stem,
      vocab: [...this.vocab.keys()], idf: [...this.idf.entries()],
      documentCount: this.documentCount,
    };
  }
  static fromJSON(obj) {
    const v = new TfidfVectorizer(obj);
    v.vocab = new Map(obj.vocab.map((t, i) => [t, i]));
    v.idf = new Map(obj.idf);
    v.documentCount = obj.documentCount;
    return v;
  }
}
export class BM25 {
  constructor({ k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1; this.b = b;
  }
  fit(documents) {
    this.docs = documents.map((d) => tokenize(d));
    this.N = documents.length;
    this.avgLen = mean(this.docs.map((d) => d.length)) || 1;
    this.df = new Map();
    this.termFreqs = this.docs.map((toks) => {
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return tf;
    });
    return this;
  }
  idf(term) {
    const df = this.df.get(term) ?? 0;
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  }
  score(query, docIndex) {
    const qTokens = Array.isArray(query) ? query : tokenize(query);
    const tf = this.termFreqs[docIndex];
    const len = this.docs[docIndex].length;
    let total = 0;
    for (const term of qTokens) {
      const f = tf.get(term) ?? 0;
      if (!f) continue;
      total += this.idf(term) * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * len / this.avgLen));
    }
    return total;
  }
  search(query, k = 10) {
    return this.docs.map((_, i) => ({ index: i, score: this.score(query, i) }))
      .sort((a, b) => b.score - a.score).slice(0, k);
  }
}
export class ContentRecommender {
  constructor({ vectorizerOpts = {}, ratingCenter = null } = {}) {
    this.vectorizer = new TfidfVectorizer(vectorizerOpts);
    this.ratingCenter = ratingCenter;
    this.name = 'content-tfidf';
  }
  fit(items, ratings = null) {
    this.items = items;
    this.itemIds = items.map((it) => it.item ?? it.id);
    const docs = items.map((it) => it.text ?? `${it.title ?? ''} ${(it.genres ?? []).join(' ')} ${it.description ?? ''}`);
    this.itemVectors = new Map();
    const vecs = this.vectorizer.fitTransform(docs);
    this.itemIds.forEach((id, idx) => this.itemVectors.set(id, vecs[idx]));
    this.userProfiles = new Map();
    this.seenByUser = new Map();
    this.globalMean = 3.5;
    if (ratings) {
      const records = ratings.records ?? ratings;
      this.globalMean = mean(records.map((r) => r.rating));
      const byUser = new Map();
      for (const r of records) {
        if (!byUser.has(r.user)) byUser.set(r.user, []);
        byUser.get(r.user).push(r);
        if (!this.seenByUser.has(r.user)) this.seenByUser.set(r.user, new Set());
        this.seenByUser.get(r.user).add(r.item);
      }
      for (const [user, rs] of byUser) this.userProfiles.set(user, this._buildProfile(rs));
    }
    return this;
  }
  _buildProfile(userRatings) {
    const center = this.ratingCenter ?? mean(userRatings.map((r) => r.rating));
    let profile = new SparseVector();
    let weightSum = 0;
    for (const r of userRatings) {
      const vec = this.itemVectors.get(r.item);
      if (!vec) continue;
      const w = r.rating - center;
      profile = profile.addVec(vec, w);
      weightSum += Math.abs(w);
    }
    if (profile.size === 0) {
      for (const r of userRatings) {
        const vec = this.itemVectors.get(r.item);
        if (vec) profile = profile.addVec(vec, r.rating);
      }
    }
    return profile.normalize();
  }
  addUserProfile(user, userRatings) {
    this.userProfiles.set(user, this._buildProfile(userRatings));
    this.seenByUser.set(user, new Set(userRatings.map((r) => r.item)));
    return this;
  }
  profileFromText(text) { return this.vectorizer.transformOne(text); }
  profileFromItems(itemIds, weights = null) {
    let profile = new SparseVector();
    itemIds.forEach((id, idx) => {
      const vec = this.itemVectors.get(id);
      if (vec) profile = profile.addVec(vec, weights ? weights[idx] : 1);
    });
    return profile.normalize();
  }
  similarItems(item, n = 10) {
    const vec = this.itemVectors.get(item);
    if (!vec) return [];
    return this.itemIds.filter((id) => id !== item)
      .map((id) => ({ item: id, score: vec.dot(this.itemVectors.get(id)) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  scoreWithProfile(profile, item) {
    const vec = this.itemVectors.get(item);
    return vec ? profile.dot(vec) : 0;
  }
  predict(user, item) {
    const profile = this.userProfiles.get(user);
    if (!profile) return this.globalMean;
    const sim = this.scoreWithProfile(profile, item);
    return clamp(this.globalMean + sim * 1.5, 1, 5);
  }
  recommend(user, n = 10, { excludeSeen = true, profile = null } = {}) {
    const prof = profile ?? this.userProfiles.get(user);
    if (!prof) return this.itemIds.slice(0, n).map((item) => ({ item, score: 0 }));
    const seen = excludeSeen ? (this.seenByUser.get(user) ?? new Set()) : new Set();
    return this.itemIds.filter((id) => !seen.has(id))
      .map((item) => ({ item, score: this.scoreWithProfile(prof, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  recommendFromText(text, n = 10) {
    return this.recommend(null, n, { excludeSeen: false, profile: this.profileFromText(text) });
  }
  explain(user, item, top = 5) {
    const profile = this.userProfiles.get(user);
    const vec = this.itemVectors.get(item);
    if (!profile || !vec) return { user, item, terms: [] };
    const terms = [];
    for (const [term, w] of vec.entries()) {
      const pw = profile.get(term);
      if (pw !== 0) terms.push({ term, contribution: w * pw, itemWeight: w, profileWeight: pw });
    }
    terms.sort((a, b) => b.contribution - a.contribution);
    return { user, item, score: profile.dot(vec), terms: terms.slice(0, top) };
  }
  topProfileTerms(user, k = 10) {
    const profile = this.userProfiles.get(user);
    return profile ? this.vectorizer.topTerms(profile, k) : [];
  }
}
export function rocchioUpdate(profile, relevantVecs, nonRelevantVecs, { alpha = 1, beta = 0.75, gamma = 0.15 } = {}) {
  let out = profile.scale(alpha);
  if (relevantVecs.length) {
    for (const v of relevantVecs) out = out.addVec(v, beta / relevantVecs.length);
  }
  if (nonRelevantVecs.length) {
    for (const v of nonRelevantVecs) out = out.addVec(v, -gamma / nonRelevantVecs.length);
  }
  const clipped = new SparseVector(out.entries().filter(([, w]) => w > 0));
  return clipped.normalize();
}
export function itemFeatureVector(item, featureNames) {
  const feats = item.features ?? {};
  return featureNames.map((name) => feats[name] ?? 0);
}
export class FeatureProfileRecommender {
  constructor() { this.name = 'content-features'; }
  fit(items, ratings) {
    this.items = new Map(items.map((it) => [it.item ?? it.id, it]));
    const names = new Set();
    for (const it of items) for (const k of Object.keys(it.features ?? {})) names.add(k);
    this.featureNames = [...names];
    const records = ratings.records ?? ratings;
    this.globalMean = mean(records.map((r) => r.rating));
    this.profiles = new Map();
    this.seen = new Map();
    const byUser = new Map();
    for (const r of records) {
      if (!byUser.has(r.user)) byUser.set(r.user, []);
      byUser.get(r.user).push(r);
      if (!this.seen.has(r.user)) this.seen.set(r.user, new Set());
      this.seen.get(r.user).add(r.item);
    }
    for (const [user, rs] of byUser) {
      const mu = mean(rs.map((r) => r.rating));
      const profile = new Array(this.featureNames.length).fill(0);
      for (const r of rs) {
        const item = this.items.get(r.item);
        if (!item) continue;
        const vec = itemFeatureVector(item, this.featureNames);
        vec.forEach((x, i) => { profile[i] += (r.rating - mu) * x; });
      }
      this.profiles.set(user, profile);
    }
    return this;
  }
  predict(user, itemId) {
    const profile = this.profiles.get(user);
    const item = this.items.get(itemId);
    if (!profile || !item) return this.globalMean;
    const vec = itemFeatureVector(item, this.featureNames);
    const score = vec.reduce((s, x, i) => s + x * profile[i], 0);
    return clamp(this.globalMean + score, 1, 5);
  }
  recommend(user, n = 10) {
    const seen = this.seen.get(user) ?? new Set();
    return [...this.items.keys()].filter((id) => !seen.has(id))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
}
