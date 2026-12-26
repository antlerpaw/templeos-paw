export const EPS = 1e-9;
export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const clamp = (x, lo, hi) => x < lo ? lo : x > hi ? hi : x;
export const clamp01 = (x) => clamp(x, 0, 1);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smootherstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * t * (t * (t * 6 - 15) + 10); };
export const degreesToRadians = (d) => d * PI / 180;
export const radiansToDegrees = (r) => r * 180 / PI;
export const isFiniteNumber = (x) => typeof x === 'number' && Number.isFinite(x);

export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  static of(v) {
    if (v instanceof Vec3) return v.clone();
    if (Array.isArray(v)) return new Vec3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
    if (v && typeof v === 'object') return new Vec3(v.x ?? 0, v.y ?? 0, v.z ?? 0);
    if (typeof v === 'number') return new Vec3(v, v, v);
    throw new TypeError(`cannot convert to Vec3: ${String(v)}`);
  }
  static zero() { return new Vec3(0, 0, 0); }
  static one() { return new Vec3(1, 1, 1); }
  static axis(i) { return i === 0 ? new Vec3(1, 0, 0) : i === 1 ? new Vec3(0, 1, 0) : new Vec3(0, 0, 1); }
  clone() { return new Vec3(this.x, this.y, this.z); }
  toArray() { return [this.x, this.y, this.z]; }
  get(i) { return i === 0 ? this.x : i === 1 ? this.y : this.z; }
  set(i, v) { if (i === 0) this.x = v; else if (i === 1) this.y = v; else this.z = v; return this; }
  add(v) { return new Vec3(this.x + v.x, this.y + v.y, this.z + v.z); }
  sub(v) { return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z); }
  mul(v) { return typeof v === 'number' ? new Vec3(this.x * v, this.y * v, this.z * v) : new Vec3(this.x * v.x, this.y * v.y, this.z * v.z); }
  div(v) { return typeof v === 'number' ? new Vec3(this.x / v, this.y / v, this.z / v) : new Vec3(this.x / v.x, this.y / v.y, this.z / v.z); }
  scale(s) { return new Vec3(this.x * s, this.y * s, this.z * s); }
  neg() { return new Vec3(-this.x, -this.y, -this.z); }
  abs() { return new Vec3(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z)); }
  addScalar(s) { return new Vec3(this.x + s, this.y + s, this.z + s); }
  subScalar(s) { return new Vec3(this.x - s, this.y - s, this.z - s); }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  cross(v) { return new Vec3(this.y * v.z - this.z * v.y, this.z * v.x - this.x * v.z, this.x * v.y - this.y * v.x); }
  lengthSquared() { return this.dot(this); }
  length() { return Math.sqrt(this.lengthSquared()); }
  distanceTo(v) { return this.sub(v).length(); }
  distanceSquaredTo(v) { return this.sub(v).lengthSquared(); }
  normalized() { const l = this.length(); return l < EPS ? Vec3.zero() : this.div(l); }
  normalizeInPlace() { const l = this.length(); if (l >= EPS) { this.x /= l; this.y /= l; this.z /= l; } return this; }
  nearZero(eps = 1e-8) { return Math.abs(this.x) < eps && Math.abs(this.y) < eps && Math.abs(this.z) < eps; }
  isFinite() { return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z); }
  equals(v, eps = 1e-9) { return Math.abs(this.x - v.x) <= eps && Math.abs(this.y - v.y) <= eps && Math.abs(this.z - v.z) <= eps; }
  reflect(n) { return this.sub(n.scale(2 * this.dot(n))); }
  refract(n, eta) {
    const cosTheta = Math.min(this.neg().dot(n), 1);
    const rOutPerp = this.add(n.scale(cosTheta)).scale(eta);
    const rOutParallel = n.scale(-Math.sqrt(Math.abs(1 - rOutPerp.lengthSquared())));
    return rOutPerp.add(rOutParallel);
  }
  lerp(v, t) { return new Vec3(lerp(this.x, v.x, t), lerp(this.y, v.y, t), lerp(this.z, v.z, t)); }
  minComponent() { return Math.min(this.x, this.y, this.z); }
  maxComponent() { return Math.max(this.x, this.y, this.z); }
  maxAbsComponent() { return Math.max(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z)); }
  dominantAxis() { const ax = Math.abs(this.x), ay = Math.abs(this.y), az = Math.abs(this.z); return ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2; }
  componentMin(v) { return new Vec3(Math.min(this.x, v.x), Math.min(this.y, v.y), Math.min(this.z, v.z)); }
  componentMax(v) { return new Vec3(Math.max(this.x, v.x), Math.max(this.y, v.y), Math.max(this.z, v.z)); }
  clampComponents(lo, hi) { return new Vec3(clamp(this.x, lo, hi), clamp(this.y, lo, hi), clamp(this.z, lo, hi)); }
  clamp01() { return this.clampComponents(0, 1); }
  sqrt() { return new Vec3(Math.sqrt(Math.max(0, this.x)), Math.sqrt(Math.max(0, this.y)), Math.sqrt(Math.max(0, this.z))); }
  pow(p) { return new Vec3(Math.pow(Math.max(0, this.x), p), Math.pow(Math.max(0, this.y), p), Math.pow(Math.max(0, this.z), p)); }
  exp() { return new Vec3(Math.exp(this.x), Math.exp(this.y), Math.exp(this.z)); }
  luminance() { return 0.2126 * this.x + 0.7152 * this.y + 0.0722 * this.z; }
  average() { return (this.x + this.y + this.z) / 3; }
  rotateX(a) { const c = Math.cos(a), s = Math.sin(a); return new Vec3(this.x, c * this.y - s * this.z, s * this.y + c * this.z); }
  rotateY(a) { const c = Math.cos(a), s = Math.sin(a); return new Vec3(c * this.x + s * this.z, this.y, -s * this.x + c * this.z); }
  rotateZ(a) { const c = Math.cos(a), s = Math.sin(a); return new Vec3(c * this.x - s * this.y, s * this.x + c * this.y, this.z); }
  rotateEuler(rx = 0, ry = 0, rz = 0) { return this.rotateX(rx).rotateY(ry).rotateZ(rz); }
  rotateAxisAngle(axis, angle) {
    const k = axis.normalized(), c = Math.cos(angle), s = Math.sin(angle);
    return this.scale(c).add(k.cross(this).scale(s)).add(k.scale(k.dot(this) * (1 - c)));
  }
  angleTo(v) { const d = clamp(this.normalized().dot(v.normalized()), -1, 1); return Math.acos(d); }
  projectOnto(v) { const d = v.lengthSquared(); return d < EPS ? Vec3.zero() : v.scale(this.dot(v) / d); }
  rejectFrom(v) { return this.sub(this.projectOnto(v)); }
  orthonormalBasis() {
    const a = Math.abs(this.x) > 0.9 ? new Vec3(0, 1, 0) : new Vec3(1, 0, 0);
    const v = this.cross(a).normalized();
    const u = this.cross(v);
    return { u, v, w: this.clone() };
  }
  toString() { return `(${this.x}, ${this.y}, ${this.z})`; }
}
export const vec3 = (x = 0, y = 0, z = 0) => new Vec3(x, y, z);
export const add = (a, b) => a.add(b);
export const sub = (a, b) => a.sub(b);
export const mul = (a, b) => a.mul(b);
export const dot = (a, b) => a.dot(b);
export const cross = (a, b) => a.cross(b);
export const normalize = (a) => a.normalized();
export const reflect = (v, n) => v.reflect(n);
export const refract = (v, n, eta) => v.refract(n, eta);

