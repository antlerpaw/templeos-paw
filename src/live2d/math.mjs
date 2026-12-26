export const TAU = Math.PI * 2;
export const EPSILON = 1e-9;
export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
export function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (min > max) return clamp(value, max, min);
  return Math.min(max, Math.max(min, value));
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (Math.abs(b - a) < EPSILON) return 0;
  return (value - a) / (b - a);
}
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}
export function remapClamped(value, inMin, inMax, outMin, outMax) {
  return clamp(remap(value, inMin, inMax, outMin, outMax), Math.min(outMin, outMax), Math.max(outMin, outMax));
}
export function smoothstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function degToRad(degrees) {
  return (degrees * Math.PI) / 180;
}
export function radToDeg(radians) {
  return (radians * 180) / Math.PI;
}
export function wrapAngle(radians) {
  let angle = radians % TAU;
  if (angle > Math.PI) angle -= TAU;
  if (angle < -Math.PI) angle += TAU;
  return angle;
}
export function wrapDegrees(degrees) {
  let angle = degrees % 360;
  if (angle > 180) angle -= 360;
  if (angle < -180) angle += 360;
  return angle;
}
export function angleLerp(a, b, t) {
  return a + wrapAngle(b - a) * t;
}
export function angleDifference(a, b) {
  return wrapAngle(b - a);
}
export function damp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
export function moveTowards(current, target, maxDelta) {
  const delta = target - current;
  if (Math.abs(delta) <= maxDelta) return target;
  return current + Math.sign(delta) * maxDelta;
}
export function approx(a, b, epsilon = 1e-6) {
  return Math.abs(a - b) <= epsilon;
}
export function pingPong(value, length) {
  if (length <= 0) return 0;
  const cycle = ((value % (length * 2)) + length * 2) % (length * 2);
  return cycle <= length ? cycle : length * 2 - cycle;
}
export function repeat(value, length) {
  if (length <= 0) return 0;
  return ((value % length) + length) % length;
}
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  static from(value, fallback = new Vec2()) {
    if (value instanceof Vec2) return value.clone();
    if (Array.isArray(value)) return new Vec2(Number(value[0]) || 0, Number(value[1]) || 0);
    if (value && typeof value === "object") return new Vec2(Number(value.x) || 0, Number(value.y) || 0);
    return fallback.clone();
  }
  clone() {
    return new Vec2(this.x, this.y);
  }
  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }
  copy(other) {
    this.x = other.x;
    this.y = other.y;
    return this;
  }
  add(other) {
    return new Vec2(this.x + other.x, this.y + other.y);
  }
  sub(other) {
    return new Vec2(this.x - other.x, this.y - other.y);
  }
  scale(scalar) {
    return new Vec2(this.x * scalar, this.y * scalar);
  }
  multiply(other) {
    return new Vec2(this.x * other.x, this.y * other.y);
  }
  divide(other) {
    return new Vec2(this.x / other.x, this.y / other.y);
  }
  negate() {
    return new Vec2(-this.x, -this.y);
  }
  dot(other) {
    return this.x * other.x + this.y * other.y;
  }
  cross(other) {
    return this.x * other.y - this.y * other.x;
  }
  lengthSquared() {
    return this.x * this.x + this.y * this.y;
  }
  length() {
    return Math.sqrt(this.lengthSquared());
  }
  distanceTo(other) {
    return this.sub(other).length();
  }
  distanceSquaredTo(other) {
    return this.sub(other).lengthSquared();
  }
  normalize() {
    const len = this.length();
    if (len < EPSILON) return new Vec2(0, 0);
    return this.scale(1 / len);
  }
  perpendicular() {
    return new Vec2(-this.y, this.x);
  }
  rotate(radians, pivot = null) {
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const px = pivot ? pivot.x : 0;
    const py = pivot ? pivot.y : 0;
    const dx = this.x - px;
    const dy = this.y - py;
    return new Vec2(px + dx * cos - dy * sin, py + dx * sin + dy * cos);
  }
  lerpTo(other, t) {
    return new Vec2(lerp(this.x, other.x, t), lerp(this.y, other.y, t));
  }
  angle() {
    return Math.atan2(this.y, this.x);
  }
  angleTo(other) {
    return Math.atan2(this.cross(other), this.dot(other));
  }
  equals(other, epsilon = 1e-6) {
    return approx(this.x, other.x, epsilon) && approx(this.y, other.y, epsilon);
  }
  toArray() {
    return [this.x, this.y];
  }
  toJSON() {
    return { x: this.x, y: this.y };
  }
}
export function vec2(x = 0, y = 0) {
  return new Vec2(x, y);
}
export class Affine {
  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
  }
  static identity() {
    return new Affine();
  }
  static translation(x, y) {
    return new Affine(1, 0, 0, 1, x, y);
  }
  static scaling(sx, sy = sx) {
    return new Affine(sx, 0, 0, sy, 0, 0);
  }
  static rotation(radians, pivot = null) {
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const base = new Affine(cos, sin, -sin, cos, 0, 0);
    if (!pivot) return base;
    return Affine.translation(pivot.x, pivot.y).multiply(base).multiply(Affine.translation(-pivot.x, -pivot.y));
  }
  static fromTRS(position, radians, scale) {
    const p = Vec2.from(position);
    const s = typeof scale === "number" ? new Vec2(scale, scale) : Vec2.from(scale, new Vec2(1, 1));
    return Affine.translation(p.x, p.y).multiply(Affine.rotation(radians)).multiply(Affine.scaling(s.x, s.y));
  }
  clone() {
    return new Affine(this.a, this.b, this.c, this.d, this.e, this.f);
  }
  multiply(other) {
    return new Affine(
      this.a * other.a + this.c * other.b,
      this.b * other.a + this.d * other.b,
      this.a * other.c + this.c * other.d,
      this.b * other.c + this.d * other.d,
      this.a * other.e + this.c * other.f + this.e,
      this.b * other.e + this.d * other.f + this.f,
    );
  }
  apply(point) {
    const p = Vec2.from(point);
    return new Vec2(this.a * p.x + this.c * p.y + this.e, this.b * p.x + this.d * p.y + this.f);
  }
  applyVector(vector) {
    const v = Vec2.from(vector);
    return new Vec2(this.a * v.x + this.c * v.y, this.b * v.x + this.d * v.y);
  }
  determinant() {
    return this.a * this.d - this.b * this.c;
  }
  invert() {
    const det = this.determinant();
    if (Math.abs(det) < EPSILON) return Affine.identity();
    const inv = 1 / det;
    return new Affine(
      this.d * inv,
      -this.b * inv,
      -this.c * inv,
      this.a * inv,
      (this.c * this.f - this.d * this.e) * inv,
      (this.b * this.e - this.a * this.f) * inv,
    );
  }
  decompose() {
    const position = new Vec2(this.e, this.f);
    const scaleX = Math.hypot(this.a, this.b);
    const rotation = Math.atan2(this.b, this.a);
    const det = this.determinant();
    const scaleY = scaleX < EPSILON ? 0 : det / scaleX;
    return { position, rotation, scale: new Vec2(scaleX, scaleY) };
  }
  lerpTo(other, t) {
    return new Affine(
      lerp(this.a, other.a, t),
      lerp(this.b, other.b, t),
      lerp(this.c, other.c, t),
      lerp(this.d, other.d, t),
      lerp(this.e, other.e, t),
      lerp(this.f, other.f, t),
    );
  }
  toCanvasArray() {
    return [this.a, this.b, this.c, this.d, this.e, this.f];
  }
}
export function cubicBezier1D(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}
export function cubicBezierDerivative(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}
export function cubicBezierPoint(p0, p1, p2, p3, t) {
  return new Vec2(
    cubicBezier1D(p0.x, p1.x, p2.x, p3.x, t),
    cubicBezier1D(p0.y, p1.y, p2.y, p3.y, t),
  );
}
export function solveBezierTForX(x0, x1, x2, x3, targetX, iterations = 24) {
  let low = 0;
  let high = 1;
  let t = clamp01(inverseLerp(x0, x3, targetX));
  for (let i = 0; i < iterations; i += 1) {
    const x = cubicBezier1D(x0, x1, x2, x3, t);
    const error = x - targetX;
    if (Math.abs(error) < 1e-7) break;
    if (error > 0) high = t;
    else low = t;
    const slope = cubicBezierDerivative(x0, x1, x2, x3, t);
    let next = Math.abs(slope) > EPSILON ? t - error / slope : (low + high) / 2;
    if (next <= low || next >= high) next = (low + high) / 2;
    t = next;
  }
  return clamp01(t);
}
export function evaluateBezierSegment(start, control1, control2, end, time) {
  const t = solveBezierTForX(start.x, control1.x, control2.x, end.x, time);
  return cubicBezier1D(start.y, control1.y, control2.y, end.y, t);
}
export const Easings = Object.freeze({
  linear: (t) => clamp01(t),
  easeInQuad: (t) => clamp01(t) ** 2,
  easeOutQuad: (t) => 1 - (1 - clamp01(t)) ** 2,
  easeInOutQuad: (t) => (clamp01(t) < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2),
  easeInCubic: (t) => clamp01(t) ** 3,
  easeOutCubic: (t) => 1 - (1 - clamp01(t)) ** 3,
  easeInOutCubic: (t) => (clamp01(t) < 0.5 ? 4 * t ** 3 : 1 - ((-2 * t + 2) ** 3) / 2),
  easeOutBack: (t) => {
    const c = 1.70158;
    const u = clamp01(t) - 1;
    return 1 + (c + 1) * u ** 3 + c * u ** 2;
  },
  easeOutElastic: (t) => {
    const x = clamp01(t);
    if (x === 0 || x === 1) return x;
    return 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
  easeInOutSine: (t) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2,
  easeOutBounce: (t) => {
    let x = clamp01(t);
    const n1 = 7.5625;
    const d1 = 2.75;
    if (x < 1 / d1) return n1 * x * x;
    if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
    if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
    return n1 * (x -= 2.625 / d1) * x + 0.984375;
  },
});
export function easingByName(name) {
  return Easings[name] || Easings.linear;
}
export function barycentric(point, a, b, c) {
  const v0 = b.sub(a);
  const v1 = c.sub(a);
  const v2 = point.sub(a);
  const den = v0.x * v1.y - v1.x * v0.y;
  if (Math.abs(den) < EPSILON) return { u: 1, v: 0, w: 0 };
  const v = (v2.x * v1.y - v1.x * v2.y) / den;
  const w = (v0.x * v2.y - v2.x * v0.y) / den;
  return { u: 1 - v - w, v, w };
}
export function pointInTriangle(point, a, b, c, epsilon = 1e-9) {
  const { u, v, w } = barycentric(point, a, b, c);
  return u >= -epsilon && v >= -epsilon && w >= -epsilon;
}
export function triangleArea(a, b, c) {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
}
export function signedPolygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum / 2;
}
export function polygonArea(points) {
  return Math.abs(signedPolygonArea(points));
}
export function polygonCentroid(points) {
  if (points.length === 0) return new Vec2();
  let cx = 0;
  let cy = 0;
  let crossSum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p.x * q.y - q.x * p.y;
    crossSum += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(crossSum) < EPSILON) {
    const avg = points.reduce((acc, p) => acc.add(p), new Vec2());
    return avg.scale(1 / points.length);
  }
  const factor = 1 / (3 * crossSum);
  return new Vec2(cx * factor, cy * factor);
}
export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    const crosses = pi.y > point.y !== pj.y > point.y;
    if (!crosses) continue;
    const xAtY = ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (point.x < xAtY) inside = !inside;
  }
  return inside;
}
export function distancePointToSegment(point, a, b) {
  const ab = b.sub(a);
  const lengthSq = ab.lengthSquared();
  if (lengthSq < EPSILON) return point.distanceTo(a);
  const t = clamp01(point.sub(a).dot(ab) / lengthSq);
  return point.distanceTo(a.add(ab.scale(t)));
}
export function closestPointOnSegment(point, a, b) {
  const ab = b.sub(a);
  const lengthSq = ab.lengthSquared();
  if (lengthSq < EPSILON) return a.clone();
  const t = clamp01(point.sub(a).dot(ab) / lengthSq);
  return a.add(ab.scale(t));
}
function orientation(a, b, c) {
  const value = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(value) < EPSILON) return 0;
  return value > 0 ? 1 : -1;
}
export function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  const onSegment = (p, q, r) =>
    q.x <= Math.max(p.x, r.x) + EPSILON &&
    q.x >= Math.min(p.x, r.x) - EPSILON &&
    q.y <= Math.max(p.y, r.y) + EPSILON &&
    q.y >= Math.min(p.y, r.y) - EPSILON;
  if (o1 === 0 && onSegment(a, c, b)) return true;
  if (o2 === 0 && onSegment(a, d, b)) return true;
  if (o3 === 0 && onSegment(c, a, d)) return true;
  if (o4 === 0 && onSegment(c, b, d)) return true;
  return false;
}
export function triangulatePolygon(inputPoints) {
  const points = inputPoints.map((p) => Vec2.from(p));
  if (points.length < 3) return [];
  const indices = points.map((_, i) => i);
  if (signedPolygonArea(points) < 0) indices.reverse();
  const triangles = [];
  let guard = points.length * points.length * 4;
  const isEar = (prev, curr, next, remaining) => {
    const a = points[prev];
    const b = points[curr];
    const c = points[next];
    if (orientation(a, b, c) <= 0) return false;
    for (const idx of remaining) {
      if (idx === prev || idx === curr || idx === next) continue;
      if (pointInTriangle(points[idx], a, b, c, 1e-10)) return false;
    }
    return true;
  };
  while (indices.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;
    for (let i = 0; i < indices.length; i += 1) {
      const prev = indices[(i + indices.length - 1) % indices.length];
      const curr = indices[i];
      const next = indices[(i + 1) % indices.length];
      if (!isEar(prev, curr, next, indices)) continue;
      triangles.push(prev, curr, next);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (indices.length === 3) triangles.push(indices[0], indices[1], indices[2]);
  return triangles;
}
export function boundingBox(points) {
  if (!points || points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const raw of points) {
    const p = Vec2.from(raw);
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function expandBox(box, amount) {
  return {
    minX: box.minX - amount,
    minY: box.minY - amount,
    maxX: box.maxX + amount,
    maxY: box.maxY + amount,
    width: box.width + amount * 2,
    height: box.height + amount * 2,
  };
}
export function unionBoxes(a, b) {
  const minX = Math.min(a.minX, b.minX);
  const minY = Math.min(a.minY, b.minY);
  const maxX = Math.max(a.maxX, b.maxX);
  const maxY = Math.max(a.maxY, b.maxY);
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function boxContainsPoint(box, point) {
  return point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
}
export function boxesIntersect(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
export function hashString(text) {
  let hash = 2166136261;
  const str = String(text);
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = (typeof seed === "string" ? hashString(seed) : Math.floor(seed)) >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }
  nextUint() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    return Math.floor(this.range(min, maxInclusive + 1));
  }
  pick(items) {
    if (!items.length) return undefined;
    return items[this.int(0, items.length - 1)];
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = this.int(0, i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
}
export class ValueNoise1D {
  constructor(seed = 7) {
    this.seed = seed;
  }
  lattice(index) {
    let h = Math.imul(index ^ this.seed, 374761393);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  sample(x) {
    const base = Math.floor(x);
    const frac = x - base;
    const t = frac * frac * (3 - 2 * frac);
    return lerp(this.lattice(base), this.lattice(base + 1), t) * 2 - 1;
  }
  fbm(x, octaves = 3) {
    let sum = 0;
    let amplitude = 0.5;
    let frequency = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i += 1) {
      sum += this.sample(x * frequency) * amplitude;
      norm += amplitude;
      amplitude *= 0.5;
      frequency *= 2.03;
    }
    return norm === 0 ? 0 : sum / norm;
  }
}
export function springStep(state, target, stiffness, damping, dt) {
  const force = (target - state.value) * stiffness - state.velocity * damping;
  state.velocity += force * dt;
  state.value += state.velocity * dt;
  return state;
}
export function criticallyDampedStep(state, target, omega, dt) {
  const x = state.value - target;
  const expTerm = Math.exp(-omega * dt);
  const temp = (state.velocity + omega * x) * dt;
  state.value = target + (x + temp) * expTerm;
  state.velocity = (state.velocity - omega * temp) * expTerm;
  return state;
}
