import {
  G, assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  bisect, interp1, clamp, vapourPressurePa, ATM_PRESSURE_PA,
} from './core.mjs';
import { pipeHeadLossTotal } from './pipes.mjs';
export function pumpCurveHead(flowM3s, shutoffHeadM, coeff) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(shutoffHeadM, 'shutoffHeadM');
  assertNonNegative(coeff, 'coeff');
  return shutoffHeadM - coeff * flowM3s ** 2;
}
export function fitPumpCurve(points) {
  if (!Array.isArray(points) || points.length < 2) throw new TypeError('at least two curve points');
  const xs = points.map((p) => p.flowM3s ** 2);
  const ys = points.map((p) => p.headM);
  const n = points.length;
  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = ys.reduce((a, b) => a + b, 0);
  const sumXX = xs.reduce((a, x) => a + x * x, 0);
  const sumXY = xs.reduce((a, x, i) => a + x * ys[i], 0);
  const denom = n * sumXX - sumX ** 2;
  if (Math.abs(denom) < 1e-18) throw new RangeError('degenerate pump curve points');
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { shutoffHeadM: intercept, coeff: -slope };
}
export function pumpEfficiency(flowM3s, bestFlowM3s, maxEfficiency, widthFactor = 1) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(bestFlowM3s, 'bestFlowM3s');
  assertRange(maxEfficiency, 0, 1, 'maxEfficiency');
  const ratio = flowM3s / bestFlowM3s;
  const eff = maxEfficiency * (1 - widthFactor * (ratio - 1) ** 2);
  return clamp(eff, 0, maxEfficiency);
}
export function hydraulicPowerKw(flowM3s, headM, density = 998.2) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNonNegative(headM, 'headM');
  return density * G * flowM3s * headM / 1000;
}
export function shaftPowerKw(flowM3s, headM, efficiency) {
  assertRange(efficiency, 0.01, 1, 'efficiency');
  return hydraulicPowerKw(flowM3s, headM) / efficiency;
}
export function motorPowerKw(flowM3s, headM, pumpEff, motorEff = 0.93, serviceFactor = 1.1) {
  assertRange(motorEff, 0.01, 1, 'motorEff');
  return shaftPowerKw(flowM3s, headM, pumpEff) / motorEff * serviceFactor;
}
export function systemCurveHead(flowM3s, staticHeadM, resistanceCoeff) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNum(staticHeadM, 'staticHeadM');
  assertNonNegative(resistanceCoeff, 'resistanceCoeff');
  return staticHeadM + resistanceCoeff * flowM3s ** 2;
}
export function dutyPoint(shutoffHeadM, pumpCoeff, staticHeadM, resistanceCoeff) {
  assertPositive(shutoffHeadM, 'shutoffHeadM');
  assertNonNegative(pumpCoeff, 'pumpCoeff');
  assertNonNegative(resistanceCoeff, 'resistanceCoeff');
  if (shutoffHeadM <= staticHeadM) throw new RangeError('pump cannot overcome static head');
  const flow = Math.sqrt((shutoffHeadM - staticHeadM) / (pumpCoeff + resistanceCoeff));
  const head = pumpCurveHead(flow, shutoffHeadM, pumpCoeff);
  return { flowM3s: flow, headM: head };
}
export function dutyPointWithPipe(pump, staticHeadM, pipe) {
  assertNum(staticHeadM, 'staticHeadM');
  const systemHead = (q) => staticHeadM + pipeHeadLossTotal({ flowM3s: Math.max(q, 1e-12), ...pipe }).totalLossM;
  const f = (q) => pumpCurveHead(q, pump.shutoffHeadM, pump.coeff) - systemHead(q);
  if (f(0) <= 0) throw new RangeError('pump cannot overcome static head');
  let hi = 0.01;
  while (f(hi) > 0 && hi < 1e6) hi *= 2;
  const flow = bisect(f, 0, hi, 1e-12);
  const head = pumpCurveHead(flow, pump.shutoffHeadM, pump.coeff);
  const efficiency = pump.bestFlowM3s
    ? pumpEfficiency(flow, pump.bestFlowM3s, pump.maxEfficiency ?? 0.8)
    : pump.efficiency ?? 0.75;
  return {
    flowM3s: flow, headM: head, efficiency,
    shaftPowerKw: shaftPowerKw(flow, head, efficiency),
    systemHeadM: systemHead(flow),
  };
}
export function affinityLaws(flow1, head1, power1, speedRatio, diameterRatio = 1) {
  assertNonNegative(flow1, 'flow1');
  assertNonNegative(head1, 'head1');
  assertNonNegative(power1, 'power1');
  assertPositive(speedRatio, 'speedRatio');
  assertPositive(diameterRatio, 'diameterRatio');
  return {
    flow2: flow1 * speedRatio * diameterRatio ** 3,
    head2: head1 * speedRatio ** 2 * diameterRatio ** 2,
    power2: power1 * speedRatio ** 3 * diameterRatio ** 5,
  };
}
export function variableSpeedDuty(pump, staticHeadM, resistanceCoeff, speedRatio) {
  assertPositive(speedRatio, 'speedRatio');
  const shutoff = pump.shutoffHeadM * speedRatio ** 2;
  return dutyPoint(shutoff, pump.coeff, staticHeadM, resistanceCoeff);
}
export function speedForFlow(pump, targetFlowM3s, staticHeadM, resistanceCoeff) {
  assertPositive(targetFlowM3s, 'targetFlowM3s');
  const requiredHead = systemCurveHead(targetFlowM3s, staticHeadM, resistanceCoeff);
  const f = (s) => s ** 2 * pump.shutoffHeadM - pump.coeff * targetFlowM3s ** 2 - requiredHead;
  if (f(2) < 0) throw new RangeError('target flow unreachable below 200% speed');
  return bisect(f, 0.01, 2, 1e-10);
}
export function pumpsInSeries(pumps, flowM3s) {
  if (!Array.isArray(pumps) || pumps.length === 0) throw new TypeError('pumps required');
  let head = 0;
  for (const pump of pumps) head += pumpCurveHead(flowM3s, pump.shutoffHeadM, pump.coeff);
  return { flowM3s, headM: head };
}
export function pumpsInParallel(pumps, headM) {
  if (!Array.isArray(pumps) || pumps.length === 0) throw new TypeError('pumps required');
  assertNonNegative(headM, 'headM');
  let flow = 0;
  const flows = pumps.map((pump) => {
    if (headM >= pump.shutoffHeadM) return 0;
    const q = Math.sqrt((pump.shutoffHeadM - headM) / pump.coeff);
    flow += q;
    return q;
  });
  return { headM, totalFlowM3s: flow, flowsM3s: flows };
}
export function parallelDutyPoint(pumps, staticHeadM, resistanceCoeff) {
  const f = (head) => {
    const { totalFlowM3s } = pumpsInParallel(pumps, head);
    return systemCurveHead(totalFlowM3s, staticHeadM, resistanceCoeff) - head;
  };
  const maxHead = Math.max(...pumps.map((p) => p.shutoffHeadM));
  if (maxHead <= staticHeadM) throw new RangeError('pumps cannot overcome static head');
  const head = bisect(f, staticHeadM, maxHead * 0.9999, 1e-10);
  const { totalFlowM3s, flowsM3s } = pumpsInParallel(pumps, head);
  return { flowM3s: totalFlowM3s, headM: head, flowsM3s };
}
export function seriesDutyPoint(pumps, staticHeadM, resistanceCoeff) {
  const shutoff = pumps.reduce((s, p) => s + p.shutoffHeadM, 0);
  const coeff = pumps.reduce((s, p) => s + p.coeff, 0);
  return dutyPoint(shutoff, coeff, staticHeadM, resistanceCoeff);
}
export function npshAvailable(opts) {
  const {
    suctionHeadM, suctionLossM = 0, tempC = 20, atmosphericPressurePa = ATM_PRESSURE_PA,
    density = 998.2,
  } = opts;
  assertNum(suctionHeadM, 'suctionHeadM');
  assertNonNegative(suctionLossM, 'suctionLossM');
  const atmHead = atmosphericPressurePa / (density * G);
  const vapourHead = vapourPressurePa(tempC) / (density * G);
  return atmHead + suctionHeadM - suctionLossM - vapourHead;
}
export function npshRequired(flowM3s, coeff, baseM = 1) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNonNegative(coeff, 'coeff');
  return baseM + coeff * flowM3s ** 2;
}
export function cavitationCheck(npshaM, npshrM, marginM = 0.5) {
  assertNum(npshaM, 'npshaM');
  assertPositive(npshrM, 'npshrM');
  return {
    npshaM, npshrM, marginM: npshaM - npshrM,
    ok: npshaM >= npshrM + marginM,
    ratio: npshaM / npshrM,
  };
}
export function specificSpeed(flowM3s, headM, rpm) {
  assertPositive(flowM3s, 'flowM3s');
  assertPositive(headM, 'headM');
  assertPositive(rpm, 'rpm');
  return rpm * Math.sqrt(flowM3s) / headM ** 0.75;
}
export function suctionSpecificSpeed(flowM3s, npshrM, rpm) {
  assertPositive(flowM3s, 'flowM3s');
  assertPositive(npshrM, 'npshrM');
  assertPositive(rpm, 'rpm');
  return rpm * Math.sqrt(flowM3s) / npshrM ** 0.75;
}
export function pumpStationSizing(designFlowM3s, dutyPumps, standbyPumps = 1) {
  assertPositive(designFlowM3s, 'designFlowM3s');
  if (!Number.isInteger(dutyPumps) || dutyPumps < 1) throw new RangeError('dutyPumps >= 1');
  if (!Number.isInteger(standbyPumps) || standbyPumps < 0) throw new RangeError('standbyPumps >= 0');
  return {
    flowPerPumpM3s: designFlowM3s / dutyPumps,
    totalPumps: dutyPumps + standbyPumps,
    firmCapacityM3s: designFlowM3s,
    installedCapacityM3s: designFlowM3s / dutyPumps * (dutyPumps + standbyPumps),
  };
}
export function sumpVolumeM3(pumpFlowM3s, cycleTimeMin, inflowM3s = 0) {
  assertPositive(pumpFlowM3s, 'pumpFlowM3s');
  assertPositive(cycleTimeMin, 'cycleTimeMin');
  assertNonNegative(inflowM3s, 'inflowM3s');
  if (inflowM3s >= pumpFlowM3s) throw new RangeError('inflow must be below pump flow');
  const worstInflow = pumpFlowM3s / 2;
  return worstInflow * cycleTimeMin * 60 / 2;
}
export function pumpCycleTimeMin(sumpVolume, pumpFlowM3s, inflowM3s) {
  assertPositive(sumpVolume, 'sumpVolume');
  assertPositive(pumpFlowM3s, 'pumpFlowM3s');
  assertNonNegative(inflowM3s, 'inflowM3s');
  if (inflowM3s === 0 || inflowM3s >= pumpFlowM3s) throw new RangeError('inflow between 0 and pump flow');
  const fillSeconds = sumpVolume / inflowM3s;
  const drawSeconds = sumpVolume / (pumpFlowM3s - inflowM3s);
  return (fillSeconds + drawSeconds) / 60;
}
export function startsPerHour(sumpVolume, pumpFlowM3s, inflowM3s) {
  return 60 / pumpCycleTimeMin(sumpVolume, pumpFlowM3s, inflowM3s);
}
export function energyCost(flowM3s, headM, efficiency, hours, pricePerKwh) {
  assertNonNegative(hours, 'hours');
  assertNonNegative(pricePerKwh, 'pricePerKwh');
  const power = shaftPowerKw(flowM3s, headM, efficiency);
  const energyKwh = power * hours;
  return { powerKw: power, energyKwh, cost: energyKwh * pricePerKwh };
}
export function specificEnergyKwhPerM3(headM, efficiency) {
  assertNonNegative(headM, 'headM');
  assertRange(efficiency, 0.01, 1, 'efficiency');
  return 998.2 * G * headM / efficiency / 3.6e6;
}
export function lifecycleCost(opts) {
  const {
    capitalCost, annualEnergyKwh, pricePerKwh, maintenancePerYear = 0,
    years = 20, discountRate = 0.05,
  } = opts;
  assertNonNegative(capitalCost, 'capitalCost');
  assertNonNegative(annualEnergyKwh, 'annualEnergyKwh');
  assertPositive(years, 'years');
  assertRange(discountRate, 0, 0.5, 'discountRate');
  const annual = annualEnergyKwh * pricePerKwh + maintenancePerYear;
  const annuity = discountRate === 0 ? years : (1 - (1 + discountRate) ** -years) / discountRate;
  return { presentValue: capitalCost + annual * annuity, annualCost: annual, annuityFactor: annuity };
}
export function pumpCurveTable(pump, maxFlowM3s, steps = 10) {
  assertPositive(maxFlowM3s, 'maxFlowM3s');
  const rows = [];
  for (let i = 0; i <= steps; i++) {
    const flow = maxFlowM3s * i / steps;
    const head = pumpCurveHead(flow, pump.shutoffHeadM, pump.coeff);
    const eff = pump.bestFlowM3s
      ? pumpEfficiency(flow, pump.bestFlowM3s, pump.maxEfficiency ?? 0.8)
      : pump.efficiency ?? 0.75;
    rows.push({
      flowM3s: flow, headM: head, efficiency: eff,
      shaftPowerKw: head > 0 && eff > 0 ? shaftPowerKw(flow, head, Math.max(eff, 0.01)) : 0,
    });
  }
  return rows;
}
export function operatingRegionCheck(flowM3s, bestFlowM3s) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(bestFlowM3s, 'bestFlowM3s');
  const ratio = flowM3s / bestFlowM3s;
  const region = ratio < 0.7 ? 'low-flow recirculation risk'
    : ratio <= 1.2 ? 'preferred operating region'
      : 'runout / cavitation risk';
  return { ratio, region, ok: ratio >= 0.7 && ratio <= 1.2 };
}
export function throttlingLossM(flowM3s, pump, staticHeadM, resistanceCoeff) {
  const pumpHead = pumpCurveHead(flowM3s, pump.shutoffHeadM, pump.coeff);
  const systemHead = systemCurveHead(flowM3s, staticHeadM, resistanceCoeff);
  return Math.max(0, pumpHead - systemHead);
}
export function impellerTrim(pump, diameterRatio) {
  assertRange(diameterRatio, 0.5, 1, 'diameterRatio');
  return {
    shutoffHeadM: pump.shutoffHeadM * diameterRatio ** 2,
    coeff: pump.coeff,
    bestFlowM3s: pump.bestFlowM3s ? pump.bestFlowM3s * diameterRatio : undefined,
  };
}
export function boosterStationHead(requiredPressureHeadM, suctionPressureHeadM, lossesM) {
  assertNum(requiredPressureHeadM, 'requiredPressureHeadM');
  assertNum(suctionPressureHeadM, 'suctionPressureHeadM');
  assertNonNegative(lossesM, 'lossesM');
  return Math.max(0, requiredPressureHeadM - suctionPressureHeadM + lossesM);
}
export function jockeyPumpSizing(leakageFlowM3s, headM) {
  assertPositive(leakageFlowM3s, 'leakageFlowM3s');
  assertPositive(headM, 'headM');
  return {
    flowM3s: leakageFlowM3s * 1.5,
    headM,
    powerKw: shaftPowerKw(leakageFlowM3s * 1.5, headM, 0.5),
  };
}
