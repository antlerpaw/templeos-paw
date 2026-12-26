import {
  TYPE_DELETE,
  TYPE_MERGE,
  TYPE_PUT,
  compareInternal,
  compareKeys,
  keyInRange,
  rangeLowerBound,
} from "./encoding.mjs";
export function defaultMergeOperator(key, existing, operand) {
  if (existing === undefined) return operand;
  return existing + operand;
}
export function numericAddMergeOperator(key, existing, operand) {
  const base = existing === undefined ? 0 : Number(existing);
  const delta = Number(operand);
  if (!Number.isFinite(base) || !Number.isFinite(delta)) {
    throw new TypeError(`numeric merge on ${key} got non-numeric value`);
  }
  return String(base + delta);
}
export function listAppendMergeOperator(separator = ",") {
  return (key, existing, operand) => {
    if (existing === undefined || existing === "") return operand;
    return existing + separator + operand;
  };
}
export function resolveVersions(versions, options = {}) {
  const mergeOperator = options.mergeOperator ?? defaultMergeOperator;
  const now = options.now ?? Date.now();
  const operands = [];
  for (const version of versions) {
    if (version.type === TYPE_MERGE) {
      operands.push(version);
      continue;
    }
    if (version.type === TYPE_DELETE) {
      if (operands.length === 0) return undefined;
      return applyOperands(mergeOperator, version.key, undefined, operands);
    }
    if (version.type === TYPE_PUT) {
      if (version.expireAt > 0 && version.expireAt <= now) {
        if (operands.length === 0) return undefined;
        return applyOperands(mergeOperator, version.key, undefined, operands);
      }
      return applyOperands(mergeOperator, version.key, version.value, operands);
    }
  }
  if (operands.length === 0) return undefined;
  return applyOperands(mergeOperator, operands[0].key, undefined, operands);
}
function applyOperands(mergeOperator, key, base, operandsNewestFirst) {
  let value = base;
  for (let i = operandsNewestFirst.length - 1; i >= 0; i--) {
    value = mergeOperator(key, value, operandsNewestFirst[i].value);
  }
  return value;
}
class HeapNode {
  constructor(entry, sourceIndex, iterator) {
    this.entry = entry;
    this.sourceIndex = sourceIndex;
    this.iterator = iterator;
  }
}
export class MergeIterator {
  #heap = [];
  #compare;
  constructor(sources, compare = compareInternal) {
    this.#compare = compare;
    sources.forEach((source, index) => {
      const iterator = source[Symbol.iterator]();
      const first = iterator.next();
      if (!first.done) {
        this.#push(new HeapNode(first.value, index, iterator));
      }
    });
  }
  get size() {
    return this.#heap.length;
  }
  #less(a, b) {
    const order = this.#compare(a.entry, b.entry);
    if (order !== 0) return order < 0;
    return a.sourceIndex < b.sourceIndex;
  }
  #push(node) {
    this.#heap.push(node);
    let index = this.#heap.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.#less(this.#heap[index], this.#heap[parent])) break;
      [this.#heap[index], this.#heap[parent]] = [this.#heap[parent], this.#heap[index]];
      index = parent;
    }
  }
  #pop() {
    const top = this.#heap[0];
    const last = this.#heap.pop();
    if (this.#heap.length > 0 && last !== top) {
      this.#heap[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.#heap.length && this.#less(this.#heap[left], this.#heap[smallest])) {
          smallest = left;
        }
        if (right < this.#heap.length && this.#less(this.#heap[right], this.#heap[smallest])) {
          smallest = right;
        }
        if (smallest === index) break;
        [this.#heap[index], this.#heap[smallest]] = [this.#heap[smallest], this.#heap[index]];
        index = smallest;
      }
    }
    return top;
  }
  valid() {
    return this.#heap.length > 0;
  }
  peek() {
    return this.#heap[0]?.entry;
  }
  next() {
    if (this.#heap.length === 0) return undefined;
    const node = this.#pop();
    const following = node.iterator.next();
    if (!following.done) {
      this.#push(new HeapNode(following.value, node.sourceIndex, node.iterator));
    }
    return node.entry;
  }
  *entries() {
    while (this.valid()) {
      yield this.next();
    }
  }
}
export function* groupByKey(entries) {
  let currentKey = undefined;
  let group = [];
  for (const entry of entries) {
    if (currentKey !== undefined && entry.key !== currentKey) {
      yield { key: currentKey, versions: group };
      group = [];
    }
    currentKey = entry.key;
    group.push(entry);
  }
  if (currentKey !== undefined) {
    yield { key: currentKey, versions: group };
  }
}
export function* scanResolved(sources, options = {}) {
  const snapshotSeq = options.snapshotSeq ?? Number.POSITIVE_INFINITY;
  const lower = rangeLowerBound(options);
  const merged = new MergeIterator(sources);
  let scanned = 0;
  for (const group of groupByKey(merged.entries())) {
    if (lower !== undefined && compareKeys(group.key, lower) < 0) continue;
    if (!keyInRange(group.key, options)) {
      if (options.lt !== undefined && compareKeys(group.key, options.lt) >= 0) break;
      if (options.lte !== undefined && compareKeys(group.key, options.lte) > 0) break;
      if (options.prefix !== undefined && compareKeys(group.key, options.prefix) > 0) {
        if (!group.key.startsWith(options.prefix)) {
          const prefixEnd = options.prefix.slice(0, -1) +
            String.fromCharCode(options.prefix.charCodeAt(options.prefix.length - 1) + 1);
          if (compareKeys(group.key, prefixEnd) >= 0) break;
        }
      }
      continue;
    }
    scanned++;
    if (options.limit !== undefined && scanned > options.limit && options.countOnlyVisible) {
      break;
    }
    const visible = group.versions.filter((version) => version.seq <= snapshotSeq);
    if (visible.length === 0) continue;
    visible.sort((a, b) => b.seq - a.seq);
    const value = resolveVersions(visible, options);
    if (value === undefined) continue;
    yield { key: group.key, value };
    if (options.limit !== undefined && options.countOnlyVisible !== true) {
      if (--options.limit <= 0) break;
    }
  }
}
export class DbIterator {
  #generatorFactory;
  #options;
  #generator;
  #current;
  #exhausted = false;
  constructor(generatorFactory, options = {}) {
    this.#generatorFactory = generatorFactory;
    this.#options = { ...options };
    this.#reset(this.#options);
  }
  #reset(options) {
    const scanOptions = options.reverse ? { ...options, limit: undefined } : options;
    let items = [...this.#generatorFactory(scanOptions)];
    if (options.reverse) {
      items.reverse();
      if (options.limit !== undefined) items = items.slice(0, options.limit);
    }
    this.#generator = items[Symbol.iterator]();
    this.#current = this.#generator.next();
    this.#exhausted = this.#current.done;
  }
  valid() {
    return !this.#exhausted;
  }
  key() {
    return this.#exhausted ? undefined : this.#current.value.key;
  }
  value() {
    return this.#exhausted ? undefined : this.#current.value.value;
  }
  entry() {
    return this.#exhausted ? undefined : { ...this.#current.value };
  }
  next() {
    if (this.#exhausted) return false;
    this.#current = this.#generator.next();
    this.#exhausted = this.#current.done;
    return !this.#exhausted;
  }
  seek(target) {
    const options = { ...this.#options, gte: target };
    delete options.gt;
    delete options.prefix;
    this.#reset(options);
    return this.valid();
  }
  seekPrefix(prefix) {
    const options = { ...this.#options, prefix };
    delete options.gte;
    delete options.gt;
    this.#reset(options);
    return this.valid();
  }
  collect() {
    const items = [];
    while (this.valid()) {
      items.push(this.entry());
      this.next();
    }
    return items;
  }
  toObject() {
    const object = {};
    for (const item of this.collect()) {
      object[item.key] = item.value;
    }
    return object;
  }
  [Symbol.iterator]() {
    const self = this;
    return {
      next() {
        if (!self.valid()) return { done: true, value: undefined };
        const value = self.entry();
        self.next();
        return { done: false, value };
      },
    };
  }
}
