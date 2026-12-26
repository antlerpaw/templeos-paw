import { clamp, lerp, wrapAngle } from "./rng.mjs";
export function vec(x = 0, y = 0) { return { x, y }; }
export function cloneVec(v) { return { x: v.x, y: v.y }; }
export function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
export function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
export function scale(a, s) { return { x: a.x * s, y: a.y * s }; }
export function neg(a) { return { x: -a.x, y: -a.y }; }
export function dot(a, b) { return a.x * b.x + a.y * b.y; }
export function cross(a, b) { return a.x * b.y - a.y * b.x; }
export function lengthSq(a) { return a.x * a.x + a.y * a.y; }
export function length(a) { return Math.hypot(a.x, a.y); }
export function distSq(a, b) { const dx = a.x - b.x; const dy = a.y - b.y; return dx * dx + dy * dy; }
export function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
export function normalize(a, fallback = { x: 1, y: 0 }) {
  const l = length(a);
  if (l < 1e-9) return cloneVec(fallback);
  return { x: a.x / l, y: a.y / l };
}
export function perp(a) { return { x: -a.y, y: a.x }; }
export function perpRight(a) { return { x: a.y, y: -a.x }; }
export function fromAngle(angle, mag = 1) { return { x: Math.cos(angle) * mag, y: Math.sin(angle) * mag }; }
export function angleOf(a) { return Math.atan2(a.y, a.x); }
export function rotate(a, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}
export function lerpVec(a, b, t) { return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }; }
export function clampLength(a, maxLen) {
  const l = length(a);
  if (l <= maxLen || l < 1e-9) return cloneVec(a);
  return scale(a, maxLen / l);
}
export function project(a, onto) {
  const d = dot(onto, onto);
  if (d < 1e-12) return vec();
  return scale(onto, dot(a, onto) / d);
}
export function reject(a, onto) { return sub(a, project(a, onto)); }
export function reflect(a, normal) {
  const n = normalize(normal);
  return sub(a, scale(n, 2 * dot(a, n)));
}
export function angleBetween(a, b) {
  return wrapAngle(angleOf(b) - angleOf(a));
}
export function signedAngleTo(fromAngle, toAngle) { return wrapAngle(toAngle - fromAngle); }
export function pointSegmentDistance(p, a, b) {
  const ab = sub(b, a);
  const len2 = lengthSq(ab);
  if (len2 < 1e-12) return { distance: dist(p, a), t: 0, point: cloneVec(a) };
  const t = clamp(dot(sub(p, a), ab) / len2, 0, 1);
  const point = add(a, scale(ab, t));
  return { distance: dist(p, point), t, point };
}
export function pointSegmentDistanceSq(p, a, b) {
  const r = pointSegmentDistance(p, a, b);
  return r.distance * r.distance;
}
export function circleOverlap(a, ra, b, rb) {
  const d = dist(a, b);
  const sum = ra + rb;
  if (d >= sum) return null;
  const normal = d < 1e-9 ? { x: 1, y: 0 } : scale(sub(b, a), 1 / d);
  return { distance: d, penetration: sum - d, normal };
}
export function boundsOf(points) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!points.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, center: vec() };
  return {
    minX, minY, maxX, maxY,
    width: maxX - minX, height: maxY - minY,
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
  };
}
export function expandBounds(b, margin) {
  return {
    minX: b.minX - margin, minY: b.minY - margin,
    maxX: b.maxX + margin, maxY: b.maxY + margin,
    width: b.width + margin * 2, height: b.height + margin * 2,
    center: cloneVec(b.center),
  };
}
export function pointInBounds(p, b) {
  return p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
}
export function centroid(points) {
  if (!points.length) return vec();
  let x = 0; let y = 0;
  for (const p of points) { x += p.x; y += p.y; }
  return { x: x / points.length, y: y / points.length };
}
export function polylineLength(points, closed = false) {
  let total = 0;
  const n = points.length;
  const limit = closed ? n : n - 1;
  for (let i = 0; i < limit; i++) total += dist(points[i], points[(i + 1) % n]);
  return total;
}
export function resamplePolyline(points, spacing, closed = false) {
  if (points.length < 2 || spacing <= 0) return points.map(cloneVec);
  const out = [cloneVec(points[0])];
  let prev = points[0];
  let carry = 0;
  const n = points.length;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = points[i % n];
    const b = points[(i + 1) % n];
    let segLen = dist(a, b);
    let travelled = spacing - carry;
    while (travelled <= segLen && segLen > 1e-9) {
      const t = travelled / segLen;
      out.push(lerpVec(a, b, t));
      travelled += spacing;
    }
    carry = (carry + segLen) % spacing;
    prev = b;
  }
  if (!closed && dist(out[out.length - 1], prev) > 1e-6) out.push(cloneVec(prev));
  return out;
}
export function smoothPolyline(points, passes = 1, amount = 0.25, closed = true) {
  let cur = points.map(cloneVec);
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((p, i) => {
      const n = cur.length;
      const prev = closed ? cur[(i - 1 + n) % n] : cur[Math.max(0, i - 1)];
      const nxt = closed ? cur[(i + 1) % n] : cur[Math.min(n - 1, i + 1)];
      const avg = { x: (prev.x + nxt.x) / 2, y: (prev.y + nxt.y) / 2 };
      return lerpVec(p, avg, amount);
    });
    cur = next;
  }
  return cur;
}
export function transformPoint(p, origin, angle, scaleFactor = 1) {
  const r = rotate(scale(p, scaleFactor), angle);
  return add(origin, r);
}
export function inverseTransformPoint(p, origin, angle, scaleFactor = 1) {
  const d = sub(p, origin);
  return scale(rotate(d, -angle), 1 / (scaleFactor || 1));
}
export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  static from(p) { return new Vec2(p.x, p.y); }
  static fromAngle(a, m = 1) { const v = fromAngle(a, m); return new Vec2(v.x, v.y); }
  clone() { return new Vec2(this.x, this.y); }
  add(o) { return new Vec2(this.x + o.x, this.y + o.y); }
  sub(o) { return new Vec2(this.x - o.x, this.y - o.y); }
  scale(s) { return new Vec2(this.x * s, this.y * s); }
  dot(o) { return dot(this, o); }
  cross(o) { return cross(this, o); }
  length() { return length(this); }
  normalize() { const v = normalize(this); return new Vec2(v.x, v.y); }
  rotate(a) { const v = rotate(this, a); return new Vec2(v.x, v.y); }
  angle() { return angleOf(this); }
  dist(o) { return dist(this, o); }
  lerp(o, t) { const v = lerpVec(this, o, t); return new Vec2(v.x, v.y); }
  toJSON() { return { x: this.x, y: this.y }; }
}
