import { Vec3, clamp } from './vec.mjs';
export class SphereCollider {
  constructor(center, radius, options = {}) {
    this.kind = 'sphere';
    this.center = center.clone();
    this.radius = radius;
    this.restitution = options.restitution ?? 0.25;
    this.friction = options.friction ?? 0.7;
    this.id = options.id || null;
  }
}
export class BoxCollider {
  constructor(center, halfExtents, options = {}) {
    this.kind = 'box';
    this.center = center.clone();
    this.halfExtents = halfExtents.clone();
    this.yaw = options.yaw ?? 0;
    this.restitution = options.restitution ?? 0.2;
    this.friction = options.friction ?? 0.75;
    this.id = options.id || null;
  }
  corners() {
    const hx = this.halfExtents.x;
    const hy = this.halfExtents.y;
    const hz = this.halfExtents.z;
    const local = [
      new Vec3(-hx, -hy, -hz), new Vec3(hx, -hy, -hz),
      new Vec3(-hx, hy, -hz), new Vec3(hx, hy, -hz),
      new Vec3(-hx, -hy, hz), new Vec3(hx, -hy, hz),
      new Vec3(-hx, hy, hz), new Vec3(hx, hy, hz),
    ];
    return local.map((p) => this.center.add(p.rotateY(this.yaw)));
  }
  toLocal(worldPoint) {
    return worldPoint.sub(this.center).rotateY(-this.yaw);
  }
  toWorld(localPoint) {
    return this.center.add(localPoint.rotateY(this.yaw));
  }
  closestPoint(worldPoint) {
    const local = this.toLocal(worldPoint);
    const clamped = new Vec3(
      clamp(local.x, -this.halfExtents.x, this.halfExtents.x),
      clamp(local.y, -this.halfExtents.y, this.halfExtents.y),
      clamp(local.z, -this.halfExtents.z, this.halfExtents.z),
    );
    return this.toWorld(clamped);
  }
  containsPoint(worldPoint) {
    const local = this.toLocal(worldPoint);
    return Math.abs(local.x) <= this.halfExtents.x
      && Math.abs(local.y) <= this.halfExtents.y
      && Math.abs(local.z) <= this.halfExtents.z;
  }
}
export class WallCollider {
  constructor(point, normal, options = {}) {
    this.kind = 'wall';
    this.point = point.clone();
    this.normal = normal.normalized();
    this.restitution = options.restitution ?? 0.3;
    this.friction = options.friction ?? 0.6;
    this.id = options.id || null;
  }
}
export function sphereVsSphere(centerA, radiusA, centerB, radiusB) {
  const delta = centerA.sub(centerB);
  const dist = delta.length();
  const radiusSum = radiusA + radiusB;
  if (dist >= radiusSum) return null;
  const normal = dist > 1e-9 ? delta.scale(1 / dist) : new Vec3(1, 0, 0);
  return { normal, penetration: radiusSum - dist, point: centerB.add(normal.scale(radiusB)) };
}
export function sphereVsBox(center, radius, box) {
  const local = box.toLocal(center);
  const hx = box.halfExtents.x;
  const hy = box.halfExtents.y;
  const hz = box.halfExtents.z;
  const clamped = new Vec3(clamp(local.x, -hx, hx), clamp(local.y, -hy, hy), clamp(local.z, -hz, hz));
  const inside = clamped.equals(local, 1e-9);
  if (inside) {
    const distances = [
      { axis: 'x', value: hx - Math.abs(local.x), dir: Math.sign(local.x) || 1 },
      { axis: 'y', value: hy - Math.abs(local.y), dir: Math.sign(local.y) || 1 },
      { axis: 'z', value: hz - Math.abs(local.z), dir: Math.sign(local.z) || 1 },
    ];
    distances.sort((a, b) => a.value - b.value);
    const nearest = distances[0];
    const localNormal = new Vec3(0, 0, 0);
    localNormal[nearest.axis] = nearest.dir;
    const worldNormal = localNormal.rotateY(box.yaw);
    return {
      normal: worldNormal,
      penetration: nearest.value + radius,
      point: center.sub(worldNormal.scale(radius)),
    };
  }
  const closestWorld = box.toWorld(clamped);
  const delta = center.sub(closestWorld);
  const dist = delta.length();
  if (dist >= radius) return null;
  const normal = dist > 1e-9 ? delta.scale(1 / dist) : Vec3.up();
  return { normal, penetration: radius - dist, point: closestWorld };
}
export function sphereVsWall(center, radius, wall) {
  const signedDistance = center.sub(wall.point).dot(wall.normal);
  if (signedDistance >= radius) return null;
  return {
    normal: wall.normal.clone(),
    penetration: radius - signedDistance,
    point: center.sub(wall.normal.scale(radius)),
  };
}
export function chassisSpheres(body, dimensions) {
  const hx = dimensions.x / 2 - 0.18;
  const hz = dimensions.z / 2 - 0.35;
  const radius = Math.min(dimensions.x, dimensions.y) * 0.52;
  const locals = [
    new Vec3(-hx, 0, hz), new Vec3(hx, 0, hz),
    new Vec3(-hx, 0, -hz), new Vec3(hx, 0, -hz),
    new Vec3(0, 0, hz), new Vec3(0, 0, -hz),
    new Vec3(-hx, 0, 0), new Vec3(hx, 0, 0),
  ];
  return locals.map((local) => ({
    local,
    center: body.localToWorld(local),
    radius,
  }));
}
export class CollisionWorld {
  constructor(options = {}) {
    this.colliders = [];
    this.events = [];
    this.maxEvents = options.maxEvents ?? 128;
    this.damageScale = options.damageScale ?? 1;
  }
  addSphere(center, radius, options) {
    const collider = new SphereCollider(center, radius, options);
    this.colliders.push(collider);
    return collider;
  }
  addBox(center, halfExtents, options) {
    const collider = new BoxCollider(center, halfExtents, options);
    this.colliders.push(collider);
    return collider;
  }
  addWall(point, normal, options) {
    const collider = new WallCollider(point, normal, options);
    this.colliders.push(collider);
    return collider;
  }
  addBarrierRun(start, end, height = 1, thickness = 0.4) {
    const direction = end.sub(start);
    const length = direction.lengthXZ();
    const center = start.add(end).scale(0.5);
    center.y = start.y + height / 2;
    const yaw = Math.atan2(direction.x, direction.z);
    return this.addBox(center, new Vec3(thickness / 2, height / 2, length / 2), { yaw });
  }
  remove(collider) {
    const index = this.colliders.indexOf(collider);
    if (index >= 0) this.colliders.splice(index, 1);
  }
  clear() {
    this.colliders.length = 0;
    this.events.length = 0;
  }
  collideBody(body, dimensions, dt) {
    const spheres = chassisSpheres(body, dimensions);
    const contacts = [];
    for (const sphere of spheres) {
      for (const collider of this.colliders) {
        let hit = null;
        if (collider.kind === 'sphere') {
          hit = sphereVsSphere(sphere.center, sphere.radius, collider.center, collider.radius);
        } else if (collider.kind === 'box') {
          hit = sphereVsBox(sphere.center, sphere.radius, collider);
        } else if (collider.kind === 'wall') {
          hit = sphereVsWall(sphere.center, sphere.radius, collider);
        }
        if (!hit) continue;
        const contact = this.resolveContact(body, hit, collider, dt);
        if (contact) contacts.push(contact);
      }
    }
    return contacts;
  }
  resolveContact(body, hit, collider, dt) {
    const normal = hit.normal.normalized();
    const point = hit.point;
    const pointVelocity = body.velocityAtPoint(point);
    const normalVelocity = pointVelocity.dot(normal);
    const positionalCorrection = normal.scale(Math.min(hit.penetration, 0.6) * 0.85);
    body.position.addInPlace(positionalCorrection);
    let impulseMagnitude = 0;
    let frictionImpulse = Vec3.zero();
    if (normalVelocity < 0) {
      const effectiveMass = body.effectiveMassAtPoint(point, normal);
      const restitution = collider.restitution ?? 0.25;
      const targetVelocity = -normalVelocity * restitution;
      impulseMagnitude = effectiveMass * (targetVelocity - normalVelocity);
      const impulse = normal.scale(impulseMagnitude);
      body.applyImpulseAtPoint(impulse, point);
      const tangentVelocity = pointVelocity.sub(normal.scale(normalVelocity));
      const tangentSpeed = tangentVelocity.length();
      if (tangentSpeed > 0.01) {
        const tangentDir = tangentVelocity.scale(1 / tangentSpeed);
        const frictionMass = body.effectiveMassAtPoint(point, tangentDir);
        const maxFriction = impulseMagnitude * (collider.friction ?? 0.7);
        const frictionMagnitude = Math.min(frictionMass * tangentSpeed, maxFriction);
        frictionImpulse = tangentDir.scale(-frictionMagnitude);
        body.applyImpulseAtPoint(frictionImpulse, point);
      }
    } else {
      const pushMass = body.effectiveMassAtPoint(point, normal);
      impulseMagnitude = pushMass * Math.min(2, hit.penetration * 8);
      body.applyImpulseAtPoint(normal.scale(impulseMagnitude * dt * 12), point);
    }
    const impactSpeed = Math.max(0, -normalVelocity);
    const damage = this.estimateDamage(impactSpeed, impulseMagnitude, body.mass);
    const event = {
      colliderId: collider.id,
      kind: collider.kind,
      point: point.clone(),
      normal: normal.clone(),
      penetration: hit.penetration,
      impactSpeed,
      impulse: impulseMagnitude,
      frictionImpulse: frictionImpulse.length(),
      damage,
    };
    this.events.push(event);
    if (this.events.length > this.maxEvents) this.events.shift();
    return event;
  }
  estimateDamage(impactSpeed, impulse, mass) {
    const energy = 0.5 * mass * impactSpeed * impactSpeed;
    const normalized = energy / Math.max(1, mass) / 220;
    return clamp(normalized * this.damageScale, 0, 1);
  }
  raycast(origin, direction, maxDistance) {
    const dir = direction.normalized();
    let best = null;
    for (const collider of this.colliders) {
      let hit = null;
      if (collider.kind === 'sphere') hit = rayVsSphere(origin, dir, collider);
      if (collider.kind === 'box') hit = rayVsBox(origin, dir, collider);
      if (collider.kind === 'wall') hit = rayVsWall(origin, dir, collider);
      if (hit && hit.distance <= maxDistance) {
        if (!best || hit.distance < best.distance) best = { ...hit, collider };
      }
    }
    return best;
  }
  drainEvents() {
    const drained = this.events.slice();
    this.events.length = 0;
    return drained;
  }
}
export function rayVsSphere(origin, direction, sphere) {
  const oc = origin.sub(sphere.center);
  const b = oc.dot(direction);
  const c = oc.lengthSq() - sphere.radius * sphere.radius;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const sqrtDisc = Math.sqrt(discriminant);
  let t = -b - sqrtDisc;
  if (t < 0) t = -b + sqrtDisc;
  if (t < 0) return null;
  const point = origin.addScaled(direction, t);
  const normal = point.sub(sphere.center).normalized();
  return { distance: t, point, normal };
}
export function rayVsBox(origin, direction, box) {
  const localOrigin = box.toLocal(origin);
  const localDir = direction.rotateY(-box.yaw);
  const half = box.halfExtents;
  let tMin = -Infinity;
  let tMax = Infinity;
  let hitAxis = 'x';
  let hitSign = 1;
  for (const axis of ['x', 'y', 'z']) {
    const o = localOrigin[axis];
    const d = localDir[axis];
    const h = half[axis];
    if (Math.abs(d) < 1e-9) {
      if (o < -h || o > h) return null;
      continue;
    }
    let t1 = (-h - o) / d;
    let t2 = (h - o) / d;
    let signForT1 = -1;
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp;
      signForT1 = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitAxis = axis;
      hitSign = signForT1;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  const t = tMin >= 0 ? tMin : tMax;
  const point = origin.addScaled(direction, t);
  const localNormal = new Vec3(0, 0, 0);
  localNormal[hitAxis] = hitSign;
  return { distance: t, point, normal: localNormal.rotateY(box.yaw) };
}
export function rayVsWall(origin, direction, wall) {
  const denom = direction.dot(wall.normal);
  if (Math.abs(denom) < 1e-9) return null;
  const t = wall.point.sub(origin).dot(wall.normal) / denom;
  if (t < 0) return null;
  return {
    distance: t,
    point: origin.addScaled(direction, t),
    normal: wall.normal.clone(),
  };
}
export function vehicleVsVehicle(bodyA, dimsA, bodyB, dimsB) {
  const spheresA = chassisSpheres(bodyA, dimsA);
  const spheresB = chassisSpheres(bodyB, dimsB);
  const contacts = [];
  for (const a of spheresA) {
    for (const b of spheresB) {
      const hit = sphereVsSphere(a.center, a.radius, b.center, b.radius);
      if (!hit) continue;
      const relativeVelocity = bodyA.velocityAtPoint(hit.point)
        .sub(bodyB.velocityAtPoint(hit.point));
      const normalVelocity = relativeVelocity.dot(hit.normal);
      if (normalVelocity >= 0) continue;
      const massA = bodyA.effectiveMassAtPoint(hit.point, hit.normal);
      const massB = bodyB.effectiveMassAtPoint(hit.point, hit.normal.negate());
      const reducedMass = 1 / (1 / massA + 1 / massB);
      const impulseMag = -normalVelocity * 1.25 * reducedMass;
      const impulse = hit.normal.scale(impulseMag);
      bodyA.applyImpulseAtPoint(impulse, hit.point);
      bodyB.applyImpulseAtPoint(impulse.negate(), hit.point);
      const correction = hit.normal.scale(hit.penetration * 0.4);
      bodyA.position.addInPlace(correction);
      bodyB.position.subInPlace(correction);
      contacts.push({ point: hit.point, normal: hit.normal, impulse: impulseMag });
    }
  }
  return contacts;
}
