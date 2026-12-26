import { V2, V3, EPS, clamp } from './vec.mjs';
import { combineFriction, combineRestitution, effectiveMass2D, effectiveMass3D } from './body.mjs';

export class ContactConstraint2D {
  constructor(manifold, options = {}) {
    this.a = manifold.a;
    this.b = manifold.b;
    this.normal = manifold.normal.clone();
    this.tangent = this.normal.perp();
    this.points = manifold.points.map((p) => ({
      point: p.point.clone(),
      penetration: p.penetration,
      id: p.id,
      normalImpulse: 0,
      tangentImpulse: 0,
      massNormal: 0,
      massTangent: 0,
      bias: 0,
      velocityBias: 0,
      ra: new V2(),
      rb: new V2(),
    }));
    this.friction = options.friction ?? combineFriction(this.a, this.b);
    this.staticFriction = options.staticFriction
      ?? Math.sqrt(Math.max(0, this.a.staticFriction) * Math.max(0, this.b.staticFriction));
    this.restitution = options.restitution ?? combineRestitution(this.a, this.b);
    this.isSensor = this.a.isSensor || this.b.isSensor;
    this.key = this.a.id < this.b.id ? `${this.a.id}:${this.b.id}` : `${this.b.id}:${this.a.id}`;
  }
  relativeVelocity(point) {
    return this.b.pointVelocity(point).sub(this.a.pointVelocity(point));
  }
  prepare(dt, options = {}) {
    const baumgarte = options.baumgarte ?? 0;
    const slop = options.slop ?? 0.005;
    const restitutionThreshold = options.restitutionThreshold ?? 1.0;
    for (const contact of this.points) {
      contact.ra = contact.point.sub(this.a.position);
      contact.rb = contact.point.sub(this.b.position);
      contact.massNormal = effectiveMass2D(this.a, this.b, contact.point, this.normal);
      contact.massTangent = effectiveMass2D(this.a, this.b, contact.point, this.tangent);
      const penetrationBias = Math.max(0, contact.penetration - slop) * baumgarte / dt;
      contact.bias = penetrationBias;
      const vn = this.relativeVelocity(contact.point).dot(this.normal);
      contact.velocityBias = vn < -restitutionThreshold ? -this.restitution * vn : 0;
      contact.initialNormalVelocity = vn;
      if (vn < -0.5) {
        this.a.wake();
        this.b.wake();
      }
    }
    return this;
  }
  applyWarmStart(cache) {
    if (!cache) return this;
    const stored = cache.get(this.key);
    if (!stored) return this;
    for (const contact of this.points) {
      const old = stored.get(contact.id);
      if (!old) continue;
      contact.normalImpulse = old.normalImpulse;
      contact.tangentImpulse = old.tangentImpulse;
      const impulse = this.normal.scale(contact.normalImpulse)
        .addScaled(this.tangent, contact.tangentImpulse);
      this.a.applyImpulseInternal(impulse.neg(), contact.point);
      this.b.applyImpulseInternal(impulse, contact.point);
    }
    return this;
  }
  storeWarmStart(cache) {
    if (!cache) return this;
    const stored = new Map();
    for (const contact of this.points) {
      stored.set(contact.id, {
        normalImpulse: contact.normalImpulse,
        tangentImpulse: contact.tangentImpulse,
      });
    }
    cache.set(this.key, stored);
    return this;
  }
  solveVelocity() {
    if (this.isSensor) return this;
    for (const contact of this.points) {
      const rv = this.relativeVelocity(contact.point);
      const vn = rv.dot(this.normal);
      const target = Math.max(contact.bias, contact.velocityBias);
      let lambda = contact.massNormal * (-vn + target);
      const oldImpulse = contact.normalImpulse;
      contact.normalImpulse = Math.max(0, oldImpulse + lambda);
      lambda = contact.normalImpulse - oldImpulse;
      const impulse = this.normal.scale(lambda);
      this.a.applyImpulseInternal(impulse.neg(), contact.point);
      this.b.applyImpulseInternal(impulse, contact.point);
    }
    for (const contact of this.points) {
      const rv = this.relativeVelocity(contact.point);
      const vt = rv.dot(this.tangent);
      let lambda = contact.massTangent * (-vt);
      const maxFriction = this.friction * contact.normalImpulse;
      const oldImpulse = contact.tangentImpulse;
      contact.tangentImpulse = clamp(oldImpulse + lambda, -maxFriction, maxFriction);
      lambda = contact.tangentImpulse - oldImpulse;
      const impulse = this.tangent.scale(lambda);
      this.a.applyImpulseInternal(impulse.neg(), contact.point);
      this.b.applyImpulseInternal(impulse, contact.point);
    }
    return this;
  }
  solvePosition(options = {}) {
    const percent = options.percent ?? 0.8;
    const slop = options.slop ?? 0.005;
    let maxPenetration = 0;
    for (const contact of this.points) {
      maxPenetration = Math.max(maxPenetration, contact.penetration);
    }
    const correctionMagnitude = Math.max(0, maxPenetration - slop) * percent;
    const invMassSum = this.a.invMass + this.b.invMass;
    if (correctionMagnitude <= 0 || invMassSum <= EPS) return 0;
    const correction = this.normal.scale(correctionMagnitude / invMassSum);
    if (this.a.isDynamic && !this.a.sleeping) {
      this.a.position.subEq(correction.scale(this.a.invMass));
    }
    if (this.b.isDynamic && !this.b.sleeping) {
      this.b.position.addEq(correction.scale(this.b.invMass));
    }
    return correctionMagnitude;
  }
  totalNormalImpulse() {
    return this.points.reduce((sum, p) => sum + p.normalImpulse, 0);
  }
  totalTangentImpulse() {
    return this.points.reduce((sum, p) => sum + p.tangentImpulse, 0);
  }
}

