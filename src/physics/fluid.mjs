import { V2, EPS, clamp, RNG } from './vec.mjs';

export function poly6Kernel(distanceSq, h) {
  if (distanceSq >= h * h) return 0;
  const diff = h * h - distanceSq;
  return 315 / (64 * Math.PI * h ** 9) * diff ** 3;
}
export function poly6Kernel2D(distanceSq, h) {
  if (distanceSq >= h * h) return 0;
  const diff = h * h - distanceSq;
  return 4 / (Math.PI * h ** 8) * diff ** 3;
}
export function spikyGradient(distance, direction, h) {
  if (distance >= h || distance < EPS) return new V2();
  const factor = -45 / (Math.PI * h ** 6) * (h - distance) ** 2;
  return direction.scale(factor / distance);
}
export function spikyGradient2D(distance, direction, h) {
  if (distance >= h || distance < EPS) return new V2();
  const factor = -30 / (Math.PI * h ** 5) * (h - distance) ** 2;
  return direction.scale(factor / distance);
}
export function viscosityLaplacian(distance, h) {
  if (distance >= h) return 0;
  return 45 / (Math.PI * h ** 6) * (h - distance);
}
export function viscosityLaplacian2D(distance, h) {
  if (distance >= h) return 0;
  return 20 / (3 * Math.PI * h ** 5) * (h - distance);
}
export function cubicSplineKernel(distance, h) {
  const q = distance / h;
  if (q >= 2) return 0;
  const sigma = 10 / (7 * Math.PI * h * h);
  if (q < 1) return sigma * (1 - 1.5 * q * q + 0.75 * q ** 3);
  const diff = 2 - q;
  return sigma * 0.25 * diff ** 3;
}

let nextFluidId = 1;

export class FluidParticle {
  constructor(position, options = {}) {
    this.id = options.id ?? nextFluidId++;
    this.position = position.clone();
    this.velocity = options.velocity ? options.velocity.clone() : new V2();
    this.force = new V2();
    this.density = options.density ?? 1000;
    this.pressure = 0;
    this.mass = options.mass ?? 1;
    this.radius = options.radius ?? 0.05;
    this.color = options.color ?? 0;
    this.neighbors = [];
  }
  kineticEnergy() {
    return 0.5 * this.mass * this.velocity.lengthSq();
  }
  momentum() {
    return this.velocity.scale(this.mass);
  }
}

