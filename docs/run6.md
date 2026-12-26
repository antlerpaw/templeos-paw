# TempleOS-paw — run6 overview

Run6 is a swarm of independent, dependency-free JavaScript (ESM) subsystems
under `src/`, each built by a separate clone in parallel, each with its own
test file under `tests/run6-<module>.test.mjs` (Node's built-in test runner,
`node --test tests/run6-<module>.test.mjs`). No module depends on another
run6 module; they share only conventions: plain data in/out, `Date` objects
for instants (scheduler), no build step, no npm dependencies.

## Modules

| Module | Path | What it is |
| --- | --- | --- |
| chess | `src/chess/` | Bitboard chess engine core: board/FEN, move generation, SAN/PGN, evaluation, SEE, perft, Zobrist hashing. |
| imageedit | `src/imageedit/` | Raster image editing: pixel buffers, color/adjustments, blend modes, convolution, transforms, paint tools, histogram, history/undo, codec. |
| irc | `src/irc/` | IRC client + server: message parser, numerics, modes, CTCP, flood control, history, network layer. |
| notation | `src/notation/` | Music notation: pitch/rhythm, scales & chords, score model, ABC notation, MusicXML and MIDI export, layout, transposition/harmony. |
| pkgmgr | `src/pkgmgr/` | Package manager: semver + ranges, manifest, registry, resolver/graph, planner, lockfile, cache, integrity, audit, workspaces. |
| raytracer | `src/raytracer/` | CPU ray tracer: vectors/rays, primitives, BVH, materials/lights, SDFs, camera, integrator/renderer, scene, image output. |
| regex2 | `src/regex2/` | Regular-expression engine: parser → AST → compiler → VM, with character classes and structured errors. |
| scheduler | `src/scheduler/` | Calendar/scheduling solver: datetime, time zones, RRULE, free/busy, conflicts, backtracking meeting solver, resource allocation, iCalendar, reminders. Detailed below. |

Line counts move while clones are still landing; count real LOC with
`wc -l src/<module>/*` (blank/comment lines excluded by construction in
scheduler). At the time of writing scheduler is 3,109 lines.

## Scheduler (`src/scheduler/`)

Entry point: `src/scheduler/index.mjs` re-exports every submodule as a
namespace (`datetime`, `timezone`, `rrule`, `freebusy`, `conflicts`,
`solver`, `resources`, `icalendar`, `reminders`) plus the most-used
functions flat. All instants are UTC `Date`s; wall-clock concerns live only
in `timezone.mjs`.

### `datetime.mjs`
ISO 8601 parse (extended + basic, offsets, fractional seconds) and format,
offset parsing/formatting, pattern formatting, leap years, ISO week,
quarters, add/subtract/diff for ms→years (month arithmetic clamps, e.g.
Jan 31 + 1 month = Feb 28), start/end of day/week/month/quarter/year,
rounding to a granularity, business days with holidays, nth-weekday-of-month,
duration parse/format (`PT1H30M`, `1h 30m`), relative-time humanizing,
interval overlap helpers.

### `timezone.mjs`
IANA zones via `Intl` (no tz database shipped): `offsetMinutesAt`,
`zonedParts`, `formatInZone`, `wallTimeToUTC` / `parseWallTime` (iterative
offset resolution, ambiguous fall-back times resolve to the first
occurrence), DST detection and transition enumeration (`dstTransitions`,
`nextTransition`), start/end/length of a local day (23h/25h DST days),
cross-zone working-hours overlap, `ZonedDateTime` wrapper. Fixed-offset
zones (`+02:00`) and UTC are handled without `Intl`.

### `rrule.mjs`
RFC 5545 recurrence: parse/format/describe RRULE strings; expand
YEARLY/MONTHLY/WEEKLY/DAILY/HOURLY/MINUTELY/SECONDLY with INTERVAL, COUNT,
UNTIL, BYDAY (incl. ordinals like `2FR`, `-1FR`), BYMONTHDAY (incl.
negative), BYYEARDAY, BYMONTH, BYHOUR/BYMINUTE/BYSECOND, BYSETPOS, WKST.
`BYDAY`+`BYMONTHDAY` intersect (Friday-the-13th works). `expandEvent`
applies EXDATE/RDATE and duration over a window; also `nextOccurrence`,
`previousOccurrence`, `isOccurrence`, `splitRuleAt`, lazy
`iterateOccurrences`. Unbounded expansion (no COUNT/UNTIL/window/limit)
throws instead of looping forever.

