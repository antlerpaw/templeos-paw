import { V2, EPS, clamp, wrapAngle } from './vec.mjs';
import { effectiveMass2D } from './body.mjs';

let nextJointId = 1;

export class Joint {
  constructor(a, b, options = {}) {
    this.id = options.id ?? nextJointId++;
    this.a = a;
    this.b = b;
    this.collideConnected = options.collideConnected ?? false;
    this.breakForce = options.breakForce ?? Infinity;
    this.broken = false;
    this.accumulatedImpulse = 0;
    this.userData = options.userData ?? null;
  }
  involves(body) { return this.a === body || this.b === body; }
  other(body) { return this.a === body ? this.b : this.b === body ? this.a : null; }
  wakeBodies() {
    this.a.wake();
    this.b.wake();
  }
  checkBreak(impulse, dt) {
    this.accumulatedImpulse = Math.abs(impulse);
    if (dt > 0 && Math.abs(impulse) / dt > this.breakForce) {
      this.broken = true;
      return true;
    }
    return false;
  }
  prepare() {}
  warmStart() {}
  solveVelocity() {}
  solvePosition() { return 0; }
  applyForces() {}
}

function pointConstraintMass(a, b, point, direction) {
  return effectiveMass2D(a, b, point, direction);
}

export class DistanceJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    this.localAnchorA = options.localAnchorA ? options.localAnchorA.clone() : new V2();
    this.localAnchorB = options.localAnchorB ? options.localAnchorB.clone() : new V2();
    const pa = this.anchorA();
    const pb = this.anchorB();
    this.restLength = options.restLength ?? pa.distance(pb);
    this.stiffness = options.stiffness ?? 0;
    this.damping = options.damping ?? 0;
    this.minLength = options.minLength ?? null;
    this.maxLength = options.maxLength ?? null;
    this.impulse = 0;
    this.mass = 0;
    this.bias = 0;
    this.axis = new V2(1, 0);
    this.gamma = 0;
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  currentLength() { return this.anchorA().distance(this.anchorB()); }
  error() { return this.currentLength() - this.restLength; }
  prepare(dt) {
    const pa = this.anchorA();
    const pb = this.anchorB();
    const delta = pb.sub(pa);
    const length = Math.max(delta.length(), EPS);
    this.axis = delta.scale(1 / length);
    const point = pa.lerp(pb, 0.5);
    this.mass = pointConstraintMass(this.a, this.b, point, this.axis);
    if (this.stiffness > 0) {
      const omega = 2 * Math.PI * this.stiffness;
      const d = 2 * this.mass * this.damping * omega;
      const k = this.mass * omega * omega;
      const h = dt;
      this.gamma = h * (d + h * k);
      this.gamma = this.gamma > EPS ? 1 / this.gamma : 0;
      this.bias = (length - this.restLength) * h * k * this.gamma;
      this.mass = this.mass > EPS ? 1 / (1 / this.mass + this.gamma) : 0;
    } else {
      this.gamma = 0;
      this.bias = 0.2 / dt * (length - this.restLength);
    }
    this.dt = dt;
  }
  warmStart() {
    if (this.impulse === 0) return;
    const impulse = this.axis.scale(this.impulse);
    this.a.applyImpulseInternal(impulse.neg(), this.anchorA());
    this.b.applyImpulseInternal(impulse, this.anchorB());
  }
  solveVelocity() {
    if (this.broken) return;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    const velocityAlong = rv.dot(this.axis);
    let lambda = -this.mass * (velocityAlong + this.bias + this.gamma * this.impulse);
    if (this.minLength != null || this.maxLength != null) {
      const length = this.currentLength();
      const belowMin = this.minLength != null && length < this.minLength;
      const aboveMax = this.maxLength != null && length > this.maxLength;
      if (!belowMin && !aboveMax && this.stiffness === 0) return;
    }
    this.impulse += lambda;
    const impulse = this.axis.scale(lambda);
    this.a.applyImpulseInternal(impulse.neg(), pa);
    this.b.applyImpulseInternal(impulse, pb);
    this.checkBreak(this.impulse, this.dt ?? 1 / 60);
  }
  solvePosition() {
    if (this.stiffness > 0 || this.broken) return 0;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const delta = pb.sub(pa);
    const length = Math.max(delta.length(), EPS);
    let target = this.restLength;
    if (this.minLength != null) target = Math.max(target, this.minLength);
    if (this.maxLength != null && length > this.maxLength) target = this.maxLength;
    if (this.minLength != null && length >= this.minLength
      && (this.maxLength == null || length <= this.maxLength)
      && this.restLength === 0) return 0;
    const error = length - target;
    if (Math.abs(error) < 1e-6) return 0;
    const axis = delta.scale(1 / length);
    const invMassSum = this.a.invMass + this.b.invMass;
    if (invMassSum <= EPS) return Math.abs(error);
    const correction = axis.scale(error / invMassSum);
    if (this.a.isDynamic) this.a.position.addEq(correction.scale(this.a.invMass));
    if (this.b.isDynamic) this.b.position.subEq(correction.scale(this.b.invMass));
    return Math.abs(error);
  }
}

