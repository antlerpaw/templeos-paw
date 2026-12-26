import test from "node:test";
import assert from "node:assert/strict";
import * as cad5 from "../src/cad5/index.mjs";
function approx(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, (message ?? "") + " actual=" + actual + " expected=" + expected);
}
test("MAC staggered grid dimensions and face locations", () => {
  const grid = new cad5.MacGrid({ nx: 10, ny: 6, lx: 2, ly: 3 });
  assert.equal(grid.u.length, 11 * 6);
  assert.equal(grid.v.length, 10 * 7);
  assert.equal(grid.pressure.length, 60);
  approx(grid.dx, 0.2, 1e-12);
  approx(grid.dy, 0.5, 1e-12);
  approx(grid.uFaceX(3), 0.6, 1e-12);
  approx(grid.vFaceY(2), 1, 1e-12);
  approx(grid.cellCenterX(0), 0.1, 1e-12);
});
test("uniform flow has zero divergence and correct kinetic energy", () => {
  const grid = new cad5.MacGrid({ nx: 12, ny: 8 });
  grid.setUniformVelocity(0.7, -0.2);
  approx(grid.maxAbsDivergence(), 0, 1e-14);
  approx(grid.kineticEnergy(), 0.5 * (0.49 + 0.04), 1e-12);
  approx(grid.maxSpeed(), Math.sqrt(0.53), 1e-12);
});
test("pressure projection removes divergence from a random-like field", () => {
  const solver = cad5.createSolverPreset("taylor-green", { nx: 24, ny: 24 });
  solver.grid.setVelocityFromFunction((x, y) => [Math.sin(2 * x) * Math.cos(y), Math.cos(x) * Math.sin(3 * y)]);
  solver.bc.apply(solver.grid);
  const before = solver.grid.maxAbsDivergence();
  solver.project(0.01);
  assert.ok(before > 0.1);
  assert.ok(solver.grid.maxAbsDivergence() < 1e-7, String(solver.grid.maxAbsDivergence()));
});
test("Poisson CG solves manufactured Dirichlet problem accurately", () => {
  const grid = new cad5.MacGrid({ nx: 32, ny: 32 });
  const { rhs, exact } = cad5.manufacturedPoissonRhs(grid);
  const out = new Float64Array(grid.cellCount);
  const result = cad5.solvePoisson(grid, null, rhs, { method: "cg", mode: "dirichlet", out, tolerance: 1e-10 });
  const error = cad5.poissonError(grid, out, exact);
  assert.ok(result.converged);
  assert.ok(error.rms < 0.001, String(error.rms));
  assert.ok(error.max < 0.002);
});
test("Poisson Jacobi, Gauss-Seidel, SOR and multigrid all converge", () => {
  for (const method of ["jacobi", "gauss-seidel", "sor", "multigrid"]) {
    const grid = new cad5.MacGrid({ nx: 16, ny: 16 });
    const { rhs, exact } = cad5.manufacturedPoissonRhs(grid);
    const out = new Float64Array(grid.cellCount);
    const result = cad5.solvePoisson(grid, null, rhs, {
      method,
      mode: "dirichlet",
      out,
      tolerance: 1e-7,
      maxIterations: 8000,
    });
    assert.ok(result.relativeResidual < 1e-6, method + " " + result.relativeResidual);
    assert.ok(cad5.poissonError(grid, out, exact).rms < 0.005, method);
  }
});
test("multigrid needs fewer iterations than Gauss-Seidel on 32x32", () => {
  const counts = {};
  for (const method of ["gauss-seidel", "multigrid"]) {
    const grid = new cad5.MacGrid({ nx: 32, ny: 32 });
    const { rhs } = cad5.manufacturedPoissonRhs(grid);
    const out = new Float64Array(grid.cellCount);
    counts[method] = cad5.solvePoisson(grid, null, rhs, {
      method,
      mode: "dirichlet",
      out,
      tolerance: 1e-8,
      maxIterations: 5000,
    }).iterations;
  }
  assert.ok(counts.multigrid < counts["gauss-seidel"] / 10, JSON.stringify(counts));
});
test("SDF circle, rectangle and ellipse signs and normals", () => {
  assert.ok(cad5.sdfCircle(0.5, 0.5, 0.5, 0.5, 0.2) < 0);
  approx(cad5.sdfCircle(0.9, 0.5, 0.5, 0.5, 0.2), 0.2, 1e-12);
  assert.ok(cad5.sdfBox(0.5, 0.5, 0.5, 0.5, 0.2, 0.1) < 0);
  assert.ok(cad5.sdfBox(0.5, 0.9, 0.5, 0.5, 0.2, 0.1) > 0);
  assert.ok(cad5.sdfEllipse(0.5, 0.5, 0.5, 0.5, 0.3, 0.1) < 0);
  const circle = cad5.circleObstacle(0.5, 0.5, 0.2);
  const normal = circle.normal(0.7, 0.5);
  approx(normal[0], 1, 1e-4);
  approx(normal[1], 0, 1e-4);
  approx(circle.characteristicLength(), 0.4, 1e-12);
});
test("NACA airfoil parsing, thickness and rasterization", () => {
  const spec = cad5.parseNacaCode("2412");
  approx(spec.maxCamber, 0.02, 1e-12);
  approx(spec.camberPosition, 0.4, 1e-12);
  approx(spec.thicknessRatio, 0.12, 1e-12);
  assert.ok(cad5.nacaThickness(0.3, 0.12) > 0.05);
  approx(cad5.nacaThickness(0, 0.12), 0, 1e-12);
  const solver = new cad5.NavierStokesSolver({
    nx: 64,
    ny: 32,
    lx: 2,
    ly: 1,
    boundaries: cad5.windTunnelBoundaries(1),
    referenceLength: 0.8,
  });
  solver.addObstacle(cad5.nacaObstacle("2412", 1, 0.5, 0.8, 0.05));
  assert.ok(solver.grid.solidCellCount() > 10, String(solver.grid.solidCellCount()));
  assert.ok(solver.obstacles[0].contains(1, 0.52));
});
test("obstacle rasterization blocks velocity on solid faces", () => {
  const solver = cad5.createCylinderWakeSolver({ nx: 48, ny: 24, steps: 1 });
  assert.ok(solver.grid.solidCellCount() > 0);
  solver.grid.setUniformVelocity(1, 0.3);
  solver.grid.enforceSolidFaces();
  let maxSolidFaceU = 0;
  for (let j = 0; j < solver.grid.ny; j++) {
    for (let i = 0; i < solver.grid.nx; i++) {
      if (solver.grid.isSolid(i, j)) {
        maxSolidFaceU = Math.max(maxSolidFaceU, Math.abs(solver.grid.u[solver.grid.uIndex(i, j)]));
        maxSolidFaceU = Math.max(maxSolidFaceU, Math.abs(solver.grid.u[solver.grid.uIndex(i + 1, j)]));
      }
    }
  }
  assert.equal(maxSolidFaceU, 0);
});
test("boundary conditions: lid ghost, parabolic inflow, periodic sync", () => {
  const cavity = cad5.cavityBoundaries(2);
  const grid = new cad5.MacGrid({ nx: 8, ny: 8 });
  grid.u.fill(0.5);
  cavity.apply(grid);
  approx(cavity.ghostU(grid, 4, 8), 3.5, 1e-12);
  assert.equal(grid.v[grid.vIndex(4, 8)], 0);
  const channel = cad5.channelBoundaries(1, "parabolic");
  approx(channel.inflowSpeed(channel.left, 0.5, 1), 1.5, 1e-12);
  approx(channel.inflowSpeed(channel.left, 0, 1), 0, 1e-12);
  const periodic = cad5.periodicBoundaries();
  grid.setUniformVelocity(0.3, 0.4);
  periodic.apply(grid);
  assert.equal(grid.u[grid.uIndex(0, 3)], grid.u[grid.uIndex(grid.nx, 3)]);
  assert.equal(grid.v[grid.vIndex(3, 0)], grid.v[grid.vIndex(3, grid.ny)]);
  assert.throws(() => new cad5.BoundaryConditions({ left: "periodic" }), RangeError);
});
test("Poiseuille analytic formulas are mutually consistent", () => {
  const height = 2;
  const force = 0.3;
  const nu = 0.05;
  approx(cad5.poiseuilleAnalytic(0, height, force, nu), 0, 1e-14);
  approx(cad5.poiseuilleAnalytic(height, height, force, nu), 0, 1e-14);
  approx(cad5.poiseuilleAnalytic(1, height, force, nu), cad5.poiseuilleMaxVelocity(height, force, nu), 1e-12);
  approx(cad5.poiseuilleMeanVelocity(height, force, nu), 2 / 3 * cad5.poiseuilleMaxVelocity(height, force, nu), 1e-12);
  approx(cad5.poiseuilleFlowRate(height, force, nu), height * cad5.poiseuilleMeanVelocity(height, force, nu), 1e-12);
});
test("Poiseuille solver develops parabolic profile from rest", () => {
  const result = cad5.runPoiseuilleValidation({ nx: 8, ny: 20, steps: 300 });
  assert.ok(result.relativeRmsError < 0.08, String(result.relativeRmsError));
  assert.ok(result.numericMax > 0.85 * result.maxVelocity);
  assert.ok(result.profile[0].numeric < result.profile[10].numeric);
  assert.ok(result.divergence < 1e-7);
});
test("Poiseuille analytic profile is a discrete steady state", () => {
  const result = cad5.runPoiseuilleValidation({ nx: 8, ny: 24, steps: 40, initializeAnalytic: true });
  assert.ok(result.relativeRmsError < 0.01, String(result.relativeRmsError));
  approx(result.numericMax, result.maxVelocity, 0.02);
});
test("lid-driven cavity forms clockwise primary vortex", () => {
  const result = cad5.runCavityValidation({ nx: 20, ny: 20, steps: 120, reynolds: 100 });
  assert.ok(result.passed, JSON.stringify(result.vortex));
  assert.equal(result.vortex.rotation, "clockwise");
  assert.ok(result.vortex.x > 0.4 && result.vortex.x < 0.85);
  assert.ok(result.vortex.y > 0.5 && result.vortex.y < 0.95);
  assert.ok(result.nearTopU > 0.2);
  assert.ok(result.centerU < 0);
  assert.ok(result.divergence < 1e-7);
  const reference = cad5.ghiaCavityReference(100);
  approx(reference.vortexX, 0.6172, 1e-12);
});
test("Taylor-Green vortex decays and stays divergence free", () => {
  const solver = cad5.createSolverPreset("taylor-green", { nx: 32, ny: 32, viscosity: 0.01 });
  const ke0 = solver.grid.kineticEnergy();
  solver.run(15);
  assert.ok(solver.grid.kineticEnergy() < ke0);
  assert.ok(solver.grid.kineticEnergy() > 0.5 * ke0);
  assert.ok(solver.grid.maxAbsDivergence() < 1e-7);
  solver.computeVorticity();
  const stats = solver.grid.fieldStats(solver.grid.vorticity);
  assert.ok(stats.max > 0.5 && stats.min < -0.5);
});
test("passive dye blob advects downstream with MacCormack scalar", () => {
  const solver = new cad5.NavierStokesSolver({
    nx: 32,
    ny: 16,
    lx: 2,
    ly: 1,
    viscosity: 0.001,
    boundaries: cad5.periodicBoundaries(),
    scalarScheme: "maccormack",
  });
  solver.grid.setUniformVelocity(0.5, 0);
  solver.grid.addDyeBlob(0.4, 0.5, 0.1, 1);
  const centroid = () => {
    let sum = 0;
    let weighted = 0;
    for (let j = 0; j < solver.grid.ny; j++) {
      for (let i = 0; i < solver.grid.nx; i++) {
        const value = solver.grid.dye[solver.grid.cellIndex(i, j)];
        sum += value;
        weighted += value * solver.grid.cellCenterX(i);
      }
    }
    return weighted / sum;
  };
  const before = centroid();
  solver.run(20, 0.02);
  assert.ok(centroid() > before + 0.1, before + " -> " + centroid());
  assert.ok(solver.grid.dyeStats().max <= 1.0001);
  assert.ok(solver.grid.dyeStats().min >= -1e-9);
});
test("semi-Lagrangian velocity advection and scalar diffusion behave", () => {
  const grid = new cad5.MacGrid({ nx: 24, ny: 24 });
  const bc = cad5.periodicBoundaries();
  grid.setUniformVelocity(0.4, 0.1);
  cad5.advectVelocitySemiLagrangian(grid, bc, 0.05);
  approx(grid.centerU(12, 12), 0.4, 1e-9);
  grid.addDyeBlob(0.5, 0.5, 0.08, 1);
  const peakBefore = grid.dyeStats().max;
  const next = new Float64Array(grid.cellCount);
  for (let k = 0; k < 20; k++) {
    cad5.diffuseScalar(grid, bc, grid.dye, next, 0.001, 0.01);
    grid.dye.set(next);
  }
  assert.ok(grid.dyeStats().max < peakBefore);
  assert.ok(grid.totalDye() > 0);
});
test("MacCormack velocity advection remains stable in cavity", () => {
  const solver = cad5.createCavitySolver({ nx: 20, ny: 20, reynolds: 100, advectionScheme: "maccormack" });
  solver.run(40);
  assert.ok(Number.isFinite(solver.grid.maxSpeed()));
  assert.ok(solver.grid.maxSpeed() < 2);
  assert.ok(solver.grid.maxAbsDivergence() < 1e-6);
  assert.ok(solver.grid.kineticEnergy() > 0);
});
test("temperature buoyancy makes hot blob rise", () => {
  const solver = new cad5.NavierStokesSolver({
    nx: 20,
    ny: 20,
    viscosity: 0.02,
    buoyancyCoefficient: 3,
    referenceTemperature: 0,
    boundaries: cad5.cavityBoundaries(0),
  });
  solver.grid.addTemperatureBlob(0.5, 0.35, 0.12, 1);
  solver.run(25);
  assert.ok(solver.probe(0.5, 0.5).v > 0.05, String(solver.probe(0.5, 0.5).v));
  assert.ok(solver.grid.maxAbsDivergence() < 1e-7);
});
test("Smagorinsky LES produces non-negative eddy viscosity in shear", () => {
  const solver = cad5.createCavitySolver({ nx: 24, ny: 24, reynolds: 1000, smagorinsky: true });
  solver.run(30);
  assert.ok(solver.maxEddyViscosity() > 0);
  for (const value of solver.grid.eddyViscosity) {
    assert.ok(value >= 0 && Number.isFinite(value));
  }
  assert.ok(solver.grid.maxAbsDivergence() < 1e-6);
});
test("adaptive CFL timestep respects advective and diffusive limits", () => {
  const solver = cad5.createCavitySolver({ nx: 32, ny: 32, reynolds: 100 });
  solver.grid.setUniformVelocity(1, 0.5);
  solver.bc.apply(solver.grid);
  const dt = solver.computeDt();
  assert.ok(dt <= solver.advectiveDtLimit() + 1e-15);
  assert.ok(dt <= solver.diffusiveDtLimit() + 1e-15);
  assert.ok(solver.cflNumber(dt) <= solver.cfl + 1e-9);
  assert.equal(solver.computeDt(0.123), 0.123);
});
test("Reynolds number conversions", () => {
  approx(cad5.reynoldsNumber(1, 2, 0.5, 0.01), 100, 1e-12);
  approx(cad5.kinematicViscosityFromReynolds(1, 1, 100), 0.01, 1e-12);
  const solver = cad5.createCavitySolver({ nx: 8, ny: 8, reynolds: 400 });
  approx(solver.viscosity, 0.0025, 1e-12);
  approx(solver.reynolds, 400, 1e-9);
  solver.setReynolds(100);
  approx(solver.viscosity, 0.01, 1e-12);
});
test("cylinder wake gives positive drag and wake deficit", () => {
  const result = cad5.runCylinderWakeApproximation({ nx: 48, ny: 24, steps: 25, poissonTolerance: 1e-7 });
  assert.ok(result.forces.drag > 0);
  assert.ok(result.forces.dragCoefficient > 0.5 && result.forces.dragCoefficient < 3, String(result.forces.dragCoefficient));
  assert.ok(result.wakeDeficit > 0.1);
  assert.ok(result.divergence < 1e-5);
  assert.ok(result.expectedStrouhal > 0.15 && result.expectedStrouhal < 0.22);
});
test("Strouhal analysis recovers synthetic shedding frequency", () => {
  const times = [];
  const history = [];
  for (let k = 0; k < 400; k++) {
    const time = k * 0.05;
    times.push(time);
    history.push({ time, lift: Math.sin(2 * Math.PI * 0.8 * time), drag: 1.3 + 0.05 * Math.sin(4 * Math.PI * 0.8 * time) });
  }
  const analysis = cad5.analyseLiftHistory(history, 0.2, 1);
  approx(analysis.frequency, 0.8, 0.06);
  approx(analysis.strouhal, 0.16, 0.012);
  approx(cad5.strouhalNumber(0.8, 0.2, 1), 0.16, 1e-12);
  assert.equal(cad5.expectedStrouhal(10), 0);
  assert.ok(cad5.expectedCylinderDrag(100) > 1 && cad5.expectedCylinderDrag(100) < 1.6);
});
test("channel inflow and outflow mass fluxes balance", () => {
  const solver = cad5.createSolverPreset("channel", { nx: 48, ny: 16 });
  solver.run(30);
  const report = cad5.massConservationReport(solver);
  approx(report.inletFlowRate, 1, 0.01);
  approx(report.outletFlowRate, report.inletFlowRate, 0.01);
  approx(report.netMassFlux, 0, 0.01);
  assert.ok(report.maxAbsDivergence < 1e-8);
});
test("LBM equilibrium conserves density and momentum moments", () => {
  const equilibrium = cad5.equilibriumDistribution(1.2, 0.05, -0.03);
  let density = 0;
  let px = 0;
  let py = 0;
  for (let q = 0; q < 9; q++) {
    density += equilibrium[q];
    px += cad5.D2Q9_VELOCITIES[q][0] * equilibrium[q];
    py += cad5.D2Q9_VELOCITIES[q][1] * equilibrium[q];
  }
  approx(density, 1.2, 1e-12);
  approx(px, 1.2 * 0.05, 1e-12);
  approx(py, 1.2 * -0.03, 1e-12);
  approx(cad5.D2Q9_WEIGHTS.reduce((a, b) => a + b, 0), 1, 1e-14);
  approx(cad5.viscosityFromTau(0.8), 0.1, 1e-12);
  approx(cad5.tauFromViscosity(0.1), 0.8, 1e-12);
});
test("LBM periodic domain conserves mass and momentum", () => {
  const lbm = new cad5.LatticeBoltzmannSolver({
    nx: 24,
    ny: 16,
    tau: 0.8,
    periodicX: true,
    periodicY: true,
    initialUx: 0.04,
    initialUy: 0.01,
  });
  const mass0 = lbm.totalMass();
  const momentum0 = lbm.totalMomentum();
  lbm.run(60);
  approx(lbm.totalMass(), mass0, 1e-8);
  approx(lbm.totalMomentum().x, momentum0.x, 1e-8);
  approx(lbm.totalMomentum().y, momentum0.y, 1e-8);
});
test("LBM bounce-back obstacle blocks flow and exerts drag force", () => {
  const lbm = cad5.createLbmChannel({ nx: 64, ny: 32, inletVelocity: 0.05 });
  lbm.addCircleObstacle(20, 16, 6);
  lbm.run(250);
  assert.ok(lbm.solidCount() > 50);
  const inside = lbm.velocityAt(20, 16);
  approx(inside[0], 0, 1e-12);
  approx(inside[1], 0, 1e-12);
  assert.ok(lbm.lastForce.x > 0, String(lbm.lastForce.x));
  assert.ok(lbm.maxSpeed() > 0.05);
  assert.ok(lbm.diagnostics().densityMax < 1.3);
});
test("LBM body-force channel develops Poiseuille-like profile", () => {
  const lbm = new cad5.LatticeBoltzmannSolver({
    nx: 12,
    ny: 24,
    tau: 0.8,
    periodicX: true,
    bodyForceX: 0.0001,
  });
  lbm.run(1200);
  const center = lbm.velocityAt(6, 12)[0];
  const nearWall = lbm.velocityAt(6, 1)[0];
  const quarter = lbm.velocityAt(6, 6)[0];
  assert.ok(center > quarter && quarter > nearWall, [center, quarter, nearWall].join(","));
  assert.ok(center > 0.04 && center < 0.12);
  approx(lbm.velocityAt(6, 12)[1], 0, 1e-9);
});
test("LBM Zou-He inlet imposes velocity and outlet density", () => {
  const lbm = cad5.createLbmChannel({ nx: 48, ny: 20, inletVelocity: 0.05, outletDensity: 1 });
  lbm.run(120);
  lbm.computeMacroscopic();
  approx(lbm.uxField[lbm.index(0, 10)], 0.05, 0.01);
  approx(lbm.densityField[lbm.index(lbm.nx - 1, 10)], 1, 0.02);
});
test("export CSV contains header and one row per cell", () => {
  const solver = cad5.createCavitySolver({ nx: 8, ny: 6 });
  solver.run(2);
  const csv = cad5.exportCsv(solver.grid, solver);
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 1 + 48);
  assert.ok(lines[0].startsWith("x,y,i,j,solid,u,v,pressure"));
  assert.equal(lines[1].split(",").length, lines[0].split(",").length);
  const historyCsv = cad5.exportHistoryCsv(solver.history);
  assert.ok(historyCsv.startsWith("time,step,dt"));
});
test("export PPM and PGM headers and pixel counts", () => {
  const solver = cad5.createCavitySolver({ nx: 10, ny: 7 });
  solver.run(2);
  const ppm = cad5.exportPpm(solver.grid, solver, { field: "vorticity" });
  const ppmLines = ppm.trim().split("\n");
  assert.equal(ppmLines[0], "P3");
  assert.equal(ppmLines[1], "10 7");
  assert.equal(ppmLines[2], "255");
  assert.equal(ppmLines.length, 3 + 7);
  assert.equal(ppmLines[3].split(" ").length, 30);
  const pgm = cad5.exportPgm(solver.grid, solver, { field: "dye" });
  assert.ok(pgm.startsWith("P2\n10 7\n255\n"));
});
test("export VTK structured points with velocity and scalars", () => {
  const solver = cad5.createCavitySolver({ nx: 9, ny: 5 });
  solver.run(2);
  const vtk = cad5.exportVtk(solver.grid, solver);
  assert.ok(vtk.includes("# vtk DataFile Version 3.0"));
  assert.ok(vtk.includes("DATASET STRUCTURED_POINTS"));
  assert.ok(vtk.includes("DIMENSIONS 9 5 1"));
  assert.ok(vtk.includes("POINT_DATA 45"));
  assert.ok(vtk.includes("VECTORS velocity float"));
  assert.ok(vtk.includes("SCALARS pressure float 1"));
  assert.ok(vtk.includes("SCALARS solid float 1"));
});
test("ASCII visualization marks solids and respects downsampling", () => {
  const solver = cad5.createCylinderWakeSolver({ nx: 48, ny: 24 });
  solver.run(3);
  const ascii = cad5.asciiVisualization(solver.grid, solver, { field: "speed", columns: 48, rows: 24 });
  assert.ok(ascii.includes("#"));
  assert.ok(ascii.split("\n").length >= 24);
  const arrows = cad5.asciiVelocityArrows(solver.grid);
  assert.ok(arrows.includes(">") || arrows.includes("#"));
  const json = JSON.parse(cad5.exportJson(solver.grid, solver, { fields: ["u", "pressure"] }));
  assert.equal(json.nx, 48);
  assert.equal(json.fields.u.length, 48 * 24);
});
test("tracer particles and streamlines follow uniform flow", () => {
  const grid = new cad5.MacGrid({ nx: 20, ny: 10, lx: 2, ly: 1 });
  const bc = cad5.periodicBoundaries();
  grid.setUniformVelocity(0.5, 0);
  const particles = new cad5.TracerParticles();
  particles.add(0.2, 0.5);
  particles.add(0.2, 0.25);
  for (let k = 0; k < 10; k++) {
    particles.step(grid, bc, 0.1, "rk2");
  }
  approx(particles.particles[0].x, 0.7, 1e-9);
  approx(particles.particles[0].y, 0.5, 1e-9);
  assert.equal(particles.statistics().alive, 2);
  const line = cad5.streamline(grid, bc, 0.1, 0.5, { maxSteps: 20 });
  assert.ok(line.length > 5);
  assert.ok(line[line.length - 1][0] > line[0][0]);
});
test("streamfunction and Q-criterion fields are finite and signed", () => {
  const solver = cad5.createSolverPreset("taylor-green", { nx: 24, ny: 24 });
  const { field, solver: poisson } = solver.computeStreamfunction();
  assert.ok(poisson.relativeResidual < 1e-6);
  const stats = solver.grid.fieldStats(field);
  assert.ok(stats.max > 0 && stats.min < 0);
  const q = solver.qCriterionField();
  assert.ok(q.some((value) => value > 0));
  assert.ok(q.every((value) => Number.isFinite(value)));
  assert.ok(solver.enstrophy() > 0);
});
test("presets, smoke source and info registry", () => {
  assert.ok(cad5.listPresets().includes("cavity"));
  assert.ok(cad5.listPresets().includes("wind-tunnel"));
  assert.equal(cad5.cad5Info().solvers.length, 2);
  const smoke = cad5.createSolverPreset("smoke", { nx: 24, ny: 24, obstacle: true });
  smoke.run(25);
  assert.ok(smoke.grid.dyeStats().max > 0.1);
  assert.ok(smoke.grid.solidCellCount() > 0);
  assert.ok(smoke.grid.maxAbsDivergence() < 1e-7);
  const tunnel = cad5.createSolverPreset("wind-tunnel", { nx: 96, ny: 48 });
  assert.ok(tunnel.grid.solidCellCount() > 5);
  assert.throws(() => cad5.createSolverPreset("nope"), RangeError);
});
test("SVG contours export produces line segments for streamfunction", () => {
  const solver = cad5.createCavitySolver({ nx: 20, ny: 20 });
  solver.run(30);
  const svg = cad5.exportSvgContours(solver.grid, solver, { field: "streamfunction", levelCount: 6 });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("<line"));
  assert.ok(svg.trim().endsWith("</svg>"));
});
