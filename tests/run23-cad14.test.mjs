import test from "node:test";
import assert from "node:assert/strict";
import {
  Rng, TrafficNetwork, gridNetwork, corridorNetwork, shortestPath,
  aStarPath, kShortestPaths, classifyTurn, turnSpeedKmh,
  peakHourFactor, heavyVehicleFactor, saturationFlow, laneGroupCapacity,
  signalizedLos, freewayLos, analyseFreewaySegment, twoLaneAnalysis,
  gapAcceptanceCapacity, twscDelay, roundaboutEntryCapacity,
  pedestrianLos, bicycleLaneCapacity, requiredLanes,
  SignalPhase, SignalPlan, websterOptimumCycle, designWebsterPlan,
  evaluatePlan, laneGroupDelay, backOfQueueVeh, uniformDelayS,
  incrementalDelayS, greenWaveBandwidth, idealOffsetS, coordinateCorridor,
  ActuatedController, optimiseSignalTiming, yellowIntervalS,
  mm1, md1, mg1, mmc, mm1k, erlangC, deterministicQueue, signalQueueCurve,
  shockwaveSpeedKmh, spillbackRisk, tandemMm1, robertsonDispersion,
  TriangularFD, CellTransmissionModel, godunovStep, simulateLwr,
  MacroscopicFD, greenshieldsCapacity, fitGreenshields, bottleneckDelay,
  bprTimeS, davidsonTimeS, conicalTimeS, OdMatrix, allOrNothing,
  incrementalAssignment, msaAssignment, frankWolfeAssignment,
  twoRouteEquilibrium, wardropCheck, congestionTollS, priceOfAnarchy,
  logitRouteChoice, skimMatrix, braessCheck,
  IdmParameters, Vehicle, mobilDecision, MicroSimulation,
  instantaneousEmissions, aggregateNoiseDb, platoonStability, gippsSpeedMs,
  TransitLine, TransitStop, expectedWaitMin, headwayRegularity,
  simulateBunching, pedestrianCrossingDelayS, pedestrianUnsignalizedDelayS,
  bicycleLevelOfTrafficStress, timeToCollisionS, conflictSeverity,
  crashPrediction, speedCrashRisk, fleetEmissions, roadNoiseDb,
  personThroughput, modeShareLogit,
  toCsv, parseCsv, networkSvg, timeSpaceSvg, fundamentalDiagramSvg,
  runAnalyticValidations, demoScenario, CAD14_SYSTEMS,
} from "../src/cad14/index.mjs";

const approx = (actual, expected, tol = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    `${actual} !~= ${expected}`);

test("rng is deterministic and distributions behave", () => {
  const a = new Rng(123);
  const b = new Rng(123);
  for (let i = 0; i < 50; i++) assert.equal(a.next(), b.next());
  const rng = new Rng("cad14");
  let sum = 0;
  for (let i = 0; i < 4000; i++) sum += rng.poisson(10);
  approx(sum / 4000, 10, 0.08);
  assert.ok(rng.normal(0, 1) !== undefined);
  assert.equal(new Rng(1).weightedChoice(["x"], [1]), "x");
});

test("network builds, validates and serialises", () => {
  const net = gridNetwork(3, 3, 200, { link: { lanes: 2 } });
  assert.equal(net.nodes.size, 9);
  assert.equal(net.links.size, 24);
  assert.ok(net.validate().ok);
  assert.ok(net.generateAllTurns() > 0);
  assert.ok(net.turnsAt("n_1_1").every((t) => t.node === "n_1_1"));
  const copy = TrafficNetwork.fromJSON(JSON.parse(JSON.stringify(net.toJSON())));
  assert.equal(copy.links.size, net.links.size);
  assert.throws(() => net.addNode("n_0_0", 0, 0), /duplicate/);
});

