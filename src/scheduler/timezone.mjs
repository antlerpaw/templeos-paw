import { assertDate, formatOffsetMinutes, parseOffsetMinutes, pad, MS_PER_MINUTE, MS_PER_HOUR, MS_PER_DAY } from "./datetime.mjs";
export const KNOWN_ZONES = [
  "UTC", "Europe/Warsaw", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Moscow",
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Sao_Paulo",
  "Asia/Tokyo", "Asia/Shanghai", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney", "Pacific/Auckland",
  "Africa/Cairo", "Asia/Singapore", "Asia/Seoul", "America/Toronto", "Europe/Madrid", "Europe/Rome",
];
const FIXED_OFFSETS = {
  UTC: 0, GMT: 0, "Asia/Tokyo": 540, "Asia/Shanghai": 480, "Asia/Kolkata": 330,
  "Asia/Dubai": 240, "Asia/Singapore": 480, "Asia/Seoul": 540, "Europe/Moscow": 180,
};
const formatterCache = new Map();
export function isFixedOffsetZone(zone) {
  return typeof zone === "string" && /^[+-]\d{2}:?\d{2}$/.test(zone);
}
export function isKnownZone(zone) {
  if (isFixedOffsetZone(zone)) return true;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export function assertZone(zone) {
  if (!zone || typeof zone !== "string") throw new TypeError("time zone must be a non-empty string");
  if (!isKnownZone(zone)) throw new RangeError(`Unknown time zone: ${zone}`);
  return zone;
}
function formatterFor(zone) {
  if (!formatterCache.has(zone)) {
    formatterCache.set(zone, new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    }));
  }
  return formatterCache.get(zone);
}
export function zonedParts(value, zone) {
  const date = assertDate(value);
  assertZone(zone);
  if (isFixedOffsetZone(zone) || zone === "UTC" || zone === "GMT") {
    const offset = zone === "UTC" || zone === "GMT" ? 0 : parseOffsetMinutes(zone);
    const shifted = new Date(date.getTime() + offset * MS_PER_MINUTE);
    return partsFromUTC(shifted, offset);
  }
  const fields = {};
  for (const part of formatterFor(zone).formatToParts(date)) {
    if (part.type !== "literal") fields[part.type] = part.value;
  }
  const hour = Number(fields.hour) % 24;
  const asUTC = Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day), hour, Number(fields.minute), Number(fields.second));
  const offsetMinutes = Math.round((asUTC - Math.floor(date.getTime() / 1000) * 1000) / MS_PER_MINUTE);
  return {
    year: Number(fields.year), month: Number(fields.month), day: Number(fields.day),
    hour, minute: Number(fields.minute), second: Number(fields.second),
    millisecond: date.getUTCMilliseconds(), weekday: fields.weekday, offsetMinutes,
  };
}
function partsFromUTC(date, offsetMinutes) {
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(), weekday: weekdays[date.getUTCDay()], offsetMinutes,
  };
}
export function offsetMinutesAt(value, zone) {
  if (zone in FIXED_OFFSETS) return FIXED_OFFSETS[zone];
  if (isFixedOffsetZone(zone)) return parseOffsetMinutes(zone);
  return zonedParts(value, zone).offsetMinutes;
}
export function offsetStringAt(value, zone) {
  return formatOffsetMinutes(offsetMinutesAt(value, zone));
}
export function formatInZone(value, zone, options = {}) {
  const parts = zonedParts(value, zone);
  const date = `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
  const time = `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
  if (options.dateOnly) return date;
  if (options.timeOnly) return time;
  const suffix = options.withOffset === false ? "" : formatOffsetMinutes(parts.offsetMinutes);
  return `${date}T${time}${suffix}`;
}
export function wallTimeToUTC(parts, zone) {
  assertZone(zone);
  const { year, month, day, hour = 0, minute = 0, second = 0, millisecond = 0 } = parts;
  const guessUTC = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  if (isFixedOffsetZone(zone) || zone in FIXED_OFFSETS) {
    const offset = isFixedOffsetZone(zone) ? parseOffsetMinutes(zone) : FIXED_OFFSETS[zone];
    return new Date(guessUTC - offset * MS_PER_MINUTE);
  }
  let candidate = guessUTC;
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const offset = offsetMinutesAt(new Date(candidate), zone);
    const next = guessUTC - offset * MS_PER_MINUTE;
    if (next === candidate) break;
    candidate = next;
  }
  return resolveAmbiguousWallTime(new Date(candidate), parts, zone);
}
function resolveAmbiguousWallTime(candidate, parts, zone) {
  const matches = (date) => {
    const p = zonedParts(date, zone);
    return p.year === parts.year && p.month === parts.month && p.day === parts.day
      && p.hour === (parts.hour ?? 0) && p.minute === (parts.minute ?? 0);
  };
  if (matches(candidate)) {
    const earlier = new Date(candidate.getTime() - MS_PER_HOUR);
    if (matches(earlier) && offsetMinutesAt(earlier, zone) !== offsetMinutesAt(candidate, zone)) return earlier;
    return candidate;
  }
  for (const shift of [MS_PER_HOUR, -MS_PER_HOUR, 2 * MS_PER_HOUR, -2 * MS_PER_HOUR]) {
    const shifted = new Date(candidate.getTime() + shift);
    if (matches(shifted)) return shifted;
  }
  return candidate;
}
export function parseWallTime(text, zone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(text).trim());
  if (!match) throw new RangeError(`Bad wall time: ${text}`);
  return wallTimeToUTC({
    year: +match[1], month: +match[2], day: +match[3],
    hour: +(match[4] ?? 0), minute: +(match[5] ?? 0), second: +(match[6] ?? 0),
  }, zone);
}
export function convertZone(value, fromZone, toZone) {
  const instant = assertDate(value);
  return {
    instant, fromZone, toZone,
    from: formatInZone(instant, fromZone),
    to: formatInZone(instant, toZone),
    fromOffsetMinutes: offsetMinutesAt(instant, fromZone),
    toOffsetMinutes: offsetMinutesAt(instant, toZone),
    differenceMinutes: offsetMinutesAt(instant, toZone) - offsetMinutesAt(instant, fromZone),
  };
}
export function startOfDayInZone(value, zone) {
  const parts = zonedParts(value, zone);
  return wallTimeToUTC({ year: parts.year, month: parts.month, day: parts.day }, zone);
}
export function endOfDayInZone(value, zone) {
  const start = startOfDayInZone(value, zone);
  const parts = zonedParts(start, zone);
  const next = wallTimeToUTC({ year: parts.year, month: parts.month, day: parts.day + 1 }, zone);
  return new Date(next.getTime() - 1);
}
export function dayLengthHoursInZone(value, zone) {
  const start = startOfDayInZone(value, zone);
  const parts = zonedParts(start, zone);
  const next = wallTimeToUTC({ year: parts.year, month: parts.month, day: parts.day + 1 }, zone);
  return (next - start) / MS_PER_HOUR;
}
export function isDST(value, zone) {
  const date = assertDate(value);
  const january = offsetMinutesAt(new Date(Date.UTC(date.getUTCFullYear(), 0, 15)), zone);
  const july = offsetMinutesAt(new Date(Date.UTC(date.getUTCFullYear(), 6, 15)), zone);
  const standard = Math.min(january, july);
  return offsetMinutesAt(date, zone) > standard;
}
export function dstTransitions(year, zone) {
  assertZone(zone);
  const transitions = [];
  let previousOffset = offsetMinutesAt(new Date(Date.UTC(year, 0, 1)), zone);
  for (let day = 1; day <= 366; day += 1) {
    const probe = new Date(Date.UTC(year, 0, day));
    if (probe.getUTCFullYear() !== year) break;
    const offset = offsetMinutesAt(probe, zone);
    if (offset !== previousOffset) {
      transitions.push(refineTransition(new Date(Date.UTC(year, 0, day - 1)), probe, previousOffset, offset, zone));
      previousOffset = offset;
    }
  }
  return transitions;
}
function refineTransition(lo, hi, fromOffset, toOffset, zone) {
  let low = lo.getTime();
  let high = hi.getTime();
  while (high - low > MS_PER_MINUTE) {
    const mid = Math.floor((low + high) / 2);
    if (offsetMinutesAt(new Date(mid), zone) === fromOffset) low = mid;
    else high = mid;
  }
  return { at: new Date(high), fromOffsetMinutes: fromOffset, toOffsetMinutes: toOffset, springForward: toOffset > fromOffset };
}
export function nextTransition(value, zone) {
  const date = assertDate(value);
  const candidates = [...dstTransitions(date.getUTCFullYear(), zone), ...dstTransitions(date.getUTCFullYear() + 1, zone)];
  return candidates.find((t) => t.at > date) ?? null;
}
export function businessWindowUTC(dateText, zone, startTime = "09:00", endTime = "17:00") {
  const start = parseWallTime(`${dateText}T${startTime}`, zone);
  let end = parseWallTime(`${dateText}T${endTime}`, zone);
  if (end <= start) end = new Date(end.getTime() + MS_PER_DAY);
  return { start, end, zone };
}
export function workingHoursOverlap(dateText, zonesWithHours) {
  const windows = zonesWithHours.map((entry) => businessWindowUTC(dateText, entry.zone, entry.start ?? "09:00", entry.end ?? "17:00"));
  const start = new Date(Math.max(...windows.map((w) => w.start.getTime())));
  const end = new Date(Math.min(...windows.map((w) => w.end.getTime())));
  return { start, end, minutes: Math.max(0, (end - start) / MS_PER_MINUTE), windows };
}
export function zoneAbbreviation(value, zone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(assertDate(value));
    return parts.find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}
