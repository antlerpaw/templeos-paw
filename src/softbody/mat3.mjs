// mat3.mjs - 3x3 matrices as row-major length-9 arrays, for FEM / rigid bodies
import { cross, dot } from './vec3.mjs';
export function identity() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; }
export function zeroMat() { return [0, 0, 0, 0, 0, 0, 0, 0, 0]; }
export function fromColumns(a, b, c) {
  return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
}
export function fromRows(a, b, c) {
  return [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]];
}
export function column(m, i) { return [m[i], m[3 + i], m[6 + i]]; }
export function row(m, i) { return [m[3 * i], m[3 * i + 1], m[3 * i + 2]]; }
export function transpose(m) {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}
export function determinant(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7])
    - m[1] * (m[3] * m[8] - m[5] * m[6])
    + m[2] * (m[3] * m[7] - m[4] * m[6]);
}
export function trace(m) { return m[0] + m[4] + m[8]; }
export function inverse(m) {
  const det = determinant(m);
  if (Math.abs(det) < 1e-14) return null;
  const invDet = 1 / det;
  return [
    (m[4] * m[8] - m[5] * m[7]) * invDet,
    (m[2] * m[7] - m[1] * m[8]) * invDet,
    (m[1] * m[5] - m[2] * m[4]) * invDet,
    (m[5] * m[6] - m[3] * m[8]) * invDet,
    (m[0] * m[8] - m[2] * m[6]) * invDet,
    (m[2] * m[3] - m[0] * m[5]) * invDet,
    (m[3] * m[7] - m[4] * m[6]) * invDet,
    (m[1] * m[6] - m[0] * m[7]) * invDet,
    (m[0] * m[4] - m[1] * m[3]) * invDet,
  ];
}
export function multiply(a, b) {
  const out = zeroMat();
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[3 * r + c] = a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c];
    }
  }
  return out;
}
export function multiplyVec(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
export function addMat(a, b) { return a.map((x, i) => x + b[i]); }
export function subMat(a, b) { return a.map((x, i) => x - b[i]); }
export function scaleMat(a, s) { return a.map((x) => x * s); }
export function frobeniusNorm(m) {
  return Math.sqrt(m.reduce((sum, x) => sum + x * x, 0));
}
export function frobeniusInner(a, b) {
  return a.reduce((sum, x, i) => sum + x * b[i], 0);
}
export function symmetricPart(m) {
  const t = transpose(m);
  return m.map((x, i) => 0.5 * (x + t[i]));
}
export function skewPart(m) {
  const t = transpose(m);
  return m.map((x, i) => 0.5 * (x - t[i]));
}
export function skewMatrix(v) {
  return [0, -v[2], v[1], v[2], 0, -v[0], -v[1], v[0], 0];
}
export function outer(a, b) {
  return [
    a[0] * b[0], a[0] * b[1], a[0] * b[2],
    a[1] * b[0], a[1] * b[1], a[1] * b[2],
    a[2] * b[0], a[2] * b[1], a[2] * b[2],
  ];
}
export function diagonal(x, y, z) { return [x, 0, 0, 0, y, 0, 0, 0, z]; }
export function rotationX(angle) {
  const c = Math.cos(angle); const s = Math.sin(angle);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
export function rotationY(angle) {
  const c = Math.cos(angle); const s = Math.sin(angle);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}
export function rotationZ(angle) {
  const c = Math.cos(angle); const s = Math.sin(angle);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
export function rotationAxisAngle(axis, angle) {
  const len = Math.sqrt(dot(axis, axis)) || 1;
  const x = axis[0] / len; const y = axis[1] / len; const z = axis[2] / len;
  const c = Math.cos(angle); const s = Math.sin(angle); const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}
export function quaternionToMat(q) {
  const [x, y, z, w] = q;
  const xx = x * x; const yy = y * y; const zz = z * z;
  const xy = x * y; const xz = x * z; const yz = y * z;
  const wx = w * x; const wy = w * y; const wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
  ];
}
export function polarDecompositionApprox(m, iterations = 8) {
  // Newton iteration for orthogonal factor; assumes det(m) > 0.
  let r = m.slice();
  for (let i = 0; i < iterations; i++) {
    const inv = inverse(r);
    if (!inv) break;
    const invT = transpose(inv);
    r = r.map((x, j) => 0.5 * (x + invT[j]));
  }
  const stretch = multiply(transpose(r), m);
  return { rotation: r, stretch };
}
export function principalStretchesApprox(m) {
  const { stretch } = polarDecompositionApprox(m);
  return [stretch[0], stretch[4], stretch[8]];
}
export function cofactor(m) {
  const det = determinant(m);
  const inv = inverse(m);
  if (!inv) return zeroMat();
  return transpose(inv).map((x) => x * det);
}
export function solveLinear(m, b) {
  const inv = inverse(m);
  if (!inv) return null;
  return multiplyVec(inv, b);
}
export function isFiniteMat(m) { return m.every(Number.isFinite); }
export function inertiaBox(mass, size) {
  const [x, y, z] = size;
  return diagonal(
    mass * (y * y + z * z) / 12,
    mass * (x * x + z * z) / 12,
    mass * (x * x + y * y) / 12,
  );
}
export function inertiaSphere(mass, radius) {
  const i = 0.4 * mass * radius * radius;
  return diagonal(i, i, i);
}
export function inertiaCylinder(mass, radius, height) {
  const axial = 0.5 * mass * radius * radius;
  const transverse = mass * (3 * radius * radius + height * height) / 12;
  return diagonal(transverse, axial, transverse);
}
export function transformInertia(rotation, inertiaBody) {
  return multiply(multiply(rotation, inertiaBody), transpose(rotation));
}
export function angularMomentum(inertiaWorld, angularVelocity) {
  return multiplyVec(inertiaWorld, angularVelocity);
}
export function crossMatrixTimes(a, b) {
  return cross([0, 0, 0], a, b);
}
