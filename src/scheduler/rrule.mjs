import { assertDate, addDays, addMonths, daysInMonth, nthWeekdayOfMonth, parseISODateTime, startOfDay, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "./datetime.mjs";
export const FREQUENCIES = ["YEARLY", "MONTHLY", "WEEKLY", "DAILY", "HOURLY", "MINUTELY", "SECONDLY"];
export const WEEKDAY_CODES = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
export const CODE_BY_WEEKDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
export function parseByDayToken(token) {
  const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(String(token).trim());
  if (!match) throw new RangeError(`Bad BYDAY token: ${token}`);
  return { weekday: WEEKDAY_CODES[match[2].toUpperCase()], ordinal: match[1] ? Number(match[1]) : null, code: match[2].toUpperCase() };
}
function parseIntList(text, name, min, max) {
  const values = String(text).split(",").map((piece) => {
    const value = Number(piece.trim());
    if (!Number.isInteger(value) || value < min || value > max || value === 0 && min < 0) {
      throw new RangeError(`Bad ${name} value: ${piece}`);
    }
    return value;
  });
  return [...new Set(values)];
}
export function parseRRule(input) {
  if (input && typeof input === "object") return normalizeRule(input);
  let text = String(input).trim();
  if (/^RRULE:/i.test(text)) text = text.slice(6);
  const rule = { interval: 1, wkst: 1 };
  for (const piece of text.split(";")) {
    if (!piece.trim()) continue;
    const eq = piece.indexOf("=");
    if (eq < 0) throw new RangeError(`Bad RRULE part: ${piece}`);
    const key = piece.slice(0, eq).trim().toUpperCase();
    const value = piece.slice(eq + 1).trim();
    switch (key) {
      case "FREQ": rule.freq = value.toUpperCase(); break;
      case "INTERVAL": rule.interval = Number(value); break;
      case "COUNT": rule.count = Number(value); break;
      case "UNTIL": rule.until = parseUntil(value); rule.untilRaw = value; break;
      case "BYDAY": case "BYWEEKDAY": rule.byday = value.split(",").map(parseByDayToken); break;
      case "BYMONTHDAY": rule.bymonthday = parseIntList(value, key, -31, 31); break;
      case "BYYEARDAY": rule.byyearday = parseIntList(value, key, -366, 366); break;
      case "BYMONTH": rule.bymonth = parseIntList(value, key, 1, 12); break;
      case "BYHOUR": rule.byhour = parseIntList(value, key, 0, 23); break;
      case "BYMINUTE": rule.byminute = parseIntList(value, key, 0, 59); break;
      case "BYSECOND": rule.bysecond = parseIntList(value, key, 0, 59); break;
      case "BYSETPOS": rule.bysetpos = parseIntList(value, key, -366, 366); break;
      case "BYWEEKNO": rule.byweekno = parseIntList(value, key, -53, 53); break;
      case "WKST": rule.wkst = WEEKDAY_CODES[value.toUpperCase()]; break;
      default: rule[key.toLowerCase()] = value;
    }
  }
  return normalizeRule(rule);
}
function parseUntil(value) {
  if (/^\d{8}$/.test(value)) {
    const date = parseISODateTime(value);
    return new Date(date.getTime() + MS_PER_DAY - 1);
  }
  return parseISODateTime(value);
}
export function normalizeRule(rule) {
  const normalized = { interval: 1, wkst: 1, ...rule };
  normalized.freq = String(normalized.freq ?? "").toUpperCase();
  if (!FREQUENCIES.includes(normalized.freq)) throw new RangeError(`Bad RRULE FREQ: ${rule.freq}`);
  if (!Number.isInteger(normalized.interval) || normalized.interval < 1) throw new RangeError("INTERVAL must be a positive integer");
  if (normalized.count !== undefined && (!Number.isInteger(normalized.count) || normalized.count < 1)) throw new RangeError("COUNT must be a positive integer");
  if (normalized.until !== undefined) normalized.until = assertDate(normalized.until, "UNTIL");
  if (normalized.byday) {
    normalized.byday = normalized.byday.map((entry) => typeof entry === "string" ? parseByDayToken(entry) : entry);
  }
  if (typeof normalized.wkst === "string") normalized.wkst = WEEKDAY_CODES[normalized.wkst.toUpperCase()];
  return normalized;
}
export function formatRRule(input) {
  const rule = parseRRule(input);
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count !== undefined) parts.push(`COUNT=${rule.count}`);
  if (rule.until) parts.push(`UNTIL=${basicUTC(rule.until)}`);
  if (rule.bymonth) parts.push(`BYMONTH=${rule.bymonth.join(",")}`);
  if (rule.byday) parts.push(`BYDAY=${rule.byday.map((d) => `${d.ordinal ?? ""}${d.code ?? CODE_BY_WEEKDAY[d.weekday]}`).join(",")}`);
  if (rule.bymonthday) parts.push(`BYMONTHDAY=${rule.bymonthday.join(",")}`);
  if (rule.byyearday) parts.push(`BYYEARDAY=${rule.byyearday.join(",")}`);
  if (rule.byhour) parts.push(`BYHOUR=${rule.byhour.join(",")}`);
  if (rule.byminute) parts.push(`BYMINUTE=${rule.byminute.join(",")}`);
  if (rule.bysecond) parts.push(`BYSECOND=${rule.bysecond.join(",")}`);
  if (rule.bysetpos) parts.push(`BYSETPOS=${rule.bysetpos.join(",")}`);
  if (rule.wkst !== 1) parts.push(`WKST=${CODE_BY_WEEKDAY[rule.wkst]}`);
  return parts.join(";");
}
function basicUTC(date) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(date.getUTCFullYear(), 4)}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}
export function describeRRule(input) {
  const rule = parseRRule(input);
  const every = rule.interval === 1 ? "every" : `every ${rule.interval}`;
  const unit = { YEARLY: "year", MONTHLY: "month", WEEKLY: "week", DAILY: "day", HOURLY: "hour", MINUTELY: "minute", SECONDLY: "second" }[rule.freq];
  let text = `${every} ${unit}${rule.interval === 1 ? "" : "s"}`;
  if (rule.byday) text += ` on ${rule.byday.map((d) => `${d.ordinal ? `${d.ordinal} ` : ""}${d.code}`).join(", ")}`;
  if (rule.bymonthday) text += ` on day ${rule.bymonthday.join(", ")} of the month`;
  if (rule.bymonth) text += ` in month ${rule.bymonth.join(", ")}`;
  if (rule.count) text += `, ${rule.count} times`;
  if (rule.until) text += `, until ${rule.until.toISOString()}`;
  return text;
}
function timesForDay(dayStart, rule, dtstart) {
  const hours = rule.byhour ?? [dtstart.getUTCHours()];
  const minutes = rule.byminute ?? [dtstart.getUTCMinutes()];
  const seconds = rule.bysecond ?? [dtstart.getUTCSeconds()];
  const result = [];
  for (const hour of hours) {
    for (const minute of minutes) {
      for (const second of seconds) {
        result.push(new Date(dayStart.getTime() + hour * MS_PER_HOUR + minute * MS_PER_MINUTE + second * 1000 + dtstart.getUTCMilliseconds()));
      }
    }
  }
  return result.sort((a, b) => a - b);
}
function monthDayDates(year, month, rule, dtstart) {
  const dim = daysInMonth(year, month);
  let days = null;
  if (rule.bymonthday) {
    days = new Set();
    for (const spec of rule.bymonthday) {
      const day = spec > 0 ? spec : dim + spec + 1;
      if (day >= 1 && day <= dim) days.add(day);
    }
  }
  if (rule.byday) {
    const byDayDays = new Set();
    for (const spec of rule.byday) {
      if (spec.ordinal !== null && spec.ordinal !== undefined) {
        const date = nthWeekdayOfMonth(year, month, spec.weekday, spec.ordinal);
        if (date) byDayDays.add(date.getUTCDate());
      } else {
        for (let day = 1; day <= dim; day += 1) {
          if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === spec.weekday) byDayDays.add(day);
        }
      }
    }
    days = days === null ? byDayDays : new Set([...days].filter((d) => byDayDays.has(d)));
  }
  if (days === null) {
    days = dtstart.getUTCDate() <= dim ? new Set([dtstart.getUTCDate()]) : new Set();
  }
  return [...days].sort((a, b) => a - b).map((day) => new Date(Date.UTC(year, month - 1, day)));
}
function applySetPos(candidates, rule) {
  if (!rule.bysetpos) return candidates;
  const sorted = [...candidates].sort((a, b) => a - b);
  const picked = [];
  for (const pos of rule.bysetpos) {
    const index = pos > 0 ? pos - 1 : sorted.length + pos;
    if (index >= 0 && index < sorted.length) picked.push(sorted[index]);
  }
  return [...new Set(picked.map((d) => d.getTime()))].sort((a, b) => a - b).map((t) => new Date(t));
}
function periodCandidates(rule, dtstart, periodIndex) {
  const freq = rule.freq;
  if (freq === "SECONDLY" || freq === "MINUTELY" || freq === "HOURLY") {
    const stepMs = { SECONDLY: 1000, MINUTELY: MS_PER_MINUTE, HOURLY: MS_PER_HOUR }[freq] * rule.interval;
    const base = new Date(dtstart.getTime() + periodIndex * stepMs);
    if (rule.bymonth && !rule.bymonth.includes(base.getUTCMonth() + 1)) return { candidates: [], periodStart: base };
    if (rule.byhour && freq !== "HOURLY" && !rule.byhour.includes(base.getUTCHours())) return { candidates: [], periodStart: base };
    if (rule.byday && !rule.byday.some((d) => d.weekday === base.getUTCDay())) return { candidates: [], periodStart: base };
    let candidates = [base];
    if (freq === "HOURLY" && (rule.byminute || rule.bysecond)) {
      candidates = [];
      for (const minute of rule.byminute ?? [dtstart.getUTCMinutes()]) {
        for (const second of rule.bysecond ?? [dtstart.getUTCSeconds()]) {
          candidates.push(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), base.getUTCHours(), minute, second)));
        }
      }
    }
    return { candidates: applySetPos(candidates, rule), periodStart: base };
  }
  if (freq === "DAILY") {
    const day = addDays(startOfDay(dtstart), periodIndex * rule.interval);
    if (rule.bymonth && !rule.bymonth.includes(day.getUTCMonth() + 1)) return { candidates: [], periodStart: day };
    if (rule.bymonthday && !monthDayMatches(day, rule.bymonthday)) return { candidates: [], periodStart: day };
    if (rule.byday && !rule.byday.some((d) => d.weekday === day.getUTCDay())) return { candidates: [], periodStart: day };
    return { candidates: applySetPos(timesForDay(day, rule, dtstart), rule), periodStart: day };
  }
  if (freq === "WEEKLY") {
    const startDay = startOfDay(dtstart);
    const deltaToWkst = (startDay.getUTCDay() - rule.wkst + 7) % 7;
    const weekStart = addDays(startDay, -deltaToWkst + periodIndex * rule.interval * 7);
    const specs = rule.byday ?? [{ weekday: dtstart.getUTCDay(), ordinal: null }];
    const days = [];
    for (const spec of specs) {
      const offset = (spec.weekday - rule.wkst + 7) % 7;
      const day = addDays(weekStart, offset);
      if (rule.bymonth && !rule.bymonth.includes(day.getUTCMonth() + 1)) continue;
      if (rule.bymonthday && !monthDayMatches(day, rule.bymonthday)) continue;
      days.push(day);
    }
    const candidates = days.flatMap((day) => timesForDay(day, rule, dtstart));
    return { candidates: applySetPos(candidates, rule), periodStart: weekStart };
  }
  if (freq === "MONTHLY") {
    const anchor = addMonths(new Date(Date.UTC(dtstart.getUTCFullYear(), dtstart.getUTCMonth(), 1)), periodIndex * rule.interval);
    const year = anchor.getUTCFullYear();
    const month = anchor.getUTCMonth() + 1;
    if (rule.bymonth && !rule.bymonth.includes(month)) return { candidates: [], periodStart: anchor };
    const days = monthDayDates(year, month, rule, dtstart);
    const candidates = days.flatMap((day) => timesForDay(day, rule, dtstart));
    return { candidates: applySetPos(candidates, rule), periodStart: anchor };
  }
  const year = dtstart.getUTCFullYear() + periodIndex * rule.interval;
  const periodStart = new Date(Date.UTC(year, 0, 1));
  let days = [];
  if (rule.byyearday) {
    const yearDays = (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 366 : 365;
    for (const spec of rule.byyearday) {
      const ordinal = spec > 0 ? spec : yearDays + spec + 1;
      if (ordinal >= 1 && ordinal <= yearDays) days.push(addDays(periodStart, ordinal - 1));
    }
    if (rule.byday) days = days.filter((d) => rule.byday.some((s) => s.weekday === d.getUTCDay()));
    if (rule.bymonth) days = days.filter((d) => rule.bymonth.includes(d.getUTCMonth() + 1));
  } else {
    const months = rule.bymonth ?? ((rule.bymonthday || rule.byday) ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [dtstart.getUTCMonth() + 1]);
    for (const month of months) days.push(...monthDayDates(year, month, rule, dtstart));
  }
  const candidates = days.flatMap((day) => timesForDay(day, rule, dtstart));
  return { candidates: applySetPos(candidates, rule), periodStart };
}
function monthDayMatches(day, specs) {
  const dim = daysInMonth(day.getUTCFullYear(), day.getUTCMonth() + 1);
  return specs.some((spec) => (spec > 0 ? spec : dim + spec + 1) === day.getUTCDate());
}
export function expandRRule(ruleInput, dtstartInput, options = {}) {
  const rule = parseRRule(ruleInput);
  const dtstart = assertDate(dtstartInput, "DTSTART");
  const windowStart = options.windowStart ? assertDate(options.windowStart) : null;
  const windowEnd = options.windowEnd ? assertDate(options.windowEnd) : null;
  const limit = options.limit ?? 1000;
  const maxPeriods = options.maxPeriods ?? 20000;
  const hardEnd = [rule.until, windowEnd].filter(Boolean).sort((a, b) => a - b)[0] ?? null;
  if (!rule.count && !hardEnd && !options.limit) {
    throw new RangeError("Unbounded RRULE expansion needs COUNT, UNTIL, windowEnd or limit");
  }
  const results = [];
  let produced = 0;
  for (let period = 0; period < maxPeriods; period += 1) {
    const { candidates, periodStart } = periodCandidates(rule, dtstart, period);
    if (hardEnd && periodStart.getTime() - MS_PER_DAY > hardEnd.getTime() && period > 0) break;
    if (rule.freq === "YEARLY" && hardEnd && periodStart > hardEnd) break;
    let periodBeyondEnd = candidates.length > 0;
    for (const candidate of candidates.sort((a, b) => a - b)) {
      if (candidate < dtstart) { periodBeyondEnd = false; continue; }
      if (rule.until && candidate > rule.until) continue;
      if (windowEnd && candidate > windowEnd) continue;
      periodBeyondEnd = periodBeyondEnd && candidate > (hardEnd ?? candidate);
      produced += 1;
      if (rule.count && produced > rule.count) return results;
      if (!windowStart || candidate >= windowStart) results.push(new Date(candidate));
      if (results.length >= limit) return results;
      if (rule.count && produced >= rule.count) return results;
    }
    if (hardEnd && periodStart > hardEnd && periodBeyondEnd) break;
    if (!rule.count && !hardEnd && results.length >= limit) break;
  }
  return results;
}
export function occurrencesBetween(rule, dtstart, windowStart, windowEnd, options = {}) {
  return expandRRule(rule, dtstart, { ...options, windowStart, windowEnd });
}
export function nextOccurrence(rule, dtstart, after = new Date(), options = {}) {
  const afterDate = assertDate(after);
  const horizon = options.horizonDays ?? 366 * 5;
  const found = expandRRule(rule, dtstart, {
    windowStart: new Date(afterDate.getTime() + (options.inclusive ? 0 : 1)),
    windowEnd: addDays(afterDate, horizon),
    limit: 1,
  });
  return found[0] ?? null;
}
export function previousOccurrence(rule, dtstart, before = new Date()) {
  const beforeDate = assertDate(before);
  const all = expandRRule(rule, dtstart, { windowEnd: new Date(beforeDate.getTime() - 1), limit: 100000 });
  return all[all.length - 1] ?? null;
}
export function isOccurrence(rule, dtstart, candidate) {
  const target = assertDate(candidate);
  const found = expandRRule(rule, dtstart, { windowStart: target, windowEnd: target, limit: 1 });
  return found.length > 0 && found[0].getTime() === target.getTime();
}
export function countOccurrences(rule, dtstart, windowEnd) {
  return expandRRule(rule, dtstart, { windowEnd, limit: 1000000 }).length;
}
export function expandEvent(event, windowStart, windowEnd, options = {}) {
  const start = assertDate(event.start ?? event.dtstart, "event start");
  const end = event.end ?? event.dtend ? assertDate(event.end ?? event.dtend) : new Date(start.getTime() + (event.durationMs ?? 3600000));
  const durationMs = end - start;
  const exdates = new Set((event.exdates ?? event.exdate ?? []).map((d) => assertDate(d).getTime()));
  let starts;
  if (event.rrule) {
    starts = expandRRule(event.rrule, start, { windowStart: addDays(assertDate(windowStart), -Math.ceil(durationMs / MS_PER_DAY) - 1), windowEnd, limit: options.limit ?? 5000 });
  } else {
    starts = [start];
  }
  for (const rdate of event.rdates ?? event.rdate ?? []) starts.push(assertDate(rdate));
  const seen = new Set();
  const instances = [];
  for (const occurrenceStart of starts.sort((a, b) => a - b)) {
    const key = occurrenceStart.getTime();
    if (seen.has(key) || exdates.has(key)) continue;
    seen.add(key);
    const occurrenceEnd = new Date(key + durationMs);
    if (occurrenceEnd <= assertDate(windowStart) || occurrenceStart >= assertDate(windowEnd)) continue;
    instances.push({
      ...event,
      start: new Date(key),
      end: occurrenceEnd,
      occurrenceStart: new Date(key),
      isRecurringInstance: Boolean(event.rrule),
      originalStart: start,
    });
  }
  return instances;
}
export function splitRuleAt(ruleInput, dtstart, splitDate) {
  const rule = parseRRule(ruleInput);
  const before = expandRRule(rule, dtstart, { windowEnd: new Date(assertDate(splitDate).getTime() - 1), limit: 100000 });
  const head = { ...rule, count: undefined, until: before.length ? before[before.length - 1] : new Date(assertDate(dtstart).getTime() - 1) };
  delete head.count;
  const tail = { ...rule };
  if (rule.count) tail.count = Math.max(0, rule.count - before.length);
  return { head, tail, occurrencesBefore: before.length };
}
export function* iterateOccurrences(rule, dtstart, options = {}) {
  const batchSize = options.batchSize ?? 100;
  let cursor = options.from ? assertDate(options.from) : assertDate(dtstart);
  let yielded = 0;
  const max = options.max ?? Infinity;
  while (yielded < max) {
    const batch = expandRRule(rule, dtstart, { windowStart: cursor, windowEnd: addDays(cursor, options.horizonDays ?? 366), limit: batchSize });
    if (!batch.length) return;
    for (const occurrence of batch) {
      yield occurrence;
      yielded += 1;
      if (yielded >= max) return;
    }
    cursor = new Date(batch[batch.length - 1].getTime() + 1);
  }
}
