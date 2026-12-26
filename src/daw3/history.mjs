import { deepClone } from "./util.mjs";
export class EditHistory {
  constructor(opts = {}) {
    this.maxEntries = opts.maxEntries ?? 100;
    this.undoStack = [];
    this.redoStack = [];
    this.transaction = null;
    this.listeners = new Set();
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    for (const listener of this.listeners) listener(event);
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get undoLabel() {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }
  get redoLabel() {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }
  push(label, before, after, meta = {}) {
    const entry = {
      label,
      before: deepClone(before),
      after: deepClone(after),
      meta: { ...meta },
      timestamp: Date.now(),
    };
    if (this.transaction) {
      this.transaction.entries.push(entry);
      return entry;
    }
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxEntries) this.undoStack.shift();
    this.redoStack.length = 0;
    this.emit({ type: "push", label });
    return entry;
  }
  beginTransaction(label) {
    if (this.transaction) throw new Error("transaction already open");
    this.transaction = { label, entries: [] };
  }
  commitTransaction() {
    if (!this.transaction) throw new Error("no open transaction");
    const { label, entries } = this.transaction;
    this.transaction = null;
    if (!entries.length) return null;
    const merged = {
      label,
      before: entries[0].before,
      after: entries[entries.length - 1].after,
      meta: { transaction: true, steps: entries.length, stepLabels: entries.map((e) => e.label) },
      timestamp: Date.now(),
    };
    this.undoStack.push(merged);
    if (this.undoStack.length > this.maxEntries) this.undoStack.shift();
    this.redoStack.length = 0;
    this.emit({ type: "commit", label, steps: entries.length });
    return merged;
  }
  rollbackTransaction(applyFn) {
    if (!this.transaction) return null;
    const { entries } = this.transaction;
    this.transaction = null;
    if (entries.length && applyFn) applyFn(deepClone(entries[0].before));
    this.emit({ type: "rollback" });
    return entries[0]?.before ?? null;
  }
  undo(applyFn) {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    if (applyFn) applyFn(deepClone(entry.before));
    this.emit({ type: "undo", label: entry.label });
    return entry;
  }
  redo(applyFn) {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    if (applyFn) applyFn(deepClone(entry.after));
    this.emit({ type: "redo", label: entry.label });
    return entry;
  }
  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.transaction = null;
    this.emit({ type: "clear" });
  }
  labels() {
    return {
      undo: this.undoStack.map((e) => e.label),
      redo: this.redoStack.map((e) => e.label),
    };
  }
  coalesce(label, before, after, windowMs = 800) {
    const last = this.undoStack[this.undoStack.length - 1];
    const now = Date.now();
    if (last && last.label === label && now - last.timestamp < windowMs && !this.transaction) {
      last.after = deepClone(after);
      last.timestamp = now;
      this.redoStack.length = 0;
      this.emit({ type: "coalesce", label });
      return last;
    }
    return this.push(label, before, after);
  }
}
export function diffObjects(before, after, path = "") {
  const changes = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    const childPath = path ? `${path}.${key}` : key;
    const a = before?.[key];
    const b = after?.[key];
    if (a !== null && b !== null && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      changes.push(...diffObjects(a, b, childPath));
    } else if (JSON.stringify(a) !== JSON.stringify(b)) {
      changes.push({ path: childPath, before: a, after: b });
    }
  }
  return changes;
}
export function applyPatch(target, changes, direction = "after") {
  const out = deepClone(target);
  for (const change of changes) {
    const parts = change.path.split(".");
    let node = out;
    for (let i = 0; i < parts.length - 1; i++) {
      if (node[parts[i]] === undefined) node[parts[i]] = {};
      node = node[parts[i]];
    }
    const value = direction === "after" ? change.after : change.before;
    if (value === undefined) delete node[parts[parts.length - 1]];
    else node[parts[parts.length - 1]] = deepClone(value);
  }
  return out;
}
export class PatchHistory {
  constructor(initialState, opts = {}) {
    this.state = deepClone(initialState);
    this.maxEntries = opts.maxEntries ?? 100;
    this.undoStack = [];
    this.redoStack = [];
  }
  get current() {
    return deepClone(this.state);
  }
  commit(label, nextState) {
    const changes = diffObjects(this.state, nextState);
    if (!changes.length) return null;
    const entry = { label, changes, timestamp: Date.now() };
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxEntries) this.undoStack.shift();
    this.redoStack.length = 0;
    this.state = deepClone(nextState);
    return entry;
  }
  mutate(label, mutatorFn) {
    const draft = deepClone(this.state);
    mutatorFn(draft);
    return this.commit(label, draft);
  }
  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.state = applyPatch(this.state, entry.changes, "before");
    this.redoStack.push(entry);
    return entry;
  }
  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.state = applyPatch(this.state, entry.changes, "after");
    this.undoStack.push(entry);
    return entry;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
}
export class SnapshotRing {
  constructor(capacity = 16) {
    this.capacity = capacity;
    this.snapshots = [];
    this.index = -1;
  }
  capture(label, state) {
    this.snapshots = this.snapshots.slice(0, this.index + 1);
    this.snapshots.push({ label, state: deepClone(state), timestamp: Date.now() });
    if (this.snapshots.length > this.capacity) this.snapshots.shift();
    this.index = this.snapshots.length - 1;
    return this.index;
  }
  current() {
    return this.index >= 0 ? deepClone(this.snapshots[this.index].state) : null;
  }
  stepBack() {
    if (this.index <= 0) return null;
    this.index--;
    return this.current();
  }
  stepForward() {
    if (this.index >= this.snapshots.length - 1) return null;
    this.index++;
    return this.current();
  }
  labels() {
    return this.snapshots.map((s, i) => ({ index: i, label: s.label, current: i === this.index }));
  }
}
