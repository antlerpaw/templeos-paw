export const EPS = 1e-9;
export const GRAVITY = 9.81;
export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export function sign(v) {
  if (v > 0) return 1;
  if (v < 0) return -1;
  return 0;
}
export function approx(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}
export function degToRad(d) {
  return d * Math.PI / 180;
}
export function radToDeg(r) {
  return r * 180 / Math.PI;
}
export function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}
export function angleDelta(a, b) {
  return wrapAngle(b - a);
}
export function moveTowards(v, target, maxDelta) {
  const d = target - v;
  if (Math.abs(d) <= maxDelta) return target;
  return v + sign(d) * maxDelta;
}
export function dampFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}
export function interpCurve(points, x) {
  if (!points || points.length === 0) return 0;
  if (x <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < points.length; i++) {
    const x1 = points[i][0];
    if (x <= x1) {
      const x0 = points[i - 1][0];
      const y0 = points[i - 1][1];
      const y1 = points[i][1];
      const t = (x - x0) / Math.max(EPS, x1 - x0);
      return lerp(y0, y1, t);
    }
  }
  return last[1];
}
export function curveDerivative(points, x) {
  const h = Math.max(1e-4, Math.abs(x) * 1e-4);
  const y1 = interpCurve(points, x + h);
  const y0 = interpCurve(points, x - h);
  return (y1 - y0) / (2 * h);
}
export function curvePeak(points) {
  let bestX = points[0][0];
  let bestY = points[0][1];
  for (const p of points) {
    if (p[1] > bestY) {
      bestY = p[1];
      bestX = p[0];
    }
  }
  return { x: bestX, y: bestY };
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  static zero() { return new Vec3(0, 0, 0); }
  static up() { return new Vec3(0, 1, 0); }
  static down() { return new Vec3(0, -1, 0); }
  static right() { return new Vec3(1, 0, 0); }
  static left() { return new Vec3(-1, 0, 0); }
  static forward() { return new Vec3(0, 0, 1); }
  static back() { return new Vec3(0, 0, -1); }
  static fromArray(a) { return new Vec3(a[0] || 0, a[1] || 0, a[2] || 0); }
  static fromObject(o) { return new Vec3(o.x || 0, o.y || 0, o.z || 0); }
  clone() { return new Vec3(this.x, this.y, this.z); }
  copy(v) {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  toArray() { return [this.x, this.y, this.z]; }
  add(v) { return new Vec3(this.x + v.x, this.y + v.y, this.z + v.z); }
  sub(v) { return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z); }
  scale(s) { return new Vec3(this.x * s, this.y * s, this.z * s); }
  negate() { return new Vec3(-this.x, -this.y, -this.z); }
  addScaled(v, s) {
    return new Vec3(this.x + v.x * s, this.y + v.y * s, this.z + v.z * s);
  }
  addInPlace(v) {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }
  subInPlace(v) {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }
  scaleInPlace(s) {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }
  addScaledInPlace(v, s) {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  cross(v) {
    return new Vec3(
      this.y * v.z - this.z * v.y,
      this.z * v.x - this.x * v.z,
      this.x * v.y - this.y * v.x,
    );
  }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  lengthXZ() { return Math.sqrt(this.x * this.x + this.z * this.z); }
  normalized() {
    const len = this.length();
    if (len < EPS) return Vec3.zero();
    return this.scale(1 / len);
  }
  normalizeInPlace() {
    const len = this.length();
    if (len < EPS) {
      this.set(0, 0, 0);
      return this;
    }
    return this.scaleInPlace(1 / len);
  }
  distanceTo(v) { return this.sub(v).length(); }
  distanceSqTo(v) { return this.sub(v).lengthSq(); }
  distanceXZTo(v) {
    const dx = this.x - v.x;
    const dz = this.z - v.z;
    return Math.sqrt(dx * dx + dz * dz);
  }
  lerpTo(v, t) {
    return new Vec3(lerp(this.x, v.x, t), lerp(this.y, v.y, t), lerp(this.z, v.z, t));
  }
  projectOnto(v) {
    const denom = v.lengthSq();
    if (denom < EPS) return Vec3.zero();
    return v.scale(this.dot(v) / denom);
  }
  rejectFrom(v) { return this.sub(this.projectOnto(v)); }
  reflect(normal) {
    const d = this.dot(normal);
    return this.sub(normal.scale(2 * d));
  }
  componentAlong(v) { return this.dot(v.normalized()); }
  angleTo(v) {
    const denom = this.length() * v.length();
    if (denom < EPS) return 0;
    return Math.acos(clamp(this.dot(v) / denom, -1, 1));
  }
  isFinite() {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z);
  }
  clampLength(maxLen) {
    const len = this.length();
    if (len <= maxLen || len < EPS) return this.clone();
    return this.scale(maxLen / len);
  }
  horizontal() { return new Vec3(this.x, 0, this.z); }
  yaw() { return Math.atan2(this.x, this.z); }
  pitch() {
    const horiz = this.lengthXZ();
    return Math.atan2(this.y, horiz);
  }
  rotateY(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec3(this.x * c + this.z * s, this.y, -this.x * s + this.z * c);
  }
  rotateX(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec3(this.x, this.y * c - this.z * s, this.y * s + this.z * c);
  }
  rotateZ(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec3(this.x * c - this.y * s, this.x * s + this.y * c, this.z);
  }
  rotateAroundAxis(axis, angle) {
    const k = axis.normalized();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const term1 = this.scale(c);
    const term2 = k.cross(this).scale(s);
    const term3 = k.scale(k.dot(this) * (1 - c));
    return term1.add(term2).add(term3);
  }
  slerpTo(v, t) {
    const a = this.normalized();
    const b = v.normalized();
    const dot = clamp(a.dot(b), -1, 1);
    if (dot > 0.9995) return a.lerpTo(b, t).normalized().scale(lerp(this.length(), v.length(), t));
    const theta = Math.acos(dot);
    const sinTheta = Math.sin(theta);
    const wa = Math.sin((1 - t) * theta) / sinTheta;
    const wb = Math.sin(t * theta) / sinTheta;
    const dir = a.scale(wa).add(b.scale(wb));
    return dir.scale(lerp(this.length(), v.length(), t));
  }
  equals(v, eps = 1e-9) {
    return approx(this.x, v.x, eps) && approx(this.y, v.y, eps) && approx(this.z, v.z, eps);
  }
  toString() {
    return `(${this.x.toFixed(3)}, ${this.y.toFixed(3)}, ${this.z.toFixed(3)})`;
  }
}
export function vec(x = 0, y = 0, z = 0) { return new Vec3(x, y, z); }
export function add(a, b) { return a.add(b); }
export function sub(a, b) { return a.sub(b); }
export function dot(a, b) { return a.dot(b); }
export function cross(a, b) { return a.cross(b); }
export function distance(a, b) { return a.distanceTo(b); }
export function tripleProduct(a, b, c) { return a.dot(b.cross(c)); }
export function orthonormalBasis(forward) {
  const f = forward.normalized();
  const helper = Math.abs(f.y) < 0.99 ? Vec3.up() : Vec3.right();
  const right = helper.cross(f).normalized();
  const up = f.cross(right).normalized();
  return { right, up, forward: f };
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  clone() { return new Vec2(this.x, this.y); }
  add(v) { return new Vec2(this.x + v.x, this.y + v.y); }
  sub(v) { return new Vec2(this.x - v.x, this.y - v.y); }
  scale(s) { return new Vec2(this.x * s, this.y * s); }
  dot(v) { return this.x * v.x + this.y * v.y; }
  cross(v) { return this.x * v.y - this.y * v.x; }
  length() { return Math.sqrt(this.x * this.x + this.y * this.y); }
  normalized() {
    const len = this.length();
    if (len < EPS) return new Vec2(0, 0);
    return this.scale(1 / len);
  }
  perpendicular() { return new Vec2(-this.y, this.x); }
  angle() { return Math.atan2(this.y, this.x); }
  rotate(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  distanceTo(v) { return this.sub(v).length(); }
  lerpTo(v, t) { return new Vec2(lerp(this.x, v.x, t), lerp(this.y, v.y, t)); }
}
export function seededRandom(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export function hashNumbers(values) {
  let h = 2166136261 >>> 0;
  for (const v of values) {
    const q = Math.round(v * 1e6);
    let x = q >>> 0;
    for (let i = 0; i < 4; i++) {
      h ^= x & 0xff;
      h = Math.imul(h, 16777619) >>> 0;
      x >>>= 8;
    }
  }
  return h >>> 0;
}
