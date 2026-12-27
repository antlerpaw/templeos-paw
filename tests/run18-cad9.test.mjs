import { test } from "node:test";
import assert from "node:assert/strict";
import * as cad9 from "../src/cad9/index.mjs";

const steel = cad9.steelGrade("S355");
const approx = (actual, expected, relTol = 1e-6, msg = "") => {
  const err =
    expected === 0
      ? Math.abs(actual)
      : Math.abs(actual - expected) / Math.abs(expected);
  assert.ok(err <= relTol, `${msg} actual=${actual} expected=${expected} relErr=${err}`);
};

// ---------- linalg ----------
test("dense solve, inverse, determinant", () => {
  const a = [[2, 1], [1, 3]];
  const x = cad9.solveDense(a, [5, 10]);
  approx(x[0], 1, 1e-12);
  approx(x[1], 3, 1e-12);
  approx(cad9.determinant(a), 5, 1e-12);
  const inv = cad9.inverse(a);
  approx(inv[0][0], 0.6, 1e-12);
  approx(inv[1][1], 0.4, 1e-12);
});

test("cholesky and LDLT solvers agree", () => {
  const a = [[4, 1, 0], [1, 3, 1], [0, 1, 2]];
  const b = [1, 2, 3];
  const x1 = cad9.solveSPD(a, b);
  const x2 = cad9.ldltSolve(cad9.ldltFactor(a), b);
  x1.forEach((v, i) => approx(v, x2[i], 1e-12));
  const residual = cad9.matVec(a, x1);
  residual.forEach((v, i) => approx(v, b[i], 1e-12));
  assert.throws(() => cad9.cholesky([[1, 2], [2, 1]]), /positive definite/);
});

test("jacobi eigen and generalized eigen", () => {
  const eig = cad9.jacobiEigen([[2, 1], [1, 2]]);
  approx(eig.values[0], 1, 1e-10);
  approx(eig.values[1], 3, 1e-10);
  const gen = cad9.generalizedEigen([[2, 0], [0, 8]], [[1, 0], [0, 2]]);
  approx(gen.values[0], 2, 1e-10);
  approx(gen.values[1], 4, 1e-10);
  const power = cad9.powerIteration([[2, 1], [1, 2]]);
  approx(power.value, 3, 1e-8);
});

test("sparse CSR, PCG, RCM ordering", () => {
  const n = 60;
  const triplets = [];
  for (let i = 0; i < n; i++) {
    triplets.push([i, i, 4]);
    if (i > 0) triplets.push([i, i - 1, -1]);
    if (i < n - 1) triplets.push([i, i + 1, -1]);
  }
  const sparse = cad9.SparseMatrix.fromTriplets(n, n, triplets);
  assert.equal(sparse.nnz, 3 * n - 2);
  const b = new Array(n).fill(1);
  const pcg = cad9.pcgSolve(sparse, b);
  assert.ok(pcg.converged);
  const dense = cad9.solveDense(sparse.toDense(), b);
  pcg.x.forEach((v, i) => approx(v, dense[i], 1e-7));
  const order = cad9.rcmOrdering(sparse);
  assert.equal(new Set(order).size, n);
  assert.ok(cad9.bandwidth(cad9.permuteSparse(sparse, order)) <= 2);
});

