import { clamp, lerp, interpCurve, curvePeak, sign } from './vec.mjs';
export const ENGINE_PRESETS = {
  economyI4: {
    idleRpm: 800, redlineRpm: 6200, limiterRpm: 6400, inertia: 0.18,
    torqueCurve: [[800, 95], [1500, 125], [2500, 148], [3500, 155], [4500, 150], [5500, 132], [6200, 112]],
    engineBraking: 28, throttleResponse: 7,
  },
  turboI4: {
    idleRpm: 850, redlineRpm: 6800, limiterRpm: 7000, inertia: 0.2,
    torqueCurve: [[850, 110], [1800, 210], [2800, 320], [4000, 350], [5200, 335], [6200, 295], [6800, 250]],
    engineBraking: 36, throttleResponse: 5.5, turboLag: 0.55,
  },
  v6: {
    idleRpm: 750, redlineRpm: 7200, limiterRpm: 7400, inertia: 0.26,
    torqueCurve: [[750, 150], [2000, 265], [3500, 345], [4800, 380], [6000, 355], [7200, 300]],
    engineBraking: 44, throttleResponse: 8,
  },
  v8: {
    idleRpm: 700, redlineRpm: 7000, limiterRpm: 7200, inertia: 0.34,
    torqueCurve: [[700, 210], [2000, 390], [3500, 510], [4800, 545], [6000, 500], [7000, 420]],
    engineBraking: 58, throttleResponse: 8.5,
  },
  v12: {
    idleRpm: 900, redlineRpm: 8500, limiterRpm: 8700, inertia: 0.3,
    torqueCurve: [[900, 220], [2500, 430], [4500, 590], [6500, 640], [8000, 570], [8500, 520]],
    engineBraking: 52, throttleResponse: 10,
  },
  diesel: {
    idleRpm: 750, redlineRpm: 4500, limiterRpm: 4700, inertia: 0.38,
    torqueCurve: [[750, 240], [1500, 480], [2200, 560], [3000, 540], [4000, 440], [4500, 380]],
    engineBraking: 85, throttleResponse: 4.5, turboLag: 0.8,
  },
  electric: {
    idleRpm: 0, redlineRpm: 16000, limiterRpm: 16500, inertia: 0.08,
    torqueCurve: [[0, 420], [3000, 420], [7000, 380], [11000, 280], [16000, 175]],
    engineBraking: 0, throttleResponse: 30, regenTorque: 260,
  },
  rotary: {
    idleRpm: 1000, redlineRpm: 9000, limiterRpm: 9300, inertia: 0.14,
    torqueCurve: [[1000, 90], [3000, 175], [5500, 235], [7500, 225], [9000, 185]],
    engineBraking: 22, throttleResponse: 11,
  },
};
export const GEARBOX_PRESETS = {
  manual5: { ratios: [3.45, 2.06, 1.37, 1.0, 0.78], reverse: 3.2, finalDrive: 3.9, shiftTime: 0.32 },
  manual6: { ratios: [3.62, 2.19, 1.54, 1.18, 0.94, 0.76], reverse: 3.4, finalDrive: 3.7, shiftTime: 0.28 },
  auto8: { ratios: [4.7, 3.13, 2.1, 1.67, 1.29, 1.0, 0.84, 0.67], reverse: 3.3, finalDrive: 3.2, shiftTime: 0.16 },
  dct7: { ratios: [3.9, 2.45, 1.72, 1.31, 1.04, 0.85, 0.7], reverse: 3.1, finalDrive: 3.55, shiftTime: 0.07 },
  race6: { ratios: [2.9, 2.15, 1.68, 1.36, 1.13, 0.96], reverse: 2.6, finalDrive: 3.4, shiftTime: 0.05 },
  evSingle: { ratios: [1.0], reverse: 1.0, finalDrive: 9.2, shiftTime: 0 },
  truck6: { ratios: [5.8, 3.6, 2.3, 1.5, 1.0, 0.74], reverse: 5.2, finalDrive: 4.4, shiftTime: 0.45 },
};
export class Engine {
  constructor(presetName = 'turboI4', overrides = {}) {
    const preset = ENGINE_PRESETS[presetName] || ENGINE_PRESETS.turboI4;
    this.presetName = presetName;
    this.idleRpm = overrides.idleRpm ?? preset.idleRpm;
    this.redlineRpm = overrides.redlineRpm ?? preset.redlineRpm;
    this.limiterRpm = overrides.limiterRpm ?? preset.limiterRpm;
    this.inertia = overrides.inertia ?? preset.inertia;
    this.torqueCurve = overrides.torqueCurve || preset.torqueCurve;
    this.engineBraking = overrides.engineBraking ?? preset.engineBraking;
    this.throttleResponse = overrides.throttleResponse ?? preset.throttleResponse;
    this.turboLag = overrides.turboLag ?? preset.turboLag ?? 0;
    this.regenTorque = overrides.regenTorque ?? preset.regenTorque ?? 0;
    this.rpm = Math.max(this.idleRpm, 900);
    this.throttle = 0;
    this.boost = 0;
    this.limiterActive = false;
    this.stalled = false;
    this.peak = curvePeak(this.torqueCurve);
  }
  torqueAt(rpm) {
    return interpCurve(this.torqueCurve, clamp(rpm, 0, this.limiterRpm));
  }
  powerKwAt(rpm) {
    return this.torqueAt(rpm) * rpm * Math.PI / 30 / 1000;
  }
  peakPower() {
    let best = { rpm: 0, kw: 0 };
    for (let rpm = this.idleRpm; rpm <= this.redlineRpm; rpm += 100) {
      const kw = this.powerKwAt(rpm);
      if (kw > best.kw) best = { rpm, kw };
    }
    return best;
  }
  updateThrottle(target, dt) {
    const rate = this.throttleResponse;
    const factor = 1 - Math.exp(-rate * dt);
    this.throttle = lerp(this.throttle, clamp(target, 0, 1), factor);
    if (this.turboLag > 0) {
      const boostTarget = this.throttle * clamp((this.rpm - 1600) / 1800, 0, 1);
      const boostFactor = 1 - Math.exp(-dt / this.turboLag);
      this.boost = lerp(this.boost, boostTarget, boostFactor);
    } else {
      this.boost = this.throttle;
    }
  }
  outputTorque() {
    if (this.stalled) return 0;
    this.limiterActive = this.rpm >= this.limiterRpm;
    if (this.limiterActive && this.throttle > 0) return 0;
    const base = this.torqueAt(this.rpm);
    const boostFactor = this.turboLag > 0 ? lerp(0.55, 1, this.boost) : 1;
    const drive = base * this.throttle * boostFactor;
    const braking = this.engineBraking * (1 - this.throttle)
      * clamp((this.rpm - this.idleRpm) / 3000, 0, 1.4);
    return drive - braking;
  }
  freeRev(dt, loadTorque = 0) {
    const torque = this.outputTorque() - loadTorque;
    const angularAccel = torque / Math.max(0.03, this.inertia);
    this.rpm += angularAccel * dt * 60 / (2 * Math.PI);
    if (this.throttle < 0.05 && this.rpm < this.idleRpm) {
      this.rpm = lerp(this.rpm, this.idleRpm, 1 - Math.exp(-6 * dt));
    }
    this.rpm = clamp(this.rpm, 0, this.limiterRpm + 300);
    if (this.rpm < 350 && this.idleRpm > 0) this.stalled = true;
  }
  restart() {
    this.stalled = false;
    this.rpm = Math.max(this.idleRpm, 900);
  }
  snapshot() {
    return { rpm: this.rpm, throttle: this.throttle, boost: this.boost, stalled: this.stalled };
  }
  restore(snap) {
    this.rpm = snap.rpm;
    this.throttle = snap.throttle;
    this.boost = snap.boost;
    this.stalled = snap.stalled;
  }
}
export class Gearbox {
  constructor(presetName = 'manual6', overrides = {}) {
    const preset = GEARBOX_PRESETS[presetName] || GEARBOX_PRESETS.manual6;
    this.ratios = overrides.ratios || preset.ratios.slice();
    this.reverseRatio = overrides.reverse ?? preset.reverse;
    this.finalDrive = overrides.finalDrive ?? preset.finalDrive;
    this.shiftTime = overrides.shiftTime ?? preset.shiftTime;
    this.gear = 1;
    this.shifting = 0;
    this.pendingGear = null;
    this.shiftCooldown = 0;
    this.automatic = overrides.automatic ?? true;
    this.efficiency = overrides.efficiency ?? 0.92;
  }
  ratioForGear(gear) {
    if (gear === 0) return 0;
    if (gear === -1) return -this.reverseRatio;
    return this.ratios[clamp(gear - 1, 0, this.ratios.length - 1)];
  }
  totalRatio(gear = this.gear) {
    return this.ratioForGear(gear) * this.finalDrive;
  }
  maxGear() { return this.ratios.length; }
  requestShift(targetGear) {
    const clamped = clamp(Math.round(targetGear), -1, this.maxGear());
    if (clamped === this.gear || this.shifting > 0) return false;
    this.pendingGear = clamped;
    this.shifting = this.shiftTime;
    if (this.shiftTime <= 0) {
      this.gear = clamped;
      this.pendingGear = null;
    }
    return true;
  }
  shiftUp() { return this.requestShift(Math.min(this.maxGear(), this.gear + 1)); }
  shiftDown() { return this.requestShift(Math.max(1, this.gear - 1)); }
  update(dt) {
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    if (this.shifting > 0) {
      this.shifting -= dt;
      if (this.shifting <= 0 && this.pendingGear !== null) {
        this.gear = this.pendingGear;
        this.pendingGear = null;
        this.shiftCooldown = 0.25;
      }
    }
  }
  isShifting() { return this.shifting > 0; }
  autoShift(rpm, throttle, engine, speed) {
    if (!this.automatic || this.isShifting() || this.shiftCooldown > 0) return;
    if (this.gear <= 0) return;
    const upshiftRpm = lerp(engine.redlineRpm * 0.62, engine.redlineRpm * 0.97, throttle);
    if (rpm > upshiftRpm && this.gear < this.maxGear()) {
      this.shiftUp();
      return;
    }
    const downshiftRpm = lerp(engine.idleRpm + 900, engine.redlineRpm * 0.48, throttle);
    if (rpm < downshiftRpm && this.gear > 1 && speed > 2) {
      const nextRatio = this.totalRatio(this.gear - 1);
      const currentRatio = this.totalRatio(this.gear);
      const rpmAfter = rpm * nextRatio / Math.max(0.1, currentRatio);
      if (rpmAfter < engine.limiterRpm * 0.95) this.shiftDown();
    }
  }
  speedAtRpm(rpm, wheelRadius, gear = this.gear) {
    const ratio = this.totalRatio(gear);
    if (ratio === 0) return 0;
    const wheelRpm = rpm / Math.abs(ratio);
    return wheelRpm * 2 * Math.PI / 60 * wheelRadius;
  }
  rpmAtSpeed(speed, wheelRadius, gear = this.gear) {
    const wheelOmega = speed / Math.max(0.05, wheelRadius);
    return Math.abs(wheelOmega * this.totalRatio(gear)) * 60 / (2 * Math.PI);
  }
  snapshot() {
    return {
      gear: this.gear, shifting: this.shifting,
      pendingGear: this.pendingGear, shiftCooldown: this.shiftCooldown,
    };
  }
  restore(snap) {
    this.gear = snap.gear;
    this.shifting = snap.shifting;
    this.pendingGear = snap.pendingGear;
    this.shiftCooldown = snap.shiftCooldown ?? 0;
  }
}
export class Clutch {
  constructor(options = {}) {
    this.maxTorque = options.maxTorque ?? 900;
    this.engagement = 1;
    this.slipRpm = 0;
    this.temperature = 60;
  }
  update(targetEngagement, dt) {
    const rate = targetEngagement > this.engagement ? 7 : 14;
    this.engagement = lerp(this.engagement, clamp(targetEngagement, 0, 1), 1 - Math.exp(-rate * dt));
  }
  transmittedTorque(engineTorque, rpmDifference) {
    this.slipRpm = rpmDifference;
    const capacity = this.maxTorque * this.engagement;
    return clamp(engineTorque, -capacity, capacity) * this.engagement;
  }
  autoEngagement(speed, gear, throttle) {
    if (gear === 0) return 0;
    if (Math.abs(speed) < 7 && Math.abs(gear) === 1) return clamp(0.3 + throttle * 0.48 + Math.abs(speed) * 0.035, 0, 1);
    return 1;
  }
}
export function differentialSplit(leftSpeed, rightSpeed, type = 'lsd', preload = 0.25) {
  const speedDiff = leftSpeed - rightSpeed;
  if (type === 'open') return { left: 0.5, right: 0.5, lock: 0 };
  if (type === 'locked') {
    const bias = clamp(-speedDiff * 0.02, -0.45, 0.45);
    return { left: 0.5 + bias, right: 0.5 - bias, lock: 1 };
  }
  if (type === 'torsen') {
    const bias = clamp(-speedDiff * 0.012, -0.35, 0.35);
    return { left: 0.5 + bias, right: 0.5 - bias, lock: 0.7 };
  }
  const lock = clamp(preload + Math.abs(speedDiff) * 0.015, 0, 0.9);
  const bias = clamp(-speedDiff * 0.008 * lock, -0.4, 0.4);
  return { left: 0.5 + bias, right: 0.5 - bias, lock };
}
export class Drivetrain {
  constructor(options = {}) {
    this.engine = new Engine(options.engine || 'turboI4', options.engineOverrides);
    this.gearbox = new Gearbox(options.gearbox || 'manual6', options.gearboxOverrides);
    this.clutch = new Clutch(options.clutch);
    this.layout = options.layout || 'RWD';
    this.frontBias = options.frontBias ?? (this.layout === 'AWD' ? 0.42 : 0);
    this.differentialType = options.differential || 'lsd';
    this.tractionControl = options.tractionControl ?? true;
    this.tcCut = 0;
    this.lastWheelTorque = 0;
  }
  drivenWheels(wheels) {
    if (this.layout === 'FWD') return wheels.filter((w) => w.isFront);
    if (this.layout === 'RWD') return wheels.filter((w) => !w.isFront);
    return wheels.slice();
  }
  isDriven(wheel) {
    if (this.layout === 'FWD') return wheel.isFront;
    if (this.layout === 'RWD') return !wheel.isFront;
    return true;
  }
  update(input, wheels, vehicleSpeed, dt) {
    this.engine.updateThrottle(input.throttle, dt);
    if (input.shiftUp) this.gearbox.shiftUp();
    if (input.shiftDown) this.gearbox.shiftDown();
    if (input.gear !== undefined && input.gear !== null) this.gearbox.requestShift(input.gear);
    const driven = this.drivenWheels(wheels);
    const avgWheelOmega = driven.length
      ? driven.reduce((s, w) => s + w.angularSpeed, 0) / driven.length : 0;
    const ratio = this.gearbox.totalRatio();
    const coupledRpm = Math.abs(avgWheelOmega * ratio) * 60 / (2 * Math.PI);
    const clutchTarget = input.clutch !== undefined
      ? 1 - clamp(input.clutch, 0, 1)
      : this.clutch.autoEngagement(vehicleSpeed, this.gearbox.gear, input.throttle);
    const shiftingClutch = this.gearbox.isShifting() ? 0.08 : 1;
    this.clutch.update(clutchTarget * shiftingClutch, dt);
    if (Math.abs(vehicleSpeed) < 9 && Math.abs(this.gearbox.gear) === 1 && input.throttle > 0.08 && this.engine.idleRpm > 0) {
      const launchRpm = this.engine.idleRpm
        + (this.engine.redlineRpm * 0.6 - this.engine.idleRpm) * input.throttle;
      const target = Math.max(coupledRpm, launchRpm);
      this.engine.rpm = lerp(this.engine.rpm, target, 1 - Math.exp(-3.2 * dt));
    } else if (this.clutch.engagement > 0.75 && Math.abs(vehicleSpeed) > 2.5 && ratio !== 0) {
      this.engine.rpm = lerp(this.engine.rpm, Math.max(this.engine.idleRpm, coupledRpm), 0.65);
    } else {
      const load = this.clutch.engagement * Math.max(0, coupledRpm - this.engine.rpm) * 0.01;
      this.engine.freeRev(dt, load);
      if (this.clutch.engagement > 0.3) {
        const blend = this.clutch.engagement * 0.25;
        this.engine.rpm = lerp(this.engine.rpm, Math.max(this.engine.idleRpm, coupledRpm), blend);
      }
    }
    this.gearbox.update(dt);
    this.gearbox.autoShift(this.engine.rpm, input.throttle, this.engine, Math.abs(vehicleSpeed));
    let engineTorque = this.engine.outputTorque();
    if (input.throttle < 0.02 && this.engine.regenTorque > 0 && vehicleSpeed > 1) {
      engineTorque = -this.engine.regenTorque * clamp(vehicleSpeed / 12, 0, 1);
    }
    this.tcCut = Math.max(0, this.tcCut - dt * 2.5);
    if (this.tractionControl) {
      const maxSlip = Math.max(0, ...driven.map((w) => w.slipRatio));
      if (maxSlip > 0.28 && input.throttle > 0.25) {
        this.tcCut = clamp((maxSlip - 0.28) * 2.2, 0, 0.85);
      }
    }
    engineTorque *= (1 - this.tcCut);
    const clutchTorque = this.clutch.transmittedTorque(engineTorque, this.engine.rpm - coupledRpm);
    const wheelTorqueTotal = clutchTorque * ratio * this.gearbox.efficiency;
    this.lastWheelTorque = wheelTorqueTotal;
    const torques = new Map();
    for (const wheel of wheels) torques.set(wheel, 0);
    if (ratio === 0 || driven.length === 0) return torques;
    let frontTorque = 0;
    let rearTorque = 0;
    if (this.layout === 'AWD') {
      let bias = this.frontBias;
      const frontSlip = Math.max(0, ...wheels.filter((w) => w.isFront).map((w) => w.slipRatio));
      const rearSlip = Math.max(0, ...wheels.filter((w) => !w.isFront).map((w) => w.slipRatio));
      bias = clamp(bias + (rearSlip - frontSlip) * 0.25, 0.12, 0.85);
      frontTorque = wheelTorqueTotal * bias;
      rearTorque = wheelTorqueTotal * (1 - bias);
    } else if (this.layout === 'FWD') {
      frontTorque = wheelTorqueTotal;
    } else {
      rearTorque = wheelTorqueTotal;
    }
    this.distributeAxle(wheels.filter((w) => w.isFront), frontTorque, torques);
    this.distributeAxle(wheels.filter((w) => !w.isFront), rearTorque, torques);
    for (const wheel of driven) {
      const gripTorque = Math.max(180, wheel.load * 1.3 * wheel.radius);
      const allowance = this.tractionControl ? 1.12 : 2.1;
      const cap = gripTorque * allowance + 220;
      torques.set(wheel, clamp(torques.get(wheel) || 0, -cap * 1.4, cap));
    }
    return torques;
  }
  distributeAxle(axleWheels, axleTorque, torques) {
    if (axleWheels.length === 0 || axleTorque === 0) return;
    if (axleWheels.length === 1) {
      torques.set(axleWheels[0], axleTorque);
      return;
    }
    const left = axleWheels.find((w) => w.isLeft) || axleWheels[0];
    const right = axleWheels.find((w) => !w.isLeft) || axleWheels[1];
    const split = differentialSplit(left.angularSpeed, right.angularSpeed, this.differentialType);
    let leftShare = split.left;
    let rightShare = split.right;
    const totalLoad = left.load + right.load;
    if (totalLoad > 100 && this.differentialType !== 'open') {
      const loadShareLeft = left.load / totalLoad;
      leftShare = lerp(leftShare, loadShareLeft, 0.35 * split.lock);
      rightShare = 1 - leftShare;
    }
    torques.set(left, axleTorque * leftShare);
    torques.set(right, axleTorque * rightShare);
  }
  topSpeedEstimate(wheelRadius) {
    return this.gearbox.speedAtRpm(this.engine.redlineRpm, wheelRadius, this.gearbox.maxGear());
  }
  snapshot() {
    return {
      engine: this.engine.snapshot(),
      gearbox: this.gearbox.snapshot(),
      clutchEngagement: this.clutch.engagement,
      tcCut: this.tcCut,
    };
  }
  restore(snap) {
    this.engine.restore(snap.engine);
    this.gearbox.restore(snap.gearbox);
    this.clutch.engagement = snap.clutchEngagement;
    this.tcCut = snap.tcCut;
  }
}
export function wheelTorqueToForce(torque, radius) {
  return torque / Math.max(0.05, radius);
}
export function estimateAcceleration(engineTorque, ratio, efficiency, radius, mass) {
  return wheelTorqueToForce(engineTorque * ratio * efficiency, radius) / mass;
}
export { sign };
