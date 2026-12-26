import { Vec3, PI, TAU, clamp, degreesToRadians, Mat3 } from './vec.mjs';
import { AABB, HitRecord, Ray } from './ray.mjs';
export class Primitive {
  constructor(material, name = '') { this.material = material; this.name = name; }
  hit(ray, tMin, tMax) { return null; }
  boundingBox() { return null; }
  centroid() { const b = this.boundingBox(); return b ? b.centroid() : Vec3.zero(); }
  surfaceArea() { return 0; }
  sampleSurface(rng) { return null; }
  pdfValue(origin, direction) { return 0; }
  isLight() { return !!(this.material && this.material.isEmissive && this.material.isEmissive()); }
}
function sphereUV(normal) {
  const theta = Math.acos(clamp(-normal.y, -1, 1));
  const phi = Math.atan2(-normal.z, normal.x) + PI;
  return { u: phi / TAU, v: theta / PI };
}
export class Sphere extends Primitive {
  constructor(center, radius, material, opts = {}) {
    super(material, opts.name || '');
    this.center = Vec3.of(center);
    this.radius = Math.abs(radius);
    this.center2 = opts.center2 ? Vec3.of(opts.center2) : null;
    this.time0 = opts.time0 ?? 0; this.time1 = opts.time1 ?? 1;
  }
  centerAt(time = 0) {
    if (!this.center2) return this.center.clone();
    const t = clamp((time - this.time0) / Math.max(1e-9, this.time1 - this.time0), 0, 1);
    return this.center.lerp(this.center2, t);
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const center = this.centerAt(ray.time);
    const oc = center.sub(ray.origin);
    const a = ray.direction.lengthSquared();
    const h = ray.direction.dot(oc);
    const c = oc.lengthSquared() - this.radius * this.radius;
    const disc = h * h - a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    let root = (h - sq) / a;
    if (root < tMin || root > tMax) { root = (h + sq) / a; if (root < tMin || root > tMax) return null; }
    const point = ray.at(root);
    const outward = point.sub(center).div(this.radius);
    const { u, v } = sphereUV(outward);
    return HitRecord.make(ray, point, outward, root, this.material, { u, v, object: this });
  }
  boundingBox() {
    const r = new Vec3(this.radius, this.radius, this.radius);
    if (!this.center2) return new AABB(this.center.sub(r), this.center.add(r));
    return new AABB(this.center.sub(r), this.center.add(r)).union(new AABB(this.center2.sub(r), this.center2.add(r)));
  }
  centroid() { return this.centerAt(0.5); }
  surfaceArea() { return 4 * PI * this.radius * this.radius; }
  volume() { return 4 / 3 * PI * this.radius ** 3; }
  sampleSurface(rng, fromPoint = null) {
    if (fromPoint) {
      const toCenter = this.center.sub(fromPoint);
      const distSq = toCenter.lengthSquared();
      if (distSq > this.radius * this.radius) {
        const cosMax = Math.sqrt(Math.max(0, 1 - this.radius * this.radius / distSq));
        const cosTheta = 1 - rng.nextFloat() * (1 - cosMax);
        const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const phi = TAU * rng.nextFloat();
        const basis = toCenter.normalized().orthonormalBasis();
        const dir = basis.u.scale(sinTheta * Math.cos(phi)).add(basis.v.scale(sinTheta * Math.sin(phi))).add(basis.w.scale(cosTheta)).normalized();
        return { direction: dir, pdf: 1 / (TAU * (1 - cosMax)), point: fromPoint.add(dir.scale(Math.sqrt(distSq))) };
      }
    }
    const dir = rng.unitVector();
    const point = this.center.add(dir.scale(this.radius));
    return { point, normal: dir, pdf: 1 / this.surfaceArea(), direction: fromPoint ? point.sub(fromPoint).normalized() : dir };
  }
  pdfValue(origin, direction) {
    const rec = this.hit(new Ray(origin, direction), 0.001, Infinity);
    if (!rec) return 0;
    const distSq = this.center.distanceSquaredTo(origin);
    if (distSq <= this.radius * this.radius) return 1 / (4 * PI);
    const cosMax = Math.sqrt(Math.max(0, 1 - this.radius * this.radius / distSq));
    return 1 / (TAU * (1 - cosMax));
  }
}
export class Plane extends Primitive {
  constructor(point, normal, material, opts = {}) {
    super(material, opts.name || '');
    this.point = Vec3.of(point); this.normal = Vec3.of(normal).normalized();
    this.uAxis = opts.uAxis ? Vec3.of(opts.uAxis).normalized() : this.normal.orthonormalBasis().u;
    this.vAxis = this.normal.cross(this.uAxis).normalized();
    this.uScale = opts.uScale ?? 1; this.vScale = opts.vScale ?? 1;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const denom = ray.direction.dot(this.normal);
    if (Math.abs(denom) < 1e-9) return null;
    const t = this.point.sub(ray.origin).dot(this.normal) / denom;
    if (t < tMin || t > tMax) return null;
    const point = ray.at(t);
    const rel = point.sub(this.point);
    return HitRecord.make(ray, point, this.normal, t, this.material, { u: rel.dot(this.uAxis) * this.uScale, v: rel.dot(this.vAxis) * this.vScale, object: this });
  }
  boundingBox() { return null; }
  centroid() { return this.point.clone(); }
  distanceToPoint(p) { return p.sub(this.point).dot(this.normal); }
}
export class Quad extends Primitive {
  constructor(corner, u, v, material, opts = {}) {
    super(material, opts.name || '');
    this.corner = Vec3.of(corner); this.u = Vec3.of(u); this.v = Vec3.of(v);
    const n = this.u.cross(this.v);
    this.normal = n.normalized(); this.area = n.length();
    this.w = n.div(n.lengthSquared());
    this.D = this.normal.dot(this.corner);
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const denom = this.normal.dot(ray.direction);
    if (Math.abs(denom) < 1e-9) return null;
    const t = (this.D - this.normal.dot(ray.origin)) / denom;
    if (t < tMin || t > tMax) return null;
    const point = ray.at(t);
    const rel = point.sub(this.corner);
    const alpha = this.w.dot(rel.cross(this.v));
    const beta = this.w.dot(this.u.cross(rel));
    if (alpha < 0 || alpha > 1 || beta < 0 || beta > 1) return null;
    return HitRecord.make(ray, point, this.normal, t, this.material, { u: alpha, v: beta, object: this });
  }
  boundingBox() {
    const pts = [this.corner, this.corner.add(this.u), this.corner.add(this.v), this.corner.add(this.u).add(this.v)];
    return AABB.fromPoints(pts).expand(1e-4);
  }
  surfaceArea() { return this.area; }
  centroid() { return this.corner.add(this.u.scale(0.5)).add(this.v.scale(0.5)); }
  sampleSurface(rng, fromPoint = null) {
    const point = this.corner.add(this.u.scale(rng.nextFloat())).add(this.v.scale(rng.nextFloat()));
    const out = { point, normal: this.normal.clone(), pdf: 1 / Math.max(this.area, 1e-9) };
    if (fromPoint) {
      const to = point.sub(fromPoint), distSq = to.lengthSquared(), dir = to.normalized();
      const cos = Math.abs(dir.dot(this.normal));
      out.direction = dir; out.distance = Math.sqrt(distSq);
      out.pdfSolidAngle = cos < 1e-9 ? 0 : distSq / (cos * this.area);
    }
    return out;
  }
  pdfValue(origin, direction) {
    const rec = this.hit(new Ray(origin, direction), 0.001, Infinity);
    if (!rec) return 0;
    const distSq = rec.t * rec.t * direction.lengthSquared();
    const cos = Math.abs(direction.normalized().dot(rec.normal));
    return cos < 1e-9 ? 0 : distSq / (cos * this.area);
  }
  static fromCenter(center, u, v, material, opts) {
    const c = Vec3.of(center), uu = Vec3.of(u), vv = Vec3.of(v);
    return new Quad(c.sub(uu.scale(0.5)).sub(vv.scale(0.5)), uu, vv, material, opts);
  }
}
export class Box extends Primitive {
  constructor(min, max, material, opts = {}) {
    super(material, opts.name || '');
    this.min = Vec3.of(min); this.max = Vec3.of(max);
    this.rotation = opts.rotation || null;
    this.center = this.min.add(this.max).scale(0.5);
    this.sides = this.buildSides(material);
  }
  buildSides(material) {
    const { min: a, max: b } = this;
    const dx = new Vec3(b.x - a.x, 0, 0), dy = new Vec3(0, b.y - a.y, 0), dz = new Vec3(0, 0, b.z - a.z);
    return [
      new Quad(new Vec3(a.x, a.y, b.z), dx, dy, material),
      new Quad(new Vec3(b.x, a.y, a.z), dz.neg(), dy, material),
      new Quad(new Vec3(b.x, a.y, b.z), dx.neg(), dy, material),
      new Quad(new Vec3(a.x, a.y, a.z), dz, dy, material),
      new Quad(new Vec3(a.x, b.y, b.z), dx, dz.neg(), material),
      new Quad(new Vec3(a.x, a.y, a.z), dx, dz, material),
    ];
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    let localRay = ray;
    if (this.rotation) {
      const inv = Mat3.rotationEuler(-(this.rotation[0] || 0), -(this.rotation[1] || 0), -(this.rotation[2] || 0));
      const o = inv.transform(ray.origin.sub(this.center)).add(this.center);
      const d = inv.transform(ray.direction);
      localRay = new Ray(o, d, ray.time);
    }
    let closest = null, best = tMax;
    for (const side of this.sides) {
      const rec = side.hit(localRay, tMin, best);
      if (rec) { closest = rec; best = rec.t; }
    }
    if (!closest) return null;
    if (this.rotation) {
      const m = Mat3.rotationEuler(this.rotation[0] || 0, this.rotation[1] || 0, this.rotation[2] || 0);
      const point = m.transform(closest.point.sub(this.center)).add(this.center);
      const outward = m.transform(closest.frontFace ? closest.normal : closest.normal.neg()).normalized();
      return HitRecord.make(ray, point, outward, closest.t, this.material, { u: closest.u, v: closest.v, object: this });
    }
    closest.object = this; closest.material = this.material;
    return closest;
  }
  boundingBox() {
    const box = new AABB(this.min, this.max);
    if (!this.rotation) return box;
    const m = Mat3.rotationEuler(this.rotation[0] || 0, this.rotation[1] || 0, this.rotation[2] || 0);
    return AABB.fromPoints(box.corners().map((c) => m.transform(c.sub(this.center)).add(this.center)));
  }
  surfaceArea() { const d = this.max.sub(this.min); return 2 * (d.x * d.y + d.y * d.z + d.z * d.x); }
  volume() { const d = this.max.sub(this.min); return d.x * d.y * d.z; }
  centroid() { return this.center.clone(); }
  static fromCenterSize(center, size, material, opts = {}) {
    const c = Vec3.of(center), s = Vec3.of(size).scale(0.5);
    return new Box(c.sub(s), c.add(s), material, opts);
  }
}
export class Triangle extends Primitive {
  constructor(v0, v1, v2, material, opts = {}) {
    super(material, opts.name || '');
    this.v0 = Vec3.of(v0); this.v1 = Vec3.of(v1); this.v2 = Vec3.of(v2);
    this.e1 = this.v1.sub(this.v0); this.e2 = this.v2.sub(this.v0);
    this.faceNormal = this.e1.cross(this.e2).normalized();
    this.area = this.e1.cross(this.e2).length() / 2;
    this.normals = opts.normals ? opts.normals.map((n) => Vec3.of(n).normalized()) : null;
    this.uvs = opts.uvs || null;
    this.doubleSided = opts.doubleSided ?? true;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const pvec = ray.direction.cross(this.e2);
    const det = this.e1.dot(pvec);
    if (Math.abs(det) < 1e-9) return null;
    if (!this.doubleSided && det < 0) return null;
    const invDet = 1 / det;
    const tvec = ray.origin.sub(this.v0);
    const u = tvec.dot(pvec) * invDet;
    if (u < 0 || u > 1) return null;
    const qvec = tvec.cross(this.e1);
    const v = ray.direction.dot(qvec) * invDet;
    if (v < 0 || u + v > 1) return null;
    const t = this.e2.dot(qvec) * invDet;
    if (t < tMin || t > tMax) return null;
    const w = 1 - u - v;
    const point = ray.at(t);
    let normal = this.faceNormal;
    if (this.normals) normal = this.normals[0].scale(w).add(this.normals[1].scale(u)).add(this.normals[2].scale(v)).normalized();
    let uv = { u, v };
    if (this.uvs) uv = {
      u: w * this.uvs[0][0] + u * this.uvs[1][0] + v * this.uvs[2][0],
      v: w * this.uvs[0][1] + u * this.uvs[1][1] + v * this.uvs[2][1],
    };
    return HitRecord.make(ray, point, normal, t, this.material, { u: uv.u, v: uv.v, object: this, barycentric: [w, u, v] });
  }
  boundingBox() { return AABB.fromPoints([this.v0, this.v1, this.v2]).expand(1e-4); }
  centroid() { return this.v0.add(this.v1).add(this.v2).div(3); }
  surfaceArea() { return this.area; }
  sampleSurface(rng, fromPoint = null) {
    const su = Math.sqrt(rng.nextFloat()), b = rng.nextFloat();
    const w = 1 - su, u = su * (1 - b), v = su * b;
    const point = this.v0.scale(w).add(this.v1.scale(u)).add(this.v2.scale(v));
    const out = { point, normal: this.faceNormal.clone(), pdf: 1 / Math.max(this.area, 1e-9), barycentric: [w, u, v] };
    if (fromPoint) {
      const to = point.sub(fromPoint), distSq = to.lengthSquared(), dir = to.normalized();
      const cos = Math.abs(dir.dot(this.faceNormal));
      out.direction = dir; out.distance = Math.sqrt(distSq);
      out.pdfSolidAngle = cos < 1e-9 ? 0 : distSq / (cos * this.area);
    }
    return out;
  }
  pdfValue(origin, direction) {
    const rec = this.hit(new Ray(origin, direction), 0.001, Infinity);
    if (!rec) return 0;
    const distSq = rec.t * rec.t * direction.lengthSquared();
    const cos = Math.abs(direction.normalized().dot(rec.normal));
    return cos < 1e-9 ? 0 : distSq / (cos * this.area);
  }
}
export class Disc extends Primitive {
  constructor(center, normal, radius, material, opts = {}) {
    super(material, opts.name || '');
    this.center = Vec3.of(center); this.normal = Vec3.of(normal).normalized(); this.radius = radius;
    const basis = this.normal.orthonormalBasis(); this.uAxis = basis.u; this.vAxis = basis.v;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const denom = ray.direction.dot(this.normal);
    if (Math.abs(denom) < 1e-9) return null;
    const t = this.center.sub(ray.origin).dot(this.normal) / denom;
    if (t < tMin || t > tMax) return null;
    const point = ray.at(t), rel = point.sub(this.center);
    if (rel.lengthSquared() > this.radius * this.radius) return null;
    return HitRecord.make(ray, point, this.normal, t, this.material, { u: rel.dot(this.uAxis) / this.radius * 0.5 + 0.5, v: rel.dot(this.vAxis) / this.radius * 0.5 + 0.5, object: this });
  }
  boundingBox() { const r = new Vec3(this.radius, this.radius, this.radius); return new AABB(this.center.sub(r), this.center.add(r)); }
  surfaceArea() { return PI * this.radius * this.radius; }
  centroid() { return this.center.clone(); }
  sampleSurface(rng, fromPoint = null) {
    const r = this.radius * Math.sqrt(rng.nextFloat()), th = TAU * rng.nextFloat();
    const point = this.center.add(this.uAxis.scale(r * Math.cos(th))).add(this.vAxis.scale(r * Math.sin(th)));
    const out = { point, normal: this.normal.clone(), pdf: 1 / this.surfaceArea() };
    if (fromPoint) { const to = point.sub(fromPoint); out.direction = to.normalized(); out.distance = to.length(); }
    return out;
  }
}
export class Cylinder extends Primitive {
  constructor(base, axis, radius, height, material, opts = {}) {
    super(material, opts.name || '');
    this.base = Vec3.of(base); this.axis = Vec3.of(axis).normalized();
    this.radius = radius; this.height = height; this.capped = opts.capped ?? true;
    const basis = this.axis.orthonormalBasis(); this.uAxis = basis.u; this.vAxis = basis.v;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const oc = ray.origin.sub(this.base);
    const dPerp = ray.direction.sub(this.axis.scale(ray.direction.dot(this.axis)));
    const ocPerp = oc.sub(this.axis.scale(oc.dot(this.axis)));
    const a = dPerp.lengthSquared(), b = dPerp.dot(ocPerp), c = ocPerp.lengthSquared() - this.radius * this.radius;
    let best = null, bestT = tMax;
    if (a > 1e-9) {
      const disc = b * b - a * c;
      if (disc >= 0) {
        for (const root of [(-b - Math.sqrt(disc)) / a, (-b + Math.sqrt(disc)) / a]) {
          if (root < tMin || root > bestT) continue;
          const point = ray.at(root);
          const h = point.sub(this.base).dot(this.axis);
          if (h < 0 || h > this.height) continue;
          const axisPoint = this.base.add(this.axis.scale(h));
          const outward = point.sub(axisPoint).div(this.radius);
          const theta = Math.atan2(outward.dot(this.vAxis), outward.dot(this.uAxis));
          best = HitRecord.make(ray, point, outward, root, this.material, { u: theta / TAU + 0.5, v: h / this.height, object: this });
          bestT = root; break;
        }
      }
    }
    if (this.capped) {
      for (const [capCenter, capNormal] of [[this.base, this.axis.neg()], [this.base.add(this.axis.scale(this.height)), this.axis]]) {
        const disc = new Disc(capCenter, capNormal, this.radius, this.material);
        const rec = disc.hit(ray, tMin, bestT);
        if (rec) { rec.object = this; best = rec; bestT = rec.t; }
      }
    }
    return best;
  }
  boundingBox() {
    const top = this.base.add(this.axis.scale(this.height));
    const r = new Vec3(this.radius, this.radius, this.radius);
    return new AABB(this.base.sub(r), this.base.add(r)).union(new AABB(top.sub(r), top.add(r)));
  }
  surfaceArea() { return TAU * this.radius * this.height + (this.capped ? 2 * PI * this.radius * this.radius : 0); }
  centroid() { return this.base.add(this.axis.scale(this.height / 2)); }
}
export class ConstantMedium extends Primitive {
  constructor(boundary, density, material, opts = {}) {
    super(material, opts.name || ''); this.boundary = boundary; this.density = density; this.negInvDensity = -1 / density;
  }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    const rec1 = this.boundary.hit(ray, -Infinity, Infinity);
    if (!rec1) return null;
    const rec2 = this.boundary.hit(ray, rec1.t + 0.0001, Infinity);
    if (!rec2) return null;
    let lo = Math.max(rec1.t, tMin), hi = Math.min(rec2.t, tMax);
    if (lo >= hi) return null;
    const rayLength = ray.direction.length();
    const distInside = (hi - lo) * rayLength;
    const rng = optsRng(ray);
    const hitDist = this.negInvDensity * Math.log(Math.max(1e-9, rng()));
    if (hitDist > distInside) return null;
    const t = lo + hitDist / rayLength;
    return new HitRecord({ point: ray.at(t), normal: new Vec3(1, 0, 0), t, material: this.material, frontFace: true, object: this });
  }
  boundingBox() { return this.boundary.boundingBox(); }
  centroid() { return this.boundary.centroid(); }
}
let _mediumRandom = Math.random;
export function setMediumRandom(fn) { _mediumRandom = fn; }
function optsRng() { return _mediumRandom; }
export class Translate extends Primitive {
  constructor(object, offset) { super(object.material, object.name); this.object = object; this.offset = Vec3.of(offset); }
  hit(ray, tMin, tMax) {
    const moved = new Ray(ray.origin.sub(this.offset), ray.direction, ray.time);
    const rec = this.object.hit(moved, tMin, tMax);
    if (!rec) return null;
    rec.point = rec.point.add(this.offset); rec.object = this;
    return rec;
  }
  boundingBox() { const b = this.object.boundingBox(); return b ? new AABB(b.min.add(this.offset), b.max.add(this.offset)) : null; }
  centroid() { return this.object.centroid().add(this.offset); }
  surfaceArea() { return this.object.surfaceArea(); }
}
export class RotateY extends Primitive {
  constructor(object, angleDegrees) {
    super(object.material, object.name); this.object = object;
    this.angle = degreesToRadians(angleDegrees);
    this.sin = Math.sin(this.angle); this.cos = Math.cos(this.angle);
    const b = object.boundingBox();
    if (b) {
      let mn = new Vec3(Infinity, Infinity, Infinity), mx = new Vec3(-Infinity, -Infinity, -Infinity);
      for (const c of b.corners()) {
        const p = new Vec3(this.cos * c.x + this.sin * c.z, c.y, -this.sin * c.x + this.cos * c.z);
        mn = mn.componentMin(p); mx = mx.componentMax(p);
      }
      this.box = new AABB(mn, mx);
    } else this.box = null;
  }
  hit(ray, tMin, tMax) {
    const o = new Vec3(this.cos * ray.origin.x - this.sin * ray.origin.z, ray.origin.y, this.sin * ray.origin.x + this.cos * ray.origin.z);
    const d = new Vec3(this.cos * ray.direction.x - this.sin * ray.direction.z, ray.direction.y, this.sin * ray.direction.x + this.cos * ray.direction.z);
    const rec = this.object.hit(new Ray(o, d, ray.time), tMin, tMax);
    if (!rec) return null;
    const p = new Vec3(this.cos * rec.point.x + this.sin * rec.point.z, rec.point.y, -this.sin * rec.point.x + this.cos * rec.point.z);
    const n = new Vec3(this.cos * rec.normal.x + this.sin * rec.normal.z, rec.normal.y, -this.sin * rec.normal.x + this.cos * rec.normal.z);
    rec.point = p; rec.normal = n.normalized(); rec.object = this;
    return rec;
  }
  boundingBox() { return this.box; }
  centroid() { return this.box ? this.box.centroid() : this.object.centroid(); }
  surfaceArea() { return this.object.surfaceArea(); }
}
export class HittableList extends Primitive {
  constructor(objects = []) { super(null); this.objects = [...objects]; }
  add(o) { this.objects.push(o); return this; }
  clear() { this.objects = []; }
  hit(ray, tMin = 0.001, tMax = Infinity) {
    let closest = null, best = tMax;
    for (const o of this.objects) { const rec = o.hit(ray, tMin, best); if (rec) { closest = rec; best = rec.t; } }
    return closest;
  }
  boundingBox() {
    let box = null;
    for (const o of this.objects) { const b = o.boundingBox(); if (b) box = box ? box.union(b) : b; }
    return box;
  }
  centroid() { const b = this.boundingBox(); return b ? b.centroid() : Vec3.zero(); }
}