// ---------- materials ----------
test("steel, concrete, timber material models", () => {
  assert.equal(cad9.steelGrade("S355").fy, 355e6);
  assert.ok(cad9.steelGrade("S355", 0.05).fy < 355e6);
  const conc = cad9.concreteClass("C30/37");
  approx(conc.fcm, 38e6, 1e-12);
  assert.ok(conc.Ecm > 30e9 && conc.Ecm < 35e9);
  approx(cad9.concreteDesignStrength(conc), (0.85 * 30e6) / 1.5, 1e-12);
  approx(cad9.concreteStress(conc, conc.epsC2), cad9.concreteDesignStrength(conc), 1e-9);
  assert.equal(cad9.concreteStress(conc, conc.epsCu2 * 2), 0);
  const phi = cad9.creepCoefficient(conc, { tDays: 36500, t0Days: 28 });
  assert.ok(phi > 1 && phi < 3.5, `phi=${phi}`);
  const epsSh = cad9.shrinkageStrain(conc);
  assert.ok(epsSh < 0 && epsSh > -0.001, `epsSh=${epsSh}`);
  const timber = cad9.timberClass("C24");
  assert.equal(timber.fmK, 24e6);
  assert.equal(cad9.timberKmod("medium", 1), 0.8);
  assert.equal(cad9.timberKdef(2), 0.8);
  assert.equal(cad9.rebarSteel("B500B").fyd, 500e6 / 1.15);
  assert.throws(() => cad9.steelGrade("S999"));
});

// ---------- sections ----------
test("section properties vs closed form", () => {
  const rect = cad9.rectSection(0.2, 0.4);
  approx(rect.A, 0.08, 1e-12);
  approx(rect.Ix, (0.2 * 0.064) / 12, 1e-12);
  approx(rect.WplX, (0.2 * 0.16) / 4, 1e-12);
  const chs = cad9.chsSection(0.2, 0.01);
  approx(chs.A, (Math.PI / 4) * (0.04 - 0.0324), 1e-12);
  const poly = cad9.polygonSection([[0, 0], [0.2, 0], [0.2, 0.4], [0, 0.4]]);
  approx(poly.A, 0.08, 1e-12);
  approx(poly.Ix, rect.Ix, 1e-9);
  approx(poly.cx, 0.1, 1e-12);
  const built = cad9.builtUpSection([
    { b: 0.2, h: 0.02, x: 0, y: 0.19 },
    { b: 0.01, h: 0.36, x: 0, y: 0 },
    { b: 0.2, h: 0.02, x: 0, y: -0.19 },
  ]);
  const isec = cad9.iSection(0.4, 0.2, 0.01, 0.02);
  approx(built.Ix, isec.Ix, 1e-9);
  approx(built.A, isec.A, 1e-12);
});

test("steel catalogue sanity and classification", () => {
  const ipe300 = cad9.steelSection("IPE300");
  // Catalogue Ix = 8356 cm4 with fillets; three-rectangle model is a bit low.
  assert.ok(ipe300.Ix * 1e8 > 7500 && ipe300.Ix * 1e8 < 8356);
  assert.ok(ipe300.massPerM > 38 && ipe300.massPerM < 42.2);
  assert.ok(cad9.listSteelSections("IPE").length >= 18);
  assert.ok(cad9.listSteelSections("HEB").length >= 18);
  assert.ok(Object.keys(cad9.STEEL_CATALOG).length > 300);
  const cls = cad9.classifyISection(ipe300, 355e6);
  assert.equal(cls.class, 1);
  const lightest = cad9.lightestSection((s) => s.WplX >= 600e-6, "IPE");
  assert.ok(lightest.WplX >= 600e-6);
  assert.equal(cad9.classifyCHS(cad9.steelSection("CHS88.9x5"), 355e6).class, 1);
  assert.throws(() => cad9.steelSection("IPE999"));
});

test("composite and concrete sections", () => {
  const comp = cad9.compositeSection(cad9.steelSection("IPE300"), 2.0, 0.12, 6);
  assert.ok(comp.Ix > cad9.steelSection("IPE300").Ix * 2);
  const tee = cad9.concreteTee(1.2, 0.15, 0.3, 0.6);
  assert.ok(tee.A > 0.3);
  assert.equal(cad9.timberSection("T120x200").h, 0.2);
});

// ---------- analytical validation ----------
test("all analytical benchmarks pass", () => {
  const report = cad9.runAllBenchmarks();
  assert.equal(report.allPass, true, cad9.benchmarkReport());
  assert.ok(report.total >= 30);
});

