import { Vec3, clamp, lerp, wrapAngle } from './vec.mjs';
export class RacingLine {
  constructor(points, closed = true) {
    this.points = points.map((p) => (Array.isArray(p) ? new Vec3(p[0], p[1] || 0, p[2] ?? p[1] ?? 0) : p.clone()));
    this.closed = closed;
    this.segments = [];
    this.totalLength = 0;
    this.buildSegments();
    this.speedProfile = this.points.map(() => 45);
  }
  buildSegments() {
    this.segments = [];
    this.totalLength = 0;
    const count = this.closed ? this.points.length : this.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = this.points[i];
      const b = this.points[(i + 1) % this.points.length];
      const length = a.distanceXZTo(b);
      this.segments.push({ a, b, length, startDistance: this.totalLength, index: i });
      this.totalLength += length;
    }
  }
  pointAt(distance) {
    let d = distance;
    if (this.closed) {
      d = ((d % this.totalLength) + this.totalLength) % this.totalLength;
    } else {
      d = clamp(d, 0, this.totalLength);
    }
    for (const segment of this.segments) {
      if (d <= segment.startDistance + segment.length) {
        const t = segment.length > 0 ? (d - segment.startDistance) / segment.length : 0;
        const point = segment.a.lerpTo(segment.b, t);
        const direction = segment.b.sub(segment.a).horizontal().normalized();
        return { point, direction, segmentIndex: segment.index, t };
      }
    }
    const last = this.segments[this.segments.length - 1];
    return {
      point: last.b.clone(),
      direction: last.b.sub(last.a).horizontal().normalized(),
      segmentIndex: last.index,
      t: 1,
    };
  }
  closestPoint(position, hintDistance = null, searchWindow = 90) {
    let best = null;
    const consider = (segment) => {
      const ab = segment.b.sub(segment.a);
      const len2 = ab.x * ab.x + ab.z * ab.z;
      let t = 0;
      if (len2 > 1e-9) {
        t = clamp(((position.x - segment.a.x) * ab.x + (position.z - segment.a.z) * ab.z) / len2, 0, 1);
      }
      const point = segment.a.lerpTo(segment.b, t);
      const distSq = (position.x - point.x) ** 2 + (position.z - point.z) ** 2;
      const distanceAlong = segment.startDistance + segment.length * t;
      if (!best || distSq < best.distSq) {
        best = {
          point, distSq, distance: Math.sqrt(distSq),
          distanceAlong, segmentIndex: segment.index, t,
          direction: ab.horizontal().normalized(),
        };
      }
    };
    if (hintDistance !== null && this.closed) {
      for (const segment of this.segments) {
        let delta = Math.abs(segment.startDistance - hintDistance);
        delta = Math.min(delta, this.totalLength - delta);
        if (delta <= searchWindow) consider(segment);
      }
      if (!best) for (const segment of this.segments) consider(segment);
    } else {
      for (const segment of this.segments) consider(segment);
    }
    const lateral = position.sub(best.point);
    const right = new Vec3(best.direction.z, 0, -best.direction.x);
    best.lateralOffset = lateral.dot(right);
    return best;
  }
  curvatureAt(index) {
    const n = this.points.length;
    const prev = this.points[(index - 1 + n) % n];
    const current = this.points[index];
    const next = this.points[(index + 1) % n];
    const v1 = current.sub(prev).horizontal();
    const v2 = next.sub(current).horizontal();
    const len1 = v1.lengthXZ();
    const len2 = v2.lengthXZ();
    if (len1 < 1e-6 || len2 < 1e-6) return 0;
    const angle1 = Math.atan2(v1.x, v1.z);
    const angle2 = Math.atan2(v2.x, v2.z);
    const turn = Math.abs(wrapAngle(angle2 - angle1));
    return turn / ((len1 + len2) / 2);
  }
  computeSpeedProfile(options = {}) {
    const maxSpeed = options.maxSpeed ?? 58;
    const maxLateralAccel = options.maxLateralAccel ?? 8.2;
    const maxDecel = options.maxDecel ?? 9;
    const maxAccel = options.maxAccel ?? 6;
    const n = this.points.length;
    const speeds = new Array(n);
    for (let i = 0; i < n; i++) {
      const curvature = this.curvatureAt(i);
      if (curvature < 1e-5) speeds[i] = maxSpeed;
      else speeds[i] = clamp(Math.sqrt(maxLateralAccel / curvature), 7, maxSpeed);
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const next = (i + 1) % n;
        const segmentLength = this.segments[i] ? this.segments[i].length : 10;
        const allowed = Math.sqrt(speeds[next] * speeds[next] + 2 * maxDecel * segmentLength);
        speeds[i] = Math.min(speeds[i], allowed);
      }
      for (let i = 0; i < n; i++) {
        const prev = (i - 1 + n) % n;
        const segmentLength = this.segments[prev] ? this.segments[prev].length : 10;
        const allowed = Math.sqrt(speeds[prev] * speeds[prev] + 2 * maxAccel * segmentLength);
        speeds[i] = Math.min(speeds[i], allowed);
      }
    }
    this.speedProfile = speeds;
    return speeds;
  }
  targetSpeedAt(distance) {
    if (!this.speedProfile.length) return 40;
    const sample = this.pointAt(distance);
    const index = sample.segmentIndex;
    const next = (index + 1) % this.points.length;
    return lerp(this.speedProfile[index], this.speedProfile[next], sample.t);
  }
  smooth(iterations = 2, factor = 0.28) {
    const n = this.points.length;
    for (let iter = 0; iter < iterations; iter++) {
      const copy = this.points.map((p) => p.clone());
      for (let i = 0; i < n; i++) {
        if (!this.closed && (i === 0 || i === n - 1)) continue;
        const prev = copy[(i - 1 + n) % n];
        const next = copy[(i + 1) % n];
        const midpoint = prev.add(next).scale(0.5);
        this.points[i] = copy[i].lerpTo(midpoint, factor);
      }
    }
    this.buildSegments();
  }
  offsetLine(lateralOffset) {
    const offsetPoints = this.points.map((point, i) => {
      const next = this.points[(i + 1) % this.points.length];
      const prev = this.points[(i - 1 + this.points.length) % this.points.length];
      const direction = next.sub(prev).horizontal().normalized();
      const right = new Vec3(direction.z, 0, -direction.x);
      return point.add(right.scale(lateralOffset));
    });
    return new RacingLine(offsetPoints, this.closed);
  }
}
export function makeOvalLine(radiusX = 90, radiusZ = 60, points = 48) {
  const pts = [];
  for (let i = 0; i < points; i++) {
    const angle = i / points * Math.PI * 2;
    pts.push(new Vec3(Math.sin(angle) * radiusX, 0, Math.cos(angle) * radiusZ));
  }
  const line = new RacingLine(pts, true);
  line.computeSpeedProfile();
  return line;
}
export function makeCircuitLine() {
  const raw = [
    [0, -120], [55, -115], [95, -80], [100, -25], [70, 15],
    [78, 65], [40, 105], [-15, 115], [-60, 90], [-95, 45],
    [-88, -15], [-55, -70], [-25, -105],
  ];
  const points = raw.map(([x, z]) => new Vec3(x, 0, z));
  const line = new RacingLine(points, true);
  line.smooth(3, 0.22);
  line.computeSpeedProfile({ maxSpeed: 52 });
  return line;
}
export class PurePursuitDriver {
  constructor(line, options = {}) {
    this.line = line;
    this.lookaheadBase = options.lookaheadBase ?? 7;
    this.lookaheadSpeedFactor = options.lookaheadSpeedFactor ?? 0.55;
    this.aggression = options.aggression ?? 0.92;
    this.skill = options.skill ?? 0.9;
    this.brakeGain = options.brakeGain ?? 0.14;
    this.throttleGain = options.throttleGain ?? 0.16;
    this.lateralOffset = options.lateralOffset ?? 0;
    this.lastDistanceAlong = 0;
    this.lastTarget = null;
    this.reactionDelay = options.reactionDelay ?? 0;
    this.inputHistory = [];
  }
  lookaheadDistance(speed) {
    return this.lookaheadBase + Math.abs(speed) * this.lookaheadSpeedFactor;
  }
  computeInput(vehicle, dt = 1 / 60) {
    const position = vehicle.position;
    const closest = this.line.closestPoint(position, this.lastDistanceAlong);
    this.lastDistanceAlong = closest.distanceAlong;
    const speed = Math.max(0, vehicle.forwardSpeed());
    const lookahead = this.lookaheadDistance(speed);
    const targetSample = this.line.pointAt(closest.distanceAlong + lookahead);
    let target = targetSample.point;
    if (this.lateralOffset !== 0) {
      const right = new Vec3(targetSample.direction.z, 0, -targetSample.direction.x);
      target = target.add(right.scale(this.lateralOffset));
    }
    this.lastTarget = target.clone();
    const toTarget = target.sub(position).horizontal();
    const heading = vehicle.heading();
    const targetHeading = Math.atan2(toTarget.x, toTarget.z);
    const headingError = wrapAngle(targetHeading - heading);
    const distanceToTarget = Math.max(2, toTarget.lengthXZ());
    const curvature = 2 * Math.sin(headingError) / distanceToTarget;
    const wheelbase = vehicle.wheelbase || 2.75;
    const steerAngle = Math.atan(curvature * wheelbase);
    const maxSteer = vehicle.steering ? vehicle.steering.maxAngleAtSpeed(speed) : 0.55;
    let steer = clamp(steerAngle / Math.max(0.08, maxSteer), -1, 1);
    const lateralCorrection = clamp(-closest.lateralOffset * 0.015, -0.25, 0.25);
    steer = clamp(steer + lateralCorrection * (1 - this.skill * 0.5), -1, 1);
    const brakingDistance = speed * speed / (2 * 8.5) + 8;
    let targetSpeed = this.line.targetSpeedAt(closest.distanceAlong + brakingDistance * 0.7);
    targetSpeed *= this.aggression;
    const currentTarget = this.line.targetSpeedAt(closest.distanceAlong + 12) * this.aggression;
    targetSpeed = Math.min(targetSpeed, Math.max(currentTarget, targetSpeed));
    const speedError = targetSpeed - speed;
    let throttle = 0;
    let brake = 0;
    if (speedError > 0.4) {
      throttle = clamp(0.35 + speedError * this.throttleGain, 0, 1);
      if (Math.abs(headingError) > 0.55) throttle *= 0.45;
      if (Math.abs(steer) > 0.22) throttle *= clamp(1 - (Math.abs(steer) - 0.22) * 1.1, 0.35, 1);
      const lateralDemand = speed * speed * Math.abs(curvature);
      if (lateralDemand > 7.5) throttle *= 0.4;
    } else if (speedError < -0.6) {
      brake = clamp(-speedError * this.brakeGain, 0, 1);
    } else {
      throttle = 0.32;
    }
    const input = { throttle, brake, steer, handbrake: 0 };
    if (this.reactionDelay > 0) {
      this.inputHistory.push({ input, time: vehicle.time });
      const cutoff = vehicle.time - this.reactionDelay;
      let delayed = input;
      for (const entry of this.inputHistory) {
        if (entry.time <= cutoff) delayed = entry.input;
      }
      this.inputHistory = this.inputHistory.filter((e) => e.time > cutoff - 1);
      return delayed;
    }
    return input;
  }
  reset() {
    this.lastDistanceAlong = 0;
    this.inputHistory = [];
  }
}
export class TrafficDriver {
  constructor(line, options = {}) {
    this.driver = new PurePursuitDriver(line, { aggression: 0.55, ...options });
    this.cruiseSpeed = options.cruiseSpeed ?? 16;
  }
  computeInput(vehicle, obstacleAhead = null) {
    const input = this.driver.computeInput(vehicle);
    const speed = vehicle.forwardSpeed();
    if (speed > this.cruiseSpeed) {
      input.throttle = 0;
      input.brake = clamp((speed - this.cruiseSpeed) * 0.08, 0, 0.7);
    }
    if (obstacleAhead && obstacleAhead.distance < 18) {
      const gap = obstacleAhead.distance;
      const relativeSpeed = speed - (obstacleAhead.speed || 0);
      if (gap < 9 || relativeSpeed > 4) {
        input.throttle = 0;
        input.brake = clamp(0.35 + relativeSpeed * 0.07, 0, 1);
      } else if (gap < 18) {
        input.throttle *= 0.35;
      }
    }
    return input;
  }
}
export function avoidanceSteer(vehicle, obstacles, range = 16) {
  let steer = 0;
  const forward = vehicle.body.forward().horizontal().normalized();
  const right = vehicle.body.right().horizontal().normalized();
  for (const obstacle of obstacles) {
    const toObstacle = obstacle.position.sub(vehicle.position).horizontal();
    const ahead = toObstacle.dot(forward);
    const side = toObstacle.dot(right);
    if (ahead > 0 && ahead < range && Math.abs(side) < 3.2) {
      const urgency = (1 - ahead / range) * (1 - Math.abs(side) / 3.2);
      steer += (side > 0 ? -1 : 1) * urgency * 0.8;
    }
  }
  return clamp(steer, -1, 1);
}
export class DriverSkillProfile {
  constructor(level = 'club') {
    const profiles = {
      rookie: { aggression: 0.72, skill: 0.55, reactionDelay: 0.22, lookaheadBase: 9 },
      club: { aggression: 0.86, skill: 0.78, reactionDelay: 0.12, lookaheadBase: 7.5 },
      pro: { aggression: 0.96, skill: 0.94, reactionDelay: 0.05, lookaheadBase: 6.5 },
      alien: { aggression: 1.03, skill: 1.0, reactionDelay: 0, lookaheadBase: 6 },
    };
    Object.assign(this, profiles[level] || profiles.club);
    this.level = level;
  }
  createDriver(line) {
    return new PurePursuitDriver(line, {
      aggression: this.aggression,
      skill: this.skill,
      reactionDelay: this.reactionDelay,
      lookaheadBase: this.lookaheadBase,
    });
  }
}
