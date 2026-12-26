import { Vec3, EPS, clamp, lerp, wrapAngle } from './vec.mjs';
export class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  static identity() { return new Quat(0, 0, 0, 1); }
  static fromAxisAngle(axis, angle) {
    const a = axis.normalized();
    const half = angle * 0.5;
    const s = Math.sin(half);
    return new Quat(a.x * s, a.y * s, a.z * s, Math.cos(half));
  }
  static fromEuler(pitch, yaw, roll) {
    const qy = Quat.fromAxisAngle(Vec3.up(), yaw);
    const qx = Quat.fromAxisAngle(Vec3.right(), pitch);
    const qz = Quat.fromAxisAngle(Vec3.forward(), roll);
    return qy.multiply(qx).multiply(qz).normalized();
  }
  static fromYaw(yaw) { return Quat.fromAxisAngle(Vec3.up(), yaw); }
  static fromPitch(pitch) { return Quat.fromAxisAngle(Vec3.right(), pitch); }
  static fromRoll(roll) { return Quat.fromAxisAngle(Vec3.forward(), roll); }
  static lookRotation(forward, upHint = Vec3.up()) {
    const f = forward.normalized();
    if (f.lengthSq() < EPS) return Quat.identity();
    let r = upHint.cross(f);
    if (r.lengthSq() < EPS) r = Vec3.right().cross(f);
    r = r.normalized();
    const u = f.cross(r).normalized();
    return Quat.fromBasis(r, u, f);
  }
  static fromBasis(right, up, forward) {
    const m00 = right.x; const m01 = up.x; const m02 = forward.x;
    const m10 = right.y; const m11 = up.y; const m12 = forward.y;
    const m20 = right.z; const m21 = up.z; const m22 = forward.z;
    const trace = m00 + m11 + m22;
    let x; let y; let z; let w;
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      w = 0.25 * s;
      x = (m21 - m12) / s;
      y = (m02 - m20) / s;
      z = (m10 - m01) / s;
    } else if (m00 > m11 && m00 > m22) {
      const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
      w = (m21 - m12) / s;
      x = 0.25 * s;
      y = (m01 + m10) / s;
      z = (m02 + m20) / s;
    } else if (m11 > m22) {
      const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
      w = (m02 - m20) / s;
      x = (m01 + m10) / s;
      y = 0.25 * s;
      z = (m12 + m21) / s;
    } else {
      const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
      w = (m10 - m01) / s;
      x = (m02 + m20) / s;
      y = (m12 + m21) / s;
      z = 0.25 * s;
    }
    return new Quat(x, y, z, w).normalized();
  }
  clone() { return new Quat(this.x, this.y, this.z, this.w); }
  copy(q) {
    this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w;
    return this;
  }
  lengthSq() { return this.x ** 2 + this.y ** 2 + this.z ** 2 + this.w ** 2; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalized() {
    const len = this.length();
    if (len < EPS) return Quat.identity();
    const inv = 1 / len;
    return new Quat(this.x * inv, this.y * inv, this.z * inv, this.w * inv);
  }
  normalizeInPlace() {
    const q = this.normalized();
    return this.copy(q);
  }
  conjugate() { return new Quat(-this.x, -this.y, -this.z, this.w); }
  inverse() {
    const ls = this.lengthSq();
    if (ls < EPS) return Quat.identity();
    const c = this.conjugate();
    return new Quat(c.x / ls, c.y / ls, c.z / ls, c.w / ls);
  }
  negate() { return new Quat(-this.x, -this.y, -this.z, -this.w); }
  dot(q) { return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w; }
  multiply(q) {
    return new Quat(
      this.w * q.x + this.x * q.w + this.y * q.z - this.z * q.y,
      this.w * q.y - this.x * q.z + this.y * q.w + this.z * q.x,
      this.w * q.z + this.x * q.y - this.y * q.x + this.z * q.w,
      this.w * q.w - this.x * q.x - this.y * q.y - this.z * q.z,
    );
  }
  rotateVec(v) {
    const qv = new Vec3(this.x, this.y, this.z);
    const uv = qv.cross(v);
    const uuv = qv.cross(uv);
    return v.add(uv.scale(2 * this.w)).add(uuv.scale(2));
  }
  inverseRotateVec(v) { return this.inverse().rotateVec(v); }
  right() { return this.rotateVec(Vec3.right()); }
  up() { return this.rotateVec(Vec3.up()); }
  forward() { return this.rotateVec(Vec3.forward()); }
  left() { return this.rotateVec(Vec3.left()); }
  down() { return this.rotateVec(Vec3.down()); }
  back() { return this.rotateVec(Vec3.back()); }
  toEuler() {
    const f = this.forward();
    const r = this.right();
    const yaw = Math.atan2(f.x, f.z);
    const pitch = Math.asin(clamp(-f.y, -1, 1)) * -1;
    const roll = Math.atan2(r.y, this.up().y);
    return { pitch: wrapAngle(pitch), yaw: wrapAngle(yaw), roll: wrapAngle(roll) };
  }
  yaw() { const f = this.forward(); return Math.atan2(f.x, f.z); }
  pitch() { const f = this.forward(); return Math.asin(clamp(f.y, -1, 1)); }
  roll() {
    const r = this.right();
    const u = this.up();
    return Math.atan2(r.y, u.y);
  }
  angleTo(q) {
    const d = clamp(Math.abs(this.normalized().dot(q.normalized())), -1, 1);
    return 2 * Math.acos(d);
  }
  slerpTo(q, t) {
    let other = q.normalized();
    const self = this.normalized();
    let dot = self.dot(other);
    if (dot < 0) {
      other = other.negate();
      dot = -dot;
    }
    if (dot > 0.9995) {
      return new Quat(
        lerp(self.x, other.x, t), lerp(self.y, other.y, t),
        lerp(self.z, other.z, t), lerp(self.w, other.w, t),
      ).normalized();
    }
    const theta = Math.acos(clamp(dot, -1, 1));
    const sinTheta = Math.sin(theta);
    const wa = Math.sin((1 - t) * theta) / sinTheta;
    const wb = Math.sin(t * theta) / sinTheta;
    return new Quat(
      self.x * wa + other.x * wb,
      self.y * wa + other.y * wb,
      self.z * wa + other.z * wb,
      self.w * wa + other.w * wb,
    ).normalized();
  }
  integrateAngularVelocity(omega, dt) {
    const spin = new Quat(omega.x, omega.y, omega.z, 0);
    const dq = spin.multiply(this);
    const result = new Quat(
      this.x + 0.5 * dt * dq.x,
      this.y + 0.5 * dt * dq.y,
      this.z + 0.5 * dt * dq.z,
      this.w + 0.5 * dt * dq.w,
    );
    return result.normalized();
  }
  toMat3() { return Mat3.fromQuat(this); }
  isFinite() {
    return [this.x, this.y, this.z, this.w].every(Number.isFinite);
  }
  toArray() { return [this.x, this.y, this.z, this.w]; }
  static fromArray(a) { return new Quat(a[0] || 0, a[1] || 0, a[2] || 0, a[3] ?? 1); }
}
export class Mat3 {
  constructor(elements) {
    this.e = elements ? elements.slice(0, 9) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  static identity() { return new Mat3(); }
  static fromRows(r0, r1, r2) {
    return new Mat3([r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, r2.x, r2.y, r2.z]);
  }
  static fromColumns(c0, c1, c2) {
    return new Mat3([c0.x, c1.x, c2.x, c0.y, c1.y, c2.y, c0.z, c1.z, c2.z]);
  }
  static fromQuat(q) {
    const { x, y, z, w } = q.normalized();
    const xx = x * x; const yy = y * y; const zz = z * z;
    const xy = x * y; const xz = x * z; const yz = y * z;
    const wx = w * x; const wy = w * y; const wz = w * z;
    return new Mat3([
      1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
      2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
      2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
    ]);
  }
  static diagonal(x, y, z) { return new Mat3([x, 0, 0, 0, y, 0, 0, 0, z]); }
  static rotationY(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([c, 0, s, 0, 1, 0, -s, 0, c]);
  }
  static rotationX(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([1, 0, 0, 0, c, -s, 0, s, c]);
  }
  static rotationZ(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    return new Mat3([c, -s, 0, s, c, 0, 0, 0, 1]);
  }
  clone() { return new Mat3(this.e.slice()); }
  get(row, col) { return this.e[row * 3 + col]; }
  set(row, col, value) { this.e[row * 3 + col] = value; return this; }
  row(i) { return new Vec3(this.e[i * 3], this.e[i * 3 + 1], this.e[i * 3 + 2]); }
  column(i) { return new Vec3(this.e[i], this.e[3 + i], this.e[6 + i]); }
  multiplyVec(v) {
    return new Vec3(
      this.e[0] * v.x + this.e[1] * v.y + this.e[2] * v.z,
      this.e[3] * v.x + this.e[4] * v.y + this.e[5] * v.z,
      this.e[6] * v.x + this.e[7] * v.y + this.e[8] * v.z,
    );
  }
  multiply(m) {
    const a = this.e; const b = m.e; const out = new Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      }
    }
    return new Mat3(out);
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
    if (Math.abs(det) < EPS) return Mat3.identity();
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
  trace() { return this.e[0] + this.e[4] + this.e[8]; }
  add(m) { return new Mat3(this.e.map((v, i) => v + m.e[i])); }
  scale(s) { return new Mat3(this.e.map((v) => v * s)); }
  toQuat() {
    return Quat.fromBasis(this.column(0), this.column(1), this.column(2));
  }
}
export function inertiaTensorBox(mass, width, height, length) {
  const ix = mass / 12 * (height * height + length * length);
  const iy = mass / 12 * (width * width + length * length);
  const iz = mass / 12 * (width * width + height * height);
  return new Vec3(ix, iy, iz);
}
export function worldInverseInertia(quat, localInertia) {
  const rot = Mat3.fromQuat(quat);
  const invLocal = Mat3.diagonal(
    1 / Math.max(EPS, localInertia.x),
    1 / Math.max(EPS, localInertia.y),
    1 / Math.max(EPS, localInertia.z),
  );
  return rot.multiply(invLocal).multiply(rot.transpose());
}
export function transformPoint(position, quat, localPoint) {
  return position.add(quat.rotateVec(localPoint));
}
export function inverseTransformPoint(position, quat, worldPoint) {
  return quat.inverseRotateVec(worldPoint.sub(position));
}
export function transformDirection(quat, localDir) {
  return quat.rotateVec(localDir);
}
export function inverseTransformDirection(quat, worldDir) {
  return quat.inverseRotateVec(worldDir);
}
