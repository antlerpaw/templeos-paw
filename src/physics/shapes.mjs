import { V2, V3, EPS, clamp } from './vec.mjs';

export class AABB {
  constructor(min, max) {
    this.min = min;
    this.max = max;
  }
  static fromCenterHalf(center, half) {
    return new AABB(center.sub(half), center.add(half));
  }
  static fromPoints(points) {
    if (!points.length) return new AABB(new V2(), new V2());
    let minX = Infinity; let minY = Infinity;
    let maxX = -Infinity; let maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return new AABB(new V2(minX, minY), new V2(maxX, maxY));
  }
  clone() { return new AABB(this.min.clone(), this.max.clone()); }
  center() { return this.min.add(this.max).scale(0.5); }
  halfExtents() { return this.max.sub(this.min).scale(0.5); }
  size() { return this.max.sub(this.min); }
  area() { const s = this.size(); return Math.max(0, s.x) * Math.max(0, s.y); }
  perimeter() { const s = this.size(); return 2 * (Math.max(0, s.x) + Math.max(0, s.y)); }
  overlaps(o) {
    return this.min.x <= o.max.x && this.max.x >= o.min.x
      && this.min.y <= o.max.y && this.max.y >= o.min.y;
  }
  overlapAmount(o) {
    const x = Math.min(this.max.x, o.max.x) - Math.max(this.min.x, o.min.x);
    const y = Math.min(this.max.y, o.max.y) - Math.max(this.min.y, o.min.y);
    return new V2(x, y);
  }
  containsPoint(p) {
    return p.x >= this.min.x && p.x <= this.max.x && p.y >= this.min.y && p.y <= this.max.y;
  }
  contains(o) {
    return o.min.x >= this.min.x && o.max.x <= this.max.x
      && o.min.y >= this.min.y && o.max.y <= this.max.y;
  }
  expand(amount) {
    const d = typeof amount === 'number' ? new V2(amount, amount) : amount;
    return new AABB(this.min.sub(d), this.max.add(d));
  }
  union(o) {
    return new AABB(this.min.min(o.min), this.max.max(o.max));
  }
  intersection(o) {
    const min = this.min.max(o.min);
    const max = this.max.min(o.max);
    if (min.x > max.x || min.y > max.y) return null;
    return new AABB(min, max);
  }
  closestPoint(p) {
    return new V2(clamp(p.x, this.min.x, this.max.x), clamp(p.y, this.min.y, this.max.y));
  }
  distanceToPoint(p) { return p.distance(this.closestPoint(p)); }
  swept(displacement) {
    const end = new AABB(this.min.add(displacement), this.max.add(displacement));
    return this.union(end);
  }
  corners() {
    return [
      new V2(this.min.x, this.min.y),
      new V2(this.max.x, this.min.y),
      new V2(this.max.x, this.max.y),
      new V2(this.min.x, this.max.y),
    ];
  }
}

export class AABB3 {
  constructor(min, max) {
    this.min = min;
    this.max = max;
  }
  static fromCenterHalf(center, half) {
    return new AABB3(center.sub(half), center.add(half));
  }
  static fromPoints(points) {
    let min = new V3(Infinity, Infinity, Infinity);
    let max = new V3(-Infinity, -Infinity, -Infinity);
    for (const p of points) {
      min = min.min(p);
      max = max.max(p);
    }
    if (!points.length) { min = new V3(); max = new V3(); }
    return new AABB3(min, max);
  }
  clone() { return new AABB3(this.min.clone(), this.max.clone()); }
  center() { return this.min.add(this.max).scale(0.5); }
  halfExtents() { return this.max.sub(this.min).scale(0.5); }
  size() { return this.max.sub(this.min); }
  volume() { const s = this.size(); return Math.max(0, s.x) * Math.max(0, s.y) * Math.max(0, s.z); }
  surfaceArea() {
    const s = this.size();
    return 2 * (s.x * s.y + s.y * s.z + s.z * s.x);
  }
  overlaps(o) {
    return this.min.x <= o.max.x && this.max.x >= o.min.x
      && this.min.y <= o.max.y && this.max.y >= o.min.y
      && this.min.z <= o.max.z && this.max.z >= o.min.z;
  }
  containsPoint(p) {
    return p.x >= this.min.x && p.x <= this.max.x
      && p.y >= this.min.y && p.y <= this.max.y
      && p.z >= this.min.z && p.z <= this.max.z;
  }
  expand(amount) {
    const d = typeof amount === 'number' ? new V3(amount, amount, amount) : amount;
    return new AABB3(this.min.sub(d), this.max.add(d));
  }
  union(o) { return new AABB3(this.min.min(o.min), this.max.max(o.max)); }
  closestPoint(p) {
    return new V3(
      clamp(p.x, this.min.x, this.max.x),
      clamp(p.y, this.min.y, this.max.y),
      clamp(p.z, this.min.z, this.max.z),
    );
  }
}

