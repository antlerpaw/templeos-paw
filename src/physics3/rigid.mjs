import { Vec3, EPS, clamp, GRAVITY } from './vec.mjs';
import { Quat, Mat3, inertiaTensorBox, worldInverseInertia } from './quat.mjs';
export class RigidBody {
  constructor(options = {}) {
    this.mass = options.mass ?? 1200;
    this.invMass = this.mass > 0 ? 1 / this.mass : 0;
    this.position = options.position ? options.position.clone() : Vec3.zero();
    this.velocity = options.velocity ? options.velocity.clone() : Vec3.zero();
    this.orientation = options.orientation ? options.orientation.clone() : Quat.identity();
    this.angularVelocity = options.angularVelocity ? options.angularVelocity.clone() : Vec3.zero();
    this.dimensions = options.dimensions ? options.dimensions.clone() : new Vec3(1.8, 0.6, 4.4);
    this.localInertia = options.inertia
      ? options.inertia.clone()
      : inertiaTensorBox(this.mass, this.dimensions.x, this.dimensions.y, this.dimensions.z);
    const scale = options.inertiaScale ?? 1;
    this.localInertia = this.localInertia.scale(scale);
    this.forceAccum = Vec3.zero();
    this.torqueAccum = Vec3.zero();
    this.linearDamping = options.linearDamping ?? 0.01;
    this.angularDamping = options.angularDamping ?? 0.08;
    this.gravityScale = options.gravityScale ?? 1;
    this.sleeping = false;
    this.sleepTimer = 0;
    this.sleepSpeed = options.sleepSpeed ?? 0.08;
    this.sleepAngular = options.sleepAngular ?? 0.05;
    this.canSleep = options.canSleep ?? true;
    this.previousPosition = this.position.clone();
    this.previousOrientation = this.orientation.clone();
    this.centerOfMassOffset = options.centerOfMassOffset
      ? options.centerOfMassOffset.clone() : Vec3.zero();
  }
  setMass(mass) {
    this.mass = mass;
    this.invMass = mass > 0 ? 1 / mass : 0;
    this.localInertia = inertiaTensorBox(
      mass, this.dimensions.x, this.dimensions.y, this.dimensions.z,
    );
    this.wake();
  }
  wake() {
    this.sleeping = false;
    this.sleepTimer = 0;
  }
  sleep() {
    this.sleeping = true;
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.clearAccumulators();
  }
  clearAccumulators() {
    this.forceAccum.set(0, 0, 0);
    this.torqueAccum.set(0, 0, 0);
  }
  worldCenterOfMass() {
    return this.position.add(this.orientation.rotateVec(this.centerOfMassOffset));
  }
  localToWorld(local) {
    return this.position.add(this.orientation.rotateVec(local));
  }
  worldToLocal(world) {
    return this.orientation.inverseRotateVec(world.sub(this.position));
  }
  directionToWorld(localDir) {
    return this.orientation.rotateVec(localDir);
  }
  directionToLocal(worldDir) {
    return this.orientation.inverseRotateVec(worldDir);
  }
  forward() { return this.orientation.forward(); }
  right() { return this.orientation.right(); }
  up() { return this.orientation.up(); }
  velocityAtPoint(worldPoint) {
    const r = worldPoint.sub(this.position);
    return this.velocity.add(this.angularVelocity.cross(r));
  }
  velocityAtLocalPoint(localPoint) {
    return this.velocityAtPoint(this.localToWorld(localPoint));
  }
  localVelocity() {
    return this.directionToLocal(this.velocity);
  }
  localAngularVelocity() {
    return this.directionToLocal(this.angularVelocity);
  }
  speed() { return this.velocity.length(); }
  horizontalSpeed() { return this.velocity.lengthXZ(); }
  forwardSpeed() { return this.velocity.dot(this.forward()); }
  lateralSpeed() { return this.velocity.dot(this.right()); }
  verticalSpeed() { return this.velocity.y; }
  addForce(force) {
    if (this.sleeping) this.wake();
    this.forceAccum.addInPlace(force);
  }
  addForceAtPoint(force, worldPoint) {
    if (this.sleeping) this.wake();
    this.forceAccum.addInPlace(force);
    const r = worldPoint.sub(this.position);
    this.torqueAccum.addInPlace(r.cross(force));
  }
  addForceAtLocalPoint(force, localPoint) {
    this.addForceAtPoint(force, this.localToWorld(localPoint));
  }
  addLocalForce(localForce) {
    this.addForce(this.directionToWorld(localForce));
  }
  addLocalForceAtLocalPoint(localForce, localPoint) {
    this.addForceAtPoint(this.directionToWorld(localForce), this.localToWorld(localPoint));
  }
  addTorque(torque) {
    if (this.sleeping) this.wake();
    this.torqueAccum.addInPlace(torque);
  }
  addLocalTorque(localTorque) {
    this.addTorque(this.directionToWorld(localTorque));
  }
  applyImpulse(impulse) {
    if (this.sleeping) this.wake();
    this.velocity.addScaledInPlace(impulse, this.invMass);
  }
  applyImpulseAtPoint(impulse, worldPoint) {
    if (this.sleeping) this.wake();
    this.velocity.addScaledInPlace(impulse, this.invMass);
    const r = worldPoint.sub(this.position);
    const angularImpulse = r.cross(impulse);
    const invInertia = worldInverseInertia(this.orientation, this.localInertia);
    this.angularVelocity.addInPlace(invInertia.multiplyVec(angularImpulse));
  }
  applyImpulseAtLocalPoint(impulse, localPoint) {
    this.applyImpulseAtPoint(impulse, this.localToWorld(localPoint));
  }
  applyAngularImpulse(impulse) {
    if (this.sleeping) this.wake();
    const invInertia = worldInverseInertia(this.orientation, this.localInertia);
    this.angularVelocity.addInPlace(invInertia.multiplyVec(impulse));
  }
  kineticEnergy() {
    const linear = 0.5 * this.mass * this.velocity.lengthSq();
    const localOmega = this.localAngularVelocity();
    const rotational = 0.5 * (
      this.localInertia.x * localOmega.x * localOmega.x
      + this.localInertia.y * localOmega.y * localOmega.y
      + this.localInertia.z * localOmega.z * localOmega.z
    );
    return linear + rotational;
  }
  potentialEnergy(referenceHeight = 0) {
    return this.mass * GRAVITY * (this.position.y - referenceHeight);
  }
  totalEnergy(referenceHeight = 0) {
    return this.kineticEnergy() + this.potentialEnergy(referenceHeight);
  }
  momentum() { return this.velocity.scale(this.mass); }
  angularMomentum() {
    const localOmega = this.localAngularVelocity();
    const local = new Vec3(
      this.localInertia.x * localOmega.x,
      this.localInertia.y * localOmega.y,
      this.localInertia.z * localOmega.z,
    );
    return this.directionToWorld(local);
  }
  effectiveMassAtPoint(worldPoint, direction) {
    const r = worldPoint.sub(this.position);
    const invInertia = worldInverseInertia(this.orientation, this.localInertia);
    const angularPart = invInertia.multiplyVec(r.cross(direction));
    const denom = this.invMass + direction.dot(angularPart.cross(r));
    if (denom < EPS) return Infinity;
    return 1 / denom;
  }
  integrate(dt, gravity = new Vec3(0, -GRAVITY, 0)) {
    if (dt <= 0) return;
    if (this.sleeping) {
      this.clearAccumulators();
      return;
    }
    this.previousPosition.copy(this.position);
    this.previousOrientation.copy(this.orientation);
    const acceleration = this.forceAccum.scale(this.invMass)
      .add(gravity.scale(this.gravityScale));
    this.velocity.addScaledInPlace(acceleration, dt);
    const linearFactor = Math.max(0, 1 - this.linearDamping * dt);
    this.velocity.scaleInPlace(linearFactor);
    const invInertia = worldInverseInertia(this.orientation, this.localInertia);
    const localOmega = this.localAngularVelocity();
    const gyroscopic = new Vec3(
      (this.localInertia.z - this.localInertia.y) * localOmega.y * localOmega.z,
      (this.localInertia.x - this.localInertia.z) * localOmega.z * localOmega.x,
      (this.localInertia.y - this.localInertia.x) * localOmega.x * localOmega.y,
    );
    const worldGyro = this.directionToWorld(gyroscopic);
    const netTorque = this.torqueAccum.sub(worldGyro);
    const angularAccel = invInertia.multiplyVec(netTorque);
    this.angularVelocity.addScaledInPlace(angularAccel, dt);
    const angularFactor = Math.max(0, 1 - this.angularDamping * dt);
    this.angularVelocity.scaleInPlace(angularFactor);
    const maxAngular = 30;
    if (this.angularVelocity.lengthSq() > maxAngular * maxAngular) {
      this.angularVelocity = this.angularVelocity.clampLength(maxAngular);
    }
    this.position.addScaledInPlace(this.velocity, dt);
    this.orientation = this.orientation.integrateAngularVelocity(this.angularVelocity, dt);
    this.clearAccumulators();
    this.updateSleep(dt);
  }
  updateSleep(dt) {
    if (!this.canSleep) return;
    const slow = this.speed() < this.sleepSpeed
      && this.angularVelocity.length() < this.sleepAngular;
    if (slow) {
      this.sleepTimer += dt;
      if (this.sleepTimer > 1.5) this.sleep();
    } else {
      this.sleepTimer = 0;
    }
  }
  teleport(position, orientation = null) {
    this.position.copy(position);
    this.previousPosition.copy(position);
    if (orientation) {
      this.orientation.copy(orientation.normalized());
      this.previousOrientation.copy(this.orientation);
    }
    this.wake();
  }
  resetVelocity() {
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.clearAccumulators();
  }
  cornersLocal() {
    const hx = this.dimensions.x / 2;
    const hy = this.dimensions.y / 2;
    const hz = this.dimensions.z / 2;
    return [
      new Vec3(-hx, -hy, -hz), new Vec3(hx, -hy, -hz),
      new Vec3(-hx, hy, -hz), new Vec3(hx, hy, -hz),
      new Vec3(-hx, -hy, hz), new Vec3(hx, -hy, hz),
      new Vec3(-hx, hy, hz), new Vec3(hx, hy, hz),
    ];
  }
  cornersWorld() {
    return this.cornersLocal().map((c) => this.localToWorld(c));
  }
  boundingSphereRadius() {
    return this.dimensions.length() / 2;
  }
  aabb() {
    const corners = this.cornersWorld();
    const min = new Vec3(Infinity, Infinity, Infinity);
    const max = new Vec3(-Infinity, -Infinity, -Infinity);
    for (const c of corners) {
      min.x = Math.min(min.x, c.x);
      min.y = Math.min(min.y, c.y);
      min.z = Math.min(min.z, c.z);
      max.x = Math.max(max.x, c.x);
      max.y = Math.max(max.y, c.y);
      max.z = Math.max(max.z, c.z);
    }
    return { min, max };
  }
  snapshot() {
    return {
      position: this.position.toArray(),
      velocity: this.velocity.toArray(),
      orientation: this.orientation.toArray(),
      angularVelocity: this.angularVelocity.toArray(),
      mass: this.mass,
    };
  }
  restore(snap) {
    this.position = Vec3.fromArray(snap.position);
    this.velocity = Vec3.fromArray(snap.velocity);
    this.orientation = Quat.fromArray(snap.orientation).normalized();
    this.angularVelocity = Vec3.fromArray(snap.angularVelocity);
    this.clearAccumulators();
    this.wake();
  }
  clone() {
    const body = new RigidBody({
      mass: this.mass,
      position: this.position,
      velocity: this.velocity,
      orientation: this.orientation,
      angularVelocity: this.angularVelocity,
      dimensions: this.dimensions,
      inertia: this.localInertia,
      linearDamping: this.linearDamping,
      angularDamping: this.angularDamping,
    });
    return body;
  }
}
export function springForce(displacement, velocity, stiffness, damping) {
  return -stiffness * displacement - damping * velocity;
}
export function damperForce(relativeVelocity, damping) {
  return -damping * relativeVelocity;
}
export function criticalDamping(mass, stiffness) {
  return 2 * Math.sqrt(mass * stiffness);
}
export function naturalFrequency(mass, stiffness) {
  return Math.sqrt(stiffness / mass) / (2 * Math.PI);
}
export { Mat3 };
export function clampVelocity(body, maxSpeed) {
  const speed = body.speed();
  if (speed > maxSpeed) body.velocity.scaleInPlace(maxSpeed / speed);
  return clamp(speed, 0, maxSpeed);
}
