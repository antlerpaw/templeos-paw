import { matchOne } from './model.mjs';
export class TagIndex {
  constructor() {
    this.seriesTags = new Map();
    this.seriesMetric = new Map();
    this.byMetric = new Map();
    this.postings = new Map();
    this.tagValues = new Map();
  }
  get size() {
    return this.seriesTags.size;
  }
  has(seriesKeyValue) {
    return this.seriesTags.has(seriesKeyValue);
  }
  add(seriesKeyValue, metric, tags) {
    if (this.seriesTags.has(seriesKeyValue)) {
      return false;
    }
    this.seriesTags.set(seriesKeyValue, { ...tags });
    this.seriesMetric.set(seriesKeyValue, metric);
    let metricSet = this.byMetric.get(metric);
    if (!metricSet) {
      metricSet = new Set();
      this.byMetric.set(metric, metricSet);
    }
    metricSet.add(seriesKeyValue);
    for (const [key, value] of Object.entries(tags)) {
      const postingKey = `${key}\x1f${value}`;
      let posting = this.postings.get(postingKey);
      if (!posting) {
        posting = new Set();
        this.postings.set(postingKey, posting);
      }
      posting.add(seriesKeyValue);
      let values = this.tagValues.get(key);
      if (!values) {
        values = new Map();
        this.tagValues.set(key, values);
      }
      values.set(value, (values.get(value) ?? 0) + 1);
    }
    return true;
  }
  remove(seriesKeyValue) {
    const tags = this.seriesTags.get(seriesKeyValue);
    if (!tags) {
      return false;
    }
    const metric = this.seriesMetric.get(seriesKeyValue);
    const metricSet = this.byMetric.get(metric);
    if (metricSet) {
      metricSet.delete(seriesKeyValue);
      if (metricSet.size === 0) {
        this.byMetric.delete(metric);
      }
    }
    for (const [key, value] of Object.entries(tags)) {
      const postingKey = `${key}\x1f${value}`;
      const posting = this.postings.get(postingKey);
      if (posting) {
        posting.delete(seriesKeyValue);
        if (posting.size === 0) {
          this.postings.delete(postingKey);
        }
      }
      const values = this.tagValues.get(key);
      if (values) {
        const next = (values.get(value) ?? 1) - 1;
        if (next <= 0) {
          values.delete(value);
        } else {
          values.set(value, next);
        }
        if (values.size === 0) {
          this.tagValues.delete(key);
        }
      }
    }
    this.seriesTags.delete(seriesKeyValue);
    this.seriesMetric.delete(seriesKeyValue);
    return true;
  }
  tagsOf(seriesKeyValue) {
    const tags = this.seriesTags.get(seriesKeyValue);
    return tags ? { ...tags } : null;
  }
  metricOf(seriesKeyValue) {
    return this.seriesMetric.get(seriesKeyValue) ?? null;
  }
  seriesForMetric(metric) {
    const set = this.byMetric.get(metric);
    return set ? [...set] : [];
  }
  metrics() {
    return [...this.byMetric.keys()].sort();
  }
  tagKeys(metric = null) {
    if (metric === null) {
      return [...this.tagValues.keys()].sort();
    }
    const keys = new Set();
    for (const key of this.seriesForMetric(metric)) {
      for (const tagKey of Object.keys(this.seriesTags.get(key))) {
        keys.add(tagKey);
      }
    }
    return [...keys].sort();
  }
  valuesFor(tagKey, metric = null) {
    if (metric === null) {
      const values = this.tagValues.get(tagKey);
      return values ? [...values.keys()].sort() : [];
    }
    const values = new Set();
    for (const key of this.seriesForMetric(metric)) {
      const value = this.seriesTags.get(key)[tagKey];
      if (value !== undefined) {
        values.add(value);
      }
    }
    return [...values].sort();
  }
  cardinality(metric = null) {
    if (metric === null) {
      return this.seriesTags.size;
    }
    return this.byMetric.get(metric)?.size ?? 0;
  }
  tagCardinality() {
    const out = {};
    for (const [key, values] of this.tagValues.entries()) {
      out[key] = values.size;
    }
    return out;
  }
  metricCardinality() {
    const out = {};
    for (const [metric, set] of this.byMetric.entries()) {
      out[metric] = set.size;
    }
    return out;
  }
  postingFor(tagKey, value) {
    const posting = this.postings.get(`${tagKey}\x1f${value}`);
    return posting ? new Set(posting) : new Set();
  }
  query(metric, matchers = []) {
    let candidates = null;
    const equality = matchers.filter((matcher) => matcher.op === '=');
    const sortedEquality = [...equality].sort((a, b) => {
      const sizeA = this.postingFor(a.tag, a.value).size;
      const sizeB = this.postingFor(b.tag, b.value).size;
      return sizeA - sizeB;
    });
    for (const matcher of sortedEquality) {
      const posting = this.postingFor(matcher.tag, matcher.value);
      if (candidates === null) {
        candidates = posting;
      } else {
        for (const key of [...candidates]) {
          if (!posting.has(key)) {
            candidates.delete(key);
          }
        }
      }
      if (candidates.size === 0) {
        return [];
      }
    }
    if (candidates === null) {
      candidates = new Set(
        metric ? this.seriesForMetric(metric) : [...this.seriesTags.keys()],
      );
    }
    const out = [];
    for (const key of candidates) {
      if (metric && this.seriesMetric.get(key) !== metric) {
        continue;
      }
      const tags = this.seriesTags.get(key);
      let ok = true;
      for (const matcher of matchers) {
        if (!matchOne(tags[matcher.tag], matcher)) {
          ok = false;
          break;
        }
      }
      if (ok) {
        out.push(key);
      }
    }
    return out.sort();
  }
  estimateSelectivity(metric, matchers = []) {
    const total = this.cardinality(metric);
    if (total === 0) {
      return 0;
    }
    return this.query(metric, matchers).length / total;
  }
  topTagValues(tagKey, limit = 10) {
    const values = this.tagValues.get(tagKey);
    if (!values) {
      return [];
    }
    return [...values.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }
  highCardinalityTags(threshold = 100) {
    const out = [];
    for (const [key, values] of this.tagValues.entries()) {
      if (values.size >= threshold) {
        out.push({ tag: key, distinctValues: values.size });
      }
    }
    return out.sort((a, b) => b.distinctValues - a.distinctValues);
  }
  stats() {
    return {
      series: this.seriesTags.size,
      metrics: this.byMetric.size,
      postings: this.postings.size,
      tagKeys: this.tagValues.size,
      metricCardinality: this.metricCardinality(),
      tagCardinality: this.tagCardinality(),
    };
  }
  clear() {
    this.seriesTags.clear();
    this.seriesMetric.clear();
    this.byMetric.clear();
    this.postings.clear();
    this.tagValues.clear();
  }
}
export function matcherFromObject(where) {
  if (!where) {
    return [];
  }
  if (Array.isArray(where)) {
    return where;
  }
  const matchers = [];
  for (const [tag, value] of Object.entries(where)) {
    if (Array.isArray(value)) {
      matchers.push({ tag, op: 'in', value: value.map(String) });
    } else if (value && typeof value === 'object' && 'op' in value) {
      matchers.push({ tag, op: value.op, value: value.value });
    } else {
      matchers.push({ tag, op: '=', value: String(value) });
    }
  }
  return matchers;
}
