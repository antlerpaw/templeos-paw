// Futex wait queues: wait/wake/bitset/requeue with tick-based timeouts.
import { fail } from './constants.mjs';

let nextWaiterId = 1;

export class FutexWaiter {
  constructor({ pid, key, bitset, deadline, enqueuedAt }) {
    this.id = nextWaiterId++;
    this.pid = pid;
    this.key = key;
    this.bitset = bitset;
    this.deadline = deadline; // tick or Infinity
    this.enqueuedAt = enqueuedAt;
    this.state = 'waiting'; // waiting | woken | timed-out | requeued
    this.wokenAt = null;
  }
  waitTime(now) { return (this.wokenAt ?? now) - this.enqueuedAt; }
}

export class FutexTable {
  constructor() {
    this.queues = new Map(); // key -> FutexWaiter[]
    this.now = 0;
    this.waits = 0;
    this.wakes = 0;
    this.spuriousAvoided = 0; // EAGAIN returns when value already changed
    this.timeouts = 0;
    this.requeues = 0;
    this.maxQueueDepth = 0;
  }
  key(address, { shared = false, pid = 0 } = {}) {
    if (!Number.isInteger(address) || address < 0) fail('EINVAL', 'futex address');
    if (address % 4 !== 0) fail('EINVAL', 'futex address not 4-byte aligned');
    return shared ? `shared:${address}` : `private:${pid}:${address}`;
  }
  queueLength(address, options = {}) {
    return (this.queues.get(this.key(address, options)) ?? []).length;
  }
  totalWaiters() {
    let total = 0;
    for (const queue of this.queues.values()) total += queue.length;
    return total;
  }
  wait(address, expected, currentValue, { pid = 0, shared = false, bitset = 0xffffffff,
    timeoutTicks = null } = {}) {
    if (bitset === 0) fail('EINVAL', 'futex bitset must be non-zero');
    if (currentValue !== expected) {
      this.spuriousAvoided++;
      return { status: 'eagain', waiter: null };
    }
    const key = this.key(address, { shared, pid });
    const waiter = new FutexWaiter({
      pid, key, bitset, enqueuedAt: this.now,
      deadline: timeoutTicks === null ? Infinity : this.now + timeoutTicks,
    });
    if (!this.queues.has(key)) this.queues.set(key, []);
    const queue = this.queues.get(key);
    queue.push(waiter);
    this.maxQueueDepth = Math.max(this.maxQueueDepth, queue.length);
    this.waits++;
    return { status: 'waiting', waiter };
  }
  wake(address, count = 1, { pid = 0, shared = false, bitset = 0xffffffff } = {}) {
    if (bitset === 0) fail('EINVAL', 'futex bitset must be non-zero');
    if (!Number.isInteger(count) || count < 0) fail('EINVAL', 'wake count');
    const key = this.key(address, { shared, pid });
    const queue = this.queues.get(key);
    if (!queue || queue.length === 0 || count === 0) return { woken: [], count: 0 };
    const woken = [];
    const remaining = [];
    for (const waiter of queue) {
      if (woken.length < count && (waiter.bitset & bitset) !== 0) {
        waiter.state = 'woken';
        waiter.wokenAt = this.now;
        woken.push(waiter);
      } else remaining.push(waiter);
    }
    if (remaining.length) this.queues.set(key, remaining);
    else this.queues.delete(key);
    this.wakes += woken.length;
    return { woken, count: woken.length };
  }
  wakeAll(address, options = {}) {
    return this.wake(address, Number.MAX_SAFE_INTEGER, options);
  }
  requeue(fromAddress, toAddress, { wakeCount = 1, requeueCount = Infinity,
    pid = 0, shared = false } = {}) {
    const fromKey = this.key(fromAddress, { shared, pid });
    const toKey = this.key(toAddress, { shared, pid });
    if (fromKey === toKey) fail('EINVAL', 'requeue to same futex');
    const queue = this.queues.get(fromKey) ?? [];
    const woken = [];
    const moved = [];
    const remaining = [];
    for (const waiter of queue) {
      if (woken.length < wakeCount) {
        waiter.state = 'woken'; waiter.wokenAt = this.now; woken.push(waiter);
      } else if (moved.length < requeueCount) {
        waiter.state = 'requeued'; waiter.key = toKey; moved.push(waiter);
      } else remaining.push(waiter);
    }
    if (remaining.length) this.queues.set(fromKey, remaining);
    else this.queues.delete(fromKey);
    if (moved.length) {
      const target = this.queues.get(toKey) ?? [];
      for (const waiter of moved) { waiter.state = 'waiting'; target.push(waiter); }
      this.queues.set(toKey, target);
      this.maxQueueDepth = Math.max(this.maxQueueDepth, target.length);
    }
    this.wakes += woken.length;
    this.requeues += moved.length;
    return { woken, moved, wokenCount: woken.length, movedCount: moved.length };
  }
  cancel(waiter) {
    const queue = this.queues.get(waiter.key);
    if (!queue) return false;
    const index = queue.indexOf(waiter);
    if (index < 0) return false;
    queue.splice(index, 1);
    if (queue.length === 0) this.queues.delete(waiter.key);
    waiter.state = 'woken';
    waiter.wokenAt = this.now;
    return true;
  }
  cancelPid(pid) {
    const cancelled = [];
    for (const [key, queue] of [...this.queues]) {
      const keep = [];
      for (const waiter of queue) {
        if (waiter.pid === pid) {
          waiter.state = 'woken'; waiter.wokenAt = this.now; cancelled.push(waiter);
        } else keep.push(waiter);
      }
      if (keep.length) this.queues.set(key, keep);
      else this.queues.delete(key);
    }
    return cancelled;
  }
  advanceTime(ticks = 1) {
    this.now += ticks;
    return this.expireTimeouts();
  }
  expireTimeouts() {
    const expired = [];
    for (const [key, queue] of [...this.queues]) {
      const keep = [];
      for (const waiter of queue) {
        if (waiter.deadline <= this.now) {
          waiter.state = 'timed-out';
          waiter.wokenAt = this.now;
          expired.push(waiter);
        } else keep.push(waiter);
      }
      if (keep.length) this.queues.set(key, keep);
      else this.queues.delete(key);
    }
    this.timeouts += expired.length;
    return expired;
  }
  waitersFor(address, options = {}) {
    return [...(this.queues.get(this.key(address, options)) ?? [])];
  }
  snapshot() {
    return [...this.queues.entries()].map(([key, queue]) => ({
      key, waiters: queue.map((w) => ({ id: w.id, pid: w.pid, bitset: w.bitset,
        deadline: w.deadline === Infinity ? null : w.deadline })),
    }));
  }
  stats() {
    return {
      queues: this.queues.size, totalWaiters: this.totalWaiters(),
      waits: this.waits, wakes: this.wakes, timeouts: this.timeouts,
      requeues: this.requeues, eagainReturns: this.spuriousAvoided,
      maxQueueDepth: this.maxQueueDepth, now: this.now,
    };
  }
}