// ---------- frame analysis ----------
test("portal frame equilibrium and sway", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.portalFrame({ span: 6, height: 4, columnProps: col, beamProps: beam });
  const lc = model.loadCase("combo");
  lc.addElement("BEAM", { wy: -15000 });
  lc.addNodal("B", { ux: 12000 });
  const result = model.solve("combo");
  approx(result.equilibrium.residual.fx, 0, 1e-6);
  assert.ok(Math.abs(result.equilibrium.residual.fy) < 1e-6);
  assert.ok(result.displacements.get("B").ux > 0);
  assert.ok(result.elementResults.get("BEAM").maxAbsM > 30000);
});

test("hinged beam ends in portal give simply-supported moment", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.portalFrame({ span: 6, height: 4, columnProps: col, beamProps: beam });
  model.elements.get("BEAM").releases = [2, 5];
  const lc = model.loadCase("g");
  lc.addElement("BEAM", { wy: -10000 });
  const result = model.solve("g");
  const samples = result.elementResults.get("BEAM").sample(5);
  approx(samples[0].M, 0, 1e-6);
  approx(samples[2].M, (10000 * 36) / 8, 1e-6);
  approx(samples[4].M, 0, 1e-6);
});

test("mechanism detection", () => {
  const props = cad9.elementProps(cad9.steelSection("IPE200"), steel);
  const model = new cad9.StructuralModel({ kind: "frame2d" });
  model.addNode("A", 0, 0);
  model.addNode("B", 3, 0);
  model.addElement({ id: "E", type: "frame", n1: "A", n2: "B", props });
  const lc = model.loadCase("x");
  lc.addNodal("B", { uy: -1000 });
  assert.throws(() => model.solve("x"), /mechanism|singular/);
});

test("multi-storey frame: dense vs PCG, bracing stiffens", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const make = (bracing) => {
    const model = cad9.multiStoreyFrame({
      bays: [6, 6],
      storeys: [3.5, 3.5, 3.5],
      columnProps: col,
      beamProps: beam,
      bracing,
      bracingProps: cad9.elementProps(cad9.steelSection("CHS139.7x5"), steel),
    });
    const lc = model.loadCase("wind");
    lc.addNodal(model.nodeId(0, 3), { ux: 30000 });
    lc.addNodal(model.nodeId(0, 2), { ux: 20000 });
    return model;
  };
  const plain = make(false);
  const dense = plain.solve("wind");
  const pcg = plain.solve("wind", { solver: "pcg" });
  approx(
    pcg.displacements.get(plain.nodeId(0, 3)).ux,
    dense.displacements.get(plain.nodeId(0, 3)).ux,
    1e-7,
  );
  const braced = make(true).solve("wind");
  assert.ok(
    braced.displacements.get(plain.nodeId(0, 3)).ux <
      dense.displacements.get(plain.nodeId(0, 3)).ux,
  );
});

test("load combinations and envelope superposition", () => {
  const props = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.beamModel([6, 6], props);
  const g = model.loadCase("G");
  const q = model.loadCase("Q");
  for (const span of model.beamSpanElements)
    for (const id of span) g.addElement(id, { wy: -8000 });
  for (const id of model.beamSpanElements[0]) q.addElement(id, { wy: -12000 });
  const rg = model.solve("G");
  const rq = model.solve("Q");
  const combo = cad9.combineResults([
    { result: rg, factor: 1.35 },
    { result: rq, factor: 1.5 },
  ]);
  const direct = model.loadCase("direct");
  for (const span of model.beamSpanElements)
    for (const id of span) direct.addElement(id, { wy: -1.35 * 8000 });
  for (const id of model.beamSpanElements[0]) direct.addElement(id, { wy: -1.5 * 12000 });
  const rd = model.solve("direct");
  approx(
    combo.displacements.get("N0_1").uy,
    rd.displacements.get("N0_1").uy,
    1e-9,
  );
  const env = cad9.envelopeResults([rg, rq, combo]);
  assert.ok(env.elementEnvelope.get("B0_1").mMax >= rg.elementResults.get("B0_1").maxAbsM);
});

