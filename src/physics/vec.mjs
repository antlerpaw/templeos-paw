export const EPS = 1e-9;
export const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const sign = (v) => v > 0 ? 1 : v < 0 ? -1 : 0;
export const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
};
export const angleDiff = (a, b) => wrapAngle(a - b);
export const degToRad = (d) => d * Math.PI / 180;
export const radToDeg = (r) => r * 180 / Math.PI;

export class RNG {
  constructor(seed = 123456789) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hi) {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  bool(p = 0.5) {
    return this.next() < p;
  }
  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }
  gaussian(mean = 0, sd = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  fork() {
    return new RNG(this.nextUint());
  }
}

export class V2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static of(x, y) { return new V2(x, y); }
  static zero() { return new V2(0, 0); }
  static one() { return new V2(1, 1); }
  static fromAngle(a, len = 1) { return new V2(Math.cos(a) * len, Math.sin(a) * len); }
  static fromArray(a) { return new V2(a[0], a[1]); }
  clone() { return new V2(this.x, this.y); }
  set(x, y) { this.x = x; this.y = y; return this; }
  copy(o) { this.x = o.x; this.y = o.y; return this; }
  add(o) { return new V2(this.x + o.x, this.y + o.y); }
  sub(o) { return new V2(this.x - o.x, this.y - o.y); }
  scale(s) { return new V2(this.x * s, this.y * s); }
  div(s) { return new V2(this.x / s, this.y / s); }
  neg() { return new V2(-this.x, -this.y); }
  addEq(o) { this.x += o.x; this.y += o.y; return this; }
  subEq(o) { this.x -= o.x; this.y -= o.y; return this; }
  scaleEq(s) { this.x *= s; this.y *= s; return this; }
  addScaled(o, s) { return new V2(this.x + o.x * s, this.y + o.y * s); }
  addScaledEq(o, s) { this.x += o.x * s; this.y += o.y * s; return this; }
  dot(o) { return this.x * o.x + this.y * o.y; }
  cross(o) { return this.x * o.y - this.y * o.x; }
  crossScalar(w) { return new V2(-w * this.y, w * this.x); }
  static crossScalarVec(w, v) { return new V2(-w * v.y, w * v.x); }
  lengthSq() { return this.x * this.x + this.y * this.y; }
  length() { return Math.sqrt(this.lengthSq()); }
  distanceSq(o) { const dx = this.x - o.x; const dy = this.y - o.y; return dx * dx + dy * dy; }
  distance(o) { return Math.sqrt(this.distanceSq(o)); }
  normalized() {
    const l = this.length();
    if (l < EPS) return new V2(0, 0);
    return new V2(this.x / l, this.y / l);
  }
  normalizeEq() {
    const l = this.length();
    if (l >= EPS) { this.x /= l; this.y /= l; }
    return this;
  }
  perp() { return new V2(-this.y, this.x); }
  perpRight() { return new V2(this.y, -this.x); }
  rotate(a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new V2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  rotateAround(center, a) {
    return this.sub(center).rotate(a).add(center);
  }
  angle() { return Math.atan2(this.y, this.x); }
  angleTo(o) { return Math.atan2(this.cross(o), this.dot(o)); }
  projectOnto(o) {
    const d = o.lengthSq();
    if (d < EPS) return new V2(0, 0);
    return o.scale(this.dot(o) / d);
  }
  rejectFrom(o) { return this.sub(this.projectOnto(o)); }
  reflect(n) {
    const d = 2 * this.dot(n);
    return new V2(this.x - d * n.x, this.y - d * n.y);
  }
  refract(n, eta) {
    const cosI = -this.dot(n);
    const k = 1 - eta * eta * (1 - cosI * cosI);
    if (k < 0) return null;
    const f = eta * cosI - Math.sqrt(k);
    return new V2(eta * this.x + f * n.x, eta * this.y + f * n.y);
  }
  lerp(o, t) { return new V2(lerp(this.x, o.x, t), lerp(this.y, o.y, t)); }
  slerp(o, t) {
    const a = this.angle();
    const b = a + angleDiff(o.angle(), a) * t;
    const len = lerp(this.length(), o.length(), t);
    return V2.fromAngle(b, len);
  }
  clampLength(max) {
    const l = this.length();
    if (l <= max || l < EPS) return this.clone();
    return this.scale(max / l);
  }
  min(o) { return new V2(Math.min(this.x, o.x), Math.min(this.y, o.y)); }
  max(o) { return new V2(Math.max(this.x, o.x), Math.max(this.y, o.y)); }
  abs() { return new V2(Math.abs(this.x), Math.abs(this.y)); }
  floor() { return new V2(Math.floor(this.x), Math.floor(this.y)); }
  ceil() { return new V2(Math.ceil(this.x), Math.ceil(this.y)); }
  round() { return new V2(Math.round(this.x), Math.round(this.y)); }
  equals(o, eps = 1e-9) { return Math.abs(this.x - o.x) <= eps && Math.abs(this.y - o.y) <= eps; }
  isZero(eps = EPS) { return this.lengthSq() <= eps * eps; }
  isFinite() { return Number.isFinite(this.x) && Number.isFinite(this.y); }
  component(i) { return i === 0 ? this.x : this.y; }
  setComponent(i, v) { if (i === 0) this.x = v; else this.y = v; return this; }
  toArray() { return [this.x, this.y]; }
  toString() { return `(${this.x}, ${this.y})`; }
  static triple(a, b, c) {
    const s = a.cross(b);
    return new V2(-s * c.y, s * c.x);
  }
  static centroid(points) {
    const out = new V2(0, 0);
    for (const p of points) out.addEq(p);
    if (points.length) out.scaleEq(1 / points.length);
    return out;
  }
  static closestPointOnSegment(p, a, b) {
    const ab = b.sub(a);
    const d = ab.lengthSq();
    if (d < EPS) return a.clone();
    const t = clamp(p.sub(a).dot(ab) / d, 0, 1);
    return a.addScaled(ab, t);
  }
  static distancePointSegment(p, a, b) {
    return p.distance(V2.closestPointOnSegment(p, a, b));
  }
  static barycentric(p, a, b, c) {
    const v0 = b.sub(a);
    const v1 = c.sub(a);
    const v2 = p.sub(a);
    const den = v0.x * v1.y - v1.x * v0.y;
    if (Math.abs(den) < EPS) return null;
    const u = (v2.x * v1.y - v1.x * v2.y) / den;
    const v = (v0.x * v2.y - v2.x * v0.y) / den;
    return { u, v, w: 1 - u - v };
  }
}

