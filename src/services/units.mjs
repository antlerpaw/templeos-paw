import { VirtualClock, parseDuration } from "./clock.mjs";
import { parseIni } from "./config.mjs";
export class UnitError extends Error {
  constructor(message, code = "EUNIT") {
    super(message);
    this.name = "UnitError";
    this.code = code;
  }
}
export const UNIT_TYPES = Object.freeze([
  "service", "target", "socket", "timer", "mount", "path", "slice", "scope",
]);
export const UNIT_STATES = Object.freeze([
  "inactive", "activating", "active", "deactivating", "failed", "reloading",
]);
export const RESTART_POLICIES = Object.freeze([
  "no", "always", "on-success", "on-failure", "on-abnormal", "on-abort", "on-watchdog",
]);
export function splitUnitName(name) {
  if (typeof name !== "string" || name.trim() === "") {
    throw new UnitError("unit name must be a non-empty string", "EINVAL");
  }
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) {
    return { base: trimmed, type: "service", name: `${trimmed}.service`, instance: null };
  }
  const suffix = trimmed.slice(dot + 1);
  if (!UNIT_TYPES.includes(suffix)) {
    throw new UnitError(`unknown unit type in "${name}"`, "EINVAL");
  }
  const stem = trimmed.slice(0, dot);
  const at = stem.indexOf("@");
  if (at >= 0) {
    return {
      base: stem.slice(0, at),
      type: suffix,
      name: trimmed,
      instance: stem.slice(at + 1) || null,
      template: `${stem.slice(0, at)}@.${suffix}`,
    };
  }
  return { base: stem, type: suffix, name: trimmed, instance: null };
}
export function normalizeUnitName(name) {
  return splitUnitName(name).name;
}
function asList(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.flatMap((item) => asList(item));
  return String(value).split(/\s+/).filter(Boolean);
}
function asUnitList(value) {
  return asList(value).map((name) => normalizeUnitName(name));
}
function asBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  const lower = String(value).toLowerCase();
  if (["true", "yes", "on", "1"].includes(lower)) return true;
  if (["false", "no", "off", "0"].includes(lower)) return false;
  throw new UnitError(`not a boolean: ${value}`, "EINVAL");
}
function asDuration(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number") return value;
  return parseDuration(String(value));
}
export function normalizeUnitDefinition(raw = {}) {
  if (!raw.name) throw new UnitError("unit definition needs a name", "EINVAL");
  const parsed = splitUnitName(raw.name);
  const restart = raw.restart ?? raw.Restart ?? "no";
  if (!RESTART_POLICIES.includes(restart)) {
    throw new UnitError(`bad restart policy: ${restart}`, "EINVAL");
  }
  const type = raw.type ?? parsed.type;
  if (!UNIT_TYPES.includes(type)) throw new UnitError(`bad unit type: ${type}`, "EINVAL");
  const definition = {
    name: parsed.name,
    base: parsed.base,
    type,
    instance: parsed.instance,
    description: raw.description ?? raw.Description ?? "",
    execStart: raw.execStart ?? raw.ExecStart ?? null,
    execStop: raw.execStop ?? raw.ExecStop ?? null,
    execReload: raw.execReload ?? raw.ExecReload ?? null,
    handler: raw.handler ?? null,
    stopHandler: raw.stopHandler ?? null,
    reloadHandler: raw.reloadHandler ?? null,
    requires: asUnitList(raw.requires ?? raw.Requires),
    wants: asUnitList(raw.wants ?? raw.Wants),
    after: asUnitList(raw.after ?? raw.After),
    before: asUnitList(raw.before ?? raw.Before),
    conflicts: asUnitList(raw.conflicts ?? raw.Conflicts),
    bindsTo: asUnitList(raw.bindsTo ?? raw.BindsTo),
    partOf: asUnitList(raw.partOf ?? raw.PartOf),
    wantedBy: asUnitList(raw.wantedBy ?? raw.WantedBy),
    requiredBy: asUnitList(raw.requiredBy ?? raw.RequiredBy),
    restart,
    restartSec: asDuration(raw.restartSec ?? raw.RestartSec, 100),
    startLimitBurst: raw.startLimitBurst ?? raw.StartLimitBurst ?? 5,
    startLimitInterval: asDuration(raw.startLimitInterval ?? raw.StartLimitInterval, 10000),
    watchdogSec: asDuration(raw.watchdogSec ?? raw.WatchdogSec, null),
    timeoutStart: asDuration(raw.timeoutStart ?? raw.TimeoutStartSec, 90000),
    timeoutStop: asDuration(raw.timeoutStop ?? raw.TimeoutStopSec, 90000),
    remainAfterExit: asBool(raw.remainAfterExit ?? raw.RemainAfterExit, false),
    environment: { ...(raw.environment ?? {}) },
    workingDirectory: raw.workingDirectory ?? raw.WorkingDirectory ?? "/",
    user: raw.user ?? raw.User ?? "root",
    listenStream: raw.listenStream ?? raw.ListenStream ?? null,
    listenDatagram: raw.listenDatagram ?? raw.ListenDatagram ?? null,
    accept: asBool(raw.accept ?? raw.Accept, false),
    service: raw.service ?? raw.Service ?? null,
    onCalendar: raw.onCalendar ?? raw.OnCalendar ?? null,
    onBootSec: asDuration(raw.onBootSec ?? raw.OnBootSec, null),
    onUnitActiveSec: asDuration(raw.onUnitActiveSec ?? raw.OnUnitActiveSec, null),
    persistent: asBool(raw.persistent ?? raw.Persistent, false),
    unit: raw.unit ? normalizeUnitName(raw.unit) : null,
    slice: raw.slice ?? raw.Slice ?? null,
    memoryMax: raw.memoryMax ?? raw.MemoryMax ?? null,
    cpuQuota: raw.cpuQuota ?? raw.CPUQuota ?? null,
    tasksMax: raw.tasksMax ?? raw.TasksMax ?? null,
  };
  if (definition.type === "service" && !definition.execStart && !definition.handler) {
    if (!raw.allowNoExec) {
      throw new UnitError(`service ${definition.name} needs execStart or handler`, "EINVAL");
    }
  }
  if (definition.type === "socket" && !definition.listenStream && !definition.listenDatagram) {
    throw new UnitError(`socket ${definition.name} needs a listen address`, "EINVAL");
  }
  if (definition.type === "timer" && !definition.onCalendar &&
      definition.onBootSec === null && definition.onUnitActiveSec === null) {
    throw new UnitError(`timer ${definition.name} needs a trigger`, "EINVAL");
  }
  if (definition.startLimitBurst <= 0) {
    throw new UnitError("startLimitBurst must be positive", "EINVAL");
  }
  return definition;
}
export function parseUnitFile(name, text) {
  const parsed = parseIni(text, { duplicate: "list" });
  const flat = {};
  for (const section of ["Unit", "Service", "Socket", "Timer", "Install", "Mount", "Slice"]) {
    if (parsed[section]) Object.assign(flat, parsed[section]);
  }
  const environment = {};
  for (const entry of asList(flat.Environment)) {
    const eq = entry.indexOf("=");
    if (eq > 0) environment[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return normalizeUnitDefinition({
    name,
    description: flat.Description,
    execStart: Array.isArray(flat.ExecStart) ? flat.ExecStart[flat.ExecStart.length - 1] : flat.ExecStart,
    execStop: flat.ExecStop,
    execReload: flat.ExecReload,
    requires: flat.Requires,
    wants: flat.Wants,
    after: flat.After,
    before: flat.Before,
    conflicts: flat.Conflicts,
    bindsTo: flat.BindsTo,
    partOf: flat.PartOf,
    wantedBy: flat.WantedBy,
    requiredBy: flat.RequiredBy,
    restart: flat.Restart,
    restartSec: flat.RestartSec,
    startLimitBurst: flat.StartLimitBurst,
    startLimitInterval: flat.StartLimitIntervalSec,
    watchdogSec: flat.WatchdogSec,
    timeoutStart: flat.TimeoutStartSec,
    timeoutStop: flat.TimeoutStopSec,
    remainAfterExit: flat.RemainAfterExit,
    environment,
    workingDirectory: flat.WorkingDirectory,
    user: flat.User,
    listenStream: flat.ListenStream,
    listenDatagram: flat.ListenDatagram,
    accept: flat.Accept,
    service: flat.Service,
    onCalendar: flat.OnCalendar,
    onBootSec: flat.OnBootSec,
    onUnitActiveSec: flat.OnUnitActiveSec,
    persistent: flat.Persistent,
    unit: flat.Unit,
    memoryMax: flat.MemoryMax,
    cpuQuota: flat.CPUQuota,
    tasksMax: flat.TasksMax,
    allowNoExec: true,
  });
}
export function shouldRestart(policy, exit) {
  if (!RESTART_POLICIES.includes(policy)) {
    throw new UnitError(`bad restart policy: ${policy}`, "EINVAL");
  }
  if (policy === "no") return false;
  if (policy === "always") return true;
  const clean = exit && exit.code === 0 && !exit.signal && !exit.watchdog && !exit.timeout;
  if (policy === "on-success") return Boolean(clean);
  if (policy === "on-failure") return !clean;
  if (policy === "on-abnormal") return Boolean(exit?.signal || exit?.timeout || exit?.watchdog);
  if (policy === "on-abort") return Boolean(exit?.signal);
  if (policy === "on-watchdog") return Boolean(exit?.watchdog);
  return false;
}
class UnitRecord {
  constructor(definition, clock) {
    this.definition = definition;
    this.clock = clock;
    this.state = "inactive";
    this.subState = "dead";
    this.pid = null;
    this.startedAt = null;
    this.stoppedAt = null;
    this.lastExit = null;
    this.restartCount = 0;
    this.startTimes = [];
    this.enabled = false;
    this.masked = false;
    this.watchdogTimer = null;
    this.lastWatchdogPing = null;
    this.statusText = "";
    this.readyAt = null;
    this.activationCount = 0;
    this.socketConnections = 0;
    this.pendingConnections = [];
    this.timerNext = null;
    this.timerLast = null;
    this.context = null;
  }
  summary() {
    return {
      name: this.definition.name,
      type: this.definition.type,
      description: this.definition.description,
      state: this.state,
      subState: this.subState,
      pid: this.pid,
      enabled: this.enabled,
      masked: this.masked,
      restartCount: this.restartCount,
      activationCount: this.activationCount,
      startedAt: this.startedAt,
      stoppedAt: this.stoppedAt,
      lastExit: this.lastExit ? { ...this.lastExit } : null,
      statusText: this.statusText,
      watchdogSec: this.definition.watchdogSec,
      lastWatchdogPing: this.lastWatchdogPing,
      socketConnections: this.socketConnections,
      timerNext: this.timerNext,
      timerLast: this.timerLast,
    };
  }
}
export class UnitManager {
  #clock;
  #units = new Map();
  #journal;
  #nextPid = 1000;
  #listeners = new Set();
  #bootTime;
  #defaultTarget = "multi-user.target";
  #transactions = [];
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new UnitError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#journal = options.journal ?? null;
    this.#bootTime = clock.now();
  }
  get bootTime() {
    return this.#bootTime;
  }
  get defaultTarget() {
    return this.#defaultTarget;
  }
  setDefaultTarget(name) {
    const normalized = normalizeUnitName(name);
    if (!normalized.endsWith(".target")) {
      throw new UnitError("default target must be a .target unit", "EINVAL");
    }
    this.#defaultTarget = normalized;
    return normalized;
  }
  onEvent(listener) {
    if (typeof listener !== "function") throw new UnitError("listener must be a function", "EINVAL");
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(type, unit, detail = {}) {
    const event = { type, unit: unit?.definition?.name ?? unit, time: this.#clock.now(), ...detail };
    for (const listener of [...this.#listeners]) listener(event);
    if (this.#journal) {
      const level = type.includes("fail") ? "err" : "info";
      this.#journal.log(level, `${event.unit}: ${type}`, { UNIT: event.unit });
    }
    return event;
  }
  define(raw) {
    const definition = raw?.definition ? raw : normalizeUnitDefinition(raw);
    if (this.#units.has(definition.name)) {
      throw new UnitError(`unit already defined: ${definition.name}`, "EEXIST");
    }
    const record = new UnitRecord(definition, this.#clock);
    this.#units.set(definition.name, record);
    this.#emit("defined", record);
    return record.summary();
  }
  defineFromFile(name, text, handler = null) {
    const definition = parseUnitFile(name, text);
    if (handler) definition.handler = handler;
    return this.define(definition);
  }
  has(name) {
    return this.#units.has(normalizeUnitName(name));
  }
  #record(name) {
    const normalized = normalizeUnitName(name);
    const record = this.#units.get(normalized);
    if (!record) throw new UnitError(`unit not found: ${normalized}`, "ENOENT");
    return record;
  }
  get(name) {
    return this.#record(name).summary();
  }
  definition(name) {
    return { ...this.#record(name).definition };
  }
  list(filter = {}) {
    let records = [...this.#units.values()];
    if (filter.type) records = records.filter((r) => r.definition.type === filter.type);
    if (filter.state) records = records.filter((r) => r.state === filter.state);
    if (filter.enabled !== undefined) records = records.filter((r) => r.enabled === filter.enabled);
    return records
      .sort((a, b) => a.definition.name.localeCompare(b.definition.name))
      .map((record) => record.summary());
  }
  enable(name) {
    const record = this.#record(name);
    if (record.masked) throw new UnitError(`unit is masked: ${record.definition.name}`, "EPERM");
    record.enabled = true;
    this.#emit("enabled", record);
    return record.summary();
  }
  disable(name) {
    const record = this.#record(name);
    record.enabled = false;
    this.#emit("disabled", record);
    return record.summary();
  }
  mask(name) {
    const record = this.#record(name);
    if (record.state === "active") {
      throw new UnitError(`cannot mask active unit: ${record.definition.name}`, "EBUSY");
    }
    record.masked = true;
    record.enabled = false;
    this.#emit("masked", record);
    return record.summary();
  }
  unmask(name) {
    const record = this.#record(name);
    record.masked = false;
    this.#emit("unmasked", record);
    return record.summary();
  }
  isActive(name) {
    return this.#record(name).state === "active";
  }
  isEnabled(name) {
    const record = this.#record(name);
    if (record.masked) return "masked";
    return record.enabled ? "enabled" : "disabled";
  }
  dependencies(name, options = {}) {
    const record = this.#record(name);
    const def = record.definition;
    const result = {
      requires: [...def.requires],
      wants: [...def.wants],
      after: [...def.after],
      before: [...def.before],
      conflicts: [...def.conflicts],
      bindsTo: [...def.bindsTo],
      partOf: [...def.partOf],
      wantedBy: [...def.wantedBy],
      requiredBy: [...def.requiredBy],
    };
    if (options.reverse) {
      result.reverse = { wantedByUnits: [], requiredByUnits: [], beforeUnits: [] };
      for (const other of this.#units.values()) {
        if (other.definition.wants.includes(def.name)) result.reverse.wantedByUnits.push(other.definition.name);
        if (other.definition.requires.includes(def.name)) result.reverse.requiredByUnits.push(other.definition.name);
        if (other.definition.after.includes(def.name)) result.reverse.beforeUnits.push(other.definition.name);
      }
    }
    return result;
  }
  #closure(rootName) {
    const wanted = new Set();
    const visit = (name, required) => {
      const record = this.#units.get(name);
      if (!record) {
        if (required) throw new UnitError(`required unit not found: ${name}`, "ENOENT");
        return;
      }
      if (wanted.has(name)) return;
      wanted.add(name);
      for (const dep of record.definition.requires) visit(dep, true);
      for (const dep of record.definition.wants) visit(dep, false);
      for (const dep of record.definition.bindsTo) visit(dep, true);
      for (const other of this.#units.values()) {
        if (other.definition.wantedBy.includes(name) && other.enabled) visit(other.definition.name, false);
        if (other.definition.requiredBy.includes(name)) visit(other.definition.name, true);
      }
    };
    visit(rootName, true);
    return wanted;
  }
  transaction(rootName) {
    const root = normalizeUnitName(rootName);
    const closure = this.#closure(root);
    const order = [];
    const marks = new Map();
    const visit = (name, stack) => {
      const mark = marks.get(name);
      if (mark === "done") return;
      if (mark === "visiting") {
        throw new UnitError(`dependency cycle: ${[...stack, name].join(" -> ")}`, "ELOOP");
      }
      marks.set(name, "visiting");
      const record = this.#units.get(name);
      const predecessors = new Set();
      for (const dep of record.definition.after) {
        if (closure.has(dep)) predecessors.add(dep);
      }
      for (const otherName of closure) {
        const other = this.#units.get(otherName);
        if (other.definition.before.includes(name)) predecessors.add(otherName);
      }
      for (const dep of [...predecessors].sort()) visit(dep, [...stack, name]);
      marks.set(name, "done");
      order.push(name);
    };
    for (const name of [...closure].sort()) visit(name, []);
    const transaction = { root, order, createdAt: this.#clock.now() };
    this.#transactions.push(transaction);
    return { root, order: [...order] };
  }
  transactions() {
    return this.#transactions.map((t) => ({ ...t, order: [...t.order] }));
  }
  start(name) {
    const root = normalizeUnitName(name);
    const { order } = this.transaction(root);
    const started = [];
    for (const unitName of order) {
      const record = this.#units.get(unitName);
      if (record.state === "active") continue;
      this.#startOne(record);
      started.push(unitName);
    }
    return { root, order, started };
  }
  #checkConflicts(record) {
    for (const conflict of record.definition.conflicts) {
      const other = this.#units.get(conflict);
      if (other && other.state === "active") this.stop(conflict);
    }
    for (const other of this.#units.values()) {
      if (other.definition.conflicts.includes(record.definition.name) && other.state === "active") {
        this.stop(other.definition.name);
      }
    }
  }
  #startOne(record) {
    const def = record.definition;
    if (record.masked) throw new UnitError(`unit is masked: ${def.name}`, "EPERM");
    this.#checkConflicts(record);
    const now = this.#clock.now();
    record.startTimes = record.startTimes.filter(
      (time) => now - time < def.startLimitInterval,
    );
    if (record.startTimes.length >= def.startLimitBurst) {
      record.state = "failed";
      record.subState = "start-limit-hit";
      this.#emit("failed", record, { reason: "start-limit-hit" });
      throw new UnitError(`start limit hit for ${def.name}`, "ERATELIMIT");
    }
    record.startTimes.push(now);
    record.state = "activating";
    record.subState = "start";
    this.#emit("activating", record);
    const context = {
      unit: def.name,
      clock: this.#clock,
      environment: { ...def.environment },
      notify: (message) => this.notify(def.name, message),
      watchdog: () => this.watchdogPing(def.name),
      log: (message, level = "info") => {
        if (this.#journal) this.#journal.log(level, message, { UNIT: def.name, PID: record.pid });
      },
    };
    record.context = context;
    try {
      let result = null;
      if (def.handler) result = def.handler(context);
      record.pid = def.type === "service" ? this.#nextPid++ : null;
      if (result && typeof result === "object" && result.pid) record.pid = result.pid;
      record.state = "active";
      record.subState = def.type === "target" ? "active" : "running";
      if (def.type === "socket") record.subState = "listening";
      if (def.type === "timer") record.subState = "waiting";
      record.startedAt = now;
      record.readyAt = now;
      record.activationCount += 1;
      record.statusText = result?.status ?? "";
      this.#armWatchdog(record);
      this.#emit("started", record, { pid: record.pid });
      if (def.type === "timer") this.#armTimer(record);
      return record.summary();
    } catch (error) {
      record.state = "failed";
      record.subState = "failed";
      record.lastExit = { code: 1, signal: null, at: now, error: String(error?.message ?? error) };
      this.#emit("failed", record, { error: record.lastExit.error });
      throw error;
    }
  }
  #armWatchdog(record) {
    if (record.watchdogTimer !== null) this.#clock.cancel(record.watchdogTimer);
    record.watchdogTimer = null;
    const timeout = record.definition.watchdogSec;
    if (!timeout || record.state !== "active") return;
    record.lastWatchdogPing = this.#clock.now();
    record.watchdogTimer = this.#clock.schedule(timeout, () => {
      if (record.state !== "active") return;
      this.#emit("watchdog-timeout", record);
      this.#handleExit(record, { code: null, signal: "SIGABRT", watchdog: true });
    }, { tag: `watchdog:${record.definition.name}` });
  }
  watchdogPing(name) {
    const record = this.#record(name);
    if (record.state !== "active") {
      throw new UnitError(`watchdog ping for inactive unit: ${name}`, "EINVAL");
    }
    record.lastWatchdogPing = this.#clock.now();
    this.#armWatchdog(record);
    return record.lastWatchdogPing;
  }
  notify(name, message) {
    const record = this.#record(name);
    const text = String(message);
    if (text === "READY=1") {
      record.readyAt = this.#clock.now();
      if (record.state === "activating") record.state = "active";
    } else if (text === "WATCHDOG=1") {
      return this.watchdogPing(name);
    } else if (text.startsWith("STATUS=")) {
      record.statusText = text.slice("STATUS=".length);
    } else if (text === "STOPPING=1") {
      record.subState = "stop";
    } else if (text.startsWith("ERRNO=")) {
      record.statusText = `errno ${text.slice("ERRNO=".length)}`;
    }
    this.#emit("notify", record, { message: text });
    return record.summary();
  }
  stop(name) {
    const record = this.#record(name);
    const stopped = [];
    for (const other of [...this.#units.values()]) {
      if (other.state === "active" &&
          (other.definition.bindsTo.includes(record.definition.name) ||
           other.definition.partOf.includes(record.definition.name))) {
        stopped.push(...this.stop(other.definition.name).stopped);
      }
    }
    if (record.state !== "active" && record.state !== "activating") {
      return { unit: record.definition.name, stopped };
    }
    record.state = "deactivating";
    record.subState = "stop";
    this.#emit("deactivating", record);
    try {
      if (record.definition.stopHandler) record.definition.stopHandler(record.context);
    } finally {
      if (record.watchdogTimer !== null) this.#clock.cancel(record.watchdogTimer);
      record.watchdogTimer = null;
      record.state = "inactive";
      record.subState = "dead";
      record.stoppedAt = this.#clock.now();
      record.pid = null;
      record.pendingConnections = [];
      this.#emit("stopped", record);
      stopped.push(record.definition.name);
    }
    return { unit: record.definition.name, stopped };
  }
  restart(name) {
    const record = this.#record(name);
    const wasActive = record.state === "active";
    if (wasActive) this.stop(name);
    record.startTimes = [];
    this.start(name);
    return record.summary();
  }
  reload(name) {
    const record = this.#record(name);
    if (record.state !== "active") {
      throw new UnitError(`cannot reload inactive unit: ${name}`, "EINVAL");
    }
    if (!record.definition.reloadHandler && !record.definition.execReload) {
      throw new UnitError(`unit does not support reload: ${name}`, "ENOTSUP");
    }
    record.state = "reloading";
    try {
      if (record.definition.reloadHandler) record.definition.reloadHandler(record.context);
      record.state = "active";
      this.#emit("reloaded", record);
    } catch (error) {
      record.state = "active";
      this.#emit("reload-failed", record, { error: String(error?.message ?? error) });
      throw error;
    }
    return record.summary();
  }
  simulateExit(name, exit = {}) {
    const record = this.#record(name);
    if (record.state !== "active") {
      throw new UnitError(`unit is not active: ${name}`, "EINVAL");
    }
    return this.#handleExit(record, {
      code: exit.code ?? 0,
      signal: exit.signal ?? null,
      watchdog: exit.watchdog ?? false,
      timeout: exit.timeout ?? false,
    });
  }
  #handleExit(record, exit) {
    const def = record.definition;
    if (record.watchdogTimer !== null) this.#clock.cancel(record.watchdogTimer);
    record.watchdogTimer = null;
    record.lastExit = { ...exit, at: this.#clock.now() };
    record.pid = null;
    record.stoppedAt = this.#clock.now();
    const clean = exit.code === 0 && !exit.signal;
    if (clean && def.remainAfterExit) {
      record.state = "active";
      record.subState = "exited";
      this.#emit("exited", record, { code: exit.code });
      return { restarted: false, state: record.state };
    }
    record.state = clean ? "inactive" : "failed";
    record.subState = clean ? "dead" : "failed";
    this.#emit(clean ? "exited" : "failed", record, { code: exit.code, signal: exit.signal });
    if (shouldRestart(def.restart, exit)) {
      const delay = def.restartSec;
      record.restartCount += 1;
      this.#emit("restart-scheduled", record, { delay });
      this.#clock.schedule(delay, () => {
        if (record.state === "active" || record.masked) return;
        try {
          this.#startOne(record);
        } catch {
          return;
        }
      }, { tag: `restart:${def.name}` });
      return { restarted: true, delay, state: record.state };
    }
    return { restarted: false, state: record.state };
  }
  resetFailed(name = null) {
    if (name !== null) {
      const record = this.#record(name);
      if (record.state === "failed") {
        record.state = "inactive";
        record.subState = "dead";
        record.startTimes = [];
      }
      return record.summary();
    }
    let count = 0;
    for (const record of this.#units.values()) {
      if (record.state === "failed") {
        record.state = "inactive";
        record.subState = "dead";
        record.startTimes = [];
        count += 1;
      }
    }
    return count;
  }
  failedUnits() {
    return this.list({ state: "failed" });
  }
  connectSocket(socketName, connection = {}) {
    const record = this.#record(socketName);
    if (record.definition.type !== "socket") {
      throw new UnitError(`not a socket unit: ${socketName}`, "EINVAL");
    }
    if (record.state !== "active") this.start(socketName);
    record.socketConnections += 1;
    const conn = {
      id: record.socketConnections,
      remote: connection.remote ?? "local",
      data: connection.data ?? null,
      at: this.#clock.now(),
    };
    const serviceName = record.definition.service
      ? normalizeUnitName(record.definition.service)
      : record.definition.name.replace(/\.socket$/, ".service");
    const service = this.#units.get(serviceName);
    let activated = false;
    if (service && service.state !== "active") {
      this.start(serviceName);
      activated = true;
    }
    if (record.definition.accept) {
      const instanceName = `${serviceName.replace(/\.service$/, "")}@${conn.id}.service`;
      if (!this.#units.has(instanceName) && service) {
        this.define({ ...service.definition, name: instanceName, handler: service.definition.handler });
      }
      if (this.#units.has(instanceName)) this.start(instanceName);
      conn.instance = instanceName;
      activated = true;
    } else {
      record.pendingConnections.push(conn);
    }
    this.#emit("socket-connection", record, { connection: conn.id, activated });
    return { socket: record.definition.name, service: serviceName, activated, connection: conn };
  }
  acceptConnections(socketName) {
    const record = this.#record(socketName);
    const pending = record.pendingConnections;
    record.pendingConnections = [];
    return pending;
  }
  #armTimer(record) {
    const def = record.definition;
    let delay = null;
    if (def.onBootSec !== null) {
      delay = Math.max(0, this.#bootTime + def.onBootSec - this.#clock.now());
    } else if (def.onUnitActiveSec !== null) {
      delay = def.onUnitActiveSec;
    }
    if (delay === null) return;
    record.timerNext = this.#clock.now() + delay;
    this.#clock.schedule(delay, () => this.#fireTimer(record), { tag: `timer:${def.name}` });
  }
  #fireTimer(record) {
    if (record.state !== "active") return;
    record.timerLast = this.#clock.now();
    record.timerNext = null;
    const targetName = record.definition.unit ??
      record.definition.name.replace(/\.timer$/, ".service");
    this.#emit("timer-elapsed", record, { target: targetName });
    if (this.#units.has(targetName)) this.start(targetName);
    if (record.definition.onUnitActiveSec !== null) this.#armTimer(record);
  }
  setTimerNext(name, atMs) {
    const record = this.#record(name);
    if (record.definition.type !== "timer") throw new UnitError(`not a timer: ${name}`, "EINVAL");
    record.timerNext = atMs;
    const delay = Math.max(0, atMs - this.#clock.now());
    this.#clock.schedule(delay, () => this.#fireTimer(record), { tag: `timer:${record.definition.name}` });
    return record.summary();
  }
  listTimers() {
    return this.list({ type: "timer" }).map((timer) => ({
      ...timer,
      nextInMs: timer.timerNext === null ? null : Math.max(0, timer.timerNext - this.#clock.now()),
      lastAgoMs: timer.timerLast === null ? null : this.#clock.now() - timer.timerLast,
    }));
  }
  listSockets() {
    return [...this.#units.values()]
      .filter((record) => record.definition.type === "socket")
      .map((record) => ({
        ...record.summary(),
        listen: record.definition.listenStream ?? record.definition.listenDatagram,
        pending: record.pendingConnections.length,
      }));
  }
  isolate(targetName) {
    const target = normalizeUnitName(targetName);
    const { order } = this.transaction(target);
    const keep = new Set(order);
    const stopped = [];
    for (const record of [...this.#units.values()]) {
      if (record.state === "active" && !keep.has(record.definition.name)) {
        stopped.push(...this.stop(record.definition.name).stopped);
      }
    }
    const started = this.start(target).started;
    return { target, order, stopped, started };
  }
  boot(targetName = null) {
    const target = targetName ?? this.#defaultTarget;
    const result = this.start(target);
    this.#emit("boot-complete", target, { started: result.started.length });
    return result;
  }
  shutdown() {
    const active = [...this.#units.values()]
      .filter((record) => record.state === "active")
      .map((record) => record.definition.name)
      .reverse();
    const stopped = [];
    for (const name of active) {
      if (this.#units.get(name).state === "active") {
        stopped.push(...this.stop(name).stopped);
      }
    }
    this.#emit("shutdown-complete", "system", { stopped: stopped.length });
    return stopped;
  }
  status(name = null) {
    if (name !== null) {
      const record = this.#record(name);
      const lines = [
        `${record.definition.name} - ${record.definition.description || record.definition.type}`,
        `   Active: ${record.state} (${record.subState})`,
        `   Enabled: ${this.isEnabled(name)}`,
      ];
      if (record.pid) lines.push(`   Main PID: ${record.pid}`);
      if (record.statusText) lines.push(`   Status: ${record.statusText}`);
      if (record.lastExit) lines.push(`   Last exit: code=${record.lastExit.code} signal=${record.lastExit.signal}`);
      return lines.join("\n");
    }
    const all = this.list();
    const active = all.filter((unit) => unit.state === "active").length;
    const failed = all.filter((unit) => unit.state === "failed").length;
    return `${active} active, ${failed} failed, ${all.length} total units`;
  }
  dependencyTree(name, depth = 0, seen = new Set()) {
    const record = this.#record(name);
    const lines = [`${"  ".repeat(depth)}${record.definition.name} (${record.state})`];
    if (seen.has(record.definition.name)) return lines;
    seen.add(record.definition.name);
    const deps = [...record.definition.requires, ...record.definition.wants];
    for (const dep of deps) {
      if (this.#units.has(dep)) lines.push(...this.dependencyTree(dep, depth + 1, seen));
      else lines.push(`${"  ".repeat(depth + 1)}${dep} (missing)`);
    }
    return lines;
  }
}
