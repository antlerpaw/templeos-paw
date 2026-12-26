import { VirtualClock, parseDuration } from "./clock.mjs";
import { CronExpression } from "./cron.mjs";
export class TimerError extends Error {
  constructor(message, code = "ETIMER") {
    super(message);
    this.name = "TimerError";
    this.code = code;
  }
}
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const CALENDAR_SHORTCUTS = {
  minutely: "*-*-* *:*:00",
  hourly: "*-*-* *:00:00",
  daily: "*-*-* 00:00:00",
  weekly: "Mon *-*-* 00:00:00",
  monthly: "*-*-01 00:00:00",
  yearly: "*-01-01 00:00:00",
  annually: "*-01-01 00:00:00",
  quarterly: "*-01,04,07,10-01 00:00:00",
  semiannually: "*-01,07-01 00:00:00",
};
function parseCalendarField(text, min, max, label) {
  if (text === "*") return null;
  const values = new Set();
  for (const part of text.split(",")) {
    const rangeMatch = /^(\d+)(?:\.\.(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!rangeMatch) throw new TimerError(`bad ${label} field: ${part}`);
    const low = Number(rangeMatch[1]);
    const high = rangeMatch[2] ? Number(rangeMatch[2]) : low;
    const step = rangeMatch[3] ? Number(rangeMatch[3]) : 1;
    if (low < min || high > max || low > high || step <= 0) {
      throw new TimerError(`${label} out of range: ${part}`);
    }
    for (let value = low; value <= high; value += step) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}
export class CalendarExpression {
  #weekdays;
  #years;
  #months;
  #days;
  #hours;
  #minutes;
  #seconds;
  #source;
  constructor(source) {
    if (typeof source !== "string" || source.trim() === "") {
      throw new TimerError("calendar expression required");
    }
    const trimmed = source.trim();
    this.#source = trimmed;
    const expanded = CALENDAR_SHORTCUTS[trimmed.toLowerCase()] ?? trimmed;
    const tokens = expanded.split(/\s+/);
    let datePart = null;
    let timePart = null;
    this.#weekdays = null;
    for (const token of tokens) {
      const weekdayMatch = /^([A-Za-z]{3})(?:\.\.([A-Za-z]{3}))?$/.exec(token);
      if (weekdayMatch && weekdayMatch[1].toLowerCase() in WEEKDAYS) {
        const start = WEEKDAYS[weekdayMatch[1].toLowerCase()];
        const end = weekdayMatch[2] ? WEEKDAYS[weekdayMatch[2].toLowerCase()] : start;
        if (end === undefined) throw new TimerError(`bad weekday: ${token}`);
        this.#weekdays = [];
        let day = start;
        for (;;) {
          this.#weekdays.push(day);
          if (day === end) break;
          day = (day + 1) % 7;
        }
      } else if (token.includes("-") && !token.includes(":")) {
        datePart = token;
      } else if (token.includes(":")) {
        timePart = token;
      } else {
        throw new TimerError(`bad calendar token: ${token}`);
      }
    }
    if (datePart) {
      const pieces = datePart.split("-");
      if (pieces.length !== 3) throw new TimerError(`bad date part: ${datePart}`);
      this.#years = parseCalendarField(pieces[0], 1970, 9999, "year");
      this.#months = parseCalendarField(pieces[1], 1, 12, "month");
      this.#days = parseCalendarField(pieces[2], 1, 31, "day");
    } else {
      this.#years = null;
      this.#months = null;
      this.#days = null;
    }
    if (timePart) {
      const pieces = timePart.split(":");
      if (pieces.length < 2 || pieces.length > 3) {
        throw new TimerError(`bad time part: ${timePart}`);
      }
      this.#hours = parseCalendarField(pieces[0], 0, 23, "hour");
      this.#minutes = parseCalendarField(pieces[1], 0, 59, "minute");
      this.#seconds = pieces[2] ? parseCalendarField(pieces[2], 0, 59, "second") : [0];
    } else {
      this.#hours = [0];
      this.#minutes = [0];
      this.#seconds = [0];
    }
  }
  get source() {
    return this.#source;
  }
  static isValid(source) {
    try {
      new CalendarExpression(source);
      return true;
    } catch {
      return false;
    }
  }
  matches(epochMs, offsetMinutes = 0) {
    const date = new Date(epochMs + offsetMinutes * 60000);
    const checks = [
      [this.#weekdays, date.getUTCDay()],
      [this.#years, date.getUTCFullYear()],
      [this.#months, date.getUTCMonth() + 1],
      [this.#days, date.getUTCDate()],
      [this.#hours, date.getUTCHours()],
      [this.#minutes, date.getUTCMinutes()],
      [this.#seconds, date.getUTCSeconds()],
    ];
    return checks.every(([allowed, value]) => allowed === null || allowed.includes(value));
  }
  next(fromMs, options = {}) {
    const offsetMinutes = options.offsetMinutes ?? 0;
    let candidate = Math.floor(fromMs / 1000) * 1000 + 1000;
    const limit = candidate + 5 * 366 * 86400000;
    while (candidate <= limit) {
      if (this.matches(candidate, offsetMinutes)) return candidate;
      const date = new Date(candidate + offsetMinutes * 60000);
      if (this.#months && !this.#months.includes(date.getUTCMonth() + 1)) {
        const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
        candidate = nextMonth - offsetMinutes * 60000;
        continue;
      }
      const dayOk =
        (!this.#days || this.#days.includes(date.getUTCDate())) &&
        (!this.#weekdays || this.#weekdays.includes(date.getUTCDay()));
      if (!dayOk) {
        const nextDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
        candidate = nextDay - offsetMinutes * 60000;
        continue;
      }
      if (this.#hours && !this.#hours.includes(date.getUTCHours())) {
        candidate += 3600000 - (candidate % 3600000);
        continue;
      }
      if (this.#minutes && !this.#minutes.includes(date.getUTCMinutes())) {
        candidate += 60000 - (candidate % 60000);
        continue;
      }
      candidate += 1000;
    }
    throw new TimerError(`no occurrence within 5 years for "${this.#source}"`);
  }
  nextRuns(fromMs, count, options = {}) {
    const runs = [];
    let cursor = fromMs;
    for (let i = 0; i < count; i += 1) {
      cursor = this.next(cursor, options);
      runs.push(cursor);
    }
    return runs;
  }
  describe() {
    const fmt = (values, label) => (values === null ? `every ${label}` : `${label} ${values.join(",")}`);
    return [
      fmt(this.#weekdays, "weekday"),
      fmt(this.#months, "month"),
      fmt(this.#days, "day"),
      fmt(this.#hours, "hour"),
      fmt(this.#minutes, "minute"),
    ].join("; ");
  }
}
export class TimerService {
  #clock;
  #timers = new Map();
  #bootTime;
  #journal;
  #listeners = new Set();
  #lastRunStore = new Map();
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new TimerError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#bootTime = options.bootTime ?? clock.now();
    this.#journal = options.journal ?? null;
  }
  get bootTime() {
    return this.#bootTime;
  }
  onEvent(listener) {
    if (typeof listener !== "function") throw new TimerError("listener must be a function", "EINVAL");
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(type, timer, detail = {}) {
    const event = { type, name: timer.name, time: this.#clock.now(), ...detail };
    for (const listener of [...this.#listeners]) listener(event);
    if (this.#journal) {
      this.#journal.info(`timer ${timer.name}: ${type}`, { UNIT: `${timer.name}.timer` });
    }
  }
  define(name, spec = {}) {
    if (typeof name !== "string" || name === "") throw new TimerError("timer name required", "EINVAL");
    if (this.#timers.has(name)) throw new TimerError(`timer exists: ${name}`, "EEXIST");
    if (typeof spec.handler !== "function" && !spec.unit) {
      throw new TimerError(`timer ${name} needs handler or unit`, "EINVAL");
    }
    const timer = {
      name,
      handler: spec.handler ?? null,
      unit: spec.unit ?? null,
      onCalendar: spec.onCalendar ? new CalendarExpression(spec.onCalendar) : null,
      cron: spec.cron ? new CronExpression(spec.cron) : null,
      onBootMs: spec.onBootSec === undefined ? null : parseDuration(spec.onBootSec),
      onActiveMs: spec.onActiveSec === undefined ? null : parseDuration(spec.onActiveSec),
      onUnitActiveMs: spec.onUnitActiveSec === undefined ? null : parseDuration(spec.onUnitActiveSec),
      onUnitInactiveMs: spec.onUnitInactiveSec === undefined ? null : parseDuration(spec.onUnitInactiveSec),
      accuracyMs: spec.accuracySec === undefined ? 60000 : parseDuration(spec.accuracySec),
      randomizedDelayMs: spec.randomizedDelaySec === undefined ? 0 : parseDuration(spec.randomizedDelaySec),
      persistent: spec.persistent ?? false,
      wakeSystem: spec.wakeSystem ?? false,
      remainAfterElapse: spec.remainAfterElapse ?? true,
      state: "inactive",
      nextRun: null,
      lastRun: this.#lastRunStore.get(name) ?? null,
      runs: 0,
      failures: 0,
      clockTimerId: null,
      random: spec.random ?? null,
      offsetMinutes: spec.offsetMinutes ?? 0,
    };
    if (!timer.onCalendar && !timer.cron && timer.onBootMs === null &&
        timer.onActiveMs === null && timer.onUnitActiveMs === null &&
        timer.onUnitInactiveMs === null) {
      throw new TimerError(`timer ${name} has no trigger`, "EINVAL");
    }
    this.#timers.set(name, timer);
    return this.#summary(timer);
  }
  #timer(name) {
    const timer = this.#timers.get(name);
    if (!timer) throw new TimerError(`no such timer: ${name}`, "ENOENT");
    return timer;
  }
  #summary(timer) {
    return {
      name: timer.name,
      unit: timer.unit,
      state: timer.state,
      nextRun: timer.nextRun,
      nextInMs: timer.nextRun === null ? null : Math.max(0, timer.nextRun - this.#clock.now()),
      lastRun: timer.lastRun,
      lastAgoMs: timer.lastRun === null ? null : this.#clock.now() - timer.lastRun,
      runs: timer.runs,
      failures: timer.failures,
      persistent: timer.persistent,
      onCalendar: timer.onCalendar?.source ?? null,
      cron: timer.cron?.source ?? null,
    };
  }
  get(name) {
    return this.#summary(this.#timer(name));
  }
  list() {
    return [...this.#timers.values()]
      .sort((a, b) => (a.nextRun ?? Infinity) - (b.nextRun ?? Infinity))
      .map((timer) => this.#summary(timer));
  }
  #computeNext(timer, fromMs) {
    const candidates = [];
    if (timer.onCalendar) {
      candidates.push(timer.onCalendar.next(fromMs, { offsetMinutes: timer.offsetMinutes }));
    }
    if (timer.cron) {
      candidates.push(timer.cron.next(fromMs, { offsetMinutes: timer.offsetMinutes }));
    }
    if (timer.onBootMs !== null) {
      const at = this.#bootTime + timer.onBootMs;
      if (at > fromMs) candidates.push(at);
      else if (timer.runs === 0 && timer.persistent && timer.lastRun === null) {
        candidates.push(fromMs + 1);
      }
    }
    if (timer.onActiveMs !== null && timer.runs === 0) {
      candidates.push(fromMs + timer.onActiveMs);
    }
    if (timer.onUnitActiveMs !== null && timer.lastRun !== null) {
      const at = timer.lastRun + timer.onUnitActiveMs;
      if (at > fromMs) candidates.push(at);
    }
    if (candidates.length === 0) return null;
    let next = Math.min(...candidates);
    if (timer.randomizedDelayMs > 0 && timer.random) {
      next += Math.floor(timer.random() * timer.randomizedDelayMs);
    }
    return next;
  }
  start(name) {
    const timer = this.#timer(name);
    if (timer.state === "active") return this.#summary(timer);
    timer.state = "active";
    this.#schedule(timer);
    this.#emit("started", timer, { nextRun: timer.nextRun });
    return this.#summary(timer);
  }
  startAll() {
    return [...this.#timers.keys()].map((name) => this.start(name));
  }
  stop(name) {
    const timer = this.#timer(name);
    if (timer.clockTimerId !== null) this.#clock.cancel(timer.clockTimerId);
    timer.clockTimerId = null;
    timer.state = "inactive";
    timer.nextRun = null;
    this.#emit("stopped", timer);
    return this.#summary(timer);
  }
  #schedule(timer) {
    if (timer.clockTimerId !== null) this.#clock.cancel(timer.clockTimerId);
    timer.nextRun = this.#computeNext(timer, this.#clock.now());
    if (timer.nextRun === null) {
      if (!timer.remainAfterElapse) timer.state = "inactive";
      return;
    }
    const delay = Math.max(0, timer.nextRun - this.#clock.now());
    timer.clockTimerId = this.#clock.schedule(delay, () => this.#fire(timer), {
      tag: `timer:${timer.name}`,
    });
  }
  #fire(timer) {
    timer.clockTimerId = null;
    if (timer.state !== "active") return;
    const scheduledFor = timer.nextRun;
    timer.lastRun = this.#clock.now();
    this.#lastRunStore.set(timer.name, timer.lastRun);
    timer.runs += 1;
    timer.nextRun = null;
    this.#emit("elapsed", timer, { scheduledFor });
    try {
      if (timer.handler) {
        timer.handler({ name: timer.name, scheduledFor, now: this.#clock.now(), unit: timer.unit });
      }
    } catch (error) {
      timer.failures += 1;
      this.#emit("failed", timer, { error: String(error?.message ?? error) });
    }
    const recurring = timer.onCalendar || timer.cron || timer.onUnitActiveMs !== null;
    if (recurring && timer.state === "active") this.#schedule(timer);
    else if (!timer.remainAfterElapse) timer.state = "inactive";
  }
  triggerNow(name) {
    const timer = this.#timer(name);
    const wasInactive = timer.state !== "active";
    if (wasInactive) timer.state = "active";
    if (timer.clockTimerId !== null) this.#clock.cancel(timer.clockTimerId);
    timer.nextRun = this.#clock.now();
    this.#fire(timer);
    return this.#summary(timer);
  }
  notifyUnitActive(name) {
    const timer = this.#timer(name);
    if (timer.onUnitActiveMs === null) return this.#summary(timer);
    timer.lastRun = this.#clock.now();
    if (timer.state === "active") this.#schedule(timer);
    return this.#summary(timer);
  }
  notifyUnitInactive(name) {
    const timer = this.#timer(name);
    if (timer.onUnitInactiveMs === null || timer.state !== "active") {
      return this.#summary(timer);
    }
    if (timer.clockTimerId !== null) this.#clock.cancel(timer.clockTimerId);
    timer.nextRun = this.#clock.now() + timer.onUnitInactiveMs;
    timer.clockTimerId = this.#clock.schedule(timer.onUnitInactiveMs, () => this.#fire(timer), {
      tag: `timer:${timer.name}`,
    });
    return this.#summary(timer);
  }
  remove(name) {
    const timer = this.#timer(name);
    this.stop(name);
    return this.#timers.delete(timer.name);
  }
  nextRuns(name, count) {
    const timer = this.#timer(name);
    if (timer.onCalendar) {
      return timer.onCalendar.nextRuns(this.#clock.now(), count, { offsetMinutes: timer.offsetMinutes });
    }
    if (timer.cron) {
      return timer.cron.nextRuns(this.#clock.now(), count, { offsetMinutes: timer.offsetMinutes });
    }
    return timer.nextRun === null ? [] : [timer.nextRun];
  }
  stats() {
    const timers = [...this.#timers.values()];
    return {
      timers: timers.length,
      active: timers.filter((t) => t.state === "active").length,
      totalRuns: timers.reduce((sum, t) => sum + t.runs, 0),
      totalFailures: timers.reduce((sum, t) => sum + t.failures, 0),
      nextDue: timers
        .filter((t) => t.nextRun !== null)
        .sort((a, b) => a.nextRun - b.nextRun)[0]?.name ?? null,
    };
  }
}
export function analyzeCalendar(source, fromMs, count = 5) {
  const expression = new CalendarExpression(source);
  const runs = expression.nextRuns(fromMs, count);
  return {
    source,
    description: expression.describe(),
    runs,
    isoRuns: runs.map((run) => new Date(run).toISOString()),
  };
}
