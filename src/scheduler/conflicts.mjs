import { assertDate, MS_PER_MINUTE } from "./datetime.mjs";
import { normalizeIntervals, maxConcurrency } from "./freebusy.mjs";
export const CONFLICT_TYPES = ["overlap", "double-booking", "resource-overcapacity", "buffer-violation", "working-hours", "travel-time", "capacity", "deadline", "precedence"];
export function eventAttendees(event) {
  return (event.attendees ?? event.participants ?? []).map((a) => typeof a === "string" ? a : a.id ?? a.email ?? a.name);
}
export function overlapMinutes(a, b) {
  const start = Math.max(assertDate(a.start).getTime(), assertDate(b.start).getTime());
  const end = Math.min(assertDate(a.end).getTime(), assertDate(b.end).getTime());
  return Math.max(0, (end - start) / MS_PER_MINUTE);
}
export function eventsOverlap(a, b) {
  return overlapMinutes(a, b) > 0;
}
export function findOverlaps(events) {
  const sorted = normalizeIntervals(events);
  const conflicts = [];
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (sorted[j].start >= sorted[i].end) break;
      const minutes = overlapMinutes(sorted[i], sorted[j]);
      if (minutes > 0) {
        conflicts.push({
          type: "overlap",
          a: sorted[i], b: sorted[j],
          overlapMinutes: minutes,
          start: new Date(Math.max(sorted[i].start, sorted[j].start)),
          end: new Date(Math.min(sorted[i].end, sorted[j].end)),
          severity: severityForOverlap(minutes, sorted[i], sorted[j]),
        });
      }
    }
  }
  return conflicts;
}
export function severityForOverlap(minutes, a, b) {
  const shorter = Math.min((assertDate(a.end) - assertDate(a.start)) / MS_PER_MINUTE, (assertDate(b.end) - assertDate(b.start)) / MS_PER_MINUTE);
  const ratio = shorter > 0 ? minutes / shorter : 1;
  if (ratio >= 0.99) return "critical";
  if (ratio >= 0.5) return "high";
  if (ratio >= 0.2) return "medium";
  return "low";
}
export function findDoubleBookings(events) {
  const byPerson = new Map();
  for (const event of events) {
    for (const person of eventAttendees(event)) {
      if (!byPerson.has(person)) byPerson.set(person, []);
      byPerson.get(person).push(event);
    }
  }
  const conflicts = [];
  for (const [person, personEvents] of byPerson) {
    for (const overlap of findOverlaps(personEvents)) {
      conflicts.push({ ...overlap, type: "double-booking", person });
    }
  }
  return conflicts;
}
export function findResourceConflicts(events, resources = []) {
  const capacityById = new Map(resources.map((r) => [r.id, r.capacity ?? 1]));
  const byResource = new Map();
  for (const event of events) {
    const resourceIds = event.resourceIds ?? (event.resourceId ? [event.resourceId] : event.roomId ? [event.roomId] : []);
    for (const resourceId of resourceIds) {
      if (!byResource.has(resourceId)) byResource.set(resourceId, []);
      byResource.get(resourceId).push(event);
    }
  }
  const conflicts = [];
  for (const [resourceId, resourceEvents] of byResource) {
    const capacity = capacityById.get(resourceId) ?? 1;
    const { peak, peakAt } = maxConcurrency(resourceEvents);
    if (peak > capacity) {
      conflicts.push({
        type: "resource-overcapacity", resourceId, capacity, peak, peakAt,
        events: resourceEvents.filter((e) => assertDate(e.start) <= peakAt && peakAt < assertDate(e.end)),
        severity: peak > capacity + 1 ? "critical" : "high",
      });
    }
  }
  return conflicts;
}
export function findBufferViolations(events, bufferMinutes = 10) {
  const sorted = normalizeIntervals(events);
  const violations = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = (sorted[i].start - sorted[i - 1].end) / MS_PER_MINUTE;
    if (gap >= 0 && gap < bufferMinutes) {
      violations.push({
        type: "buffer-violation", a: sorted[i - 1], b: sorted[i],
        gapMinutes: gap, requiredMinutes: bufferMinutes,
        severity: gap === 0 ? "medium" : "low",
      });
    }
  }
  return violations;
}
export function findWorkingHoursViolations(events, options = {}) {
  const { workStartMinute = 540, workEndMinute = 1020, workDays = [1, 2, 3, 4, 5] } = options;
  const violations = [];
  for (const event of normalizeIntervals(events)) {
    const reasons = [];
    if (!workDays.includes(event.start.getUTCDay())) reasons.push("non-working-day");
    const startMinute = event.start.getUTCHours() * 60 + event.start.getUTCMinutes();
    const endMinute = event.end.getUTCHours() * 60 + event.end.getUTCMinutes() + (event.end.getUTCDate() !== event.start.getUTCDate() ? 1440 : 0);
    if (startMinute < workStartMinute) reasons.push("starts-before-work");
    if (endMinute > workEndMinute) reasons.push("ends-after-work");
    if (reasons.length) violations.push({ type: "working-hours", event, reasons, severity: "medium" });
  }
  return violations;
}
export function findTravelViolations(events, travelMinutesBetween) {
  const sorted = normalizeIntervals(events);
  const violations = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const needed = typeof travelMinutesBetween === "function"
      ? travelMinutesBetween(sorted[i - 1], sorted[i])
      : travelMinutesBetween;
    const gap = (sorted[i].start - sorted[i - 1].end) / MS_PER_MINUTE;
    if (needed > 0 && gap >= 0 && gap < needed) {
      violations.push({ type: "travel-time", a: sorted[i - 1], b: sorted[i], gapMinutes: gap, neededMinutes: needed, severity: "high" });
    }
  }
  return violations;
}
export function findCapacityViolations(events, rooms = []) {
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const violations = [];
  for (const event of events) {
    const room = roomById.get(event.roomId ?? event.resourceId);
    if (!room) continue;
    const headcount = eventAttendees(event).length;
    if (room.capacity !== undefined && headcount > room.capacity) {
      violations.push({ type: "capacity", event, room, headcount, capacity: room.capacity, severity: "high" });
    }
    for (const feature of event.requiredFeatures ?? []) {
      if (!(room.features ?? []).includes(feature)) {
        violations.push({ type: "capacity", event, room, missingFeature: feature, severity: "medium" });
      }
    }
  }
  return violations;
}
export function findDeadlineViolations(events) {
  return normalizeIntervals(events)
    .filter((event) => event.deadline && event.end > assertDate(event.deadline))
    .map((event) => ({
      type: "deadline", event, deadline: assertDate(event.deadline),
      lateMinutes: (event.end - assertDate(event.deadline)) / MS_PER_MINUTE, severity: "high",
    }));
}
export function findPrecedenceViolations(events) {
  const byId = new Map(events.map((e) => [e.id, e]));
  const violations = [];
  for (const event of events) {
    for (const depId of event.dependsOn ?? event.after ?? []) {
      const dependency = byId.get(depId);
      if (!dependency) {
        violations.push({ type: "precedence", event, missingDependency: depId, severity: "medium" });
      } else if (assertDate(event.start) < assertDate(dependency.end)) {
        violations.push({
          type: "precedence", event, dependency,
          overlapMinutes: overlapMinutes(event, dependency), severity: "high",
        });
      }
    }
  }
  return violations;
}
export function detectConflicts(events, options = {}) {
  const conflicts = [
    ...findDoubleBookings(events),
    ...findResourceConflicts(events, options.resources ?? options.rooms ?? []),
    ...findCapacityViolations(events, options.rooms ?? []),
    ...findDeadlineViolations(events),
    ...findPrecedenceViolations(events),
  ];
  if (options.bufferMinutes) {
    const byPerson = groupEventsByPerson(events);
    for (const [person, personEvents] of byPerson) {
      for (const violation of findBufferViolations(personEvents, options.bufferMinutes)) {
        conflicts.push({ ...violation, person });
      }
    }
  }
  if (options.workingHours) conflicts.push(...findWorkingHoursViolations(events, options.workingHours));
  if (options.travelMinutes) conflicts.push(...findTravelViolations(events, options.travelMinutes));
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  return conflicts.sort((a, b) => (rank[a.severity] ?? 4) - (rank[b.severity] ?? 4));
}
export function groupEventsByPerson(events) {
  const map = new Map();
  for (const event of events) {
    for (const person of eventAttendees(event)) {
      if (!map.has(person)) map.set(person, []);
      map.get(person).push(event);
    }
  }
  return map;
}
export function conflictSummary(conflicts) {
  const byType = {};
  const bySeverity = {};
  for (const conflict of conflicts) {
    byType[conflict.type] = (byType[conflict.type] ?? 0) + 1;
    bySeverity[conflict.severity] = (bySeverity[conflict.severity] ?? 0) + 1;
  }
  return { total: conflicts.length, byType, bySeverity, hasCritical: (bySeverity.critical ?? 0) > 0 };
}
export function isConflictFree(events, options = {}) {
  return detectConflicts(events, options).length === 0;
}
export function conflictingEventIds(conflicts) {
  const ids = new Set();
  for (const conflict of conflicts) {
    for (const candidate of [conflict.a, conflict.b, conflict.event, ...(conflict.events ?? [])]) {
      if (candidate?.id) ids.add(candidate.id);
    }
  }
  return [...ids];
}
export function suggestResolution(conflict, freeSlots = []) {
  const movable = conflict.b ?? conflict.event;
  const suggestions = [];
  if (conflict.type === "double-booking" || conflict.type === "overlap") {
    suggestions.push({ action: "move", eventId: movable?.id, reason: "move the later event to a free slot", slots: freeSlots.slice(0, 3) });
    suggestions.push({ action: "shorten", eventId: conflict.a?.id, reason: `shorten the earlier event by ${Math.ceil(conflict.overlapMinutes)} minutes` });
    suggestions.push({ action: "delegate", person: conflict.person, reason: "send a delegate to one of the events" });
  } else if (conflict.type === "resource-overcapacity") {
    suggestions.push({ action: "change-resource", resourceId: conflict.resourceId, reason: "book a different room or resource" });
    suggestions.push({ action: "move", eventId: movable?.id, reason: "move one event out of the peak", slots: freeSlots.slice(0, 3) });
  } else if (conflict.type === "buffer-violation" || conflict.type === "travel-time") {
    suggestions.push({ action: "move", eventId: movable?.id, reason: "shift the later event to restore the gap", slots: freeSlots.slice(0, 3) });
  } else if (conflict.type === "capacity") {
    suggestions.push({ action: "change-resource", reason: "choose a larger room or one with the required features" });
    suggestions.push({ action: "trim-attendees", eventId: movable?.id, reason: "reduce the attendee list" });
  } else {
    suggestions.push({ action: "review", eventId: movable?.id, reason: `review ${conflict.type} conflict manually` });
  }
  return suggestions;
}
export function scoreSchedule(events, options = {}) {
  const conflicts = detectConflicts(events, options);
  const weights = { critical: 100, high: 40, medium: 15, low: 5 };
  const penalty = conflicts.reduce((sum, c) => sum + (weights[c.severity] ?? 10), 0);
  return { score: Math.max(0, 1000 - penalty), penalty, conflicts, summary: conflictSummary(conflicts) };
}
export class ConflictIndex {
  constructor(events = []) {
    this.events = [];
    for (const event of events) this.add(event);
  }
  add(event) {
    const normalized = normalizeIntervals([event])[0];
    if (normalized) this.events.push(normalized);
    this.events.sort((a, b) => a.start - b.start);
    return this;
  }
  remove(id) {
    this.events = this.events.filter((e) => e.id !== id);
    return this;
  }
  conflictsFor(candidate, ignoreId = null) {
    const probe = normalizeIntervals([candidate])[0];
    if (!probe) return [];
    return this.events
      .filter((event) => event.id !== ignoreId && eventsOverlap(event, probe))
      .map((event) => ({
        type: "overlap", a: event, b: probe,
        overlapMinutes: overlapMinutes(event, probe),
        severity: severityForOverlap(overlapMinutes(event, probe), event, probe),
      }));
  }
  wouldConflict(candidate, ignoreId = null) {
    return this.conflictsFor(candidate, ignoreId).length > 0;
  }
  allConflicts(options = {}) {
    return detectConflicts(this.events, options);
  }
}