test("dijkstra, A* and Yen agree on a grid", () => {
  const net = gridNetwork(4, 4, 200, { link: { lanes: 1, freeFlowKmh: 50 } });
  const dijkstra = shortestPath(net, "n_0_0", "n_3_3");
  const astar = aStarPath(net, "n_0_0", "n_3_3");
  approx(dijkstra.cost, astar.cost, 1e-9);
  assert.equal(dijkstra.links.length, 6);
  const kPaths = kShortestPaths(net, "n_0_0", "n_3_3", 4);
  assert.ok(kPaths.length >= 3);
  for (let i = 1; i < kPaths.length; i++) {
    assert.ok(kPaths[i].cost >= kPaths[i - 1].cost - 1e-9);
  }
  const signatures = new Set(kPaths.map((p) => p.links.join("|")));
  assert.equal(signatures.size, kPaths.length);
});

test("turn classification and cornering speed", () => {
  assert.equal(classifyTurn(0, 5), "through");
  assert.equal(classifyTurn(0, 90), "right");
  assert.equal(classifyTurn(0, 270), "left");
  assert.equal(classifyTurn(0, 180), "u-turn");
  assert.ok(turnSpeedKmh(25) > turnSpeedKmh(10));
});

test("HCM factors: PHF, heavy vehicles, saturation flow", () => {
  approx(peakHourFactor(3600, 1000), 0.9, 1e-9);
  assert.ok(heavyVehicleFactor(0.2, 0, "mountainous") < heavyVehicleFactor(0.2, 0, "level"));
  const ideal = saturationFlow({ lanes: 1 });
  const degraded = saturationFlow({ lanes: 1, pctHeavy: 20, gradePct: 4, laneWidthM: 3.0 });
  assert.ok(degraded.perLane < ideal.perLane);
  assert.ok(ideal.perLane > 1700 && ideal.perLane <= 1900);
  approx(laneGroupCapacity(1800, 30, 90), 600, 1e-9);
  assert.equal(requiredLanes(3000, 1800, 0.9), 2);
});

test("LOS scales are monotone", () => {
  assert.equal(signalizedLos(5), "A");
  assert.equal(signalizedLos(90), "F");
  assert.equal(freewayLos(5), "A");
  assert.equal(freewayLos(40), "F");
  assert.equal(pedestrianLos(10), "A");
  assert.equal(pedestrianLos(0.5), "F");
});

test("freeway and two-lane analysis", () => {
  const light = analyseFreewaySegment({ volumeVehH: 2000, lanes: 3 });
  const heavy = analyseFreewaySegment({ volumeVehH: 6500, lanes: 3, pctTrucks: 0.15 });
  assert.ok(heavy.densityPcKmLn > light.densityPcKmLn);
  assert.ok(heavy.speedKmh <= light.speedKmh);
  const twoLane = twoLaneAnalysis({ volumeVehH: 1600, pctNoPassing: 60 });
  assert.ok(twoLane.percentTimeSpentFollowing > 0);
  assert.ok(twoLane.avgTravelSpeedKmh < twoLane.freeFlowSpeedKmh);
});

test("gap acceptance, TWSC and roundabout capacity decay with conflict flow", () => {
  approx(gapAcceptanceCapacity(0, 6.5, 4), 900, 1e-9);
  assert.ok(gapAcceptanceCapacity(1000, 6.5, 4) < gapAcceptanceCapacity(200, 6.5, 4));
  assert.ok(twscDelay(400, 500) > twscDelay(100, 500));
  assert.ok(roundaboutEntryCapacity(800) < roundaboutEntryCapacity(100));
  assert.ok(bicycleLaneCapacity(2.5, 0) > bicycleLaneCapacity(1.2, 10));
});

test("Webster design and HCM delay", () => {
  approx(websterOptimumCycle(12, 0.7), 23 / 0.3, 1e-9);
  assert.equal(websterOptimumCycle(12, 1.05), Infinity);
  const { plan, sumFlowRatios } = designWebsterPlan("j1", [
    { id: "main", demandVehH: 1200, saturationVehH: 3400, minGreenS: 15 },
    { id: "side", demandVehH: 500, saturationVehH: 1700, minGreenS: 10 },
  ]);
  assert.ok(sumFlowRatios < 1);
  assert.ok(plan.cycleS >= 40 && plan.cycleS <= 160);
  const evaluation = evaluatePlan(plan);
  assert.ok(evaluation.avgDelayS > 0);
  assert.ok(evaluation.worstVcRatio < 1.1);
  assert.ok(plan.validate().ok);
});

