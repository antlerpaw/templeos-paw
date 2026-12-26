import {
  assertFinite,
  assertNonNegative,
  assertPositive,
  clamp,
  speedOfSound,
} from "./core.mjs";

export function cflTimeStep(dx, c = speedOfSound(20), courant = 0.9) {
  assertPositive(dx, "dx");
  assertPositive(c, "c");
  assertPositive(courant, "courant");
  if (courant > 1) {
    throw new RangeError(
      `Courant number ${courant} exceeds the 2D stability limit of 1`,
    );
  }
  return (courant * dx) / (c * Math.SQRT2);
}

export function pointsPerWavelength(frequency, dx, c = speedOfSound(20)) {
  assertPositive(frequency, "frequency");
  assertPositive(dx, "dx");
  return c / (frequency * dx);
}

export function maxFrequencyForGrid(dx, minPointsPerWavelength = 10, c = speedOfSound(20)) {
  assertPositive(dx, "dx");
  assertPositive(minPointsPerWavelength, "minPointsPerWavelength");
  return c / (minPointsPerWavelength * dx);
}

export function numericalPhaseVelocity(frequency, dx, dt, directionRadians = 0, c = speedOfSound(20)) {
  assertPositive(frequency, "frequency");
  assertPositive(dx, "dx");
  assertPositive(dt, "dt");
  const omega = 2 * Math.PI * frequency;
  const s = (c * dt) / dx;
  const sinHalfOmegaDt = Math.sin((omega * dt) / 2);
  const target =
    (sinHalfOmegaDt * sinHalfOmegaDt) / (s * s);
  const cosTheta = Math.cos(directionRadians);
  const sinTheta = Math.sin(directionRadians);
  let lowK = 0;
  let highK = Math.PI / dx;
  for (let iteration = 0; iteration < 80; iteration++) {
    const midK = (lowK + highK) / 2;
    const value =
      Math.sin((midK * dx * cosTheta) / 2) ** 2 +
      Math.sin((midK * dx * sinTheta) / 2) ** 2;
    if (value < target) {
      lowK = midK;
    } else {
      highK = midK;
    }
  }
  const wavenumber = (lowK + highK) / 2;
  if (wavenumber === 0) {
    return c;
  }
  return omega / wavenumber;
}

export function gaussianPulse(time, centreTime, width) {
  assertFinite(time, "time");
  assertPositive(width, "width");
  const normalised = (time - centreTime) / width;
  return Math.exp(-normalised * normalised);
}

export function rickerWavelet(time, centreFrequency, delay = null) {
  assertPositive(centreFrequency, "centreFrequency");
  const shift = delay ?? 1.5 / centreFrequency;
  const tau = time - shift;
  const argument = Math.PI * centreFrequency * tau;
  const squared = argument * argument;
  return (1 - 2 * squared) * Math.exp(-squared);
}

export function sineBurst(time, frequency, cycles = 5) {
  assertPositive(frequency, "frequency");
  assertPositive(cycles, "cycles");
  const duration = cycles / frequency;
  if (time < 0 || time > duration) {
    return 0;
  }
  const envelope = 0.5 * (1 - Math.cos((2 * Math.PI * time) / duration));
  return envelope * Math.sin(2 * Math.PI * frequency * time);
}

export class Fdtd2d {
  constructor(options = {}) {
    const {
      nx,
      ny,
      dx = 0.05,
      temperatureC = 20,
      courant = 0.9,
      boundary = "rigid",
      spongeWidth = 8,
      spongeStrength = 0.35,
    } = options;
    if (!Number.isInteger(nx) || nx < 5) {
      throw new RangeError("nx must be an integer >= 5");
    }
    if (!Number.isInteger(ny) || ny < 5) {
      throw new RangeError("ny must be an integer >= 5");
    }
    this.nx = nx;
    this.ny = ny;
    this.dx = assertPositive(dx, "dx");
    this.c = speedOfSound(temperatureC);
    this.courant = courant;
    this.dt = cflTimeStep(dx, this.c, courant);
    this.coefficient = Math.pow((this.c * this.dt) / dx, 2);
    this.boundary = boundary;
    if (!["rigid", "absorbing", "sponge"].includes(boundary)) {
      throw new RangeError(`unknown boundary type "${boundary}"`);
    }
    this.spongeWidth = spongeWidth;
    this.spongeStrength = spongeStrength;
    this.pressure = new Float64Array(nx * ny);
    this.previous = new Float64Array(nx * ny);
    this.next = new Float64Array(nx * ny);
    this.obstacles = new Uint8Array(nx * ny);
    this.damping = new Float64Array(nx * ny);
    this.stepCount = 0;
    this.time = 0;
    this.buildDampingProfile();
  }

