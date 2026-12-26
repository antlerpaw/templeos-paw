import { Vec3 } from './vec.mjs';
import { AABB } from './ray.mjs';
import { Primitive } from './primitives.mjs';
class BVHNode {
  constructor(box, left = null, right = null, objects = null) {
    this.box = box; this.left = left; this.right = right; this.objects = objects;
  }
  isLeaf() { return this.objects !== null; }
}
export class BVH extends Primitive {
  constructor(objects, opts = {}) {
    super(null, opts.name || 'bvh');
    this.maxLeafSize = opts.maxLeafSize ?? 4;
    this.bins = opts.bins ?? 12;
    this.unbounded = [];
    const bounded = [];
    for (const o of objects) {
      const b = o.boundingBox();
      if (!b || !Number.isFinite(b.min.x)) this.unbounded.push(o);
      else bounded.push(o);
    }
    this.objects = bounded;
    this.stats = { nodes: 0, leaves: 0, maxDepth: 0, objectCount: bounded.length, unboundedCount: this.unbounded.length, buildMs: 0 };
    const start = performance.now();
    this.root = bounded.length ? this.build(bounded, 0) : null;
    this.stats.buildMs = performance.now() - start;
    this.box = this.root ? this.root.box : null;
    this.traversalStats = { rays: 0, nodeVisits: 0, objectTests: 0 };
  }
  build(objects, depth) {
    this.stats.nodes++;
    this.stats.maxDepth = Math.max(this.stats.maxDepth, depth);
    let box = objects[0].boundingBox();
    for (let i = 1; i < objects.length; i++) box = box.union(objects[i].boundingBox());
    if (objects.length <= this.maxLeafSize) {
      this.stats.leaves++;
      return new BVHNode(box, null, null, [...objects]);
    }
    const split = this.findBestSplit(objects, box);
    if (!split) {
      this.stats.leaves++;
      return new BVHNode(box, null, null, [...objects]);
    }
    const left = [], right = [];
    for (const o of objects) (o.centroid().get(split.axis) < split.position ? left : right).push(o);
    if (!left.length || !right.length) {
      const mid = Math.floor(objects.length / 2);
      const sorted = [...objects].sort((a, b) => a.centroid().get(split.axis) - b.centroid().get(split.axis));
      return new BVHNode(box, this.build(sorted.slice(0, mid), depth + 1), this.build(sorted.slice(mid), depth + 1));
    }
    return new BVHNode(box, this.build(left, depth + 1), this.build(right, depth + 1));
  }
  findBestSplit(objects, parentBox) {
    let bestCost = Infinity, best = null;
    const parentArea = parentBox.surfaceArea();
    if (parentArea <= 0) return null;
    for (let axis = 0; axis < 3; axis++) {
      let cMin = Infinity, cMax = -Infinity;
      for (const o of objects) { const c = o.centroid().get(axis); cMin = Math.min(cMin, c); cMax = Math.max(cMax, c); }
      if (cMax - cMin < 1e-9) continue;
      const bins = Array.from({ length: this.bins }, () => ({ count: 0, box: null }));
      for (const o of objects) {
        const c = o.centroid().get(axis);
        let idx = Math.floor(this.bins * (c - cMin) / (cMax - cMin));
        idx = Math.min(idx, this.bins - 1);
        bins[idx].count++;
        const b = o.boundingBox();
        bins[idx].box = bins[idx].box ? bins[idx].box.union(b) : b;
      }
      for (let i = 0; i < this.bins - 1; i++) {
        let leftBox = null, rightBox = null, leftCount = 0, rightCount = 0;
        for (let j = 0; j <= i; j++) if (bins[j].count) { leftCount += bins[j].count; leftBox = leftBox ? leftBox.union(bins[j].box) : bins[j].box; }
        for (let j = i + 1; j < this.bins; j++) if (bins[j].count) { rightCount += bins[j].count; rightBox = rightBox ? rightBox.union(bins[j].box) : bins[j].box; }
        if (!leftCount || !rightCount) continue;
        const cost = 0.125 + (leftCount * leftBox.surfaceArea() + rightCount * rightBox.surfaceArea()) / parentArea;
        if (cost < bestCost) {
          bestCost = cost;
          best = { axis, position: cMin + (cMax - cMin) * (i + 1) / this.bins, cost };
        }
      }
    }
    if (best && bestCost >= objects.length) return null;
    return best;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    this.traversalStats.rays++;
    let closest = null, best = tMax;
    for (const o of this.unbounded) {
      this.traversalStats.objectTests++;
      const rec = o.hit(ray, tMin, best);
      if (rec) { closest = rec; best = rec.t; }
    }
    if (!this.root) return closest;
    const stack = [this.root];
    while (stack.length) {
      const node = stack.pop();
      this.traversalStats.nodeVisits++;
      if (!node.box.hit(ray, tMin, best)) continue;
      if (node.isLeaf()) {
        for (const o of node.objects) {
          this.traversalStats.objectTests++;
          const rec = o.hit(ray, tMin, best);
          if (rec) { closest = rec; best = rec.t; }
        }
      } else {
        const leftHit = node.left.box.hitInterval(ray, tMin, best);
        const rightHit = node.right.box.hitInterval(ray, tMin, best);
        if (leftHit && rightHit) {
          if (leftHit.tMin < rightHit.tMin) { stack.push(node.right); stack.push(node.left); }
          else { stack.push(node.left); stack.push(node.right); }
        } else if (leftHit) stack.push(node.left);
        else if (rightHit) stack.push(node.right);
      }
    }
    return closest;
  }
  anyHit(ray, tMin = 0.001, tMax = Infinity, ignore = null) {
    for (const o of this.unbounded) if (o !== ignore && o.hit(ray, tMin, tMax)) return true;
    if (!this.root) return false;
    const stack = [this.root];
    while (stack.length) {
      const node = stack.pop();
      if (!node.box.hit(ray, tMin, tMax)) continue;
      if (node.isLeaf()) {
        for (const o of node.objects) if (o !== ignore && o.hit(ray, tMin, tMax)) return true;
      } else { stack.push(node.left); stack.push(node.right); }
    }
    return false;
  }
  boundingBox() { return this.box; }
  centroid() { return this.box ? this.box.centroid() : Vec3.zero(); }
  flatten() {
    const out = [];
    const walk = (node, depth) => {
      if (!node) return;
      out.push({ depth, leaf: node.isLeaf(), count: node.isLeaf() ? node.objects.length : 0, box: node.box.toJSON(), area: node.box.surfaceArea() });
      if (!node.isLeaf()) { walk(node.left, depth + 1); walk(node.right, depth + 1); }
    };
    walk(this.root, 0);
    return out;
  }
  resetTraversalStats() { this.traversalStats = { rays: 0, nodeVisits: 0, objectTests: 0 }; }
}
export function buildBVH(objects, opts) { return new BVH(objects, opts); }
export function bruteForceHit(objects, ray, tMin = 0.001, tMax = Infinity) {
  let closest = null, best = tMax;
  for (const o of objects) { const rec = o.hit(ray, tMin, best); if (rec) { closest = rec; best = rec.t; } }
  return closest;
}
