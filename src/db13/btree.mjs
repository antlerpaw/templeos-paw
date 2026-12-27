import { compareValues, encodeKey } from "./types.mjs";
class Node {
  constructor(leaf) { this.leaf = leaf; this.keys = []; this.vals = leaf ? [] : null; this.children = leaf ? null : []; this.next = null; }
}
export class BTreeIndex {
  constructor(name, column, opts = {}) {
    this.name = name;
    this.column = column;
    this.unique = !!opts.unique;
    this.order = Math.max(4, opts.order || 16);
    this.root = new Node(true);
    this.size = 0;
    this.distinct = 0;
    this.height = 1;
    this.splits = 0;
    this.merges = 0;
    this.lookups = 0;
    this.rangeScans = 0;
  }
  _findLeaf(key) {
    let node = this.root;
    while (!node.leaf) {
      let i = 0;
      while (i < node.keys.length && compareValues(key, node.keys[i]) >= 0) i++;
      node = node.children[i];
    }
    return node;
  }
  _pos(node, key) {
    let lo = 0;
    let hi = node.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareValues(node.keys[mid], key) < 0) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  has(key) {
    if (key === null || key === undefined) return false;
    const leaf = this._findLeaf(key);
    const i = this._pos(leaf, key);
    return i < leaf.keys.length && compareValues(leaf.keys[i], key) === 0;
  }
  get(key) {
    this.lookups++;
    if (key === null || key === undefined) return [];
    const leaf = this._findLeaf(key);
    const i = this._pos(leaf, key);
    if (i >= leaf.keys.length || compareValues(leaf.keys[i], key) !== 0) return [];
    return [...leaf.vals[i]];
  }
  insert(key, value) {
    if (key === null || key === undefined) return false;
    const path = [];
    let node = this.root;
    while (!node.leaf) {
      let i = 0;
      while (i < node.keys.length && compareValues(key, node.keys[i]) >= 0) i++;
      path.push([node, i]);
      node = node.children[i];
    }
    const i = this._pos(node, key);
    if (i < node.keys.length && compareValues(node.keys[i], key) === 0) {
      if (!node.vals[i].has(value)) { node.vals[i].add(value); this.size++; return true; }
      return false;
    }
    node.keys.splice(i, 0, key);
    node.vals.splice(i, 0, new Set([value]));
    this.size++;
    this.distinct++;
    if (node.keys.length > this.order) this._splitLeaf(node, path);
    return true;
  }
  _splitLeaf(leaf, path) {
    const mid = Math.ceil(leaf.keys.length / 2);
    const right = new Node(true);
    right.keys = leaf.keys.splice(mid);
    right.vals = leaf.vals.splice(mid);
    right.next = leaf.next;
    leaf.next = right;
    this.splits++;
    this._insertIntoParent(path, right.keys[0], right);
  }
  _insertIntoParent(path, key, rightChild) {
    if (path.length === 0) {
      const newRoot = new Node(false);
      newRoot.keys = [key];
      newRoot.children = [this.root, rightChild];
      this.root = newRoot;
      this.height++;
      return;
    }
    const [parent, idx] = path.pop();
    parent.keys.splice(idx, 0, key);
    parent.children.splice(idx + 1, 0, rightChild);
    if (parent.keys.length > this.order) {
      const mid = Math.ceil(parent.keys.length / 2);
      const promote = parent.keys[mid];
      const right = new Node(false);
      right.keys = parent.keys.splice(mid + 1);
      right.children = parent.children.splice(mid + 1);
      parent.keys.splice(mid, 1);
      this.splits++;
      this._insertIntoParent(path, promote, right);
    }
  }
  delete(key, value) {
    if (key === null || key === undefined) return false;
    const leaf = this._findLeaf(key);
    const i = this._pos(leaf, key);
    if (i >= leaf.keys.length || compareValues(leaf.keys[i], key) !== 0) return false;
    if (!leaf.vals[i].delete(value)) return false;
    this.size--;
    if (leaf.vals[i].size === 0) {
      leaf.keys.splice(i, 1);
      leaf.vals.splice(i, 1);
      this.distinct--;
      if (leaf.keys.length === 0 && leaf !== this.root) this._pruneEmpty();
    }
    return true;
  }
  _pruneEmpty() {
    const prune = (node) => {
      if (node.leaf) return node.keys.length > 0;
      for (let i = node.children.length - 1; i >= 0; i--) {
        if (!prune(node.children[i])) {
          node.children.splice(i, 1);
          if (i > 0) node.keys.splice(i - 1, 1); else if (node.keys.length) node.keys.splice(0, 1);
          this.merges++;
        }
      }
      return node.children.length > 0;
    };
    if (!this.root.leaf) {
      prune(this.root);
      while (!this.root.leaf && this.root.children.length === 1) { this.root = this.root.children[0]; this.height--; }
      if (!this.root.leaf && this.root.children.length === 0) { this.root = new Node(true); this.height = 1; }
    }
    let leaf = this._leftmost();
    while (leaf) {
      while (leaf.next && leaf.next.keys.length === 0) leaf.next = leaf.next.next;
      leaf = leaf.next;
    }
  }
  _leftmost() { let n = this.root; while (!n.leaf) n = n.children[0]; return n; }
  range(lo, hi, opts = {}) {
    this.rangeScans++;
    const loInclusive = opts.loInclusive !== false;
    const hiInclusive = opts.hiInclusive !== false;
    const out = [];
    let leaf = lo === null || lo === undefined ? this._leftmost() : this._findLeaf(lo);
    while (leaf) {
      for (let i = 0; i < leaf.keys.length; i++) {
        const k = leaf.keys[i];
        if (lo !== null && lo !== undefined) {
          const c = compareValues(k, lo);
          if (c < 0 || (c === 0 && !loInclusive)) continue;
        }
        if (hi !== null && hi !== undefined) {
          const c = compareValues(k, hi);
          if (c > 0 || (c === 0 && !hiInclusive)) return out;
        }
        for (const v of leaf.vals[i]) out.push(v);
        if (opts.limit && out.length >= opts.limit) return out.slice(0, opts.limit);
      }
      leaf = leaf.next;
    }
    return out;
  }
  entries() {
    const out = [];
    let leaf = this._leftmost();
    while (leaf) {
      for (let i = 0; i < leaf.keys.length; i++) for (const v of leaf.vals[i]) out.push([leaf.keys[i], v]);
      leaf = leaf.next;
    }
    return out;
  }
  keysInOrder() {
    const out = [];
    let leaf = this._leftmost();
    while (leaf) { out.push(...leaf.keys); leaf = leaf.next; }
    return out;
  }
  minKey() { const l = this._leftmost(); return l.keys.length ? l.keys[0] : null; }
  maxKey() {
    let leaf = this._leftmost();
    let last = null;
    while (leaf) { if (leaf.keys.length) last = leaf.keys[leaf.keys.length - 1]; leaf = leaf.next; }
    return last;
  }
  clear() { this.root = new Node(true); this.size = 0; this.distinct = 0; this.height = 1; }
  rebuild(pairs) {
    this.clear();
    const sorted = pairs.filter(([k]) => k !== null && k !== undefined).sort((a, b) => compareValues(a[0], b[0]));
    for (const [k, v] of sorted) this.insert(k, v);
    return this;
  }
  validate() {
    const errors = [];
    let counted = 0;
    let distinct = 0;
    let prev = null;
    let leaf = this._leftmost();
    const seenLeaves = new Set();
    while (leaf) {
      if (seenLeaves.has(leaf)) { errors.push("leaf cycle"); break; }
      seenLeaves.add(leaf);
      for (let i = 0; i < leaf.keys.length; i++) {
        if (i > 0 && compareValues(leaf.keys[i - 1], leaf.keys[i]) >= 0) errors.push("leaf keys out of order");
        if (prev !== null && compareValues(prev, leaf.keys[i]) >= 0) errors.push("global key order violated");
        prev = leaf.keys[i];
        counted += leaf.vals[i].size;
        distinct++;
        if (leaf.vals[i].size === 0) errors.push("empty value set");
      }
      leaf = leaf.next;
    }
    if (counted !== this.size) errors.push(`size mismatch counted=${counted} size=${this.size}`);
    if (distinct !== this.distinct) errors.push(`distinct mismatch counted=${distinct} distinct=${this.distinct}`);
    const checkInternal = (node, depth) => {
      if (node.leaf) return depth;
      if (node.children.length !== node.keys.length + 1) errors.push("internal fanout mismatch");
      let d = null;
      for (const child of node.children) {
        const cd = checkInternal(child, depth + 1);
        if (d === null) d = cd; else if (d !== cd) errors.push("unbalanced tree");
      }
      return d;
    };
    checkInternal(this.root, 1);
    return { ok: errors.length === 0, errors };
  }
  stats() {
    let leaves = 0;
    let leaf = this._leftmost();
    while (leaf) { leaves++; leaf = leaf.next; }
    return { name: this.name, column: this.column, kind: "btree", unique: this.unique, size: this.size, distinct: this.distinct, height: this.height, leaves, splits: this.splits, merges: this.merges, lookups: this.lookups, rangeScans: this.rangeScans, min: this.minKey(), max: this.maxKey() };
  }
  estimateEquality() { return this.distinct === 0 ? 0 : Math.max(1, Math.round(this.size / this.distinct)); }
  estimateRange(lo, hi) {
    if (this.distinct === 0) return 0;
    const mn = this.minKey();
    const mx = this.maxKey();
    if (typeof mn === "number" && typeof mx === "number" && mx > mn) {
      const a = lo === null || lo === undefined ? mn : Math.max(mn, lo);
      const b = hi === null || hi === undefined ? mx : Math.min(mx, hi);
      const frac = Math.max(0, Math.min(1, (b - a) / (mx - mn)));
      return Math.max(1, Math.round(this.size * frac));
    }
    return Math.max(1, Math.round(this.size * 0.25));
  }
}
export function btreeKeyId(key) { return encodeKey(key); }
