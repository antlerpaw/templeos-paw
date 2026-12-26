import { V2, V3, EPS, clamp } from './vec.mjs';
import { PolygonShape, shapeToPolygon } from './shapes.mjs';

export class Manifold {
  constructor(a, b, normal, penetration, points) {
    this.a = a;
    this.b = b;
    this.normal = normal;
    this.penetration = penetration;
    this.points = points;
  }
  get contactCount() { return this.points.length; }
  deepestPoint() {
    let best = null;
    for (const p of this.points) {
      if (!best || p.penetration > best.penetration) best = p;
    }
    return best;
  }
  flipped() {
    return new Manifold(
      this.b,
      this.a,
      this.normal.neg(),
      this.penetration,
      this.points.map((p) => ({ point: p.point.clone(), penetration: p.penetration, id: p.id })),
    );
  }
}

export function worldCircle(body) {
  return {
    center: body.worldPoint(body.shape.offset ?? new V2()),
    radius: body.shape.radius,
  };
}
export function worldPolygon(body) {
  let shape = shapeToPolygon(body.shape);
  if (!shape && body.shape.type === 'segment') {
    const s = body.shape;
    const dir = s.b.sub(s.a).normalized();
    const n = dir.perp().scale(Math.max(s.radius, 0.01));
    shape = new PolygonShape([
      s.a.add(n), s.b.add(n), s.b.sub(n), s.a.sub(n),
    ]);
  }
  if (!shape) return null;
  return {
    shape,
    vertices: shape.worldVertices(body.position, body.angle),
    normals: shape.worldNormals(body.angle),
  };
}
function projectPoints(points, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    const d = p.dot(axis);
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}
export function satSeparation(verticesA, normalsA, verticesB) {
  let bestDistance = -Infinity;
  let bestIndex = 0;
  for (let i = 0; i < normalsA.length; i++) {
    const normal = normalsA[i];
    const support = supportPoint(verticesB, normal.neg());
    const distance = normal.dot(support.sub(verticesA[i]));
    if (distance > bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return { distance: bestDistance, index: bestIndex };
}
export function supportPoint(points, direction) {
  let best = points[0];
  let bestDot = best.dot(direction);
  for (let i = 1; i < points.length; i++) {
    const d = points[i].dot(direction);
    if (d > bestDot) {
      bestDot = d;
      best = points[i];
    }
  }
  return best;
}
export function supportIndex(points, direction) {
  let best = 0;
  let bestDot = points[0].dot(direction);
  for (let i = 1; i < points.length; i++) {
    const d = points[i].dot(direction);
    if (d > bestDot) {
      bestDot = d;
      best = i;
    }
  }
  return best;
}
function clipSegment(points, normal, offset) {
  const out = [];
  if (points.length < 2) return out;
  const d0 = normal.dot(points[0].point) - offset;
  const d1 = normal.dot(points[1].point) - offset;
  if (d0 <= 0) out.push(points[0]);
  if (d1 <= 0) out.push(points[1]);
  if (d0 * d1 < 0) {
    const t = d0 / (d0 - d1);
    out.push({
      point: points[0].point.lerp(points[1].point, t),
      id: points[0].id * 31 + points[1].id,
    });
  }
  return out;
}
function incidentFace(vertices, normals, referenceNormal) {
  let index = 0;
  let minDot = Infinity;
  for (let i = 0; i < normals.length; i++) {
    const d = normals[i].dot(referenceNormal);
    if (d < minDot) {
      minDot = d;
      index = i;
    }
  }
  const a = vertices[index];
  const b = vertices[(index + 1) % vertices.length];
  return [
    { point: a.clone(), id: index },
    { point: b.clone(), id: (index + 1) % vertices.length },
  ];
}

export function collideCircleCircle(bodyA, bodyB) {
  const a = worldCircle(bodyA);
  const b = worldCircle(bodyB);
  const delta = b.center.sub(a.center);
  const distSq = delta.lengthSq();
  const radiusSum = a.radius + b.radius;
  if (distSq > radiusSum * radiusSum) return null;
  const dist = Math.sqrt(distSq);
  let normal;
  let penetration;
  if (dist < EPS) {
    normal = new V2(1, 0);
    penetration = radiusSum;
  } else {
    normal = delta.scale(1 / dist);
    penetration = radiusSum - dist;
  }
  const point = a.center.addScaled(normal, a.radius - penetration / 2);
  return new Manifold(bodyA, bodyB, normal, penetration, [
    { point, penetration, id: 0 },
  ]);
}

export function collideCirclePolygon(circleBody, polygonBody, flip = false) {
  const circle = worldCircle(circleBody);
  const poly = worldPolygon(polygonBody);
  if (!poly) return null;
  let maxSeparation = -Infinity;
  let faceIndex = 0;
  for (let i = 0; i < poly.normals.length; i++) {
    const separation = poly.normals[i].dot(circle.center.sub(poly.vertices[i]));
    if (separation > circle.radius) return null;
    if (separation > maxSeparation) {
      maxSeparation = separation;
      faceIndex = i;
    }
  }
  const v1 = poly.vertices[faceIndex];
  const v2 = poly.vertices[(faceIndex + 1) % poly.vertices.length];
  const normal = poly.normals[faceIndex];
  let contactPoint;
  let penetration;
  let contactNormal;
  if (maxSeparation < EPS) {
    contactPoint = circle.center.addScaled(normal, -circle.radius);
    penetration = circle.radius - maxSeparation;
    contactNormal = normal.clone();
  } else {
    const edge = v2.sub(v1);
    const along = circle.center.sub(v1).dot(edge);
    if (along <= 0) {
      const delta = circle.center.sub(v1);
      const dist = delta.length();
      if (dist > circle.radius) return null;
      contactNormal = dist < EPS ? normal.clone() : delta.scale(1 / dist);
      penetration = circle.radius - dist;
      contactPoint = v1.clone();
    } else if (along >= edge.lengthSq()) {
      const delta = circle.center.sub(v2);
      const dist = delta.length();
      if (dist > circle.radius) return null;
      contactNormal = dist < EPS ? normal.clone() : delta.scale(1 / dist);
      penetration = circle.radius - dist;
      contactPoint = v2.clone();
    } else {
      contactNormal = normal.clone();
      penetration = circle.radius - maxSeparation;
      contactPoint = circle.center.addScaled(normal, -maxSeparation);
    }
  }
  if (!flip) {
    return new Manifold(circleBody, polygonBody, contactNormal.neg(), penetration, [
      { point: contactPoint, penetration, id: faceIndex },
    ]);
  }
  return new Manifold(polygonBody, circleBody, contactNormal, penetration, [
    { point: contactPoint, penetration, id: faceIndex },
  ]);
}

export function collidePolygonPolygon(bodyA, bodyB) {
  const polyA = worldPolygon(bodyA);
  const polyB = worldPolygon(bodyB);
  if (!polyA || !polyB) return null;
  const sepA = satSeparation(polyA.vertices, polyA.normals, polyB.vertices);
  if (sepA.distance > 0) return null;
  const sepB = satSeparation(polyB.vertices, polyB.normals, polyA.vertices);
  if (sepB.distance > 0) return null;
  let reference;
  let incident;
  let referenceIndex;
  let flip;
  const tolerance = 0.01;
  if (sepB.distance > sepA.distance + tolerance) {
    reference = polyB;
    incident = polyA;
    referenceIndex = sepB.index;
    flip = true;
  } else {
    reference = polyA;
    incident = polyB;
    referenceIndex = sepA.index;
    flip = false;
  }
  const refNormal = reference.normals[referenceIndex];
  const refV1 = reference.vertices[referenceIndex];
  const refV2 = reference.vertices[(referenceIndex + 1) % reference.vertices.length];
  const tangent = refV2.sub(refV1).normalized();
  const refOffset = refNormal.dot(refV1);
  const negSide = -tangent.dot(refV1);
  const posSide = tangent.dot(refV2);
  let clipped = incidentFace(incident.vertices, incident.normals, refNormal);
  clipped = clipSegment(clipped, tangent.neg(), negSide);
  if (clipped.length < 2) return null;
  clipped = clipSegment(clipped, tangent, posSide);
  if (clipped.length < 2) return null;
  const points = [];
  let maxPenetration = 0;
  for (const item of clipped) {
    const separation = refNormal.dot(item.point) - refOffset;
    if (separation <= 0.001) {
      const penetration = Math.max(0, -separation);
      maxPenetration = Math.max(maxPenetration, penetration);
      points.push({
        point: item.point.clone(),
        penetration,
        id: referenceIndex * 100 + item.id,
      });
    }
  }
  if (!points.length) return null;
  const normal = flip ? refNormal.neg() : refNormal.clone();
  return new Manifold(bodyA, bodyB, normal, maxPenetration, points);
}

export function collideAABBAABB(bodyA, bodyB) {
  const a = bodyA.aabb();
  const b = bodyB.aabb();
  if (!a.overlaps(b)) return null;
  const delta = b.center().sub(a.center());
  const overlap = a.overlapAmount(b);
  if (overlap.x <= 0 || overlap.y <= 0) return null;
  let normal;
  let penetration;
  if (overlap.x < overlap.y) {
    normal = new V2(delta.x >= 0 ? 1 : -1, 0);
    penetration = overlap.x;
  } else {
    normal = new V2(0, delta.y >= 0 ? 1 : -1);
    penetration = overlap.y;
  }
  const inter = a.intersection(b);
  const point = inter ? inter.center() : a.center().lerp(b.center(), 0.5);
  const points = [{ point, penetration, id: normal.x !== 0 ? 1 : 2 }];
  if (inter) {
    if (normal.y !== 0) {
      points[0].point = new V2(inter.min.x, point.y);
      points.push({ point: new V2(inter.max.x, point.y), penetration, id: 3 });
    } else {
      points[0].point = new V2(point.x, inter.min.y);
      points.push({ point: new V2(point.x, inter.max.y), penetration, id: 4 });
    }
  }
  return new Manifold(bodyA, bodyB, normal, penetration, points);
}

export function collideCapsuleCircle(capsuleBody, circleBody, flip = false) {
  const shape = capsuleBody.shape;
  const [a, b] = shape.endpoints(capsuleBody.position, capsuleBody.angle);
  const circle = worldCircle(circleBody);
  const closest = V2.closestPointOnSegment(circle.center, a, b);
  const delta = circle.center.sub(closest);
  const dist = delta.length();
  const radiusSum = shape.radius + circle.radius;
  if (dist > radiusSum) return null;
  const normalFromCapsule = dist < EPS
    ? V2.fromAngle(capsuleBody.angle + Math.PI / 2)
    : delta.scale(1 / dist);
  const penetration = radiusSum - dist;
  const point = closest.addScaled(normalFromCapsule, shape.radius - penetration / 2);
  if (!flip) {
    return new Manifold(capsuleBody, circleBody, normalFromCapsule, penetration, [
      { point, penetration, id: 0 },
    ]);
  }
  return new Manifold(circleBody, capsuleBody, normalFromCapsule.neg(), penetration, [
    { point, penetration, id: 0 },
  ]);
}

export function collideCapsuleCapsule(bodyA, bodyB) {
  const [a1, a2] = bodyA.shape.endpoints(bodyA.position, bodyA.angle);
  const [b1, b2] = bodyB.shape.endpoints(bodyB.position, bodyB.angle);
  const candidates = [
    [a1, V2.closestPointOnSegment(a1, b1, b2)],
    [a2, V2.closestPointOnSegment(a2, b1, b2)],
    [V2.closestPointOnSegment(b1, a1, a2), b1],
    [V2.closestPointOnSegment(b2, a1, a2), b2],
  ];
  let best = null;
  for (const [pa, pb] of candidates) {
    const d = pa.distanceSq(pb);
    if (!best || d < best.d) best = { pa, pb, d };
  }
  const dist = Math.sqrt(best.d);
  const radiusSum = bodyA.shape.radius + bodyB.shape.radius;
  if (dist > radiusSum) return null;
  const normal = dist < EPS ? new V2(1, 0) : best.pb.sub(best.pa).scale(1 / dist);
  const penetration = radiusSum - dist;
  const point = best.pa.lerp(best.pb, 0.5);
  return new Manifold(bodyA, bodyB, normal, penetration, [
    { point, penetration, id: 0 },
  ]);
}

export function collide2D(bodyA, bodyB) {
  const typeA = bodyA.shape.type;
  const typeB = bodyB.shape.type;
  if (typeA === 'circle' && typeB === 'circle') return collideCircleCircle(bodyA, bodyB);
  if (typeA === 'circle' && typeB === 'capsule') return collideCapsuleCircle(bodyB, bodyA, true);
  if (typeA === 'capsule' && typeB === 'circle') return collideCapsuleCircle(bodyA, bodyB, false);
  if (typeA === 'capsule' && typeB === 'capsule') return collideCapsuleCapsule(bodyA, bodyB);
  if (typeA === 'aabb' && typeB === 'aabb'
    && Math.abs(bodyA.angle) < EPS && Math.abs(bodyB.angle) < EPS) {
    return collideAABBAABB(bodyA, bodyB);
  }
  if (typeA === 'circle') return collideCirclePolygon(bodyA, bodyB, false);
  if (typeB === 'circle') return collideCirclePolygon(bodyB, bodyA, true);
  return collidePolygonPolygon(bodyA, bodyB);
}

export function testOverlap2D(bodyA, bodyB) {
  return collide2D(bodyA, bodyB) !== null;
}
export function separation2D(bodyA, bodyB) {
  const manifold = collide2D(bodyA, bodyB);
  if (manifold) return -manifold.penetration;
  const polyA = worldPolygon(bodyA);
  const polyB = worldPolygon(bodyB);
  if (polyA && polyB) {
    const a = satSeparation(polyA.vertices, polyA.normals, polyB.vertices).distance;
    const b = satSeparation(polyB.vertices, polyB.normals, polyA.vertices).distance;
    return Math.max(a, b);
  }
  const dist = bodyA.position.distance(bodyB.position);
  return dist - bodyA.boundingRadius() - bodyB.boundingRadius();
}
export function closestPoints2D(bodyA, bodyB) {
  const polyA = worldPolygon(bodyA);
  const polyB = worldPolygon(bodyB);
  if (bodyA.shape.type === 'circle' && bodyB.shape.type === 'circle') {
    const a = worldCircle(bodyA);
    const b = worldCircle(bodyB);
    const dir = b.center.sub(a.center).normalized();
    return {
      pointA: a.center.addScaled(dir, a.radius),
      pointB: b.center.addScaled(dir, -b.radius),
      distance: Math.max(0, a.center.distance(b.center) - a.radius - b.radius),
    };
  }
  if (polyA && polyB) {
    let best = null;
    const consider = (pa, pb) => {
      const d = pa.distanceSq(pb);
      if (!best || d < best.d) best = { pointA: pa, pointB: pb, d };
    };
    for (const p of polyA.vertices) {
      for (let i = 0; i < polyB.vertices.length; i++) {
        const q = V2.closestPointOnSegment(
          p,
          polyB.vertices[i],
          polyB.vertices[(i + 1) % polyB.vertices.length],
        );
        consider(p.clone(), q);
      }
    }
    for (const p of polyB.vertices) {
      for (let i = 0; i < polyA.vertices.length; i++) {
        const q = V2.closestPointOnSegment(
          p,
          polyA.vertices[i],
          polyA.vertices[(i + 1) % polyA.vertices.length],
        );
        consider(q, p.clone());
      }
    }
    return { pointA: best.pointA, pointB: best.pointB, distance: Math.sqrt(best.d) };
  }
  return {
    pointA: bodyA.position.clone(),
    pointB: bodyB.position.clone(),
    distance: bodyA.position.distance(bodyB.position),
  };
}

export class Manifold3 {
  constructor(a, b, normal, penetration, points) {
    this.a = a;
    this.b = b;
    this.normal = normal;
    this.penetration = penetration;
    this.points = points;
  }
}
export function worldSphere(body) {
  return { center: body.worldPoint(body.shape.offset ?? new V3()), radius: body.shape.radius };
}
export function boxAxes(body) {
  const m = body.orientation.toMat3();
  return [m.column(0).normalized(), m.column(1).normalized(), m.column(2).normalized()];
}
export function boxCenter(body) {
  return body.worldPoint(body.shape.offset ?? new V3());
}
export function collideSphereSphere(bodyA, bodyB) {
  const a = worldSphere(bodyA);
  const b = worldSphere(bodyB);
  const delta = b.center.sub(a.center);
  const radiusSum = a.radius + b.radius;
  const distSq = delta.lengthSq();
  if (distSq > radiusSum * radiusSum) return null;
  const dist = Math.sqrt(distSq);
  const normal = dist < EPS ? new V3(1, 0, 0) : delta.scale(1 / dist);
  const penetration = radiusSum - dist;
  const point = a.center.addScaled(normal, a.radius - penetration / 2);
  return new Manifold3(bodyA, bodyB, normal, penetration, [{ point, penetration, id: 0 }]);
}
export function collideSphereBox(sphereBody, boxBody, flip = false) {
  const sphere = worldSphere(sphereBody);
  const local = boxBody.localPoint(sphere.center);
  const half = boxBody.shape.half;
  const offset = boxBody.shape.offset ?? new V3();
  const q = local.sub(offset);
  const clamped = new V3(
    clamp(q.x, -half.x, half.x),
    clamp(q.y, -half.y, half.y),
    clamp(q.z, -half.z, half.z),
  );
  const inside = Math.abs(q.x) <= half.x && Math.abs(q.y) <= half.y && Math.abs(q.z) <= half.z;
  let localNormal;
  let penetration;
  let localPoint;
  if (inside) {
    const distances = [
      half.x - Math.abs(q.x),
      half.y - Math.abs(q.y),
      half.z - Math.abs(q.z),
    ];
    let axis = 0;
    if (distances[1] < distances[axis]) axis = 1;
    if (distances[2] < distances[axis]) axis = 2;
    localNormal = new V3();
    localNormal.setComponent(axis, q.component(axis) >= 0 ? 1 : -1);
    penetration = sphere.radius + distances[axis];
    localPoint = q.clone();
    localPoint.setComponent(axis, localNormal.component(axis) * half.component(axis));
  } else {
    const delta = q.sub(clamped);
    const dist = delta.length();
    if (dist > sphere.radius) return null;
    localNormal = dist < EPS ? new V3(0, 1, 0) : delta.scale(1 / dist);
    penetration = sphere.radius - dist;
    localPoint = clamped;
  }
  const normal = boxBody.worldDirection(localNormal).normalized();
  const point = boxBody.worldPoint(localPoint.add(offset));
  if (!flip) {
    return new Manifold3(sphereBody, boxBody, normal.neg(), penetration, [
      { point, penetration, id: 0 },
    ]);
  }
  return new Manifold3(boxBody, sphereBody, normal, penetration, [
    { point, penetration, id: 0 },
  ]);
}
function projectBox(center, axes, half, axis) {
  const radius = half.x * Math.abs(axis.dot(axes[0]))
    + half.y * Math.abs(axis.dot(axes[1]))
    + half.z * Math.abs(axis.dot(axes[2]));
  const middle = center.dot(axis);
  return [middle - radius, middle + radius];
}
export function collideBoxBox(bodyA, bodyB) {
  const centerA = boxCenter(bodyA);
  const centerB = boxCenter(bodyB);
  const axesA = boxAxes(bodyA);
  const axesB = boxAxes(bodyB);
  const candidateAxes = [];
  for (const axis of axesA) candidateAxes.push(axis);
  for (const axis of axesB) candidateAxes.push(axis);
  for (const a of axesA) {
    for (const b of axesB) {
      const cross = a.cross(b);
      if (cross.lengthSq() > 1e-8) candidateAxes.push(cross.normalized());
    }
  }
  let minOverlap = Infinity;
  let bestAxis = new V3(1, 0, 0);
  const delta = centerB.sub(centerA);
  for (const axis of candidateAxes) {
    const [minA, maxA] = projectBox(centerA, axesA, bodyA.shape.half, axis);
    const [minB, maxB] = projectBox(centerB, axesB, bodyB.shape.half, axis);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxis = axis.clone();
      if (bestAxis.dot(delta) < 0) bestAxis = bestAxis.neg();
    }
  }
  const points = [];
  const cornersA = bodyA.shape.localCorners().map((c) => bodyA.worldPoint(c));
  const cornersB = bodyB.shape.localCorners().map((c) => bodyB.worldPoint(c));
  cornersA.forEach((corner, index) => {
    if (bodyB.containsPoint(corner)) {
      points.push({ point: corner, penetration: minOverlap, id: index });
    }
  });
  cornersB.forEach((corner, index) => {
    if (bodyA.containsPoint(corner)) {
      points.push({ point: corner, penetration: minOverlap, id: 100 + index });
    }
  });
  if (!points.length) {
    const supportA = bodyA.supportWorld(bestAxis);
    const supportB = bodyB.supportWorld(bestAxis.neg());
    const midpoint = centerA.lerp(centerB, 0.5);
    const point = supportA.lerp(supportB, 0.5);
    const toMid = midpoint.sub(point);
    const projected = point.add(toMid.sub(bestAxis.scale(toMid.dot(bestAxis))));
    points.push({ point: projected, penetration: minOverlap, id: 0 });
  }
  const deduped = [];
  for (const point of points) {
    if (!deduped.some((other) => other.point.distanceSq(point.point) < 1e-8)) {
      deduped.push(point);
    }
  }
  return new Manifold3(bodyA, bodyB, bestAxis, minOverlap, deduped.slice(0, 8));
}
export function collide3D(bodyA, bodyB) {
  const typeA = bodyA.shape.type;
  const typeB = bodyB.shape.type;
  if (typeA === 'sphere' && typeB === 'sphere') return collideSphereSphere(bodyA, bodyB);
  if (typeA === 'sphere' && typeB === 'box3') return collideSphereBox(bodyA, bodyB, false);
  if (typeA === 'box3' && typeB === 'sphere') return collideSphereBox(bodyB, bodyA, true);
  if (typeA === 'box3' && typeB === 'box3') return collideBoxBox(bodyA, bodyB);
  const dist = bodyA.position.distance(bodyB.position);
  const radiusSum = bodyA.boundingRadius() + bodyB.boundingRadius();
  if (dist > radiusSum) return null;
  const normal = dist < EPS ? new V3(1, 0, 0) : bodyB.position.sub(bodyA.position).scale(1 / dist);
  const penetration = radiusSum - dist;
  const point = bodyA.position.lerp(bodyB.position, 0.5);
  return new Manifold3(bodyA, bodyB, normal, penetration, [{ point, penetration, id: 0 }]);
}
export function gjkSupport(body, direction) {
  return body.supportWorld(direction);
}
export function minkowskiSupport(bodyA, bodyB, direction) {
  return gjkSupport(bodyA, direction).sub(gjkSupport(bodyB, direction.neg()));
}
export function gjkIntersect2D(bodyA, bodyB, maxIterations = 32) {
  let direction = bodyB.position.sub(bodyA.position);
  if (direction.lengthSq() < EPS) direction = new V2(1, 0);
  const simplex = [minkowskiSupport(bodyA, bodyB, direction)];
  direction = simplex[0].neg();
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    if (direction.lengthSq() < EPS) return true;
    const point = minkowskiSupport(bodyA, bodyB, direction);
    if (point.dot(direction) < 0) return false;
    simplex.push(point);
    if (simplex.length === 2) {
      const a = simplex[1];
      const b = simplex[0];
      const ab = b.sub(a);
      const ao = a.neg();
      direction = V2.triple(ab, ao, ab);
      if (direction.lengthSq() < EPS) direction = ab.perp();
    } else if (simplex.length === 3) {
      const a = simplex[2];
      const b = simplex[1];
      const c = simplex[0];
      const ab = b.sub(a);
      const ac = c.sub(a);
      const ao = a.neg();
      const abPerp = V2.triple(ac, ab, ab);
      const acPerp = V2.triple(ab, ac, ac);
      if (abPerp.dot(ao) > 0) {
        simplex.splice(0, 1);
        direction = abPerp;
      } else if (acPerp.dot(ao) > 0) {
        simplex.splice(1, 1);
        direction = acPerp;
      } else {
        return true;
      }
    }
  }
  return false;
}
