import { DeadlockError, LockConflictError } from "./types.mjs";
export const LOCK_MODES = ["IS", "IX", "S", "SIX", "X"];
const COMPAT = {
  IS: new Set(["IS", "IX", "S", "SIX"]),
  IX: new Set(["IS", "IX"]),
  S: new Set(["IS", "S"]),
  SIX: new Set(["IS"]),
  X: new Set(),
};
export function locksCompatible(a, b) { return COMPAT[a].has(b); }
export function strongerMode(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a === "X" || b === "X") return "X";
  if (a === "SIX" || b === "SIX") return "SIX";
  if ((a === "S" && b === "IX") || (a === "IX" && b === "S")) return "SIX";
  if (a === "S" || b === "S") return "S";
  if (a === "IX" || b === "IX") return "IX";
  return "IS";
}
export function modeCovers(held, wanted) { return strongerMode(held, wanted) === held; }
class LockEntry {
  constructor(resource) { this.resource = resource; this.holders = new Map(); this.queue = []; }
}
export class LockManager {
  constructor(opts = {}) {
    this.entries = new Map();
    this.heldBy = new Map();
    this.waitFor = new Map();
    this.deadlocksDetected = 0;
    this.conflicts = 0;
    this.grants = 0;
    this.waits = 0;
    this.timeouts = 0;
    this.defaultTimeoutMs = opts.timeoutMs ?? 5000;
  }
  _entry(resource) {
    if (!this.entries.has(resource)) this.entries.set(resource, new LockEntry(resource));
    return this.entries.get(resource);
  }
  heldMode(txnId, resource) { return this.entries.get(resource)?.holders.get(txnId) || null; }
  _canGrant(entry, txnId, mode) {
    for (const [holder, held] of entry.holders) {
      if (holder === txnId) continue;
      if (!locksCompatible(mode, held)) return { ok: false, blocker: holder, heldMode: held };
    }
    return { ok: true };
  }
  _grant(entry, txnId, mode) {
    const merged = strongerMode(entry.holders.get(txnId), mode);
    entry.holders.set(txnId, merged);
    if (!this.heldBy.has(txnId)) this.heldBy.set(txnId, new Set());
    this.heldBy.get(txnId).add(entry.resource);
    this.grants++;
    return merged;
  }
  tryAcquire(txnId, resource, mode) {
    if (!LOCK_MODES.includes(mode)) throw new LockConflictError(`bad lock mode ${mode}`);
    const entry = this._entry(resource);
    const held = entry.holders.get(txnId);
    if (held && modeCovers(held, mode)) return { granted: true, mode: held, alreadyHeld: true };
    const check = this._canGrant(entry, txnId, mode);
    if (!check.ok) {
      this.conflicts++;
      this._addWaitEdge(txnId, check.blocker);
      const cycle = this.detectDeadlock(txnId);
      if (cycle) {
        this.deadlocksDetected++;
        this._removeWaitEdgesFrom(txnId);
        throw new DeadlockError(`deadlock detected: ${cycle.join(" -> ")}`, cycle);
      }
      throw new LockConflictError(`txn ${txnId} cannot acquire ${mode} on ${resource}: held ${check.heldMode} by txn ${check.blocker}`, check.blocker);
    }
    const grantedMode = this._grant(entry, txnId, mode);
    this._removeWaitEdgesFrom(txnId);
    return { granted: true, mode: grantedMode };
  }
  async acquire(txnId, resource, mode, opts = {}) {
    if (!LOCK_MODES.includes(mode)) throw new LockConflictError(`bad lock mode ${mode}`);
    const existing = this._entry(resource);
    const held = existing.holders.get(txnId);
    if (held && modeCovers(held, mode)) return { granted: true, mode: held, alreadyHeld: true };
    if (this._canGrant(existing, txnId, mode).ok) return { granted: true, mode: this._grant(existing, txnId, mode) };
    const entry = this._entry(resource);
    this.waits++;
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
    return new Promise((resolve, reject) => {
      const waiter = { txnId, mode, resolve, reject, enqueuedAt: Date.now(), timer: null };
      if (timeoutMs > 0 && timeoutMs !== Infinity) {
        waiter.timer = setTimeout(() => {
          const idx = entry.queue.indexOf(waiter);
          if (idx >= 0) entry.queue.splice(idx, 1);
          this._removeWaitEdgesFrom(txnId);
          this.timeouts++;
          reject(new LockConflictError(`txn ${txnId} timed out waiting for ${mode} on ${resource}`));
        }, timeoutMs);
        if (waiter.timer.unref) waiter.timer.unref();
      }
      entry.queue.push(waiter);
      this._refreshWaitEdges(entry);
      const cycle = this.detectDeadlock(txnId);
      if (cycle) {
        const victim = Math.max(...cycle);
        this.deadlocksDetected++;
        if (victim === txnId) {
          const idx = entry.queue.indexOf(waiter);
          if (idx >= 0) entry.queue.splice(idx, 1);
          if (waiter.timer) clearTimeout(waiter.timer);
          this._removeWaitEdgesFrom(txnId);
          reject(new DeadlockError(`deadlock detected, txn ${txnId} chosen as victim: ${cycle.join(" -> ")}`, cycle));
          this.releaseAll(txnId);
        } else {
          this._abortWaiter(victim, cycle);
          this.releaseAll(victim);
        }
      }
    });
  }
  _abortWaiter(victimTxn, cycle) {
    for (const entry of this.entries.values()) {
      const idx = entry.queue.findIndex((w) => w.txnId === victimTxn);
      if (idx >= 0) {
        const [w] = entry.queue.splice(idx, 1);
        if (w.timer) clearTimeout(w.timer);
        this._removeWaitEdgesFrom(victimTxn);
        w.reject(new DeadlockError(`deadlock detected, txn ${victimTxn} chosen as victim: ${cycle.join(" -> ")}`, cycle));
        this._processQueue(entry);
        return true;
      }
    }
    return false;
  }
  _refreshWaitEdges(entry) {
    for (const w of entry.queue) {
      for (const [holder, held] of entry.holders) {
        if (holder !== w.txnId && !locksCompatible(w.mode, held)) this._addWaitEdge(w.txnId, holder);
      }
    }
  }
  _addWaitEdge(from, to) {
    if (from === to) return;
    if (!this.waitFor.has(from)) this.waitFor.set(from, new Set());
    this.waitFor.get(from).add(to);
  }
  _removeWaitEdgesFrom(from) { this.waitFor.delete(from); }
  _removeWaitEdgesTo(to) {
    for (const [from, targets] of this.waitFor) { targets.delete(to); if (targets.size === 0) this.waitFor.delete(from); }
  }
  detectDeadlock(start = null) {
    const nodes = start !== null ? [start, ...this.waitFor.keys()] : [...this.waitFor.keys()];
    const visitedGlobal = new Set();
    for (const s of nodes) {
      if (visitedGlobal.has(s)) continue;
      const stack = [];
      const onStack = new Set();
      const dfs = (node) => {
        if (onStack.has(node)) return [...stack.slice(stack.indexOf(node)), node];
        if (visitedGlobal.has(node)) return null;
        stack.push(node);
        onStack.add(node);
        for (const next of this.waitFor.get(node) || []) {
          const found = dfs(next);
          if (found) return found;
        }
        stack.pop();
        onStack.delete(node);
        visitedGlobal.add(node);
        return null;
      };
      const cycle = dfs(s);
      if (cycle) return cycle;
    }
    return null;
  }
  waitForGraph() {
    const out = {};
    for (const [from, targets] of this.waitFor) out[from] = [...targets];
    return out;
  }
  release(txnId, resource) {
    const entry = this.entries.get(resource);
    if (!entry || !entry.holders.delete(txnId)) return false;
    this.heldBy.get(txnId)?.delete(resource);
    this._processQueue(entry);
    this._cleanup(entry);
    return true;
  }
  releaseAll(txnId) {
    const resources = [...(this.heldBy.get(txnId) || [])];
    for (const r of resources) {
      const entry = this.entries.get(r);
      if (entry) { entry.holders.delete(txnId); this._processQueue(entry); this._cleanup(entry); }
    }
    this.heldBy.delete(txnId);
    this._removeWaitEdgesFrom(txnId);
    this._removeWaitEdgesTo(txnId);
    for (const entry of this.entries.values()) {
      for (let i = entry.queue.length - 1; i >= 0; i--) {
        if (entry.queue[i].txnId === txnId) {
          const [w] = entry.queue.splice(i, 1);
          if (w.timer) clearTimeout(w.timer);
          w.reject(new LockConflictError(`txn ${txnId} ended while waiting`));
        }
      }
    }
    return resources.length;
  }
  _processQueue(entry) {
    let progressed = true;
    while (progressed && entry.queue.length) {
      progressed = false;
      for (let i = 0; i < entry.queue.length; i++) {
        const w = entry.queue[i];
        const earlierConflict = entry.queue.slice(0, i).some((e) => e.txnId !== w.txnId && !locksCompatible(w.mode, e.mode));
        if (earlierConflict) continue;
        if (this._canGrant(entry, w.txnId, w.mode).ok) {
          entry.queue.splice(i, 1);
          if (w.timer) clearTimeout(w.timer);
          const mode = this._grant(entry, w.txnId, w.mode);
          this._removeWaitEdgesFrom(w.txnId);
          w.resolve({ granted: true, mode, waited: true });
          progressed = true;
          break;
        }
      }
    }
    this._refreshWaitEdges(entry);
  }
  _cleanup(entry) {
    if (entry.holders.size === 0 && entry.queue.length === 0) this.entries.delete(entry.resource);
  }
  holdersOf(resource) {
    const entry = this.entries.get(resource);
    return entry ? [...entry.holders.entries()].map(([txnId, mode]) => ({ txnId, mode })) : [];
  }
  queueOf(resource) {
    const entry = this.entries.get(resource);
    return entry ? entry.queue.map((w) => ({ txnId: w.txnId, mode: w.mode })) : [];
  }
  locksOf(txnId) {
    return [...(this.heldBy.get(txnId) || [])].map((resource) => ({ resource, mode: this.heldMode(txnId, resource) }));
  }
  stats() {
    let holders = 0;
    let waiters = 0;
    for (const e of this.entries.values()) { holders += e.holders.size; waiters += e.queue.length; }
    return { resources: this.entries.size, holders, waiters, grants: this.grants, conflicts: this.conflicts, waits: this.waits, timeouts: this.timeouts, deadlocksDetected: this.deadlocksDetected, waitFor: this.waitForGraph() };
  }
}
export function tableLockResource(table) { return `table:${table}`; }
export function rowLockResource(table, pkKey) { return `row:${table}:${pkKey}`; }
