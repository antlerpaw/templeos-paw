import { clamp, requirePositive } from "./grid.mjs";
export const D2Q9_VELOCITIES = Object.freeze([
  Object.freeze([0, 0]),
  Object.freeze([1, 0]),
  Object.freeze([0, 1]),
  Object.freeze([-1, 0]),
  Object.freeze([0, -1]),
  Object.freeze([1, 1]),
  Object.freeze([-1, 1]),
  Object.freeze([-1, -1]),
  Object.freeze([1, -1]),
]);
export const D2Q9_WEIGHTS = Object.freeze([
  4 / 9,
  1 / 9,
  1 / 9,
  1 / 9,
  1 / 9,
  1 / 36,
  1 / 36,
  1 / 36,
  1 / 36,
]);
export const D2Q9_OPPOSITE = Object.freeze([0, 3, 4, 1, 2, 7, 8, 5, 6]);
export function equilibriumDistribution(density, ux, uy, out = new Float64Array(9)) {
  const speedSquared = ux * ux + uy * uy;
  for (let q = 0; q < 9; q++) {
    const cx = D2Q9_VELOCITIES[q][0];
    const cy = D2Q9_VELOCITIES[q][1];
    const dot = cx * ux + cy * uy;
    const term = 1 + 3 * dot + 4.5 * dot * dot - 1.5 * speedSquared;
    out[q] = D2Q9_WEIGHTS[q] * density * term;
  }
  return out;
}
export function viscosityFromTau(tau) {
  return (tau - 0.5) / 3;
}
export function tauFromViscosity(viscosity) {
  return 3 * viscosity + 0.5;
}
export function tauFromReynolds(speed, lengthInCells, reynolds) {
  requirePositive("reynolds", reynolds);
  const viscosity = speed * lengthInCells / reynolds;
  return tauFromViscosity(viscosity);
}
export class LatticeBoltzmannSolver {
  constructor(options = {}) {
    this.nx = options.nx ?? 64;
    this.ny = options.ny ?? 32;
    if (!Number.isInteger(this.nx) || this.nx < 4) {
      throw new RangeError("nx must be an integer >= 4");
    }
    if (!Number.isInteger(this.ny) || this.ny < 4) {
      throw new RangeError("ny must be an integer >= 4");
    }
    this.tau = options.tau ?? (options.viscosity !== undefined ? tauFromViscosity(options.viscosity) : 0.8);
    if (this.tau <= 0.5) {
      throw new RangeError("tau must be greater than 0.5 for positive viscosity");
    }
    this.omega = 1 / this.tau;
    this.viscosity = viscosityFromTau(this.tau);
    this.periodicX = options.periodicX ?? false;
    this.periodicY = options.periodicY ?? false;
    this.inletVelocity = options.inletVelocity ?? null;
    this.outletDensity = options.outletDensity ?? null;
    this.lidVelocity = options.lidVelocity ?? 0;
    this.bodyForceX = options.bodyForceX ?? 0;
    this.bodyForceY = options.bodyForceY ?? 0;
    this.cellCount = this.nx * this.ny;
    this.f = new Float64Array(this.cellCount * 9);
    this.fNext = new Float64Array(this.cellCount * 9);
    this.densityField = new Float64Array(this.cellCount);
    this.uxField = new Float64Array(this.cellCount);
    this.uyField = new Float64Array(this.cellCount);
    this.solid = new Uint8Array(this.cellCount);
    this.time = 0;
    this.stepCount = 0;
    this.lastForce = { x: 0, y: 0 };
    this.forceHistory = [];
    this.initializeUniform(options.initialDensity ?? 1, options.initialUx ?? 0, options.initialUy ?? 0);
  }
  index(i, j) {
    return i + j * this.nx;
  }
  distributionIndex(i, j, q) {
    return (i + j * this.nx) * 9 + q;
  }
  initializeUniform(density, ux, uy) {
    const equilibrium = equilibriumDistribution(density, ux, uy);
    for (let cell = 0; cell < this.cellCount; cell++) {
      for (let q = 0; q < 9; q++) {
        this.f[cell * 9 + q] = equilibrium[q];
        this.fNext[cell * 9 + q] = equilibrium[q];
      }
      this.densityField[cell] = density;
      this.uxField[cell] = ux;
      this.uyField[cell] = uy;
    }
    this.time = 0;
    this.stepCount = 0;
  }
  initializeFromFunction(fn) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const state = fn(i, j, this);
        const density = state.density ?? state[0] ?? 1;
        const ux = state.ux ?? state[1] ?? 0;
        const uy = state.uy ?? state[2] ?? 0;
        const equilibrium = equilibriumDistribution(density, ux, uy);
        const cell = this.index(i, j);
        for (let q = 0; q < 9; q++) {
          this.f[cell * 9 + q] = equilibrium[q];
        }
      }
    }
    this.computeMacroscopic();
  }
  addCircleObstacle(cx, cy, radius) {
    let added = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const dx = i - cx;
        const dy = j - cy;
        if (dx * dx + dy * dy < radius * radius) {
          const cell = this.index(i, j);
          if (this.solid[cell] === 0) {
            added++;
          }
          this.solid[cell] = 1;
        }
      }
    }
    return added;
  }
  addRectangleObstacle(x0, y0, width, height) {
    let added = 0;
    for (let j = y0; j < Math.min(y0 + height, this.ny); j++) {
      for (let i = x0; i < Math.min(x0 + width, this.nx); i++) {
        if (i >= 0 && j >= 0) {
          const cell = this.index(i, j);
          if (this.solid[cell] === 0) {
            added++;
          }
          this.solid[cell] = 1;
        }
      }
    }
    return added;
  }
  addObstacleFromSdf(obstacle, lx = this.nx, ly = this.ny) {
    let added = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = (i + 0.5) / this.nx * lx;
        const y = (j + 0.5) / this.ny * ly;
        if (obstacle.sdf(x, y) < 0) {
          const cell = this.index(i, j);
          if (this.solid[cell] === 0) {
            added++;
          }
          this.solid[cell] = 1;
        }
      }
    }
    return added;
  }
  clearObstacles() {
    this.solid.fill(0);
  }
  solidCount() {
    let count = 0;
    for (let k = 0; k < this.cellCount; k++) {
      count += this.solid[k];
    }
    return count;
  }
  computeMacroscopic() {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        if (this.solid[cell] === 1) {
          this.densityField[cell] = 1;
          this.uxField[cell] = 0;
          this.uyField[cell] = 0;
          continue;
        }
        let density = 0;
        let momentumX = 0;
        let momentumY = 0;
        for (let q = 0; q < 9; q++) {
          const value = this.f[cell * 9 + q];
          density += value;
          momentumX += D2Q9_VELOCITIES[q][0] * value;
          momentumY += D2Q9_VELOCITIES[q][1] * value;
        }
        this.densityField[cell] = density;
        if (density > 0) {
          this.uxField[cell] = (momentumX + 0.5 * this.bodyForceX) / density;
          this.uyField[cell] = (momentumY + 0.5 * this.bodyForceY) / density;
        } else {
          this.uxField[cell] = 0;
          this.uyField[cell] = 0;
        }
      }
    }
  }
  totalMass() {
    let mass = 0;
    for (let cell = 0; cell < this.cellCount; cell++) {
      if (this.solid[cell] === 1) {
        continue;
      }
      for (let q = 0; q < 9; q++) {
        mass += this.f[cell * 9 + q];
      }
    }
    return mass;
  }
  totalMomentum() {
    let px = 0;
    let py = 0;
    for (let cell = 0; cell < this.cellCount; cell++) {
      if (this.solid[cell] === 1) {
        continue;
      }
      for (let q = 0; q < 9; q++) {
        const value = this.f[cell * 9 + q];
        px += D2Q9_VELOCITIES[q][0] * value;
        py += D2Q9_VELOCITIES[q][1] * value;
      }
    }
    return { x: px, y: py };
  }
  maxSpeed() {
    this.computeMacroscopic();
    let maximum = 0;
    for (let cell = 0; cell < this.cellCount; cell++) {
      if (this.solid[cell] === 0) {
        const speed = Math.sqrt(this.uxField[cell] ** 2 + this.uyField[cell] ** 2);
        maximum = Math.max(maximum, speed);
      }
    }
    return maximum;
  }
  kineticEnergy() {
    this.computeMacroscopic();
    let sum = 0;
    let count = 0;
    for (let cell = 0; cell < this.cellCount; cell++) {
      if (this.solid[cell] === 0) {
        sum += 0.5 * this.densityField[cell] * (this.uxField[cell] ** 2 + this.uyField[cell] ** 2);
        count++;
      }
    }
    return count === 0 ? 0 : sum / count;
  }
  collide() {
    const equilibrium = new Float64Array(9);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        if (this.solid[cell] === 1) {
          continue;
        }
        const density = this.densityField[cell];
        const ux = this.uxField[cell];
        const uy = this.uyField[cell];
        equilibriumDistribution(density, ux, uy, equilibrium);
        for (let q = 0; q < 9; q++) {
          const idx = cell * 9 + q;
          let forcing = 0;
          if (this.bodyForceX !== 0 || this.bodyForceY !== 0) {
            const cx = D2Q9_VELOCITIES[q][0];
            const cy = D2Q9_VELOCITIES[q][1];
            const dotForce = (cx - ux) * this.bodyForceX + (cy - uy) * this.bodyForceY;
            const dotVelocityForce = (cx * ux + cy * uy) * (cx * this.bodyForceX + cy * this.bodyForceY);
            forcing = (1 - 0.5 * this.omega) * D2Q9_WEIGHTS[q] * (3 * dotForce + 9 * dotVelocityForce);
          }
          this.f[idx] += -this.omega * (this.f[idx] - equilibrium[q]) + forcing;
        }
      }
    }
  }
  isSolidCell(i, j) {
    if (i >= 0 && i < this.nx && j >= 0 && j < this.ny) {
      return this.solid[this.index(i, j)] === 1;
    }
    if (this.periodicX && j >= 0 && j < this.ny) {
      const wrappedI = ((i % this.nx) + this.nx) % this.nx;
      return this.solid[this.index(wrappedI, j)] === 1;
    }
    if (this.periodicY && i >= 0 && i < this.nx) {
      const wrappedJ = ((j % this.ny) + this.ny) % this.ny;
      return this.solid[this.index(i, wrappedJ)] === 1;
    }
    return true;
  }
  stream() {
    this.fNext.fill(0);
    let forceX = 0;
    let forceY = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        if (this.solid[cell] === 1) {
          continue;
        }
        for (let q = 0; q < 9; q++) {
          const value = this.f[cell * 9 + q];
          const cx = D2Q9_VELOCITIES[q][0];
          const cy = D2Q9_VELOCITIES[q][1];
          let ni = i + cx;
          let nj = j + cy;
          let bounced = false;
          if (this.periodicX) {
            ni = ((ni % this.nx) + this.nx) % this.nx;
          } else if (ni < 0 || ni >= this.nx) {
            bounced = true;
          }
          if (this.periodicY) {
            nj = ((nj % this.ny) + this.ny) % this.ny;
          } else if (nj < 0 || nj >= this.ny) {
            bounced = true;
          }
          if (!bounced && this.solid[this.index(ni, nj)] === 1) {
            bounced = true;
          }
          if (bounced) {
            const opposite = D2Q9_OPPOSITE[q];
            let incoming = value;
            if (nj >= this.ny && this.lidVelocity !== 0 && !this.periodicY) {
              incoming = value - 6 * D2Q9_WEIGHTS[q] * this.densityField[cell] * cx * this.lidVelocity;
            }
            this.fNext[cell * 9 + opposite] += incoming;
            const insideDomain = i + cx >= 0 && i + cx < this.nx && j + cy >= 0 && j + cy < this.ny;
            if (insideDomain && this.solid[this.index(i + cx, j + cy)] === 1) {
              forceX += 2 * cx * value;
              forceY += 2 * cy * value;
            }
          } else {
            const target = this.index(ni, nj);
            this.fNext[target * 9 + q] += value;
          }
        }
      }
    }
    const old = this.f;
    this.f = this.fNext;
    this.fNext = old;
    this.lastForce = { x: forceX, y: forceY };
    return this.lastForce;
  }
  applyZouHeInlet() {
    if (this.inletVelocity === null || this.periodicX) {
      return;
    }
    const ux = this.inletVelocity;
    for (let j = 0; j < this.ny; j++) {
      const cell = this.index(0, j);
      if (this.solid[cell] === 1) {
        continue;
      }
      const f0 = this.f[cell * 9 + 0];
      const f2 = this.f[cell * 9 + 2];
      const f4 = this.f[cell * 9 + 4];
      const f3 = this.f[cell * 9 + 3];
      const f6 = this.f[cell * 9 + 6];
      const f7 = this.f[cell * 9 + 7];
      const density = (f0 + f2 + f4 + 2 * (f3 + f6 + f7)) / Math.max(1e-12, 1 - ux);
      this.f[cell * 9 + 1] = f3 + (2 / 3) * density * ux;
      this.f[cell * 9 + 5] = f7 - 0.5 * (f2 - f4) + (1 / 6) * density * ux;
      this.f[cell * 9 + 8] = f6 + 0.5 * (f2 - f4) + (1 / 6) * density * ux;
      this.densityField[cell] = density;
      this.uxField[cell] = ux;
      this.uyField[cell] = 0;
    }
  }
  applyZouHeOutlet() {
    if (this.outletDensity === null || this.periodicX) {
      return;
    }
    const density = this.outletDensity;
    const i = this.nx - 1;
    for (let j = 0; j < this.ny; j++) {
      const cell = this.index(i, j);
      if (this.solid[cell] === 1) {
        continue;
      }
      const f0 = this.f[cell * 9 + 0];
      const f2 = this.f[cell * 9 + 2];
      const f4 = this.f[cell * 9 + 4];
      const f1 = this.f[cell * 9 + 1];
      const f5 = this.f[cell * 9 + 5];
      const f8 = this.f[cell * 9 + 8];
      const ux = -1 + (f0 + f2 + f4 + 2 * (f1 + f5 + f8)) / density;
      this.f[cell * 9 + 3] = f1 - (2 / 3) * density * ux;
      this.f[cell * 9 + 6] = f8 - 0.5 * (f2 - f4) - (1 / 6) * density * ux;
      this.f[cell * 9 + 7] = f5 + 0.5 * (f2 - f4) - (1 / 6) * density * ux;
      this.densityField[cell] = density;
      this.uxField[cell] = ux;
    }
  }
  step() {
    this.computeMacroscopic();
    this.collide();
    this.stream();
    this.applyZouHeInlet();
    this.applyZouHeOutlet();
    this.computeMacroscopic();
    this.time += 1;
    this.stepCount++;
    this.forceHistory.push({ time: this.time, drag: this.lastForce.x, lift: this.lastForce.y });
    if (this.forceHistory.length > 20000) {
      this.forceHistory.splice(0, this.forceHistory.length - 20000);
    }
    return this.lastForce;
  }
  run(steps) {
    for (let k = 0; k < steps; k++) {
      this.step();
    }
    return this.diagnostics();
  }
  velocityAt(i, j) {
    const cell = this.index(clamp(i, 0, this.nx - 1), clamp(j, 0, this.ny - 1));
    return [this.uxField[cell], this.uyField[cell]];
  }
  vorticityField() {
    this.computeMacroscopic();
    const out = new Float64Array(this.cellCount);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        if (this.solid[cell] === 1) {
          continue;
        }
        const left = this.uyField[this.index(Math.max(i - 1, 0), j)];
        const right = this.uyField[this.index(Math.min(i + 1, this.nx - 1), j)];
        const bottom = this.uxField[this.index(i, Math.max(j - 1, 0))];
        const top = this.uxField[this.index(i, Math.min(j + 1, this.ny - 1))];
        const spanX = Math.min(i + 1, this.nx - 1) - Math.max(i - 1, 0);
        const spanY = Math.min(j + 1, this.ny - 1) - Math.max(j - 1, 0);
        out[cell] = (right - left) / Math.max(spanX, 1) - (top - bottom) / Math.max(spanY, 1);
      }
    }
    return out;
  }
  divergenceField() {
    this.computeMacroscopic();
    const out = new Float64Array(this.cellCount);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        const left = this.uxField[this.index(Math.max(i - 1, 0), j)];
        const right = this.uxField[this.index(Math.min(i + 1, this.nx - 1), j)];
        const bottom = this.uyField[this.index(i, Math.max(j - 1, 0))];
        const top = this.uyField[this.index(i, Math.min(j + 1, this.ny - 1))];
        out[cell] = (right - left) / 2 + (top - bottom) / 2;
      }
    }
    return out;
  }
  reynolds(speed, lengthInCells) {
    return speed * lengthInCells / this.viscosity;
  }
  machNumber(speed) {
    return speed * Math.sqrt(3);
  }
  dragCoefficient(referenceSpeed, diameterInCells, density = 1) {
    const denom = 0.5 * density * referenceSpeed * referenceSpeed * diameterInCells;
    return denom === 0 ? 0 : this.lastForce.x / denom;
  }
  liftCoefficient(referenceSpeed, diameterInCells, density = 1) {
    const denom = 0.5 * density * referenceSpeed * referenceSpeed * diameterInCells;
    return denom === 0 ? 0 : this.lastForce.y / denom;
  }
  diagnostics() {
    this.computeMacroscopic();
    let densityMin = Number.POSITIVE_INFINITY;
    let densityMax = Number.NEGATIVE_INFINITY;
    for (let cell = 0; cell < this.cellCount; cell++) {
      if (this.solid[cell] === 0) {
        densityMin = Math.min(densityMin, this.densityField[cell]);
        densityMax = Math.max(densityMax, this.densityField[cell]);
      }
    }
    return {
      time: this.time,
      stepCount: this.stepCount,
      tau: this.tau,
      omega: this.omega,
      viscosity: this.viscosity,
      totalMass: this.totalMass(),
      momentum: this.totalMomentum(),
      maxSpeed: this.maxSpeed(),
      kineticEnergy: this.kineticEnergy(),
      densityMin,
      densityMax,
      solidCount: this.solidCount(),
      force: { ...this.lastForce },
    };
  }
  copyToMacGrid(grid) {
    this.computeMacroscopic();
    if (grid.nx !== this.nx || grid.ny !== this.ny) {
      throw new RangeError("MAC grid dimensions must match LBM dimensions");
    }
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const cell = this.index(i, j);
        grid.solid[grid.cellIndex(i, j)] = this.solid[cell];
        grid.pressure[grid.cellIndex(i, j)] = (this.densityField[cell] - 1) / 3;
      }
    }
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i <= this.nx; i++) {
        const left = this.uxField[this.index(Math.max(i - 1, 0), j)];
        const right = this.uxField[this.index(Math.min(i, this.nx - 1), j)];
        grid.u[grid.uIndex(i, j)] = 0.5 * (left + right);
      }
    }
    for (let j = 0; j <= this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const bottom = this.uyField[this.index(i, Math.max(j - 1, 0))];
        const top = this.uyField[this.index(i, Math.min(j, this.ny - 1))];
        grid.v[grid.vIndex(i, j)] = 0.5 * (bottom + top);
      }
    }
    grid.enforceSolidFaces();
    return grid;
  }
}
export function createLbmChannel(options = {}) {
  return new LatticeBoltzmannSolver({
    nx: options.nx ?? 96,
    ny: options.ny ?? 48,
    tau: options.tau ?? 0.8,
    inletVelocity: options.inletVelocity ?? 0.05,
    outletDensity: options.outletDensity ?? 1,
    periodicX: false,
    periodicY: false,
    initialUx: options.inletVelocity ?? 0.05,
  });
}
export function createLbmCavity(options = {}) {
  const n = options.n ?? 48;
  return new LatticeBoltzmannSolver({
    nx: n,
    ny: n,
    tau: options.tau ?? 0.8,
    lidVelocity: options.lidVelocity ?? 0.1,
  });
}
