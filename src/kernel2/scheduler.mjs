// MLFQ scheduler: demotion on quantum exhaustion, periodic priority boost,
// sleep queue, aging, and per-task accounting. Tasks are duck-typed process
// objects with at least {pid}; scheduler fields live under task.sched.
import { PROCESS_STATES, clamp, fail } from './constants.mjs';

export const DEFAULT_QUANTA = [4, 8, 16, 32];
export const DEFAULT_ALLOTMENTS = [4, 16, 48, 128];

export function initSched(task, { level = 0, nice = 0 } = {}) {
  task.sched = {
    level, nice: clamp(nice, -20, 19), quantumUsed: 0, allotmentUsed: 0,
    runtime: 0, waitTime: 0, enqueuedAt: 0, lastRunAt: null,
    wakeAt: null, boostCount: 0, demotions: 0, promotions: 0,
    yields: 0, slices: 0, contextSwitches: 0,
  };
  return task;
}

export class MLFQScheduler {
  constructor({ levels = 4, quanta = DEFAULT_QUANTA, allotments = DEFAULT_ALLOTMENTS,
    boostInterval = 200, agingThreshold = 100 } = {}) {
    if (!Number.isInteger(levels) || levels <= 0) fail('EINVAL', 'scheduler levels');
    this.levels = levels;
    this.quanta = Array.from({ length: levels }, (_, i) => quanta[i] ?? quanta[quanta.length - 1] * 2 ** i);
    this.allotments = Array.from({ length: levels },
      (_, i) => allotments[i] ?? allotments[allotments.length - 1] * 2);
    this.boostInterval = boostInterval;
    this.agingThreshold = agingThreshold;
    this.queues = Array.from({ length: levels }, () => []);
    this.sleepers = []; // {task, wakeAt}
    this.current = null;
    this.now = 0;
    this.lastBoostAt = 0;
    this.contextSwitches = 0;
    this.idleTicks = 0;
    this.busyTicks = 0;
    this.boosts = 0;
    this.completed = [];
  }
  _ensure(task) { if (!task.sched) initSched(task); return task; }
  get runnableCount() { return this.queues.reduce((n, q) => n + q.length, 0); }
  get loadAverage() { return this.runnableCount + (this.current ? 1 : 0); }
  enqueue(task, { level = null, front = false } = {}) {
    this._ensure(task);
    this.remove(task);
    const target = clamp(level ?? task.sched.level, 0, this.levels - 1);
    task.sched.level = target;
    task.sched.quantumUsed = 0;
    task.sched.enqueuedAt = this.now;
    if (task.state === PROCESS_STATES.BLOCKED || task.state === PROCESS_STATES.NEW
      || !task.state) task.state = PROCESS_STATES.READY;
    if (front) this.queues[target].unshift(task);
    else this.queues[target].push(task);
    return task;
  }
  remove(task) {
    let removed = false;
    for (const queue of this.queues) {
      const index = queue.indexOf(task);
      if (index >= 0) { queue.splice(index, 1); removed = true; }
    }
    this.sleepers = this.sleepers.filter((s) => s.task !== task);
    if (this.current === task) this.current = null;
    return removed;
  }
  contains(task) {
    return this.current === task || this.queues.some((q) => q.includes(task));
  }
  sleep(task, ticks) {
    if (!Number.isInteger(ticks) || ticks < 0) fail('EINVAL', 'sleep ticks');
    this.remove(task);
    task.state = PROCESS_STATES.BLOCKED;
    task.sched.wakeAt = this.now + ticks;
    this.sleepers.push({ task, wakeAt: task.sched.wakeAt });
    return task.sched.wakeAt;
  }
  block(task) {
    this.remove(task);
    task.state = PROCESS_STATES.BLOCKED;
    return task;
  }
  wake(task, { front = false } = {}) {
    this.sleepers = this.sleepers.filter((s) => s.task !== task);
    task.sched.wakeAt = null;
    if (task.waitChannel) task.waitChannel = null;
    // Interactive wakeup: a task that blocked voluntarily keeps its level,
    // and goes to the front so IO-bound work feels responsive.
    return this.enqueue(task, { front });
  }
  yield(task = this.current) {
    if (!task) return null;
    task.sched.yields++;
    if (this.current === task) this.current = null;
    // Yielding does not demote, but goes behind peers at the same level.
    return this.enqueue(task);
  }
  _pickNext() {
    for (let level = 0; level < this.levels; level++) {
      if (this.queues[level].length) return this.queues[level].shift();
    }
    return null;
  }
  _accountWait() {
    for (const queue of this.queues) {
      for (const task of queue) task.sched.waitTime++;
    }
  }
  _age() {
    // Promote tasks starved at low levels for too long (between boosts).
    for (let level = this.levels - 1; level > 0; level--) {
      const staying = [];
      for (const task of this.queues[level]) {
        if (this.now - task.sched.enqueuedAt >= this.agingThreshold) {
          task.sched.level = level - 1;
          task.sched.promotions++;
          task.sched.enqueuedAt = this.now;
          this.queues[level - 1].push(task);
        } else staying.push(task);
      }
      this.queues[level] = staying;
    }
  }
  boost() {
    const moved = [];
    for (let level = 1; level < this.levels; level++) {
      for (const task of this.queues[level]) {
        task.sched.level = 0;
        task.sched.allotmentUsed = 0;
        task.sched.quantumUsed = 0;
        task.sched.boostCount++;
        task.sched.enqueuedAt = this.now;
        moved.push(task);
      }
      this.queues[level] = [];
    }
    this.queues[0].push(...moved);
    if (this.current) {
      this.current.sched.level = 0;
      this.current.sched.allotmentUsed = 0;
      this.current.sched.boostCount++;
    }
    this.boosts++;
    this.lastBoostAt = this.now;
    return moved.length;
  }
  _wakeSleepers() {
    const due = this.sleepers.filter((s) => s.wakeAt <= this.now);
    this.sleepers = this.sleepers.filter((s) => s.wakeAt > this.now);
    for (const { task } of due) {
      task.sched.wakeAt = null;
      if (task.waitChannel) task.waitChannel = null;
      this.enqueue(task);
    }
    return due.map((s) => s.task);
  }
  // Advance one tick. Returns the task that should run this tick (or null).
  tick() {
    this.now++;
    this._wakeSleepers();
    if (this.boostInterval > 0 && this.now - this.lastBoostAt >= this.boostInterval) {
      this.boost();
    }
    this._age();
    this._accountWait();
    if (this.current) {
      const sched = this.current.sched;
      sched.runtime++;
      sched.quantumUsed++;
      sched.allotmentUsed++;
      this.busyTicks++;
      const quantum = this.quanta[sched.level];
      const allotment = this.allotments[sched.level];
      if (sched.allotmentUsed >= allotment && sched.level < this.levels - 1) {
        // Used its whole allotment at this level (even across yields): demote.
        // This is the classic anti-gaming rule.
        sched.level++;
        sched.demotions++;
        sched.allotmentUsed = 0;
        const task = this.current;
        this.current = null;
        this.enqueue(task);
      } else if (sched.quantumUsed >= quantum) {
        const task = this.current;
        this.current = null;
        this.enqueue(task); // round-robin within the level
      }
    }
    if (!this.current) {
      const next = this._pickNext();
      if (next) {
        // Nice value nudges effective priority for the pick already made by
        // queue order; record the switch and start its slice.
        if (next.state === PROCESS_STATES.STOPPED
          || next.state === PROCESS_STATES.ZOMBIE
          || next.state === PROCESS_STATES.DEAD) {
          return this.tick();
        }
        this.current = next;
        next.state = PROCESS_STATES.RUNNING;
        next.sched.quantumUsed = 0;
        next.sched.slices++;
        next.sched.contextSwitches++;
        next.sched.lastRunAt = this.now;
        this.contextSwitches++;
      } else {
        this.idleTicks++;
      }
    }
    return this.current;
  }
  run(ticks, runTask = null) {
    const trace = [];
    for (let i = 0; i < ticks; i++) {
      const task = this.tick();
      trace.push(task ? task.pid : 0);
      if (task && runTask) {
        const result = runTask(task, this.now);
        if (result === 'exit' || result === 'block') {
          if (this.current === task) this.current = null;
          if (result === 'exit') this.completed.push(task);
        } else if (result === 'yield') {
          this.yield(task);
        }
      }
      if (!task && this.runnableCount === 0 && this.sleepers.length === 0) break;
    }
    return trace;
  }
  setNice(task, nice) {
    this._ensure(task);
    task.sched.nice = clamp(nice, -20, 19);
    // Very negative nice pulls a task up a level; positive pushes it down.
    if (task.sched.nice <= -10 && task.sched.level > 0) task.sched.level--;
    if (task.sched.nice >= 10 && task.sched.level < this.levels - 1) task.sched.level++;
    if (this.queues.some((q) => q.includes(task))) this.enqueue(task);
    return task.sched.nice;
  }
  queueSnapshot() {
    return this.queues.map((queue, level) => ({
      level, quantum: this.quanta[level], allotment: this.allotments[level],
      pids: queue.map((t) => t.pid),
    }));
  }
  stats() {
    return {
      now: this.now, levels: this.levels, quanta: [...this.quanta],
      runnable: this.runnableCount, sleeping: this.sleepers.length,
      currentPid: this.current ? this.current.pid : null,
      contextSwitches: this.contextSwitches, idleTicks: this.idleTicks,
      busyTicks: this.busyTicks,
      utilization: this.now === 0 ? 0 : Number((this.busyTicks / this.now).toFixed(4)),
      boosts: this.boosts, completed: this.completed.length,
      queues: this.queueSnapshot(),
    };
  }
}
export function createScheduler(options) { return new MLFQScheduler(options); }
