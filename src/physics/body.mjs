import { V2, V3, Quat, Mat3, EPS, clamp } from './vec.mjs';
import { AABB, AABB3, shapeToPolygon } from './shapes.mjs';

let nextBodyId = 1;

export class RigidBody2D {
  constructor(shape, options = {}) {
    this.id = options.id ?? nextBodyId++;
    this.shape = shape;
    this.position = options.position ? options.position.clone() : new V2();
    this.previousPosition = this.position.clone();
    this.angle = options.angle ?? 0;
    this.previousAngle = this.angle;
    this.velocity = options.velocity ? options.velocity.clone() : new V2();
    this.angularVelocity = options.angularVelocity ?? 0;
    this.force = new V2();
    this.torque = 0;
    this.restitution = options.restitution ?? 0;
    this.friction = options.friction ?? 0.5;
    this.staticFriction = options.staticFriction ?? this.friction;
    this.rollingFriction = options.rollingFriction ?? 0;
    this.linearDamping = options.linearDamping ?? 0;
    this.angularDamping = options.angularDamping ?? 0;
    this.gravityScale = options.gravityScale ?? 1;
    this.isSensor = options.isSensor ?? false;
    this.isBullet = options.isBullet ?? false;
    this.fixedRotation = options.fixedRotation ?? false;
    this.allowSleep = options.allowSleep ?? true;
    this.sleeping = false;
    this.sleepTime = 0;
    this.sleepLinearThreshold = options.sleepLinearThreshold ?? 0.05;
    this.sleepAngularThreshold = options.sleepAngularThreshold ?? 0.05;
    this.sleepDelay = options.sleepDelay ?? 0.5;
    this.collisionGroup = options.collisionGroup ?? 0;
    this.collisionMask = options.collisionMask ?? 0xffffffff;
    this.collisionCategory = options.collisionCategory ?? 1;
    this.userData = options.userData ?? null;
    this.onCollision = options.onCollision ?? null;
    const type = options.type ?? (options.isStatic ? 'static' : 'dynamic');
    this.type = type;
    const density = options.density ?? 1;
    if (type === 'static' || type === 'kinematic') {
      this.mass = 0;
      this.invMass = 0;
      this.inertia = 0;
      this.invInertia = 0;
    } else if (options.mass != null) {
      this.setMass(options.mass, options.inertia);
    } else {
      this.setMass(shape.massFromDensity(density));
    }
    if (options.inertia != null && type === 'dynamic') {
      this.inertia = options.inertia;
      this.invInertia = this.fixedRotation || options.inertia === 0 ? 0 : 1 / options.inertia;
    }
  }
  get isStatic() { return this.type === 'static'; }
  get isKinematic() { return this.type === 'kinematic'; }
  get isDynamic() { return this.type === 'dynamic'; }
  setMass(mass, inertia = null) {
    if (!(mass > 0)) throw new Error('dynamic mass must be positive');
    this.mass = mass;
    this.invMass = 1 / mass;
    this.inertia = inertia ?? this.shape.inertia(mass);
    this.invInertia = this.fixedRotation || this.inertia <= EPS ? 0 : 1 / this.inertia;
    return this;
  }
  setDensity(density) {
    return this.setMass(this.shape.massFromDensity(density));
  }
  setStatic() {
    this.type = 'static';
    this.mass = 0;
    this.invMass = 0;
    this.inertia = 0;
    this.invInertia = 0;
    this.velocity.set(0, 0);
    this.angularVelocity = 0;
    return this;
  }
  setKinematic() {
    this.type = 'kinematic';
    this.mass = 0;
    this.invMass = 0;
    this.inertia = 0;
    this.invInertia = 0;
    return this;
  }
  setDynamic(mass = null) {
    this.type = 'dynamic';
    return this.setMass(mass ?? this.shape.massFromDensity(1));
  }
  wake() {
    if (this.sleeping) {
      this.sleeping = false;
      this.sleepTime = 0;
    }
    return this;
  }
  sleep() {
    if (!this.allowSleep || !this.isDynamic) return this;
    this.sleeping = true;
    this.velocity.set(0, 0);
    this.angularVelocity = 0;
    this.force.set(0, 0);
    this.torque = 0;
    return this;
  }
  canCollideWith(other) {
    if (this === other) return false;
    if (this.isStatic && other.isStatic) return false;
    if (this.collisionGroup !== 0 && this.collisionGroup === other.collisionGroup) {
      return this.collisionGroup > 0;
    }
    const a = (this.collisionMask & other.collisionCategory) !== 0;
    const b = (other.collisionMask & this.collisionCategory) !== 0;
    return a && b;
  }
  worldPoint(local) {
    return local.rotate(this.angle).add(this.position);
  }
  localPoint(world) {
    return world.sub(this.position).rotate(-this.angle);
  }
  worldDirection(local) { return local.rotate(this.angle); }
  localDirection(world) { return world.rotate(-this.angle); }
  pointVelocity(worldPoint) {
    const r = worldPoint.sub(this.position);
    return this.velocity.add(r.crossScalar(this.angularVelocity));
  }
  velocityAtLocal(local) {
    return this.pointVelocity(this.worldPoint(local));
  }
  kineticEnergy() {
    if (!this.isDynamic) return 0;
    return 0.5 * this.mass * this.velocity.lengthSq()
      + 0.5 * this.inertia * this.angularVelocity * this.angularVelocity;
  }
  momentum() {
    return this.velocity.scale(this.mass);
  }
  angularMomentum() {
    return this.inertia * this.angularVelocity;
  }
  applyForce(force, worldPoint = null) {
    if (!this.isDynamic) return this;
    this.wake();
    this.force.addEq(force);
    if (worldPoint) {
      const r = worldPoint.sub(this.position);
      this.torque += r.cross(force);
    }
    return this;
  }
  applyForceAtLocal(force, localPoint) {
    return this.applyForce(force, this.worldPoint(localPoint));
  }
  applyTorque(torque) {
    if (!this.isDynamic) return this;
    this.wake();
    this.torque += torque;
    return this;
  }
  applyImpulse(impulse, worldPoint = null) {
    if (!this.isDynamic || this.invMass === 0) return this;
    this.wake();
    this.velocity.addScaledEq(impulse, this.invMass);
    if (worldPoint && this.invInertia !== 0) {
      const r = worldPoint.sub(this.position);
      this.angularVelocity += this.invInertia * r.cross(impulse);
    }
    return this;
  }
  applyAngularImpulse(impulse) {
    if (!this.isDynamic) return this;
    this.wake();
    this.angularVelocity += this.invInertia * impulse;
    return this;
  }
  applyImpulseAtLocal(impulse, localPoint) {
    return this.applyImpulse(impulse, this.worldPoint(localPoint));
  }
  applyImpulseInternal(impulse, worldPoint = null) {
    if (!this.isDynamic || this.invMass === 0 || this.sleeping) return this;
    this.velocity.addScaledEq(impulse, this.invMass);
    if (worldPoint && this.invInertia !== 0) {
      const r = worldPoint.sub(this.position);
      this.angularVelocity += this.invInertia * r.cross(impulse);
    }
    return this;
  }
  applyAngularImpulseInternal(impulse) {
    if (!this.isDynamic || this.sleeping) return this;
    this.angularVelocity += this.invInertia * impulse;
    return this;
  }
  clearForces() {
    this.force.set(0, 0);
    this.torque = 0;
    return this;
  }
  integrateForces(dt, gravity) {
    if (this.isStatic || this.sleeping) return;
    if (this.isDynamic) {
      const accel = gravity.scale(this.gravityScale).addScaled(this.force, this.invMass);
      this.velocity.addScaledEq(accel, dt);
      this.angularVelocity += dt * this.invInertia * this.torque;
      const linearFactor = Math.max(0, 1 - this.linearDamping * dt);
      const angularFactor = Math.max(0, 1 - this.angularDamping * dt);
      this.velocity.scaleEq(linearFactor);
      this.angularVelocity *= angularFactor;
    }
    this.clearForces();
  }
  integrateVelocity(dt) {
    if (this.isStatic || this.sleeping) return;
    this.previousPosition.copy(this.position);
    this.previousAngle = this.angle;
    this.position.addScaledEq(this.velocity, dt);
    this.angle += this.angularVelocity * dt;
  }
  predictedPosition(dt) {
    return this.position.addScaled(this.velocity, dt);
  }
  aabb(margin = 0) {
    const shape = this.shape;
    if (shape.type === 'circle') {
      const center = this.worldPoint(shape.offset);
      const r = shape.radius + margin;
      return AABB.fromCenterHalf(center, new V2(r, r));
    }
    if (shape.type === 'aabb' && Math.abs(this.angle) < EPS) {
      const center = this.position.add(shape.offset);
      return AABB.fromCenterHalf(center, shape.half).expand(margin);
    }
    const polygon = shapeToPolygon(shape);
    if (polygon) {
      const pts = polygon.worldVertices(this.position, this.angle);
      return AABB.fromPoints(pts).expand(margin);
    }
    const r = shape.boundingRadius() + margin;
    return AABB.fromCenterHalf(this.position, new V2(r, r));
  }
  sweptAABB(dt, margin = 0) {
    const current = this.aabb(margin);
    const displacement = this.velocity.scale(dt);
    return current.swept(displacement);
  }
  boundingRadius() { return this.shape.boundingRadius(); }
  containsPoint(worldPoint) {
    const local = this.localPoint(worldPoint);
    if (typeof this.shape.containsLocal === 'function') return this.shape.containsLocal(local);
    const polygon = shapeToPolygon(this.shape);
    if (polygon) return polygon.containsLocal(local);
    return local.length() <= this.boundingRadius();
  }
  supportWorld(direction) {
    const localDir = this.localDirection(direction);
    if (typeof this.shape.support === 'function') {
      return this.worldPoint(this.shape.support(localDir));
    }
    const polygon = shapeToPolygon(this.shape);
    if (polygon) return this.worldPoint(polygon.support(localDir));
    return this.position.addScaled(direction.normalized(), this.boundingRadius());
  }
  updateSleep(dt) {
    if (!this.allowSleep || !this.isDynamic || this.sleeping) return false;
    const linear = this.velocity.length();
    const angular = Math.abs(this.angularVelocity);
    if (linear < this.sleepLinearThreshold && angular < this.sleepAngularThreshold) {
      this.sleepTime += dt;
      if (this.sleepTime >= this.sleepDelay) {
        this.sleep();
        return true;
      }
    } else {
      this.sleepTime = 0;
    }
    return false;
  }
  setTransform(position, angle) {
    this.position.copy(position);
    this.angle = angle;
    this.previousPosition.copy(position);
    this.previousAngle = angle;
    this.wake();
    return this;
  }
  setVelocity(velocity, angularVelocity = null) {
    this.velocity.copy(velocity);
    if (angularVelocity != null) this.angularVelocity = angularVelocity;
    if (velocity.lengthSq() > EPS) this.wake();
    return this;
  }
  interpolatedPosition(alpha) {
    return this.previousPosition.lerp(this.position, clamp(alpha, 0, 1));
  }
  interpolatedAngle(alpha) {
    return this.previousAngle + (this.angle - this.previousAngle) * clamp(alpha, 0, 1);
  }
}

