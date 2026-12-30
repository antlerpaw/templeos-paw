import {
  CancellationException, DeadlockError, KRuntimeError,
  TimeoutCancellationException, isCancellation, kotlinException,
} from "./errors.mjs";
import { UNIT, formatValue, kotlinEquals } from "./values.mjs";

let nextJobId = 1;

// setImmediate is Node-only; browsers need a macrotask fallback so
// runUntil yields to pending microtasks the same way on the live page.
const yieldTurn = () => new Promise((resolve) => {
  if (typeof setImmediate === "function") setImmediate(resolve);
  else setTimeout(resolve, 0);
});

export class Job {
  constructor(parent = null, scheduler = null, kind = "plain") {
    this.__kotlinType = kind === "async" ? "Deferred" : "Job";
    this.id = nextJobId++;
    this.parent = parent;
    this.scheduler = scheduler ?? (parent ? parent.scheduler : null);
    this.kind = kind;
    this.supervisor = kind === "supervisor";
    this.children = new Set();
    this.cancelListeners = new Set();
    this.cancelled = false;
    this.completed = false;
    this.failure = null;
    this.cancelCause = null;
    this.value = UNIT;
    this.started = false;
    this.donePromise = new Promise((resolve) => { this.resolveDone = resolve; });
    if (parent) {
      parent.children.add(this);
      if (parent.cancelled) {
        this.cancelled = true;
        this.cancelCause = parent.cancelCause;
      }
    }
    if (this.scheduler) this.scheduler.jobs.add(this);
  }
  get isActive() { return !this.cancelled && !this.completed; }
  get isCancelled() { return this.cancelled; }
  get isCompleted() { return this.completed; }
  kotlinToString() {
    const state = this.completed ? (this.cancelled ? "Cancelled" : "Completed")
      : this.cancelled ? "Cancelling" : "Active";
    return `${this.__kotlinType}(${state})#${this.id}`;
  }
  ensureActive(pos = null) {
    if (this.cancelled) {
      throw this.cancelCause instanceof CancellationException
        ? this.cancelCause
        : new CancellationException("Job was cancelled", pos);
    }
  }
  onCancel(fn) {
    if (this.cancelled) {
      fn(this.cancelCause);
      return () => {};
    }
    this.cancelListeners.add(fn);
    return () => this.cancelListeners.delete(fn);
  }
  cancel(cause = null) {
    if (this.completed || this.cancelled) {
      if (cause && !isCancellation(cause) && !this.failure) this.failure = cause;
      return false;
    }
    this.cancelled = true;
    this.cancelCause = cause ?? new CancellationException("Job was cancelled");
    if (cause && !isCancellation(cause) && !this.failure) this.failure = cause;
    for (const child of [...this.children]) child.cancel(this.cancelCause);
    for (const fn of [...this.cancelListeners]) {
      try { fn(this.cancelCause); } catch { /* listener cleanup must not break cancellation */ }
    }
    this.cancelListeners.clear();
    return true;
  }
  finish(error = null) {
    if (this.completed) return;
    this.completed = true;
    if (error && !isCancellation(error) && !this.failure) this.failure = error;
    if (this.scheduler) this.scheduler.jobs.delete(this);
    this.resolveDone(this);
  }
  async join(ctx = null) {
    await awaitCancellable(ctx, this.donePromise);
    return UNIT;
  }
  startLazy() {
    if (!this.pendingFn) return false;
    const fn = this.pendingFn;
    this.pendingFn = null;
    this.start(fn);
    return true;
  }
  async waitChildren() {
    for (;;) {
      const active = [...this.children].filter((c) => !c.completed);
      if (active.length === 0) return;
      await Promise.all(active.map((c) => c.donePromise));
    }
  }
  start(fn, { queued = true } = {}) {
    const run = async () => {
      this.started = true;
      let result = UNIT;
      let error = null;
      try {
        if (this.cancelled && !this.failure) throw this.cancelCause;
        result = await fn(this);
        await this.waitChildren();
        if (this.failure) throw this.failure;
        if (this.cancelled && this.kind !== "scope" && this.kind !== "supervisor") {
          throw this.cancelCause ?? new CancellationException();
        }
      } catch (err) {
        error = this.failure && this.failure !== err ? this.failure : err;
        if (!isCancellation(error)) {
          for (const child of [...this.children]) child.cancel(error);
          await this.waitChildren();
        } else {
          for (const child of [...this.children]) child.cancel(error);
          await this.waitChildren();
        }
      }
      this.value = result;
      this.finish(error);
      this.propagate(error);
      if (error) throw error;
      return result;
    };
    this.taskPromise = queued ? Promise.resolve().then(run) : run();
    this.taskPromise.catch(() => {});
    return this.taskPromise;
  }
  propagate(error) {
    if (!error || isCancellation(error)) return;
    if (!this.parent) {
      if (this.scheduler && this.kind === "launch") this.scheduler.uncaught.push(error);
      return;
    }
    if (this.kind === "async") return;
    if (this.parent.supervisor) {
      if (this.scheduler) this.scheduler.uncaught.push(error);
      return;
    }
    if (this.kind === "launch" || this.kind === "scope") {
      this.parent.cancel(error);
    }
  }
}