  index(i, j) {
    return j * this.nx + i;
  }

  buildDampingProfile() {
    this.damping.fill(0);
    if (this.boundary !== "sponge") {
      return;
    }
    const width = Math.min(
      this.spongeWidth,
      Math.floor(Math.min(this.nx, this.ny) / 2),
    );
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const distanceToEdge = Math.min(i, j, this.nx - 1 - i, this.ny - 1 - j);
        if (distanceToEdge < width) {
          const normalised = 1 - distanceToEdge / width;
          this.damping[this.index(i, j)] =
            this.spongeStrength * normalised * normalised;
        }
      }
    }
  }

  setObstacle(i, j, blocked = true) {
    this.assertCell(i, j);
    this.obstacles[this.index(i, j)] = blocked ? 1 : 0;
    return this;
  }

  addObstacleRect(i0, j0, i1, j1) {
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (i >= 0 && i < this.nx && j >= 0 && j < this.ny) {
          this.obstacles[this.index(i, j)] = 1;
        }
      }
    }
    return this;
  }

  assertCell(i, j) {
    if (!Number.isInteger(i) || !Number.isInteger(j)) {
      throw new TypeError("cell indices must be integers");
    }
    if (i < 0 || i >= this.nx || j < 0 || j >= this.ny) {
      throw new RangeError(`cell (${i}, ${j}) outside ${this.nx} x ${this.ny} grid`);
    }
  }

  worldToCell(x, y) {
    const i = Math.round(x / this.dx);
    const j = Math.round(y / this.dx);
    this.assertCell(i, j);
    return { i, j };
  }

  cellToWorld(i, j) {
    this.assertCell(i, j);
    return { x: i * this.dx, y: j * this.dx };
  }

  inject(i, j, value, mode = "soft") {
    this.assertCell(i, j);
    assertFinite(value, "value");
    const index = this.index(i, j);
    if (mode === "hard") {
      this.pressure[index] = value;
    } else if (mode === "soft") {
      this.pressure[index] += value;
    } else {
      throw new RangeError(`unknown injection mode "${mode}"`);
    }
    return this;
  }

  setInitialPulse(i, j, amplitude = 1, radiusCells = 2) {
    this.assertCell(i, j);
    assertPositive(radiusCells, "radiusCells");
    for (let dj = -radiusCells * 3; dj <= radiusCells * 3; dj++) {
      for (let di = -radiusCells * 3; di <= radiusCells * 3; di++) {
        const ci = i + di;
        const cj = j + dj;
        if (ci < 0 || ci >= this.nx || cj < 0 || cj >= this.ny) {
          continue;
        }
        const distance2 = di * di + dj * dj;
        const value =
          amplitude * Math.exp(-distance2 / (2 * radiusCells * radiusCells));
        const index = this.index(ci, cj);
        this.pressure[index] += value;
        this.previous[index] += value;
      }
    }
    return this;
  }

  step() {
    const { nx, ny, pressure, previous, next, obstacles, damping } = this;
    const coefficient = this.coefficient;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const index = j * nx + i;
        if (obstacles[index]) {
          next[index] = 0;
          continue;
        }
        const centre = pressure[index];
        const left = i > 0 ? pressure[index - 1] : this.boundaryValue(centre, "left");
        const right =
          i < nx - 1 ? pressure[index + 1] : this.boundaryValue(centre, "right");
        const down = j > 0 ? pressure[index - nx] : this.boundaryValue(centre, "down");
        const up = j < ny - 1 ? pressure[index + nx] : this.boundaryValue(centre, "up");
        const laplacian = left + right + down + up - 4 * centre;
        const gamma = damping[index];
        const numerator =
          2 * centre - (1 - gamma) * previous[index] + coefficient * laplacian;
        next[index] = numerator / (1 + gamma);
      }
    }
    this.applyAbsorbingBoundary();
    const oldPrevious = this.previous;
    this.previous = this.pressure;
    this.pressure = this.next;
    this.next = oldPrevious;
    this.stepCount += 1;
    this.time += this.dt;
    return this;
  }

  boundaryValue(centreValue, side) {
    if (this.boundary === "rigid") {
      return centreValue;
    }
    return centreValue;
  }

  applyAbsorbingBoundary() {
    if (this.boundary !== "absorbing") {
      return;
    }
    const { nx, ny, pressure, previous, next } = this;
    const s = (this.c * this.dt) / this.dx;
    const murCoefficient = (s - 1) / (s + 1);
    for (let j = 1; j < ny - 1; j++) {
      const leftEdge = j * nx;
      const leftInner = leftEdge + 1;
      next[leftEdge] =
        pressure[leftInner] +
        murCoefficient * (next[leftInner] - pressure[leftEdge]);
      const rightEdge = j * nx + nx - 1;
      const rightInner = rightEdge - 1;
      next[rightEdge] =
        pressure[rightInner] +
        murCoefficient * (next[rightInner] - pressure[rightEdge]);
    }
    for (let i = 1; i < nx - 1; i++) {
      const bottomEdge = i;
      const bottomInner = i + nx;
      next[bottomEdge] =
        pressure[bottomInner] +
        murCoefficient * (next[bottomInner] - pressure[bottomEdge]);
      const topEdge = (ny - 1) * nx + i;
      const topInner = topEdge - nx;
      next[topEdge] =
        pressure[topInner] +
        murCoefficient * (next[topInner] - pressure[topEdge]);
    }
    void previous;
  }

  run(steps, options = {}) {
    if (!Number.isInteger(steps) || steps < 0) {
      throw new RangeError("steps must be a non-negative integer");
    }
    const probes = options.probes ?? [];
    const source = options.source ?? null;
    const probeData = probes.map((probe) => {
      this.assertCell(probe.i, probe.j);
      return { i: probe.i, j: probe.j, samples: new Float64Array(steps) };
    });
    const energyHistory = options.recordEnergy ? new Float64Array(steps) : null;
    for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
      if (source) {
        const value = source.valueAt(this.time, stepIndex);
        this.inject(source.i, source.j, value, source.mode ?? "soft");
      }
      this.step();
      for (const probe of probeData) {
        probe.samples[stepIndex] = this.pressure[this.index(probe.i, probe.j)];
      }
      if (energyHistory) {
        energyHistory[stepIndex] = this.totalEnergy();
      }
    }
    return {
      probes: probeData,
      energyHistory,
      finalTime: this.time,
      stepsRun: steps,
      sampleRate: 1 / this.dt,
    };
  }

  totalEnergy() {
    let sum = 0;
    for (let i = 0; i < this.pressure.length; i++) {
      if (!this.obstacles[i]) {
        sum += this.pressure[i] * this.pressure[i];
      }
    }
    return sum;
  }

  kineticProxy() {
    let sum = 0;
    for (let i = 0; i < this.pressure.length; i++) {
      const velocity = (this.pressure[i] - this.previous[i]) / this.dt;
      sum += velocity * velocity;
    }
    return sum;
  }

  maxAbsPressure() {
    let maximum = 0;
    for (const value of this.pressure) {
      maximum = Math.max(maximum, Math.abs(value));
    }
    return maximum;
  }

  snapshot() {
    const rows = [];
    for (let j = this.ny - 1; j >= 0; j--) {
      const row = [];
      for (let i = 0; i < this.nx; i++) {
        row.push(this.pressure[this.index(i, j)]);
      }
      rows.push(row);
    }
    return rows;
  }

  reset() {
    this.pressure.fill(0);
    this.previous.fill(0);
    this.next.fill(0);
    this.stepCount = 0;
    this.time = 0;
    return this;
  }

  physicalSize() {
    return {
      widthMetres: (this.nx - 1) * this.dx,
      heightMetres: (this.ny - 1) * this.dx,
      cellCount: this.nx * this.ny,
      timeStep: this.dt,
      sampleRate: 1 / this.dt,
    };
  }
}

