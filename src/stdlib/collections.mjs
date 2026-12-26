export class Heap {
  #a = [];
  #cmp;
  constructor(cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0), items = []) {
    if (typeof cmp !== 'function') throw new TypeError('Heap comparator must be a function');
    this.#cmp = cmp;
    for (const item of items) this.#a.push(item);
    for (let i = (this.#a.length >> 1) - 1; i >= 0; i--) this.#siftDown(i);
  }
  get size() { return this.#a.length; }
  get isEmpty() { return this.#a.length === 0; }
  peek() { return this.#a[0]; }
  push(value) {
    this.#a.push(value);
    this.#siftUp(this.#a.length - 1);
    return this;
  }
  pushAll(values) { for (const v of values) this.push(v); return this; }
  pop() {
    const a = this.#a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) { a[0] = last; this.#siftDown(0); }
    return top;
  }
  replace(value) {
    if (this.#a.length === 0) { this.push(value); return undefined; }
    const top = this.#a[0];
    this.#a[0] = value;
    this.#siftDown(0);
    return top;
  }
  clear() { this.#a.length = 0; }
  toArray() { return [...this.#a]; }
  drainSorted() {
    const out = [];
    while (this.#a.length) out.push(this.pop());
    return out;
  }
  * [Symbol.iterator]() { yield* this.#a; }
  #siftUp(i) {
    const a = this.#a;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.#cmp(a[i], a[parent]) >= 0) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      i = parent;
    }
  }
  #siftDown(i) {
    const a = this.#a;
    const n = a.length;
    for (;;) {
      let best = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.#cmp(a[l], a[best]) < 0) best = l;
      if (r < n && this.#cmp(a[r], a[best]) < 0) best = r;
      if (best === i) break;
      [a[i], a[best]] = [a[best], a[i]];
      i = best;
    }
  }
  static min(items = []) { return new Heap((x, y) => x - y, items); }
  static max(items = []) { return new Heap((x, y) => y - x, items); }
}
export class PriorityQueue {
  #heap;
  #seq = 0;
  constructor() { this.#heap = new Heap((a, b) => a.priority - b.priority || a.seq - b.seq); }
  get size() { return this.#heap.size; }
  get isEmpty() { return this.#heap.isEmpty; }
  enqueue(value, priority = 0) {
    if (!Number.isFinite(priority)) throw new TypeError('priority must be finite');
    this.#heap.push({ value, priority, seq: this.#seq++ });
    return this;
  }
  dequeue() { return this.#heap.pop()?.value; }
  peek() { return this.#heap.peek()?.value; }
  peekPriority() { return this.#heap.peek()?.priority; }
  clear() { this.#heap.clear(); }
  drain() { return this.#heap.drainSorted().map((e) => e.value); }
}
export class Deque {
  #head = null;
  #tail = null;
  #size = 0;
  constructor(items = []) { for (const item of items) this.pushBack(item); }
  get size() { return this.#size; }
  get isEmpty() { return this.#size === 0; }
  pushBack(value) {
    const node = { value, prev: this.#tail, next: null };
    if (this.#tail) this.#tail.next = node; else this.#head = node;
    this.#tail = node;
    this.#size++;
    return this;
  }
  pushFront(value) {
    const node = { value, prev: null, next: this.#head };
    if (this.#head) this.#head.prev = node; else this.#tail = node;
    this.#head = node;
    this.#size++;
    return this;
  }
  popBack() {
    if (!this.#tail) return undefined;
    const { value } = this.#tail;
    this.#tail = this.#tail.prev;
    if (this.#tail) this.#tail.next = null; else this.#head = null;
    this.#size--;
    return value;
  }
  popFront() {
    if (!this.#head) return undefined;
    const { value } = this.#head;
    this.#head = this.#head.next;
    if (this.#head) this.#head.prev = null; else this.#tail = null;
    this.#size--;
    return value;
  }
  peekFront() { return this.#head?.value; }
  peekBack() { return this.#tail?.value; }
  clear() { this.#head = this.#tail = null; this.#size = 0; }
  rotate(n = 1) {
    if (this.#size < 2) return this;
    let k = ((n % this.#size) + this.#size) % this.#size;
    while (k-- > 0) this.pushBack(this.popFront());
    return this;
  }
  toArray() { return [...this]; }
  * [Symbol.iterator]() {
    for (let node = this.#head; node; node = node.next) yield node.value;
  }
  * reverse() {
    for (let node = this.#tail; node; node = node.prev) yield node.value;
  }
}
export class RingBuffer {
  #buf;
  #start = 0;
  #size = 0;
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
    this.#buf = new Array(capacity);
  }
  get capacity() { return this.#buf.length; }
  get size() { return this.#size; }
  get isFull() { return this.#size === this.#buf.length; }
  push(value) {
    const cap = this.#buf.length;
    if (this.#size < cap) {
      this.#buf[(this.#start + this.#size) % cap] = value;
      this.#size++;
      return undefined;
    }
    const evicted = this.#buf[this.#start];
    this.#buf[this.#start] = value;
    this.#start = (this.#start + 1) % cap;
    return evicted;
  }
  get(index) {
    const i = index < 0 ? this.#size + index : index;
    if (i < 0 || i >= this.#size) return undefined;
    return this.#buf[(this.#start + i) % this.#buf.length];
  }
  toArray() { return Array.from({ length: this.#size }, (_, i) => this.get(i)); }
  clear() { this.#buf.fill(undefined); this.#start = 0; this.#size = 0; }
  * [Symbol.iterator]() { yield* this.toArray(); }
}
export class Trie {
  #root = { children: new Map(), end: false, value: undefined, count: 0 };
  #size = 0;
  get size() { return this.#size; }
  insert(word, value = word) {
    let node = this.#root;
    for (const ch of String(word)) {
      if (!node.children.has(ch)) node.children.set(ch, { children: new Map(), end: false, value: undefined, count: 0 });
      node = node.children.get(ch);
      node.count++;
    }
    if (!node.end) this.#size++;
    node.end = true;
    node.value = value;
    return this;
  }
  #walk(prefix) {
    let node = this.#root;
    for (const ch of String(prefix)) {
      node = node.children.get(ch);
      if (!node) return null;
    }
    return node;
  }
  has(word) { return this.#walk(word)?.end === true; }
  get(word) { const n = this.#walk(word); return n?.end ? n.value : undefined; }
  hasPrefix(prefix) { return this.#walk(prefix) !== null; }
  countWithPrefix(prefix) { return this.#walk(prefix)?.count ?? 0; }
  delete(word) {
    const chars = [...String(word)];
    const rec = (node, depth) => {
      if (depth === chars.length) {
        if (!node.end) return false;
        node.end = false;
        node.value = undefined;
        this.#size--;
        return true;
      }
      const child = node.children.get(chars[depth]);
      if (!child || !rec(child, depth + 1)) return false;
      child.count--;
      if (child.count === 0 && !child.end) node.children.delete(chars[depth]);
      return true;
    };
    return rec(this.#root, 0);
  }
  wordsWithPrefix(prefix = '', limit = Infinity) {
    const start = this.#walk(prefix);
    if (!start) return [];
    const out = [];
    const stack = [[start, String(prefix)]];
    while (stack.length && out.length < limit) {
      const [node, word] = stack.pop();
      if (node.end) out.push(word);
      const entries = [...node.children.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
      for (const [ch, child] of entries) stack.push([child, word + ch]);
    }
    return out.sort();
  }
  longestCommonPrefix() {
    let node = this.#root;
    let prefix = '';
    while (node.children.size === 1 && !node.end) {
      const [[ch, child]] = node.children;
      prefix += ch;
      node = child;
    }
    return prefix;
  }
  clear() {
    this.#root = { children: new Map(), end: false, value: undefined, count: 0 };
    this.#size = 0;
  }
}
export class LRUCache {
  #map = new Map();
  #capacity;
  #onEvict;
  #hits = 0;
  #misses = 0;
  constructor(capacity, { onEvict = null } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
    this.#capacity = capacity;
    this.#onEvict = onEvict;
  }
  get size() { return this.#map.size; }
  get capacity() { return this.#capacity; }
  get stats() { return { hits: this.#hits, misses: this.#misses }; }
  get(key) {
    if (!this.#map.has(key)) { this.#misses++; return undefined; }
    this.#hits++;
    const value = this.#map.get(key);
    this.#map.delete(key);
    this.#map.set(key, value);
    return value;
  }
  peek(key) { return this.#map.get(key); }
  has(key) { return this.#map.has(key); }
  set(key, value) {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#capacity) {
      const [oldKey, oldValue] = this.#map.entries().next().value;
      this.#map.delete(oldKey);
      this.#onEvict?.(oldKey, oldValue);
    }
    return this;
  }
  getOrSet(key, factory) {
    if (this.#map.has(key)) return this.get(key);
    const value = factory(key);
    this.set(key, value);
    return value;
  }
  delete(key) { return this.#map.delete(key); }
  clear() { this.#map.clear(); this.#hits = 0; this.#misses = 0; }
  keys() { return [...this.#map.keys()]; }
  entries() { return [...this.#map.entries()]; }
  resize(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
    this.#capacity = capacity;
    while (this.#map.size > capacity) {
      const [k, v] = this.#map.entries().next().value;
      this.#map.delete(k);
      this.#onEvict?.(k, v);
    }
  }
}
export class TTLCache {
  #map = new Map();
  #ttlMs;
  #now;
  constructor(ttlMs, { now = () => Date.now() } = {}) {
    if (!(ttlMs > 0)) throw new RangeError('ttlMs must be positive');
    this.#ttlMs = ttlMs;
    this.#now = now;
  }
  set(key, value, ttlMs = this.#ttlMs) {
    this.#map.set(key, { value, expires: this.#now() + ttlMs });
    return this;
  }
  get(key) {
    const entry = this.#map.get(key);
    if (!entry) return undefined;
    if (this.#now() >= entry.expires) { this.#map.delete(key); return undefined; }
    return entry.value;
  }
  has(key) { return this.get(key) !== undefined || this.#map.has(key); }
  delete(key) { return this.#map.delete(key); }
  prune() {
    const t = this.#now();
    let removed = 0;
    for (const [k, v] of this.#map) if (t >= v.expires) { this.#map.delete(k); removed++; }
    return removed;
  }
  get size() { this.prune(); return this.#map.size; }
  clear() { this.#map.clear(); }
}
export class UnionFind {
  #parent = new Map();
  #rank = new Map();
  #sizeOf = new Map();
  #components = 0;
  constructor(items = []) { for (const item of items) this.add(item); }
  add(x) {
    if (this.#parent.has(x)) return this;
    this.#parent.set(x, x);
    this.#rank.set(x, 0);
    this.#sizeOf.set(x, 1);
    this.#components++;
    return this;
  }
  get componentCount() { return this.#components; }
  get size() { return this.#parent.size; }
  has(x) { return this.#parent.has(x); }
  find(x) {
    this.add(x);
    let root = x;
    while (this.#parent.get(root) !== root) root = this.#parent.get(root);
    let cur = x;
    while (this.#parent.get(cur) !== root) {
      const next = this.#parent.get(cur);
      this.#parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a, b) {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;
    if (this.#rank.get(ra) < this.#rank.get(rb)) [ra, rb] = [rb, ra];
    this.#parent.set(rb, ra);
    this.#sizeOf.set(ra, this.#sizeOf.get(ra) + this.#sizeOf.get(rb));
    if (this.#rank.get(ra) === this.#rank.get(rb)) this.#rank.set(ra, this.#rank.get(ra) + 1);
    this.#components--;
    return true;
  }
  connected(a, b) { return this.find(a) === this.find(b); }
  componentSize(x) { return this.#sizeOf.get(this.find(x)); }
  groups() {
    const out = new Map();
    for (const x of this.#parent.keys()) {
      const root = this.find(x);
      if (!out.has(root)) out.set(root, []);
      out.get(root).push(x);
    }
    return [...out.values()];
  }
}
export class BitSet {
  #words;
  #bits;
  constructor(bits = 0) {
    if (!Number.isInteger(bits) || bits < 0) throw new RangeError('bits must be a non-negative integer');
    this.#bits = bits;
    this.#words = new Uint32Array(Math.ceil(bits / 32));
  }
  get size() { return this.#bits; }
  #check(i) { if (!Number.isInteger(i) || i < 0 || i >= this.#bits) throw new RangeError(`bit index out of range: ${i}`); }
  set(i, value = true) {
    this.#check(i);
    if (value) this.#words[i >> 5] |= 1 << (i & 31);
    else this.#words[i >> 5] &= ~(1 << (i & 31));
    return this;
  }
  get(i) { this.#check(i); return (this.#words[i >> 5] >>> (i & 31)) & 1 ? true : false; }
  flip(i) { this.#check(i); this.#words[i >> 5] ^= 1 << (i & 31); return this; }
  count() {
    let total = 0;
    for (let w of this.#words) { while (w) { w &= w - 1; total++; } }
    return total;
  }
  #binary(other, op) {
    if (other.size !== this.#bits) throw new RangeError('BitSet sizes differ');
    const out = new BitSet(this.#bits);
    for (let i = 0; i < this.#words.length; i++) out.#words[i] = op(this.#words[i], other.#words[i]) >>> 0;
    return out;
  }
  and(other) { return this.#binary(other, (a, b) => a & b); }
  or(other) { return this.#binary(other, (a, b) => a | b); }
  xor(other) { return this.#binary(other, (a, b) => a ^ b); }
  not() {
    const out = new BitSet(this.#bits);
    for (let i = 0; i < this.#words.length; i++) out.#words[i] = ~this.#words[i] >>> 0;
    const excess = this.#words.length * 32 - this.#bits;
    if (excess > 0 && this.#words.length) out.#words[this.#words.length - 1] &= 0xffffffff >>> excess;
    return out;
  }
  toArray() {
    const out = [];
    for (let i = 0; i < this.#bits; i++) if (this.get(i)) out.push(i);
    return out;
  }
  toString() {
    let s = '';
    for (let i = this.#bits - 1; i >= 0; i--) s += this.get(i) ? '1' : '0';
    return s;
  }
  static fromIndices(bits, indices) {
    const set = new BitSet(bits);
    for (const i of indices) set.set(i);
    return set;
  }
}
export class BloomFilter {
  #bits;
  #hashes;
  #count = 0;
  constructor(expectedItems = 1024, falsePositiveRate = 0.01) {
    if (!(expectedItems > 0) || !(falsePositiveRate > 0 && falsePositiveRate < 1)) throw new RangeError('bad Bloom parameters');
    const m = Math.ceil(-(expectedItems * Math.log(falsePositiveRate)) / (Math.LN2 ** 2));
    this.#bits = new BitSet(m);
    this.#hashes = Math.max(1, Math.round((m / expectedItems) * Math.LN2));
  }
  get bitCount() { return this.#bits.size; }
  get hashCount() { return this.#hashes; }
  get count() { return this.#count; }
  #positions(value) {
    const s = String(value);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ s.charCodeAt(i), 0x85ebca6b) >>> 0;
      h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
    }
    const m = this.#bits.size;
    return Array.from({ length: this.#hashes }, (_, i) => (h1 + i * ((h2 | 1) >>> 0)) % m);
  }
  add(value) {
    for (const p of this.#positions(value)) this.#bits.set(p);
    this.#count++;
    return this;
  }
  mightContain(value) { return this.#positions(value).every((p) => this.#bits.get(p)); }
  estimatedFalsePositiveRate() {
    return (1 - Math.exp((-this.#hashes * this.#count) / this.#bits.size)) ** this.#hashes;
  }
}
export class Graph {
  #adj = new Map();
  #directed;
  constructor({ directed = false } = {}) { this.#directed = directed; }
  get directed() { return this.#directed; }
  get vertexCount() { return this.#adj.size; }
  get edgeCount() {
    let n = 0;
    for (const edges of this.#adj.values()) n += edges.size;
    return this.#directed ? n : n / 2;
  }
  addVertex(v) {
    if (!this.#adj.has(v)) this.#adj.set(v, new Map());
    return this;
  }
  hasVertex(v) { return this.#adj.has(v); }
  vertices() { return [...this.#adj.keys()]; }
  addEdge(a, b, weight = 1) {
    if (!Number.isFinite(weight)) throw new TypeError('edge weight must be finite');
    this.addVertex(a);
    this.addVertex(b);
    this.#adj.get(a).set(b, weight);
    if (!this.#directed) this.#adj.get(b).set(a, weight);
    return this;
  }
  removeEdge(a, b) {
    const removed = this.#adj.get(a)?.delete(b) ?? false;
    if (!this.#directed) this.#adj.get(b)?.delete(a);
    return removed;
  }
  removeVertex(v) {
    if (!this.#adj.delete(v)) return false;
    for (const edges of this.#adj.values()) edges.delete(v);
    return true;
  }
  hasEdge(a, b) { return this.#adj.get(a)?.has(b) ?? false; }
  weight(a, b) { return this.#adj.get(a)?.get(b); }
  neighbors(v) { return [...(this.#adj.get(v)?.entries() ?? [])].map(([to, weight]) => ({ to, weight })); }
  degree(v) { return this.#adj.get(v)?.size ?? 0; }
  edges() {
    const out = [];
    const seen = new Set();
    for (const [a, map] of this.#adj) {
      for (const [b, weight] of map) {
        if (!this.#directed) {
          const key = [String(a), String(b)].sort().join('\u0000');
          if (seen.has(key)) continue;
          seen.add(key);
        }
        out.push({ from: a, to: b, weight });
      }
    }
    return out;
  }
  bfs(start) {
    const order = [];
    const dist = new Map([[start, 0]]);
    const prev = new Map();
    const queue = new Deque([start]);
    const seen = new Set([start]);
    while (!queue.isEmpty) {
      const v = queue.popFront();
      order.push(v);
      for (const { to } of this.neighbors(v)) {
        if (seen.has(to)) continue;
        seen.add(to);
        dist.set(to, dist.get(v) + 1);
        prev.set(to, v);
        queue.pushBack(to);
      }
    }
    return { order, dist, prev };
  }
  dfs(start) {
    const order = [];
    const seen = new Set();
    const stack = [start];
    while (stack.length) {
      const v = stack.pop();
      if (seen.has(v)) continue;
      seen.add(v);
      order.push(v);
      const ns = this.neighbors(v).map((e) => e.to).reverse();
      for (const to of ns) if (!seen.has(to)) stack.push(to);
    }
    return order;
  }
  #pathFrom(prev, start, goal) {
    if (start === goal) return [start];
    if (!prev.has(goal)) return null;
    const path = [goal];
    let cur = goal;
    while (cur !== start) {
      cur = prev.get(cur);
      if (cur === undefined) return null;
      path.push(cur);
    }
    return path.reverse();
  }
  shortestPathUnweighted(start, goal) {
    const { dist, prev } = this.bfs(start);
    if (!dist.has(goal)) return { path: null, distance: Infinity };
    return { path: this.#pathFrom(prev, start, goal), distance: dist.get(goal) };
  }
  dijkstra(start) {
    const dist = new Map(this.vertices().map((v) => [v, Infinity]));
    const prev = new Map();
    dist.set(start, 0);
    const pq = new PriorityQueue();
    pq.enqueue(start, 0);
    const settled = new Set();
    while (!pq.isEmpty) {
      const v = pq.dequeue();
      if (settled.has(v)) continue;
      settled.add(v);
      for (const { to, weight } of this.neighbors(v)) {
        if (weight < 0) throw new RangeError('Dijkstra does not allow negative weights');
        const next = dist.get(v) + weight;
        if (next < dist.get(to)) {
          dist.set(to, next);
          prev.set(to, v);
          pq.enqueue(to, next);
        }
      }
    }
    return { dist, prev };
  }
  shortestPath(start, goal) {
    const { dist, prev } = this.dijkstra(start);
    const distance = dist.get(goal) ?? Infinity;
    return { path: distance === Infinity ? null : this.#pathFrom(prev, start, goal), distance };
  }
  aStar(start, goal, heuristic) {
    if (typeof heuristic !== 'function') throw new TypeError('heuristic must be a function');
    const gScore = new Map([[start, 0]]);
    const prev = new Map();
    const open = new PriorityQueue();
    open.enqueue(start, heuristic(start, goal));
    const closed = new Set();
    while (!open.isEmpty) {
      const v = open.dequeue();
      if (v === goal) return { path: this.#pathFrom(prev, start, goal), distance: gScore.get(goal) };
      if (closed.has(v)) continue;
      closed.add(v);
      for (const { to, weight } of this.neighbors(v)) {
        const tentative = gScore.get(v) + weight;
        if (tentative < (gScore.get(to) ?? Infinity)) {
          gScore.set(to, tentative);
          prev.set(to, v);
          open.enqueue(to, tentative + heuristic(to, goal));
        }
      }
    }
    return { path: null, distance: Infinity };
  }
  bellmanFord(start) {
    const dist = new Map(this.vertices().map((v) => [v, Infinity]));
    const prev = new Map();
    dist.set(start, 0);
    const edges = this.edges();
    const directedEdges = this.#directed ? edges : edges.flatMap((e) => [e, { from: e.to, to: e.from, weight: e.weight }]);
    for (let i = 0; i < this.vertexCount - 1; i++) {
      let changed = false;
      for (const { from, to, weight } of directedEdges) {
        if (dist.get(from) !== Infinity && dist.get(from) + weight < dist.get(to)) {
          dist.set(to, dist.get(from) + weight);
          prev.set(to, from);
          changed = true;
        }
      }
      if (!changed) break;
    }
    for (const { from, to, weight } of directedEdges) {
      if (dist.get(from) !== Infinity && dist.get(from) + weight < dist.get(to)) {
        return { dist, prev, negativeCycle: true };
      }
    }
    return { dist, prev, negativeCycle: false };
  }
  topologicalSort() {
    if (!this.#directed) throw new Error('topologicalSort requires a directed graph');
    const indegree = new Map(this.vertices().map((v) => [v, 0]));
    for (const e of this.edges()) indegree.set(e.to, indegree.get(e.to) + 1);
    const queue = new Deque(this.vertices().filter((v) => indegree.get(v) === 0));
    const order = [];
    while (!queue.isEmpty) {
      const v = queue.popFront();
      order.push(v);
      for (const { to } of this.neighbors(v)) {
        indegree.set(to, indegree.get(to) - 1);
        if (indegree.get(to) === 0) queue.pushBack(to);
      }
    }
    return order.length === this.vertexCount ? order : null;
  }
  hasCycle() {
    if (this.#directed) return this.topologicalSort() === null;
    const seen = new Set();
    for (const start of this.vertices()) {
      if (seen.has(start)) continue;
      const stack = [[start, null]];
      seen.add(start);
      while (stack.length) {
        const [v, parent] = stack.pop();
        for (const { to } of this.neighbors(v)) {
          if (to === parent) continue;
          if (seen.has(to)) return true;
          seen.add(to);
          stack.push([to, v]);
        }
      }
    }
    return false;
  }
  connectedComponents() {
    if (this.#directed) return this.stronglyConnectedComponents();
    const seen = new Set();
    const comps = [];
    for (const v of this.vertices()) {
      if (seen.has(v)) continue;
      const { order } = this.bfs(v);
      order.forEach((x) => seen.add(x));
      comps.push(order);
    }
    return comps;
  }
  stronglyConnectedComponents() {
    const index = new Map();
    const low = new Map();
    const onStack = new Set();
    const stack = [];
    const result = [];
    let counter = 0;
    const strongconnect = (v) => {
      index.set(v, counter);
      low.set(v, counter);
      counter++;
      stack.push(v);
      onStack.add(v);
      for (const { to } of this.neighbors(v)) {
        if (!index.has(to)) {
          strongconnect(to);
          low.set(v, Math.min(low.get(v), low.get(to)));
        } else if (onStack.has(to)) {
          low.set(v, Math.min(low.get(v), index.get(to)));
        }
      }
      if (low.get(v) === index.get(v)) {
        const comp = [];
        let w;
        do {
          w = stack.pop();
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        result.push(comp.reverse());
      }
    };
    for (const v of this.vertices()) if (!index.has(v)) strongconnect(v);
    return result;
  }
  minimumSpanningTree() {
    const uf = new UnionFind(this.vertices());
    const sorted = this.edges().sort((a, b) => a.weight - b.weight);
    const chosen = [];
    let total = 0;
    for (const e of sorted) {
      if (uf.union(e.from, e.to)) {
        chosen.push(e);
        total += e.weight;
        if (chosen.length === this.vertexCount - 1) break;
      }
    }
    return { edges: chosen, totalWeight: total, complete: chosen.length === Math.max(0, this.vertexCount - 1) };
  }
  prim(start = this.vertices()[0]) {
    const inTree = new Set();
    const chosen = [];
    let total = 0;
    const pq = new PriorityQueue();
    if (start !== undefined) pq.enqueue({ from: null, to: start, weight: 0 }, 0);
    while (!pq.isEmpty) {
      const edge = pq.dequeue();
      if (inTree.has(edge.to)) continue;
      inTree.add(edge.to);
      if (edge.from !== null) { chosen.push(edge); total += edge.weight; }
      for (const { to, weight } of this.neighbors(edge.to)) {
        if (!inTree.has(to)) pq.enqueue({ from: edge.to, to, weight }, weight);
      }
    }
    return { edges: chosen, totalWeight: total, complete: inTree.size === this.vertexCount };
  }
  transpose() {
    const out = new Graph({ directed: true });
    for (const v of this.vertices()) out.addVertex(v);
    for (const e of this.edges()) out.addEdge(e.to, e.from, e.weight);
    if (!this.#directed) for (const e of this.edges()) out.addEdge(e.from, e.to, e.weight);
    return out;
  }
  clone() {
    const out = new Graph({ directed: this.#directed });
    for (const v of this.vertices()) out.addVertex(v);
    for (const e of this.edges()) out.addEdge(e.from, e.to, e.weight);
    return out;
  }
}
export class BinarySearchTree {
  #root = null;
  #size = 0;
  #cmp;
  constructor(cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)) { this.#cmp = cmp; }
  get size() { return this.#size; }
  insert(value) {
    const rec = (node) => {
      if (!node) { this.#size++; return { value, left: null, right: null, height: 1 }; }
      const c = this.#cmp(value, node.value);
      if (c < 0) node.left = rec(node.left);
      else if (c > 0) node.right = rec(node.right);
      else node.value = value;
      node.height = 1 + Math.max(node.left?.height ?? 0, node.right?.height ?? 0);
      return this.#balance(node);
    };
    this.#root = rec(this.#root);
    return this;
  }
  #balanceFactor(node) { return (node.left?.height ?? 0) - (node.right?.height ?? 0); }
  #update(node) { node.height = 1 + Math.max(node.left?.height ?? 0, node.right?.height ?? 0); return node; }
  #rotateRight(y) {
    const x = y.left;
    const t = x.right;
    x.right = y;
    y.left = t;
    this.#update(y);
    return this.#update(x);
  }
  #rotateLeft(x) {
    const y = x.right;
    const t = y.left;
    y.left = x;
    x.right = t;
    this.#update(x);
    return this.#update(y);
  }
  #balance(node) {
    this.#update(node);
    const bf = this.#balanceFactor(node);
    if (bf > 1) {
      if (this.#balanceFactor(node.left) < 0) node.left = this.#rotateLeft(node.left);
      return this.#rotateRight(node);
    }
    if (bf < -1) {
      if (this.#balanceFactor(node.right) > 0) node.right = this.#rotateRight(node.right);
      return this.#rotateLeft(node);
    }
    return node;
  }
  has(value) {
    let node = this.#root;
    while (node) {
      const c = this.#cmp(value, node.value);
      if (c === 0) return true;
      node = c < 0 ? node.left : node.right;
    }
    return false;
  }
  delete(value) {
    let removed = false;
    const minNode = (node) => (node.left ? minNode(node.left) : node);
    const rec = (node) => {
      if (!node) return null;
      const c = this.#cmp(value, node.value);
      if (c < 0) node.left = rec(node.left);
      else if (c > 0) node.right = rec(node.right);
      else {
        removed = true;
        this.#size--;
        if (!node.left) return node.right;
        if (!node.right) return node.left;
        const succ = minNode(node.right);
        node.value = succ.value;
        const saved = value;
        value = succ.value;
        const before = this.#size;
        node.right = rec(node.right);
        this.#size = before;
        value = saved;
      }
      return this.#balance(node);
    };
    this.#root = rec(this.#root);
    return removed;
  }
  min() { let n = this.#root; while (n?.left) n = n.left; return n?.value; }
  max() { let n = this.#root; while (n?.right) n = n.right; return n?.value; }
  get height() { return this.#root?.height ?? 0; }
  inOrder() {
    const out = [];
    const walk = (n) => { if (!n) return; walk(n.left); out.push(n.value); walk(n.right); };
    walk(this.#root);
    return out;
  }
  range(lo, hi) { return this.inOrder().filter((v) => this.#cmp(v, lo) >= 0 && this.#cmp(v, hi) <= 0); }
  floor(value) {
    let node = this.#root;
    let best;
    while (node) {
      const c = this.#cmp(value, node.value);
      if (c === 0) return node.value;
      if (c < 0) node = node.left;
      else { best = node.value; node = node.right; }
    }
    return best;
  }
  ceil(value) {
    let node = this.#root;
    let best;
    while (node) {
      const c = this.#cmp(value, node.value);
      if (c === 0) return node.value;
      if (c > 0) node = node.right;
      else { best = node.value; node = node.left; }
    }
    return best;
  }
}
export class Counter {
  #map = new Map();
  constructor(items = []) { for (const item of items) this.add(item); }
  add(item, n = 1) { this.#map.set(item, (this.#map.get(item) ?? 0) + n); return this; }
  get(item) { return this.#map.get(item) ?? 0; }
  get size() { return this.#map.size; }
  get total() { let s = 0; for (const v of this.#map.values()) s += v; return s; }
  mostCommon(k = Infinity) {
    return [...this.#map.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([item, count]) => ({ item, count }));
  }
  merge(other) { for (const [k, v] of other.entries()) this.add(k, v); return this; }
  entries() { return [...this.#map.entries()]; }
  subtract(other) {
    for (const [k, v] of other.entries()) {
      const next = this.get(k) - v;
      if (next <= 0) this.#map.delete(k); else this.#map.set(k, next);
    }
    return this;
  }
}
export function groupBy(items, keyFn) {
  const out = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(item);
  }
  return out;
}
export function chunk(items, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('size must be a positive integer');
  const arr = [...items];
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
export function zip(...arrays) {
  const len = Math.min(...arrays.map((a) => a.length));
  return Array.from({ length: len }, (_, i) => arrays.map((a) => a[i]));
}
export function unique(items, keyFn = (x) => x) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
export function flatten(items, depth = Infinity) {
  const out = [];
  const walk = (arr, d) => {
    for (const item of arr) {
      if (Array.isArray(item) && d > 0) walk(item, d - 1);
      else out.push(item);
    }
  };
  walk(items, depth);
  return out;
}
export function binarySearch(sorted, target, cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cmp(sorted[mid], target);
    if (c === 0) return mid;
    if (c < 0) lo = mid + 1; else hi = mid - 1;
  }
  return -lo - 1;
}
export function lowerBound(sorted, target, cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(sorted[mid], target) < 0) lo = mid + 1; else hi = mid;
  }
  return lo;
}
export function upperBound(sorted, target, cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(sorted[mid], target) <= 0) lo = mid + 1; else hi = mid;
  }
  return lo;
}
