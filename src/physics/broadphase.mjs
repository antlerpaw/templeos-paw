import { V2, V3 } from './vec.mjs';
import { AABB, AABB3 } from './shapes.mjs';

export function pairKey(a, b) {
  return a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
}
export function sortPairs(pairs) {
  pairs.sort((p, q) => (p[0].id - q[0].id) || (p[1].id - q[1].id));
  return pairs;
}
function orderedPair(a, b) {
  return a.id < b.id ? [a, b] : [b, a];
}
function canPair(a, b) {
  if (a === b) return false;
  if (a.sleeping && b.sleeping) return false;
  if (typeof a.canCollideWith === 'function') return a.canCollideWith(b);
  return !(a.isStatic && b.isStatic);
}

export function bruteForcePairs(bodies, margin = 0) {
  const pairs = [];
  const boxes = bodies.map((body) => body.aabb(margin));
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      if (!canPair(bodies[i], bodies[j])) continue;
      if (boxes[i].overlaps(boxes[j])) pairs.push(orderedPair(bodies[i], bodies[j]));
    }
  }
  return sortPairs(pairs);
}

export class SpatialHash2D {
  constructor(cellSize = 2) {
    if (!(cellSize > 0)) throw new Error('cell size must be positive');
    this.cellSize = cellSize;
    this.cells = new Map();
    this.entries = new Map();
  }
  cellCoord(value) {
    return Math.floor(value / this.cellSize);
  }
  cellKey(cx, cy) {
    return `${cx},${cy}`;
  }
  cellsForAABB(box) {
    const x0 = this.cellCoord(box.min.x);
    const x1 = this.cellCoord(box.max.x);
    const y0 = this.cellCoord(box.min.y);
    const y1 = this.cellCoord(box.max.y);
    const keys = [];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) keys.push(this.cellKey(x, y));
    }
    return keys;
  }
  insert(body, box = null) {
    const aabb = box ?? body.aabb();
    const keys = this.cellsForAABB(aabb);
    this.entries.set(body.id, { body, aabb, keys });
    for (const key of keys) {
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = new Set();
        this.cells.set(key, bucket);
      }
      bucket.add(body.id);
    }
    return this;
  }
  remove(body) {
    const entry = this.entries.get(body.id);
    if (!entry) return false;
    for (const key of entry.keys) {
      const bucket = this.cells.get(key);
      if (bucket) {
        bucket.delete(body.id);
        if (bucket.size === 0) this.cells.delete(key);
      }
    }
    this.entries.delete(body.id);
    return true;
  }
  update(body, box = null) {
    this.remove(body);
    return this.insert(body, box);
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
    return this;
  }
  rebuild(bodies, margin = 0) {
    this.clear();
    for (const body of bodies) this.insert(body, body.aabb(margin));
    return this;
  }
  queryAABB(box) {
    const found = new Map();
    for (const key of this.cellsForAABB(box)) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      for (const id of bucket) {
        const entry = this.entries.get(id);
        if (entry && entry.aabb.overlaps(box)) found.set(id, entry.body);
      }
    }
    return [...found.values()].sort((a, b) => a.id - b.id);
  }
  queryPoint(point) {
    const key = this.cellKey(this.cellCoord(point.x), this.cellCoord(point.y));
    const bucket = this.cells.get(key);
    if (!bucket) return [];
    const out = [];
    for (const id of bucket) {
      const entry = this.entries.get(id);
      if (entry && entry.aabb.containsPoint(point)) out.push(entry.body);
    }
    return out.sort((a, b) => a.id - b.id);
  }
  queryCircle(center, radius) {
    const box = AABB.fromCenterHalf(center, new V2(radius, radius));
    return this.queryAABB(box).filter((body) => {
      const entry = this.entries.get(body.id);
      return entry.aabb.distanceToPoint(center) <= radius;
    });
  }
  pairs() {
    const seen = new Set();
    const out = [];
    for (const bucket of this.cells.values()) {
      const ids = [...bucket].sort((a, b) => a - b);
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = `${ids[i]}:${ids[j]}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const a = this.entries.get(ids[i]);
          const b = this.entries.get(ids[j]);
          if (!a || !b) continue;
          if (!canPair(a.body, b.body)) continue;
          if (!a.aabb.overlaps(b.aabb)) continue;
          out.push(orderedPair(a.body, b.body));
        }
      }
    }
    return sortPairs(out);
  }
  stats() {
    let maxBucket = 0;
    let total = 0;
    for (const bucket of this.cells.values()) {
      maxBucket = Math.max(maxBucket, bucket.size);
      total += bucket.size;
    }
    return {
      bodies: this.entries.size,
      cells: this.cells.size,
      maxBucket,
      averageBucket: this.cells.size ? total / this.cells.size : 0,
    };
  }
}

export class SweepAndPrune2D {
  constructor(axis = 0) {
    this.axis = axis;
    this.endpoints = [];
    this.boxes = new Map();
  }
  rebuild(bodies, margin = 0) {
    this.boxes.clear();
    this.endpoints = [];
    for (const body of bodies) {
      const box = body.aabb(margin);
      this.boxes.set(body.id, { body, box });
      const min = this.axis === 0 ? box.min.x : box.min.y;
      const max = this.axis === 0 ? box.max.x : box.max.y;
      this.endpoints.push({ value: min, body, isMin: true });
      this.endpoints.push({ value: max, body, isMin: false });
    }
    this.endpoints.sort((a, b) => {
      if (a.value !== b.value) return a.value - b.value;
      if (a.isMin !== b.isMin) return a.isMin ? -1 : 1;
      return a.body.id - b.body.id;
    });
    return this;
  }
  pairs() {
    const active = new Map();
    const out = [];
    const seen = new Set();
    for (const endpoint of this.endpoints) {
      const body = endpoint.body;
      if (endpoint.isMin) {
        for (const other of active.values()) {
          if (!canPair(body, other)) continue;
          const a = this.boxes.get(body.id);
          const b = this.boxes.get(other.id);
          if (!a.box.overlaps(b.box)) continue;
          const key = pairKey(body, other);
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(orderedPair(body, other));
        }
        active.set(body.id, body);
      } else {
        active.delete(body.id);
      }
    }
    return sortPairs(out);
  }
  queryAABB(box) {
    const out = [];
    for (const entry of this.boxes.values()) {
      if (entry.box.overlaps(box)) out.push(entry.body);
    }
    return out.sort((a, b) => a.id - b.id);
  }
}

export class SpatialHash3D {
  constructor(cellSize = 2) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.entries = new Map();
  }
  cellCoord(value) { return Math.floor(value / this.cellSize); }
  cellKey(x, y, z) { return `${x},${y},${z}`; }
  cellsForAABB(box) {
    const keys = [];
    const x0 = this.cellCoord(box.min.x); const x1 = this.cellCoord(box.max.x);
    const y0 = this.cellCoord(box.min.y); const y1 = this.cellCoord(box.max.y);
    const z0 = this.cellCoord(box.min.z); const z1 = this.cellCoord(box.max.z);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) keys.push(this.cellKey(x, y, z));
      }
    }
    return keys;
  }
  insert(body, box = null) {
    const aabb = box ?? body.aabb3();
    const keys = this.cellsForAABB(aabb);
    this.entries.set(body.id, { body, aabb, keys });
    for (const key of keys) {
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = new Set();
        this.cells.set(key, bucket);
      }
      bucket.add(body.id);
    }
    return this;
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
    return this;
  }
  rebuild(bodies, margin = 0) {
    this.clear();
    for (const body of bodies) this.insert(body, body.aabb3(margin));
    return this;
  }
  queryAABB(box) {
    const found = new Map();
    for (const key of this.cellsForAABB(box)) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      for (const id of bucket) {
        const entry = this.entries.get(id);
        if (entry && entry.aabb.overlaps(box)) found.set(id, entry.body);
      }
    }
    return [...found.values()].sort((a, b) => a.id - b.id);
  }
  querySphere(center, radius) {
    const box = AABB3.fromCenterHalf(center, new V3(radius, radius, radius));
    return this.queryAABB(box).filter((body) => {
      const entry = this.entries.get(body.id);
      return entry.aabb.closestPoint(center).distance(center) <= radius;
    });
  }
  pairs() {
    const seen = new Set();
    const out = [];
    for (const bucket of this.cells.values()) {
      const ids = [...bucket].sort((a, b) => a - b);
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = `${ids[i]}:${ids[j]}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const a = this.entries.get(ids[i]);
          const b = this.entries.get(ids[j]);
          if (!a || !b) continue;
          if (a.body.isStatic && b.body.isStatic) continue;
          if (a.body.sleeping && b.body.sleeping) continue;
          if (!a.aabb.overlaps(b.aabb)) continue;
          out.push(orderedPair(a.body, b.body));
        }
      }
    }
    return sortPairs(out);
  }
}

