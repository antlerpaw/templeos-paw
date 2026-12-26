import { VirtualClock } from "./clock.mjs";
export class SupervisorError extends Error {
  constructor(message, code = "ESUPERVISOR") {
    super(message);
    this.name = "SupervisorError";
    this.code = code;
  }
}
export const PROCESS_STATES = Object.freeze([
  "stopped", "starting", "running", "stopping", "backoff", "exited", "fatal",
]);
export function backoffDelay(attempt, options = {}) {
  const base = options.baseMs ?? 100;
  const factor = options.factor ?? 2;
  const max = options.maxMs ?? 30000;
  const jitterRatio = options.jitterRatio ?? 0;
  const random = options.random ?? null;
  if (!Number.isInteger(attempt) || attempt < 0) {
    throw new SupervisorError("attempt must be a non-negative integer", "EINVAL");
  }
  let delay = Math.min(max, base * factor ** attempt);
  if (jitterRatio > 0 && random) {
    const jitter = delay * jitterRatio * (random() * 2 - 1);
    delay = Math.max(0, delay + jitter);
  }
  return Math.round(delay);
}
export class ProcessSupervisor {
  #clock;
  #processes = new Map();
  #nextPid = 2000;
  #journal;
  #listeners = new Set();
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new SupervisorError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#journal = options.journal ?? null;
  }
  onEvent(listener) {
    if (typeof listener !== "function") throw new SupervisorError("listener must be a function", "EINVAL");
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(type, proc, detail = {}) {
    const event = { type, name: proc.name, pid: proc.pid, time: this.#clock.now(), ...detail };
    for (const listener of [...this.#listeners]) listener(event);
    if (this.#journal) {
      this.#journal.log(type === "fatal" ? "err" : "info", `${proc.name}: ${type}`, {
        UNIT: `${proc.name}.service`, PID: proc.pid,
      });
    }
  }
  register(name, spec = {}) {
    if (typeof name !== "string" || name === "") {
      throw new SupervisorError("process name required", "EINVAL");
    }
    if (this.#processes.has(name)) {
      throw new SupervisorError(`process already registered: ${name}`, "EEXIST");
    }
    if (typeof spec.run !== "function" && !spec.command) {
      throw new SupervisorError(`process ${name} needs run() or command`, "EINVAL");
    }
    const proc = {
      name,
      command: spec.command ?? null,
      run: spec.run ?? null,
      stopHook: spec.stop ?? null,
      state: "stopped",
      pid: null,
      startedAt: null,
      stoppedAt: null,
      exitCode: null,
      signal: null,
      restarts: 0,
      consecutiveFailures: 0,
      totalRuntimeMs: 0,
      autorestart: spec.autorestart ?? true,
      maxRestarts: spec.maxRestarts ?? 5,
      restartWindowMs: spec.restartWindowMs ?? 60000,
      restartTimes: [],
      backoff: {
        baseMs: spec.backoffBaseMs ?? 100,
        factor: spec.backoffFactor ?? 2,
        maxMs: spec.backoffMaxMs ?? 30000,
      },
      startGraceMs: spec.startGraceMs ?? 0,
      stopGraceMs: spec.stopGraceMs ?? 5000,
      environment: { ...(spec.environment ?? {}) },
      memoryLimitBytes: spec.memoryLimitBytes ?? null,
      memoryBytes: 0,
      cpuPercent: 0,
      healthCheck: spec.healthCheck ?? null,
      healthIntervalMs: spec.healthIntervalMs ?? 10000,
      healthFailures: 0,
      healthFailureThreshold: spec.healthFailureThreshold ?? 3,
      lastHealthAt: null,
      lastHealthOk: null,
      stdout: [],
      stderr: [],
      maxOutputLines: spec.maxOutputLines ?? 200,
      timers: new Set(),
      generation: 0,
      expectedExitCodes: spec.expectedExitCodes ?? [0],
    };
    this.#processes.set(name, proc);
    return this.#summary(proc);
  }
  #proc(name) {
    const proc = this.#processes.get(name);
    if (!proc) throw new SupervisorError(`no such process: ${name}`, "ENOENT");
    return proc;
  }
  #summary(proc) {
    return {
      name: proc.name,
      command: proc.command,
      state: proc.state,
      pid: proc.pid,
      startedAt: proc.startedAt,
      stoppedAt: proc.stoppedAt,
      uptimeMs: proc.state === "running" && proc.startedAt !== null
        ? this.#clock.now() - proc.startedAt
        : 0,
      totalRuntimeMs: proc.totalRuntimeMs,
      exitCode: proc.exitCode,
      signal: proc.signal,
      restarts: proc.restarts,
      consecutiveFailures: proc.consecutiveFailures,
      memoryBytes: proc.memoryBytes,
      cpuPercent: proc.cpuPercent,
      healthFailures: proc.healthFailures,
      lastHealthOk: proc.lastHealthOk,
      lastHealthAt: proc.lastHealthAt,
    };
  }
  get(name) {
    return this.#summary(this.#proc(name));
  }
  list(filter = {}) {
    let procs = [...this.#processes.values()];
    if (filter.state) procs = procs.filter((proc) => proc.state === filter.state);
    return procs.map((proc) => this.#summary(proc));
  }
  #schedule(proc, delay, fn) {
    const id = this.#clock.schedule(delay, () => {
      proc.timers.delete(id);
      fn();
    }, { tag: `supervisor:${proc.name}` });
    proc.timers.add(id);
    return id;
  }
  #clearTimers(proc) {
    for (const id of proc.timers) this.#clock.cancel(id);
    proc.timers.clear();
  }
  start(name) {
    const proc = this.#proc(name);
    if (proc.state === "running" || proc.state === "starting") return this.#summary(proc);
    this.#clearTimers(proc);
    proc.state = "starting";
    proc.generation += 1;
    const generation = proc.generation;
    proc.pid = this.#nextPid++;
    proc.exitCode = null;
    proc.signal = null;
    const context = {
      name: proc.name,
      pid: proc.pid,
      clock: this.#clock,
      environment: { ...proc.environment },
      stdout: (line) => this.writeOutput(name, "stdout", line),
      stderr: (line) => this.writeOutput(name, "stderr", line),
      exit: (code = 0, signal = null) => {
        if (proc.generation === generation) this.#handleExit(proc, code, signal);
      },
      setMemory: (bytes) => this.reportUsage(name, { memoryBytes: bytes }),
    };
    proc.context = context;
    try {
      if (proc.run) proc.run(context);
    } catch (error) {
      this.writeOutput(name, "stderr", String(error?.message ?? error));
      this.#handleExit(proc, 1, null);
      return this.#summary(proc);
    }
    if (proc.state === "starting") {
      if (proc.startGraceMs > 0) {
        this.#schedule(proc, proc.startGraceMs, () => {
          if (proc.state === "starting" && proc.generation === generation) {
            proc.state = "running";
            proc.startedAt = this.#clock.now();
            proc.consecutiveFailures = 0;
            this.#emit("running", proc);
            this.#armHealthCheck(proc);
          }
        });
      } else {
        proc.state = "running";
        proc.startedAt = this.#clock.now();
        this.#emit("started", proc);
        this.#armHealthCheck(proc);
      }
    }
    return this.#summary(proc);
  }
  startAll() {
    return [...this.#processes.keys()].map((name) => this.start(name));
  }
  stop(name, options = {}) {
    const proc = this.#proc(name);
    if (proc.state === "stopped" || proc.state === "exited" || proc.state === "fatal") {
      return this.#summary(proc);
    }
    this.#clearTimers(proc);
    proc.state = "stopping";
    this.#emit("stopping", proc, { signal: options.signal ?? "SIGTERM" });
    let exitedCleanly = false;
    if (proc.stopHook) {
      try {
        proc.stopHook(proc.context);
        exitedCleanly = true;
      } catch {
        exitedCleanly = false;
      }
    } else {
      exitedCleanly = true;
    }
    if (exitedCleanly && !options.force) {
      this.#finishStop(proc, 0, options.signal ?? "SIGTERM");
    } else {
      const grace = options.graceMs ?? proc.stopGraceMs;
      this.#schedule(proc, grace, () => {
        if (proc.state === "stopping") this.#finishStop(proc, null, "SIGKILL");
      });
    }
    return this.#summary(proc);
  }
  #finishStop(proc, code, signal) {
    if (proc.startedAt !== null) {
      proc.totalRuntimeMs += this.#clock.now() - proc.startedAt;
    }
    proc.state = "stopped";
    proc.stoppedAt = this.#clock.now();
    proc.exitCode = code;
    proc.signal = signal;
    proc.pid = null;
    proc.startedAt = null;
    this.#clearTimers(proc);
    this.#emit("stopped", proc, { code, signal });
  }
  stopAll() {
    return [...this.#processes.keys()].map((name) => this.stop(name));
  }
  restart(name) {
    const proc = this.#proc(name);
    if (proc.state === "running" || proc.state === "starting" || proc.state === "backoff") {
      this.stop(name);
    }
    proc.consecutiveFailures = 0;
    proc.restartTimes = [];
    return this.start(name);
  }
  signal(name, signal) {
    const proc = this.#proc(name);
    if (proc.state !== "running" && proc.state !== "starting") {
      throw new SupervisorError(`process not running: ${name}`, "ESRCH");
    }
    const fatal = ["SIGKILL", "SIGTERM", "SIGINT", "SIGABRT", "SIGSEGV"];
    if (fatal.includes(signal)) {
      this.#handleExit(proc, null, signal);
    } else {
      this.#emit("signal", proc, { signal });
    }
    return this.#summary(proc);
  }
  simulateExit(name, code = 0, signal = null) {
    const proc = this.#proc(name);
    if (proc.state !== "running" && proc.state !== "starting") {
      throw new SupervisorError(`process not running: ${name}`, "ESRCH");
    }
    this.#handleExit(proc, code, signal);
    return this.#summary(proc);
  }
  #handleExit(proc, code, signal) {
    if (proc.startedAt !== null) {
      proc.totalRuntimeMs += this.#clock.now() - proc.startedAt;
    }
    proc.exitCode = code;
    proc.signal = signal;
    proc.stoppedAt = this.#clock.now();
    const pid = proc.pid;
    proc.pid = null;
    proc.startedAt = null;
    this.#clearTimers(proc);
    const expected = signal === null && proc.expectedExitCodes.includes(code);
    this.#emit("exited", proc, { code, signal, pid, expected });
    if (!proc.autorestart || expected) {
      proc.state = "exited";
      if (expected) proc.consecutiveFailures = 0;
      return;
    }
    proc.consecutiveFailures += 1;
    const now = this.#clock.now();
    proc.restartTimes = proc.restartTimes.filter((time) => now - time < proc.restartWindowMs);
    if (proc.restartTimes.length >= proc.maxRestarts) {
      proc.state = "fatal";
      this.#emit("fatal", proc, { restarts: proc.restarts });
      return;
    }
    proc.restartTimes.push(now);
    const delay = backoffDelay(proc.consecutiveFailures - 1, proc.backoff);
    proc.state = "backoff";
    proc.restarts += 1;
    this.#emit("backoff", proc, { delay, attempt: proc.consecutiveFailures });
    this.#schedule(proc, delay, () => {
      if (proc.state === "backoff") this.start(proc.name);
    });
  }
  writeOutput(name, stream, line) {
    const proc = this.#proc(name);
    if (stream !== "stdout" && stream !== "stderr") {
      throw new SupervisorError(`bad stream: ${stream}`, "EINVAL");
    }
    const entry = { time: this.#clock.now(), line: String(line) };
    proc[stream].push(entry);
    while (proc[stream].length > proc.maxOutputLines) proc[stream].shift();
    return entry;
  }
  output(name, stream = "stdout", tail = null) {
    const proc = this.#proc(name);
    const lines = proc[stream] ?? [];
    const sliced = tail === null ? lines : lines.slice(Math.max(0, lines.length - tail));
    return sliced.map((entry) => ({ ...entry }));
  }
  reportUsage(name, usage = {}) {
    const proc = this.#proc(name);
    if (usage.memoryBytes !== undefined) proc.memoryBytes = usage.memoryBytes;
    if (usage.cpuPercent !== undefined) proc.cpuPercent = usage.cpuPercent;
    if (proc.memoryLimitBytes !== null && proc.memoryBytes > proc.memoryLimitBytes) {
      this.#emit("oom-kill", proc, { memoryBytes: proc.memoryBytes });
      if (proc.state === "running") this.#handleExit(proc, null, "SIGKILL");
      return { ok: false, reason: "memory-limit" };
    }
    return { ok: true };
  }
  #armHealthCheck(proc) {
    if (!proc.healthCheck) return;
    const generation = proc.generation;
    const tick = () => {
      if (proc.state !== "running" || proc.generation !== generation) return;
      this.runHealthCheck(proc.name);
      if (proc.state === "running" && proc.generation === generation) {
        this.#schedule(proc, proc.healthIntervalMs, tick);
      }
    };
    this.#schedule(proc, proc.healthIntervalMs, tick);
  }
  runHealthCheck(name) {
    const proc = this.#proc(name);
    if (!proc.healthCheck) return { ok: true, skipped: true };
    let ok;
    let detail = null;
    try {
      const result = proc.healthCheck(proc.context);
      if (typeof result === "boolean") ok = result;
      else if (result && typeof result === "object") {
        ok = Boolean(result.ok);
        detail = result.detail ?? null;
      } else ok = true;
    } catch (error) {
      ok = false;
      detail = String(error?.message ?? error);
    }
    proc.lastHealthAt = this.#clock.now();
    proc.lastHealthOk = ok;
    if (ok) {
      proc.healthFailures = 0;
    } else {
      proc.healthFailures += 1;
      this.#emit("health-failed", proc, { failures: proc.healthFailures, detail });
      if (proc.healthFailures >= proc.healthFailureThreshold && proc.state === "running") {
        proc.healthFailures = 0;
        this.#handleExit(proc, 1, null);
      }
    }
    return { ok, detail, failures: proc.healthFailures };
  }
  setHealthCheck(name, check, options = {}) {
    const proc = this.#proc(name);
    proc.healthCheck = check;
    if (options.intervalMs) proc.healthIntervalMs = options.intervalMs;
    if (options.threshold) proc.healthFailureThreshold = options.threshold;
    if (proc.state === "running") this.#armHealthCheck(proc);
    return this.#summary(proc);
  }
  remove(name) {
    const proc = this.#proc(name);
    if (proc.state === "running" || proc.state === "starting") this.stop(name);
    this.#clearTimers(proc);
    return this.#processes.delete(name);
  }
  stats() {
    const byState = {};
    for (const state of PROCESS_STATES) byState[state] = 0;
    let totalRestarts = 0;
    let totalMemory = 0;
    for (const proc of this.#processes.values()) {
      byState[proc.state] += 1;
      totalRestarts += proc.restarts;
      totalMemory += proc.memoryBytes;
    }
    return {
      processes: this.#processes.size,
      byState,
      totalRestarts,
      totalMemoryBytes: totalMemory,
    };
  }
}
export class HealthChecker {
  #clock;
  #checks = new Map();
  #history = [];
  constructor(clock) {
    if (!(clock instanceof VirtualClock)) throw new SupervisorError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
  }
  register(name, check, options = {}) {
    if (typeof check !== "function") throw new SupervisorError("check must be a function", "EINVAL");
    if (this.#checks.has(name)) throw new SupervisorError(`check exists: ${name}`, "EEXIST");
    this.#checks.set(name, {
      name,
      check,
      critical: options.critical ?? true,
      timeoutMs: options.timeoutMs ?? 5000,
      lastResult: null,
      consecutiveFailures: 0,
      runs: 0,
    });
    return name;
  }
  unregister(name) {
    return this.#checks.delete(name);
  }
  runOne(name) {
    const entry = this.#checks.get(name);
    if (!entry) throw new SupervisorError(`no such check: ${name}`, "ENOENT");
    const startedAt = this.#clock.now();
    let ok;
    let detail = null;
    try {
      const result = entry.check();
      if (typeof result === "boolean") ok = result;
      else if (result && typeof result === "object") {
        ok = Boolean(result.ok);
        detail = result.detail ?? null;
      } else ok = true;
    } catch (error) {
      ok = false;
      detail = String(error?.message ?? error);
    }
    entry.runs += 1;
    entry.consecutiveFailures = ok ? 0 : entry.consecutiveFailures + 1;
    const record = {
      name, ok, detail, critical: entry.critical,
      at: startedAt, durationMs: this.#clock.now() - startedAt,
      consecutiveFailures: entry.consecutiveFailures,
    };
    entry.lastResult = record;
    this.#history.push(record);
    if (this.#history.length > 1000) this.#history.shift();
    return { ...record };
  }
  runAll() {
    const results = [...this.#checks.keys()].map((name) => this.runOne(name));
    const criticalFailed = results.filter((r) => !r.ok && r.critical);
    const degraded = results.filter((r) => !r.ok && !r.critical);
    return {
      ok: criticalFailed.length === 0,
      status: criticalFailed.length ? "unhealthy" : degraded.length ? "degraded" : "healthy",
      results,
      at: this.#clock.now(),
    };
  }
  status() {
    const results = [...this.#checks.values()].map((entry) => ({
      name: entry.name,
      critical: entry.critical,
      runs: entry.runs,
      consecutiveFailures: entry.consecutiveFailures,
      lastResult: entry.lastResult ? { ...entry.lastResult } : null,
    }));
    const anyCriticalDown = results.some(
      (r) => r.critical && r.lastResult && !r.lastResult.ok,
    );
    return { ok: !anyCriticalDown, checks: results };
  }
  history(name = null, limit = 100) {
    const filtered = name ? this.#history.filter((r) => r.name === name) : this.#history;
    return filtered.slice(Math.max(0, filtered.length - limit)).map((r) => ({ ...r }));
  }
  uptimeRatio(name) {
    const records = this.#history.filter((r) => r.name === name);
    if (records.length === 0) return null;
    const okCount = records.filter((r) => r.ok).length;
    return okCount / records.length;
  }
}
