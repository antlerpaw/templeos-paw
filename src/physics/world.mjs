import { V2, V3, EPS, clamp } from './vec.mjs';
import { AABB, PolygonShape, clipPolygonHalfPlane, polygonSignedArea, polygonCentroid, circleSegmentArea, shapeToPolygon } from './shapes.mjs';
import { RigidBody2D } from './body.mjs';
import { chooseBroadphase, SpatialHash3D, pairKey } from './broadphase.mjs';
import { collide2D, collide3D, worldPolygon, worldCircle } from './narrowphase.mjs';
import { ImpulseSolver2D, ImpulseSolver3D, totalKineticEnergy2D, totalMomentum2D, totalKineticEnergy3D, totalMomentum3D } from './solver.mjs';
import { raycastAll2D, raycastClosest2D, raycastAll3D, raycastClosest3D, sweepBodyVsBodies } from './raycast.mjs';

export class BuoyancyZone {
  constructor(options = {}) {
    this.surfaceY = options.surfaceY ?? 0;
    this.density = options.density ?? 1;
    this.linearDrag = options.linearDrag ?? 0.5;
    this.angularDrag = options.angularDrag ?? 0.5;
    this.flow = options.flow ? options.flow.clone() : new V2();
    this.bounds = options.bounds ?? null;
    this.gravityMagnitude = options.gravityMagnitude ?? 9.81;
  }
  contains(point) {
    if (!this.bounds) return point.y <= this.surfaceY;
    return this.bounds.containsPoint(point) && point.y <= this.surfaceY;
  }
  submergedPolygon(body) {
    const poly = worldPolygon(body);
    if (!poly) return null;
    let vertices = poly.vertices;
    if (this.bounds) {
      vertices = clipPolygonHalfPlane(vertices, new V2(-1, 0), -this.bounds.min.x);
      vertices = clipPolygonHalfPlane(vertices, new V2(1, 0), this.bounds.max.x);
      vertices = clipPolygonHalfPlane(vertices, new V2(0, -1), -this.bounds.min.y);
    }
    return clipPolygonHalfPlane(vertices, new V2(0, 1), this.surfaceY);
  }
  submergedArea(body) {
    if (body.shape.type === 'circle') {
      const circle = worldCircle(body);
      if (this.bounds && !this.bounds.containsPoint(circle.center)) {
        if (!body.aabb().overlaps(this.bounds)) return 0;
      }
      const depth = this.surfaceY - (circle.center.y - circle.radius);
      return circleSegmentArea(circle.radius, depth);
    }
    const clipped = this.submergedPolygon(body);
    if (!clipped || clipped.length < 3) return 0;
    return Math.abs(polygonSignedArea(clipped));
  }
  submergedFraction(body) {
    const total = body.shape.area ? body.shape.area() : 0;
    if (total <= EPS) return 0;
    return clamp(this.submergedArea(body) / total, 0, 1);
  }
  centerOfBuoyancy(body) {
    if (body.shape.type === 'circle') {
      const circle = worldCircle(body);
      const depth = clamp(this.surfaceY - (circle.center.y - circle.radius), 0, circle.radius * 2);
      const y = circle.center.y - circle.radius + depth / 2;
      return new V2(circle.center.x, Math.min(y, this.surfaceY));
    }
    const clipped = this.submergedPolygon(body);
    if (!clipped || clipped.length < 3) return body.position.clone();
    return polygonCentroid(clipped);
  }
  apply(body, dt) {
    if (!body.isDynamic || body.sleeping) return 0;
    const area = this.submergedArea(body);
    if (area <= EPS) return 0;
    const center = this.centerOfBuoyancy(body);
    const forceMagnitude = this.density * area * this.gravityMagnitude;
    body.applyForce(new V2(0, forceMagnitude), center);
    const fraction = this.submergedFraction(body);
    const relativeVelocity = body.velocity.sub(this.flow);
    const dragForce = relativeVelocity.scale(-this.linearDrag * fraction * body.mass);
    body.applyForce(dragForce, center);
    body.applyTorque(-this.angularDrag * fraction * body.inertia * body.angularVelocity);
    return area;
  }
}