export class SweepAndPrune3D {
  constructor(axis = 0) {
    this.axis = axis;
    this.endpoints = [];
    this.boxes = new Map();
  }
  axisValue(v) {
    return this.axis === 0 ? v.x : this.axis === 1 ? v.y : v.z;
  }
  rebuild(bodies, margin = 0) {
    this.boxes.clear();
    this.endpoints = [];
    for (const body of bodies) {
      const box = body.aabb3(margin);
      this.boxes.set(body.id, { body, box });
      this.endpoints.push({ value: this.axisValue(box.min), body, isMin: true });
      this.endpoints.push({ value: this.axisValue(box.max), body, isMin: false });
    }
    this.endpoints.sort((a, b) => (a.value - b.value)
      || ((a.isMin ? 0 : 1) - (b.isMin ? 0 : 1))
      || (a.body.id - b.body.id));
    return this;
  }
  pairs() {
    const active = new Map();
    const out = [];
    for (const endpoint of this.endpoints) {
      if (endpoint.isMin) {
        for (const other of active.values()) {
          if (endpoint.body.isStatic && other.isStatic) continue;
          const a = this.boxes.get(endpoint.body.id);
          const b = this.boxes.get(other.id);
          if (a.box.overlaps(b.box)) out.push(orderedPair(endpoint.body, other));
        }
        active.set(endpoint.body.id, endpoint.body);
      } else {
        active.delete(endpoint.body.id);
      }
    }
    return sortPairs(out);
  }
}

