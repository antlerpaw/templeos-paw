export class SheetError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'SheetError';
    this.code = code;
    this.isSheetError = true;
  }
  toString() { return this.code; }
}
export const ERR = {
  div0: () => new SheetError('#DIV/0!', 'Division by zero'),
  value: (m) => new SheetError('#VALUE!', m || 'Wrong type of value'),
  ref: (m) => new SheetError('#REF!', m || 'Invalid reference'),
  name: (m) => new SheetError('#NAME?', m || 'Unknown name or function'),
  na: () => new SheetError('#N/A', 'Value not available'),
  num: (m) => new SheetError('#NUM!', m || 'Invalid numeric value'),
  nullErr: () => new SheetError('#NULL!', 'Empty intersection'),
  spill: () => new SheetError('#SPILL!', 'Spill range is blocked'),
  circ: () => new SheetError('#CIRC!', 'Circular reference'),
  calc: (m) => new SheetError('#CALC!', m || 'Calculation error'),
};
export function isError(v) { return v instanceof SheetError; }
export function errorFromCode(code) {
  const known = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#NULL!', '#SPILL!', '#CIRC!', '#CALC!', '#GETTING_DATA'];
  if (!known.includes(code)) return null;
  return new SheetError(code);
}
export class RangeValue {
  constructor(values, sheet = null, startRow = 1, startCol = 1) {
    this.isRange = true;
    this.values = values;
    this.sheet = sheet;
    this.startRow = startRow;
    this.startCol = startCol;
  }
  get rows() { return this.values.length; }
  get cols() { return this.values.length ? this.values[0].length : 0; }
  get endRow() { return this.startRow + this.rows - 1; }
  get endCol() { return this.startCol + this.cols - 1; }
  cell(r, c) {
    if (r < 1 || c < 1 || r > this.rows || c > this.cols) return ERR.ref();
    return this.values[r - 1][c - 1];
  }
  flat() {
    const out = [];
    for (const row of this.values) for (const v of row) out.push(v);
    return out;
  }
}
export function isRange(v) { return v instanceof RangeValue; }
export function isArrayValue(v) { return Array.isArray(v); }
export function to2D(v) {
  if (isRange(v)) return v.values;
  if (Array.isArray(v)) {
    if (!v.length) return [[]];
    if (Array.isArray(v[0])) return v;
    return [v.slice()];
  }
  return [[v]];
}
export function flattenValues(args) {
  const out = [];
  for (const a of args) {
    if (isRange(a)) out.push(...a.flat());
    else if (Array.isArray(a)) {
      for (const row of to2D(a)) for (const v of row) out.push(v);
    } else out.push(a);
  }
  return out;
}
export function scalarValue(v, ctx = null) {
  if (isRange(v)) {
    if (ctx && ctx.row != null && ctx.sheet === v.sheet) {
      const r = ctx.row - v.startRow + 1;
      const c = ctx.col - v.startCol + 1;
      if (v.rows === 1 && c >= 1 && c <= v.cols) return v.values[0][c - 1];
      if (v.cols === 1 && r >= 1 && r <= v.rows) return v.values[r - 1][0];
      if (r >= 1 && r <= v.rows && c >= 1 && c <= v.cols) return v.values[r - 1][c - 1];
    }
    if (v.rows === 1 && v.cols === 1) return v.values[0][0];
    return v.values.length && v.values[0].length ? v.values[0][0] : null;
  }
  if (Array.isArray(v)) {
    const m = to2D(v);
    return m.length && m[0].length ? m[0][0] : null;
  }
  return v;
}
export function toNumber(v, ctx = null) {
  v = scalarValue(v, ctx);
  if (isError(v)) return v;
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isNaN(v) ? ERR.num() : v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return dateToSerial(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return ERR.value('Empty text is not a number');
    if (/^true$/i.test(s)) return 1;
    if (/^false$/i.test(s)) return 0;
    let t = s.replace(/[$€£¥,\s]/g, '');
    let pct = false;
    if (t.endsWith('%')) { pct = true; t = t.slice(0, -1); }
    if (/^\(.*\)$/.test(t)) t = '-' + t.slice(1, -1);
    const frac = t.match(/^(-?\d+)\s+(\d+)\/(\d+)$/);
    if (frac) {
      const d = Number(frac[3]);
      if (d === 0) return ERR.div0();
      return Number(frac[1]) + Math.sign(Number(frac[1]) || 1) * Number(frac[2]) / d;
    }
    const simpleFrac = t.match(/^(-?\d+)\/(\d+)$/);
    if (simpleFrac) {
      if (Number(simpleFrac[2]) === 0) return ERR.div0();
      return Number(simpleFrac[1]) / Number(simpleFrac[2]);
    }
    const n = Number(t);
    if (Number.isNaN(n)) {
      const d = parseDateString(s);
      if (d !== null) return d;
      return ERR.value(`Cannot convert "${v}" to number`);
    }
    return pct ? n / 100 : n;
  }
  return ERR.value();
}
export function toBool(v, ctx = null) {
  v = scalarValue(v, ctx);
  if (isError(v)) return v;
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    if (/^true$/i.test(v.trim())) return true;
    if (/^false$/i.test(v.trim())) return false;
    const n = toNumber(v);
    if (isError(n)) return ERR.value(`Cannot convert "${v}" to boolean`);
    return n !== 0;
  }
  return ERR.value();
}
export function toText(v, ctx = null) {
  v = scalarValue(v, ctx);
  if (isError(v)) return v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return generalNumberText(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}
export function generalNumberText(n) {
  if (!Number.isFinite(n)) return String(n);
  if (Object.is(n, -0)) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(Number(n.toPrecision(15)));
  return s;
}
export function typeRank(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return 1;
  if (typeof v === 'string') return 2;
  if (typeof v === 'boolean') return 3;
  return 4;
}
export function compareValues(a, b, ctx = null) {
  a = scalarValue(a, ctx);
  b = scalarValue(b, ctx);
  if (isError(a)) return a;
  if (isError(b)) return b;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return 0;
  if (a === null || a === undefined) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null || b === undefined) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (typeof a === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean') return a === b ? 0 : a ? 1 : -1;
  const sa = String(a).toLowerCase();
  const sb = String(b).toLowerCase();
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function valuesEqual(a, b, ctx = null) {
  const c = compareValues(a, b, ctx);
  return isError(c) ? c : c === 0;
}
const EPOCH = Date.UTC(1899, 11, 30);
export function dateToSerial(date) {
  const ms = date instanceof Date ? date.getTime() : new Date(date).getTime();
  return (ms - EPOCH) / 86400000;
}
export function serialToDate(serial) {
  return new Date(EPOCH + Math.round(serial * 86400000));
}
export function makeSerial(year, month, day, hour = 0, minute = 0, second = 0) {
  const base = Date.UTC(1899, 11, 30);
  let y = year;
  if (y >= 0 && y < 1900) y += 1900;
  const ms = Date.UTC(y, month - 1, day, hour, minute, second);
  return (ms - base) / 86400000;
}
export function serialParts(serial) {
  const d = serialToDate(serial);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}
export function parseDateString(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return makeSerial(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = t.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (m) return makeSerial(+m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (m) {
    let h = +m[1];
    if (m[4]) {
      const pm = m[4].toLowerCase() === 'pm';
      if (pm && h < 12) h += 12;
      if (!pm && h === 12) h = 0;
    }
    return (h * 3600 + (+m[2]) * 60 + (+(m[3] || 0))) / 86400;
  }
  const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  m = t.match(/^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4})$/i);
  if (m && months[m[2].slice(0, 3).toLowerCase()]) return makeSerial(+m[3], months[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = t.match(/^([a-z]{3,9}) (\d{1,2}),? (\d{4})$/i);
  if (m && months[m[1].slice(0, 3).toLowerCase()]) return makeSerial(+m[3], months[m[1].slice(0, 3).toLowerCase()], +m[2]);
  return null;
}
export function wildcardToRegExp(pattern, anchored = true) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1])) {
      re += escapeRegExp(pattern[++i]);
    } else if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else re += escapeRegExp(ch);
  }
  return new RegExp((anchored ? '^' : '') + re + (anchored ? '$' : ''), 'i');
}
export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
export function matchesCriteria(value, criteria) {
  if (isError(value)) return false;
  if (typeof criteria === 'number' || typeof criteria === 'boolean') {
    const c = compareValues(value, criteria);
    return !isError(c) && c === 0;
  }
  if (criteria === null || criteria === undefined) return value === null || value === undefined || value === '';
  const s = String(criteria);
  const m = s.match(/^(>=|<=|<>|>|<|=)(.*)$/s);
  if (m) {
    const op = m[1];
    const rest = m[2];
    if (rest === '') {
      const blank = value === null || value === undefined || value === '';
      if (op === '=') return blank;
      if (op === '<>') return !blank;
    }
    let target = rest;
    const num = Number(rest);
    if (rest.trim() !== '' && !Number.isNaN(num)) target = num;
    else if (/^true$/i.test(rest)) target = true;
    else if (/^false$/i.test(rest)) target = false;
    else {
      const d = parseDateString(rest);
      if (d !== null && typeof value === 'number') target = d;
    }
    if (typeof target === 'string' && (op === '=' || op === '<>')) {
      const text = value === null || value === undefined ? '' : toText(value);
      if (isError(text)) return false;
      const hit = wildcardToRegExp(target).test(text);
      return op === '=' ? hit : !hit;
    }
    const cmp = compareValues(value, target);
    if (isError(cmp)) return false;
    switch (op) {
      case '=': return cmp === 0;
      case '<>': return cmp !== 0;
      case '>': return cmp > 0;
      case '<': return cmp < 0;
      case '>=': return cmp >= 0;
      case '<=': return cmp <= 0;
      default: return false;
    }
  }
  if (typeof value === 'string' || value === null || value === undefined) {
    const text = value === null || value === undefined ? '' : value;
    return wildcardToRegExp(s).test(text);
  }
  const num = Number(s);
  if (!Number.isNaN(num) && s.trim() !== '') {
    const cmp = compareValues(value, num);
    return !isError(cmp) && cmp === 0;
  }
  const text = toText(value);
  return !isError(text) && wildcardToRegExp(s).test(text);
}
export function numericList(args, { includeText = false, includeBool = false, ignoreErrors = false } = {}) {
  const out = [];
  for (const a of args) {
    const isDirect = !isRange(a) && !Array.isArray(a);
    for (const v of flattenValues([a])) {
      if (isError(v)) {
        if (ignoreErrors) continue;
        return v;
      }
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'number') { out.push(v); continue; }
      if (typeof v === 'boolean') {
        if (includeBool || isDirect) out.push(v ? 1 : 0);
        continue;
      }
      if (typeof v === 'string') {
        if (includeText || isDirect) {
          const n = toNumber(v);
          if (isError(n)) {
            if (isDirect && !ignoreErrors) return n;
            continue;
          }
          out.push(n);
        }
        continue;
      }
    }
  }
  return out;
}
export function firstError(args) {
  for (const v of flattenValues(args)) if (isError(v)) return v;
  return null;
}
export function cloneValue(v) {
  if (isError(v)) return new SheetError(v.code, v.message);
  if (isRange(v)) return new RangeValue(v.values.map((r) => r.map(cloneValue)), v.sheet, v.startRow, v.startCol);
  if (Array.isArray(v)) return v.map(cloneValue);
  if (v instanceof Date) return new Date(v.getTime());
  return v;
}
export function valueToJSON(v) {
  if (isError(v)) return { $error: v.code };
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(valueToJSON);
  return v === undefined ? null : v;
}
export function valueFromJSON(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if (v.$error) return errorFromCode(v.$error) || new SheetError(v.$error);
    if (v.$date) return new Date(v.$date);
  }
  if (Array.isArray(v)) return v.map(valueFromJSON);
  return v;
}
export function inferLiteral(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw;
  const s = raw;
  if (s === '') return null;
  if (/^true$/i.test(s.trim())) return true;
  if (/^false$/i.test(s.trim())) return false;
  const err = errorFromCode(s.trim().toUpperCase());
  if (err && s.trim().startsWith('#')) return err;
  if (/^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s.trim())) return Number(s.trim());
  if (/^-?\d+(\.\d+)?%$/.test(s.trim())) return Number(s.trim().slice(0, -1)) / 100;
  return s;
}
