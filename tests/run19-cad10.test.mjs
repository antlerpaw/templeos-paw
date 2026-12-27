import test from "node:test";
import assert from "node:assert/strict";
import * as g from "../src/cad10/index.mjs";
const close = (actual, expected, tol = 1e-6) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} != ${expected}`);
const rel = (actual, expected, tol = 0.01) => assert.ok(Math.abs(actual - expected) / Math.abs(expected) <= tol, `${actual} != ${expected}`);
test("USCS GW well graded gravel", () => {
  const r = g.classifyUSCS({ percentFines: 2, percentGravel: 70, percentSand: 28, cu: 8, cc: 2 });
  assert.equal(r.symbol, "GW");
});
test("USCS CH fat clay above A-line LL>=50", () => {
  const r = g.classifyUSCS({ percentFines: 90, percentGravel: 0, percentSand: 10, liquidLimit: 68, plasticLimit: 28 });
  assert.equal(r.symbol, "CH");
  close(r.plasticityIndex, 40);
});
test("USCS SC clayey sand fines>12", () => {
  const r = g.classifyUSCS({ percentFines: 25, percentGravel: 5, percentSand: 70, liquidLimit: 36, plasticLimit: 20 });
  assert.equal(r.symbol, "SC");
});
test("AASHTO A-1-a and group index zero-ish", () => {
  const r = g.classifyAASHTO({ percentPassing10: 40, percentPassing40: 25, percentPassing200: 10, liquidLimit: 30, plasticityIndex: 5 });
  assert.equal(r.group, "A-1-a");
  assert.equal(r.granular, true);
});
test("AASHTO A-7-6 plastic clay", () => {
  const r = g.classifyAASHTO({ percentPassing200: 80, liquidLimit: 60, plasticityIndex: 35 });
  assert.equal(r.group, "A-7-6");
  assert.ok(r.groupIndex > 10);
});
test("phase relations saturation and unit weights", () => {
  close(g.saturationFromWaterContent({ waterContent: 0.2, specificGravity: 2.7, voidRatio: 0.9 }), 0.6);
  rel(g.dryUnitWeight({ specificGravity: 2.7, voidRatio: 0.9 }), 2.7 * 9.81 / 1.9);
  rel(g.saturatedUnitWeight({ specificGravity: 2.7, voidRatio: 0.9 }), 3.6 * 9.81 / 1.9);
  close(g.porosityFromVoidRatio(1), 0.5);
});
test("Atterberg PI LI activity A-line", () => {
  close(g.plasticityIndex({ liquidLimit: 45, plasticLimit: 20 }), 25);
  close(g.liquidityIndex({ waterContent: 32.5, liquidLimit: 45, plasticLimit: 20 }), 0.5);
  close(g.aLinePlasticityIndex(50), 21.9);
  close(g.activity({ liquidLimit: 45, plasticLimit: 20, clayPercent: 25 }), 1);
});
test("gradation Cu Cc from sieve interpolation", () => {
  const sieve = [
    { sizeMm: 0.075, percentPassing: 5 },
    { sizeMm: 0.15, percentPassing: 10 },
    { sizeMm: 0.6, percentPassing: 30 },
    { sizeMm: 2.0, percentPassing: 60 },
    { sizeMm: 4.75, percentPassing: 90 },
  ];
  const c = g.gradationCoefficients(sieve);
  rel(c.d10, 0.15, 0.01);
  rel(c.cu, 2.0 / 0.15, 0.02);
  rel(c.cc, 0.36 / (0.15 * 2.0), 0.02);
});
test("effective stress with water table reference", () => {
  const r = g.effectiveStressAtDepth({ layers: [{ thickness: 5, unitWeight: 18 }], depth: 5, waterTableDepth: 2 });
  close(r.totalStress, 90);
  close(r.porePressure, 29.43);
  close(r.effectiveStress, 60.57);
});
test("layered stress table mid effective", () => {
  const rows = g.layeredStressTable({ layers: [{ thickness: 2, unitWeight: 17 }, { thickness: 3, unitWeight: 19 }], waterTableDepth: 2 });
  close(rows[1].effectiveStressBottom, 2 * 17 + 3 * 19 - 3 * 9.81);
  assert.equal(rows.length, 2);
});
test("Boussinesq point load on axis", () => {
  const r = g.boussinesqPointLoad({ load: 1000, depth: 2, radialDistance: 0 });
  rel(r.deltaSigmaZ, 119.366, 0.001);
});
test("rectangular Fadum center near surface and at depth", () => {
  const shallow = g.rectangularLoadStress({ pressure: 100, length: 2, width: 2, depth: 0.01, position: "center" });
  rel(shallow.deltaSigmaZ, 100, 0.02);
  const deep = g.rectangularLoadStress({ pressure: 100, length: 2, width: 2, depth: 2, position: "center" });
  assert.ok(deep.deltaSigmaZ > 30 && deep.deltaSigmaZ < 40);
  const corner = g.rectangularLoadStress({ pressure: 100, length: 2, width: 2, depth: 2, position: "corner" });
  assert.ok(corner.deltaSigmaZ < deep.deltaSigmaZ);
});
test("2:1 stress spread", () => {
  const r = g.twoToOneStress({ pressure: 100, length: 2, width: 2, depth: 2 });
  close(r.deltaSigmaZ, 25);
});
test("Mohr circle principal stresses", () => {
  const r = g.mohrCircle({ sigmaX: 100, sigmaY: 50, tauXY: 0 });
  close(r.sigma1, 100);
  close(r.sigma3, 50);
  close(r.maxShear, 25);
});
test("consolidation degree Tv reference values", () => {
  rel(g.degreeOfConsolidation(0.197), 0.5, 0.01);
  rel(g.degreeOfConsolidation(0.848), 0.9, 0.01);
  rel(g.degreeOfConsolidationSeries(0.197), 0.5, 0.01);
  rel(g.timeFactorForDegree(0.9), 0.848, 0.01);
});
test("primary consolidation settlement reference", () => {
  const r = g.primaryConsolidationSettlement({ thickness: 4, e0: 1, cc: 0.3, sigma0: 100, deltaSigma: 100 });
  rel(r.settlement, 0.1806, 0.001);
});
test("preconsolidation settlement recompression only smaller", () => {
  const oc = g.settlementWithPreconsolidation({ thickness: 4, e0: 1, cc: 0.3, cr: 0.05, sigma0: 100, deltaSigma: 50, preconsolidationStress: 200 });
  const nc = g.primaryConsolidationSettlement({ thickness: 4, e0: 1, cc: 0.3, sigma0: 100, deltaSigma: 50 });
  assert.ok(oc.settlement < nc.settlement);
  assert.equal(oc.regime, "recompression only");
});
test("cv from t50 t90 and permeability relation", () => {
  rel(g.cvFromT50({ drainagePath: 1, t50: 0.197 }), 1, 1e-9);
  rel(g.cvFromT90({ drainagePath: 2, t90: 3.392 }), 1, 1e-9);
  const k = g.permeabilityFromCv({ cv: 1e-7, mv: 0.001 });
  rel(g.cvFromPermeability({ permeability: k, mv: 0.001 }), 1e-7, 1e-9);
});
test("settlement at time and secondary compression", () => {
  const r = g.settlementAtTime({ ultimateSettlement: 0.2, cv: 1, drainagePath: 1, time: 0.197 });
  rel(r.settlement, 0.1, 0.01);
  const s = g.secondaryCompressionSettlement({ thickness: 4, eAtEndOfPrimary: 1, cAlpha: 0.02, t1: 1, t2: 10 });
  rel(s.settlement, 0.04, 1e-9);
});
test("Terzaghi bearing factors table", () => {
  close(g.terzaghiFactors(0).nc, 5.7);
  close(g.terzaghiFactors(30).nq, 22.5);
  close(g.terzaghiFactors(30).ngamma, 19.7);
});
test("Meyerhof Hansen Vesic factors phi30", () => {
  rel(g.meyerhofFactors(30).nq, 18.40, 0.01);
  rel(g.meyerhofFactors(30).nc, 30.14, 0.01);
  assert.ok(g.vesicFactors(30).ngamma > g.hansenFactors(30).ngamma);
  assert.ok(g.meyerhofFactors(30).ngamma > g.hansenFactors(30).ngamma);
});
test("bearing capacity clay strip Terzaghi surface", () => {
  const r = g.ultimateBearingCapacity({ method: "terzaghi", shape: "strip", width: 2, length: 20, depth: 0, unitWeight: 18, cohesion: 50, phiDeg: 0 });
  rel(r.ultimate, 285, 0.02);
});
test("bearing capacity sand increases with phi and depth, GW reduces", () => {
  const base = { method: "meyerhof", width: 2, length: 2, depth: 1, unitWeight: 18, saturatedUnitWeight: 20, cohesion: 0 };
  const dry = g.ultimateBearingCapacity({ ...base, phiDeg: 35 });
  const weaker = g.ultimateBearingCapacity({ ...base, phiDeg: 28 });
  const wet = g.ultimateBearingCapacity({ ...base, phiDeg: 35, waterTableDepth: 0 });
  assert.ok(dry.ultimate > weaker.ultimate);
  assert.ok(wet.ultimate < dry.ultimate);
  assert.ok(dry.allowable < dry.ultimate);
});
test("eccentric effective dimensions and kern", () => {
  const r = g.effectiveDimensions({ width: 3, length: 3, eccentricityWidth: 0.5 });
  close(r.effectiveWidth, 2);
  assert.equal(r.withinKern, true);
  assert.throws(() => g.effectiveDimensions({ width: 2, length: 2, eccentricityWidth: 1.5 }));
});
test("elastic settlement formula", () => {
  const r = g.immediateElasticSettlement({ pressure: 100, width: 2, length: 2, elasticModulus: 20000, poissonRatio: 0.3, influenceFactor: 1 });
  rel(r.settlement, 100 * 2 * 0.91 / 20000, 1e-9);
});
test("Schmertmann and total settlement positive", () => {
  const r = g.schmertmannSettlement({ netPressure: 100, width: 2, length: 2, effectiveStressAtBase: 30, layers: [{ thickness: 1, modulus: 20000, midDepth: 0.5 }, { thickness: 2, modulus: 30000, midDepth: 2 }] });
  assert.ok(r.settlement > 0 && r.settlement < 0.1);
  close(g.totalSettlement({ immediateSettlement: 0.01, primarySettlement: 0.05, secondarySettlement: 0.005 }).total, 0.065);
});
test("Rankine Ka Kp K0 reference", () => {
  rel(g.rankineKa(30), 1 / 3, 1e-9);
  rel(g.rankineKp(30), 3, 1e-9);
  rel(g.rankineK0(30), 0.5, 1e-9);
});
test("Coulomb Ka with wall friction below Rankine", () => {
  const ka = g.coulombKa({ phiDeg: 30, wallFrictionDeg: 20 });
  assert.ok(ka < g.rankineKa(30) && ka > 0.25);
  rel(g.coulombKa({ phiDeg: 30, wallFrictionDeg: 0 }), 1 / 3, 0.01);
});
test("active passive thrust triangular reference", () => {
  const a = g.activeThrust({ height: 5, unitWeight: 18, phiDeg: 30 });
  rel(a.thrust, 75, 1e-9);
  rel(a.lineOfActionFromBase, 5 / 3, 1e-9);
  const p = g.passiveThrust({ height: 2, unitWeight: 18, phiDeg: 30 });
  rel(p.thrust, 108, 1e-9);
});
test("tension crack depth clay", () => {
  close(g.tensionCrackDepth({ cohesion: 20, unitWeight: 18, phiDeg: 0 }), 40 / 18);
});
test("layered earth pressure with water exceeds dry", () => {
  const layers = [{ thickness: 3, unitWeight: 18, phiDeg: 30 }, { thickness: 3, unitWeight: 19, phiDeg: 32 }];
  const dry = g.layeredEarthPressure({ layers, mode: "active" });
  const wet = g.layeredEarthPressure({ layers, mode: "active", waterTableDepth: 2 });
  assert.ok(wet.thrust > dry.thrust);
  assert.ok(dry.lineOfActionFromBase > 0 && dry.lineOfActionFromBase < 6);
});
test("Mononobe-Okabe seismic Ka exceeds static", () => {
  const r = g.mononobeOkabeKa({ phiDeg: 35, wallFrictionDeg: 15, kh: 0.15 });
  assert.ok(r.kae > r.staticKa);
  const t = g.seismicActiveThrust({ height: 5, unitWeight: 18, phiDeg: 35, wallFrictionDeg: 15, kh: 0.15 });
  assert.ok(t.thrust > t.staticThrust);
});
test("infinite slope FS beta equals phi gives one", () => {
  const r = g.infiniteSlopeFS({ slopeAngleDeg: 30, depth: 2, unitWeight: 18, cohesion: 0, phiDeg: 30 });
  rel(r.factorOfSafety, 1, 1e-9);
  const wet = g.infiniteSlopeFS({ slopeAngleDeg: 30, depth: 2, unitWeight: 18, cohesion: 0, phiDeg: 30, porePressure: 10 });
  assert.ok(wet.factorOfSafety < 1);
});
test("Fellenius and Bishop slice methods converge close", () => {
  const slices = [
    { width: 2, weight: 200, alphaDeg: 10, cohesion: 10, phiDeg: 25, porePressure: 0 },
    { width: 2, weight: 300, alphaDeg: 25, cohesion: 10, phiDeg: 25, porePressure: 0 },
    { width: 2, weight: 150, alphaDeg: 40, cohesion: 10, phiDeg: 25, porePressure: 0 },
  ];
  const f = g.felleniusFS(slices);
  const b = g.bishopSimplifiedFS(slices);
  assert.ok(f.factorOfSafety > 0.8 && f.factorOfSafety < 2);
  assert.equal(b.converged, true);
  rel(b.factorOfSafety, f.factorOfSafety, 0.15);
});
test("circular slope search finds finite critical FS", () => {
  const r = g.searchCriticalCircle({ height: 8, slopeAngleDeg: 35, unitWeight: 18, cohesion: 12, phiDeg: 28, sliceCount: 14, gridStepsX: 5, gridStepsY: 5, gridStepsR: 6 });
  assert.ok(Number.isFinite(r.factorOfSafety));
  assert.ok(r.factorOfSafety > 0.3 && r.factorOfSafety < 5);
  assert.ok(r.evaluated > 0);
});
test("pile alpha clay shaft and base 9cu", () => {
  const r = g.pileCapacityAlphaBeta({ diameter: 0.5, length: 10, layers: [{ thickness: 10, unitWeight: 18, cu: 50 }] });
  rel(r.baseCapacity, 9 * 50 * Math.PI * 0.25 / 4, 1e-9);
  assert.ok(r.shaftCapacity > 0);
  assert.ok(r.allowableCapacity < r.ultimateCapacity);
});
test("pile beta sand and group efficiency", () => {
  const r = g.pileCapacityAlphaBeta({ diameter: 0.6, length: 12, layers: [{ thickness: 12, unitWeight: 18, phiDeg: 35 }] });
  assert.ok(r.ultimateCapacity > r.shaftCapacity);
  const eff = g.pileGroupEfficiency({ rows: 3, cols: 3, diameter: 0.5, spacing: 1.5 });
  assert.ok(eff.efficiency > 0.6 && eff.efficiency < 1);
  assert.equal(eff.pileCount, 9);
});
test("pile Meyerhof SPT, uplift, negative skin friction", () => {
  const spt = g.pileCapacityMeyerhofSPT({ diameter: 0.4, length: 10, averageNShaft: 15, nBase: 30 });
  assert.ok(spt.ultimateCapacity > 0);
  const up = g.pileUpliftCapacity({ diameter: 0.5, length: 10, pileWeight: 30, layers: [{ thickness: 10, unitWeight: 18, cu: 50 }] });
  assert.ok(up.ultimateUplift > 30);
  const drag = g.negativeSkinFriction({ diameter: 0.5, length: 5, layers: [{ thickness: 5, cu: 20 }] });
  assert.ok(drag.dragload > 0);
});
test("Darcy, critical gradient, piping", () => {
  const f = g.darcyFlow({ permeability: 1e-4, hydraulicGradient: 0.5, area: 10, porosity: 0.4 });
  rel(f.flow, 5e-4, 1e-9);
  rel(f.seepageVelocity, 1.25e-4, 1e-9);
  close(g.criticalHydraulicGradient({ specificGravity: 2.65, voidRatio: 0.65 }), 1);
  assert.equal(g.pipingFactorOfSafety({ specificGravity: 2.65, voidRatio: 0.65, exitGradient: 0.2 }).safe, true);
});
test("permeability tests constant and falling head", () => {
  rel(g.constantHeadPermeability({ volume: 0.001, length: 0.1, area: 0.01, head: 0.5, time: 100 }), 0.0002, 1e-9);
  const k = g.fallingHeadPermeability({ standpipeArea: 0.001, length: 0.1, area: 0.01, time: 100, initialHead: 1, finalHead: 0.5 });
  rel(k, 0.001 * 0.1 / (0.01 * 100) * Math.log(2), 1e-9);
  rel(g.hazenPermeability({ d10Mm: 0.1 }).permeabilityMPerSec, 1e-4, 1e-9);
});
test("equivalent permeability layered anisotropy", () => {
  const layers = [{ thickness: 1, permeability: 1e-4 }, { thickness: 1, permeability: 1e-6 }];
  rel(g.equivalentPermeabilityHorizontal(layers), 5.05e-5, 1e-9);
  assert.ok(g.equivalentPermeabilityVertical(layers) < 3e-6);
  assert.ok(g.anisotropyRatio(layers).ratio > 10);
});
test("flow net, Dupuit, well flow", () => {
  rel(g.flowNetFlow({ permeability: 1e-5, headDifference: 6, flowChannels: 4, equipotentialDrops: 12 }).flowPerUnitLength, 2e-5, 1e-9);
  const d = g.dupuitFlow({ permeability: 1e-4, upstreamSaturatedThickness: 5, downstreamSaturatedThickness: 3, length: 50 });
  rel(d.flowPerUnitLength, 1e-4 * 16 / 100, 1e-9);
  assert.ok(g.wellFlowConfined({ permeability: 1e-4, aquiferThickness: 10, drawdown: 2, radiusOfInfluence: 100, wellRadius: 0.2 }).flow > 0);
});
test("Laplace flow net lite boundary heads preserved", () => {
  const s = g.laplaceFlowNetLite({ nx: 11, ny: 7, upstreamHead: 10, downstreamHead: 0, iterations: 500 });
  close(s.grid[3][0], 10);
  close(s.grid[3][10], 0);
  assert.ok(s.grid[3][5] > 4 && s.grid[3][5] < 6);
  const flow = g.flowFromLaplaceGrid({ solution: s, permeability: 1e-5, domainWidth: 20, domainHeight: 10 });
  assert.ok(flow.flowPerUnitLength > 0);
});
test("Proctor fit optimum and zero air voids", () => {
  const fit = g.fitProctorCurve([
    { waterContent: 0.08, dryUnitWeight: 16.5 },
    { waterContent: 0.12, dryUnitWeight: 18.0 },
    { waterContent: 0.16, dryUnitWeight: 18.4 },
    { waterContent: 0.20, dryUnitWeight: 17.6 },
  ]);
  assert.ok(fit.optimumWaterContent > 0.12 && fit.optimumWaterContent < 0.18);
  assert.ok(fit.maxDryUnitWeight > 18.3);
  rel(g.zeroAirVoidsUnitWeight({ waterContent: 0.15, specificGravity: 2.7 }), 2.7 * 9.81 / 1.405, 1e-9);
});
test("relative compaction and acceptance", () => {
  const rc = g.relativeCompaction({ fieldDryUnitWeight: 17.5, maxDryUnitWeight: 18.4 });
  rel(rc.percent, 95.108, 0.001);
  const acc = g.compactionAcceptance({ fieldDryUnitWeight: 17.5, maxDryUnitWeight: 18.4, fieldWaterContent: 0.15, optimumWaterContent: 0.15 });
  assert.equal(acc.passes, true);
});
test("soil catalog lookup search statistics", () => {
  assert.ok(g.SOIL_CATALOG.length >= 35);
  assert.equal(g.getSoilById("fat-clay").uscs, "CH");
  assert.ok(g.findSoilsByUSCS("GW").length >= 2);
  assert.ok(g.searchSoils("peat").length >= 1);
  assert.equal(g.validateCatalog().valid, true);
  assert.ok(g.catalogStatistics().averagePhiDeg > 20);
});
test("CSV JSON SVG exporters", () => {
  const csv = g.rowsToCsv([{ a: 1, b: "x,y" }, { a: 2, b: "z" }]);
  assert.ok(csv.includes('"x,y"'));
  assert.ok(g.toJson({ a: 1 }).includes('"a": 1'));
  const svg = g.lineChartSvg({ points: [{ x: 0, y: 0 }, { x: 1, y: 2 }], title: "Test <chart>" });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("&lt;chart&gt;"));
  assert.ok(g.mohrCircleSvg({ center: 75, radius: 25, phiDeg: 30 }).includes("<svg"));
  assert.ok(g.catalogToCsv(g.SOIL_CATALOG).split("\n").length > 35);
});
test("analytical validation suite all pass", () => {
  const r = g.runAnalyticalValidation();
  assert.equal(r.allPass, true, JSON.stringify(r.failures));
  assert.ok(r.total >= 25);
});
test("input validation throws on bad values", () => {
  assert.throws(() => g.rankineKa(90));
  assert.throws(() => g.primaryConsolidationSettlement({ thickness: -1, e0: 1, cc: 0.3, sigma0: 100, deltaSigma: 10 }));
  assert.throws(() => g.classifyUSCS({ percentFines: 150 }));
});
