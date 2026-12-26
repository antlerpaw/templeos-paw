export function clamp(value, lo, hi) {
  if (value < lo) {
    return lo;
  }
  if (value > hi) {
    return hi;
  }
  return value;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
export function requirePositive(name, value) {
  if (!isFiniteNumber(value) || value <= 0) {
    throw new RangeError(name + " must be a positive finite number");
  }
  return value;
}
export function requireNonNegative(name, value) {
  if (!isFiniteNumber(value) || value < 0) {
    throw new RangeError(name + " must be a non-negative finite number");
  }
  return value;
}
export function requireIntegerAtLeast(name, value, minimum) {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(name + " must be an integer >= " + minimum);
  }
  return value;
}
export class MacGrid {
  constructor(options = {}) {
    this.nx = requireIntegerAtLeast("nx", options.nx ?? 32, 4);
    this.ny = requireIntegerAtLeast("ny", options.ny ?? 32, 4);
    this.lx = requirePositive("lx", options.lx ?? 1);
    this.ly = requirePositive("ly", options.ly ?? 1);
    this.dx = this.lx / this.nx;
    this.dy = this.ly / this.ny;
    this.cellCount = this.nx * this.ny;
    this.uCount = (this.nx + 1) * this.ny;
    this.vCount = this.nx * (this.ny + 1);
    this.u = new Float64Array(this.uCount);
    this.v = new Float64Array(this.vCount);
    this.uNext = new Float64Array(this.uCount);
    this.vNext = new Float64Array(this.vCount);
    this.pressure = new Float64Array(this.cellCount);
    this.dye = new Float64Array(this.cellCount);
    this.dyeNext = new Float64Array(this.cellCount);
    this.temperature = new Float64Array(this.cellCount);
    this.temperatureNext = new Float64Array(this.cellCount);
    this.solid = new Uint8Array(this.cellCount);
    this.sdf = new Float64Array(this.cellCount);
    this.sdf.fill(Number.POSITIVE_INFINITY);
    this.vorticity = new Float64Array(this.cellCount);
    this.streamfunction = new Float64Array(this.cellCount);
    this.eddyViscosity = new Float64Array(this.cellCount);
    this.time = 0;
    this.stepCount = 0;
  }
  uIndex(i, j) {
    return i + j * (this.nx + 1);
  }
  vIndex(i, j) {
    return i + j * this.nx;
  }
  cellIndex(i, j) {
    return i + j * this.nx;
  }
  cellCenterX(i) {
    return (i + 0.5) * this.dx;
  }
  cellCenterY(j) {
    return (j + 0.5) * this.dy;
  }
  uFaceX(i) {
    return i * this.dx;
  }
  uFaceY(j) {
    return (j + 0.5) * this.dy;
  }
  vFaceX(i) {
    return (i + 0.5) * this.dx;
  }
  vFaceY(j) {
    return j * this.dy;
  }
  inCellRange(i, j) {
    return i >= 0 && i < this.nx && j >= 0 && j < this.ny;
  }
  isSolid(i, j) {
    if (!this.inCellRange(i, j)) {
      return true;
    }
    return this.solid[this.cellIndex(i, j)] === 1;
  }
  isFluid(i, j) {
    return this.inCellRange(i, j) && !this.isSolid(i, j);
  }
  fluidCellCount() {
    let count = 0;
    for (let k = 0; k < this.cellCount; k++) {
      if (this.solid[k] === 0) {
        count++;
      }
    }
    return count;
  }
  solidCellCount() {
    return this.cellCount - this.fluidCellCount();
  }
  resetFields() {
    this.u.fill(0);
    this.v.fill(0);
    this.uNext.fill(0);
    this.vNext.fill(0);
    this.pressure.fill(0);
    this.dye.fill(0);
    this.dyeNext.fill(0);
    this.temperature.fill(0);
    this.temperatureNext.fill(0);
    this.vorticity.fill(0);
    this.streamfunction.fill(0);
    this.eddyViscosity.fill(0);
    this.time = 0;
    this.stepCount = 0;
  }
  clearSolids() {
    this.solid.fill(0);
    this.sdf.fill(Number.POSITIVE_INFINITY);
  }
  setUniformVelocity(uValue, vValue) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i <= this.nx; i++) {
        this.u[this.uIndex(i, j)] = uValue;
      }
    }
    for (let j = 0; j <= this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        this.v[this.vIndex(i, j)] = vValue;
      }
    }
  }
  setVelocityFromFunction(fn) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i <= this.nx; i++) {
        this.u[this.uIndex(i, j)] = fn(this.uFaceX(i), this.uFaceY(j))[0];
      }
    }
    for (let j = 0; j <= this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        this.v[this.vIndex(i, j)] = fn(this.vFaceX(i), this.vFaceY(j))[1];
      }
    }
  }
  setDyeFromFunction(fn) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const idx = this.cellIndex(i, j);
        this.dye[idx] = this.solid[idx] ? 0 : fn(this.cellCenterX(i), this.cellCenterY(j));
      }
    }
  }
  setTemperatureFromFunction(fn) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const idx = this.cellIndex(i, j);
        this.temperature[idx] = fn(this.cellCenterX(i), this.cellCenterY(j));
      }
    }
  }
  addDyeBlob(cx, cy, radius, amount) {
    requirePositive("radius", radius);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = this.cellCenterX(i) - cx;
        const y = this.cellCenterY(j) - cy;
        const r2 = x * x + y * y;
        const idx = this.cellIndex(i, j);
        if (this.solid[idx] === 0) {
          this.dye[idx] += amount * Math.exp(-r2 / (radius * radius));
        }
      }
    }
  }
  addTemperatureBlob(cx, cy, radius, amount) {
    requirePositive("radius", radius);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = this.cellCenterX(i) - cx;
        const y = this.cellCenterY(j) - cy;
        const r2 = x * x + y * y;
        const idx = this.cellIndex(i, j);
        if (this.solid[idx] === 0) {
          this.temperature[idx] += amount * Math.exp(-r2 / (radius * radius));
        }
      }
    }
  }
  centerU(i, j) {
    const left = this.u[this.uIndex(i, j)];
    const right = this.u[this.uIndex(i + 1, j)];
    return 0.5 * (left + right);
  }
  centerV(i, j) {
    const bottom = this.v[this.vIndex(i, j)];
    const top = this.v[this.vIndex(i, j + 1)];
    return 0.5 * (bottom + top);
  }
  centerSpeed(i, j) {
    const uc = this.centerU(i, j);
    const vc = this.centerV(i, j);
    return Math.sqrt(uc * uc + vc * vc);
  }
  divergenceAt(i, j) {
    const dudx = (this.u[this.uIndex(i + 1, j)] - this.u[this.uIndex(i, j)]) / this.dx;
    const dvdy = (this.v[this.vIndex(i, j + 1)] - this.v[this.vIndex(i, j)]) / this.dy;
    return dudx + dvdy;
  }
  computeDivergenceField(out = new Float64Array(this.cellCount)) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const idx = this.cellIndex(i, j);
        out[idx] = this.solid[idx] ? 0 : this.divergenceAt(i, j);
      }
    }
    return out;
  }
  maxAbsDivergence() {
    let maximum = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          const value = Math.abs(this.divergenceAt(i, j));
          if (value > maximum) {
            maximum = value;
          }
        }
      }
    }
    return maximum;
  }
  meanAbsDivergence() {
    let sum = 0;
    let count = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          sum += Math.abs(this.divergenceAt(i, j));
          count++;
        }
      }
    }
    return count === 0 ? 0 : sum / count;
  }
  rmsDivergence() {
    let sum = 0;
    let count = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          const d = this.divergenceAt(i, j);
          sum += d * d;
          count++;
        }
      }
    }
    return count === 0 ? 0 : Math.sqrt(sum / count);
  }
  maxSpeed() {
    let maximum = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          const speed = this.centerSpeed(i, j);
          if (speed > maximum) {
            maximum = speed;
          }
        }
      }
    }
    return maximum;
  }
  maxAbsU() {
    let maximum = 0;
    for (let k = 0; k < this.uCount; k++) {
      maximum = Math.max(maximum, Math.abs(this.u[k]));
    }
    return maximum;
  }
  maxAbsV() {
    let maximum = 0;
    for (let k = 0; k < this.vCount; k++) {
      maximum = Math.max(maximum, Math.abs(this.v[k]));
    }
    return maximum;
  }
  kineticEnergy(density = 1) {
    let sum = 0;
    let count = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          const uc = this.centerU(i, j);
          const vc = this.centerV(i, j);
          sum += 0.5 * density * (uc * uc + vc * vc);
          count++;
        }
      }
    }
    return count === 0 ? 0 : sum / count;
  }
  totalKineticEnergy(density = 1) {
    return this.kineticEnergy(density) * this.fluidCellCount() * this.dx * this.dy;
  }
  momentum(density = 1) {
    let px = 0;
    let py = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        if (this.isFluid(i, j)) {
          px += density * this.centerU(i, j) * this.dx * this.dy;
          py += density * this.centerV(i, j) * this.dx * this.dy;
        }
      }
    }
    return { x: px, y: py };
  }
  fieldStats(field) {
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = Number.NEGATIVE_INFINITY;
    let sum = 0;
    let sumSquares = 0;
    let count = 0;
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const idx = this.cellIndex(i, j);
        if (this.solid[idx] === 0) {
          const value = field[idx];
          minimum = Math.min(minimum, value);
          maximum = Math.max(maximum, value);
          sum += value;
          sumSquares += value * value;
          count++;
        }
      }
    }
    if (count === 0) {
      return { min: 0, max: 0, mean: 0, rms: 0, count: 0 };
    }
    return {
      min: minimum,
      max: maximum,
      mean: sum / count,
      rms: Math.sqrt(sumSquares / count),
      count,
    };
  }
  dyeStats() {
    return this.fieldStats(this.dye);
  }
  temperatureStats() {
    return this.fieldStats(this.temperature);
  }
  pressureStats() {
    return this.fieldStats(this.pressure);
  }
  totalDye() {
    let sum = 0;
    for (let k = 0; k < this.cellCount; k++) {
      if (this.solid[k] === 0) {
        sum += this.dye[k] * this.dx * this.dy;
      }
    }
    return sum;
  }
  sampleCellField(field, x, y) {
    const gx = clamp(x / this.dx - 0.5, 0, this.nx - 1);
    const gy = clamp(y / this.dy - 0.5, 0, this.ny - 1);
    const i0 = Math.floor(gx);
    const j0 = Math.floor(gy);
    const i1 = Math.min(i0 + 1, this.nx - 1);
    const j1 = Math.min(j0 + 1, this.ny - 1);
    const tx = gx - i0;
    const ty = gy - j0;
    const a = field[this.cellIndex(i0, j0)];
    const b = field[this.cellIndex(i1, j0)];
    const c = field[this.cellIndex(i0, j1)];
    const d = field[this.cellIndex(i1, j1)];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }
  sampleU(x, y, periodicX = false, periodicY = false) {
    let px = x;
    let py = y;
    if (periodicX) {
      px = ((x % this.lx) + this.lx) % this.lx;
    }
    if (periodicY) {
      py = ((y % this.ly) + this.ly) % this.ly;
    }
    const gx = clamp(px / this.dx, 0, this.nx);
    const gy = clamp(py / this.dy - 0.5, 0, this.ny - 1);
    const i0 = Math.min(Math.floor(gx), this.nx - 1);
    const j0 = Math.min(Math.floor(gy), this.ny - 2 < 0 ? 0 : this.ny - 2);
    const i1 = i0 + 1;
    const j1 = Math.min(j0 + 1, this.ny - 1);
    const tx = clamp(gx - i0, 0, 1);
    const ty = clamp(gy - j0, 0, 1);
    const a = this.u[this.uIndex(i0, j0)];
    const b = this.u[this.uIndex(i1, j0)];
    const c = this.u[this.uIndex(i0, j1)];
    const d = this.u[this.uIndex(i1, j1)];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }
  sampleV(x, y, periodicX = false, periodicY = false) {
    let px = x;
    let py = y;
    if (periodicX) {
      px = ((x % this.lx) + this.lx) % this.lx;
    }
    if (periodicY) {
      py = ((y % this.ly) + this.ly) % this.ly;
    }
    const gx = clamp(px / this.dx - 0.5, 0, this.nx - 1);
    const gy = clamp(py / this.dy, 0, this.ny);
    const i0 = Math.min(Math.floor(gx), this.nx - 2 < 0 ? 0 : this.nx - 2);
    const j0 = Math.min(Math.floor(gy), this.ny - 1);
    const i1 = Math.min(i0 + 1, this.nx - 1);
    const j1 = j0 + 1;
    const tx = clamp(gx - i0, 0, 1);
    const ty = clamp(gy - j0, 0, 1);
    const a = this.v[this.vIndex(i0, j0)];
    const b = this.v[this.vIndex(i1, j0)];
    const c = this.v[this.vIndex(i0, j1)];
    const d = this.v[this.vIndex(i1, j1)];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }
  sampleVelocity(x, y, periodicX = false, periodicY = false) {
    return [
      this.sampleU(x, y, periodicX, periodicY),
      this.sampleV(x, y, periodicX, periodicY),
    ];
  }
  cloneVelocity() {
    return {
      u: Float64Array.from(this.u),
      v: Float64Array.from(this.v),
    };
  }
  restoreVelocity(snapshot) {
    this.u.set(snapshot.u);
    this.v.set(snapshot.v);
  }
  swapVelocityBuffers() {
    const oldU = this.u;
    const oldV = this.v;
    this.u = this.uNext;
    this.v = this.vNext;
    this.uNext = oldU;
    this.vNext = oldV;
  }
  swapDyeBuffers() {
    const old = this.dye;
    this.dye = this.dyeNext;
    this.dyeNext = old;
  }
  swapTemperatureBuffers() {
    const old = this.temperature;
    this.temperature = this.temperatureNext;
    this.temperatureNext = old;
  }
  enforceSolidFaces() {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i <= this.nx; i++) {
        const leftSolid = i > 0 && this.isSolid(i - 1, j);
        const rightSolid = i < this.nx && this.isSolid(i, j);
        if (leftSolid || rightSolid) {
          this.u[this.uIndex(i, j)] = 0;
        }
      }
    }
    for (let j = 0; j <= this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const bottomSolid = j > 0 && this.isSolid(i, j - 1);
        const topSolid = j < this.ny && this.isSolid(i, j);
        if (bottomSolid || topSolid) {
          this.v[this.vIndex(i, j)] = 0;
        }
      }
    }
  }
  zeroSolidCells() {
    for (let k = 0; k < this.cellCount; k++) {
      if (this.solid[k] === 1) {
        this.dye[k] = 0;
        this.temperature[k] = 0;
        this.vorticity[k] = 0;
      }
    }
  }
  summary() {
    return {
      nx: this.nx,
      ny: this.ny,
      lx: this.lx,
      ly: this.ly,
      dx: this.dx,
      dy: this.dy,
      time: this.time,
      stepCount: this.stepCount,
      fluidCells: this.fluidCellCount(),
      solidCells: this.solidCellCount(),
      maxSpeed: this.maxSpeed(),
      kineticEnergy: this.kineticEnergy(),
      maxAbsDivergence: this.maxAbsDivergence(),
    };
  }
}
export function createGrid(options) {
  return new MacGrid(options);
}
export function reynoldsNumber(density, speed, length, dynamicViscosity) {
  requirePositive("density", density);
  requireNonNegative("speed", speed);
  requirePositive("length", length);
  requirePositive("dynamicViscosity", dynamicViscosity);
  return density * speed * length / dynamicViscosity;
}
export function kinematicViscosityFromReynolds(speed, length, reynolds) {
  requirePositive("speed", speed);
  requirePositive("length", length);
  requirePositive("reynolds", reynolds);
  return speed * length / reynolds;
}
export function dynamicPressure(density, speed) {
  return 0.5 * density * speed * speed;
}
export function machLikeRatio(speed, referenceSpeed) {
  requirePositive("referenceSpeed", referenceSpeed);
  return speed / referenceSpeed;
}