export function listZones() {
  if (typeof Intl.supportedValuesOf === "function") {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [...KNOWN_ZONES];
    }
  }
  return [...KNOWN_ZONES];
}
export function searchZones(query) {
  const needle = String(query).toLowerCase().replace(/\s+/g, "_");
  return listZones().filter((zone) => zone.toLowerCase().includes(needle));
}
export function sameWallTimeDifferentZones(parts, zones) {
  return zones.map((zone) => ({ zone, utc: wallTimeToUTC(parts, zone), offsetMinutes: offsetMinutesAt(wallTimeToUTC(parts, zone), zone) }));
}
export function describeInstantAcrossZones(value, zones = KNOWN_ZONES) {
  return zones.map((zone) => ({
    zone,
    local: formatInZone(value, zone),
    offsetMinutes: offsetMinutesAt(value, zone),
    abbreviation: zoneAbbreviation(value, zone),
    isDST: isDST(value, zone),
  }));
}
export function addWallDays(value, days, zone) {
  const parts = zonedParts(value, zone);
  return wallTimeToUTC({ ...parts, day: parts.day + days }, zone);
}
export function addWallMonths(value, months, zone) {
  const parts = zonedParts(value, zone);
  const total = parts.year * 12 + (parts.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const day = Math.min(parts.day, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return wallTimeToUTC({ ...parts, year, month, day }, zone);
}
export function wallClockDifferenceMinutes(a, b, zone) {
  const pa = zonedParts(a, zone);
  const pb = zonedParts(b, zone);
  const toMinutes = (p) => Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / MS_PER_MINUTE;
  return toMinutes(pa) - toMinutes(pb);
}
export class ZonedDateTime {
  constructor(instant, zone) {
    this.instant = assertDate(instant);
    this.zone = assertZone(zone);
  }
  static fromWall(parts, zone) {
    return new ZonedDateTime(wallTimeToUTC(parts, zone), zone);
  }
  static parseWall(text, zone) {
    return new ZonedDateTime(parseWallTime(text, zone), zone);
  }
  get parts() {
    return zonedParts(this.instant, this.zone);
  }
  get offsetMinutes() {
    return offsetMinutesAt(this.instant, this.zone);
  }
  toString() {
    return `${formatInZone(this.instant, this.zone)}[${this.zone}]`;
  }
  toISO() {
    return this.instant.toISOString();
  }
  inZone(zone) {
    return new ZonedDateTime(this.instant, zone);
  }
  addMinutes(minutes) {
    return new ZonedDateTime(new Date(this.instant.getTime() + minutes * MS_PER_MINUTE), this.zone);
  }
  addWallDays(days) {
    return new ZonedDateTime(addWallDays(this.instant, days, this.zone), this.zone);
  }
  startOfDay() {
    return new ZonedDateTime(startOfDayInZone(this.instant, this.zone), this.zone);
  }
  isDST() {
    return isDST(this.instant, this.zone);
  }
}
