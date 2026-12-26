import {
  daysInMonth, dayOfWeek, daysFromCivil, civilFromDays, monthCalendar,
} from '../stdlib/datetime.mjs';

export class CalendarError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CalendarError';
  }
}

export const DAY_MS = 86400000;
export const HOUR_MS = 3600000;
export const MINUTE_MS = 60000;

export function startOfDayUtc(ms) {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

export function addDaysUtc(ms, days) {
  return ms + days * DAY_MS;
}

export function isoUtc(ms) {
  return new Date(ms).toISOString();
}

export function parseIsoUtc(text) {
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw new CalendarError(`bad date ${text}`);
  return ms;
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function parseRrule(text) {
  if (!text) return null;
  const rule = {
    freq: null,
    interval: 1,
    count: null,
    until: null,
    byDay: null,
    byMonthDay: null,
    byMonth: null,
    bySetPos: null,
  };
  const body = text.startsWith('RRULE:') ? text.slice(6) : text;
  for (const part of body.split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) throw new CalendarError(`bad RRULE part ${part}`);
    const key = part.slice(0, eq).toUpperCase();
    const value = part.slice(eq + 1).toUpperCase();
    if (key === 'FREQ') {
      if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(value)) {
        throw new CalendarError(`unsupported FREQ ${value}`);
      }
      rule.freq = value;
    } else if (key === 'INTERVAL') {
      rule.interval = Number(value);
      if (!Number.isInteger(rule.interval) || rule.interval < 1) {
        throw new CalendarError('INTERVAL must be a positive integer');
      }
    } else if (key === 'COUNT') {
      rule.count = Number(value);
      if (!Number.isInteger(rule.count) || rule.count < 1) {
        throw new CalendarError('COUNT must be a positive integer');
      }
    } else if (key === 'UNTIL') {
      rule.until = parseIcalDate(value);
    } else if (key === 'BYDAY') {
      rule.byDay = value.split(',').map((token) => {
        const m = /^([+-]?[0-9]+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
        if (!m) throw new CalendarError(`bad BYDAY ${token}`);
        return { ordinal: m[1] ? Number(m[1]) : null, weekday: WEEKDAY_CODES.indexOf(m[2]) };
      });
    } else if (key === 'BYMONTHDAY') {
      rule.byMonthDay = value.split(',').map((v) => {
        const n = Number(v);
        if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 31) {
          throw new CalendarError(`bad BYMONTHDAY ${v}`);
        }
        return n;
      });
    } else if (key === 'BYMONTH') {
      rule.byMonth = value.split(',').map((v) => {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 12) throw new CalendarError(`bad BYMONTH ${v}`);
        return n;
      });
    } else if (key === 'BYSETPOS') {
      rule.bySetPos = value.split(',').map((v) => Number(v));
    } else if (key === 'WKST') {
      rule.weekStart = WEEKDAY_CODES.indexOf(value);
    } else {
      throw new CalendarError(`unsupported RRULE key ${key}`);
    }
  }
  if (!rule.freq) throw new CalendarError('RRULE needs FREQ');
  return rule;
}

