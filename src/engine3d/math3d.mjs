export const EPS = 1e-9;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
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
export function inverseLerp(a, b, v) {
  if (Math.abs(b - a) < EPS) return 0;
  return (v - a) / (b - a);
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp01(inverseLerp(edge0, edge1, x));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, x) {
  const t = clamp01(inverseLerp(edge0, edge1, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function fract(v) {
  return v - Math.floor(v);
}
export function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}
export function degToRad(d) {
  return d * DEG;
}
export function radToDeg(r) {
  return r * RAD;
}
export function approxEqual(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}
export function sign(v) {
  if (v > 0) return 1;
  if (v < 0) return -1;
  return 0;
}
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
export function pingPong(t, length) {
  const cycle = length * 2;
  const m = ((t % cycle) + cycle) % cycle;
  return m <= length ? m : cycle - m;
}
export function remap(v, inLo, inHi, outLo, outHi) {
  return lerp(outLo, outHi, inverseLerp(inLo, inHi, v));
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static fromArray(a, o = 0) {
    return new Vec2(a[o], a[o + 1]);
  }
  clone() {
    return new Vec2(this.x, this.y);
  }
  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }
  copy(v) {
    this.x = v.x;
    this.y = v.y;
    return this;
  }
  add(v) {
    return new Vec2(this.x + v.x, this.y + v.y);
  }
  sub(v) {
    return new Vec2(this.x - v.x, this.y - v.y);
  }
  scale(s) {
    return new Vec2(this.x * s, this.y * s);
  }
  mul(v) {
    return new Vec2(this.x * v.x, this.y * v.y);
  }
  div(v) {
    return new Vec2(this.x / v.x, this.y / v.y);
  }
  negate() {
    return new Vec2(-this.x, -this.y);
  }
  dot(v) {
    return this.x * v.x + this.y * v.y;
  }
  cross(v) {
    return this.x * v.y - this.y * v.x;
  }
  lengthSq() {
    return this.dot(this);
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec2(0, 0);
    return this.scale(1 / l);
  }
  distanceTo(v) {
    return this.sub(v).length();
  }
  lerp(v, t) {
    return new Vec2(lerp(this.x, v.x, t), lerp(this.y, v.y, t));
  }
  perpendicular() {
    return new Vec2(-this.y, this.x);
  }
  rotate(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  angle() {
    return Math.atan2(this.y, this.x);
  }
  angleTo(v) {
    return Math.acos(clamp(this.normalize().dot(v.normalize()), -1, 1));
  }
  reflect(normal) {
    return this.sub(normal.scale(2 * this.dot(normal)));
  }
  projectOnto(v) {
    const d = v.lengthSq();
    if (d < EPS) return new Vec2(0, 0);
    return v.scale(this.dot(v) / d);
  }
  clampLength(max) {
    const l = this.length();
    if (l <= max || l < EPS) return this.clone();
    return this.scale(max / l);
  }
  equals(v, eps = 1e-6) {
    return approxEqual(this.x, v.x, eps) && approxEqual(this.y, v.y, eps);
  }
  toArray() {
    return [this.x, this.y];
  }
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  static zero() {
    return new Vec3(0, 0, 0);
  }
  static one() {
    return new Vec3(1, 1, 1);
  }
  static up() {
    return new Vec3(0, 1, 0);
  }
  static down() {
    return new Vec3(0, -1, 0);
  }
  static right() {
    return new Vec3(1, 0, 0);
  }
  static left() {
    return new Vec3(-1, 0, 0);
  }
  static forward() {
    return new Vec3(0, 0, -1);
  }
  static back() {
    return new Vec3(0, 0, 1);
  }
  static fromArray(a, o = 0) {
    return new Vec3(a[o], a[o + 1], a[o + 2]);
  }
  clone() {
    return new Vec3(this.x, this.y, this.z);
  }
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  copy(v) {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }
  add(v) {
    return new Vec3(this.x + v.x, this.y + v.y, this.z + v.z);
  }
  addScalar(s) {
    return new Vec3(this.x + s, this.y + s, this.z + s);
  }
  sub(v) {
    return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z);
  }
  scale(s) {
    return new Vec3(this.x * s, this.y * s, this.z * s);
  }
  mul(v) {
    return new Vec3(this.x * v.x, this.y * v.y, this.z * v.z);
  }
  div(v) {
    return new Vec3(this.x / v.x, this.y / v.y, this.z / v.z);
  }
  negate() {
    return new Vec3(-this.x, -this.y, -this.z);
  }
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  cross(v) {
    const x = this.y * v.z - this.z * v.y;
    const y = this.z * v.x - this.x * v.z;
    const z = this.x * v.y - this.y * v.x;
    return new Vec3(x, y, z);
  }
  lengthSq() {
    return this.dot(this);
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec3(0, 0, 0);
    return this.scale(1 / l);
  }
  distanceSqTo(v) {
    return this.sub(v).lengthSq();
  }
  distanceTo(v) {
    return Math.sqrt(this.distanceSqTo(v));
  }
  lerp(v, t) {
    return new Vec3(lerp(this.x, v.x, t), lerp(this.y, v.y, t), lerp(this.z, v.z, t));
  }
  reflect(normal) {
    return this.sub(normal.scale(2 * this.dot(normal)));
  }
  refract(normal, eta) {
    const cosi = clamp(-this.dot(normal), -1, 1);
    const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < 0) return new Vec3(0, 0, 0);
    return this.scale(eta).add(normal.scale(eta * cosi - Math.sqrt(k)));
  }
  projectOnto(v) {
    const d = v.lengthSq();
    if (d < EPS) return Vec3.zero();
    return v.scale(this.dot(v) / d);
  }
  rejectFrom(v) {
    return this.sub(this.projectOnto(v));
  }
  angleTo(v) {
    const d = this.normalize().dot(v.normalize());
    return Math.acos(clamp(d, -1, 1));
  }
  rotateAxisAngle(axis, angle) {
    const a = axis.normalize();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const term1 = this.scale(c);
    const term2 = a.cross(this).scale(s);
    const term3 = a.scale(a.dot(this) * (1 - c));
    return term1.add(term2).add(term3);
  }
  slerp(v, t) {
    const a = this.normalize();
    const b = v.normalize();
    const dot = clamp(a.dot(b), -1, 1);
    const theta = Math.acos(dot) * t;
    const rel = b.sub(a.scale(dot)).normalize();
    const result = a.scale(Math.cos(theta)).add(rel.scale(Math.sin(theta)));
    return result.scale(lerp(this.length(), v.length(), t));
  }
  min(v) {
    return new Vec3(Math.min(this.x, v.x), Math.min(this.y, v.y), Math.min(this.z, v.z));
  }
  max(v) {
    return new Vec3(Math.max(this.x, v.x), Math.max(this.y, v.y), Math.max(this.z, v.z));
  }
  clampVec(lo, hi) {
    return new Vec3(clamp(this.x, lo.x, hi.x), clamp(this.y, lo.y, hi.y), clamp(this.z, lo.z, hi.z));
  }
  clampLength(max) {
    const l = this.length();
    if (l <= max || l < EPS) return this.clone();
    return this.scale(max / l);
  }
  abs() {
    return new Vec3(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z));
  }
  floor() {
    return new Vec3(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
  }
  isFinite() {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z);
  }
  equals(v, eps = 1e-6) {
    return approxEqual(this.x, v.x, eps) && approxEqual(this.y, v.y, eps) && approxEqual(this.z, v.z, eps);
  }
  toArray() {
    return [this.x, this.y, this.z];
  }
  writeTo(a, o = 0) {
    a[o] = this.x;
    a[o + 1] = this.y;
    a[o + 2] = this.z;
    return a;
  }
}
export class Vec4 {
  constructor(x = 0, y = 0, z = 0, w = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  clone() {
    return new Vec4(this.x, this.y, this.z, this.w);
  }
  add(v) {
    return new Vec4(this.x + v.x, this.y + v.y, this.z + v.z, this.w + v.w);
  }
  sub(v) {
    return new Vec4(this.x - v.x, this.y - v.y, this.z - v.z, this.w - v.w);
  }
  scale(s) {
    return new Vec4(this.x * s, this.y * s, this.z * s, this.w * s);
  }
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z + this.w * v.w;
  }
  length() {
    return Math.sqrt(this.dot(this));
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return new Vec4(0, 0, 0, 0);
    return this.scale(1 / l);
  }
  perspectiveDivide() {
    if (Math.abs(this.w) < EPS) return new Vec3(0, 0, 0);
    return new Vec3(this.x / this.w, this.y / this.w, this.z / this.w);
  }
  lerp(v, t) {
    return new Vec4(lerp(this.x, v.x, t), lerp(this.y, v.y, t), lerp(this.z, v.z, t), lerp(this.w, v.w, t));
  }
  toArray() {
    return [this.x, this.y, this.z, this.w];
  }
}
export class Mat4 {
  constructor(elements) {
    this.e = elements ? Float64Array.from(elements) : new Float64Array(16);
    if (!elements) this.identity();
  }
  static identity() {
    return new Mat4();
  }
  identity() {
    this.e.fill(0);
    this.e[0] = 1;
    this.e[5] = 1;
    this.e[10] = 1;
    this.e[15] = 1;
    return this;
  }
  clone() {
    return new Mat4(this.e);
  }
  copy(m) {
    this.e.set(m.e);
    return this;
  }
  get(row, col) {
    return this.e[col * 4 + row];
  }
  set(row, col, v) {
    this.e[col * 4 + row] = v;
    return this;
  }
  multiply(m) {
    const a = this.e;
    const b = m.e;
    const out = new Float64Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
        out[col * 4 + row] = sum;
      }
    }
    return new Mat4(out);
  }
  transpose() {
    const out = new Mat4();
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) out.set(row, col, this.get(col, row));
    }
    return out;
  }
  determinant() {
    const e = this.e;
    const b00 = e[0] * e[5] - e[1] * e[4];
    const b01 = e[0] * e[6] - e[2] * e[4];
    const b02 = e[0] * e[7] - e[3] * e[4];
    const b03 = e[1] * e[6] - e[2] * e[5];
    const b04 = e[1] * e[7] - e[3] * e[5];
    const b05 = e[2] * e[7] - e[3] * e[6];
    const b06 = e[8] * e[13] - e[9] * e[12];
    const b07 = e[8] * e[14] - e[10] * e[12];
    const b08 = e[8] * e[15] - e[11] * e[12];
    const b09 = e[9] * e[14] - e[10] * e[13];
    const b10 = e[9] * e[15] - e[11] * e[13];
    const b11 = e[10] * e[15] - e[11] * e[14];
    return b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  }
  inverse() {
    const n = 4;
    const aug = [];
    for (let row = 0; row < n; row++) {
      aug.push([]);
      for (let col = 0; col < n; col++) aug[row].push(this.get(row, col));
      for (let col = 0; col < n; col++) aug[row].push(row === col ? 1 : 0);
    }
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let row = col + 1; row < n; row++) {
        if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) pivot = row;
      }
      if (Math.abs(aug[pivot][col]) < EPS) return Mat4.identity();
      if (pivot !== col) {
        const tmp = aug[col];
        aug[col] = aug[pivot];
        aug[pivot] = tmp;
      }
      const pivotValue = aug[col][col];
      for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivotValue;
      for (let row = 0; row < n; row++) {
        if (row === col) continue;
        const factor = aug[row][col];
        if (factor === 0) continue;
        for (let j = 0; j < 2 * n; j++) aug[row][j] -= factor * aug[col][j];
      }
    }
    const out = new Mat4();
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) out.set(row, col, aug[row][n + col]);
    }
    return out;
  }
  transformVec4(v) {
    const e = this.e;
    const x = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12] * v.w;
    const y = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13] * v.w;
    const z = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14] * v.w;
    const w = e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15] * v.w;
    return new Vec4(x, y, z, w);
  }
  transformPoint(p) {
    const v = this.transformVec4(new Vec4(p.x, p.y, p.z, 1));
    return v.perspectiveDivide();
  }
  transformDirection(d) {
    const e = this.e;
    const x = e[0] * d.x + e[4] * d.y + e[8] * d.z;
    const y = e[1] * d.x + e[5] * d.y + e[9] * d.z;
    const z = e[2] * d.x + e[6] * d.y + e[10] * d.z;
    return new Vec3(x, y, z);
  }
  transformNormal(n) {
    const invT = this.inverse().transpose();
    return invT.transformDirection(n).normalize();
  }
  getTranslation() {
    return new Vec3(this.e[12], this.e[13], this.e[14]);
  }
  getScale() {
    const sx = Math.hypot(this.e[0], this.e[1], this.e[2]);
    const sy = Math.hypot(this.e[4], this.e[5], this.e[6]);
    const sz = Math.hypot(this.e[8], this.e[9], this.e[10]);
    return new Vec3(sx, sy, sz);
  }
  static translation(x, y, z) {
    const m = new Mat4();
    m.e[12] = x;
    m.e[13] = y;
    m.e[14] = z;
    return m;
  }
  static translationVec(v) {
    return Mat4.translation(v.x, v.y, v.z);
  }
  static scaling(x, y, z) {
    const m = new Mat4();
    m.e[0] = x;
    m.e[5] = y;
    m.e[10] = z;
    return m;
  }
  static scalingVec(v) {
    return Mat4.scaling(v.x, v.y, v.z);
  }
  static rotationX(angle) {
    const m = new Mat4();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    m.e[5] = c;
    m.e[6] = s;
    m.e[9] = -s;
    m.e[10] = c;
    return m;
  }
  static rotationY(angle) {
    const m = new Mat4();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    m.e[0] = c;
    m.e[2] = -s;
    m.e[8] = s;
    m.e[10] = c;
    return m;
  }
  static rotationZ(angle) {
    const m = new Mat4();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    m.e[0] = c;
    m.e[1] = s;
    m.e[4] = -s;
    m.e[5] = c;
    return m;
  }
  static rotationAxisAngle(axis, angle) {
    const a = axis.normalize();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;
    const m = new Mat4();
    m.e[0] = t * a.x * a.x + c;
    m.e[1] = t * a.x * a.y + s * a.z;
    m.e[2] = t * a.x * a.z - s * a.y;
    m.e[4] = t * a.x * a.y - s * a.z;
    m.e[5] = t * a.y * a.y + c;
    m.e[6] = t * a.y * a.z + s * a.x;
    m.e[8] = t * a.x * a.z + s * a.y;
    m.e[9] = t * a.y * a.z - s * a.x;
    m.e[10] = t * a.z * a.z + c;
    return m;
  }
  static compose(position, quaternion, scale) {
    const rot = quaternion.toMat4();
    const scl = Mat4.scalingVec(scale);
    const trn = Mat4.translationVec(position);
    return trn.multiply(rot).multiply(scl);
  }
  static perspective(fovY, aspect, near, far) {
    const m = new Mat4();
    m.e.fill(0);
    const f = 1 / Math.tan(fovY / 2);
    m.e[0] = f / aspect;
    m.e[5] = f;
    m.e[10] = (far + near) / (near - far);
    m.e[11] = -1;
    m.e[14] = (2 * far * near) / (near - far);
    return m;
  }
  static orthographic(left, right, bottom, top, near, far) {
    const m = new Mat4();
    m.e[0] = 2 / (right - left);
    m.e[5] = 2 / (top - bottom);
    m.e[10] = -2 / (far - near);
    m.e[12] = -(right + left) / (right - left);
    m.e[13] = -(top + bottom) / (top - bottom);
    m.e[14] = -(far + near) / (far - near);
    return m;
  }
  static lookAt(eye, target, up) {
    const forward = target.sub(eye).normalize();
    let right = forward.cross(up);
    if (right.lengthSq() < EPS) right = new Vec3(1, 0, 0);
    right = right.normalize();
    const trueUp = right.cross(forward);
    const m = new Mat4();
    m.e[0] = right.x;
    m.e[4] = right.y;
    m.e[8] = right.z;
    m.e[1] = trueUp.x;
    m.e[5] = trueUp.y;
    m.e[9] = trueUp.z;
    m.e[2] = -forward.x;
    m.e[6] = -forward.y;
    m.e[10] = -forward.z;
    m.e[12] = -right.dot(eye);
    m.e[13] = -trueUp.dot(eye);
    m.e[14] = forward.dot(eye);
    return m;
  }
  static frustum(left, right, bottom, top, near, far) {
    const m = new Mat4();
    m.e.fill(0);
    m.e[0] = (2 * near) / (right - left);
    m.e[5] = (2 * near) / (top - bottom);
    m.e[8] = (right + left) / (right - left);
    m.e[9] = (top + bottom) / (top - bottom);
    m.e[10] = -(far + near) / (far - near);
    m.e[11] = -1;
    m.e[14] = -(2 * far * near) / (far - near);
    return m;
  }
}
export class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  static identity() {
    return new Quat(0, 0, 0, 1);
  }
  static fromAxisAngle(axis, angle) {
    const a = axis.normalize();
    const half = angle / 2;
    const s = Math.sin(half);
    return new Quat(a.x * s, a.y * s, a.z * s, Math.cos(half));
  }
  static fromEuler(pitch, yaw, roll) {
    const qx = Quat.fromAxisAngle(new Vec3(1, 0, 0), pitch);
    const qy = Quat.fromAxisAngle(new Vec3(0, 1, 0), yaw);
    const qz = Quat.fromAxisAngle(new Vec3(0, 0, 1), roll);
    return qy.multiply(qx).multiply(qz);
  }
  static fromMat4(m) {
    const e = m.e;
    const trace = e[0] + e[5] + e[10];
    let q;
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      q = new Quat((e[6] - e[9]) / s, (e[8] - e[2]) / s, (e[1] - e[4]) / s, s / 4);
    } else if (e[0] > e[5] && e[0] > e[10]) {
      const s = Math.sqrt(1 + e[0] - e[5] - e[10]) * 2;
      q = new Quat(s / 4, (e[4] + e[1]) / s, (e[8] + e[2]) / s, (e[6] - e[9]) / s);
    } else if (e[5] > e[10]) {
      const s = Math.sqrt(1 + e[5] - e[0] - e[10]) * 2;
      q = new Quat((e[4] + e[1]) / s, s / 4, (e[9] + e[6]) / s, (e[8] - e[2]) / s);
    } else {
      const s = Math.sqrt(1 + e[10] - e[0] - e[5]) * 2;
      q = new Quat((e[8] + e[2]) / s, (e[9] + e[6]) / s, s / 4, (e[1] - e[4]) / s);
    }
    return q.normalize();
  }
  static lookRotation(forward, up = new Vec3(0, 1, 0)) {
    const f = forward.normalize();
    let r = f.cross(up);
    if (r.lengthSq() < EPS) r = new Vec3(1, 0, 0);
    r = r.normalize();
    const u = r.cross(f);
    const m = new Mat4();
    m.e[0] = r.x;
    m.e[1] = r.y;
    m.e[2] = r.z;
    m.e[4] = u.x;
    m.e[5] = u.y;
    m.e[6] = u.z;
    m.e[8] = -f.x;
    m.e[9] = -f.y;
    m.e[10] = -f.z;
    return Quat.fromMat4(m);
  }
  clone() {
    return new Quat(this.x, this.y, this.z, this.w);
  }
  multiply(q) {
    const x = this.w * q.x + this.x * q.w + this.y * q.z - this.z * q.y;
    const y = this.w * q.y - this.x * q.z + this.y * q.w + this.z * q.x;
    const z = this.w * q.z + this.x * q.y - this.y * q.x + this.z * q.w;
    const w = this.w * q.w - this.x * q.x - this.y * q.y - this.z * q.z;
    return new Quat(x, y, z, w);
  }
  conjugate() {
    return new Quat(-this.x, -this.y, -this.z, this.w);
  }
  lengthSq() {
    return this.x ** 2 + this.y ** 2 + this.z ** 2 + this.w ** 2;
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return Quat.identity();
    return new Quat(this.x / l, this.y / l, this.z / l, this.w / l);
  }
  inverse() {
    const ls = this.lengthSq();
    if (ls < EPS) return Quat.identity();
    const c = this.conjugate();
    return new Quat(c.x / ls, c.y / ls, c.z / ls, c.w / ls);
  }
  dot(q) {
    return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w;
  }
  rotateVec3(v) {
    const qv = new Vec3(this.x, this.y, this.z);
    const t = qv.cross(v).scale(2);
    return v.add(t.scale(this.w)).add(qv.cross(t));
  }
  slerp(q, t) {
    let other = q.clone();
    let dot = this.dot(other);
    if (dot < 0) {
      other = new Quat(-other.x, -other.y, -other.z, -other.w);
      dot = -dot;
    }
    if (dot > 0.9995) {
      const r = new Quat(
        lerp(this.x, other.x, t),
        lerp(this.y, other.y, t),
        lerp(this.z, other.z, t),
        lerp(this.w, other.w, t),
      );
      return r.normalize();
    }
    const theta0 = Math.acos(clamp(dot, -1, 1));
    const sin0 = Math.sin(theta0);
    const theta = theta0 * t;
    const s0 = Math.cos(theta) - (dot * Math.sin(theta)) / sin0;
    const s1 = Math.sin(theta) / sin0;
    return new Quat(
      this.x * s0 + other.x * s1,
      this.y * s0 + other.y * s1,
      this.z * s0 + other.z * s1,
      this.w * s0 + other.w * s1,
    );
  }
  nlerp(q, t) {
    const signFlip = this.dot(q) < 0 ? -1 : 1;
    const r = new Quat(
      lerp(this.x, q.x * signFlip, t),
      lerp(this.y, q.y * signFlip, t),
      lerp(this.z, q.z * signFlip, t),
      lerp(this.w, q.w * signFlip, t),
    );
    return r.normalize();
  }
  toAxisAngle() {
    const q = this.normalize();
    const angle = 2 * Math.acos(clamp(q.w, -1, 1));
    const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
    if (s < EPS) return { axis: new Vec3(1, 0, 0), angle: 0 };
    return { axis: new Vec3(q.x / s, q.y / s, q.z / s), angle };
  }
  toEuler() {
    const q = this.normalize();
    const sinp = 2 * (q.w * q.x - q.y * q.z);
    const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * Math.PI / 2 : Math.asin(sinp);
    const yaw = Math.atan2(2 * (q.w * q.y + q.z * q.x), 1 - 2 * (q.x * q.x + q.y * q.y));
    const roll = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.z * q.z + q.x * q.x));
    return { pitch, yaw, roll };
  }
  toMat4() {
    const q = this.normalize();
    const xx = q.x * q.x;
    const yy = q.y * q.y;
    const zz = q.z * q.z;
    const xy = q.x * q.y;
    const xz = q.x * q.z;
    const yz = q.y * q.z;
    const wx = q.w * q.x;
    const wy = q.w * q.y;
    const wz = q.w * q.z;
    const m = new Mat4();
    m.e[0] = 1 - 2 * (yy + zz);
    m.e[1] = 2 * (xy + wz);
    m.e[2] = 2 * (xz - wy);
    m.e[4] = 2 * (xy - wz);
    m.e[5] = 1 - 2 * (xx + zz);
    m.e[6] = 2 * (yz + wx);
    m.e[8] = 2 * (xz + wy);
    m.e[9] = 2 * (yz - wx);
    m.e[10] = 1 - 2 * (xx + yy);
    return m;
  }
  angleTo(q) {
    return 2 * Math.acos(clamp(Math.abs(this.normalize().dot(q.normalize())), -1, 1));
  }
  equals(q, eps = 1e-6) {
    const same = approxEqual(this.x, q.x, eps) && approxEqual(this.y, q.y, eps);
    const rest = approxEqual(this.z, q.z, eps) && approxEqual(this.w, q.w, eps);
    const flipped = approxEqual(this.x, -q.x, eps) && approxEqual(this.w, -q.w, eps);
    return (same && rest) || flipped;
  }
}
export class Plane {
  constructor(normal = new Vec3(0, 1, 0), constant = 0) {
    this.normal = normal.normalize();
    this.constant = constant;
  }
  static fromNormalPoint(normal, point) {
    const n = normal.normalize();
    return new Plane(n, -n.dot(point));
  }
  static fromPoints(a, b, c) {
    const n = b.sub(a).cross(c.sub(a)).normalize();
    return Plane.fromNormalPoint(n, a);
  }
  distanceToPoint(p) {
    return this.normal.dot(p) + this.constant;
  }
  projectPoint(p) {
    return p.sub(this.normal.scale(this.distanceToPoint(p)));
  }
  reflectPoint(p) {
    return p.sub(this.normal.scale(2 * this.distanceToPoint(p)));
  }
  intersectsSphere(center, radius) {
    return Math.abs(this.distanceToPoint(center)) <= radius;
  }
  isSphereInFront(center, radius) {
    return this.distanceToPoint(center) >= -radius;
  }
  intersectsAABB(box) {
    const center = box.center();
    const extents = box.extents();
    const r = extents.x * Math.abs(this.normal.x) + extents.y * Math.abs(this.normal.y) + extents.z * Math.abs(this.normal.z);
    return Math.abs(this.distanceToPoint(center)) <= r;
  }
  isAABBInFront(box) {
    const center = box.center();
    const extents = box.extents();
    const r = extents.x * Math.abs(this.normal.x) + extents.y * Math.abs(this.normal.y) + extents.z * Math.abs(this.normal.z);
    return this.distanceToPoint(center) >= -r;
  }
  rayIntersectionT(ray) {
    const denom = this.normal.dot(ray.direction);
    if (Math.abs(denom) < EPS) return null;
    const t = -(this.normal.dot(ray.origin) + this.constant) / denom;
    return t >= 0 ? t : null;
  }
  normalize() {
    const l = this.normal.length();
    if (l < EPS) return this;
    this.normal = this.normal.scale(1 / l);
    this.constant /= l;
    return this;
  }
  clone() {
    return new Plane(this.normal.clone(), this.constant);
  }
}
export class AABB {
  constructor(min = new Vec3(Infinity, Infinity, Infinity), max = new Vec3(-Infinity, -Infinity, -Infinity)) {
    this.min = min.clone();
    this.max = max.clone();
  }
  static fromPoints(points) {
    const box = new AABB();
    for (const p of points) box.expandByPoint(p);
    return box;
  }
  static fromCenterSize(center, size) {
    const half = size.scale(0.5);
    return new AABB(center.sub(half), center.add(half));
  }
  isEmpty() {
    return this.max.x < this.min.x || this.max.y < this.min.y || this.max.z < this.min.z;
  }
  expandByPoint(p) {
    this.min = this.min.min(p);
    this.max = this.max.max(p);
    return this;
  }
  expandByBox(box) {
    this.expandByPoint(box.min);
    this.expandByPoint(box.max);
    return this;
  }
  expandByScalar(s) {
    this.min = this.min.addScalar(-s);
    this.max = this.max.addScalar(s);
    return this;
  }
  center() {
    return this.min.add(this.max).scale(0.5);
  }
  size() {
    return this.max.sub(this.min);
  }
  extents() {
    return this.size().scale(0.5);
  }
  surfaceArea() {
    const s = this.size();
    return 2 * (s.x * s.y + s.y * s.z + s.z * s.x);
  }
  volume() {
    const s = this.size();
    return Math.max(0, s.x) * Math.max(0, s.y) * Math.max(0, s.z);
  }
  containsPoint(p) {
    return p.x >= this.min.x && p.x <= this.max.x && p.y >= this.min.y && p.y <= this.max.y && p.z >= this.min.z && p.z <= this.max.z;
  }
  intersectsBox(box) {
    return this.min.x <= box.max.x && this.max.x >= box.min.x && this.min.y <= box.max.y && this.max.y >= box.min.y && this.min.z <= box.max.z && this.max.z >= box.min.z;
  }
  intersectsSphere(center, radius) {
    const closest = center.clampVec(this.min, this.max);
    return closest.distanceSqTo(center) <= radius * radius;
  }
  closestPoint(p) {
    return p.clampVec(this.min, this.max);
  }
  distanceToPoint(p) {
    return this.closestPoint(p).distanceTo(p);
  }
  corners() {
    const { min, max } = this;
    return [
      new Vec3(min.x, min.y, min.z), new Vec3(max.x, min.y, min.z),
      new Vec3(min.x, max.y, min.z), new Vec3(max.x, max.y, min.z),
      new Vec3(min.x, min.y, max.z), new Vec3(max.x, min.y, max.z),
      new Vec3(min.x, max.y, max.z), new Vec3(max.x, max.y, max.z),
    ];
  }
  transformed(matrix) {
    return AABB.fromPoints(this.corners().map((c) => matrix.transformPoint(c)));
  }
  boundingSphere() {
    return { center: this.center(), radius: this.extents().length() };
  }
  clone() {
    return new AABB(this.min, this.max);
  }
}
export class Ray {
  constructor(origin = Vec3.zero(), direction = Vec3.forward()) {
    this.origin = origin.clone();
    this.direction = direction.normalize();
  }
  at(t) {
    return this.origin.add(this.direction.scale(t));
  }
  intersectSphere(center, radius) {
    const oc = this.origin.sub(center);
    const b = oc.dot(this.direction);
    const c = oc.lengthSq() - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    let t = -b - sq;
    if (t < 0) t = -b + sq;
    if (t < 0) return null;
    return { t, point: this.at(t), normal: this.at(t).sub(center).normalize() };
  }
  intersectAABB(box) {
    let tMin = 0;
    let tMax = Infinity;
    const axes = ['x', 'y', 'z'];
    for (const axis of axes) {
      const o = this.origin[axis];
      const d = this.direction[axis];
      if (Math.abs(d) < EPS) {
        if (o < box.min[axis] || o > box.max[axis]) return null;
      } else {
        let t1 = (box.min[axis] - o) / d;
        let t2 = (box.max[axis] - o) / d;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
      }
    }
    return { t: tMin, point: this.at(tMin) };
  }
  closestPointToPoint(p) {
    const t = Math.max(0, p.sub(this.origin).dot(this.direction));
    return this.at(t);
  }
  distanceToPoint(p) {
    return this.closestPointToPoint(p).distanceTo(p);
  }
  transformed(matrix) {
    const origin = matrix.transformPoint(this.origin);
    const direction = matrix.transformDirection(this.direction).normalize();
    return new Ray(origin, direction);
  }
}
export function triangleNormal(a, b, c) {
  return b.sub(a).cross(c.sub(a)).normalize();
}
export function triangleArea(a, b, c) {
  return b.sub(a).cross(c.sub(a)).length() * 0.5;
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
  if (Math.abs(denom) < EPS) return { u: 0, v: 0, w: 1 };
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  return { u: 1 - v - w, v, w };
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
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return b.add(c.sub(b).scale(w));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return a.add(ab.scale(v)).add(ac.scale(w));
}
export function seededRandom(seed) {
  let state = seed >>> 0 || 1;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export function hashNoise3(x, y, z) {
  let h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
export function valueNoise2(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fract(x);
  const yf = fract(y);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hashNoise3(xi, yi, 0);
  const b = hashNoise3(xi + 1, yi, 0);
  const c = hashNoise3(xi, yi + 1, 0);
  const d = hashNoise3(xi + 1, yi + 1, 0);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
export function fbm2(x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}
