import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from '../src/cad12/index.mjs';
const near = (actual, expected, tol = 1e-6) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} != ${expected} within ${tol}`);
test('complex arithmetic and polar form', () => {
  const product = cad.cMul(cad.cx(1, 2), cad.cx(3, -1));
  near(product.re, 5);
  near(product.im, 5);
  near(cad.cAbs(cad.cPolar(2, Math.PI / 3)), 2);
  near(cad.cDiv(cad.cx(5, 5), cad.cx(1, 2)).re, 3);
});
test('complex sqrt sinh cosh identities', () => {
  const z = cad.cx(3, 4);
  const root = cad.cSqrt(z);
  near(cad.cMul(root, root).re, 3, 1e-9);
  near(cad.cMul(root, root).im, 4, 1e-9);
  const diff = cad.cSub(cad.cMul(cad.cCosh(z), cad.cCosh(z)), cad.cMul(cad.cSinh(z), cad.cSinh(z)));
  near(diff.re, 1, 1e-9);
  near(diff.im, 0, 1e-9);
});
test('real and complex linear solvers', () => {
  const x = cad.solveLinear([[2, 1], [1, 3]], [5, 10]);
  near(x[0], 1);
  near(x[1], 3);
  const xc = cad.solveLinearCx([[cad.cx(0, 1), cad.cx(0, 0)], [cad.cx(0, 0), cad.cx(2, 0)]], [cad.cx(0, 2), cad.cx(4, 0)]);
  near(xc[0].re, 2);
  near(xc[1].re, 2);
  near(cad.determinant([[1, 2], [3, 4]]), -2);
});
test('matrix inverse round trip', () => {
  const a = [[cad.cx(2, 1), cad.cx(0, 1)], [cad.cx(1, 0), cad.cx(3, -1)]];
  const product = cad.matMulCx(a, cad.invertMatrixCx(a));
  near(product[0][0].re, 1, 1e-9);
  near(product[0][1].re, 0, 1e-9);
  near(product[1][1].re, 1, 1e-9);
});
test('per-unit bases and conversions', () => {
  near(cad.baseImpedanceOhm(110, 100), 121);
  near(cad.baseCurrentAmp(110, 100), 524.8638810810582, 1e-6);
  const zPu = cad.ohmToPu(cad.cx(12.1, 24.2), 110, 100);
  near(zPu.re, 0.1);
  near(zPu.im, 0.2);
  near(cad.puToOhm(zPu, 110, 100).im, 24.2);
  near(cad.convertImpedancePu(cad.cx(0.1, 0), 50, 110, 100, 110).re, 0.2);
});
test('three phase power formulas', () => {
  const result = cad.threePhasePowerMva(110, 524.8638810810582, 0.8);
  near(result.sMva, 100, 1e-6);
  near(result.pMw, 80, 1e-6);
  near(result.qMvar, 60, 1e-6);
  near(cad.currentFromPowerAmp(80, 60, 110), 524.8638810810582, 1e-6);
  near(cad.powerFactor(80, 60), 0.8);
});
test('symmetrical components balanced and unbalanced', () => {
  const balanced = cad.balancedPhaseVoltages(1, 0);
  const seq = cad.phaseToSequence(balanced.va, balanced.vb, balanced.vc);
  near(cad.cAbs(seq.positive), 1, 1e-9);
  near(cad.cAbs(seq.negative), 0, 1e-9);
  near(cad.cAbs(seq.zero), 0, 1e-9);
  near(cad.unbalanceFactorPercent(cad.cx(1, 0), cad.cx(-0.4, -0.8), cad.cx(-0.4, 0.8)) > 0, true);
});
test('clarke and park round trips', () => {
  const clarke = cad.clarkeTransform(10, -4, -6);
  const back = cad.inverseClarke(clarke.alpha, clarke.beta, clarke.zero);
  near(back.ia, 10, 1e-9);
  near(back.ib, -4, 1e-9);
  const park = cad.parkTransform(10, -4, -6, 0.7);
  const backPark = cad.inversePark(park.d, park.q, park.zero, 0.7);
  near(backPark.ic, -6, 1e-9);
});
test('catalog selections', () => {
  assert.ok(cad.selectConductor(500).ampacityA >= 500);
  assert.ok(cad.selectCable(200, { kv: 20 }).kv >= 20);
  assert.equal(cad.selectTransformer(0.8, 15, 0.4).mva, 1);
  assert.ok(cad.selectBreaker(500, 20, 12).breakingKa >= 20);
  assert.equal(cad.selectCtRatio(100).primaryA, 150);
  assert.ok(cad.selectFuse(100).ratingA >= 125);
  assert.equal(cad.nearestStandardVoltage(112), 110);
});
test('catalog derating and withstand', () => {
  near(cad.ambientDeratingFactor(30, 75, 30), 1);
  assert.ok(cad.groupingDeratingFactor(3) < cad.groupingDeratingFactor(2));
  assert.ok(cad.cableDerating({ circuits: 3 }).total < 1);
  near(cad.shortCircuitWithstandKa(95, 'Cu', 1), 13.585, 1e-9);
  near(cad.minimumAreaForFault(13.585, 1, 'Cu'), 95, 1e-6);
});
test('network builder validation and islands', () => {
  const net = cad.exampleThreeBus();
  const validation = cad.validateNetwork(net);
  assert.equal(validation.ok, true);
  assert.equal(validation.ybusSymmetric, true);
  assert.equal(cad.findIslands(net).length, 1);
  assert.equal(cad.busDegree(net, 3), 2);
  assert.throws(() => cad.addBus(net, { id: 1, kv: 110 }), /duplicate/);
});
test('ybus construction known entries', () => {
  const net = cad.exampleTwoBus();
  const ybus = cad.buildYbus(net);
  assert.equal(ybus.length, 2);
  near(ybus[0][1].re, ybus[1][0].re, 1e-12);
  near(ybus[0][1].im, ybus[1][0].im, 1e-12);
  assert.ok(ybus[0][0].im < 0);
});
test('newton raphson three bus', () => {
  const net = cad.exampleThreeBus();
  const result = cad.solveNewtonRaphson(net);
  assert.equal(result.converged, true);
  assert.ok(result.iterations <= 5);
  near(result.buses[2].vPu, 1.0013157863, 1e-7);
  near(result.buses[0].pMw, 71.9079088, 1e-5);
  near(result.pLossMw, 1.9079088, 1e-5);
});
test('gauss seidel agrees with newton', () => {
  const net = cad.exampleThreeBus();
  const nr = cad.solveNewtonRaphson(net);
  const gs = cad.solveGaussSeidel(net, { tolerance: 1e-10 });
  assert.equal(gs.converged, true);
  for (let i = 0; i < 3; i++) near(gs.magnitudes[i], nr.magnitudes[i], 1e-7);
});
test('fast decoupled agrees with newton', () => {
  const net = cad.exampleThreeBus();
  const nr = cad.solveNewtonRaphson(net);
  const fd = cad.solveFastDecoupled(net);
  assert.equal(fd.converged, true);
  near(fd.magnitudes[2], nr.magnitudes[2], 1e-7);
});
test('nine bus load flow', () => {
  const net = cad.exampleNineBus();
  const result = cad.solveNewtonRaphson(net);
  assert.equal(result.converged, true);
  near(cad.slackPower(result, net).pMw, 71.657887, 1e-4);
  near(result.magnitudes[4], 1.00102094, 1e-6);
  assert.equal(result.overloadedCount, 0);
});
test('two bus analytic against solver', () => {
  const analytic = cad.twoBusAnalytic(1.02, 0.02, 0.06, 0.6, 0.23);
  assert.equal(analytic.feasible, true);
  const solved = cad.solveNewtonRaphson(cad.exampleTwoBus());
  near(solved.magnitudes[1], analytic.vPu, 0.001);
  assert.equal(cad.twoBusAnalytic(1, 0.1, 0.5, 5, 3).feasible, false);
});
test('dc load flow and ptdf', () => {
  const net = cad.exampleThreeBus();
  const dc = cad.dcLoadFlow(net);
  near(dc.slackPMw, 70, 1e-9);
  near(dc.flows.find((f) => f.id === 'L13').pMw, 69.444444, 1e-5);
  const factors = cad.ptdf(net, 'L13');
  near(factors[3], -0.611111, 1e-5);
});
test('continuation and contingency', () => {
  const continuation = cad.continuationLoadFlow(cad.exampleTwoBus(), { step: 0.5, maxLambda: 2 });
  assert.equal(continuation.points.length, 5);
  assert.ok(continuation.points[4].minVoltagePu < continuation.points[0].minVoltagePu);
  const contingency = cad.contingencyNminus1(cad.exampleThreeBus());
  assert.equal(contingency.cases.length, 3);
  assert.ok(contingency.cases.every((c) => c.converged));
});
test('economic dispatch respects total and limits', () => {
  const dispatch = cad.economicDispatch([
    { id: 'A', pMinMw: 10, pMaxMw: 100, costA: 0.01, costB: 20 },
    { id: 'B', pMinMw: 10, pMaxMw: 100, costA: 0.02, costB: 25 },
  ], 100);
  near(dispatch.totalMw, 100, 1e-5);
  assert.ok(dispatch.units[0].pMw > dispatch.units[1].pMw);
});
test('overhead line parameters plausible', () => {
  const conductor = cad.findConductor('AFL-6 240');
  const params = cad.overheadLineParameters({ conductor, lengthKm: 100, spacingsM: [8, 8, 16], tempC: 50 });
  assert.ok(params.xOhmKm > 0.35 && params.xOhmKm < 0.5);
  assert.ok(params.bMicroSKm > 2 && params.bMicroSKm < 4);
  near(params.rOhm, params.rOhmKm * 100);
  const zc = cad.surgeImpedanceFromParams(params);
  assert.ok(zc > 300 && zc < 450);
});
test('cable parameters and charging', () => {
  const cable = cad.findCable('XRUHAKXS 1x240 20kV');
  const params = cad.cableParameters({ cable, lengthKm: 10 });
  near(params.xOhm, 1, 1e-9);
  assert.ok(cad.chargingMvar(20, params.bMicroSKm, 10) > 0.3);
  assert.ok(cad.chargingCurrentAmp(20, params.bMicroSKm, 10) > 5);
});
test('abcd models reciprocity and sending end', () => {
  const conductor = cad.findConductor('AFL-6 400');
  const params = cad.overheadLineParameters({ conductor, lengthKm: 300, spacingsM: [10, 10, 20] });
  const abcd = cad.abcdLongLine(params, 300);
  near(cad.cAbs(cad.cSub(cad.abcdDeterminant(abcd), cad.cx(1, 0))), 0, 1e-9);
  const pi = cad.abcdNominalPi(3, 30, 0.001);
  near(cad.cAbs(cad.cSub(cad.abcdDeterminant(pi), cad.cx(1, 0))), 0, 1e-9);
  const sending = cad.sendingEnd(abcd, cad.cx(230000 / Math.sqrt(3), 0), cad.cx(500, -100));
  assert.ok(cad.cAbs(sending.vs) > 100000);
});
test('sag ruling span and corona', () => {
  const sag = cad.sagParabolicM(300, 1, 20000);
  near(sag, 5.516, 0.01);
  assert.ok(cad.sagCatenaryM(300, 1, 20000) >= sag);
  near(cad.rulingSpanM([300, 300]), 300, 1e-9);
  assert.ok(cad.coronaCriticalVoltageKv(1.5, 800) > 100);
  assert.equal(cad.coronaLossKwKm(50, 100, 150, 1.5, 800), 0);
});
test('transformer impedance losses efficiency', () => {
  const spec = cad.findTransformer('T 1MVA 15/0.4');
  const z = cad.transformerImpedancePu(spec);
  near(cad.cAbs(z), 0.05, 1e-9);
  const losses = cad.lossesKw(spec, 1);
  near(losses.totalKw, 11.4, 1e-9);
  const peak = cad.maxEfficiencyLoadMva(spec);
  assert.ok(cad.efficiencyPercent(spec, peak) > cad.efficiencyPercent(spec, 1));
  near(cad.ratedCurrentsAmp(spec).lvAmp, 1443.375, 0.01);
});
test('transformer parallel sharing and vector groups', () => {
  const a = cad.findTransformer('T 10MVA 110/15');
  const b = { ...a, name: 'B', mva: 20 };
  const sharing = cad.parallelLoadSharing([a, b], 15);
  near(sharing[0].shareMva + sharing[1].shareMva, 15, 1e-9);
  assert.ok(sharing[1].shareMva > sharing[0].shareMva);
  assert.equal(cad.canParallel('Dyn11', 'YNd11'), true);
  assert.equal(cad.canParallel('Dyn11', 'YNyn0'), false);
  assert.equal(cad.vectorGroupInfo('Dyn11').shiftDeg, 30);
});
test('transformer tap thermal aging', () => {
  assert.equal(cad.nearestTap({ tapStepPercent: 1.25, tapMin: 0.85, tapMax: 1.15 }, 1.006), 1);
  const spec = cad.findTransformer('T 16MVA 110/20');
  const temp = cad.temperatureRiseC(spec, 16, 30);
  assert.ok(temp.hotSpotC > temp.topOilC);
  near(cad.agingFactor(98), 1);
  near(cad.agingFactor(104), 2);
  assert.ok(cad.shortCircuitCurrentKa(spec, 'lv') > 4);
});
test('three winding and autotransformer', () => {
  const star = cad.threeWindingStar({ mva: 100, ukHvMvPercent: 12, ukHvLvPercent: 20, ukMvLvPercent: 8 });
  near(star.zHvPu, 0.12, 1e-9);
  near(star.zMvPu, 0, 1e-9);
  near(star.zLvPu, 0.08, 1e-9);
  const auto = cad.autotransformerRating({ mva: 100, kvHv: 220, kvLv: 110 });
  near(auto.transformedMva, 50);
  near(auto.conductedMva, 50);
});
test('three phase fault level', () => {
  const net = cad.exampleThreeBus();
  const fault = cad.faultThreePhase(net, 3);
  near(fault.ikKa, 3.160657, 1e-5);
  near(fault.phaseVoltageMagnitudesPu.va, 0, 1e-9);
  assert.ok(fault.ipKa > fault.ikKa * Math.SQRT2);
  near(fault.faultMva, Math.sqrt(3) * 230 * fault.ikKa, 1e-6);
});
test('asymmetric faults sequence behaviour', () => {
  const net = cad.exampleThreeBus();
  const ll = cad.faultLineToLine(net, 3);
  const lg = cad.faultLineToGround(net, 3);
  const llg = cad.faultDoubleLineToGround(net, 3);
  near(ll.phaseCurrentsKa.ia, 0, 1e-9);
  near(ll.phaseCurrentsKa.ib, ll.phaseCurrentsKa.ic, 1e-9);
  near(lg.phaseVoltageMagnitudesPu.va, 0, 1e-9);
  assert.ok(lg.residualCurrentKa > 0);
  near(llg.phaseVoltageMagnitudesPu.vb, 0, 1e-9);
  near(llg.phaseVoltageMagnitudesPu.vc, 0, 1e-9);
});
test('fault with impedance reduces current', () => {
  const net = cad.exampleThreeBus();
  const bolted = cad.faultThreePhase(net, 3);
  const resistive = cad.symmetricalFaultWithResistance(net, 3, 50);
  assert.ok(resistive.ikKa < bolted.ikKa);
  const levels = cad.faultLevelsAllBuses(net);
  assert.equal(levels.length, 3);
  assert.ok(levels.every((level) => level.ikKa > 0));
});
test('fault contributions and retained voltages', () => {
  const net = cad.exampleThreeBus();
  const data = cad.branchFaultContributions(net, 3);
  assert.equal(data.contributions.length, 3);
  const voltages = cad.voltagesDuringFault(net, 3);
  near(voltages.find((v) => v.bus === 3).vPu, 0, 1e-9);
  assert.ok(voltages.find((v) => v.bus === 1).vPu > 0);
});
test('kappa thermal and breaker duty', () => {
  near(cad.kappaFactor(0, 1), 2, 1e-9);
  assert.ok(cad.kappaFactor(1, 1) < cad.kappaFactor(0.1, 1));
  const fault = cad.faultThreePhase(cad.exampleThreeBus(), 3);
  const duty = cad.breakerDutyCheck(fault, cad.selectBreaker(1000, 10, 245));
  assert.equal(duty.adequate, true);
  assert.ok(duty.ithKa >= fault.ikKa);
});
test('arc flash and earthing estimates', () => {
  const arc = cad.arcFlashIncidentEnergy({ ikKa: 20, clearingSeconds: 0.2, kv: 0.4, enclosed: true });
  assert.ok(arc.incidentEnergyCalCm2 > 0);
  assert.ok(arc.boundaryM > 0);
  const touch = cad.touchVoltageEstimate(10000, 0.5);
  near(touch.groundPotentialRiseV, 3000);
  assert.ok(cad.permissibleTouchVoltageV(0.5) > cad.permissibleTouchVoltageV(1));
});
test('iec and ansi protection curves', () => {
  near(cad.iecOperatingTime('SI', 200, 100, 1), 10.028, 0.01);
  assert.ok(cad.iecOperatingTime('EI', 1000, 100, 1) < cad.iecOperatingTime('SI', 1000, 100, 1));
  assert.equal(cad.iecOperatingTime('SI', 90, 100, 1), Infinity);
  assert.ok(Number.isFinite(cad.ansiOperatingTime('veryInverse', 1000, 100, 1)));
  near(cad.requiredTms('SI', 200, 100, cad.iecOperatingTime('SI', 200, 100, 0.5)), 0.5, 1e-9);
});
test('protection grading and selectivity', () => {
  const downstream = { curve: 'SI', pickupAmp: 100, tms: 0.1 };
  const upstream = { curve: 'SI', pickupAmp: 200, tms: 0.3 };
  const grading = cad.gradingCheck(downstream, upstream, 2000);
  assert.ok(grading.marginS > 0);
  const sweep = cad.selectivityCheck(downstream, upstream, [500, 1000, 2000, 5000]);
  assert.equal(sweep.sweep.length, 4);
});
test('distance differential and earth fault protection', () => {
  const zones = cad.distanceZones(cad.cx(2, 20));
  near(zones[0].impedance.im, 16);
  assert.equal(cad.mhoCharacteristic(cad.cx(1, 8), zones[0].impedance).inside, true);
  assert.equal(cad.mhoCharacteristic(cad.cx(10, 80), zones[0].impedance).inside, false);
  assert.equal(cad.differentialTrip(1000, 200, 100).trip, true);
  assert.equal(cad.differentialTrip(1000, 980, 100).trip, false);
  assert.equal(cad.busbarDifferential([1000, -200, -100], 100).trip, true);
});
test('ct saturation and thermal overload', () => {
  const ct = cad.ctSaturationCheck({ faultAmp: 10000, ctPrimaryA: 1000, ctSecondaryA: 5, burdenVa: 15, leadResistanceOhm: 1, kneeVoltageV: 200 });
  assert.equal(ct.secondaryFaultAmp, 50);
  assert.equal(typeof ct.saturated, 'boolean');
  const thermal = cad.thermalOverloadTrip(150, 100, 600);
  assert.equal(thermal.trip, true);
  assert.ok(thermal.operatingTimeS > 0);
});
test('harmonics thd spectrum and sequence', () => {
  const spectrum = cad.sixPulseSpectrum(100, 13);
  assert.deepEqual(spectrum.map((s) => s.order), [1, 5, 7, 11, 13]);
  assert.ok(cad.thdPercent(spectrum) > 25);
  assert.equal(cad.harmonicSequence(5), 'negative');
  assert.equal(cad.harmonicSequence(7), 'positive');
  assert.equal(cad.harmonicSequence(9), 'zero');
  near(cad.truePowerFactor(0.9, 0), 0.9);
});
test('harmonic resonance and filters', () => {
  near(cad.parallelResonanceOrder(500, 20), 5, 1e-9);
  assert.equal(cad.resonanceRisk(500, 20).risky, true);
  const filter = cad.singleTunedFilter({ kv: 15, kvar: 600, tuningOrder: 4.7 });
  near(Math.abs(cad.filterImpedanceAtOrder(filter, 4.7).im), 0, 1e-6);
  const detuned = cad.detunedCapacitor({ kv: 0.4, kvar: 100, detuningPercent: 7 });
  near(detuned.tuningOrder, 3.7796, 0.001);
});
test('ieee519 compliance checks', () => {
  const clean = cad.ieee519Compliance({
    kv: 15,
    iscAmp: 10000,
    ilAmp: 500,
    currentSpectrum: [{ order: 1, magnitude: 500 }, { order: 5, magnitude: 10 }],
    voltageSpectrum: [{ order: 1, magnitude: 100 }, { order: 5, magnitude: 1 }],
  });
  assert.equal(clean.compliant, true);
  const dirty = cad.ieee519Compliance({
    kv: 15,
    iscAmp: 5000,
    ilAmp: 500,
    currentSpectrum: [{ order: 1, magnitude: 500 }, { order: 5, magnitude: 100 }],
    voltageSpectrum: [{ order: 1, magnitude: 100 }, { order: 5, magnitude: 10 }],
  });
  assert.equal(dirty.compliant, false);
  assert.ok(dirty.violations.length >= 2);
});
test('k factor neutral triplens active filter', () => {
  const spectrum = [{ order: 1, magnitude: 100 }, { order: 3, magnitude: 30 }, { order: 5, magnitude: 20 }];
  assert.ok(cad.kFactor(spectrum) > 1);
  near(cad.neutralCurrentFromTriplens(spectrum), 90, 1e-9);
  near(cad.activeFilterRatingAmp(spectrum), Math.sqrt(1300), 1e-9);
  assert.ok(cad.transformerDeratingForHarmonics(spectrum).deratingFactor < 1);
});
test('compensation sizing and steps', () => {
  const sizing = cad.capacitorKvarForPf(10, 0.8, 0.95);
  near(sizing.kvar, 4213.159, 0.01);
  near(cad.pfAfterCompensation(10, sizing.qInitialMvar, sizing.kvar / 1000).pf, 0.95, 1e-9);
  const steps = cad.selectCapacitorSteps(425);
  assert.ok(Math.abs(steps.errorPercent) < 10);
  const bank = cad.optimalCapacitorBank(5, 3.75, { stepKvar: 25, maxKvar: 3000 });
  assert.ok(bank.best.pf > 0.9);
});
test('compensation voltage losses economics', () => {
  near(cad.voltageRisePercent(10, 500), 2);
  const loss = cad.lossReductionMw(10, 7.5, 3.29, 2, 15);
  assert.ok(loss.reductionMw > 0);
  const econ = cad.compensationEconomics({ pMw: 10, qMvar: 7.5, capacitorMvar: 4.2, rOhm: 2, kv: 15 });
  assert.ok(econ.investment > 0);
  assert.ok(Number.isFinite(econ.paybackYears));
});
test('svc statcom reactor and petersen coil', () => {
  near(cad.svcReactivePower(0.9, 0.5, 100), 40.5);
  const statcom = cad.statcomReactivePower(0.9, 0.5, 100, 100);
  near(statcom.qMvar, 45);
  const reactor = cad.shuntReactorForLine(400, 3.5, 200, 0.7);
  assert.ok(reactor.reactorMvar > 50);
  const coil = cad.groundingCoilTuning(50, 15);
  assert.ok(coil.inductanceH > 0);
  assert.equal(cad.petersenCoilDetuning(50, 50).tuned, true);
});
test('stability power angle and equal area', () => {
  near(cad.steadyStateAngleDeg(1, 1.2, 1, 0.6), 30, 1e-9);
  const critical = cad.equalAreaCriticalAngle(0.8, 2, 0.4, 1.6);
  assert.ok(critical.criticalAngleDeg > critical.delta0Deg);
  assert.ok(critical.criticalAngleDeg < critical.deltaMaxDeg);
  assert.ok(cad.synchronizingCoefficient(1.2, 1, 0.6, 30) > 0);
});
test('swing simulation stable and unstable', () => {
  const stable = cad.swingSimulation({ hSeconds: 5, pMechPu: 0.8, pMaxPrePu: 2, pMaxFaultPu: 0.4, pMaxPostPu: 1.6, faultClearS: 0.15, durationS: 2 });
  assert.equal(stable.stable, true);
  assert.ok(stable.trace.length > 100);
  const unstable = cad.swingSimulation({ hSeconds: 3, pMechPu: 1.2, pMaxPrePu: 2, pMaxFaultPu: 0.1, pMaxPostPu: 1.4, faultClearS: 0.6, durationS: 2 });
  assert.equal(unstable.stable, false);
});
test('small signal inertia rocof', () => {
  const modes = cad.smallSignalModes({ hSeconds: 5, ePu: 1.2, vPu: 1, xTotalPu: 0.6, angleDeg: 30, dampingPu: 0.05 });
  assert.ok(modes[0].frequencyHz > 0.5 && modes[0].frequencyHz < 2);
  assert.equal(modes[0].stable, true);
  const inertia = cad.systemInertia([{ hSeconds: 5, mva: 100 }, { hSeconds: 3, mva: 100 }]);
  near(inertia.equivalentHSeconds, 4);
  assert.ok(cad.rocofHzPerSecond(-100, inertia.totalKineticMwSeconds) < 0);
});
test('csv export and parse round trip', () => {
  const net = cad.exampleThreeBus();
  const result = cad.solveNewtonRaphson(net);
  const csv = cad.busesToCsv(net, result);
  const rows = cad.csvToObjects(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Slack');
  const flowsCsv = cad.flowsToCsv(result);
  assert.ok(flowsCsv.includes('L12'));
  const faultCsv = cad.faultLevelsToCsv(cad.faultLevelsAllBuses(net));
  assert.ok(faultCsv.startsWith('bus,kv,ikKa'));
});
test('json export import round trip', () => {
  const net = cad.exampleNineBus();
  const restored = cad.networkFromJson(cad.networkToJson(net));
  assert.equal(restored.buses.length, 9);
  assert.equal(restored.branches.length, net.branches.length);
  const a = cad.solveNewtonRaphson(net);
  const b = cad.solveNewtonRaphson(restored);
  for (let i = 0; i < 9; i++) near(a.magnitudes[i], b.magnitudes[i], 1e-9);
});
test('svg dot and markdown export', () => {
  const net = cad.exampleThreeBus();
  const result = cad.solveNewtonRaphson(net);
  const svg = cad.networkToSvg(net, result, { title: 'Test <Grid>' });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('Test &lt;Grid&gt;'));
  assert.ok(svg.includes('Slack'));
  assert.ok(cad.networkToDot(net, result).includes('graph'));
  const report = cad.markdownReport(net, result, { faultLevels: cad.faultLevelsAllBuses(net) });
  assert.ok(report.includes('## Fault levels'));
  assert.ok(report.includes('| 3 Load |'));
});
test('analytic validation suite passes', () => {
  const suite = cad.analyticValidationSuite();
  assert.equal(suite.total, 20);
  assert.equal(suite.allPassed, true, JSON.stringify(suite.checks.filter((c) => !c.passed)));
});
test('result limit validation', () => {
  const net = cad.exampleThreeBus();
  const result = cad.solveNewtonRaphson(net);
  assert.equal(cad.validateResultLimits(result).ok, true);
  const strict = cad.validateResultLimits(result, { vMax: 1.01, maxLoadingPercent: 30 });
  assert.equal(strict.ok, false);
  assert.ok(strict.violations.length >= 2);
});
test('capacitor bank in network raises voltage', () => {
  const plain = cad.exampleTwoBus();
  const compensated = cad.exampleTwoBus();
  cad.addCapacitorBank(compensated, { id: 'C2', bus: 2, qMvar: 20 });
  const vPlain = cad.solveNewtonRaphson(plain).magnitudes[1];
  const vComp = cad.solveNewtonRaphson(compensated).magnitudes[1];
  assert.ok(vComp > vPlain);
});
test('transformer branch and tap search in network', () => {
  const net = cad.createNetwork({ name: 'trafo-net', mvaBase: 100 });
  cad.addBus(net, { id: 1, name: 'HV', kv: 110, type: 'slack', vPu: 1 });
  cad.addBus(net, { id: 2, name: 'LV', kv: 15, type: 'PQ' });
  cad.addTransformer(net, { id: 'T1', from: 1, to: 2, mva: 25, ukPercent: 10, pkKw: 100 });
  cad.addGenerator(net, { id: 'G1', bus: 1, mva: 100 });
  cad.addLoad(net, { id: 'D2', bus: 2, pMw: 15, qMvar: 8 });
  const result = cad.solveNewtonRaphson(net);
  assert.equal(result.converged, true);
  assert.ok(result.magnitudes[1] < 1);
  const tap = cad.optimalTapSearch(net, 'T1');
  assert.ok(tap.best.voltageError < 0.01);
});
test('line per km builder uses catalog parameters', () => {
  const net = cad.createNetwork({ mvaBase: 100 });
  cad.addBus(net, { id: 1, kv: 110, type: 'slack', vPu: 1.02 });
  cad.addBus(net, { id: 2, kv: 110, type: 'PQ' });
  const conductor = cad.findConductor('AFL-6 185');
  const params = cad.overheadLineParameters({ conductor, lengthKm: 50, spacingsM: [6, 6, 12] });
  cad.addLinePerKm(net, { id: 'L1', from: 1, to: 2, lengthKm: 50, rOhmKm: params.rOhmKm, xOhmKm: params.xOhmKm, bMicroSKm: params.bMicroSKm, ratingMva: 150 });
  cad.addLoad(net, { bus: 2, pMw: 50, qMvar: 20 });
  const result = cad.solveNewtonRaphson(net);
  assert.equal(result.converged, true);
  assert.ok(result.magnitudes[1] > 0.9);
});
test('invalid inputs throw', () => {
  assert.throws(() => cad.baseImpedanceOhm(0, 100), /positive/);
  assert.throws(() => cad.iecOperatingTime('XX', 100, 50), /unknown/);
  assert.throws(() => cad.faultAtBus(cad.exampleThreeBus(), 3, 'phase-phase-phase'), /unknown fault/);
  assert.throws(() => cad.solveLoadFlow(cad.exampleThreeBus(), { method: 'magic' }), /unknown load flow/);
});
