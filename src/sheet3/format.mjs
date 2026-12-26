import { isError, serialParts, generalNumberText, toNumber } from './values.mjs';
export const NAMED_FORMATS = {
  general: 'General',
  number: '#,##0.00',
  number0: '#,##0',
  currency: '"$"#,##0.00',
  currencyEUR: '"€"#,##0.00',
  currencyPLN: '#,##0.00" zł"',
  accounting: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  percent: '0.00%',
  percent0: '0%',
  date: 'yyyy-mm-dd',
  dateShort: 'm/d/yyyy',
  dateLong: 'mmmm d, yyyy',
  time: 'h:mm:ss',
  datetime: 'yyyy-mm-dd h:mm',
  fraction: '# ?/?',
  scientific: '0.00E+00',
  text: '@',
};
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function resolveFormat(code) {
  if (!code) return 'General';
  return NAMED_FORMATS[code] || code;
}
export function formatValue(value, code = 'General') {
  return formatValueDetailed(value, code).text;
}
export function formatValueDetailed(value, code = 'General') {
  const fmt = resolveFormat(code);
  if (isError(value)) return { text: value.code, color: null };
  if (value === null || value === undefined) return { text: '', color: null };
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE', color: null };
  if (typeof value === 'string') {
    if (fmt === '@' || fmt === 'General') return { text: value, color: null };
    const sections = splitSections(fmt);
    const textSection = sections.length >= 4 ? sections[3] : null;
    if (textSection) return renderSection(value, textSection, true);
    return { text: value, color: null };
  }
  if (typeof value !== 'number') return { text: String(value), color: null };
  if (!Number.isFinite(value)) return { text: String(value), color: null };
  if (fmt === 'General') return { text: generalNumberText(value), color: null };
  const sections = splitSections(fmt);
  const chosen = pickSection(sections, value);
  if (!chosen) return { text: generalNumberText(value), color: null };
  const useAbs = sections.length > 1 && value < 0 && !hasCondition(sections[0]);
  return renderSection(useAbs ? Math.abs(value) : value, chosen.section, false, value);
}
function splitSections(fmt) {
  const out = [];
  let cur = '';
  let inQuote = false;
  let inBracket = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch === '"') inQuote = !inQuote;
    if (ch === '[' && !inQuote) inBracket = true;
    if (ch === ']' && !inQuote) inBracket = false;
    if (ch === ';' && !inQuote && !inBracket) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}
