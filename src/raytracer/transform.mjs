import { Vec3, Mat3, degreesToRadians } from './vec.mjs';
import { AABB, Ray, HitRecord } from './ray.mjs';
import { Primitive } from './primitives.mjs';
export class Transform extends Primitive {
  constructor(object, matrix, translation = Vec3.zero(), opts = {}) {
    super(opts.material || object.material, opts.name || object.name || 'transform');
    this.object = object;
    this.matrix = matrix;
    this.translation = Vec3.of(translation);
    this.inverse = matrix.inverse();
    this.normalMatrix = this.inverse.transpose();
    const b = object.boundingBox();
    this.box = b ? AABB.fromPoints(b.corners().map((c) => this.transformPoint(c))) : null;
  }
  transformPoint(p) { return this.matrix.transform(p).add(this.translation); }
  inversePoint(p) { return this.inverse.transform(p.sub(this.translation)); }
  transformDirection(d) { return this.matrix.transform(d); }
  inverseDirection(d) { return this.inverse.transform(d); }
  transformNormal(n) { return this.normalMatrix.transform(n).normalized(); }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const localRay = new Ray(this.inversePoint(ray.origin), this.inverseDirection(ray.direction), ray.time);
    const rec = this.object.hit(localRay, tMin, tMax);
    if (!rec) return null;
    const point = this.transformPoint(rec.point);
    const outwardLocal = rec.frontFace ? rec.normal : rec.normal.neg();
    const outward = this.transformNormal(outwardLocal);
    const t = point.sub(ray.origin).length() / Math.max(ray.direction.length(), 1e-12);
    return HitRecord.make(ray, point, outward, t, this.material, { u: rec.u, v: rec.v, object: this, barycentric: rec.barycentric });
  }
  boundingBox() { return this.box; }
  centroid() { return this.box ? this.box.centroid() : this.transformPoint(this.object.centroid()); }
  surfaceArea() { return this.object.surfaceArea(); }
  static translate(object, offset) { return new Transform(object, Mat3.identity(), offset); }
  static rotate(object, rxDeg = 0, ryDeg = 0, rzDeg = 0, pivot = [0, 0, 0]) {
    const m = Mat3.rotationEuler(degreesToRadians(rxDeg), degreesToRadians(ryDeg), degreesToRadians(rzDeg));
    const p = Vec3.of(pivot);
    return new Transform(object, m, p.sub(m.transform(p)));
  }
  static scale(object, sx, sy = sx, sz = sx, pivot = [0, 0, 0]) {
    const m = Mat3.scale(sx, sy, sz);
    const p = Vec3.of(pivot);
    return new Transform(object, m, p.sub(m.transform(p)));
  }
  static compose(object, { translate = [0, 0, 0], rotate = [0, 0, 0], scale = [1, 1, 1] } = {}) {
    const s = Array.isArray(scale) ? scale : [scale, scale, scale];
    const m = Mat3.rotationEuler(...rotate.map(degreesToRadians)).multiply(Mat3.scale(s[0], s[1], s[2]));
    return new Transform(object, m, Vec3.of(translate));
  }
}
export function instanceGrid(object, nx, ny, nz, spacing, materialForIndex = null) {
  const out = [];
  const sp = Vec3.of(spacing);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const offset = new Vec3((x - (nx - 1) / 2) * sp.x, (y - (ny - 1) / 2) * sp.y, (z - (nz - 1) / 2) * sp.z);
    const opts = materialForIndex ? { material: materialForIndex(x, y, z, out.length) } : {};
    out.push(Transform.translate(object, offset));
    if (opts.material) out[out.length - 1].material = opts.material;
  }
  return out;
}
export function instanceRing(object, count, radius, center = [0, 0, 0], phase = 0) {
  const out = [], c = Vec3.of(center);
  for (let i = 0; i < count; i++) {
    const angle = phase + i / count * Math.PI * 2;
    const offset = c.add(new Vec3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    out.push(Transform.compose(object, { translate: offset.toArray(), rotate: [0, -angle * 180 / Math.PI, 0] }));
  }
  return out;
}
export function mirrorX(object, planeX = 0) {
  return new Transform(object, Mat3.scale(-1, 1, 1), new Vec3(2 * planeX, 0, 0));
}