export class ImpulseSolver2D {
  constructor(options = {}) {
    this.velocityIterations = options.velocityIterations ?? 10;
    this.positionIterations = options.positionIterations ?? 3;
    this.baumgarte = options.baumgarte ?? 0;
    this.slop = options.slop ?? 0.005;
    this.warmStarting = options.warmStarting ?? true;
    this.cache = new Map();
    this.contacts = [];
    this.lastStats = { contacts: 0, points: 0, maxPenetration: 0 };
  }
  setContacts(manifolds) {
    this.contacts = manifolds
      .filter((m) => m && m.points.length)
      .map((m) => new ContactConstraint2D(m));
    this.lastStats.contacts = this.contacts.length;
    this.lastStats.points = this.contacts.reduce((s, c) => s + c.points.length, 0);
    this.lastStats.maxPenetration = this.contacts.reduce(
      (s, c) => Math.max(s, ...c.points.map((p) => p.penetration)),
      0,
    );
    return this.contacts;
  }
  prepare(dt) {
    for (const contact of this.contacts) {
      contact.prepare(dt, { baumgarte: this.baumgarte, slop: this.slop });
      if (this.warmStarting) contact.applyWarmStart(this.cache);
    }
    return this;
  }
  solveVelocity(iterations = this.velocityIterations) {
    for (let i = 0; i < iterations; i++) {
      for (const contact of this.contacts) contact.solveVelocity();
    }
    return this;
  }
  solvePosition(iterations = this.positionIterations) {
    let maxCorrection = 0;
    for (let i = 0; i < iterations; i++) {
      for (const contact of this.contacts) {
        const correction = contact.solvePosition({ slop: this.slop, percent: 0.8 / iterations });
        maxCorrection = Math.max(maxCorrection, correction);
      }
    }
    return maxCorrection;
  }
  finish() {
    if (this.warmStarting) {
      const alive = new Set();
      for (const contact of this.contacts) {
        contact.storeWarmStart(this.cache);
        alive.add(contact.key);
      }
      for (const key of [...this.cache.keys()]) {
        if (!alive.has(key)) this.cache.delete(key);
      }
    }
    return this;
  }
  solve(dt, manifolds, joints = []) {
    this.setContacts(manifolds);
    this.prepare(dt);
    for (const joint of joints) {
      if (typeof joint.prepare === 'function') joint.prepare(dt);
      if (typeof joint.warmStart === 'function' && this.warmStarting) joint.warmStart();
    }
    for (let i = 0; i < this.velocityIterations; i++) {
      for (const joint of joints) {
        if (typeof joint.solveVelocity === 'function') joint.solveVelocity();
      }
      for (const contact of this.contacts) contact.solveVelocity();
    }
    this.finish();
    return this.contacts;
  }
  clearCache() {
    this.cache.clear();
    return this;
  }
}

export function applyRestitutionImpulse(a, b, point, normal, restitution) {
  const rv = b.pointVelocity(point).sub(a.pointVelocity(point));
  const vn = rv.dot(normal);
  if (vn >= 0) return 0;
  const mass = effectiveMass2D(a, b, point, normal);
  const lambda = -(1 + restitution) * vn * mass;
  const impulse = normal.scale(lambda);
  a.applyImpulse(impulse.neg(), point);
  b.applyImpulse(impulse, point);
  return lambda;
}
export function applyFrictionImpulse(a, b, point, normal, friction, normalImpulse) {
  const tangent = normal.perp();
  const rv = b.pointVelocity(point).sub(a.pointVelocity(point));
  const vt = rv.dot(tangent);
  const mass = effectiveMass2D(a, b, point, tangent);
  let lambda = -vt * mass;
  lambda = clamp(lambda, -friction * normalImpulse, friction * normalImpulse);
  const impulse = tangent.scale(lambda);
  a.applyImpulse(impulse.neg(), point);
  b.applyImpulse(impulse, point);
  return lambda;
}
export function positionalCorrection(a, b, normal, penetration, percent = 0.8, slop = 0.005) {
  const invMassSum = a.invMass + b.invMass;
  if (invMassSum <= EPS) return new V2();
  const magnitude = Math.max(0, penetration - slop) * percent / invMassSum;
  const correction = normal.scale(magnitude);
  if (a.isDynamic) a.position.subEq(correction.scale(a.invMass));
  if (b.isDynamic) b.position.addEq(correction.scale(b.invMass));
  return correction;
}

