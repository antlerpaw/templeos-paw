// vec3.mjs - allocation-conscious 3D vector helpers (vectors are [x,y,z] arrays)
export const EPS = 1e-12;
export function v3(x = 0, y = 0, z = 0) { return [x, y, z]; }
export function clone(a) { return [a[0], a[1], a[2]]; }
export function copy(out, a) { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return out; }
export function set(out, x, y, z) { out[0] = x; out[1] = y; out[2] = z; return out; }
export function zero(out) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
export function add(out, a, b) { out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; out[2] = a[2] + b[2]; return out; }
export function sub(out, a, b) { out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2]; return out; }
export function scale(out, a, s) { out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s; return out; }
export function addScaled(out, a, b, s) {
  out[0] = a[0] + b[0] * s; out[1] = a[1] + b[1] * s; out[2] = a[2] + b[2] * s; return out;
}
export function negate(out, a) { out[0] = -a[0]; out[1] = -a[1]; out[2] = -a[2]; return out; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(out, a, b) {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  out[0] = x; out[1] = y; out[2] = z; return out;
}
export function lengthSq(a) { return dot(a, a); }
export function length(a) { return Math.sqrt(lengthSq(a)); }
export function distanceSq(a, b) {
  const dx = a[0] - b[0]; const dy = a[1] - b[1]; const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}
export function distance(a, b) { return Math.sqrt(distanceSq(a, b)); }
export function normalize(out, a, fallback = null) {
  const len = length(a);
  if (len < EPS) {
    if (fallback) return copy(out, fallback);
    out[0] = 1; out[1] = 0; out[2] = 0; return out;
  }
  return scale(out, a, 1 / len);
}
export function normalized(a, fallback = null) { return normalize([0, 0, 0], a, fallback); }
export function lerp(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}
export function midpoint(out, a, b) { return lerp(out, a, b, 0.5); }
export function minVec(out, a, b) {
  out[0] = Math.min(a[0], b[0]); out[1] = Math.min(a[1], b[1]); out[2] = Math.min(a[2], b[2]); return out;
}
export function maxVec(out, a, b) {
  out[0] = Math.max(a[0], b[0]); out[1] = Math.max(a[1], b[1]); out[2] = Math.max(a[2], b[2]); return out;
}
export function clampLength(out, a, maxLen) {
  const len = length(a);
  if (len <= maxLen || len < EPS) return copy(out, a);
  return scale(out, a, maxLen / len);
}
export function projectOnto(out, a, axis) {
  const d = dot(axis, axis);
  if (d < EPS) return zero(out);
  return scale(out, axis, dot(a, axis) / d);
}
export function rejectFrom(out, a, axis) {
  const tmp = [0, 0, 0]; projectOnto(tmp, a, axis); return sub(out, a, tmp);
}
export function reflect(out, a, normal) {
  const d = 2 * dot(a, normal);
  out[0] = a[0] - d * normal[0]; out[1] = a[1] - d * normal[1]; out[2] = a[2] - d * normal[2];
  return out;
}
export function angleBetween(a, b) {
  const la = length(a); const lb = length(b);
  if (la < EPS || lb < EPS) return 0;
  const c = Math.max(-1, Math.min(1, dot(a, b) / (la * lb)));
  return Math.acos(c);
}
export function signedAngle(a, b, axis) {
  const cr = cross([0, 0, 0], a, b);
  return Math.atan2(dot(cr, axis), dot(a, b));
}
export function triple(a, b, c) { return dot(a, cross([0, 0, 0], b, c)); }
export function isFiniteVec(a) {
  return Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
}
export function equals(a, b, eps = 1e-9) { return distanceSq(a, b) <= eps * eps; }
export function centroid(points) {
  const out = [0, 0, 0];
  if (!points.length) return out;
  for (const p of points) add(out, out, p);
  return scale(out, out, 1 / points.length);
}
export function weightedCentroid(points, weights) {
  const out = [0, 0, 0]; let total = 0;
  for (let i = 0; i < points.length; i++) {
    const w = weights[i] ?? 0; total += w; addScaled(out, out, points[i], w);
  }
  if (Math.abs(total) < EPS) return centroid(points);
  return scale(out, out, 1 / total);
}
export function triangleNormal(out, a, b, c) {
  const ab = sub([0, 0, 0], b, a); const ac = sub([0, 0, 0], c, a);
  cross(out, ab, ac); return normalize(out, out);
}
export function triangleArea(a, b, c) {
  const ab = sub([0, 0, 0], b, a); const ac = sub([0, 0, 0], c, a);
  return 0.5 * length(cross([0, 0, 0], ab, ac));
}
export function barycentric(p, a, b, c) {
  const v0 = sub([0, 0, 0], b, a); const v1 = sub([0, 0, 0], c, a); const v2 = sub([0, 0, 0], p, a);
  const d00 = dot(v0, v0); const d01 = dot(v0, v1); const d11 = dot(v1, v1);
  const d20 = dot(v2, v0); const d21 = dot(v2, v1);
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < EPS) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  return [1 - v - w, v, w];
}
export function closestPointOnSegment(out, p, a, b) {
  const ab = sub([0, 0, 0], b, a);
  const denom = dot(ab, ab);
  let t = denom < EPS ? 0 : dot(sub([0, 0, 0], p, a), ab) / denom;
  t = Math.max(0, Math.min(1, t));
  return addScaled(out, a, ab, t);
}
export function segmentParameter(p, a, b) {
  const ab = sub([0, 0, 0], b, a); const denom = dot(ab, ab);
  if (denom < EPS) return 0;
  return Math.max(0, Math.min(1, dot(sub([0, 0, 0], p, a), ab) / denom));
}
export function distancePointSegment(p, a, b) {
  return distance(p, closestPointOnSegment([0, 0, 0], p, a, b));
}
export function rotateAroundAxis(out, a, axis, angle) {
  const n = normalized(axis); const cos = Math.cos(angle); const sin = Math.sin(angle);
  const cr = cross([0, 0, 0], n, a); const d = dot(n, a);
  out[0] = a[0] * cos + cr[0] * sin + n[0] * d * (1 - cos);
  out[1] = a[1] * cos + cr[1] * sin + n[1] * d * (1 - cos);
  out[2] = a[2] * cos + cr[2] * sin + n[2] * d * (1 - cos);
  return out;
}
export function anyPerpendicular(out, a) {
  const ref = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  cross(out, a, ref); return normalize(out, out);
}
export function orthonormalBasis(axis) {
  const n = normalized(axis);
  const t = anyPerpendicular([0, 0, 0], n);
  const b = cross([0, 0, 0], n, t);
  return { n, t, b };
}
export function slerpDirection(out, a, b, t) {
  const na = normalized(a); const nb = normalized(b);
  const ang = angleBetween(na, nb);
  if (ang < EPS) return copy(out, na);
  const s = Math.sin(ang);
  const wa = Math.sin((1 - t) * ang) / s; const wb = Math.sin(t * ang) / s;
  out[0] = na[0] * wa + nb[0] * wb;
  out[1] = na[1] * wa + nb[1] * wb;
  out[2] = na[2] * wa + nb[2] * wb;
  return normalize(out, out);
}
export function smoothDampVec(out, current, target, velocity, smoothTime, dt) {
  const omega = 2 / Math.max(1e-6, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  for (let i = 0; i < 3; i++) {
    const change = current[i] - target[i];
    const temp = (velocity[i] + omega * change) * dt;
    velocity[i] = (velocity[i] - omega * temp) * exp;
    out[i] = target[i] + (change + temp) * exp;
  }
  return out;
}
export function springForce(out, a, b, rest, stiffness, damping, va = null, vb = null) {
  const delta = sub([0, 0, 0], b, a);
  const len = length(delta);
  if (len < EPS) return zero(out);
  const dir = scale([0, 0, 0], delta, 1 / len);
  let magnitude = stiffness * (len - rest);
  if (va && vb) magnitude += damping * dot(sub([0, 0, 0], vb, va), dir);
  return scale(out, dir, magnitude);
}
export function formatVec(a, digits = 4) {
  return `(${a[0].toFixed(digits)}, ${a[1].toFixed(digits)}, ${a[2].toFixed(digits)})`;
}
export function quantize(a, scaleFactor = 1e6) {
  return [Math.round(a[0] * scaleFactor), Math.round(a[1] * scaleFactor), Math.round(a[2] * scaleFactor)];
}
