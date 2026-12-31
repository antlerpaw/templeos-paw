import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/cad15/index.mjs';

const close = (actual, expected, tol = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} != ${expected} (tol ${tol})`);
};
const relClose = (actual, expected, rel = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
    `${actual} != ${expected} (rel ${rel})`);
};

test('core: interp, trapz, bisect, rk4, linear solve', () => {
  close(m.interp1([0, 1, 2], [0, 10, 30], 1.5), 20);
  close(m.trapz([0, 1, 2], [0, 1, 0]), 1);
  close(m.simpson((x) => x * x, 0, 1, 100), 1 / 3, 1e-10);
  close(m.bisect((x) => x * x - 2, 0, 2), Math.SQRT2, 1e-9);
  const ode = m.rk4Integrate((t, y) => -y, 0, 1, 1, 100);
  close(ode.y.at(-1), Math.exp(-1), 1e-8);
  const x = m.solveLinear([[2, 1], [1, 3]], [5, 10]);
  close(x[0], 1, 1e-12); close(x[1], 3, 1e-12);
  const tri = m.solveTridiag([1, 1], [2, 2, 2], [1, 1], [3, 4, 3]);
  close(tri[0], 1, 1e-12); close(tri[1], 1, 1e-12); close(tri[2], 1, 1e-12);
  close(m.quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.throws(() => m.assertPositive(-1, 'x'), RangeError);
});

test('core: water properties at 20C', () => {
  relClose(m.waterDensity(20), 998.2, 0.002);
  relClose(m.kinematicViscosity(20), 1.004e-6, 0.02);
  relClose(m.vapourPressurePa(20), 2339, 0.02);
});

test('catalogs: CN, Manning, pipe, composite', () => {
  assert.equal(m.curveNumber('woods', 'good', 'B'), 55);
  assert.equal(m.curveNumber('paved parking, roofs, driveways', 'impervious', 'D'), 98);
  close(m.compositeCurveNumber([{ area: 2, cn: 70 }, { area: 1, cn: 100 }]), 80);
  close(m.manningN('pvc pipe'), 0.009);
  assert.equal(m.pipeMaterial('pvc').hazenWilliamsC, 150);
  assert.equal(m.nextStandardDiameterMm(210), 250);
  close(m.minorLossK('pipe exit'), 1.0);
  assert.ok(m.catalogSummary().curveNumbers >= 35);
  assert.throws(() => m.curveNumber('nope', 'good', 'B'), RangeError);
});

test('SCS runoff: known value, threshold, CN=100', () => {
  close(m.scsRetentionMm(75), 25400 / 75 - 254, 1e-12);
  close(m.scsRunoffMm(100, 75), 41.13714891361949, 1e-9);
  assert.equal(m.scsRunoffMm(10, 75), 0);
  close(m.scsRunoffMm(50, 100), 50, 1e-9);
  assert.ok(m.scsRunoffMm(100, 90) > m.scsRunoffMm(100, 60));
  const series = m.scsRunoffSeries([10, 20, 30, 40], 75);
  close(series.incrementalRunoffMm.reduce((a, b) => a + b, 0), m.scsRunoffMm(100, 75), 1e-9);
  close(m.runoffVolumeM3(10, 2), 20000);
});

test('AMC conversions are ordered and invertible-ish', () => {
  assert.ok(m.cnForAMC(75, 1) < 75);
  assert.ok(m.cnForAMC(75, 3) > 75);
  close(m.cnForAMC(75, 2), 75);
  assert.throws(() => m.cnForAMC(75, 9), RangeError);
});

test('IDF and rational method', () => {
  close(m.idfIntensityMmH(60, 1100, 12, 0.75), 1100 / 72 ** 0.75, 1e-12);
  assert.ok(m.idfIntensityMmH(15, 1100, 12, 0.75) > m.idfIntensityMmH(60, 1100, 12, 0.75));
  close(m.rationalPeakM3s(0.8, 100, 36), 8, 1e-12);
  close(m.idfDepthMm(60, 1100, 12, 0.75), m.idfIntensityMmH(60, 1100, 12, 0.75));
});

test('time of concentration formulas', () => {
  close(m.kirpichTcMin(1000, 0.01), 0.0195 * 1000 ** 0.77 * 0.01 ** -0.385, 1e-9);
  assert.ok(m.scsTcHours(2000, 75, 2) > m.scsLagHours(2000, 75, 2));
  close(m.travelTimeHours(3600, 1), 1);
  assert.ok(m.shallowConcentratedVelocityMs(0.04, true) > m.shallowConcentratedVelocityMs(0.04, false));
});

test('alternating block hyetograph conserves IDF depth and peaks centrally', () => {
  const blocks = m.alternatingBlockHyetograph(360, 30, 1100, 12, 0.75);
  assert.equal(blocks.length, 12);
  close(blocks.reduce((s, b) => s + b.depthMm, 0), m.idfDepthMm(360, 1100, 12, 0.75), 1e-9);
  const peak = m.peakOf(blocks.map((b) => b.depthMm));
  assert.ok(peak.index >= 4 && peak.index <= 7, `peak block ${peak.index}`);
  const chicago = m.chicagoHyetograph(120, 10, 1100, 12, 0.75, 0.4);
  assert.equal(chicago.length, 12);
  assert.ok(chicago.every((b) => b.depthMm > 0));
});

test('Horton infiltration integral and rate consistency', () => {
  close(m.hortonInfiltrationMmH(0, 80, 10, 0.5), 80);
  close(m.hortonInfiltrationMmH(100, 80, 10, 0.5), 10, 1e-9);
  const numeric = m.simpson((t) => m.hortonInfiltrationMmH(t, 80, 10, 0.5), 0, 3, 600);
  close(m.hortonCumulativeMm(3, 80, 10, 0.5), numeric, 1e-6);
});

test('Green-Ampt satisfies implicit equation', () => {
  const F = m.greenAmptCumulativeMm(2, 13, 89, 0.2);
  const M = 89 * 0.2;
  close(F - M * Math.log(1 + F / M), 13 * 2, 1e-7);
  assert.ok(m.greenAmptRateMmH(F, 13, 89, 0.2) > 13);
  const soil = m.greenAmptForSoil(1, 'loam', 0.2);
  assert.ok(soil.cumulativeMm > 0);
});

test('phi index reproduces runoff volume', () => {
  const rain = [5, 20, 35, 15, 5];
  const phi = m.phiIndexMmH(rain, 1, 30);
  const excess = m.excessRainfallPhi(rain, 1, phi);
  close(excess.reduce((a, b) => a + b, 0), 30, 1e-7);
});

test('baseflow, snowmelt, ET, soil balance closure', () => {
  close(m.baseflowRecession(10, 0.9, 2), 8.1, 1e-12);
  const snow = m.snowpackStep(20, 5, -2);
  close(snow.sweMm, 25); close(snow.meltMm, 0);
  const melt = m.snowpackStep(20, 0, 5, 4);
  close(melt.meltMm, 20); close(melt.sweMm, 0);
  assert.ok(m.hargreavesET0MmDay(20, 28, 12, 15) > 0);
  assert.ok(m.penmanMonteithET0({ netRadiation: 15, tempC: 20, windMs: 2, vapourPressureDeficitKpa: 1 }) > 0);
  const step = m.soilWaterBalanceStep(90, 30, 5, 100, 0);
  close(30 - step.actualETMm - step.runoffMm - (step.storageMm - 90), 0, 1e-12);
  assert.ok(m.waterBalanceClosure(100, 60, 30, 10).closed);
});

test('areal rainfall: Thiessen and IDW exact at gauge', () => {
  close(m.thiessenMeanRainfall([{ rainMm: 10, area: 1 }, { rainMm: 20, area: 3 }]), 17.5);
  close(m.idwRainfall([{ x: 0, y: 0, rainMm: 12 }, { x: 10, y: 0, rainMm: 20 }], 0, 0), 12);
  assert.ok(m.arealReductionFactor(100, 1) < 1);
});

test('flood frequency: Gumbel, normal quantile, LP3 skew zero', () => {
  close(m.normalQuantile(0.975), 1.959964, 1e-3);
  close(m.normalQuantile(0.5), 0, 1e-9);
  close(m.gumbelQuantile(100, 30, 100), 194.10, 0.05);
  assert.ok(m.gumbelQuantile(100, 30, 100) > m.gumbelQuantile(100, 30, 10));
  relClose(m.logPearson3Quantile(2, 0.2, 0, 100), 10 ** (2 + 0.2 * m.normalQuantile(0.99)), 1e-9);
  close(m.probabilityAtLeastOnce(100, 100), 1 - 0.99 ** 100, 1e-12);
  const fdc = m.flowDurationCurve([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [50]);
  close(fdc[0].flow, 5.5, 0.6);
});

test('SCS unit hydrograph peak and volume', () => {
  const uh = m.scsUnitHydrograph(10, 2, 0.1, 1);
  close(uh.peakM3s, 0.208 * 10 / 2, 1e-12);
  const check = m.validateUHVolume(uh.flowsM3s, 0.1, 10, 0.05);
  assert.ok(check.ok, `UH volume error ${check.relativeError}`);
  const tri = m.triangularUnitHydrograph(10, 2, 0.05, 1);
  assert.ok(m.validateUHVolume(tri.flowsM3s, 0.05, 10, 0.03).ok);
});

test('gamma/Nash and Clark UH conserve volume', () => {
  const gamma = m.gammaUnitHydrograph(10, 3, 1, 0.1, 1, 300);
  assert.ok(m.validateUHVolume(gamma.flowsM3s, 0.1, 10, 0.001).ok);
  close(m.gammaFunction(5), 24, 1e-8);
  close(m.gammaFunction(0.5), Math.sqrt(Math.PI), 1e-8);
  const clark = m.clarkUnitHydrograph(10, 3, 2, 0.1, 1);
  assert.ok(m.validateUHVolume(clark.flowsM3s, 0.1, 10, 0.01).ok);
  const nash = m.nashCascadeUH(10, 3, 1, 0.1, 1, 300);
  close(nash.peakM3s, gamma.peakM3s, 1e-12);
});

test('convolution hydrograph volume equals runoff volume', () => {
  const hydro = m.hydrographFromExcess([5, 10, 5], 10, 2, 0.25, 0);
  relClose(hydro.volumeM3, 20 * 10 * 1000, 0.03);
  assert.ok(hydro.peakM3s > 0);
  const stats = m.hydrographStats(hydro.timesHours, hydro.flowsM3s);
  close(stats.peakM3s, hydro.peakM3s);
  assert.ok(stats.centroidTimeHours > 0);
  const design = m.designHydrographSCS({ rainMm: 100, cn: 75, areaKm2: 10, lagHours: 1.5 });
  close(design.runoffMm, m.scsRunoffMm(100, 75), 1e-9);
});

test('baseflow separation keeps baseflow below total', () => {
  const flows = [1, 2, 10, 20, 10, 4, 2, 1.5];
  const straight = m.separateBaseflowStraightLine(flows, 1, 6);
  straight.baseflow.forEach((b, i) => assert.ok(b <= flows[i] + 1e-12));
  const filtered = m.digitalFilterBaseflow(flows);
  filtered.baseflow.forEach((b, i) => assert.ok(b <= flows[i] + 1e-12 && b >= 0));
});

test('Muskingum coefficients sum to one, peak attenuated and lagged', () => {
  const coeff = m.muskingumCoefficients(2, 0.2, 1);
  close(coeff.sum, 1, 1e-12);
  const inflow = [0, 10, 30, 50, 30, 10, 0, 0, 0, 0, 0, 0, 0, 0];
  const routed = m.muskingumRoute(inflow, 2, 0.2, 1);
  assert.ok(routed.outflowPeak < 50);
  assert.ok(routed.lagHours >= 1);
  relClose(routed.volumeOutM3, routed.volumeInM3, 0.08);
  const steady = m.muskingumRoute(new Array(20).fill(25), 2, 0.2, 1);
  steady.outflowM3s.forEach((q) => close(q, 25, 1e-9));
});

test('Muskingum storage, Cunge params, subreaches, confluence', () => {
  close(m.muskingumStorageM3(2, 0.25, 40, 20), 2 * 3600 * (0.25 * 40 + 0.75 * 20));
  const cunge = m.muskingumCungeParams({
    dxM: 5000, waveCelerityMs: 1.5, referenceFlowM3s: 50, topWidthM: 30, slope: 0.001,
  });
  close(cunge.kHours, 5000 / 1.5 / 3600, 1e-12);
  assert.ok(cunge.x >= 0 && cunge.x <= 0.5);
  const combined = m.confluenceHydrographs([[1, 5, 2], [2, 3, 4]]);
  assert.deepEqual(combined.combinedM3s, [3, 8, 6]);
  const multi = m.routeThroughReaches([0, 20, 50, 20, 0, 0, 0, 0],
    [{ kHours: 1, x: 0.2 }, { kHours: 1, x: 0.2 }], 1);
  assert.ok(multi.outflowPeak < 50);
});

test('linear reservoir and Nash routing attenuate', () => {
  const inflow = [0, 10, 40, 10, 0, 0, 0, 0, 0, 0];
  const lin = m.linearReservoirRoute(inflow, 2, 1);
  assert.ok(lin.outflowPeak < 40);
  const nash = m.nashCascadeRoute(inflow, 3, 1, 1);
  assert.ok(nash.outflowPeak < lin.outflowPeak);
  const report = m.attenuationReport(inflow, lin.outflowM3s, 1);
  assert.ok(report.peakReductionPercent > 0);
});

test('reservoir storage curve: prismatic basin exact', () => {
  const curve = m.storageFromAreaCurve([100, 101, 102], [1000, 1000, 1000]);
  close(curve.totalStorage, 2000);
  close(m.storageAtElevation(curve, 101.5), 1500);
  close(m.elevationAtStorage(curve, 1500), 101.5);
  close(m.conicStorageIncrement(100, 400, 3), 3 / 3 * (100 + 400 + 200));
});

test('weir, orifice, v-notch analytic values', () => {
  close(m.weirDischarge(10, 1, 1.84), 18.4);
  close(m.orificeDischarge(1, 2, 0.62), 0.62 * Math.PI / 4 * Math.sqrt(2 * 9.80665 * 2), 1e-12);
  const v90 = m.vNotchDischarge(0.5, 90);
  close(v90, 0.58 * 8 / 15 * Math.sqrt(2 * 9.80665) * 0.5 ** 2.5, 1e-12);
  const sized = m.sizeOrificeForPeak(m.orificeDischarge(0.8, 3), 3);
  close(sized.diameterM, 0.8, 1e-12);
  close(m.sizeWeirForPeak(18.4, 1), 10);
});

test('reservoir flood routing attenuates and conserves volume', () => {
  const curve = m.storageFromAreaCurve([100, 102, 104, 106], [0, 50000, 120000, 200000]);
  const inflow = [0, 5, 20, 50, 80, 50, 20, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const routed = m.floodRouteReservoir(inflow, 1, curve,
    [{ type: 'weir', elevation: 103, lengthM: 10 }, { type: 'orifice', elevation: 100, diameterM: 0.8 }], 101);
  assert.ok(routed.outflowPeak < 80);
  assert.ok(routed.maxElevation > 101);
  assert.ok(routed.volumeOutM3 < routed.volumeInM3);
  assert.ok(routed.peakReductionPercent > 0);
});

test('detention, Rippl, firm yield, operation reliability', () => {
  assert.equal(m.detentionStorageEstimate(50, 50, 2), 0);
  assert.ok(m.detentionStorageEstimate(50, 10, 2) > 0);
  const rippl = m.ripplStorageRequired([10, 10, 0, 0, 10], [5, 5, 5, 5, 5]);
  close(rippl.requiredStorageM3, 10);
  const curve = m.storageFromAreaCurve([0, 10], [10000, 10000]);
  const sim = m.simulateReservoirOperation([5, 5, 5], [4, 4, 4], 1, curve, 50000);
  close(sim.reliability, 1);
  const yieldFlow = m.firmYieldM3s([10, 0, 10, 0, 10, 0], 1, 36000, 36000);
  assert.ok(yieldFlow > 0 && yieldFlow <= 10);
  assert.ok(m.sedimentTrapEfficiency(1e6, 1e7) > 50);
  close(m.hydropowerMW(10, 100, 1), 998.2 * 9.80665 * 1000 / 1e6, 1e-9);
});

test('channel sections geometry analytic', () => {
  const rect = m.rectSection(10, 2);
  close(rect.area, 20); close(rect.wettedPerimeter, 14); close(rect.hydraulicRadius, 20 / 14);
  const trap = m.trapSection(5, 2, 1.5);
  close(trap.area, (5 + 3) * 2); close(trap.topWidth, 11);
  const circFull = m.circularSection(2, 2);
  close(circFull.area, Math.PI, 1e-12);
  const circHalf = m.circularSection(2, 1);
  close(circHalf.area, Math.PI / 2, 1e-12);
  close(circHalf.hydraulicRadius, 0.5, 1e-12);
});

test('Manning discharge, normal depth inversion, critical depth', () => {
  const spec = { type: 'trapezoidal', bottomWidthM: 5, sideSlope: 1.5 };
  const section = m.trapSection(5, 2, 1.5);
  const q = m.manningDischarge(section, 0.03, 0.001);
  close(q, section.area * section.hydraulicRadius ** (2 / 3) * Math.sqrt(0.001) / 0.03, 1e-12);
  close(m.normalDepth(spec, q, 0.03, 0.001), 2, 1e-8);
  close(m.criticalDepthRect(10, 20), (2 ** 2 / 9.80665) ** (1 / 3), 1e-12);
  const yc = m.criticalDepth({ type: 'rectangular', widthM: 10 }, 20);
  close(yc, m.criticalDepthRect(10, 20), 1e-7);
  close(m.froudeNumber(20, m.rectSection(10, yc)), 1, 1e-6);
});

test('specific energy, alternate depths, hydraulic jump momentum', () => {
  const alt = m.alternateDepthsRect(5, 10, 2);
  const eKnown = m.specificEnergy(2, 10, m.rectSection(5, 2));
  const eAlt = m.specificEnergy(alt.alternateDepthM, 10, m.rectSection(5, alt.alternateDepthM));
  close(eAlt, eKnown, 1e-8);
  assert.ok(alt.alternateDepthM < alt.criticalDepthM);
  const jump = m.hydraulicJumpRect(5, 10, 0.4);
  close(m.momentumFunctionRect(5, 10, jump.sequentDepthM),
    m.momentumFunctionRect(5, 10, 0.4), 1e-9);
  assert.ok(jump.energyLossM > 0);
  assert.throws(() => m.hydraulicJumpRect(5, 10, 3), RangeError);
});

test('channel design, compound flow, culvert, shear checks', () => {
  const design = m.designChannelForFlow(30, 0.03, 0.001, 1.5, 2);
  close(m.manningDischarge(design.section, 0.03, 0.001), 30, 1e-7);
  const compound = m.compoundDischarge(
    { type: 'trapezoidal', bottomWidthM: 5, sideSlope: 1.5 }, 3, 0.03, 100, 1, 0.06, 0.001);
  assert.ok(compound.totalM3s > compound.mainChannelM3s);
  assert.ok(compound.floodplainM3s > 0);
  const culvert = m.culvertDesign({
    diameterM: 1.2, lengthM: 30, n: 0.013, dischargeM3s: 2, tailwaterDepthM: 0.8, slope: 0.01,
  });
  assert.ok(culvert.headwaterDepthM > 0);
  assert.ok(['inlet', 'outlet'].includes(culvert.controlling));
  assert.ok(m.permissibleVelocityCheck(1, 'grass').ok);
  assert.ok(!m.permissibleVelocityCheck(5, 'grass').ok);
});

test('GVF direct step moves upstream for M1-like profile', () => {
  const spec = { type: 'rectangular', widthM: 10 };
  const profile = m.directStepGVF(spec, 20, 0.03, 0.0005, 3, -0.1, 5);
  assert.equal(profile.length, 6);
  assert.ok(Number.isFinite(profile.at(-1).distanceM));
});

test('pipe friction: laminar exact, Colebrook vs Haaland, HW inversion', () => {
  close(m.colebrookFrictionFactor(1000, 0.001, 0.3), 0.064, 1e-12);
  const cole = m.colebrookFrictionFactor(1e5, 0.000045, 0.3);
  const haal = m.haalandFrictionFactor(1e5, 0.000045, 0.3);
  relClose(haal, cole, 0.02);
  const loss = m.hazenWilliamsHeadLossM(0.1, 0.3, 1000, 130);
  close(m.hazenWilliamsFlowM3s(loss, 0.3, 1000, 130), 0.1, 1e-12);
  assert.equal(m.flowRegimePipe(1000), 'laminar');
  assert.equal(m.flowRegimePipe(100000), 'turbulent');
});

test('pipe head loss, solve flow/diameter round trips', () => {
  const result = m.pipeHeadLossTotal({
    flowM3s: 0.1, diameterM: 0.3, lengthM: 1000, material: 'commercial steel',
    fittings: [{ type: '90 elbow flanged regular', count: 4 }, { type: 'gate valve fully open' }],
  });
  assert.ok(result.totalLossM > result.frictionLossM);
  close(result.totalK, 4 * 0.3 + 0.15, 1e-12);
  const q = m.solvePipeFlow(result.totalLossM, 0.3, 1000, 0.000045, result.totalK);
  close(q, 0.1, 1e-8);
  const sized = m.solvePipeDiameter(0.1, 5, 1000, 0.000045);
  assert.ok(sized.standardDiameterMm >= sized.diameterM * 1000 - 1e-9);
});

test('series, parallel pipes and three reservoirs balance', () => {
  const pipes = [
    { diameterM: 0.3, lengthM: 500, roughnessM: 0.000045 },
    { diameterM: 0.2, lengthM: 500, roughnessM: 0.000045 },
  ];
  const split = m.parallelPipesFlowSplit(0.2, pipes);
  close(split.flowsM3s.reduce((a, b) => a + b, 0), 0.2, 1e-8);
  assert.ok(split.flowsM3s[0] > split.flowsM3s[1]);
  const losses = pipes.map((p, i) => m.pipeHeadLossTotal({ flowM3s: split.flowsM3s[i], ...p }).totalLossM);
  close(losses[0], losses[1], 1e-7);
  const series = m.seriesPipesHeadLoss(0.1, pipes);
  assert.ok(series.totalLossM > 0);
  const three = m.threeReservoirProblem({
    elevations: [110, 105, 100],
    pipes: pipes.concat([{ diameterM: 0.25, lengthM: 500, roughnessM: 0.000045 }]),
  });
  close(three.netFlowM3s, 0, 1e-8);
});

test('Hardy-Cross loop equalises head loss and conserves flow', () => {
  const result = m.hardyCrossLoop(
    [[{ pipeId: 'a', sign: 1 }, { pipeId: 'b', sign: -1 }]],
    {
      a: { diameterM: 0.3, lengthM: 500, roughnessM: 0.000045, flowM3s: 0.08 },
      b: { diameterM: 0.25, lengthM: 500, roughnessM: 0.000045, flowM3s: 0.02 },
    },
  );
  close(result.headLossesM.a, result.headLossesM.b, 1e-9);
  close(result.flowsM3s.a + result.flowsM3s.b, 0.1, 1e-12);
});

test('water hammer and demand sizing', () => {
  const hammer = m.waterHammerJoukowsky(1, 1200);
  close(hammer.headRiseM, 1200 / 9.80665, 1e-9);
  close(m.criticalClosureTimeS(1200, 1200), 2);
  assert.ok(m.waveSpeedMs(0.3, 0.01) < 1480);
  const demand = m.designDemandM3s(10000, 150);
  close(demand.averageM3s, 10000 * 150 / 1000 / 86400, 1e-12);
  assert.ok(demand.peakM3s > demand.averageM3s);
});

test('pump duty point analytic, affinity, series/parallel', () => {
  const duty = m.dutyPoint(60, 200, 30, 100);
  close(duty.flowM3s, Math.sqrt(30 / 300), 1e-12);
  close(m.pumpCurveHead(duty.flowM3s, 60, 200), m.systemCurveHead(duty.flowM3s, 30, 100), 1e-12);
  const affinity = m.affinityLaws(0.1, 50, 60, 1.1);
  close(affinity.flow2, 0.11, 1e-12);
  close(affinity.head2, 50 * 1.21, 1e-12);
  close(affinity.power2, 60 * 1.331, 1e-12);
  const pumps = [{ shutoffHeadM: 60, coeff: 200 }, { shutoffHeadM: 60, coeff: 200 }];
  const parallel = m.parallelDutyPoint(pumps, 30, 100);
  assert.ok(parallel.flowM3s > duty.flowM3s);
  close(parallel.flowsM3s[0], parallel.flowsM3s[1], 1e-9);
  const series = m.seriesDutyPoint(pumps, 30, 100);
  assert.ok(series.flowM3s > duty.flowM3s);
  const fit = m.fitPumpCurve([{ flowM3s: 0, headM: 60 }, { flowM3s: 0.2, headM: 52 }, { flowM3s: 0.4, headM: 28 }]);
  close(fit.shutoffHeadM, 60, 1e-9); close(fit.coeff, 200, 1e-9);
});

test('pump power, NPSH, specific speed, sump cycle', () => {
  close(m.hydraulicPowerKw(0.1, 50), 998.2 * 9.80665 * 0.1 * 50 / 1000, 1e-12);
  assert.ok(m.shaftPowerKw(0.1, 50, 0.8) > m.hydraulicPowerKw(0.1, 50));
  const npsha = m.npshAvailable({ suctionHeadM: -2, suctionLossM: 1, tempC: 20 });
  assert.ok(npsha > 5 && npsha < 9);
  assert.ok(m.cavitationCheck(npsha, 3).ok);
  assert.ok(m.specificSpeed(0.1, 50, 2900) > 0);
  const volume = m.sumpVolumeM3(0.05, 10);
  close(m.startsPerHour(volume, 0.05, 0.025), 6, 1e-9);
  const station = m.pumpStationSizing(0.3, 2, 1);
  close(station.flowPerPumpM3s, 0.15);
  assert.equal(station.totalPumps, 3);
});

test('flood cross-section geometry and normal depth', () => {
  const stations = [-15, -5, 5, 15];
  const elevations = [103, 100, 100, 103];
  const geom = m.crossSectionGeometry(stations, elevations, 101);
  close(geom.areaM2, 10 * 1 + 2 * 0.5 * (10 / 3) * 1, 1e-9);
  close(geom.topWidthM, 10 + 2 * 10 / 3, 1e-9);
  const nd = m.normalDepthFromSection(stations, elevations, 20, 0.03, 0.001);
  const g2 = m.crossSectionGeometry(stations, elevations, nd.waterElevation);
  const q = g2.areaM2 * g2.hydraulicRadiusM ** (2 / 3) * Math.sqrt(0.001) / 0.03;
  close(q, 20, 1e-7);
  const extent = m.floodExtentStations(stations, elevations, 101);
  close(extent.widthM, geom.topWidthM, 1e-9);
});

test('1D standard-step profile: uniform reach rises by slope x length', () => {
  const down = { name: 'd', chainageM: 0, stations: [-15, -5, 5, 15], elevations: [103, 100, 100, 103], n: 0.03 };
  const up = { name: 'u', chainageM: 1000, stations: [-15, -5, 5, 15], elevations: [104, 101, 101, 104], n: 0.03 };
  const nd = m.normalDepthFromSection(down.stations, down.elevations, 20, 0.03, 0.001);
  const profile = m.standardStepProfile([down, up], 20, nd.waterElevation);
  close(profile[1].waterElevation - profile[0].waterElevation, 1.0, 1e-6);
  close(profile[1].velocityMs, profile[0].velocityMs, 1e-9);
  assert.ok(profile[1].froude < 1);
  close(m.interpolateWaterSurface(profile, 500), profile[0].waterElevation + 0.5, 1e-6);
  const depth = m.floodDepthAtGround(profile, 500, profile[0].waterElevation);
  close(depth.depthM, 0.5, 1e-6);
});

test('flood damage, EAD, hazard, levee freeboard', () => {
  const damage = m.floodDamageAtDepth(1, 100000, 'residential');
  close(damage.fraction, 0.45); close(damage.damage, 45000);
  const ead = m.expectedAnnualDamage([
    { exceedanceProbability: 0.5, damage: 0 },
    { exceedanceProbability: 0.1, damage: 100 },
    { exceedanceProbability: 0.01, damage: 1000 },
  ]);
  close(ead, 0.4 * 50 + 0.09 * 550, 1e-9);
  assert.equal(m.hazardRating(2, 2).category, 'extreme');
  const checks = m.leveeFreeboardCheck(
    [{ chainageM: 0, waterElevation: 101 }, { chainageM: 100, waterElevation: 102 }],
    [{ chainageM: 0, crestElevation: 103 }, { chainageM: 100, crestElevation: 102.2 }],
  );
  assert.ok(checks[0].ok && !checks[1].ok);
  assert.ok(m.bridgeAffluxM(50, 20, 40) > 0);
});

test('RUSLE, MUSLE, sediment delivery, Shields, settling', () => {
  const rusle = m.rusleSoilLoss({
    rainfallErosivityR: 100, soilErodibilityK: 0.3, slopeLengthM: 50,
    slopePercent: 5, coverC: 0.2, practiceP: 0.9,
  });
  assert.ok(rusle.soilLossTHaYear > 0);
  assert.ok(m.lsFactor(50, 10) > m.lsFactor(50, 2));
  const musle = m.musleSedimentYield({
    runoffVolumeM3: 10000, peakFlowM3s: 5, soilErodibilityK: 0.3,
    ls: rusle.lsFactor, coverC: 0.2, areaHa: 100,
  });
  assert.ok(musle.totalTonnes > 0);
  assert.ok(m.sedimentDeliveryRatio(1) > m.sedimentDeliveryRatio(100));
  close(m.shieldsParameter(m.criticalShearPa(0.02), 0.02), 0.045, 1e-12);
  assert.equal(m.meyerPeterMuller(1, 0.05).mobile, false);
  assert.ok(m.meyerPeterMuller(100, 0.02).bedloadM2s > 0);
  const stokes = m.stokesSettlingVelocityMs(0.00005);
  assert.ok(stokes > 0 && stokes < 0.01);
  assert.ok(m.settlingVelocityMs(0.001) > m.settlingVelocityMs(0.0001));
});

test('DO saturation and Streeter-Phelps sag minimum at critical point', () => {
  close(m.doSaturationMgL(20), 9.09, 0.02);
  assert.ok(m.doSaturationMgL(5) > m.doSaturationMgL(25));
  const opts = { bod0MgL: 20, kdPerDay: 0.3, kaPerDay: 0.8, initialDeficitMgL: 1, tempC: 20, velocityMs: 0.5 };
  const crit = m.criticalDeficitPoint(opts);
  const sag = m.doSagCurve(opts, 10, 200);
  close(sag.minDOMgL, m.doSaturationMgL(20) - crit.criticalDeficitMgL, 0.02);
  const atCrit = m.streeterPhelpsDO({ ...opts, days: crit.criticalDays });
  const before = m.streeterPhelpsDO({ ...opts, days: crit.criticalDays / 2 });
  const after = m.streeterPhelpsDO({ ...opts, days: crit.criticalDays * 2 });
  assert.ok(atCrit.doMgL < before.doMgL && atCrit.doMgL < after.doMgL);
  close(m.bodDecay(20, 0.3, 0), 20);
  close(m.bod5ToUltimate(m.bodExerted(20, 0.3, 5), 0.3), 20, 1e-12);
});

test('reaeration formulas positive and depth-sensitive', () => {
  assert.ok(m.reaerationOConnorDobbins(0.5, 1) > m.reaerationOConnorDobbins(0.5, 3));
  assert.ok(m.reaerationChurchill(0.5, 1) > 0);
  assert.ok(m.reaerationOwensGibbs(0.3, 0.3) > 0);
  assert.ok(m.reaerationTsivoglou(0.001, 0.5) > 0);
  close(m.temperatureCorrection(0.3, 30, 1.047), 0.3 * 1.047 ** 10, 1e-12);
});

test('water quality: mixing, TSI, WQI, dilution, wasteload', () => {
  close(m.mixingConcentration([10, 2], [5, 50]), (50 + 100) / 12, 1e-12);
  const tsi = m.carlsonTSI(2, 20, 50);
  assert.ok(tsi.meanTSI > 40);
  const wqi = m.waterQualityIndex({ doPercent: 95, ph: 7.5, bodMgL: 1, turbidityNTU: 2, nitrateMgL: 1 });
  assert.ok(wqi.wqi > 80);
  const poor = m.waterQualityIndex({ doPercent: 30, ph: 5, bodMgL: 20, turbidityNTU: 100 });
  assert.ok(poor.wqi < wqi.wqi);
  close(m.requiredDilutionFlow(1, 100, 0, 10), 9, 1e-12);
  const wla = m.wasteloadAllocation({
    riverFlowM3s: 5, riverBodMgL: 2, targetDeficitMgL: 3, kdPerDay: 0.3, kaPerDay: 0.8,
  });
  assert.ok(wla.allowableMixedBodMgL > 0);
  close(m.nitrogenOxygenDemand(2), 9.14);
});

test('export CSV round trip, SVG structure, JSON', () => {
  const csv = m.hydrographCSV([0, 1, 2], [1.5, 3, 2], { outflow_m3s: [1, 2, 2.5] });
  const parsed = m.parseCSV(csv);
  assert.deepEqual(parsed.headers, ['time_h', 'flow_m3s', 'outflow_m3s']);
  close(parsed.rows[1].flow_m3s, 3);
  const quoted = m.toCSV(['name', 'value'], [['a,"b"', 1]]);
  assert.equal(m.parseCSV(quoted).rows[0].name, 'a,"b"');
  const svg = m.hydrographSVG([0, 1, 2], [1, 5, 2], [1, 3, 2]);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('<polyline'));
  assert.ok(svg.includes('inflow') && svg.includes('outflow'));
  const xsSvg = m.crossSectionSVG([-10, 0, 10], [103, 100, 103], 101.5);
  assert.ok(xsSvg.includes('water surface'));
  const bars = m.barChartSVG(['a', 'b'], [3, 7], { title: 'test' });
  assert.ok(bars.includes('<rect'));
  assert.deepEqual(m.parseScenarioJSON(m.scenarioJSON({ a: 1 })), { a: 1 });
});

test('design storm pipeline end-to-end attenuates through reach and reservoir', () => {
  const result = m.designStormPipeline({
    areaKm2: 10, cn: 75, lagHours: 1.5,
    idf: { a: 1100, b: 12, c: 0.75 },
    reach: { kHours: 2, x: 0.2 },
    reservoir: {
      elevations: [100, 102, 104, 106], areas: [0, 50000, 120000, 200000],
      outlets: [
        { type: 'weir', elevation: 103, lengthM: 10 },
        { type: 'orifice', elevation: 100, diameterM: 0.8 },
      ],
      initialElevation: 101,
    },
    channel: {
      spec: { type: 'trapezoidal', bottomWidthM: 5, sideSlope: 1.5 },
      n: 0.03, slope: 0.001, bankfullDepthM: 3,
    },
  });
  assert.ok(result.totalRainMm > result.totalRunoffMm);
  assert.ok(result.hydrograph.peakM3s > result.finalPeakM3s);
  assert.ok(result.channelCheck.normalDepthM > 0);
  assert.ok(result.channelCheck.capacityAtBankfullM3s > result.finalPeakM3s);
  const summary = m.summarizePipeline(result);
  assert.ok(Number(summary.finalPeakM3s) > 0);
  const report = m.buildReportMarkdown('Water2 report', [
    { heading: 'Results', table: { headers: ['metric', 'value'], rows: [['peak', result.finalPeakM3s]] } },
  ]);
  assert.ok(report.includes('# Water2 report'));
  assert.ok(report.includes('| metric | value |'));
});

test('validation errors are explicit', () => {
  assert.throws(() => m.scsRunoffMm(100, 101), RangeError);
  assert.throws(() => m.muskingumRoute([1], 2, 0.2, 1), TypeError);
  assert.throws(() => m.normalDepth({ type: 'rectangular', widthM: 1 }, 1000, 0.03, 0.0001, 1), RangeError);
  assert.throws(() => m.dutyPoint(20, 100, 30, 100), RangeError);
  assert.throws(() => m.toCSV(['a'], [[1, 2]]), RangeError);
  assert.equal(m.moduleInfo().id, 'cad15');
});

test('suwaki cad15: aria-valuetext z wartoscia i jednostka', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../play/cad15.html', import.meta.url), 'utf8');
  assert.ok(html.includes("el.setAttribute('aria-valuetext', out.textContent)"));
});
