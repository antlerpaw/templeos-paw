import { V2, V3, EPS, clamp } from './vec.mjs';
import { worldCircle, worldPolygon, worldSphere, boxAxes, boxCenter } from './narrowphase.mjs';

export class Ray2 {
  constructor(origin, direction, maxDistance = Infinity) {
    this.origin = origin.clone();
    this.direction = direction.normalized();
    this.maxDistance = maxDistance;
  }
  pointAt(distance) {
    return this.origin.addScaled(this.direction, distance);
  }
  static fromTo(from, to) {
    const delta = to.sub(from);
    return new Ray2(from, delta, delta.length());
  }
}
export class Ray3 {
  constructor(origin, direction, maxDistance = Infinity) {
    this.origin = origin.clone();
    this.direction = direction.normalized();
    this.maxDistance = maxDistance;
  }
  pointAt(distance) {
    return this.origin.addScaled(this.direction, distance);
  }
  static fromTo(from, to) {
    const delta = to.sub(from);
    return new Ray3(from, delta, delta.length());
  }
}
export class RayHit2 {
  constructor(body, point, normal, distance, fraction) {
    this.body = body;
    this.point = point;
    this.normal = normal;
    this.distance = distance;
    this.fraction = fraction;
  }
}

export function rayVsCircle(ray, center, radius) {
  const oc = ray.origin.sub(center);
  const b = oc.dot(ray.direction);
  const c = oc.lengthSq() - radius * radius;
  if (c > 0 && b > 0) return null;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const sqrt = Math.sqrt(discriminant);
  let distance = -b - sqrt;
  if (distance < 0) distance = -b + sqrt;
  if (distance < 0 || distance > ray.maxDistance) return null;
  const point = ray.pointAt(distance);
  const normal = point.sub(center).normalized();
  return { point, normal, distance };
}
export function rayVsAABB(ray, box) {
  let tMin = 0;
  let tMax = ray.maxDistance;
  let normal = new V2();
  const axes = [
    { origin: ray.origin.x, dir: ray.direction.x, min: box.min.x, max: box.max.x, axis: new V2(1, 0) },
    { origin: ray.origin.y, dir: ray.direction.y, min: box.min.y, max: box.max.y, axis: new V2(0, 1) },
  ];
  for (const item of axes) {
    if (Math.abs(item.dir) < EPS) {
      if (item.origin < item.min || item.origin > item.max) return null;
      continue;
    }
    const inv = 1 / item.dir;
    let t1 = (item.min - item.origin) * inv;
    let t2 = (item.max - item.origin) * inv;
    let signValue = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      signValue = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      normal = item.axis.scale(signValue);
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  const point = ray.pointAt(tMin);
  if (normal.isZero()) normal = ray.direction.neg();
  return { point, normal, distance: tMin };
}
export function rayVsPolygon(ray, vertices, normals) {
  let enter = 0;
  let exit = ray.maxDistance;
  let enterNormal = null;
  for (let i = 0; i < vertices.length; i++) {
    const normal = normals[i];
    const numerator = normal.dot(vertices[i].sub(ray.origin));
    const denominator = normal.dot(ray.direction);
    if (Math.abs(denominator) < EPS) {
      if (numerator < 0) return null;
      continue;
    }
    const t = numerator / denominator;
    if (denominator < 0) {
      if (t > enter) {
        enter = t;
        enterNormal = normal.clone();
      }
    } else if (t < exit) {
      exit = t;
    }
    if (enter > exit) return null;
  }
  if (!enterNormal) {
    enterNormal = ray.direction.neg();
    enter = 0;
  }
  return { point: ray.pointAt(enter), normal: enterNormal, distance: enter };
}
export function rayVsSegment(ray, a, b, radius = 0) {
  if (radius > 0) {
    const capsuleHit = rayVsCapsule(ray, a, b, radius);
    return capsuleHit;
  }
  const edge = b.sub(a);
  const denominator = ray.direction.cross(edge);
  if (Math.abs(denominator) < EPS) return null;
  const delta = a.sub(ray.origin);
  const t = delta.cross(edge) / denominator;
  const u = delta.cross(ray.direction) / denominator;
  if (t < 0 || t > ray.maxDistance || u < 0 || u > 1) return null;
  let normal = edge.perp().normalized();
  if (normal.dot(ray.direction) > 0) normal = normal.neg();
  return { point: ray.pointAt(t), normal, distance: t };
}
export function rayVsCapsule(ray, a, b, radius) {
  const axis = b.sub(a);
  const length = axis.length();
  const dir = length > EPS ? axis.scale(1 / length) : new V2(1, 0);
  const perp = dir.perp();
  const rel = ray.origin.sub(a);
  const candidates = [];
  const sideOrigin = rel.dot(perp);
  const sideDir = ray.direction.dot(perp);
  if (Math.abs(sideDir) > EPS) {
    for (const side of [-radius, radius]) {
      const t = (side - sideOrigin) / sideDir;
      if (t < 0 || t > ray.maxDistance) continue;
      const point = ray.pointAt(t);
      const along = point.sub(a).dot(dir);
      if (along >= 0 && along <= length) {
        candidates.push({
          point,
          normal: perp.scale(Math.sign(side) || 1),
          distance: t,
        });
      }
    }
  }
  for (const endpoint of [a, b]) {
    const hit = rayVsCircle(ray, endpoint, radius);
    if (hit) candidates.push(hit);
  }
  if (!candidates.length) return null;
  candidates.sort((x, y) => x.distance - y.distance);
  return candidates[0];
}
export function rayVsOBB(ray, center, half, angle) {
  const localOrigin = ray.origin.sub(center).rotate(-angle);
  const localDir = ray.direction.rotate(-angle);
  const localRay = new Ray2(localOrigin, localDir, ray.maxDistance);
  const box = {
    min: half.neg(),
    max: half.clone(),
  };
  const hit = rayVsAABB(localRay, box);
  if (!hit) return null;
  return {
    point: hit.point.rotate(angle).add(center),
    normal: hit.normal.rotate(angle),
    distance: hit.distance,
  };
}
export function rayVsBody2D(ray, body) {
  const shape = body.shape;
  let hit = null;
  if (shape.type === 'circle') {
    const circle = worldCircle(body);
    hit = rayVsCircle(ray, circle.center, circle.radius);
  } else if (shape.type === 'aabb' && Math.abs(body.angle) < EPS) {
    hit = rayVsAABB(ray, body.aabb());
  } else if (shape.type === 'obb') {
    const center = body.worldPoint(shape.offset);
    hit = rayVsOBB(ray, center, shape.half, body.angle + shape.localAngle);
  } else if (shape.type === 'capsule') {
    const [a, b] = shape.endpoints(body.position, body.angle);
    hit = rayVsCapsule(ray, a, b, shape.radius);
  } else if (shape.type === 'segment') {
    const a = body.worldPoint(shape.a);
    const b = body.worldPoint(shape.b);
    hit = rayVsSegment(ray, a, b, shape.radius);
  } else {
    const poly = worldPolygon(body);
    if (poly) hit = rayVsPolygon(ray, poly.vertices, poly.normals);
  }
  if (!hit) return null;
  const fraction = ray.maxDistance === Infinity ? hit.distance : hit.distance / ray.maxDistance;
  return new RayHit2(body, hit.point, hit.normal, hit.distance, fraction);
}
export function raycastAll2D(bodies, origin, direction, maxDistance = Infinity, filter = null) {
  const ray = new Ray2(origin, direction, maxDistance);
  const hits = [];
  for (const body of bodies) {
    if (filter && !filter(body)) continue;
    const hit = rayVsBody2D(ray, body);
    if (hit) hits.push(hit);
  }
  hits.sort((a, b) => a.distance - b.distance || a.body.id - b.body.id);
  return hits;
}
export function raycastClosest2D(bodies, origin, direction, maxDistance = Infinity, filter = null) {
  const hits = raycastAll2D(bodies, origin, direction, maxDistance, filter);
  return hits.length ? hits[0] : null;
}
export function segmentCast2D(bodies, from, to, filter = null) {
  const delta = to.sub(from);
  return raycastClosest2D(bodies, from, delta, delta.length(), filter);
}
export function circleCast2D(bodies, origin, direction, radius, maxDistance = Infinity, filter = null) {
  const ray = new Ray2(origin, direction, maxDistance);
  const hits = [];
  for (const body of bodies) {
    if (filter && !filter(body)) continue;
    let hit = null;
    if (body.shape.type === 'circle') {
      const circle = worldCircle(body);
      hit = rayVsCircle(ray, circle.center, circle.radius + radius);
    } else {
      const expanded = body.aabb(radius);
      const boxHit = rayVsAABB(ray, expanded);
      if (boxHit) {
        const exact = rayVsBody2D(new Ray2(origin, direction, maxDistance + radius), body);
        const distance = exact ? Math.max(0, exact.distance - radius) : boxHit.distance;
        hit = {
          point: ray.pointAt(distance),
          normal: exact ? exact.normal : boxHit.normal,
          distance,
        };
      }
    }
    if (hit && hit.distance <= maxDistance) {
      hits.push(new RayHit2(body, hit.point, hit.normal, hit.distance, hit.distance / maxDistance));
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits;
}
export function sweepCircleVsBody(origin, displacement, radius, body) {
  const distance = displacement.length();
  if (distance < EPS) return null;
  const hits = circleCast2D([body], origin, displacement, radius, distance);
  if (!hits.length) return null;
  const hit = hits[0];
  return {
    body,
    point: hit.point,
    normal: hit.normal,
    distance: hit.distance,
    fraction: clamp(hit.distance / distance, 0, 1),
    timeOfImpact: clamp(hit.distance / distance, 0, 1),
  };
}
export function sweepBodyVsBodies(body, displacement, bodies) {
  const origin = body.position.clone();
  const radius = body.shape.type === 'circle' ? body.shape.radius : body.boundingRadius();
  let best = null;
  for (const other of bodies) {
    if (other === body) continue;
    if (typeof body.canCollideWith === 'function' && !body.canCollideWith(other)) continue;
    const hit = sweepCircleVsBody(origin, displacement, radius, other);
    if (hit && (!best || hit.distance < best.distance)) best = hit;
  }
  return best;
}

export function rayVsSphere(ray, center, radius) {
  const oc = ray.origin.sub(center);
  const b = oc.dot(ray.direction);
  const c = oc.lengthSq() - radius * radius;
  if (c > 0 && b > 0) return null;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const sqrt = Math.sqrt(discriminant);
  let distance = -b - sqrt;
  if (distance < 0) distance = -b + sqrt;
  if (distance < 0 || distance > ray.maxDistance) return null;
  const point = ray.pointAt(distance);
  return { point, normal: point.sub(center).normalized(), distance };
}
export function rayVsAABB3(ray, box) {
  let tMin = 0;
  let tMax = ray.maxDistance;
  let normal = new V3();
  for (let axis = 0; axis < 3; axis++) {
    const origin = ray.origin.component(axis);
    const dir = ray.direction.component(axis);
    const min = box.min.component(axis);
    const max = box.max.component(axis);
    if (Math.abs(dir) < EPS) {
      if (origin < min || origin > max) return null;
      continue;
    }
    const inv = 1 / dir;
    let t1 = (min - origin) * inv;
    let t2 = (max - origin) * inv;
    let signValue = -1;
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp; signValue = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      normal = new V3();
      normal.setComponent(axis, signValue);
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (normal.lengthSq() === 0) normal = ray.direction.neg();
  return { point: ray.pointAt(tMin), normal, distance: tMin };
}
export function rayVsBox3(ray, body) {
  const center = boxCenter(body);
  const axes = boxAxes(body);
  const half = body.shape.half;
  const rel = ray.origin.sub(center);
  let tMin = 0;
  let tMax = ray.maxDistance;
  let normal = new V3();
  for (let i = 0; i < 3; i++) {
    const axis = axes[i];
    const origin = rel.dot(axis);
    const dir = ray.direction.dot(axis);
    const extent = half.component(i);
    if (Math.abs(dir) < EPS) {
      if (origin < -extent || origin > extent) return null;
      continue;
    }
    let t1 = (-extent - origin) / dir;
    let t2 = (extent - origin) / dir;
    let signValue = -1;
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp; signValue = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      normal = axis.scale(signValue);
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (normal.lengthSq() === 0) normal = ray.direction.neg();
  return { point: ray.pointAt(tMin), normal, distance: tMin };
}
export function rayVsTriangle3(ray, a, b, c) {
  const edge1 = b.sub(a);
  const edge2 = c.sub(a);
  const p = ray.direction.cross(edge2);
  const determinant = edge1.dot(p);
  if (Math.abs(determinant) < EPS) return null;
  const inv = 1 / determinant;
  const tvec = ray.origin.sub(a);
  const u = tvec.dot(p) * inv;
  if (u < 0 || u > 1) return null;
  const q = tvec.cross(edge1);
  const v = ray.direction.dot(q) * inv;
  if (v < 0 || u + v > 1) return null;
  const distance = edge2.dot(q) * inv;
  if (distance < 0 || distance > ray.maxDistance) return null;
  let normal = edge1.cross(edge2).normalized();
  if (normal.dot(ray.direction) > 0) normal = normal.neg();
  return {
    point: ray.pointAt(distance),
    normal,
    distance,
    barycentric: { u, v, w: 1 - u - v },
  };
}
export function rayVsBody3D(ray, body) {
  let hit = null;
  if (body.shape.type === 'sphere') {
    const sphere = worldSphere(body);
    hit = rayVsSphere(ray, sphere.center, sphere.radius);
  } else if (body.shape.type === 'box3') {
    hit = rayVsBox3(ray, body);
  } else {
    hit = rayVsSphere(ray, body.position, body.boundingRadius());
  }
  if (!hit) return null;
  return {
    body,
    point: hit.point,
    normal: hit.normal,
    distance: hit.distance,
    fraction: ray.maxDistance === Infinity ? hit.distance : hit.distance / ray.maxDistance,
  };
}
export function raycastAll3D(bodies, origin, direction, maxDistance = Infinity, filter = null) {
  const ray = new Ray3(origin, direction, maxDistance);
  const hits = [];
  for (const body of bodies) {
    if (filter && !filter(body)) continue;
    const hit = rayVsBody3D(ray, body);
    if (hit) hits.push(hit);
  }
  hits.sort((a, b) => a.distance - b.distance || a.body.id - b.body.id);
  return hits;
}
export function raycastClosest3D(bodies, origin, direction, maxDistance = Infinity, filter = null) {
  const hits = raycastAll3D(bodies, origin, direction, maxDistance, filter);
  return hits.length ? hits[0] : null;
}
