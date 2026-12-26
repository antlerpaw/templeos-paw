export function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
export function daysInMonth(year, month) {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('month must be 1..12');
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}
export function daysInYear(year) { return isLeapYear(year) ? 366 : 365; }
export function daysFromCivil(year, month, day) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
export function civilFromDays(days) {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: month <= 2 ? y + 1 : y, month, day };
}
export function dayOfWeek(year, month, day) {
  return ((daysFromCivil(year, month, day) + 4) % 7 + 7) % 7;
}
export function dayOfYear(year, month, day) {
  return daysFromCivil(year, month, day) - daysFromCivil(year, 1, 1) + 1;
}
export class CivilDate {
  constructor(year, month, day) {
    if (![year, month, day].every(Number.isInteger)) throw new TypeError('CivilDate parts must be integers');
    if (month < 1 || month > 12) throw new RangeError('month must be 1..12');
    if (day < 1 || day > daysInMonth(year, month)) throw new RangeError(`invalid day ${day} for ${year}-${month}`);
    this.year = year;
    this.month = month;
    this.day = day;
  }
  static fromDays(days) {
    const { year, month, day } = civilFromDays(days);
    return new CivilDate(year, month, day);
  }
  static parse(text) {
    const match = /^([+-]?\d{4,})-(\d{2})-(\d{2})$/.exec(String(text).trim());
    if (!match) throw new SyntaxError(`invalid ISO date: ${text}`);
    return new CivilDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  static today(timeZoneOffsetMinutes = null) {
    const now = new Date();
    if (timeZoneOffsetMinutes === null) {
      return new CivilDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
    }
    const shifted = new Date(now.getTime() + timeZoneOffsetMinutes * 60000);
    return new CivilDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
  }
  get epochDays() { return daysFromCivil(this.year, this.month, this.day); }
  get weekday() { return dayOfWeek(this.year, this.month, this.day); }
  get isoWeekday() { return this.weekday === 0 ? 7 : this.weekday; }
  get dayOfYear() { return dayOfYear(this.year, this.month, this.day); }
  addDays(n) { return CivilDate.fromDays(this.epochDays + n); }
  addMonths(n) {
    const total = (this.year * 12 + (this.month - 1)) + n;
    const year = Math.floor(total / 12);
    const month = ((total % 12) + 12) % 12 + 1;
    const day = Math.min(this.day, daysInMonth(year, month));
    return new CivilDate(year, month, day);
  }
  addYears(n) { return this.addMonths(n * 12); }
  diffDays(other) { return this.epochDays - other.epochDays; }
  compare(other) { return Math.sign(this.epochDays - other.epochDays); }
  equals(other) { return this.epochDays === other.epochDays; }
  isBefore(other) { return this.epochDays < other.epochDays; }
  isAfter(other) { return this.epochDays > other.epochDays; }
  startOfMonth() { return new CivilDate(this.year, this.month, 1); }
  endOfMonth() { return new CivilDate(this.year, this.month, daysInMonth(this.year, this.month)); }
  startOfWeek(weekStartsOn = 1) {
    const offset = ((this.weekday - weekStartsOn) % 7 + 7) % 7;
    return this.addDays(-offset);
  }
  isoWeek() {
    const thursday = this.addDays(4 - this.isoWeekday);
    const weekYear = thursday.year;
    const firstThursday = new CivilDate(weekYear, 1, 4).addDays(4 - new CivilDate(weekYear, 1, 4).isoWeekday);
    const week = 1 + Math.round((thursday.epochDays - firstThursday.epochDays) / 7);
    return { weekYear, week };
  }
  isBusinessDay(holidays = new Set()) {
    return this.weekday >= 1 && this.weekday <= 5 && !holidays.has(this.toString());
  }
  addBusinessDays(n, holidays = new Set()) {
    let date = this;
    const step = n >= 0 ? 1 : -1;
    let remaining = Math.abs(n);
    while (remaining > 0) {
      date = date.addDays(step);
      if (date.isBusinessDay(holidays)) remaining--;
    }
    return date;
  }
  toString() {
    const y = String(Math.abs(this.year)).padStart(4, '0');
    const sign = this.year < 0 ? '-' : '';
    return `${sign}${y}-${String(this.month).padStart(2, '0')}-${String(this.day).padStart(2, '0')}`;
  }
  format(pattern = 'YYYY-MM-DD') {
    const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const replacements = {
      YYYY: String(this.year).padStart(4, '0'),
      YY: String(this.year).slice(-2).padStart(2, '0'),
      MMMM: months[this.month - 1],
      MMM: months[this.month - 1].slice(0, 3),
      MM: String(this.month).padStart(2, '0'),
      M: String(this.month),
      DD: String(this.day).padStart(2, '0'),
      D: String(this.day),
      dddd: weekdays[this.weekday],
      ddd: weekdays[this.weekday].slice(0, 3),
      DDD: String(this.dayOfYear).padStart(3, '0'),
    };
    return pattern.replace(/YYYY|MMMM|dddd|MMM|ddd|DDD|YY|MM|DD|M|D/g, (token) => replacements[token]);
  }
}
export function businessDaysBetween(start, end, holidays = new Set()) {
  let count = 0;
  const step = end.epochDays >= start.epochDays ? 1 : -1;
  let date = start;
  while (!date.equals(end)) {
    date = date.addDays(step);
    if (date.isBusinessDay(holidays)) count += step;
  }
  return count;
}
export function monthCalendar(year, month, { weekStartsOn = 1 } = {}) {
  const first = new CivilDate(year, month, 1);
  const start = first.startOfWeek(weekStartsOn);
  const weeks = [];
  let date = start;
  for (let week = 0; week < 6; week++) {
    const row = [];
    for (let day = 0; day < 7; day++) {
      row.push({ date, inMonth: date.month === month });
      date = date.addDays(1);
    }
    weeks.push(row);
    if (date.month !== month && week >= 4) break;
  }
  return weeks;
}
export class Duration {
  constructor(milliseconds = 0) {
    if (!Number.isFinite(milliseconds)) throw new TypeError('duration must be finite');
    this.milliseconds = milliseconds;
  }
  static from({ days = 0, hours = 0, minutes = 0, seconds = 0, milliseconds = 0 } = {}) {
    return new Duration((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 + milliseconds);
  }
  static parse(text) {
    const iso = /^([+-])?P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(text).trim());
    if (iso && iso.slice(2).some((part) => part !== undefined)) {
      const sign = iso[1] === '-' ? -1 : 1;
      return Duration.from({
        days: Number(iso[2] ?? 0) * 7 + Number(iso[3] ?? 0),
        hours: Number(iso[4] ?? 0),
        minutes: Number(iso[5] ?? 0),
        seconds: Number(iso[6] ?? 0),
      }).scale(sign);
    }
    const units = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
    let total = 0;
    let matched = false;
    const rest = String(text).trim().replace(/(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)/g, (_, amount, unit) => {
      total += Number(amount) * units[unit];
      matched = true;
      return '';
    });
    if (!matched || rest.trim()) throw new SyntaxError(`invalid duration: ${text}`);
    return new Duration(total);
  }
  get seconds() { return this.milliseconds / 1000; }
  get minutes() { return this.milliseconds / 60000; }
  get hours() { return this.milliseconds / 3600000; }
  get days() { return this.milliseconds / 86400000; }
  add(other) { return new Duration(this.milliseconds + other.milliseconds); }
  sub(other) { return new Duration(this.milliseconds - other.milliseconds); }
  scale(factor) { return new Duration(this.milliseconds * factor); }
  negate() { return new Duration(-this.milliseconds); }
  abs() { return new Duration(Math.abs(this.milliseconds)); }
  compare(other) { return Math.sign(this.milliseconds - other.milliseconds); }
  parts() {
    const sign = this.milliseconds < 0 ? -1 : 1;
    let rest = Math.abs(Math.round(this.milliseconds));
    const days = Math.floor(rest / 86400000); rest %= 86400000;
    const hours = Math.floor(rest / 3600000); rest %= 3600000;
    const minutes = Math.floor(rest / 60000); rest %= 60000;
    const seconds = Math.floor(rest / 1000);
    const milliseconds = rest % 1000;
    return { sign, days, hours, minutes, seconds, milliseconds };
  }
  toIsoString() {
    const p = this.parts();
    let out = p.sign < 0 ? '-P' : 'P';
    if (p.days) out += `${p.days}D`;
    const timeParts = [];
    if (p.hours) timeParts.push(`${p.hours}H`);
    if (p.minutes) timeParts.push(`${p.minutes}M`);
    const seconds = p.seconds + p.milliseconds / 1000;
    if (seconds) timeParts.push(`${seconds}S`);
    if (timeParts.length) out += `T${timeParts.join('')}`;
    return out === 'P' || out === '-P' ? 'PT0S' : out;
  }
  toString() {
    const p = this.parts();
    const chunks = [];
    if (p.days) chunks.push(`${p.days}d`);
    if (p.hours) chunks.push(`${p.hours}h`);
    if (p.minutes) chunks.push(`${p.minutes}m`);
    if (p.seconds || (!chunks.length && !p.milliseconds)) chunks.push(`${p.seconds}s`);
    if (p.milliseconds) chunks.push(`${p.milliseconds}ms`);
    return (p.sign < 0 ? '-' : '') + chunks.join(' ');
  }
}
const ZONE_RULES = {
  UTC: { standard: 0 },
  'Europe/Warsaw': { standard: 60, dst: 120, rule: 'eu' },
  'Europe/London': { standard: 0, dst: 60, rule: 'eu' },
  'Europe/Berlin': { standard: 60, dst: 120, rule: 'eu' },
  'America/New_York': { standard: -300, dst: -240, rule: 'us' },
  'America/Chicago': { standard: -360, dst: -300, rule: 'us' },
  'America/Denver': { standard: -420, dst: -360, rule: 'us' },
  'America/Los_Angeles': { standard: -480, dst: -420, rule: 'us' },
  'Asia/Tokyo': { standard: 540 },
  'Asia/Kolkata': { standard: 330 },
  'Australia/Sydney': { standard: 600, dst: 660, rule: 'au' },
  'Pacific/Auckland': { standard: 720, dst: 780, rule: 'nz' },
};
function nthWeekdayOfMonth(year, month, weekday, n) {
  const first = new CivilDate(year, month, 1);
  const offset = ((weekday - first.weekday) % 7 + 7) % 7;
  return first.addDays(offset + (n - 1) * 7);
}
function lastWeekdayOfMonth(year, month, weekday) {
  const last = new CivilDate(year, month, daysInMonth(year, month));
  const offset = ((last.weekday - weekday) % 7 + 7) % 7;
  return last.addDays(-offset);
}
export function supportedTimeZones() { return Object.keys(ZONE_RULES); }
export function timeZoneOffsetMinutes(zone, epochMs) {
  const rule = ZONE_RULES[zone];
  if (!rule) throw new RangeError(`unsupported simplified time zone: ${zone}`);
  if (!rule.rule) return rule.standard;
  const utc = new Date(epochMs);
  const year = utc.getUTCFullYear();
  const atUtc = (date, hourUtc) => date.epochDays * 86400000 + hourUtc * 3600000;
  let dstStart;
  let dstEnd;
  if (rule.rule === 'eu') {
    dstStart = atUtc(lastWeekdayOfMonth(year, 3, 0), 1);
    dstEnd = atUtc(lastWeekdayOfMonth(year, 10, 0), 1);
    return epochMs >= dstStart && epochMs < dstEnd ? rule.dst : rule.standard;
  }
  if (rule.rule === 'us') {
    dstStart = atUtc(nthWeekdayOfMonth(year, 3, 0, 2), 2 - rule.standard / 60);
    dstEnd = atUtc(nthWeekdayOfMonth(year, 11, 0, 1), 2 - rule.dst / 60);
    return epochMs >= dstStart && epochMs < dstEnd ? rule.dst : rule.standard;
  }
  if (rule.rule === 'au') {
    dstStart = atUtc(nthWeekdayOfMonth(year, 10, 0, 1), 2 - rule.standard / 60);
    dstEnd = atUtc(nthWeekdayOfMonth(year, 4, 0, 1), 3 - rule.dst / 60);
    return epochMs >= dstStart || epochMs < dstEnd ? rule.dst : rule.standard;
  }
  if (rule.rule === 'nz') {
    dstStart = atUtc(lastWeekdayOfMonth(year, 9, 0), 2 - rule.standard / 60);
    dstEnd = atUtc(nthWeekdayOfMonth(year, 4, 0, 1), 3 - rule.dst / 60);
    return epochMs >= dstStart || epochMs < dstEnd ? rule.dst : rule.standard;
  }
  return rule.standard;
}
export function zonedParts(epochMs, zone) {
  const offset = timeZoneOffsetMinutes(zone, epochMs);
  const shifted = new Date(epochMs + offset * 60000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    millisecond: shifted.getUTCMilliseconds(),
    weekday: shifted.getUTCDay(),
    offsetMinutes: offset,
    zone,
  };
}
export function epochFromZoned(parts, zone) {
  const utcGuess = Date.UTC(
    parts.year, parts.month - 1, parts.day,
    parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, parts.millisecond ?? 0,
  );
  let offset = timeZoneOffsetMinutes(zone, utcGuess);
  let epoch = utcGuess - offset * 60000;
  const refined = timeZoneOffsetMinutes(zone, epoch);
  if (refined !== offset) {
    offset = refined;
    epoch = utcGuess - offset * 60000;
  }
  return epoch;
}
export function formatOffset(offsetMinutes) {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}
export function formatZonedIso(epochMs, zone) {
  const p = zonedParts(epochMs, zone);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${formatOffset(p.offsetMinutes)}`;
}
export function parseIsoDateTime(text) {
  const match = /^([+-]?\d{4,})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(String(text).trim());
  if (!match) throw new SyntaxError(`invalid ISO date-time: ${text}`);
  const [, year, month, day, hour = '0', minute = '0', second = '0', fraction = '', zone] = match;
  const date = new CivilDate(Number(year), Number(month), Number(day));
  if (Number(hour) > 24 || Number(minute) > 59 || Number(second) > 60) {
    throw new RangeError('time component out of range');
  }
  const millisecond = Number((fraction + '000').slice(0, 3));
  let offsetMinutes = 0;
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    offsetMinutes = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  }
  const epochMs = date.epochDays * 86400000 +
    ((Number(hour) * 60 + Number(minute)) * 60 + Number(second)) * 1000 +
    millisecond - offsetMinutes * 60000;
  return { epochMs, offsetMinutes, hasZone: zone !== undefined, date };
}
export function addMonthsClamped(epochMs, months) {
  const date = new Date(epochMs);
  const civil = new CivilDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()).addMonths(months);
  return Date.UTC(
    civil.year, civil.month - 1, civil.day,
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds(),
  );
}
export function startOfDayUtc(epochMs) {
  return Math.floor(epochMs / 86400000) * 86400000;
}
export function isSameDayUtc(a, b) {
  return startOfDayUtc(a) === startOfDayUtc(b);
}
export function ageOn(birthDate, onDate) {
  let age = onDate.year - birthDate.year;
  const birthdayThisYear = birthDate.addYears(age);
  if (onDate.isBefore(birthdayThisYear)) age--;
  return age;
}
export function dateRange(start, end, stepDays = 1) {
  if (!Number.isInteger(stepDays) || stepDays === 0) throw new RangeError('stepDays must be a non-zero integer');
  const out = [];
  let date = start;
  if (stepDays > 0) {
    while (date.epochDays <= end.epochDays) { out.push(date); date = date.addDays(stepDays); }
  } else {
    while (date.epochDays >= end.epochDays) { out.push(date); date = date.addDays(stepDays); }
  }
  return out;
}
export function relativeTime(epochMs, nowMs = Date.now()) {
  const diffSeconds = Math.round((epochMs - nowMs) / 1000);
  const abs = Math.abs(diffSeconds);
  const units = [
    ['year', 31557600],
    ['month', 2629800],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ];
  for (const [unit, seconds] of units) {
    if (abs >= seconds || unit === 'second') {
      const value = Math.round(abs / seconds);
      const label = `${value} ${unit}${value === 1 ? '' : 's'}`;
      return diffSeconds < 0 ? `${label} ago` : diffSeconds > 0 ? `in ${label}` : 'now';
    }
  }
  return 'now';
}
export class Stopwatch {
  #startedAt = null;
  #accumulated = 0;
  #laps = [];
  #now;
  constructor(now = () => Date.now()) { this.#now = now; }
  get running() { return this.#startedAt !== null; }
  start() {
    if (this.#startedAt === null) this.#startedAt = this.#now();
    return this;
  }
  stop() {
    if (this.#startedAt !== null) {
      this.#accumulated += this.#now() - this.#startedAt;
      this.#startedAt = null;
    }
    return this.elapsedMs;
  }
  reset() {
    this.#startedAt = null;
    this.#accumulated = 0;
    this.#laps = [];
    return this;
  }
  get elapsedMs() {
    return this.#accumulated + (this.#startedAt === null ? 0 : this.#now() - this.#startedAt);
  }
  lap() {
    const total = this.elapsedMs;
    const previous = this.#laps.at(-1)?.total ?? 0;
    const entry = { index: this.#laps.length + 1, total, split: total - previous };
    this.#laps.push(entry);
    return entry;
  }
  get laps() { return [...this.#laps]; }
}
export function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new CivilDate(year, month, day);
}