export class World2D {
  constructor(options = {}) {
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.bodies = [];
    this.joints = [];
    this.fixedDt = options.fixedDt ?? 1 / 60;
    this.accumulator = 0;
    this.time = 0;
    this.stepCount = 0;
    this.maxSubSteps = options.maxSubSteps ?? 8;
    this.broadphase = chooseBroadphase(options.broadphase ?? 'hash', options.cellSize ?? 2);
    this.solver = new ImpulseSolver2D(options.solver ?? {});
    this.buoyancyZones = [];
    this.contactListeners = [];
    this.previousContactKeys = new Set();
    this.currentManifolds = [];
    this.enableSleep = options.enableSleep ?? true;
    this.enableCCD = options.enableCCD ?? true;
    this.ccdSpeedThreshold = options.ccdSpeedThreshold ?? 8;
    this.positionIterations = options.positionIterations ?? this.solver.positionIterations;
    this.stats = { pairs: 0, contacts: 0, steps: 0, ccdHits: 0 };
  }
  addBody(body) {
    if (!this.bodies.includes(body)) this.bodies.push(body);
    this.bodies.sort((a, b) => a.id - b.id);
    return body;
  }
  removeBody(body) {
    const index = this.bodies.indexOf(body);
    if (index >= 0) this.bodies.splice(index, 1);
    this.joints = this.joints.filter((joint) => !joint.involves(body));
    return body;
  }
  addJoint(joint) {
    if (!this.joints.includes(joint)) this.joints.push(joint);
    return joint;
  }
  removeJoint(joint) {
    const index = this.joints.indexOf(joint);
    if (index >= 0) this.joints.splice(index, 1);
    return joint;
  }
  addBuoyancyZone(zone) {
    this.buoyancyZones.push(zone);
    return zone;
  }
  onContact(listener) {
    this.contactListeners.push(listener);
    return () => {
      const index = this.contactListeners.indexOf(listener);
      if (index >= 0) this.contactListeners.splice(index, 1);
    };
  }
  clear() {
    this.bodies.length = 0;
    this.joints.length = 0;
    this.buoyancyZones.length = 0;
    this.previousContactKeys.clear();
    this.solver.clearCache();
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
  }
  bodyById(id) {
    return this.bodies.find((body) => body.id === id) ?? null;
  }
  applyBuoyancy(dt) {
    for (const zone of this.buoyancyZones) {
      zone.gravityMagnitude = Math.abs(this.gravity.y) || zone.gravityMagnitude;
      for (const body of this.bodies) zone.apply(body, dt);
    }
  }
  applyJointForces() {
    for (const joint of this.joints) {
      if (!joint.broken && typeof joint.applyForces === 'function') joint.applyForces();
    }
  }
  jointConnectedPairs() {
    const blocked = new Set();
    for (const joint of this.joints) {
      if (!joint.collideConnected) blocked.add(pairKey(joint.a, joint.b));
    }
    return blocked;
  }
  findManifolds() {
    this.broadphase.rebuild(this.bodies, 0.01);
    const pairs = this.broadphase.pairs();
    const blocked = this.jointConnectedPairs();
    const manifolds = [];
    for (const [a, b] of pairs) {
      if (blocked.has(pairKey(a, b))) continue;
      const manifold = collide2D(a, b);
      if (manifold) manifolds.push(manifold);
    }
    manifolds.sort((x, y) => (x.a.id - y.a.id) || (x.b.id - y.b.id));
    this.stats.pairs = pairs.length;
    this.stats.contacts = manifolds.length;
    return manifolds;
  }
  emitContactEvents(manifolds) {
    const currentKeys = new Set();
    for (const manifold of manifolds) {
      const key = pairKey(manifold.a, manifold.b);
      currentKeys.add(key);
      const phase = this.previousContactKeys.has(key) ? 'persist' : 'begin';
      for (const listener of this.contactListeners) listener({ phase, manifold });
      if (manifold.a.onCollision) manifold.a.onCollision(manifold.b, manifold, phase);
      if (manifold.b.onCollision) manifold.b.onCollision(manifold.a, manifold, phase);
    }
    for (const key of this.previousContactKeys) {
      if (currentKeys.has(key)) continue;
      const [aId, bId] = key.split(':').map(Number);
      const a = this.bodyById(aId);
      const b = this.bodyById(bId);
      if (!a || !b) continue;
      for (const listener of this.contactListeners) {
        listener({ phase: 'end', manifold: null, a, b });
      }
    }
    this.previousContactKeys = currentKeys;
  }
  performCCD(dt) {
    if (!this.enableCCD) return 0;
    let hits = 0;
    for (const body of this.bodies) {
      if (!body.isDynamic || body.sleeping) continue;
      const speed = body.velocity.length();
      const radius = Math.max(body.boundingRadius(), 0.01);
      const displacement = body.velocity.scale(dt);
      const needsCCD = body.isBullet || speed * dt > radius * 0.5 || speed > this.ccdSpeedThreshold;
      if (!needsCCD) continue;
      const hit = sweepBodyVsBodies(body, displacement, this.bodies);
      if (!hit) continue;
      if (hit.fraction >= 1) continue;
      const safeFraction = Math.max(0, hit.fraction - 0.001);
      body.position.addScaledEq(displacement, safeFraction);
      const vn = body.velocity.dot(hit.normal);
      if (vn < 0) {
        const restitution = Math.max(body.restitution, hit.body.restitution);
        const impulseMagnitude = -(1 + restitution) * vn * body.mass;
        const contactPoint = hit.point;
        body.applyImpulse(hit.normal.scale(impulseMagnitude), contactPoint);
        const tangent = hit.normal.perp();
        const vt = body.velocity.dot(tangent);
        const friction = Math.sqrt(body.friction * hit.body.friction);
        const frictionImpulse = clamp(
          -vt * body.mass,
          -friction * Math.abs(impulseMagnitude),
          friction * Math.abs(impulseMagnitude),
        );
        body.applyImpulse(tangent.scale(frictionImpulse), contactPoint);
      }
      body.ccdHandledStep = this.stepCount;
      hits++;
      this.stats.ccdHits++;
    }
    return hits;
  }
  stepFixed(dt = this.fixedDt) {
    if (!(dt > 0)) throw new Error('dt must be positive');
    this.applyBuoyancy(dt);
    this.applyJointForces();
    for (const body of this.bodies) body.integrateForces(dt, this.gravity);
    const ccdBodies = new Set();
    if (this.enableCCD) {
      for (const body of this.bodies) {
        if (body.isDynamic && !body.sleeping && (body.isBullet
          || body.velocity.length() * dt > body.boundingRadius() * 0.5)) {
          ccdBodies.add(body.id);
        }
      }
    }
    this.performCCD(dt);
    for (const body of this.bodies) {
      if (ccdBodies.has(body.id) && body.ccdHandledStep === this.stepCount) {
        body.previousPosition.copy(body.position);
        body.previousAngle = body.angle;
        body.angle += body.angularVelocity * dt;
      } else {
        body.integrateVelocity(dt);
      }
    }
    const manifolds = this.findManifolds();
    this.currentManifolds = manifolds;
    const activeJoints = this.joints.filter((joint) => !joint.broken);
    this.solver.solve(dt, manifolds, activeJoints);
    for (let i = 0; i < this.positionIterations; i++) {
      for (const joint of activeJoints) {
        if (typeof joint.solvePosition === 'function') joint.solvePosition();
      }
      for (const contact of this.solver.contacts) {
        contact.solvePosition({ percent: 0.8 / this.positionIterations, slop: this.solver.slop });
      }
    }
    this.joints = this.joints.filter((joint) => !joint.broken);
    this.emitContactEvents(manifolds);
    if (this.enableSleep) {
      for (const body of this.bodies) {
        if (!body.allowSleep) continue;
        const inContact = manifolds.some((m) => m.a === body || m.b === body);
        if (inContact || this.gravity.lengthSq() < EPS) body.updateSleep(dt);
        else body.sleepTime = 0;
      }
    }
    this.time += dt;
    this.stepCount++;
    this.stats.steps++;
    return manifolds;
  }
  step(frameDt) {
    if (frameDt < 0) throw new Error('frame dt cannot be negative');
    this.accumulator += Math.min(frameDt, this.fixedDt * this.maxSubSteps);
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
      this.stepFixed(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === this.maxSubSteps) this.accumulator = 0;
    return steps;
  }
  interpolationAlpha() {
    return clamp(this.accumulator / this.fixedDt, 0, 1);
  }
  raycast(origin, direction, maxDistance = Infinity, filter = null) {
    return raycastClosest2D(this.bodies, origin, direction, maxDistance, filter);
  }
  raycastAll(origin, direction, maxDistance = Infinity, filter = null) {
    return raycastAll2D(this.bodies, origin, direction, maxDistance, filter);
  }
  queryAABB(box) {
    this.broadphase.rebuild(this.bodies, 0);
    if (typeof this.broadphase.queryAABB === 'function') {
      return this.broadphase.queryAABB(box);
    }
    return this.bodies.filter((body) => body.aabb().overlaps(box));
  }
  queryPoint(point) {
    return this.bodies.filter((body) => body.containsPoint(point))
      .sort((a, b) => a.id - b.id);
  }
  queryCircle(center, radius) {
    const box = AABB.fromCenterHalf(center, new V2(radius, radius));
    return this.queryAABB(box).filter((body) => {
      if (body.shape.type === 'circle') {
        const circle = worldCircle(body);
        return circle.center.distance(center) <= radius + circle.radius;
      }
      return body.aabb().distanceToPoint(center) <= radius;
    });
  }
  querySegment(from, to) {
    const delta = to.sub(from);
    return raycastAll2D(this.bodies, from, delta, delta.length());
  }
  totalKineticEnergy() { return totalKineticEnergy2D(this.bodies); }
  totalMomentum() { return totalMomentum2D(this.bodies); }
  totalPotentialEnergy() {
    let sum = 0;
    for (const body of this.bodies) {
      if (!body.isDynamic) continue;
      sum += -body.mass * this.gravity.dot(body.position);
    }
    return sum;
  }
  totalEnergy() {
    return this.totalKineticEnergy() + this.totalPotentialEnergy();
  }
  wakeAll() {
    for (const body of this.bodies) body.wake();
  }
  applyExplosion(center, radius, impulseMagnitude) {
    let affected = 0;
    for (const body of this.bodies) {
      if (!body.isDynamic) continue;
      const delta = body.position.sub(center);
      const distance = delta.length();
      if (distance > radius + body.boundingRadius()) continue;
      const direction = distance < EPS ? new V2(0, 1) : delta.scale(1 / distance);
      const falloff = clamp(1 - distance / Math.max(radius, EPS), 0, 1);
      body.applyImpulse(direction.scale(impulseMagnitude * falloff), body.position);
      affected++;
    }
    return affected;
  }
  applyRadialGravity(center, strength, softening = 0.1) {
    for (const body of this.bodies) {
      if (!body.isDynamic || body.sleeping) continue;
      const delta = center.sub(body.position);
      const distSq = delta.lengthSq() + softening * softening;
      const force = delta.normalized().scale(strength * body.mass / distSq);
      body.applyForce(force);
    }
  }
}

