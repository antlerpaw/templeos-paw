export * from "./grid.mjs";
export * from "./sdf.mjs";
export * from "./boundaries.mjs";
export * from "./poisson.mjs";
export * from "./advection.mjs";
export * from "./solver.mjs";
export * from "./lbm.mjs";
export * from "./diagnostics.mjs";
export * from "./export.mjs";
export * from "./particles.mjs";
import { NavierStokesSolver, createCavitySolver } from "./solver.mjs";
import { BoundaryConditions, channelBoundaries, periodicBoundaries, rayleighBenardBoundaries, windTunnelBoundaries } from "./boundaries.mjs";
import { circleObstacle, nacaObstacle, rectangleObstacle } from "./sdf.mjs";
import { createCylinderWakeSolver, createPoiseuilleSolver, initializePoiseuilleProfile } from "./diagnostics.mjs";
export const CAD5_VERSION = "run14-cad5-1.0.0";
export const CAD5_FEATURES = Object.freeze([
  "mac-staggered-grid",
  "pressure-projection",
  "jacobi-gauss-seidel-sor-cg-multigrid",
  "semi-lagrangian-advection",
  "maccormack-advection",
  "explicit-diffusion",
  "no-slip-inflow-outflow-periodic-lid-boundaries",
  "sdf-obstacles-circle-rectangle-naca",
  "drag-lift-forces",
  "vorticity-streamfunction-q-criterion",
  "passive-scalar-smoke",
  "temperature-buoyancy",
  "smagorinsky-les",
  "lbm-d2q9-bgk-bounce-back-zou-he",
  "lid-driven-cavity-validation",
  "poiseuille-validation",
  "cylinder-wake-strouhal",
  "csv-ppm-pgm-vtk-json-svg-ascii-export",
  "tracer-particles-streamlines",
  "adaptive-cfl-timestep",
]);
export function createSolverPreset(name, options = {}) {
  if (name === "cavity") {
    return createCavitySolver(options);
  }
  if (name === "poiseuille") {
    const solver = createPoiseuilleSolver(options);
    if (options.initializeAnalytic !== false) {
      initializePoiseuilleProfile(solver);
    }
    return solver;
  }
  if (name === "cylinder") {
    return createCylinderWakeSolver(options);
  }
  if (name === "channel") {
    const speed = options.speed ?? 1;
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 96,
      ny: options.ny ?? 32,
      lx: options.lx ?? 4,
      ly: options.ly ?? 1,
      boundaries: channelBoundaries(speed, options.profile ?? "parabolic"),
      referenceSpeed: speed,
      referenceLength: options.ly ?? 1,
      reynolds: options.reynolds ?? 200,
      viscosity: options.viscosity,
    });
    solver.grid.setUniformVelocity(speed * 0.5, 0);
    solver.bc.apply(solver.grid);
    return solver;
  }
  if (name === "wind-tunnel") {
    const speed = options.speed ?? 1;
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 128,
      ny: options.ny ?? 64,
      lx: options.lx ?? 6,
      ly: options.ly ?? 3,
      boundaries: windTunnelBoundaries(speed),
      referenceSpeed: speed,
      referenceLength: options.referenceLength ?? 0.4,
      reynolds: options.reynolds ?? 500,
    });
    if (options.airfoil !== false) {
      solver.addObstacle(nacaObstacle(
        options.nacaCode ?? "2412",
        options.cx ?? 1.8,
        options.cy ?? 1.5,
        options.chord ?? 0.8,
        options.angle ?? 0.08,
      ));
    }
    solver.grid.setUniformVelocity(speed, 0);
    solver.bc.apply(solver.grid);
    return solver;
  }
  if (name === "taylor-green") {
    const size = options.size ?? 2 * Math.PI;
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 48,
      ny: options.ny ?? 48,
      lx: size,
      ly: size,
      boundaries: periodicBoundaries(),
      viscosity: options.viscosity ?? 0.01,
      referenceSpeed: 1,
      referenceLength: 1,
    });
    solver.grid.setVelocityFromFunction((x, y) => [
      Math.sin(x) * Math.cos(y),
      -Math.cos(x) * Math.sin(y),
    ]);
    solver.bc.apply(solver.grid);
    return solver;
  }
  if (name === "rayleigh-benard") {
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 64,
      ny: options.ny ?? 32,
      lx: options.lx ?? 2,
      ly: options.ly ?? 1,
      boundaries: rayleighBenardBoundaries(1, 0),
      viscosity: options.viscosity ?? 0.02,
      temperatureDiffusivity: options.temperatureDiffusivity ?? 0.02,
      buoyancyCoefficient: options.buoyancyCoefficient ?? 2,
      referenceTemperature: 0.5,
      referenceSpeed: 1,
      referenceLength: 1,
    });
    solver.grid.setTemperatureFromFunction((x, y) => {
      const base = 1 - y / solver.grid.ly;
      const perturbation = 0.02 * Math.sin(4 * Math.PI * x / solver.grid.lx) * Math.sin(Math.PI * y / solver.grid.ly);
      return base + perturbation;
    });
    solver.bc.applyTemperatureBoundaries(solver.grid);
    return solver;
  }
  if (name === "smoke") {
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 64,
      ny: options.ny ?? 64,
      lx: options.lx ?? 1,
      ly: options.ly ?? 1,
      boundaries: new BoundaryConditions({
        left: { type: "no-slip" },
        right: { type: "no-slip" },
        bottom: { type: "inflow", v: options.inflowSpeed ?? 0.4, dye: 1 },
        top: { type: "outflow" },
      }),
      viscosity: options.viscosity ?? 0.005,
      dyeDiffusivity: options.dyeDiffusivity ?? 0.001,
      temperatureDiffusivity: options.temperatureDiffusivity ?? 0.001,
      buoyancyCoefficient: options.buoyancyCoefficient ?? 0.5,
      referenceTemperature: 0,
    });
    solver.addDyeSource(0.5, 0.08, 0.05, options.dyeRate ?? 2);
    solver.addTemperatureSource(0.5, 0.08, 0.05, options.temperatureRate ?? 1);
    if (options.obstacle) {
      solver.addObstacle(circleObstacle(0.5, 0.55, 0.12));
    }
    return solver;
  }
  if (name === "backward-step") {
    const speed = options.speed ?? 1;
    const solver = new NavierStokesSolver({
      nx: options.nx ?? 96,
      ny: options.ny ?? 32,
      lx: options.lx ?? 4,
      ly: options.ly ?? 1,
      boundaries: channelBoundaries(speed, "parabolic"),
      referenceSpeed: speed,
      referenceLength: 0.5,
      reynolds: options.reynolds ?? 200,
    });
    solver.addObstacle(rectangleObstacle(0.5, 0.25, 1, 0.5));
    solver.grid.setUniformVelocity(speed * 0.4, 0);
    solver.bc.apply(solver.grid);
    return solver;
  }
  throw new RangeError("unknown cad5 preset " + name);
}
export function listPresets() {
  return [
    "cavity",
    "poiseuille",
    "cylinder",
    "channel",
    "wind-tunnel",
    "taylor-green",
    "rayleigh-benard",
    "smoke",
    "backward-step",
  ];
}
export function cad5Info() {
  return {
    version: CAD5_VERSION,
    features: [...CAD5_FEATURES],
    presets: listPresets(),
    solvers: ["navier-stokes-mac", "lattice-boltzmann-d2q9"],
    poissonMethods: ["jacobi", "gauss-seidel", "sor", "cg", "multigrid"],
    exportFormats: ["csv", "ppm", "pgm", "vtk", "json", "svg", "ascii"],
  };
}
