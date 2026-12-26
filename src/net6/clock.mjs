export class VirtualClock {
  constructor(startMs = 0) {
    this.nowMs = startMs;
    this.timers = new Map();
    this.nextId = 1;
    this.seq = 0;
  }
  now() {
    return this.nowMs;
  }
  setTimeout(fn, delayMs) {
    const id = this.nextId++;
    this.timers.set(id, { id, fn, fireAt: this.nowMs + delayMs, seq: this.seq++ });
    return id;
  }
  clearTimeout(id) {
    return this.timers.delete(id);
  }
  get pending() {
    return this.timers.size;
  }
  nextFireAt() {
    let best = null;
    for (const timer of this.timers.values()) {
      if (best === null || timer.fireAt < best) best = timer.fireAt;
    }
    return best;
  }
  advance(ms) {
    if (ms < 0) throw new Error("cannot advance clock backwards");
    const target = this.nowMs + ms;
    let fired = 0;
    for (;;) {
      let earliest = null;
      for (const timer of this.timers.values()) {
        if (timer.fireAt > target) continue;
        if (!earliest || timer.fireAt < earliest.fireAt ||
            (timer.fireAt === earliest.fireAt && timer.seq < earliest.seq)) {
          earliest = timer;
        }
      }
      if (!earliest) break;
      this.timers.delete(earliest.id);
      this.nowMs = earliest.fireAt;
      earliest.fn();
      fired++;
      if (fired > 100000) throw new Error("too many timers fired in one advance");
    }
    this.nowMs = target;
    return fired;
  }
  advanceTo(timeMs) {
    if (timeMs < this.nowMs) throw new Error("cannot advance clock backwards");
    return this.advance(timeMs - this.nowMs);
  }
  runAll(maxMs = 3600000) {
    const deadline = this.nowMs + maxMs;
    let fired = 0;
    while (this.timers.size > 0) {
      const next = this.nextFireAt();
      if (next === null || next > deadline) break;
      fired += this.advance(next - this.nowMs);
    }
    return fired;
  }
  clearAll() {
    this.timers.clear();
  }
}
export class Timer {
  constructor(clock, name, onFire) {
    this.clock = clock;
    this.name = name;
    this.onFire = onFire;
    this.id = null;
    this.deadline = null;
    this.duration = null;
  }
  get running() {
    return this.id !== null;
  }
  start(durationMs) {
    this.stop();
    this.duration = durationMs;
    this.deadline = this.clock.now() + durationMs;
    this.id = this.clock.setTimeout(() => {
      this.id = null;
      this.deadline = null;
      this.onFire(this.name);
    }, durationMs);
    return this;
  }
  stop() {
    if (this.id !== null) {
      this.clock.clearTimeout(this.id);
      this.id = null;
      this.deadline = null;
    }
    return this;
  }
  remaining() {
    if (this.deadline === null) return null;
    return Math.max(0, this.deadline - this.clock.now());
  }
}
export const TIMER_DEFAULTS = {
  T1: 500,
  T2: 4000,
  T4: 5000,
  get timerB() { return 64 * this.T1; },
  get timerF() { return 64 * this.T1; },
  get timerH() { return 64 * this.T1; },
  get timerJ() { return 64 * this.T1; },
  get timerD() { return 32000; },
  get timerI() { return this.T4; },
  get timerK() { return this.T4; },
  get timerL() { return 64 * this.T1; },
  get timerM() { return 64 * this.T1; },
  get timerC() { return 180000; },
};
