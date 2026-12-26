import { BBox, Vec2 } from "./geometry.mjs";
import { entityBounds } from "./primitives.mjs";
export class GridIndex {
  constructor(cellSize = 10) {
    if (!(cellSize > 0)) throw new RangeError("cell size must be positive");
    this.cellSize = cellSize;
    this.cells = new Map();
    this.entries = new Map();
  }
  cellKey(cx, cy) {
    return `${cx},${cy}`;
  }
  cellRange(box) {
    return {
      x0: Math.floor(box.minX / this.cellSize),
      y0: Math.floor(box.minY / this.cellSize),
      x1: Math.floor(box.maxX / this.cellSize),
      y1: Math.floor(box.maxY / this.cellSize),
    };
  }
  insert(id, box) {
    if (this.entries.has(id)) this.remove(id);
    const stored = box.clone();
    this.entries.set(id, stored);
    const range = this.cellRange(stored);
    for (let cx = range.x0; cx <= range.x1; cx++) {
      for (let cy = range.y0; cy <= range.y1; cy++) {
        const key = this.cellKey(cx, cy);
        if (!this.cells.has(key)) this.cells.set(key, new Set());
        this.cells.get(key).add(id);
      }
    }
    return this;
  }
  insertEntity(entity) {
    return this.insert(entity.id, entityBounds(entity));
  }
  remove(id) {
    const box = this.entries.get(id);
    if (!box) return false;
    const range = this.cellRange(box);
    for (let cx = range.x0; cx <= range.x1; cx++) {
      for (let cy = range.y0; cy <= range.y1; cy++) {
        const key = this.cellKey(cx, cy);
        const set = this.cells.get(key);
        if (set) {
          set.delete(id);
          if (set.size === 0) this.cells.delete(key);
        }
      }
    }
    this.entries.delete(id);
    return true;
  }
  update(id, box) {
    this.remove(id);
    return this.insert(id, box);
  }
  updateEntity(entity) {
    return this.update(entity.id, entityBounds(entity));
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
  }
  get size() {
    return this.entries.size;
  }
  queryBox(box) {
    const range = this.cellRange(box);
    const found = new Set();
    for (let cx = range.x0; cx <= range.x1; cx++) {
      for (let cy = range.y0; cy <= range.y1; cy++) {
        const set = this.cells.get(this.cellKey(cx, cy));
        if (!set) continue;
        for (const id of set) {
          const entry = this.entries.get(id);
          if (entry && entry.intersects(box)) found.add(id);
        }
      }
    }
    return [...found];
  }
  queryPoint(p, tolerance = 0) {
    const v = Vec2.from(p);
    const box = new BBox(v.x - tolerance, v.y - tolerance, v.x + tolerance, v.y + tolerance);
    return this.queryBox(box);
  }
  queryRadius(center, radius) {
    const c = Vec2.from(center);
    const box = new BBox(c.x - radius, c.y - radius, c.x + radius, c.y + radius);
    return this.queryBox(box).filter((id) => this.entries.get(id).distanceToPoint(c) <= radius);
  }
  nearest(p, maxDistance = Infinity) {
    const v = Vec2.from(p);
    let best = null;
    let bestDist = maxDistance;
    for (const [id, box] of this.entries) {
      const d = box.distanceToPoint(v);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best === null ? null : { id: best, distance: bestDist };
  }
  rebuild(entities) {
    this.clear();
    for (const entity of entities) this.insertEntity(entity);
    return this;
  }
  stats() {
    let maxOccupancy = 0;
    let totalRefs = 0;
    for (const set of this.cells.values()) {
      maxOccupancy = Math.max(maxOccupancy, set.size);
      totalRefs += set.size;
    }
    return {
      entries: this.entries.size,
      cells: this.cells.size,
      totalRefs,
      maxOccupancy,
      avgRefsPerEntry: this.entries.size ? totalRefs / this.entries.size : 0,
    };
  }
}
class QuadNode {
  constructor(bounds, depth) {
    this.bounds = bounds;
    this.depth = depth;
    this.items = [];
    this.children = null;
  }
}
export class QuadTree {
  constructor(bounds, capacity = 8, maxDepth = 10) {
    this.root = new QuadNode(bounds.clone(), 0);
    this.capacity = capacity;
    this.maxDepth = maxDepth;
    this.entries = new Map();
  }
  static fromEntities(entities, padding = 1) {
    const box = new BBox();
    for (const e of entities) box.expandByBox(entityBounds(e));
    if (box.isEmpty()) box.expandByPoint({ x: 0, y: 0 });
    const tree = new QuadTree(box.inflated(padding));
    for (const e of entities) tree.insert(e.id, entityBounds(e));
    return tree;
  }
  get size() {
    return this.entries.size;
  }
  insert(id, box) {
    if (this.entries.has(id)) this.remove(id);
    if (!this.root.bounds.intersects(box)) this.growToFit(box);
    this.entries.set(id, box.clone());
    this.insertInto(this.root, { id, box: box.clone() });
    return this;
  }
  insertEntity(entity) {
    return this.insert(entity.id, entityBounds(entity));
  }
  growToFit(box) {
    const union = this.root.bounds.union(box).inflated(1);
    const items = [...this.entries.entries()];
    this.root = new QuadNode(union, 0);
    this.entries.clear();
    for (const [id, b] of items) {
      this.entries.set(id, b);
      this.insertInto(this.root, { id, box: b.clone() });
    }
  }
  insertInto(node, item) {
    if (node.children) {
      const child = this.childFor(node, item.box);
      if (child) {
        this.insertInto(child, item);
        return;
      }
    }
    node.items.push(item);
    if (node.items.length > this.capacity && node.depth < this.maxDepth && !node.children) {
      this.split(node);
      const staying = [];
      for (const existing of node.items) {
        const child = this.childFor(node, existing.box);
        if (child) this.insertInto(child, existing);
        else staying.push(existing);
      }
      node.items = staying;
    }
  }
  split(node) {
    const { minX, minY, maxX, maxY } = node.bounds;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    node.children = [
      new QuadNode(new BBox(minX, minY, midX, midY), node.depth + 1),
      new QuadNode(new BBox(midX, minY, maxX, midY), node.depth + 1),
      new QuadNode(new BBox(minX, midY, midX, maxY), node.depth + 1),
      new QuadNode(new BBox(midX, midY, maxX, maxY), node.depth + 1),
    ];
  }
  childFor(node, box) {
    if (!node.children) return null;
    for (const child of node.children) {
      if (child.bounds.containsBox(box)) return child;
    }
    return null;
  }
  remove(id) {
    if (!this.entries.has(id)) return false;
    this.entries.delete(id);
    const prune = (node) => {
      node.items = node.items.filter((item) => item.id !== id);
      if (node.children) node.children.forEach(prune);
    };
    prune(this.root);
    return true;
  }
  update(id, box) {
    this.remove(id);
    return this.insert(id, box);
  }
  queryBox(box) {
    const out = [];
    const visit = (node) => {
      if (!node.bounds.intersects(box)) return;
      for (const item of node.items) {
        if (item.box.intersects(box)) out.push(item.id);
      }
      if (node.children) node.children.forEach(visit);
    };
    visit(this.root);
    return [...new Set(out)];
  }
  queryPoint(p, tolerance = 0) {
    const v = Vec2.from(p);
    return this.queryBox(new BBox(v.x - tolerance, v.y - tolerance, v.x + tolerance, v.y + tolerance));
  }
  nearest(p) {
    const v = Vec2.from(p);
    let best = null;
    let bestDist = Infinity;
    for (const [id, box] of this.entries) {
      const d = box.distanceToPoint(v);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best === null ? null : { id: best, distance: bestDist };
  }
  depthStats() {
    let nodes = 0;
    let leaves = 0;
    let maxDepth = 0;
    const visit = (node) => {
      nodes += 1;
      maxDepth = Math.max(maxDepth, node.depth);
      if (!node.children) leaves += 1;
      else node.children.forEach(visit);
    };
    visit(this.root);
    return { nodes, leaves, maxDepth, entries: this.entries.size };
  }
  clear() {
    const bounds = this.root.bounds.clone();
    this.root = new QuadNode(bounds, 0);
    this.entries.clear();
  }
}
export class RTreeLite {
  constructor(maxEntries = 8) {
    this.maxEntries = Math.max(4, maxEntries);
    this.items = new Map();
    this.sorted = [];
    this.dirty = false;
  }
  insert(id, box) {
    this.items.set(id, box.clone());
    this.dirty = true;
    return this;
  }
  insertEntity(entity) {
    return this.insert(entity.id, entityBounds(entity));
  }
  remove(id) {
    const had = this.items.delete(id);
    if (had) this.dirty = true;
    return had;
  }
  get size() {
    return this.items.size;
  }
  rebuild() {
    const entries = [...this.items.entries()].map(([id, box]) => ({ id, box, cx: box.center().x }));
    entries.sort((a, b) => a.cx - b.cx);
    const stripCount = Math.max(1, Math.ceil(Math.sqrt(Math.ceil(entries.length / this.maxEntries))));
    const stripSize = Math.ceil(entries.length / stripCount);
    this.sorted = [];
    for (let s = 0; s < entries.length; s += stripSize) {
      const strip = entries.slice(s, s + stripSize);
      strip.sort((a, b) => a.box.center().y - b.box.center().y);
      this.sorted.push(...strip);
    }
    this.dirty = false;
    return this;
  }
  queryBox(box) {
    if (this.dirty) this.rebuild();
    const out = [];
    for (const entry of this.sorted) {
      if (entry.box.minX > box.maxX && entry.cx > box.maxX + 1000) continue;
      if (entry.box.intersects(box)) out.push(entry.id);
    }
    return out;
  }
  queryPoint(p, tolerance = 0) {
    const v = Vec2.from(p);
    return this.queryBox(new BBox(v.x - tolerance, v.y - tolerance, v.x + tolerance, v.y + tolerance));
  }
  nearest(p) {
    const v = Vec2.from(p);
    let best = null;
    let bestDist = Infinity;
    for (const [id, box] of this.items) {
      const d = box.distanceToPoint(v);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best === null ? null : { id: best, distance: bestDist };
  }
  bounds() {
    const box = new BBox();
    for (const b of this.items.values()) box.expandByBox(b);
    return box;
  }
  clear() {
    this.items.clear();
    this.sorted = [];
    this.dirty = false;
  }
}
export function chooseCellSize(entities) {
  if (!entities.length) return 10;
  const box = new BBox();
  let totalArea = 0;
  for (const e of entities) {
    const b = entityBounds(e);
    box.expandByBox(b);
    totalArea += Math.max(1, b.area());
  }
  const avgSide = Math.sqrt(totalArea / entities.length);
  const extentSide = Math.sqrt(Math.max(1, box.area())) / Math.max(1, Math.sqrt(entities.length));
  return Math.max(0.001, (avgSide + extentSide) / 2);
}
