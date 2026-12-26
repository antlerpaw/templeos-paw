import { Vec3, EPS } from './vec.mjs';
export class Ray {
  constructor(origin, direction, time = 0) {
    this.origin = Vec3.of(origin);
    this.direction = Vec3.of(direction);
    this.time = time;
    this.invDirection = new Vec3(1 / this.direction.x, 1 / this.direction.y, 1 / this.direction.z);
    this.sign = [this.invDirection.x < 0 ? 1 : 0, this.invDirection.y < 0 ? 1 : 0, this.invDirection.z < 0 ? 1 : 0];
  }
  at(t) { return this.origin.add(this.direction.scale(t)); }
  clone() { return new Ray(this.origin, this.direction, this.time); }
  withDirection(d) { return new Ray(this.origin, d, this.time); }
  offsetOrigin(normal, eps = 1e-4) {
    const sign = this.direction.dot(normal) < 0 ? 1 : -1;
    return new Ray(this.origin.add(normal.scale(sign * eps)), this.direction, this.time);
  }
  pointAtDistance(dist) { return this.origin.add(this.direction.normalized().scale(dist)); }
  distanceToPoint(p) {
    const ap = p.sub(this.origin);
    const t = Math.max(0, ap.dot(this.direction.normalized()));
    return this.at(t / Math.max(EPS, this.direction.length())).distanceTo(p);
  }
  closestParameter(p) {
    const d2 = this.direction.lengthSquared();
    return d2 < EPS ? 0 : p.sub(this.origin).dot(this.direction) / d2;
  }
}
export class Interval {
  constructor(min = -Infinity, max = Infinity) { this.min = min; this.max = max; }
  static empty() { return new Interval(Infinity, -Infinity); }
  static universe() { return new Interval(-Infinity, Infinity); }
  size() { return this.max - this.min; }
  contains(x) { return this.min <= x && x <= this.max; }
  surrounds(x) { return this.min < x && x < this.max; }
  clamp(x) { return Math.max(this.min, Math.min(this.max, x)); }
  expand(delta) { const pad = delta / 2; return new Interval(this.min - pad, this.max + pad); }
  intersect(o) { return new Interval(Math.max(this.min, o.min), Math.min(this.max, o.max)); }
  isEmpty() { return this.max <= this.min; }
}
export class AABB {
  constructor(min, max) {
    this.min = Vec3.of(min); this.max = Vec3.of(max);
    for (let i = 0; i < 3; i++) if (this.max.get(i) - this.min.get(i) < 1e-4) {
      const pad = (1e-4 - (this.max.get(i) - this.min.get(i))) / 2;
      this.min.set(i, this.min.get(i) - pad); this.max.set(i, this.max.get(i) + pad);
    }
  }
  static empty() { return new AABB(new Vec3(Infinity, Infinity, Infinity), new Vec3(-Infinity, -Infinity, -Infinity)); }
  static fromPoints(points) {
    let mn = new Vec3(Infinity, Infinity, Infinity), mx = new Vec3(-Infinity, -Infinity, -Infinity);
    for (const p of points) { mn = mn.componentMin(p); mx = mx.componentMax(p); }
    return new AABB(mn, mx);
  }
  static fromCenterHalfExtents(center, half) { return new AABB(center.sub(half), center.add(half)); }
  clone() { return new AABB(this.min, this.max); }
  union(o) { return new AABB(this.min.componentMin(o.min), this.max.componentMax(o.max)); }
  unionPoint(p) { return new AABB(this.min.componentMin(p), this.max.componentMax(p)); }
  intersectBox(o) { return new AABB(this.min.componentMax(o.min), this.max.componentMin(o.max)); }
  overlaps(o) { return this.min.x <= o.max.x && this.max.x >= o.min.x && this.min.y <= o.max.y && this.max.y >= o.min.y && this.min.z <= o.max.z && this.max.z >= o.min.z; }
  containsPoint(p) { return p.x >= this.min.x && p.x <= this.max.x && p.y >= this.min.y && p.y <= this.max.y && p.z >= this.min.z && p.z <= this.max.z; }
  centroid() { return this.min.add(this.max).scale(0.5); }
  diagonal() { return this.max.sub(this.min); }
  extents() { return this.diagonal(); }
  halfExtents() { return this.diagonal().scale(0.5); }
  surfaceArea() { const d = this.diagonal(); return 2 * (d.x * d.y + d.y * d.z + d.z * d.x); }
  volume() { const d = this.diagonal(); return Math.max(0, d.x) * Math.max(0, d.y) * Math.max(0, d.z); }
  longestAxis() { const d = this.diagonal(); return d.x >= d.y && d.x >= d.z ? 0 : d.y >= d.z ? 1 : 2; }
  shortestAxis() { const d = this.diagonal(); return d.x <= d.y && d.x <= d.z ? 0 : d.y <= d.z ? 1 : 2; }
  expand(delta) {
    if (typeof delta === 'number') return new AABB(this.min.subScalar(delta), this.max.addScalar(delta));
    return new AABB(this.min.sub(delta), this.max.add(delta));
  }
  corners() {
    const { min: a, max: b } = this, out = [];
    for (const x of [a.x, b.x]) for (const y of [a.y, b.y]) for (const z of [a.z, b.z]) out.push(new Vec3(x, y, z));
    return out;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    let lo = tMin, hi = tMax;
    for (let axis = 0; axis < 3; axis++) {
      const inv = ray.invDirection.get(axis);
      let t0 = (this.min.get(axis) - ray.origin.get(axis)) * inv;
      let t1 = (this.max.get(axis) - ray.origin.get(axis)) * inv;
      if (inv < 0) [t0, t1] = [t1, t0];
      lo = Math.max(lo, t0); hi = Math.min(hi, t1);
      if (hi < lo) return false;
    }
    return true;
  }
  hitInterval(ray, tMin = 0.001, tMax = Infinity) {
    let lo = tMin, hi = tMax, enterAxis = -1;
    for (let axis = 0; axis < 3; axis++) {
      const inv = ray.invDirection.get(axis);
      let t0 = (this.min.get(axis) - ray.origin.get(axis)) * inv;
      let t1 = (this.max.get(axis) - ray.origin.get(axis)) * inv;
      if (inv < 0) [t0, t1] = [t1, t0];
      if (t0 > lo) { lo = t0; enterAxis = axis; }
      hi = Math.min(hi, t1);
      if (hi < lo) return null;
    }
    return { tMin: lo, tMax: hi, enterAxis };
  }
  closestPoint(p) {
    return new Vec3(Math.max(this.min.x, Math.min(this.max.x, p.x)), Math.max(this.min.y, Math.min(this.max.y, p.y)), Math.max(this.min.z, Math.min(this.max.z, p.z)));
  }
  distanceToPoint(p) { return this.closestPoint(p).distanceTo(p); }
  transform(matrix, translation = Vec3.zero()) {
    return AABB.fromPoints(this.corners().map((c) => matrix.transform(c).add(translation)));
  }
  split(axis, position) {
    const leftMax = this.max.clone(); leftMax.set(axis, position);
    const rightMin = this.min.clone(); rightMin.set(axis, position);
    return [new AABB(this.min, leftMax), new AABB(rightMin, this.max)];
  }
  toJSON() { return { min: this.min.toArray(), max: this.max.toArray() }; }
}
export class HitRecord {
  constructor({ point, normal, t, material = null, u = 0, v = 0, frontFace = true, object = null, barycentric = null }) {
    this.point = point; this.normal = normal; this.t = t; this.material = material;
    this.u = u; this.v = v; this.frontFace = frontFace; this.object = object; this.barycentric = barycentric;
  }
  setFaceNormal(ray, outwardNormal) {
    this.frontFace = ray.direction.dot(outwardNormal) < 0;
    this.normal = this.frontFace ? outwardNormal.clone() : outwardNormal.neg();
    return this;
  }
  static make(ray, point, outwardNormal, t, material, extra = {}) {
    const rec = new HitRecord({ point, normal: outwardNormal, t, material, ...extra });
    return rec.setFaceNormal(ray, outwardNormal);
  }
}
export function offsetRayOrigin(point, normal, direction, eps = 1e-4) {
  const sign = direction.dot(normal) >= 0 ? 1 : -1;
  return point.add(normal.scale(sign * eps));
}
export function spawnRay(point, normal, direction, time = 0) {
  return new Ray(offsetRayOrigin(point, normal, direction), direction, time);
}