export class RopeJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    this.localAnchorA = options.localAnchorA?.clone() ?? new V2();
    this.localAnchorB = options.localAnchorB?.clone() ?? new V2();
    this.maxLength = options.maxLength ?? this.anchorA().distance(this.anchorB());
    this.impulse = 0;
    this.mass = 0;
    this.axis = new V2(1, 0);
    this.active = false;
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  currentLength() { return this.anchorA().distance(this.anchorB()); }
  isTaut() { return this.currentLength() >= this.maxLength; }
  prepare(dt) {
    const pa = this.anchorA();
    const pb = this.anchorB();
    const delta = pb.sub(pa);
    const length = Math.max(delta.length(), EPS);
    this.axis = delta.scale(1 / length);
    this.active = length >= this.maxLength;
    this.mass = pointConstraintMass(this.a, this.b, pa.lerp(pb, 0.5), this.axis);
    this.bias = 0.2 / dt * Math.max(0, length - this.maxLength);
    if (!this.active) this.impulse = 0;
  }
  warmStart() {
    if (!this.active || this.impulse === 0) return;
    const impulse = this.axis.scale(this.impulse);
    this.a.applyImpulseInternal(impulse.neg(), this.anchorA());
    this.b.applyImpulseInternal(impulse, this.anchorB());
  }
  solveVelocity() {
    if (!this.active || this.broken) return;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    let lambda = -this.mass * (rv.dot(this.axis) + this.bias);
    const old = this.impulse;
    this.impulse = Math.min(0, old + lambda);
    lambda = this.impulse - old;
    const impulse = this.axis.scale(lambda);
    this.a.applyImpulseInternal(impulse.neg(), pa);
    this.b.applyImpulseInternal(impulse, pb);
  }
  solvePosition() {
    const length = this.currentLength();
    if (length <= this.maxLength) return 0;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const axis = pb.sub(pa).normalized();
    const error = length - this.maxLength;
    const invMassSum = this.a.invMass + this.b.invMass;
    if (invMassSum <= EPS) return error;
    const correction = axis.scale(error / invMassSum);
    if (this.a.isDynamic) this.a.position.addEq(correction.scale(this.a.invMass));
    if (this.b.isDynamic) this.b.position.subEq(correction.scale(this.b.invMass));
    return error;
  }
}

