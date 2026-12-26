import { Vec3, clamp, lerp } from './vec.mjs';
import { AABB, HitRecord } from './ray.mjs';
import { Primitive } from './primitives.mjs';
export const sdfSphere = (p, center, radius) => p.distanceTo(Vec3.of(center)) - radius;
export function sdfBox(p, center, halfExtents) {
  const d = p.sub(Vec3.of(center)).abs().sub(Vec3.of(halfExtents));
  const outside = new Vec3(Math.max(d.x, 0), Math.max(d.y, 0), Math.max(d.z, 0)).length();
  return outside + Math.min(Math.max(d.x, Math.max(d.y, d.z)), 0);
}
export function sdfRoundedBox(p, center, halfExtents, radius) {
  return sdfBox(p, center, Vec3.of(halfExtents).subScalar(radius)) - radius;
}
export const sdfPlane = (p, normal, offset = 0) => p.dot(Vec3.of(normal).normalized()) + offset;
export function sdfTorus(p, center, major, minor) {
  const q = p.sub(Vec3.of(center));
  const ring = Math.hypot(q.x, q.z) - major;
  return Math.hypot(ring, q.y) - minor;
}
export function sdfCylinder(p, base, axis, radius, height) {
  const a = Vec3.of(axis).normalized();
  const rel = p.sub(Vec3.of(base));
  const h = clamp(rel.dot(a), 0, height);
  const closest = Vec3.of(base).add(a.scale(h));
  const radial = p.distanceTo(closest) - radius;
  const axial = Math.max(-rel.dot(a), rel.dot(a) - height);
  return Math.max(radial, axial);
}
export function sdfCapsule(p, a, b, radius) {
  const pa = p.sub(Vec3.of(a)), ba = Vec3.of(b).sub(Vec3.of(a));
  const h = clamp(pa.dot(ba) / ba.lengthSquared(), 0, 1);
  return pa.sub(ba.scale(h)).length() - radius;
}
export const sdfUnion = (a, b) => Math.min(a, b);
export const sdfIntersect = (a, b) => Math.max(a, b);
export const sdfSubtract = (a, b) => Math.max(a, -b);
export function sdfSmoothUnion(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
}
export function sdfSmoothSubtract(a, b, k) {
  const h = clamp(0.5 - 0.5 * (b + a) / k, 0, 1);
  return lerp(a, -b, h) + k * h * (1 - h);
}
export function sdfRepeat(p, period) {
  const per = Vec3.of(period);
  return new Vec3(
    ((p.x % per.x) + per.x * 1.5) % per.x - per.x / 2,
    ((p.y % per.y) + per.y * 1.5) % per.y - per.y / 2,
    ((p.z % per.z) + per.z * 1.5) % per.z - per.z / 2,
  );
}
export function sdfNormal(fn, p, eps = 1e-4) {
  const dx = fn(p.add(new Vec3(eps, 0, 0))) - fn(p.sub(new Vec3(eps, 0, 0)));
  const dy = fn(p.add(new Vec3(0, eps, 0))) - fn(p.sub(new Vec3(0, eps, 0)));
  const dz = fn(p.add(new Vec3(0, 0, eps))) - fn(p.sub(new Vec3(0, 0, eps)));
  return new Vec3(dx, dy, dz).normalized();
}
export class SDFPrimitive extends Primitive {
  constructor(sdfFn, material, bounds, opts = {}) {
    super(material, opts.name || 'sdf');
    this.sdf = sdfFn; this.bounds = bounds;
    this.maxSteps = opts.maxSteps ?? 128;
    this.epsilon = opts.epsilon ?? 1e-4;
    this.stepScale = opts.stepScale ?? 0.9;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    if (this.bounds && !this.bounds.hit(ray, tMin, tMax)) return null;
    let t = tMin;
    for (let i = 0; i < this.maxSteps; i++) {
      const point = ray.at(t);
      const dist = this.sdf(point);
      if (dist < this.epsilon) {
        const normal = sdfNormal(this.sdf, point);
        return HitRecord.make(ray, point, normal, t, this.material, { object: this });
      }
      t += Math.max(dist * this.stepScale, this.epsilon);
      if (t > tMax) return null;
    }
    return null;
  }
  boundingBox() { return this.bounds; }
  centroid() { return this.bounds ? this.bounds.centroid() : Vec3.zero(); }
  surfaceArea() { return this.bounds ? this.bounds.surfaceArea() : 0; }
}
export function sdfSpherePrimitive(center, radius, material) {
  const c = Vec3.of(center), r = new Vec3(radius, radius, radius);
  return new SDFPrimitive((p) => sdfSphere(p, c, radius), material, new AABB(c.sub(r), c.add(r)), { name: 'sdf-sphere' });
}
export function sdfSmoothUnionPrimitive(a, b, k, material, bounds) {
  return new SDFPrimitive((p) => sdfSmoothUnion(a.sdf(p), b.sdf(p), k), material, bounds || a.boundingBox().union(b.boundingBox()), { name: 'sdf-smooth-union', stepScale: 0.7 });
}
export function sdfCSGPrimitive(op, a, b, material, bounds) {
  const fn = op === 'union' ? (p) => sdfUnion(a.sdf(p), b.sdf(p))
    : op === 'intersect' ? (p) => sdfIntersect(a.sdf(p), b.sdf(p))
    : (p) => sdfSubtract(a.sdf(p), b.sdf(p));
  return new SDFPrimitive(fn, material, bounds || a.boundingBox().union(b.boundingBox()), { name: `sdf-${op}`, stepScale: 0.8 });
}