export function simulateRoomSlice(options = {}) {
  const widthMetres = options.widthMetres ?? 4;
  const heightMetres = options.heightMetres ?? 3;
  const dx = options.dx ?? 0.05;
  assertPositive(widthMetres, "widthMetres");
  assertPositive(heightMetres, "heightMetres");
  const nx = Math.max(5, Math.round(widthMetres / dx) + 1);
  const ny = Math.max(5, Math.round(heightMetres / dx) + 1);
  const grid = new Fdtd2d({
    nx,
    ny,
    dx,
    boundary: options.boundary ?? "rigid",
    temperatureC: options.temperatureC ?? 20,
    spongeWidth: options.spongeWidth ?? 8,
  });
  const sourceCell = grid.worldToCell(
    options.sourceX ?? widthMetres / 4,
    options.sourceY ?? heightMetres / 2,
  );
  const receiverCell = grid.worldToCell(
    options.receiverX ?? (3 * widthMetres) / 4,
    options.receiverY ?? heightMetres / 2,
  );
  const duration = options.duration ?? 0.05;
  const steps = Math.round(duration / grid.dt);
  const centreFrequency = options.centreFrequency ?? 500;
  const result = grid.run(steps, {
    probes: [receiverCell],
    recordEnergy: true,
    source: {
      i: sourceCell.i,
      j: sourceCell.j,
      mode: "soft",
      valueAt: (time) => rickerWavelet(time, centreFrequency),
    },
  });
  return { grid, result, sourceCell, receiverCell };
}

