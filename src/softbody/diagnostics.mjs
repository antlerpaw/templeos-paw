// diagnostics.mjs - energy / momentum / stability checks and state hashing
import { constraintErrorStats } from './constraints.mjs';
import { centerOfMass, kineticEnergy, validateParticle } from './particle.mjs';
import { checksumPositions } from './rng.mjs';
import { cross, dot, isFiniteVec, length, scale, sub } from './vec3.mjs';
export function totalKineticEnergy(particles) {
  return particles.reduce((sum, particle) => sum + kineticEnergy(particle), 0);
}
export function totalPotentialEnergy(particles, gravity = [0, -9.81, 0], referenceHeight = 0) {
  let energy = 0;
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    // U = -m * g_vec . (p - reference) for uniform gravity field.
    const relative = [
      particle.p[0], particle.p[1] - referenceHeight, particle.p[2],
    ];
    energy += -particle.mass * dot(gravity, relative);
  }
  return energy;
}
export function springPotentialEnergy(constraints) {
  let energy = 0;
  for (const constraint of constraints) {
    if (constraint.type !== 'distance' && constraint.type !== 'bending') continue;
    if (!constraint.compliance || constraint.compliance <= 0) continue;
    const stiffness = 1 / constraint.compliance;
    const stretch = constraint.currentLength() - constraint.rest;
    energy += 0.5 * stiffness * stretch * stretch;
  }
  return energy;
}
export function totalMomentum(particles) {
  const out = [0, 0, 0];
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    out[0] += particle.mass * particle.v[0];
    out[1] += particle.mass * particle.v[1];
    out[2] += particle.mass * particle.v[2];
  }
  return out;
}
export function totalAngularMomentum(particles, center = null) {
  const origin = center ?? centerOfMass(particles);
  const out = [0, 0, 0];
  for (const particle of particles) {
    if (particle.invMass === 0) continue;
    const r = sub([0, 0, 0], particle.p, origin);
    const momentumVec = scale([0, 0, 0], particle.v, particle.mass);
    const contribution = cross([0, 0, 0], r, momentumVec);
    out[0] += contribution[0]; out[1] += contribution[1]; out[2] += contribution[2];
  }
  return out;
}
export function maxSpeed(particles) {
  return particles.reduce((max, particle) => Math.max(max, length(particle.v)), 0);
}
export function meanSpeed(particles) {
  if (!particles.length) return 0;
  return particles.reduce((sum, particle) => sum + length(particle.v), 0) / particles.length;
}
export function findNonFinite(particles) {
  const bad = [];
  for (const particle of particles) {
    if (!isFiniteVec(particle.p) || !isFiniteVec(particle.v)) bad.push(particle.id);
  }
  return bad;
}
export function assertFinite(particles, label = 'particles') {
  const bad = findNonFinite(particles);
  if (bad.length) throw new Error(`${label} non-finite particle ids: ${bad.join(',')}`);
  return true;
}
export function energyReport(particles, constraints = [], gravity = [0, -9.81, 0]) {
  const kinetic = totalKineticEnergy(particles);
  const potential = totalPotentialEnergy(particles, gravity);
  const spring = springPotentialEnergy(constraints);
  return {
    kinetic, potential, spring,
    total: kinetic + potential + spring,
    momentum: totalMomentum(particles),
    momentumMagnitude: length(totalMomentum(particles)),
    angularMomentum: totalAngularMomentum(particles),
    maxSpeed: maxSpeed(particles),
    meanSpeed: meanSpeed(particles),
    centerOfMass: centerOfMass(particles),
  };
}
export function stabilityReport(world) {
  const particles = world.particles;
  const errors = particles.flatMap(validateParticle);
  const constraintStats = constraintErrorStats(world.constraints.filter((c) => c.enabled));
  const energy = energyReport(particles, world.constraints, world.gravity);
  const nonFinite = findNonFinite(particles);
  const stable = nonFinite.length === 0
    && Number.isFinite(energy.total)
    && energy.maxSpeed < (world.maxSpeed ?? 100) * 1.001;
  return {
    stable,
    particleCount: particles.length,
    constraintCount: world.constraints.length,
    validationErrors: errors,
    nonFinite,
    constraintStats,
    energy,
    checksum: checksumPositions(particles),
    time: world.time ?? 0,
    stepCount: world.stepCount ?? 0,
  };
}
export function compareEnergy(before, after) {
  const delta = after.total - before.total;
  const relative = Math.abs(before.total) > 1e-12 ? delta / Math.abs(before.total) : delta;
  return { delta, relative, grew: delta > 0 };
}
export function momentumDrift(before, after) {
  const delta = sub([0, 0, 0], after, before);
  return { delta, magnitude: length(delta) };
}
export class EnergyTracker {
  constructor(capacity = 600) {
    this.capacity = capacity;
    this.history = [];
  }
  record(report, time) {
    this.history.push({
      time, kinetic: report.kinetic, potential: report.potential,
      total: report.total, maxSpeed: report.maxSpeed,
    });
    if (this.history.length > this.capacity) this.history.shift();
    return this;
  }
  maxTotal() {
    return this.history.reduce((max, entry) => Math.max(max, entry.total), -Infinity);
  }
  minTotal() {
    return this.history.reduce((min, entry) => Math.min(min, entry.total), Infinity);
  }
  drift() {
    if (this.history.length < 2) return 0;
    return this.history[this.history.length - 1].total - this.history[0].total;
  }
  isBounded(factor = 2) {
    if (this.history.length < 2) return true;
    const initial = Math.abs(this.history[0].total);
    return this.history.every(
      (entry) => Number.isFinite(entry.total) && Math.abs(entry.total) <= initial * factor + 1,
    );
  }
  clear() { this.history.length = 0; }
}
export function constraintConvergence(world, dt, iterations = 10) {
  // Measure how constraint error evolves over raw solve iterations (no integration).
  const errors = [];
  for (let i = 0; i < iterations; i++) {
    for (const constraint of world.constraints) {
      if (constraint.enabled) constraint.solve(dt);
    }
    errors.push(constraintErrorStats(world.constraints.filter((c) => c.enabled)).meanAbs);
  }
  return errors;
}
export function stateChecksum(world) {
  return checksumPositions(world.particles);
}
export function snapshotState(world) {
  return {
    time: world.time,
    stepCount: world.stepCount,
    checksum: stateChecksum(world),
    particles: world.particles.map((particle) => ({
      id: particle.id, p: [...particle.p], v: [...particle.v],
    })),
  };
}
export function restoreState(world, snapshot) {
  const byId = new Map(world.particles.map((particle) => [particle.id, particle]));
  for (const saved of snapshot.particles) {
    const particle = byId.get(saved.id);
    if (!particle) continue;
    particle.p = [...saved.p];
    particle.prev = [...saved.p];
    particle.v = [...saved.v];
  }
  world.time = snapshot.time;
  world.stepCount = snapshot.stepCount;
  return world;
}
