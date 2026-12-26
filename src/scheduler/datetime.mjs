export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const MS_PER_WEEK = 7 * MS_PER_DAY;
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const WEEKDAY_SHORT = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const UNITS_MS = { millisecond: 1, second: MS_PER_SECOND, minute: MS_PER_MINUTE, hour: MS_PER_HOUR, day: MS_PER_DAY, week: MS_PER_WEEK };
export function isValidDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime());
}
export function toDate(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value === "number") return new Date(value);
  if (typeof value === "string") return parseISODateTime(value);
  if (value && typeof value === "object" && "time" in value) return new Date(value.time);
  throw new TypeError(`Cannot convert ${String(value)} to Date`);
}
export function assertDate(value, name = "date") {
  const date = toDate(value);
  if (!isValidDate(date)) throw new RangeError(`Invalid ${name}: ${String(value)}`);
  return date;
}
export function cloneDate(value) {
  return new Date(assertDate(value).getTime());
}
export function now() {
  return new Date();
}
export function parseISODateTime(text) {
  if (typeof text !== "string") throw new TypeError("ISO date-time must be a string");
  const trimmed = text.trim();
  const basic = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z|[+-]\d{2}:?\d{2})?)?$/.exec(trimmed);
  if (basic) {
    const [, y, mo, d, h = "00", mi = "00", s = "00", zone] = basic;
    return buildDate(+y, +mo, +d, +h, +mi, +s, 0, zone);
  }
  const extended = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(trimmed);
  if (extended) {
    const [, y, mo, d, h = "00", mi = "00", s = "00", frac = "0", zone] = extended;
    const ms = Number(frac.padEnd(3, "0"));
    return buildDate(+y, +mo, +d, +h, +mi, +s, ms, zone);
  }
  const fallback = new Date(trimmed);
  if (isValidDate(fallback)) return fallback;
  throw new RangeError(`Unparseable date-time: ${text}`);
}
function buildDate(year, month, day, hour, minute, second, ms, zone) {
  validateParts(year, month, day, hour, minute, second);
  if (zone === "Z" || zone === undefined) {
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  }
  const offset = parseOffsetMinutes(zone);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms) - offset * MS_PER_MINUTE);
}
export function validateParts(year, month, day, hour = 0, minute = 0, second = 0) {
  if (!Number.isInteger(year) || year < 0 || year > 9999) throw new RangeError(`Bad year ${year}`);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError(`Bad month ${month}`);
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) throw new RangeError(`Bad day ${day}`);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError(`Bad hour ${hour}`);
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new RangeError(`Bad minute ${minute}`);
  if (!Number.isInteger(second) || second < 0 || second > 60) throw new RangeError(`Bad second ${second}`);
  return true;
}
export function parseOffsetMinutes(text) {
  if (text === "Z" || text === "UTC" || text === "GMT") return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(String(text).trim());
  if (!match) throw new RangeError(`Bad UTC offset: ${text}`);
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 14 || minutes > 59) throw new RangeError(`UTC offset out of range: ${text}`);
  return sign * (hours * 60 + minutes);
}
export function formatOffsetMinutes(totalMinutes, colon = true) {
  if (!Number.isFinite(totalMinutes)) throw new TypeError("offset must be finite");
  const sign = totalMinutes < 0 ? "-" : "+";
  const abs = Math.abs(Math.trunc(totalMinutes));
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return colon ? `${sign}${hh}:${mm}` : `${sign}${hh}${mm}`;
}
export function pad(value, width = 2) {
  return String(value).padStart(width, "0");
}
export function formatISODateTime(value, options = {}) {
  const date = assertDate(value);
  const offset = options.offsetMinutes ?? 0;
  const shifted = new Date(date.getTime() + offset * MS_PER_MINUTE);
  const base = `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  if (options.dateOnly) return base;
  const time = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
  const frac = options.milliseconds ? `.${pad(shifted.getUTCMilliseconds(), 3)}` : "";
  const zone = offset === 0 && options.zulu !== false ? "Z" : formatOffsetMinutes(offset);
  return `${base}T${time}${frac}${options.omitZone ? "" : zone}`;
}
export function formatBasicDateTime(value) {
  const date = assertDate(value);
  const ymd = `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  const hms = `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `${ymd}T${hms}Z`;
}
export function formatBasicDate(value) {
  const date = assertDate(value);
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}
export function formatDate(value, pattern = "YYYY-MM-DD") {
  const date = assertDate(value);
  const replacements = {
    YYYY: pad(date.getUTCFullYear(), 4),
    YY: pad(date.getUTCFullYear() % 100),
    MMMM: MONTH_NAMES[date.getUTCMonth()],
    MMM: MONTH_SHORT[date.getUTCMonth()],
    MM: pad(date.getUTCMonth() + 1),
    M: String(date.getUTCMonth() + 1),
    DD: pad(date.getUTCDate()),
    D: String(date.getUTCDate()),
    dddd: WEEKDAY_NAMES[date.getUTCDay()],
    ddd: WEEKDAY_NAMES[date.getUTCDay()].slice(0, 3),
    HH: pad(date.getUTCHours()),
    H: String(date.getUTCHours()),
    mm: pad(date.getUTCMinutes()),
    ss: pad(date.getUTCSeconds()),
    A: date.getUTCHours() < 12 ? "AM" : "PM",
    h: String(date.getUTCHours() % 12 || 12),
  };
  return pattern.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|mm|ss|A|h/g, (token) => replacements[token]);
}
export function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
export function daysInMonth(year, month) {
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12) throw new RangeError(`Bad month ${month}`);
  return lengths[month - 1];
}
export function daysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}
export function dayOfYear(value) {
  const date = assertDate(value);
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.floor((startOfDay(date).getTime() - start) / MS_PER_DAY) + 1;
}
export function dateFromDayOfYear(year, ordinal) {
  if (ordinal < 1 || ordinal > daysInYear(year)) throw new RangeError(`Bad ordinal ${ordinal}`);
  return new Date(Date.UTC(year, 0, ordinal));
}
export function isoWeek(value) {
  const date = startOfDay(assertDate(value));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / MS_PER_DAY + 1) / 7);
  return { year: date.getUTCFullYear(), week, weekday: day };
}
export function isoWeekString(value) {
  const { year, week, weekday } = isoWeek(value);
  return `${year}-W${pad(week)}-${weekday}`;
}
export function quarterOf(value) {
  return Math.floor(assertDate(value).getUTCMonth() / 3) + 1;
}
export function addMilliseconds(value, amount) {
  return new Date(assertDate(value).getTime() + amount);
}
export function addSeconds(value, amount) {
  return addMilliseconds(value, amount * MS_PER_SECOND);
}
export function addMinutes(value, amount) {
  return addMilliseconds(value, amount * MS_PER_MINUTE);
}
export function addHours(value, amount) {
  return addMilliseconds(value, amount * MS_PER_HOUR);
}
export function addDays(value, amount) {
  return addMilliseconds(value, amount * MS_PER_DAY);
}
export function addWeeks(value, amount) {
  return addMilliseconds(value, amount * MS_PER_WEEK);
}
export function addMonths(value, amount) {
  const date = assertDate(value);
  const targetMonth = date.getUTCMonth() + amount;
  const year = date.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const day = Math.min(date.getUTCDate(), daysInMonth(year, month + 1));
  return new Date(Date.UTC(year, month, day, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
}
export function addYears(value, amount) {
  return addMonths(value, amount * 12);
}
export function add(value, amount, unit) {
  const normalized = normalizeUnit(unit);
  if (normalized === "month") return addMonths(value, amount);
  if (normalized === "year") return addYears(value, amount);
  if (normalized === "quarter") return addMonths(value, amount * 3);
  return addMilliseconds(value, amount * UNITS_MS[normalized]);
}
export function subtract(value, amount, unit) {
  return add(value, -amount, unit);
}
export function normalizeUnit(unit) {
  const key = String(unit).toLowerCase().replace(/s$/, "");
  const aliases = { ms: "millisecond", sec: "second", min: "minute", hr: "hour", wk: "week", mo: "month", yr: "year" };
  const resolved = aliases[key] ?? key;
  const known = ["millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", "year"];
  if (!known.includes(resolved)) throw new RangeError(`Unknown time unit: ${unit}`);
  return resolved;
}
export function diffMilliseconds(a, b) {
  return assertDate(a).getTime() - assertDate(b).getTime();
}
export function diff(a, b, unit = "millisecond", fractional = false) {
  const normalized = normalizeUnit(unit);
  if (normalized === "month" || normalized === "year" || normalized === "quarter") {
    const months = diffMonths(a, b, fractional);
    if (normalized === "month") return months;
    if (normalized === "quarter") return fractional ? months / 3 : Math.trunc(months / 3);
    return fractional ? months / 12 : Math.trunc(months / 12);
  }
  const raw = diffMilliseconds(a, b) / UNITS_MS[normalized];
  return fractional ? raw : Math.trunc(raw);
}
export function diffMonths(a, b, fractional = false) {
  const start = assertDate(b);
  const end = assertDate(a);
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const anchor = addMonths(start, months);
  if (months > 0 && anchor > end) months -= 1;
  if (months < 0 && anchor < end) months += 1;
  if (!fractional) return months;
  const base = addMonths(start, months);
  const next = addMonths(start, months + (end >= base ? 1 : -1));
  const span = next.getTime() - base.getTime();
  return span === 0 ? months : months + (end.getTime() - base.getTime()) / span;
}
export function startOfDay(value) {
  const date = assertDate(value);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
export function endOfDay(value) {
  return new Date(startOfDay(value).getTime() + MS_PER_DAY - 1);
}
export function startOfWeek(value, weekStartsOn = 1) {
  const date = startOfDay(value);
  const delta = (date.getUTCDay() - weekStartsOn + 7) % 7;
  return addDays(date, -delta);
}
export function endOfWeek(value, weekStartsOn = 1) {
  return new Date(startOfWeek(value, weekStartsOn).getTime() + MS_PER_WEEK - 1);
}
export function startOfMonth(value) {
  const date = assertDate(value);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}
export function endOfMonth(value) {
  const date = assertDate(value);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 1);
}
export function startOfQuarter(value) {
  const date = assertDate(value);
  return new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1));
}
export function endOfQuarter(value) {
  return new Date(addMonths(startOfQuarter(value), 3).getTime() - 1);
}
export function startOfYear(value) {
  return new Date(Date.UTC(assertDate(value).getUTCFullYear(), 0, 1));
}
export function endOfYear(value) {
  return new Date(Date.UTC(assertDate(value).getUTCFullYear() + 1, 0, 1) - 1);
}
export function startOf(value, unit, weekStartsOn = 1) {
  const normalized = normalizeUnit(unit);
  if (normalized === "day") return startOfDay(value);
  if (normalized === "week") return startOfWeek(value, weekStartsOn);
  if (normalized === "month") return startOfMonth(value);
  if (normalized === "quarter") return startOfQuarter(value);
  if (normalized === "year") return startOfYear(value);
  const date = assertDate(value);
  if (normalized === "hour") return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours()));
  if (normalized === "minute") return new Date(Math.floor(date.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE);
  if (normalized === "second") return new Date(Math.floor(date.getTime() / MS_PER_SECOND) * MS_PER_SECOND);
  return date;
}
export function endOf(value, unit, weekStartsOn = 1) {
  const normalized = normalizeUnit(unit);
  if (normalized === "month") return endOfMonth(value);
  if (normalized === "quarter") return endOfQuarter(value);
  if (normalized === "year") return endOfYear(value);
  if (normalized === "week") return endOfWeek(value, weekStartsOn);
  const start = startOf(value, normalized, weekStartsOn);
  return new Date(add(start, 1, normalized).getTime() - 1);
}
export function isSameDay(a, b) {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}
export function isSameMonth(a, b) {
  const x = assertDate(a);
  const y = assertDate(b);
  return x.getUTCFullYear() === y.getUTCFullYear() && x.getUTCMonth() === y.getUTCMonth();
}
export function isBefore(a, b) {
  return assertDate(a) < assertDate(b);
}
export function isAfter(a, b) {
  return assertDate(a) > assertDate(b);
}
export function isBetween(value, start, end, inclusive = true) {
  const time = assertDate(value).getTime();
  const lo = Math.min(assertDate(start).getTime(), assertDate(end).getTime());
  const hi = Math.max(assertDate(start).getTime(), assertDate(end).getTime());
  return inclusive ? time >= lo && time <= hi : time > lo && time < hi;
}
export function compareDates(a, b) {
  return assertDate(a).getTime() - assertDate(b).getTime();
}
export function minDate(values) {
  if (!values.length) return null;
  return new Date(Math.min(...values.map((v) => assertDate(v).getTime())));
}
export function maxDate(values) {
  if (!values.length) return null;
  return new Date(Math.max(...values.map((v) => assertDate(v).getTime())));
}
export function clampDate(value, start, end) {
  const time = assertDate(value).getTime();
  const lo = assertDate(start).getTime();
  const hi = assertDate(end).getTime();
  return new Date(Math.min(Math.max(time, Math.min(lo, hi)), Math.max(lo, hi)));
}
export function sortDates(values, descending = false) {
  return values.map(cloneDate).sort((a, b) => (descending ? b - a : a - b));
}
export function roundTo(value, minutes) {
  if (!(minutes > 0)) throw new RangeError("roundTo minutes must be positive");
  const step = minutes * MS_PER_MINUTE;
  return new Date(Math.round(assertDate(value).getTime() / step) * step);
}
export function floorTo(value, minutes) {
  if (!(minutes > 0)) throw new RangeError("floorTo minutes must be positive");
  const step = minutes * MS_PER_MINUTE;
  return new Date(Math.floor(assertDate(value).getTime() / step) * step);
}
export function ceilTo(value, minutes) {
  if (!(minutes > 0)) throw new RangeError("ceilTo minutes must be positive");
  const step = minutes * MS_PER_MINUTE;
  return new Date(Math.ceil(assertDate(value).getTime() / step) * step);
}
export function eachDay(start, end) {
  const result = [];
  let cursor = startOfDay(start);
  const last = startOfDay(end);
  if (cursor > last) return result;
  while (cursor <= last) {
    result.push(new Date(cursor));
    cursor = addDays(cursor, 1);
  }
  return result;
}
export function eachInterval(start, end, amount, unit) {
  const result = [];
  let cursor = assertDate(start);
  const last = assertDate(end);
  let guard = 0;
  while (cursor <= last && guard < 100000) {
    result.push(new Date(cursor));
    cursor = add(cursor, amount, unit);
    guard += 1;
  }
  if (guard >= 100000) throw new RangeError("eachInterval exceeded safety limit");
  return result;
}
export function isWeekend(value) {
  const day = assertDate(value).getUTCDay();
  return day === 0 || day === 6;
}
export function isBusinessDay(value, holidays = []) {
  if (isWeekend(value)) return false;
  const key = formatISODateTime(value, { dateOnly: true });
  return !holidays.some((h) => formatISODateTime(h, { dateOnly: true }) === key);
}
export function addBusinessDays(value, amount, holidays = []) {
  let cursor = assertDate(value);
  const step = amount >= 0 ? 1 : -1;
  let remaining = Math.abs(amount);
  while (remaining > 0) {
    cursor = addDays(cursor, step);
    if (isBusinessDay(cursor, holidays)) remaining -= 1;
  }
  return cursor;
}
export function businessDaysBetween(start, end, holidays = []) {
  const a = startOfDay(start);
  const b = startOfDay(end);
  if (a.getTime() === b.getTime()) return 0;
  const sign = b > a ? 1 : -1;
  let count = 0;
  let cursor = new Date(a);
  while (cursor.getTime() !== b.getTime()) {
    cursor = addDays(cursor, sign);
    if (isBusinessDay(cursor, holidays)) count += 1;
  }
  return sign * count;
}
export function nextWeekday(value, weekday, inclusive = false) {
  const date = assertDate(value);
  let delta = (weekday - date.getUTCDay() + 7) % 7;
  if (delta === 0 && !inclusive) delta = 7;
  return addDays(date, delta);
}
export function previousWeekday(value, weekday, inclusive = false) {
  const date = assertDate(value);
  let delta = (date.getUTCDay() - weekday + 7) % 7;
  if (delta === 0 && !inclusive) delta = 7;
  return addDays(date, -delta);
}
export function nthWeekdayOfMonth(year, month, weekday, n) {
  if (n === 0 || Math.abs(n) > 5) throw new RangeError("n must be in -5..-1 or 1..5");
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const candidate = addDays(nextWeekday(first, weekday, true), (n - 1) * 7);
    return candidate.getUTCMonth() === month - 1 ? candidate : null;
  }
  const last = new Date(Date.UTC(year, month, 0));
  const candidate = addDays(previousWeekday(last, weekday, true), (n + 1) * 7);
  return candidate.getUTCMonth() === month - 1 ? candidate : null;
}
export function weekdaysInMonth(year, month, weekday) {
  const result = [];
  for (let n = 1; n <= 5; n += 1) {
    const date = nthWeekdayOfMonth(year, month, weekday, n);
    if (date) result.push(date);
  }
  return result;
}
export function parseDuration(text) {
  if (typeof text === "number") return text;
  const trimmed = String(text).trim();
  const iso = /^-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(trimmed);
  if (iso && trimmed.includes("P")) {
    const sign = trimmed.startsWith("-") ? -1 : 1;
    const [, weeks = 0, days = 0, hours = 0, minutes = 0, seconds = 0] = iso;
    return sign * (((+weeks * 7 + +days) * 24 + +hours) * 60 + +minutes) * MS_PER_MINUTE + sign * +seconds * MS_PER_SECOND;
  }
  const parts = [...trimmed.matchAll(/(-?\d+(?:\.\d+)?)\s*(ms|s|sec|m|min|h|hr|d|w)/gi)];
  if (!parts.length) throw new RangeError(`Bad duration: ${text}`);
  const factors = { ms: 1, s: MS_PER_SECOND, sec: MS_PER_SECOND, m: MS_PER_MINUTE, min: MS_PER_MINUTE, h: MS_PER_HOUR, hr: MS_PER_HOUR, d: MS_PER_DAY, w: MS_PER_WEEK };
  return parts.reduce((sum, [, amount, unit]) => sum + Number(amount) * factors[unit.toLowerCase()], 0);
}
export function formatDuration(milliseconds, options = {}) {
  const sign = milliseconds < 0 ? "-" : "";
  let rest = Math.abs(Math.round(milliseconds));
  const units = [["w", MS_PER_WEEK], ["d", MS_PER_DAY], ["h", MS_PER_HOUR], ["m", MS_PER_MINUTE], ["s", MS_PER_SECOND]];
  const pieces = [];
  for (const [label, size] of units) {
    const amount = Math.floor(rest / size);
    if (amount > 0 || (options.verbose && pieces.length)) pieces.push(`${amount}${label}`);
    rest -= amount * size;
    if (options.maxParts && pieces.length >= options.maxParts) break;
  }
  if (!pieces.length) return rest ? `${sign}${rest}ms` : "0s";
  return sign + pieces.join(options.separator ?? " ");
}
export function formatISODuration(milliseconds) {
  const sign = milliseconds < 0 ? "-" : "";
  let rest = Math.abs(Math.round(milliseconds / MS_PER_SECOND));
  const days = Math.floor(rest / 86400);
  rest -= days * 86400;
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  const seconds = rest - minutes * 60;
  const datePart = days ? `${days}D` : "";
  const timePart = hours || minutes || seconds ? `T${hours ? `${hours}H` : ""}${minutes ? `${minutes}M` : ""}${seconds ? `${seconds}S` : ""}` : "";
  return `${sign}P${datePart}${timePart || (datePart ? "" : "T0S")}`;
}
export function humanizeRelative(value, reference = new Date()) {
  const delta = diffMilliseconds(value, reference);
  const abs = Math.abs(delta);
  const suffix = delta >= 0 ? "from now" : "ago";
  if (abs < MS_PER_MINUTE) return delta >= 0 ? "in a few seconds" : "a few seconds ago";
  if (abs < MS_PER_HOUR) return `${Math.round(abs / MS_PER_MINUTE)} minutes ${suffix}`;
  if (abs < MS_PER_DAY) return `${Math.round(abs / MS_PER_HOUR)} hours ${suffix}`;
  if (abs < MS_PER_WEEK) return `${Math.round(abs / MS_PER_DAY)} days ${suffix}`;
  if (abs < 30 * MS_PER_DAY) return `${Math.round(abs / MS_PER_WEEK)} weeks ${suffix}`;
  if (abs < 365 * MS_PER_DAY) return `${Math.round(abs / (30 * MS_PER_DAY))} months ${suffix}`;
  return `${Math.round(abs / (365 * MS_PER_DAY))} years ${suffix}`;
}
export function timeOfDayMinutes(value) {
  const date = assertDate(value);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}
export function setTimeOfDay(value, hours, minutes = 0, seconds = 0, ms = 0) {
  const date = assertDate(value);
  validateParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hours, minutes, seconds);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes, seconds, ms));
}
export function parseTimeOfDay(text) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(String(text).trim());
  if (!match) throw new RangeError(`Bad time of day: ${text}`);
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  const meridiem = match[4]?.toUpperCase();
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59 || seconds > 59) throw new RangeError(`Time out of range: ${text}`);
  return { hours, minutes, seconds, totalMinutes: hours * 60 + minutes };
}
export function formatTimeOfDay(totalMinutes) {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
}
export function ageOn(birthDate, onDate = new Date()) {
  const birth = assertDate(birthDate);
  const on = assertDate(onDate);
  let age = on.getUTCFullYear() - birth.getUTCFullYear();
  const birthday = new Date(Date.UTC(on.getUTCFullYear(), birth.getUTCMonth(), birth.getUTCDate()));
  if (on < birthday) age -= 1;
  return age;
}
export function overlaps(aStart, aEnd, bStart, bEnd, touching = false) {
  const a0 = assertDate(aStart).getTime();
  const a1 = assertDate(aEnd).getTime();
  const b0 = assertDate(bStart).getTime();
  const b1 = assertDate(bEnd).getTime();
  return touching ? a0 <= b1 && b0 <= a1 : a0 < b1 && b0 < a1;
}
export function intervalOverlapMs(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(assertDate(aStart).getTime(), assertDate(bStart).getTime());
  const end = Math.min(assertDate(aEnd).getTime(), assertDate(bEnd).getTime());
  return Math.max(0, end - start);
}
export function makeInterval(start, end) {
  const s = assertDate(start);
  const e = assertDate(end);
  if (e < s) throw new RangeError("Interval end precedes start");
  return { start: s, end: e, durationMs: e - s };
}
export function intervalFromDuration(start, durationMs) {
  const s = assertDate(start);
  if (!(durationMs >= 0)) throw new RangeError("duration must be non-negative");
  return { start: s, end: new Date(s.getTime() + durationMs), durationMs };
}