export function polygonSignedArea(vertices) {
  let sum = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}
export function polygonCentroid(vertices) {
  let cx = 0; let cy = 0; let crossSum = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const cross = a.x * b.y - b.x * a.y;
    crossSum += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(crossSum) < EPS) return V2.centroid(vertices);
  const f = 1 / (3 * crossSum);
  return new V2(cx * f, cy * f);
}
export function polygonInertiaPerMass(vertices) {
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const cross = Math.abs(a.cross(b));
    numerator += cross * (a.dot(a) + a.dot(b) + b.dot(b));
    denominator += cross;
  }
  if (denominator < EPS) return 0;
  return numerator / (6 * denominator);
}
export function ensureCCW(vertices) {
  const pts = vertices.map((v) => v.clone());
  if (polygonSignedArea(pts) < 0) pts.reverse();
  return pts;
}
export function isConvex(vertices) {
  const n = vertices.length;
  if (n < 3) return false;
  let signValue = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const c = vertices[(i + 2) % n];
    const cross = b.sub(a).cross(c.sub(b));
    if (Math.abs(cross) > EPS) {
      const s = Math.sign(cross);
      if (signValue === 0) signValue = s;
      else if (s !== signValue) return false;
    }
  }
  return true;
}
export function convexHull(points) {
  const pts = points.map((p) => p.clone()).sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length <= 1) return pts;
  const cross = (o, a, b) => a.sub(o).cross(b.sub(o));
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= EPS) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= EPS) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
export function clipPolygonHalfPlane(vertices, normal, offset) {
  const out = [];
  if (!vertices.length) return out;
  let prev = vertices[vertices.length - 1];
  let prevDist = normal.dot(prev) - offset;
  for (const curr of vertices) {
    const currDist = normal.dot(curr) - offset;
    if (currDist <= 0) {
      if (prevDist > 0) {
        const t = prevDist / (prevDist - currDist);
        out.push(prev.lerp(curr, t));
      }
      out.push(curr.clone());
    } else if (prevDist <= 0) {
      const t = prevDist / (prevDist - currDist);
      out.push(prev.lerp(curr, t));
    }
    prev = curr;
    prevDist = currDist;
  }
  return out;
}
export function pointInConvexPolygon(p, vertices, normals = null) {
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const edge = b.sub(a);
    const normal = normals ? normals[i] : new V2(edge.y, -edge.x).normalized();
    if (normal.dot(p.sub(a)) > 1e-9) return false;
  }
  return true;
}
export function pointInPolygon(p, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i];
    const b = vertices[j];
    const crosses = (a.y > p.y) !== (b.y > p.y)
      && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

export class CircleShape {
  constructor(radius, offset = new V2()) {
    if (!(radius > 0)) throw new Error('circle radius must be positive');
    this.type = 'circle';
    this.radius = radius;
    this.offset = offset;
  }
  clone() { return new CircleShape(this.radius, this.offset.clone()); }
  area() { return Math.PI * this.radius * this.radius; }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) { return 0.5 * mass * this.radius * this.radius; }
  boundingRadius() { return this.offset.length() + this.radius; }
  localAABB() {
    return AABB.fromCenterHalf(this.offset, new V2(this.radius, this.radius));
  }
  support(direction) {
    const n = direction.normalized();
    return this.offset.addScaled(n, this.radius);
  }
  containsLocal(p) { return p.distanceSq(this.offset) <= this.radius * this.radius; }
}