test("P-delta amplifies sway and buckling factor is consistent", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.portalFrame({ span: 6, height: 4, columnProps: col, beamProps: beam });
  const lc = model.loadCase("combo");
  lc.addNodal("B", { ux: 10000, uy: -800000 });
  lc.addNodal("C", { uy: -800000 });
  const linear = model.solve("combo");
  const pDelta = model.solve("combo", { pDelta: true });
  assert.ok(pDelta.pDelta.converged);
  const amplification =
    pDelta.displacements.get("B").ux / linear.displacements.get("B").ux;
  assert.ok(amplification > 1.05 && amplification < 1.3, `amp=${amplification}`);
  const buckling = model.bucklingAnalysis("combo");
  assert.ok(buckling.criticalFactor > 5 && buckling.criticalFactor < 12);
  // 1/(1-1/lambda) should roughly match the P-delta amplification.
  approx(amplification, 1 / (1 - 1 / buckling.criticalFactor), 0.15);
});

test("self weight and triangular loads", () => {
  const props = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.beamModel([6], props);
  const lc = model.loadCase("sw");
  cad9.applySelfWeight(model, lc);
  const result = model.solve("sw");
  const w = props.density * props.A * 9.81;
  approx(result.reactions.get("N0").uy, (w * 6) / 2, 1e-9);
  const model2 = cad9.beamModel([6], props);
  const lc2 = model2.loadCase("tri");
  lc2.addElement("B0_1", { wy2: -12000 });
  const r2 = model2.solve("tri");
  // Triangular load, zero at left: R_left = wL/6, R_right = wL/3.
  approx(r2.reactions.get("N0").uy, (12000 * 6) / 6, 1e-9);
  approx(r2.reactions.get("N0_1").uy, (12000 * 6) / 3, 1e-9);
});

test("springs and Winkler beam", () => {
  const props = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.cantileverModel(3, props);
  model.addSpring(model.tipNode, { uy: 1e7 });
  const lc = model.loadCase("tip");
  lc.addNodal(model.tipNode, { uy: -10000 });
  const withSpring = model.solve("tip").displacements.get(model.tipNode).uy;
  const bare = cad9.cantileverModel(3, props);
  bare.loadCase("tip").addNodal(bare.tipNode, { uy: -10000 });
  const without = bare.solve("tip").displacements.get(bare.tipNode).uy;
  assert.ok(Math.abs(withSpring) < Math.abs(without));
  const kWinkler = cad9.winklerBeamStiffness(props, 2, 30e6, 0.5);
  const kPlain = cad9.frame2dLocalStiffness(props, 2);
  assert.ok(kWinkler[1][1] > kPlain[1][1]);
});

test("arch and dome builders solve", () => {
  const props = cad9.elementProps(cad9.steelSection("CHS219.1x8"), steel);
  const arch = cad9.archModel({ span: 20, rise: 4, segments: 16, props });
  const lc = arch.loadCase("g");
  for (let i = 1; i < 16; i++) lc.addNodal(`A${i}`, { uy: -5000 });
  const archResult = arch.solve("g");
  assert.ok(Math.abs(archResult.equilibrium.residual.fy) < 1e-6);
  assert.ok(archResult.reactions.get("A0").ux > 0);
  const dome = cad9.domeTruss({ radius: 10, rings: 3, sectors: 8, props });
  const dlc = dome.loadCase("g");
  dlc.addNodal("APEX", { uz: -20000 });
  const domeResult = dome.solve("g");
  assert.ok(domeResult.displacements.get("APEX").uz < 0);
});