export class RigidBody3D {
  constructor(shape, options = {}) {
    this.id = options.id ?? nextBodyId++;
    this.shape = shape;
    this.position = options.position ? options.position.clone() : new V3();
    this.previousPosition = this.position.clone();
    this.orientation = options.orientation ? options.orientation.clone().normalized() : Quat.identity();
    this.previousOrientation = this.orientation.clone();
    this.velocity = options.velocity ? options.velocity.clone() : new V3();
    this.angularVelocity = options.angularVelocity ? options.angularVelocity.clone() : new V3();
    this.force = new V3();
    this.torque = new V3();
    this.restitution = options.restitution ?? 0;
    this.friction = options.friction ?? 0.5;
    this.linearDamping = options.linearDamping ?? 0;
    this.angularDamping = options.angularDamping ?? 0;
    this.gravityScale = options.gravityScale ?? 1;
    this.isSensor = options.isSensor ?? false;
    this.isBullet = options.isBullet ?? false;
    this.allowSleep = options.allowSleep ?? true;
    this.sleeping = false;
    this.sleepTime = 0;
    this.sleepLinearThreshold = options.sleepLinearThreshold ?? 0.05;
    this.sleepAngularThreshold = options.sleepAngularThreshold ?? 0.05;
    this.sleepDelay = options.sleepDelay ?? 0.5;
    this.userData = options.userData ?? null;
    this.type = options.type ?? (options.isStatic ? 'static' : 'dynamic');
    const density = options.density ?? 1;
    if (this.type !== 'dynamic') {
      this.mass = 0;
      this.invMass = 0;
      this.inertiaDiagonal = new V3();
      this.invInertiaLocal = Mat3.diagonal(0, 0, 0);
    } else {
      this.setMass(options.mass ?? shape.massFromDensity(density));
    }
  }
  get isStatic() { return this.type === 'static'; }
  get isKinematic() { return this.type === 'kinematic'; }
  get isDynamic() { return this.type === 'dynamic'; }
  setMass(mass) {
    if (!(mass > 0)) throw new Error('dynamic mass must be positive');
    this.mass = mass;
    this.invMass = 1 / mass;
    this.inertiaDiagonal = this.shape.inertiaDiagonal(mass);
    this.invInertiaLocal = Mat3.diagonal(
      this.inertiaDiagonal.x > EPS ? 1 / this.inertiaDiagonal.x : 0,
      this.inertiaDiagonal.y > EPS ? 1 / this.inertiaDiagonal.y : 0,
      this.inertiaDiagonal.z > EPS ? 1 / this.inertiaDiagonal.z : 0,
    );
    return this;
  }
  inertiaTensorWorld() {
    const rotation = this.orientation.toMat3();
    const local = Mat3.diagonal(this.inertiaDiagonal.x, this.inertiaDiagonal.y, this.inertiaDiagonal.z);
    return rotation.multiply(local).multiply(rotation.transpose());
  }
  invInertiaWorld() {
    const rotation = this.orientation.toMat3();
    return rotation.multiply(this.invInertiaLocal).multiply(rotation.transpose());
  }
  wake() {
    this.sleeping = false;
    this.sleepTime = 0;
    return this;
  }
  sleep() {
    if (!this.allowSleep || !this.isDynamic) return this;
    this.sleeping = true;
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
    return this;
  }
  worldPoint(local) {
    return this.orientation.rotateVec(local).add(this.position);
  }
  localPoint(world) {
    return this.orientation.inverse().rotateVec(world.sub(this.position));
  }
  worldDirection(local) { return this.orientation.rotateVec(local); }
  localDirection(world) { return this.orientation.inverse().rotateVec(world); }
  pointVelocity(worldPoint) {
    const r = worldPoint.sub(this.position);
    return this.velocity.add(this.angularVelocity.cross(r));
  }
  kineticEnergy() {
    if (!this.isDynamic) return 0;
    const angular = this.angularVelocity.dot(this.inertiaTensorWorld().mulVec(this.angularVelocity));
    return 0.5 * this.mass * this.velocity.lengthSq() + 0.5 * angular;
  }
  momentum() { return this.velocity.scale(this.mass); }
  angularMomentum() {
    return this.inertiaTensorWorld().mulVec(this.angularVelocity);
  }
  applyForce(force, worldPoint = null) {
    if (!this.isDynamic) return this;
    this.wake();
    this.force.addEq(force);
    if (worldPoint) {
      const r = worldPoint.sub(this.position);
      this.torque.addEq(r.cross(force));
    }
    return this;
  }
  applyTorque(torque) {
    if (!this.isDynamic) return this;
    this.wake();
    this.torque.addEq(torque);
    return this;
  }
  applyImpulse(impulse, worldPoint = null) {
    if (!this.isDynamic || this.invMass === 0) return this;
    this.wake();
    this.velocity.addScaledEq(impulse, this.invMass);
    if (worldPoint) {
      const r = worldPoint.sub(this.position);
      const angularImpulse = r.cross(impulse);
      this.angularVelocity.addEq(this.invInertiaWorld().mulVec(angularImpulse));
    }
    return this;
  }
  applyAngularImpulse(impulse) {
    if (!this.isDynamic) return this;
    this.wake();
    this.angularVelocity.addEq(this.invInertiaWorld().mulVec(impulse));
    return this;
  }
  applyImpulseInternal(impulse, worldPoint = null) {
    if (!this.isDynamic || this.invMass === 0 || this.sleeping) return this;
    this.velocity.addScaledEq(impulse, this.invMass);
    if (worldPoint) {
      const r = worldPoint.sub(this.position);
      this.angularVelocity.addEq(this.invInertiaWorld().mulVec(r.cross(impulse)));
    }
    return this;
  }
  applyAngularImpulseInternal(impulse) {
    if (!this.isDynamic || this.sleeping) return this;
    this.angularVelocity.addEq(this.invInertiaWorld().mulVec(impulse));
    return this;
  }
  clearForces() {
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
    return this;
  }
  integrateForces(dt, gravity) {
    if (this.isStatic || this.sleeping) return;
    if (this.isDynamic) {
      const accel = gravity.scale(this.gravityScale).addScaled(this.force, this.invMass);
      this.velocity.addScaledEq(accel, dt);
      const invInertia = this.invInertiaWorld();
      const angularMomentum = this.angularMomentum();
      const gyroscopic = this.angularVelocity.cross(angularMomentum);
      const angularAccel = invInertia.mulVec(this.torque.sub(gyroscopic));
      this.angularVelocity.addScaledEq(angularAccel, dt);
      this.velocity.scaleEq(Math.max(0, 1 - this.linearDamping * dt));
      this.angularVelocity.scaleEq(Math.max(0, 1 - this.angularDamping * dt));
    }
    this.clearForces();
  }
  integrateVelocity(dt) {
    if (this.isStatic || this.sleeping) return;
    this.previousPosition.copy(this.position);
    this.previousOrientation.copy(this.orientation);
    this.position.addScaledEq(this.velocity, dt);
    this.orientation = this.orientation.integrateAngularVelocity(this.angularVelocity, dt);
  }
  aabb3(margin = 0) {
    if (this.shape.type === 'sphere') {
      const center = this.worldPoint(this.shape.offset);
      const r = this.shape.radius + margin;
      return AABB3.fromCenterHalf(center, new V3(r, r, r));
    }
    if (this.shape.type === 'box3') {
      const corners = this.shape.localCorners().map((c) => this.worldPoint(c));
      return AABB3.fromPoints(corners).expand(margin);
    }
    const r = this.shape.boundingRadius() + margin;
    return AABB3.fromCenterHalf(this.position, new V3(r, r, r));
  }
  boundingRadius() { return this.shape.boundingRadius(); }
  containsPoint(worldPoint) {
    const local = this.localPoint(worldPoint);
    if (typeof this.shape.containsLocal === 'function') return this.shape.containsLocal(local);
    return local.length() <= this.boundingRadius();
  }
  supportWorld(direction) {
    const localDir = this.localDirection(direction);
    if (typeof this.shape.support === 'function') {
      return this.worldPoint(this.shape.support(localDir));
    }
    return this.position.addScaled(direction.normalized(), this.boundingRadius());
  }
  updateSleep(dt) {
    if (!this.allowSleep || !this.isDynamic || this.sleeping) return false;
    if (this.velocity.length() < this.sleepLinearThreshold
      && this.angularVelocity.length() < this.sleepAngularThreshold) {
      this.sleepTime += dt;
      if (this.sleepTime >= this.sleepDelay) {
        this.sleep();
        return true;
      }
    } else {
      this.sleepTime = 0;
    }
    return false;
  }
  setTransform(position, orientation) {
    this.position.copy(position);
    if (orientation) this.orientation.copy(orientation).normalizeEq();
    this.wake();
    return this;
  }
}

