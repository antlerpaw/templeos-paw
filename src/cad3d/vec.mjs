export const EPS = 1e-12;
export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function degToRad(d) {
  return (d * Math.PI) / 180;
}
export function radToDeg(r) {
  return (r * 180) / Math.PI;
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static fromArray(a) {
    return new Vec2(a[0], a[1]);
  }
  static zero() {
    return new Vec2(0, 0);
  }
  static polar(r, theta) {
    return new Vec2(r * Math.cos(theta), r * Math.sin(theta));
  }
  toArray() {
    return [this.x, this.y];
  }
  clone() {
    return new Vec2(this.x, this.y);
  }
  add(o) {
    return new Vec2(this.x + o.x, this.y + o.y);
  }
  sub(o) {
    return new Vec2(this.x - o.x, this.y - o.y);
  }
  scale(s) {
    return new Vec2(this.x * s, this.y * s);
  }
  neg() {
    return new Vec2(-this.x, -this.y);
  }
  dot(o) {
    return this.x * o.x + this.y * o.y;
  }
  cross(o) {
    return this.x * o.y - this.y * o.x;
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y;
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  distanceTo(o) {
    return this.sub(o).length();
  }
  distanceSqTo(o) {
    return this.sub(o).lengthSq();
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec2(0, 0);
    return this.scale(1 / l);
  }
  perp() {
    return new Vec2(-this.y, this.x);
  }
  rotate(theta) {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  angle() {
    return Math.atan2(this.y, this.x);
  }
  angleTo(o) {
    const d = this.length() * o.length();
    if (d < EPS) return 0;
    return Math.acos(clamp(this.dot(o) / d, -1, 1));
  }
  signedAngleTo(o) {
    return Math.atan2(this.cross(o), this.dot(o));
  }
  lerpTo(o, t) {
    return new Vec2(lerp(this.x, o.x, t), lerp(this.y, o.y, t));
  }
  reflect(n) {
    const d = 2 * this.dot(n);
    return new Vec2(this.x - d * n.x, this.y - d * n.y);
  }
  projectOnto(o) {
    const d = o.lengthSq();
    if (d < EPS) return Vec2.zero();
    return o.scale(this.dot(o) / d);
  }
  equals(o, eps = 1e-9) {
    return Math.abs(this.x - o.x) <= eps && Math.abs(this.y - o.y) <= eps;
  }
  isFinite() {
    return Number.isFinite(this.x) && Number.isFinite(this.y);
  }
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  static fromArray(a) {
    return new Vec3(a[0], a[1], a[2]);
  }
  static zero() {
    return new Vec3(0, 0, 0);
  }
  static unitX() {
    return new Vec3(1, 0, 0);
  }
  static unitY() {
    return new Vec3(0, 1, 0);
  }
  static unitZ() {
    return new Vec3(0, 0, 1);
  }
  static spherical(r, theta, phi) {
    const sp = Math.sin(phi);
    return new Vec3(r * sp * Math.cos(theta), r * sp * Math.sin(theta), r * Math.cos(phi));
  }
  toArray() {
    return [this.x, this.y, this.z];
  }
  clone() {
    return new Vec3(this.x, this.y, this.z);
  }
  add(o) {
    return new Vec3(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  sub(o) {
    return new Vec3(this.x - o.x, this.y - o.y, this.z - o.z);
  }
  scale(s) {
    return new Vec3(this.x * s, this.y * s, this.z * s);
  }
  neg() {
    return new Vec3(-this.x, -this.y, -this.z);
  }
  dot(o) {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
  cross(o) {
    return new Vec3(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  distanceTo(o) {
    return this.sub(o).length();
  }
  distanceSqTo(o) {
    return this.sub(o).lengthSq();
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec3(0, 0, 0);
    return this.scale(1 / l);
  }
  angleTo(o) {
    const d = this.length() * o.length();
    if (d < EPS) return 0;
    return Math.acos(clamp(this.dot(o) / d, -1, 1));
  }
  lerpTo(o, t) {
    return new Vec3(lerp(this.x, o.x, t), lerp(this.y, o.y, t), lerp(this.z, o.z, t));
  }
  reflect(n) {
    const d = 2 * this.dot(n);
    return new Vec3(this.x - d * n.x, this.y - d * n.y, this.z - d * n.z);
  }
  projectOnto(o) {
    const d = o.lengthSq();
    if (d < EPS) return Vec3.zero();
    return o.scale(this.dot(o) / d);
  }
  rejectFrom(o) {
    return this.sub(this.projectOnto(o));
  }
  componentMin(o) {
    return new Vec3(Math.min(this.x, o.x), Math.min(this.y, o.y), Math.min(this.z, o.z));
  }
  componentMax(o) {
    return new Vec3(Math.max(this.x, o.x), Math.max(this.y, o.y), Math.max(this.z, o.z));
  }
  abs() {
    return new Vec3(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z));
  }
  equals(o, eps = 1e-9) {
    return (
      Math.abs(this.x - o.x) <= eps &&
      Math.abs(this.y - o.y) <= eps &&
      Math.abs(this.z - o.z) <= eps
    );
  }
  isFinite() {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z);
  }
  anyPerpendicular() {
    const a = this.abs();
    const axis = a.x <= a.y && a.x <= a.z ? Vec3.unitX() : a.y <= a.z ? Vec3.unitY() : Vec3.unitZ();
    return this.cross(axis).normalize();
  }
}
export class Vec4 {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  static fromArray(a) {
    return new Vec4(a[0], a[1], a[2], a[3] ?? 1);
  }
  toArray() {
    return [this.x, this.y, this.z, this.w];
  }
  clone() {
    return new Vec4(this.x, this.y, this.z, this.w);
  }
  add(o) {
    return new Vec4(this.x + o.x, this.y + o.y, this.z + o.z, this.w + o.w);
  }
  sub(o) {
    return new Vec4(this.x - o.x, this.y - o.y, this.z - o.z, this.w - o.w);
  }
  scale(s) {
    return new Vec4(this.x * s, this.y * s, this.z * s, this.w * s);
  }
  dot(o) {
    return this.x * o.x + this.y * o.y + this.z * o.z + this.w * o.w;
  }
  length() {
    return Math.sqrt(this.dot(this));
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec4(0, 0, 0, 0);
    return this.scale(1 / l);
  }
  toVec3() {
    if (Math.abs(this.w) < EPS) return new Vec3(this.x, this.y, this.z);
    return new Vec3(this.x / this.w, this.y / this.w, this.z / this.w);
  }
}
export function centroidOf(points) {
  if (points.length === 0) return Vec3.zero();
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sz += p.z;
  }
  const n = points.length;
  return new Vec3(sx / n, sy / n, sz / n);
}
export function triangleNormal(a, b, c) {
  return b.sub(a).cross(c.sub(a)).normalize();
}
export function triangleArea(a, b, c) {
  return 0.5 * b.sub(a).cross(c.sub(a)).length();
}
export function signedTetraVolume(a, b, c, d) {
  return b.sub(a).dot(c.sub(a).cross(d.sub(a))) / 6;
}
export function barycentric(p, a, b, c) {
  const v0 = b.sub(a);
  const v1 = c.sub(a);
  const v2 = p.sub(a);
  const d00 = v0.dot(v0);
  const d01 = v0.dot(v1);
  const d11 = v1.dot(v1);
  const d20 = v2.dot(v0);
  const d21 = v2.dot(v1);
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < EPS) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  return [1 - v - w, v, w];
}
export function closestPointOnSegment(p, a, b) {
  const ab = b.sub(a);
  const d = ab.lengthSq();
  if (d < EPS) return a.clone();
  const t = clamp(p.sub(a).dot(ab) / d, 0, 1);
  return a.add(ab.scale(t));
}
export function distancePointToSegment(p, a, b) {
  return p.distanceTo(closestPointOnSegment(p, a, b));
}
export function closestPointOnTriangle(p, a, b, c) {
  const ab = b.sub(a);
  const ac = c.sub(a);
  const ap = p.sub(a);
  const d1 = ab.dot(ap);
  const d2 = ac.dot(ap);
  if (d1 <= 0 && d2 <= 0) return a.clone();
  const bp = p.sub(b);
  const d3 = ab.dot(bp);
  const d4 = ac.dot(bp);
  if (d3 >= 0 && d4 <= d3) return b.clone();
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return a.add(ab.scale(v));
  }
  const cp = p.sub(c);
  const d5 = ab.dot(cp);
  const d6 = ac.dot(cp);
  if (d6 >= 0 && d5 <= d6) return c.clone();
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return a.add(ac.scale(w));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return b.add(c.sub(b).scale(w));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return a.add(ab.scale(v)).add(ac.scale(w));
}
export function orthonormalBasis(n) {
  const t = n.anyPerpendicular();
  const b = n.cross(t).normalize();
  return { tangent: t, bitangent: b, normal: n.clone() };
}
