import {
  ERR, isError, num, textArg, flattenValues, scalarValue, toText, toNumber, wildcardToRegExp,
} from './fn-helpers.mjs';
import { makeSerial, serialParts, parseDateString, serialToDate } from './values.mjs';
import { formatValue } from './format.mjs';
function str(args, i, ctx, fallback) { return textArg(args, i, ctx, fallback); }
export const TEXT_FUNCTIONS = {
  CHAR: (args, ctx) => {
    const n = num(args, 0, ctx);
    if (isError(n)) return n;
    if (n < 1 || n > 255) return ERR.value();
    return String.fromCharCode(Math.trunc(n));
  },
  UNICHAR: (args, ctx) => {
    const n = num(args, 0, ctx);
    if (isError(n)) return n;
    if (n < 0 || n > 0x10ffff) return ERR.value();
    return String.fromCodePoint(Math.trunc(n));
  },
  CODE: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    return s.length ? s.charCodeAt(0) : ERR.value();
  },
  UNICODE: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    return s.length ? s.codePointAt(0) : ERR.value();
  },
  CLEAN: (args, ctx) => {
    const s = str(args, 0, ctx);
    return isError(s) ? s : s.replace(/[\x00-\x1f\x7f]/g, '');
  },
  CONCAT: (args, ctx) => {
    let out = '';
    for (const v of flattenValues(args)) {
      if (isError(v)) return v;
      const t = toText(v, ctx);
      if (isError(t)) return t;
      out += t;
    }
    return out;
  },
  CONCATENATE: (args, ctx) => {
    let out = '';
    for (const a of args) {
      const t = toText(a, ctx);
      if (isError(t)) return t;
      out += t;
    }
    return out;
  },
  TEXTJOIN: (args, ctx) => {
    const delim = str(args, 0, ctx);
    if (isError(delim)) return delim;
    const ignoreEmpty = scalarValue(args[1]) === true || scalarValue(args[1]) === 1;
    const parts = [];
    for (const v of flattenValues(args.slice(2))) {
      if (isError(v)) return v;
      const t = toText(v, ctx);
      if (isError(t)) return t;
      if (ignoreEmpty && t === '') continue;
      parts.push(t);
    }
    return parts.join(delim);
  },
  EXACT: (args, ctx) => {
    const a = str(args, 0, ctx);
    const b = str(args, 1, ctx);
    if (isError(a)) return a;
    if (isError(b)) return b;
    return a === b;
  },
  FIND: (args, ctx) => findImpl(args, ctx, true),
  SEARCH: (args, ctx) => findImpl(args, ctx, false),
  LEFT: (args, ctx) => {
    const s = str(args, 0, ctx);
    const n = num(args, 1, ctx, 1);
    if (isError(s)) return s;
    if (isError(n)) return n;
    if (n < 0) return ERR.value();
    return s.slice(0, Math.trunc(n));
  },
  RIGHT: (args, ctx) => {
    const s = str(args, 0, ctx);
    const n = num(args, 1, ctx, 1);
    if (isError(s)) return s;
    if (isError(n)) return n;
    if (n < 0) return ERR.value();
    return Math.trunc(n) === 0 ? '' : s.slice(-Math.trunc(n));
  },
  MID: (args, ctx) => {
    const s = str(args, 0, ctx);
    const start = num(args, 1, ctx);
    const count = num(args, 2, ctx);
    if (isError(s)) return s;
    if (isError(start)) return start;
    if (isError(count)) return count;
    if (start < 1 || count < 0) return ERR.value();
    return s.slice(Math.trunc(start) - 1, Math.trunc(start) - 1 + Math.trunc(count));
  },
  LEN: (args, ctx) => {
    const s = str(args, 0, ctx);
    return isError(s) ? s : s.length;
  },
  LOWER: (args, ctx) => {
    const s = str(args, 0, ctx);
    return isError(s) ? s : s.toLowerCase();
  },
  UPPER: (args, ctx) => {
    const s = str(args, 0, ctx);
    return isError(s) ? s : s.toUpperCase();
  },
  PROPER: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    return s.toLowerCase().replace(/(^|[^a-zA-ZÀ-ÿ])([a-zA-ZÀ-ÿ])/g,
      (m, pre, ch) => pre + ch.toUpperCase());
  },
  TRIM: (args, ctx) => {
    const s = str(args, 0, ctx);
    return isError(s) ? s : s.trim().replace(/\s+/g, ' ');
  },
  REPT: (args, ctx) => {
    const s = str(args, 0, ctx);
    const n = num(args, 1, ctx);
    if (isError(s)) return s;
    if (isError(n)) return n;
    if (n < 0) return ERR.value();
    if (s.length * Math.trunc(n) > 32767) return ERR.value('Result too long');
    return s.repeat(Math.trunc(n));
  },
  REPLACE: (args, ctx) => {
    const s = str(args, 0, ctx);
    const start = num(args, 1, ctx);
    const count = num(args, 2, ctx);
    const replacement = str(args, 3, ctx);
    if (isError(s)) return s;
    if (isError(start)) return start;
    if (isError(count)) return count;
    if (isError(replacement)) return replacement;
    if (start < 1 || count < 0) return ERR.value();
    return s.slice(0, Math.trunc(start) - 1) + replacement
      + s.slice(Math.trunc(start) - 1 + Math.trunc(count));
  },
  SUBSTITUTE: (args, ctx) => {
    const s = str(args, 0, ctx);
    const oldText = str(args, 1, ctx);
    const newText = str(args, 2, ctx);
    const instance = num(args, 3, ctx, null);
    if (isError(s)) return s;
    if (isError(oldText)) return oldText;
    if (isError(newText)) return newText;
    if (oldText === '') return s;
    if (instance === null || isError(instance)) return s.split(oldText).join(newText);
    let seen = 0;
    let idx = -1;
    let from = 0;
    while (seen < Math.trunc(instance)) {
      idx = s.indexOf(oldText, from);
      if (idx < 0) return s;
      seen++;
      from = idx + oldText.length;
    }
    return s.slice(0, idx) + newText + s.slice(idx + oldText.length);
  },
  TEXT: (args, ctx) => {
    const value = scalarValue(args[0], ctx);
    const fmt = str(args, 1, ctx);
    if (isError(value)) return value;
    if (isError(fmt)) return fmt;
    if (typeof value === 'number') return formatValue(value, fmt);
    const n = toNumber(value);
    return isError(n) ? toText(value, ctx) : formatValue(n, fmt);
  },
  VALUE: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    const n = toNumber(s);
    return isError(n) ? ERR.value() : n;
  },
  NUMBERVALUE: (args, ctx) => {
    const s = str(args, 0, ctx);
    const decimal = str(args, 1, ctx, '.');
    const group = str(args, 2, ctx, ',');
    if (isError(s)) return s;
    let t = s.trim();
    let pct = 0;
    while (t.endsWith('%')) { pct++; t = t.slice(0, -1).trim(); }
    if (group) t = t.split(group).join('');
    if (decimal && decimal !== '.') t = t.split(decimal).join('.');
    const n = Number(t);
    if (Number.isNaN(n)) return ERR.value();
    return n / 100 ** pct;
  },
  FIXED: (args, ctx) => {
    const x = num(args, 0, ctx);
    const decimals = num(args, 1, ctx, 2);
    const noCommas = scalarValue(args[2]) === true;
    if (isError(x)) return x;
    if (isError(decimals)) return decimals;
    const fmt = (noCommas ? '0' : '#,##0') + (decimals > 0 ? '.' + '0'.repeat(Math.trunc(decimals)) : '');
    return formatValue(x, fmt);
  },
  DOLLAR: (args, ctx) => {
    const x = num(args, 0, ctx);
    const decimals = num(args, 1, ctx, 2);
    if (isError(x)) return x;
    if (isError(decimals)) return decimals;
    const d = Math.max(0, Math.trunc(decimals));
    const fmt = '"$"#,##0' + (d ? '.' + '0'.repeat(d) : '') + ';("$"#,##0' + (d ? '.' + '0'.repeat(d) : '') + ')';
    return formatValue(x, fmt);
  },
  T: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    return typeof v === 'string' ? v : '';
  },
  TEXTBEFORE: (args, ctx) => textBeforeAfter(args, ctx, true),
  TEXTAFTER: (args, ctx) => textBeforeAfter(args, ctx, false),
  TEXTSPLIT: (args, ctx) => {
    const s = str(args, 0, ctx);
    const colDelim = scalarValue(args[1]);
    const rowDelim = args.length > 2 ? scalarValue(args[2]) : null;
    if (isError(s)) return s;
    const rows = rowDelim ? s.split(String(rowDelim)) : [s];
    return rows.map((row) => (colDelim ? row.split(String(colDelim)) : [row]));
  },
  ARRAYTOTEXT: (args, ctx) => {
    const values = flattenValues([args[0]]);
    const strict = num(args, 1, ctx, 0) === 1;
    const parts = values.map((v) => {
      if (typeof v === 'string') return strict ? '"' + v.replace(/"/g, '""') + '"' : v;
      const t = toText(v, ctx);
      return isError(t) ? t.code : t;
    });
    return strict ? '{' + parts.join(',') + '}' : parts.join(', ');
  },
  VALUETOTEXT: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    const strict = num(args, 1, ctx, 0) === 1;
    if (typeof v === 'string') return strict ? '"' + v.replace(/"/g, '""') + '"' : v;
    const t = toText(v, ctx);
    return isError(t) ? t : t;
  },
  REGEXTEST: (args, ctx) => {
    const s = str(args, 0, ctx);
    const pattern = str(args, 1, ctx);
    if (isError(s)) return s;
    if (isError(pattern)) return pattern;
    try {
      return new RegExp(pattern).test(s);
    } catch {
      return ERR.value('Invalid regular expression');
    }
  },
  REGEXEXTRACT: (args, ctx) => {
    const s = str(args, 0, ctx);
    const pattern = str(args, 1, ctx);
    if (isError(s)) return s;
    if (isError(pattern)) return pattern;
    try {
      const m = s.match(new RegExp(pattern));
      return m ? m[0] : ERR.na();
    } catch {
      return ERR.value('Invalid regular expression');
    }
  },
  REGEXREPLACE: (args, ctx) => {
    const s = str(args, 0, ctx);
    const pattern = str(args, 1, ctx);
    const replacement = str(args, 2, ctx);
    if (isError(s)) return s;
    if (isError(pattern)) return pattern;
    if (isError(replacement)) return replacement;
    try {
      return s.replace(new RegExp(pattern, 'g'), replacement);
    } catch {
      return ERR.value('Invalid regular expression');
    }
  },
};
function findImpl(args, ctx, caseSensitive) {
  const needle = str(args, 0, ctx);
  const haystack = str(args, 1, ctx);
  const start = num(args, 2, ctx, 1);
  if (isError(needle)) return needle;
  if (isError(haystack)) return haystack;
  if (isError(start)) return start;
  if (start < 1 || start > haystack.length + 1) return ERR.value();
  if (needle === '') return Math.trunc(start);
  if (caseSensitive) {
    const idx = haystack.indexOf(needle, Math.trunc(start) - 1);
    return idx < 0 ? ERR.value('Text not found') : idx + 1;
  }
  const re = wildcardToRegExp(needle, false);
  const slice = haystack.slice(Math.trunc(start) - 1);
  const m = slice.match(re);
  return m ? Math.trunc(start) + m.index : ERR.value('Text not found');
}
function textBeforeAfter(args, ctx, before) {
  const s = str(args, 0, ctx);
  const delim = str(args, 1, ctx);
  const instance = num(args, 2, ctx, 1);
  if (isError(s)) return s;
  if (isError(delim)) return delim;
  if (delim === '') return before ? '' : s;
  const parts = s.split(delim);
  const n = Math.trunc(isError(instance) ? 1 : instance);
  if (n > 0) {
    if (n > parts.length - 1) return ERR.na();
    return before ? parts.slice(0, n).join(delim) : parts.slice(n).join(delim);
  }
  const fromEnd = parts.length + n;
  if (fromEnd < 0 || fromEnd >= parts.length) return ERR.na();
  return before ? parts.slice(0, fromEnd).join(delim) : parts.slice(fromEnd + 1).join(delim);
}
function dateArg(args, i, ctx) {
  const v = scalarValue(args[i], ctx);
  if (isError(v)) return v;
  if (typeof v === 'string') {
    const parsed = parseDateString(v);
    if (parsed !== null) return parsed;
  }
  return toNumber(v, ctx);
}
export const DATE_FUNCTIONS = {
  DATE: (args, ctx) => {
    const y = num(args, 0, ctx);
    const m = num(args, 1, ctx);
    const d = num(args, 2, ctx);
    if (isError(y)) return y;
    if (isError(m)) return m;
    if (isError(d)) return d;
    if (y < 0 || y > 9999) return ERR.num();
    return makeSerial(Math.trunc(y), Math.trunc(m), Math.trunc(d));
  },
  TIME: (args, ctx) => {
    const h = num(args, 0, ctx);
    const m = num(args, 1, ctx);
    const s = num(args, 2, ctx);
    if (isError(h)) return h;
    if (isError(m)) return m;
    if (isError(s)) return s;
    const total = Math.trunc(h) * 3600 + Math.trunc(m) * 60 + Math.trunc(s);
    if (total < 0) return ERR.num();
    return (total % 86400) / 86400;
  },
  TODAY: (args, ctx) => {
    const now = ctx && ctx.now ? ctx.now() : new Date();
    return makeSerial(now.getFullYear(), now.getMonth() + 1, now.getDate());
  },
  NOW: (args, ctx) => {
    const now = ctx && ctx.now ? ctx.now() : new Date();
    return makeSerial(now.getFullYear(), now.getMonth() + 1, now.getDate(),
      now.getHours(), now.getMinutes(), now.getSeconds());
  },
  DATEVALUE: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    const parsed = parseDateString(s);
    return parsed === null ? ERR.value('Invalid date') : Math.floor(parsed);
  },
  TIMEVALUE: (args, ctx) => {
    const s = str(args, 0, ctx);
    if (isError(s)) return s;
    const parsed = parseDateString(s);
    if (parsed === null) return ERR.value('Invalid time');
    return parsed - Math.floor(parsed);
  },
  DAY: (args, ctx) => partOf(args, ctx, 'day'),
  MONTH: (args, ctx) => partOf(args, ctx, 'month'),
  YEAR: (args, ctx) => partOf(args, ctx, 'year'),
  HOUR: (args, ctx) => partOf(args, ctx, 'hour'),
  MINUTE: (args, ctx) => partOf(args, ctx, 'minute'),
  SECOND: (args, ctx) => partOf(args, ctx, 'second'),
  WEEKDAY: (args, ctx) => {
    const serial = dateArg(args, 0, ctx);
    const type = num(args, 1, ctx, 1);
    if (isError(serial)) return serial;
    if (isError(type)) return type;
    const dow = serialParts(serial).weekday;
    switch (Math.trunc(type)) {
      case 1: return dow + 1;
      case 2: return dow === 0 ? 7 : dow;
      case 3: return dow === 0 ? 6 : dow - 1;
      case 11: return dow === 0 ? 7 : dow;
      case 12: return ((dow + 5) % 7) + 1;
      case 13: return ((dow + 4) % 7) + 1;
      case 14: return ((dow + 3) % 7) + 1;
      case 15: return ((dow + 2) % 7) + 1;
      case 16: return ((dow + 1) % 7) + 1;
      case 17: return dow + 1;
      default: return ERR.num();
    }
  },
  WEEKNUM: (args, ctx) => {
    const serial = dateArg(args, 0, ctx);
    const type = num(args, 1, ctx, 1);
    if (isError(serial)) return serial;
    const p = serialParts(serial);
    const jan1 = makeSerial(p.year, 1, 1);
    const jan1Dow = serialParts(jan1).weekday;
    const startDow = type === 2 || type === 21 ? 1 : 0;
    if (type === 21) return DATE_FUNCTIONS.ISOWEEKNUM(args, ctx);
    const offset = (jan1Dow - startDow + 7) % 7;
    const dayOfYear = Math.floor(serial) - Math.floor(jan1);
    return Math.floor((dayOfYear + offset) / 7) + 1;
  },
  ISOWEEKNUM: (args, ctx) => {
    const serial = dateArg(args, 0, ctx);
    if (isError(serial)) return serial;
    const date = serialToDate(Math.floor(serial));
    const day = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - day + 3);
    const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
    const ftDay = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - ftDay + 3);
    return 1 + Math.round((date - firstThursday) / (7 * 86400000));
  },
  EDATE: (args, ctx) => {
    const serial = dateArg(args, 0, ctx);
    const months = num(args, 1, ctx);
    if (isError(serial)) return serial;
    if (isError(months)) return months;
    const p = serialParts(serial);
    const totalMonths = p.year * 12 + (p.month - 1) + Math.trunc(months);
    const y = Math.floor(totalMonths / 12);
    const m = totalMonths % 12 + 1;
    const lastDay = daysInMonth(y, m);
    const frac = serial - Math.floor(serial);
    return makeSerial(y, m, Math.min(p.day, lastDay)) + frac;
  },
  EOMONTH: (args, ctx) => {
    const serial = dateArg(args, 0, ctx);
    const months = num(args, 1, ctx, 0);
    if (isError(serial)) return serial;
    if (isError(months)) return months;
    const p = serialParts(serial);
    const totalMonths = p.year * 12 + (p.month - 1) + Math.trunc(months);
    const y = Math.floor(totalMonths / 12);
    const m = totalMonths % 12 + 1;
    return makeSerial(y, m, daysInMonth(y, m));
  },
  DAYS: (args, ctx) => {
    const end = dateArg(args, 0, ctx);
    const start = dateArg(args, 1, ctx);
    if (isError(end)) return end;
    if (isError(start)) return start;
    return Math.floor(end) - Math.floor(start);
  },
  DATEDIF: (args, ctx) => {
    const start = dateArg(args, 0, ctx);
    const end = dateArg(args, 1, ctx);
    const unit = str(args, 2, ctx);
    if (isError(start)) return start;
    if (isError(end)) return end;
    if (isError(unit)) return unit;
    if (end < start) return ERR.num();
    const a = serialParts(start);
    const b = serialParts(end);
    switch (unit.toUpperCase()) {
      case 'D': return Math.floor(end) - Math.floor(start);
      case 'M': {
        let months = (b.year - a.year) * 12 + b.month - a.month;
        if (b.day < a.day) months--;
        return months;
      }
      case 'Y': {
        let years = b.year - a.year;
        if (b.month < a.month || (b.month === a.month && b.day < a.day)) years--;
        return years;
      }
      case 'MD': {
        let days = b.day - a.day;
        if (days < 0) {
          const prevMonth = b.month === 1 ? 12 : b.month - 1;
          const prevYear = b.month === 1 ? b.year - 1 : b.year;
          days += daysInMonth(prevYear, prevMonth);
        }
        return days;
      }
      case 'YM': {
        let months = (b.year - a.year) * 12 + b.month - a.month;
        if (b.day < a.day) months--;
        return months % 12;
      }
      case 'YD': {
        const anniversary = makeSerial(b.year, a.month, Math.min(a.day, daysInMonth(b.year, a.month)));
        const base = anniversary <= end ? anniversary : makeSerial(b.year - 1, a.month, a.day);
        return Math.floor(end) - Math.floor(base);
      }
      default: return ERR.num();
    }
  },
  YEARFRAC: (args, ctx) => {
    const start = dateArg(args, 0, ctx);
    const end = dateArg(args, 1, ctx);
    const basis = num(args, 2, ctx, 0);
    if (isError(start)) return start;
    if (isError(end)) return end;
    return yearFrac(start, end, Math.trunc(isError(basis) ? 0 : basis));
  },
  NETWORKDAYS: (args, ctx) => networkDays(args, ctx, false),
  'NETWORKDAYS.INTL': (args, ctx) => networkDays(args, ctx, true),
  WORKDAY: (args, ctx) => workday(args, ctx, false),
  'WORKDAY.INTL': (args, ctx) => workday(args, ctx, true),
  DAYS360: (args, ctx) => {
    const start = dateArg(args, 0, ctx);
    const end = dateArg(args, 1, ctx);
    const european = scalarValue(args[2]) === true;
    if (isError(start)) return start;
    if (isError(end)) return end;
    return days360(start, end, european);
  },
};
function partOf(args, ctx, part) {
  const serial = dateArg(args, 0, ctx);
  if (isError(serial)) return serial;
  if (serial < 0) return ERR.num();
  return serialParts(serial)[part];
}
export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
export function yearFrac(start, end, basis = 0) {
  if (end < start) return -yearFrac(end, start, basis);
  const days = Math.floor(end) - Math.floor(start);
  switch (basis) {
    case 1: {
      const a = serialParts(start);
      const b = serialParts(end);
      let totalDays = 0;
      let years = 0;
      for (let y = a.year; y <= b.year; y++) {
        const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
        totalDays += leap ? 366 : 365;
        years++;
      }
      return days / (totalDays / years);
    }
    case 2: return days / 360;
    case 3: return days / 365;
    case 4: return days360(start, end, true) / 360;
    default: return days360(start, end, false) / 360;
  }
}
export function days360(start, end, european = false) {
  const a = serialParts(start);
  const b = serialParts(end);
  let d1 = a.day;
  let d2 = b.day;
  if (european) {
    if (d1 === 31) d1 = 30;
    if (d2 === 31) d2 = 30;
  } else {
    if (d1 === 31) d1 = 30;
    if (d2 === 31 && d1 >= 30) d2 = 30;
    const febEnd = (p) => p.month === 2 && p.day === daysInMonth(p.year, 2);
    if (febEnd(a)) d1 = 30;
    if (febEnd(b) && febEnd(a)) d2 = 30;
  }
  return (b.year - a.year) * 360 + (b.month - a.month) * 30 + (d2 - d1);
}
function holidaySet(args, index) {
  const set = new Set();
  if (args.length > index && args[index] !== null && args[index] !== undefined) {
    for (const v of flattenValues([args[index]])) {
      if (typeof v === 'number') set.add(Math.floor(v));
      else if (typeof v === 'string') {
        const parsed = parseDateString(v);
        if (parsed !== null) set.add(Math.floor(parsed));
      }
    }
  }
  return set;
}
function weekendDays(mask) {
  if (typeof mask === 'string' && /^[01]{7}$/.test(mask)) {
    const days = new Set();
    const order = [1, 2, 3, 4, 5, 6, 0];
    for (let i = 0; i < 7; i++) if (mask[i] === '1') days.add(order[i]);
    return days;
  }
  switch (Math.trunc(mask)) {
    case 1: return new Set([0, 6]);
    case 2: return new Set([0, 1]);
    case 3: return new Set([1, 2]);
    case 4: return new Set([2, 3]);
    case 5: return new Set([3, 4]);
    case 6: return new Set([4, 5]);
    case 7: return new Set([5, 6]);
    case 11: return new Set([0]);
    case 12: return new Set([1]);
    case 13: return new Set([2]);
    case 14: return new Set([3]);
    case 15: return new Set([4]);
    case 16: return new Set([5]);
    case 17: return new Set([6]);
    default: return new Set([0, 6]);
  }
}
function networkDays(args, ctx, intl) {
  const start = dateArg(args, 0, ctx);
  const end = dateArg(args, 1, ctx);
  if (isError(start)) return start;
  if (isError(end)) return end;
  let weekend = new Set([0, 6]);
  let holidayIndex = 2;
  if (intl) {
    weekend = weekendDays(scalarValue(args[2]) ?? 1);
    holidayIndex = 3;
  }
  const holidays = holidaySet(args, holidayIndex);
  const lo = Math.floor(Math.min(start, end));
  const hi = Math.floor(Math.max(start, end));
  let count = 0;
  for (let d = lo; d <= hi; d++) {
    const dow = serialParts(d).weekday;
    if (!weekend.has(dow) && !holidays.has(d)) count++;
  }
  return end >= start ? count : -count;
}
function workday(args, ctx, intl) {
  const start = dateArg(args, 0, ctx);
  const days = num(args, 1, ctx);
  if (isError(start)) return start;
  if (isError(days)) return days;
  let weekend = new Set([0, 6]);
  let holidayIndex = 2;
  if (intl) {
    weekend = weekendDays(scalarValue(args[2]) ?? 1);
    holidayIndex = 3;
  }
  const holidays = holidaySet(args, holidayIndex);
  let remaining = Math.trunc(days);
  let current = Math.floor(start);
  const step = remaining >= 0 ? 1 : -1;
  while (remaining !== 0) {
    current += step;
    const dow = serialParts(current).weekday;
    if (!weekend.has(dow) && !holidays.has(current)) remaining -= step;
  }
  return current;
}