export class PolygonShape {
  constructor(vertices) {
    if (!vertices || vertices.length < 3) throw new Error('polygon needs at least 3 vertices');
    let pts = ensureCCW(vertices);
    const centroid = polygonCentroid(pts);
    pts = pts.map((p) => p.sub(centroid));
    if (!isConvex(pts)) throw new Error('polygon must be convex');
    this.type = 'polygon';
    this.vertices = pts;
    this.centroidOffset = centroid;
    this.normals = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const edge = b.sub(a);
      this.normals.push(new V2(edge.y, -edge.x).normalized());
    }
    this.cachedArea = Math.abs(polygonSignedArea(pts));
    this.cachedInertiaPerMass = polygonInertiaPerMass(pts);
    this.cachedBoundingRadius = Math.max(...pts.map((p) => p.length()));
  }
  static box(halfWidth, halfHeight) {
    return new PolygonShape([
      new V2(-halfWidth, -halfHeight),
      new V2(halfWidth, -halfHeight),
      new V2(halfWidth, halfHeight),
      new V2(-halfWidth, halfHeight),
    ]);
  }
  static regular(sides, radius, rotation = 0) {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = rotation + i * Math.PI * 2 / sides;
      pts.push(new V2(Math.cos(a) * radius, Math.sin(a) * radius));
    }
    return new PolygonShape(pts);
  }
  static triangle(a, b, c) { return new PolygonShape([a, b, c]); }
  clone() {
    const shape = Object.create(PolygonShape.prototype);
    shape.type = 'polygon';
    shape.vertices = this.vertices.map((v) => v.clone());
    shape.normals = this.normals.map((v) => v.clone());
    shape.centroidOffset = this.centroidOffset.clone();
    shape.cachedArea = this.cachedArea;
    shape.cachedInertiaPerMass = this.cachedInertiaPerMass;
    shape.cachedBoundingRadius = this.cachedBoundingRadius;
    return shape;
  }
  area() { return this.cachedArea; }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) { return mass * this.cachedInertiaPerMass; }
  boundingRadius() { return this.cachedBoundingRadius; }
  localAABB() { return AABB.fromPoints(this.vertices); }
  support(direction) {
    let best = this.vertices[0];
    let bestDot = best.dot(direction);
    for (let i = 1; i < this.vertices.length; i++) {
      const d = this.vertices[i].dot(direction);
      if (d > bestDot) { bestDot = d; best = this.vertices[i]; }
    }
    return best.clone();
  }
  supportIndex(direction) {
    let best = 0;
    let bestDot = this.vertices[0].dot(direction);
    for (let i = 1; i < this.vertices.length; i++) {
      const d = this.vertices[i].dot(direction);
      if (d > bestDot) { bestDot = d; best = i; }
    }
    return best;
  }
  containsLocal(p) { return pointInConvexPolygon(p, this.vertices, this.normals); }
  worldVertices(position, angle) {
    return this.vertices.map((v) => v.rotate(angle).add(position));
  }
  worldNormals(angle) {
    return this.normals.map((n) => n.rotate(angle));
  }
}

export class AABBShape {
  constructor(halfExtents, offset = new V2()) {
    this.type = 'aabb';
    this.half = halfExtents.clone();
    this.offset = offset.clone();
  }
  clone() { return new AABBShape(this.half, this.offset); }
  area() { return 4 * this.half.x * this.half.y; }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) {
    const w = this.half.x * 2;
    const h = this.half.y * 2;
    return mass * (w * w + h * h) / 12;
  }
  boundingRadius() { return this.offset.length() + this.half.length(); }
  localAABB() { return AABB.fromCenterHalf(this.offset, this.half); }
  toPolygon() {
    const shape = PolygonShape.box(this.half.x, this.half.y);
    shape.vertices = shape.vertices.map((v) => v.add(this.offset));
    return shape;
  }
  containsLocal(p) {
    return Math.abs(p.x - this.offset.x) <= this.half.x
      && Math.abs(p.y - this.offset.y) <= this.half.y;
  }
}