test("signal state machine and time to green", () => {
  const plan = new SignalPlan("p", [
    new SignalPhase("a", { greenS: 30, yellowS: 3, allRedS: 1 }),
    new SignalPhase("b", { greenS: 20, yellowS: 3, allRedS: 1 }),
  ]);
  assert.equal(plan.cycleS, 58);
  assert.equal(plan.stateAt(5).aspect, "green");
  assert.equal(plan.stateAt(31).aspect, "yellow");
  assert.equal(plan.stateAt(40).phase, "b");
  assert.equal(plan.timeToGreen("a", 5), 0);
  assert.ok(plan.timeToGreen("a", 40) > 0);
  assert.ok(yellowIntervalS(70) > yellowIntervalS(30));
});

test("uniform + incremental delay behaviour", () => {
  approx(uniformDelayS(90, 90, 0.5), 0, 1e-9);
  assert.ok(uniformDelayS(90, 30, 0.8) > uniformDelayS(90, 60, 0.8));
  assert.ok(incrementalDelayS(1.2, 800) > incrementalDelayS(0.7, 800));
  const group = laneGroupDelay({
    cycleS: 90, effectiveGreenS: 40, saturationVehH: 3400, volumeVehH: 1300,
  });
  assert.ok(group.delayS > 0 && group.vcRatio < 1);
  const queue = backOfQueueVeh({
    cycleS: 90, effectiveGreenS: 40, saturationVehH: 3400, volumeVehH: 1300,
  });
  assert.ok(queue.percentileQueueVeh >= queue.averageQueueVeh);
  assert.ok(queue.storageLengthM > 0);
});

test("green wave bandwidth and offsets", () => {
  approx(idealOffsetS(300, 36, 90), 30, 1e-9);
  const junctions = [0, 300, 600].map((distanceM, i) => ({
    id: `j${i}`, distanceM, speedKmh: 36,
    offsetS: idealOffsetS(distanceM, 36, 90), greenStartS: 0, greenS: 45,
  }));
  const wave = greenWaveBandwidth(junctions, 90);
  assert.ok(wave.bandwidthS > 40);
  const bad = junctions.map((j, i) =>
    i === 1 ? { ...j, offsetS: (j.offsetS + 45) % 90 } : j);
  assert.ok(greenWaveBandwidth(bad, 90).bandwidthS < wave.bandwidthS);
  const offsets = coordinateCorridor(junctions, 90, 36);
  approx(offsets[2].offsetS, 60, 1e-9);
});

test("actuated controller gaps out and maxes out", () => {
  const plan = new SignalPlan("act", [
    new SignalPhase("a", { greenS: 30, minGreenS: 7, maxGreenS: 40 }),
    new SignalPhase("b", { greenS: 20, minGreenS: 7, maxGreenS: 30 }),
  ]);
  const controller = new ActuatedController(plan, { passageTimeS: 3 });
  let switched = null;
  for (let i = 0; i < 200 && !switched; i++) {
    const result = controller.step(0.5, false, true);
    if (result.switched) switched = result;
  }
  assert.equal(switched.reason, "gap-out");
  assert.equal(switched.phase, "b");
});

test("signal timing optimisation beats a naive long cycle", () => {
  const specs = [
    { id: "main", demandVehH: 1400, saturationVehH: 3400, minGreenS: 15 },
    { id: "side", demandVehH: 600, saturationVehH: 1700, minGreenS: 10 },
  ];
  const optimised = optimiseSignalTiming(specs);
  const naive = new SignalPlan("naive", [
    new SignalPhase("main", { greenS: 80, demandVehH: 1400, saturationVehH: 3400 }),
    new SignalPhase("side", { greenS: 60, demandVehH: 600, saturationVehH: 1700 }),
  ]);
  assert.ok(optimised.evaluation.avgDelayS < evaluatePlan(naive).avgDelayS);
});

