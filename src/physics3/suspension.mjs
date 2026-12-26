import { Vec3, clamp, lerp } from './vec.mjs';
import { TireModel, wheelWorldDirections, decomposeVelocity } from './tire.mjs';
export class Wheel {
  constructor(options = {}) {
    this.name = options.name || 'wheel';
    this.localPosition = options.localPosition ? options.localPosition.clone() : Vec3.zero();
    this.isFront = options.isFront ?? false;
    this.isLeft = options.isLeft ?? false;
    this.steerable = options.steerable ?? this.isFront;
    this.driven = options.driven ?? false;
    this.radius = options.radius ?? 0.33;
    this.width = options.width ?? 0.24;
    this.mass = options.mass ?? 18;
    this.inertia = options.inertia ?? 0.5 * this.mass * this.radius * this.radius * 1.6;
    this.suspensionRestLength = options.suspensionRestLength ?? 0.42;
    this.suspensionTravel = options.suspensionTravel ?? 0.22;
    this.springRate = options.springRate ?? 32000;
    this.damperBump = options.damperBump ?? 3200;
    this.damperRebound = options.damperRebound ?? 4200;
    this.bumpStopRate = options.bumpStopRate ?? 90000;
    this.antiRollShare = options.antiRollShare ?? 0;
    this.tire = new TireModel({
      compound: options.compound,
      radius: this.radius,
      width: this.width,
      referenceLoad: options.referenceLoad,
      camber: options.camber ?? 0,
      pressureKpa: options.pressureKpa,
    });
    this.angularSpeed = 0;
    this.rotation = 0;
    this.steerAngle = 0;
    this.suspensionLength = this.suspensionRestLength;
    this.previousSuspensionLength = this.suspensionRestLength;
    this.compression = 0;
    this.compressionVelocity = 0;
    this.grounded = false;
    this.contactPoint = Vec3.zero();
    this.contactNormal = Vec3.up();
    this.surface = null;
    this.load = 0;
    this.suspensionForce = 0;
    this.driveTorque = 0;
    this.brakeTorque = 0;
    this.absActive = false;
    this.tractionControlActive = false;
    this.slipRatio = 0;
    this.slipAngle = 0;
    this.forceLong = 0;
    this.forceLat = 0;
    this.worldPosition = Vec3.zero();
    this.bumpPhase = options.bumpPhase ?? 0;
  }
  maxSuspensionLength() {
    return this.suspensionRestLength + this.suspensionTravel * 0.35;
  }
  minSuspensionLength() {
    return Math.max(0.05, this.suspensionRestLength - this.suspensionTravel);
  }
  rayLength() {
    return this.maxSuspensionLength() + this.radius;
  }
  updateSuspension(body, terrain, dt) {
    const mountWorld = body.localToWorld(this.localPosition);
    this.worldPosition.copy(mountWorld);
    const up = body.up();
    const rayOrigin = mountWorld;
    const maxDist = this.rayLength();
    let groundHeight;
    let normal;
    let surface;
    if (typeof terrain.sampleHeight === 'function') {
      groundHeight = terrain.sampleHeight(mountWorld.x, mountWorld.z);
      normal = terrain.sampleNormal(mountWorld.x, mountWorld.z);
      surface = terrain.sampleSurface(mountWorld.x, mountWorld.z);
    } else {
      groundHeight = 0;
      normal = Vec3.up();
      surface = null;
    }
    const verticalDistance = mountWorld.y - groundHeight;
    const upDot = Math.max(0.35, up.y);
    const distanceAlongSuspension = verticalDistance / upDot;
    this.previousSuspensionLength = this.suspensionLength;
    if (distanceAlongSuspension > maxDist) {
      this.grounded = false;
      this.suspensionLength = this.maxSuspensionLength();
      this.compression = 0;
      this.compressionVelocity = 0;
      this.load = 0;
      this.suspensionForce = 0;
      this.surface = surface;
      this.contactNormal.copy(normal);
      this.contactPoint.set(mountWorld.x, groundHeight, mountWorld.z);
      return { grounded: false, force: Vec3.zero(), mountWorld };
    }
    this.grounded = true;
    const targetLength = clamp(
      distanceAlongSuspension - this.radius,
      this.minSuspensionLength(),
      this.maxSuspensionLength(),
    );
    this.suspensionLength = targetLength;
    this.compression = this.suspensionRestLength - targetLength;
    const rawCompressionVelocity = dt > 0
      ? (this.previousSuspensionLength - targetLength) / dt : 0;
    this.compressionVelocity = lerp(this.compressionVelocity, rawCompressionVelocity, 0.55);
    this.contactPoint.set(mountWorld.x, groundHeight, mountWorld.z);
    this.contactNormal.copy(normal);
    this.surface = surface;
    let springForce = this.springRate * this.compression;
    const damperCoeff = this.compressionVelocity > 0 ? this.damperBump : this.damperRebound;
    let damperForce = damperCoeff * this.compressionVelocity;
    damperForce = clamp(damperForce, -springForce * 0.9 - 2000, 14000);
    let bumpStopForce = 0;
    const bumpThreshold = this.suspensionTravel * 0.72;
    if (this.compression > bumpThreshold) {
      const excess = this.compression - bumpThreshold;
      bumpStopForce = this.bumpStopRate * excess * excess * 8;
    }
    let total = springForce + damperForce + bumpStopForce;
    total = Math.max(0, total);
    this.suspensionForce = total;
    this.load = total;
    const forceDir = normal.clone();
    if (forceDir.y < 0.2) forceDir.set(0, 1, 0);
    const force = forceDir.scale(total);
    return { grounded: true, force, mountWorld, springForce, damperForce, bumpStopForce };
  }
  applyAntiRoll(extraForce) {
    if (!this.grounded) return Vec3.zero();
    const adjusted = Math.max(0, this.suspensionForce + extraForce);
    const delta = adjusted - this.suspensionForce;
    this.suspensionForce = adjusted;
    this.load = adjusted;
    return this.contactNormal.scale(delta);
  }
  computeTireForces(body, dt) {
    if (!this.grounded || this.load <= 1) {
      this.forceLong = 0;
      this.forceLat = 0;
      this.slipRatio = 0;
      this.slipAngle = 0;
      return Vec3.zero();
    }
    const dirs = wheelWorldDirections(body.forward(), body.right(), this.steerAngle);
    const contactVel = body.velocityAtPoint(this.contactPoint);
    const decomposed = decomposeVelocity(contactVel, dirs.forward, dirs.right);
    const surface = this.surface || { muLong: 1, muLat: 1, rolling: 0.012 };
    const result = this.tire.computeForces({
      load: this.load,
      muLong: surface.muLong,
      muLat: surface.muLat,
      surfaceRolling: surface.rolling,
      wheelAngularSpeed: this.angularSpeed,
      longitudinalVelocity: decomposed.longitudinal,
      lateralVelocity: decomposed.lateral,
      dt,
    });
    this.forceLong = result.forceLong;
    this.forceLat = result.forceLat;
    this.slipRatio = result.slipRatio;
    this.slipAngle = result.slipAngle;
    const horizontalForward = dirs.forward.horizontal().normalized();
    const horizontalRight = dirs.right.horizontal().normalized();
    const force = horizontalForward.scale(result.forceLong)
      .add(horizontalRight.scale(result.forceLat));
    const normal = this.contactNormal;
    const intoGround = force.dot(normal);
    if (intoGround < 0) force.subInPlace(normal.scale(intoGround));
    return force;
  }
  integrateSpin(dt, driveTorque, brakeTorque, handbrakeTorque = 0) {
    this.driveTorque = driveTorque;
    this.brakeTorque = brakeTorque + handbrakeTorque;
    const tireReaction = -this.forceLong * this.radius;
    let netTorque = driveTorque + tireReaction;
    const totalBrake = brakeTorque + handbrakeTorque;
    if (totalBrake > 0) {
      const brakeDirection = this.angularSpeed !== 0
        ? Math.sign(this.angularSpeed)
        : Math.sign(driveTorque);
      const brakeApplied = Math.min(
        totalBrake,
        Math.abs(this.angularSpeed) * this.inertia / Math.max(dt, 1e-6) + Math.abs(netTorque),
      );
      netTorque -= brakeDirection * brakeApplied;
      if (Math.abs(this.angularSpeed) < 0.4 && Math.abs(driveTorque) < totalBrake) {
        this.angularSpeed = 0;
        this.rotation += this.angularSpeed * dt;
        return;
      }
    }
    const bearingDrag = -this.angularSpeed * 0.08;
    netTorque += bearingDrag;
    const angularAccel = netTorque / Math.max(0.05, this.inertia);
    this.angularSpeed += angularAccel * dt;
    this.angularSpeed = clamp(this.angularSpeed, -260, 260);
    this.rotation = (this.rotation + this.angularSpeed * dt) % (Math.PI * 2);
  }
  surfaceSpeed() { return this.angularSpeed * this.radius; }
  isLocked() {
    return this.grounded && Math.abs(this.angularSpeed) < 0.5 && this.brakeTorque > 100;
  }
  isSpinning() {
    return this.grounded && Math.abs(this.slipRatio) > 0.35 && this.driveTorque > 50;
  }
  snapshot() {
    return {
      angularSpeed: this.angularSpeed,
      rotation: this.rotation,
      steerAngle: this.steerAngle,
      suspensionLength: this.suspensionLength,
      previousSuspensionLength: this.previousSuspensionLength,
      compression: this.compression,
      compressionVelocity: this.compressionVelocity,
      grounded: this.grounded,
      load: this.load,
      suspensionForce: this.suspensionForce,
      forceLong: this.forceLong,
      forceLat: this.forceLat,
      slipRatio: this.slipRatio,
      slipAngle: this.slipAngle,
      driveTorque: this.driveTorque,
      brakeTorque: this.brakeTorque,
      absActive: this.absActive,
      contactPoint: this.contactPoint.toArray(),
      contactNormal: this.contactNormal.toArray(),
      surfaceName: this.surface ? this.surface.name : null,
      tire: this.tire.snapshot(),
    };
  }
  restore(snap) {
    this.angularSpeed = snap.angularSpeed;
    this.rotation = snap.rotation;
    this.steerAngle = snap.steerAngle;
    this.suspensionLength = snap.suspensionLength;
    this.previousSuspensionLength = snap.previousSuspensionLength ?? snap.suspensionLength;
    this.compression = snap.compression ?? 0;
    this.compressionVelocity = snap.compressionVelocity ?? 0;
    this.grounded = snap.grounded ?? false;
    this.load = snap.load ?? 0;
    this.suspensionForce = snap.suspensionForce ?? 0;
    this.forceLong = snap.forceLong ?? 0;
    this.forceLat = snap.forceLat ?? 0;
    this.slipRatio = snap.slipRatio ?? 0;
    this.slipAngle = snap.slipAngle ?? 0;
    this.driveTorque = snap.driveTorque ?? 0;
    this.brakeTorque = snap.brakeTorque ?? 0;
    this.absActive = snap.absActive ?? false;
    if (snap.contactPoint) this.contactPoint = Vec3.fromArray(snap.contactPoint);
    if (snap.contactNormal) this.contactNormal = Vec3.fromArray(snap.contactNormal);
    this.tire.restore(snap.tire);
  }
  reset() {
    this.angularSpeed = 0;
    this.rotation = 0;
    this.steerAngle = 0;
    this.grounded = false;
    this.load = 0;
    this.forceLong = 0;
    this.forceLat = 0;
    this.tire.reset();
  }
}
export function antiRollForces(wheels, stiffnessFront, stiffnessRear) {
  const result = new Map();
  const axles = [
    { left: wheels.find((w) => w.isFront && w.isLeft), right: wheels.find((w) => w.isFront && !w.isLeft), k: stiffnessFront },
    { left: wheels.find((w) => !w.isFront && w.isLeft), right: wheels.find((w) => !w.isFront && !w.isLeft), k: stiffnessRear },
  ];
  for (const axle of axles) {
    if (!axle.left || !axle.right) continue;
    if (!axle.left.grounded || !axle.right.grounded) {
      result.set(axle.left, 0);
      result.set(axle.right, 0);
      continue;
    }
    const diff = axle.left.compression - axle.right.compression;
    const force = axle.k * diff;
    result.set(axle.left, -force);
    result.set(axle.right, force);
  }
  return result;
}
export function staticSag(massPerCorner, springRate) {
  return massPerCorner * 9.81 / springRate;
}
export function rideFrequencyHz(massPerCorner, springRate) {
  return Math.sqrt(springRate / massPerCorner) / (2 * Math.PI);
}
export function dampingRatio(massPerCorner, springRate, damper) {
  return damper / (2 * Math.sqrt(massPerCorner * springRate));
}
export function createWheelSet(config) {
  const halfTrackF = config.trackFront / 2;
  const halfTrackR = config.trackRear / 2;
  const halfBase = config.wheelbase / 2;
  const mountY = config.mountY ?? -0.18;
  const common = {
    radius: config.wheelRadius,
    width: config.wheelWidth,
    compound: config.compound,
    suspensionRestLength: config.suspensionRestLength,
    suspensionTravel: config.suspensionTravel,
    referenceLoad: config.referenceLoad,
  };
  const wheels = [
    new Wheel({
      ...common, name: 'FL', isFront: true, isLeft: true, steerable: true,
      localPosition: new Vec3(-halfTrackF, mountY, halfBase),
      springRate: config.springRateFront, damperBump: config.damperBumpFront,
      damperRebound: config.damperReboundFront, camber: config.camberFront,
    }),
    new Wheel({
      ...common, name: 'FR', isFront: true, isLeft: false, steerable: true,
      localPosition: new Vec3(halfTrackF, mountY, halfBase),
      springRate: config.springRateFront, damperBump: config.damperBumpFront,
      damperRebound: config.damperReboundFront, camber: config.camberFront,
    }),
    new Wheel({
      ...common, name: 'RL', isFront: false, isLeft: true, steerable: false,
      localPosition: new Vec3(-halfTrackR, mountY, -halfBase),
      springRate: config.springRateRear, damperBump: config.damperBumpRear,
      damperRebound: config.damperReboundRear, camber: config.camberRear,
      radius: config.wheelRadiusRear ?? config.wheelRadius,
      width: config.wheelWidthRear ?? config.wheelWidth,
    }),
    new Wheel({
      ...common, name: 'RR', isFront: false, isLeft: false, steerable: false,
      localPosition: new Vec3(halfTrackR, mountY, -halfBase),
      springRate: config.springRateRear, damperBump: config.damperBumpRear,
      damperRebound: config.damperReboundRear, camber: config.camberRear,
      radius: config.wheelRadiusRear ?? config.wheelRadius,
      width: config.wheelWidthRear ?? config.wheelWidth,
    }),
  ];
  return wheels;
}