export class SpringJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    this.localAnchorA = options.localAnchorA?.clone() ?? new V2();
    this.localAnchorB = options.localAnchorB?.clone() ?? new V2();
    this.restLength = options.restLength ?? this.anchorA().distance(this.anchorB());
    this.stiffness = options.stiffness ?? 100;
    this.damping = options.damping ?? 1;
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  currentLength() { return this.anchorA().distance(this.anchorB()); }
  springForceMagnitude() {
    const pa = this.anchorA();
    const pb = this.anchorB();
    const delta = pb.sub(pa);
    const length = Math.max(delta.length(), EPS);
    const axis = delta.scale(1 / length);
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    const relativeSpeed = rv.dot(axis);
    return this.stiffness * (length - this.restLength) + this.damping * relativeSpeed;
  }
  potentialEnergy() {
    const stretch = this.currentLength() - this.restLength;
    return 0.5 * this.stiffness * stretch * stretch;
  }
  applyForces() {
    if (this.broken) return;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const delta = pb.sub(pa);
    const length = Math.max(delta.length(), EPS);
    const axis = delta.scale(1 / length);
    const magnitude = this.springForceMagnitude();
    const force = axis.scale(magnitude);
    this.a.applyForce(force, pa);
    this.b.applyForce(force.neg(), pb);
  }
}

export class RevoluteJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    const anchor = options.anchor ?? a.position.clone();
    this.localAnchorA = options.localAnchorA?.clone() ?? a.localPoint(anchor);
    this.localAnchorB = options.localAnchorB?.clone() ?? b.localPoint(anchor);
    this.referenceAngle = options.referenceAngle ?? (b.angle - a.angle);
    this.enableLimit = options.enableLimit ?? false;
    this.lowerAngle = options.lowerAngle ?? -Infinity;
    this.upperAngle = options.upperAngle ?? Infinity;
    this.enableMotor = options.enableMotor ?? false;
    this.motorSpeed = options.motorSpeed ?? 0;
    this.maxMotorTorque = options.maxMotorTorque ?? Infinity;
    this.impulse = new V2();
    this.motorImpulse = 0;
    this.limitImpulse = 0;
    this.mass = null;
    this.bias = new V2();
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  jointAngle() { return wrapAngle(this.b.angle - this.a.angle - this.referenceAngle); }
  anchorError() { return this.anchorB().sub(this.anchorA()); }
  prepare(dt) {
    const pa = this.anchorA();
    const pb = this.anchorB();
    const point = pa.lerp(pb, 0.5);
    this.massX = pointConstraintMass(this.a, this.b, point, new V2(1, 0));
    this.massY = pointConstraintMass(this.a, this.b, point, new V2(0, 1));
    this.bias = pb.sub(pa).scale(0.2 / dt);
    this.dt = dt;
    if (this.enableMotor) this.wakeBodies();
    this.limitState = 0;
    if (this.enableLimit) {
      const angle = this.jointAngle();
      if (angle <= this.lowerAngle) this.limitState = -1;
      else if (angle >= this.upperAngle) this.limitState = 1;
    }
    if (this.limitState === 0) this.limitImpulse = 0;
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    this.angularMass = invInertiaSum > EPS ? 1 / invInertiaSum : 0;
  }
  warmStart() {
    if (!this.impulse.isZero()) {
      this.a.applyImpulseInternal(this.impulse.neg(), this.anchorA());
      this.b.applyImpulseInternal(this.impulse, this.anchorB());
    }
    if (this.motorImpulse !== 0) {
      this.a.applyAngularImpulseInternal(-this.motorImpulse);
      this.b.applyAngularImpulseInternal(this.motorImpulse);
    }
  }
  solveVelocity() {
    if (this.broken) return;
    if (this.enableMotor) {
      const relativeSpeed = this.b.angularVelocity - this.a.angularVelocity;
      let lambda = this.angularMass * (this.motorSpeed - relativeSpeed);
      const maxImpulse = this.maxMotorTorque * (this.dt ?? 1 / 60);
      const old = this.motorImpulse;
      this.motorImpulse = clamp(old + lambda, -maxImpulse, maxImpulse);
      lambda = this.motorImpulse - old;
      this.a.applyAngularImpulseInternal(-lambda);
      this.b.applyAngularImpulseInternal(lambda);
    }
    if (this.limitState !== 0) {
      const relativeSpeed = this.b.angularVelocity - this.a.angularVelocity;
      const angle = this.jointAngle();
      const limit = this.limitState < 0 ? this.lowerAngle : this.upperAngle;
      const bias = 0.2 / (this.dt ?? 1 / 60) * (angle - limit);
      let lambda = -this.angularMass * (relativeSpeed + bias);
      const old = this.limitImpulse;
      if (this.limitState < 0) this.limitImpulse = Math.max(0, old + lambda);
      else this.limitImpulse = Math.min(0, old + lambda);
      lambda = this.limitImpulse - old;
      this.a.applyAngularImpulseInternal(-lambda);
      this.b.applyAngularImpulseInternal(lambda);
    }
    const pa = this.anchorA();
    const pb = this.anchorB();
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    const lambda = new V2(
      -this.massX * (rv.x + this.bias.x),
      -this.massY * (rv.y + this.bias.y),
    );
    this.impulse.addEq(lambda);
    this.a.applyImpulseInternal(lambda.neg(), pa);
    this.b.applyImpulseInternal(lambda, pb);
  }
  solvePosition() {
    const error = this.anchorError();
    const invMassSum = this.a.invMass + this.b.invMass;
    if (invMassSum > EPS) {
      const correction = error.scale(1 / invMassSum);
      if (this.a.isDynamic) this.a.position.addEq(correction.scale(this.a.invMass));
      if (this.b.isDynamic) this.b.position.subEq(correction.scale(this.b.invMass));
    }
    let angularError = 0;
    if (this.enableLimit) {
      const angle = this.jointAngle();
      if (angle < this.lowerAngle) angularError = angle - this.lowerAngle;
      else if (angle > this.upperAngle) angularError = angle - this.upperAngle;
      const invInertiaSum = this.a.invInertia + this.b.invInertia;
      if (angularError !== 0 && invInertiaSum > EPS) {
        if (this.a.isDynamic) this.a.angle += angularError * this.a.invInertia / invInertiaSum;
        if (this.b.isDynamic) this.b.angle -= angularError * this.b.invInertia / invInertiaSum;
      }
    }
    return Math.max(error.length(), Math.abs(angularError));
  }
}

