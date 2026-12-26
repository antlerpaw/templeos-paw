// sph.mjs - SPH-lite fluid: poly6/spiky/viscosity kernels, density, pressure, viscosity
import { SpatialHash } from './collision.mjs';
import { createParticle } from './particle.mjs';
import { Rng } from './rng.mjs';
import { clone, distance, sub } from './vec3.mjs';
export function poly6Kernel(r, h) {
  if (r >= h) return 0;
  const coefficient = 315 / (64 * Math.PI * Math.pow(h, 9));
  const term = h * h - r * r;
  return coefficient * term * term * term;
}
export function spikyGradient(r, h) {
  if (r >= h || r < 1e-12) return 0;
  const coefficient = -45 / (Math.PI * Math.pow(h, 6));
  const term = h - r;
  return coefficient * term * term;
}
export function viscosityLaplacian(r, h) {
  if (r >= h) return 0;
  const coefficient = 45 / (Math.PI * Math.pow(h, 6));
  return coefficient * (h - r);
}
export function kernelSupport(h) { return h; }
export class SphSystem {
  constructor(options = {}) {
    this.h = options.h ?? 0.2;
    this.restDensity = options.restDensity ?? 1000;
    this.gasConstant = options.gasConstant ?? 0.05;
    this.viscosity = options.viscosity ?? 0.5;
    this.massPerParticle = options.massPerParticle ?? 0.02;
    this.gravity = options.gravity ?? [0, -9.81, 0];
    this.particles = [];
    this.groundHeight = options.groundHeight ?? 0;
    this.bounds = options.bounds ?? null; // {min,max}
    this.surfaceTension = options.surfaceTension ?? 0;
    this.maxSpeed = options.maxSpeed ?? 10;
    this.stepCount = 0;
  }
  addParticle(position, velocity = [0, 0, 0]) {
    const particle = createParticle(position, {
      mass: this.massPerParticle,
      radius: this.h * 0.4,
      velocity,
      group: 99,
      damping: 0,
    });
    particle.sphDensity = this.restDensity;
    particle.pressure = 0;
    this.particles.push(particle);
    return particle;
  }
  fillBox(min, max, spacing) {
    let count = 0;
    for (let x = min[0]; x <= max[0] + 1e-9; x += spacing) {
      for (let y = min[1]; y <= max[1] + 1e-9; y += spacing) {
        for (let z = min[2]; z <= max[2] + 1e-9; z += spacing) {
          this.addParticle([x, y, z]);
          count++;
        }
      }
    }
    return count;
  }
  fillBoxJittered(min, max, spacing, seed = 42, jitter = 0.2) {
    const rng = new Rng(seed);
    let count = 0;
    for (let x = min[0]; x <= max[0] + 1e-9; x += spacing) {
      for (let y = min[1]; y <= max[1] + 1e-9; y += spacing) {
        for (let z = min[2]; z <= max[2] + 1e-9; z += spacing) {
          this.addParticle([
            x + rng.range(-jitter, jitter) * spacing,
            y + rng.range(-jitter, jitter) * spacing,
            z + rng.range(-jitter, jitter) * spacing,
          ]);
          count++;
        }
      }
    }
    return count;
  }
  neighborsOf(particle, hash) {
    const neighbors = [];
    hash.queryRadius(particle.p, this.h, (other) => {
      if (other !== particle) neighbors.push(other);
    });
    neighbors.sort((a, b) => a.id - b.id);
    return neighbors;
  }
  computeDensities() {
    const hash = new SpatialHash(this.h).build(this.particles);
    for (const particle of this.particles) {
      let density = this.massPerParticle * poly6Kernel(0, this.h);
      for (const neighbor of this.neighborsOf(particle, hash)) {
        const r = distance(particle.p, neighbor.p);
        density += this.massPerParticle * poly6Kernel(r, this.h);
      }
      particle.sphDensity = Math.max(1e-6, density);
      // Clamp tensile pressure: SPH-lite is unstable under strong negative pressure.
      particle.pressure = Math.max(
        0, this.gasConstant * (particle.sphDensity - this.restDensity),
      );
    }
    return hash;
  }
  computeForces(hash) {
    for (const particle of this.particles) {
      particle.force = [
        this.gravity[0] * particle.mass,
        this.gravity[1] * particle.mass,
        this.gravity[2] * particle.mass,
      ];
    }
    for (const particle of this.particles) {
      for (const neighbor of this.neighborsOf(particle, hash)) {
        if (neighbor.id <= particle.id) continue;
        const delta = sub([0, 0, 0], particle.p, neighbor.p);
        const r = Math.sqrt(delta[0] ** 2 + delta[1] ** 2 + delta[2] ** 2);
        if (r < 1e-12 || r >= this.h) continue;
        const direction = [delta[0] / r, delta[1] / r, delta[2] / r];
        const pressureTerm = this.massPerParticle
          * (particle.pressure + neighbor.pressure)
          / (2 * neighbor.sphDensity);
        const grad = spikyGradient(r, this.h);
        const pressureForce = [
          -direction[0] * pressureTerm * grad,
          -direction[1] * pressureTerm * grad,
          -direction[2] * pressureTerm * grad,
        ];
        const viscosityTerm = this.viscosity * this.massPerParticle
          / neighbor.sphDensity * viscosityLaplacian(r, this.h);
        const viscosityForce = [0, 1, 2].map(
          (axis) => viscosityTerm * (neighbor.v[axis] - particle.v[axis]),
        );
        for (let axis = 0; axis < 3; axis++) {
          const total = pressureForce[axis] + viscosityForce[axis];
          particle.force[axis] += total;
          neighbor.force[axis] -= total;
        }
      }
    }
  }
  integrate(dt) {
    for (const particle of this.particles) {
      particle.prev = clone(particle.p);
      for (let axis = 0; axis < 3; axis++) {
        particle.v[axis] += (particle.force[axis] / particle.mass) * dt;
      }
      const speed = Math.sqrt(particle.v[0] ** 2 + particle.v[1] ** 2 + particle.v[2] ** 2);
      if (speed > this.maxSpeed) {
        const factor = this.maxSpeed / speed;
        particle.v = particle.v.map((value) => value * factor);
      }
      particle.p[0] += particle.v[0] * dt;
      particle.p[1] += particle.v[1] * dt;
      particle.p[2] += particle.v[2] * dt;
      this.applyBoundaries(particle);
    }
  }
  applyBoundaries(particle) {
    const restitution = 0.2;
    if (particle.p[1] < this.groundHeight + particle.radius) {
      particle.p[1] = this.groundHeight + particle.radius;
      if (particle.v[1] < 0) particle.v[1] = -particle.v[1] * restitution;
      particle.v[0] *= 0.9;
      particle.v[2] *= 0.9;
    }
    if (this.bounds) {
      for (let axis = 0; axis < 3; axis++) {
        const low = this.bounds.min[axis] + particle.radius;
        const high = this.bounds.max[axis] - particle.radius;
        if (particle.p[axis] < low) {
          particle.p[axis] = low;
          if (particle.v[axis] < 0) particle.v[axis] = -particle.v[axis] * restitution;
        }
        if (particle.p[axis] > high) {
          particle.p[axis] = high;
          if (particle.v[axis] > 0) particle.v[axis] = -particle.v[axis] * restitution;
        }
      }
    }
  }
  step(dt, substeps = 2) {
    const subDt = dt / substeps;
    for (let sub = 0; sub < substeps; sub++) {
      const hash = this.computeDensities();
      this.computeForces(hash);
      this.integrate(subDt);
    }
    this.stepCount++;
    return this.stats();
  }
  stats() {
    if (!this.particles.length) {
      return {
        count: 0, meanDensity: 0, maxDensity: 0, meanPressure: 0, kineticEnergy: 0,
      };
    }
    let densitySum = 0; let maxDensity = 0; let pressureSum = 0; let kinetic = 0;
    for (const particle of this.particles) {
      densitySum += particle.sphDensity;
      maxDensity = Math.max(maxDensity, particle.sphDensity);
      pressureSum += particle.pressure;
      kinetic += 0.5 * particle.mass
        * (particle.v[0] ** 2 + particle.v[1] ** 2 + particle.v[2] ** 2);
    }
    const n = this.particles.length;
    return {
      count: n,
      meanDensity: densitySum / n,
      maxDensity,
      meanPressure: pressureSum / n,
      kineticEnergy: kinetic,
      densityError: Math.abs(densitySum / n - this.restDensity) / this.restDensity,
    };
  }
  calibrateMass(spacing) {
    // Choose particle mass so a regular lattice is near rest density.
    const volumePerParticle = spacing ** 3;
    this.massPerParticle = this.restDensity * volumePerParticle;
    for (const particle of this.particles) {
      particle.mass = this.massPerParticle;
      particle.invMass = 1 / this.massPerParticle;
    }
    return this.massPerParticle;
  }
  centroid() {
    const out = [0, 0, 0];
    for (const particle of this.particles) {
      out[0] += particle.p[0]; out[1] += particle.p[1]; out[2] += particle.p[2];
    }
    const n = Math.max(1, this.particles.length);
    return [out[0] / n, out[1] / n, out[2] / n];
  }
}
export function createSphDamBreak(options = {}) {
  const system = new SphSystem(options);
  const spacing = options.spacing ?? 0.08;
  system.fillBox(
    options.min ?? [-0.4, 0.05, -0.2],
    options.max ?? [0, 0.45, 0.2],
    spacing,
  );
  system.calibrateMass(spacing);
  return system;
}