// ---------- 3D ----------
test("3D building frame analysis and modal", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.building3d({
    baysX: [6, 6],
    baysY: [6],
    storeys: [3.5, 3.5],
    columnProps: col,
    beamProps: beam,
  });
  const lc = model.loadCase("G");
  lc.addNodal(model.nodeId(1, 1, 2), { uz: -100000 });
  lc.addNodal(model.nodeId(0, 0, 2), { ux: 20000 });
  const result = model.solve("G");
  assert.ok(Math.abs(result.equilibrium.residual.fx) < 1e-6);
  assert.ok(Math.abs(result.equilibrium.residual.fz) < 1e-6);
  assert.ok(result.displacements.get(model.nodeId(1, 1, 2)).uz < 0);
  const modal = model.modalAnalysis({ modes: 6 });
  assert.ok(modal.modes[0].frequencyHz > 0.5 && modal.modes[0].frequencyHz < 10);
  for (let i = 1; i < modal.modes.length; i++)
    assert.ok(modal.modes[i].frequencyHz >= modal.modes[i - 1].frequencyHz);
  const participation = model.participationFactors(modal, "ux");
  const massSum = participation.reduce((s, p) => s + p.massRatio, 0);
  assert.ok(massSum > 0.5 && massSum <= 1.001, `massSum=${massSum}`);
});

test("3D cantilever torsion and biaxial bending", () => {
  const props = cad9.elementProps(cad9.steelSection("CHS219.1x8"), steel);
  const model = new cad9.StructuralModel({ kind: "frame3d" });
  model.addNode("A", 0, 0, 0);
  model.addNode("B", 3, 0, 0);
  model.addElement({ id: "E", type: "frame", n1: "A", n2: "B", props });
  model.addSupport("A", "fixed");
  const lc = model.loadCase("torsion");
  lc.addNodal("B", { rx: 5000, uz: -10000 });
  const result = model.solve("torsion");
  const twist = result.displacements.get("B").rx;
  approx(twist, (5000 * 3) / (props.G * props.J), 1e-9);
  const tipZ = result.displacements.get("B").uz;
  approx(tipZ, (-10000 * 27) / (3 * props.E * props.Iz), 1e-9);
});

test("response spectrum analysis", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.building3d({
    baysX: [6],
    baysY: [6],
    storeys: [3.5, 3.5, 3.5],
    columnProps: col,
    beamProps: beam,
  });
  const spectrum = cad9.designSpectrum(1.2, "B", 3);
  assert.ok(spectrum(0.3) > spectrum(1.5));
  const result = model.spectralAnalysis({ direction: "ux", spectrum, modes: 9 });
  assert.ok(result.baseShearSRSS > 0);
  assert.ok(result.displacements.get(model.nodeId(0, 0, 3)).ux > 0);
  const srss = model.spectralAnalysis({
    direction: "ux",
    spectrum,
    modes: 9,
    combination: "SRSS",
  });
  assert.ok(srss.displacements.get(model.nodeId(0, 0, 3)).ux > 0);
});

test("Newmark time history oscillates after impulse", () => {
  const props = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.cantileverModel(3, props, 2);
  model.addNodalMass(model.tipNode, 2000);
  const th = model.timeHistory({
    dt: 0.002,
    steps: 500,
    loadFn: (t) => new Map([[model.tipNode, { uy: t < 0.01 ? -10000 : 0 }]]),
  });
  const tipIdx = th.freeDofs.indexOf(2 * 3 + 1);
  const tipHistory = th.history.map((h) => h.u[tipIdx]);
  const maxAbs = Math.max(...tipHistory.map(Math.abs));
  assert.ok(maxAbs > 0.0005 && maxAbs < 0.05, `maxAbs=${maxAbs}`);
  const signChanges = tipHistory.filter(
    (v, i) => i > 0 && Math.sign(v) !== Math.sign(tipHistory[i - 1]) && v !== 0,
  ).length;
  assert.ok(signChanges >= 2, `signChanges=${signChanges}`);
});

