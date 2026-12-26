import { MacGrid, clamp, requireNonNegative, requirePositive } from "./grid.mjs";
import { BoundaryConditions, cavityBoundaries } from "./boundaries.mjs";
import { rasterizeObstacles, solidBoundaryFaces } from "./sdf.mjs";
import { solvePoisson } from "./poisson.mjs";
import {
  advectScalarMacCormack,
  advectScalarSemiLagrangian,
  advectVelocityMacCormack,
  advectVelocitySemiLagrangian,
  addScalarSource,
  clampScalar,
  decayScalar,
  diffuseScalar,
  diffuseVelocity,
} from "./advection.mjs";
export class NavierStokesSolver {
  constructor(options = {}) {
    this.grid = options.grid ?? new MacGrid(options);
    this.bc = options.boundaries ?? options.bc ?? new BoundaryConditions(options.boundaryConditions ?? {});
    this.density = requirePositive("density", options.density ?? 1);
    this.referenceSpeed = options.referenceSpeed ?? 1;
    this.referenceLength = options.referenceLength ?? Math.min(this.grid.lx, this.grid.ly);
    if (options.reynolds !== undefined) {
      requirePositive("reynolds", options.reynolds);
      this.reynoldsTarget = options.reynolds;
      this.viscosity = this.referenceSpeed * this.referenceLength / options.reynolds;
    } else {
      this.viscosity = requireNonNegative("viscosity", options.viscosity ?? 0.01);
      this.reynoldsTarget = this.viscosity > 0
        ? this.referenceSpeed * this.referenceLength / this.viscosity
        : Number.POSITIVE_INFINITY;
    }
    this.advectionScheme = options.advectionScheme ?? "semi-lagrangian";
    this.scalarScheme = options.scalarScheme ?? "maccormack";
    this.traceMethod = options.traceMethod ?? "rk2";
    this.poissonMethod = options.poissonMethod ?? "cg";
    this.poissonTolerance = options.poissonTolerance ?? 1e-9;
    this.poissonMaxIterations = options.poissonMaxIterations ?? 1000;
    this.cfl = options.cfl ?? 0.45;
    this.maxDt = options.maxDt ?? Number.POSITIVE_INFINITY;
    this.minDt = options.minDt ?? 1e-9;
    this.fixedDt = options.dt ?? null;
    this.gravityX = options.gravityX ?? 0;
    this.gravityY = options.gravityY ?? 0;
    this.bodyForceX = options.bodyForceX ?? 0;
    this.bodyForceY = options.bodyForceY ?? 0;
    this.buoyancyCoefficient = options.buoyancyCoefficient ?? 0;
    this.referenceTemperature = options.referenceTemperature ?? 0;
    this.smagorinskyEnabled = options.smagorinsky ?? false;
    this.smagorinskyConstant = options.smagorinskyConstant ?? 0.16;
    this.dyeDiffusivity = options.dyeDiffusivity ?? 0;
    this.dyeDecayRate = options.dyeDecayRate ?? 0;
    this.temperatureDiffusivity = options.temperatureDiffusivity ?? 0;
    this.obstacles = [];
    this.dyeSources = [];
    this.temperatureSources = [];
    this.history = [];
    this.recordHistory = options.recordHistory ?? true;
    this.maxHistory = options.maxHistory ?? 10000;
    this.lastPoisson = null;
    this.lastDt = 0;
    if (options.obstacles) {
      for (const obstacle of options.obstacles) {
        this.obstacles.push(obstacle);
      }
      rasterizeObstacles(this.grid, this.obstacles);
    }
    this.bc.apply(this.grid);
  }
  get reynolds() {
    if (this.viscosity === 0) {
      return Number.POSITIVE_INFINITY;
    }
    return this.referenceSpeed * this.referenceLength / this.viscosity;
  }
  dynamicViscosity() {
    return this.density * this.viscosity;
  }
  setReynolds(reynolds, referenceSpeed, referenceLength) {
    requirePositive("reynolds", reynolds);
    if (referenceSpeed !== undefined) {
      this.referenceSpeed = referenceSpeed;
    }
    if (referenceLength !== undefined) {
      this.referenceLength = referenceLength;
    }
    this.reynoldsTarget = reynolds;
    this.viscosity = this.referenceSpeed * this.referenceLength / reynolds;
    return this.viscosity;
  }
  addObstacle(obstacle) {
    this.obstacles.push(obstacle);
    rasterizeObstacles(this.grid, this.obstacles);
    this.bc.apply(this.grid);
    return obstacle;
  }
  clearObstacles() {
    this.obstacles = [];
    this.grid.clearSolids();
    this.bc.apply(this.grid);
  }
  addDyeSource(cx, cy, radius, rate) {
    const source = { cx, cy, radius, rate };
    this.dyeSources.push(source);
    return source;
  }
  addTemperatureSource(cx, cy, radius, rate) {
    const source = { cx, cy, radius, rate };
    this.temperatureSources.push(source);
    return source;
  }
  clearSources() {
    this.dyeSources = [];
    this.temperatureSources = [];
  }
  advectiveDtLimit() {
    const maxU = this.grid.maxAbsU();
    const maxV = this.grid.maxAbsV();
    const denom = maxU / this.grid.dx + maxV / this.grid.dy;
    if (denom === 0) {
      return Number.POSITIVE_INFINITY;
    }
    return this.cfl / denom;
  }
  diffusiveDtLimit() {
    let nu = this.viscosity;
    if (this.smagorinskyEnabled) {
      let maximum = 0;
      for (let k = 0; k < this.grid.cellCount; k++) {
        maximum = Math.max(maximum, this.grid.eddyViscosity[k]);
      }
      nu += maximum;
    }
    nu = Math.max(nu, this.dyeDiffusivity, this.temperatureDiffusivity);
    if (nu === 0) {
      return Number.POSITIVE_INFINITY;
    }
    const denom = 2 * nu * (1 / (this.grid.dx * this.grid.dx) + 1 / (this.grid.dy * this.grid.dy));
    return 0.9 / denom;
  }
  computeDt(requestedDt) {
    if (requestedDt !== undefined && requestedDt !== null) {
      return requirePositive("dt", requestedDt);
    }
    if (this.fixedDt !== null) {
      return this.fixedDt;
    }
    let dt = Math.min(this.advectiveDtLimit(), this.diffusiveDtLimit(), this.maxDt);
    if (!Number.isFinite(dt)) {
      dt = Math.min(0.01, this.maxDt);
    }
    return clamp(dt, this.minDt, this.maxDt);
  }
  cflNumber(dt) {
    const maxU = this.grid.maxAbsU();
    const maxV = this.grid.maxAbsV();
    return dt * (maxU / this.grid.dx + maxV / this.grid.dy);
  }
  diffusionNumber(dt) {
    return dt * this.viscosity * (1 / (this.grid.dx * this.grid.dx) + 1 / (this.grid.dy * this.grid.dy));
  }
  computeStrainRate(i, j) {
    const grid = this.grid;
    const dudx = (grid.u[grid.uIndex(i + 1, j)] - grid.u[grid.uIndex(i, j)]) / grid.dx;
    const dvdy = (grid.v[grid.vIndex(i, j + 1)] - grid.v[grid.vIndex(i, j)]) / grid.dy;
    const leftU = grid.centerU(Math.max(i - 1, 0), j);
    const rightU = grid.centerU(Math.min(i + 1, grid.nx - 1), j);
    const spanX = (Math.min(i + 1, grid.nx - 1) - Math.max(i - 1, 0)) * grid.dx;
    const bottomU = grid.centerU(i, Math.max(j - 1, 0));
    const topU = grid.centerU(i, Math.min(j + 1, grid.ny - 1));
    const spanY = (Math.min(j + 1, grid.ny - 1) - Math.max(j - 1, 0)) * grid.dy;
    const leftV = grid.centerV(Math.max(i - 1, 0), j);
    const rightV = grid.centerV(Math.min(i + 1, grid.nx - 1), j);
    const dudy = spanY === 0 ? 0 : (topU - bottomU) / spanY;
    const dvdx = spanX === 0 ? 0 : (rightV - leftV) / spanX;
    void leftU;
    void rightU;
    const sxx = dudx;
    const syy = dvdy;
    const sxy = 0.5 * (dudy + dvdx);
    const magnitude = Math.sqrt(2 * (sxx * sxx + syy * syy + 2 * sxy * sxy));
    return { sxx, syy, sxy, dudy, dvdx, magnitude };
  }
  updateSmagorinsky() {
    const grid = this.grid;
    if (!this.smagorinskyEnabled) {
      grid.eddyViscosity.fill(0);
      return grid.eddyViscosity;
    }
    const filterWidth = Math.sqrt(grid.dx * grid.dy);
    const coefficient = (this.smagorinskyConstant * filterWidth) ** 2;
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.cellIndex(i, j);
        if (grid.solid[idx] === 1) {
          grid.eddyViscosity[idx] = 0;
          continue;
        }
        const strain = this.computeStrainRate(i, j);
        grid.eddyViscosity[idx] = coefficient * strain.magnitude;
      }
    }
    return grid.eddyViscosity;
  }
  maxEddyViscosity() {
    let maximum = 0;
    for (let k = 0; k < this.grid.cellCount; k++) {
      maximum = Math.max(maximum, this.grid.eddyViscosity[k]);
    }
    return maximum;
  }
  applyBodyForces(dt) {
    const grid = this.grid;
    const forceX = this.bodyForceX + this.gravityX;
    const forceY = this.bodyForceY + this.gravityY;
    if (forceX !== 0) {
      for (let k = 0; k < grid.uCount; k++) {
        grid.u[k] += dt * forceX;
      }
    }
    if (forceY !== 0) {
      for (let k = 0; k < grid.vCount; k++) {
        grid.v[k] += dt * forceY;
      }
    }
    if (this.buoyancyCoefficient !== 0) {
      const beta = this.buoyancyCoefficient;
      const gravityMagnitude = this.gravityY !== 0 ? -this.gravityY : 1;
      for (let j = 0; j <= grid.ny; j++) {
        for (let i = 0; i < grid.nx; i++) {
          const below = grid.temperature[grid.cellIndex(i, clamp(j - 1, 0, grid.ny - 1))];
          const above = grid.temperature[grid.cellIndex(i, clamp(j, 0, grid.ny - 1))];
          const faceTemperature = 0.5 * (below + above);
          const acceleration = beta * gravityMagnitude * (faceTemperature - this.referenceTemperature);
          grid.v[grid.vIndex(i, j)] += dt * acceleration;
        }
      }
    }
    this.bc.apply(grid);
  }
  project(dt) {
    const grid = this.grid;
    const rhs = new Float64Array(grid.cellCount);
    const scale = this.density / dt;
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.cellIndex(i, j);
        rhs[idx] = grid.solid[idx] === 1 ? 0 : scale * grid.divergenceAt(i, j);
      }
    }
    this.lastPoisson = solvePoisson(grid, this.bc, rhs, {
      method: this.poissonMethod,
      tolerance: this.poissonTolerance,
      maxIterations: this.poissonMaxIterations,
      out: grid.pressure,
    });
    const factor = dt / this.density;
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i <= grid.nx; i++) {
        const idx = grid.uIndex(i, j);
        if (i === 0) {
          if (this.bc.periodicX) {
            const grad = (grid.pressure[grid.cellIndex(0, j)] - grid.pressure[grid.cellIndex(grid.nx - 1, j)]) / grid.dx;
            if (grid.isFluid(0, j) && grid.isFluid(grid.nx - 1, j)) {
              grid.u[idx] -= factor * grad;
            }
          } else if (this.bc.left.type === "outflow") {
            const grad = 2 * grid.pressure[grid.cellIndex(0, j)] / grid.dx;
            grid.u[idx] -= factor * grad;
          }
          continue;
        }
        if (i === grid.nx) {
          if (this.bc.periodicX) {
            grid.u[idx] = grid.u[grid.uIndex(0, j)];
          } else if (this.bc.right.type === "outflow") {
            const grad = -2 * grid.pressure[grid.cellIndex(grid.nx - 1, j)] / grid.dx;
            grid.u[idx] -= factor * grad;
          }
          continue;
        }
        if (grid.isSolid(i - 1, j) || grid.isSolid(i, j)) {
          grid.u[idx] = 0;
          continue;
        }
        const grad = (grid.pressure[grid.cellIndex(i, j)] - grid.pressure[grid.cellIndex(i - 1, j)]) / grid.dx;
        grid.u[idx] -= factor * grad;
      }
    }
    for (let j = 0; j <= grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.vIndex(i, j);
        if (j === 0) {
          if (this.bc.periodicY) {
            const grad = (grid.pressure[grid.cellIndex(i, 0)] - grid.pressure[grid.cellIndex(i, grid.ny - 1)]) / grid.dy;
            if (grid.isFluid(i, 0) && grid.isFluid(i, grid.ny - 1)) {
              grid.v[idx] -= factor * grad;
            }
          } else if (this.bc.bottom.type === "outflow") {
            const grad = 2 * grid.pressure[grid.cellIndex(i, 0)] / grid.dy;
            grid.v[idx] -= factor * grad;
          }
          continue;
        }
        if (j === grid.ny) {
          if (this.bc.periodicY) {
            grid.v[idx] = grid.v[grid.vIndex(i, 0)];
          } else if (this.bc.top.type === "outflow") {
            const grad = -2 * grid.pressure[grid.cellIndex(i, grid.ny - 1)] / grid.dy;
            grid.v[idx] -= factor * grad;
          }
          continue;
        }
        if (grid.isSolid(i, j - 1) || grid.isSolid(i, j)) {
          grid.v[idx] = 0;
          continue;
        }
        const grad = (grid.pressure[grid.cellIndex(i, j)] - grid.pressure[grid.cellIndex(i, j - 1)]) / grid.dy;
        grid.v[idx] -= factor * grad;
      }
    }
    this.enforcePostProjectionBoundaries();
    return this.lastPoisson;
  }
  enforcePostProjectionBoundaries() {
    const grid = this.grid;
    if (!this.bc.periodicX) {
      if (this.bc.left.type !== "outflow") {
        for (let j = 0; j < grid.ny; j++) {
          if (this.bc.left.type === "inflow") {
            const speed = this.bc.inflowSpeed(this.bc.left, grid.uFaceY(j), grid.ly);
            grid.u[grid.uIndex(0, j)] = this.bc.left.profile === "uniform" && this.bc.left.u !== 0
              ? this.bc.left.u
              : Math.abs(speed);
          } else {
            grid.u[grid.uIndex(0, j)] = 0;
          }
        }
      }
      if (this.bc.right.type !== "outflow") {
        for (let j = 0; j < grid.ny; j++) {
          grid.u[grid.uIndex(grid.nx, j)] = this.bc.right.type === "inflow" && this.bc.right.u !== 0
            ? this.bc.right.u
            : 0;
        }
      }
    }
    if (!this.bc.periodicY) {
      if (this.bc.bottom.type !== "outflow") {
        for (let i = 0; i < grid.nx; i++) {
          grid.v[grid.vIndex(i, 0)] = this.bc.bottom.type === "inflow" && this.bc.bottom.v !== 0
            ? this.bc.bottom.v
            : 0;
        }
      }
      if (this.bc.top.type !== "outflow") {
        for (let i = 0; i < grid.nx; i++) {
          grid.v[grid.vIndex(i, grid.ny)] = this.bc.top.type === "inflow" && this.bc.top.v !== 0
            ? this.bc.top.v
            : 0;
        }
      }
    }
    this.bc.syncPeriodic(grid);
    grid.enforceSolidFaces();
  }
  advectScalars(dt) {
    const grid = this.grid;
    if (this.scalarScheme === "maccormack") {
      advectScalarMacCormack(grid, this.bc, grid.dye, grid.dyeNext, dt, { traceMethod: this.traceMethod });
    } else {
      advectScalarSemiLagrangian(grid, this.bc, grid.dye, grid.dyeNext, dt, { traceMethod: this.traceMethod });
    }
    grid.swapDyeBuffers();
    if (this.dyeDiffusivity > 0) {
      diffuseScalar(grid, this.bc, grid.dye, grid.dyeNext, dt, this.dyeDiffusivity);
      grid.swapDyeBuffers();
    }
    if (this.dyeDecayRate > 0) {
      decayScalar(grid, grid.dye, dt, this.dyeDecayRate);
    }
    for (const source of this.dyeSources) {
      addScalarSource(grid, grid.dye, source.cx, source.cy, source.radius, source.rate, dt);
    }
    this.bc.applyScalarBoundaries(grid, grid.dye);
    clampScalar(grid, grid.dye, -10, 10);
    if (this.scalarScheme === "maccormack") {
      advectScalarMacCormack(grid, this.bc, grid.temperature, grid.temperatureNext, dt, { traceMethod: this.traceMethod });
    } else {
      advectScalarSemiLagrangian(grid, this.bc, grid.temperature, grid.temperatureNext, dt, { traceMethod: this.traceMethod });
    }
    grid.swapTemperatureBuffers();
    if (this.temperatureDiffusivity > 0) {
      diffuseScalar(grid, this.bc, grid.temperature, grid.temperatureNext, dt, this.temperatureDiffusivity);
      grid.swapTemperatureBuffers();
    }
    for (const source of this.temperatureSources) {
      addScalarSource(grid, grid.temperature, source.cx, source.cy, source.radius, source.rate, dt);
    }
    this.bc.applyTemperatureBoundaries(grid);
  }
  step(requestedDt) {
    const dt = this.computeDt(requestedDt);
    const grid = this.grid;
    this.bc.apply(grid);
    if (this.advectionScheme === "maccormack") {
      advectVelocityMacCormack(grid, this.bc, dt, { traceMethod: this.traceMethod });
    } else if (this.advectionScheme !== "none") {
      advectVelocitySemiLagrangian(grid, this.bc, dt, { traceMethod: this.traceMethod });
    }
    this.updateSmagorinsky();
    const eddyField = this.smagorinskyEnabled ? grid.eddyViscosity : null;
    diffuseVelocity(grid, this.bc, dt, this.viscosity, eddyField);
    this.applyBodyForces(dt);
    this.advectScalars(dt);
    this.project(dt);
    grid.time += dt;
    grid.stepCount++;
    this.lastDt = dt;
    if (this.recordHistory) {
      const forces = this.obstacles.length > 0 ? this.computeForces() : { drag: 0, lift: 0 };
      this.history.push({
        time: grid.time,
        step: grid.stepCount,
        dt,
        kineticEnergy: grid.kineticEnergy(this.density),
        maxSpeed: grid.maxSpeed(),
        maxAbsDivergence: grid.maxAbsDivergence(),
        drag: forces.drag,
        lift: forces.lift,
        poissonIterations: this.lastPoisson ? this.lastPoisson.iterations : 0,
      });
      if (this.history.length > this.maxHistory) {
        this.history.splice(0, this.history.length - this.maxHistory);
      }
    }
    return dt;
  }
  run(steps, requestedDt) {
    let elapsed = 0;
    for (let k = 0; k < steps; k++) {
      elapsed += this.step(requestedDt);
    }
    return elapsed;
  }
  runUntil(targetTime, maxSteps = 100000) {
    let steps = 0;
    while (this.grid.time < targetTime && steps < maxSteps) {
      const remaining = targetTime - this.grid.time;
      const dt = Math.min(this.computeDt(), remaining);
      this.step(dt);
      steps++;
    }
    return steps;
  }
  computeVorticity() {
    const grid = this.grid;
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.cellIndex(i, j);
        if (grid.solid[idx] === 1) {
          grid.vorticity[idx] = 0;
          continue;
        }
        const strain = this.computeStrainRate(i, j);
        grid.vorticity[idx] = strain.dvdx - strain.dudy;
      }
    }
    return grid.vorticity;
  }
  computeStreamfunction(options = {}) {
    const grid = this.grid;
    this.computeVorticity();
    const rhs = new Float64Array(grid.cellCount);
    for (let k = 0; k < grid.cellCount; k++) {
      rhs[k] = -grid.vorticity[k];
    }
    const periodic = this.bc.periodicX && this.bc.periodicY;
    const result = solvePoisson(grid, this.bc, rhs, {
      method: options.method ?? "cg",
      tolerance: options.tolerance ?? 1e-10,
      maxIterations: options.maxIterations ?? 1000,
      mode: periodic ? "auto" : "dirichlet",
      out: grid.streamfunction,
    });
    return { field: grid.streamfunction, solver: result };
  }
  qCriterionField() {
    const grid = this.grid;
    const out = new Float64Array(grid.cellCount);
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.cellIndex(i, j);
        if (grid.solid[idx] === 1) {
          continue;
        }
        const strain = this.computeStrainRate(i, j);
        const omega = strain.dvdx - strain.dudy;
        const strainNorm2 = strain.sxx ** 2 + strain.syy ** 2 + 2 * strain.sxy ** 2;
        out[idx] = 0.25 * omega * omega - 0.5 * strainNorm2;
      }
    }
    return out;
  }
  enstrophy() {
    this.computeVorticity();
    let sum = 0;
    let count = 0;
    for (let k = 0; k < this.grid.cellCount; k++) {
      if (this.grid.solid[k] === 0) {
        sum += this.grid.vorticity[k] ** 2;
        count++;
      }
    }
    return count === 0 ? 0 : 0.5 * sum / count;
  }
  circulation() {
    this.computeVorticity();
    let sum = 0;
    for (let k = 0; k < this.grid.cellCount; k++) {
      if (this.grid.solid[k] === 0) {
        sum += this.grid.vorticity[k] * this.grid.dx * this.grid.dy;
      }
    }
    return sum;
  }
  computeForces() {
    const grid = this.grid;
    const faces = solidBoundaryFaces(grid);
    const mu = this.dynamicViscosity();
    let pressureDrag = 0;
    let pressureLift = 0;
    let viscousDrag = 0;
    let viscousLift = 0;
    for (const face of faces) {
      const idx = grid.cellIndex(face.i, face.j);
      const pressure = grid.pressure[idx];
      pressureDrag += pressure * face.nx * face.area;
      pressureLift += pressure * face.ny * face.area;
      const uc = grid.centerU(face.i, face.j);
      const vc = grid.centerV(face.i, face.j);
      if (face.nx !== 0) {
        const shear = mu * vc / (0.5 * grid.dx);
        viscousLift += shear * face.area;
      }
      if (face.ny !== 0) {
        const shear = mu * uc / (0.5 * grid.dy);
        viscousDrag += shear * face.area;
      }
    }
    const drag = pressureDrag + viscousDrag;
    const lift = pressureLift + viscousLift;
    const referenceArea = this.referenceLength;
    const dynamicPressureValue = 0.5 * this.density * this.referenceSpeed ** 2;
    const denom = dynamicPressureValue * referenceArea;
    return {
      drag,
      lift,
      pressureDrag,
      pressureLift,
      viscousDrag,
      viscousLift,
      dragCoefficient: denom === 0 ? 0 : drag / denom,
      liftCoefficient: denom === 0 ? 0 : lift / denom,
      faceCount: faces.length,
    };
  }
  momentumDeficitDrag(xStation) {
    const grid = this.grid;
    const i = clamp(Math.floor(xStation / grid.dx), 0, grid.nx - 1);
    let integral = 0;
    for (let j = 0; j < grid.ny; j++) {
      if (grid.isFluid(i, j)) {
        const u = grid.centerU(i, j);
        integral += this.density * u * (this.referenceSpeed - u) * grid.dy;
      }
    }
    return integral;
  }
  probe(x, y) {
    const grid = this.grid;
    const velocity = grid.sampleVelocity(x, y, this.bc.periodicX, this.bc.periodicY);
    return {
      x,
      y,
      u: velocity[0],
      v: velocity[1],
      speed: Math.sqrt(velocity[0] ** 2 + velocity[1] ** 2),
      pressure: grid.sampleCellField(grid.pressure, x, y),
      dye: grid.sampleCellField(grid.dye, x, y),
      temperature: grid.sampleCellField(grid.temperature, x, y),
    };
  }
  verticalProfile(x) {
    const grid = this.grid;
    const i = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
    const profile = [];
    for (let j = 0; j < grid.ny; j++) {
      profile.push({
        y: grid.cellCenterY(j),
        u: grid.centerU(i, j),
        v: grid.centerV(i, j),
        pressure: grid.pressure[grid.cellIndex(i, j)],
      });
    }
    return profile;
  }
  horizontalProfile(y) {
    const grid = this.grid;
    const j = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
    const profile = [];
    for (let i = 0; i < grid.nx; i++) {
      profile.push({
        x: grid.cellCenterX(i),
        u: grid.centerU(i, j),
        v: grid.centerV(i, j),
        pressure: grid.pressure[grid.cellIndex(i, j)],
      });
    }
    return profile;
  }
  diagnostics() {
    const grid = this.grid;
    const forces = this.computeForces();
    return {
      time: grid.time,
      stepCount: grid.stepCount,
      dt: this.lastDt,
      reynolds: this.reynolds,
      viscosity: this.viscosity,
      kineticEnergy: grid.kineticEnergy(this.density),
      maxSpeed: grid.maxSpeed(),
      maxAbsDivergence: grid.maxAbsDivergence(),
      meanAbsDivergence: grid.meanAbsDivergence(),
      rmsDivergence: grid.rmsDivergence(),
      enstrophy: this.enstrophy(),
      circulation: this.circulation(),
      netMassFlux: this.bc.netMassFlux(grid),
      inletFlowRate: this.bc.inletFlowRate(grid),
      outletFlowRate: this.bc.outletFlowRate(grid),
      drag: forces.drag,
      lift: forces.lift,
      dragCoefficient: forces.dragCoefficient,
      liftCoefficient: forces.liftCoefficient,
      poisson: this.lastPoisson,
      maxEddyViscosity: this.maxEddyViscosity(),
    };
  }
  reset() {
    this.grid.resetFields();
    this.history = [];
    this.lastPoisson = null;
    this.lastDt = 0;
    this.bc.apply(this.grid);
  }
}
export function createCavitySolver(options = {}) {
  const nx = options.nx ?? 32;
  const ny = options.ny ?? 32;
  const lidSpeed = options.lidSpeed ?? 1;
  const reynolds = options.reynolds ?? 100;
  return new NavierStokesSolver({
    ...options,
    nx,
    ny,
    lx: options.lx ?? 1,
    ly: options.ly ?? 1,
    boundaries: cavityBoundaries(lidSpeed),
    referenceSpeed: lidSpeed,
    referenceLength: 1,
    reynolds,
  });
}
export function taylorGreenVelocity(x, y, time = 0, viscosity = 0.01) {
  const decay = Math.exp(-2 * viscosity * time);
  return [
    Math.sin(x) * Math.cos(y) * decay,
    -Math.cos(x) * Math.sin(y) * decay,
  ];
}
export function taylorGreenVorticity(x, y, time = 0, viscosity = 0.01) {
  const decay = Math.exp(-2 * viscosity * time);
  return 2 * Math.sin(x) * Math.sin(y) * decay;
}
export function taylorGreenPressure(x, y, time = 0, viscosity = 0.01, density = 1) {
  const decay = Math.exp(-4 * viscosity * time);
  return density * 0.25 * (Math.cos(2 * x) + Math.cos(2 * y)) * decay;
}
