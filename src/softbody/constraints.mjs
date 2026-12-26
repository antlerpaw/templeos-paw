// constraints.mjs - XPBD constraints: distance, bending, angle, volume, pressure, pin, attachment
import {
  addScaled, angleBetween, clone, copy, cross, distance, dot, length, normalize, scale, sub,
} from './vec3.mjs';
let nextConstraintId = 1;
export function resetConstraintIds(value = 1) { nextConstraintId = value; }
export class Constraint {
  constructor(type, options = {}) {
    this.id = options.id ?? nextConstraintId++;
    if (this.id >= nextConstraintId) nextConstraintId = this.id + 1;
    this.type = type;
    // XPBD compliance alpha (m/N-ish); 0 = rigid. stiffness is a convenience alias.
    this.compliance = options.compliance ?? (options.stiffness ? 1 / options.stiffness : 0);
    this.lambda = 0;
    this.enabled = options.enabled ?? true;
    this.breakStrain = options.breakStrain ?? Infinity;
    this.tearable = options.tearable ?? false;
    this.plastic = options.plastic ?? false;
    this.userData = options.userData ?? null;
    this.lastError = 0;
    this.solveCount = 0;
  }
  resetLambda() { this.lambda = 0; }
  alphaTilde(dt) { return this.compliance / (dt * dt); }
  error() { return this.lastError; }
  strain() { return 0; }
  particles() { return []; }
  solve(_dt) { return 0; }
}
// Generic XPBD projection given constraint value C and per-particle gradients.
export function solveGradientConstraint(constraint, entries, cValue, dt) {
  let denom = constraint.alphaTilde(dt);
  for (const entry of entries) {
    const w = entry.particle.invMass;
    denom += w * dot(entry.gradient, entry.gradient);
  }
  if (denom < 1e-18) { constraint.lastError = cValue; return 0; }
  const dLambda = (-cValue - constraint.alphaTilde(dt) * constraint.lambda) / denom;
  constraint.lambda += dLambda;
  for (const entry of entries) {
    const w = entry.particle.invMass;
    if (w === 0) continue;
    addScaled(entry.particle.p, entry.particle.p, entry.gradient, dLambda * w);
  }
  constraint.lastError = cValue;
  constraint.solveCount++;
  return dLambda;
}
export class DistanceConstraint extends Constraint {
  constructor(a, b, options = {}) {
    super(options.type ?? 'distance', options);
    this.a = a; this.b = b;
    this.rest = options.rest ?? distance(a.p, b.p);
    this.restOriginal = this.rest;
    this.minDistance = options.minDistance ?? 0;
    this.maxDistance = options.maxDistance ?? Infinity;
    this.onlyStretch = options.onlyStretch ?? false;
    this.onlyCompress = options.onlyCompress ?? false;
  }
  particles() { return [this.a, this.b]; }
  currentLength() { return distance(this.a.p, this.b.p); }
  strain() {
    if (this.restOriginal < 1e-12) return 0;
    return (this.currentLength() - this.restOriginal) / this.restOriginal;
  }
  error() { this.lastError = this.currentLength() - this.rest; return this.lastError; }
  solve(dt) {
    if (!this.enabled) return 0;
    const delta = sub([0, 0, 0], this.a.p, this.b.p);
    const len = length(delta);
    if (len < 1e-12) return 0;
    let target = this.rest;
    target = Math.max(this.minDistance, Math.min(this.maxDistance, target));
    const cValue = len - target;
    if (this.onlyStretch && cValue < 0) { this.lastError = 0; return 0; }
    if (this.onlyCompress && cValue > 0) { this.lastError = 0; return 0; }
    const grad = scale([0, 0, 0], delta, 1 / len);
    const negGrad = scale([0, 0, 0], grad, -1);
    return solveGradientConstraint(this, [
      { particle: this.a, gradient: grad },
      { particle: this.b, gradient: negGrad },
    ], cValue, dt);
  }
}
export class BendingConstraint extends DistanceConstraint {
  // Dihedral-lite: distance between the two vertices opposite the shared edge.
  constructor(a, b, c, d, options = {}) {
    super(a, d, { ...options, type: 'bending' });
    this.b = b; this.c = c; this.d = d;
    this.sharedEdge = [b, c];
  }
  particles() { return [this.a, this.b, this.c, this.d]; }
  currentLength() { return distance(this.a.p, this.d.p); }
  error() { this.lastError = this.currentLength() - this.rest; return this.lastError; }
  solve(dt) {
    if (!this.enabled) return 0;
    const delta = sub([0, 0, 0], this.a.p, this.d.p);
    const len = length(delta);
    if (len < 1e-12) return 0;
    const grad = scale([0, 0, 0], delta, 1 / len);
    const negGrad = scale([0, 0, 0], grad, -1);
    return solveGradientConstraint(this, [
      { particle: this.a, gradient: grad },
      { particle: this.d, gradient: negGrad },
    ], len - this.rest, dt);
  }
  dihedralAngle() {
    const n1 = cross([0, 0, 0], sub([0, 0, 0], this.b.p, this.a.p), sub([0, 0, 0], this.c.p, this.a.p));
    const n2 = cross([0, 0, 0], sub([0, 0, 0], this.c.p, this.d.p), sub([0, 0, 0], this.b.p, this.d.p));
    return angleBetween(n1, n2);
  }
}
export class AngleConstraint extends Constraint {
  constructor(a, b, c, options = {}) {
    super('angle', options);
    this.a = a; this.b = b; this.c = c;
    this.restAngle = options.restAngle ?? this.currentAngle();
  }
  particles() { return [this.a, this.b, this.c]; }
  currentAngle() {
    return angleBetween(sub([0, 0, 0], this.a.p, this.b.p), sub([0, 0, 0], this.c.p, this.b.p));
  }
  error() { this.lastError = this.currentAngle() - this.restAngle; return this.lastError; }
  strain() { return this.restAngle > 1e-9 ? Math.abs(this.error()) / this.restAngle : Math.abs(this.error()); }
  solve(dt) {
    if (!this.enabled) return 0;
    const eps = 1e-6;
    const base = this.currentAngle();
    const cValue = base - this.restAngle;
    if (Math.abs(cValue) < 1e-10) { this.lastError = cValue; return 0; }
    const entries = [];
    for (const particle of [this.a, this.b, this.c]) {
      const gradient = [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        const original = particle.p[axis];
        particle.p[axis] = original + eps;
        const plus = this.currentAngle();
        particle.p[axis] = original - eps;
        const minus = this.currentAngle();
        particle.p[axis] = original;
        gradient[axis] = (plus - minus) / (2 * eps);
      }
      entries.push({ particle, gradient });
    }
    return solveGradientConstraint(this, entries, cValue, dt);
  }
}
export function tetraVolume(a, b, c, d) {
  const ab = sub([0, 0, 0], b, a);
  const ac = sub([0, 0, 0], c, a);
  const ad = sub([0, 0, 0], d, a);
  return dot(ab, cross([0, 0, 0], ac, ad)) / 6;
}
export class VolumeConstraint extends Constraint {
  constructor(a, b, c, d, options = {}) {
    super('volume', options);
    this.a = a; this.b = b; this.c = c; this.d = d;
    this.restVolume = options.restVolume ?? tetraVolume(a.p, b.p, c.p, d.p);
    this.pressureFactor = options.pressureFactor ?? 1;
  }
  particles() { return [this.a, this.b, this.c, this.d]; }
  currentVolume() { return tetraVolume(this.a.p, this.b.p, this.c.p, this.d.p); }
  targetVolume() { return this.restVolume * this.pressureFactor; }
  error() { this.lastError = this.currentVolume() - this.targetVolume(); return this.lastError; }
  strain() {
    if (Math.abs(this.restVolume) < 1e-12) return 0;
    return (this.currentVolume() - this.restVolume) / Math.abs(this.restVolume);
  }
  gradients() {
    const { a, b, c, d } = this;
    const gradB = scale([0, 0, 0], cross([0, 0, 0], sub([0, 0, 0], c.p, a.p), sub([0, 0, 0], d.p, a.p)), 1 / 6);
    const gradC = scale([0, 0, 0], cross([0, 0, 0], sub([0, 0, 0], d.p, a.p), sub([0, 0, 0], b.p, a.p)), 1 / 6);
    const gradD = scale([0, 0, 0], cross([0, 0, 0], sub([0, 0, 0], b.p, a.p), sub([0, 0, 0], c.p, a.p)), 1 / 6);
    const gradA = scale([0, 0, 0], [
      gradB[0] + gradC[0] + gradD[0],
      gradB[1] + gradC[1] + gradD[1],
      gradB[2] + gradC[2] + gradD[2],
    ], -1);
    return [
      { particle: a, gradient: gradA },
      { particle: b, gradient: gradB },
      { particle: c, gradient: gradC },
      { particle: d, gradient: gradD },
    ];
  }
  solve(dt) {
    if (!this.enabled) return 0;
    return solveGradientConstraint(this, this.gradients(), this.error(), dt);
  }
}
export function meshVolume(particles, faces) {
  let volume = 0;
  for (const [i, j, k] of faces) {
    volume += dot(particles[i].p, cross([0, 0, 0], particles[j].p, particles[k].p)) / 6;
  }
  return volume;
}
export function meshVolumeGradients(particles, faces) {
  const gradients = particles.map(() => [0, 0, 0]);
  for (const [i, j, k] of faces) {
    const a = particles[i].p; const b = particles[j].p; const c = particles[k].p;
    const ga = scale([0, 0, 0], cross([0, 0, 0], b, c), 1 / 6);
    const gb = scale([0, 0, 0], cross([0, 0, 0], c, a), 1 / 6);
    const gc = scale([0, 0, 0], cross([0, 0, 0], a, b), 1 / 6);
    addScaled(gradients[i], gradients[i], ga, 1);
    addScaled(gradients[j], gradients[j], gb, 1);
    addScaled(gradients[k], gradients[k], gc, 1);
  }
  return gradients;
}
export class PressureConstraint extends Constraint {
  constructor(particles, faces, options = {}) {
    super('pressure', options);
    this.bodyParticles = particles;
    this.faces = faces;
    this.restVolume = options.restVolume ?? meshVolume(particles, faces);
    this.pressure = options.pressure ?? 1; // target volume multiplier (>1 inflates)
    this.overpressure = options.overpressure ?? 0;
  }
  particles() { return this.bodyParticles; }
  currentVolume() { return meshVolume(this.bodyParticles, this.faces); }
  targetVolume() { return this.restVolume * this.pressure + this.overpressure; }
  error() { this.lastError = this.currentVolume() - this.targetVolume(); return this.lastError; }
  strain() {
    if (Math.abs(this.restVolume) < 1e-12) return 0;
    return (this.currentVolume() - this.restVolume) / Math.abs(this.restVolume);
  }
  setPressure(pressure) { this.pressure = pressure; return this; }
  solve(dt) {
    if (!this.enabled) return 0;
    const gradients = meshVolumeGradients(this.bodyParticles, this.faces);
    const entries = this.bodyParticles.map((particle, i) => ({ particle, gradient: gradients[i] }));
    return solveGradientConstraint(this, entries, this.error(), dt);
  }
}
export class PinConstraint extends Constraint {
  constructor(particle, target, options = {}) {
    super('pin', options);
    this.particle = particle;
    this.target = clone(target ?? particle.p);
    this.strength = options.strength ?? 1;
  }
  particles() { return [this.particle]; }
  error() { this.lastError = distance(this.particle.p, this.target); return this.lastError; }
  solve(dt) {
    if (!this.enabled || this.particle.invMass === 0) return 0;
    const delta = sub([0, 0, 0], this.particle.p, this.target);
    const len = length(delta);
    if (len < 1e-12) { this.lastError = 0; return 0; }
    const grad = scale([0, 0, 0], delta, 1 / len);
    const result = solveGradientConstraint(
      this, [{ particle: this.particle, gradient: grad }], len * this.strength, dt,
    );
    return result;
  }
  moveTo(target) { copy(this.target, target); return this; }
}
export class AttachmentConstraint extends Constraint {
  // Attach particle to a moving point supplied by a callback (rigid body, kinematic anchor).
  constructor(particle, pointProvider, options = {}) {
    super('attachment', options);
    this.particle = particle;
    this.pointProvider = pointProvider;
    this.rest = options.rest ?? 0;
    this.onCorrection = options.onCorrection ?? null;
  }
  particles() { return [this.particle]; }
  targetPoint() {
    return typeof this.pointProvider === 'function' ? this.pointProvider() : this.pointProvider;
  }
  error() {
    this.lastError = distance(this.particle.p, this.targetPoint()) - this.rest;
    return this.lastError;
  }
  solve(dt) {
    if (!this.enabled) return 0;
    const target = this.targetPoint();
    const delta = sub([0, 0, 0], this.particle.p, target);
    const len = length(delta);
    if (len < 1e-12) return 0;
    const grad = scale([0, 0, 0], delta, 1 / len);
    const before = clone(this.particle.p);
    const result = solveGradientConstraint(
      this, [{ particle: this.particle, gradient: grad }], len - this.rest, dt,
    );
    if (this.onCorrection) {
      const correction = sub([0, 0, 0], this.particle.p, before);
      this.onCorrection(correction, this.particle, dt);
    }
    return result;
  }
}
export class LongRangeAttachment extends Constraint {
  constructor(particle, anchor, maxDistance, options = {}) {
    super('long-range', options);
    this.particle = particle;
    this.anchor = clone(anchor);
    this.maxDistance = maxDistance;
  }
  particles() { return [this.particle]; }
  error() {
    this.lastError = Math.max(0, distance(this.particle.p, this.anchor) - this.maxDistance);
    return this.lastError;
  }
  solve(dt) {
    if (!this.enabled) return 0;
    const delta = sub([0, 0, 0], this.particle.p, this.anchor);
    const len = length(delta);
    if (len <= this.maxDistance || len < 1e-12) { this.lastError = 0; return 0; }
    const grad = scale([0, 0, 0], delta, 1 / len);
    return solveGradientConstraint(
      this, [{ particle: this.particle, gradient: grad }], len - this.maxDistance, dt,
    );
  }
}
export class ShapeMatchingConstraint extends Constraint {
  // Pull particles toward their rest shape (translated to current centroid, no rotation fit).
  constructor(particles, options = {}) {
    super('shape-matching', options);
    this.bodyParticles = particles;
    this.restOffsets = particles.map((p) => clone(p.p));
    const centroid = [0, 0, 0];
    for (const p of particles) { centroid[0] += p.p[0]; centroid[1] += p.p[1]; centroid[2] += p.p[2]; }
    scale(centroid, centroid, 1 / Math.max(1, particles.length));
    this.restCentroid = centroid;
    for (const offset of this.restOffsets) sub(offset, offset, centroid);
    this.blend = options.blend ?? 0.2;
  }
  particles() { return this.bodyParticles; }
  error() {
    let sum = 0;
    const centroid = this.currentCentroid();
    this.bodyParticles.forEach((particle, i) => {
      const goal = [
        centroid[0] + this.restOffsets[i][0],
        centroid[1] + this.restOffsets[i][1],
        centroid[2] + this.restOffsets[i][2],
      ];
      sum += distance(particle.p, goal);
    });
    this.lastError = this.bodyParticles.length ? sum / this.bodyParticles.length : 0;
    return this.lastError;
  }
  currentCentroid() {
    const centroid = [0, 0, 0];
    for (const p of this.bodyParticles) {
      centroid[0] += p.p[0]; centroid[1] += p.p[1]; centroid[2] += p.p[2];
    }
    return scale(centroid, centroid, 1 / Math.max(1, this.bodyParticles.length));
  }
  solve(_dt) {
    if (!this.enabled) return 0;
    const centroid = this.currentCentroid();
    let moved = 0;
    this.bodyParticles.forEach((particle, i) => {
      if (particle.invMass === 0) return;
      for (let axis = 0; axis < 3; axis++) {
        const goal = centroid[axis] + this.restOffsets[i][axis];
        const delta = (goal - particle.p[axis]) * this.blend;
        particle.p[axis] += delta;
        moved += Math.abs(delta);
      }
    });
    this.solveCount++;
    this.lastError = this.error();
    return moved;
  }
}
export function distanceConstraintsForEdges(particles, edges, options = {}) {
  return edges.map(([i, j]) => new DistanceConstraint(particles[i], particles[j], options));
}
export function constraintErrorStats(constraints) {
  if (!constraints.length) return { count: 0, meanAbs: 0, maxAbs: 0, rms: 0 };
  let sum = 0; let sumSq = 0; let maxAbs = 0;
  for (const constraint of constraints) {
    const err = Math.abs(constraint.error());
    sum += err; sumSq += err * err; maxAbs = Math.max(maxAbs, err);
  }
  return {
    count: constraints.length,
    meanAbs: sum / constraints.length,
    maxAbs,
    rms: Math.sqrt(sumSq / constraints.length),
  };
}
export function normalizeDirection(a, b) {
  return normalize([0, 0, 0], sub([0, 0, 0], a, b));
}
