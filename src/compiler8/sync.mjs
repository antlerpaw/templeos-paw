import { allocId, PawError } from "./values.mjs";
import { PawChan } from "./channel.mjs";
export class PawWaitGroup {
  constructor() {
    this.tag = "sync.WaitGroup";
    this.id = allocId();
    this.counter = 0;
    this.waiters = [];
  }
  add(n) {
    this.counter += n;
    if (this.counter < 0) throw new Error("sync: negative WaitGroup counter");
    return this.counter;
  }
  done() {
    return this.add(-1);
  }
}
export class PawMutex {
  constructor() {
    this.tag = "sync.Mutex";
    this.id = allocId();
    this.locked = false;
    this.owner = null;
    this.queue = [];
  }
  tryLock(owner) {
    if (this.locked) return false;
    this.locked = true;
    this.owner = owner;
    return true;
  }
}
export class PawRWMutex {
  constructor() {
    this.tag = "sync.RWMutex";
    this.id = allocId();
    this.readers = 0;
    this.writer = false;
    this.writerOwner = null;
    this.queue = [];
  }
  canRead() {
    return !this.writer && !this.queue.some((q) => q.mode === "write");
  }
  canWrite() {
    return !this.writer && this.readers === 0;
  }
}
export class PawOnce {
  constructor() {
    this.tag = "sync.Once";
    this.id = allocId();
    this.done = false;
    this.running = false;
    this.waiters = [];
    this.calls = 0;
  }
}
export class PawCond {
  constructor(locker = null) {
    this.tag = "sync.Cond";
    this.id = allocId();
    this.locker = locker;
    this.waiters = [];
    this.generation = 0;
  }
}
export class PawContext {
  constructor(parent = null) {
    this.tag = "context.Context";
    this.id = allocId();
    this.parent = parent;
    this.doneChan = new PawChan(null, 0);
    this.cancelled = false;
    this.err = null;
    this.children = new Set();
    this.deadline = null;
    this.values = new Map();
    if (parent) parent.children.add(this);
  }
  isCancelled() {
    if (this.cancelled) return true;
    return this.parent ? this.parent.isCancelled() : false;
  }
  lookupValue(key) {
    if (this.values.has(key)) return this.values.get(key);
    return this.parent ? this.parent.lookupValue(key) : null;
  }
}
export class PawTimer {
  constructor(chan, deadline) {
    this.tag = "time.Timer";
    this.id = allocId();
    this.chan = chan;
    this.deadline = deadline;
    this.stopped = false;
    this.fired = false;
  }
}
export class PawTicker {
  constructor(chan, period, next) {
    this.tag = "time.Ticker";
    this.id = allocId();
    this.chan = chan;
    this.period = period;
    this.next = next;
    this.stopped = false;
    this.ticks = 0;
  }
}
export class PawStringBuilder {
  constructor() {
    this.tag = "strings.Builder";
    this.id = allocId();
    this.parts = [];
  }
  write(s) {
    this.parts.push(String(s));
    return String(s).length;
  }
  string() {
    return this.parts.join("");
  }
  reset() {
    this.parts = [];
  }
  get length() {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
}
export class PawBuffer {
  constructor() {
    this.tag = "bytes.Buffer";
    this.id = allocId();
    this.parts = [];
  }
  writeString(s) {
    this.parts.push(String(s));
    return String(s).length;
  }
  string() {
    return this.parts.join("");
  }
  reset() {
    this.parts = [];
  }
  get length() {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
}
export class PawAtomicInt {
  constructor(value = 0) {
    this.tag = "sync/atomic.Int64";
    this.id = allocId();
    this.value = value;
  }
  add(n) {
    this.value += n;
    return this.value;
  }
  load() {
    return this.value;
  }
  store(v) {
    this.value = v;
  }
  swap(v) {
    const old = this.value;
    this.value = v;
    return old;
  }
  compareAndSwap(oldV, newV) {
    if (this.value !== oldV) return false;
    this.value = newV;
    return true;
  }
}
export class PawPool {
  constructor() {
    this.tag = "sync.Pool";
    this.id = allocId();
    this.items = [];
    this.newFunc = null;
  }
  put(v) {
    if (v !== null && v !== undefined) this.items.push(v);
  }
  get() {
    return this.items.length ? this.items.pop() : null;
  }
}
export class PawMapSync {
  constructor() {
    this.tag = "sync.Map";
    this.id = allocId();
    this.entries = new Map();
  }
  keyOf(k) {
    return `${typeof k}:${String(k)}`;
  }
  store(k, v) {
    this.entries.set(this.keyOf(k), { key: k, value: v });
  }
  load(k) {
    const e = this.entries.get(this.keyOf(k));
    return e ? [e.value, true] : [null, false];
  }
  delete(k) {
    this.entries.delete(this.keyOf(k));
  }
  loadOrStore(k, v) {
    const [existing, ok] = this.load(k);
    if (ok) return [existing, true];
    this.store(k, v);
    return [v, false];
  }
}
export function makeWaitGroup() {
  return new PawWaitGroup();
}
export function makeMutex() {
  return new PawMutex();
}
export function makeRWMutex() {
  return new PawRWMutex();
}
export function makeOnce() {
  return new PawOnce();
}
export function makeCond(locker) {
  return new PawCond(locker);
}
export function backgroundContext() {
  return new PawContext(null);
}
export function contextError(ctx) {
  if (!ctx) return null;
  if (ctx.err) return ctx.err;
  if (ctx.isCancelled()) return new PawError("context canceled");
  return null;
}
export function isSyncTypeName(name) {
  return [
    "sync.WaitGroup", "sync.Mutex", "sync.RWMutex", "sync.Once",
    "sync.Cond", "sync.Pool", "sync.Map", "context.Context",
    "time.Timer", "time.Ticker", "strings.Builder", "bytes.Buffer",
  ].includes(name);
}
export function zeroSyncValue(name) {
  switch (name) {
    case "sync.WaitGroup": return new PawWaitGroup();
    case "sync.Mutex": return new PawMutex();
    case "sync.RWMutex": return new PawRWMutex();
    case "sync.Once": return new PawOnce();
    case "sync.Cond": return new PawCond(null);
    case "sync.Pool": return new PawPool();
    case "sync.Map": return new PawMapSync();
    case "strings.Builder": return new PawStringBuilder();
    case "bytes.Buffer": return new PawBuffer();
    case "sync/atomic.Int64": return new PawAtomicInt();
    case "atomic.Int64": return new PawAtomicInt();
    default: return null;
  }
}
