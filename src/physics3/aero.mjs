import { Vec3, clamp, lerp, moveTowards } from './vec.mjs';
export class Aerodynamics {
  constructor(options = {}) {
    this.dragCoeff = options.dragCoeff ?? 0.32;
    this.frontalArea = options.frontalArea ?? 2.2;
    this.airDensity = options.airDensity ?? 1.225;
    this.downforceCoeffFront = options.downforceCoeffFront ?? 0.18;
    this.downforceCoeffRear = options.downforceCoeffRear ?? 0.24;
    this.liftCoeff = options.liftCoeff ?? 0;
    this.sideCoeff = options.sideCoeff ?? 0.55;
    this.yawMomentCoeff = options.yawMomentCoeff ?? 0.08;
    this.wind = options.wind ? options.wind.clone() : Vec3.zero();
    this.lastDragForce = 0;
    this.lastDownforce = 0;
    this.lastSideForce = 0;
  }
  dynamicPressure(speed) {
    return 0.5 * this.airDensity * speed * speed;
  }
  dragForceMagnitude(speed) {
    return this.dynamicPressure(Math.abs(speed)) * this.dragCoeff * this.frontalArea;
  }
  downforceMagnitude(speed) {
    const q = this.dynamicPressure(Math.abs(speed));
    const coeff = this.downforceCoeffFront + this.downforceCoeffRear - this.liftCoeff;
    return q * coeff * this.frontalArea;
  }
  terminalSpeed(enginePowerWatts) {
    const k = 0.5 * this.airDensity * this.dragCoeff * this.frontalArea;
    if (k <= 0) return Infinity;
    return Math.cbrt(enginePowerWatts / k);
  }
  apply(body, wheelbase) {
    const relativeWind = body.velocity.sub(this.wind);
    const speed = relativeWind.length();
    if (speed < 0.01) {
      this.lastDragForce = 0;
      this.lastDownforce = 0;
      this.lastSideForce = 0;
      return;
    }
    const q = this.dynamicPressure(speed);
    const dragMag = q * this.dragCoeff * this.frontalArea;
    const dragDir = relativeWind.normalized().negate();
    body.addForce(dragDir.scale(dragMag));
    this.lastDragForce = dragMag;
    const forwardSpeed = body.forwardSpeed();
    const qForward = this.dynamicPressure(Math.abs(forwardSpeed));
    const frontDown = qForward * this.downforceCoeffFront * this.frontalArea;
    const rearDown = qForward * this.downforceCoeffRear * this.frontalArea;
    const lift = qForward * this.liftCoeff * this.frontalArea;
    const downDir = body.up().negate();
    body.addForceAtLocalPoint(downDir.scale(frontDown), new Vec3(0, 0.1, wheelbase / 2));
    body.addForceAtLocalPoint(downDir.scale(rearDown), new Vec3(0, 0.1, -wheelbase / 2));
    if (lift > 0) body.addForce(body.up().scale(lift));
    this.lastDownforce = frontDown + rearDown - lift;
    const lateralSpeed = body.lateralSpeed();
    const sideForce = -signOf(lateralSpeed) * this.dynamicPressure(Math.abs(lateralSpeed))
      * this.sideCoeff * this.frontalArea * 1.8;
    body.addLocalForce(new Vec3(sideForce, 0, 0));
    this.lastSideForce = sideForce;
    const yawRate = body.localAngularVelocity().y;
    const yawDamping = -yawRate * speed * this.yawMomentCoeff * this.frontalArea * 8;
    body.addLocalTorque(new Vec3(0, yawDamping, 0));
    const pitchMoment = (rearDown - frontDown) * 0.12;
    body.addLocalTorque(new Vec3(pitchMoment, 0, 0));
  }
  setWingAngle(frontDeg, rearDeg) {
    this.downforceCoeffFront = clamp(0.05 + frontDeg * 0.018, 0, 0.9);
    this.downforceCoeffRear = clamp(0.06 + rearDeg * 0.022, 0, 1.1);
    this.dragCoeff = clamp(this.dragCoeff + (frontDeg + rearDeg) * 0.0008, 0.2, 1.2);
  }
}
function signOf(v) {
  if (v > 0) return 1;
  if (v < 0) return -1;
  return 0;
}
export class BrakeSystem {
  constructor(options = {}) {
    this.maxTorqueFront = options.maxTorqueFront ?? 2400;
    this.maxTorqueRear = options.maxTorqueRear ?? 1500;
    this.biasFront = options.biasFront ?? 0.62;
    this.absEnabled = options.abs ?? true;
    this.absSlipThreshold = options.absSlipThreshold ?? -0.18;
    this.handbrakeTorque = options.handbrakeTorque ?? 3200;
    this.pedal = 0;
    this.temperatureFront = 80;
    this.temperatureRear = 70;
    this.fadeStartTemp = options.fadeStartTemp ?? 450;
  }
  fadeFactor(temperature) {
    if (temperature < this.fadeStartTemp) return 1;
    return clamp(1 - (temperature - this.fadeStartTemp) / 600, 0.45, 1);
  }
  torqueForWheel(wheel, pedal, handbrake, dt) {
    this.pedal = pedal;
    let torque = 0;
    if (wheel.isFront) {
      torque = pedal * this.maxTorqueFront * (this.biasFront / 0.62) * this.fadeFactor(this.temperatureFront);
    } else {
      torque = pedal * this.maxTorqueRear * ((1 - this.biasFront) / 0.38) * this.fadeFactor(this.temperatureRear);
      torque += handbrake * this.handbrakeTorque;
    }
    wheel.absActive = false;
    if (this.absEnabled && pedal > 0.05 && wheel.grounded && handbrake < 0.1) {
      if (wheel.slipRatio < this.absSlipThreshold) {
        const excess = Math.abs(wheel.slipRatio - this.absSlipThreshold);
        const modulation = clamp(1 - excess * 2.4, 0.12, 1);
        torque *= modulation;
        wheel.absActive = true;
      }
      if (Math.abs(wheel.angularSpeed) < 1.2 && pedal > 0.3) {
        torque *= 0.35;
        wheel.absActive = true;
      }
    }
    const heat = torque * Math.abs(wheel.angularSpeed) * dt * 0.00012;
    if (wheel.isFront) {
      this.temperatureFront = clamp(this.temperatureFront + heat - (this.temperatureFront - 60) * dt * 0.01, 40, 900);
    } else {
      this.temperatureRear = clamp(this.temperatureRear + heat - (this.temperatureRear - 55) * dt * 0.01, 40, 900);
    }
    return torque;
  }
  stoppingDistance(speed, mu = 1) {
    return speed * speed / (2 * mu * 9.81);
  }
  snapshot() {
    return { temperatureFront: this.temperatureFront, temperatureRear: this.temperatureRear };
  }
  restore(snap) {
    this.temperatureFront = snap.temperatureFront;
    this.temperatureRear = snap.temperatureRear;
  }
}
export class Steering {
  constructor(options = {}) {
    this.maxAngle = options.maxAngle ?? 0.62;
    this.maxAngleHighSpeed = options.maxAngleHighSpeed ?? 0.16;
    this.speedForMinAngle = options.speedForMinAngle ?? 38;
    this.turnRate = options.turnRate ?? 3.2;
    this.returnRate = options.returnRate ?? 4.5;
    this.wheelbase = options.wheelbase ?? 2.7;
    this.track = options.track ?? 1.55;
    this.ackermann = options.ackermann ?? 0.85;
    this.angle = 0;
    this.targetAngle = 0;
    this.rearSteerMax = options.rearSteerMax ?? 0;
  }
  maxAngleAtSpeed(speed) {
    const t = clamp(Math.abs(speed) / this.speedForMinAngle, 0, 1);
    return lerp(this.maxAngle, this.maxAngleHighSpeed, t * t);
  }
  update(inputSteer, speed, dt) {
    const maxAngle = this.maxAngleAtSpeed(speed);
    this.targetAngle = clamp(inputSteer, -1, 1) * maxAngle;
    const rate = Math.abs(this.targetAngle) > Math.abs(this.angle)
      ? this.turnRate : this.returnRate;
    this.angle = moveTowards(this.angle, this.targetAngle, rate * dt);
    return this.angle;
  }
  ackermannAngles() {
    const angle = this.angle;
    if (Math.abs(angle) < 1e-5) return { left: 0, right: 0, center: 0 };
    const turnRadius = this.wheelbase / Math.tan(Math.abs(angle));
    const inner = Math.atan(this.wheelbase / Math.max(0.4, turnRadius - this.track / 2));
    const outer = Math.atan(this.wheelbase / (turnRadius + this.track / 2));
    const blendedInner = lerp(Math.abs(angle), inner, this.ackermann);
    const blendedOuter = lerp(Math.abs(angle), outer, this.ackermann);
    const s = signOf(angle);
    if (s > 0) {
      return { left: blendedOuter * s, right: blendedInner * s, center: angle };
    }
    return { left: blendedInner * s, right: blendedOuter * s, center: angle };
  }
  rearSteerAngle(speed) {
    if (this.rearSteerMax === 0) return 0;
    const direction = Math.abs(speed) < 12 ? -1 : 1;
    return clamp(this.angle * 0.28 * direction, -this.rearSteerMax, this.rearSteerMax);
  }
  applyToWheels(wheels, speed) {
    const angles = this.ackermannAngles();
    const rear = this.rearSteerAngle(speed);
    for (const wheel of wheels) {
      if (wheel.isFront && wheel.steerable) {
        wheel.steerAngle = wheel.isLeft ? angles.left : angles.right;
      } else if (!wheel.isFront && this.rearSteerMax > 0) {
        wheel.steerAngle = rear;
      } else if (!wheel.steerable) {
        wheel.steerAngle = 0;
      }
    }
    return angles;
  }
  turningRadius() {
    if (Math.abs(this.angle) < 1e-5) return Infinity;
    return this.wheelbase / Math.tan(Math.abs(this.angle));
  }
  snapshot() { return { angle: this.angle, targetAngle: this.targetAngle }; }
  restore(snap) {
    this.angle = snap.angle;
    this.targetAngle = snap.targetAngle;
  }
}
export class StabilityControl {
  constructor(options = {}) {
    this.enabled = options.enabled ?? true;
    this.strength = options.strength ?? 0.7;
    this.lastIntervention = 0;
  }
  desiredYawRate(steerAngle, speed, wheelbase) {
    if (Math.abs(speed) < 1) return 0;
    const kinematic = speed * Math.tan(steerAngle) / wheelbase;
    const gripLimit = 9.81 * 1.05 / Math.max(4, Math.abs(speed));
    return clamp(kinematic, -gripLimit, gripLimit);
  }
  update(body, steerAngle, wheelbase, dt) {
    this.lastIntervention = 0;
    if (!this.enabled) return 0;
    const speed = body.forwardSpeed();
    if (Math.abs(speed) < 4) return 0;
    const desired = this.desiredYawRate(steerAngle, speed, wheelbase);
    const actual = body.localAngularVelocity().y;
    const error = desired - actual;
    if (Math.abs(error) < 0.06) return 0;
    const torque = error * body.mass * 1.35 * this.strength;
    body.addLocalTorque(new Vec3(0, clamp(torque, -9000, 9000), 0));
    this.lastIntervention = Math.abs(error);
    return error;
  }
}
export function weightTransfer(mass, accel, cgHeight, wheelbase) {
  return mass * accel * cgHeight / wheelbase;
}
export function lateralWeightTransfer(mass, lateralAccel, cgHeight, track) {
  return mass * lateralAccel * cgHeight / track;
}
export function rollAngleEstimate(lateralAccel, rollStiffness, mass, cgHeight) {
  const moment = mass * lateralAccel * cgHeight;
  return moment / Math.max(1000, rollStiffness);
}