export class V3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  static zero() { return new V3(0, 0, 0); }
  static one() { return new V3(1, 1, 1); }
  static fromArray(a) { return new V3(a[0], a[1], a[2]); }
  clone() { return new V3(this.x, this.y, this.z); }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; }
  add(o) { return new V3(this.x + o.x, this.y + o.y, this.z + o.z); }
  sub(o) { return new V3(this.x - o.x, this.y - o.y, this.z - o.z); }
  scale(s) { return new V3(this.x * s, this.y * s, this.z * s); }
  div(s) { return new V3(this.x / s, this.y / s, this.z / s); }
  neg() { return new V3(-this.x, -this.y, -this.z); }
  addEq(o) { this.x += o.x; this.y += o.y; this.z += o.z; return this; }
  subEq(o) { this.x -= o.x; this.y -= o.y; this.z -= o.z; return this; }
  scaleEq(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  addScaled(o, s) { return new V3(this.x + o.x * s, this.y + o.y * s, this.z + o.z * s); }
  addScaledEq(o, s) { this.x += o.x * s; this.y += o.y * s; this.z += o.z * s; return this; }
  dot(o) { return this.x * o.x + this.y * o.y + this.z * o.z; }
  cross(o) {
    return new V3(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  distanceSq(o) { return this.sub(o).lengthSq(); }
  distance(o) { return Math.sqrt(this.distanceSq(o)); }
  normalized() {
    const l = this.length();
    if (l < EPS) return new V3(0, 0, 0);
    return this.scale(1 / l);
  }
  normalizeEq() {
    const l = this.length();
    if (l >= EPS) this.scaleEq(1 / l);
    return this;
  }
  lerp(o, t) { return new V3(lerp(this.x, o.x, t), lerp(this.y, o.y, t), lerp(this.z, o.z, t)); }
  reflect(n) { return this.sub(n.scale(2 * this.dot(n))); }
  projectOnto(o) {
    const d = o.lengthSq();
    if (d < EPS) return new V3(0, 0, 0);
    return o.scale(this.dot(o) / d);
  }
  rejectFrom(o) { return this.sub(this.projectOnto(o)); }
  angleTo(o) {
    const d = this.length() * o.length();
    if (d < EPS) return 0;
    return Math.acos(clamp(this.dot(o) / d, -1, 1));
  }
  clampLength(max) {
    const l = this.length();
    if (l <= max || l < EPS) return this.clone();
    return this.scale(max / l);
  }
  min(o) { return new V3(Math.min(this.x, o.x), Math.min(this.y, o.y), Math.min(this.z, o.z)); }
  max(o) { return new V3(Math.max(this.x, o.x), Math.max(this.y, o.y), Math.max(this.z, o.z)); }
  abs() { return new V3(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z)); }
  component(i) { return i === 0 ? this.x : i === 1 ? this.y : this.z; }
  setComponent(i, v) {
    if (i === 0) this.x = v;
    else if (i === 1) this.y = v;
    else this.z = v;
    return this;
  }
  equals(o, eps = 1e-9) {
    return Math.abs(this.x - o.x) <= eps && Math.abs(this.y - o.y) <= eps && Math.abs(this.z - o.z) <= eps;
  }
  isFinite() { return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z); }
  toArray() { return [this.x, this.y, this.z]; }
  toString() { return `(${this.x}, ${this.y}, ${this.z})`; }
  anyPerpendicular() {
    const a = Math.abs(this.x);
    const b = Math.abs(this.y);
    const c = Math.abs(this.z);
    let other;
    if (a <= b && a <= c) other = new V3(1, 0, 0);
    else if (b <= c) other = new V3(0, 1, 0);
    else other = new V3(0, 0, 1);
    return this.cross(other).normalized();
  }
  static centroid(points) {
    const out = new V3(0, 0, 0);
    for (const p of points) out.addEq(p);
    if (points.length) out.scaleEq(1 / points.length);
    return out;
  }
  static closestPointOnSegment(p, a, b) {
    const ab = b.sub(a);
    const d = ab.lengthSq();
    if (d < EPS) return a.clone();
    const t = clamp(p.sub(a).dot(ab) / d, 0, 1);
    return a.addScaled(ab, t);
  }
  static tripleProduct(a, b, c) { return a.dot(b.cross(c)); }
}