export class OBBShape {
  constructor(halfExtents, localAngle = 0, offset = new V2()) {
    this.type = 'obb';
    this.half = halfExtents.clone();
    this.localAngle = localAngle;
    this.offset = offset.clone();
  }
  clone() { return new OBBShape(this.half, this.localAngle, this.offset); }
  area() { return 4 * this.half.x * this.half.y; }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) {
    const w = this.half.x * 2;
    const h = this.half.y * 2;
    return mass * (w * w + h * h) / 12;
  }
  boundingRadius() { return this.offset.length() + this.half.length(); }
  localAABB() { return AABB.fromPoints(this.localCorners()); }
  localCorners() {
    const raw = [
      new V2(-this.half.x, -this.half.y),
      new V2(this.half.x, -this.half.y),
      new V2(this.half.x, this.half.y),
      new V2(-this.half.x, this.half.y),
    ];
    return raw.map((p) => p.rotate(this.localAngle).add(this.offset));
  }
  toPolygon() { return new PolygonShape(this.localCorners()); }
  axes(angle) {
    const a = angle + this.localAngle;
    return [V2.fromAngle(a), V2.fromAngle(a + Math.PI / 2)];
  }
  containsLocal(p) {
    const q = p.sub(this.offset).rotate(-this.localAngle);
    return Math.abs(q.x) <= this.half.x && Math.abs(q.y) <= this.half.y;
  }
}

export class CapsuleShape {
  constructor(halfLength, radius) {
    this.type = 'capsule';
    this.halfLength = halfLength;
    this.radius = radius;
  }
  clone() { return new CapsuleShape(this.halfLength, this.radius); }
  area() {
    return Math.PI * this.radius * this.radius + 4 * this.halfLength * this.radius;
  }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) {
    const rectMassFraction = (4 * this.halfLength * this.radius) / this.area();
    const rod = mass * rectMassFraction * (2 * this.halfLength) ** 2 / 12;
    const caps = mass * (1 - rectMassFraction)
      * (0.5 * this.radius * this.radius + this.halfLength * this.halfLength);
    return rod + caps;
  }
  boundingRadius() { return this.halfLength + this.radius; }
  localAABB() {
    return AABB.fromCenterHalf(new V2(), new V2(this.halfLength + this.radius, this.radius));
  }
  endpoints(position, angle) {
    const axis = V2.fromAngle(angle, this.halfLength);
    return [position.sub(axis), position.add(axis)];
  }
  containsLocal(p) {
    const closest = V2.closestPointOnSegment(p, new V2(-this.halfLength, 0), new V2(this.halfLength, 0));
    return p.distanceSq(closest) <= this.radius * this.radius;
  }
  toPolygon(segments = 8) {
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const a = -Math.PI / 2 + i * Math.PI / segments;
      pts.push(new V2(this.halfLength + Math.cos(a) * this.radius, Math.sin(a) * this.radius));
    }
    for (let i = 0; i <= segments; i++) {
      const a = Math.PI / 2 + i * Math.PI / segments;
      pts.push(new V2(-this.halfLength + Math.cos(a) * this.radius, Math.sin(a) * this.radius));
    }
    return new PolygonShape(pts);
  }
}

export class SegmentShape {
  constructor(a, b, radius = 0) {
    this.type = 'segment';
    this.a = a.clone();
    this.b = b.clone();
    this.radius = radius;
  }
  clone() { return new SegmentShape(this.a, this.b, this.radius); }
  length() { return this.a.distance(this.b); }
  area() { return this.length() * Math.max(this.radius * 2, 0.001); }
  massFromDensity(density) { return density * this.area(); }
  inertia(mass) { return mass * this.length() * this.length() / 12; }
  boundingRadius() { return Math.max(this.a.length(), this.b.length()) + this.radius; }
  localAABB() { return AABB.fromPoints([this.a, this.b]).expand(this.radius); }
}

