import { assertDate, addDays, startOfDay, MS_PER_MINUTE, MS_PER_DAY } from "./datetime.mjs";
export function normalizeInterval(interval) {
  const start = assertDate(interval.start ?? interval[0], "interval start");
  const end = assertDate(interval.end ?? interval[1], "interval end");
  if (end < start) throw new RangeError("Interval end precedes start");
  return { ...interval, start, end };
}
export function normalizeIntervals(intervals) {
  return intervals.map(normalizeInterval).filter((i) => i.end > i.start).sort((a, b) => a.start - b.start || a.end - b.end);
}
export function mergeIntervals(intervals, gapMinutes = 0) {
  const sorted = normalizeIntervals(intervals);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start.getTime() <= last.end.getTime() + gapMinutes * MS_PER_MINUTE) {
      if (interval.end > last.end) last.end = new Date(interval.end);
    } else {
      merged.push({ start: new Date(interval.start), end: new Date(interval.end) });
    }
  }
  return merged;
}
export function totalBusyMinutes(intervals, window) {
  const clipped = window ? clipIntervals(intervals, window.start, window.end) : intervals;
  return mergeIntervals(clipped).reduce((sum, i) => sum + (i.end - i.start) / MS_PER_MINUTE, 0);
}
export function clipIntervals(intervals, windowStart, windowEnd) {
  const lo = assertDate(windowStart).getTime();
  const hi = assertDate(windowEnd).getTime();
  const result = [];
  for (const interval of normalizeIntervals(intervals)) {
    const start = Math.max(interval.start.getTime(), lo);
    const end = Math.min(interval.end.getTime(), hi);
    if (end > start) result.push({ ...interval, start: new Date(start), end: new Date(end) });
  }
  return result;
}
export function invertIntervals(busy, windowStart, windowEnd) {
  const lo = assertDate(windowStart);
  const hi = assertDate(windowEnd);
  const merged = mergeIntervals(clipIntervals(busy, lo, hi));
  const free = [];
  let cursor = lo;
  for (const interval of merged) {
    if (interval.start > cursor) free.push({ start: new Date(cursor), end: new Date(interval.start) });
    if (interval.end > cursor) cursor = interval.end;
  }
  if (cursor < hi) free.push({ start: new Date(cursor), end: new Date(hi) });
  return free;
}
export function subtractIntervals(base, subtractors) {
  let result = normalizeIntervals(base);
  for (const cut of mergeIntervals(subtractors)) {
    const next = [];
    for (const interval of result) {
      if (cut.end <= interval.start || cut.start >= interval.end) {
        next.push(interval);
        continue;
      }
      if (cut.start > interval.start) next.push({ ...interval, end: new Date(cut.start) });
      if (cut.end < interval.end) next.push({ ...interval, start: new Date(cut.end) });
    }
    result = next;
  }
  return result;
}
export function intersectIntervals(a, b) {
  const left = mergeIntervals(a);
  const right = mergeIntervals(b);
  const result = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const start = Math.max(left[i].start.getTime(), right[j].start.getTime());
    const end = Math.min(left[i].end.getTime(), right[j].end.getTime());
    if (end > start) result.push({ start: new Date(start), end: new Date(end) });
    if (left[i].end < right[j].end) i += 1;
    else j += 1;
  }
  return result;
}
export function unionIntervals(...sets) {
  return mergeIntervals(sets.flat());
}
export function commonFreeTime(busySets, windowStart, windowEnd) {
  let free = [{ start: assertDate(windowStart), end: assertDate(windowEnd) }];
  for (const busy of busySets) free = subtractIntervals(free, busy);
  return free;
}
export function findFreeSlots(busy, options) {
  const { windowStart, windowEnd, durationMinutes, granularityMinutes = 15, bufferBeforeMinutes = 0, bufferAfterMinutes = 0, limit = 100 } = options;
  if (!(durationMinutes > 0)) throw new RangeError("durationMinutes must be positive");
  const padded = mergeIntervals(busy).map((i) => ({
    start: new Date(i.start.getTime() - bufferBeforeMinutes * MS_PER_MINUTE),
    end: new Date(i.end.getTime() + bufferAfterMinutes * MS_PER_MINUTE),
  }));
  const free = invertIntervals(padded, windowStart, windowEnd);
  const slots = [];
  const step = Math.max(1, granularityMinutes) * MS_PER_MINUTE;
  for (const interval of free) {
    let cursor = Math.ceil(interval.start.getTime() / step) * step;
    while (cursor + durationMinutes * MS_PER_MINUTE <= interval.end.getTime() && slots.length < limit) {
      slots.push({ start: new Date(cursor), end: new Date(cursor + durationMinutes * MS_PER_MINUTE), durationMinutes });
      cursor += step;
      if (options.firstPerGap) break;
    }
    if (slots.length >= limit) break;
  }
  return slots;
}
export function earliestSlot(busy, options) {
  return findFreeSlots(busy, { ...options, limit: 1 })[0] ?? null;
}
export function isFreeAt(busy, start, end) {
  const s = assertDate(start).getTime();
  const e = assertDate(end).getTime();
  return !normalizeIntervals(busy).some((i) => i.start.getTime() < e && s < i.end.getTime());
}
export function busyAt(busy, instant) {
  const t = assertDate(instant).getTime();
  return normalizeIntervals(busy).filter((i) => i.start.getTime() <= t && t < i.end.getTime());
}
export function nextBusyAfter(busy, instant) {
  const t = assertDate(instant).getTime();
  return mergeIntervals(busy).find((i) => i.end.getTime() > t) ?? null;
}
export function nextFreeAfter(busy, instant, durationMinutes = 30, horizonDays = 30) {
  const start = assertDate(instant);
  return earliestSlot(busy, { windowStart: start, windowEnd: addDays(start, horizonDays), durationMinutes, granularityMinutes: 5 });
}
export function utilization(intervals, windowStart, windowEnd) {
  const windowMinutes = (assertDate(windowEnd) - assertDate(windowStart)) / MS_PER_MINUTE;
  if (!(windowMinutes > 0)) throw new RangeError("window must be positive");
  const busyMinutes = totalBusyMinutes(intervals, { start: windowStart, end: windowEnd });
  return { busyMinutes, freeMinutes: windowMinutes - busyMinutes, ratio: busyMinutes / windowMinutes, percent: (busyMinutes / windowMinutes) * 100 };
}
export function busyMinutesPerDay(intervals, windowStart, windowEnd) {
  const result = new Map();
  for (let day = startOfDay(windowStart); day < assertDate(windowEnd); day = addDays(day, 1)) {
    const key = day.toISOString().slice(0, 10);
    result.set(key, totalBusyMinutes(intervals, { start: day, end: addDays(day, 1) }));
  }
  return result;
}
export function longestFreeGap(busy, windowStart, windowEnd) {
  const free = invertIntervals(busy, windowStart, windowEnd);
  if (!free.length) return null;
  return free.reduce((best, gap) => (gap.end - gap.start > best.end - best.start ? gap : best));
}
export function fragmentationScore(busy, windowStart, windowEnd) {
  const free = invertIntervals(busy, windowStart, windowEnd);
  if (!free.length) return { gaps: 0, score: 1, averageGapMinutes: 0, smallestGapMinutes: 0 };
  const lengths = free.map((g) => (g.end - g.start) / MS_PER_MINUTE);
  const total = lengths.reduce((a, b) => a + b, 0);
  const usable = lengths.filter((l) => l >= 60).reduce((a, b) => a + b, 0);
  return {
    gaps: free.length,
    score: total === 0 ? 1 : 1 - usable / total,
    averageGapMinutes: total / free.length,
    smallestGapMinutes: Math.min(...lengths),
    largestGapMinutes: Math.max(...lengths),
  };
}
export function applyWorkingHours(free, options) {
  const { windowStart, windowEnd, workStartMinute = 540, workEndMinute = 1020, workDays = [1, 2, 3, 4, 5] } = options;
  const windows = [];
  for (let day = startOfDay(windowStart); day < assertDate(windowEnd); day = addDays(day, 1)) {
    if (!workDays.includes(day.getUTCDay())) continue;
    windows.push({
      start: new Date(day.getTime() + workStartMinute * MS_PER_MINUTE),
      end: new Date(day.getTime() + workEndMinute * MS_PER_MINUTE),
    });
  }
  return intersectIntervals(free, windows);
}
export function workingWindows(windowStart, windowEnd, options = {}) {
  return applyWorkingHours([{ start: windowStart, end: windowEnd }], { windowStart, windowEnd, ...options });
}
export function expandWithBuffers(intervals, beforeMinutes, afterMinutes = beforeMinutes) {
  return intervals.map((interval) => {
    const normalized = normalizeInterval(interval);
    return {
      ...normalized,
      start: new Date(normalized.start.getTime() - beforeMinutes * MS_PER_MINUTE),
      end: new Date(normalized.end.getTime() + afterMinutes * MS_PER_MINUTE),
    };
  });
}
export function splitInterval(interval, at) {
  const normalized = normalizeInterval(interval);
  const cut = assertDate(at);
  if (cut <= normalized.start || cut >= normalized.end) return [normalized];
  return [
    { ...normalized, end: new Date(cut) },
    { ...normalized, start: new Date(cut) },
  ];
}
export function splitByDay(interval) {
  const normalized = normalizeInterval(interval);
  const pieces = [];
  let cursor = normalized.start;
  while (cursor < normalized.end) {
    const nextMidnight = addDays(startOfDay(cursor), 1);
    const pieceEnd = nextMidnight < normalized.end ? nextMidnight : normalized.end;
    pieces.push({ ...normalized, start: new Date(cursor), end: new Date(pieceEnd), date: cursor.toISOString().slice(0, 10) });
    cursor = pieceEnd;
  }
  return pieces;
}
export function gapsBetween(intervals) {
  const merged = mergeIntervals(intervals);
  const gaps = [];
  for (let i = 1; i < merged.length; i += 1) {
    gaps.push({ start: merged[i - 1].end, end: merged[i].start, minutes: (merged[i].start - merged[i - 1].end) / MS_PER_MINUTE });
  }
  return gaps;
}
export function concurrencyAt(intervals, instant) {
  return busyAt(intervals, instant).length;
}
export function maxConcurrency(intervals) {
  const events = [];
  for (const interval of normalizeIntervals(intervals)) {
    events.push({ time: interval.start.getTime(), delta: 1 });
    events.push({ time: interval.end.getTime(), delta: -1 });
  }
  events.sort((a, b) => a.time - b.time || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  let peakAt = null;
  for (const event of events) {
    current += event.delta;
    if (current > peak) {
      peak = current;
      peakAt = new Date(event.time);
    }
  }
  return { peak, peakAt };
}
export function concurrencyProfile(intervals, windowStart, windowEnd, stepMinutes = 30) {
  const profile = [];
  const start = assertDate(windowStart).getTime();
  const end = assertDate(windowEnd).getTime();
  for (let t = start; t < end; t += stepMinutes * MS_PER_MINUTE) {
    profile.push({ at: new Date(t), count: concurrencyAt(intervals, new Date(t)) });
  }
  return profile;
}
export function heatmapByHour(intervals, windowStart, windowEnd) {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, busyMinutes: 0 }));
  for (const piece of clipIntervals(intervals, windowStart, windowEnd).flatMap(splitByDay)) {
    let cursor = piece.start;
    while (cursor < piece.end) {
      const hourEnd = new Date(cursor);
      hourEnd.setUTCMinutes(0, 0, 0);
      hourEnd.setUTCHours(hourEnd.getUTCHours() + 1);
      const segmentEnd = hourEnd < piece.end ? hourEnd : piece.end;
      buckets[cursor.getUTCHours()].busyMinutes += (segmentEnd - cursor) / MS_PER_MINUTE;
      cursor = segmentEnd;
    }
  }
  return buckets;
}
export class FreeBusyCalendar {
  constructor(ownerId, busy = []) {
    this.ownerId = ownerId;
    this.busy = normalizeIntervals(busy);
  }
  add(interval) {
    this.busy = normalizeIntervals([...this.busy, interval]);
    return this;
  }
  remove(id) {
    this.busy = this.busy.filter((i) => i.id !== id);
    return this;
  }
  merged() {
    return mergeIntervals(this.busy);
  }
  freeBetween(start, end) {
    return invertIntervals(this.busy, start, end);
  }
  isFree(start, end) {
    return isFreeAt(this.busy, start, end);
  }
  slots(options) {
    return findFreeSlots(this.busy, options);
  }
  utilizationBetween(start, end) {
    return utilization(this.busy, start, end);
  }
  toJSON() {
    return { ownerId: this.ownerId, busy: this.merged().map((i) => ({ start: i.start.toISOString(), end: i.end.toISOString() })) };
  }
  static fromJSON(json) {
    return new FreeBusyCalendar(json.ownerId, json.busy);
  }
}
export function mergeCalendars(calendars) {
  const busy = calendars.flatMap((calendar) => calendar instanceof FreeBusyCalendar ? calendar.busy : calendar.busy ?? calendar);
  return new FreeBusyCalendar(calendars.map((c) => c.ownerId ?? "?").join("+"), busy);
}
export function summarizeFreeBusy(busy, windowStart, windowEnd) {
  const util = utilization(busy, windowStart, windowEnd);
  const longest = longestFreeGap(busy, windowStart, windowEnd);
  return {
    ...util,
    busyBlocks: mergeIntervals(clipIntervals(busy, windowStart, windowEnd)).length,
    longestFreeMinutes: longest ? (longest.end - longest.start) / MS_PER_MINUTE : 0,
    fragmentation: fragmentationScore(busy, windowStart, windowEnd),
    windowDays: (assertDate(windowEnd) - assertDate(windowStart)) / MS_PER_DAY,
  };
}