export class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  static identity() { return new Quat(0, 0, 0, 1); }
  static fromAxisAngle(axis, angle) {
    const n = axis.normalized();
    const s = Math.sin(angle / 2);
    return new Quat(n.x * s, n.y * s, n.z * s, Math.cos(angle / 2));
  }
  static fromEuler(pitch, yaw, roll) {
    const qx = Quat.fromAxisAngle(new V3(1, 0, 0), pitch);
    const qy = Quat.fromAxisAngle(new V3(0, 1, 0), yaw);
    const qz = Quat.fromAxisAngle(new V3(0, 0, 1), roll);
    return qy.multiply(qx).multiply(qz);
  }
  clone() { return new Quat(this.x, this.y, this.z, this.w); }
  copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; this.w = o.w; return this; }
  lengthSq() { return this.x ** 2 + this.y ** 2 + this.z ** 2 + this.w ** 2; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalized() {
    const l = this.length();
    if (l < EPS) return Quat.identity();
    return new Quat(this.x / l, this.y / l, this.z / l, this.w / l);
  }
  normalizeEq() {
    const l = this.length();
    if (l >= EPS) { this.x /= l; this.y /= l; this.z /= l; this.w /= l; }
    return this;
  }
  conjugate() { return new Quat(-this.x, -this.y, -this.z, this.w); }
  inverse() {
    const d = this.lengthSq();
    if (d < EPS) return Quat.identity();
    const c = this.conjugate();
    return new Quat(c.x / d, c.y / d, c.z / d, c.w / d);
  }
  multiply(o) {
    return new Quat(
      this.w * o.x + this.x * o.w + this.y * o.z - this.z * o.y,
      this.w * o.y - this.x * o.z + this.y * o.w + this.z * o.x,
      this.w * o.z + this.x * o.y - this.y * o.x + this.z * o.w,
      this.w * o.w - this.x * o.x - this.y * o.y - this.z * o.z,
    );
  }
  dot(o) { return this.x * o.x + this.y * o.y + this.z * o.z + this.w * o.w; }
  rotateVec(v) {
    const qv = new V3(this.x, this.y, this.z);
    const t = qv.cross(v).scale(2);
    return v.add(t.scale(this.w)).add(qv.cross(t));
  }
  toAxisAngle() {
    const q = this.normalized();
    const angle = 2 * Math.acos(clamp(q.w, -1, 1));
    const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
    if (s < EPS) return { axis: new V3(1, 0, 0), angle: 0 };
    return { axis: new V3(q.x / s, q.y / s, q.z / s), angle };
  }
  slerp(o, t) {
    let cos = this.dot(o);
    let target = o;
    if (cos < 0) {
      cos = -cos;
      target = new Quat(-o.x, -o.y, -o.z, -o.w);
    }
    if (cos > 0.9995) {
      return new Quat(
        lerp(this.x, target.x, t),
        lerp(this.y, target.y, t),
        lerp(this.z, target.z, t),
        lerp(this.w, target.w, t),
      ).normalized();
    }
    const theta = Math.acos(clamp(cos, -1, 1));
    const sin = Math.sin(theta);
    const a = Math.sin((1 - t) * theta) / sin;
    const b = Math.sin(t * theta) / sin;
    return new Quat(
      a * this.x + b * target.x,
      a * this.y + b * target.y,
      a * this.z + b * target.z,
      a * this.w + b * target.w,
    );
  }
  nlerp(o, t) {
    const s = this.dot(o) < 0 ? -1 : 1;
    return new Quat(
      lerp(this.x, s * o.x, t),
      lerp(this.y, s * o.y, t),
      lerp(this.z, s * o.z, t),
      lerp(this.w, s * o.w, t),
    ).normalized();
  }
  integrateAngularVelocity(omega, dt) {
    const q = new Quat(omega.x, omega.y, omega.z, 0).multiply(this);
    const out = new Quat(
      this.x + 0.5 * dt * q.x,
      this.y + 0.5 * dt * q.y,
      this.z + 0.5 * dt * q.z,
      this.w + 0.5 * dt * q.w,
    );
    return out.normalized();
  }
  toMat3() {
    const { x, y, z, w } = this.normalized();
    const xx = x * x; const yy = y * y; const zz = z * z;
    const xy = x * y; const xz = x * z; const yz = y * z;
    const wx = w * x; const wy = w * y; const wz = w * z;
    return new Mat3([
      1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
      2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
      2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
    ]);
  }
  static fromMat3(m) {
    const e = m.e;
    const trace = e[0] + e[4] + e[8];
    let x; let y; let z; let w;
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      w = s / 4;
      x = (e[7] - e[5]) / s;
      y = (e[2] - e[6]) / s;
      z = (e[3] - e[1]) / s;
    } else if (e[0] > e[4] && e[0] > e[8]) {
      const s = Math.sqrt(1 + e[0] - e[4] - e[8]) * 2;
      w = (e[7] - e[5]) / s;
      x = s / 4;
      y = (e[1] + e[3]) / s;
      z = (e[2] + e[6]) / s;
    } else if (e[4] > e[8]) {
      const s = Math.sqrt(1 + e[4] - e[0] - e[8]) * 2;
      w = (e[2] - e[6]) / s;
      x = (e[1] + e[3]) / s;
      y = s / 4;
      z = (e[5] + e[7]) / s;
    } else {
      const s = Math.sqrt(1 + e[8] - e[0] - e[4]) * 2;
      w = (e[3] - e[1]) / s;
      x = (e[2] + e[6]) / s;
      y = (e[5] + e[7]) / s;
      z = s / 4;
    }
    return new Quat(x, y, z, w).normalized();
  }
  static lookRotation(forward, up = new V3(0, 1, 0)) {
    const z = forward.normalized().neg();
    let x = up.cross(z);
    if (x.lengthSq() < EPS) x = new V3(1, 0, 0);
    x = x.normalized();
    const y = z.cross(x);
    const m = new Mat3([x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z]);
    return Quat.fromMat3(m);
  }
  angleTo(o) {
    const d = Math.abs(this.normalized().dot(o.normalized()));
    return 2 * Math.acos(clamp(d, -1, 1));
  }
  equals(o, eps = 1e-9) {
    return Math.abs(this.x - o.x) <= eps && Math.abs(this.y - o.y) <= eps
      && Math.abs(this.z - o.z) <= eps && Math.abs(this.w - o.w) <= eps;
  }
}