export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  static of(v) { if (v instanceof Vec2) return v.clone(); if (Array.isArray(v)) return new Vec2(v[0] ?? 0, v[1] ?? 0); return new Vec2(v?.x ?? 0, v?.y ?? 0); }
  clone() { return new Vec2(this.x, this.y); }
  add(v) { return new Vec2(this.x + v.x, this.y + v.y); }
  sub(v) { return new Vec2(this.x - v.x, this.y - v.y); }
  scale(s) { return new Vec2(this.x * s, this.y * s); }
  dot(v) { return this.x * v.x + this.y * v.y; }
  length() { return Math.hypot(this.x, this.y); }
  normalized() { const l = this.length(); return l < EPS ? new Vec2() : new Vec2(this.x / l, this.y / l); }
  lerp(v, t) { return new Vec2(lerp(this.x, v.x, t), lerp(this.y, v.y, t)); }
  rotate(a) { const c = Math.cos(a), s = Math.sin(a); return new Vec2(c * this.x - s * this.y, s * this.x + c * this.y); }
  toArray() { return [this.x, this.y]; }
}
export const vec2 = (x = 0, y = 0) => new Vec2(x, y);

export function faceForward(normal, direction) {
  return direction.dot(normal) < 0 ? normal.clone() : normal.neg();
}
export function sphericalDirection(sinTheta, cosTheta, phi) {
  return new Vec3(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));
}
export function directionToSpherical(d) {
  const n = d.normalized();
  return { theta: Math.acos(clamp(n.y, -1, 1)), phi: Math.atan2(n.z, n.x) };
}
export function localToWorld(local, basis) {
  return basis.u.scale(local.x).add(basis.v.scale(local.y)).add(basis.w.scale(local.z));
}
export function worldToLocal(world, basis) {
  return new Vec3(world.dot(basis.u), world.dot(basis.v), world.dot(basis.w));
}
export function gammaToLinear(c, gamma = 2.2) { return Vec3.of(c).pow(gamma); }
export function linearToGamma(c, gamma = 2.2) { return Vec3.of(c).pow(1 / gamma); }
export function srgbToLinearChannel(x) { return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }
export function linearToSrgbChannel(x) { const v = Math.max(0, x); return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }
export function srgbToLinear(c) { const v = Vec3.of(c); return new Vec3(srgbToLinearChannel(v.x), srgbToLinearChannel(v.y), srgbToLinearChannel(v.z)); }
export function linearToSrgb(c) { const v = Vec3.of(c); return new Vec3(linearToSrgbChannel(v.x), linearToSrgbChannel(v.y), linearToSrgbChannel(v.z)); }
export function hsvToRgb(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6), f = h * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: return new Vec3(v, t, p); case 1: return new Vec3(q, v, p);
    case 2: return new Vec3(p, v, t); case 3: return new Vec3(p, q, v);
    case 4: return new Vec3(t, p, v); default: return new Vec3(v, p, q);
  }
}
export function rgbToHsv(c) {
  const { x: r, y: g, z: b } = Vec3.of(c);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > EPS) {
    if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h /= 6; if (h < 0) h += 1;
  }
  return { h, s: max < EPS ? 0 : d / max, v: max };
}
export function kelvinToRgb(kelvin) {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return new Vec3(clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255);
}
export class Mat3 {
  constructor(rows) { this.m = rows.map((r) => [...r]); }
  static identity() { return new Mat3([[1, 0, 0], [0, 1, 0], [0, 0, 1]]); }
  static fromBasis(u, v, w) { return new Mat3([[u.x, v.x, w.x], [u.y, v.y, w.y], [u.z, v.z, w.z]]); }
  static rotationX(a) { const c = Math.cos(a), s = Math.sin(a); return new Mat3([[1, 0, 0], [0, c, -s], [0, s, c]]); }
  static rotationY(a) { const c = Math.cos(a), s = Math.sin(a); return new Mat3([[c, 0, s], [0, 1, 0], [-s, 0, c]]); }
  static rotationZ(a) { const c = Math.cos(a), s = Math.sin(a); return new Mat3([[c, -s, 0], [s, c, 0], [0, 0, 1]]); }
  static rotationEuler(rx, ry, rz) { return Mat3.rotationZ(rz).multiply(Mat3.rotationY(ry)).multiply(Mat3.rotationX(rx)); }
  static scale(sx, sy = sx, sz = sx) { return new Mat3([[sx, 0, 0], [0, sy, 0], [0, 0, sz]]); }
  multiply(o) {
    const a = this.m, b = o.m, out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    return new Mat3(out);
  }
  transform(v) {
    const m = this.m;
    return new Vec3(m[0][0] * v.x + m[0][1] * v.y + m[0][2] * v.z, m[1][0] * v.x + m[1][1] * v.y + m[1][2] * v.z, m[2][0] * v.x + m[2][1] * v.y + m[2][2] * v.z);
  }
  transpose() { const m = this.m; return new Mat3([[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]]); }
  determinant() {
    const m = this.m;
    return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  }
  inverse() {
    const m = this.m, det = this.determinant();
    if (Math.abs(det) < EPS) throw new Error('singular matrix');
    const inv = 1 / det;
    return new Mat3([
      [(m[1][1] * m[2][2] - m[1][2] * m[2][1]) * inv, (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * inv, (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * inv],
      [(m[1][2] * m[2][0] - m[1][0] * m[2][2]) * inv, (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * inv, (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * inv],
      [(m[1][0] * m[2][1] - m[1][1] * m[2][0]) * inv, (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * inv, (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * inv],
    ]);
  }
}
export function transformPoint(p, matrix, translation = Vec3.zero()) { return matrix.transform(p).add(translation); }
export function transformNormal(n, matrix) { return matrix.inverse().transpose().transform(n).normalized(); }
