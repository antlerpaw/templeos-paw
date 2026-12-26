// vec.mjs - small vector / matrix math for the mesh editor. No deps.
// Vectors are plain [x,y,z] arrays; 2D vectors are [u,v].
// Matrices are column-major Float64-ish plain arrays of 16 numbers,
// matching the WebGL / glTF convention.

export const EPS = 1e-9;

export function v3(x = 0, y = 0, z = 0) { return [x, y, z]; }
export function v2(x = 0, y = 0) { return [x, y]; }
export function clone3(a) { return [a[0], a[1], a[2]]; }
export function clone2(a) { return [a[0], a[1]]; }
export function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function neg(a) { return [-a[0], -a[1], -a[2]]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function lengthSq(a) { return dot(a, a); }
export function length(a) { return Math.sqrt(lengthSq(a)); }
export function distanceSq(a, b) { return lengthSq(sub(a, b)); }
export function distance(a, b) { return Math.sqrt(distanceSq(a, b)); }
export function normalize(a) {
  const l = length(a);
  if (l < EPS) return [0, 0, 0];
  return scale(a, 1 / l);
}
export function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function midpoint(a, b) { return lerp(a, b, 0.5); }
export function centroidOf(points) {
  if (!points.length) return [0, 0, 0];
  const s = [0, 0, 0];
  for (const p of points) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
  return scale(s, 1 / points.length);
}
export function equals(a, b, eps = 1e-9) { return distanceSq(a, b) <= eps * eps; }
export function minVec(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
}
export function maxVec(a, b) {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
}
export function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
export function clamp01(x) { return clamp(x, 0, 1); }
export function angleBetween(a, b) {
  const la = length(a), lb = length(b);
  if (la < EPS || lb < EPS) return 0;
  return Math.acos(clamp(dot(a, b) / (la * lb), -1, 1));
}
export function signedAngleBetween(a, b, axis) {
  const ang = angleBetween(a, b);
  return dot(cross(a, b), axis) < 0 ? -ang : ang;
}
// Reflect vector a across the plane with unit normal n.
export function reflect(a, n) { return sub(a, scale(n, 2 * dot(a, n))); }
// Project a onto plane with unit normal n (result lies in the plane).
export function projectOnPlane(a, n) { return sub(a, scale(n, dot(a, n))); }
// Component of a along unit direction d.
export function projectOn(a, d) { return scale(d, dot(a, d)); }
export function rejectFrom(a, d) { return sub(a, projectOn(a, d)); }
// Rotate point p around unit axis through origin by angle (Rodrigues).
export function rotateAroundAxis(p, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const term1 = scale(p, c);
  const term2 = scale(cross(axis, p), s);
  const term3 = scale(axis, dot(axis, p) * (1 - c));
  return add(add(term1, term2), term3);
}
// Spherical linear interpolation between unit vectors.
export function slerp(a, b, t) {
  const ang = angleBetween(a, b);
  if (ang < EPS) return clone3(a);
  const s = Math.sin(ang);
  return add(scale(a, Math.sin((1 - t) * ang) / s), scale(b, Math.sin(t * ang) / s));
}
// Any orthonormal basis (tangent, bitangent) around unit normal n.
export function tangentBasis(n) {
  const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t = normalize(cross(helper, n));
  const b = cross(n, t);
  return { tangent: t, bitangent: b };
}
// Barycentric coordinates of p w.r.t. triangle a,b,c (in 3D, projected).
export function barycentric(p, a, b, c) {
  const v0 = sub(b, a), v1 = sub(c, a), v2 = sub(p, a);
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1);
  const d20 = dot(v2, v0), d21 = dot(v2, v1);
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < EPS) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  return [1 - v - w, v, w];
}
export function triangleNormal(a, b, c) {
  return normalize(cross(sub(b, a), sub(c, a)));
}
export function triangleArea(a, b, c) {
  return 0.5 * length(cross(sub(b, a), sub(c, a)));
}
// Signed volume of tetrahedron (origin, a, b, c).
export function tetraVolume(a, b, c) { return dot(a, cross(b, c)) / 6; }
export function closestPointOnSegment(p, a, b) {
  const ab = sub(b, a);
  const denom = lengthSq(ab);
  const t = denom < EPS ? 0 : clamp01(dot(sub(p, a), ab) / denom);
  return { point: lerp(a, b, t), t };
}
export function closestPointOnTriangle(p, a, b, c) {
  // Ericson's region tests (Real-Time Collision Detection).
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return clone3(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return clone3(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    return add(a, scale(ab, d1 / (d1 - d3)));
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return clone3(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    return add(a, scale(ac, d2 / (d2 - d6)));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return add(b, scale(sub(c, b), w));
  }
  const denom = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * denom), scale(ac, vc * denom)));
}
// Distance from p to plane (unit normal n, plane point q); signed.
export function signedDistanceToPlane(p, n, q) { return dot(sub(p, q), n); }
// Intersect segment a-b with plane; returns t in [0,1] or null.
export function segmentPlaneT(a, b, n, q) {
  const da = signedDistanceToPlane(a, n, q);
  const db = signedDistanceToPlane(b, n, q);
  const denom = da - db;
  if (Math.abs(denom) < EPS) return null;
  const t = da / denom;
  return t >= 0 && t <= 1 ? t : null;
}
// Ray (origin, dir) vs triangle; Moller-Trumbore. Returns hit or null.
export function rayTriangle(origin, dir, a, b, c) {
  const e1 = sub(b, a), e2 = sub(c, a);
  const pv = cross(dir, e2);
  const det = dot(e1, pv);
  if (Math.abs(det) < EPS) return null;
  const inv = 1 / det;
  const tv = sub(origin, a);
  const u = dot(tv, pv) * inv;
  if (u < -EPS || u > 1 + EPS) return null;
  const qv = cross(tv, e1);
  const v = dot(dir, qv) * inv;
  if (v < -EPS || u + v > 1 + EPS) return null;
  const t = dot(e2, qv) * inv;
  if (t < EPS) return null;
  return { t, u, v, point: add(origin, scale(dir, t)) };
}