export class Mat2 {
  constructor(a = 1, b = 0, c = 0, d = 1) {
    this.a = a; this.b = b; this.c = c; this.d = d;
  }
  static identity() { return new Mat2(); }
  static rotation(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Mat2(c, -s, s, c);
  }
  static scale(x, y) { return new Mat2(x, 0, 0, y); }
  clone() { return new Mat2(this.a, this.b, this.c, this.d); }
  multiply(o) {
    return new Mat2(
      this.a * o.a + this.b * o.c,
      this.a * o.b + this.b * o.d,
      this.c * o.a + this.d * o.c,
      this.c * o.b + this.d * o.d,
    );
  }
  mulVec(v) { return new V2(this.a * v.x + this.b * v.y, this.c * v.x + this.d * v.y); }
  mulVecTranspose(v) { return new V2(this.a * v.x + this.c * v.y, this.b * v.x + this.d * v.y); }
  transpose() { return new Mat2(this.a, this.c, this.b, this.d); }
  determinant() { return this.a * this.d - this.b * this.c; }
  inverse() {
    const det = this.determinant();
    if (Math.abs(det) < EPS) return null;
    const s = 1 / det;
    return new Mat2(this.d * s, -this.b * s, -this.c * s, this.a * s);
  }
  trace() { return this.a + this.d; }
  add(o) { return new Mat2(this.a + o.a, this.b + o.b, this.c + o.c, this.d + o.d); }
  scale(s) { return new Mat2(this.a * s, this.b * s, this.c * s, this.d * s); }
  eigenvalues() {
    const tr = this.trace();
    const det = this.determinant();
    const disc = tr * tr / 4 - det;
    if (disc < 0) return null;
    const r = Math.sqrt(disc);
    return [tr / 2 + r, tr / 2 - r];
  }
}