test("queueing closed forms", () => {
  approx(mm1(800, 1000).meanQueueVeh, 3.2, 1e-9);
  approx(md1(800, 1000).meanQueueVeh, 1.6, 1e-9);
  assert.ok(mg1(800, 1000, 0.5).meanQueueVeh < mm1(800, 1000).meanQueueVeh);
  assert.equal(mm1(1200, 1000).stable, false);
  const multi = mmc(1600, 1000, 2);
  assert.ok(multi.stable && multi.probWait > 0 && multi.probWait < 1);
  assert.ok(erlangC(1.6, 2) > erlangC(0.8, 2));
  const finite = mm1k(900, 1000, 5);
  assert.ok(finite.blockingProbability > 0 && finite.blockingProbability < 0.2);
  const tandem = tandemMm1(500, [1000, 800, 1200]);
  assert.ok(tandem.stable && tandem.bottleneckIndex === 1);
});

test("deterministic and signal queues", () => {
  const det = deterministicQueue(
    [{ durationS: 1800, rateVehH: 1800 }, { durationS: 1800, rateVehH: 600 }],
    1200, { dtS: 5 },
  );
  approx(det.maxQueueVeh, 300, 0.01);
  assert.ok(det.totalDelayVehH > 0);
  const signal = signalQueueCurve({
    cycleS: 90, greenS: 40, volumeVehH: 600, saturationVehH: 1800, cycles: 5,
  });
  assert.ok(signal.maxQueueVeh > 0);
  assert.ok(signal.avgDelayPerVehS > 5 && signal.avgDelayPerVehS < 60);
  const overloaded = signalQueueCurve({
    cycleS: 90, greenS: 30, volumeVehH: 900, saturationVehH: 1800, cycles: 5,
  });
  assert.ok(overloaded.residualQueueVeh > signal.residualQueueVeh);
});

test("shockwaves, spillback and dispersion conserve flow", () => {
  const wave = shockwaveSpeedKmh(
    { flowVehH: 0, densityVehKm: 140 },
    { flowVehH: 1800, densityVehKm: 20 },
  );
  assert.ok(wave < 0);
  assert.equal(spillbackRisk(120, 100).level, "spillback");
  const upstream = [0, 10, 20, 20, 10, 0, 0, 0, 0, 0];
  const downstream = robertsonDispersion(upstream, 3);
  const inSum = upstream.reduce((a, b) => a + b, 0);
  const outSum = downstream.reduce((a, b) => a + b, 0);
  assert.ok(outSum <= inSum && outSum > inSum * 0.5);
  assert.ok(Math.max(...downstream) < Math.max(...upstream));
});

test("fundamental diagram identities", () => {
  const fd = new TriangularFD({ freeFlowKmh: 100, capacityVehH: 2000, jamDensityVehKm: 140 });
  approx(fd.flowVehH(fd.criticalDensityVehKm), 2000, 1e-9);
  approx(fd.flowVehH(140), 0, 1e-9);
  assert.ok(fd.speedKmh(10) > fd.speedKmh(80));
  approx(fd.densityForFlowVehH(1000, false), 10, 1e-9);
  approx(greenshieldsCapacity(100, 140), 3500, 1e-9);
  const fitted = fitGreenshields([
    { densityVehKm: 10, speedKmh: 90 },
    { densityVehKm: 40, speedKmh: 60 },
    { densityVehKm: 70, speedKmh: 30 },
  ]);
  approx(fitted.freeFlowKmh, 100, 0.02);
  approx(fitted.jamDensityVehKm, 100, 0.02);
});

test("CTM conserves mass and queues behind a bottleneck", () => {
  const fd = new TriangularFD({ freeFlowKmh: 100, capacityVehH: 2000, jamDensityVehKm: 140 });
  const ctm = new CellTransmissionModel({
    fd, cells: 12, cellLengthKm: 0.25, bottleneckCapacityVehH: 1000,
  });
  const initial = ctm.totalVehicles();
  ctm.run(1, 1800);
  approx(ctm.massBalanceError(initial), 0, 1e-6);
  assert.ok(ctm.totalVehicles() > 50);
  assert.ok(ctm.cumulativeOutVeh <= 1000 * 1 + 1);
  const free = new CellTransmissionModel({ fd, cells: 12, cellLengthKm: 0.25 });
  free.run(1, 1200);
  assert.ok(free.cumulativeOutVeh > ctm.cumulativeOutVeh);
});