### `freebusy.mjs`
Interval algebra: merge, clip, invert, subtract, intersect, union,
common free time across calendars, free-slot search with granularity and
buffers, utilization, busy-minutes-per-day, longest gap, fragmentation
score, working-hours windows, concurrency profile/peak, hour heatmap,
`FreeBusyCalendar` class.

### `conflicts.mjs`
Overlap and double-booking detection (per attendee), resource
over-capacity, buffer/travel-time violations, working-hours, room
capacity/feature, deadline and precedence violations; severity ranking,
summaries, resolution suggestions, schedule scoring, incremental
`ConflictIndex`.

### `solver.mjs` — constraint solver
`solveSchedule(problem)` schedules many meetings at once by backtracking
search with MRV (minimum-remaining-values) variable ordering, forward
checking (a meeting with zero feasible candidates prunes immediately),
and branch-and-bound on total score when `optimize` is on.

Problem shape:

```js
solveSchedule({
  windowStart, windowEnd,           // Date bounds for the whole search
  granularityMinutes: 30,           // candidate start step
  bufferMinutes: 0,                 // required gap around meetings
  workingHours: { workStartMinute: 540, workEndMinute: 1020, workDays: [1,2,3,4,5] },
  participants: { osaka: { busy: [{start, end}], workingHours }, ... },
  rooms: [{ id, capacity, features, busy }],
  meetings: [{
    id, durationMinutes,
    attendees: ["osaka", "cwel"],        // required
    optionalAttendees: ["pedal"],        // scored, not required
    earliest, latest,                    // per-meeting bounds (latest = end deadline)
    dependsOn: ["planning"],             // precedence
    requiredFeatures: ["whiteboard"], roomId / roomIds,
    preferredStart, preferredWindows, priority,
  }],
}, { maxSolutions: 5, optimize: true, timeLimitMs: 10000 })
```

Candidates are generated per meeting (required attendees free, working
hours, room capacity/features/availability), scored (optional attendance,
preferred start/windows, time-of-day, room fit, earliness, priority), then
combined so no attendee or room is double-booked and precedence holds.
Returns `{ solutions, best, satisfiable, stats {nodes, backtracks, pruned,
timedOut}, diagnostics (candidate counts), explanation }`. On UNSAT,
`explanation` names meetings with zero static candidates (with detail) or
states the combination is infeasible, plus relaxation suggestions.
Also: `greedySchedule` (fast, may leave meetings unplaced),
`findMeetingSlots`, `rankSlots`, `rescheduleMeeting`, `validateSolution`,
`scheduleReport` (human-readable).

### `resources.mjs`
Room/resource allocation: fit checks (capacity, features, kind, location,
budget, availability window, concurrent units), best-fit scoring,
`allocateGreedy` (priority order), `allocateOptimal` (backtracking,
maximizes total priority value), `ResourcePool` with booking, cancellation,
waitlist promotion, utilization and conflict checks, quota accounting.

### `icalendar.mjs`
RFC 5545 parse/export: line unfolding/folding at 75 octets (UTF-8 aware),
text escaping, VEVENT/VTODO/VJOURNAL/VFREEBUSY/VTIMEZONE, VALARM,
attendees/organizer with params, RRULE/EXDATE/RDATE, all-day dates,
`TZID=` local times converted through `timezone.mjs`, free/busy export,
structural validation, multi-calendar merge, JSON projection. Round-trips
title punctuation/newlines, alarms and recurrence.

### `reminders.mjs`
Reminder expansion (relative to start/end, absolute, repeating), due and
upcoming queries, dedupe, snooze/acknowledge, channel escalation schedules,
quiet-hours deferral (never past event start), sensible defaults per event
shape, digests, and a `ReminderQueue` (schedule/poll/snooze/cancel).

## End-to-end flow

The scheduler test suite (`tests/run6-scheduler.test.mjs`, 15 tests) covers
each submodule plus an e2e path: build an `.ics` → parse → expand the RRULE
into busy instances → solve for a collab slot avoiding them → export the
chosen slot back to `.ics` → validate → compute its reminder.

```sh
node --test tests/run6-scheduler.test.mjs
```

## Conventions / caveats

- Scheduler times are UTC internally; `workingHours` minutes are UTC
  minutes-of-day unless participants carry their own windows — convert
  local windows with `timezone.businessWindowUTC` when a zone matters.
- RRULE expansion is in UTC; for wall-clock recurrences across DST,
  expand then re-anchor with `timezone.addWallDays`/`ZonedDateTime`.
- Solver candidate generation is capped (`maxCandidatesPerMeeting`,
  default 2000, best-scored kept) and search is time-boxed
  (`timeLimitMs`); `stats.timedOut` reports a cut-off search honestly
  instead of claiming UNSAT.