export class DynamicTree2D {
  constructor() {
    this.root = null;
    this.leaves = new Map();
  }
  makeNode(box, body = null) {
    return { box: box.clone(), body, left: null, right: null, parent: null, height: 0 };
  }
  isLeaf(node) { return node && !node.left && !node.right; }
  rebuild(bodies, margin = 0) {
    this.root = null;
    this.leaves.clear();
    const sorted = bodies.slice().sort((a, b) => a.position.x - b.position.x || a.id - b.id);
    for (const body of sorted) this.insert(body, body.aabb(margin).expand(0.05));
    return this;
  }
  insert(body, box) {
    const leaf = this.makeNode(box, body);
    this.leaves.set(body.id, leaf);
    if (!this.root) {
      this.root = leaf;
      return this;
    }
    let sibling = this.root;
    while (!this.isLeaf(sibling)) {
      const leftCost = sibling.left.box.union(box).area();
      const rightCost = sibling.right.box.union(box).area();
      sibling = leftCost <= rightCost ? sibling.left : sibling.right;
    }
    const oldParent = sibling.parent;
    const newParent = this.makeNode(sibling.box.union(box));
    newParent.parent = oldParent;
    newParent.left = sibling;
    newParent.right = leaf;
    sibling.parent = newParent;
    leaf.parent = newParent;
    newParent.height = sibling.height + 1;
    if (oldParent) {
      if (oldParent.left === sibling) oldParent.left = newParent;
      else oldParent.right = newParent;
    } else {
      this.root = newParent;
    }
    let node = newParent.parent;
    while (node) {
      node.box = node.left.box.union(node.right.box);
      node.height = Math.max(node.left.height, node.right.height) + 1;
      node = node.parent;
    }
    return this;
  }
  queryAABB(box) {
    const out = [];
    const stack = this.root ? [this.root] : [];
    while (stack.length) {
      const node = stack.pop();
      if (!node.box.overlaps(box)) continue;
      if (this.isLeaf(node)) out.push(node.body);
      else {
        stack.push(node.left);
        stack.push(node.right);
      }
    }
    return out.sort((a, b) => a.id - b.id);
  }
  pairs() {
    const out = [];
    const seen = new Set();
    for (const leaf of this.leaves.values()) {
      const candidates = this.queryAABB(leaf.box);
      for (const other of candidates) {
        if (other.id <= leaf.body.id) continue;
        if (!canPair(leaf.body, other)) continue;
        const otherLeaf = this.leaves.get(other.id);
        if (!leaf.box.overlaps(otherLeaf.box)) continue;
        const key = pairKey(leaf.body, other);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push([leaf.body, other]);
      }
    }
    return sortPairs(out);
  }
  height() { return this.root ? this.root.height : 0; }
}

export function chooseBroadphase(name, cellSize = 2) {
  if (name === 'sap') return new SweepAndPrune2D(0);
  if (name === 'sap-y') return new SweepAndPrune2D(1);
  if (name === 'tree') return new DynamicTree2D();
  if (name === 'brute') {
    return {
      bodies: [],
      margin: 0,
      rebuild(bodies, margin = 0) { this.bodies = bodies; this.margin = margin; return this; },
      pairs() { return bruteForcePairs(this.bodies, this.margin); },
      queryAABB(box) {
        return this.bodies.filter((b) => b.aabb(this.margin).overlaps(box))
          .sort((a, b) => a.id - b.id);
      },
    };
  }
  return new SpatialHash2D(cellSize);
}
