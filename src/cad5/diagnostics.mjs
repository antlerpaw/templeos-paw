import { clamp } from "./grid.mjs";
import { NavierStokesSolver, createCavitySolver } from "./solver.mjs";
import { periodicChannelBoundaries, windTunnelBoundaries } from "./boundaries.mjs";
import { circleObstacle } from "./sdf.mjs";
export function poiseuilleAnalytic(y, height, bodyForce, viscosity) {
  return bodyForce / (2 * viscosity) * y * (height - y);
}
export function poiseuilleMaxVelocity(height, bodyForce, viscosity) {
  return bodyForce * height * height / (8 * viscosity);
}
export function poiseuilleMeanVelocity(height, bodyForce, viscosity) {
  return bodyForce * height * height / (12 * viscosity);
}
export function poiseuilleFlowRate(height, bodyForce, viscosity) {
  return bodyForce * height ** 3 / (12 * viscosity);
}
export function poiseuilleWallShear(height, bodyForce, density = 1) {
  return density * bodyForce * height / 2;
}
export function channelPressureGradientForMeanVelocity(meanVelocity, height, viscosity, density = 1) {
  return 12 * density * viscosity * meanVelocity / (height * height);
}
export function createPoiseuilleSolver(options = {}) {
  const height = options.height ?? 1;
  const viscosity = options.viscosity ?? 0.05;
  const bodyForce = options.bodyForce ?? 0.4;
  const solver = new NavierStokesSolver({
    nx: options.nx ?? 8,
    ny: options.ny ?? 24,
    lx: options.lx ?? 1,
    ly: height,
    viscosity,
    boundaries: periodicChannelBoundaries(),
    bodyForceX: bodyForce,
    referenceSpeed: poiseuilleMaxVelocity(height, bodyForce, viscosity),
    referenceLength: height,
    poissonMethod: options.poissonMethod ?? "cg",
    poissonTolerance: options.poissonTolerance ?? 1e-9,
    advectionScheme: options.advectionScheme ?? "semi-lagrangian",
  });
  solver.poiseuille = { height, viscosity, bodyForce };
  return solver;
}
export function initializePoiseuilleProfile(solver) {
  const params = solver.poiseuille;
  if (!params) {
    throw new RangeError("solver was not created as a Poiseuille solver");
  }
  const grid = solver.grid;
  for (let j = 0; j < grid.ny; j++) {
    const u = poiseuilleAnalytic(grid.uFaceY(j), params.height, params.bodyForce, params.viscosity);
    for (let i = 0; i <= grid.nx; i++) {
      grid.u[grid.uIndex(i, j)] = u;
    }
  }
  grid.v.fill(0);
  solver.bc.apply(grid);
  return solver;
}
export function poiseuilleProfileError(solver) {
  const params = solver.poiseuille;
  const grid = solver.grid;
  let sumSquares = 0;
  let maxError = 0;
  let count = 0;
  const profile = [];
  for (let j = 0; j < grid.ny; j++) {
    const y = grid.cellCenterY(j);
    const numeric = grid.centerU(Math.floor(grid.nx / 2), j);
    const analytic = poiseuilleAnalytic(y, params.height, params.bodyForce, params.viscosity);
    const error = numeric - analytic;
    sumSquares += error * error;
    maxError = Math.max(maxError, Math.abs(error));
    count++;
    profile.push({ y, numeric, analytic, error });
  }
  const maxVelocity = poiseuilleMaxVelocity(params.height, params.bodyForce, params.viscosity);
  return {
    rmsError: Math.sqrt(sumSquares / count),
    maxError,
    relativeRmsError: Math.sqrt(sumSquares / count) / maxVelocity,
    maxVelocity,
    numericMax: Math.max(...profile.map((p) => p.numeric)),
    profile,
  };
}
export function runPoiseuilleValidation(options = {}) {
  const solver = createPoiseuilleSolver(options);
  if (options.initializeAnalytic) {
    initializePoiseuilleProfile(solver);
  }
  const steps = options.steps ?? 200;
  solver.run(steps, options.dt);
  const error = poiseuilleProfileError(solver);
  return {
    solver,
    ...error,
    divergence: solver.grid.maxAbsDivergence(),
    passed: error.relativeRmsError < (options.tolerance ?? 0.08),
  };
}
export function cavityCenterlineProfiles(solver) {
  const grid = solver.grid;
  const vertical = solver.verticalProfile(grid.lx / 2);
  const horizontal = solver.horizontalProfile(grid.ly / 2);
  return { vertical, horizontal };
}
export function findPrimaryVortex(solver) {
  const { field } = solver.computeStreamfunction();
  const grid = solver.grid;
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  let minCell = { i: 0, j: 0 };
  let maxCell = { i: 0, j: 0 };
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        continue;
      }
      if (field[idx] < minimum) {
        minimum = field[idx];
        minCell = { i, j };
      }
      if (field[idx] > maximum) {
        maximum = field[idx];
        maxCell = { i, j };
      }
    }
  }
  const useMinimum = Math.abs(minimum) >= Math.abs(maximum);
  const cell = useMinimum ? minCell : maxCell;
  return {
    i: cell.i,
    j: cell.j,
    x: grid.cellCenterX(cell.i) / grid.lx,
    y: grid.cellCenterY(cell.j) / grid.ly,
    streamfunction: useMinimum ? minimum : maximum,
    minStreamfunction: minimum,
    maxStreamfunction: maximum,
    rotation: useMinimum ? "clockwise" : "counterclockwise",
  };
}
export function runCavityValidation(options = {}) {
  const solver = createCavitySolver({
    nx: options.nx ?? 24,
    ny: options.ny ?? 24,
    reynolds: options.reynolds ?? 100,
    lidSpeed: options.lidSpeed ?? 1,
    poissonMethod: options.poissonMethod ?? "cg",
  });
  const steps = options.steps ?? 160;
  solver.run(steps, options.dt);
  const vortex = findPrimaryVortex(solver);
  const profiles = cavityCenterlineProfiles(solver);
  const centerU = profiles.vertical[Math.floor(profiles.vertical.length / 2)].u;
  const nearTopU = profiles.vertical[profiles.vertical.length - 2].u;
  const nearBottomU = profiles.vertical[1].u;
  const inCentralRegion = vortex.x > 0.25 && vortex.x < 0.85 && vortex.y > 0.25 && vortex.y < 0.9;
  return {
    solver,
    vortex,
    centerU,
    nearTopU,
    nearBottomU,
    divergence: solver.grid.maxAbsDivergence(),
    kineticEnergy: solver.grid.kineticEnergy(),
    passed: inCentralRegion && nearTopU > 0 && solver.grid.maxAbsDivergence() < 0.05,
  };
}
export function ghiaCavityReference(reynolds) {
  const tables = {
    100: { vortexX: 0.6172, vortexY: 0.7344, streamfunction: -0.1033 },
    400: { vortexX: 0.5547, vortexY: 0.6055, streamfunction: -0.1139 },
    1000: { vortexX: 0.5313, vortexY: 0.5625, streamfunction: -0.1179 },
  };
  const keys = Object.keys(tables).map(Number).sort((a, b) => a - b);
  let closest = keys[0];
  for (const key of keys) {
    if (Math.abs(key - reynolds) < Math.abs(closest - reynolds)) {
      closest = key;
    }
  }
  return { reynolds: closest, ...tables[closest] };
}
export function meanAndStd(values) {
  if (values.length === 0) {
    return { mean: 0, std: 0, min: 0, max: 0, count: 0 };
  }
  let sum = 0;
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    sum += value;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  const mean = sum / values.length;
  let variance = 0;
  for (const value of values) {
    variance += (value - mean) ** 2;
  }
  return {
    mean,
    std: Math.sqrt(variance / values.length),
    min: minimum,
    max: maximum,
    count: values.length,
  };
}
export function dominantFrequency(times, values, options = {}) {
  if (times.length < 8 || values.length !== times.length) {
    return { frequency: 0, period: Number.POSITIVE_INFINITY, amplitude: 0, bin: 0 };
  }
  const stats = meanAndStd(values);
  const duration = times[times.length - 1] - times[0];
  if (duration <= 0) {
    return { frequency: 0, period: Number.POSITIVE_INFINITY, amplitude: 0, bin: 0 };
  }
  const maxBin = options.maxBin ?? Math.floor(values.length / 2);
  let best = { frequency: 0, period: Number.POSITIVE_INFINITY, amplitude: 0, bin: 0 };
  for (let bin = 1; bin <= maxBin; bin++) {
    const frequency = bin / duration;
    let real = 0;
    let imaginary = 0;
    for (let k = 0; k < values.length; k++) {
      const phase = 2 * Math.PI * frequency * (times[k] - times[0]);
      const centred = values[k] - stats.mean;
      real += centred * Math.cos(phase);
      imaginary -= centred * Math.sin(phase);
    }
    const amplitude = 2 * Math.sqrt(real * real + imaginary * imaginary) / values.length;
    if (amplitude > best.amplitude) {
      best = { frequency, period: 1 / frequency, amplitude, bin };
    }
  }
  return best;
}
export function zeroCrossingFrequency(times, values) {
  const stats = meanAndStd(values);
  const crossings = [];
  for (let k = 1; k < values.length; k++) {
    const previous = values[k - 1] - stats.mean;
    const current = values[k] - stats.mean;
    if (previous === 0) {
      continue;
    }
    if ((previous < 0 && current >= 0) || (previous > 0 && current <= 0)) {
      const fraction = Math.abs(previous) / (Math.abs(previous) + Math.abs(current));
      crossings.push(times[k - 1] + fraction * (times[k] - times[k - 1]));
    }
  }
  if (crossings.length < 2) {
    return { frequency: 0, period: Number.POSITIVE_INFINITY, crossings };
  }
  const halfPeriods = crossings.length - 1;
  const elapsed = crossings[crossings.length - 1] - crossings[0];
  const period = 2 * elapsed / halfPeriods;
  return { frequency: 1 / period, period, crossings };
}
export function strouhalNumber(frequency, diameter, speed) {
  if (speed === 0) {
    return 0;
  }
  return frequency * diameter / speed;
}
export function expectedStrouhal(reynolds) {
  if (reynolds < 47) {
    return 0;
  }
  if (reynolds < 100) {
    return 0.16 + 0.0004 * (reynolds - 47);
  }
  if (reynolds < 300) {
    return 0.181 + 0.00012 * (reynolds - 100);
  }
  if (reynolds < 1000) {
    return 0.205;
  }
  return 0.21;
}
export function expectedCylinderDrag(reynolds) {
  if (reynolds <= 0) {
    return 0;
  }
  if (reynolds < 1) {
    return 10 / Math.sqrt(reynolds);
  }
  if (reynolds < 10) {
    return 3.5 - 0.18 * reynolds;
  }
  if (reynolds < 100) {
    return 1.7 - 0.004 * reynolds;
  }
  if (reynolds < 1000) {
    return 1.3 - 0.0002 * reynolds;
  }
  return 1.1;
}
export function analyseLiftHistory(history, diameter, speed) {
  const times = history.map((entry) => entry.time);
  const lifts = history.map((entry) => entry.lift);
  const drags = history.map((entry) => entry.drag);
  const spectral = dominantFrequency(times, lifts);
  const crossings = zeroCrossingFrequency(times, lifts);
  const frequency = spectral.amplitude > 0 ? spectral.frequency : crossings.frequency;
  return {
    liftStats: meanAndStd(lifts),
    dragStats: meanAndStd(drags),
    frequency,
    period: frequency > 0 ? 1 / frequency : Number.POSITIVE_INFINITY,
    spectral,
    crossings,
    strouhal: strouhalNumber(frequency, diameter, speed),
  };
}
export function createCylinderWakeSolver(options = {}) {
  const diameter = options.diameter ?? 0.2;
  const speed = options.speed ?? 1;
  const reynolds = options.reynolds ?? 100;
  const solver = new NavierStokesSolver({
    nx: options.nx ?? 96,
    ny: options.ny ?? 48,
    lx: options.lx ?? 4,
    ly: options.ly ?? 2,
    boundaries: windTunnelBoundaries(speed),
    referenceSpeed: speed,
    referenceLength: diameter,
    reynolds,
    poissonMethod: options.poissonMethod ?? "cg",
    poissonTolerance: options.poissonTolerance ?? 1e-8,
    advectionScheme: options.advectionScheme ?? "semi-lagrangian",
  });
  const cx = options.cx ?? 1;
  const cy = options.cy ?? solver.grid.ly / 2 + (options.offset ?? 0.01);
  solver.addObstacle(circleObstacle(cx, cy, diameter / 2, "cylinder"));
  solver.grid.setUniformVelocity(speed, 0);
  solver.bc.apply(solver.grid);
  solver.cylinder = { diameter, speed, reynolds, cx, cy };
  return solver;
}
export function runCylinderWakeApproximation(options = {}) {
  const solver = createCylinderWakeSolver(options);
  const steps = options.steps ?? 120;
  solver.run(steps, options.dt);
  const params = solver.cylinder;
  const history = solver.history.slice(Math.floor(solver.history.length / 2));
  const analysis = analyseLiftHistory(history, params.diameter, params.speed);
  const forces = solver.computeForces();
  return {
    solver,
    forces,
    analysis,
    expectedStrouhal: expectedStrouhal(params.reynolds),
    expectedDragCoefficient: expectedCylinderDrag(params.reynolds),
    divergence: solver.grid.maxAbsDivergence(),
    wakeDeficit: params.speed - solver.probe(params.cx + 2 * params.diameter, params.cy).u,
  };
}
export function massConservationReport(solver) {
  const grid = solver.grid;
  return {
    maxAbsDivergence: grid.maxAbsDivergence(),
    meanAbsDivergence: grid.meanAbsDivergence(),
    rmsDivergence: grid.rmsDivergence(),
    netMassFlux: solver.bc.netMassFlux(grid),
    inletFlowRate: solver.bc.inletFlowRate(grid),
    outletFlowRate: solver.bc.outletFlowRate(grid),
    fluidCells: grid.fluidCellCount(),
    solidCells: grid.solidCellCount(),
  };
}
export function energySpectrum1d(values) {
  const n = values.length;
  const spectrum = [];
  const stats = meanAndStd(values);
  for (let bin = 0; bin <= Math.floor(n / 2); bin++) {
    let real = 0;
    let imaginary = 0;
    for (let k = 0; k < n; k++) {
      const phase = 2 * Math.PI * bin * k / n;
      const centred = values[k] - stats.mean;
      real += centred * Math.cos(phase);
      imaginary -= centred * Math.sin(phase);
    }
    const amplitude = n === 0 ? 0 : Math.sqrt(real * real + imaginary * imaginary) / n;
    spectrum.push({ bin, wavenumber: bin, amplitude, energy: amplitude * amplitude });
  }
  return spectrum;
}
export function boundaryLayerThickness(profile, freeStreamSpeed, fraction = 0.99) {
  const threshold = fraction * freeStreamSpeed;
  for (let k = 0; k < profile.length; k++) {
    if (profile[k].u >= threshold) {
      if (k === 0) {
        return profile[k].y;
      }
      const previous = profile[k - 1];
      const current = profile[k];
      const denom = current.u - previous.u;
      const t = denom === 0 ? 0 : (threshold - previous.u) / denom;
      return previous.y + t * (current.y - previous.y);
    }
  }
  return profile.length === 0 ? 0 : profile[profile.length - 1].y;
}
export function displacementThickness(profile, freeStreamSpeed) {
  let integral = 0;
  for (let k = 1; k < profile.length; k++) {
    const dy = profile[k].y - profile[k - 1].y;
    const a = 1 - profile[k - 1].u / freeStreamSpeed;
    const b = 1 - profile[k].u / freeStreamSpeed;
    integral += 0.5 * (a + b) * dy;
  }
  return integral;
}
export function momentumThickness(profile, freeStreamSpeed) {
  let integral = 0;
  for (let k = 1; k < profile.length; k++) {
    const dy = profile[k].y - profile[k - 1].y;
    const ratioA = profile[k - 1].u / freeStreamSpeed;
    const ratioB = profile[k].u / freeStreamSpeed;
    integral += 0.5 * (ratioA * (1 - ratioA) + ratioB * (1 - ratioB)) * dy;
  }
  return integral;
}
export function wallShearStress(solver, side = "bottom") {
  const grid = solver.grid;
  const mu = solver.dynamicViscosity();
  const values = [];
  if (side === "bottom" || side === "top") {
    const j = side === "bottom" ? 0 : grid.ny - 1;
    const wallU = side === "top" && solver.bc.top.type === "lid" ? solver.bc.top.u : 0;
    for (let i = 0; i < grid.nx; i++) {
      const gradient = (grid.centerU(i, j) - wallU) / (0.5 * grid.dy);
      values.push(mu * gradient);
    }
  } else {
    const i = side === "left" ? 0 : grid.nx - 1;
    for (let j = 0; j < grid.ny; j++) {
      const gradient = grid.centerV(i, j) / (0.5 * grid.dx);
      values.push(mu * gradient);
    }
  }
  return meanAndStd(values);
}
export function separationPoints(solver, side = "bottom") {
  const grid = solver.grid;
  const points = [];
  const j = side === "bottom" ? 0 : grid.ny - 1;
  let previousSign = Math.sign(grid.centerU(0, j));
  for (let i = 1; i < grid.nx; i++) {
    const sign = Math.sign(grid.centerU(i, j));
    if (sign !== 0 && previousSign !== 0 && sign !== previousSign) {
      points.push({ x: grid.cellCenterX(i), y: grid.cellCenterY(j), i, j });
    }
    if (sign !== 0) {
      previousSign = sign;
    }
  }
  return points;
}
export function recirculationLength(solver, obstacleCx, obstacleCy, diameter) {
  const grid = solver.grid;
  const j = clamp(Math.floor(obstacleCy / grid.dy), 0, grid.ny - 1);
  let lastNegativeX = obstacleCx;
  for (let i = 0; i < grid.nx; i++) {
    const x = grid.cellCenterX(i);
    if (x > obstacleCx && grid.isFluid(i, j) && grid.centerU(i, j) < 0) {
      lastNegativeX = x;
    }
  }
  return Math.max(0, lastNegativeX - (obstacleCx + diameter / 2));
}
export function convergenceRate(errors, spacings) {
  if (errors.length < 2 || errors.length !== spacings.length) {
    return 0;
  }
  const first = errors[0];
  const last = errors[errors.length - 1];
  const hFirst = spacings[0];
  const hLast = spacings[spacings.length - 1];
  if (first <= 0 || last <= 0 || hFirst === hLast) {
    return 0;
  }
  return Math.log(first / last) / Math.log(hFirst / hLast);
}
