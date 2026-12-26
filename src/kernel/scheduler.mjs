// Round-robin scheduler with priority bands, aging, sleep queue and
// zombie reaping. Time is a logical tick counter so scheduling decisions
// are fully deterministic and testable.
import { kerr, assertInteger, assertNonEmptyString, assertOneOf } from "./errors.mjs";
export const PROCESS_STATES = Object.freeze([
  "ready", "running", "sleeping", "blocked", "stopped", "zombie", "terminated",
]);
export const MIN_PRIORITY = -20; // most favourable (like nice -20)
export const MAX_PRIORITY = 19;  // least favourable
export function clampPriority(p) {
  assertInteger(p, "priority");
  return Math.max(MIN_PRIORITY, Math.min(MAX_PRIORITY, p));
}
// Quantum grows for favourable priorities: interactive/high-priority tasks
// get longer slices, background tasks get short ones.
export function quantumFor(priority, baseQuantum = 4) {
  const p = clampPriority(priority);
  return Math.max(1, Math.round(baseQuantum * (1 + (0 - p) / 20)));
}
export class Scheduler {
  constructor(opts = {}) {
    this.baseQuantum = opts.baseQuantum ?? 4;
    assertInteger(this.baseQuantum, "baseQuantum", { min: 1, max: 1024 });
    this.agingInterval = opts.agingInterval ?? 8;
    this.agingBoost = opts.agingBoost ?? 1;
    this.maxProcesses = opts.maxProcesses ?? 1024;
    this.tickCount = 0;
    this.nextPid = 1;
    this.processes = new Map();
    this.readyQueue = []; // pids, round-robin order within a priority band
    this.currentPid = null;
    this.contextSwitches = 0;
    this.idleTicks = 0;
    this.totalCpuTicks = 0;
    this.history = []; // {tick, pid, event}
    this.loadSamples = [];
    // The idle/init process always exists so the machine is never empty.
    this.spawn("init", { priority: 19, ownerUid: 0, system: true });
  }
  _log(pid, event, extra = {}) {
    this.history.push({ tick: this.tickCount, pid, event, ...extra });
    if (this.history.length > 8192) this.history.splice(0, this.history.length - 8192);
  }
  _pcb(pid) {
    const p = this.processes.get(pid);
    if (!p) throw kerr("ESRCH", `pid ${pid}`);
    return p;
  }
  spawn(name, opts = {}) {
    assertNonEmptyString(name, "process name", 64);
    const live = [...this.processes.values()].filter((p) => p.state !== "terminated" && p.state !== "zombie").length;
    if (live >= this.maxProcesses) throw kerr("EAGAIN", `process table full (${this.maxProcesses})`);
    const priority = clampPriority(opts.priority ?? 0);
    const pid = this.nextPid++;
    const pcb = {
      pid, name, state: "ready",
      priority, basePriority: priority, effectivePriority: priority,
      quantum: quantumFor(priority, this.baseQuantum),
      quantumUsed: 0, cpuTicks: 0, waitTicks: 0, sleepTicksTotal: 0,
      arrivalTick: this.tickCount, wakeTick: null, lastRunTick: null,
      parentPid: opts.parentPid ?? null, ownerUid: opts.ownerUid ?? 0,
      exitCode: null, exitTick: null, signal: null,
      children: new Set(), system: Boolean(opts.system),
      cwd: opts.cwd ?? "/", args: opts.args ?? [], env: { ...(opts.env ?? {}) },
      blockedReason: null, dispatchCount: 0, preemptions: 0, yields: 0,
      deadlineTick: opts.deadlineTick ?? null, missedDeadline: false,
    };
    this.processes.set(pid, pcb);
    if (pcb.parentPid !== null && this.processes.has(pcb.parentPid)) {
      this.processes.get(pcb.parentPid).children.add(pid);
    }
    this.readyQueue.push(pid);
    this._log(pid, "spawn", { name, priority });
    return this._view(pcb);
  }
  fork(parentPid, opts = {}) {
    const parent = this._pcb(parentPid);
    if (parent.state === "zombie" || parent.state === "terminated") throw kerr("ESRCH", `parent ${parentPid} is dead`);
    return this.spawn(opts.name ?? `${parent.name}-child`, {
      priority: opts.priority ?? parent.priority,
      parentPid, ownerUid: parent.ownerUid, cwd: parent.cwd,
      args: opts.args ?? [...parent.args], env: { ...parent.env, ...(opts.env ?? {}) },
    });
  }
  _view(p) {
    return {
      pid: p.pid, name: p.name, state: p.state, priority: p.priority,
      effectivePriority: p.effectivePriority, quantum: p.quantum,
      quantumUsed: p.quantumUsed, cpuTicks: p.cpuTicks, waitTicks: p.waitTicks,
      arrivalTick: p.arrivalTick, wakeTick: p.wakeTick, parentPid: p.parentPid,
      ownerUid: p.ownerUid, exitCode: p.exitCode, children: [...p.children],
      cwd: p.cwd, args: [...p.args], dispatchCount: p.dispatchCount,
      preemptions: p.preemptions, blockedReason: p.blockedReason,
      cpuPercent: this.totalCpuTicks === 0 ? 0 : Math.round((p.cpuTicks / this.totalCpuTicks) * 1000) / 10,
    };
  }
  get(pid) { return this._view(this._pcb(pid)); }
  has(pid) { return this.processes.has(pid); }
  list({ state = undefined } = {}) {
    return [...this.processes.values()]
      .filter((p) => state === undefined || p.state === state)
      .sort((a, b) => a.pid - b.pid)
      .map((p) => this._view(p));
  }
  ps() {
    return this.list().filter((p) => p.state !== "terminated").map((p) => ({
      pid: p.pid, ppid: p.parentPid, state: p.state, pri: p.effectivePriority,
      cpu: p.cpuTicks, wait: p.waitTicks, name: p.name, ownerUid: p.ownerUid,
    }));
  }
  current() { return this.currentPid === null ? null : this._view(this._pcb(this.currentPid)); }
  setPriority(pid, priority) {
    const p = this._pcb(pid);
    p.priority = clampPriority(priority);
    p.basePriority = p.priority;
    p.effectivePriority = p.priority;
    p.quantum = quantumFor(p.priority, this.baseQuantum);
    this._log(pid, "renice", { priority: p.priority });
    return this._view(p);
  }
  nice(pid, delta) {
    assertInteger(delta, "nice delta");
    return this.setPriority(pid, this._pcb(pid).priority + delta);
  }
  // Aging: every agingInterval ticks spent ready, effective priority improves
  // by agingBoost, capped so a starved background job can eventually run but
  // never leapfrogs the most favourable band by aging alone.
  _age() {
    for (const pid of this.readyQueue) {
      const p = this.processes.get(pid);
      if (!p || p.system) continue;
      const waited = this.tickCount - (p.lastRunTick ?? p.arrivalTick);
      const boost = Math.floor(waited / this.agingInterval) * this.agingBoost;
      p.effectivePriority = Math.max(MIN_PRIORITY + 2, p.basePriority - boost);
    }
  }
  _pickNext() {
    this._age();
    let best = null;
    for (const pid of this.readyQueue) {
      const p = this.processes.get(pid);
      if (!p || p.state !== "ready") continue;
      if (best === null || p.effectivePriority < best.effectivePriority) best = p;
    }
    return best;
  }
  _removeFromReady(pid) {
    const idx = this.readyQueue.indexOf(pid);
    if (idx >= 0) this.readyQueue.splice(idx, 1);
  }
  _wakeSleepers() {
    const woken = [];
    for (const p of this.processes.values()) {
      if (p.state === "sleeping" && p.wakeTick !== null && this.tickCount >= p.wakeTick) {
        p.state = "ready";
        p.wakeTick = null;
        p.blockedReason = null;
        this.readyQueue.push(p.pid);
        woken.push(p.pid);
        this._log(p.pid, "wake");
      }
    }
    return woken;
  }
  sleep(pid, ticks) {
    assertInteger(ticks, "sleep ticks", { min: 0 });
    const p = this._pcb(pid);
    if (["zombie", "terminated"].includes(p.state)) throw kerr("ESRCH", `pid ${pid} is dead`);
    if (ticks === 0) return this.yield(pid);
    p.state = "sleeping";
    p.wakeTick = this.tickCount + ticks;
    p.sleepTicksTotal += ticks;
    p.blockedReason = `sleep until ${p.wakeTick}`;
    this._removeFromReady(pid);
    if (this.currentPid === pid) this.currentPid = null;
    this._log(pid, "sleep", { until: p.wakeTick });
    return this._view(p);
  }
  block(pid, reason = "io") {
    const p = this._pcb(pid);
    if (["zombie", "terminated"].includes(p.state)) throw kerr("ESRCH", `pid ${pid} is dead`);
    p.state = "blocked";
    p.blockedReason = reason;
    this._removeFromReady(pid);
    if (this.currentPid === pid) this.currentPid = null;
    this._log(pid, "block", { reason });
    return this._view(p);
  }
  unblock(pid) {
    const p = this._pcb(pid);
    if (p.state !== "blocked" && p.state !== "sleeping" && p.state !== "stopped") {
      throw kerr("EINVAL", `pid ${pid} is ${p.state}, not blocked`);
    }
    p.state = "ready";
    p.wakeTick = null;
    p.blockedReason = null;
    if (!this.readyQueue.includes(pid)) this.readyQueue.push(pid);
    this._log(pid, "unblock");
    return this._view(p);
  }
  stop(pid) {
    const p = this._pcb(pid);
    if (["zombie", "terminated"].includes(p.state)) throw kerr("ESRCH", `pid ${pid} is dead`);
    p.state = "stopped";
    this._removeFromReady(pid);
    if (this.currentPid === pid) this.currentPid = null;
    this._log(pid, "stop");
    return this._view(p);
  }
  resume(pid) { return this.unblock(pid); }
  yield(pid) {
    const p = this._pcb(pid);
    p.yields++;
    if (this.currentPid === pid) {
      p.state = "ready";
      p.quantumUsed = 0;
      this.currentPid = null;
      this._removeFromReady(pid);
      this.readyQueue.push(pid); // back of its band: true round-robin
    }
    this._log(pid, "yield");
    return this._view(p);
  }
  exit(pid, exitCode = 0, signal = null) {
    const p = this._pcb(pid);
    if (p.system && pid === 1) throw kerr("EPERM", "init cannot exit");
    assertInteger(exitCode, "exitCode", { min: -255, max: 255 });
    p.exitCode = exitCode;
    p.signal = signal;
    p.exitTick = this.tickCount;
    this._removeFromReady(pid);
    if (this.currentPid === pid) this.currentPid = null;
    // Children are reparented to init, like a real kernel.
    for (const childPid of p.children) {
      const child = this.processes.get(childPid);
      if (child && child.state !== "terminated") {
        child.parentPid = 1;
        this.processes.get(1)?.children.add(childPid);
      }
    }
    p.children.clear();
    const parent = p.parentPid !== null ? this.processes.get(p.parentPid) : null;
    if (parent && parent.state !== "terminated" && parent.state !== "zombie") {
      p.state = "zombie"; // until wait() reaps it
    } else {
      p.state = "terminated";
    }
    this._log(pid, "exit", { exitCode, signal });
    return this._view(p);
  }
  kill(pid, signal = "SIGTERM") {
    const p = this._pcb(pid);
    if (pid === 1) throw kerr("EPERM", "cannot kill init");
    if (signal === "SIGSTOP") return this.stop(pid);
    if (signal === "SIGCONT") {
      return p.state === "stopped" ? this.resume(pid) : this._view(p);
    }
    if (["zombie", "terminated"].includes(p.state)) return this._view(p);
    return this.exit(pid, 128 + 15, signal);
  }
  wait(parentPid, { childPid = undefined } = {}) {
    const parent = this._pcb(parentPid);
    const candidates = [...this.processes.values()].filter((p) =>
      p.parentPid === parentPid && p.state === "zombie" &&
      (childPid === undefined || p.pid === childPid));
    if (candidates.length === 0) {
      const hasChildren = [...this.processes.values()].some((p) =>
        p.parentPid === parentPid && p.state !== "terminated");
      if (!hasChildren) throw kerr("ECHILD", `pid ${parentPid} has no children`);
      return null; // children exist but none have exited yet
    }
    const child = candidates.sort((a, b) => a.exitTick - b.exitTick)[0];
    child.state = "terminated";
    parent.children.delete(child.pid);
    this._log(child.pid, "reaped", { by: parentPid });
    return { pid: child.pid, exitCode: child.exitCode, signal: child.signal, cpuTicks: child.cpuTicks };
  }
  // Advance time by `ticks`. Each tick: wake sleepers, pick the best ready
  // process (round-robin within its priority band via queue order), run it
  // for one tick, preempt on quantum expiry. Returns the schedule trace.
  tick(ticks = 1) {
    assertInteger(ticks, "ticks", { min: 1, max: 100000 });
    const trace = [];
    for (let i = 0; i < ticks; i++) {
      this.tickCount++;
      const woken = this._wakeSleepers();
      for (const pid of this.readyQueue) {
        const p = this.processes.get(pid);
        if (p && p.state === "ready" && pid !== this.currentPid) p.waitTicks++;
      }
      let running = this.currentPid !== null ? this.processes.get(this.currentPid) : null;
      if (running && running.state !== "running") running = null;
      if (running && running.quantumUsed >= running.quantum) {
        running.state = "ready";
        running.quantumUsed = 0;
        running.preemptions++;
        this._removeFromReady(running.pid);
        this.readyQueue.push(running.pid);
        this._log(running.pid, "preempt");
        running = null;
        this.currentPid = null;
      }
      // A strictly better priority becoming ready preempts immediately.
      if (running) {
        const challenger = this._pickNext();
        if (challenger && challenger.pid !== running.pid &&
            challenger.effectivePriority < running.effectivePriority) {
          running.state = "ready";
          running.quantumUsed = 0;
          running.preemptions++;
          this._removeFromReady(running.pid);
          this.readyQueue.unshift(running.pid);
          this._log(running.pid, "preempted-by-priority", { by: challenger.pid });
          running = null;
          this.currentPid = null;
        }
      }
      if (!running) {
        const next = this._pickNext();
        if (next) {
          this._removeFromReady(next.pid);
          next.state = "running";
          next.quantumUsed = 0;
          next.dispatchCount++;
          next.effectivePriority = next.basePriority; // aging resets on dispatch
          if (this.currentPid !== next.pid) this.contextSwitches++;
          this.currentPid = next.pid;
          running = next;
          this._log(next.pid, "dispatch");
        }
      }
      if (running) {
        running.cpuTicks++;
        running.quantumUsed++;
        running.lastRunTick = this.tickCount;
        this.totalCpuTicks++;
        if (running.deadlineTick !== null && this.tickCount > running.deadlineTick) {
          running.missedDeadline = true;
        }
        trace.push({ tick: this.tickCount, pid: running.pid, name: running.name, woken });
      } else {
        this.idleTicks++;
        this.currentPid = null;
        trace.push({ tick: this.tickCount, pid: null, name: "idle", woken });
      }
      if (this.tickCount % 16 === 0) {
        const runnable = this.list().filter((p) => ["ready", "running"].includes(p.state)).length;
        this.loadSamples.push(runnable);
        if (this.loadSamples.length > 256) this.loadSamples.shift();
      }
    }
    return trace;
  }
  runUntilIdle(maxTicks = 10000) {
    let elapsed = 0;
    const trace = [];
    while (elapsed < maxTicks) {
      const active = [...this.processes.values()].some((p) =>
        ["ready", "running", "sleeping"].includes(p.state) && !p.system);
      if (!active) break;
      trace.push(...this.tick(1));
      elapsed++;
    }
    return { elapsed, trace, idle: elapsed < maxTicks };
  }
  stats() {
    const byState = {};
    for (const s of PROCESS_STATES) byState[s] = 0;
    let cpu = 0, wait = 0;
    for (const p of this.processes.values()) {
      byState[p.state]++;
      cpu += p.cpuTicks; wait += p.waitTicks;
    }
    const loadAverage = this.loadSamples.length === 0 ? 0
      : Math.round((this.loadSamples.reduce((a, b) => a + b, 0) / this.loadSamples.length) * 100) / 100;
    return {
      tick: this.tickCount, processes: this.processes.size, byState,
      currentPid: this.currentPid, contextSwitches: this.contextSwitches,
      idleTicks: this.idleTicks, totalCpuTicks: this.totalCpuTicks,
      utilization: this.tickCount === 0 ? 0 : Math.round((this.totalCpuTicks / this.tickCount) * 1000) / 10,
      avgWaitTicks: this.processes.size === 0 ? 0 : Math.round((wait / this.processes.size) * 100) / 100,
      loadAverage, readyQueue: [...this.readyQueue],
    };
  }
  fairness() {
    // Jain's fairness index over CPU ticks of non-system processes.
    const cpus = [...this.processes.values()].filter((p) => !p.system).map((p) => p.cpuTicks);
    if (cpus.length === 0) return 1;
    const sum = cpus.reduce((a, b) => a + b, 0);
    const squares = cpus.reduce((a, b) => a + b * b, 0);
    if (squares === 0) return 1;
    return Math.round(((sum * sum) / (cpus.length * squares)) * 10000) / 10000;
  }
  serialize() {
    return {
      baseQuantum: this.baseQuantum, agingInterval: this.agingInterval,
      agingBoost: this.agingBoost, maxProcesses: this.maxProcesses,
      tickCount: this.tickCount, nextPid: this.nextPid,
      currentPid: this.currentPid, contextSwitches: this.contextSwitches,
      idleTicks: this.idleTicks, totalCpuTicks: this.totalCpuTicks,
      readyQueue: [...this.readyQueue], loadSamples: [...this.loadSamples],
      processes: [...this.processes.values()].map((p) => ({
        ...p, children: [...p.children],
      })),
      history: this.history.slice(-512),
    };
  }
  static deserialize(data) {
    if (!data || !Array.isArray(data.processes)) throw kerr("EINVAL", "corrupt scheduler snapshot");
    const s = Object.create(Scheduler.prototype);
    Object.assign(s, {
      baseQuantum: data.baseQuantum, agingInterval: data.agingInterval,
      agingBoost: data.agingBoost, maxProcesses: data.maxProcesses,
      tickCount: data.tickCount, nextPid: data.nextPid,
      currentPid: data.currentPid, contextSwitches: data.contextSwitches,
      idleTicks: data.idleTicks, totalCpuTicks: data.totalCpuTicks,
      readyQueue: [...data.readyQueue], loadSamples: [...(data.loadSamples ?? [])],
      history: data.history ?? [],
    });
    s.processes = new Map();
    for (const raw of data.processes) {
      if (!PROCESS_STATES.includes(raw.state)) throw kerr("EINVAL", `bad process state ${raw.state}`);
      s.processes.set(raw.pid, { ...raw, children: new Set(raw.children ?? []) });
    }
    if (!s.processes.has(1)) throw kerr("EINVAL", "scheduler snapshot has no init");
    return s;
  }
}