export class Mat3 {
  constructor(elements = null) {
    this.e = elements ? elements.slice(0, 9) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  static identity() { return new Mat3(); }
  static diagonal(x, y, z) { return new Mat3([x, 0, 0, 0, y, 0, 0, 0, z]); }
  static rotationX(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([1, 0, 0, 0, c, -s, 0, s, c]);
  }
  static rotationY(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([c, 0, s, 0, 1, 0, -s, 0, c]);
  }
  static rotationZ(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([c, -s, 0, s, c, 0, 0, 0, 1]);
  }
  static skew(v) {
    return new Mat3([0, -v.z, v.y, v.z, 0, -v.x, -v.y, v.x, 0]);
  }
  static outer(a, b) {
    return new Mat3([
      a.x * b.x, a.x * b.y, a.x * b.z,
      a.y * b.x, a.y * b.y, a.y * b.z,
      a.z * b.x, a.z * b.y, a.z * b.z,
    ]);
  }
  clone() { return new Mat3(this.e); }
  get(r, c) { return this.e[r * 3 + c]; }
  set(r, c, v) { this.e[r * 3 + c] = v; return this; }
  column(c) { return new V3(this.e[c], this.e[3 + c], this.e[6 + c]); }
  row(r) { return new V3(this.e[r * 3], this.e[r * 3 + 1], this.e[r * 3 + 2]); }
  setColumn(c, v) {
    this.e[c] = v.x;
    this.e[3 + c] = v.y;
    this.e[6 + c] = v.z;
    return this;
  }
  multiply(o) {
    const a = this.e; const b = o.e; const out = new Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      }
    }
    return new Mat3(out);
  }
  mulVec(v) {
    const e = this.e;
    return new V3(
      e[0] * v.x + e[1] * v.y + e[2] * v.z,
      e[3] * v.x + e[4] * v.y + e[5] * v.z,
      e[6] * v.x + e[7] * v.y + e[8] * v.z,
    );
  }
  mulVecTranspose(v) {
    const e = this.e;
    return new V3(
      e[0] * v.x + e[3] * v.y + e[6] * v.z,
      e[1] * v.x + e[4] * v.y + e[7] * v.z,
      e[2] * v.x + e[5] * v.y + e[8] * v.z,
    );
  }
  transpose() {
    const e = this.e;
    return new Mat3([e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]]);
  }
  determinant() {
    const e = this.e;
    return e[0] * (e[4] * e[8] - e[5] * e[7])
      - e[1] * (e[3] * e[8] - e[5] * e[6])
      + e[2] * (e[3] * e[7] - e[4] * e[6]);
  }
  inverse() {
    const e = this.e;
    const det = this.determinant();
    if (Math.abs(det) < EPS) return null;
    const s = 1 / det;
    return new Mat3([
      (e[4] * e[8] - e[5] * e[7]) * s,
      (e[2] * e[7] - e[1] * e[8]) * s,
      (e[1] * e[5] - e[2] * e[4]) * s,
      (e[5] * e[6] - e[3] * e[8]) * s,
      (e[0] * e[8] - e[2] * e[6]) * s,
      (e[2] * e[3] - e[0] * e[5]) * s,
      (e[3] * e[7] - e[4] * e[6]) * s,
      (e[1] * e[6] - e[0] * e[7]) * s,
      (e[0] * e[4] - e[1] * e[3]) * s,
    ]);
  }
  add(o) { return new Mat3(this.e.map((v, i) => v + o.e[i])); }
  sub(o) { return new Mat3(this.e.map((v, i) => v - o.e[i])); }
  scale(s) { return new Mat3(this.e.map((v) => v * s)); }
  trace() { return this.e[0] + this.e[4] + this.e[8]; }
  symmetrize() {
    const t = this.transpose();
    return this.add(t).scale(0.5);
  }
  isSymmetric(eps = 1e-9) {
    const e = this.e;
    return Math.abs(e[1] - e[3]) <= eps && Math.abs(e[2] - e[6]) <= eps && Math.abs(e[5] - e[7]) <= eps;
  }
  quadraticForm(v) { return v.dot(this.mulVec(v)); }
  rotateInertia(localInverseInertia, rotation) {
    return rotation.multiply(localInverseInertia).multiply(rotation.transpose());
  }
}