export class ContactConstraint3D {
  constructor(manifold) {
    this.a = manifold.a;
    this.b = manifold.b;
    this.normal = manifold.normal.clone();
    this.tangent1 = this.normal.anyPerpendicular();
    this.tangent2 = this.normal.cross(this.tangent1).normalized();
    this.points = manifold.points.map((p) => ({
      point: p.point.clone(),
      penetration: p.penetration,
      id: p.id,
      normalImpulse: 0,
      tangentImpulse1: 0,
      tangentImpulse2: 0,
      massNormal: 0,
      massTangent1: 0,
      massTangent2: 0,
      bias: 0,
      velocityBias: 0,
    }));
    this.friction = combineFriction(this.a, this.b);
    this.restitution = combineRestitution(this.a, this.b);
    this.isSensor = this.a.isSensor || this.b.isSensor;
    this.key = this.a.id < this.b.id ? `${this.a.id}:${this.b.id}` : `${this.b.id}:${this.a.id}`;
  }
  relativeVelocity(point) {
    return this.b.pointVelocity(point).sub(this.a.pointVelocity(point));
  }
  prepare(dt, options = {}) {
    const baumgarte = options.baumgarte ?? 0;
    const slop = options.slop ?? 0.005;
    for (const contact of this.points) {
      contact.massNormal = effectiveMass3D(this.a, this.b, contact.point, this.normal);
      contact.massTangent1 = effectiveMass3D(this.a, this.b, contact.point, this.tangent1);
      contact.massTangent2 = effectiveMass3D(this.a, this.b, contact.point, this.tangent2);
      contact.bias = Math.max(0, contact.penetration - slop) * baumgarte / dt;
      const vn = this.relativeVelocity(contact.point).dot(this.normal);
      contact.velocityBias = vn < -1 ? -this.restitution * vn : 0;
      if (vn < -0.5) {
        this.a.wake();
        this.b.wake();
      }
    }
    return this;
  }
  applyWarmStart(cache) {
    const stored = cache?.get(this.key);
    if (!stored) return this;
    for (const contact of this.points) {
      const old = stored.get(contact.id);
      if (!old) continue;
      contact.normalImpulse = old.normalImpulse;
      contact.tangentImpulse1 = old.tangentImpulse1;
      contact.tangentImpulse2 = old.tangentImpulse2;
      const impulse = this.normal.scale(contact.normalImpulse)
        .addScaled(this.tangent1, contact.tangentImpulse1)
        .addScaled(this.tangent2, contact.tangentImpulse2);
      this.a.applyImpulseInternal(impulse.neg(), contact.point);
      this.b.applyImpulseInternal(impulse, contact.point);
    }
    return this;
  }
  storeWarmStart(cache) {
    const stored = new Map();
    for (const contact of this.points) {
      stored.set(contact.id, {
        normalImpulse: contact.normalImpulse,
        tangentImpulse1: contact.tangentImpulse1,
        tangentImpulse2: contact.tangentImpulse2,
      });
    }
    cache.set(this.key, stored);
    return this;
  }
  solveVelocity() {
    if (this.isSensor) return this;
    for (const contact of this.points) {
      const vn = this.relativeVelocity(contact.point).dot(this.normal);
      const target = Math.max(contact.bias, contact.velocityBias);
      let lambda = contact.massNormal * (-vn + target);
      const old = contact.normalImpulse;
      contact.normalImpulse = Math.max(0, old + lambda);
      lambda = contact.normalImpulse - old;
      const impulse = this.normal.scale(lambda);
      this.a.applyImpulseInternal(impulse.neg(), contact.point);
      this.b.applyImpulseInternal(impulse, contact.point);
    }
    for (const contact of this.points) {
      const maxFriction = this.friction * contact.normalImpulse;
      const tangents = [
        { dir: this.tangent1, key: 'tangentImpulse1', mass: contact.massTangent1 },
        { dir: this.tangent2, key: 'tangentImpulse2', mass: contact.massTangent2 },
      ];
      for (const tangent of tangents) {
        const vt = this.relativeVelocity(contact.point).dot(tangent.dir);
        let lambda = tangent.mass * (-vt);
        const old = contact[tangent.key];
        contact[tangent.key] = clamp(old + lambda, -maxFriction, maxFriction);
        lambda = contact[tangent.key] - old;
        const impulse = tangent.dir.scale(lambda);
        this.a.applyImpulseInternal(impulse.neg(), contact.point);
        this.b.applyImpulseInternal(impulse, contact.point);
      }
      const frictionMagnitude = Math.hypot(contact.tangentImpulse1, contact.tangentImpulse2);
      if (frictionMagnitude > maxFriction && frictionMagnitude > EPS) {
        const scale = maxFriction / frictionMagnitude;
        const excess1 = contact.tangentImpulse1 * (scale - 1);
        const excess2 = contact.tangentImpulse2 * (scale - 1);
        contact.tangentImpulse1 *= scale;
        contact.tangentImpulse2 *= scale;
        const impulse = this.tangent1.scale(excess1).addScaled(this.tangent2, excess2);
        this.a.applyImpulseInternal(impulse.neg(), contact.point);
        this.b.applyImpulseInternal(impulse, contact.point);
      }
    }
    return this;
  }
  solvePosition(options = {}) {
    const percent = options.percent ?? 0.8;
    const slop = options.slop ?? 0.005;
    const penetration = Math.max(...this.points.map((p) => p.penetration), 0);
    const invMassSum = this.a.invMass + this.b.invMass;
    if (penetration <= slop || invMassSum <= EPS) return 0;
    const magnitude = (penetration - slop) * percent / invMassSum;
    const correction = this.normal.scale(magnitude);
    if (this.a.isDynamic && !this.a.sleeping) this.a.position.subEq(correction.scale(this.a.invMass));
    if (this.b.isDynamic && !this.b.sleeping) this.b.position.addEq(correction.scale(this.b.invMass));
    return magnitude * invMassSum;
  }
}

