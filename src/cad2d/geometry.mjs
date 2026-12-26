export const EPS = 1e-9;
export const TAU = Math.PI * 2;
export function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}
export function assertFinite(v, name) {
  if (!isFiniteNumber(v)) throw new TypeError(`${name} must be a finite number`);
  return v;
}
export function clamp(v, lo, hi) {
  assertFinite(v, "value");
  if (lo > hi) throw new RangeError("clamp lower bound exceeds upper bound");
  return Math.min(hi, Math.max(lo, v));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function approxEqual(a, b, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}
export function degToRad(d) {
  return (assertFinite(d, "degrees") * Math.PI) / 180;
}
export function radToDeg(r) {
  return (assertFinite(r, "radians") * 180) / Math.PI;
}
export function normalizeAngle(a) {
  let r = a % TAU;
  if (r < 0) r += TAU;
  return r;
}
export function normalizeAngleSigned(a) {
  let r = normalizeAngle(a);
  if (r > Math.PI) r -= TAU;
  return r;
}
export function angleDifference(a, b) {
  return normalizeAngleSigned(a - b);
}
export function angleInSweep(angle, start, end, ccw = true) {
  const a = normalizeAngle(angle);
  const s = normalizeAngle(start);
  const e = normalizeAngle(end);
  if (ccw) {
    if (s <= e) return a >= s - EPS && a <= e + EPS;
    return a >= s - EPS || a <= e + EPS;
  }
  if (s >= e) return a <= s + EPS && a >= e - EPS;
  return a <= s + EPS || a >= e - EPS;
}
export function sweepAngle(start, end, ccw = true) {
  const s = normalizeAngle(start);
  const e = normalizeAngle(end);
  let d = ccw ? e - s : s - e;
  if (d < 0) d += TAU;
  if (d === 0) d = TAU;
  return d;
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = assertFinite(x, "x");
    this.y = assertFinite(y, "y");
  }
  static from(p) {
    if (p instanceof Vec2) return new Vec2(p.x, p.y);
    if (Array.isArray(p)) return new Vec2(p[0], p[1]);
    if (p && typeof p === "object") return new Vec2(p.x, p.y);
    throw new TypeError("cannot convert value to Vec2");
  }
  static polar(r, angle) {
    return new Vec2(r * Math.cos(angle), r * Math.sin(angle));
  }
  clone() {
    return new Vec2(this.x, this.y);
  }
  toArray() {
    return [this.x, this.y];
  }
  toJSON() {
    return { x: this.x, y: this.y };
  }
  add(o) {
    const v = Vec2.from(o);
    return new Vec2(this.x + v.x, this.y + v.y);
  }
  sub(o) {
    const v = Vec2.from(o);
    return new Vec2(this.x - v.x, this.y - v.y);
  }
  scale(k) {
    return new Vec2(this.x * k, this.y * k);
  }
  neg() {
    return new Vec2(-this.x, -this.y);
  }
  dot(o) {
    const v = Vec2.from(o);
    return this.x * v.x + this.y * v.y;
  }
  cross(o) {
    const v = Vec2.from(o);
    return this.x * v.y - this.y * v.x;
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y;
  }
  length() {
    return Math.hypot(this.x, this.y);
  }
  distanceTo(o) {
    return this.sub(o).length();
  }
  distanceSqTo(o) {
    return this.sub(o).lengthSq();
  }
  normalize() {
    const len = this.length();
    if (len < EPS) throw new RangeError("cannot normalize zero vector");
    return this.scale(1 / len);
  }
  normalizedOrZero() {
    const len = this.length();
    return len < EPS ? new Vec2(0, 0) : this.scale(1 / len);
  }
  perpendicular(ccw = true) {
    return ccw ? new Vec2(-this.y, this.x) : new Vec2(this.y, -this.x);
  }
  angle() {
    return Math.atan2(this.y, this.x);
  }
  angleTo(o) {
    return Math.atan2(this.cross(o), this.dot(o));
  }
  rotate(angle, center = null) {
    const c = center ? Vec2.from(center) : new Vec2(0, 0);
    const d = this.sub(c);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return new Vec2(c.x + d.x * cos - d.y * sin, c.y + d.x * sin + d.y * cos);
  }
  reflectAcrossLine(a, b) {
    const p = closestPointOnLine(this, a, b);
    return p.scale(2).sub(this);
  }
  lerpTo(o, t) {
    const v = Vec2.from(o);
    return new Vec2(lerp(this.x, v.x, t), lerp(this.y, v.y, t));
  }
  midpoint(o) {
    return this.lerpTo(o, 0.5);
  }
  equals(o, eps = 1e-9) {
    const v = Vec2.from(o);
    return Math.abs(this.x - v.x) <= eps && Math.abs(this.y - v.y) <= eps;
  }
  isZero(eps = EPS) {
    return this.lengthSq() <= eps * eps;
  }
  projectOnto(o) {
    const v = Vec2.from(o);
    const denom = v.lengthSq();
    if (denom < EPS) throw new RangeError("projection onto zero vector");
    return v.scale(this.dot(v) / denom);
  }
  rejectFrom(o) {
    return this.sub(this.projectOnto(o));
  }
  componentAlong(o) {
    return this.dot(Vec2.from(o).normalize());
  }
}
export const vec = (x, y) => new Vec2(x, y);
export const pt = (x, y) => ({ x: assertFinite(x, "x"), y: assertFinite(y, "y") });
export function toPoint(p) {
  const v = Vec2.from(p);
  return { x: v.x, y: v.y };
}
export function distance(a, b) {
  return Vec2.from(a).distanceTo(b);
}
export function midpoint(a, b) {
  return toPoint(Vec2.from(a).midpoint(b));
}
export class Mat3 {
  constructor(a = 1, b = 0, c = 0, d = 0, e = 1, f = 0) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
  }
  static identity() {
    return new Mat3();
  }
  static translation(dx, dy) {
    return new Mat3(1, 0, dx, 0, 1, dy);
  }
  static rotation(angle, center = null) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const m = new Mat3(cos, -sin, 0, sin, cos, 0);
    if (!center) return m;
    const c = Vec2.from(center);
    return Mat3.translation(c.x, c.y).multiply(m).multiply(Mat3.translation(-c.x, -c.y));
  }
  static scaling(sx, sy = sx, center = null) {
    const m = new Mat3(sx, 0, 0, 0, sy, 0);
    if (!center) return m;
    const c = Vec2.from(center);
    return Mat3.translation(c.x, c.y).multiply(m).multiply(Mat3.translation(-c.x, -c.y));
  }
  static reflectionAcrossLine(p1, p2) {
    const a = Vec2.from(p1);
    const dir = Vec2.from(p2).sub(a).normalize();
    const ux = dir.x;
    const uy = dir.y;
    const m = new Mat3(2 * ux * ux - 1, 2 * ux * uy, 0, 2 * ux * uy, 2 * uy * uy - 1, 0);
    const t = a.sub(m.apply(a));
    m.c = t.x;
    m.f = t.y;
    return m;
  }
  static shearX(k) {
    return new Mat3(1, k, 0, 0, 1, 0);
  }
  static shearY(k) {
    return new Mat3(1, 0, 0, k, 1, 0);
  }
  static fromBasis(origin, xAxis, yAxis) {
    const o = Vec2.from(origin);
    const x = Vec2.from(xAxis);
    const y = Vec2.from(yAxis);
    return new Mat3(x.x, y.x, o.x, x.y, y.y, o.y);
  }
  multiply(o) {
    return new Mat3(
      this.a * o.a + this.b * o.d,
      this.a * o.b + this.b * o.e,
      this.a * o.c + this.b * o.f + this.c,
      this.d * o.a + this.e * o.d,
      this.d * o.b + this.e * o.e,
      this.d * o.c + this.e * o.f + this.f,
    );
  }
  apply(p) {
    const v = Vec2.from(p);
    return new Vec2(this.a * v.x + this.b * v.y + this.c, this.d * v.x + this.e * v.y + this.f);
  }
  applyVector(p) {
    const v = Vec2.from(p);
    return new Vec2(this.a * v.x + this.b * v.y, this.d * v.x + this.e * v.y);
  }
  determinant() {
    return this.a * this.e - this.b * this.d;
  }
  inverse() {
    const det = this.determinant();
    if (Math.abs(det) < EPS) throw new RangeError("singular matrix has no inverse");
    const ia = this.e / det;
    const ib = -this.b / det;
    const id = -this.d / det;
    const ie = this.a / det;
    const ic = -(ia * this.c + ib * this.f);
    const iff = -(id * this.c + ie * this.f);
    return new Mat3(ia, ib, ic, id, ie, iff);
  }
  transposeLinear() {
    return new Mat3(this.a, this.d, this.c, this.b, this.e, this.f);
  }
  isRigid(eps = 1e-9) {
    const colX = Math.hypot(this.a, this.d);
    const colY = Math.hypot(this.b, this.e);
    const dot = this.a * this.b + this.d * this.e;
    return Math.abs(colX - 1) <= eps && Math.abs(colY - 1) <= eps && Math.abs(dot) <= eps;
  }
  scaleFactors() {
    return { x: Math.hypot(this.a, this.d), y: Math.hypot(this.b, this.e) };
  }
  rotationAngle() {
    return Math.atan2(this.d, this.a);
  }
  toArray() {
    return [this.a, this.b, this.c, this.d, this.e, this.f];
  }
  static fromArray(arr) {
    if (!Array.isArray(arr) || arr.length !== 6) throw new TypeError("Mat3 array needs 6 numbers");
    return new Mat3(...arr.map((v, i) => assertFinite(v, `m[${i}]`)));
  }
  toSVGTransform() {
    const n = (v) => Number(v.toFixed(10)).toString();
    return `matrix(${n(this.a)} ${n(this.d)} ${n(this.b)} ${n(this.e)} ${n(this.c)} ${n(this.f)})`;
  }
}
export class BBox {
  constructor(minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity) {
    this.minX = minX;
    this.minY = minY;
    this.maxX = maxX;
    this.maxY = maxY;
  }
  static empty() {
    return new BBox();
  }
  static fromPoint(p) {
    const v = Vec2.from(p);
    return new BBox(v.x, v.y, v.x, v.y);
  }
  static fromPoints(points) {
    const box = new BBox();
    for (const p of points) box.expandByPoint(p);
    return box;
  }
  static fromCenterSize(center, width, height) {
    const c = Vec2.from(center);
    return new BBox(c.x - width / 2, c.y - height / 2, c.x + width / 2, c.y + height / 2);
  }
  isEmpty() {
    return this.minX > this.maxX || this.minY > this.maxY;
  }
  width() {
    return this.isEmpty() ? 0 : this.maxX - this.minX;
  }
  height() {
    return this.isEmpty() ? 0 : this.maxY - this.minY;
  }
  area() {
    return this.width() * this.height();
  }
  center() {
    return new Vec2((this.minX + this.maxX) / 2, (this.minY + this.maxY) / 2);
  }
  corners() {
    return [
      new Vec2(this.minX, this.minY),
      new Vec2(this.maxX, this.minY),
      new Vec2(this.maxX, this.maxY),
      new Vec2(this.minX, this.maxY),
    ];
  }
  expandByPoint(p) {
    const v = Vec2.from(p);
    this.minX = Math.min(this.minX, v.x);
    this.minY = Math.min(this.minY, v.y);
    this.maxX = Math.max(this.maxX, v.x);
    this.maxY = Math.max(this.maxY, v.y);
    return this;
  }
  expandByBox(other) {
    if (other.isEmpty()) return this;
    this.minX = Math.min(this.minX, other.minX);
    this.minY = Math.min(this.minY, other.minY);
    this.maxX = Math.max(this.maxX, other.maxX);
    this.maxY = Math.max(this.maxY, other.maxY);
    return this;
  }
  inflated(amount, amountY = amount) {
    return new BBox(this.minX - amount, this.minY - amountY, this.maxX + amount, this.maxY + amountY);
  }
  translated(dx, dy) {
    return new BBox(this.minX + dx, this.minY + dy, this.maxX + dx, this.maxY + dy);
  }
  containsPoint(p, eps = 0) {
    const v = Vec2.from(p);
    return v.x >= this.minX - eps && v.x <= this.maxX + eps && v.y >= this.minY - eps && v.y <= this.maxY + eps;
  }
  containsBox(o) {
    return o.minX >= this.minX && o.maxX <= this.maxX && o.minY >= this.minY && o.maxY <= this.maxY;
  }
  intersects(o) {
    return !(o.maxX < this.minX || o.minX > this.maxX || o.maxY < this.minY || o.minY > this.maxY);
  }
  intersection(o) {
    const r = new BBox(Math.max(this.minX, o.minX), Math.max(this.minY, o.minY), Math.min(this.maxX, o.maxX), Math.min(this.maxY, o.maxY));
    return r.isEmpty() ? null : r;
  }
  union(o) {
    return this.clone().expandByBox(o);
  }
  clone() {
    return new BBox(this.minX, this.minY, this.maxX, this.maxY);
  }
  transformed(m) {
    return BBox.fromPoints(this.corners().map((c) => m.apply(c)));
  }
  distanceToPoint(p) {
    const v = Vec2.from(p);
    const dx = Math.max(this.minX - v.x, 0, v.x - this.maxX);
    const dy = Math.max(this.minY - v.y, 0, v.y - this.maxY);
    return Math.hypot(dx, dy);
  }
  toJSON() {
    return { minX: this.minX, minY: this.minY, maxX: this.maxX, maxY: this.maxY };
  }
}
export function orientation(a, b, c) {
  const v = Vec2.from(b).sub(a).cross(Vec2.from(c).sub(a));
  if (Math.abs(v) < EPS) return 0;
  return v > 0 ? 1 : -1;
}
export function crossOf(a, b, c) {
  return Vec2.from(b).sub(a).cross(Vec2.from(c).sub(a));
}
export function pointOnSegment(p, a, b, eps = 1e-9) {
  if (Math.abs(crossOf(a, b, p)) > eps * Math.max(1, distance(a, b))) return false;
  const v = Vec2.from(p);
  const av = Vec2.from(a);
  const bv = Vec2.from(b);
  return v.x >= Math.min(av.x, bv.x) - eps && v.x <= Math.max(av.x, bv.x) + eps && v.y >= Math.min(av.y, bv.y) - eps && v.y <= Math.max(av.y, bv.y) + eps;
}
export function closestPointOnLine(p, a, b) {
  const av = Vec2.from(a);
  const dir = Vec2.from(b).sub(av);
  const denom = dir.lengthSq();
  if (denom < EPS) return av.clone();
  const t = Vec2.from(p).sub(av).dot(dir) / denom;
  return av.add(dir.scale(t));
}
export function closestPointOnSegment(p, a, b) {
  const av = Vec2.from(a);
  const dir = Vec2.from(b).sub(av);
  const denom = dir.lengthSq();
  if (denom < EPS) return { point: av.clone(), t: 0, distance: av.distanceTo(p) };
  const rawT = Vec2.from(p).sub(av).dot(dir) / denom;
  const t = clamp(rawT, 0, 1);
  const point = av.add(dir.scale(t));
  return { point, t, rawT, distance: point.distanceTo(p) };
}
export function distancePointToLine(p, a, b) {
  const dir = Vec2.from(b).sub(a);
  if (dir.lengthSq() < EPS) return distance(p, a);
  return Math.abs(dir.cross(Vec2.from(p).sub(a))) / dir.length();
}
export function distancePointToSegment(p, a, b) {
  return closestPointOnSegment(p, a, b).distance;
}
export function lineLineIntersection(p1, p2, p3, p4) {
  const d1 = Vec2.from(p2).sub(p1);
  const d2 = Vec2.from(p4).sub(p3);
  const denom = d1.cross(d2);
  if (Math.abs(denom) < EPS) return null;
  const t = Vec2.from(p3).sub(p1).cross(d2) / denom;
  const u = Vec2.from(p3).sub(p1).cross(d1) / denom;
  return { point: Vec2.from(p1).add(d1.scale(t)), t, u };
}
export function segmentSegmentIntersection(p1, p2, p3, p4, eps = 1e-9) {
  const hit = lineLineIntersection(p1, p2, p3, p4);
  if (!hit) {
    if (Math.abs(crossOf(p1, p2, p3)) > eps) return null;
    const candidates = [];
    if (pointOnSegment(p3, p1, p2, eps)) candidates.push(Vec2.from(p3));
    if (pointOnSegment(p4, p1, p2, eps)) candidates.push(Vec2.from(p4));
    if (pointOnSegment(p1, p3, p4, eps)) candidates.push(Vec2.from(p1));
    if (pointOnSegment(p2, p3, p4, eps)) candidates.push(Vec2.from(p2));
    if (!candidates.length) return null;
    return { point: candidates[0], collinear: true, overlap: candidates };
  }
  if (hit.t < -eps || hit.t > 1 + eps || hit.u < -eps || hit.u > 1 + eps) return null;
  return { point: hit.point, t: clamp(hit.t, 0, 1), u: clamp(hit.u, 0, 1), collinear: false };
}
export function segmentsIntersect(p1, p2, p3, p4) {
  return segmentSegmentIntersection(p1, p2, p3, p4) !== null;
}
export function lineCircleIntersections(a, b, center, radius) {
  const av = Vec2.from(a);
  const dir = Vec2.from(b).sub(av);
  const f = av.sub(center);
  const qa = dir.dot(dir);
  if (qa < EPS) return [];
  const qb = 2 * f.dot(dir);
  const qc = f.dot(f) - radius * radius;
  let disc = qb * qb - 4 * qa * qc;
  if (disc < -1e-9) return [];
  disc = Math.max(0, disc);
  const root = Math.sqrt(disc);
  const t1 = (-qb - root) / (2 * qa);
  const t2 = (-qb + root) / (2 * qa);
  const out = [{ point: av.add(dir.scale(t1)), t: t1 }];
  if (root > EPS) out.push({ point: av.add(dir.scale(t2)), t: t2 });
  return out;
}
export function segmentCircleIntersections(a, b, center, radius) {
  return lineCircleIntersections(a, b, center, radius).filter((h) => h.t >= -EPS && h.t <= 1 + EPS);
}
export function circleCircleIntersections(c0, r0, c1, r1) {
  const a = Vec2.from(c0);
  const b = Vec2.from(c1);
  const d = a.distanceTo(b);
  if (d < EPS) return [];
  if (d > r0 + r1 + EPS) return [];
  if (d < Math.abs(r0 - r1) - EPS) return [];
  const along = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const hSq = r0 * r0 - along * along;
  if (hSq < -1e-9) return [];
  const h = Math.sqrt(Math.max(0, hSq));
  const mid = a.add(b.sub(a).scale(along / d));
  const perp = b.sub(a).perpendicular().normalize().scale(h);
  if (h < EPS) return [mid];
  return [mid.add(perp), mid.sub(perp)];
}
export function tangentPointsFromPoint(p, center, radius) {
  const pv = Vec2.from(p);
  const cv = Vec2.from(center);
  const d = pv.distanceTo(cv);
  if (d < radius - EPS) return [];
  if (Math.abs(d - radius) <= EPS) return [pv.clone()];
  const base = Math.atan2(pv.y - cv.y, pv.x - cv.x);
  const offset = Math.acos(clamp(radius / d, -1, 1));
  return [cv.add(Vec2.polar(radius, base + offset)), cv.add(Vec2.polar(radius, base - offset))];
}
export function polygonSignedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = Vec2.from(points[i]);
    const b = Vec2.from(points[(i + 1) % points.length]);
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}
export function polygonArea(points) {
  return Math.abs(polygonSignedArea(points));
}
export function polygonPerimeter(points, closed = true) {
  let sum = 0;
  const n = closed ? points.length : points.length - 1;
  for (let i = 0; i < n; i++) sum += distance(points[i], points[(i + 1) % points.length]);
  return sum;
}
export function polygonCentroid(points) {
  const area2 = polygonSignedArea(points) * 2;
  if (Math.abs(area2) < EPS) {
    const avg = points.reduce((acc, p) => acc.add(p), new Vec2(0, 0));
    return avg.scale(1 / Math.max(1, points.length));
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = Vec2.from(points[i]);
    const b = Vec2.from(points[(i + 1) % points.length]);
    const f = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  return new Vec2(cx / (3 * area2), cy / (3 * area2));
}
export function isPolygonCCW(points) {
  return polygonSignedArea(points) > 0;
}
export function ensurePolygonWinding(points, ccw = true) {
  const pts = points.map((p) => toPoint(p));
  if (pts.length < 3) return pts;
  const isCcw = isPolygonCCW(pts);
  return isCcw === ccw ? pts : pts.reverse();
}
export function pointInPolygon(p, points, boundaryCounts = true) {
  const v = Vec2.from(p);
  for (let i = 0; i < points.length; i++) {
    if (pointOnSegment(v, points[i], points[(i + 1) % points.length], 1e-9)) return boundaryCounts;
  }
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = Vec2.from(points[i]);
    const b = Vec2.from(points[j]);
    const crosses = a.y > v.y !== b.y > v.y;
    if (!crosses) continue;
    const xAtY = ((b.x - a.x) * (v.y - a.y)) / (b.y - a.y) + a.x;
    if (v.x < xAtY) inside = !inside;
  }
  return inside;
}
export function distancePointToPolygon(p, points) {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    best = Math.min(best, distancePointToSegment(p, points[i], points[(i + 1) % points.length]));
  }
  return best;
}
export function cubicBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return new Vec2(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  );
}
export function cubicBezierDerivative(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = 3 * u * u;
  const b = 6 * u * t;
  const c = 3 * t * t;
  return new Vec2(
    a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x),
    a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y),
  );
}
export function quadraticBezier(p0, p1, p2, t) {
  const u = 1 - t;
  return new Vec2(
    u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  );
}
export function splitCubicBezier(p0, p1, p2, p3, t) {
  const a = Vec2.from(p0).lerpTo(p1, t);
  const b = Vec2.from(p1).lerpTo(p2, t);
  const c = Vec2.from(p2).lerpTo(p3, t);
  const d = a.lerpTo(b, t);
  const e = b.lerpTo(c, t);
  const f = d.lerpTo(e, t);
  return {
    left: [Vec2.from(p0), a, d, f],
    right: [f, e, c, Vec2.from(p3)],
  };
}
export function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const calc = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return new Vec2(calc(p0.x, p1.x, p2.x, p3.x), calc(p0.y, p1.y, p2.y, p3.y));
}
export function ellipsePoint(center, rx, ry, rotation, angle) {
  const local = new Vec2(rx * Math.cos(angle), ry * Math.sin(angle));
  return local.rotate(rotation).add(center);
}
export function ellipseCircumference(rx, ry) {
  const h = ((rx - ry) / (rx + ry)) ** 2;
  return Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}
