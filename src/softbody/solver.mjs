// solver.mjs - deterministic XPBD world: substeps, forces, collisions, tearing/plasticity hooks
import { collideWithAll, solveSelfCollision } from './collision.mjs';
import { constraintErrorStats } from './constraints.mjs';
import { assertFinite, energyReport } from './diagnostics.mjs';
import { predict, updateSleep, updateVelocity, wake } from './particle.mjs';
import { PlasticityManager, TearingManager } from './plasticity.mjs';
import { clone } from './vec3.mjs';
export class SoftWorld {
  constructor(options = {}) {
    this.gravity = clone(options.gravity ?? [0, -9.81, 0]);
    this.substeps = options.substeps ?? 10;
    this.iterations = options.iterations ?? 1;
    this.damping = options.damping ?? 0.01;
    this.maxSpeed = options.maxSpeed ?? 50;
    this.selfCollision = options.selfCollision ?? false;
    this.selfCollisionThickness = options.selfCollisionThickness ?? 0;
    this.particles = [];
    this.constraints = [];
    this.colliders = [];
    this.rigidBodies = [];
    this.femBodies = [];
    this.forceFields = [];
    this.time = 0;
    this.stepCount = 0;
    this.tearing = options.tearing ? new TearingManager(options.tearing) : null;
    this.plasticity = options.plasticity ? new PlasticityManager(options.plasticity) : null;
    this.lastStats = null;
    this.hooks = { beforeStep: [], afterStep: [], beforeSubstep: [] };
    this.deterministic = options.deterministic ?? true;
  }
  addParticle(particle) {
    this.particles.push(particle);
    return particle;
  }
  addParticles(particles) {
    for (const particle of particles) this.addParticle(particle);
    return particles;
  }
  addConstraint(constraint) {
    this.constraints.push(constraint);
    return constraint;
  }
  addConstraints(constraints) {
    for (const constraint of constraints) this.addConstraint(constraint);
    return constraints;
  }
  addCollider(collider) {
    this.colliders.push(collider);
    return collider;
  }
  addRigidBody(body) {
    this.rigidBodies.push(body);
    return body;
  }
  addFemBody(body) {
    this.femBodies.push(body);
    return body;
  }
  addBody(body) {
    const particles = body.allParticles ?? body.particles;
    this.addParticles(particles);
    if (body.constraints) this.addConstraints(body.constraints);
    if (body.kind === 'fem') this.addFemBody(body);
    return body;
  }
  addForceField(field) {
    this.forceFields.push(field);
    return field;
  }
  on(event, callback) {
    if (!this.hooks[event]) this.hooks[event] = [];
    this.hooks[event].push(callback);
    return this;
  }
  sortDeterministically() {
    this.particles.sort((a, b) => a.id - b.id);
    this.constraints.sort((a, b) => a.id - b.id);
  }
  applyForceFields(dt) {
    for (const field of this.forceFields) {
      field(this.particles, dt, this.time);
    }
  }
  step(dt = 1 / 60) {
    if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`invalid dt ${dt}`);
    if (this.deterministic) this.sortDeterministically();
    for (const hook of this.hooks.beforeStep) hook(this, dt);
    const subDt = dt / this.substeps;
    let totalContacts = 0;
    let selfContacts = 0;
    for (let sub = 0; sub < this.substeps; sub++) {
      for (const hook of this.hooks.beforeSubstep) hook(this, subDt, sub);
      for (const femBody of this.femBodies) femBody.applyForces(1);
      this.applyForceFields(subDt);
      for (const rigidBody of this.rigidBodies) {
        rigidBody.integrate(subDt, this.gravity);
        if (rigidBody.groundHeight !== undefined) {
          rigidBody.collideGround(rigidBody.groundHeight);
        }
      }
      for (const particle of this.particles) {
        predict(particle, this.gravity, subDt, this.damping);
      }
      for (const constraint of this.constraints) constraint.resetLambda();
      for (let iteration = 0; iteration < this.iterations; iteration++) {
        for (const constraint of this.constraints) {
          if (constraint.enabled) constraint.solve(subDt);
        }
        const collision = collideWithAll(this.particles, this.colliders);
        totalContacts += collision.contacts;
        if (this.selfCollision) {
          const result = solveSelfCollision(this.particles, {
            thickness: this.selfCollisionThickness,
          });
          selfContacts += result.contacts;
        }
      }
      for (const particle of this.particles) {
        updateVelocity(particle, subDt, this.maxSpeed);
        updateSleep(particle, subDt);
      }
      if (this.plasticity) this.plasticity.update(this.constraints, subDt);
    }
    let torn = [];
    if (this.tearing) {
      torn = this.tearing.scan(this.constraints, dt, this.time);
      if (torn.length) {
        const tornSet = new Set(torn);
        this.constraints = this.constraints.filter((constraint) => !tornSet.has(constraint));
        for (const particle of this.particles) wake(particle);
      }
    }
    this.time += dt;
    this.stepCount++;
    assertFinite(this.particles, 'soft world');
    const enabled = this.constraints.filter((constraint) => constraint.enabled);
    this.lastStats = {
      time: this.time,
      step: this.stepCount,
      dt,
      substeps: this.substeps,
      contacts: totalContacts,
      selfContacts,
      torn: torn.length,
      constraintStats: constraintErrorStats(enabled),
      energy: energyReport(this.particles, enabled, this.gravity),
    };
    for (const hook of this.hooks.afterStep) hook(this, dt, this.lastStats);
    return this.lastStats;
  }
  stepFixed(steps, dt = 1 / 60) {
    let stats = null;
    for (let i = 0; i < steps; i++) stats = this.step(dt);
    return stats;
  }
  removeConstraint(constraint) {
    const index = this.constraints.indexOf(constraint);
    if (index >= 0) this.constraints.splice(index, 1);
    return index >= 0;
  }
  removeParticle(particle) {
    const index = this.particles.indexOf(particle);
    if (index >= 0) this.particles.splice(index, 1);
    this.constraints = this.constraints.filter(
      (constraint) => !constraint.particles().includes(particle),
    );
    return index >= 0;
  }
  clear() {
    this.particles.length = 0;
    this.constraints.length = 0;
    this.colliders.length = 0;
    this.rigidBodies.length = 0;
    this.femBodies.length = 0;
    this.time = 0;
    this.stepCount = 0;
  }
  wakeAll() {
    for (const particle of this.particles) wake(particle);
  }
  setGravity(gravity) {
    this.gravity = clone(gravity);
    return this;
  }
  summary() {
    return {
      particles: this.particles.length,
      constraints: this.constraints.length,
      colliders: this.colliders.length,
      rigidBodies: this.rigidBodies.length,
      femBodies: this.femBodies.length,
      time: this.time,
      steps: this.stepCount,
      lastStats: this.lastStats,
    };
  }
}
export function windField(windVelocity, coefficient = 0.5) {
  return (particles, _dt, time) => {
    const gust = 1 + 0.3 * Math.sin(time * 2.1);
    for (const particle of particles) {
      if (particle.invMass === 0) continue;
      particle.force[0] += coefficient * gust * (windVelocity[0] - particle.v[0]) * particle.mass;
      particle.force[1] += coefficient * gust * (windVelocity[1] - particle.v[1]) * particle.mass;
      particle.force[2] += coefficient * gust * (windVelocity[2] - particle.v[2]) * particle.mass;
    }
  };
}
export function vortexField(center, strength = 1, axis = [0, 1, 0]) {
  return (particles) => {
    for (const particle of particles) {
      if (particle.invMass === 0) continue;
      const radial = [
        particle.p[0] - center[0], particle.p[1] - center[1], particle.p[2] - center[2],
      ];
      const tangent = [
        axis[1] * radial[2] - axis[2] * radial[1],
        axis[2] * radial[0] - axis[0] * radial[2],
        axis[0] * radial[1] - axis[1] * radial[0],
      ];
      particle.force[0] += tangent[0] * strength * particle.mass;
      particle.force[1] += tangent[1] * strength * particle.mass;
      particle.force[2] += tangent[2] * strength * particle.mass;
    }
  };
}
export function pointAttractorField(center, strength = 1, falloff = 1) {
  return (particles) => {
    for (const particle of particles) {
      if (particle.invMass === 0) continue;
      const delta = [
        center[0] - particle.p[0], center[1] - particle.p[1], center[2] - particle.p[2],
      ];
      const distSq = delta[0] ** 2 + delta[1] ** 2 + delta[2] ** 2;
      const dist = Math.sqrt(distSq) || 1e-9;
      const magnitude = strength * particle.mass / Math.pow(1 + distSq, falloff / 2);
      particle.force[0] += (delta[0] / dist) * magnitude;
      particle.force[1] += (delta[1] / dist) * magnitude;
      particle.force[2] += (delta[2] / dist) * magnitude;
    }
  };
}
export function dragField(coefficient = 0.1) {
  return (particles) => {
    for (const particle of particles) {
      particle.force[0] -= coefficient * particle.v[0] * particle.mass;
      particle.force[1] -= coefficient * particle.v[1] * particle.mass;
      particle.force[2] -= coefficient * particle.v[2] * particle.mass;
    }
  };
}
export function buoyancyField(fluidHeight = 0, fluidDensity = 1000, particleVolume = 0.001) {
  return (particles) => {
    for (const particle of particles) {
      if (particle.p[1] < fluidHeight) {
        const depth = Math.min(1, fluidHeight - particle.p[1]);
        particle.force[1] += fluidDensity * 9.81 * particleVolume * depth;
        particle.force[0] -= 2 * particle.v[0] * particle.mass;
        particle.force[1] -= 2 * particle.v[1] * particle.mass;
        particle.force[2] -= 2 * particle.v[2] * particle.mass;
      }
    }
  };
}
export function createWorld(options = {}) {
  return new SoftWorld(options);
}
