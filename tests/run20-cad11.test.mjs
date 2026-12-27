import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../src/cad11/index.mjs";

const close = (actual, expected, tol, msg = "") => {
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} actual=${actual} expected=${expected} tol=${tol}`);
};
const relClose = (actual, expected, relTol, msg = "") => {
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected),
    `${msg} actual=${actual} expected=${expected} relTol=${relTol}`);
};

test("core: water properties at 20C and temperature trends", () => {
  const props = h.fluidProperties(20);
  close(props.density, 998.2, 1);
  close(props.kinematicViscosity, 1.004e-6, 5e-8);
  assert.ok(h.waterKinematicViscosity(5) > h.waterKinematicViscosity(35));
  assert.ok(h.waterVapourPressurePa(80) > h.waterVapourPressurePa(20));
  close(h.units.litresPerSecToM3s(50), 0.05, 1e-12);
  close(h.units.paToHeadM(h.units.headMToPa(10)), 10, 1e-12);
});

test("core: root finders and linear algebra", () => {
  close(h.bisect((x) => x * x - 2, 0, 2).root, Math.SQRT2, 1e-10);
  close(h.brent((x) => Math.cos(x) - x, 0, 1).root, 0.7390851332, 1e-9);
  close(h.newton((x) => x * x - 9, (x) => 2 * x, 2).root, 3, 1e-10);
  close(h.secant((x) => x * x - 9, 2, 4).root, 3, 1e-9);
  assert.deepEqual(h.solveLinearSystem([[2, 1], [1, 3]], [5, 10]).map((v) => Math.round(v)), [1, 3]);
  const fit = h.leastSquaresPolynomial([0, 1, 2, 3], [1, 3, 7, 13], 2);
  close(fit.coeffs[0], 1, 1e-9);
  close(fit.coeffs[2], 1, 1e-9);
  close(fit.rSquared, 1, 1e-12);
  assert.throws(() => h.bisect((x) => x * x + 1, -1, 1), /same sign/);
});

test("pipes: Colebrook laminar, turbulent, fully rough", () => {
  close(h.frictionFactorColebrook(1000, 0.001), 0.064, 1e-12);
  const f = h.frictionFactorColebrook(1e5, 0.0005);
  assert.ok(f > 0.018 && f < 0.021, `f=${f}`);
  close(Math.abs(h.colebrookResidual(1 / Math.sqrt(f), 1e5, 0.0005)), 0, 1e-10);
  relClose(h.frictionFactorHaaland(1e5, 0.0005), f, 0.02);
  relClose(h.frictionFactorSwameeJain(1e5, 0.0005), f, 0.02);
  relClose(h.frictionFactorChurchill(1e5, 0.0005), f, 0.02);
  relClose(h.frictionFactorSerghides(1e5, 0.0005), f, 0.005);
  relClose(h.frictionFactorColebrook(1e8, 0.01), h.frictionFactorFullyRough(0.01), 0.01);
});

test("pipes: Darcy-Weisbach head loss, minor losses, sign", () => {
  const pipe = { diameter: 0.3, length: 1000, roughness: 0.00012, minorK: 5 };
  const result = h.pipeHeadLoss(pipe, 0.08);
  assert.equal(result.regime, "turbulent");
  close(result.velocity, 0.08 / h.circleArea(0.3), 1e-12);
  close(result.headLoss, result.frictionLoss + result.minorLoss, 1e-12);
  assert.ok(result.headLoss > 2 && result.headLoss < 6, `headLoss=${result.headLoss}`);
  close(h.pipeHeadLoss(pipe, -0.08).headLoss, -result.headLoss, 1e-9);
  assert.equal(h.pipeHeadLoss(pipe, 0).headLoss, 0);
  const hw = h.hazenWilliamsHeadLoss({ ...pipe, hazenWilliamsC: 130 }, 0.08);
  assert.ok(hw > 0);
  relClose(h.hazenWilliamsFlow({ ...pipe, hazenWilliamsC: 130 }, hw), 0.08, 0.02);
});

test("pipes: inverse problems flow/diameter", () => {
  const pipe = { diameter: 0.25, length: 800, roughness: 0.000045 };
  const flow = h.flowForHeadLoss(pipe, 4);
  close(h.pipeHeadLoss(pipe, flow).headLoss, 4, 1e-8);
  const diameter = h.diameterForFlowAndGradient(0.05, 0.005);
  const check = h.pipeHeadLoss({ diameter, length: 1000, roughness: 0.000045 }, 0.05);
  close(check.headLoss / 1000, 0.005, 1e-7);
  close(h.diameterForVelocity(0.05, 1), Math.sqrt(0.2 / Math.PI), 1e-12);
});

test("pipes: fittings, expansion, series and parallel", () => {
  assert.equal(h.totalMinorK(["sharpEntrance", { type: "elbow90Flanged", count: 2 }]), 0.5 + 0.6);
  assert.ok(h.suddenExpansionK(0.1, 0.2) > 0.5);
  assert.ok(h.valveKFromOpening("gate", 0.5) > h.valveKFromOpening("gate", 1));
  const series = h.seriesPipesHeadLoss(
    [{ diameter: 0.2, length: 500 }, { diameter: 0.3, length: 500 }], 0.05);
  assert.ok(series.headLoss > 0);
  const parallel = h.parallelPipesHeadLoss(
    [{ diameter: 0.2, length: 500 }, { diameter: 0.3, length: 500 }], 0.08);
  close(parallel.flows[0] + parallel.flows[1], 0.08, 1e-9);
  assert.ok(parallel.flows[1] > parallel.flows[0]);
  close(h.pipeHeadLoss({ diameter: 0.2, length: 500 }, parallel.flows[0]).headLoss,
    parallel.headLoss, 1e-6);
});

test("pipes: sizing, profile, siphon, orifice, venturi", () => {
  const sizing = h.selectPipeDiameter(0.05, [0.1, 0.15, 0.2, 0.25, 0.3]);
  assert.ok(sizing.chosen.diameter >= 0.2);
  const profile = h.pipeProfileHeadLoss({ diameter: 0.3, length: 1000 }, 0.05,
    [{ chainage: 0, elevation: 0 }, { chainage: 500, elevation: 20 }, { chainage: 1000, elevation: 5 }],
    { startHead: 50 });
  assert.ok(profile.minPressureHead < profile.maxPressureHead);
  const siphon = h.siphonAnalysis({
    upstreamLevel: 10, crestElevation: 14, downstreamLevel: 8,
    pipe: { diameter: 0.2, length: 100 }, flow: 0.02,
  });
  assert.ok(siphon.crestPressureHeadGauge < 0);
  assert.equal(siphon.cavitationRisk, false);
  const q = h.orificeFlow({ diameter: 0.1, headDifference: 2 });
  close(h.orificeHeadLoss({ diameter: 0.1, flow: q }), 2, 1e-9);
  assert.ok(h.venturiFlow({ inletDiameter: 0.3, throatDiameter: 0.15, pressureDropPa: 5000 }) > 0);
  assert.ok(h.velocityAssessment(4, "distribution").ok === false);
});

test("network: gradient method continuity and energy", () => {
  const network = h.sampleNetwork();
  const result = h.solveNetwork(network);
  assert.equal(result.diagnostics.converged, true);
  assert.ok(result.diagnostics.maxContinuityResidual < 1e-9);
  for (const pipe of result.pipes) {
    const from = result.nodes.find((n) => n.id === pipe.from);
    const to = result.nodes.find((n) => n.id === pipe.to);
    close(from.head - to.head, pipe.headLoss, 1e-6, pipe.id);
  }
  const demand = 0.03 + 0.04 + 0.05 + 0.02;
  const inflow = result.pipes.filter((p) => p.from === "R").reduce((s, p) => s + p.flow, 0);
  close(inflow, demand, 1e-9);
  assert.ok(result.nodes.every((n) => n.pressureHead > 0));
});

test("network: Hardy-Cross agrees with gradient", () => {
  const network = h.sampleNetwork();
  const gradient = h.solveNetwork(network, { method: "gradient" });
  const hardyCross = h.solveNetwork(network, { method: "hardy-cross" });
  for (const pipe of gradient.pipes) {
    const other = hardyCross.pipes.find((p) => p.id === pipe.id);
    close(other.flow, pipe.flow, 1e-6, pipe.id);
  }
  const loops = h.fundamentalLoops(network);
  assert.equal(loops.length, network.pipes.length - network.nodes.length + 1);
  for (const closure of h.loopClosureCheck(network, gradient.flows)) {
    close(closure.closureError, 0, 1e-6);
  }
});

test("network: validation, fire flow, EPS, criticality", () => {
  assert.throws(() => h.solveNetwork({ nodes: [{ id: "A" }], pipes: [] }), /pipes/);
  assert.throws(() => h.validateNetwork({
    nodes: [{ id: "A", demand: 0.01 }],
    pipes: [{ id: "P", from: "A", to: "A", diameter: 0.2, length: 10 }],
  }), /self-loop|fixed-head/);
  const fire = h.fireFlowAnalysis(h.sampleNetwork(), "D", { requiredPressureHead: 14 });
  assert.ok(fire.fireFlow > 0.03);
  close(fire.residualPressureHead, 14, 0.01);
  const eps = h.extendedPeriodSimulation(h.sampleNetwork(), { hours: 24 });
  assert.equal(eps.length, 24);
  assert.ok(Math.max(...eps.map((s) => s.multiplier)) > 1.4);
  const criticality = h.pipeCriticality(h.sampleNetwork());
  assert.equal(criticality[0].pipeId, "P6");
  assert.equal(criticality[0].disconnected, true);
});

test("network: pump in pipe raises head", () => {
  const network = {
    nodes: [
      { id: "R", elevation: 0, fixedHead: 10, demand: 0 },
      { id: "A", elevation: 30, demand: 0.05 },
    ],
    pipes: [{
      id: "P1", from: "R", to: "A", length: 500, diameter: 0.25, roughness: 0.00012,
      pumpCurve: h.pumpCurveQuadratic(60, 2000),
    }],
  };
  const result = h.solveNetwork(network);
  assert.ok(result.nodes.find((n) => n.id === "A").pressureHead > 10);
  assert.ok(result.pipes[0].pumpGain > 40);
});

test("pumps: curves, operating point, duty, power", () => {
  const curve = h.pumpCurveQuadratic(50, 2000);
  close(curve.headAt(0), 50, 1e-12);
  close(curve.headAt(0.1), 30, 1e-12);
  const system = h.systemCurve(20, 1500);
  const point = h.operatingPoint(curve, system);
  close(point.flow, Math.sqrt(30 / 3500), 1e-10);
  const pump = { curve, efficiency: h.efficiencyParabola(0.09, 0.8) };
  const duty = h.pumpDuty(pump, system);
  assert.ok(duty.shaftPowerKw > duty.hydraulicPowerW / 1000);
  assert.equal(duty.withinPreferredRange, true);
  const fitted = h.pumpCurveFromPoints([
    { flow: 0, head: 50 }, { flow: 0.05, head: 45 }, { flow: 0.1, head: 30 },
  ]);
  close(fitted.headAt(0.05), 45, 1e-8);
  close(fitted.fitRSquared, 1, 1e-9);
  const tabulated = h.pumpCurveTabulated([
    { flow: 0, head: 50 }, { flow: 0.05, head: 45 }, { flow: 0.1, head: 30 },
  ]);
  close(tabulated.headAt(0.05), 45, 1e-9);
});

test("pumps: affinity, VSD, series, parallel", () => {
  const scaled = h.affinityLaws({ flow: 0.05, head: 40, powerW: 30000, speedRatio: 0.8 });
  close(scaled.flow, 0.04, 1e-12);
  close(scaled.head, 25.6, 1e-12);
  close(scaled.powerW, 15360, 1e-9);
  const curve = h.pumpCurveQuadratic(60, 2000);
  const system = h.systemCurve(20, 1500);
  const vsd = h.variableSpeedOperatingPoint(curve, system, 0.07);
  close(h.scalePumpCurve(curve, vsd.speedRatio).headAt(0.07), system.headAt(0.07), 1e-8);
  const series = h.pumpsInSeries([curve, curve]);
  close(series.headAt(0.05), 2 * curve.headAt(0.05), 1e-12);
  const parallel = h.pumpsInParallel([curve, curve]);
  close(parallel.headAt(0.1), curve.headAt(0.05), 1e-7);
  close(parallel.flowSplitAtHead(40).reduce((s, q) => s + q, 0),
    2 * Math.sqrt(20 / 2000), 1e-9);
});

test("pumps: NPSH, cavitation, specific speed, motor", () => {
  const flooded = h.npshAvailable({ suctionLevelElevation: 2, pumpElevation: 0, temperatureC: 20 });
  assert.ok(flooded.npsha > 11.5 && flooded.npsha < 12.5);
  assert.equal(flooded.floodedSuction, true);
  const lift = h.npshAvailable({
    suctionLevelElevation: -4, pumpElevation: 0, temperatureC: 60,
    suctionPipe: { diameter: 0.15, length: 20, minorK: 3 }, flow: 0.04,
  });
  assert.ok(lift.npsha < flooded.npsha);
  assert.equal(h.cavitationCheck({ npsha: 8, npshr: 3 }).ok, true);
  assert.equal(h.cavitationCheck({ npsha: 2, npshr: 3 }).cavitationRisk, "severe");
  assert.ok(h.maxSuctionLift({ temperatureC: 20, npshr: 3 }).maxLift < 8);
  assert.ok(h.atmosphericPressureAtAltitude(2000) < h.atmosphericPressureAtAltitude(0));
  const ns = h.specificSpeed({ flow: 0.05, head: 40, rpm: 2900 });
  assert.ok(ns.dimensionless > 0);
  assert.ok(h.motorSizing({ shaftPowerKw: 10 }).selectedKw >= 11);
});

test("open channel: sections and Manning normal depth", () => {
  const rect = h.rectangularSection(5, 2);
  assert.equal(rect.area, 10);
  close(rect.hydraulicRadius, 10 / 9, 1e-12);
  const trap = { type: "trapezoidal", bottomWidth: 3, sideSlope: 1.5 };
  const normal = h.normalDepth(trap, 8, 0.001, 0.03);
  close(h.manningFlow(trap, normal.depth, 0.001, 0.03).flow, 8, 1e-9);
  assert.equal(h.flowRegimeOpenChannel(normal.froude), "subcritical");
  const circ = h.circularSection(1, 0.5);
  close(circ.area, Math.PI / 8, 1e-12);
  const capacity = h.circularChannelCapacity(1, 0.005, 0.013);
  assert.ok(capacity.maxFlow > capacity.fullFlow);
  assert.ok(capacity.depthRatioAtMaxFlow > 0.9);
  relClose(capacity.halfFullFlow, capacity.fullFlow / 2, 0.03);
});

test("open channel: critical depth, specific energy, jump", () => {
  const crit = h.criticalDepth({ type: "rectangular", width: 4 }, 12);
  close(crit.depth, (144 / (h.G * 16)) ** (1 / 3), 1e-12);
  close(crit.froude, 1, 1e-9);
  const alt = h.alternateDepths({ type: "rectangular", width: 5 }, 10, 2.5);
  assert.ok(alt.supercriticalDepth < alt.criticalDepth);
  assert.ok(alt.subcriticalDepth > alt.criticalDepth);
  close(h.specificEnergy({ type: "rectangular", width: 5 }, alt.subcriticalDepth, 10), 2.5, 1e-8);
  const jump = h.hydraulicJumpRectangular({ width: 5, flow: 20, upstreamDepth: 0.8 });
  assert.ok(jump.downstreamDepth > jump.upstreamDepth);
  close(jump.energyLoss, jump.energyLossFormula, 1e-9);
  assert.ok(jump.downstreamFroude < 1);
  assert.throws(() => h.hydraulicJumpRectangular({ width: 5, flow: 5, upstreamDepth: 2 }), /supercritical/);
  const trapCrit = h.criticalDepth({ type: "trapezoidal", bottomWidth: 3, sideSlope: 1.5 }, 10);
  close(trapCrit.froude, 1, 0.01);
});

test("open channel: GVF, standard step, profile class", () => {
  const section = { type: "rectangular", width: 5 };
  const gvf = h.graduallyVariedProfile({
    section, flow: 10, slope: 0.001, manningN: 0.03, startDepth: 2, length: 500, steps: 20,
  });
  assert.equal(gvf.length, 21);
  assert.ok(gvf.at(-1).depth > 2);
  const stepped = h.standardStepProfile({
    section, flow: 10, slope: 0.001, manningN: 0.03, startDepth: 2,
    chainages: [0, 100, 200, 300],
  });
  for (let i = 1; i < stepped.length; i++) {
    assert.ok(stepped[i].totalHead < stepped[i - 1].totalHead);
  }
  const classification = h.profileClassification(section, 10, 0.001, 0.03, 2.5);
  assert.equal(classification.slopeType, "mild");
  assert.equal(classification.profile, "M1");
});

test("open channel: weirs, gate, culvert, best section", () => {
  const sharp = h.sharpCrestedWeirFlow({ crestLength: 3, head: 0.5 });
  assert.ok(sharp.flow > 1.8 && sharp.flow < 2.3, `flow=${sharp.flow}`);
  close(h.weirHeadForFlow("sharp", sharp.flow, { crestLength: 3 }), 0.5, 1e-9);
  assert.ok(h.vNotchWeirFlow({ angleDegrees: 90, head: 0.3 }).flow > 0.05);
  assert.ok(h.broadCrestedWeirFlow({ crestLength: 3, head: 0.5 }).flow < sharp.flow);
  const submerged = h.submergedWeirFlow({ crestLength: 3, upstreamHead: 0.5, downstreamHead: 0.4 });
  assert.ok(submerged.flow < submerged.freeFlow);
  assert.ok(h.sluiceGateFlow({ width: 2, gateOpening: 0.5, upstreamDepth: 3 }).flow > 2);
  const culvert = h.culvertInletControl({ diameter: 1.2, flow: 2, length: 20, slope: 0.01 });
  assert.ok(culvert.inletControlHeadwater > 0);
  const best = h.bestHydraulicSectionRectangular(10, 0.001, 0.03);
  close(best.width, 2 * best.depth, 1e-12);
  close(h.manningFlow({ type: "rectangular", width: best.width }, best.depth, 0.001, 0.03).flow, 10, 1e-8);
});

test("transient: wave speed, Joukowsky, closure classes", () => {
  const steel = h.waveSpeed({ diameter: 0.5, wallThickness: 0.01, material: "steel" });
  const pvc = h.waveSpeed({ diameter: 0.5, wallThickness: 0.02, material: "pvc" });
  assert.ok(steel.waveSpeed > 900 && steel.waveSpeed < 1400);
  assert.ok(pvc.waveSpeed < steel.waveSpeed);
  close(h.joukowskyHeadRise({ waveSpeed: 1200, velocityChange: 1.5 }), 1800 / h.G, 1e-12);
  close(h.criticalClosureTime(1000, 1000), 2, 1e-12);
  assert.equal(h.closureClassification({ length: 1000, waveSpeed: 1000, closureTime: 1 }).rapid, true);
  assert.equal(h.closureClassification({ length: 1000, waveSpeed: 1000, closureTime: 10 }).rapid, false);
  assert.ok(h.slowClosureHeadRise({ length: 1000, velocity: 1.5, closureTime: 10 })
    < h.joukowskyHeadRise({ waveSpeed: 1000, velocityChange: 1.5 }));
  assert.ok(h.requiredClosureTime({ length: 1000, velocity: 1.5, allowableHeadRise: 20 })
    .minimumClosureTime > 10);
});

test("transient: MOC instant and slow closure", () => {
  const diameter = 0.5;
  const area = h.circleArea(diameter);
  const base = {
    length: 1000, diameter, reservoirHead: 50, initialFlow: 1.2 * area,
    waveSpeed: 1000, reaches: 20,
  };
  const instant = h.methodOfCharacteristics({
    ...base, duration: 3, closureType: "instant", closureTime: 0.001,
  });
  const expected = h.joukowskyHeadRise({ waveSpeed: 1000, velocityChange: 1.2 });
  relClose(instant.maxHead - instant.initialValveHead, expected, 0.08);
  assert.equal(instant.envelope.length, 21);
  const slow = h.methodOfCharacteristics({ ...base, duration: 12, closureTime: 8 });
  assert.ok(slow.maxHead < instant.maxHead);
  const check = h.transientEnvelopeCheck(
    instant.envelope,
    instant.envelope.map((p) => ({ chainage: p.chainage, elevation: 0 })),
    16,
  );
  assert.equal(check.rows.length, 21);
  assert.ok(h.checkValveSlam({ reverseVelocity: 1.5, waveSpeed: 1000 }).severity === "severe");
  assert.ok(h.pumpTripSurgeEstimate({
    length: 1000, diameter, flow: 0.2, waveSpeed: 1000, staticHead: 50,
  }).minHead < 50);
});

test("transient: surge tank oscillation period", () => {
  const result = h.surgeTankOscillation({
    tunnelLength: 500, tunnelArea: 10, tankArea: 50, initialFlow: 20, duration: 300, dt: 1,
  });
  close(result.period, 2 * Math.PI * Math.sqrt((500 * 50) / (h.G * 10)), 1e-9);
  assert.ok(result.maxLevel > 3);
  assert.ok(result.minLevel < -3);
});

test("tanks: geometry, draining, simulation, routing", () => {
  const cyl = h.cylindricalTank({ diameter: 2, height: 3 });
  close(cyl.capacity, Math.PI * 3, 1e-12);
  close(cyl.levelForVolume(cyl.volumeAt(1.7)), 1.7, 1e-12);
  const sphere = h.sphericalTank({ diameter: 4 });
  close(sphere.capacity, (4 / 3) * Math.PI * 8, 1e-9);
  close(sphere.levelForVolume(sphere.volumeAt(1.3)), 1.3, 1e-9);
  const horizontal = h.horizontalCylinderTank({ diameter: 2, length: 5 });
  close(horizontal.volumeAt(1), horizontal.capacity / 2, 1e-9);
  const draining = h.tankDrainingTime({
    tank: cyl, orificeDiameter: 0.05, initialLevel: 2.25, finalLevel: 0,
  });
  const analytic = (2 * Math.PI * 1.5) / (0.62 * h.circleArea(0.05) * Math.sqrt(2 * h.G));
  relClose(draining.drainingTimeSeconds, analytic, 0.01);
  const sim = h.simulateTank({ tank: cyl, initialLevel: 0.5, inflow: 0.01, duration: 600, dt: 10 });
  assert.ok(sim.finalLevel > 0.5);
  const detention = h.detentionRouting({
    tank: h.cylindricalTank({ diameter: 20, height: 3 }),
    inflowHydrograph: [0, 1, 3, 5, 3, 1, 0],
    outletRating: (level) => 0.5 * Math.sqrt(level),
    dt: 600,
  });
  assert.ok(detention.peakOutflow < detention.peakInflow);
  assert.ok(detention.attenuationRatio < 1);
  const rippl = h.requiredStorageRippl([0.02, 0.02, 0.1, 0.1], 0.05, 3600);
  assert.ok(rippl.requiredStorage > 0);
});

test("catalog: pipes, pumps, selection", () => {
  const summary = h.catalogSummary();
  assert.ok(summary.pipeCount > 80);
  assert.ok(summary.pumpCount >= 20);
  const dn200 = h.pipeByDn(200, "ductileIronCementLined");
  assert.ok(dn200.innerDiameter > 0.2 && dn200.innerDiameter < 0.22);
  assert.ok(h.nearestPipeSize(0.19, "hdpe").innerDiameter >= 0.19);
  const sizing = h.catalogPipeSizing(0.05, { material: "ductileIronCementLined" });
  assert.ok(sizing.chosen);
  assert.ok(sizing.chosen.gradient <= 0.005);
  const pumps = h.selectPumpsForDuty({ flow: 0.05, head: 40 });
  assert.ok(pumps.length > 0);
  assert.ok(pumps[0].headAtDuty >= 30);
  assert.equal(h.pumpById("P-20").name, "fire pump");
  assert.throws(() => h.pipeByDn(999), /no catalog pipe/);
});

test("export: CSV round-trip, JSON, SVG, EPANET, markdown", () => {
  const rows = [{ id: "A", flow: 0.05, note: "x,y" }, { id: "B", flow: 0.1, note: "plain" }];
  const csv = h.toCsv(rows);
  const parsed = h.parseCsv(csv);
  assert.equal(parsed[0].note, "x,y");
  close(parsed[1].flow, 0.1, 1e-12);
  const network = h.sampleNetwork();
  const result = h.solveNetwork(network);
  const csvs = h.networkToCsv(result);
  assert.ok(csvs.nodes.includes("pressureHead"));
  assert.ok(csvs.pipes.includes("frictionFactor"));
  assert.deepEqual(h.fromJson(h.toJson({ a: 1 })), { a: 1 });
  const svg = h.svgPumpCurve(h.pumpCurveQuadratic(50, 2000), h.systemCurve(20, 1500), { maxFlow: 0.15 });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("polyline"));
  assert.ok(h.svgNetwork(network, result).includes("P1"));
  assert.ok(h.svgChannelSection({ type: "trapezoidal", bottomWidth: 3, sideSlope: 1.5 }, 2).includes("polygon"));
  assert.ok(h.svgProfile([{ chainage: 0, elevation: 0, hydraulicGradeLine: 10 },
    { chainage: 100, elevation: 5, hydraulicGradeLine: 9 }]).includes("HGL"));
  const inp = h.epanetInpExport(network);
  assert.ok(inp.includes("[JUNCTIONS]") && inp.includes("[PIPES]") && inp.includes("HEADLOSS"));
  assert.ok(h.networkReportMarkdown(network, result).includes("## Pipes"));
  assert.equal(h.geoJsonNetwork(network, result).type, "FeatureCollection");
});

test("validation suite: all analytic checks pass", () => {
  const suite = h.runValidationSuite();
  assert.equal(suite.failed, 0, suite.checks.filter((c) => !c.passed)
    .map((c) => `${c.name}: ${c.detail}`).join("; "));
  assert.ok(suite.total >= 20);
  assert.ok(h.validationReportMarkdown(suite).includes("checks passed"));
});

test("api surface: namespaces and version", () => {
  assert.ok(h.VERSION.includes("cad11"));
  for (const ns of ["core", "pipes", "network", "pumps", "openChannel", "transient", "tanks", "catalog", "export", "validation"]) {
    assert.ok(h.cad11[ns], ns);
  }
  assert.equal(typeof h.solveNetwork, "function");
  assert.equal(typeof h.methodOfCharacteristics, "function");
  assert.throws(() => h.pipeHeadLoss({ diameter: -1, length: 10 }, 0.1), /diameter/);
  assert.throws(() => h.frictionFactor(1e5, 0.001, "bogus"), /unknown friction/);
});