export class PrismaticJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    const anchor = options.anchor ?? a.position.clone();
    this.localAnchorA = options.localAnchorA?.clone() ?? a.localPoint(anchor);
    this.localAnchorB = options.localAnchorB?.clone() ?? b.localPoint(anchor);
    this.localAxisA = options.axis ? a.localDirection(options.axis.normalized()) : new V2(1, 0);
    this.referenceAngle = options.referenceAngle ?? (b.angle - a.angle);
    this.enableLimit = options.enableLimit ?? false;
    this.lowerTranslation = options.lowerTranslation ?? -Infinity;
    this.upperTranslation = options.upperTranslation ?? Infinity;
    this.enableMotor = options.enableMotor ?? false;
    this.motorSpeed = options.motorSpeed ?? 0;
    this.maxMotorForce = options.maxMotorForce ?? Infinity;
    this.perpImpulse = 0;
    this.motorImpulse = 0;
    this.limitImpulse = 0;
    this.angularImpulse = 0;
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  axisWorld() { return this.a.worldDirection(this.localAxisA).normalized(); }
  translation() {
    return this.anchorB().sub(this.anchorA()).dot(this.axisWorld());
  }
  perpendicularError() {
    const axis = this.axisWorld();
    return this.anchorB().sub(this.anchorA()).dot(axis.perp());
  }
  prepare(dt) {
    this.axis = this.axisWorld();
    this.perp = this.axis.perp();
    const point = this.anchorA().lerp(this.anchorB(), 0.5);
    this.massPerp = pointConstraintMass(this.a, this.b, point, this.perp);
    this.massAxis = pointConstraintMass(this.a, this.b, point, this.axis);
    this.biasPerp = 0.2 / dt * this.perpendicularError();
    this.biasAngle = 0.2 / dt * wrapAngle(this.b.angle - this.a.angle - this.referenceAngle);
    this.dt = dt;
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    this.angularMass = invInertiaSum > EPS ? 1 / invInertiaSum : 0;
    if (this.enableMotor) this.wakeBodies();
    this.limitState = 0;
    if (this.enableLimit) {
      const t = this.translation();
      if (t <= this.lowerTranslation) this.limitState = -1;
      else if (t >= this.upperTranslation) this.limitState = 1;
    }
    if (this.limitState === 0) this.limitImpulse = 0;
  }
  warmStart() {
    const impulse = this.perp.scale(this.perpImpulse)
      .addScaled(this.axis, this.motorImpulse + this.limitImpulse);
    if (!impulse.isZero()) {
      this.a.applyImpulseInternal(impulse.neg(), this.anchorA());
      this.b.applyImpulseInternal(impulse, this.anchorB());
    }
    if (this.angularImpulse !== 0) {
      this.a.applyAngularImpulseInternal(-this.angularImpulse);
      this.b.applyAngularImpulseInternal(this.angularImpulse);
    }
  }
  solveVelocity() {
    if (this.broken) return;
    const pa = this.anchorA();
    const pb = this.anchorB();
    if (this.enableMotor) {
      const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
      let lambda = this.massAxis * (this.motorSpeed - rv.dot(this.axis));
      const maxImpulse = this.maxMotorForce * (this.dt ?? 1 / 60);
      const old = this.motorImpulse;
      this.motorImpulse = clamp(old + lambda, -maxImpulse, maxImpulse);
      lambda = this.motorImpulse - old;
      const impulse = this.axis.scale(lambda);
      this.a.applyImpulseInternal(impulse.neg(), pa);
      this.b.applyImpulseInternal(impulse, pb);
    }
    if (this.limitState !== 0) {
      const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
      const t = this.translation();
      const limit = this.limitState < 0 ? this.lowerTranslation : this.upperTranslation;
      const bias = 0.2 / (this.dt ?? 1 / 60) * (t - limit);
      let lambda = -this.massAxis * (rv.dot(this.axis) + bias);
      const old = this.limitImpulse;
      if (this.limitState < 0) this.limitImpulse = Math.max(0, old + lambda);
      else this.limitImpulse = Math.min(0, old + lambda);
      lambda = this.limitImpulse - old;
      const impulse = this.axis.scale(lambda);
      this.a.applyImpulseInternal(impulse.neg(), pa);
      this.b.applyImpulseInternal(impulse, pb);
    }
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    const lambdaPerp = -this.massPerp * (rv.dot(this.perp) + this.biasPerp);
    this.perpImpulse += lambdaPerp;
    const impulse = this.perp.scale(lambdaPerp);
    this.a.applyImpulseInternal(impulse.neg(), pa);
    this.b.applyImpulseInternal(impulse, pb);
    const relativeAngular = this.b.angularVelocity - this.a.angularVelocity;
    const lambdaAngle = -this.angularMass * (relativeAngular + this.biasAngle);
    this.angularImpulse += lambdaAngle;
    this.a.applyAngularImpulseInternal(-lambdaAngle);
    this.b.applyAngularImpulseInternal(lambdaAngle);
  }
  solvePosition() {
    const axis = this.axisWorld();
    const perp = axis.perp();
    const delta = this.anchorB().sub(this.anchorA());
    let correctionVector = perp.scale(delta.dot(perp));
    let translationError = 0;
    if (this.enableLimit) {
      const t = delta.dot(axis);
      if (t < this.lowerTranslation) translationError = t - this.lowerTranslation;
      else if (t > this.upperTranslation) translationError = t - this.upperTranslation;
      correctionVector = correctionVector.addScaled(axis, translationError);
    }
    const invMassSum = this.a.invMass + this.b.invMass;
    if (invMassSum > EPS) {
      const correction = correctionVector.scale(1 / invMassSum);
      if (this.a.isDynamic) this.a.position.addEq(correction.scale(this.a.invMass));
      if (this.b.isDynamic) this.b.position.subEq(correction.scale(this.b.invMass));
    }
    const angleError = wrapAngle(this.b.angle - this.a.angle - this.referenceAngle);
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    if (invInertiaSum > EPS && Math.abs(angleError) > EPS) {
      if (this.a.isDynamic) this.a.angle += angleError * this.a.invInertia / invInertiaSum;
      if (this.b.isDynamic) this.b.angle -= angleError * this.b.invInertia / invInertiaSum;
    }
    return Math.max(correctionVector.length(), Math.abs(angleError));
  }
}