export class Transform2 {
  constructor(position = new V2(), angle = 0) {
    this.position = position;
    this.angle = angle;
  }
  clone() { return new Transform2(this.position.clone(), this.angle); }
  apply(p) { return p.rotate(this.angle).add(this.position); }
  applyInverse(p) { return p.sub(this.position).rotate(-this.angle); }
  applyDirection(d) { return d.rotate(this.angle); }
  inverseDirection(d) { return d.rotate(-this.angle); }
  compose(o) {
    return new Transform2(this.apply(o.position), this.angle + o.angle);
  }
  inverse() {
    const invAngle = -this.angle;
    return new Transform2(this.position.neg().rotate(invAngle), invAngle);
  }
  interpolate(o, t) {
    return new Transform2(
      this.position.lerp(o.position, t),
      this.angle + angleDiff(o.angle, this.angle) * t,
    );
  }
}

export class Transform3 {
  constructor(position = new V3(), orientation = Quat.identity()) {
    this.position = position;
    this.orientation = orientation;
  }
  clone() { return new Transform3(this.position.clone(), this.orientation.clone()); }
  apply(p) { return this.orientation.rotateVec(p).add(this.position); }
  applyInverse(p) { return this.orientation.inverse().rotateVec(p.sub(this.position)); }
  applyDirection(d) { return this.orientation.rotateVec(d); }
  inverseDirection(d) { return this.orientation.inverse().rotateVec(d); }
  compose(o) {
    return new Transform3(
      this.apply(o.position),
      this.orientation.multiply(o.orientation).normalized(),
    );
  }
  inverse() {
    const q = this.orientation.inverse();
    return new Transform3(q.rotateVec(this.position.neg()), q);
  }
}
