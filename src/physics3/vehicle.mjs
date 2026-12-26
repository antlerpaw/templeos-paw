import { Vec3, clamp, lerp, hashNumbers } from './vec.mjs';
import { Quat } from './quat.mjs';
import { RigidBody } from './rigid.mjs';
import { FlatGround } from './terrain.mjs';
import { createWheelSet, antiRollForces } from './suspension.mjs';
import { Drivetrain } from './drivetrain.mjs';
import { Aerodynamics, BrakeSystem, Steering, StabilityControl } from './aero.mjs';
import { getPreset } from './presets.mjs';
export const DEFAULT_INPUT = Object.freeze({
  throttle: 0, brake: 0, steer: 0, handbrake: 0,
  clutch: undefined, gear: null, shiftUp: false, shiftDown: false,
});
export function normalizeInput(input = {}) {
  return {
    throttle: clamp(input.throttle ?? 0, 0, 1),
    brake: clamp(input.brake ?? 0, 0, 1),
    steer: clamp(input.steer ?? 0, -1, 1),
    handbrake: clamp(input.handbrake ?? 0, 0, 1),
    clutch: input.clutch === undefined ? undefined : clamp(input.clutch, 0, 1),
    gear: input.gear ?? null,
    shiftUp: Boolean(input.shiftUp),
    shiftDown: Boolean(input.shiftDown),
  };
}
export class Vehicle {
  constructor(options = {}) {
    const preset = options.preset ? getPreset(options.preset) : {};
    const config = { ...preset, ...options };
    delete config.preset;
    this.config = config;
    this.presetName = options.preset || 'custom';
    this.mass = config.mass ?? 1400;
    this.dimensions = Array.isArray(config.dimensions)
      ? Vec3.fromArray(config.dimensions)
      : (config.dimensions || new Vec3(1.85, 0.58, 4.6));
    this.wheelbase = config.wheelbase ?? 2.75;
    this.trackFront = config.trackFront ?? 1.58;
    this.trackRear = config.trackRear ?? 1.58;
    this.cgHeight = config.cgHeight ?? 0.5;
    const startPosition = config.position
      ? (Array.isArray(config.position) ? Vec3.fromArray(config.position) : config.position.clone())
      : new Vec3(0, this.spawnHeight(config), 0);
    const yaw = config.yaw ?? 0;
    this.body = new RigidBody({
      mass: this.mass,
      position: startPosition,
      velocity: config.velocity ? Vec3.fromArray(config.velocity) : Vec3.zero(),
      orientation: config.orientation || Quat.fromYaw(yaw),
      dimensions: this.dimensions,
      inertiaScale: config.inertiaScale ?? 1.05,
      linearDamping: config.linearDamping ?? 0.005,
      angularDamping: config.angularDamping ?? 0.12,
      canSleep: false,
    });
    const sagEstimate = this.mass * 9.81 / 4 / (config.springRateFront ?? 38000);
    const computedMountY = (config.wheelRadius ?? 0.34)
      + (config.suspensionRestLength ?? 0.4) - sagEstimate - this.cgHeight;
    this.mountY = computedMountY;
    this.wheels = createWheelSet({
      trackFront: this.trackFront,
      trackRear: this.trackRear,
      wheelbase: this.wheelbase,
      mountY: computedMountY,
      wheelRadius: config.wheelRadius ?? 0.34,
      wheelWidth: config.wheelWidth ?? 0.25,
      wheelWidthRear: config.wheelWidthRear,
      wheelRadiusRear: config.wheelRadiusRear,
      compound: config.compound || 'sport',
      suspensionRestLength: config.suspensionRestLength ?? 0.4,
      suspensionTravel: config.suspensionTravel ?? 0.19,
      springRateFront: config.springRateFront ?? 38000,
      springRateRear: config.springRateRear ?? 40000,
      damperBumpFront: config.damperBumpFront ?? 3400,
      damperReboundFront: config.damperReboundFront ?? 4500,
      damperBumpRear: config.damperBumpRear ?? 3600,
      damperReboundRear: config.damperReboundRear ?? 4700,
      camberFront: config.camberFront ?? -0.025,
      camberRear: config.camberRear ?? -0.03,
      referenceLoad: config.referenceLoad ?? this.mass * 9.81 / 4,
    });
    this.drivetrain = new Drivetrain({
      engine: config.engine || 'turboI4',
      gearbox: config.gearbox || 'manual6',
      layout: config.layout || 'RWD',
      frontBias: config.frontBias,
      differential: config.differential || 'lsd',
      tractionControl: config.tractionControl ?? true,
      engineOverrides: config.engineOverrides,
      gearboxOverrides: config.gearboxOverrides,
    });
    this.aero = new Aerodynamics({
      dragCoeff: config.dragCoeff,
      frontalArea: config.frontalArea,
      downforceCoeffFront: config.downforceCoeffFront,
      downforceCoeffRear: config.downforceCoeffRear,
      wind: config.wind,
    });
    this.brakes = new BrakeSystem({
      maxTorqueFront: config.brakeTorqueFront,
      maxTorqueRear: config.brakeTorqueRear,
      biasFront: config.biasFront,
      abs: config.abs ?? true,
      handbrakeTorque: config.handbrakeTorque,
    });
    this.steering = new Steering({
      maxAngle: config.maxSteerAngle,
      wheelbase: this.wheelbase,
      track: this.trackFront,
      rearSteerMax: config.rearSteerMax ?? 0,
    });
    this.stability = new StabilityControl({
      enabled: config.stabilityControl ?? true,
      strength: config.stabilityStrength ?? 0.55,
    });
    this.antiRollFront = config.antiRollFront ?? 14000;
    this.antiRollRear = config.antiRollRear ?? 10000;
    this.terrain = config.terrain || new FlatGround(0, config.surface || 'asphalt');
    this.collisionWorld = config.collisionWorld || null;
    this.time = 0;
    this.stepCount = 0;
    this.distanceTravelled = 0;
    this.lastInput = normalizeInput();
    this.damage = 0;
    this.groundedWheels = 0;
    this.maxSpeedReached = 0;
    this.events = [];
  }
  spawnHeight(config) {
    return (config.cgHeight ?? this.cgHeight ?? 0.5) + 0.02;
  }
  get position() { return this.body.position; }
  get velocity() { return this.body.velocity; }
  get orientation() { return this.body.orientation; }
  speed() { return this.body.speed(); }
  speedKmh() { return this.speed() * 3.6; }
  forwardSpeed() { return this.body.forwardSpeed(); }
  lateralSpeed() { return this.body.lateralSpeed(); }
  heading() { return this.body.orientation.yaw(); }
  rpm() { return this.drivetrain.engine.rpm; }
  gear() { return this.drivetrain.gearbox.gear; }
  isGrounded() { return this.groundedWheels >= 2; }
  isAirborne() { return this.groundedWheels === 0; }
  step(rawInput, dt) {
    const input = normalizeInput(rawInput);
    this.lastInput = input;
    const substeps = Math.max(1, Math.min(16, Math.ceil(dt / (1 / 240))));
    const subDt = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      this.substep(input, subDt);
      if (i === 0) {
        input.shiftUp = false;
        input.shiftDown = false;
        input.gear = null;
      }
    }
    this.time += dt;
    this.stepCount++;
    this.distanceTravelled += this.speed() * dt;
    this.maxSpeedReached = Math.max(this.maxSpeedReached, this.speed());
  }
  substep(input, dt) {
    const body = this.body;
    this.steering.update(input.steer, this.forwardSpeed(), dt);
    this.steering.applyToWheels(this.wheels, this.forwardSpeed());
    const suspensionResults = new Map();
    for (const wheel of this.wheels) {
      const result = wheel.updateSuspension(body, this.terrain, dt);
      suspensionResults.set(wheel, result);
    }
    const antiRoll = antiRollForces(this.wheels, this.antiRollFront, this.antiRollRear);
    this.groundedWheels = 0;
    for (const wheel of this.wheels) {
      const result = suspensionResults.get(wheel);
      if (!result.grounded) continue;
      this.groundedWheels++;
      let force = result.force;
      const extra = antiRoll.get(wheel) || 0;
      if (extra !== 0) {
        const extraForce = wheel.applyAntiRoll(extra);
        force = force.add(extraForce);
      }
      body.addForceAtPoint(force, result.mountWorld);
    }
    const driveTorques = this.drivetrain.update(input, this.wheels, this.forwardSpeed(), dt);
    for (const wheel of this.wheels) {
      if (wheel.grounded) {
        const tireForce = wheel.computeTireForces(body, dt);
        body.addForceAtPoint(tireForce, wheel.contactPoint);
        const aligning = wheel.tire.aligningTorque(wheel.forceLat);
        if (wheel.isFront) body.addLocalTorque(new Vec3(0, aligning * 0.35, 0));
      } else {
        wheel.forceLong = 0;
        wheel.forceLat = 0;
      }
    }
    for (const wheel of this.wheels) {
      const driveTorque = driveTorques.get(wheel) || 0;
      const brakeTorque = this.brakes.torqueForWheel(wheel, input.brake, input.handbrake, dt);
      const handbrakeTorque = wheel.isFront ? 0 : 0;
      wheel.integrateSpin(dt, driveTorque, brakeTorque, handbrakeTorque);
    }
    this.aero.apply(body, this.wheelbase);
    this.stability.update(body, this.steering.angle, this.wheelbase, dt);
    this.applyGroundDrag(input, dt);
    body.integrate(dt);
    if (this.collisionWorld) {
      const contacts = this.collisionWorld.collideBody(body, this.dimensions, dt);
      for (const contact of contacts) {
        this.damage = clamp(this.damage + contact.damage * 0.25, 0, 1);
        this.events.push({ type: 'collision', time: this.time, ...contact });
      }
    }
    this.keepAboveTerrain(dt);
  }
  applyGroundDrag(input, dt) {
    if (this.groundedWheels === 0) return;
    let surfaceDrag = 0;
    let count = 0;
    for (const wheel of this.wheels) {
      if (wheel.grounded && wheel.surface) {
        surfaceDrag += wheel.surface.drag || 0;
        count++;
      }
    }
    if (count === 0) return;
    const avgDrag = surfaceDrag / count;
    if (avgDrag <= 0) return;
    const force = this.body.velocity.horizontal().scale(-avgDrag * this.mass * 2.2);
    this.body.addForce(force);
  }
  keepAboveTerrain(dt) {
    const groundY = this.terrain.sampleHeight(this.position.x, this.position.z);
    const minY = groundY + this.dimensions.y * 0.32;
    if (this.position.y < minY) {
      this.position.y = minY;
      if (this.body.velocity.y < 0) this.body.velocity.y *= -0.12;
      const up = this.body.up();
      if (up.y < 0.25 && this.speed() < 3) {
        const yaw = this.heading();
        this.body.orientation = this.body.orientation.slerpTo(Quat.fromYaw(yaw), 0.08);
      }
    }
  }
  reset(position = null, yaw = 0) {
    const pos = position
      ? (Array.isArray(position) ? Vec3.fromArray(position) : position.clone())
      : new Vec3(0, this.spawnHeight(this.config), 0);
    const groundY = this.terrain.sampleHeight(pos.x, pos.z);
    if (pos.y <= groundY) pos.y = groundY + this.spawnHeight(this.config);
    this.body.teleport(pos, Quat.fromYaw(yaw));
    this.body.resetVelocity();
    for (const wheel of this.wheels) wheel.reset();
    this.drivetrain.engine.rpm = Math.max(this.drivetrain.engine.idleRpm, 900);
    this.drivetrain.engine.throttle = 0;
    this.drivetrain.gearbox.gear = 1;
    this.drivetrain.gearbox.shifting = 0;
    this.drivetrain.gearbox.pendingGear = null;
    this.steering.angle = 0;
    this.time = 0;
    this.stepCount = 0;
    this.distanceTravelled = 0;
    this.damage = 0;
    this.maxSpeedReached = 0;
    this.events.length = 0;
  }
  settle(seconds = 1.2, dt = 1 / 120) {
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i++) this.step({ brake: 0.4 }, dt);
    this.body.velocity.scaleInPlace(0.05);
    this.body.angularVelocity.scaleInPlace(0.05);
    for (const wheel of this.wheels) wheel.angularSpeed *= 0.05;
    this.time = 0;
    this.stepCount = 0;
    this.distanceTravelled = 0;
  }
  telemetry() {
    return {
      time: this.time,
      position: this.position.clone(),
      velocity: this.velocity.clone(),
      speed: this.speed(),
      speedKmh: this.speedKmh(),
      forwardSpeed: this.forwardSpeed(),
      lateralSpeed: this.lateralSpeed(),
      heading: this.heading(),
      rpm: this.rpm(),
      gear: this.gear(),
      throttle: this.lastInput.throttle,
      brake: this.lastInput.brake,
      steer: this.lastInput.steer,
      steerAngle: this.steering.angle,
      groundedWheels: this.groundedWheels,
      damage: this.damage,
      dragForce: this.aero.lastDragForce,
      downforce: this.aero.lastDownforce,
      wheels: this.wheels.map((w) => ({
        name: w.name,
        grounded: w.grounded,
        load: w.load,
        slipRatio: w.slipRatio,
        slipAngle: w.slipAngle,
        forceLong: w.forceLong,
        forceLat: w.forceLat,
        angularSpeed: w.angularSpeed,
        suspensionLength: w.suspensionLength,
        compression: w.compression,
        absActive: w.absActive,
        surface: w.surface ? w.surface.name : null,
        temperature: w.tire.temperature,
        wear: w.tire.wear,
      })),
    };
  }
  kineticEnergy() { return this.body.kineticEnergy(); }
  totalEnergy() { return this.body.totalEnergy(); }
  stateHash() {
    const values = [
      this.position.x, this.position.y, this.position.z,
      this.velocity.x, this.velocity.y, this.velocity.z,
      this.orientation.x, this.orientation.y, this.orientation.z, this.orientation.w,
      this.body.angularVelocity.x, this.body.angularVelocity.y, this.body.angularVelocity.z,
      this.rpm(), this.gear(),
      ...this.wheels.map((w) => w.angularSpeed),
    ];
    return hashNumbers(values);
  }
  snapshot() {
    return {
      body: this.body.snapshot(),
      wheels: this.wheels.map((w) => w.snapshot()),
      drivetrain: this.drivetrain.snapshot(),
      steering: this.steering.snapshot(),
      brakes: this.brakes.snapshot(),
      time: this.time,
      stepCount: this.stepCount,
      distanceTravelled: this.distanceTravelled,
      damage: this.damage,
      groundedWheels: this.groundedWheels,
      maxSpeedReached: this.maxSpeedReached,
      lastInput: { ...this.lastInput },
    };
  }
  restore(snap) {
    this.body.restore(snap.body);
    this.wheels.forEach((w, i) => w.restore(snap.wheels[i]));
    this.drivetrain.restore(snap.drivetrain);
    this.steering.restore(snap.steering);
    this.brakes.restore(snap.brakes);
    this.time = snap.time;
    this.stepCount = snap.stepCount;
    this.distanceTravelled = snap.distanceTravelled;
    this.damage = snap.damage;
    this.groundedWheels = snap.groundedWheels ?? 0;
    this.maxSpeedReached = snap.maxSpeedReached ?? 0;
    if (snap.lastInput) this.lastInput = normalizeInput(snap.lastInput);
  }
  clone() {
    const copy = new Vehicle({ ...this.config, preset: this.presetName === 'custom' ? undefined : this.presetName });
    copy.restore(this.snapshot());
    copy.terrain = this.terrain;
    return copy;
  }
}
export function simulate(vehicle, inputFn, seconds, dt = 1 / 120) {
  const steps = Math.round(seconds / dt);
  const samples = [];
  for (let i = 0; i < steps; i++) {
    const input = typeof inputFn === 'function' ? inputFn(vehicle, i * dt, i) : inputFn;
    vehicle.step(input, dt);
    if (i % 12 === 0) samples.push(vehicle.telemetry());
  }
  return samples;
}
export function measureAcceleration(preset, seconds = 6) {
  const vehicle = new Vehicle({ preset });
  vehicle.settle();
  const start = vehicle.position.clone();
  simulate(vehicle, { throttle: 1 }, seconds);
  return {
    preset,
    finalSpeedKmh: vehicle.speedKmh(),
    distance: vehicle.position.distanceXZTo(start),
    gear: vehicle.gear(),
    rpm: vehicle.rpm(),
  };
}
export function measureBraking(preset, startSpeed = 27.8) {
  const vehicle = new Vehicle({ preset });
  vehicle.settle();
  vehicle.body.velocity.copy(vehicle.body.forward().scale(startSpeed));
  for (const wheel of vehicle.wheels) wheel.angularSpeed = startSpeed / wheel.radius;
  const start = vehicle.position.clone();
  let time = 0;
  const dt = 1 / 120;
  while (vehicle.speed() > 0.5 && time < 20) {
    vehicle.step({ brake: 1 }, dt);
    time += dt;
  }
  return {
    preset,
    stoppingDistance: vehicle.position.distanceXZTo(start),
    stoppingTime: time,
    finalSpeed: vehicle.speed(),
  };
}
export { lerp };