export class WeldJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    const anchor = options.anchor ?? a.position.clone();
    this.localAnchorA = options.localAnchorA?.clone() ?? a.localPoint(anchor);
    this.localAnchorB = options.localAnchorB?.clone() ?? b.localPoint(anchor);
    this.referenceAngle = options.referenceAngle ?? (b.angle - a.angle);
    this.frequency = options.frequency ?? 0;
    this.dampingRatio = options.dampingRatio ?? 0;
    this.impulse = new V2();
    this.angularImpulse = 0;
  }
  anchorA() { return this.a.worldPoint(this.localAnchorA); }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  prepare(dt) {
    const point = this.anchorA().lerp(this.anchorB(), 0.5);
    this.massX = pointConstraintMass(this.a, this.b, point, new V2(1, 0));
    this.massY = pointConstraintMass(this.a, this.b, point, new V2(0, 1));
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    this.angularMass = invInertiaSum > EPS ? 1 / invInertiaSum : 0;
    const softness = this.frequency > 0 ? 0.05 : 0.2;
    this.bias = this.anchorB().sub(this.anchorA()).scale(softness / dt);
    this.biasAngle = softness / dt * wrapAngle(this.b.angle - this.a.angle - this.referenceAngle);
    this.dt = dt;
  }
  warmStart() {
    if (!this.impulse.isZero()) {
      this.a.applyImpulseInternal(this.impulse.neg(), this.anchorA());
      this.b.applyImpulseInternal(this.impulse, this.anchorB());
    }
    if (this.angularImpulse !== 0) {
      this.a.applyAngularImpulseInternal(-this.angularImpulse);
      this.b.applyAngularImpulseInternal(this.angularImpulse);
    }
  }
  solveVelocity() {
    if (this.broken) return;
    const pa = this.anchorA();
    const pb = this.anchorB();
    const rv = this.b.pointVelocity(pb).sub(this.a.pointVelocity(pa));
    const lambda = new V2(
      -this.massX * (rv.x + this.bias.x),
      -this.massY * (rv.y + this.bias.y),
    );
    this.impulse.addEq(lambda);
    this.a.applyImpulseInternal(lambda.neg(), pa);
    this.b.applyImpulseInternal(lambda, pb);
    const relativeAngular = this.b.angularVelocity - this.a.angularVelocity;
    const lambdaAngle = -this.angularMass * (relativeAngular + this.biasAngle);
    this.angularImpulse += lambdaAngle;
    this.a.applyAngularImpulseInternal(-lambdaAngle);
    this.b.applyAngularImpulseInternal(lambdaAngle);
  }
  solvePosition() {
    const revoluteLike = new RevoluteJoint(this.a, this.b, {
      localAnchorA: this.localAnchorA,
      localAnchorB: this.localAnchorB,
      referenceAngle: this.referenceAngle,
    });
    const error = revoluteLike.solvePosition();
    const angleError = wrapAngle(this.b.angle - this.a.angle - this.referenceAngle);
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    if (invInertiaSum > EPS) {
      if (this.a.isDynamic) this.a.angle += angleError * this.a.invInertia / invInertiaSum;
      if (this.b.isDynamic) this.b.angle -= angleError * this.b.invInertia / invInertiaSum;
    }
    return Math.max(error, Math.abs(angleError));
  }
}