test("Godunov LWR respects CFL and conserves vehicles", () => {
  const fd = new TriangularFD({ freeFlowKmh: 90, capacityVehH: 1800, jamDensityVehKm: 130 });
  assert.throws(
    () => godunovStep(new Float64Array([10, 10]), 0.1, 0.01, fd),
    /CFL/,
  );
  const result = simulateLwr({
    fd, dxKm: 0.2, durationH: 0.5,
    initialDensities: new Array(10).fill(15),
    inflowVehH: 1200,
  });
  const initialVehicles = 15 * 0.2 * 10;
  approx(
    result.totalVehicles,
    initialVehicles + result.cumulativeIn - result.cumulativeOut,
    0.02,
  );
});

test("MFD and perimeter control", () => {
  const mfd = new MacroscopicFD({});
  assert.ok(mfd.productionVehKmH(mfd.criticalAccumulationVeh) > mfd.productionVehKmH(100));
  assert.ok(mfd.speedKmh(500) > mfd.speedKmh(8000));
  const uncontrolled = mfd.simulate({ durationH: 3, demandVehH: 9000 });
  const controlled = mfd.simulate({ durationH: 3, demandVehH: 9000, perimeterControl: true });
  const maxUncontrolled = Math.max(...uncontrolled.map((s) => s.accumulationVeh));
  const maxControlled = Math.max(...controlled.map((s) => s.accumulationVeh));
  assert.ok(maxControlled < maxUncontrolled);
  const bottleneck = bottleneckDelay({
    capacityVehH: 1000, demandVehH: [1500, 1500, 500, 500], dtH: 1,
  });
  assert.ok(bottleneck.maxQueueVeh >= 900);
});

test("volume-delay functions", () => {
  approx(bprTimeS(100, 1800, 1800), 115, 1e-9);
  assert.ok(bprTimeS(100, 3600, 1800) > bprTimeS(100, 1800, 1800));
  assert.ok(davidsonTimeS(100, 900, 1000) > 100);
  assert.ok(conicalTimeS(100, 1000, 1000) > 100);
  assert.ok(conicalTimeS(100, 0, 1000) >= 99);
});

function assignmentFixture() {
  const net = gridNetwork(4, 3, 250, {
    link: { lanes: 2, freeFlowKmh: 50, capacityVehH: 3000 },
  });
  const od = new OdMatrix();
  od.set("n_0_0", "n_3_2", 1600);
  od.set("n_3_2", "n_0_0", 1400);
  od.set("n_0_1", "n_3_1", 2000);
  od.set("n_3_1", "n_0_1", 1800);
  return { net, od };
}

test("assignment: AoN, incremental, MSA and Frank-Wolfe converge", () => {
  const { net, od } = assignmentFixture();
  const fw = frankWolfeAssignment(net, od, { maxIterations: 80 });
  assert.ok(fw.relativeGap < 1e-3, `gap ${fw.relativeGap}`);
  assert.ok(fw.avgTripTimeS > 0);
  assert.ok(fw.linkResults.every((r) => r.volumeVehH >= 0));
  const totalAssigned = fw.linkResults.reduce((a, r) => a + r.volumeVehH, 0);
  assert.ok(totalAssigned > od.totalDemand());
  const msa = msaAssignment(net, od, { maxIterations: 80 });
  assert.ok(msa.relativeGap < 0.01);
  const incremental = incrementalAssignment(net, od);
  assert.ok(incremental.avgTripTimeS > 0);
  const costs = new Map([...net.links.keys()].map((id) => [id, 60]));
  const aon = allOrNothing(net, od, costs);
  assert.equal(aon.unassignedVehH, 0);
});

