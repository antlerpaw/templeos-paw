import test from "node:test";
import assert from "node:assert/strict";
import * as dt from "../src/scheduler/datetime.mjs";
import * as tz from "../src/scheduler/timezone.mjs";
import * as rr from "../src/scheduler/rrule.mjs";
import * as fb from "../src/scheduler/freebusy.mjs";
import * as cf from "../src/scheduler/conflicts.mjs";
import * as solver from "../src/scheduler/solver.mjs";
import * as res from "../src/scheduler/resources.mjs";
import * as ical from "../src/scheduler/icalendar.mjs";
import * as rem from "../src/scheduler/reminders.mjs";
import * as scheduler from "../src/scheduler/index.mjs";

const D = (s) => new Date(s);

test("datetime parse/format/add/diff", () => {
  assert.equal(dt.parseISODateTime("2026-12-26T10:00:00Z").toISOString(), "2026-12-26T10:00:00.000Z");
  assert.equal(dt.parseISODateTime("20261226T100000Z").toISOString(), "2026-12-26T10:00:00.000Z");
  assert.equal(dt.parseISODateTime("2026-12-26T12:00:00+02:00").toISOString(), "2026-12-26T10:00:00.000Z");
  assert.equal(dt.formatISODateTime(D("2026-01-02T03:04:05Z")), "2026-01-02T03:04:05Z");
  assert.equal(dt.addMonths(D("2026-01-31T00:00:00Z"), 1).toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(dt.addYears(D("2024-02-29T00:00:00Z"), 1).toISOString(), "2025-02-28T00:00:00.000Z");
  assert.equal(dt.diff(D("2026-03-15T00:00:00Z"), D("2026-01-15T00:00:00Z"), "month"), 2);
  assert.equal(dt.diff(D("2026-01-02T00:00:00Z"), D("2026-01-01T00:00:00Z"), "hour"), 24);
  assert.throws(() => dt.parseISODateTime("2026-02-30T00:00:00Z"), /Bad day/);
});

test("datetime calendar helpers", () => {
  assert.equal(dt.isLeapYear(2024), true);
  assert.equal(dt.daysInMonth(2024, 2), 29);
  assert.equal(dt.isoWeekString(D("2026-12-26T00:00:00Z")), "2026-W52-6");
  assert.equal(dt.nthWeekdayOfMonth(2026, 12, 5, 2).toISOString(), "2026-12-11T00:00:00.000Z");
  assert.equal(dt.nthWeekdayOfMonth(2026, 12, 5, -1).toISOString(), "2026-12-25T00:00:00.000Z");
  assert.equal(dt.addBusinessDays(D("2026-12-25T00:00:00Z"), 1).getUTCDay(), 1);
  assert.equal(dt.businessDaysBetween(D("2026-12-21T00:00:00Z"), D("2026-12-28T00:00:00Z")), 5);
  assert.equal(dt.parseDuration("PT1H30M"), 5400000);
  assert.equal(dt.parseDuration("1h 30m"), 5400000);
  assert.equal(dt.formatISODuration(90061000), "P1DT1H1M1S");
  assert.equal(dt.roundTo(D("2026-01-01T10:07:00Z"), 15).toISOString(), "2026-01-01T10:00:00.000Z");
  assert.equal(dt.eachDay(D("2026-01-01T00:00:00Z"), D("2026-01-03T00:00:00Z")).length, 3);
});

test("timezone offsets and DST Europe/Warsaw", () => {
  assert.equal(tz.offsetMinutesAt(D("2026-01-15T12:00:00Z"), "Europe/Warsaw"), 60);
  assert.equal(tz.offsetMinutesAt(D("2026-07-15T12:00:00Z"), "Europe/Warsaw"), 120);
  assert.equal(tz.offsetMinutesAt(D("2026-07-15T12:00:00Z"), "Asia/Tokyo"), 540);
  assert.equal(tz.offsetMinutesAt(D("2026-01-15T12:00:00Z"), "America/New_York"), -300);
  assert.equal(tz.offsetMinutesAt(D("2026-07-15T12:00:00Z"), "America/New_York"), -240);
  assert.equal(tz.formatInZone(D("2026-07-15T12:00:00Z"), "Europe/Warsaw"), "2026-07-15T14:00:00+02:00");
  assert.equal(tz.wallTimeToUTC({ year: 2026, month: 7, day: 15, hour: 14 }, "Europe/Warsaw").toISOString(), "2026-07-15T12:00:00.000Z");
  assert.equal(tz.parseWallTime("2026-01-15T09:00", "Europe/Warsaw").toISOString(), "2026-01-15T08:00:00.000Z");
  assert.equal(tz.isDST(D("2026-07-15T12:00:00Z"), "Europe/Warsaw"), true);
  assert.equal(tz.isDST(D("2026-01-15T12:00:00Z"), "Europe/Warsaw"), false);
  const transitions = tz.dstTransitions(2026, "Europe/Warsaw");
  assert.equal(transitions.length, 2);
  assert.equal(transitions[0].springForward, true);
  assert.equal(tz.dayLengthHoursInZone(D("2026-03-29T12:00:00Z"), "Europe/Warsaw"), 23);
  const overlap = tz.workingHoursOverlap("2026-07-15", [
    { zone: "Europe/Warsaw", start: "09:00", end: "17:00" },
    { zone: "America/New_York", start: "09:00", end: "17:00" },
  ]);
  assert.equal(overlap.minutes, 120);
});

test("rrule daily/weekly/monthly/yearly", () => {
  const daily = rr.expandRRule("FREQ=DAILY;COUNT=3", D("2026-01-01T09:00:00Z"));
  assert.deepEqual(daily.map((d) => d.toISOString()), [
    "2026-01-01T09:00:00.000Z", "2026-01-02T09:00:00.000Z", "2026-01-03T09:00:00.000Z",
  ]);
  const weekdays = rr.expandRRule("FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=6", D("2026-12-21T09:00:00Z"));
  assert.deepEqual(weekdays.map((d) => d.getUTCDay()), [1, 3, 5, 1, 3, 5]);
  const secondFriday = rr.expandRRule("FREQ=MONTHLY;BYDAY=2FR;COUNT=3", D("2026-01-09T10:00:00Z"));
  assert.deepEqual(secondFriday.map((d) => d.toISOString().slice(0, 10)), ["2026-01-09", "2026-02-13", "2026-03-13"]);
  const lastDay = rr.expandRRule("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3", D("2026-01-31T10:00:00Z"));
  assert.deepEqual(lastDay.map((d) => d.getUTCDate()), [31, 28, 31]);
  const friday13 = rr.expandRRule("FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=2", D("2026-01-01T10:00:00Z"));
  assert.deepEqual(friday13.map((d) => d.toISOString().slice(0, 10)), ["2026-02-13", "2026-03-13"]);
  const yearly = rr.expandRRule("FREQ=YEARLY;BYMONTH=1,7;BYMONTHDAY=15;COUNT=4", D("2026-01-15T10:00:00Z"));
  assert.deepEqual(yearly.map((d) => d.toISOString().slice(0, 10)), ["2026-01-15", "2026-07-15", "2027-01-15", "2027-07-15"]);
  const until = rr.expandRRule("FREQ=DAILY;UNTIL=20260103T090000Z", D("2026-01-01T09:00:00Z"));
  assert.equal(until.length, 3);
  const setpos = rr.expandRRule("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2", D("2026-01-30T09:00:00Z"));
  assert.deepEqual(setpos.map((d) => d.toISOString().slice(0, 10)), ["2026-01-30", "2026-02-27"]);
  const biweekly = rr.expandRRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;COUNT=3", D("2026-01-06T09:00:00Z"));
  assert.deepEqual(biweekly.map((d) => d.toISOString().slice(0, 10)), ["2026-01-06", "2026-01-20", "2026-02-03"]);
});

test("rrule window, exdate, next occurrence", () => {
  const event = {
    id: "standup", start: D("2026-12-21T09:00:00Z"), end: D("2026-12-21T09:30:00Z"),
    rrule: "FREQ=DAILY;COUNT=5", exdates: [D("2026-12-23T09:00:00Z")],
  };
  const instances = rr.expandEvent(event, D("2026-12-21T00:00:00Z"), D("2026-12-27T00:00:00Z"));
  assert.equal(instances.length, 4);
  assert.equal(instances[0].end.toISOString(), "2026-12-21T09:30:00.000Z");
  assert.equal(rr.nextOccurrence("FREQ=WEEKLY;BYDAY=MO", D("2026-12-21T09:00:00Z"), D("2026-12-22T00:00:00Z")).toISOString(), "2026-12-28T09:00:00.000Z");
  assert.equal(rr.formatRRule(rr.parseRRule("FREQ=DAILY;INTERVAL=2;COUNT=5")), "FREQ=DAILY;INTERVAL=2;COUNT=5");
  assert.match(rr.describeRRule("FREQ=WEEKLY;BYDAY=MO"), /every week/);
  assert.throws(() => rr.expandRRule("FREQ=DAILY", D("2026-01-01T00:00:00Z")), /Unbounded/);
});

test("free/busy algebra and slots", () => {
  const busy = [
    { start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z") },
    { start: D("2026-01-05T09:30:00Z"), end: D("2026-01-05T11:00:00Z") },
    { start: D("2026-01-05T13:00:00Z"), end: D("2026-01-05T14:00:00Z") },
  ];
  assert.equal(fb.mergeIntervals(busy).length, 2);
  assert.equal(fb.totalBusyMinutes(busy), 180);
  const free = fb.invertIntervals(busy, D("2026-01-05T08:00:00Z"), D("2026-01-05T17:00:00Z"));
  assert.equal(free.length, 3);
  const slots = fb.findFreeSlots(busy, {
    windowStart: D("2026-01-05T08:00:00Z"), windowEnd: D("2026-01-05T17:00:00Z"),
    durationMinutes: 60, granularityMinutes: 30,
  });
  assert.equal(slots[0].start.toISOString(), "2026-01-05T08:00:00.000Z");
  assert.ok(slots.some((s) => s.start.toISOString() === "2026-01-05T11:00:00.000Z"));
  assert.equal(fb.isFreeAt(busy, D("2026-01-05T11:00:00Z"), D("2026-01-05T12:00:00Z")), true);
  assert.equal(fb.maxConcurrency(busy).peak, 2);
  const common = fb.commonFreeTime([busy, [{ start: D("2026-01-05T11:00:00Z"), end: D("2026-01-05T12:00:00Z") }]],
    D("2026-01-05T08:00:00Z"), D("2026-01-05T17:00:00Z"));
  assert.ok(common.some((i) => i.start.toISOString() === "2026-01-05T12:00:00.000Z"));
  const cal = new fb.FreeBusyCalendar("osaka", busy);
  assert.equal(cal.isFree(D("2026-01-05T15:00:00Z"), D("2026-01-05T16:00:00Z")), true);
});

test("conflict detection", () => {
  const events = [
    { id: "a", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z"), attendees: ["osaka", "cwel"], roomId: "r1" },
    { id: "b", start: D("2026-01-05T09:30:00Z"), end: D("2026-01-05T10:30:00Z"), attendees: ["osaka"], roomId: "r1" },
    { id: "c", start: D("2026-01-05T11:00:00Z"), end: D("2026-01-05T12:00:00Z"), attendees: ["pedal"], roomId: "r2" },
  ];
  const conflicts = cf.detectConflicts(events, { rooms: [{ id: "r1", capacity: 1 }, { id: "r2", capacity: 4 }] });
  assert.ok(conflicts.some((c) => c.type === "double-booking" && c.person === "osaka"));
  assert.ok(conflicts.some((c) => c.type === "resource-overcapacity"));
  assert.ok(conflicts.some((c) => c.type === "capacity"));
  assert.equal(cf.isConflictFree([events[2]]), true);
  assert.equal(cf.conflictSummary(conflicts).total, conflicts.length);
  const index = new cf.ConflictIndex(events);
  assert.equal(index.wouldConflict({ id: "x", start: D("2026-01-05T09:15:00Z"), end: D("2026-01-05T09:45:00Z") }), true);
  const buffer = cf.findBufferViolations([
    { id: "1", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z") },
    { id: "2", start: D("2026-01-05T10:05:00Z"), end: D("2026-01-05T11:00:00Z") },
  ], 15);
  assert.equal(buffer.length, 1);
});

const problem = {
  windowStart: D("2026-01-05T00:00:00Z"),
  windowEnd: D("2026-01-09T23:59:00Z"),
  granularityMinutes: 30,
  workingHours: { workStartMinute: 540, workEndMinute: 1020, workDays: [1, 2, 3, 4, 5] },
  participants: {
    osaka: { busy: [{ start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T12:00:00Z") }] },
    cwel: { busy: [] },
    pedal: { busy: [{ start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T17:00:00Z") }] },
  },
  rooms: [
    { id: "small", capacity: 2, features: [] },
    { id: "big", capacity: 8, features: ["whiteboard"] },
  ],
  meetings: [
    { id: "planning", durationMinutes: 60, attendees: ["osaka", "cwel"], requiredFeatures: ["whiteboard"], priority: 2 },
    { id: "review", durationMinutes: 60, attendees: ["osaka", "pedal"], dependsOn: ["planning"] },
    { id: "sync", durationMinutes: 30, attendees: ["cwel", "pedal"], optionalAttendees: ["osaka"] },
  ],
};

test("solver backtracking finds conflict-free schedule with precedence + room features", () => {
  const result = solver.solveSchedule(problem, { maxSolutions: 3 });
  assert.equal(result.satisfiable, true);
  assert.ok(result.solutions.length >= 1);
  assert.ok(result.stats.nodes > 0);
  const best = result.best;
  assert.equal(best.assignments.planning.roomId, "big");
  assert.ok(best.assignments.review.start >= best.assignments.planning.end);
  assert.ok(best.assignments.planning.start >= D("2026-01-05T12:00:00Z"));
  assert.equal(solver.validateSolution(best, problem).valid, true);
  assert.match(solver.scheduleReport(result), /solution/);
});

test("solver reports unsat with explanation", () => {
  const impossible = {
    ...problem,
    meetings: [{ id: "never", durationMinutes: 60, attendees: ["osaka"], earliest: D("2026-01-05T09:00:00Z"), latest: D("2026-01-05T10:00:00Z") }],
    rooms: [],
  };
  const result = solver.solveSchedule(impossible);
  assert.equal(result.satisfiable, false);
  assert.ok(result.explanation.reasons.length >= 1);
  assert.ok(result.explanation.suggestions.length >= 1);
});

test("greedy + slot finding", () => {
  const greedy = solver.greedySchedule(problem);
  assert.equal(greedy.unplaced.length, 0);
  const slots = solver.findMeetingSlots({ id: "x", durationMinutes: 60, attendees: ["osaka", "cwel"] }, problem, 5);
  assert.ok(slots.length > 0);
  assert.ok(slots.every((s) => s.start >= D("2026-01-05T12:00:00Z")));
});

test("resource allocation greedy/optimal/pool/waitlist", () => {
  const rooms = [
    { id: "a", capacity: 4, features: ["tv"] },
    { id: "b", capacity: 10, features: [] },
  ];
  const requests = [
    { id: "r1", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z"), headcount: 3, requiredFeatures: ["tv"], priority: 2 },
    { id: "r2", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z"), headcount: 8, priority: 1 },
    { id: "r3", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z"), headcount: 2, priority: 1 },
  ];
  const greedy = res.allocateGreedy(rooms, requests);
  assert.equal(greedy.allocations.length, 2);
  assert.equal(greedy.allocations.find((a) => a.id === "r1").resourceId, "a");
  const optimal = res.allocateOptimal(rooms, requests);
  assert.equal(optimal.allocations.length, 2);
  assert.ok(optimal.value >= 3);
  const pool = new res.ResourcePool(rooms);
  assert.equal(pool.book(requests[0]).ok, true);
  const waitlisted = pool.book({ ...requests[2], requiredFeatures: ["tv"], waitlist: true });
  assert.equal(waitlisted.ok, false);
  assert.equal(waitlisted.waitlisted, true);
  const cancelled = pool.cancel("r1");
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.promoted.length, 1);
  assert.equal(pool.conflicts().length, 0);
});

test("icalendar round-trip with rrule, attendees, alarm, folding", () => {
  const event = {
    id: "evt-1@templeos-paw",
    title: "Sata andagi planning, with; punctuation\nand a newline",
    description: "A very long description ".repeat(10),
    location: "Cloud room",
    start: D("2026-12-26T10:00:00Z"),
    end: D("2026-12-26T11:00:00Z"),
    rrule: "FREQ=WEEKLY;BYDAY=SA;COUNT=4",
    exdates: [D("2027-01-02T10:00:00Z")],
    organizer: { email: "osaka@example.invalid", name: "Osaka" },
    attendees: [{ email: "cwel@example.invalid", name: "cwel", partstat: "ACCEPTED" }],
    reminders: [{ minutesBefore: 15 }],
    categories: ["paw", "cloud"],
  };
  const text = ical.toICalendar([event], { name: "Paw Calendar", dtstamp: D("2026-12-26T09:00:00Z") });
  assert.match(text, /BEGIN:VCALENDAR/);
  assert.match(text, /RRULE:FREQ=WEEKLY;BYDAY=SA;COUNT=4/);
  assert.ok(text.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75));
  assert.equal(ical.validateICalendar(text).valid, true);
  const parsed = ical.parseICalendar(text);
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].title, event.title);
  assert.equal(parsed.events[0].start.toISOString(), "2026-12-26T10:00:00.000Z");
  assert.equal(parsed.events[0].attendees[0].email, "cwel@example.invalid");
  assert.equal(parsed.events[0].alarms[0].triggerMs, -900000);
  assert.equal(parsed.events[0].exdates.length, 1);
});

test("icalendar parses TZID, all-day, freebusy", () => {
  const text = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
    "BEGIN:VEVENT", "UID:tz1", "DTSTAMP:20261226T090000Z",
    "DTSTART;TZID=Europe/Warsaw:20260715T140000", "DTEND;TZID=Europe/Warsaw:20260715T150000",
    "SUMMARY:Warsaw summer", "END:VEVENT",
    "BEGIN:VEVENT", "UID:day1", "DTSTAMP:20261226T090000Z",
    "DTSTART;VALUE=DATE:20261226", "DTEND;VALUE=DATE:20261227",
    "SUMMARY:All day", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const parsed = ical.parseICalendar(text);
  assert.equal(parsed.events[0].start.toISOString(), "2026-07-15T12:00:00.000Z");
  assert.equal(parsed.events[1].allDay, true);
  const fbText = ical.freeBusyToICalendar("osaka@example.invalid",
    [{ start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T10:00:00Z") }],
    D("2026-01-05T00:00:00Z"), D("2026-01-06T00:00:00Z"));
  assert.equal(ical.parseICalendar(fbText).freebusy[0].periods.length, 1);
});

test("reminders expand/due/snooze/quiet hours/queue", () => {
  const event = {
    id: "e1", title: "Tea", start: D("2026-01-05T10:00:00Z"), end: D("2026-01-05T11:00:00Z"),
    reminders: [{ minutesBefore: 60 }, { minutesBefore: 15, repeat: 1, repeatIntervalMinutes: 5 }],
  };
  const expanded = rem.expandReminders(event);
  assert.equal(expanded.length, 3);
  assert.equal(expanded[0].triggerAt.toISOString(), "2026-01-05T09:00:00.000Z");
  const due = rem.dueReminders([event], D("2026-01-05T09:50:00Z"), { lookbackMinutes: 120 });
  assert.equal(due.length, 3);
  const snoozed = rem.snoozeReminder(expanded[0], 10, D("2026-01-05T09:00:00Z"));
  assert.equal(snoozed.snoozedUntil.toISOString(), "2026-01-05T09:10:00.000Z");
  const quiet = rem.applyQuietHours(D("2026-01-05T23:30:00Z"), { startMinute: 22 * 60, endMinute: 7 * 60 });
  assert.equal(quiet.deferred, true);
  assert.equal(quiet.triggerAt.toISOString(), "2026-01-06T07:00:00.000Z");
  const queue = new rem.ReminderQueue();
  queue.scheduleEvent(event);
  assert.equal(queue.size, 3);
  assert.equal(queue.poll(D("2026-01-05T09:00:00Z")).length, 1);
  assert.equal(rem.parseReminderSpec("2h before via email").minutesBefore, 120);
  assert.ok(rem.escalationSchedule(event).length >= 4);
});

test("e2e: parse ics -> expand -> freebusy -> solve -> export -> reminders", () => {
  const ics = ical.toICalendar([{
    id: "busy-1", title: "Focus", start: D("2026-01-05T09:00:00Z"), end: D("2026-01-05T11:00:00Z"),
    rrule: "FREQ=DAILY;COUNT=5", attendees: [{ email: "osaka@example.invalid" }],
  }]);
  const parsed = ical.parseICalendar(ics);
  const instances = rr.expandEvent(parsed.events[0], D("2026-01-05T00:00:00Z"), D("2026-01-10T00:00:00Z"));
  assert.equal(instances.length, 5);
  const result = solver.solveSchedule({
    windowStart: D("2026-01-05T00:00:00Z"), windowEnd: D("2026-01-06T00:00:00Z"),
    granularityMinutes: 30,
    workingHours: { workStartMinute: 540, workEndMinute: 1020, workDays: [1] },
    participants: { osaka: { busy: instances }, cwel: { busy: [] } },
    rooms: [{ id: "cloud", capacity: 4 }],
    meetings: [{ id: "collab", title: "Collab", durationMinutes: 60, attendees: ["osaka", "cwel"], reminders: [{ minutesBefore: 15 }] }],
  });
  assert.equal(result.satisfiable, true);
  const assignment = result.best.assignments.collab;
  assert.ok(assignment.start >= D("2026-01-05T11:00:00Z"));
  const exported = ical.toICalendar([{
    id: "collab", title: "Collab", start: assignment.start, end: assignment.end,
    location: assignment.roomId, reminders: [{ minutesBefore: 15 }],
  }]);
  assert.equal(ical.validateICalendar(exported).valid, true);
  const upcoming = rem.upcomingReminders(
    [{ id: "collab", title: "Collab", start: assignment.start, end: assignment.end, reminders: [{ minutesBefore: 15 }] }],
    D("2026-01-05T00:00:00Z"), 1440);
  assert.equal(upcoming.length, 1);
  assert.equal(scheduler.SCHEDULER_MODULES.length, 9);
});