export class Deferred extends Job {
  constructor(parent, scheduler) {
    super(parent, scheduler, "async");
  }
  async awaitValue(ctx = null) {
    if (this.pendingFn) this.startLazy();
    if (!this.completed) await awaitCancellable(ctx, this.donePromise);
    if (this.failure) throw this.failure;
    if (this.cancelled) {
      throw this.cancelCause instanceof CancellationException
        ? this.cancelCause
        : new CancellationException("Deferred was cancelled");
    }
    if (ctx && ctx.job) ctx.job.ensureActive();
    return this.value;
  }
  get isCompletedExceptionally() { return Boolean(this.failure); }
}

export function awaitCancellable(ctx, promise) {
  const job = ctx ? ctx.job : null;
  if (!job) return promise;
  if (job.cancelled) return Promise.reject(job.cancelCause ?? new CancellationException());
  return new Promise((resolve, reject) => {
    let settled = false;
    const off = job.onCancel((cause) => {
      if (settled) return;
      settled = true;
      reject(cause instanceof CancellationException ? cause : new CancellationException());
    });
    Promise.resolve(promise).then(
      (v) => { if (!settled) { settled = true; off(); resolve(v); } },
      (e) => { if (!settled) { settled = true; off(); reject(e); } },
    );
  });
}