function hasCondition(section) {
  return /\[\s*(>=|<=|<>|>|<|=)/.test(section);
}
function pickSection(sections, value) {
  const numeric = sections.slice(0, Math.min(3, sections.length));
  const anyCondition = numeric.some(hasCondition);
  if (anyCondition) {
    for (const section of numeric) {
      const m = section.match(/\[\s*(>=|<=|<>|>|<|=)\s*(-?[\d.]+)\s*\]/);
      if (!m) return { section };
      const target = Number(m[2]);
      const ok = { '>': value > target, '<': value < target, '>=': value >= target, '<=': value <= target, '=': value === target, '<>': value !== target }[m[1]];
      if (ok) return { section };
    }
    return { section: 'General' };
  }
  if (sections.length === 1) return { section: sections[0] };
  if (value > 0) return { section: sections[0] };
  if (value < 0) return { section: sections[1] };
  return { section: sections.length >= 3 ? sections[2] : sections[0] };
}
function renderSection(value, section, isText, original = value) {
  let color = null;
  let fmt = section.replace(/\[\s*(>=|<=|<>|>|<|=)\s*-?[\d.]+\s*\]/g, '');
  fmt = fmt.replace(/\[([A-Za-z]+)\]/g, (whole, name) => {
    const colors = ['black', 'blue', 'cyan', 'green', 'magenta', 'red', 'white', 'yellow'];
    if (colors.includes(name.toLowerCase())) { color = name.toLowerCase(); return ''; }
    if (/^[hms]+$/i.test(name)) return whole;
    return '';
  });
  fmt = fmt.replace(/_\(.\)/g, ' ').replace(/\*./g, '');
  if (fmt.trim() === 'General') return { text: isText ? String(value) : generalNumberText(value), color };
  if (isText) {
    return { text: fmt.replace(/@/, String(value)).replace(/"([^"]*)"/g, '$1'), color };
  }
  if (looksLikeDateFormat(fmt)) {
    return { text: renderDateFormat(original, fmt), color };
  }
  return { text: renderNumberFormat(value, fmt), color };
}
function stripQuoted(fmt) {
  return fmt.replace(/"[^"]*"/g, '').replace(/\\./g, '');
}
export function looksLikeDateFormat(fmt) {
  const bare = stripQuoted(fmt).toLowerCase();
  if (/[ymd]/.test(bare) && /(yyyy|yy|mmm|dd|d\/|m\/|d-|m-)/.test(bare)) return true;
  if (/(hh|h):mm/.test(bare)) return true;
  if (/mm:ss/.test(bare)) return true;
  if (/\[(h|m|s)+\]/i.test(fmt)) return true;
  if (/am\/pm|a\/p/i.test(bare)) return true;
  return false;
}
export function renderDateFormat(serial, fmt) {
  const p = serialParts(serial);
  const totalSeconds = Math.round(Math.abs(serial % 1) * 86400);
  let out = '';
  let i = 0;
  const lower = fmt.toLowerCase();
  const ampm = /am\/pm|a\/p/i.test(fmt);
  while (i < fmt.length) {
    const ch = fmt[i];
    if (ch === '"') {
      const end = fmt.indexOf('"', i + 1);
      out += end < 0 ? fmt.slice(i + 1) : fmt.slice(i + 1, end);
      i = end < 0 ? fmt.length : end + 1;
      continue;
    }
    if (ch === '\\') { out += fmt[i + 1] || ''; i += 2; continue; }
    if (ch === '[') {
      const end = fmt.indexOf(']', i);
      const token = fmt.slice(i + 1, end).toLowerCase();
      if (/^h+$/.test(token)) out += String(Math.floor(Math.abs(serial) * 24));
      else if (/^m+$/.test(token)) out += String(Math.floor(Math.abs(serial) * 1440));
      else if (/^s+$/.test(token)) out += String(Math.floor(Math.abs(serial) * 86400));
      i = end + 1;
      continue;
    }
    const rest = lower.slice(i);
    let matched = null;
    const tryTok = (tok, text) => {
      if (rest.startsWith(tok)) { matched = { len: tok.length, text }; return true; }
      return false;
    };
    if (tryTok('am/pm', p.hour < 12 ? 'AM' : 'PM')) { /* ok */ }
    else if (tryTok('a/p', p.hour < 12 ? 'A' : 'P')) { /* ok */ }
    else if (tryTok('yyyy', String(p.year).padStart(4, '0'))) { /* ok */ }
    else if (tryTok('yy', String(p.year % 100).padStart(2, '0'))) { /* ok */ }
    else if (tryTok('mmmm', MONTHS_LONG[p.month - 1])) { /* ok */ }
    else if (tryTok('mmm', MONTHS_SHORT[p.month - 1])) { /* ok */ }
    else if (tryTok('dddd', DAYS_LONG[p.weekday])) { /* ok */ }
    else if (tryTok('ddd', DAYS_SHORT[p.weekday])) { /* ok */ }
    else if (tryTok('dd', String(p.day).padStart(2, '0'))) { /* ok */ }
    else if (tryTok('hh', String(displayHour(p.hour, ampm)).padStart(2, '0'))) { /* ok */ }
    else if (tryTok('ss', String(p.second).padStart(2, '0'))) { /* ok */ }
    else if (tryTok('mm', isMinuteContext(fmt, i) ? String(p.minute).padStart(2, '0') : String(p.month).padStart(2, '0'))) { /* ok */ }
    else if (ch === 'd' || ch === 'D') matched = { len: 1, text: String(p.day) };
    else if (ch === 'h' || ch === 'H') matched = { len: 1, text: String(displayHour(p.hour, ampm)) };
    else if (ch === 's' || ch === 'S') matched = { len: 1, text: String(p.second) };
    else if (ch === 'm' || ch === 'M') {
      matched = { len: 1, text: String(isMinuteContext(fmt, i) ? p.minute : p.month) };
    }
    if (matched) {
      out += matched.text;
      i += matched.len;
      continue;
    }
    out += ch;
    i++;
  }
  void totalSeconds;
  return out;
}
function displayHour(hour, ampm) {
  if (!ampm) return hour;
  const h = hour % 12;
  return h === 0 ? 12 : h;
}
function isMinuteContext(fmt, index) {
  const before = fmt.slice(0, index).toLowerCase();
  const after = fmt.slice(index).toLowerCase();
  if (/h{1,2}:$/.test(before)) return true;
  if (/^m{1,2}:s/.test(after)) return true;
  return false;
}
export function renderNumberFormat(value, fmt) {
  let work = fmt;
  let scale = 1;
  const trailingCommas = work.match(/(0|#)(,+)(?=[^0#]|$)/);
  if (trailingCommas) {
    scale = 1000 ** trailingCommas[2].length;
    work = work.replace(trailingCommas[0], trailingCommas[1]);
  }
  const isPercent = stripQuoted(work).includes('%');
  let scaled = value / scale;
  if (isPercent) scaled *= 100;
  if (/[?#0]\s*\/\s*[?#0]/.test(stripQuoted(work))) {
    return renderFraction(scaled, work);
  }
  if (/e[+-]0/i.test(stripQuoted(work))) {
    return renderScientific(scaled, work);
  }
  const parts = splitNumberPattern(work);
  if (!parts) {
    return unquote(work).replace(/0/g, generalNumberText(scaled));
  }
  const { prefix, intPattern, fracPattern, suffix } = parts;
  const decimals = fracPattern ? fracPattern.length : 0;
  const grouped = intPattern.includes(',');
  const minIntDigits = (intPattern.match(/0/g) || []).length;
  const rounded = roundHalfAway(scaled, decimals);
  const negative = rounded < 0 || (rounded === 0 && scaled < 0);
  const abs = Math.abs(rounded);
  let intPart = Math.floor(abs);
  let fracPart = abs - intPart;
  let fracText = '';
  if (decimals > 0) {
    let digits = Math.round(fracPart * 10 ** decimals);
    if (digits >= 10 ** decimals) { intPart += 1; digits = 0; }
    fracText = String(digits).padStart(decimals, '0');
    let keep = fracText.length;
    while (keep > 0 && fracPattern[keep - 1] === '#' && fracText[keep - 1] === '0') keep--;
    fracText = fracText.slice(0, keep);
  }
  let intText = String(intPart);
  if (intPart === 0 && minIntDigits === 0 && (fracText || decimals > 0)) intText = '';
  else intText = intText.padStart(minIntDigits, '0');
  if (grouped && intText) intText = groupThousands(intText);
  const body = intText + (fracText ? '.' + fracText : '');
  return (negative ? '-' : '') + unquote(prefix) + body + unquote(suffix);
}
function splitNumberPattern(fmt) {
  let start = -1;
  let end = -1;
  let inQuote = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch === '"') inQuote = !inQuote;
    if (inQuote) continue;
    if ('0#?,.'.includes(ch)) {
      if (start < 0) start = i;
      end = i;
    }
  }
  if (start < 0) return null;
  const pattern = fmt.slice(start, end + 1);
  const dot = pattern.indexOf('.');
  return {
    prefix: fmt.slice(0, start),
    intPattern: dot < 0 ? pattern : pattern.slice(0, dot),
    fracPattern: dot < 0 ? '' : pattern.slice(dot + 1).replace(/[^0#?]/g, ''),
    suffix: fmt.slice(end + 1),
  };
}
function unquote(s) {
  return s.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/[$€£¥]/g, (m) => m);
}
export function groupThousands(intText, sep = ',') {
  const sign = intText.startsWith('-') ? '-' : '';
  const digits = sign ? intText.slice(1) : intText;
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += sep;
    out += digits[i];
  }
  return sign + out;
}
export function roundHalfAway(value, decimals) {
  const factor = 10 ** decimals;
  return Math.sign(value) * Math.round(Math.abs(value) * factor + 1e-9) / factor;
}
function renderScientific(value, fmt) {
  const m = fmt.match(/([0#]+)(?:\.([0#]+))?[eE]([+-])(0+)/);
  const decimals = m && m[2] ? m[2].length : 2;
  const expDigits = m ? m[4].length : 2;
  if (value === 0) {
    return '0' + (decimals ? '.' + '0'.repeat(decimals) : '') + 'E+' + '0'.repeat(expDigits);
  }
  const exp = Math.floor(Math.log10(Math.abs(value)));
  const mantissa = value / 10 ** exp;
  const sign = exp < 0 ? '-' : '+';
  return mantissa.toFixed(decimals) + 'E' + sign + String(Math.abs(exp)).padStart(expDigits, '0');
}
function renderFraction(value, fmt) {
  const m = fmt.match(/([#0?]+)?\s*\/\s*([#0?]+)/);
  const maxDen = m ? 10 ** m[2].length - 1 : 9;
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const whole = Math.floor(abs);
  const frac = abs - whole;
  if (frac < 1e-10) return sign + String(whole);
  let bestNum = 0;
  let bestDen = 1;
  let bestErr = Infinity;
  for (let den = 1; den <= Math.max(1, maxDen); den++) {
    const num = Math.round(frac * den);
    const err = Math.abs(frac - num / den);
    if (err < bestErr) { bestErr = err; bestNum = num; bestDen = den; }
  }
  if (bestNum === 0) return sign + String(whole);
  if (bestNum === bestDen) return sign + String(whole + 1);
  const g = gcd(bestNum, bestDen);
  bestNum /= g;
  bestDen /= g;
  if (whole === 0 && !/^[#0]/.test(fmt.trim())) return `${sign}${bestNum}/${bestDen}`;
  if (whole === 0) return `${sign}${bestNum}/${bestDen}`;
  return `${sign}${whole} ${bestNum}/${bestDen}`;
}
function gcd(a, b) { return b === 0 ? a : gcd(b, a % b); }
export function detectFormat(value) {
  if (typeof value === 'number') return 'General';
  if (typeof value === 'string') {
    if (/^-?\d+(\.\d+)?%$/.test(value.trim())) return '0.00%';
    if (/^[$€£]/.test(value.trim())) return 'currency';
  }
  return 'General';
}
export function parseFormattedNumber(text) {
  const n = toNumber(text);
  return isError(n) ? null : n;
}
export function formatCurrency(value, currency = 'USD', locale = 'en-US') {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
  } catch {
    return formatValue(value, '"$"#,##0.00');
  }
}
export function formatPercent(value, decimals = 2) {
  return formatValue(value, '0.' + '0'.repeat(decimals) + '%');
}
