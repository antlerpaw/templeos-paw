import { Vec3, clamp, lerp, sign } from './vec.mjs';
export const TIRE_COMPOUNDS = {
  slick: {
    name: 'slick', muScale: 1.25, stiffnessLong: 22, stiffnessLat: 18,
    peakSlipLong: 0.09, peakSlipAngle: 0.10, falloff: 0.82,
    loadSensitivity: 0.12, tempOptimum: 95, wearRate: 0.004,
  },
  sport: {
    name: 'sport', muScale: 1.08, stiffnessLong: 18, stiffnessLat: 15,
    peakSlipLong: 0.11, peakSlipAngle: 0.13, falloff: 0.86,
    loadSensitivity: 0.10, tempOptimum: 80, wearRate: 0.002,
  },
  road: {
    name: 'road', muScale: 1.0, stiffnessLong: 15, stiffnessLat: 12.5,
    peakSlipLong: 0.13, peakSlipAngle: 0.16, falloff: 0.88,
    loadSensitivity: 0.08, tempOptimum: 65, wearRate: 0.001,
  },
  allSeason: {
    name: 'allSeason', muScale: 0.92, stiffnessLong: 13, stiffnessLat: 11,
    peakSlipLong: 0.15, peakSlipAngle: 0.18, falloff: 0.90,
    loadSensitivity: 0.07, tempOptimum: 55, wearRate: 0.0008,
  },
  offroad: {
    name: 'offroad', muScale: 0.95, stiffnessLong: 11, stiffnessLat: 8.5,
    peakSlipLong: 0.20, peakSlipAngle: 0.24, falloff: 0.92,
    loadSensitivity: 0.05, tempOptimum: 50, wearRate: 0.0012,
  },
  drift: {
    name: 'drift', muScale: 0.98, stiffnessLong: 16, stiffnessLat: 10,
    peakSlipLong: 0.16, peakSlipAngle: 0.35, falloff: 0.94,
    loadSensitivity: 0.09, tempOptimum: 100, wearRate: 0.006,
  },
  winter: {
    name: 'winter', muScale: 0.85, stiffnessLong: 10, stiffnessLat: 9,
    peakSlipLong: 0.14, peakSlipAngle: 0.17, falloff: 0.90,
    loadSensitivity: 0.06, tempOptimum: 25, wearRate: 0.0015,
  },
  drag: {
    name: 'drag', muScale: 1.35, stiffnessLong: 26, stiffnessLat: 9,
    peakSlipLong: 0.07, peakSlipAngle: 0.08, falloff: 0.78,
    loadSensitivity: 0.14, tempOptimum: 110, wearRate: 0.008,
  },
};
export function pacejka(slip, B, C, D, E) {
  const bx = B * slip;
  const inner = bx - E * (bx - Math.atan(bx));
  return D * Math.sin(C * Math.atan(inner));
}
export function pacejkaCoefficients(compound, load, referenceLoad, mu) {
  const loadRatio = clamp(load / Math.max(1, referenceLoad), 0.1, 3);
  const loadFactor = Math.pow(loadRatio, 1 - compound.loadSensitivity);
  const peakLong = mu * compound.muScale * referenceLoad * loadFactor;
  const peakLat = mu * compound.muScale * referenceLoad * loadFactor;
  return {
    long: {
      B: compound.stiffnessLong,
      C: 1.65,
      D: peakLong,
      E: 0.97 - compound.falloff * 0.4,
    },
    lat: {
      B: compound.stiffnessLat,
      C: 1.35,
      D: peakLat,
      E: 0.95 - compound.falloff * 0.35,
    },
  };
}
export class TireModel {
  constructor(options = {}) {
    this.compound = TIRE_COMPOUNDS[options.compound] || TIRE_COMPOUNDS.road;
    this.radius = options.radius ?? 0.33;
    this.width = options.width ?? 0.24;
    this.referenceLoad = options.referenceLoad ?? 4000;
    this.pressureKpa = options.pressureKpa ?? 240;
    this.camber = options.camber ?? 0;
    this.temperature = options.temperature ?? 60;
    this.wear = options.wear ?? 0;
    this.rollingResistanceCoeff = options.rollingResistance ?? 0.012;
    this.relaxationLength = options.relaxationLength ?? 0.45;
    this.smoothedSlipLong = 0;
    this.smoothedSlipAngle = 0;
    this.lastForceLong = 0;
    this.lastForceLat = 0;
    this.lastSlipRatio = 0;
    this.lastSlipAngle = 0;
    this.lastLoad = 0;
    this.peakForceLong = 0;
    this.peakForceLat = 0;
  }
  pressureFactor() {
    const deviation = (this.pressureKpa - 240) / 240;
    return clamp(1 - Math.abs(deviation) * 0.35, 0.7, 1.02);
  }
  temperatureFactor() {
    const delta = this.temperature - this.compound.tempOptimum;
    const factor = 1 - Math.min(0.35, (delta * delta) / 12000);
    return clamp(factor, 0.6, 1);
  }
  wearFactor() {
    return clamp(1 - this.wear * 0.3, 0.65, 1);
  }
  camberFactor() {
    return clamp(1 - Math.abs(this.camber) * 0.6, 0.85, 1);
  }
  gripFactor() {
    return this.pressureFactor() * this.temperatureFactor()
      * this.wearFactor() * this.camberFactor();
  }
  updateTemperature(slipPower, dt, ambient = 25) {
    const heating = slipPower * 0.00008;
    const cooling = (this.temperature - ambient) * 0.02;
    this.temperature += (heating - cooling) * dt * 10;
    this.temperature = clamp(this.temperature, ambient, 180);
  }
  updateWear(slipMagnitude, load, dt) {
    const rate = this.compound.wearRate * slipMagnitude * (load / this.referenceLoad);
    this.wear = clamp(this.wear + rate * dt, 0, 1);
  }
  slipRatio(wheelAngularSpeed, longitudinalVelocity) {
    const surfaceSpeed = wheelAngularSpeed * this.radius;
    const denom = Math.max(1.0, Math.abs(longitudinalVelocity));
    return (surfaceSpeed - longitudinalVelocity) / denom;
  }
  slipAngle(lateralVelocity, longitudinalVelocity) {
    return Math.atan2(-lateralVelocity, Math.abs(longitudinalVelocity) + 0.5);
  }
  combinedSlip(slipRatio, slipAngle) {
    const sx = slipRatio / Math.max(0.01, this.compound.peakSlipLong);
    const sy = Math.tan(slipAngle) / Math.max(0.01, this.compound.peakSlipAngle);
    return Math.sqrt(sx * sx + sy * sy);
  }
  computeForces(input) {
    const load = Math.max(0, input.load);
    this.lastLoad = load;
    if (load <= 1) {
      this.lastForceLong = 0;
      this.lastForceLat = 0;
      this.lastSlipRatio = 0;
      this.lastSlipAngle = 0;
      return { forceLong: 0, forceLat: 0, slipRatio: 0, slipAngle: 0, combined: 0 };
    }
    const muLong = input.muLong ?? 1;
    const muLat = input.muLat ?? 1;
    const dt = input.dt ?? 1 / 240;
    const speed = Math.abs(input.longitudinalVelocity);
    const relax = clamp(speed * dt / Math.max(0.05, this.relaxationLength), 0, 1);
    const rawSlip = this.slipRatio(input.wheelAngularSpeed, input.longitudinalVelocity);
    const rawAngle = this.slipAngle(input.lateralVelocity, input.longitudinalVelocity);
    this.smoothedSlipLong = lerp(this.smoothedSlipLong, rawSlip, Math.max(relax, 0.25));
    this.smoothedSlipAngle = lerp(this.smoothedSlipAngle, rawAngle, Math.max(relax, 0.25));
    const kappa = clamp(this.smoothedSlipLong, -1.5, 1.5);
    const alpha = clamp(this.smoothedSlipAngle, -1.2, 1.2);
    const grip = this.gripFactor();
    const coeffLong = pacejkaCoefficients(this.compound, load, this.referenceLoad, muLong * grip);
    const coeffLat = pacejkaCoefficients(this.compound, load, this.referenceLoad, muLat * grip);
    let forceLong = pacejka(kappa, coeffLong.long.B, coeffLong.long.C, coeffLong.long.D, coeffLong.long.E);
    let forceLat = pacejka(Math.tan(alpha), coeffLat.lat.B, coeffLat.lat.C, coeffLat.lat.D, coeffLat.lat.E);
    const combined = this.combinedSlip(kappa, alpha);
    const ellipseCapacity = Math.max(1, Math.max(muLong, muLat) * grip * load);
    const ellipseUse = Math.hypot(forceLong / Math.max(0.2, muLong), forceLat / Math.max(0.2, muLat));
    if (ellipseUse > ellipseCapacity) {
      const ellipseScale = ellipseCapacity / ellipseUse;
      forceLong *= ellipseScale;
      forceLat *= ellipseScale;
    }
    const maxLong = muLong * grip * load * 1.35;
    const maxLat = muLat * grip * load * 1.35;
    forceLong = clamp(forceLong, -maxLong, maxLong);
    forceLat = clamp(forceLat, -maxLat, maxLat);
    const camberThrust = -this.camber * load * 0.18;
    forceLat += camberThrust;
    const rolling = this.rollingResistance(input, load);
    forceLong -= rolling;
    this.lastForceLong = forceLong;
    this.lastForceLat = forceLat;
    this.lastSlipRatio = kappa;
    this.lastSlipAngle = alpha;
    this.peakForceLong = Math.max(this.peakForceLong, Math.abs(forceLong));
    this.peakForceLat = Math.max(this.peakForceLat, Math.abs(forceLat));
    const slipPower = Math.abs(forceLong * kappa * Math.max(1, speed))
      + Math.abs(forceLat * Math.tan(alpha) * Math.max(1, speed));
    this.updateTemperature(slipPower, dt);
    this.updateWear(combined, load, dt);
    return {
      forceLong,
      forceLat,
      slipRatio: kappa,
      slipAngle: alpha,
      combined,
      grip,
      rollingResistance: rolling,
    };
  }
  rollingResistance(input, load) {
    const speed = input.longitudinalVelocity;
    const surfaceRolling = input.surfaceRolling ?? this.rollingResistanceCoeff;
    const speedFactor = 1 + Math.abs(speed) * 0.004;
    const magnitude = surfaceRolling * load * speedFactor;
    if (Math.abs(speed) < 0.05) return speed * magnitude * 4;
    return sign(speed) * magnitude;
  }
  aligningTorque(forceLat) {
    const pneumaticTrail = 0.035 * this.width / 0.24;
    return -forceLat * pneumaticTrail;
  }
  isSliding(threshold = 0.18) {
    return Math.abs(this.lastSlipRatio) > threshold
      || Math.abs(this.lastSlipAngle) > threshold;
  }
  reset() {
    this.smoothedSlipLong = 0;
    this.smoothedSlipAngle = 0;
    this.lastForceLong = 0;
    this.lastForceLat = 0;
    this.lastSlipRatio = 0;
    this.lastSlipAngle = 0;
    this.peakForceLong = 0;
    this.peakForceLat = 0;
  }
  snapshot() {
    return {
      temperature: this.temperature,
      wear: this.wear,
      smoothedSlipLong: this.smoothedSlipLong,
      smoothedSlipAngle: this.smoothedSlipAngle,
    };
  }
  restore(snap) {
    this.temperature = snap.temperature;
    this.wear = snap.wear;
    this.smoothedSlipLong = snap.smoothedSlipLong;
    this.smoothedSlipAngle = snap.smoothedSlipAngle;
  }
}
export function frictionEllipseUtilization(forceLong, forceLat, mu, load) {
  const capacity = Math.max(1, mu * load);
  const x = forceLong / capacity;
  const y = forceLat / capacity;
  return Math.sqrt(x * x + y * y);
}
export function estimatePeakSlip(compoundName) {
  const compound = TIRE_COMPOUNDS[compoundName] || TIRE_COMPOUNDS.road;
  let bestSlip = 0;
  let bestForce = -Infinity;
  for (let i = 0; i <= 200; i++) {
    const slip = i / 200 * 0.5;
    const force = pacejka(slip, compound.stiffnessLong, 1.65, 1, 0.6);
    if (force > bestForce) {
      bestForce = force;
      bestSlip = slip;
    }
  }
  return { slip: bestSlip, normalizedForce: bestForce };
}
export function wheelWorldDirections(forward, right, steerAngle) {
  const cos = Math.cos(steerAngle);
  const sin = Math.sin(steerAngle);
  const wheelForward = forward.scale(cos).add(right.scale(sin)).normalized();
  const wheelRight = right.scale(cos).sub(forward.scale(sin)).normalized();
  return { forward: wheelForward, right: wheelRight };
}
export function contactVelocity(body, contactPoint) {
  return body.velocityAtPoint(contactPoint);
}
export function decomposeVelocity(velocity, wheelForward, wheelRight) {
  return {
    longitudinal: velocity.dot(wheelForward),
    lateral: velocity.dot(wheelRight),
    vertical: velocity.y,
  };
}
export { Vec3 };