export class SPHFluid2D {
  constructor(options = {}) {
    this.particles = [];
    this.h = options.smoothingRadius ?? 0.3;
    this.restDensity = options.restDensity ?? 1000;
    this.gasConstant = options.gasConstant ?? 2000;
    this.viscosity = options.viscosity ?? 0.1;
    this.gravity = options.gravity ? options.gravity.clone() : new V2(0, -9.81);
    this.bounds = options.bounds ?? null;
    this.boundaryRestitution = options.boundaryRestitution ?? 0.3;
    this.boundaryFriction = options.boundaryFriction ?? 0.1;
    this.surfaceTension = options.surfaceTension ?? 0;
    this.particleMass = options.particleMass ?? 1;
    this.maxVelocity = options.maxVelocity ?? 30;
    this.time = 0;
    this.rng = new RNG(options.seed ?? 42);
    this.grid = new Map();
  }
  addParticle(position, velocity = new V2()) {
    const particle = new FluidParticle(position, {
      velocity,
      mass: this.particleMass,
      density: this.restDensity,
    });
    this.particles.push(particle);
    return particle;
  }
  emitBlock(origin, columns, rows, spacing) {
    const created = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const position = origin.add(new V2(col * spacing, row * spacing));
        created.push(this.addParticle(position));
      }
    }
    return created;
  }
  emitCircle(center, radius, spacing) {
    const created = [];
    const steps = Math.ceil(radius / spacing);
    for (let y = -steps; y <= steps; y++) {
      for (let x = -steps; x <= steps; x++) {
        const offset = new V2(x * spacing, y * spacing);
        if (offset.length() <= radius) created.push(this.addParticle(center.add(offset)));
      }
    }
    return created;
  }
  emitJet(origin, direction, count, speed, spread = 0.05) {
    const created = [];
    const dir = direction.normalized();
    const perp = dir.perp();
    for (let i = 0; i < count; i++) {
      const offset = perp.scale(this.rng.range(-spread, spread));
      const velocity = dir.scale(speed * this.rng.range(0.9, 1.1));
      created.push(this.addParticle(origin.add(offset), velocity));
    }
    return created;
  }
  cellKey(position) {
    const x = Math.floor(position.x / this.h);
    const y = Math.floor(position.y / this.h);
    return `${x},${y}`;
  }
  rebuildGrid() {
    this.grid.clear();
    for (const particle of this.particles) {
      const key = this.cellKey(particle.position);
      let bucket = this.grid.get(key);
      if (!bucket) {
        bucket = [];
        this.grid.set(key, bucket);
      }
      bucket.push(particle);
    }
  }
  findNeighbors() {
    this.rebuildGrid();
    const hSq = this.h * this.h;
    for (const particle of this.particles) {
      particle.neighbors.length = 0;
      const cx = Math.floor(particle.position.x / this.h);
      const cy = Math.floor(particle.position.y / this.h);
      for (let x = cx - 1; x <= cx + 1; x++) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          const bucket = this.grid.get(`${x},${y}`);
          if (!bucket) continue;
          for (const other of bucket) {
            if (other === particle) continue;
            const distSq = particle.position.distanceSq(other.position);
            if (distSq < hSq) particle.neighbors.push(other);
          }
        }
      }
      particle.neighbors.sort((a, b) => a.id - b.id);
    }
  }
  computeDensityPressure() {
    const selfContribution = poly6Kernel2D(0, this.h);
    for (const particle of this.particles) {
      let density = particle.mass * selfContribution;
      for (const neighbor of particle.neighbors) {
        const distSq = particle.position.distanceSq(neighbor.position);
        density += neighbor.mass * poly6Kernel2D(distSq, this.h);
      }
      particle.density = Math.max(density, EPS);
      particle.pressure = this.gasConstant * (particle.density - this.restDensity);
    }
  }
  calibrateMass(spacing) {
    const probe = new FluidParticle(new V2(), { mass: 1 });
    const saved = this.particles;
    this.particles = [probe];
    const offsets = [];
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) offsets.push(new V2(x * spacing, y * spacing));
    }
    let densityPerMass = 0;
    for (const offset of offsets) {
      densityPerMass += poly6Kernel2D(offset.lengthSq(), this.h);
    }
    this.particles = saved;
    if (densityPerMass > EPS) {
      this.particleMass = this.restDensity / densityPerMass;
      for (const particle of this.particles) particle.mass = this.particleMass;
    }
    return this.particleMass;
  }
  computeForces() {
    for (const particle of this.particles) {
      particle.force.set(0, 0);
      particle.force.addScaledEq(this.gravity, particle.mass);
    }
    for (const particle of this.particles) {
      const pressureForce = new V2();
      const viscosityForce = new V2();
      for (const neighbor of particle.neighbors) {
        const delta = particle.position.sub(neighbor.position);
        const distance = Math.max(delta.length(), EPS);
        const gradient = spikyGradient2D(distance, delta, this.h);
        const pressureTerm = neighbor.mass
          * (particle.pressure + neighbor.pressure)
          / (2 * neighbor.density);
        pressureForce.subEq(gradient.scale(pressureTerm));
        const laplacian = viscosityLaplacian2D(distance, this.h);
        const velocityDelta = neighbor.velocity.sub(particle.velocity);
        viscosityForce.addScaledEq(
          velocityDelta,
          this.viscosity * neighbor.mass / neighbor.density * laplacian,
        );
      }
      particle.force.addEq(pressureForce);
      particle.force.addEq(viscosityForce);
      if (this.surfaceTension > 0) {
        const cohesion = new V2();
        for (const neighbor of particle.neighbors) {
          const delta = neighbor.position.sub(particle.position);
          const distance = delta.length();
          if (distance > EPS && distance < this.h) {
            cohesion.addScaledEq(delta.normalized(), (this.h - distance) / this.h);
          }
        }
        particle.force.addScaledEq(cohesion, this.surfaceTension);
      }
    }
  }
  integrate(dt) {
    for (const particle of this.particles) {
      const acceleration = particle.force.scale(1 / Math.max(particle.mass, EPS));
      particle.velocity.addScaledEq(acceleration, dt);
      if (particle.velocity.length() > this.maxVelocity) {
        particle.velocity = particle.velocity.clampLength(this.maxVelocity);
      }
      particle.position.addScaledEq(particle.velocity, dt);
      this.applyBounds(particle);
    }
  }
  applyBounds(particle) {
    if (!this.bounds) return;
    const r = particle.radius;
    if (particle.position.x < this.bounds.min.x + r) {
      particle.position.x = this.bounds.min.x + r;
      if (particle.velocity.x < 0) particle.velocity.x *= -this.boundaryRestitution;
      particle.velocity.y *= 1 - this.boundaryFriction;
    }
    if (particle.position.x > this.bounds.max.x - r) {
      particle.position.x = this.bounds.max.x - r;
      if (particle.velocity.x > 0) particle.velocity.x *= -this.boundaryRestitution;
      particle.velocity.y *= 1 - this.boundaryFriction;
    }
    if (particle.position.y < this.bounds.min.y + r) {
      particle.position.y = this.bounds.min.y + r;
      if (particle.velocity.y < 0) particle.velocity.y *= -this.boundaryRestitution;
      particle.velocity.x *= 1 - this.boundaryFriction;
    }
    if (particle.position.y > this.bounds.max.y - r) {
      particle.position.y = this.bounds.max.y - r;
      if (particle.velocity.y > 0) particle.velocity.y *= -this.boundaryRestitution;
      particle.velocity.x *= 1 - this.boundaryFriction;
    }
  }
  collideCircle(center, radius) {
    for (const particle of this.particles) {
      const delta = particle.position.sub(center);
      const dist = delta.length();
      const minDist = radius + particle.radius;
      if (dist < minDist) {
        const normal = dist < EPS ? new V2(0, 1) : delta.scale(1 / dist);
        particle.position.copy(center.addScaled(normal, minDist));
        const vn = particle.velocity.dot(normal);
        if (vn < 0) {
          particle.velocity.subEq(normal.scale((1 + this.boundaryRestitution) * vn));
        }
      }
    }
  }
  collideBody(body) {
    if (body.shape.type === 'circle') {
      const center = body.worldPoint(body.shape.offset ?? new V2());
      this.collideCircle(center, body.shape.radius);
      return;
    }
    for (const particle of this.particles) {
      if (!body.containsPoint(particle.position)) continue;
      const box = body.aabb();
      const distances = [
        { value: particle.position.x - box.min.x, axis: 'x', target: box.min.x - particle.radius, normal: new V2(-1, 0) },
        { value: box.max.x - particle.position.x, axis: 'x', target: box.max.x + particle.radius, normal: new V2(1, 0) },
        { value: particle.position.y - box.min.y, axis: 'y', target: box.min.y - particle.radius, normal: new V2(0, -1) },
        { value: box.max.y - particle.position.y, axis: 'y', target: box.max.y + particle.radius, normal: new V2(0, 1) },
      ];
      distances.sort((a, b) => a.value - b.value);
      particle.position[distances[0].axis] = distances[0].target;
      const vn = particle.velocity.dot(distances[0].normal);
      if (vn < 0) particle.velocity.subEq(distances[0].normal.scale(vn));
    }
  }
  step(dt, substeps = 1) {
    const subDt = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      this.findNeighbors();
      this.computeDensityPressure();
      this.computeForces();
      this.integrate(subDt);
    }
    this.time += dt;
  }
  averageDensity() {
    if (!this.particles.length) return 0;
    return this.particles.reduce((sum, p) => sum + p.density, 0) / this.particles.length;
  }
  averagePressure() {
    if (!this.particles.length) return 0;
    return this.particles.reduce((sum, p) => sum + p.pressure, 0) / this.particles.length;
  }
  kineticEnergy() {
    return this.particles.reduce((sum, p) => sum + p.kineticEnergy(), 0);
  }
  totalMomentum() {
    const out = new V2();
    for (const particle of this.particles) out.addEq(particle.momentum());
    return out;
  }
  centerOfMass() {
    let mass = 0;
    const out = new V2();
    for (const particle of this.particles) {
      mass += particle.mass;
      out.addScaledEq(particle.position, particle.mass);
    }
    return mass > EPS ? out.scale(1 / mass) : out;
  }
  sampleDensity(point) {
    let density = 0;
    for (const particle of this.particles) {
      const distSq = point.distanceSq(particle.position);
      density += particle.mass * poly6Kernel2D(distSq, this.h);
    }
    return density;
  }
  sampleVelocity(point) {
    const out = new V2();
    let weightSum = 0;
    for (const particle of this.particles) {
      const weight = poly6Kernel2D(point.distanceSq(particle.position), this.h);
      if (weight <= 0) continue;
      out.addScaledEq(particle.velocity, weight);
      weightSum += weight;
    }
    return weightSum > EPS ? out.scale(1 / weightSum) : out;
  }
  buoyancyForceOnBody(body, gravityMagnitude = 9.81) {
    const box = body.aabb();
    const samples = 9;
    let submerged = 0;
    const center = new V2();
    for (let i = 0; i < samples; i++) {
      for (let j = 0; j < samples; j++) {
        const point = new V2(
          box.min.x + box.size().x * i / (samples - 1),
          box.min.y + box.size().y * j / (samples - 1),
        );
        if (!body.containsPoint(point)) continue;
        const density = this.sampleDensity(point);
        if (density > this.restDensity * 0.3) {
          submerged++;
          center.addEq(point);
        }
      }
    }
    if (submerged === 0) return { force: new V2(), point: body.position.clone(), fraction: 0 };
    center.scaleEq(1 / submerged);
    const area = body.shape.area ? body.shape.area() : box.area();
    const fraction = clamp(submerged / (samples * samples), 0, 1);
    const force = new V2(0, this.restDensity * area * fraction * gravityMagnitude / 1000);
    return { force, point: center, fraction };
  }
  removeOutside(bounds) {
    const before = this.particles.length;
    this.particles = this.particles.filter((p) => bounds.containsPoint(p.position));
    return before - this.particles.length;
  }
  clear() {
    this.particles.length = 0;
    this.grid.clear();
    this.time = 0;
  }
}