export class Scheduler {
  constructor() {
    this.now = 0;
    this.timers = [];
    this.seq = 0;
    this.jobs = new Set();
    this.channels = new Set();
    this.uncaught = [];
  }
  scheduleAt(time, entry) {
    entry.time = time;
    entry.seq = this.seq++;
    this.timers.push(entry);
    this.timers.sort((a, b) => a.time - b.time || a.seq - b.seq);
    return entry;
  }
  removeTimer(entry) {
    const idx = this.timers.indexOf(entry);
    if (idx >= 0) this.timers.splice(idx, 1);
  }
  delay(ms, ctx = null, pos = null) {
    const amount = Number(ms);
    if (!Number.isFinite(amount) || amount < 0) {
      return Promise.reject(kotlinException("IllegalArgumentException", `delay time must be non-negative: ${ms}`, pos));
    }
    const job = ctx ? ctx.job : null;
    if (job && job.cancelled) return Promise.reject(job.cancelCause ?? new CancellationException());
    if (amount === 0) {
      return Promise.resolve().then(() => {
        if (job) job.ensureActive(pos);
        return UNIT;
      });
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, job, callback: null };
      this.scheduleAt(this.now + amount, entry);
      if (job) {
        entry.off = job.onCancel((cause) => {
          this.removeTimer(entry);
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
    });
  }
  scheduleCallback(ms, callback) {
    const entry = { callback, resolve: null, reject: null, job: null };
    this.scheduleAt(this.now + Math.max(0, ms), entry);
    return () => this.removeTimer(entry);
  }
  advanceToNextTimer() {
    if (this.timers.length === 0) return false;
    const nextTime = this.timers[0].time;
    if (nextTime > this.now) this.now = nextTime;
    const due = [];
    while (this.timers.length > 0 && this.timers[0].time <= this.now) {
      due.push(this.timers.shift());
    }
    for (const entry of due) {
      if (entry.off) entry.off();
      if (entry.callback) entry.callback();
      else if (entry.resolve) entry.resolve(UNIT);
    }
    return true;
  }
  describePending() {
    const jobs = [...this.jobs].map((j) => j.kotlinToString()).join(", ");
    const chans = [...this.channels]
      .filter((c) => c.sendWaiters.length > 0 || c.recvWaiters.length > 0)
      .map((c) => `Channel(sendWaiters=${c.sendWaiters.length}, recvWaiters=${c.recvWaiters.length}, buffered=${c.buffer.length})`)
      .join(", ");
    return `jobs=[${jobs}] channels=[${chans}] virtualTime=${this.now}`;
  }
  async runUntil(isDone) {
    let idleRounds = 0;
    for (;;) {
      await yieldTurn();
      if (isDone()) return;
      if (this.timers.length > 0) {
        idleRounds = 0;
        this.advanceToNextTimer();
        continue;
      }
      idleRounds++;
      if (idleRounds >= 3) {
        throw new DeadlockError(`Coroutine deadlock: no runnable work and no pending timers (${this.describePending()})`);
      }
    }
  }
}

export class CoroutineScope {
  constructor(job, scheduler) {
    this.__kotlinType = "CoroutineScope";
    this.job = job;
    this.scheduler = scheduler;
  }
  get isActive() { return this.job.isActive; }
  kotlinToString() { return `CoroutineScope(${this.job.kotlinToString()})`; }
  launch(fn, opts = {}) {
    const child = new Job(this.job, this.scheduler, "launch");
    if (opts.lazy) {
      child.pendingFn = () => fn(child);
    } else {
      child.start(() => fn(child), { queued: !opts.undispatched });
    }
    return child;
  }
  asyncDeferred(fn, opts = {}) {
    const child = new Deferred(this.job, this.scheduler);
    if (opts.lazy) {
      child.pendingFn = () => fn(child);
    } else {
      child.start(() => fn(child), { queued: !opts.undispatched });
    }
    return child;
  }
  cancel(cause = null) { return this.job.cancel(cause); }
  ensureActive() { this.job.ensureActive(); }
}

export function childContext(ctx, job) {
  return { ...ctx, job, scope: new CoroutineScope(job, ctx.scheduler) };
}

export async function runBlocking(scheduler, fn) {
  const root = new Job(null, scheduler, "root");
  const scope = new CoroutineScope(root, scheduler);
  let done = false;
  let result = UNIT;
  let error = null;
  const task = root.start(() => fn(scope, root), { queued: false });
  task.then(
    (v) => { result = v; done = true; },
    (e) => { error = e; done = true; },
  );
  try {
    await scheduler.runUntil(() => done);
  } catch (err) {
    root.cancel(err);
    await yieldTurn();
    throw err;
  }
  if (error) throw error;
  return result;
}

export async function coroutineScope(ctx, fn, supervisor = false) {
  const job = new Job(ctx.job, ctx.scheduler, supervisor ? "supervisor" : "scope");
  const scope = new CoroutineScope(job, ctx.scheduler);
  let result = UNIT;
  let error = null;
  try {
    if (ctx.job) ctx.job.ensureActive();
    result = await fn(scope, job);
    await job.waitChildren();
    if (job.failure && !supervisor) throw job.failure;
    if (ctx.job && ctx.job.cancelled) ctx.job.ensureActive();
  } catch (err) {
    error = job.failure && !supervisor ? job.failure : err;
    job.cancel(error);
    await job.waitChildren();
  }
  job.finish(error);
  if (error) {
    if (!isCancellation(error) && ctx.job && !supervisor && job.kind === "scope") {
      /* caller receives the exception; parent is not cancelled by a caught scope failure */
    }
    throw error;
  }
  return result;
}

export async function withTimeout(ms, ctx, fn, pos = null) {
  const amount = Number(ms);
  if (!Number.isFinite(amount) || amount < 0) {
    throw kotlinException("IllegalArgumentException", `timeout must be non-negative: ${ms}`, pos);
  }
  const job = new Job(ctx.job, ctx.scheduler, "timeout");
  let timedOut = false;
  const timeoutError = new TimeoutCancellationException(`Timed out waiting for ${amount} ms`, pos);
  const cancelTimer = ctx.scheduler.scheduleCallback(amount, () => {
    timedOut = true;
    job.cancel(timeoutError);
  });
  try {
    const result = await fn(new CoroutineScope(job, ctx.scheduler), job);
    await job.waitChildren();
    if (timedOut) throw timeoutError;
    if (job.failure) throw job.failure;
    return result;
  } catch (err) {
    job.cancel(err);
    await job.waitChildren();
    if (timedOut) throw timeoutError;
    throw err;
  } finally {
    cancelTimer();
    job.finish(timedOut ? timeoutError : null);
  }
}

export async function withTimeoutOrNull(ms, ctx, fn, pos = null) {
  try {
    return await withTimeout(ms, ctx, fn, pos);
  } catch (err) {
    if (err instanceof TimeoutCancellationException) return null;
    throw err;
  }
}

export class Channel {
  constructor(capacity = 0, scheduler = null) {
    this.__kotlinType = "Channel";
    this.capacity = capacity === Infinity ? Infinity : Math.max(0, Math.trunc(capacity));
    this.buffer = [];
    this.sendWaiters = [];
    this.recvWaiters = [];
    this.closed = false;
    this.closeCause = null;
    this.scheduler = scheduler;
    if (scheduler) scheduler.channels.add(this);
  }
  kotlinToString() {
    return `Channel(capacity=${this.capacity}, buffered=${this.buffer.length}, closed=${this.closed})`;
  }
  get isClosedForSend() { return this.closed; }
  get isClosedForReceive() { return this.closed && this.buffer.length === 0 && this.sendWaiters.length === 0; }
  get isEmpty() { return this.buffer.length === 0 && this.sendWaiters.length === 0; }
  closedError(kind) {
    const err = new KRuntimeError(
      kind === "send" ? "Channel was closed" : "Channel was closed",
      null,
      kind === "send" ? "ClosedSendChannelException" : "ClosedReceiveChannelException",
    );
    return this.closeCause && isCancellation(this.closeCause) ? this.closeCause : err;
  }
  async send(value, ctx = null) {
    if (ctx && ctx.job) ctx.job.ensureActive();
    if (this.closed) throw this.closedError("send");
    const receiver = this.recvWaiters.shift();
    if (receiver) {
      receiver.off();
      receiver.resolve(value);
      return UNIT;
    }
    if (this.buffer.length < this.capacity) {
      this.buffer.push(value);
      return UNIT;
    }
    await new Promise((resolve, reject) => {
      const waiter = { value, resolve, reject, off: () => {} };
      this.sendWaiters.push(waiter);
      if (ctx && ctx.job) {
        waiter.off = ctx.job.onCancel((cause) => {
          const idx = this.sendWaiters.indexOf(waiter);
          if (idx >= 0) this.sendWaiters.splice(idx, 1);
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
    });
    return UNIT;
  }
  trySend(value) {
    if (this.closed) return false;
    const receiver = this.recvWaiters.shift();
    if (receiver) {
      receiver.off();
      receiver.resolve(value);
      return true;
    }
    if (this.buffer.length < this.capacity) {
      this.buffer.push(value);
      return true;
    }
    return false;
  }
  promoteSender() {
    while (this.buffer.length < this.capacity && this.sendWaiters.length > 0) {
      const sender = this.sendWaiters.shift();
      sender.off();
      this.buffer.push(sender.value);
      sender.resolve(UNIT);
    }
    if (this.capacity === 0 && this.recvWaiters.length > 0 && this.sendWaiters.length > 0) {
      const sender = this.sendWaiters.shift();
      const receiver = this.recvWaiters.shift();
      sender.off();
      receiver.off();
      receiver.resolve(sender.value);
      sender.resolve(UNIT);
    }
  }
  async receive(ctx = null) {
    if (ctx && ctx.job) ctx.job.ensureActive();
    if (this.buffer.length > 0) {
      const value = this.buffer.shift();
      this.promoteSender();
      return value;
    }
    if (this.sendWaiters.length > 0) {
      const sender = this.sendWaiters.shift();
      sender.off();
      sender.resolve(UNIT);
      return sender.value;
    }
    if (this.closed) throw this.closedError("receive");
    const value = await new Promise((resolve, reject) => {
      const waiter = { resolve, reject, off: () => {} };
      this.recvWaiters.push(waiter);
      if (ctx && ctx.job) {
        waiter.off = ctx.job.onCancel((cause) => {
          const idx = this.recvWaiters.indexOf(waiter);
          if (idx >= 0) this.recvWaiters.splice(idx, 1);
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
    });
    if (ctx && ctx.job) ctx.job.ensureActive();
    return value;
  }
  tryReceive() {
    if (this.buffer.length > 0) {
      const value = this.buffer.shift();
      this.promoteSender();
      return value;
    }
    if (this.sendWaiters.length > 0) {
      const sender = this.sendWaiters.shift();
      sender.off();
      sender.resolve(UNIT);
      return sender.value;
    }
    return null;
  }
  close(cause = null) {
    if (this.closed) return false;
    this.closed = true;
    this.closeCause = cause;
    const senders = this.sendWaiters.splice(0);
    for (const sender of senders) {
      sender.off();
      sender.reject(this.closedError("send"));
    }
    if (this.buffer.length === 0) {
      const receivers = this.recvWaiters.splice(0);
      for (const receiver of receivers) {
        receiver.off();
        receiver.reject(this.closedError("receive"));
      }
    }
    return true;
  }
  cancel(cause = null) {
    return this.close(cause ?? new CancellationException("Channel was cancelled"));
  }
}

class StopFlow extends Error {
  constructor() { super("stop flow"); this.isStopFlow = true; }
}

export class Flow {
  constructor(collectFn) {
    this.__kotlinType = "Flow";
    this.collectFn = collectFn;
  }
  kotlinToString() { return "Flow"; }
  async collect(collector, ctx = null) {
    if (ctx && ctx.job) ctx.job.ensureActive();
    const emit = async (value) => {
      if (ctx && ctx.job) ctx.job.ensureActive();
      await collector(value);
    };
    try {
      await this.collectFn(emit, ctx);
    } catch (err) {
      if (err && err.isStopFlow) return UNIT;
      throw err;
    }
    return UNIT;
  }
  map(transform) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      await upstream.collect(async (v) => emit(await transform(v, ctx)), ctx);
    });
  }
  filter(predicate) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      await upstream.collect(async (v) => {
        if (await predicate(v, ctx)) await emit(v);
      }, ctx);
    });
  }
  onEach(action) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      await upstream.collect(async (v) => {
        await action(v, ctx);
        await emit(v);
      }, ctx);
    });
  }
  take(count) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      if (count <= 0) return;
      let seen = 0;
      await upstream.collect(async (v) => {
        seen++;
        await emit(v);
        if (seen >= count) throw new StopFlow();
      }, ctx);
    });
  }
  drop(count) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      let seen = 0;
      await upstream.collect(async (v) => {
        seen++;
        if (seen > count) await emit(v);
      }, ctx);
    });
  }
  transform(fn) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      await upstream.collect(async (v) => {
        await fn(v, emit, ctx);
      }, ctx);
    });
  }
  catchFlow(handler) {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      try {
        await upstream.collect(emit, ctx);
      } catch (err) {
        if (isCancellation(err)) throw err;
        await handler(err, emit, ctx);
      }
    });
  }
  distinctUntilChanged() {
    const upstream = this;
    return new Flow(async (emit, ctx) => {
      let hasPrev = false;
      let prev = null;
      await upstream.collect(async (v) => {
        if (!hasPrev || !kotlinEquals(prev, v)) {
          hasPrev = true;
          prev = v;
          await emit(v);
        }
      }, ctx);
    });
  }
}

