import { Vec2, clamp, clamp01, degToRad, lerp, radToDeg } from "./math.mjs";
export class Pendulum {
  constructor(raw = {}) {
    this.id = raw.id || "pendulum";
    this.length = raw.length ?? 1;
    this.gravity = raw.gravity ?? 9.8;
    this.damping = raw.damping ?? 0.12;
    this.angle = degToRad(raw.angle ?? 0);
    this.angularVelocity = raw.angularVelocity ?? 0;
    this.restAngle = degToRad(raw.restAngle ?? 0);
    this.stiffness = raw.stiffness ?? 0;
    this.maxAngle = degToRad(raw.maxAngle ?? 75);
    this.wind = 0;
    this.anchorAcceleration = new Vec2();
    this.previousAnchor = null;
    this.anchorVelocity = new Vec2();
  }
  reset(angleDegrees = 0) {
    this.angle = degToRad(angleDegrees);
    this.angularVelocity = 0;
    this.previousAnchor = null;
    this.anchorVelocity = new Vec2();
    return this;
  }
  impulse(angularImpulse) {
    this.angularVelocity += angularImpulse;
    return this;
  }
  setWind(wind) {
    this.wind = wind;
    return this;
  }
  observeAnchor(anchor, dt) {
    const point = Vec2.from(anchor);
    if (this.previousAnchor && dt > 0) {
      const velocity = point.sub(this.previousAnchor).scale(1 / dt);
      const acceleration = velocity.sub(this.anchorVelocity).scale(1 / dt);
      this.anchorAcceleration = acceleration;
      this.anchorVelocity = velocity;
    }
    this.previousAnchor = point;
    return this;
  }
  step(dt) {
    if (dt <= 0) return this;
    const substeps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i += 1) {
      const gravityTorque = -(this.gravity / Math.max(0.05, this.length)) * Math.sin(this.angle - this.restAngle);
      const springTorque = -this.stiffness * (this.angle - this.restAngle);
      const windTorque = this.wind * Math.cos(this.angle);
      const anchorTorque = -(this.anchorAcceleration.x * Math.cos(this.angle) - this.anchorAcceleration.y * Math.sin(this.angle)) / Math.max(0.05, this.length);
      const dampingTorque = -this.damping * Math.sqrt(this.gravity / Math.max(0.05, this.length)) * this.angularVelocity;
      const acceleration = gravityTorque + springTorque + windTorque + anchorTorque * 0.02 + dampingTorque;
      this.angularVelocity += acceleration * h;
      this.angle += this.angularVelocity * h;
      if (this.angle > this.maxAngle) {
        this.angle = this.maxAngle;
        this.angularVelocity = Math.min(0, this.angularVelocity) * 0.4;
      }
      if (this.angle < -this.maxAngle) {
        this.angle = -this.maxAngle;
        this.angularVelocity = Math.max(0, this.angularVelocity) * 0.4;
      }
    }
    return this;
  }
  tip(anchor = new Vec2()) {
    return new Vec2(
      anchor.x + Math.sin(this.angle) * this.length,
      anchor.y + Math.cos(this.angle) * this.length,
    );
  }
  outputNormalized() {
    return clamp(this.angle / this.maxAngle, -1, 1);
  }
  outputDegrees() {
    return radToDeg(this.angle);
  }
  energy() {
    const kinetic = 0.5 * (this.length * this.angularVelocity) ** 2;
    const potential = this.gravity * this.length * (1 - Math.cos(this.angle));
    return kinetic + potential;
  }
}
export class VerletPoint {
  constructor(position, options = {}) {
    this.position = Vec2.from(position);
    this.previous = this.position.clone();
    this.pinned = Boolean(options.pinned);
    this.mass = options.mass ?? 1;
    this.damping = options.damping ?? 0.98;
  }
  velocity(dt) {
    if (dt <= 0) return new Vec2();
    return this.position.sub(this.previous).scale(1 / dt);
  }
  integrate(acceleration, dt) {
    if (this.pinned) {
      this.previous = this.position.clone();
      return this;
    }
    const velocity = this.position.sub(this.previous).scale(this.damping ** Math.max(0, dt * 60));
    this.previous = this.position.clone();
    this.position = this.position.add(velocity).add(acceleration.scale(dt * dt));
    return this;
  }
  pinTo(position) {
    this.position = Vec2.from(position);
    this.previous = this.position.clone();
    this.pinned = true;
    return this;
  }
  moveBy(delta) {
    if (this.pinned) return this;
    this.position = this.position.add(Vec2.from(delta));
    return this;
  }
}
export class DistanceConstraint {
  constructor(a, b, restLength = null, stiffness = 1) {
    this.a = a;
    this.b = b;
    this.restLength = restLength ?? a.position.distanceTo(b.position);
    this.stiffness = clamp01(stiffness);
  }
  solve() {
    const delta = this.b.position.sub(this.a.position);
    const distance = Math.max(1e-9, delta.length());
    const difference = (distance - this.restLength) / distance;
    const correction = delta.scale(difference * this.stiffness);
    const totalMass = (this.a.pinned ? 0 : 1 / this.a.mass) + (this.b.pinned ? 0 : 1 / this.b.mass);
    if (totalMass === 0) return this;
    if (!this.a.pinned) this.a.position = this.a.position.add(correction.scale((1 / this.a.mass) / totalMass));
    if (!this.b.pinned) this.b.position = this.b.position.sub(correction.scale((1 / this.b.mass) / totalMass));
    return this;
  }
  error() {
    return Math.abs(this.a.position.distanceTo(this.b.position) - this.restLength);
  }
}
export class HairStrand {
  constructor(raw = {}) {
    this.id = raw.id || "hair";
    this.anchor = Vec2.from(raw.anchor || [0, 0]);
    const segments = Math.max(1, Math.floor(raw.segments ?? 6));
    const segmentLength = raw.segmentLength ?? (raw.length ?? 0.6) / segments;
    this.segmentLength = segmentLength;
    this.direction = Vec2.from(raw.direction || [0, 1]).normalize();
    this.points = [];
    this.constraints = [];
    this.stiffness = raw.stiffness ?? 0.85;
    this.damping = raw.damping ?? 0.96;
    this.gravityScale = raw.gravityScale ?? 1;
    this.windResponse = raw.windResponse ?? 1;
    this.outputParameter = raw.outputParameter || null;
    this.outputScale = raw.outputScale ?? 1;
    for (let i = 0; i <= segments; i += 1) {
      const position = this.anchor.add(this.direction.scale(segmentLength * i));
      const point = new VerletPoint(position, { pinned: i === 0, damping: this.damping, mass: 1 + i * 0.08 });
      this.points.push(point);
      if (i > 0) this.constraints.push(new DistanceConstraint(this.points[i - 1], point, segmentLength, 1));
    }
    this.restPositions = this.points.map((p) => p.position.clone());
  }
  reset(anchor = this.anchor) {
    this.anchor = Vec2.from(anchor);
    this.points.forEach((point, i) => {
      point.position = this.anchor.add(this.direction.scale(this.segmentLength * i));
      point.previous = point.position.clone();
    });
    return this;
  }
  setAnchor(anchor) {
    const next = Vec2.from(anchor);
    const delta = next.sub(this.anchor);
    this.anchor = next;
    this.points[0].pinTo(next);
    for (let i = 1; i < this.points.length; i += 1) {
      this.points[i].previous = this.points[i].previous.add(delta.scale(0.35));
    }
    return this;
  }
  step(dt, environment = {}) {
    if (dt <= 0) return this;
    const gravity = environment.gravity ?? new Vec2(0, 2.4);
    const wind = environment.wind ?? new Vec2();
    const substeps = Math.max(1, Math.min(8, Math.ceil(dt / (1 / 120))));
    const h = dt / substeps;
    for (let step = 0; step < substeps; step += 1) {
      this.points[0].pinTo(this.anchor);
      for (let i = 1; i < this.points.length; i += 1) {
        const sway = Math.sin((environment.time || 0) * 2.1 + i * 0.7 + this.anchor.x * 3) * 0.04;
        const acceleration = gravity
          .scale(this.gravityScale)
          .add(wind.scale(this.windResponse * (i / this.points.length)))
          .add(new Vec2(sway, 0));
        this.points[i].integrate(acceleration, h);
        const rest = this.anchor.add(this.direction.scale(this.segmentLength * i));
        const pull = rest.sub(this.points[i].position).scale((1 - this.stiffness) * 0.02 * (1 - i / (this.points.length + 1)));
        this.points[i].position = this.points[i].position.add(pull);
      }
      for (let iteration = 0; iteration < 4; iteration += 1) {
        this.points[0].pinTo(this.anchor);
        for (const constraint of this.constraints) constraint.solve();
        for (const collider of environment.colliders || []) this.collideCircle(collider);
      }
    }
    return this;
  }
  collideCircle(collider) {
    const center = Vec2.from(collider.center);
    const radius = collider.radius;
    for (let i = 1; i < this.points.length; i += 1) {
      const delta = this.points[i].position.sub(center);
      const distance = delta.length();
      if (distance < radius && distance > 1e-9) {
        this.points[i].position = center.add(delta.scale(radius / distance));
      }
    }
    return this;
  }
  positions() {
    return this.points.map((point) => point.position.clone());
  }
  tip() {
    return this.points[this.points.length - 1].position.clone();
  }
  tipOffset() {
    const restTip = this.anchor.add(this.direction.scale(this.segmentLength * (this.points.length - 1)));
    return this.tip().sub(restTip);
  }
  averageAngle() {
    let total = 0;
    for (let i = 1; i < this.points.length; i += 1) {
      const segment = this.points[i].position.sub(this.points[i - 1].position);
      total += Math.atan2(segment.x, segment.y);
    }
    return total / Math.max(1, this.points.length - 1);
  }
  outputValue() {
    return clamp(this.averageAngle() * this.outputScale, -1, 1);
  }
  applyImpulse(impulse) {
    const vector = Vec2.from(impulse);
    this.points.forEach((point, i) => {
      if (i === 0) return;
      point.previous = point.previous.sub(vector.scale(i / this.points.length));
    });
    return this;
  }
}
export class PhysicsSetting {
  constructor(raw = {}) {
    this.id = raw.id || "physics";
    this.inputs = (raw.inputs || []).map((input) => ({
      parameterId: input.parameterId || input.id,
      type: input.type || "angle",
      weight: input.weight ?? 1,
      reflect: Boolean(input.reflect),
    }));
    this.outputs = (raw.outputs || []).map((output) => ({
      parameterId: output.parameterId || output.id,
      vertexIndex: output.vertexIndex ?? 1,
      scale: output.scale ?? 1,
      weight: output.weight ?? 1,
      reflect: Boolean(output.reflect),
    }));
    this.pendulum = new Pendulum(raw.pendulum || raw);
    this.normalization = {
      position: { min: raw.normalization?.position?.min ?? -1, max: raw.normalization?.position?.max ?? 1 },
      angle: { min: raw.normalization?.angle?.min ?? -30, max: raw.normalization?.angle?.max ?? 30 },
    };
  }
  inputValue(parameters) {
    let total = 0;
    let weightSum = 0;
    for (const input of this.inputs) {
      const raw = parameters?.get ? parameters.get(input.parameterId, 0) : parameters?.[input.parameterId] ?? 0;
      const range = input.type === "angle" ? this.normalization.angle : this.normalization.position;
      const normalized = clamp((raw - (range.min + range.max) / 2) / Math.max(1e-9, (range.max - range.min) / 2), -1, 1);
      total += (input.reflect ? -normalized : normalized) * input.weight;
      weightSum += Math.abs(input.weight);
    }
    return weightSum === 0 ? 0 : total / weightSum;
  }
  step(dt, parameters, environment = {}) {
    const input = this.inputValue(parameters);
    this.pendulum.restAngle = degToRad(input * 28);
    this.pendulum.setWind((environment.wind?.x || 0) * 0.6 + input * 0.35);
    this.pendulum.step(dt);
    return this;
  }
  applyOutputs(parameters) {
    const value = this.pendulum.outputNormalized();
    for (const output of this.outputs) {
      if (!parameters?.has || !parameters.has(output.parameterId)) continue;
      const target = clamp(value * output.scale * (output.reflect ? -1 : 1), -1, 1);
      const current = parameters.get(output.parameterId);
      parameters.set(output.parameterId, lerp(current, target, clamp01(output.weight)), { source: "physics" });
    }
    return this;
  }
}
export class PhysicsSystem {
  constructor(raw = {}) {
    this.gravity = Vec2.from(raw.gravity || [0, -2.4]);
    this.wind = Vec2.from(raw.wind || [0, 0]);
    this.settings = (raw.settings || raw.physicsSettings || []).map((setting) => new PhysicsSetting(setting));
    this.strands = (raw.strands || raw.hair || []).map((strand) => new HairStrand(strand));
    this.colliders = (raw.colliders || []).map((collider) => ({
      center: Vec2.from(collider.center),
      radius: collider.radius ?? 0.2,
    }));
    this.time = 0;
    this.enabled = raw.enabled !== false;
  }
  setWind(x, y = 0) {
    this.wind = new Vec2(x, y);
    return this;
  }
  setGravity(x, y) {
    this.gravity = new Vec2(x, y);
    return this;
  }
  addStrand(strand) {
    this.strands.push(strand instanceof HairStrand ? strand : new HairStrand(strand));
    return this;
  }
  addSetting(setting) {
    this.settings.push(setting instanceof PhysicsSetting ? setting : new PhysicsSetting(setting));
    return this;
  }
  strand(id) {
    return this.strands.find((strand) => strand.id === id) || null;
  }
  step(dt, parameters) {
    if (!this.enabled || dt <= 0) return this;
    const clampedDt = Math.min(dt, 1 / 20);
    this.time += clampedDt;
    for (const setting of this.settings) {
      setting.step(clampedDt, parameters, { wind: this.wind, time: this.time });
      setting.applyOutputs(parameters);
    }
    for (const strand of this.strands) {
      strand.step(clampedDt, {
        gravity: this.gravity,
        wind: this.wind,
        time: this.time,
        colliders: this.colliders,
      });
      if (strand.outputParameter && parameters?.has(strand.outputParameter)) {
        const current = parameters.get(strand.outputParameter);
        parameters.set(strand.outputParameter, lerp(current, strand.outputValue(), 0.65), { source: "hair" });
      }
    }
    return this;
  }
  reset() {
    this.time = 0;
    for (const setting of this.settings) setting.pendulum.reset();
    for (const strand of this.strands) strand.reset();
    return this;
  }
  moveAnchors(delta) {
    const vector = Vec2.from(delta);
    for (const strand of this.strands) strand.setAnchor(strand.anchor.add(vector));
    return this;
  }
  impulseAll(impulse) {
    for (const strand of this.strands) strand.applyImpulse(impulse);
    for (const setting of this.settings) setting.pendulum.impulse(Vec2.from(impulse).x * 2);
    return this;
  }
  snapshot() {
    return {
      time: this.time,
      wind: this.wind.toArray(),
      strands: this.strands.map((strand) => ({ id: strand.id, tip: strand.tip().toArray(), output: strand.outputValue() })),
      settings: this.settings.map((setting) => ({ id: setting.id, angle: setting.pendulum.outputDegrees() })),
    };
  }
}
export function createHairPhysics(anchorPoints = []) {
  const strands = anchorPoints.map((anchor, index) => ({
    id: `hair_${index}`,
    anchor,
    segments: 7,
    length: 0.65,
    direction: [Math.sin(index) * 0.12, 1],
    outputParameter: index === 0 ? "ParamHairFront" : index === 1 ? "ParamHairSide" : "ParamHairBack",
  }));
  return new PhysicsSystem({ strands });
}