// A tiny userspace mutex built on the futex table, as a worked example and
// a test vehicle: 0 = unlocked, 1 = locked no waiters, 2 = locked + waiters.
export class FutexMutex {
  constructor(futexTable, address = 0x1000, { pid = 0 } = {}) {
    this.table = futexTable;
    this.address = address;
    this.pid = pid;
    this.value = 0;
    this.owner = null;
    this.contended = 0;
  }
  tryLock(owner) {
    if (this.value !== 0) return false;
    this.value = 1;
    this.owner = owner;
    return true;
  }
  lock(owner) {
    if (this.tryLock(owner)) return { status: 'acquired' };
    this.contended++;
    if (this.value === 1) this.value = 2;
    const result = this.table.wait(this.address, 2, this.value, { pid: this.pid });
    return { status: 'waiting', waiter: result.waiter, owner };
  }
  unlock(owner) {
    if (this.owner !== owner) fail('EPERM', 'unlock by non-owner');
    const hadWaiters = this.value === 2;
    this.value = 0;
    this.owner = null;
    if (hadWaiters) return this.table.wake(this.address, 1, { pid: this.pid });
    return { woken: [], count: 0 };
  }
  get locked() { return this.value !== 0; }
}

export class FutexCondition {
  constructor(futexTable, address = 0x2000, { pid = 0 } = {}) {
    this.table = futexTable;
    this.address = address;
    this.pid = pid;
    this.sequence = 0;
  }
  wait(waiterPid, timeoutTicks = null) {
    return this.table.wait(this.address, this.sequence, this.sequence,
      { pid: this.pid, timeoutTicks });
  }
  signal() {
    this.sequence++;
    return this.table.wake(this.address, 1, { pid: this.pid });
  }
  broadcast() {
    this.sequence++;
    return this.table.wakeAll(this.address, { pid: this.pid });
  }
}
