import {
  ERR, isError, toNumber, toText, compareValues, matchesCriteria, parseDateString, scalarValue,
} from './values.mjs';
import { parseRange } from './address.mjs';
import { parseFormula } from './parser.mjs';
import { evaluateAst } from './evaluator.mjs';
let ruleSeq = 1;
export function makeConditionalRule(spec) {
  if (!spec || !spec.range) throw new Error('Conditional rule needs a range');
  const range = typeof spec.range === 'string' ? parseRange(spec.range) : spec.range;
  if (!range) throw new Error(`Invalid conditional range ${spec.range}`);
  return {
    id: spec.id || `cf${ruleSeq++}`,
    range,
    type: spec.type || 'cellIs',
    operator: spec.operator || 'greaterThan',
    value: spec.value,
    value2: spec.value2,
    formula: spec.formula || null,
    text: spec.text || null,
    style: spec.style || {},
    priority: spec.priority === undefined ? ruleSeq : spec.priority,
    stopIfTrue: !!spec.stopIfTrue,
    minColor: spec.minColor || '#f8696b',
    midColor: spec.midColor || '#ffeb84',
    maxColor: spec.maxColor || '#63be7b',
    minValue: spec.minValue,
    midValue: spec.midValue,
    maxValue: spec.maxValue,
    barColor: spec.barColor || '#638ec6',
    topN: spec.topN || 10,
    topPercent: !!spec.topPercent,
    bottom: !!spec.bottom,
  };
}
export function evaluateConditionalRules(rules, getValue, ctxFactory = null) {
  const applied = new Map();
  const sorted = rules.slice().sort((a, b) => a.priority - b.priority);
  const stopped = new Set();
  for (const rule of sorted) {
    const values = [];
    for (const cell of rule.range.cells()) {
      values.push({ ...cell, value: getValue(cell.row, cell.col) });
    }
    const stats = rangeStats(values.map((v) => v.value));
    for (const entry of values) {
      const key = `${entry.row},${entry.col}`;
      if (stopped.has(key)) continue;
      const result = evaluateRuleForCell(rule, entry, values, stats, ctxFactory);
      if (result) {
        if (!applied.has(key)) applied.set(key, []);
        applied.get(key).push({ ruleId: rule.id, ...result });
        if (rule.stopIfTrue) stopped.add(key);
      }
    }
  }
  return applied;
}
function rangeStats(values) {
  const nums = values.filter((v) => typeof v === 'number');
  if (!nums.length) return { min: 0, max: 0, mean: 0, count: 0 };
  return {
    min: Math.min(...nums),
    max: Math.max(...nums),
    mean: nums.reduce((a, b) => a + b, 0) / nums.length,
    count: nums.length,
    sorted: nums.slice().sort((a, b) => a - b),
  };
}
function evaluateRuleForCell(rule, entry, all, stats, ctxFactory) {
  const value = entry.value;
  switch (rule.type) {
    case 'cellIs': {
      if (isError(value)) return null;
      return compareOperator(value, rule.operator, rule.value, rule.value2)
        ? { style: rule.style } : null;
    }
    case 'formula': {
      if (!rule.formula || !ctxFactory) return null;
      try {
        const ctx = ctxFactory(entry.row, entry.col, rule);
        const ast = ctx.__ast || parseFormula(rule.formula);
        const result = evaluateAst(ast, ctx);
        const scalar = scalarValue(result, ctx);
        return scalar === true || (typeof scalar === 'number' && scalar !== 0)
          ? { style: rule.style } : null;
      } catch {
        return null;
      }
    }
    case 'textContains': {
      if (typeof value !== 'string') return null;
      const needle = String(rule.text ?? rule.value ?? '').toLowerCase();
      const hit = value.toLowerCase().includes(needle);
      return (rule.operator === 'notContains' ? !hit : hit) ? { style: rule.style } : null;
    }
    case 'duplicate': {
      const key = valueKey(value);
      const count = all.filter((e) => valueKey(e.value) === key && value !== null && value !== '').length;
      const hit = rule.operator === 'unique' ? count === 1 : count > 1;
      return hit && value !== null && value !== '' ? { style: rule.style } : null;
    }
    case 'top10': {
      if (typeof value !== 'number' || !stats.sorted) return null;
      let n = rule.topN;
      if (rule.topPercent) n = Math.max(1, Math.ceil(stats.count * rule.topN / 100));
      const threshold = rule.bottom
        ? stats.sorted[Math.min(n - 1, stats.sorted.length - 1)]
        : stats.sorted[Math.max(0, stats.sorted.length - n)];
      const hit = rule.bottom ? value <= threshold : value >= threshold;
      return hit ? { style: rule.style } : null;
    }
    case 'aboveAverage': {
      if (typeof value !== 'number') return null;
      const hit = rule.operator === 'belowAverage' ? value < stats.mean : value > stats.mean;
      return hit ? { style: rule.style } : null;
    }
    case 'colorScale': {
      if (typeof value !== 'number') return null;
      const min = rule.minValue === undefined ? stats.min : rule.minValue;
      const max = rule.maxValue === undefined ? stats.max : rule.maxValue;
      const mid = rule.midValue === undefined ? (min + max) / 2 : rule.midValue;
      let color;
      if (value <= mid) {
        const t = mid === min ? 0 : (value - min) / (mid - min);
        color = interpolateColor(rule.minColor, rule.midColor, clamp01(t));
      } else {
        const t = max === mid ? 1 : (value - mid) / (max - mid);
        color = interpolateColor(rule.midColor, rule.maxColor, clamp01(t));
      }
      return { style: { ...rule.style, backgroundColor: color }, color };
    }
    case 'dataBar': {
      if (typeof value !== 'number') return null;
      const min = rule.minValue === undefined ? Math.min(0, stats.min) : rule.minValue;
      const max = rule.maxValue === undefined ? stats.max : rule.maxValue;
      const ratio = max === min ? 0 : clamp01((value - min) / (max - min));
      return { style: rule.style, dataBar: { ratio, color: rule.barColor } };
    }
    case 'iconSet': {
      if (typeof value !== 'number') return null;
      const min = stats.min;
      const max = stats.max;
      const t = max === min ? 1 : (value - min) / (max - min);
      const icon = t >= 2 / 3 ? 'up' : t >= 1 / 3 ? 'flat' : 'down';
      return { style: rule.style, icon };
    }
    case 'blank': {
      const blank = value === null || value === undefined || value === '';
      return (rule.operator === 'notBlank' ? !blank : blank) ? { style: rule.style } : null;
    }
    case 'error': {
      const hit = isError(value);
      return (rule.operator === 'noError' ? !hit : hit) ? { style: rule.style } : null;
    }
    default:
      return null;
  }
}
function valueKey(v) {
  if (isError(v)) return 'err:' + v.code;
  return typeof v + ':' + String(v).toLowerCase();
}
function clamp01(x) { return Math.max(0, Math.min(1, x)); }
export function compareOperator(value, operator, target, target2) {
  const cmp = compareValues(value, coerceTarget(target, value));
  if (isError(cmp)) return false;
  switch (operator) {
    case 'greaterThan': case '>': return cmp > 0;
    case 'lessThan': case '<': return cmp < 0;
    case 'greaterThanOrEqual': case '>=': return cmp >= 0;
    case 'lessThanOrEqual': case '<=': return cmp <= 0;
    case 'equal': case '=': case '==': return cmp === 0;
    case 'notEqual': case '<>': case '!=': return cmp !== 0;
    case 'between': {
      const lo = compareValues(value, coerceTarget(target, value));
      const hi = compareValues(value, coerceTarget(target2, value));
      return !isError(lo) && !isError(hi) && lo >= 0 && hi <= 0;
    }
    case 'notBetween': {
      const lo = compareValues(value, coerceTarget(target, value));
      const hi = compareValues(value, coerceTarget(target2, value));
      return !isError(lo) && !isError(hi) && (lo < 0 || hi > 0);
    }
    default: return false;
  }
}
function coerceTarget(target, value) {
  if (typeof target === 'string' && typeof value === 'number') {
    const n = toNumber(target);
    return isError(n) ? target : n;
  }
  return target;
}
export function interpolateColor(a, b, t) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return a;
  const mix = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('');
}
export function parseColor(color) {
  const m = String(color).match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = String(color).match(/^#([0-9a-f]{3})$/i);
  if (short) return short[1].split('').map((ch) => parseInt(ch + ch, 16));
  const named = { red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], white: [255, 255, 255], black: [0, 0, 0] };
  return named[String(color).toLowerCase()] || null;
}
export function mergeStyles(base, appliedList) {
  const out = { ...(base || {}) };
  for (const applied of [...(appliedList || [])].reverse()) Object.assign(out, applied.style || {});
  return out;
}
export function makeValidationRule(spec) {
  if (!spec || !spec.range) throw new Error('Validation rule needs a range');
  const range = typeof spec.range === 'string' ? parseRange(spec.range) : spec.range;
  if (!range) throw new Error(`Invalid validation range ${spec.range}`);
  return {
    id: spec.id || `dv${ruleSeq++}`,
    range,
    type: spec.type || 'any',
    operator: spec.operator || 'between',
    min: spec.min,
    max: spec.max,
    value: spec.value,
    list: spec.list || null,
    listRange: spec.listRange || null,
    formula: spec.formula || null,
    allowBlank: spec.allowBlank !== false,
    errorStyle: spec.errorStyle || 'stop',
    errorTitle: spec.errorTitle || 'Invalid value',
    errorMessage: spec.errorMessage || 'The value does not meet the validation criteria.',
    promptTitle: spec.promptTitle || null,
    promptMessage: spec.promptMessage || null,
    showDropDown: spec.showDropDown !== false,
  };
}
export function validateValue(rule, value, ctx = null) {
  const blank = value === null || value === undefined || value === '';
  if (blank) return rule.allowBlank ? ok() : fail(rule, 'Value is required');
  switch (rule.type) {
    case 'any': return ok();
    case 'whole': {
      const n = toNumber(value);
      if (isError(n) || !Number.isInteger(n)) return fail(rule, 'Enter a whole number');
      return checkBounds(rule, n);
    }
    case 'decimal': {
      const n = toNumber(value);
      if (isError(n)) return fail(rule, 'Enter a number');
      return checkBounds(rule, n);
    }
    case 'list': {
      const options = resolveList(rule, ctx);
      const text = toText(value);
      const hit = options.some((option) => {
        const cmp = compareValues(value, option);
        return (!isError(cmp) && cmp === 0) || String(option) === text;
      });
      return hit ? ok() : fail(rule, `Choose one of: ${options.join(', ')}`);
    }
    case 'date': {
      const serial = typeof value === 'number' ? value : parseDateString(String(value));
      if (serial === null || serial === undefined || isError(serial)) return fail(rule, 'Enter a date');
      return checkBounds(rule, serial, dateBound);
    }
    case 'time': {
      const serial = typeof value === 'number' ? value : parseDateString(String(value));
      if (serial === null || serial === undefined) return fail(rule, 'Enter a time');
      const frac = serial - Math.floor(serial);
      return checkBounds(rule, frac, timeBound);
    }
    case 'textLength': {
      const len = String(value).length;
      return checkBounds(rule, len);
    }
    case 'custom': {
      if (!rule.formula || !ctx || !ctx.evaluateFormula) return ok();
      const result = ctx.evaluateFormula(rule.formula, value);
      return result === true || result === 1 ? ok() : fail(rule);
    }
    default:
      return ok();
  }
}
function ok() { return { ok: true, error: null }; }
function fail(rule, message) {
  return {
    ok: false,
    errorStyle: rule.errorStyle,
    title: rule.errorTitle,
    error: message || rule.errorMessage,
  };
}
function dateBound(v) {
  if (typeof v === 'number') return v;
  const parsed = parseDateString(String(v));
  return parsed === null ? NaN : parsed;
}
function timeBound(v) {
  if (typeof v === 'number') return v;
  const parsed = parseDateString(String(v));
  return parsed === null ? NaN : parsed - Math.floor(parsed);
}
function checkBounds(rule, value, coerce = (v) => Number(v)) {
  const min = rule.min === undefined ? rule.value : rule.min;
  const max = rule.max;
  const lo = min === undefined ? null : coerce(min);
  const hi = max === undefined ? null : coerce(max);
  switch (rule.operator) {
    case 'between': return value >= lo && value <= hi ? ok() : fail(rule);
    case 'notBetween': return value < lo || value > hi ? ok() : fail(rule);
    case 'equal': return value === lo ? ok() : fail(rule);
    case 'notEqual': return value !== lo ? ok() : fail(rule);
    case 'greaterThan': return value > lo ? ok() : fail(rule);
    case 'lessThan': return value < lo ? ok() : fail(rule);
    case 'greaterThanOrEqual': return value >= lo ? ok() : fail(rule);
    case 'lessThanOrEqual': return value <= lo ? ok() : fail(rule);
    default: return ok();
  }
}
export function resolveList(rule, ctx = null) {
  if (Array.isArray(rule.list)) return rule.list.slice();
  if (typeof rule.list === 'string') {
    const range = parseRange(rule.list);
    if (range && ctx && ctx.getRangeValues) {
      return ctx.getRangeValues(range).flat().filter((v) => v !== null && v !== '');
    }
    return rule.list.split(',').map((s) => s.trim());
  }
  if (rule.listRange && ctx && ctx.getRangeValues) {
    const range = typeof rule.listRange === 'string' ? parseRange(rule.listRange) : rule.listRange;
    if (range) return ctx.getRangeValues(range).flat().filter((v) => v !== null && v !== '');
  }
  return [];
}
export function criteriaFromRule(rule) {
  if (rule.type === 'list') return resolveList(rule);
  return null;
}