export function formatRrule(rule) {
  if (!rule) return null;
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count !== null && rule.count !== undefined) parts.push(`COUNT=${rule.count}`);
  if (rule.until !== null && rule.until !== undefined) {
    parts.push(`UNTIL=${formatIcalDate(rule.until)}`);
  }
  if (rule.byMonth) parts.push(`BYMONTH=${rule.byMonth.join(',')}`);
  if (rule.byDay) {
    const tokens = rule.byDay.map((d) => `${d.ordinal ?? ''}${WEEKDAY_CODES[d.weekday]}`);
    parts.push(`BYDAY=${tokens.join(',')}`);
  }
  if (rule.byMonthDay) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(',')}`);
  if (rule.bySetPos) parts.push(`BYSETPOS=${rule.bySetPos.join(',')}`);
  return parts.join(';');
}

export function parseIcalDate(value) {
  const m = /^([0-9]{4})([0-9]{2})([0-9]{2})(?:T([0-9]{2})([0-9]{2})([0-9]{2})Z?)?$/.exec(value);
  if (!m) {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) throw new CalendarError(`bad iCal date ${value}`);
    return ms;
  }
  const days = daysFromCivil(Number(m[1]), Number(m[2]), Number(m[3]));
  const time = m[4] ? (Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6])) * 1000 : 0;
  return days * DAY_MS + time;
}

export function formatIcalDate(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function civilOf(ms) {
  const days = Math.floor(ms / DAY_MS);
  const { year, month, day } = civilFromDays(days);
  return { year, month, day, days, timeOfDay: ms - days * DAY_MS };
}

function msFromCivil(year, month, day, timeOfDay) {
  return daysFromCivil(year, month, day) * DAY_MS + timeOfDay;
}

function monthlyCandidates(year, month, rule, fallbackDay) {
  const dim = daysInMonth(year, month);
  const days = new Set();
  if (rule.byMonthDay) {
    for (const md of rule.byMonthDay) {
      const day = md > 0 ? md : dim + md + 1;
      if (day >= 1 && day <= dim) days.add(day);
    }
  }
  if (rule.byDay) {
    for (const spec of rule.byDay) {
      const matches = [];
      for (let day = 1; day <= dim; day += 1) {
        if (dayOfWeek(year, month, day) === spec.weekday) matches.push(day);
      }
      if (spec.ordinal === null) {
        for (const day of matches) days.add(day);
      } else if (spec.ordinal > 0) {
        if (matches[spec.ordinal - 1]) days.add(matches[spec.ordinal - 1]);
      } else {
        const day = matches[matches.length + spec.ordinal];
        if (day) days.add(day);
      }
    }
  }
  if (!rule.byMonthDay && !rule.byDay) {
    if (fallbackDay <= dim) days.add(fallbackDay);
  }
  let sorted = [...days].sort((a, b) => a - b);
  if (rule.bySetPos) {
    const picked = [];
    for (const pos of rule.bySetPos) {
      const day = pos > 0 ? sorted[pos - 1] : sorted[sorted.length + pos];
      if (day) picked.push(day);
    }
    sorted = [...new Set(picked)].sort((a, b) => a - b);
  }
  return sorted;
}

export function expandRecurrence(startMs, rule, rangeStart, rangeEnd, limit = 10000) {
  if (!rule) {
    return startMs >= rangeStart && startMs < rangeEnd ? [startMs] : [];
  }
  const out = [];
  let produced = 0;
  const start = civilOf(startMs);
  const accept = (ms) => {
    if (ms < startMs) return true;
    if (rule.until !== null && rule.until !== undefined && ms > rule.until) return false;
    produced += 1;
    if (rule.count !== null && rule.count !== undefined && produced > rule.count) return false;
    if (ms >= rangeStart && ms < rangeEnd) out.push(ms);
    return ms < rangeEnd || (rule.count !== null && produced < rule.count && ms < rangeEnd);
  };
  if (rule.freq === 'DAILY') {
    for (let step = 0; step < limit; step += 1) {
      const ms = startMs + step * rule.interval * DAY_MS;
      if (rule.byDay) {
        const c = civilOf(ms);
        const wd = dayOfWeek(c.year, c.month, c.day);
        if (!rule.byDay.some((d) => d.weekday === wd)) {
          if (ms >= rangeEnd && (!rule.count || produced >= rule.count)) break;
          if (rule.until !== null && rule.until !== undefined && ms > rule.until) break;
          continue;
        }
      }
      if (!accept(ms)) break;
      if (ms >= rangeEnd) break;
    }
    return out;
  }
  if (rule.freq === 'WEEKLY') {
    const weekStart = rule.weekStart ?? 1;
    const startWeekday = dayOfWeek(start.year, start.month, start.day);
    const offsetToWeekStart = (startWeekday - weekStart + 7) % 7;
    const firstWeekDayMs = startOfDayUtc(startMs) - offsetToWeekStart * DAY_MS;
    const weekdays = rule.byDay
      ? [...new Set(rule.byDay.map((d) => d.weekday))]
      : [startWeekday];
    outer: for (let week = 0; week < limit; week += 1) {
      const weekBase = firstWeekDayMs + week * rule.interval * 7 * DAY_MS;
      if (weekBase >= rangeEnd && week > 0) break;
      const candidates = weekdays
        .map((wd) => weekBase + ((wd - weekStart + 7) % 7) * DAY_MS + start.timeOfDay)
        .sort((a, b) => a - b);
      for (const ms of candidates) {
        if (ms < startMs) continue;
        if (rule.until !== null && rule.until !== undefined && ms > rule.until) break outer;
        produced += 1;
        if (rule.count !== null && rule.count !== undefined && produced > rule.count) break outer;
        if (ms >= rangeStart && ms < rangeEnd) out.push(ms);
        if (ms >= rangeEnd) break outer;
      }
    }
    return out;
  }
  if (rule.freq === 'MONTHLY' || rule.freq === 'YEARLY') {
    const monthsPerStep = rule.freq === 'MONTHLY' ? rule.interval : rule.interval * 12;
    outer2: for (let step = 0; step < limit; step += 1) {
      const totalMonths = (start.year * 12 + (start.month - 1)) + step * monthsPerStep;
      const baseYear = Math.floor(totalMonths / 12);
      const baseMonth = (totalMonths % 12) + 1;
      const months = rule.freq === 'YEARLY' && rule.byMonth
        ? [...rule.byMonth].sort((a, b) => a - b)
        : [baseMonth];
      for (const month of months) {
        const year = rule.freq === 'YEARLY' ? start.year + step * rule.interval : baseYear;
        if (msFromCivil(year, month, 1, 0) >= rangeEnd && step > 0) break outer2;
        const days = monthlyCandidates(year, month, rule, start.day);
        for (const day of days) {
          const ms = msFromCivil(year, month, day, start.timeOfDay);
          if (ms < startMs) continue;
          if (rule.until !== null && rule.until !== undefined && ms > rule.until) break outer2;
          produced += 1;
          if (rule.count !== null && rule.count !== undefined && produced > rule.count) break outer2;
          if (ms >= rangeStart && ms < rangeEnd) out.push(ms);
          if (ms >= rangeEnd) break outer2;
        }
      }
    }
    return out;
  }
  throw new CalendarError(`unsupported freq ${rule.freq}`);
}

let nextEventSeq = 1;

export class Calendar {
  constructor(name = 'Calendar') {
    this.name = name;
    this.events = new Map();
  }
  addEvent(input) {
    if (!input.title) throw new CalendarError('event needs a title');
    const start = typeof input.start === 'string' ? parseIsoUtc(input.start) : input.start;
    const end = input.end === undefined
      ? start + HOUR_MS
      : typeof input.end === 'string' ? parseIsoUtc(input.end) : input.end;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throw new CalendarError('event needs numeric start/end');
    }
    if (end <= start) throw new CalendarError('event end must be after start');
    const rule = typeof input.rrule === 'string' ? parseRrule(input.rrule) : input.rrule || null;
    const id = input.id || `evt-${nextEventSeq++}`;
    if (this.events.has(id)) throw new CalendarError(`duplicate event id ${id}`);
    const event = {
      id,
      title: input.title,
      start,
      end,
      duration: end - start,
      rrule: rule,
      location: input.location || '',
      description: input.description || '',
      attendees: [...(input.attendees || [])],
      reminders: [...(input.reminders || [])].sort((a, b) => a - b),
      exdates: new Set(input.exdates || []),
      color: input.color || null,
      allDay: Boolean(input.allDay),
    };
    this.events.set(id, event);
    return event;
  }
  removeEvent(id) {
    return this.events.delete(id);
  }
  updateEvent(id, patch) {
    const event = this.events.get(id);
    if (!event) throw new CalendarError(`no event ${id}`);
    const merged = {
      ...event,
      ...patch,
      id,
      exdates: [...(patch.exdates || event.exdates)],
      rrule: typeof patch.rrule === 'string' ? parseRrule(patch.rrule)
        : patch.rrule !== undefined ? patch.rrule : event.rrule,
    };
    this.events.delete(id);
    return this.addEvent(merged);
  }
  addExdate(id, occurrenceStart) {
    const event = this.events.get(id);
    if (!event) throw new CalendarError(`no event ${id}`);
    event.exdates.add(occurrenceStart);
  }
  occurrences(rangeStart, rangeEnd) {
    const out = [];
    for (const event of this.events.values()) {
      const starts = expandRecurrence(
        event.start, event.rrule, rangeStart - event.duration, rangeEnd,
      );
      for (const start of starts) {
        if (event.exdates.has(start)) continue;
        const end = start + event.duration;
        if (end <= rangeStart || start >= rangeEnd) continue;
        out.push({
          eventId: event.id,
          title: event.title,
          start,
          end,
          location: event.location,
          attendees: [...event.attendees],
          color: event.color,
          allDay: event.allDay,
          recurring: Boolean(event.rrule),
        });
      }
    }
    out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
    return out;
  }
  conflicts(rangeStart, rangeEnd) {
    const occ = this.occurrences(rangeStart, rangeEnd);
    const pairs = [];
    for (let i = 0; i < occ.length; i += 1) {
      for (let j = i + 1; j < occ.length; j += 1) {
        if (occ[j].start >= occ[i].end) break;
        if (occ[i].eventId === occ[j].eventId) continue;
        const overlapStart = Math.max(occ[i].start, occ[j].start);
        const overlapEnd = Math.min(occ[i].end, occ[j].end);
        if (overlapEnd > overlapStart) {
          pairs.push({
            a: occ[i],
            b: occ[j],
            overlapStart,
            overlapEnd,
            overlapMinutes: (overlapEnd - overlapStart) / MINUTE_MS,
          });
        }
      }
    }
    return pairs;
  }
  freeSlots(rangeStart, rangeEnd, minMinutes = 30, options = {}) {
    const workStartHour = options.workStartHour ?? 9;
    const workEndHour = options.workEndHour ?? 17;
    const busy = this.occurrences(rangeStart, rangeEnd)
      .map((o) => ({ start: Math.max(o.start, rangeStart), end: Math.min(o.end, rangeEnd) }))
      .sort((a, b) => a.start - b.start);
    const merged = [];
    for (const slot of busy) {
      const last = merged[merged.length - 1];
      if (last && slot.start <= last.end) last.end = Math.max(last.end, slot.end);
      else merged.push({ ...slot });
    }
    const free = [];
    let cursor = rangeStart;
    const pushFree = (from, to) => {
      let day = startOfDayUtc(from);
      while (day < to) {
        const windowStart = Math.max(from, day + workStartHour * HOUR_MS);
        const windowEnd = Math.min(to, day + workEndHour * HOUR_MS);
        if (windowEnd - windowStart >= minMinutes * MINUTE_MS) {
          free.push({
            start: windowStart,
            end: windowEnd,
            minutes: (windowEnd - windowStart) / MINUTE_MS,
          });
        }
        day += DAY_MS;
      }
    };
    for (const slot of merged) {
      if (slot.start > cursor) pushFree(cursor, slot.start);
      cursor = Math.max(cursor, slot.end);
    }
    if (cursor < rangeEnd) pushFree(cursor, rangeEnd);
    return free;
  }
  remindersDue(nowMs, horizonMs = DAY_MS) {
    const due = [];
    const occ = this.occurrences(nowMs - DAY_MS, nowMs + horizonMs + DAY_MS);
    for (const occurrence of occ) {
      const event = this.events.get(occurrence.eventId);
      for (const minutesBefore of event.reminders) {
        const fireAt = occurrence.start - minutesBefore * MINUTE_MS;
        if (fireAt >= nowMs && fireAt < nowMs + horizonMs) {
          due.push({
            eventId: event.id,
            title: event.title,
            occurrenceStart: occurrence.start,
            fireAt,
            minutesBefore,
          });
        }
      }
    }
    due.sort((a, b) => a.fireAt - b.fireAt);
    return due;
  }
  dayView(dayMs) {
    const start = startOfDayUtc(dayMs);
    const occ = this.occurrences(start, start + DAY_MS);
    const hours = [];
    for (let hour = 0; hour < 24; hour += 1) {
      const hourStart = start + hour * HOUR_MS;
      hours.push({
        hour,
        start: hourStart,
        events: occ.filter((o) => o.start < hourStart + HOUR_MS && o.end > hourStart),
      });
    }
    return { date: isoUtc(start).slice(0, 10), start, occurrences: occ, hours };
  }
  weekView(dayMs, weekStartsOn = 1) {
    const start = startOfDayUtc(dayMs);
    const c = civilOf(start);
    const weekday = dayOfWeek(c.year, c.month, c.day);
    const offset = (weekday - weekStartsOn + 7) % 7;
    const weekStart = start - offset * DAY_MS;
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const dayStart = weekStart + i * DAY_MS;
      const dc = civilOf(dayStart);
      days.push({
        date: isoUtc(dayStart).slice(0, 10),
        start: dayStart,
        weekday: dayOfWeek(dc.year, dc.month, dc.day),
        occurrences: this.occurrences(dayStart, dayStart + DAY_MS),
      });
    }
    return { weekStart, days };
  }
  monthView(year, month, weekStartsOn = 1) {
    const grid = monthCalendar(year, month, { weekStartsOn });
    const weeks = grid.map((week) => week.map((cell) => {
      if (!cell) return null;
      const dateObj = cell.date || cell;
      const dayNum = dateObj.day;
      const inMonth = cell.inMonth !== false;
      const cellYear = dateObj.year ?? year;
      const cellMonth = dateObj.month ?? month;
      const dayStart = msFromCivil(cellYear, cellMonth, dayNum, 0);
      return {
        day: dayNum,
        date: isoUtc(dayStart).slice(0, 10),
        inMonth,
        occurrences: this.occurrences(dayStart, dayStart + DAY_MS),
      };
    }));
    return { year, month, weeks };
  }
  search(query, rangeStart, rangeEnd) {
    const q = query.toLowerCase();
    return this.occurrences(rangeStart, rangeEnd).filter((o) =>
      o.title.toLowerCase().includes(q) || o.location.toLowerCase().includes(q));
  }
  busyMinutesByDay(rangeStart, rangeEnd) {
    const totals = new Map();
    for (const occ of this.occurrences(rangeStart, rangeEnd)) {
      let cursor = Math.max(occ.start, rangeStart);
      const end = Math.min(occ.end, rangeEnd);
      while (cursor < end) {
        const dayStart = startOfDayUtc(cursor);
        const chunkEnd = Math.min(end, dayStart + DAY_MS);
        const key = isoUtc(dayStart).slice(0, 10);
        totals.set(key, (totals.get(key) || 0) + (chunkEnd - cursor) / MINUTE_MS);
        cursor = chunkEnd;
      }
    }
    return Object.fromEntries([...totals.entries()].sort());
  }
  nextOccurrence(afterMs, horizonDays = 366) {
    const occ = this.occurrences(afterMs, afterMs + horizonDays * DAY_MS);
    return occ.find((o) => o.start >= afterMs) || null;
  }
  toICalendar() {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//antlerpaw//templeos-paw//EN'];
    for (const event of this.events.values()) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${event.id}`);
      lines.push(`SUMMARY:${escapeIcalText(event.title)}`);
      lines.push(`DTSTART:${formatIcalDate(event.start)}`);
      lines.push(`DTEND:${formatIcalDate(event.end)}`);
      if (event.rrule) lines.push(`RRULE:${formatRrule(event.rrule)}`);
      if (event.location) lines.push(`LOCATION:${escapeIcalText(event.location)}`);
      if (event.description) lines.push(`DESCRIPTION:${escapeIcalText(event.description)}`);
      for (const exdate of event.exdates) lines.push(`EXDATE:${formatIcalDate(exdate)}`);
      for (const minutes of event.reminders) {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push(`TRIGGER:-PT${minutes}M`);
        lines.push('END:VALARM');
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }
  static fromICalendar(text, name = 'Imported') {
    const calendar = new Calendar(name);
    const lines = text.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
    let current = null;
    let inAlarm = false;
    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        current = { reminders: [], exdates: [], attendees: [] };
        continue;
      }
      if (line === 'BEGIN:VALARM') {
        inAlarm = true;
        continue;
      }
      if (line === 'END:VALARM') {
        inAlarm = false;
        continue;
      }
      if (line === 'END:VEVENT') {
        if (current) calendar.addEvent(current);
        current = null;
        continue;
      }
      if (!current) continue;
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const key = line.slice(0, colon).split(';')[0].toUpperCase();
      const value = line.slice(colon + 1);
      if (inAlarm) {
        if (key === 'TRIGGER') {
          const m = /-PT(?:([0-9]+)H)?(?:([0-9]+)M)?/.exec(value);
          if (m) current.reminders.push(Number(m[1] || 0) * 60 + Number(m[2] || 0));
        }
        continue;
      }
      if (key === 'UID') current.id = value;
      else if (key === 'SUMMARY') current.title = unescapeIcalText(value);
      else if (key === 'DTSTART') current.start = parseIcalDate(value);
      else if (key === 'DTEND') current.end = parseIcalDate(value);
      else if (key === 'RRULE') current.rrule = value;
      else if (key === 'LOCATION') current.location = unescapeIcalText(value);
      else if (key === 'DESCRIPTION') current.description = unescapeIcalText(value);
      else if (key === 'EXDATE') current.exdates.push(parseIcalDate(value));
    }
    return calendar;
  }
  serialize() {
    return JSON.stringify({
      magic: 'PAWCAL1',
      name: this.name,
      events: [...this.events.values()].map((e) => ({
        ...e,
        rrule: formatRrule(e.rrule),
        exdates: [...e.exdates],
      })),
    });
  }
  static deserialize(text) {
    const data = JSON.parse(text);
    if (data.magic !== 'PAWCAL1') throw new CalendarError('bad calendar magic');
    const calendar = new Calendar(data.name);
    for (const event of data.events) calendar.addEvent(event);
    return calendar;
  }
}

function escapeIcalText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;')
    .replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function unescapeIcalText(text) {
  return text.replace(/\\n/g, '\n').replace(/\\,/g, ',')
    .replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}