export class ImpulseSolver3D {
  constructor(options = {}) {
    this.velocityIterations = options.velocityIterations ?? 10;
    this.positionIterations = options.positionIterations ?? 3;
    this.warmStarting = options.warmStarting ?? true;
    this.cache = new Map();
    this.contacts = [];
  }
  solve(dt, manifolds) {
    this.contacts = manifolds.filter(Boolean).map((m) => new ContactConstraint3D(m));
    for (const contact of this.contacts) {
      contact.prepare(dt);
      if (this.warmStarting) contact.applyWarmStart(this.cache);
    }
    for (let i = 0; i < this.velocityIterations; i++) {
      for (const contact of this.contacts) contact.solveVelocity();
    }
    if (this.warmStarting) {
      const alive = new Set();
      for (const contact of this.contacts) {
        contact.storeWarmStart(this.cache);
        alive.add(contact.key);
      }
      for (const key of [...this.cache.keys()]) {
        if (!alive.has(key)) this.cache.delete(key);
      }
    }
    return this.contacts;
  }
  solvePosition() {
    for (let i = 0; i < this.positionIterations; i++) {
      for (const contact of this.contacts) {
        contact.solvePosition({ percent: 0.8 / this.positionIterations });
      }
    }
  }
}

export function totalKineticEnergy2D(bodies) {
  return bodies.reduce((sum, body) => sum + body.kineticEnergy(), 0);
}
export function totalMomentum2D(bodies) {
  const out = new V2();
  for (const body of bodies) out.addEq(body.momentum());
  return out;
}
export function totalAngularMomentum2D(bodies, origin = new V2()) {
  let sum = 0;
  for (const body of bodies) {
    sum += body.angularMomentum();
    sum += body.position.sub(origin).cross(body.momentum());
  }
  return sum;
}
export function totalKineticEnergy3D(bodies) {
  return bodies.reduce((sum, body) => sum + body.kineticEnergy(), 0);
}
export function totalMomentum3D(bodies) {
  const out = new V3();
  for (const body of bodies) out.addEq(body.momentum());
  return out;
}
export function centerOfMass2D(bodies) {
  let mass = 0;
  const out = new V2();
  for (const body of bodies) {
    if (!body.isDynamic) continue;
    mass += body.mass;
    out.addScaledEq(body.position, body.mass);
  }
  if (mass > EPS) out.scaleEq(1 / mass);
  return out;
}
export function centerOfMassVelocity2D(bodies) {
  let mass = 0;
  const momentum = new V2();
  for (const body of bodies) {
    if (!body.isDynamic) continue;
    mass += body.mass;
    momentum.addEq(body.momentum());
  }
  return mass > EPS ? momentum.scale(1 / mass) : new V2();
}
