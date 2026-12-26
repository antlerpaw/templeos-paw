export function getFieldValue(doc, field) {
  if (!doc || !field) return undefined;
  if (Object.prototype.hasOwnProperty.call(doc, field)) return doc[field];
  const parts = String(field).split('.');
  let current = doc;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}
export function valuesOf(doc, field) {
  const value = getFieldValue(doc, field);
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
export function computeTermFacet(docs, field, options = {}) {
  const counts = new Map();
  const limit = options.limit ?? 20;
  const minCount = options.minCount ?? 1;
  for (const doc of docs) {
    const seen = new Set();
    for (const value of valuesOf(doc, field)) {
      const key = String(value);
      if (options.dedupePerDoc !== false && seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const buckets = [...counts.entries()]
    .filter(([, count]) => count >= minCount)
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)))
    .slice(0, limit);
  return { field, type: 'terms', buckets, total: docs.length };
}
export function computeRangeFacet(docs, field, ranges) {
  const buckets = ranges.map((range) => ({
    label: range.label ?? `${range.from ?? '-inf'}-${range.to ?? 'inf'}`,
    from: range.from ?? null,
    to: range.to ?? null,
    count: 0,
  }));
  let missing = 0;
  for (const doc of docs) {
    const raw = getFieldValue(doc, field);
    const value = Number(raw);
    if (raw === undefined || raw === null || !Number.isFinite(value)) {
      missing++;
      continue;
    }
    for (const bucket of buckets) {
      const aboveFrom = bucket.from === null || value >= bucket.from;
      const belowTo = bucket.to === null || value < bucket.to;
      if (aboveFrom && belowTo) {
        bucket.count++;
        break;
      }
    }
  }
  return { field, type: 'range', buckets, missing, total: docs.length };
}
export function computeHistogram(docs, field, interval) {
  const counts = new Map();
  for (const doc of docs) {
    const value = Number(getFieldValue(doc, field));
    if (!Number.isFinite(value)) continue;
    const bucketStart = Math.floor(value / interval) * interval;
    counts.set(bucketStart, (counts.get(bucketStart) ?? 0) + 1);
  }
  const buckets = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([from, count]) => ({ from, to: from + interval, count }));
  return { field, type: 'histogram', interval, buckets, total: docs.length };
}
export function computeDateHistogram(docs, field, granularity = 'month') {
  const counts = new Map();
  for (const doc of docs) {
    const raw = getFieldValue(doc, field);
    const date = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(date.getTime())) continue;
    let key;
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    if (granularity === 'year') key = `${year}`;
    else if (granularity === 'day') key = `${year}-${month}-${day}`;
    else key = `${year}-${month}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const buckets = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, count }));
  return { field, type: 'date_histogram', granularity, buckets, total: docs.length };
}
export function computeStatsFacet(docs, field) {
  const values = [];
  for (const doc of docs) {
    const value = Number(getFieldValue(doc, field));
    if (Number.isFinite(value)) values.push(value);
  }
  if (!values.length) {
    return {
      field, type: 'stats', count: 0, min: null, max: null,
      avg: null, sum: 0, median: null, stddev: null,
    };
  }
  values.sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  const avg = sum / values.length;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return {
    field,
    type: 'stats',
    count: values.length,
    min: values[0],
    max: values[values.length - 1],
    avg,
    sum,
    median,
    stddev: Math.sqrt(variance),
    p25: values[Math.floor(values.length * 0.25)],
    p75: values[Math.floor(values.length * 0.75)],
    p95: values[Math.min(values.length - 1, Math.floor(values.length * 0.95))],
  };
}
export function normalizeFacetDefs(facets) {
  if (!facets) return [];
  if (Array.isArray(facets)) {
    return facets.map((facet) => (typeof facet === 'string'
      ? { field: facet, type: 'terms' }
      : { type: 'terms', ...facet }));
  }
  return Object.entries(facets).map(([field, def]) => {
    if (def === true) return { field, type: 'terms' };
    if (typeof def === 'string') return { field, type: def };
    return { field, type: 'terms', ...def };
  });
}
export function computeFacets(docs, facetDefs) {
  const defs = normalizeFacetDefs(facetDefs);
  const result = {};
  for (const def of defs) {
    switch (def.type) {
      case 'range':
        result[def.field] = computeRangeFacet(docs, def.field, def.ranges ?? []);
        break;
      case 'histogram':
        result[def.field] = computeHistogram(docs, def.field, def.interval ?? 10);
        break;
      case 'date_histogram':
      case 'date':
        result[def.field] = computeDateHistogram(docs, def.field, def.granularity ?? 'month');
        break;
      case 'stats':
        result[def.field] = computeStatsFacet(docs, def.field);
        break;
      case 'terms':
      default:
        result[def.field] = computeTermFacet(docs, def.field, def);
        break;
    }
  }
  return result;
}
function matchesSingleFilter(doc, field, condition) {
  const values = valuesOf(doc, field);
  if (condition === null || condition === undefined) return true;
  if (Array.isArray(condition)) {
    return condition.some((wanted) => values.some((v) => String(v) === String(wanted)));
  }
  if (typeof condition === 'object' && !(condition instanceof Date)) {
    const numericValues = values.map(Number);
    if ('eq' in condition && !values.some((v) => String(v) === String(condition.eq))) return false;
    if ('ne' in condition && values.some((v) => String(v) === String(condition.ne))) return false;
    if ('in' in condition) {
      const wanted = new Set(condition.in.map(String));
      if (!values.some((v) => wanted.has(String(v)))) return false;
    }
    if ('nin' in condition) {
      const unwanted = new Set(condition.nin.map(String));
      if (values.some((v) => unwanted.has(String(v)))) return false;
    }
    if ('gt' in condition && !numericValues.some((v) => v > condition.gt)) return false;
    if ('gte' in condition && !numericValues.some((v) => v >= condition.gte)) return false;
    if ('lt' in condition && !numericValues.some((v) => v < condition.lt)) return false;
    if ('lte' in condition && !numericValues.some((v) => v <= condition.lte)) return false;
    if ('exists' in condition) {
      const exists = values.length > 0;
      if (exists !== Boolean(condition.exists)) return false;
    }
    if ('contains' in condition) {
      const needle = String(condition.contains).toLowerCase();
      if (!values.some((v) => String(v).toLowerCase().includes(needle))) return false;
    }
    if ('between' in condition) {
      const [low, high] = condition.between;
      if (!numericValues.some((v) => v >= low && v <= high)) return false;
    }
    if ('after' in condition || 'before' in condition) {
      const times = values.map((v) => new Date(v).getTime());
      if ('after' in condition && !times.some((t) => t > new Date(condition.after).getTime())) return false;
      if ('before' in condition && !times.some((t) => t < new Date(condition.before).getTime())) return false;
    }
    return true;
  }
  return values.some((v) => String(v) === String(condition));
}
export function matchesFilters(doc, filters) {
  if (!filters) return true;
  for (const [field, condition] of Object.entries(filters)) {
    if (field === '$or' && Array.isArray(condition)) {
      if (!condition.some((sub) => matchesFilters(doc, sub))) return false;
      continue;
    }
    if (field === '$and' && Array.isArray(condition)) {
      if (!condition.every((sub) => matchesFilters(doc, sub))) return false;
      continue;
    }
    if (field === '$not') {
      if (matchesFilters(doc, condition)) return false;
      continue;
    }
    if (!matchesSingleFilter(doc, field, condition)) return false;
  }
  return true;
}
export function applyFilters(docs, filters) {
  if (!filters || !Object.keys(filters).length) return [...docs];
  return docs.filter((doc) => matchesFilters(doc, filters));
}
export function facetSelectionToFilters(selection) {
  const filters = {};
  for (const [field, values] of Object.entries(selection ?? {})) {
    if (Array.isArray(values) && values.length) filters[field] = values;
    else if (values !== undefined && values !== null && values !== '') filters[field] = values;
  }
  return filters;
}
export function markSelectedFacets(facets, selection = {}) {
  const marked = {};
  for (const [field, facet] of Object.entries(facets)) {
    const selected = new Set((selection[field] ?? []).map(String));
    marked[field] = {
      ...facet,
      buckets: (facet.buckets ?? []).map((bucket) => ({
        ...bucket,
        selected: bucket.value !== undefined ? selected.has(String(bucket.value)) : false,
      })),
    };
  }
  return marked;
}
export function nestedFacet(docs, outerField, innerField, options = {}) {
  const groups = new Map();
  for (const doc of docs) {
    for (const value of valuesOf(doc, outerField)) {
      const key = String(value);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(doc);
    }
  }
  const buckets = [...groups.entries()]
    .map(([value, groupDocs]) => ({
      value,
      count: groupDocs.length,
      inner: computeTermFacet(groupDocs, innerField, options).buckets,
    }))
    .sort((a, b) => b.count - a.count);
  return { field: outerField, type: 'nested', innerField, buckets, total: docs.length };
}
