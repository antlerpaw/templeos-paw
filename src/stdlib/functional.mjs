export function identity(x) { return x; }
export function constant(value) { return () => value; }
export function compose(...fns) {
  return (input) => fns.reduceRight((value, fn) => fn(value), input);
}
export function pipe(...fns) {
  return (input) => fns.reduce((value, fn) => fn(value), input);
}
export function curry(fn) {
  const arity = fn.length;
  const curried = (...args) => (args.length >= arity ? fn(...args) : (...rest) => curried(...args, ...rest));
  return curried;
}
export function partial(fn, ...preset) {
  return (...rest) => fn(...preset, ...rest);
}
export function flip(fn) {
  return (a, b, ...rest) => fn(b, a, ...rest);
}
export function memoize(fn, keyFn = (...args) => JSON.stringify(args)) {
  const cache = new Map();
  const wrapped = (...args) => {
    const key = keyFn(...args);
    if (cache.has(key)) return cache.get(key);
    const value = fn(...args);
    cache.set(key, value);
    return value;
  };
  wrapped.cache = cache;
  wrapped.clear = () => cache.clear();
  return wrapped;
}
export function once(fn) {
  let called = false;
  let result;
  return (...args) => {
    if (!called) { called = true; result = fn(...args); }
    return result;
  };
}
export function debounce(fn, waitMs, { leading = false } = {}) {
  let timer = null;
  let lastArgs = null;
  const debounced = (...args) => {
    lastArgs = args;
    if (leading && timer === null) fn(...args);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!leading && lastArgs) fn(...lastArgs);
      lastArgs = null;
    }, waitMs);
  };
  debounced.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    lastArgs = null;
  };
  return debounced;
}
export function throttle(fn, waitMs) {
  let lastRun = 0;
  let timer = null;
  let pendingArgs = null;
  return (...args) => {
    const now = Date.now();
    const remaining = waitMs - (now - lastRun);
    if (remaining <= 0) {
      lastRun = now;
      fn(...args);
      return;
    }
    pendingArgs = args;
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        lastRun = Date.now();
        if (pendingArgs) fn(...pendingArgs);
        pendingArgs = null;
      }, remaining);
    }
  };
}
export function range(start, end = undefined, step = 1) {
  if (end === undefined) { end = start; start = 0; }
  if (step === 0) throw new RangeError('range step must not be zero');
  const out = [];
  if (step > 0) for (let i = start; i < end; i += step) out.push(i);
  else for (let i = start; i > end; i += step) out.push(i);
  return out;
}
export function* iterate(fn, initial) {
  let value = initial;
  for (;;) {
    yield value;
    value = fn(value);
  }
}
export function* repeat(value, times = Infinity) {
  for (let i = 0; i < times; i++) yield value;
}
export function* cycle(items) {
  const arr = [...items];
  if (!arr.length) return;
  for (let i = 0;; i = (i + 1) % arr.length) yield arr[i];
}
export class LazySeq {
  #iterable;
  constructor(iterable) { this.#iterable = iterable; }
  static from(iterable) { return new LazySeq(iterable); }
  static range(start, end, step = 1) {
    return new LazySeq((function* () {
      if (end === undefined) { end = start; start = 0; }
      if (step > 0) for (let i = start; i < end; i += step) yield i;
      else for (let i = start; i > end; i += step) yield i;
    })());
  }
  map(fn) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      let i = 0;
      for (const item of source) yield fn(item, i++);
    })());
  }
  filter(predicate) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      let i = 0;
      for (const item of source) if (predicate(item, i++)) yield item;
    })());
  }
  flatMap(fn) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      for (const item of source) yield* fn(item);
    })());
  }
  take(n) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      if (n <= 0) return;
      let count = 0;
      for (const item of source) {
        yield item;
        if (++count >= n) return;
      }
    })());
  }
  drop(n) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      let count = 0;
      for (const item of source) {
        if (count++ < n) continue;
        yield item;
      }
    })());
  }
  takeWhile(predicate) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      for (const item of source) {
        if (!predicate(item)) return;
        yield item;
      }
    })());
  }
  enumerate(start = 0) {
    return this.map((value, i) => [start + i, value]);
  }
  zip(other) {
    const source = this.#iterable;
    return new LazySeq((function* () {
      const a = source[Symbol.iterator]();
      const b = other[Symbol.iterator]();
      for (;;) {
        const nextA = a.next();
        const nextB = b.next();
        if (nextA.done || nextB.done) return;
        yield [nextA.value, nextB.value];
      }
    })());
  }
  chunk(size) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('chunk size must be a positive integer');
    const source = this.#iterable;
    return new LazySeq((function* () {
      let bucket = [];
      for (const item of source) {
        bucket.push(item);
        if (bucket.length === size) { yield bucket; bucket = []; }
      }
      if (bucket.length) yield bucket;
    })());
  }
  window(size) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('window size must be a positive integer');
    const source = this.#iterable;
    return new LazySeq((function* () {
      const buffer = [];
      for (const item of source) {
        buffer.push(item);
        if (buffer.length > size) buffer.shift();
        if (buffer.length === size) yield [...buffer];
      }
    })());
  }
  reduce(fn, initial) {
    let acc = initial;
    let i = 0;
    for (const item of this.#iterable) acc = fn(acc, item, i++);
    return acc;
  }
  toArray() { return [...this.#iterable]; }
  first(predicate = null) {
    for (const item of this.#iterable) {
      if (!predicate || predicate(item)) return item;
    }
    return undefined;
  }
  count() {
    let n = 0;
    for (const _ of this.#iterable) n++;
    return n;
  }
  sum() { return this.reduce((a, b) => a + b, 0); }
  * [Symbol.iterator]() { yield* this.#iterable; }
}
export function sortBy(items, keyFn, { descending = false } = {}) {
  const decorated = [...items].map((item, index) => ({ item, index, key: keyFn(item) }));
  decorated.sort((a, b) => {
    if (a.key < b.key) return descending ? 1 : -1;
    if (a.key > b.key) return descending ? -1 : 1;
    return a.index - b.index;
  });
  return decorated.map(({ item }) => item);
}
export function quickSort(items, cmp = (a, b) => a - b) {
  const arr = [...items];
  const sort = (lo, hi) => {
    if (lo >= hi) return;
    const pivot = arr[Math.floor((lo + hi) / 2)];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (cmp(arr[i], pivot) < 0) i++;
      while (cmp(arr[j], pivot) > 0) j--;
      if (i <= j) { [arr[i], arr[j]] = [arr[j], arr[i]]; i++; j--; }
    }
    sort(lo, j);
    sort(i, hi);
  };
  sort(0, arr.length - 1);
  return arr;
}
export function mergeSort(items, cmp = (a, b) => a - b) {
  const arr = [...items];
  if (arr.length <= 1) return arr;
  const mid = arr.length >> 1;
  const left = mergeSort(arr.slice(0, mid), cmp);
  const right = mergeSort(arr.slice(mid), cmp);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    out.push(cmp(left[i], right[j]) <= 0 ? left[i++] : right[j++]);
  }
  return out.concat(left.slice(i), right.slice(j));
}
export function insertionSort(items, cmp = (a, b) => a - b) {
  const arr = [...items];
  for (let i = 1; i < arr.length; i++) {
    const value = arr[i];
    let j = i - 1;
    while (j >= 0 && cmp(arr[j], value) > 0) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = value;
  }
  return arr;
}
export function countingSort(integers) {
  const arr = [...integers];
  if (!arr.length) return [];
  if (arr.some((v) => !Number.isInteger(v))) throw new TypeError('countingSort needs integers');
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  const counts = new Array(max - min + 1).fill(0);
  for (const v of arr) counts[v - min]++;
  const out = [];
  counts.forEach((count, i) => {
    for (let k = 0; k < count; k++) out.push(i + min);
  });
  return out;
}
export function radixSort(integers) {
  let arr = [...integers];
  if (arr.some((v) => !Number.isInteger(v) || v < 0)) throw new TypeError('radixSort needs non-negative integers');
  if (!arr.length) return arr;
  const max = Math.max(...arr);
  for (let exp = 1; Math.floor(max / exp) > 0; exp *= 10) {
    const buckets = Array.from({ length: 10 }, () => []);
    for (const v of arr) buckets[Math.floor(v / exp) % 10].push(v);
    arr = buckets.flat();
  }
  return arr;
}
export function nthElement(items, n, cmp = (a, b) => a - b) {
  const arr = [...items];
  if (n < 0 || n >= arr.length) throw new RangeError('n out of range');
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const pivot = arr[Math.floor((lo + hi) / 2)];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (cmp(arr[i], pivot) < 0) i++;
      while (cmp(arr[j], pivot) > 0) j--;
      if (i <= j) { [arr[i], arr[j]] = [arr[j], arr[i]]; i++; j--; }
    }
    if (n <= j) hi = j;
    else if (n >= i) lo = i;
    else break;
  }
  return arr[n];
}
export class Result {
  #ok;
  #value;
  #error;
  constructor(ok, value, error) {
    this.#ok = ok;
    this.#value = value;
    this.#error = error;
  }
  static ok(value) { return new Result(true, value, undefined); }
  static err(error) { return new Result(false, undefined, error); }
  static try(fn) {
    try { return Result.ok(fn()); } catch (error) { return Result.err(error); }
  }
  get isOk() { return this.#ok; }
  get isErr() { return !this.#ok; }
  unwrap() {
    if (!this.#ok) throw this.#error instanceof Error ? this.#error : new Error(String(this.#error));
    return this.#value;
  }
  unwrapOr(fallback) { return this.#ok ? this.#value : fallback; }
  map(fn) { return this.#ok ? Result.ok(fn(this.#value)) : this; }
  mapErr(fn) { return this.#ok ? this : Result.err(fn(this.#error)); }
  andThen(fn) { return this.#ok ? fn(this.#value) : this; }
  match({ ok, err }) { return this.#ok ? ok(this.#value) : err(this.#error); }
}
export class Option {
  #value;
  constructor(value) { this.#value = value; }
  static some(value) {
    if (value == null) throw new TypeError('Option.some needs a non-null value');
    return new Option(value);
  }
  static none() { return new Option(null); }
  static from(value) { return value == null ? Option.none() : new Option(value); }
  get isSome() { return this.#value != null; }
  get isNone() { return this.#value == null; }
  unwrap() {
    if (this.isNone) throw new Error('called unwrap on None');
    return this.#value;
  }
  unwrapOr(fallback) { return this.isSome ? this.#value : fallback; }
  map(fn) { return this.isSome ? Option.from(fn(this.#value)) : this; }
  andThen(fn) { return this.isSome ? fn(this.#value) : this; }
  filter(predicate) { return this.isSome && predicate(this.#value) ? this : Option.none(); }
}
export class EventEmitter {
  #listeners = new Map();
  on(event, listener) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(listener);
    return () => this.off(event, listener);
  }
  once(event, listener) {
    const wrapper = (...args) => {
      this.off(event, wrapper);
      listener(...args);
    };
    return this.on(event, wrapper);
  }
  off(event, listener) {
    this.#listeners.get(event)?.delete(listener);
    return this;
  }
  emit(event, ...args) {
    const listeners = [...(this.#listeners.get(event) ?? [])];
    for (const listener of listeners) listener(...args);
    return listeners.length > 0;
  }
  listenerCount(event) { return this.#listeners.get(event)?.size ?? 0; }
  clear(event = undefined) {
    if (event === undefined) this.#listeners.clear();
    else this.#listeners.delete(event);
  }
}
export class Semaphore {
  #available;
  #waiters = [];
  constructor(permits) {
    if (!Number.isInteger(permits) || permits < 1) throw new RangeError('permits must be a positive integer');
    this.#available = permits;
  }
  async acquire() {
    if (this.#available > 0) {
      this.#available--;
      return;
    }
    await new Promise((resolve) => this.#waiters.push(resolve));
  }
  release() {
    const next = this.#waiters.shift();
    if (next) next();
    else this.#available++;
  }
  async run(fn) {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
  get available() { return this.#available; }
  get waiting() { return this.#waiters.length; }
}
export async function mapConcurrent(items, limit, fn) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  const arr = [...items];
  const results = new Array(arr.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, arr.length) }, async () => {
    while (index < arr.length) {
      const current = index++;
      results[current] = await fn(arr[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}
export async function retry(fn, { attempts = 3, delayMs = 100, backoff = 2, shouldRetry = () => true } = {}) {
  let delay = delayMs;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === attempts || !shouldRetry(error, attempt)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= backoff;
    }
  }
  throw lastError;
}
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
export function withTimeout(promise, ms, message = 'operation timed out') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
