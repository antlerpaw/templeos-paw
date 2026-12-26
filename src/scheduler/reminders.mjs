import { assertDate, addMinutes, MS_PER_MINUTE, MS_PER_DAY, startOfDay } from "./datetime.mjs";
export const REMINDER_CHANNELS = ["display", "email", "audio", "push", "sms"];
export function normalizeReminder(reminder, event) {
  const minutesBefore = reminder.minutesBefore ?? (reminder.offsetMs !== undefined ? -reminder.offsetMs / MS_PER_MINUTE : undefined);
  return {
    id: reminder.id ?? `${event?.id ?? "event"}-reminder-${minutesBefore ?? reminder.triggerAt ?? "abs"}`,
    eventId: event?.id ?? reminder.eventId,
    title: reminder.title ?? event?.title ?? "Reminder",
    channel: reminder.channel ?? reminder.action?.toLowerCase() ?? "display",
    minutesBefore: minutesBefore ?? null,
    triggerAt: reminder.triggerAt ? assertDate(reminder.triggerAt) : null,
    relativeTo: reminder.relativeTo ?? "start",
    repeat: reminder.repeat ?? 0,
    repeatIntervalMinutes: reminder.repeatIntervalMinutes ?? (reminder.durationMs ? reminder.durationMs / MS_PER_MINUTE : 5),
    snoozedUntil: reminder.snoozedUntil ? assertDate(reminder.snoozedUntil) : null,
    acknowledged: Boolean(reminder.acknowledged),
    description: reminder.description ?? null,
  };
}
export function reminderTriggerTime(reminder, event) {
  const normalized = normalizeReminder(reminder, event);
  if (normalized.snoozedUntil) return normalized.snoozedUntil;
  if (normalized.triggerAt) return normalized.triggerAt;
  const anchor = normalized.relativeTo === "end" ? assertDate(event.end) : assertDate(event.start);
  return addMinutes(anchor, -(normalized.minutesBefore ?? 15));
}
export function expandReminders(event, options = {}) {
  const reminders = event.reminders ?? event.alarms ?? options.defaultReminders ?? [{ minutesBefore: 15 }];
  const expanded = [];
  for (const reminder of reminders) {
    const normalized = normalizeReminder(reminder, event);
    if (normalized.acknowledged && !options.includeAcknowledged) continue;
    const first = reminderTriggerTime(normalized, event);
    for (let repetition = 0; repetition <= normalized.repeat; repetition += 1) {
      expanded.push({
        ...normalized,
        id: repetition === 0 ? normalized.id : `${normalized.id}-repeat-${repetition}`,
        repetition,
        triggerAt: addMinutes(first, repetition * normalized.repeatIntervalMinutes),
        eventStart: assertDate(event.start),
        eventEnd: event.end ? assertDate(event.end) : null,
      });
    }
  }
  return expanded.sort((a, b) => a.triggerAt - b.triggerAt);
}
export function dueReminders(events, now = new Date(), options = {}) {
  const instant = assertDate(now);
  const lookbackMs = (options.lookbackMinutes ?? 60) * MS_PER_MINUTE;
  const due = [];
  for (const event of events) {
    for (const reminder of expandReminders(event, options)) {
      if (reminder.triggerAt <= instant && reminder.triggerAt.getTime() >= instant.getTime() - lookbackMs) {
        due.push({ ...reminder, overdueMinutes: (instant - reminder.triggerAt) / MS_PER_MINUTE });
      }
    }
  }
  return dedupeReminders(due).sort((a, b) => a.triggerAt - b.triggerAt);
}
export function upcomingReminders(events, now = new Date(), horizonMinutes = 1440) {
  const instant = assertDate(now);
  const horizon = new Date(instant.getTime() + horizonMinutes * MS_PER_MINUTE);
  const upcoming = [];
  for (const event of events) {
    for (const reminder of expandReminders(event)) {
      if (reminder.triggerAt > instant && reminder.triggerAt <= horizon) upcoming.push(reminder);
    }
  }
  return dedupeReminders(upcoming).sort((a, b) => a.triggerAt - b.triggerAt);
}
export function nextReminder(events, now = new Date()) {
  return upcomingReminders(events, now, 60 * 24 * 365)[0] ?? null;
}
export function dedupeReminders(reminders) {
  const seen = new Map();
  for (const reminder of reminders) {
    const key = `${reminder.eventId}|${reminder.triggerAt?.getTime()}|${reminder.channel}`;
    if (!seen.has(key)) seen.set(key, reminder);
  }
  return [...seen.values()];
}
export function snoozeReminder(reminder, minutes, now = new Date()) {
  if (!(minutes > 0)) throw new RangeError("snooze minutes must be positive");
  return {
    ...reminder,
    snoozedUntil: addMinutes(now, minutes),
    snoozeCount: (reminder.snoozeCount ?? 0) + 1,
    acknowledged: false,
  };
}
export function acknowledgeReminder(reminder, now = new Date()) {
  return { ...reminder, acknowledged: true, acknowledgedAt: assertDate(now), snoozedUntil: null };
}
export function escalateReminder(reminder, level) {
  const channelsByLevel = [["display"], ["display", "push"], ["display", "push", "email"], ["display", "push", "email", "sms"]];
  const clamped = Math.max(0, Math.min(level, channelsByLevel.length - 1));
  return channelsByLevel[clamped].map((channel) => ({
    ...reminder,
    id: `${reminder.id}-${channel}`,
    channel,
    escalationLevel: clamped,
  }));
}
export function escalationSchedule(event, options = {}) {
  const start = assertDate(event.start);
  const steps = options.steps ?? [
    { minutesBefore: 1440, level: 0 },
    { minutesBefore: 60, level: 1 },
    { minutesBefore: 15, level: 2 },
    { minutesBefore: 0, level: 3 },
  ];
  return steps.flatMap((step) => escalateReminder({
    id: `${event.id}-esc-${step.minutesBefore}`,
    eventId: event.id,
    title: event.title,
    triggerAt: addMinutes(start, -step.minutesBefore),
  }, step.level)).sort((a, b) => a.triggerAt - b.triggerAt);
}
export function applyQuietHours(triggerAt, quiet = {}) {
  const instant = assertDate(triggerAt);
  const { startMinute = 22 * 60, endMinute = 7 * 60 } = quiet;
  const minuteOfDay = instant.getUTCHours() * 60 + instant.getUTCMinutes();
  const wraps = startMinute > endMinute;
  const inQuiet = wraps
    ? minuteOfDay >= startMinute || minuteOfDay < endMinute
    : minuteOfDay >= startMinute && minuteOfDay < endMinute;
  if (!inQuiet) return { triggerAt: instant, deferred: false };
  const dayStart = startOfDay(instant);
  let release = new Date(dayStart.getTime() + endMinute * MS_PER_MINUTE);
  if (release <= instant) release = new Date(release.getTime() + MS_PER_DAY);
  return { triggerAt: release, deferred: true, originalTriggerAt: instant };
}
export function remindersWithQuietHours(events, quiet, options = {}) {
  return events.flatMap((event) => expandReminders(event, options).map((reminder) => {
    const adjusted = applyQuietHours(reminder.triggerAt, quiet);
    if (adjusted.deferred && adjusted.triggerAt > reminder.eventStart && options.dropAfterEventStart !== false) {
      return { ...reminder, triggerAt: addMinutes(reminder.eventStart, -1), quietAdjusted: true, originalTriggerAt: reminder.triggerAt };
    }
    return { ...reminder, triggerAt: adjusted.triggerAt, quietAdjusted: adjusted.deferred, originalTriggerAt: reminder.triggerAt };
  })).sort((a, b) => a.triggerAt - b.triggerAt);
}
export function defaultRemindersFor(event) {
  const durationMinutes = event.end ? (assertDate(event.end) - assertDate(event.start)) / MS_PER_MINUTE : 60;
  const attendeeCount = event.attendees?.length ?? 0;
  const reminders = [{ minutesBefore: 15, channel: "display" }];
  if (durationMinutes >= 120 || attendeeCount >= 5) reminders.push({ minutesBefore: 1440, channel: "email" });
  if (event.location && !/online|zoom|meet|teams/i.test(event.location)) {
    reminders.push({ minutesBefore: 60, channel: "push", description: `Travel to ${event.location}` });
  }
  if (event.allDay) return [{ minutesBefore: 12 * 60, channel: "display" }];
  return reminders;
}
export function reminderDigest(events, now = new Date(), horizonMinutes = 1440) {
  const upcoming = upcomingReminders(events, now, horizonMinutes);
  const byChannel = {};
  for (const reminder of upcoming) byChannel[reminder.channel] = (byChannel[reminder.channel] ?? 0) + 1;
  return {
    generatedAt: assertDate(now),
    horizonMinutes,
    total: upcoming.length,
    byChannel,
    next: upcoming[0] ?? null,
    reminders: upcoming,
  };
}
export class ReminderQueue {
  constructor() {
    this.items = new Map();
    this.fired = new Set();
  }
  schedule(reminder, event) {
    const normalized = normalizeReminder(reminder, event);
    const triggerAt = reminderTriggerTime(normalized, event ?? { start: normalized.triggerAt });
    const item = { ...normalized, triggerAt };
    this.items.set(item.id, item);
    return item;
  }
  scheduleEvent(event, options = {}) {
    return expandReminders(event, options).map((reminder) => {
      this.items.set(reminder.id, reminder);
      return reminder;
    });
  }
  cancel(id) {
    return this.items.delete(id);
  }
  cancelForEvent(eventId) {
    let removed = 0;
    for (const [id, item] of this.items) {
      if (item.eventId === eventId) {
        this.items.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
  peek() {
    return [...this.items.values()].sort((a, b) => a.triggerAt - b.triggerAt)[0] ?? null;
  }
  poll(now = new Date()) {
    const instant = assertDate(now);
    const due = [...this.items.values()]
      .filter((item) => item.triggerAt <= instant && !this.fired.has(item.id))
      .sort((a, b) => a.triggerAt - b.triggerAt);
    for (const item of due) {
      this.fired.add(item.id);
      this.items.delete(item.id);
    }
    return due;
  }
  snooze(id, minutes, now = new Date()) {
    const item = this.items.get(id);
    if (!item) return null;
    const snoozed = snoozeReminder(item, minutes, now);
    snoozed.triggerAt = snoozed.snoozedUntil;
    this.items.set(id, snoozed);
    return snoozed;
  }
  get size() {
    return this.items.size;
  }
  toJSON() {
    return [...this.items.values()].map((item) => ({ ...item, triggerAt: item.triggerAt.toISOString() }));
  }
}
export function parseReminderSpec(text) {
  const match = /^(\d+)\s*(m|min|h|hour|d|day)s?\s*before(?:\s+via\s+(\w+))?$/i.exec(String(text).trim());
  if (!match) throw new RangeError(`Bad reminder spec: ${text}`);
  const factors = { m: 1, min: 1, h: 60, hour: 60, d: 1440, day: 1440 };
  return {
    minutesBefore: Number(match[1]) * factors[match[2].toLowerCase()],
    channel: match[3]?.toLowerCase() ?? "display",
  };
}
export function formatReminder(reminder, event) {
  const trigger = reminderTriggerTime(reminder, event);
  const minutesBefore = Math.round((assertDate(event.start) - trigger) / MS_PER_MINUTE);
  const when = minutesBefore >= 1440
    ? `${Math.round(minutesBefore / 1440)}d before`
    : minutesBefore >= 60
      ? `${Math.round(minutesBefore / 60)}h before`
      : `${minutesBefore}m before`;
  return `${reminder.title ?? event.title ?? "Reminder"} — ${when} via ${reminder.channel ?? "display"} at ${trigger.toISOString()}`;
}