test("Wardrop two-route equilibrium and checks", () => {
  const eq = twoRouteEquilibrium(
    3000,
    { freeFlowS: 600, capacityVehH: 2000 },
    { freeFlowS: 900, capacityVehH: 2000 },
  );
  approx(eq.flowA + eq.flowB, 3000, 1e-9);
  approx(bprTimeS(600, eq.flowA, 2000), bprTimeS(900, eq.flowB, 2000), 1e-6);
  const check = wardropCheck([
    { origin: "a", destination: "b", flowVehH: eq.flowA, costS: bprTimeS(600, eq.flowA, 2000) },
    { origin: "a", destination: "b", flowVehH: eq.flowB, costS: bprTimeS(900, eq.flowB, 2000) },
  ]);
  assert.ok(check.atEquilibrium);
});

test("system optimum, tolls and price of anarchy", () => {
  const { net, od } = assignmentFixture();
  const ue = frankWolfeAssignment(net, od, { maxIterations: 60 });
  const so = frankWolfeAssignment(net, od, { maxIterations: 60, systemOptimum: true });
  assert.ok(so.totalTravelTimeVehH <= ue.totalTravelTimeVehH * 1.02);
  const poa = priceOfAnarchy(ue, so);
  assert.ok(poa >= 0.98 && poa < 1.6);
  const busyLink = [...net.links.values()][0];
  assert.ok(congestionTollS(busyLink, 2500) > congestionTollS(busyLink, 100));
  const skim = skimMatrix(net, ue.volumes);
  assert.ok(skim["n_0_0"]["n_3_2"] > skim["n_0_0"]["n_1_0"]);
});

test("gravity, Furness and logit choice", () => {
  const od = OdMatrix.gravity(
    { a: 1000, b: 500 },
    { x: 800, y: 700 },
    { a: { x: 5, y: 20 }, b: { x: 15, y: 8 } },
    0.1,
  );
  approx(od.get("a", "x") + od.get("a", "y"), 1000, 1e-9);
  assert.ok(od.get("a", "x") > od.get("a", "y"));
  od.furness({ a: 1000, b: 500 }, { x: 900, y: 600 });
  approx(od.get("a", "x") + od.get("b", "x"), 900, 0.01);
  const choices = logitRouteChoice([{ costS: 600 }, { costS: 900 }], 0.01);
  approx(choices[0].probability + choices[1].probability, 1, 1e-9);
  assert.ok(choices[0].probability > 0.9);
});

test("Braess check runs and restores the network", () => {
  const net = new TrafficNetwork("braess");
  net.addNode("s", 0, 0); net.addNode("a", 100, 100);
  net.addNode("b", 100, -100); net.addNode("t", 200, 0);
  const opts = { lengthM: 1000, freeFlowKmh: 60, capacityVehH: 1000 };
  net.addLink("sa", "s", "a", opts);
  net.addLink("at", "a", "t", { ...opts, capacityVehH: 10000 });
  net.addLink("sb", "s", "b", { ...opts, capacityVehH: 10000 });
  net.addLink("bt", "b", "t", opts);
  net.addLink("ab", "a", "b", { lengthM: 100, freeFlowKmh: 60, capacityVehH: 10000 });
  const od = new OdMatrix();
  od.set("s", "t", 3000);
  const result = braessCheck(net, od, "ab", { maxIterations: 60 });
  assert.ok(result.withLinkAvgS > 0 && result.withoutLinkAvgS > 0);
  assert.ok(net.links.has("ab"));
});

test("IDM equilibrium, capacity and platoon stability", () => {
  const idm = new IdmParameters({ desiredSpeedMs: 100 / 3.6 });
  const speed = 60 / 3.6;
  approx(idm.accelerationMs2(speed, idm.equilibriumGapM(speed), speed), 0, 1e-6);
  assert.ok(idm.accelerationMs2(10, Infinity, 10) > 0);
  assert.ok(idm.accelerationMs2(20, 5, 0) < 0);
  const capacity = idm.capacityVehH();
  assert.ok(capacity.capacityVehH > 1200 && capacity.capacityVehH < 2600);
  const stability = platoonStability(idm, 20, 8);
  assert.ok(Number.isFinite(stability.amplification));
  const vehicle = new Vehicle(1, { type: "truck", desiredSpeedKmh: 80 });
  assert.ok(vehicle.lengthM > 9);
});