// ---------- loads ----------
test("EC0 combinations", () => {
  const actions = [
    { name: "G", type: "G" },
    { name: "Q", type: "Q", category: "B" },
    { name: "W", type: "Q", category: "wind" },
  ];
  const uls = cad9.ulsCombinations(actions);
  const ulsQ = uls.find((c) => c.name === "ULS-Q");
  approx(ulsQ.factors.G, 1.35, 1e-12);
  approx(ulsQ.factors.Q, 1.5, 1e-12);
  approx(ulsQ.factors.W, 1.5 * 0.6, 1e-12);
  const ulsW = uls.find((c) => c.name === "ULS-W");
  approx(ulsW.factors.Q, 1.5 * 0.7, 1e-12);
  const sls = cad9.slsCombinations(actions);
  assert.ok(sls.some((c) => c.name === "SLS-quasi-permanent"));
  const quasi = sls.find((c) => c.name === "SLS-quasi-permanent");
  approx(quasi.factors.Q, 0.3, 1e-12);
  approx(quasi.factors.W, 0, 1e-12);
});

test("wind, snow, seismic action models", () => {
  const wind10 = cad9.windPeakPressure(25, 10, "II");
  const wind30 = cad9.windPeakPressure(25, 30, "II");
  assert.ok(wind30.qp > wind10.qp);
  assert.ok(wind10.qp > 600 && wind10.qp < 1400, `qp=${wind10.qp}`);
  assert.ok(cad9.windPeakPressure(25, 10, "IV").qp < wind10.qp);
  approx(cad9.snowLoadOnRoof(1200, { pitchDeg: 0 }).s, 960, 1e-12);
  approx(cad9.snowLoadOnRoof(1200, { pitchDeg: 60 }).s, 0, 1e-12);
  const spectrum = cad9.elasticSpectrum(1.0, "B");
  approx(spectrum(0.3), 1.0 * 1.2 * 2.5, 1e-9);
  assert.ok(spectrum(1.0) < spectrum(0.3));
  approx(cad9.approximatePeriod(10), 0.05 * Math.pow(10, 0.75), 1e-12);
  const distribution = cad9.lateralForceDistribution(100000, [
    { mass: 1000, z: 3 },
    { mass: 1000, z: 6 },
  ]);
  approx(distribution[0].force + distribution[1].force, 100000, 1e-9);
  approx(distribution[1].force, 2 * distribution[0].force, 1e-9);
});

test("earth pressure and influence lines", () => {
  const { ka, kp, k0 } = cad9.earthPressureCoefficients(30);
  approx(ka, 1 / 3, 1e-9);
  approx(kp, 3, 1e-9);
  approx(k0, 0.5, 1e-9);
  approx(cad9.influenceOrdinateSSBeam(3, 3, 6, "moment"), 1.5, 1e-12);
  approx(cad9.influenceOrdinateSSBeam(0, 2, 6, "reactionA"), 2 / 3, 1e-12);
  const patterns = cad9.patternLoadCases([6, 6, 6]);
  assert.ok(patterns.length >= 5);
});

// ---------- design ----------
test("steel member checks", () => {
  const sec = cad9.steelSection("IPE300");
  const tension = cad9.steelTensionResistance(sec, steel);
  approx(tension.nRd, sec.A * 355e6, 1e-9);
  const compShort = cad9.steelCompressionResistance(sec, steel, { lCr: 0.5 });
  const compLong = cad9.steelCompressionResistance(sec, steel, { lCr: 6 });
  assert.ok(compLong.nBRd < compShort.nBRd);
  assert.ok(compShort.nBRd <= compShort.squashLoad);
  const ltbShort = cad9.steelLTBResistance(sec, steel, 2);
  const ltbLong = cad9.steelLTBResistance(sec, steel, 8);
  assert.ok(ltbLong.mBRd < ltbShort.mBRd);
  assert.ok(ltbShort.chiLTMod <= 1);
  const check = cad9.steelMemberCheck(
    sec,
    steel,
    { N: -200e3, M: 80e3, V: 50e3 },
    { lCr: 3, lLT: 3 },
  );
  assert.ok(check.governing.utilisation > 0.3 && check.governing.utilisation < 1.5);
  assert.equal(cad9.bucklingReduction(0.1, "b"), 1);
  assert.ok(cad9.bucklingReduction(1.0, "b") < cad9.bucklingReduction(0.5, "b"));
  const shear = cad9.steelShearResistance(sec, steel);
  approx(shear.vPlRd, (sec.AvZ * 355e6) / Math.sqrt(3), 1e-9);
});

