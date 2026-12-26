import { PawChan } from "./channel.mjs";
import { zeroValue } from "./values.mjs";
export class PawPanic extends Error {
  constructor(value) {
    super(typeof value === "string" ? value : `panic: ${String(value?.message ?? value)}`);
    this.name = "PawPanic";
    this.value = value;
    this.isPawPanic = true;
  }
}
export class DeadlockError extends Error {
  constructor(blocked) {
    super(`fatal error: all goroutines are asleep - deadlock! blocked: ${blocked.join(", ")}`);
    this.name = "DeadlockError";
    this.blocked = blocked;
    this.isDeadlock = true;
  }
}
export class Goroutine {
  constructor(id, gen, name, parentId) {
    this.id = id;
    this.gen = gen;
    this.name = name;
    this.parentId = parentId;
    this.state = "ready";
    this.wakeValue = undefined;
    this.pendingThrow = null;
    this.result = undefined;
    this.error = null;
    this.blockedOn = "";
    this.steps = 0;
    this.spawnedAt = 0;
  }
  describe() {
    return `goroutine ${this.id} (${this.name}) ${this.state}${this.blockedOn ? ` on ${this.blockedOn}` : ""}`;
  }
}
export class Runtime {
  constructor(options = {}) {
    this.options = options;
    this.virtualTime = 0;
    this.goroutines = new Map();
    this.ready = [];
    this.nextGoroutineId = 1;
    this.seq = 0;
    this.timers = [];
    this.output = [];
    this.race = options.race ?? null;
    this.maxSteps = options.maxSteps ?? 4000000;
    this.totalSteps = 0;
    this.current = null;
    this.mainId = null;
    this.rngState = (options.seed ?? 123456789) >>> 0;
    this.selectChoices = 0;
    this.deadlock = null;
    this.panicked = null;
    this.onOutput = options.onOutput ?? null;
    this.typeEnv = options.typeEnv ?? null;
    this.spawnCount = 0;
    this.completedCount = 0;
  }
  rng() {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }
  print(text) {
    this.output.push(text);
    if (this.onOutput) this.onOutput(text);
  }
  outputText() {
    return this.output.join("");
  }
  synchronize(reason) {
    if (this.race) this.race.synchronize(reason);
  }
  spawn(gen, name = "goroutine", parentId = null) {
    const id = this.nextGoroutineId++;
    const g = new Goroutine(id, gen, name, parentId ?? (this.current ? this.current.id : null));
    g.spawnedAt = this.virtualTime;
    this.goroutines.set(id, g);
    this.ready.push(g);
    this.spawnCount++;
    this.synchronize("spawn");
    return g;
  }
  currentId() {
    return this.current ? this.current.id : 0;
  }
  wake(g, value = undefined) {
    if (!g || g.state === "done") return;
    g.state = "ready";
    g.wakeValue = value;
    g.blockedOn = "";
    if (!this.ready.includes(g)) this.ready.push(g);
  }
  block(g, description) {
    g.state = "blocked";
    g.blockedOn = description;
  }
  addTimer(entry) {
    entry.id = ++this.seq;
    entry.stopped = false;
    this.timers.push(entry);
    return entry;
  }
  sleepTimer(g, ms) {
    return this.addTimer({ kind: "sleep", deadline: this.virtualTime + ms, goroutine: g });
  }
  afterTimer(chan, ms) {
    const timer = { kind: "timer", deadline: this.virtualTime + ms, chan };
    this.addTimer(timer);
    return timer;
  }
  tickerTimer(ticker) {
    const timer = { kind: "ticker", deadline: ticker.next, ticker, chan: ticker.chan };
    this.addTimer(timer);
    ticker.timerEntry = timer;
    return timer;
  }
  stopTimerEntry(entry) {
    if (!entry) return false;
    if (entry.stopped || entry.fired) return false;
    entry.stopped = true;
    return true;
  }
  nextTimerDeadline() {
    let best = null;
    for (const t of this.timers) {
      if (t.stopped || t.fired) continue;
      if (t.kind === "ticker" && t.ticker.stopped) continue;
      if (best === null || t.deadline < best) best = t.deadline;
    }
    return best;
  }
  fireTimers() {
    const deadline = this.nextTimerDeadline();
    if (deadline === null) return false;
    if (deadline > this.virtualTime) this.virtualTime = deadline;
    const due = this.timers.filter((t) => !t.stopped && !t.fired && t.deadline <= this.virtualTime);
    for (const t of due) {
      if (t.kind === "sleep") {
        t.fired = true;
        this.synchronize("sleep");
        this.wake(t.goroutine, this.virtualTime);
      } else if (t.kind === "timer") {
        t.fired = true;
        this.deliverToChan(t.chan, this.virtualTime);
      } else if (t.kind === "ticker") {
        t.fired = true;
        if (!t.ticker.stopped) {
          t.ticker.ticks++;
          this.deliverToChan(t.chan, this.virtualTime);
          t.ticker.next = this.virtualTime + t.ticker.period;
          this.tickerTimer(t.ticker);
        }
      }
    }
    this.timers = this.timers.filter((t) => !t.fired && !t.stopped);
    return true;
  }
  deliverToChan(chan, value) {
    const waiter = chan.firstRecvWaiter();
    if (waiter) {
      this.completeRecvWaiter(chan, waiter, value, true);
      return true;
    }
    if (chan.hasSpace) {
      chan.buffer.push(value);
      chan.totalSent++;
      return true;
    }
    return false;
  }
  removeSelectWaiters(g) {
    for (const other of this.goroutines.values()) void other;
    for (const chan of this.allChans ?? []) chan.removeWaitersFor(g);
  }
  cleanupWaiters(g, chans) {
    for (const chan of chans) chan.removeWaitersFor(g);
  }
  completeRecvWaiter(chan, waiter, value, ok) {
    const chans = waiter.selectChans ?? [chan];
    this.cleanupWaiters(waiter.goroutine, chans);
    chan.totalReceived++;
    this.synchronize("chan recv");
    if (waiter.selectChans) {
      this.wake(waiter.goroutine, { index: waiter.selectIndex, value, ok });
    } else {
      this.wake(waiter.goroutine, { value, ok });
    }
  }
  completeSendWaiter(chan, waiter) {
    const chans = waiter.selectChans ?? [chan];
    this.cleanupWaiters(waiter.goroutine, chans);
    chan.totalSent++;
    this.synchronize("chan send");
    if (waiter.selectChans) this.wake(waiter.goroutine, { index: waiter.selectIndex, value: null, ok: true });
    else this.wake(waiter.goroutine, { ok: true });
  }
  trySend(g, chan, value) {
    if (chan.closed) throw new PawPanic("send on closed channel");
    const receiver = chan.firstRecvWaiter();
    if (receiver) {
      chan.totalSent++;
      this.completeRecvWaiter(chan, receiver, value, true);
      return true;
    }
    if (chan.hasSpace) {
      chan.buffer.push(value);
      chan.totalSent++;
      this.synchronize("chan send buffered");
      return true;
    }
    return false;
  }
  tryRecv(chan) {
    if (chan.hasData) {
      const value = chan.buffer.shift();
      chan.totalReceived++;
      const sender = chan.firstSendWaiter();
      if (sender) {
        const sentValue = sender.value;
        this.completeSendWaiter(chan, sender);
        if (chan.hasSpace) chan.buffer.push(sentValue);
        else {
          const receiver = chan.firstRecvWaiter();
          if (receiver) this.completeRecvWaiter(chan, receiver, sentValue, true);
          else chan.buffer.push(sentValue);
        }
      }
      this.synchronize("chan recv buffered");
      return { ready: true, value, ok: true };
    }
    const sender = chan.firstSendWaiter();
    if (sender) {
      const value = sender.value;
      this.completeSendWaiter(chan, sender);
      chan.totalReceived++;
      return { ready: true, value, ok: true };
    }
    if (chan.closed) {
      return { ready: true, value: zeroValue(chan.elemType, this.typeEnv), ok: false };
    }
    return { ready: false };
  }
  closeChan(chan) {
    if (chan.closed) throw new PawPanic("close of closed channel");
    chan.closed = true;
    this.synchronize("close");
    const waiters = [...chan.waiters];
    for (const waiter of waiters) {
      if (waiter.kind === "recv") {
        if (chan.hasData) continue;
        this.completeRecvWaiter(chan, waiter, zeroValue(chan.elemType, this.typeEnv), false);
      } else if (waiter.kind === "send") {
        const chans = waiter.selectChans ?? [chan];
        this.cleanupWaiters(waiter.goroutine, chans);
        waiter.goroutine.pendingThrow = new PawPanic("send on closed channel");
        this.wake(waiter.goroutine, undefined);
      }
    }
  }
  unlockMutex(mu) {
    if (!mu.locked) throw new PawPanic("sync: unlock of unlocked mutex");
    this.synchronize("mutex unlock");
    const next = mu.queue.shift();
    if (next) {
      mu.locked = true;
      mu.owner = next.goroutine.id;
      this.wake(next.goroutine, true);
    } else {
      mu.locked = false;
      mu.owner = null;
    }
  }
  rwUnlock(mu, isRead) {
    this.synchronize("rwmutex unlock");
    if (isRead) {
      mu.readers = Math.max(0, mu.readers - 1);
    } else {
      if (!mu.writer) throw new PawPanic("sync: RUnlock of unlocked RWMutex");
      mu.writer = false;
      mu.writerOwner = null;
    }
    this.pumpRWQueue(mu);
  }
  pumpRWQueue(mu) {
    while (mu.queue.length) {
      const head = mu.queue[0];
      if (head.mode === "write") {
        if (!mu.canWrite()) return;
        mu.queue.shift();
        mu.writer = true;
        mu.writerOwner = head.goroutine.id;
        this.wake(head.goroutine, true);
        return;
      }
      if (mu.writer) return;
      mu.queue.shift();
      mu.readers++;
      this.wake(head.goroutine, true);
    }
  }
  wgDone(wg) {
    const counter = wg.done();
    this.synchronize("waitgroup done");
    if (counter === 0) {
      const waiters = wg.waiters.splice(0);
      for (const g of waiters) this.wake(g, true);
    }
  }
  condSignal(cond) {
    this.synchronize("cond signal");
    const waiter = cond.waiters.shift();
    if (waiter) this.reacquireCondLocker(waiter);
  }
  condBroadcast(cond) {
    this.synchronize("cond broadcast");
    const waiters = cond.waiters.splice(0);
    for (const waiter of waiters) this.reacquireCondLocker(waiter);
  }
  reacquireCondLocker(waiter) {
    const mu = waiter.locker;
    if (!mu) {
      this.wake(waiter.goroutine, true);
      return;
    }
    if (mu.tag === "sync.RWMutex") {
      if (mu.canWrite()) {
        mu.writer = true;
        mu.writerOwner = waiter.goroutine.id;
        this.wake(waiter.goroutine, true);
      } else {
        mu.queue.push({ goroutine: waiter.goroutine, mode: "write", cond: true });
        waiter.goroutine.blockedOn = "cond reacquire RWMutex";
      }
      return;
    }
    if (!mu.locked) {
      mu.locked = true;
      mu.owner = waiter.goroutine.id;
      this.wake(waiter.goroutine, true);
    } else {
      mu.queue.push({ goroutine: waiter.goroutine, cond: true });
      waiter.goroutine.blockedOn = "cond reacquire Mutex";
    }
  }
  wakeOnce(once) {
    const waiters = once.waiters.splice(0);
    for (const g of waiters) this.wake(g, true);
  }
  cancelContext(ctx, err) {
    if (ctx.cancelled) return;
    ctx.cancelled = true;
    if (err) ctx.err = err;
    this.synchronize("context cancel");
    if (!ctx.doneChan.closed) this.closeChan(ctx.doneChan);
    for (const child of [...ctx.children]) this.cancelContext(child, err);
  }
  handleEffect(g, effect) {
    if (!effect || typeof effect !== "object") {
      this.wake(g, undefined);
      return;
    }
    switch (effect.type) {
      case "tick":
      case "yield": {
        this.ready.push(g);
        g.state = "ready";
        return;
      }
      case "sleep": {
        if (effect.ms <= 0) {
          this.ready.push(g);
          g.state = "ready";
          g.wakeValue = this.virtualTime;
        } else {
          this.block(g, `sleep ${effect.ms}ms`);
          this.sleepTimer(g, effect.ms);
        }
        return;
      }
      case "send": {
        const chan = effect.chan;
        if (chan === null) {
          this.block(g, "send on nil channel");
          return;
        }
        if (!(chan instanceof PawChan)) throw new PawPanic("send on non-channel");
        if (this.trySend(g, chan, effect.value)) {
          g.state = "ready";
          g.wakeValue = { ok: true };
          this.ready.push(g);
        } else {
          this.block(g, `send on ${chan.describe()}`);
          chan.waiters.push({ seq: ++this.seq, goroutine: g, kind: "send", value: effect.value });
        }
        return;
      }
      case "recv": {
        const chan = effect.chan;
        if (chan === null) {
          this.block(g, "recv on nil channel");
          return;
        }
        if (!(chan instanceof PawChan)) throw new PawPanic("receive from non-channel");
        const result = this.tryRecv(chan);
        if (result.ready) {
          g.state = "ready";
          g.wakeValue = { value: result.value, ok: result.ok };
          this.ready.push(g);
        } else {
          this.block(g, `recv on ${chan.describe()}`);
          chan.waiters.push({ seq: ++this.seq, goroutine: g, kind: "recv" });
        }
        return;
      }
      case "select": {
        this.handleSelect(g, effect);
        return;
      }
      case "lock": {
        const mu = effect.mutex;
        if (mu.tag === "sync.RWMutex") {
          if (effect.mode === "read" && mu.canRead()) {
            mu.readers++;
            this.synchronize("rlock");
            g.state = "ready";
            g.wakeValue = true;
            this.ready.push(g);
          } else if (effect.mode === "write" && mu.canWrite()) {
            mu.writer = true;
            mu.writerOwner = g.id;
            this.synchronize("lock");
            g.state = "ready";
            g.wakeValue = true;
            this.ready.push(g);
          } else {
            this.block(g, `${effect.mode} lock RWMutex`);
            mu.queue.push({ goroutine: g, mode: effect.mode });
          }
          return;
        }
        if (!mu.locked) {
          mu.locked = true;
          mu.owner = g.id;
          this.synchronize("lock");
          g.state = "ready";
          g.wakeValue = true;
          this.ready.push(g);
        } else {
          this.block(g, "lock Mutex");
          mu.queue.push({ goroutine: g });
        }
        return;
      }
      case "waitgroup": {
        const wg = effect.wg;
        if (wg.counter === 0) {
          g.state = "ready";
          g.wakeValue = true;
          this.ready.push(g);
        } else {
          this.block(g, `WaitGroup counter=${wg.counter}`);
          wg.waiters.push(g);
        }
        return;
      }
      case "condWait": {
        const cond = effect.cond;
        const locker = cond.locker;
        this.block(g, "Cond.Wait");
        cond.waiters.push({ goroutine: g, locker });
        if (locker) {
          if (locker.tag === "sync.RWMutex") this.rwUnlock(locker, false);
          else this.unlockMutex(locker);
        }
        return;
      }
      case "onceWait": {
        const once = effect.once;
        if (once.done) {
          g.state = "ready";
          g.wakeValue = true;
          this.ready.push(g);
        } else {
          this.block(g, "Once.Do");
          once.waiters.push(g);
        }
        return;
      }
      default: {
        g.state = "ready";
        g.wakeValue = effect.value;
        this.ready.push(g);
      }
    }
  }
  handleSelect(g, effect) {
    const readyCases = [];
    effect.cases.forEach((c, index) => {
      if (!c.chan) return;
      if (c.kind === "recv" && c.chan.canRecv()) readyCases.push(index);
      if (c.kind === "send" && c.chan.canSend()) readyCases.push(index);
    });
    if (readyCases.length) {
      const pick = readyCases[Math.floor(this.rng() * readyCases.length)];
      this.selectChoices++;
      const chosen = effect.cases[pick];
      if (chosen.kind === "recv") {
        const result = this.tryRecv(chosen.chan);
        g.state = "ready";
        g.wakeValue = { index: pick, value: result.value, ok: result.ok };
        this.ready.push(g);
      } else {
        if (chosen.chan.closed) throw new PawPanic("send on closed channel");
        this.trySend(g, chosen.chan, chosen.value);
        g.state = "ready";
        g.wakeValue = { index: pick, value: null, ok: true };
        this.ready.push(g);
      }
      return;
    }
    if (effect.hasDefault) {
      g.state = "ready";
      g.wakeValue = { index: -1, value: null, ok: false };
      this.ready.push(g);
      return;
    }
    if (!effect.cases.length) {
      this.block(g, "select{}");
      return;
    }
    this.block(g, `select on ${effect.cases.length} cases`);
    const chans = effect.cases.map((c) => c.chan).filter(Boolean);
    effect.cases.forEach((c, index) => {
      if (!c.chan) return;
      c.chan.waiters.push({
        seq: ++this.seq,
        goroutine: g,
        kind: c.kind,
        value: c.value,
        selectIndex: index,
        selectChans: chans,
      });
    });
  }
  blockedGoroutines() {
    return [...this.goroutines.values()].filter((g) => g.state === "blocked");
  }
  run(mainGen, mainName = "main") {
    const main = this.spawn(mainGen, mainName, null);
    this.mainId = main.id;
    while (true) {
      if (main.state === "done") break;
      if (!this.ready.length) {
        if (this.fireTimers()) continue;
        const blocked = this.blockedGoroutines();
        if (blocked.length) {
          this.deadlock = new DeadlockError(blocked.map((g) => g.describe()));
          throw this.deadlock;
        }
        break;
      }
      const g = this.ready.shift();
      if (g.state === "done") continue;
      g.state = "running";
      this.current = g;
      let result;
      try {
        if (g.pendingThrow) {
          const err = g.pendingThrow;
          g.pendingThrow = null;
          result = g.gen.throw(err);
        } else {
          result = g.gen.next(g.wakeValue);
        }
        g.wakeValue = undefined;
      } catch (err) {
        g.state = "done";
        g.error = err;
        this.completedCount++;
        this.current = null;
        if (g.id === this.mainId) throw err;
        this.panicked = err;
        throw err;
      }
      this.current = null;
      g.steps++;
      this.totalSteps++;
      if (this.totalSteps > this.maxSteps) {
        throw new Error(`step limit exceeded (${this.maxSteps}) - possible infinite loop`);
      }
      if (result.done) {
        g.state = "done";
        g.result = result.value;
        this.completedCount++;
        this.synchronize("goroutine done");
        continue;
      }
      try {
        this.handleEffect(g, result.value);
      } catch (err) {
        if (err && err.isPawPanic) {
          g.pendingThrow = err;
          g.state = "ready";
          this.ready.unshift(g);
        } else throw err;
      }
    }
    return {
      result: main.result,
      output: this.outputText(),
      virtualTime: this.virtualTime,
      goroutines: this.spawnCount,
      completed: this.completedCount,
      steps: this.totalSteps,
      blocked: this.blockedGoroutines().map((g) => g.describe()),
    };
  }
  stats() {
    return {
      virtualTime: this.virtualTime,
      spawned: this.spawnCount,
      completed: this.completedCount,
      steps: this.totalSteps,
      selectChoices: this.selectChoices,
      ready: this.ready.length,
      blocked: this.blockedGoroutines().length,
    };
  }
}
export function createRuntime(options) {
  return new Runtime(options);
}