export function estimateWaveSpeedFromProbes(probeA, probeB, distance, dt) {
  assertPositive(distance, "distance");
  assertPositive(dt, "dt");
  const peakIndex = (samples) => {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      if (Math.abs(samples[i]) > bestValue) {
        bestValue = Math.abs(samples[i]);
        bestIndex = i;
      }
    }
    return bestIndex;
  };
  const indexA = peakIndex(probeA);
  const indexB = peakIndex(probeB);
  const delaySteps = Math.abs(indexB - indexA);
  if (delaySteps === 0) {
    return { speed: Infinity, delaySteps, indexA, indexB };
  }
  return { speed: distance / (delaySteps * dt), delaySteps, indexA, indexB };
}

export function fdtdStabilityReport(dx, temperatureC = 20, courant = 0.9) {
  const c = speedOfSound(temperatureC);
  const dt = cflTimeStep(dx, c, courant);
  return {
    dx,
    speedOfSound: c,
    courant,
    dt,
    sampleRate: 1 / dt,
    maxFrequency10ppw: maxFrequencyForGrid(dx, 10, c),
    maxFrequency6ppw: maxFrequencyForGrid(dx, 6, c),
    stable: courant <= 1,
    phaseVelocity500Hz: numericalPhaseVelocity(500, dx, dt, 0, c),
    phaseVelocity500HzDiagonal: numericalPhaseVelocity(500, dx, dt, Math.PI / 4, c),
  };
}

export function clampPressure(value, limit = 10) {
  return clamp(value, -limit, limit);
}

export function absorbingWallDamping(reflectionMagnitude) {
  assertFinite(reflectionMagnitude, "reflectionMagnitude");
  const magnitude = clamp(Math.abs(reflectionMagnitude), 0, 1);
  return (1 - magnitude) / (1 + magnitude);
}
