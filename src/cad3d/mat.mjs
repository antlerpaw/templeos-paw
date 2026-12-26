import { Vec3, Vec4, clamp, EPS } from './vec.mjs';
export class Mat3 {
  constructor(elements) {
    this.e = elements ? Float64Array.from(elements) : new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }
  static identity() {
    return new Mat3();
  }
  static fromRows(r0, r1, r2) {
    return new Mat3([r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, r2.x, r2.y, r2.z]);
  }
  static rotationX(a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Mat3([1, 0, 0, 0, c, -s, 0, s, c]);
  }
  static rotationY(a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Mat3([c, 0, s, 0, 1, 0, -s, 0, c]);
  }
  static rotationZ(a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Mat3([c, -s, 0, s, c, 0, 0, 0, 1]);
  }
  static scale(sx, sy, sz) {
    return new Mat3([sx, 0, 0, 0, sy, 0, 0, 0, sz]);
  }
  get(row, col) {
    return this.e[row * 3 + col];
  }
  set(row, col, v) {
    this.e[row * 3 + col] = v;
    return this;
  }
  clone() {
    return new Mat3(this.e);
  }
  multiply(o) {
    const a = this.e;
    const b = o.e;
    const r = new Float64Array(9);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
      }
    }
    return new Mat3(r);
  }
  transformVec3(v) {
    const e = this.e;
    return new Vec3(
      e[0] * v.x + e[1] * v.y + e[2] * v.z,
      e[3] * v.x + e[4] * v.y + e[5] * v.z,
      e[6] * v.x + e[7] * v.y + e[8] * v.z,
    );
  }
  transpose() {
    const e = this.e;
    return new Mat3([e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]]);
  }
  determinant() {
    const e = this.e;
    return (
      e[0] * (e[4] * e[8] - e[5] * e[7]) -
      e[1] * (e[3] * e[8] - e[5] * e[6]) +
      e[2] * (e[3] * e[7] - e[4] * e[6])
    );
  }
  inverse() {
    const e = this.e;
    const det = this.determinant();
    if (Math.abs(det) < EPS) throw new Error('Mat3 singular');
    const inv = 1 / det;
    return new Mat3([
      (e[4] * e[8] - e[5] * e[7]) * inv,
      (e[2] * e[7] - e[1] * e[8]) * inv,
      (e[1] * e[5] - e[2] * e[4]) * inv,
      (e[5] * e[6] - e[3] * e[8]) * inv,
      (e[0] * e[8] - e[2] * e[6]) * inv,
      (e[2] * e[3] - e[0] * e[5]) * inv,
      (e[3] * e[7] - e[4] * e[6]) * inv,
      (e[1] * e[6] - e[0] * e[7]) * inv,
      (e[0] * e[4] - e[1] * e[3]) * inv,
    ]);
  }
  toMat4() {
    const e = this.e;
    return new Mat4([e[0], e[1], e[2], 0, e[3], e[4], e[5], 0, e[6], e[7], e[8], 0, 0, 0, 0, 1]);
  }
}
export class Mat4 {
  constructor(elements) {
    this.e = elements
      ? Float64Array.from(elements)
      : new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  static identity() {
    return new Mat4();
  }
  static translation(x, y, z) {
    const m = new Mat4();
    m.e[3] = x;
    m.e[7] = y;
    m.e[11] = z;
    return m;
  }
  static translationVec(v) {
    return Mat4.translation(v.x, v.y, v.z);
  }
  static scale(sx, sy, sz) {
    const m = new Mat4();
    m.e[0] = sx;
    m.e[5] = sy;
    m.e[10] = sz;
    return m;
  }
  static uniformScale(s) {
    return Mat4.scale(s, s, s);
  }
  static rotationX(a) {
    return Mat3.rotationX(a).toMat4();
  }
  static rotationY(a) {
    return Mat3.rotationY(a).toMat4();
  }
  static rotationZ(a) {
    return Mat3.rotationZ(a).toMat4();
  }
  static rotationAxis(axis, angle) {
    const n = axis.normalize();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;
    const { x, y, z } = n;
    return new Mat4([
      t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0,
      t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0,
      t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0,
      0, 0, 0, 1,
    ]);
  }
  static compose(position, quaternion, scaleVec) {
    const r = quaternion.toMat4();
    const s = Mat4.scale(scaleVec.x, scaleVec.y, scaleVec.z);
    const t = Mat4.translationVec(position);
    return t.multiply(r).multiply(s);
  }
  static lookAt(eye, target, up) {
    const fwd = target.sub(eye).normalize();
    const right = fwd.cross(up).normalize();
    const trueUp = right.cross(fwd);
    const rot = new Mat4([
      right.x, right.y, right.z, 0,
      trueUp.x, trueUp.y, trueUp.z, 0,
      -fwd.x, -fwd.y, -fwd.z, 0,
      0, 0, 0, 1,
    ]);
    return rot.multiply(Mat4.translation(-eye.x, -eye.y, -eye.z));
  }
  static orthographic(left, right, bottom, top, near, far) {
    const m = new Mat4();
    m.e[0] = 2 / (right - left);
    m.e[3] = -(right + left) / (right - left);
    m.e[5] = 2 / (top - bottom);
    m.e[7] = -(top + bottom) / (top - bottom);
    m.e[10] = -2 / (far - near);
    m.e[11] = -(far + near) / (far - near);
    return m;
  }
  static perspective(fovY, aspect, near, far) {
    const f = 1 / Math.tan(fovY / 2);
    const m = new Mat4(new Float64Array(16));
    m.e[0] = f / aspect;
    m.e[5] = f;
    m.e[10] = (far + near) / (near - far);
    m.e[11] = (2 * far * near) / (near - far);
    m.e[14] = -1;
    return m;
  }
  get(row, col) {
    return this.e[row * 4 + col];
  }
  clone() {
    return new Mat4(this.e);
  }
  multiply(o) {
    const a = this.e;
    const b = o.e;
    const r = new Float64Array(16);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += a[i * 4 + k] * b[k * 4 + j];
        r[i * 4 + j] = sum;
      }
    }
    return new Mat4(r);
  }
  transformPoint(p) {
    const e = this.e;
    const x = e[0] * p.x + e[1] * p.y + e[2] * p.z + e[3];
    const y = e[4] * p.x + e[5] * p.y + e[6] * p.z + e[7];
    const z = e[8] * p.x + e[9] * p.y + e[10] * p.z + e[11];
    const w = e[12] * p.x + e[13] * p.y + e[14] * p.z + e[15];
    if (Math.abs(w) > EPS && Math.abs(w - 1) > EPS) return new Vec3(x / w, y / w, z / w);
    return new Vec3(x, y, z);
  }
  transformDirection(d) {
    const e = this.e;
    return new Vec3(
      e[0] * d.x + e[1] * d.y + e[2] * d.z,
      e[4] * d.x + e[5] * d.y + e[6] * d.z,
      e[8] * d.x + e[9] * d.y + e[10] * d.z,
    );
  }
  transformVec4(v) {
    const e = this.e;
    return new Vec4(
      e[0] * v.x + e[1] * v.y + e[2] * v.z + e[3] * v.w,
      e[4] * v.x + e[5] * v.y + e[6] * v.z + e[7] * v.w,
      e[8] * v.x + e[9] * v.y + e[10] * v.z + e[11] * v.w,
      e[12] * v.x + e[13] * v.y + e[14] * v.z + e[15] * v.w,
    );
  }
  transpose() {
    const r = new Float64Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) r[j * 4 + i] = this.e[i * 4 + j];
    return new Mat4(r);
  }
  determinant() {
    const e = this.e;
    const sub = (a, b, c, d, f, g, h, i, j) => a * (f * j - g * i) - b * (d * j - g * h) + c * (d * i - f * h);
    return (
      e[0] * sub(e[5], e[6], e[7], e[9], e[10], e[11], e[13], e[14], e[15]) -
      e[1] * sub(e[4], e[6], e[7], e[8], e[10], e[11], e[12], e[14], e[15]) +
      e[2] * sub(e[4], e[5], e[7], e[8], e[9], e[11], e[12], e[13], e[15]) -
      e[3] * sub(e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14])
    );
  }
  inverse() {
    const n = 4;
    const aug = [];
    for (let i = 0; i < n; i++) {
      aug.push([]);
      for (let j = 0; j < n; j++) aug[i].push(this.e[i * 4 + j]);
      for (let j = 0; j < n; j++) aug[i].push(i === j ? 1 : 0);
    }
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
      }
      if (Math.abs(aug[pivot][col]) < EPS) throw new Error('Mat4 singular');
      if (pivot !== col) [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
      const div = aug[col][col];
      for (let j = 0; j < 2 * n; j++) aug[col][j] /= div;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = aug[r][col];
        for (let j = 0; j < 2 * n; j++) aug[r][j] -= factor * aug[col][j];
      }
    }
    const r = new Float64Array(16);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) r[i * 4 + j] = aug[i][n + j];
    return new Mat4(r);
  }
  normalMatrix() {
    const inv = this.inverse();
    const e = inv.e;
    return new Mat3([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]);
  }
  translationPart() {
    return new Vec3(this.e[3], this.e[7], this.e[11]);
  }
  isRigid(eps = 1e-6) {
    const cols = [0, 1, 2].map((c) => new Vec3(this.e[c], this.e[4 + c], this.e[8 + c]));
    for (const c of cols) if (Math.abs(c.length() - 1) > eps) return false;
    if (Math.abs(cols[0].dot(cols[1])) > eps) return false;
    if (Math.abs(cols[0].dot(cols[2])) > eps) return false;
    if (Math.abs(cols[1].dot(cols[2])) > eps) return false;
    return true;
  }
}
export class Quaternion {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  static identity() {
    return new Quaternion(0, 0, 0, 1);
  }
  static fromAxisAngle(axis, angle) {
    const n = axis.normalize();
    const s = Math.sin(angle / 2);
    return new Quaternion(n.x * s, n.y * s, n.z * s, Math.cos(angle / 2));
  }
  static fromEulerXYZ(x, y, z) {
    const qx = Quaternion.fromAxisAngle(Vec3.unitX(), x);
    const qy = Quaternion.fromAxisAngle(Vec3.unitY(), y);
    const qz = Quaternion.fromAxisAngle(Vec3.unitZ(), z);
    return qz.multiply(qy).multiply(qx);
  }
  static fromMat3(m) {
    const e = m.e;
    const trace = e[0] + e[4] + e[8];
    let x;
    let y;
    let z;
    let w;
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
    return new Quaternion(x, y, z, w).normalize();
  }
  clone() {
    return new Quaternion(this.x, this.y, this.z, this.w);
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w;
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    const l = this.length();
    if (l < EPS) return Quaternion.identity();
    return new Quaternion(this.x / l, this.y / l, this.z / l, this.w / l);
  }
  conjugate() {
    return new Quaternion(-this.x, -this.y, -this.z, this.w);
  }
  inverse() {
    const d = this.lengthSq();
    if (d < EPS) return Quaternion.identity();
    const c = this.conjugate();
    return new Quaternion(c.x / d, c.y / d, c.z / d, c.w / d);
  }
  multiply(o) {
    return new Quaternion(
      this.w * o.x + this.x * o.w + this.y * o.z - this.z * o.y,
      this.w * o.y - this.x * o.z + this.y * o.w + this.z * o.x,
      this.w * o.z + this.x * o.y - this.y * o.x + this.z * o.w,
      this.w * o.w - this.x * o.x - this.y * o.y - this.z * o.z,
    );
  }
  dot(o) {
    return this.x * o.x + this.y * o.y + this.z * o.z + this.w * o.w;
  }
  rotateVec3(v) {
    const qv = new Vec3(this.x, this.y, this.z);
    const uv = qv.cross(v);
    const uuv = qv.cross(uv);
    return v.add(uv.scale(2 * this.w)).add(uuv.scale(2));
  }
  toMat3() {
    const { x, y, z, w } = this.normalize();
    return new Mat3([
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
    ]);
  }
  toMat4() {
    return this.toMat3().toMat4();
  }
  slerp(o, t) {
    let cosTheta = clamp(this.dot(o), -1, 1);
    let target = o;
    if (cosTheta < 0) {
      target = new Quaternion(-o.x, -o.y, -o.z, -o.w);
      cosTheta = -cosTheta;
    }
    if (cosTheta > 0.9995) {
      return new Quaternion(
        this.x + t * (target.x - this.x),
        this.y + t * (target.y - this.y),
        this.z + t * (target.z - this.z),
        this.w + t * (target.w - this.w),
      ).normalize();
    }
    const theta = Math.acos(cosTheta);
    const sinTheta = Math.sin(theta);
    const a = Math.sin((1 - t) * theta) / sinTheta;
    const b = Math.sin(t * theta) / sinTheta;
    return new Quaternion(
      a * this.x + b * target.x,
      a * this.y + b * target.y,
      a * this.z + b * target.z,
      a * this.w + b * target.w,
    );
  }
  angleTo(o) {
    return 2 * Math.acos(clamp(Math.abs(this.normalize().dot(o.normalize())), -1, 1));
  }
  toAxisAngle() {
    const q = this.normalize();
    const angle = 2 * Math.acos(clamp(q.w, -1, 1));
    const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
    if (s < EPS) return { axis: Vec3.unitX(), angle: 0 };
    return { axis: new Vec3(q.x / s, q.y / s, q.z / s), angle };
  }
}
