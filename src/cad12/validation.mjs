import { cx, cAbs, cSub } from './complex.mjs';
import { phaseToSequence, sequenceToPhase, baseImpedanceOhm } from './units.mjs';
import { buildYbus, exampleTwoBus, exampleThreeBus, totalLoad, totalGeneration } from './network.mjs';
import { solveNewtonRaphson, solveGaussSeidel, twoBusAnalytic } from './loadflow.mjs';
import { faultThreePhase, faultLineToGround, kappaFactor } from './shortcircuit.mjs';
import { abcdLongLine, abcdDeterminant, surgeImpedanceLoadingMw, overheadLineParameters } from './lines.mjs';
import { findConductor, findTransformer } from './catalog.mjs';
import { efficiencyPercent, maxEfficiencyLoadMva, lossesKw } from './transformers.mjs';
import { iecOperatingTime } from './protection.mjs';
import { thdPercent, singleTunedFilter, filterImpedanceAtOrder } from './harmonics.mjs';
import { capacitorKvarForPf, pfAfterCompensation } from './compensation.mjs';
import { networkToJson, networkFromJson, networkToSvg, busesToCsv, parseCsv } from './export.mjs';
export function check(name, error, tolerance, details = '') {
  return { name, passed: error <= tolerance, error, tolerance, details };
}
export function checkPowerBalance(net, result) {
  const injectionP = result.buses.reduce((s, b) => s + b.pMw, 0);
  const error = Math.abs(injectionP - result.pLossMw);
  return check('power-balance', error, 1e-6, `injections ${injectionP} MW vs losses ${result.pLossMw} MW`);
}
export function checkReactiveBalance(net, result) {
  const injectionQ = result.buses.reduce((s, b) => s + b.qMvar, 0);
  const error = Math.abs(injectionQ - result.qLossMvar);
  return check('reactive-balance', error, 1e-6, `injections ${injectionQ} Mvar vs losses ${result.qLossMvar} Mvar`);
}
export function checkYbusRowSums(net) {
  const ybus = buildYbus(net);
  let maxError = 0;
  for (let i = 0; i < net.buses.length; i++) {
    let rowSum = cx(0, 0);
    for (let j = 0; j < net.buses.length; j++) rowSum = cx(rowSum.re + ybus[i][j].re, rowSum.im + ybus[i][j].im);
    const shuntB = net.shunts.filter((s) => s.bus === net.buses[i].id && s.inService).reduce((sum, s) => sum + s.bPu, 0);
    const chargingB = net.branches.filter((b) => b.inService && (b.from === net.buses[i].id || b.to === net.buses[i].id)).reduce((sum, b) => sum + b.bPu / 2, 0);
    const expectedIm = shuntB + chargingB;
    maxError = Math.max(maxError, Math.abs(rowSum.im - expectedIm));
  }
  return check('ybus-row-sums', maxError, 1e-8, 'row sum equals shunt plus charging');
}
export function checkSequenceRoundTrip() {
  const va = cx(1, 0.1);
  const vb = cx(-0.5, -0.8);
  const vc = cx(-0.4, 0.75);
  const seq = phaseToSequence(va, vb, vc);
  const back = sequenceToPhase(seq.zero, seq.positive, seq.negative);
  const error = Math.max(cAbs(cSub(va, back.va)), cAbs(cSub(vb, back.vb)), cAbs(cSub(vc, back.vc)));
  return check('sequence-round-trip', error, 1e-12);
}
export function checkTwoBusAnalytic() {
  const net = exampleTwoBus();
  const branch = net.branches[0];
  const analytic = twoBusAnalytic(1.02, branch.rPu, branch.xPu, 0.6, 0.25 - 0.02);
  const result = solveNewtonRaphson(net);
  const solved = result.buses.find((b) => b.id === 2);
  const error = Math.abs(solved.vPu - analytic.vPu);
  return check('two-bus-analytic', error, 0.01, `analytic ${analytic.vPu} solved ${solved.vPu}`);
}
export function checkNewtonVsGaussSeidel() {
  const net = exampleThreeBus();
  const nr = solveNewtonRaphson(net);
  const gs = solveGaussSeidel(net, { tolerance: 1e-10, maxIterations: 5000 });
  let maxError = 0;
  for (let i = 0; i < net.buses.length; i++) {
    maxError = Math.max(maxError, Math.abs(nr.magnitudes[i] - gs.magnitudes[i]));
    maxError = Math.max(maxError, Math.abs(nr.anglesRad[i] - gs.anglesRad[i]));
  }
  return check('newton-vs-gauss-seidel', maxError, 1e-6, `NR ${nr.iterations} it, GS ${gs.iterations} it`);
}
export function checkFaultOrdering() {
  const net = exampleThreeBus();
  const three = faultThreePhase(net, 3);
  const ground = faultLineToGround(net, 3);
  const error = ground.ikKa > three.ikKa * 1.5 ? 1 : 0;
  return check('fault-ordering', error, 0, `3ph ${three.ikKa} kA, LG ${ground.ikKa} kA`);
}
export function checkKappaBounds() {
  const values = [kappaFactor(0, 1), kappaFactor(0.1, 1), kappaFactor(1, 1), kappaFactor(10, 1)];
  const monotonic = values[0] > values[1] && values[1] > values[2] && values[2] > values[3];
  const error = monotonic && values[0] <= 2 && values[3] >= 1.02 ? 0 : 1;
  return check('kappa-bounds', error, 0, values.map((v) => v.toFixed(3)).join(', '));
}
export function checkAbcdReciprocity() {
  const conductor = findConductor('AFL-6 240');
  const params = overheadLineParameters({ conductor, lengthKm: 200, spacingsM: [8, 8, 16] });
  const abcd = abcdLongLine(params, 200);
  const det = abcdDeterminant(abcd);
  const error = cAbs(cSub(det, cx(1, 0)));
  return check('abcd-reciprocity', error, 1e-9, `det ${det.re}+j${det.im}`);
}
export function checkSil() {
  const sil = surgeImpedanceLoadingMw(400, 400);
  return check('sil-400kv-400ohm', Math.abs(sil - 400), 1e-9, `${sil} MW`);
}
export function checkTransformerEfficiencyPeak() {
  const spec = findTransformer('T 1MVA 15/0.4');
  const peakLoad = maxEfficiencyLoadMva(spec);
  const effPeak = efficiencyPercent(spec, peakLoad, 0.95);
  const effHalf = efficiencyPercent(spec, peakLoad / 2, 0.95);
  const effDouble = efficiencyPercent(spec, peakLoad * 2, 0.95);
  const error = effPeak >= effHalf && effPeak >= effDouble ? 0 : 1;
  const lossAtPeak = lossesKw(spec, peakLoad);
  const balanceError = Math.abs(lossAtPeak.ironKw - lossAtPeak.copperKw);
  return check('transformer-efficiency-peak', error + balanceError, 0.01, `peak at ${peakLoad} MVA, eff ${effPeak}%`);
}
export function checkProtectionMonotonic() {
  const times = [200, 400, 800, 1600, 3200].map((current) => iecOperatingTime('SI', current, 100, 1));
  let monotonic = true;
  for (let i = 1; i < times.length; i++) {
    if (!(times[i] < times[i - 1])) monotonic = false;
  }
  return check('protection-monotonic', monotonic ? 0 : 1, 0, times.map((t) => t.toFixed(3)).join(', '));
}
export function checkThdKnown() {
  const spectrum = [{ order: 1, magnitude: 100 }, { order: 5, magnitude: 20 }, { order: 7, magnitude: 10 }];
  const expected = Math.sqrt(20 * 20 + 10 * 10);
  const error = Math.abs(thdPercent(spectrum) - expected);
  return check('thd-known', error, 1e-9, `${thdPercent(spectrum)}%`);
}
export function checkFilterTuning() {
  const filter = singleTunedFilter({ kv: 15, kvar: 600, tuningOrder: 4.7 });
  const impedance = filterImpedanceAtOrder(filter, 4.7);
  const error = Math.abs(impedance.im);
  return check('filter-tuning', error, 0.05, `residual reactance ${impedance.im} ohm`);
}
export function checkPfCorrection() {
  const sizing = capacitorKvarForPf(10, 0.8, 0.95);
  const after = pfAfterCompensation(10, sizing.qInitialMvar, sizing.kvar / 1000);
  const error = Math.abs(after.pf - 0.95);
  return check('pf-correction', error, 1e-9, `${sizing.kvar} kvar to pf ${after.pf}`);
}
export function checkJsonRoundTrip() {
  const net = exampleThreeBus();
  const restored = networkFromJson(networkToJson(net));
  const error = Math.abs(restored.buses.length - net.buses.length) + Math.abs(restored.branches.length - net.branches.length);
  const resultA = solveNewtonRaphson(net);
  const resultB = solveNewtonRaphson(restored);
  const voltageError = Math.max(...resultA.magnitudes.map((v, i) => Math.abs(v - resultB.magnitudes[i])));
  return check('json-round-trip', error + voltageError, 1e-9);
}
export function checkSvgExport() {
  const net = exampleThreeBus();
  const result = solveNewtonRaphson(net);
  const svg = networkToSvg(net, result);
  const ok = svg.includes('<svg') && svg.includes('</svg>') && svg.includes('Slack') && svg.includes('L12');
  return check('svg-export', ok ? 0 : 1, 0, `${svg.length} chars`);
}
export function checkCsvExport() {
  const net = exampleThreeBus();
  const result = solveNewtonRaphson(net);
  const csv = busesToCsv(net, result);
  const rows = parseCsv(csv);
  const error = Math.abs(rows.length - (net.buses.length + 1));
  return check('csv-export', error, 0, `${rows.length} rows`);
}
export function checkBaseImpedance() {
  const zBase = baseImpedanceOhm(110, 100);
  return check('base-impedance', Math.abs(zBase - 121), 1e-9, `${zBase} ohm`);
}
export function checkLoadGenerationTotals() {
  const net = exampleThreeBus();
  const load = totalLoad(net);
  const generation = totalGeneration(net);
  const error = Math.abs(load.pMw - 150) + Math.abs(generation.pMw - 80);
  return check('load-generation-totals', error, 1e-9, `load ${load.pMw} MW gen ${generation.pMw} MW`);
}
export function analyticValidationSuite() {
  const net = exampleThreeBus();
  const result = solveNewtonRaphson(net);
  const checks = [
    checkPowerBalance(net, result),
    checkReactiveBalance(net, result),
    checkYbusRowSums(net),
    checkSequenceRoundTrip(),
    checkTwoBusAnalytic(),
    checkNewtonVsGaussSeidel(),
    checkFaultOrdering(),
    checkKappaBounds(),
    checkAbcdReciprocity(),
    checkSil(),
    checkTransformerEfficiencyPeak(),
    checkProtectionMonotonic(),
    checkThdKnown(),
    checkFilterTuning(),
    checkPfCorrection(),
    checkJsonRoundTrip(),
    checkSvgExport(),
    checkCsvExport(),
    checkBaseImpedance(),
    checkLoadGenerationTotals(),
  ];
  const passed = checks.filter((c) => c.passed).length;
  return { checks, passed, total: checks.length, allPassed: passed === checks.length };
}
export function validateResultLimits(result, options = {}) {
  const vMin = options.vMin ?? 0.95;
  const vMax = options.vMax ?? 1.05;
  const maxLoading = options.maxLoadingPercent ?? 100;
  const violations = [];
  for (const bus of result.buses) {
    if (bus.vPu < vMin) violations.push(`bus ${bus.id} voltage ${bus.vPu.toFixed(3)} below ${vMin}`);
    if (bus.vPu > vMax) violations.push(`bus ${bus.id} voltage ${bus.vPu.toFixed(3)} above ${vMax}`);
  }
  for (const flow of result.flows) {
    if (flow.loadingPercent > maxLoading) violations.push(`branch ${flow.id} loading ${flow.loadingPercent.toFixed(1)}% above ${maxLoading}%`);
  }
  if (!result.converged) violations.push('load flow did not converge');
  return { ok: violations.length === 0, violations };
}
export function convergenceDiagnostics(result) {
  const history = result.history ?? [];
  const ratios = [];
  for (let i = 1; i < history.length; i++) {
    if (history[i - 1].maxMismatchPu > 0) ratios.push(history[i].maxMismatchPu / history[i - 1].maxMismatchPu);
  }
  const quadratic = ratios.length >= 2 && ratios[ratios.length - 1] < ratios[0];
  return { iterations: result.iterations, finalMismatchPu: result.maxMismatchPu, reductionRatios: ratios, quadraticBehaviour: quadratic };
}