export class AngleJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    this.targetAngle = options.targetAngle ?? wrapAngle(b.angle - a.angle);
    this.stiffness = options.stiffness ?? 0;
    this.maxTorque = options.maxTorque ?? Infinity;
    this.impulse = 0;
  }
  currentAngle() { return wrapAngle(this.b.angle - this.a.angle); }
  error() { return wrapAngle(this.currentAngle() - this.targetAngle); }
  prepare(dt) {
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    this.mass = invInertiaSum > EPS ? 1 / invInertiaSum : 0;
    this.bias = 0.2 / dt * this.error();
    this.dt = dt;
  }
  warmStart() {
    if (this.impulse === 0) return;
    this.a.applyAngularImpulseInternal(-this.impulse);
    this.b.applyAngularImpulseInternal(this.impulse);
  }
  solveVelocity() {
    const relative = this.b.angularVelocity - this.a.angularVelocity;
    let lambda = -this.mass * (relative + this.bias);
    const maxImpulse = this.maxTorque * (this.dt ?? 1 / 60);
    const old = this.impulse;
    this.impulse = clamp(old + lambda, -maxImpulse, maxImpulse);
    lambda = this.impulse - old;
    this.a.applyAngularImpulseInternal(-lambda);
    this.b.applyAngularImpulseInternal(lambda);
  }
  solvePosition() {
    const error = this.error();
    const invInertiaSum = this.a.invInertia + this.b.invInertia;
    if (invInertiaSum <= EPS) return Math.abs(error);
    if (this.a.isDynamic) this.a.angle += error * this.a.invInertia / invInertiaSum;
    if (this.b.isDynamic) this.b.angle -= error * this.b.invInertia / invInertiaSum;
    return Math.abs(error);
  }
}

