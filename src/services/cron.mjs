import { VirtualClock } from "./clock.mjs";
export class CronError extends Error {
  constructor(message, code = "ECRON") {
    super(message);
    this.name = "CronError";
    this.code = code;
  }
}
const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const DOW_NAMES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
export const CRON_DESCRIPTORS = Object.freeze({
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
  "@minutely": "* * * * *",
});
const FIELD_SPECS = [
  { name: "minute", min: 0, max: 59, names: null },
  { name: "hour", min: 0, max: 23, names: null },
  { name: "dayOfMonth", min: 1, max: 31, names: null },
  { name: "month", min: 1, max: 12, names: MONTH_NAMES },
  { name: "dayOfWeek", min: 0, max: 7, names: DOW_NAMES },
];
function parseAtom(text, spec, fieldText) {
  const lower = text.toLowerCase();
  if (spec.names && lower in spec.names) return spec.names[lower];
  if (!/^\d+$/.test(text)) {
    throw new CronError(`bad ${spec.name} value "${text}" in "${fieldText}"`);
  }
  const value = Number(text);
  if (value < spec.min || value > spec.max) {
    throw new CronError(`${spec.name} value ${value} out of range ${spec.min}-${spec.max}`);
  }
  return value;
}
function parseField(fieldText, spec) {
  const values = new Set();
  const restricted = fieldText !== "*";
  for (const part of fieldText.split(",")) {
    if (part === "") throw new CronError(`empty list item in ${spec.name}: "${fieldText}"`);
    const slash = part.split("/");
    if (slash.length > 2) throw new CronError(`bad step syntax: "${part}"`);
    const rangeText = slash[0];
    let step = 1;
    if (slash.length === 2) {
      if (!/^\d+$/.test(slash[1]) || Number(slash[1]) <= 0) {
        throw new CronError(`bad step in "${part}"`);
      }
      step = Number(slash[1]);
    }
    let low;
    let high;
    if (rangeText === "*") {
      low = spec.min;
      high = spec.name === "dayOfWeek" ? 6 : spec.max;
    } else if (rangeText.includes("-")) {
      const bounds = rangeText.split("-");
      if (bounds.length !== 2) throw new CronError(`bad range: "${rangeText}"`);
      low = parseAtom(bounds[0], spec, fieldText);
      high = parseAtom(bounds[1], spec, fieldText);
      if (spec.name === "dayOfWeek") {
        if (low === 7) low = 0;
        if (high === 7) high = 0;
      }
      if (low > high) {
        throw new CronError(`range start exceeds end in "${rangeText}"`);
      }
    } else {
      low = parseAtom(rangeText, spec, fieldText);
      high = slash.length === 2 ? (spec.name === "dayOfWeek" ? 6 : spec.max) : low;
    }
    for (let value = low; value <= high; value += step) {
      values.add(spec.name === "dayOfWeek" && value === 7 ? 0 : value);
    }
  }
  if (values.size === 0) throw new CronError(`empty ${spec.name} field`);
  return { values: [...values].sort((a, b) => a - b), restricted, text: fieldText };
}
export class CronExpression {
  #fields;
  #source;
  constructor(source) {
    if (typeof source !== "string" || source.trim() === "") {
      throw new CronError("cron expression must be a non-empty string");
    }
    const trimmed = source.trim();
    this.#source = trimmed;
    let expanded = trimmed;
    if (trimmed.startsWith("@")) {
      if (trimmed === "@reboot") throw new CronError("@reboot has no schedule");
      expanded = CRON_DESCRIPTORS[trimmed.toLowerCase()];
      if (!expanded) throw new CronError(`unknown descriptor: ${trimmed}`);
    }
    const parts = expanded.split(/\s+/);
    let offset = 0;
    this.hasSeconds = false;
    if (parts.length === 6) {
      this.hasSeconds = true;
      offset = 1;
      this.second = parseField(parts[0], { name: "second", min: 0, max: 59, names: null });
    } else if (parts.length !== 5) {
      throw new CronError(`expected 5 or 6 fields, got ${parts.length}: "${source}"`);
    }
    if (!this.hasSeconds) {
      this.second = { values: [0], restricted: true, text: "0" };
    }
    this.#fields = {};
    for (let i = 0; i < FIELD_SPECS.length; i += 1) {
      const spec = FIELD_SPECS[i];
      this.#fields[spec.name] = parseField(parts[offset + i], spec);
    }
    this.minute = this.#fields.minute;
    this.hour = this.#fields.hour;
    this.dayOfMonth = this.#fields.dayOfMonth;
    this.month = this.#fields.month;
    this.dayOfWeek = this.#fields.dayOfWeek;
  }
  get source() {
    return this.#source;
  }
  static parse(source) {
    return new CronExpression(source);
  }
  static isValid(source) {
    try {
      new CronExpression(source);
      return true;
    } catch {
      return false;
    }
  }
  #partsInZone(epochMs, offsetMinutes) {
    const shifted = new Date(epochMs + offsetMinutes * 60000);
    return {
      second: shifted.getUTCSeconds(),
      minute: shifted.getUTCMinutes(),
      hour: shifted.getUTCHours(),
      dayOfMonth: shifted.getUTCDate(),
      month: shifted.getUTCMonth() + 1,
      dayOfWeek: shifted.getUTCDay(),
    };
  }
  matches(epochMs, offsetMinutes = 0) {
    const parts = this.#partsInZone(epochMs, offsetMinutes);
    if (!this.second.values.includes(parts.second)) return false;
    if (!this.minute.values.includes(parts.minute)) return false;
    if (!this.hour.values.includes(parts.hour)) return false;
    if (!this.month.values.includes(parts.month)) return false;
    const domMatch = this.dayOfMonth.values.includes(parts.dayOfMonth);
    const dowMatch = this.dayOfWeek.values.includes(parts.dayOfWeek);
    if (this.dayOfMonth.restricted && this.dayOfWeek.restricted) {
      return domMatch || dowMatch;
    }
    if (this.dayOfMonth.restricted) return domMatch;
    if (this.dayOfWeek.restricted) return dowMatch;
    return true;
  }
  next(fromMs, options = {}) {
    const offsetMinutes = options.offsetMinutes ?? 0;
    const inclusive = options.inclusive ?? false;
    const stepMs = this.hasSeconds ? 1000 : 60000;
    let candidate = Math.floor(fromMs / stepMs) * stepMs;
    if (!inclusive || candidate < fromMs) candidate += stepMs;
    if (inclusive && candidate < fromMs) candidate += stepMs;
    const limit = candidate + 5 * 366 * 86400000;
    while (candidate <= limit) {
      const parts = this.#partsInZone(candidate, offsetMinutes);
      if (!this.month.values.includes(parts.month)) {
        candidate = this.#jumpToNextMonth(candidate, offsetMinutes);
        continue;
      }
      const domMatch = this.dayOfMonth.values.includes(parts.dayOfMonth);
      const dowMatch = this.dayOfWeek.values.includes(parts.dayOfWeek);
      let dayOk = true;
      if (this.dayOfMonth.restricted && this.dayOfWeek.restricted) dayOk = domMatch || dowMatch;
      else if (this.dayOfMonth.restricted) dayOk = domMatch;
      else if (this.dayOfWeek.restricted) dayOk = dowMatch;
      if (!dayOk) {
        candidate = this.#jumpToNextDay(candidate, offsetMinutes);
        continue;
      }
      if (!this.hour.values.includes(parts.hour)) {
        candidate = this.#jumpToNextHour(candidate, offsetMinutes);
        continue;
      }
      if (!this.minute.values.includes(parts.minute)) {
        candidate += 60000 - (candidate % 60000);
        if (this.hasSeconds) candidate -= 60000 - 1000;
        continue;
      }
      if (this.hasSeconds && !this.second.values.includes(parts.second)) {
        candidate += 1000;
        continue;
      }
      return candidate;
    }
    throw new CronError(`no occurrence within 5 years for "${this.#source}"`);
  }
  #jumpToNextMonth(epochMs, offsetMinutes) {
    const shifted = new Date(epochMs + offsetMinutes * 60000);
    const next = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1);
    return next - offsetMinutes * 60000;
  }
  #jumpToNextDay(epochMs, offsetMinutes) {
    const shifted = new Date(epochMs + offsetMinutes * 60000);
    const next = Date.UTC(
      shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + 1,
    );
    return next - offsetMinutes * 60000;
  }
  #jumpToNextHour(epochMs, offsetMinutes) {
    const shiftedMs = epochMs + offsetMinutes * 60000;
    const nextHour = Math.floor(shiftedMs / 3600000) * 3600000 + 3600000;
    return nextHour - offsetMinutes * 60000;
  }
  previous(fromMs, options = {}) {
    const offsetMinutes = options.offsetMinutes ?? 0;
    const stepMs = this.hasSeconds ? 1000 : 60000;
    let candidate = Math.floor(fromMs / stepMs) * stepMs;
    if (!(options.inclusive ?? false)) candidate -= stepMs;
    const limit = candidate - 5 * 366 * 86400000;
    while (candidate >= limit) {
      if (this.matches(candidate, offsetMinutes)) return candidate;
      const shifted = new Date(candidate + offsetMinutes * 60000);
      const parts = this.#partsInZone(candidate, offsetMinutes);
      const startOf = (year, month, day, hour = 0, minute = 0, second = 0) =>
        Date.UTC(year, month, day, hour, minute, second) - offsetMinutes * 60000;
      if (!this.month.values.includes(parts.month)) {
        candidate = startOf(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - stepMs;
        continue;
      }
      const domMatch = this.dayOfMonth.values.includes(parts.dayOfMonth);
      const dowMatch = this.dayOfWeek.values.includes(parts.dayOfWeek);
      let dayOk = true;
      if (this.dayOfMonth.restricted && this.dayOfWeek.restricted) dayOk = domMatch || dowMatch;
      else if (this.dayOfMonth.restricted) dayOk = domMatch;
      else if (this.dayOfWeek.restricted) dayOk = dowMatch;
      if (!dayOk) {
        candidate = startOf(
          shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(),
        ) - stepMs;
        continue;
      }
      if (!this.hour.values.includes(parts.hour)) {
        candidate = startOf(
          shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(),
          shifted.getUTCHours(),
        ) - stepMs;
        continue;
      }
      if (!this.minute.values.includes(parts.minute)) {
        candidate = startOf(
          shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(),
          shifted.getUTCHours(), shifted.getUTCMinutes(),
        ) - stepMs;
        continue;
      }
      candidate -= stepMs;
    }
    throw new CronError(`no previous occurrence within 5 years for "${this.#source}"`);
  }
  nextRuns(fromMs, count, options = {}) {
    if (!Number.isInteger(count) || count <= 0) {
      throw new CronError("count must be a positive integer");
    }
    const runs = [];
    let cursor = fromMs;
    for (let i = 0; i < count; i += 1) {
      cursor = this.next(cursor, options);
      runs.push(cursor);
    }
    return runs;
  }
  runsBetween(startMs, endMs, options = {}) {
    if (endMs < startMs) throw new CronError("endMs must not precede startMs");
    const runs = [];
    let cursor = this.next(startMs, { ...options, inclusive: true });
    while (cursor <= endMs) {
      runs.push(cursor);
      if (runs.length > 100000) throw new CronError("too many runs in range");
      cursor = this.next(cursor, options);
    }
    return runs;
  }
  describe() {
    const fmt = (field, label) => {
      if (!field.restricted) return `every ${label}`;
      return `${label} ${field.values.join(",")}`;
    };
    const pieces = [
      fmt(this.minute, "minute"),
      fmt(this.hour, "hour"),
      fmt(this.dayOfMonth, "day-of-month"),
      fmt(this.month, "month"),
      fmt(this.dayOfWeek, "day-of-week"),
    ];
    return pieces.join("; ");
  }
  toJSON() {
    return {
      source: this.#source,
      hasSeconds: this.hasSeconds,
      minute: this.minute.values,
      hour: this.hour.values,
      dayOfMonth: this.dayOfMonth.values,
      month: this.month.values,
      dayOfWeek: this.dayOfWeek.values,
    };
  }
}
export function parseCronLine(line) {
  if (typeof line !== "string") throw new CronError("cron line must be a string");
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return null;
  const envMatch = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(trimmed);
  if (envMatch && !trimmed.startsWith("@")) {
    return { type: "env", name: envMatch[1], value: envMatch[2].trim() };
  }
  if (trimmed.startsWith("@reboot")) {
    const command = trimmed.slice("@reboot".length).trim();
    if (!command) throw new CronError("@reboot line needs a command");
    return { type: "reboot", expression: null, command };
  }
  if (trimmed.startsWith("@")) {
    const splitAt = trimmed.indexOf(" ");
    if (splitAt < 0) throw new CronError("descriptor line needs a command");
    const descriptor = trimmed.slice(0, splitAt);
    const command = trimmed.slice(splitAt + 1).trim();
    return { type: "job", expression: new CronExpression(descriptor), command };
  }
  const tokens = trimmed.split(/\s+/);
  if (tokens.length < 6) throw new CronError(`cron line needs 5 fields and a command: "${line}"`);
  const expression = new CronExpression(tokens.slice(0, 5).join(" "));
  const command = tokens.slice(5).join(" ");
  return { type: "job", expression, command };
}
export function parseCrontab(text) {
  const env = {};
  const jobs = [];
  const errors = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    try {
      const parsed = parseCronLine(lines[i]);
      if (!parsed) continue;
      if (parsed.type === "env") env[parsed.name] = parsed.value;
      else jobs.push({ ...parsed, line: i + 1 });
    } catch (error) {
      errors.push({ line: i + 1, message: error.message, text: lines[i] });
    }
  }
  return { env, jobs, errors };
}
export class CronScheduler {
  #clock;
  #jobs = new Map();
  #nextId = 1;
  #offsetMinutes;
  #running = false;
  #timerId = null;
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new CronError("needs a VirtualClock");
    this.#clock = clock;
    this.#offsetMinutes = options.offsetMinutes ?? 0;
  }
  add(expression, handler, options = {}) {
    if (typeof handler !== "function") throw new CronError("handler must be a function");
    const expr = expression instanceof CronExpression ? expression : new CronExpression(expression);
    const id = this.#nextId++;
    const job = {
      id,
      name: options.name ?? `cron-${id}`,
      expression: expr,
      handler,
      enabled: options.enabled ?? true,
      offsetMinutes: options.offsetMinutes ?? this.#offsetMinutes,
      runs: 0,
      failures: 0,
      lastRun: null,
      lastError: null,
      nextRun: null,
    };
    job.nextRun = expr.next(this.#clock.now(), { offsetMinutes: job.offsetMinutes });
    this.#jobs.set(id, job);
    this.#reschedule();
    return id;
  }
  remove(id) {
    const removed = this.#jobs.delete(id);
    if (removed) this.#reschedule();
    return removed;
  }
  setEnabled(id, enabled) {
    const job = this.#jobs.get(id);
    if (!job) throw new CronError(`no such cron job: ${id}`);
    job.enabled = Boolean(enabled);
    if (job.enabled) {
      job.nextRun = job.expression.next(this.#clock.now(), { offsetMinutes: job.offsetMinutes });
    }
    this.#reschedule();
    return job.enabled;
  }
  get(id) {
    const job = this.#jobs.get(id);
    return job ? this.#summary(job) : null;
  }
  list() {
    return [...this.#jobs.values()].map((job) => this.#summary(job));
  }
  #summary(job) {
    return {
      id: job.id,
      name: job.name,
      expression: job.expression.source,
      enabled: job.enabled,
      runs: job.runs,
      failures: job.failures,
      lastRun: job.lastRun,
      lastError: job.lastError,
      nextRun: job.enabled ? job.nextRun : null,
    };
  }
  start() {
    if (this.#running) return false;
    this.#running = true;
    for (const job of this.#jobs.values()) {
      if (job.enabled && (job.nextRun === null || job.nextRun <= this.#clock.now())) {
        job.nextRun = job.expression.next(this.#clock.now(), { offsetMinutes: job.offsetMinutes });
      }
    }
    this.#reschedule();
    return true;
  }
  stop() {
    if (!this.#running) return false;
    this.#running = false;
    if (this.#timerId !== null) this.#clock.cancel(this.#timerId);
    this.#timerId = null;
    return true;
  }
  get running() {
    return this.#running;
  }
  #reschedule() {
    if (!this.#running) return;
    if (this.#timerId !== null) this.#clock.cancel(this.#timerId);
    this.#timerId = null;
    let earliest = null;
    for (const job of this.#jobs.values()) {
      if (!job.enabled || job.nextRun === null) continue;
      if (earliest === null || job.nextRun < earliest) earliest = job.nextRun;
    }
    if (earliest === null) return;
    const delay = Math.max(0, earliest - this.#clock.now());
    this.#timerId = this.#clock.schedule(delay, () => this.#fire(), { tag: "cron" });
  }
  #fire() {
    this.#timerId = null;
    const now = this.#clock.now();
    for (const job of [...this.#jobs.values()]) {
      if (!job.enabled || job.nextRun === null || job.nextRun > now) continue;
      const scheduledFor = job.nextRun;
      job.nextRun = job.expression.next(now, { offsetMinutes: job.offsetMinutes });
      job.runs += 1;
      job.lastRun = now;
      try {
        job.handler({ id: job.id, name: job.name, scheduledFor, now });
        job.lastError = null;
      } catch (error) {
        job.failures += 1;
        job.lastError = String(error?.message ?? error);
      }
    }
    this.#reschedule();
  }
  runDue() {
    const before = [...this.#jobs.values()].reduce((sum, job) => sum + job.runs, 0);
    this.#fire();
    const after = [...this.#jobs.values()].reduce((sum, job) => sum + job.runs, 0);
    return after - before;
  }
  loadCrontab(text, handlerFactory) {
    const parsed = parseCrontab(text);
    const ids = [];
    for (const job of parsed.jobs) {
      if (job.type !== "job") continue;
      const handler = handlerFactory(job.command, job);
      ids.push(this.add(job.expression, handler, { name: job.command.slice(0, 40) }));
    }
    return { ids, env: parsed.env, errors: parsed.errors };
  }
}
export function timezoneOffsetMinutes(timeZone, epochMs = 0) {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const parts = {};
    for (const part of formatter.formatToParts(new Date(epochMs))) {
      parts[part.type] = part.value;
    }
    const asUtc = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour) % 24, Number(parts.minute), Number(parts.second),
    );
    return Math.round((asUtc - epochMs) / 60000);
  } catch {
    throw new CronError(`unknown time zone: ${timeZone}`);
  }
}
export function nextInZone(expression, fromMs, timeZone) {
  const expr = expression instanceof CronExpression ? expression : new CronExpression(expression);
  let offset = timezoneOffsetMinutes(timeZone, fromMs);
  let candidate = expr.next(fromMs, { offsetMinutes: offset });
  const refined = timezoneOffsetMinutes(timeZone, candidate);
  if (refined !== offset) {
    offset = refined;
    candidate = expr.next(fromMs, { offsetMinutes: offset });
  }
  return candidate;
}
