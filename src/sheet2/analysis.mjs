// Data analysis over plain grids: sorting, filtering, pivot tables,
// conditional formatting, data validation, descriptive statistics and
// goal-seek. The workbook wraps these with live cell access.
import {
  ERR, isError, isEmpty, compareValues, criteriaMatch, toNumber, toText,
  interpolateColor, wildcardToRegExp,
} from "./values.mjs";

// ---- sorting ----
export function compareForSort(a, b, { descending = false, caseSensitive = false } = {}) {
  const aEmpty = isEmpty(a);
  const bEmpty = isEmpty(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // blanks always last, either direction
  if (bEmpty) return -1;
  if (isError(a) && isError(b)) return a.code.localeCompare(b.code);
  if (isError(a)) return 1;
  if (isError(b)) return -1;
  let cmp;
  if (typeof a === "string" && typeof b === "string" && caseSensitive) {
    cmp = a < b ? -1 : a > b ? 1 : 0;
  } else {
    cmp = compareValues(a, b) ?? 0;
  }
  return descending ? -cmp : cmp;
}

// keys: [{col, descending, caseSensitive}] with col a 0-based grid index.
// Returns a permutation of row indices (stable).
export function computeSortOrder(grid, keys) {
  const indices = grid.map((_, i) => i);
  indices.sort((ia, ib) => {
    for (const key of keys) {
      const cmp = compareForSort(grid[ia][key.col], grid[ib][key.col], key);
      if (cmp !== 0) return cmp;
    }
    return ia - ib;
  });
  return indices;
}

export function sortGrid(grid, keys) {
  return computeSortOrder(grid, keys).map((i) => [...grid[i]]);
}

// ---- filtering ----
// criteria: [{col, operator, value}] operators: =, <>, >, >=, <, <=,
// contains, notContains, beginsWith, endsWith, between, blank, notBlank,
// in (value is an array). A bare {col, criteria} uses COUNTIF semantics.
export function rowMatchesCriteria(row, criteria) {
  for (const criterion of criteria) {
    const value = row[criterion.col];
    if (criterion.predicate) {
      if (!criterion.predicate(value, row)) return false;
      continue;
    }
    if (criterion.criteria !== undefined) {
      if (!criteriaMatch(value, criterion.criteria)) return false;
      continue;
    }
    const op = criterion.operator ?? "=";
    const target = criterion.value;
    switch (op) {
      case "blank":
        if (!isEmpty(value)) return false;
        break;
      case "notBlank":
        if (isEmpty(value)) return false;
        break;
      case "contains":
        if (!String(value ?? "").toLowerCase().includes(String(target).toLowerCase())) return false;
        break;
      case "notContains":
        if (String(value ?? "").toLowerCase().includes(String(target).toLowerCase())) return false;
        break;
      case "beginsWith":
        if (!String(value ?? "").toLowerCase().startsWith(String(target).toLowerCase())) return false;
        break;
      case "endsWith":
        if (!String(value ?? "").toLowerCase().endsWith(String(target).toLowerCase())) return false;
        break;
      case "between": {
        const [low, high] = target;
        if (compareValues(value, low) < 0 || compareValues(value, high) > 0) return false;
        break;
      }
      case "in":
        if (!target.some((t) => compareValues(value, t) === 0)) return false;
        break;
      default: {
        const cmp = compareValues(value, target);
        if (cmp === null) return false;
        if (op === "=" && cmp !== 0) return false;
        if (op === "<>" && cmp === 0) return false;
        if (op === ">" && cmp <= 0) return false;
        if (op === ">=" && cmp < 0) return false;
        if (op === "<" && cmp >= 0) return false;
        if (op === "<=" && cmp > 0) return false;
      }
    }
  }
  return true;
}

export function filterGrid(grid, criteria) {
  const indices = [];
  grid.forEach((row, i) => {
    if (rowMatchesCriteria(row, criteria)) indices.push(i);
  });
  return indices;
}

export function uniqueValues(grid, col) {
  const seen = new Map();
  for (const row of grid) {
    const value = row[col];
    const key = `${typeof value}:${String(value)}`;
    if (!seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

// ---- pivot tables ----
const AGGREGATORS = {
  sum: (vals) => vals.reduce((a, b) => a + b, 0),
  count: (vals) => vals.length,
  countNumbers: (vals) => vals.filter((v) => typeof v === "number").length,
  average: (vals) => {
    const nums = vals.filter((v) => typeof v === "number");
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  },
  min: (vals) => {
    const nums = vals.filter((v) => typeof v === "number");
    return nums.length ? Math.min(...nums) : null;
  },
  max: (vals) => {
    const nums = vals.filter((v) => typeof v === "number");
    return nums.length ? Math.max(...nums) : null;
  },
  product: (vals) => vals.filter((v) => typeof v === "number").reduce((a, b) => a * b, 1),
  countDistinct: (vals) => new Set(vals.map((v) => `${typeof v}:${String(v)}`)).size,
  stdev: (vals) => {
    const nums = vals.filter((v) => typeof v === "number");
    if (nums.length < 2) return null;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    return Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / (nums.length - 1));
  },
};

export function pivotTable(grid, {
  rows = [], cols = [], values = [{ col: 0, agg: "count" }],
  filters = [], grandTotals = true, sortKeys = true,
} = {}) {
  const dataRows = grid.filter((row) => rowMatchesCriteria(row, filters));
  const rowKeyOf = (row) => rows.map((c) => row[c]);
  const colKeyOf = (row) => cols.map((c) => row[c]);
  const keyText = (key) => key.map((v) => (isEmpty(v) ? "(blank)" : String(v))).join(" | ");
  const rowKeys = new Map();
  const colKeys = new Map();
  const buckets = new Map(); // rowText -> colText -> [source rows]
  for (const row of dataRows) {
    const rk = rowKeyOf(row);
    const ck = colKeyOf(row);
    const rt = keyText(rk);
    const ct = keyText(ck);
    if (!rowKeys.has(rt)) rowKeys.set(rt, rk);
    if (!colKeys.has(ct)) colKeys.set(ct, ck);
    if (!buckets.has(rt)) buckets.set(rt, new Map());
    const byCol = buckets.get(rt);
    if (!byCol.has(ct)) byCol.set(ct, []);
    byCol.get(ct).push(row);
  }
  const sortKeyList = (map) => {
    const entries = [...map.entries()];
    if (sortKeys) {
      entries.sort((a, b) => {
        for (let i = 0; i < a[1].length; i++) {
          const cmp = compareForSort(a[1][i], b[1][i]);
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
    }
    return entries;
  };
  const rowEntries = sortKeyList(rowKeys);
  const colEntries = cols.length ? sortKeyList(colKeys) : [["", []]];
  const aggregate = (sourceRows, spec) => {
    const vals = sourceRows.map((r) => r[spec.col]);
    const fn = AGGREGATORS[spec.agg] ?? AGGREGATORS.sum;
    // sum/count style aggregators should ignore text for numeric fields.
    if (spec.agg === "sum") return vals.filter((v) => typeof v === "number")
      .reduce((a, b) => a + b, 0);
    return fn(vals);
  };
  const headerRow = [
    ...rows.map((c) => `Row${c + 1}`),
    ...colEntries.flatMap(([ct]) => values.map((spec) =>
      cols.length ? `${ct} (${spec.agg})` : spec.label ?? spec.agg)),
    ...(grandTotals && cols.length ? values.map((spec) => `Grand Total (${spec.agg})`) : []),
  ];
  const outRows = [];
  for (const [rt, rk] of rowEntries) {
    const out = [...rk];
    const allForRow = [];
    for (const [ct] of colEntries) {
      const bucket = buckets.get(rt)?.get(ct) ?? [];
      allForRow.push(...bucket);
      for (const spec of values) out.push(aggregate(bucket, spec));
    }
    if (grandTotals && cols.length) {
      for (const spec of values) out.push(aggregate(allForRow, spec));
    }
    outRows.push(out);
  }
  let totalsRow = null;
  if (grandTotals) {
    totalsRow = [...rows.map((_, i) => (i === 0 ? "Grand Total" : null))];
    for (const [ct] of colEntries) {
      const bucket = dataRows.filter((row) => keyText(colKeyOf(row)) === ct);
      for (const spec of values) totalsRow.push(aggregate(bucket, spec));
    }
    if (cols.length) {
      for (const spec of values) totalsRow.push(aggregate(dataRows, spec));
    }
  }
  return {
    headers: headerRow,
    rows: outRows,
    totals: totalsRow,
    rowKeys: rowEntries.map(([, k]) => k),
    colKeys: colEntries.map(([, k]) => k),
    sourceRowCount: dataRows.length,
  };
}

export function pivotToGrid(pivot) {
  const grid = [pivot.headers, ...pivot.rows];
  if (pivot.totals) grid.push(pivot.totals);
  return grid;
}

// ---- conditional formatting ----
// Rule shapes:
//  {type:'cellIs', operator, value, value2, style, priority}
//  {type:'text', operator:'contains'|'beginsWith'|'endsWith'|'equal', value, style}
//  {type:'formula', formula, style}  (evaluated by caller callback)
//  {type:'colorScale', minColor, midColor, maxColor, minValue, maxValue}
//  {type:'dataBar', color, minValue, maxValue}
//  {type:'topN', n, percent, bottom, style}
//  {type:'duplicate'|'unique', style}
//  {type:'blank'|'error', style}
export function evaluateConditionalFormats(grid, rules, evaluateFormulaCell = null) {
  const result = new Map(); // "r,c" -> merged style object
  const numbers = [];
  for (const row of grid) {
    for (const v of row) if (typeof v === "number") numbers.push(v);
  }
  const numericMin = numbers.length ? Math.min(...numbers) : 0;
  const numericMax = numbers.length ? Math.max(...numbers) : 1;
  const sortedDesc = [...numbers].sort((a, b) => b - a);
  const sortedAsc = [...numbers].sort((a, b) => a - b);
  const frequencies = new Map();
  for (const row of grid) {
    for (const v of row) {
      if (isEmpty(v)) continue;
      const key = `${typeof v}:${String(v).toLowerCase()}`;
      frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
    }
  }
  const ordered = [...rules].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
  const apply = (r, c, style) => {
    const key = `${r},${c}`;
    result.set(key, { ...(result.get(key) ?? {}), ...style });
  };
  for (const rule of ordered) {
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        const value = grid[r][c];
        const style = styleForRule(rule, value, {
          numericMin, numericMax, sortedDesc, sortedAsc, frequencies,
          numbers, r, c, evaluateFormulaCell,
        });
        if (style) apply(r, c, style);
      }
    }
  }
  return result;
}

function styleForRule(rule, value, env) {
  switch (rule.type) {
    case "cellIs": {
      if (isEmpty(value) || isError(value)) return null;
      const op = rule.operator ?? ">";
      let matched;
      if (op === "between") {
        matched = compareValues(value, rule.value) >= 0 &&
          compareValues(value, rule.value2) <= 0;
      } else if (op === "notBetween") {
        matched = compareValues(value, rule.value) < 0 ||
          compareValues(value, rule.value2) > 0;
      } else {
        const cmp = compareValues(value, rule.value);
        matched = { "=": cmp === 0, "<>": cmp !== 0, ">": cmp > 0,
          ">=": cmp >= 0, "<": cmp < 0, "<=": cmp <= 0 }[op] ?? false;
      }
      return matched ? rule.style : null;
    }
    case "text": {
      if (typeof value !== "string") return null;
      const hay = value.toLowerCase();
      const needle = String(rule.value ?? "").toLowerCase();
      const op = rule.operator ?? "contains";
      const matched = op === "contains" ? hay.includes(needle)
        : op === "notContains" ? !hay.includes(needle)
        : op === "beginsWith" ? hay.startsWith(needle)
        : op === "endsWith" ? hay.endsWith(needle)
        : hay === needle;
      return matched ? rule.style : null;
    }
    case "formula": {
      if (!env.evaluateFormulaCell) return null;
      const outcome = env.evaluateFormulaCell(rule.formula, env.r, env.c);
      return outcome === true || (typeof outcome === "number" && outcome !== 0)
        ? rule.style : null;
    }
    case "colorScale": {
      if (typeof value !== "number") return null;
      const min = rule.minValue ?? env.numericMin;
      const max = rule.maxValue ?? env.numericMax;
      const t = max === min ? 0.5 : (value - min) / (max - min);
      let color;
      if (rule.midColor) {
        color = t < 0.5
          ? interpolateColor(rule.minColor ?? "#f8696b", rule.midColor, t * 2)
          : interpolateColor(rule.midColor, rule.maxColor ?? "#63be7b", (t - 0.5) * 2);
      } else {
        color = interpolateColor(rule.minColor ?? "#f8696b", rule.maxColor ?? "#63be7b", t);
      }
      return { background: color };
    }
    case "dataBar": {
      if (typeof value !== "number") return null;
      const min = rule.minValue ?? Math.min(0, env.numericMin);
      const max = rule.maxValue ?? env.numericMax;
      const fraction = max === min ? 0 : Math.min(1, Math.max(0, (value - min) / (max - min)));
      return { dataBar: { color: rule.color ?? "#638ec6", fraction } };
    }
    case "topN": {
      if (typeof value !== "number") return null;
      const count = rule.percent
        ? Math.max(1, Math.ceil((env.numbers.length * rule.n) / 100))
        : rule.n;
      const threshold = rule.bottom
        ? env.sortedAsc[Math.min(count, env.sortedAsc.length) - 1]
        : env.sortedDesc[Math.min(count, env.sortedDesc.length) - 1];
      const matched = rule.bottom ? value <= threshold : value >= threshold;
      return matched ? rule.style : null;
    }
    case "duplicate":
    case "unique": {
      if (isEmpty(value)) return null;
      const key = `${typeof value}:${String(value).toLowerCase()}`;
      const count = env.frequencies.get(key) ?? 0;
      const matched = rule.type === "duplicate" ? count > 1 : count === 1;
      return matched ? rule.style : null;
    }
    case "blank":
      return isEmpty(value) ? rule.style : null;
    case "error":
      return isError(value) ? rule.style : null;
    default:
      return null;
  }
}

// ---- data validation ----
// Rule: {type:'list'|'whole'|'decimal'|'date'|'time'|'textLength'|'custom',
//        operator, min, max, values, allowBlank, errorTitle, errorMessage,
//        promptTitle, prompt}
export function validateValue(value, rule, evaluateCustom = null) {
  const fail = (message) => ({
    valid: false,
    errors: [message],
    errorTitle: rule.errorTitle ?? "Invalid value",
    errorMessage: rule.errorMessage ?? message,
  });
  if (isEmpty(value)) {
    return rule.allowBlank === false
      ? fail("A value is required")
      : { valid: true, errors: [] };
  }
  if (isError(value)) return fail(`Error value ${value.code} is not allowed`);
  switch (rule.type) {
    case "list": {
      const options = rule.values ?? [];
      const ok = options.some((option) => compareValues(value, option) === 0 ||
        String(value).toLowerCase() === String(option).toLowerCase());
      return ok ? { valid: true, errors: [] }
        : fail(`Value must be one of: ${options.join(", ")}`);
    }
    case "whole":
    case "decimal":
    case "date":
    case "time": {
      const n = toNumber(value);
      if (isError(n)) return fail("Value must be a number");
      if (rule.type === "whole" && !Number.isInteger(n)) {
        return fail("Value must be a whole number");
      }
      return checkOperator(n, rule, fail);
    }
    case "textLength": {
      const length = [...String(toText(value))].length;
      return checkOperator(length, rule, fail);
    }
    case "custom": {
      if (!evaluateCustom) return { valid: true, errors: [] };
      const outcome = evaluateCustom(rule.formula, value);
      return outcome === true || (typeof outcome === "number" && outcome !== 0)
        ? { valid: true, errors: [] }
        : fail("Value does not satisfy the custom rule");
    }
    default:
      return { valid: true, errors: [] };
  }
}

function checkOperator(n, rule, fail) {
  const op = rule.operator ?? "between";
  const min = rule.min;
  const max = rule.max;
  const checks = {
    between: () => n >= min && n <= max,
    notBetween: () => n < min || n > max,
    equal: () => n === min,
    notEqual: () => n !== min,
    greaterThan: () => n > min,
    lessThan: () => n < min,
    greaterThanOrEqual: () => n >= min,
    lessThanOrEqual: () => n <= min,
  };
  const check = checks[op];
  if (!check) return { valid: true, errors: [] };
  return check() ? { valid: true, errors: [] }
    : fail(`Value ${n} fails ${op} ${min}${max !== undefined ? `..${max}` : ""}`);
}

// ---- descriptive statistics ----
export function descriptiveStats(values) {
  const nums = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const n = nums.length;
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const variance = n > 1
    ? nums.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  const quantile = (p) => {
    const rank = p * (n - 1);
    const low = Math.floor(rank);
    const high = Math.ceil(rank);
    return low === high ? nums[low] : nums[low] + (nums[high] - nums[low]) * (rank - low);
  };
  return {
    count: n, sum, mean, median: quantile(0.5),
    min: nums[0], max: nums[n - 1], range: nums[n - 1] - nums[0],
    variance, stdev: Math.sqrt(variance),
    q1: quantile(0.25), q3: quantile(0.75),
    skewness: n > 2 && variance > 0
      ? (n / ((n - 1) * (n - 2))) *
        nums.reduce((a, b) => a + ((b - mean) / Math.sqrt(variance)) ** 3, 0)
      : 0,
  };
}

export function histogram(values, binCount = 10, binEdges = null) {
  const nums = values.filter((v) => typeof v === "number");
  if (nums.length === 0) return { bins: [], counts: [] };
  let edges = binEdges;
  if (!edges) {
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const width = max === min ? 1 : (max - min) / binCount;
    edges = Array.from({ length: binCount + 1 }, (_, i) => min + i * width);
  }
  const counts = new Array(edges.length - 1).fill(0);
  for (const value of nums) {
    let placed = false;
    for (let i = 0; i < counts.length; i++) {
      const last = i === counts.length - 1;
      if (value >= edges[i] && (value < edges[i + 1] || (last && value <= edges[i + 1]))) {
        counts[i]++;
        placed = true;
        break;
      }
    }
    if (!placed && value > edges[edges.length - 1]) counts[counts.length - 1]++;
  }
  return {
    bins: counts.map((count, i) => ({ from: edges[i], to: edges[i + 1], count })),
    counts,
    edges,
  };
}

export function frequencyTable(values) {
  const counts = new Map();
  for (const value of values) {
    const key = isEmpty(value) ? "(blank)" : String(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = values.length || 1;
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count, fraction: count / total }))
    .sort((a, b) => b.count - a.count);
}

export function movingAverage(values, window) {
  const nums = values.map((v) => (typeof v === "number" ? v : null));
  return nums.map((_, i) => {
    if (i + 1 < window) return null;
    const slice = nums.slice(i + 1 - window, i + 1);
    if (slice.some((v) => v === null)) return null;
    return slice.reduce((a, b) => a + b, 0) / window;
  });
}

export function linearRegression(xs, ys) {
  const pairs = xs.map((x, i) => [x, ys[i]])
    .filter(([x, y]) => typeof x === "number" && typeof y === "number");
  if (pairs.length < 2) return null;
  const n = pairs.length;
  const meanX = pairs.reduce((a, [x]) => a + x, 0) / n;
  const meanY = pairs.reduce((a, [, y]) => a + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - meanX) * (y - meanY);
    sxx += (x - meanX) ** 2;
    syy += (y - meanY) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  return {
    slope,
    intercept,
    r2: syy === 0 ? 0 : (sxy ** 2) / (sxx * syy),
    predict: (x) => slope * x + intercept,
    residuals: pairs.map(([x, y]) => y - (slope * x + intercept)),
  };
}

export function correlationMatrix(columns) {
  const stats = columns.map((col) => {
    const nums = col.filter((v) => typeof v === "number");
    const mean = nums.reduce((a, b) => a + b, 0) / (nums.length || 1);
    return { mean };
  });
  return columns.map((colA, i) => columns.map((colB, j) => {
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let k = 0; k < Math.min(colA.length, colB.length); k++) {
      if (typeof colA[k] !== "number" || typeof colB[k] !== "number") continue;
      sxy += (colA[k] - stats[i].mean) * (colB[k] - stats[j].mean);
      sxx += (colA[k] - stats[i].mean) ** 2;
      syy += (colB[k] - stats[j].mean) ** 2;
    }
    return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
  }));
}

// Secant-method goal seek over a black-box function f(x).
export function goalSeek(fn, target, initialGuess = 0, { tolerance = 1e-9, maxIterations = 100 } = {}) {
  let x0 = initialGuess;
  let x1 = initialGuess === 0 ? 1 : initialGuess * 1.01 + 0.01;
  let f0 = fn(x0) - target;
  let f1 = fn(x1) - target;
  for (let iter = 0; iter < maxIterations; iter++) {
    if (Math.abs(f1) < tolerance) return { value: x1, result: f1 + target, iterations: iter, converged: true };
    if (f1 === f0) break;
    const x2 = x1 - (f1 * (x1 - x0)) / (f1 - f0);
    x0 = x1;
    f0 = f1;
    x1 = x2;
    f1 = fn(x1) - target;
    if (!Number.isFinite(f1)) break;
  }
  return { value: x1, result: f1 + target, iterations: maxIterations, converged: Math.abs(f1) < tolerance * 100 };
}

export { ERR, wildcardToRegExp };