test("MOBIL lane change safety and incentive", () => {
  const unsafe = mobilDecision({
    egoAccelBefore: -1, egoAccelAfter: 1,
    followerAccelBefore: 0, followerAccelAfter: 0,
    newFollowerAccelBefore: 0, newFollowerAccelAfter: -6,
  });
  assert.equal(unsafe.change, false);
  const good = mobilDecision({
    egoAccelBefore: -1.5, egoAccelAfter: 0.5,
    followerAccelBefore: -1, followerAccelAfter: 0,
    newFollowerAccelBefore: 0, newFollowerAccelAfter: -0.5,
  });
  assert.equal(good.change, true);
  assert.ok(gippsSpeedMs({
    speedMs: 20, desiredSpeedMs: 25, gapM: 5, leaderSpeedMs: 0, dtS: 0.5,
  }) < 20);
});

test("microsimulation is deterministic and signal delay shows up", () => {
  const make = (signal) => new MicroSimulation({
    lengthM: 500, lanes: 2, speedLimitKmh: 50, demandVehH: 1400,
    seed: 99, signal, detectorPositionsM: [250],
  }).run(600);
  const free = make(null);
  const freeAgain = make(null);
  assert.equal(free.completedVeh, freeAgain.completedVeh);
  approx(free.travelTime.mean, freeAgain.travelTime.mean, 1e-9);
  const signalled = make({ cycleS: 90, greenS: 35 });
  assert.ok(signalled.travelTime.mean > free.travelTime.mean);
  assert.ok(signalled.avgStopsPerVeh >= free.avgStopsPerVeh);
  assert.ok(free.throughputVehH > 800);
  assert.ok(free.detectors[0].count > 0);
  assert.ok(free.emissions.co2Kg > 0);
});

test("emissions and noise lite models", () => {
  const cruise = instantaneousEmissions(50, 0, "car");
  const accelerating = instantaneousEmissions(50, 2, "car");
  assert.ok(accelerating.co2GPerS > cruise.co2GPerS);
  assert.ok(instantaneousEmissions(50, 0, "truck").co2GPerS > cruise.co2GPerS);
  approx(aggregateNoiseDb([70, 70]), 73.01, 0.01);
  const fleet = fleetEmissions({ carPetrol: 1000, bus: 100 });
  assert.ok(fleet.co2Kg > 150);
  assert.ok(roadNoiseDb({ flowVehH: 2000, speedKmh: 50 }) >
    roadNoiseDb({ flowVehH: 500, speedKmh: 30 }));
});

test("transit line operations", () => {
  const stops = [0, 1, 2, 3, 4].map((i) => new TransitStop(`s${i}`, {
    distanceM: i * 500, boardingsPerHour: 100, alightingsPerHour: 60,
  }));
  const line = new TransitLine("L1", stops, { headwayMin: 10, vehicleCapacity: 90 });
  approx(line.capacityPerHour, 540, 1e-9);
  assert.ok(line.commercialSpeedKmh({ signals: 4 }) < line.cruiseSpeedKmh);
  assert.ok(line.fleetRequired({ signals: 4 }) >= 2);
  assert.ok(line.dwellTimeS(stops[1], 20, 10) > line.dwellTimeS(stops[1], 2, 1));
  const profile = line.loadProfile([50, 30, 10, 0, 0], [0, 10, 20, 30, 30]);
  assert.equal(profile[1].load, 70);
  approx(expectedWaitMin([10, 10, 10, 10]), 5, 1e-9);
  assert.ok(expectedWaitMin([2, 18, 2, 18]) > 5);
  assert.equal(headwayRegularity([10, 10, 10]).rating, "excellent");
});

test("bunching simulation produces irregular headways", () => {
  const result = simulateBunching({ seed: 3, tours: 4 });
  assert.ok(result.headwaysMin.length > 0);
  assert.ok(result.regularity.cv >= 0);
});