// ---- 2D helpers ----
export function add2(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
export function sub2(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
export function scale2(a, s) { return [a[0] * s, a[1] * s]; }
export function dot2(a, b) { return a[0] * b[0] + a[1] * b[1]; }
export function cross2(a, b) { return a[0] * b[1] - a[1] * b[0]; }
export function length2(a) { return Math.hypot(a[0], a[1]); }
export function normalize2(a) {
  const l = length2(a);
  return l < EPS ? [0, 0] : [a[0] / l, a[1] / l];
}
export function polygonArea2(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}
export function polygonCentroid2(pts) {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < EPS) return centroidOf(pts.map((p) => [p[0], p[1], 0])).slice(0, 2);
  return [cx / (3 * a), cy / (3 * a)];
}
export function pointInPolygon2(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

// ---- Mat4 (column-major) ----
export function matIdentity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function matMultiply(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = s;
    }
  }
  return out;
}
export function matTranslation(t) {
  const m = matIdentity();
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
  return m;
}
export function matScaling(s) {
  const m = matIdentity();
  m[0] = s[0]; m[5] = s[1]; m[10] = s[2];
  return m;
}
export function matRotationX(a) {
  const c = Math.cos(a), s = Math.sin(a), m = matIdentity();
  m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
  return m;
}
export function matRotationY(a) {
  const c = Math.cos(a), s = Math.sin(a), m = matIdentity();
  m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
  return m;
}
export function matRotationZ(a) {
  const c = Math.cos(a), s = Math.sin(a), m = matIdentity();
  m[0] = c; m[1] = s; m[4] = -s; m[5] = c;
  return m;
}
export function matRotationAxis(axis, angle) {
  const [x, y, z] = normalize(axis);
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}
// Euler XYZ intrinsic, angles in radians.
export function matFromEuler(rx, ry, rz) {
  return matMultiply(matRotationZ(rz), matMultiply(matRotationY(ry), matRotationX(rx)));
}
export function matCompose(translation, euler, scaling) {
  let m = matTranslation(translation);
  m = matMultiply(m, matFromEuler(euler[0], euler[1], euler[2]));
  m = matMultiply(m, matScaling(scaling));
  return m;
}
export function matTransformPoint(m, p) {
  const x = p[0], y = p[1], z = p[2];
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  const iw = Math.abs(w) < EPS ? 1 : 1 / w;
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) * iw,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw,
  ];
}
export function matTransformDirection(m, d) {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}
export function matDeterminant(m) {
  const a = m[0], b = m[4], c = m[8], d = m[12];
  const e = m[1], f = m[5], g = m[9], h = m[13];
  const i = m[2], j = m[6], k = m[10], l = m[14];
  const n = m[3], o = m[7], p = m[11], q = m[15];
  return (
    a * (f * (k * q - l * p) - g * (j * q - l * o) + h * (j * p - k * o)) -
    b * (e * (k * q - l * p) - g * (i * q - l * n) + h * (i * p - k * n)) +
    c * (e * (j * q - l * o) - f * (i * q - l * n) + h * (i * o - j * n)) -
    d * (e * (j * p - k * o) - f * (i * p - k * n) + g * (i * o - j * n))
  );
}
export function matTranspose(m) {
  const out = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = m[r * 4 + c];
  return out;
}
// Inverse via Gauss-Jordan; returns null when singular.
export function matInvert(m) {
  const a = [];
  for (let r = 0; r < 4; r++) {
    a.push([m[r], m[4 + r], m[8 + r], m[12 + r],
      r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0]);
  }
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let r = col + 1; r < 4; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < EPS) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const div = a[col][col];
    for (let j = 0; j < 8; j++) a[col][j] /= div;
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = a[r][col];
      for (let j = 0; j < 8; j++) a[r][j] -= f * a[col][j];
    }
  }
  const out = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = a[r][4 + c];
  return out;
}
// Normal matrix = inverse-transpose of upper 3x3, returned as 9 numbers
// column-major. Falls back to the plain upper 3x3 when singular.
export function matNormalMatrix(m) {
  const inv = matInvert(m);
  const src = inv || m;
  // transpose of inverse: element (r,c) = inv(c,r)
  return [
    src[0], src[4], src[8],
    src[1], src[5], src[9],
    src[2], src[6], src[10],
  ];
}
export function matTransformNormal(m, n) {
  const nm = matNormalMatrix(m);
  return normalize([
    nm[0] * n[0] + nm[3] * n[1] + nm[6] * n[2],
    nm[1] * n[0] + nm[4] * n[1] + nm[7] * n[2],
    nm[2] * n[0] + nm[5] * n[1] + nm[8] * n[2],
  ]);
}
export function hashPoint(p, precision = 6) {
  const f = 10 ** precision;
  return `${Math.round(p[0] * f)},${Math.round(p[1] * f)},${Math.round(p[2] * f)}`;
}
// Deterministic PRNG (mulberry32) so noise / tests are reproducible.
export function makeRng(seed = 1) {
  let s = seed >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
export function smootherstep(x) {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