export function arcLength(radius, start, end, ccw = true) {
  return radius * sweepAngle(start, end, ccw);
}
export function chordLength(radius, sweep) {
  return 2 * radius * Math.sin(sweep / 2);
}
export function sagitta(radius, sweep) {
  return radius * (1 - Math.cos(sweep / 2));
}
export function circleFromThreePoints(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < EPS) return null;
  const aSq = a.x * a.x + a.y * a.y;
  const bSq = b.x * b.x + b.y * b.y;
  const cSq = c.x * c.x + c.y * c.y;
  const cx = (aSq * (b.y - c.y) + bSq * (c.y - a.y) + cSq * (a.y - b.y)) / d;
  const cy = (aSq * (c.x - b.x) + bSq * (a.x - c.x) + cSq * (b.x - a.x)) / d;
  const center = new Vec2(cx, cy);
  return { center, radius: center.distanceTo(a) };
}
export function fitLineLeastSquares(points) {
  if (points.length < 2) throw new RangeError("need at least two points to fit a line");
  const centroid = points.reduce((acc, p) => acc.add(p), new Vec2(0, 0)).scale(1 / points.length);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const d = Vec2.from(p).sub(centroid);
    sxx += d.x * d.x;
    syy += d.y * d.y;
    sxy += d.x * d.y;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const direction = new Vec2(Math.cos(theta), Math.sin(theta));
  let residual = 0;
  for (const p of points) residual += distancePointToLine(p, centroid, centroid.add(direction)) ** 2;
  return { point: centroid, direction, angle: theta, rms: Math.sqrt(residual / points.length) };
}
export function roundTo(value, decimals = 6) {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}
export function formatNumber(value, decimals = 3) {
  const r = roundTo(value, decimals);
  return Object.is(r, -0) ? "0" : r.toFixed(decimals).replace(/\.?0+$/, "");
}
