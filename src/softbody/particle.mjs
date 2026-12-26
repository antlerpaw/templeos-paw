// particle.mjs - particle record, pool helpers, pinning, sleep bookkeeping
import { clone, copy, isFiniteVec, length, scale, sub } from './vec3.mjs';
let nextParticleId = 1;
export function resetParticleIds(value = 1) { nextParticleId = value; }
export function createParticle(position, options = {}) {
  const mass = options.mass ?? 1;
  const pinned = options.pinned ?? false;
  const particle = {
    id: options.id ?? nextParticleId++,
    p: clone(position),
    prev: clone(position),
    rest: clone(position),
    v: options.velocity ? clone(options.velocity) : [0, 0, 0],
    force: [0, 0, 0],
    mass,
    invMass: pinned || mass <= 0 ? 0 : 1 / mass,
    radius: options.radius ?? 0.05,
    pinned,
    group: options.group ?? 0,
    phase: options.phase ?? 0,
    friction: options.friction ?? 0.5,
    restitution: options.restitution ?? 0,
    damping: options.damping ?? 0,
    gravityScale: options.gravityScale ?? 1,
    sleepThreshold: options.sleepThreshold ?? 0,
    sleepTimer: 0,
    sleeping: false,
    exclude: new Set(options.exclude ?? []),
    userData: options.userData ?? null,
    color: options.color ?? null,
    density: options.density ?? 1000,
    pressure: 0,
    sphDensity: 0,
  };
  if (particle.id >= nextParticleId) nextParticleId = particle.id + 1;
  return particle;
}
export function isDynamic(particle) { return particle.invMass > 0 && !particle.pinned; }
export function setMass(particle, mass) {
  particle.mass = mass;
  particle.invMass = particle.pinned || mass <= 0 ? 0 : 1 / mass;
  return particle;
}
export function pin(particle, position = null) {
  particle.pinned = true;
  particle.invMass = 0;
  if (position) {
    copy(particle.p, position);
    copy(particle.prev, position);
  }
  particle.v = [0, 0, 0];
  return particle;
}
export function unpin(particle) {
  particle.pinned = false;
  particle.invMass = particle.mass > 0 ? 1 / particle.mass : 0;
  particle.sleeping = false;
  particle.sleepTimer = 0;
  return particle;
}
export function teleport(particle, position, velocity = null) {
  copy(particle.p, position);
  copy(particle.prev, position);
  if (velocity) copy(particle.v, velocity);
  particle.sleeping = false;
  return particle;
}
export function applyForce(particle, force) {
  particle.force[0] += force[0];
  particle.force[1] += force[1];
  particle.force[2] += force[2];
  return particle;
}
export function applyImpulse(particle, impulse) {
  if (!isDynamic(particle)) return particle;
  particle.v[0] += impulse[0] * particle.invMass;
  particle.v[1] += impulse[1] * particle.invMass;
  particle.v[2] += impulse[2] * particle.invMass;
  particle.sleeping = false;
  return particle;
}
export function clearForce(particle) {
  particle.force[0] = 0; particle.force[1] = 0; particle.force[2] = 0;
  return particle;
}
export function predict(particle, gravity, dt, globalDamping = 0) {
  copy(particle.prev, particle.p);
  if (!isDynamic(particle) || particle.sleeping) return particle;
  const damp = Math.max(0, 1 - (globalDamping + particle.damping) * dt);
  particle.v[0] *= damp; particle.v[1] *= damp; particle.v[2] *= damp;
  particle.v[0] += (gravity[0] * particle.gravityScale + particle.force[0] * particle.invMass) * dt;
  particle.v[1] += (gravity[1] * particle.gravityScale + particle.force[1] * particle.invMass) * dt;
  particle.v[2] += (gravity[2] * particle.gravityScale + particle.force[2] * particle.invMass) * dt;
  particle.p[0] += particle.v[0] * dt;
  particle.p[1] += particle.v[1] * dt;
  particle.p[2] += particle.v[2] * dt;
  clearForce(particle);
  return particle;
}
export function updateVelocity(particle, dt, maxSpeed = Infinity) {
  if (!isDynamic(particle)) {
    particle.v = [0, 0, 0];
    copy(particle.prev, particle.p);
    return particle;
  }
  const delta = sub([0, 0, 0], particle.p, particle.prev);
  scale(particle.v, delta, 1 / dt);
  const speed = length(particle.v);
  if (speed > maxSpeed && speed > 0) scale(particle.v, particle.v, maxSpeed / speed);
  return particle;
}
export function speed(particle) { return length(particle.v); }
export function kineticEnergy(particle) {
  if (!isDynamic(particle)) return 0;
  return 0.5 * particle.mass * (particle.v[0] ** 2 + particle.v[1] ** 2 + particle.v[2] ** 2);
}
export function momentum(particle, out = [0, 0, 0]) {
  if (!isDynamic(particle)) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
  out[0] = particle.mass * particle.v[0];
  out[1] = particle.mass * particle.v[1];
  out[2] = particle.mass * particle.v[2];
  return out;
}
export function wake(particle) {
  particle.sleeping = false;
  particle.sleepTimer = 0;
  return particle;
}
export function updateSleep(particle, dt, requiredTime = 0.5) {
  if (!isDynamic(particle) || particle.sleepThreshold <= 0) return false;
  if (speed(particle) < particle.sleepThreshold) {
    particle.sleepTimer += dt;
    if (particle.sleepTimer >= requiredTime) {
      particle.sleeping = true;
      particle.v = [0, 0, 0];
      copy(particle.prev, particle.p);
      return true;
    }
  } else {
    particle.sleepTimer = 0;
    particle.sleeping = false;
  }
  return particle.sleeping;
}
export function validateParticle(particle) {
  const errors = [];
  if (!isFiniteVec(particle.p)) errors.push(`particle ${particle.id} position not finite`);
  if (!isFiniteVec(particle.v)) errors.push(`particle ${particle.id} velocity not finite`);
  if (!isFiniteVec(particle.prev)) errors.push(`particle ${particle.id} prev not finite`);
  if (!(particle.radius >= 0)) errors.push(`particle ${particle.id} radius invalid`);
  if (!(particle.mass >= 0)) errors.push(`particle ${particle.id} mass invalid`);
  if (particle.pinned && particle.invMass !== 0) errors.push(`particle ${particle.id} pinned with invMass`);
  return errors;
}
export function cloneParticle(particle, offset = [0, 0, 0]) {
  const copyParticle = createParticle(
    [particle.p[0] + offset[0], particle.p[1] + offset[1], particle.p[2] + offset[2]],
    {
      mass: particle.mass, radius: particle.radius, pinned: particle.pinned,
      group: particle.group, phase: particle.phase, friction: particle.friction,
      restitution: particle.restitution, damping: particle.damping,
      velocity: particle.v, userData: particle.userData,
    },
  );
  return copyParticle;
}
export function excludePair(a, b) {
  a.exclude.add(b.id);
  b.exclude.add(a.id);
}
export function excludeNeighbors(particles, pairs) {
  for (const [i, j] of pairs) excludePair(particles[i], particles[j]);
}
export function boundingBox(particles, includeRadius = true) {
  if (!particles.length) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const particle of particles) {
    const r = includeRadius ? particle.radius : 0;
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], particle.p[axis] - r);
      max[axis] = Math.max(max[axis], particle.p[axis] + r);
    }
  }
  const center = min.map((value, axis) => 0.5 * (value + max[axis]));
  const size = min.map((value, axis) => max[axis] - value);
  return { min, max, center, size };
}
export function centerOfMass(particles) {
  const out = [0, 0, 0]; let totalMass = 0;
  for (const particle of particles) {
    if (!isDynamic(particle)) continue;
    totalMass += particle.mass;
    out[0] += particle.p[0] * particle.mass;
    out[1] += particle.p[1] * particle.mass;
    out[2] += particle.p[2] * particle.mass;
  }
  if (totalMass <= 0) {
    if (!particles.length) return out;
    for (const particle of particles) {
      out[0] += particle.p[0]; out[1] += particle.p[1]; out[2] += particle.p[2];
    }
    return scale(out, out, 1 / particles.length);
  }
  return scale(out, out, 1 / totalMass);
}
export function totalMass(particles) {
  return particles.reduce((sum, particle) => sum + (isDynamic(particle) ? particle.mass : 0), 0);
}
export function averagePosition(particles) {
  const out = [0, 0, 0];
  if (!particles.length) return out;
  for (const particle of particles) {
    out[0] += particle.p[0]; out[1] += particle.p[1]; out[2] += particle.p[2];
  }
  return scale(out, out, 1 / particles.length);
}
export function serializeParticle(particle) {
  return {
    id: particle.id, p: clone(particle.p), v: clone(particle.v),
    mass: particle.mass, radius: particle.radius, pinned: particle.pinned,
    group: particle.group,
  };
}
export function deserializeParticle(data) {
  return createParticle(data.p, {
    id: data.id, velocity: data.v, mass: data.mass,
    radius: data.radius, pinned: data.pinned, group: data.group,
  });
}
export class ParticlePool {
  constructor() { this.particles = []; this.byId = new Map(); }
  add(particle) {
    this.particles.push(particle);
    this.byId.set(particle.id, particle);
    return particle;
  }
  addMany(particles) { for (const p of particles) this.add(p); return particles; }
  get(id) { return this.byId.get(id) ?? null; }
  remove(id) {
    const particle = this.byId.get(id);
    if (!particle) return false;
    this.byId.delete(id);
    const index = this.particles.indexOf(particle);
    if (index >= 0) this.particles.splice(index, 1);
    return true;
  }
  clear() { this.particles.length = 0; this.byId.clear(); }
  get size() { return this.particles.length; }
  dynamic() { return this.particles.filter(isDynamic); }
  pinnedParticles() { return this.particles.filter((p) => p.pinned); }
  validate() { return this.particles.flatMap(validateParticle); }
  sortById() { this.particles.sort((a, b) => a.id - b.id); return this; }
}