export function combineFriction(a, b) {
  return Math.sqrt(Math.max(0, a.friction) * Math.max(0, b.friction));
}
export function combineRestitution(a, b) {
  return Math.max(a.restitution, b.restitution);
}
export function effectiveMass2D(a, b, point, direction) {
  const invMassA = a.sleeping ? 0 : a.invMass;
  const invMassB = b.sleeping ? 0 : b.invMass;
  const invInertiaA = a.sleeping ? 0 : a.invInertia;
  const invInertiaB = b.sleeping ? 0 : b.invInertia;
  let sum = invMassA + invMassB;
  const ra = point.sub(a.position);
  const rb = point.sub(b.position);
  const ca = ra.cross(direction);
  const cb = rb.cross(direction);
  sum += invInertiaA * ca * ca + invInertiaB * cb * cb;
  return sum > EPS ? 1 / sum : 0;
}
export function effectiveMass3D(a, b, point, direction) {
  let sum = (a.sleeping ? 0 : a.invMass) + (b.sleeping ? 0 : b.invMass);
  const ra = point.sub(a.position);
  const rb = point.sub(b.position);
  const ca = ra.cross(direction);
  const cb = rb.cross(direction);
  if (!a.sleeping) sum += ca.dot(a.invInertiaWorld().mulVec(ca));
  if (!b.sleeping) sum += cb.dot(b.invInertiaWorld().mulVec(cb));
  return sum > EPS ? 1 / sum : 0;
}