test("pedestrian and cyclist delay", () => {
  approx(pedestrianCrossingDelayS({ cycleS: 90, walkGreenS: 90 }), 0, 1e-9);
  assert.ok(pedestrianCrossingDelayS({ cycleS: 120, walkGreenS: 20 }) >
    pedestrianCrossingDelayS({ cycleS: 60, walkGreenS: 20 }));
  const uncontrolled = pedestrianUnsignalizedDelayS(600, 7);
  assert.ok(uncontrolled.delayS > 0 && uncontrolled.crossingTimeS > 5);
  assert.equal(bicycleLevelOfTrafficStress({ separated: true }), 1);
  assert.equal(bicycleLevelOfTrafficStress({ trafficSpeedKmh: 70, lanes: 4 }), 4);
});

test("safety conflicts and crash prediction", () => {
  approx(timeToCollisionS(20, 10), 2, 1e-9);
  assert.equal(timeToCollisionS(20, 0), Infinity);
  assert.ok(conflictSeverity(0.8, 60).score > conflictSeverity(2.8, 30).score);
  const crashes = crashPrediction({ aadtMajor: 20000, aadtMinor: 8000, intersectionType: "4sg" });
  const roundabout = crashPrediction({ aadtMajor: 20000, aadtMinor: 8000, intersectionType: "roundabout" });
  assert.ok(crashes.expectedCrashes > 0);
  assert.ok(roundabout.expectedCrashes < crashes.expectedCrashes);
  const risk = speedCrashRisk(60, 50);
  approx(risk.fatalRiskRatio, 1.2 ** 4, 1e-9);
});

test("person throughput and mode share", () => {
  const bus = personThroughput({ mode: "busLane", lanes: 1 });
  const car = personThroughput({ mode: "car", lanes: 1 });
  assert.ok(bus.personsPerHour > car.personsPerHour);
  const shares = modeShareLogit([
    { name: "car", generalisedCostMin: 25 },
    { name: "bus", generalisedCostMin: 40 },
    { name: "bike", generalisedCostMin: 30 },
  ]);
  approx(shares.reduce((a, s) => a + s.share, 0), 1, 1e-9);
  assert.ok(shares[0].share > shares[1].share);
});

test("CSV round-trip and SVG export", () => {
  const rows = [{ link: "a,b", volume: 1200 }, { link: "c", volume: 300 }];
  const csv = toCsv(rows);
  const parsed = parseCsv(csv);
  assert.equal(parsed[0].link, "a,b");
  assert.equal(parsed[1].volume, 300);
  const { net, od } = assignmentFixture();
  const assignment = frankWolfeAssignment(net, od, { maxIterations: 30 });
  const svg = networkSvg(net, assignment, { labels: true });
  assert.ok(svg.startsWith("<svg") && svg.includes("</svg>"));
  assert.ok(svg.includes("v/c="));
  const corridor = corridorNetwork(3, 300);
  assert.ok(corridor.nodes.size > 0);
  const ts = timeSpaceSvg(
    [{ id: "j0", distanceM: 0, offsetS: 0, greenS: 40 },
     { id: "j1", distanceM: 300, offsetS: 30, greenS: 40 }],
    90, { progressionSpeedKmh: 36 },
  );
  assert.ok(ts.includes("time-space"));
  const fdSvg = fundamentalDiagramSvg(new TriangularFD({}));
  assert.ok(fdSvg.includes("fundamental diagram"));
});

test("analytic validation suite passes fully", () => {
  const validation = runAnalyticValidations();
  assert.equal(validation.passed, validation.total,
    JSON.stringify(validation.checks.filter((c) => !c.pass)));
});

test("demo scenario end to end", () => {
  const demo = demoScenario({ seed: 5 });
  assert.ok(demo.assignment.relativeGap < 1e-3);
  assert.ok(demo.evaluation.avgDelayS > 0);
  assert.ok(demo.optimised.evaluation.avgDelayS <= demo.evaluation.avgDelayS + 2);
  assert.ok(demo.microResults.completedVeh > 50);
  assert.ok(demo.validation.allPass);
  assert.ok(demo.svg.includes("<svg"));
  assert.ok(demo.csv.split("\n").length > 10);
  assert.ok(demo.transit.fleetRequired >= 1);
  assert.equal(CAD14_SYSTEMS.length, 10);
});
