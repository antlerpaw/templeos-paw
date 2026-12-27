import {
  Atom,
  PawError,
  Pid,
  Reference,
  atom,
  cloneTerm,
  formatTerm,
  tuple,
} from "./values.mjs";
export class Mailbox {
  constructor() {
    this.queue = [];
    this.receivedCount = 0;
    this.sentCount = 0;
  }
  push(message) {
    this.queue.push(cloneTerm(message));
    this.sentCount += 1;
    return this.queue.length;
  }
  get length() {
    return this.queue.length;
  }
  peekAll() {
    return this.queue.slice();
  }
  removeAt(index) {
    const removed = this.queue.splice(index, 1);
    this.receivedCount += 1;
    return removed[0];
  }
  shift() {
    if (this.queue.length === 0) {
      return undefined;
    }
    this.receivedCount += 1;
    return this.queue.shift();
  }
  clear() {
    const old = this.queue;
    this.queue = [];
    return old;
  }
  findIndex(predicate) {
    for (let i = 0; i < this.queue.length; i += 1) {
      if (predicate(this.queue[i], i)) {
        return i;
      }
    }
    return -1;
  }
}
export class PawProcess {
  constructor(options) {
    this.pid = options.pid;
    this.generator = options.generator || null;
    this.mailbox = new Mailbox();
    this.state = options.state || "ready";
    this.links = new Set();
    this.monitors = new Map();
    this.monitoredBy = new Map();
    this.trapExit = false;
    this.registeredName = null;
    this.exitReason = null;
    this.result = undefined;
    this.error = null;
    this.reductions = 0;
    this.createdAt = options.createdAt || 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.currentFunction = options.currentFunction || null;
    this.moduleName = options.moduleName || null;
    this.moduleVersion = options.moduleVersion || 0;
    this.dictionary = new Map();
    this.groupLeader = options.groupLeader || null;
    this.priority = options.priority || "normal";
    this.receiveRequest = null;
    this.sleepUntil = null;
    this.parent = options.parent || null;
    this.meta = options.meta || {};
  }
  get id() {
    return this.pid.id;
  }
  isAlive() {
    return this.state !== "dead";
  }
  info() {
    return {
      pid: this.pid,
      state: this.state,
      messageQueueLength: this.mailbox.length,
      links: Array.from(this.links),
      monitors: Array.from(this.monitors.values()),
      trapExit: this.trapExit,
      registeredName: this.registeredName,
      reductions: this.reductions,
      currentFunction: this.currentFunction,
      exitReason: this.exitReason,
      result: this.result,
    };
  }
}
export class Scheduler {
  constructor(options = {}) {
    this.now = options.now || 0;
    this.processes = new Map();
    this.ready = [];
    this.timers = [];
    this.nextPid = 1;
    this.nextRef = 1;
    this.registered = new Map();
    this.totalReductions = 0;
    this.totalSpawned = 0;
    this.totalExited = 0;
    this.onExit = options.onExit || null;
    this.trace = [];
    this.traceEnabled = Boolean(options.trace);
    this.maxTrace = options.maxTrace || 1000;
  }
  log(event) {
    if (!this.traceEnabled) {
      return;
    }
    this.trace.push({ time: this.now, ...event });
    if (this.trace.length > this.maxTrace) {
      this.trace.splice(0, this.trace.length - this.maxTrace);
    }
  }
  makePid() {
    const pid = new Pid(this.nextPid);
    this.nextPid += 1;
    return pid;
  }
  makeRef() {
    const ref = new Reference(this.nextRef);
    this.nextRef += 1;
    return ref;
  }
  addProcess(process) {
    this.processes.set(process.pid.id, process);
    this.totalSpawned += 1;
    if (process.state === "ready" && process.generator) {
      this.enqueue(process);
    }
    this.log({ type: "spawn", pid: process.pid.toString() });
    return process;
  }
  spawn(generator, options = {}) {
    const process = new PawProcess({
      pid: this.makePid(),
      generator,
      createdAt: this.now,
      currentFunction: options.currentFunction || null,
      moduleName: options.moduleName || null,
      moduleVersion: options.moduleVersion || 0,
      parent: options.parent || null,
      meta: options.meta || {},
    });
    return this.addProcess(process);
  }
  get(pid) {
    if (pid instanceof Pid) {
      return this.processes.get(pid.id) || null;
    }
    if (typeof pid === "number") {
      return this.processes.get(pid) || null;
    }
    if (pid instanceof Atom) {
      return this.whereis(pid.name);
    }
    if (typeof pid === "string") {
      return this.whereis(pid);
    }
    return null;
  }
  isAlive(pid) {
    const process = this.get(pid);
    return Boolean(process && process.isAlive());
  }
  enqueue(process) {
    if (process.state === "dead") {
      return;
    }
    process.state = "ready";
    if (!this.ready.includes(process)) {
      if (process.priority === "high") {
        this.ready.unshift(process);
      } else {
        this.ready.push(process);
      }
    }
  }
  dequeue() {
    return this.ready.shift() || null;
  }
  register(name, pid) {
    const key = name instanceof Atom ? name.name : String(name);
    const process = this.get(pid);
    if (!process || !process.isAlive()) {
      throw new PawError("badarg", "cannot register dead process");
    }
    if (this.registered.has(key)) {
      const existing = this.whereis(key);
      if (existing && existing.isAlive()) {
        throw new PawError("badarg", "name already registered: " + key);
      }
    }
    if (process.registeredName) {
      this.registered.delete(process.registeredName);
    }
    this.registered.set(key, process.pid);
    process.registeredName = key;
    return atom("true");
  }
  unregister(name) {
    const key = name instanceof Atom ? name.name : String(name);
    const pid = this.registered.get(key);
    if (!pid) {
      throw new PawError("badarg", "not registered: " + key);
    }
    const process = this.get(pid);
    if (process) {
      process.registeredName = null;
    }
    this.registered.delete(key);
    return atom("true");
  }
  whereis(name) {
    const key = name instanceof Atom ? name.name : String(name);
    const pid = this.registered.get(key);
    if (!pid) {
      return null;
    }
    const process = this.processes.get(pid.id) || null;
    if (!process || !process.isAlive()) {
      return null;
    }
    return process;
  }
  registeredNames() {
    const out = [];
    for (const pair of this.registered.entries()) {
      const process = this.whereis(pair[0]);
      if (process) {
        out.push(atom(pair[0]));
      }
    }
    return out;
  }
  resolveTarget(target) {
    if (target instanceof Pid) {
      return this.get(target);
    }
    if (target instanceof Atom) {
      return this.whereis(target.name);
    }
    if (typeof target === "string") {
      return this.whereis(target);
    }
    if (target && target.items && target.items.length === 2) {
      const name = target.items[0];
      if (name instanceof Atom) {
        return this.whereis(name.name);
      }
    }
    return null;
  }
  send(target, message) {
    const process = this.resolveTarget(target);
    if (!process || !process.isAlive()) {
      return message;
    }
    process.mailbox.push(message);
    this.log({
      type: "send",
      to: process.pid.toString(),
      message: formatTerm(message),
    });
    if (process.state === "waiting") {
      this.enqueue(process);
    }
    return message;
  }
  link(aPid, bPid) {
    const a = this.get(aPid);
    const b = this.get(bPid);
    if (!a || !b || !b.isAlive()) {
      throw new PawError("noproc", formatTerm(bPid));
    }
    a.links.add(b.pid.id);
    b.links.add(a.pid.id);
    return atom("true");
  }
  unlink(aPid, bPid) {
    const a = this.get(aPid);
    const b = this.get(bPid);
    if (a) a.links.delete(bPid.id);
    if (b) b.links.delete(aPid.id);
    return atom("true");
  }
  monitor(watcherPid, targetPid) {
    const watcher = this.get(watcherPid);
    const target = this.get(targetPid);
    const ref = this.makeRef();
    if (!target || !target.isAlive()) {
      if (watcher && watcher.isAlive()) {
        watcher.mailbox.push(
          tuple(atom("DOWN"), ref, atom("process"), targetPid, atom("noproc")),
        );
        if (watcher.state === "waiting") this.enqueue(watcher);
      }
      return ref;
    }
    watcher.monitors.set(ref.id, { ref, target: target.pid });
    target.monitoredBy.set(ref.id, { ref, watcher: watcher.pid });
    return ref;
  }
  demonitor(ref, flush = false) {
    for (const process of this.processes.values()) {
      if (process.monitors.has(ref.id)) {
        const entry = process.monitors.get(ref.id);
        process.monitors.delete(ref.id);
        const target = this.get(entry.target);
        if (target) {
          target.monitoredBy.delete(ref.id);
        }
        if (flush) {
          const index = process.mailbox.findIndex(
            (message) =>
              message &&
              message.items &&
              message.items[0] instanceof Atom &&
              message.items[0].name === "DOWN" &&
              message.items[1] &&
              message.items[1].id === ref.id,
          );
          if (index >= 0) {
            process.mailbox.removeAt(index);
          }
        }
        return atom("true");
      }
    }
    return atom("false");
  }
  addTimer(deadline, process, tag) {
    const timer = { deadline, process, tag, id: this.nextRef };
    this.nextRef += 1;
    this.timers.push(timer);
    this.timers.sort((a, b) => a.deadline - b.deadline);
    return timer;
  }
  cancelTimers(process) {
    this.timers = this.timers.filter((timer) => timer.process !== process);
  }
  nextTimerDeadline() {
    const alive = this.timers.filter((timer) => timer.process.isAlive());
    this.timers = alive;
    if (alive.length === 0) {
      return null;
    }
    return alive[0].deadline;
  }
  fireTimers() {
    const due = [];
    const remaining = [];
    for (const timer of this.timers) {
      if (timer.deadline <= this.now && timer.process.isAlive()) {
        due.push(timer);
      } else if (timer.process.isAlive()) {
        remaining.push(timer);
      }
    }
    this.timers = remaining;
    for (const timer of due) {
      if (timer.process.state === "sleeping" || timer.process.state === "waiting") {
        this.enqueue(timer.process);
      }
      this.log({ type: "timer", pid: timer.process.pid.toString(), tag: timer.tag });
    }
    return due.length;
  }
  advanceTime(milliseconds) {
    if (milliseconds < 0) {
      throw new PawError("badarg", "cannot move time backwards");
    }
    this.now += milliseconds;
    this.fireTimers();
    return this.now;
  }
  exitProcess(process, reason, options = {}) {
    if (!process || process.state === "dead") {
      return false;
    }
    process.state = "dead";
    process.exitReason = reason;
    process.finishedAt = this.now;
    process.receiveRequest = null;
    this.cancelTimers(process);
    this.ready = this.ready.filter((item) => item !== process);
    if (process.registeredName) {
      this.registered.delete(process.registeredName);
      process.registeredName = null;
    }
    this.totalExited += 1;
    this.log({
      type: "exit",
      pid: process.pid.toString(),
      reason: formatTerm(reason),
    });
    for (const entry of process.monitoredBy.values()) {
      const watcher = this.get(entry.watcher);
      if (watcher && watcher.isAlive()) {
        watcher.mailbox.push(
          tuple(atom("DOWN"), entry.ref, atom("process"), process.pid, reason),
        );
        if (watcher.state === "waiting") {
          this.enqueue(watcher);
        }
      }
    }
    process.monitoredBy.clear();
    const linkedIds = Array.from(process.links);
    process.links.clear();
    for (const linkedId of linkedIds) {
      const linked = this.processes.get(linkedId);
      if (!linked || !linked.isAlive()) {
        continue;
      }
      linked.links.delete(process.pid.id);
      const isNormal = reason instanceof Atom && reason.name === "normal";
      if (linked.trapExit) {
        linked.mailbox.push(tuple(atom("EXIT"), process.pid, reason));
        if (linked.state === "waiting") {
          this.enqueue(linked);
        }
      } else if (!isNormal) {
        this.exitProcess(linked, reason, { propagated: true });
      }
    }
    if (this.onExit) {
      this.onExit(process, reason, options);
    }
    return true;
  }
  kill(pid, reason = atom("killed")) {
    const process = this.get(pid);
    if (!process || !process.isAlive()) {
      return atom("true");
    }
    const isKill = reason instanceof Atom && reason.name === "kill";
    if (process.trapExit && !isKill) {
      process.mailbox.push(tuple(atom("EXIT"), pid, reason));
      if (process.state === "waiting") {
        this.enqueue(process);
      }
      return atom("true");
    }
    this.exitProcess(process, isKill ? atom("killed") : reason);
    return atom("true");
  }
  processList() {
    const out = [];
    for (const process of this.processes.values()) {
      if (process.isAlive()) {
        out.push(process.pid);
      }
    }
    return out;
  }
  stats() {
    let alive = 0;
    let waiting = 0;
    let queuedMessages = 0;
    for (const process of this.processes.values()) {
      if (process.isAlive()) alive += 1;
      if (process.state === "waiting") waiting += 1;
      queuedMessages += process.mailbox.length;
    }
    return {
      now: this.now,
      alive,
      waiting,
      ready: this.ready.length,
      timers: this.timers.length,
      queuedMessages,
      totalSpawned: this.totalSpawned,
      totalExited: this.totalExited,
      totalReductions: this.totalReductions,
      registered: this.registeredNames().map((name) => name.name),
    };
  }
}
export function isNormalReason(reason) {
  return reason instanceof Atom && reason.name === "normal";
}
