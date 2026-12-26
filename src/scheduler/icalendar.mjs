import { assertDate, parseISODateTime, formatBasicDateTime, formatBasicDate, parseDuration, formatISODuration } from "./datetime.mjs";
import { parseRRule, formatRRule } from "./rrule.mjs";
import { wallTimeToUTC } from "./timezone.mjs";
export function unfoldLines(text) {
  const rawLines = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const lines = [];
  for (const raw of rawLines) {
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && lines.length) {
      lines[lines.length - 1] += raw.slice(1);
    } else if (raw.length) {
      lines.push(raw);
    }
  }
  return lines;
}
export function foldLine(line, limit = 75) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= limit) return line;
  const pieces = [];
  let current = "";
  let currentBytes = 0;
  let first = true;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const budget = first ? limit : limit - 1;
    if (currentBytes + bytes > budget) {
      pieces.push(first ? current : ` ${current}`);
      first = false;
      current = char;
      currentBytes = bytes;
    } else {
      current += char;
      currentBytes += bytes;
    }
  }
  if (current) pieces.push(first ? current : ` ${current}`);
  return pieces.join("\r\n");
}
export function escapeText(text) {
  return String(text ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\n|\r/g, "\\n");
}
export function unescapeText(text) {
  return String(text ?? "")
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}
export function parsePropertyLine(line) {
  const colon = findValueColon(line);
  if (colon < 0) return { name: line.toUpperCase(), params: {}, value: "" };
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [name, ...paramPieces] = head.split(";");
  const params = {};
  for (const piece of paramPieces) {
    const eq = piece.indexOf("=");
    if (eq > 0) params[piece.slice(0, eq).toUpperCase()] = piece.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.trim().toUpperCase(), params, value };
}
function findValueColon(line) {
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') inQuotes = !inQuotes;
    if (line[i] === ":" && !inQuotes) return i;
  }
  return -1;
}
export function parseICalDate(value, params = {}) {
  const trimmed = String(value).trim();
  if (/^\d{8}$/.test(trimmed)) {
    return { date: parseISODateTime(trimmed), allDay: true };
  }
  if (params.TZID) {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(trimmed);
    if (match) {
      const date = wallTimeToUTC({
        year: +match[1], month: +match[2], day: +match[3],
        hour: +match[4], minute: +match[5], second: +match[6],
      }, params.TZID);
      return { date, allDay: false, tzid: params.TZID };
    }
  }
  return { date: parseISODateTime(trimmed), allDay: false, tzid: params.TZID ?? null };
}
export function parseICalendar(text) {
  const lines = unfoldLines(text);
  const calendar = { properties: {}, events: [], todos: [], journals: [], timezones: [], freebusy: [] };
  const stack = [];
  let current = null;
  let currentAlarm = null;
  for (const line of lines) {
    const { name, params, value } = parsePropertyLine(line);
    if (name === "BEGIN") {
      const component = value.trim().toUpperCase();
      stack.push(component);
      if (component === "VEVENT") current = { type: "VEVENT", attendees: [], alarms: [], exdates: [], rdates: [], categories: [] };
      else if (component === "VTODO") current = { type: "VTODO", attendees: [], alarms: [], categories: [] };
      else if (component === "VJOURNAL") current = { type: "VJOURNAL", categories: [] };
      else if (component === "VFREEBUSY") current = { type: "VFREEBUSY", periods: [] };
      else if (component === "VTIMEZONE") current = { type: "VTIMEZONE", observances: [] };
      else if (component === "VALARM") currentAlarm = { type: "VALARM" };
      continue;
    }
    if (name === "END") {
      const component = value.trim().toUpperCase();
      stack.pop();
      if (component === "VALARM" && current && currentAlarm) {
        current.alarms = current.alarms ?? [];
        current.alarms.push(currentAlarm);
        currentAlarm = null;
      } else if (component === "VEVENT" && current) {
        calendar.events.push(finalizeEvent(current));
        current = null;
      } else if (component === "VTODO" && current) {
        calendar.todos.push(current);
        current = null;
      } else if (component === "VJOURNAL" && current) {
        calendar.journals.push(current);
        current = null;
      } else if (component === "VFREEBUSY" && current) {
        calendar.freebusy.push(current);
        current = null;
      } else if (component === "VTIMEZONE" && current) {
        calendar.timezones.push(current);
        current = null;
      }
      continue;
    }
    if (currentAlarm) {
      assignAlarmProperty(currentAlarm, name, params, value);
    } else if (current) {
      assignComponentProperty(current, name, params, value);
    } else {
      calendar.properties[name] = unescapeText(value);
    }
  }
  return calendar;
}
function assignAlarmProperty(alarm, name, params, value) {
  if (name === "TRIGGER") {
    alarm.trigger = value;
    alarm.triggerParams = params;
    if (/^[+-]?P/.test(value)) alarm.triggerMs = parseDuration(value);
    else alarm.triggerAt = parseICalDate(value, params).date;
  } else if (name === "ACTION") alarm.action = value;
  else if (name === "DESCRIPTION") alarm.description = unescapeText(value);
  else if (name === "REPEAT") alarm.repeat = Number(value);
  else if (name === "DURATION") alarm.durationMs = parseDuration(value);
  else alarm[name.toLowerCase()] = unescapeText(value);
}
function assignComponentProperty(component, name, params, value) {
  switch (name) {
    case "UID": component.id = value; component.uid = value; break;
    case "SUMMARY": component.title = unescapeText(value); component.summary = component.title; break;
    case "DESCRIPTION": component.description = unescapeText(value); break;
    case "LOCATION": component.location = unescapeText(value); break;
    case "DTSTART": {
      const parsed = parseICalDate(value, params);
      component.start = parsed.date;
      component.allDay = parsed.allDay;
      if (parsed.tzid) component.tzid = parsed.tzid;
      break;
    }
    case "DTEND": component.end = parseICalDate(value, params).date; break;
    case "DUE": component.due = parseICalDate(value, params).date; break;
    case "COMPLETED": component.completed = parseICalDate(value, params).date; break;
    case "DTSTAMP": component.dtstamp = parseICalDate(value, params).date; break;
    case "CREATED": component.created = parseICalDate(value, params).date; break;
    case "LAST-MODIFIED": component.lastModified = parseICalDate(value, params).date; break;
    case "RECURRENCE-ID": component.recurrenceId = parseICalDate(value, params).date; break;
    case "DURATION": component.durationMs = parseDuration(value); break;
    case "RRULE": component.rrule = parseRRule(value); component.rruleText = value; break;
    case "EXDATE":
      component.exdates = component.exdates ?? [];
      for (const piece of value.split(",")) component.exdates.push(parseICalDate(piece, params).date);
      break;
    case "RDATE":
      component.rdates = component.rdates ?? [];
      for (const piece of value.split(",")) component.rdates.push(parseICalDate(piece, params).date);
      break;
    case "ATTENDEE":
      component.attendees = component.attendees ?? [];
      component.attendees.push({
        email: value.replace(/^mailto:/i, ""),
        name: params.CN ?? null,
        role: params.ROLE ?? null,
        partstat: params.PARTSTAT ?? null,
        rsvp: params.RSVP === "TRUE",
      });
      break;
    case "ORGANIZER":
      component.organizer = { email: value.replace(/^mailto:/i, ""), name: params.CN ?? null };
      break;
    case "STATUS": component.status = value; break;
    case "PRIORITY": component.priority = Number(value); break;
    case "PERCENT-COMPLETE": component.percentComplete = Number(value); break;
    case "CATEGORIES": component.categories = value.split(",").map(unescapeText); break;
    case "TRANSP": component.transparency = value; break;
    case "SEQUENCE": component.sequence = Number(value); break;
    case "URL": component.url = value; break;
    case "FREEBUSY":
      component.periods = component.periods ?? [];
      for (const piece of value.split(",")) {
        const [startText, endText] = piece.split("/");
        component.periods.push({
          start: parseICalDate(startText, params).date,
          end: /^[+-]?P/.test(endText)
            ? new Date(parseICalDate(startText, params).date.getTime() + parseDuration(endText))
            : parseICalDate(endText, params).date,
          type: params.FBTYPE ?? "BUSY",
        });
      }
      break;
    case "TZID": component.tzid = value; break;
    default:
      component[name.toLowerCase().replace(/-/g, "_")] = unescapeText(value);
  }
}
function finalizeEvent(event) {
  if (event.start && !event.end) {
    event.end = new Date(event.start.getTime() + (event.durationMs ?? (event.allDay ? 86400000 : 3600000)));
  }
  if (event.start && event.end) event.durationMs = event.end - event.start;
  return event;
}
export function eventToICalendarLines(event, options = {}) {
  const lines = ["BEGIN:VEVENT"];
  lines.push(`UID:${event.id ?? event.uid ?? generateUID()}`);
  lines.push(`DTSTAMP:${formatBasicDateTime(options.dtstamp ?? new Date())}`);
  if (event.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${formatBasicDate(event.start)}`);
    if (event.end) lines.push(`DTEND;VALUE=DATE:${formatBasicDate(event.end)}`);
  } else if (event.tzid && options.localTimes) {
    lines.push(`DTSTART;TZID=${event.tzid}:${formatBasicDateTime(event.start).slice(0, -1)}`);
    if (event.end) lines.push(`DTEND;TZID=${event.tzid}:${formatBasicDateTime(event.end).slice(0, -1)}`);
  } else {
    lines.push(`DTSTART:${formatBasicDateTime(event.start)}`);
    if (event.end) lines.push(`DTEND:${formatBasicDateTime(event.end)}`);
    else if (event.durationMs) lines.push(`DURATION:${formatISODuration(event.durationMs)}`);
  }
  if (event.title ?? event.summary) lines.push(`SUMMARY:${escapeText(event.title ?? event.summary)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.rrule) lines.push(`RRULE:${typeof event.rrule === "string" ? event.rrule : formatRRule(event.rrule)}`);
  if (event.exdates?.length) lines.push(`EXDATE:${event.exdates.map((d) => formatBasicDateTime(d)).join(",")}`);
  if (event.rdates?.length) lines.push(`RDATE:${event.rdates.map((d) => formatBasicDateTime(d)).join(",")}`);
  if (event.organizer) {
    const email = typeof event.organizer === "string" ? event.organizer : event.organizer.email;
    const name = typeof event.organizer === "object" ? event.organizer.name : null;
    lines.push(`ORGANIZER${name ? `;CN=${name}` : ""}:mailto:${email}`);
  }
  for (const attendee of event.attendees ?? []) {
    if (typeof attendee === "string") {
      lines.push(`ATTENDEE:mailto:${attendee.includes("@") ? attendee : `${attendee}@example.invalid`}`);
    } else {
      const params = [];
      if (attendee.name) params.push(`CN=${attendee.name}`);
      if (attendee.role) params.push(`ROLE=${attendee.role}`);
      if (attendee.partstat) params.push(`PARTSTAT=${attendee.partstat}`);
      if (attendee.rsvp) params.push("RSVP=TRUE");
      lines.push(`ATTENDEE${params.length ? `;${params.join(";")}` : ""}:mailto:${attendee.email ?? attendee.id}`);
    }
  }
  if (event.status) lines.push(`STATUS:${event.status}`);
  if (event.priority !== undefined) lines.push(`PRIORITY:${event.priority}`);
  if (event.categories?.length) lines.push(`CATEGORIES:${event.categories.map(escapeText).join(",")}`);
  if (event.transparency) lines.push(`TRANSP:${event.transparency}`);
  if (event.sequence !== undefined) lines.push(`SEQUENCE:${event.sequence}`);
  if (event.url) lines.push(`URL:${event.url}`);
  for (const alarm of event.alarms ?? event.reminders ?? []) {
    lines.push("BEGIN:VALARM");
    lines.push(`ACTION:${alarm.action ?? "DISPLAY"}`);
    const triggerMs = alarm.triggerMs ?? alarm.offsetMs ?? -(alarm.minutesBefore ?? 15) * 60000;
    lines.push(`TRIGGER:${formatISODuration(triggerMs)}`);
    lines.push(`DESCRIPTION:${escapeText(alarm.description ?? event.title ?? "Reminder")}`);
    if (alarm.repeat) lines.push(`REPEAT:${alarm.repeat}`);
    if (alarm.durationMs) lines.push(`DURATION:${formatISODuration(alarm.durationMs)}`);
    lines.push("END:VALARM");
  }
  lines.push("END:VEVENT");
  return lines;
}
export function toICalendar(events, options = {}) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${options.prodid ?? "-//TempleOS-paw//Scheduler//EN"}`,
    `CALSCALE:${options.calscale ?? "GREGORIAN"}`,
  ];
  if (options.name) lines.push(`X-WR-CALNAME:${escapeText(options.name)}`);
  if (options.timezone) lines.push(`X-WR-TIMEZONE:${options.timezone}`);
  if (options.method) lines.push(`METHOD:${options.method}`);
  for (const event of events) lines.push(...eventToICalendarLines(event, options));
  for (const todo of options.todos ?? []) lines.push(...todoToICalendarLines(todo, options));
  lines.push("END:VCALENDAR");
  return lines.map((line) => foldLine(line)).join("\r\n") + "\r\n";
}
export function todoToICalendarLines(todo, options = {}) {
  const lines = ["BEGIN:VTODO"];
  lines.push(`UID:${todo.id ?? todo.uid ?? generateUID()}`);
  lines.push(`DTSTAMP:${formatBasicDateTime(options.dtstamp ?? new Date())}`);
  if (todo.start) lines.push(`DTSTART:${formatBasicDateTime(todo.start)}`);
  if (todo.due) lines.push(`DUE:${formatBasicDateTime(todo.due)}`);
  if (todo.title ?? todo.summary) lines.push(`SUMMARY:${escapeText(todo.title ?? todo.summary)}`);
  if (todo.description) lines.push(`DESCRIPTION:${escapeText(todo.description)}`);
  if (todo.status) lines.push(`STATUS:${todo.status}`);
  if (todo.priority !== undefined) lines.push(`PRIORITY:${todo.priority}`);
  if (todo.percentComplete !== undefined) lines.push(`PERCENT-COMPLETE:${todo.percentComplete}`);
  if (todo.completed) lines.push(`COMPLETED:${formatBasicDateTime(todo.completed)}`);
  if (todo.rrule) lines.push(`RRULE:${typeof todo.rrule === "string" ? todo.rrule : formatRRule(todo.rrule)}`);
  lines.push("END:VTODO");
  return lines;
}
export function freeBusyToICalendar(owner, busy, windowStart, windowEnd, options = {}) {
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    `PRODID:${options.prodid ?? "-//TempleOS-paw//Scheduler//EN"}`,
    "METHOD:PUBLISH", "BEGIN:VFREEBUSY",
    `UID:${generateUID()}`,
    `DTSTAMP:${formatBasicDateTime(options.dtstamp ?? new Date())}`,
    `DTSTART:${formatBasicDateTime(windowStart)}`,
    `DTEND:${formatBasicDateTime(windowEnd)}`,
  ];
  if (owner) lines.push(`ORGANIZER:mailto:${owner}`);
  for (const interval of busy) {
    lines.push(`FREEBUSY;FBTYPE=BUSY:${formatBasicDateTime(interval.start)}/${formatBasicDateTime(interval.end)}`);
  }
  lines.push("END:VFREEBUSY", "END:VCALENDAR");
  return lines.map((line) => foldLine(line)).join("\r\n") + "\r\n";
}
let uidCounter = 0;
export function generateUID(domain = "templeos-paw") {
  uidCounter += 1;
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${uidCounter}-${random}@${domain}`;
}
export function validateICalendar(text) {
  const problems = [];
  const lines = unfoldLines(text);
  if (!lines.includes("BEGIN:VCALENDAR")) problems.push("missing BEGIN:VCALENDAR");
  if (!lines.includes("END:VCALENDAR")) problems.push("missing END:VCALENDAR");
  if (!lines.some((l) => l.startsWith("VERSION:"))) problems.push("missing VERSION");
  const stack = [];
  for (const line of lines) {
    const { name, value } = parsePropertyLine(line);
    if (name === "BEGIN") stack.push(value.trim().toUpperCase());
    if (name === "END") {
      const expected = stack.pop();
      if (expected !== value.trim().toUpperCase()) problems.push(`mismatched END:${value}, expected ${expected ?? "nothing"}`);
    }
    if (line.length > 998) problems.push("line exceeds 998 octets");
  }
  if (stack.length) problems.push(`unclosed components: ${stack.join(", ")}`);
  try {
    const parsed = parseICalendar(text);
    for (const event of parsed.events) {
      if (!event.id) problems.push("VEVENT without UID");
      if (!event.start) problems.push(`VEVENT ${event.id ?? "?"} without DTSTART`);
      if (event.start && event.end && event.end < event.start) problems.push(`VEVENT ${event.id} ends before it starts`);
    }
  } catch (error) {
    problems.push(`parse error: ${error.message}`);
  }
  return { valid: problems.length === 0, problems };
}
export function mergeCalendarsText(texts) {
  const events = [];
  const seen = new Set();
  for (const text of texts) {
    for (const event of parseICalendar(text).events) {
      const key = `${event.id}|${event.recurrenceId?.toISOString() ?? ""}|${event.sequence ?? 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        events.push(event);
      }
    }
  }
  return events;
}
export function eventsToJSON(events) {
  return events.map((event) => ({
    ...event,
    start: event.start ? assertDate(event.start).toISOString() : null,
    end: event.end ? assertDate(event.end).toISOString() : null,
    exdates: (event.exdates ?? []).map((d) => assertDate(d).toISOString()),
    rdates: (event.rdates ?? []).map((d) => assertDate(d).toISOString()),
    rrule: event.rrule ? formatRRule(event.rrule) : null,
  }));
}