export class GridFluid2D {
  constructor(columns, rows, cellSize, options = {}) {
    this.columns = columns;
    this.rows = rows;
    this.cellSize = cellSize;
    this.origin = options.origin ? options.origin.clone() : new V2();
    this.density = new Float64Array(columns * rows);
    this.velocityX = new Float64Array(columns * rows);
    this.velocityY = new Float64Array(columns * rows);
    this.diffusion = options.diffusion ?? 0.1;
    this.viscosity = options.viscosity ?? 0.1;
  }
  index(x, y) { return y * this.columns + x; }
  inside(x, y) { return x >= 0 && x < this.columns && y >= 0 && y < this.rows; }
  addDensity(x, y, amount) {
    if (this.inside(x, y)) this.density[this.index(x, y)] += amount;
  }
  addVelocity(x, y, velocity) {
    if (!this.inside(x, y)) return;
    const i = this.index(x, y);
    this.velocityX[i] += velocity.x;
    this.velocityY[i] += velocity.y;
  }
  diffuse(field, rate, dt, iterations = 10) {
    const next = new Float64Array(field);
    const a = dt * rate * this.columns * this.rows;
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let y = 1; y < this.rows - 1; y++) {
        for (let x = 1; x < this.columns - 1; x++) {
          const i = this.index(x, y);
          next[i] = (field[i] + a * (
            next[this.index(x - 1, y)] + next[this.index(x + 1, y)]
            + next[this.index(x, y - 1)] + next[this.index(x, y + 1)]
          )) / (1 + 4 * a);
        }
      }
    }
    return next;
  }
  advect(field, velocityX, velocityY, dt) {
    const next = new Float64Array(field.length);
    const scaleX = dt * this.columns;
    const scaleY = dt * this.rows;
    for (let y = 1; y < this.rows - 1; y++) {
      for (let x = 1; x < this.columns - 1; x++) {
        const i = this.index(x, y);
        let sourceX = x - scaleX * velocityX[i];
        let sourceY = y - scaleY * velocityY[i];
        sourceX = clamp(sourceX, 0.5, this.columns - 1.5);
        sourceY = clamp(sourceY, 0.5, this.rows - 1.5);
        const x0 = Math.floor(sourceX);
        const y0 = Math.floor(sourceY);
        const fx = sourceX - x0;
        const fy = sourceY - y0;
        next[i] = (1 - fx) * ((1 - fy) * field[this.index(x0, y0)]
          + fy * field[this.index(x0, y0 + 1)])
          + fx * ((1 - fy) * field[this.index(x0 + 1, y0)]
            + fy * field[this.index(x0 + 1, y0 + 1)]);
      }
    }
    return next;
  }
  project(iterations = 20) {
    const divergence = new Float64Array(this.columns * this.rows);
    const pressure = new Float64Array(this.columns * this.rows);
    for (let y = 1; y < this.rows - 1; y++) {
      for (let x = 1; x < this.columns - 1; x++) {
        const i = this.index(x, y);
        divergence[i] = -0.5 * (
          this.velocityX[this.index(x + 1, y)] - this.velocityX[this.index(x - 1, y)]
          + this.velocityY[this.index(x, y + 1)] - this.velocityY[this.index(x, y - 1)]
        ) / this.columns;
      }
    }
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let y = 1; y < this.rows - 1; y++) {
        for (let x = 1; x < this.columns - 1; x++) {
          const i = this.index(x, y);
          pressure[i] = (divergence[i]
            + pressure[this.index(x - 1, y)] + pressure[this.index(x + 1, y)]
            + pressure[this.index(x, y - 1)] + pressure[this.index(x, y + 1)]) / 4;
        }
      }
    }
    for (let y = 1; y < this.rows - 1; y++) {
      for (let x = 1; x < this.columns - 1; x++) {
        const i = this.index(x, y);
        this.velocityX[i] -= 0.5 * this.columns
          * (pressure[this.index(x + 1, y)] - pressure[this.index(x - 1, y)]);
        this.velocityY[i] -= 0.5 * this.rows
          * (pressure[this.index(x, y + 1)] - pressure[this.index(x, y - 1)]);
      }
    }
  }
  step(dt) {
    this.velocityX = this.diffuse(this.velocityX, this.viscosity, dt, 5);
    this.velocityY = this.diffuse(this.velocityY, this.viscosity, dt, 5);
    this.project(10);
    const oldX = this.velocityX;
    const oldY = this.velocityY;
    this.velocityX = this.advect(oldX, oldX, oldY, dt);
    this.velocityY = this.advect(oldY, oldX, oldY, dt);
    this.project(10);
    this.density = this.diffuse(this.density, this.diffusion, dt, 5);
    this.density = this.advect(this.density, this.velocityX, this.velocityY, dt);
  }
  totalDensity() {
    let sum = 0;
    for (const value of this.density) sum += value;
    return sum;
  }
  sampleDensityAt(worldPoint) {
    const x = Math.floor((worldPoint.x - this.origin.x) / this.cellSize);
    const y = Math.floor((worldPoint.y - this.origin.y) / this.cellSize);
    if (!this.inside(x, y)) return 0;
    return this.density[this.index(x, y)];
  }
}