export class SphereShape {
  constructor(radius, offset = new V3()) {
    if (!(radius > 0)) throw new Error('sphere radius must be positive');
    this.type = 'sphere';
    this.radius = radius;
    this.offset = offset.clone();
  }
  clone() { return new SphereShape(this.radius, this.offset); }
  volume() { return 4 / 3 * Math.PI * this.radius ** 3; }
  massFromDensity(density) { return density * this.volume(); }
  inertiaDiagonal(mass) {
    const i = 0.4 * mass * this.radius * this.radius;
    return new V3(i, i, i);
  }
  boundingRadius() { return this.offset.length() + this.radius; }
  localAABB3() {
    return AABB3.fromCenterHalf(this.offset, new V3(this.radius, this.radius, this.radius));
  }
  support(direction) {
    return this.offset.addScaled(direction.normalized(), this.radius);
  }
  containsLocal(p) { return p.distanceSq(this.offset) <= this.radius * this.radius; }
}

export class BoxShape3 {
  constructor(halfExtents, offset = new V3()) {
    this.type = 'box3';
    this.half = halfExtents.clone();
    this.offset = offset.clone();
  }
  clone() { return new BoxShape3(this.half, this.offset); }
  volume() { return 8 * this.half.x * this.half.y * this.half.z; }
  massFromDensity(density) { return density * this.volume(); }
  inertiaDiagonal(mass) {
    const x = this.half.x * 2;
    const y = this.half.y * 2;
    const z = this.half.z * 2;
    return new V3(
      mass * (y * y + z * z) / 12,
      mass * (x * x + z * z) / 12,
      mass * (x * x + y * y) / 12,
    );
  }
  boundingRadius() { return this.offset.length() + this.half.length(); }
  localAABB3() { return AABB3.fromCenterHalf(this.offset, this.half); }
  localCorners() {
    const out = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          out.push(new V3(sx * this.half.x, sy * this.half.y, sz * this.half.z).add(this.offset));
        }
      }
    }
    return out;
  }
  support(direction) {
    return new V3(
      this.offset.x + Math.sign(direction.x || 1) * this.half.x,
      this.offset.y + Math.sign(direction.y || 1) * this.half.y,
      this.offset.z + Math.sign(direction.z || 1) * this.half.z,
    );
  }
  containsLocal(p) {
    const q = p.sub(this.offset);
    return Math.abs(q.x) <= this.half.x && Math.abs(q.y) <= this.half.y && Math.abs(q.z) <= this.half.z;
  }
}

export class CapsuleShape3 {
  constructor(halfLength, radius) {
    this.type = 'capsule3';
    this.halfLength = halfLength;
    this.radius = radius;
  }
  clone() { return new CapsuleShape3(this.halfLength, this.radius); }
  volume() {
    return Math.PI * this.radius * this.radius * (2 * this.halfLength)
      + 4 / 3 * Math.PI * this.radius ** 3;
  }
  massFromDensity(density) { return density * this.volume(); }
  inertiaDiagonal(mass) {
    const axial = 0.5 * mass * this.radius * this.radius;
    const transverse = mass * (this.halfLength * this.halfLength / 3 + this.radius * this.radius / 4);
    return new V3(transverse, axial, transverse);
  }
  boundingRadius() { return this.halfLength + this.radius; }
  localAABB3() {
    return AABB3.fromCenterHalf(
      new V3(),
      new V3(this.radius, this.halfLength + this.radius, this.radius),
    );
  }
}

export function shapeToPolygon(shape) {
  if (shape.type === 'polygon') return shape;
  if (shape.type === 'aabb') return shape.toPolygon();
  if (shape.type === 'obb') return shape.toPolygon();
  if (shape.type === 'capsule') return shape.toPolygon(10);
  return null;
}
export function computeMassProperties(shape, density) {
  const mass = shape.massFromDensity(density);
  const inertia = typeof shape.inertia === 'function' ? shape.inertia(mass) : 0;
  return { mass, inertia, area: shape.area ? shape.area() : 0 };
}
export function circleSegmentArea(radius, submergedDepth) {
  const d = clamp(submergedDepth, 0, radius * 2);
  if (d <= 0) return 0;
  if (d >= radius * 2) return Math.PI * radius * radius;
  const h = radius - d;
  return radius * radius * Math.acos(clamp(h / radius, -1, 1))
    - h * Math.sqrt(Math.max(0, radius * radius - h * h));
}