test("RC beam and column design", () => {
  const conc = cad9.concreteClass("C30/37");
  const rebar = cad9.rebarSteel("B500B");
  const sec = cad9.concreteRect(0.3, 0.6);
  const beam = cad9.rcBeamFlexure(sec, conc, rebar);
  const required = beam.requiredSteel(200e3);
  assert.ok(required.as > beam.asMin);
  const capacity = beam.capacity(required.as);
  approx(capacity.mRd, 200e3, 0.03);
  assert.ok(capacity.ductile);
  const shear = cad9.rcBeamShear(sec, conc, rebar, { asLongitudinal: required.as });
  assert.ok(shear.vRdMax > shear.vRdC);
  const links = shear.linksRequired(150e3);
  assert.ok(links.spacing > 0.05 && links.spacing <= links.sMax);
  const column = cad9.rcColumnInteraction(cad9.concreteRect(0.4, 0.4), conc, rebar, {
    asTotal: 0.0032,
  });
  assert.ok(column.nRdMax > 2000e3);
  assert.ok(column.utilisation(1000e3, 50e3).utilisation < 1);
  assert.ok(column.utilisation(1000e3, 600e3).utilisation > 1);
  const punching = cad9.punchingShear({ vEd: 500e3, d: 0.2 });
  assert.ok(punching.u1 > punching.u0);
  assert.ok(punching.utilisation > 0);
  const crack = cad9.rcCrackWidth({ sigmaS: 250e6 });
  assert.ok(crack.wk > 0 && crack.wk < 0.001);
});

test("timber member checks", () => {
  const mat = cad9.timberClass("C24");
  const sec = cad9.timberSection("T120x200");
  const check = cad9.timberMemberCheck(
    sec,
    mat,
    { N: -20000, M: 8000, V: 5000 },
    { lCr: 2.5, lEff: 3 },
  );
  assert.ok(check.governing.utilisation > 0.2 && check.governing.utilisation < 2);
  const slender = cad9.timberMemberCheck(sec, mat, { N: -20000 }, { lCr: 6 });
  const stocky = cad9.timberMemberCheck(sec, mat, { N: -20000 }, { lCr: 1 });
  assert.ok(
    slender.checks.compression.utilisation > stocky.checks.compression.utilisation,
  );
  const creep = cad9.timberCreepDeflection(
    { permanent: 0.01, variable: 0.01 },
    { serviceClass: 2 },
  );
  assert.ok(creep.final > 0.02);
});

test("foundations and connections", () => {
  const factors = cad9.bearingCapacityFactors(30);
  approx(factors.nq, 18.4, 0.01);
  approx(factors.nc, 30.14, 0.01);
  const pad = cad9.padFoundationCheck({ B: 2, L: 2, N: 800e3, Mx: 100e3, H: 50e3 });
  assert.ok(pad.bearingUtilisation > 0 && pad.bearingUtilisation < 1);
  assert.ok(pad.fullContact);
  const eccentric = cad9.padFoundationCheck({ B: 2, L: 2, N: 800e3, Mx: 600e3 });
  assert.equal(eccentric.fullContact, false);
  const pile = cad9.pileCapacity({ diameter: 0.6, length: 10 });
  assert.ok(pile.rDesign > 0 && pile.rDesign < pile.rTotal);
  const group = cad9.pileGroupDistribution(
    [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: 1, y: 1 }],
    4000e3,
    400e3,
    0,
  );
  approx(group.reduce((s, p) => s + p.force, 0), 4000e3, 1e-9);
  assert.ok(Math.max(...group.map((p) => p.force)) > 1000e3);
  const bolt = cad9.boltShearResistance(0.02, "8.8");
  assert.ok(bolt.fvRd > 80e3 && bolt.fvRd < 120e3, `fvRd=${bolt.fvRd}`);
  const weld = cad9.weldResistance(0.005, 0.2, steel);
  assert.ok(weld.resistance > 100e3);
  const wall = cad9.retainingWallCheck({ height: 3, baseWidth: 2.2, wallWeight: 90000 });
  assert.ok(wall.slidingUtilisation > 0);
});