export class World3D {
  constructor(options = {}) {
    this.gravity = options.gravity ? options.gravity.clone() : new V3(0, -9.81, 0);
    this.bodies = [];
    this.fixedDt = options.fixedDt ?? 1 / 60;
    this.accumulator = 0;
    this.time = 0;
    this.stepCount = 0;
    this.maxSubSteps = options.maxSubSteps ?? 8;
    this.broadphase = new SpatialHash3D(options.cellSize ?? 2);
    this.solver = new ImpulseSolver3D(options.solver ?? {});
    this.enableSleep = options.enableSleep ?? true;
    this.currentManifolds = [];
    this.stats = { pairs: 0, contacts: 0, steps: 0 };
  }
  addBody(body) {
    if (!this.bodies.includes(body)) this.bodies.push(body);
    this.bodies.sort((a, b) => a.id - b.id);
    return body;
  }
  removeBody(body) {
    const index = this.bodies.indexOf(body);
    if (index >= 0) this.bodies.splice(index, 1);
    return body;
  }
  clear() {
    this.bodies.length = 0;
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
  }
  findManifolds() {
    this.broadphase.rebuild(this.bodies, 0.01);
    const pairs = this.broadphase.pairs();
    const manifolds = [];
    for (const [a, b] of pairs) {
      const manifold = collide3D(a, b);
      if (manifold) manifolds.push(manifold);
    }
    manifolds.sort((x, y) => (x.a.id - y.a.id) || (x.b.id - y.b.id));
    this.stats.pairs = pairs.length;
    this.stats.contacts = manifolds.length;
    return manifolds;
  }
  stepFixed(dt = this.fixedDt) {
    if (!(dt > 0)) throw new Error('dt must be positive');
    for (const body of this.bodies) body.integrateForces(dt, this.gravity);
    for (const body of this.bodies) body.integrateVelocity(dt);
    const manifolds = this.findManifolds();
    this.currentManifolds = manifolds;
    this.solver.solve(dt, manifolds);
    this.solver.solvePosition();
    if (this.enableSleep) {
      for (const body of this.bodies) {
        const inContact = manifolds.some((m) => m.a === body || m.b === body);
        if (inContact || this.gravity.lengthSq() < EPS) body.updateSleep(dt);
        else body.sleepTime = 0;
      }
    }
    this.time += dt;
    this.stepCount++;
    this.stats.steps++;
    return manifolds;
  }
  step(frameDt) {
    this.accumulator += Math.min(frameDt, this.fixedDt * this.maxSubSteps);
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
      this.stepFixed(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === this.maxSubSteps) this.accumulator = 0;
    return steps;
  }
  raycast(origin, direction, maxDistance = Infinity, filter = null) {
    return raycastClosest3D(this.bodies, origin, direction, maxDistance, filter);
  }
  raycastAll(origin, direction, maxDistance = Infinity, filter = null) {
    return raycastAll3D(this.bodies, origin, direction, maxDistance, filter);
  }
  querySphere(center, radius) {
    this.broadphase.rebuild(this.bodies, 0);
    return this.broadphase.querySphere(center, radius);
  }
  queryPoint(point) {
    return this.bodies.filter((body) => body.containsPoint(point));
  }
  totalKineticEnergy() { return totalKineticEnergy3D(this.bodies); }
  totalMomentum() { return totalMomentum3D(this.bodies); }
  totalPotentialEnergy() {
    let sum = 0;
    for (const body of this.bodies) {
      if (body.isDynamic) sum += -body.mass * this.gravity.dot(body.position);
    }
    return sum;
  }
  totalEnergy() { return this.totalKineticEnergy() + this.totalPotentialEnergy(); }
  applyExplosion(center, radius, impulseMagnitude) {
    let affected = 0;
    for (const body of this.bodies) {
      if (!body.isDynamic) continue;
      const delta = body.position.sub(center);
      const distance = delta.length();
      if (distance > radius + body.boundingRadius()) continue;
      const direction = distance < EPS ? new V3(0, 1, 0) : delta.scale(1 / distance);
      const falloff = clamp(1 - distance / Math.max(radius, EPS), 0, 1);
      body.applyImpulse(direction.scale(impulseMagnitude * falloff), body.position);
      affected++;
    }
    return affected;
  }
}

export function addStaticBox(world, center, halfExtents, options = {}) {
  const body = new RigidBody2D(PolygonShape.box(halfExtents.x, halfExtents.y), {
    ...options,
    position: center,
    type: 'static',
  });
  world.addBody(body);
  return body;
}
export function addGround(world, y = 0, width = 100, thickness = 1, options = {}) {
  return addStaticBox(
    world,
    new V2(options.x ?? 0, y - thickness / 2),
    new V2(width / 2, thickness / 2),
    { friction: 0.8, ...options },
  );
}
export function shapeArea(shape) {
  if (shape.area) return shape.area();
  const polygon = shapeToPolygon(shape);
  return polygon ? polygon.area() : 0;
}