export class MutableStateFlow extends Flow {
  constructor(initial) {
    super(async (emit, ctx) => {
      let current = this._value;
      await emit(current);
      for (;;) {
        const next = await this.waitForChange(current, ctx);
        current = next;
        await emit(current);
      }
    });
    this.__kotlinType = "MutableStateFlow";
    this._value = initial;
    this.waiters = new Set();
  }
  get value() { return this._value; }
  set value(v) {
    if (kotlinEquals(this._value, v)) return;
    this._value = v;
    for (const waiter of [...this.waiters]) waiter(v);
  }
  tryEmit(v) {
    this.value = v;
    return true;
  }
  update(fn) {
    this.value = fn(this._value);
    return UNIT;
  }
  waitForChange(previous, ctx) {
    return new Promise((resolve, reject) => {
      const waiter = (v) => {
        cleanup();
        resolve(v);
      };
      const cleanup = () => {
        this.waiters.delete(waiter);
        if (off) off();
      };
      let off = null;
      this.waiters.add(waiter);
      if (ctx && ctx.job) {
        off = ctx.job.onCancel((cause) => {
          cleanup();
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
      if (!kotlinEquals(previous, this._value)) waiter(this._value);
    });
  }
  kotlinToString() { return `MutableStateFlow(value=${formatValue(this._value)})`; }
}

export class Mutex {
  constructor() {
    this.__kotlinType = "Mutex";
    this.locked = false;
    this.owner = null;
    this.waiters = [];
  }
  get isLocked() { return this.locked; }
  kotlinToString() { return `Mutex(locked=${this.locked})`; }
  tryLock(owner = null) {
    if (this.locked) return false;
    this.locked = true;
    this.owner = owner;
    return true;
  }
  async lock(ctx = null, owner = null) {
    if (ctx && ctx.job) ctx.job.ensureActive();
    if (!this.locked) {
      this.locked = true;
      this.owner = owner;
      return UNIT;
    }
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject, owner, off: () => {} };
      this.waiters.push(waiter);
      if (ctx && ctx.job) {
        waiter.off = ctx.job.onCancel((cause) => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
    });
    return UNIT;
  }
  unlock(owner = null) {
    if (!this.locked) throw kotlinException("IllegalStateException", "Mutex is not locked");
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.off();
      this.owner = waiter.owner;
      waiter.resolve(UNIT);
    } else {
      this.locked = false;
      this.owner = null;
    }
    return UNIT;
  }
  async withLock(ctx, fn) {
    await this.lock(ctx);
    try {
      return await fn();
    } finally {
      this.unlock();
    }
  }
}

export class Semaphore {
  constructor(permits) {
    if (!Number.isInteger(permits) || permits < 0) {
      throw kotlinException("IllegalArgumentException", `Semaphore permits must be non-negative: ${permits}`);
    }
    this.__kotlinType = "Semaphore";
    this.available = permits;
    this.waiters = [];
  }
  get availablePermits() { return this.available; }
  kotlinToString() { return `Semaphore(availablePermits=${this.available})`; }
  tryAcquire() {
    if (this.available <= 0) return false;
    this.available--;
    return true;
  }
  async acquire(ctx = null) {
    if (ctx && ctx.job) ctx.job.ensureActive();
    if (this.available > 0 && this.waiters.length === 0) {
      this.available--;
      return UNIT;
    }
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject, off: () => {} };
      this.waiters.push(waiter);
      if (ctx && ctx.job) {
        waiter.off = ctx.job.onCancel((cause) => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(cause instanceof CancellationException ? cause : new CancellationException());
        });
      }
    });
    return UNIT;
  }
  release() {
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.off();
      waiter.resolve(UNIT);
    } else {
      this.available++;
    }
    return UNIT;
  }
  async withPermit(ctx, fn) {
    await this.acquire(ctx);
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

export const Dispatchers = Object.freeze({
  __kotlinType: "Dispatchers",
  Main: Object.freeze({ __kotlinType: "CoroutineDispatcher", name: "Main", kotlinToString: () => "Dispatchers.Main" }),
  IO: Object.freeze({ __kotlinType: "CoroutineDispatcher", name: "IO", kotlinToString: () => "Dispatchers.IO" }),
  Default: Object.freeze({ __kotlinType: "CoroutineDispatcher", name: "Default", kotlinToString: () => "Dispatchers.Default" }),
  Unconfined: Object.freeze({ __kotlinType: "CoroutineDispatcher", name: "Unconfined", kotlinToString: () => "Dispatchers.Unconfined" }),
  kotlinToString: () => "Dispatchers",
});