export class MouseJoint extends Joint {
  constructor(a, b, options = {}) {
    super(a, b, options);
    this.target = options.target ? options.target.clone() : b.position.clone();
    this.localAnchorB = options.localAnchorB?.clone() ?? b.localPoint(this.target);
    this.maxForce = options.maxForce ?? 1000;
    this.stiffness = options.stiffness ?? 5;
    this.damping = options.damping ?? 0.7;
    this.impulse = new V2();
  }
  anchorB() { return this.b.worldPoint(this.localAnchorB); }
  setTarget(target) {
    this.target.copy(target);
    this.b.wake();
  }
  prepare(dt) {
    const point = this.anchorB();
    this.massX = pointConstraintMass(this.a, this.b, point, new V2(1, 0));
    this.massY = pointConstraintMass(this.a, this.b, point, new V2(0, 1));
    const omega = 2 * Math.PI * this.stiffness;
    this.biasFactor = dt * omega / (1 + dt * 2 * this.damping * omega + dt * dt * omega * omega);
    this.bias = point.sub(this.target).scale(this.biasFactor / dt);
    this.dt = dt;
  }
  warmStart() {
    if (!this.impulse.isZero()) this.b.applyImpulseInternal(this.impulse, this.anchorB());
  }
  solveVelocity() {
    const point = this.anchorB();
    const velocity = this.b.pointVelocity(point);
    let lambda = new V2(
      -this.massX * (velocity.x + this.bias.x),
      -this.massY * (velocity.y + this.bias.y),
    );
    const maxImpulse = this.maxForce * (this.dt ?? 1 / 60);
    const old = this.impulse.clone();
    this.impulse.addEq(lambda);
    if (this.impulse.length() > maxImpulse) {
      this.impulse = this.impulse.clampLength(maxImpulse);
    }
    lambda = this.impulse.sub(old);
    this.b.applyImpulseInternal(lambda, point);
  }
}
