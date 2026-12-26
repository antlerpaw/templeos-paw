import { Vec3 } from './vec.mjs';
import { Mat4 } from './mat.mjs';
import { Mesh, rayTriangleIntersect, pointInMesh } from './mesh.mjs';
export class Aabb {
  constructor(min, max) {
    this.min = min.clone();
    this.max = max.clone();
  }
  static fromPoints(points) {
    if (points.length === 0) return new Aabb(Vec3.zero(), Vec3.zero());
    let min = points[0].clone();
    let max = points[0].clone();
    for (const p of points) {
      min = min.componentMin(p);
      max = max.componentMax(p);
    }
    return new Aabb(min, max);
  }
  static fromMesh(mesh) {
    return Aabb.fromPoints(mesh.vertices);
  }
  static empty() {
    const inf = Infinity;
    return new Aabb(new Vec3(inf, inf, inf), new Vec3(-inf, -inf, -inf));
  }
  clone() {
    return new Aabb(this.min, this.max);
  }
  size() {
    return this.max.sub(this.min);
  }
  center() {
    return this.min.add(this.max).scale(0.5);
  }
  volume() {
    const s = this.size();
    return Math.max(0, s.x) * Math.max(0, s.y) * Math.max(0, s.z);
  }
  surfaceArea() {
    const s = this.size();
    return 2 * (s.x * s.y + s.y * s.z + s.x * s.z);
  }
  expand(amount) {
    const d = new Vec3(amount, amount, amount);
    return new Aabb(this.min.sub(d), this.max.add(d));
  }
  union(other) {
    return new Aabb(this.min.componentMin(other.min), this.max.componentMax(other.max));
  }
  intersection(other) {
    const min = this.min.componentMax(other.min);
    const max = this.max.componentMin(other.max);
    if (min.x > max.x || min.y > max.y || min.z > max.z) return null;
    return new Aabb(min, max);
  }
  intersects(other) {
    return (
      this.min.x <= other.max.x && this.max.x >= other.min.x &&
      this.min.y <= other.max.y && this.max.y >= other.min.y &&
      this.min.z <= other.max.z && this.max.z >= other.min.z
    );
  }
  containsPoint(p) {
    return (
      p.x >= this.min.x && p.x <= this.max.x &&
      p.y >= this.min.y && p.y <= this.max.y &&
      p.z >= this.min.z && p.z <= this.max.z
    );
  }
  contains(other) {
    return this.containsPoint(other.min) && this.containsPoint(other.max);
  }
  transformed(mat) {
    const corners = [];
    for (const x of [this.min.x, this.max.x]) {
      for (const y of [this.min.y, this.max.y]) {
        for (const z of [this.min.z, this.max.z]) {
          corners.push(mat.transformPoint(new Vec3(x, y, z)));
        }
      }
    }
    return Aabb.fromPoints(corners);
  }
  rayIntersect(origin, dir) {
    let tmin = 0;
    let tmax = Infinity;
    const axes = [
      [origin.x, dir.x, this.min.x, this.max.x],
      [origin.y, dir.y, this.min.y, this.max.y],
      [origin.z, dir.z, this.min.z, this.max.z],
    ];
    for (const [o, d, lo, hi] of axes) {
      if (Math.abs(d) < 1e-12) {
        if (o < lo || o > hi) return null;
      } else {
        let t1 = (lo - o) / d;
        let t2 = (hi - o) / d;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    return { tmin, tmax };
  }
  closestPoint(p) {
    return new Vec3(
      Math.max(this.min.x, Math.min(this.max.x, p.x)),
      Math.max(this.min.y, Math.min(this.max.y, p.y)),
      Math.max(this.min.z, Math.min(this.max.z, p.z)),
    );
  }
  distanceToPoint(p) {
    return p.distanceTo(this.closestPoint(p));
  }
}
export class BvhNode {
  constructor(bounds, left = null, right = null, items = null) {
    this.bounds = bounds;
    this.left = left;
    this.right = right;
    this.items = items;
  }
  isLeaf() {
    return this.items !== null;
  }
}
export class Bvh {
  constructor(items, maxLeafSize = 8) {
    this.items = items;
    this.root = this.build(items.map((_, i) => i), maxLeafSize);
  }
  static fromMesh(mesh, maxLeafSize = 8) {
    const items = mesh.faces.map((face, i) => {
      const pts = mesh.faceVertices(face);
      return { index: i, bounds: Aabb.fromPoints(pts), centroid: mesh.faceCentroid(face) };
    });
    const bvh = new Bvh(items, maxLeafSize);
    bvh.mesh = mesh;
    return bvh;
  }
  build(indices, maxLeafSize) {
    if (indices.length === 0) return new BvhNode(Aabb.empty(), null, null, []);
    let bounds = this.items[indices[0]].bounds.clone();
    for (const i of indices) bounds = bounds.union(this.items[i].bounds);
    if (indices.length <= maxLeafSize) return new BvhNode(bounds, null, null, indices);
    const size = bounds.size();
    const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
    const sorted = [...indices].sort((a, b) => this.items[a].centroid[axis] - this.items[b].centroid[axis]);
    const mid = Math.floor(sorted.length / 2);
    const left = this.build(sorted.slice(0, mid), maxLeafSize);
    const right = this.build(sorted.slice(mid), maxLeafSize);
    return new BvhNode(bounds, left, right, null);
  }
  queryAabb(box, node = this.root, out = []) {
    if (!node || !node.bounds.intersects(box)) return out;
    if (node.isLeaf()) {
      for (const i of node.items) {
        if (this.items[i].bounds.intersects(box)) out.push(this.items[i]);
      }
      return out;
    }
    this.queryAabb(box, node.left, out);
    this.queryAabb(box, node.right, out);
    return out;
  }
  queryPoint(point, node = this.root, out = []) {
    if (!node || !node.bounds.containsPoint(point)) return out;
    if (node.isLeaf()) {
      for (const i of node.items) {
        if (this.items[i].bounds.containsPoint(point)) out.push(this.items[i]);
      }
      return out;
    }
    this.queryPoint(point, node.left, out);
    this.queryPoint(point, node.right, out);
    return out;
  }
  raycast(origin, dir) {
    if (!this.mesh) throw new Error('raycast needs Bvh.fromMesh');
    let best = null;
    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      const hitBox = node.bounds.rayIntersect(origin, dir);
      if (!hitBox) continue;
      if (best && hitBox.tmin > best.t) continue;
      if (node.isLeaf()) {
        for (const i of node.items) {
          const face = this.mesh.faces[this.items[i].index];
          const [a, b, c] = this.mesh.faceVertices(face);
          const hit = rayTriangleIntersect(origin, dir, a, b, c);
          if (hit && (!best || hit.t < best.t)) {
            best = { ...hit, faceIndex: this.items[i].index };
          }
        }
      } else {
        stack.push(node.left, node.right);
      }
    }
    return best;
  }
  depth(node = this.root) {
    if (!node || node.isLeaf()) return 1;
    return 1 + Math.max(this.depth(node.left), this.depth(node.right));
  }
  nodeCount(node = this.root) {
    if (!node) return 0;
    if (node.isLeaf()) return 1;
    return 1 + this.nodeCount(node.left) + this.nodeCount(node.right);
  }
}
export function segmentIntersectsTriangle(a, b, triA, triB, triC) {
  const dir = b.sub(a);
  const len = dir.length();
  if (len < 1e-12) return false;
  const hit = rayTriangleIntersect(a, dir.scale(1 / len), triA, triB, triC);
  return hit !== null && hit.t <= len + 1e-9;
}
export function meshesInterfere(meshA, meshB) {
  const boundsA = Aabb.fromMesh(meshA);
  const boundsB = Aabb.fromMesh(meshB);
  if (!boundsA.intersects(boundsB)) return { interferes: false, reason: 'aabb-separated' };
  const bvhB = Bvh.fromMesh(meshB);
  for (const face of meshA.faces) {
    const pts = meshA.faceVertices(face);
    const faceBox = Aabb.fromPoints(pts);
    const candidates = bvhB.queryAabb(faceBox);
    for (const candidate of candidates) {
      const triB = meshB.faceVertices(meshB.faces[candidate.index]);
      const edges = [[pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[0]]];
      for (const [e0, e1] of edges) {
        if (segmentIntersectsTriangle(e0, e1, triB[0], triB[1], triB[2])) {
          return { interferes: true, reason: 'edge-triangle' };
        }
      }
      const edgesB = [[triB[0], triB[1]], [triB[1], triB[2]], [triB[2], triB[0]]];
      for (const [e0, e1] of edgesB) {
        if (segmentIntersectsTriangle(e0, e1, pts[0], pts[1], pts[2])) {
          return { interferes: true, reason: 'edge-triangle' };
        }
      }
    }
  }
  if (meshA.vertices.length > 0 && pointInMesh(meshB, meshA.vertices[0])) {
    return { interferes: true, reason: 'a-inside-b' };
  }
  if (meshB.vertices.length > 0 && pointInMesh(meshA, meshB.vertices[0])) {
    return { interferes: true, reason: 'b-inside-a' };
  }
  return { interferes: false, reason: 'no-contact' };
}
export class PartInstance {
  constructor(name, mesh, transform = Mat4.identity()) {
    this.name = name;
    this.mesh = mesh;
    this.transform = transform;
    this.visible = true;
  }
  worldMesh() {
    return this.mesh.transformed(this.transform);
  }
  worldBounds() {
    return Aabb.fromMesh(this.mesh).transformed(this.transform);
  }
  setPosition(x, y, z) {
    const current = this.transform.clone();
    current.e[3] = x;
    current.e[7] = y;
    current.e[11] = z;
    this.transform = current;
    return this;
  }
  translate(dx, dy, dz) {
    this.transform = Mat4.translation(dx, dy, dz).multiply(this.transform);
    return this;
  }
  rotateAxis(axis, angle) {
    this.transform = Mat4.rotationAxis(axis, angle).multiply(this.transform);
    return this;
  }
}
export class Assembly {
  constructor(name = 'assembly') {
    this.name = name;
    this.parts = [];
  }
  addPart(name, mesh, transform = Mat4.identity()) {
    const part = new PartInstance(name, mesh, transform);
    this.parts.push(part);
    return part;
  }
  getPart(name) {
    return this.parts.find((p) => p.name === name) ?? null;
  }
  removePart(name) {
    const before = this.parts.length;
    this.parts = this.parts.filter((p) => p.name !== name);
    return this.parts.length !== before;
  }
  bounds() {
    if (this.parts.length === 0) return Aabb.empty();
    let result = this.parts[0].worldBounds();
    for (let i = 1; i < this.parts.length; i++) result = result.union(this.parts[i].worldBounds());
    return result;
  }
  totalVolume() {
    return this.parts.reduce((sum, p) => sum + p.worldMesh().volume(), 0);
  }
  mergedMesh() {
    return Mesh.mergeAll(this.parts.filter((p) => p.visible).map((p) => p.worldMesh()), this.name);
  }
  interferencePairs() {
    const pairs = [];
    const world = this.parts.map((p) => ({ part: p, mesh: p.worldMesh(), bounds: p.worldBounds() }));
    for (let i = 0; i < world.length; i++) {
      for (let j = i + 1; j < world.length; j++) {
        if (!world[i].bounds.intersects(world[j].bounds)) continue;
        const result = meshesInterfere(world[i].mesh, world[j].mesh);
        if (result.interferes) {
          pairs.push({ a: world[i].part.name, b: world[j].part.name, reason: result.reason });
        }
      }
    }
    return pairs;
  }
  hasInterference() {
    return this.interferencePairs().length > 0;
  }
  clearanceBetween(nameA, nameB) {
    const a = this.getPart(nameA);
    const b = this.getPart(nameB);
    if (!a || !b) throw new Error('unknown part in clearance check');
    const boxA = a.worldBounds();
    const boxB = b.worldBounds();
    if (boxA.intersects(boxB)) return 0;
    const dx = Math.max(boxB.min.x - boxA.max.x, boxA.min.x - boxB.max.x, 0);
    const dy = Math.max(boxB.min.y - boxA.max.y, boxA.min.y - boxB.max.y, 0);
    const dz = Math.max(boxB.min.z - boxA.max.z, boxA.min.z - boxB.max.z, 0);
    return Math.hypot(dx, dy, dz);
  }
  billOfMaterials() {
    return this.parts.map((p) => ({
      name: p.name,
      volume: p.worldMesh().volume(),
      bounds: p.worldBounds(),
    }));
  }
}