// ---------- export ----------
test("CSV, JSON round-trip, SVG, DXF, report", () => {
  const col = cad9.elementProps(cad9.steelSection("HEA240"), steel);
  const beam = cad9.elementProps(cad9.steelSection("IPE300"), steel);
  const model = cad9.multiStoreyFrame({
    bays: [6],
    storeys: [3.5, 3.5],
    columnProps: col,
    beamProps: beam,
  });
  const lc = model.loadCase("G");
  lc.addNodal(model.nodeId(0, 2), { ux: 15000 });
  cad9.applyUniformLoad(model, lc, 12000);
  const result = model.solve("G");
  assert.ok(cad9.displacementsCsv(model, result).startsWith("node,x,y,z"));
  assert.ok(cad9.reactionsCsv(model, result).includes("ux"));
  assert.ok(cad9.elementForcesCsv(model, result).includes("element"));
  const json = cad9.modelToJson(model);
  const restored = cad9.modelFromJson(json);
  const restoredResult = restored.solve("G");
  approx(
    restoredResult.displacements.get(model.nodeId(0, 2)).ux,
    result.displacements.get(model.nodeId(0, 2)).ux,
    1e-9,
  );
  const svg = cad9.structureSvg(model);
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
  assert.ok(cad9.deformedSvg(model, result).includes("polyline"));
  assert.ok(cad9.diagramSvg(model, result, "M").includes("polygon"));
  assert.ok(cad9.diagramSvg(model, result, "V").includes("V diagram"));
  assert.ok(cad9.structureDxf(model).includes("ENTITIES"));
  const report = cad9.textReport(model, result);
  assert.ok(report.includes("Equilibrium residual"));
  const modal = model.modalAnalysis({ modes: 3 });
  assert.ok(cad9.modalCsv(modal).includes("frequency_Hz"));
  assert.ok(cad9.modeShapeSvg(model, modal.modes[0]).includes("mode 1"));
});

test("truss builders: pratt, warren, parallel chord", () => {
  const props = cad9.elementProps(cad9.steelSection("SHS80x5"), steel);
  for (const type of ["pratt", "howe", "warren"]) {
    const model = cad9.roofTruss({ span: 12, height: 3, panels: 6, type, chordProps: props });
    const lc = model.loadCase("snow");
    for (const nodeId of model.topNodes.slice(1, -1)) lc.addNodal(nodeId, { uy: -6000 });
    const result = model.solve("snow");
    approx(
      result.reactions.get("B0").uy + result.reactions.get("B6").uy,
      30000,
      1e-9,
      type,
    );
    // Bottom chord in tension at midspan for a roof truss under gravity.
    assert.ok(result.elementResults.get("BC2").N > 0, type);
  }
  const parallel = cad9.parallelChordTruss({ span: 18, depth: 2, panels: 9, chordProps: props });
  const plc = parallel.loadCase("g");
  for (let i = 1; i < 9; i++) plc.addNodal(`T${i}`, { uy: -10000 });
  const presult = parallel.solve("g");
  assert.ok(presult.elementResults.get("BC4").N > 0);
  assert.ok(presult.elementResults.get("TC4").N < 0);
});
