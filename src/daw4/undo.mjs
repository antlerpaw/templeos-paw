import { deepClone } from './util.mjs';
export class UndoHistory {
  constructor(options = {}) {
    this.limit = options.limit ?? 100;
    this.past = [];
    this.future = [];
    this.current = options.initial !== undefined ? deepClone(options.initial) : null;
    this.currentLabel = options.initialLabel ?? 'initial';
    this.transaction = null;
    this.listeners = new Set();
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(action) {
    const event = {
      action,
      label: this.currentLabel,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      depth: this.past.length,
    };
    for (const listener of this.listeners) listener(event);
  }
  canUndo() {
    return this.past.length > 0;
  }
  canRedo() {
    return this.future.length > 0;
  }
  depth() {
    return this.past.length;
  }
  redoDepth() {
    return this.future.length;
  }
  push(state, label = 'change', options = {}) {
    if (this.transaction) {
      this.transaction.state = deepClone(state);
      this.transaction.label = label;
      this.current = deepClone(state);
      this.currentLabel = label;
      return this.current;
    }
    const coalesceKey = options.coalesceKey ?? null;
    const now = options.now ?? Date.now();
    const coalesceWindowMs = options.coalesceWindowMs ?? 450;
    const last = this.past[this.past.length - 1];
    if (
      coalesceKey && last && last.coalesceKey === coalesceKey
      && now - last.time < coalesceWindowMs && this.future.length === 0
    ) {
      this.current = deepClone(state);
      this.currentLabel = label;
      last.time = now;
      this.emit('coalesce');
      return this.current;
    }
    if (this.current !== null) {
      this.past.push({
        state: deepClone(this.current),
        label: this.currentLabel,
        coalesceKey,
        time: now,
      });
      while (this.past.length > this.limit) this.past.shift();
    }
    this.current = deepClone(state);
    this.currentLabel = label;
    this.future.length = 0;
    this.emit('push');
    return this.current;
  }
  beginTransaction(label = 'transaction') {
    if (this.transaction) throw new Error('undo transaction already in progress');
    this.transaction = {
      before: this.current !== null ? deepClone(this.current) : null,
      beforeLabel: this.currentLabel,
      state: this.current !== null ? deepClone(this.current) : null,
      label,
    };
    return this;
  }
  commitTransaction() {
    if (!this.transaction) return false;
    const transaction = this.transaction;
    this.transaction = null;
    if (transaction.before !== null) {
      this.past.push({
        state: transaction.before,
        label: transaction.beforeLabel,
        coalesceKey: null,
        time: Date.now(),
      });
      while (this.past.length > this.limit) this.past.shift();
    }
    this.current = transaction.state;
    this.currentLabel = transaction.label;
    this.future.length = 0;
    this.emit('commit');
    return true;
  }
  rollbackTransaction() {
    if (!this.transaction) return false;
    this.current = this.transaction.before;
    this.currentLabel = this.transaction.beforeLabel;
    this.transaction = null;
    this.emit('rollback');
    return true;
  }
  inTransaction() {
    return this.transaction !== null;
  }
  undo() {
    if (!this.canUndo()) return null;
    this.future.push({ state: deepClone(this.current), label: this.currentLabel });
    const entry = this.past.pop();
    this.current = deepClone(entry.state);
    this.currentLabel = entry.label;
    this.emit('undo');
    return deepClone(this.current);
  }
  redo() {
    if (!this.canRedo()) return null;
    this.past.push({
      state: deepClone(this.current),
      label: this.currentLabel,
      coalesceKey: null,
      time: Date.now(),
    });
    const entry = this.future.pop();
    this.current = deepClone(entry.state);
    this.currentLabel = entry.label;
    this.emit('redo');
    return deepClone(this.current);
  }
  peek() {
    return this.current === null ? null : deepClone(this.current);
  }
  labels() {
    return {
      past: this.past.map((entry) => entry.label),
      current: this.currentLabel,
      future: this.future.map((entry) => entry.label),
    };
  }
  clear(state, label = 'initial') {
    this.past.length = 0;
    this.future.length = 0;
    this.transaction = null;
    if (state !== undefined) {
      this.current = deepClone(state);
      this.currentLabel = label;
    }
    this.emit('clear');
    return this;
  }
  setLimit(limit) {
    this.limit = Math.max(1, Math.floor(limit));
    while (this.past.length > this.limit) this.past.shift();
    return this;
  }
  serialize() {
    return JSON.stringify({
      current: this.current,
      currentLabel: this.currentLabel,
      past: this.past.map((e) => ({ state: e.state, label: e.label })),
      future: this.future.map((e) => ({ state: e.state, label: e.label })),
      limit: this.limit,
    });
  }
  static deserialize(json) {
    const data = JSON.parse(json);
    const history = new UndoHistory({ limit: data.limit ?? 100 });
    history.current = data.current ?? null;
    history.currentLabel = data.currentLabel ?? 'initial';
    history.past = (data.past ?? []).map((e) => ({ state: e.state, label: e.label, coalesceKey: null, time: 0 }));
    history.future = (data.future ?? []).map((e) => ({ state: e.state, label: e.label }));
    return history;
  }
}
export function diffStates(a, b, prefix = '') {
  const changes = [];
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys) {
    const path = prefix ? `${prefix}.${key}` : key;
    const valueA = a?.[key];
    const valueB = b?.[key];
    const bothObjects = valueA !== null && valueB !== null
      && typeof valueA === 'object' && typeof valueB === 'object'
      && !Array.isArray(valueA) && !Array.isArray(valueB);
    if (bothObjects) {
      changes.push(...diffStates(valueA, valueB, path));
    } else if (JSON.stringify(valueA) !== JSON.stringify(valueB)) {
      changes.push({ path, from: valueA, to: valueB });
    }
  }
  return changes;
}
