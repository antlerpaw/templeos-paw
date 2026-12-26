import { clamp } from "./grid.mjs";
export class TracerParticles {
  constructor(options = {}) {
    this.particles = [];
    this.maxAge = options.maxAge ?? Number.POSITIVE_INFINITY;
    this.respawn = options.respawn ?? false;
    this.spawnRegion = options.spawnRegion ?? null;
    this.random = options.random ?? Math.random;
    this.time = 0;
  }
  get count() {
    return this.particles.length;
  }
  add(x, y, options = {}) {
    const particle = {
      x,
      y,
      age: 0,
      lifetime: options.lifetime ?? this.maxAge,
      value: options.value ?? 1,
      alive: true,
      trail: options.recordTrail ? [[x, y]] : null,
    };
    this.particles.push(particle);
    return particle;
  }
  seedGrid(grid, nx, ny, margin = 0.05) {
    let added = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = grid.lx * (margin + (1 - 2 * margin) * (nx === 1 ? 0.5 : i / (nx - 1)));
        const y = grid.ly * (margin + (1 - 2 * margin) * (ny === 1 ? 0.5 : j / (ny - 1)));
        const ci = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
        const cj = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
        if (grid.isFluid(ci, cj)) {
          this.add(x, y);
          added++;
        }
      }
    }
    return added;
  }
  seedLine(x0, y0, x1, y1, count) {
    for (let k = 0; k < count; k++) {
      const t = count === 1 ? 0 : k / (count - 1);
      this.add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
    return count;
  }
  seedRandom(grid, count) {
    let added = 0;
    let attempts = 0;
    while (added < count && attempts < count * 50) {
      attempts++;
      const x = this.random() * grid.lx;
      const y = this.random() * grid.ly;
      const ci = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
      const cj = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
      if (grid.isFluid(ci, cj)) {
        this.add(x, y);
        added++;
      }
    }
    return added;
  }
  velocityAt(grid, bc, x, y) {
    return grid.sampleVelocity(x, y, bc ? bc.periodicX : false, bc ? bc.periodicY : false);
  }
  step(grid, bc, dt, method = "rk2") {
    this.time += dt;
    for (const particle of this.particles) {
      if (!particle.alive) {
        continue;
      }
      let vx;
      let vy;
      if (method === "euler") {
        const velocity = this.velocityAt(grid, bc, particle.x, particle.y);
        vx = velocity[0];
        vy = velocity[1];
      } else if (method === "rk4") {
        const k1 = this.velocityAt(grid, bc, particle.x, particle.y);
        const k2 = this.velocityAt(grid, bc, particle.x + 0.5 * dt * k1[0], particle.y + 0.5 * dt * k1[1]);
        const k3 = this.velocityAt(grid, bc, particle.x + 0.5 * dt * k2[0], particle.y + 0.5 * dt * k2[1]);
        const k4 = this.velocityAt(grid, bc, particle.x + dt * k3[0], particle.y + dt * k3[1]);
        vx = (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) / 6;
        vy = (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) / 6;
      } else {
        const k1 = this.velocityAt(grid, bc, particle.x, particle.y);
        const k2 = this.velocityAt(grid, bc, particle.x + 0.5 * dt * k1[0], particle.y + 0.5 * dt * k1[1]);
        vx = k2[0];
        vy = k2[1];
      }
      particle.x += dt * vx;
      particle.y += dt * vy;
      particle.age += dt;
      if (particle.trail) {
        particle.trail.push([particle.x, particle.y]);
      }
      this.handleDomainExit(grid, bc, particle);
      const ci = clamp(Math.floor(particle.x / grid.dx), 0, grid.nx - 1);
      const cj = clamp(Math.floor(particle.y / grid.dy), 0, grid.ny - 1);
      if (particle.alive && grid.isSolid(ci, cj)) {
        particle.alive = false;
      }
      if (particle.age > particle.lifetime) {
        particle.alive = false;
      }
      if (!particle.alive && this.respawn && this.spawnRegion) {
        this.respawnParticle(particle);
      }
    }
  }
  handleDomainExit(grid, bc, particle) {
    if (bc && bc.periodicX) {
      particle.x = ((particle.x % grid.lx) + grid.lx) % grid.lx;
    } else if (particle.x < 0 || particle.x > grid.lx) {
      particle.alive = false;
    }
    if (bc && bc.periodicY) {
      particle.y = ((particle.y % grid.ly) + grid.ly) % grid.ly;
    } else if (particle.y < 0 || particle.y > grid.ly) {
      particle.alive = false;
    }
  }
  respawnParticle(particle) {
    const region = this.spawnRegion;
    particle.x = region.x0 + this.random() * (region.x1 - region.x0);
    particle.y = region.y0 + this.random() * (region.y1 - region.y0);
    particle.age = 0;
    particle.alive = true;
    if (particle.trail) {
      particle.trail = [[particle.x, particle.y]];
    }
  }
  aliveParticles() {
    return this.particles.filter((particle) => particle.alive);
  }
  removeDead() {
    const before = this.particles.length;
    this.particles = this.particles.filter((particle) => particle.alive);
    return before - this.particles.length;
  }
  clear() {
    this.particles = [];
    this.time = 0;
  }
  depositToDye(grid, amountPerParticle = 0.1) {
    let deposited = 0;
    for (const particle of this.particles) {
      if (!particle.alive) {
        continue;
      }
      const i = clamp(Math.floor(particle.x / grid.dx), 0, grid.nx - 1);
      const j = clamp(Math.floor(particle.y / grid.dy), 0, grid.ny - 1);
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 0) {
        grid.dye[idx] += amountPerParticle * particle.value;
        deposited++;
      }
    }
    return deposited;
  }
  statistics() {
    const alive = this.aliveParticles();
    if (alive.length === 0) {
      return { count: this.count, alive: 0, meanX: 0, meanY: 0, meanAge: 0 };
    }
    let sumX = 0;
    let sumY = 0;
    let sumAge = 0;
    for (const particle of alive) {
      sumX += particle.x;
      sumY += particle.y;
      sumAge += particle.age;
    }
    return {
      count: this.count,
      alive: alive.length,
      meanX: sumX / alive.length,
      meanY: sumY / alive.length,
      meanAge: sumAge / alive.length,
    };
  }
  exportCsv() {
    const lines = ["x,y,age,alive,value"];
    for (const particle of this.particles) {
      lines.push([
        particle.x.toPrecision(10),
        particle.y.toPrecision(10),
        particle.age.toPrecision(10),
        particle.alive ? "1" : "0",
        String(particle.value),
      ].join(","));
    }
    return lines.join("\n") + "\n";
  }
  asciiMap(grid, columns = 64, rows = 24) {
    const canvas = [];
    for (let r = 0; r < rows; r++) {
      canvas.push(new Array(columns).fill(" "));
    }
    for (let r = 0; r < rows; r++) {
      const y = (r + 0.5) / rows * grid.ly;
      const j = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
      for (let c = 0; c < columns; c++) {
        const x = (c + 0.5) / columns * grid.lx;
        const i = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
        if (grid.isSolid(i, j)) {
          canvas[rows - 1 - r][c] = "#";
        }
      }
    }
    for (const particle of this.particles) {
      if (!particle.alive) {
        continue;
      }
      const c = clamp(Math.floor(particle.x / grid.lx * columns), 0, columns - 1);
      const r = clamp(Math.floor(particle.y / grid.ly * rows), 0, rows - 1);
      canvas[rows - 1 - r][c] = "*";
    }
    return canvas.map((row) => row.join("")).join("\n");
  }
}
export function streamline(grid, bc, startX, startY, options = {}) {
  const stepSize = options.stepSize ?? Math.min(grid.dx, grid.dy) * 0.5;
  const maxSteps = options.maxSteps ?? 2000;
  const direction = options.direction ?? 1;
  const points = [[startX, startY]];
  let x = startX;
  let y = startY;
  for (let k = 0; k < maxSteps; k++) {
    const velocity = grid.sampleVelocity(x, y, bc ? bc.periodicX : false, bc ? bc.periodicY : false);
    const speed = Math.sqrt(velocity[0] ** 2 + velocity[1] ** 2);
    if (speed < 1e-10) {
      break;
    }
    const midX = x + direction * stepSize * 0.5 * velocity[0] / speed;
    const midY = y + direction * stepSize * 0.5 * velocity[1] / speed;
    const midVelocity = grid.sampleVelocity(midX, midY, bc ? bc.periodicX : false, bc ? bc.periodicY : false);
    const midSpeed = Math.sqrt(midVelocity[0] ** 2 + midVelocity[1] ** 2);
    if (midSpeed < 1e-10) {
      break;
    }
    x += direction * stepSize * midVelocity[0] / midSpeed;
    y += direction * stepSize * midVelocity[1] / midSpeed;
    if (x < 0 || x > grid.lx || y < 0 || y > grid.ly) {
      break;
    }
    const i = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
    const j = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
    if (grid.isSolid(i, j)) {
      break;
    }
    points.push([x, y]);
  }
  return points;
}
export function streaklineSnapshots(grid, bc, emitter, dt, steps, options = {}) {
  const particles = new TracerParticles({ maxAge: options.maxAge ?? Number.POSITIVE_INFINITY });
  const snapshots = [];
  for (let step = 0; step < steps; step++) {
    particles.add(emitter[0], emitter[1]);
    particles.step(grid, bc, dt, options.method ?? "rk2");
    snapshots.push(particles.aliveParticles().map((particle) => [particle.x, particle.y]));
  }
  return snapshots;
}
export function finiteTimeLyapunovExponent(grid, bc, x, y, dt, steps, separation = 1e-4) {
  const particles = new TracerParticles();
  particles.add(x, y);
  particles.add(x + separation, y);
  particles.add(x, y + separation);
  for (let k = 0; k < steps; k++) {
    particles.step(grid, bc, dt, "rk2");
  }
  const base = particles.particles[0];
  const dxParticle = particles.particles[1];
  const dyParticle = particles.particles[2];
  const stretchX = Math.sqrt((dxParticle.x - base.x) ** 2 + (dxParticle.y - base.y) ** 2) / separation;
  const stretchY = Math.sqrt((dyParticle.x - base.x) ** 2 + (dyParticle.y - base.y) ** 2) / separation;
  const totalTime = Math.abs(dt * steps);
  if (totalTime === 0) {
    return 0;
  }
  return Math.log(Math.max(stretchX, stretchY)) / totalTime;
}
