import {
  assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  interp1, convolve, peakOf, sum, trapz,
} from './core.mjs';
export const SCS_DIMENSIONLESS_UH = [
  [0.0, 0.000], [0.1, 0.015], [0.2, 0.075], [0.3, 0.160], [0.4, 0.280],
  [0.5, 0.430], [0.6, 0.600], [0.7, 0.770], [0.8, 0.890], [0.9, 0.970],
  [1.0, 1.000], [1.1, 0.930], [1.2, 0.860], [1.3, 0.780], [1.4, 0.700],
  [1.5, 0.620], [1.6, 0.550], [1.7, 0.480], [1.8, 0.420], [1.9, 0.370],
  [2.0, 0.320], [2.2, 0.240], [2.4, 0.180], [2.6, 0.135], [2.8, 0.100],
  [3.0, 0.075], [3.2, 0.055], [3.4, 0.040], [3.6, 0.030], [3.8, 0.022],
  [4.0, 0.016], [4.5, 0.006], [5.0, 0.002], [5.5, 0.0005], [6.0, 0.000],
];
export function scsTimeToPeakHours(durationHours, lagHours) {
  assertPositive(durationHours, 'durationHours');
  assertPositive(lagHours, 'lagHours');
  return durationHours / 2 + lagHours;
}
export function scsPeakFlowM3s(runoffMm, areaKm2, timeToPeakHours, peakFactor = 0.208) {
  assertNonNegative(runoffMm, 'runoffMm');
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(timeToPeakHours, 'timeToPeakHours');
  assertPositive(peakFactor, 'peakFactor');
  return peakFactor * areaKm2 * runoffMm / timeToPeakHours;
}
export function scsUnitHydrograph(areaKm2, timeToPeakHours, dtHours, runoffMm = 1) {
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(timeToPeakHours, 'timeToPeakHours');
  assertPositive(dtHours, 'dtHours');
  const qp = scsPeakFlowM3s(runoffMm, areaKm2, timeToPeakHours);
  const xs = SCS_DIMENSIONLESS_UH.map((p) => p[0]);
  const ys = SCS_DIMENSIONLESS_UH.map((p) => p[1]);
  const steps = Math.ceil(6 * timeToPeakHours / dtHours);
  const times = [];
  const flows = [];
  for (let i = 0; i <= steps; i++) {
    const t = i * dtHours;
    times.push(t);
    flows.push(qp * interp1(xs, ys, t / timeToPeakHours));
  }
  return { timesHours: times, flowsM3s: flows, peakM3s: qp, timeToPeakHours };
}
export function triangularUnitHydrograph(areaKm2, timeToPeakHours, dtHours, runoffMm = 1) {
  assertPositive(dtHours, 'dtHours');
  const qp = scsPeakFlowM3s(runoffMm, areaKm2, timeToPeakHours);
  const baseTime = 2.67 * timeToPeakHours;
  const steps = Math.ceil(baseTime / dtHours);
  const times = [];
  const flows = [];
  for (let i = 0; i <= steps; i++) {
    const t = i * dtHours;
    times.push(t);
    if (t <= timeToPeakHours) flows.push(qp * t / timeToPeakHours);
    else if (t >= baseTime) flows.push(0);
    else flows.push(qp * (baseTime - t) / (baseTime - timeToPeakHours));
  }
  return { timesHours: times, flowsM3s: flows, peakM3s: qp, baseTimeHours: baseTime };
}
export function gammaUnitHydrograph(areaKm2, n, kHours, dtHours, runoffMm = 1, durationSteps = 200) {
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(n, 'n');
  assertPositive(kHours, 'kHours');
  assertPositive(dtHours, 'dtHours');
  const volumeM3 = runoffMm / 1000 * areaKm2 * 1e6;
  const times = [];
  const flows = [];
  for (let i = 0; i <= durationSteps; i++) {
    const t = Math.max(i * dtHours, 1e-9);
    const ordinatePerHour = t ** (n - 1) * Math.exp(-t / kHours)
      / (kHours ** n * gammaFunction(n));
    times.push(i * dtHours);
    flows.push(i === 0 ? 0 : volumeM3 * ordinatePerHour / 3600);
  }
  const peak = peakOf(flows);
  return { timesHours: times, flowsM3s: flows, peakM3s: peak.value, timeToPeakHours: times[peak.index] };
}
export function gammaFunction(z) {
  assertPositive(z, 'z');
  const coeff = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFunction(1 - z));
  const zz = z - 1;
  let x = coeff[0];
  for (let i = 1; i < coeff.length; i++) x += coeff[i] / (zz + i);
  const t = zz + 7.5;
  return Math.sqrt(2 * Math.PI) * t ** (zz + 0.5) * Math.exp(-t) * x;
}
export function nashCascadeUH(areaKm2, reservoirs, kHours, dtHours, runoffMm = 1, durationSteps = 200) {
  if (!Number.isInteger(reservoirs) || reservoirs < 1) throw new RangeError('reservoirs >= 1');
  return gammaUnitHydrograph(areaKm2, reservoirs, kHours, dtHours, runoffMm, durationSteps);
}
export function snyderLagHours(lengthKm, lengthToCentroidKm, coeffCt = 1.8) {
  assertPositive(lengthKm, 'lengthKm');
  assertPositive(lengthToCentroidKm, 'lengthToCentroidKm');
  assertPositive(coeffCt, 'coeffCt');
  return coeffCt * (lengthKm * lengthToCentroidKm) ** 0.3;
}
export function snyderPeakM3s(areaKm2, lagHours, runoffMm = 1, coeffCp = 0.6) {
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(lagHours, 'lagHours');
  assertRange(coeffCp, 0.1, 1, 'coeffCp');
  return 2.78 * coeffCp * areaKm2 * runoffMm / lagHours / 10;
}
export function clarkUnitHydrograph(areaKm2, tcHours, storageCoeffHours, dtHours, runoffMm = 1) {
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(tcHours, 'tcHours');
  assertPositive(storageCoeffHours, 'storageCoeffHours');
  assertPositive(dtHours, 'dtHours');
  const volumeM3 = runoffMm / 1000 * areaKm2 * 1e6;
  const totalSteps = Math.ceil((tcHours + 6 * storageCoeffHours) / dtHours);
  const timeArea = [];
  for (let i = 0; i <= totalSteps; i++) {
    const t = i * dtHours;
    const frac = t >= tcHours ? 1 : 1.414 * (t / tcHours) ** 1.5 > 1 ? 1 : 1.414 * (t / tcHours) ** 1.5;
    timeArea.push(frac);
  }
  const inflow = [];
  for (let i = 0; i <= totalSteps; i++) {
    const prev = i === 0 ? 0 : timeArea[i - 1];
    inflow.push(volumeM3 * (timeArea[i] - prev) / (dtHours * 3600));
  }
  const coeff = dtHours / (storageCoeffHours + dtHours / 2);
  const flows = [0];
  for (let i = 1; i <= totalSteps; i++) {
    const q = coeff * inflow[i] + (1 - coeff) * flows[i - 1];
    flows.push(q);
  }
  const times = flows.map((_, i) => i * dtHours);
  const peak = peakOf(flows);
  return { timesHours: times, flowsM3s: flows, peakM3s: peak.value, timeToPeakHours: times[peak.index] };
}
export function convolveRainfallUH(excessMmSeries, uhFlowsPerMm) {
  assertArray(excessMmSeries, 'excessMmSeries');
  assertArray(uhFlowsPerMm, 'uhFlowsPerMm');
  for (const v of excessMmSeries) assertNonNegative(v, 'excess');
  return convolve(excessMmSeries, uhFlowsPerMm);
}
export function hydrographFromExcess(excessMmSeries, areaKm2, timeToPeakHours, dtHours, baseflowM3s = 0) {
  assertNonNegative(baseflowM3s, 'baseflowM3s');
  const uh = scsUnitHydrograph(areaKm2, timeToPeakHours, dtHours, 1);
  const direct = convolveRainfallUH(excessMmSeries, uh.flowsM3s);
  const flows = direct.map((q) => q + baseflowM3s);
  const times = flows.map((_, i) => i * dtHours);
  const peak = peakOf(flows);
  return {
    timesHours: times,
    flowsM3s: flows,
    directFlowsM3s: direct,
    peakM3s: peak.value,
    timeToPeakHours: times[peak.index],
    volumeM3: hydrographVolumeM3(times, direct),
  };
}
export function hydrographVolumeM3(timesHours, flowsM3s) {
  assertArray(timesHours, 'timesHours', 2);
  assertArray(flowsM3s, 'flowsM3s', timesHours.length);
  return trapz(timesHours, flowsM3s) * 3600;
}
export function hydrographStats(timesHours, flowsM3s) {
  assertArray(timesHours, 'timesHours', 2);
  assertArray(flowsM3s, 'flowsM3s', timesHours.length);
  const peak = peakOf(flowsM3s);
  const volume = hydrographVolumeM3(timesHours, flowsM3s);
  const duration = timesHours[timesHours.length - 1] - timesHours[0];
  let centroidNumerator = 0;
  for (let i = 1; i < timesHours.length; i++) {
    const dt = timesHours[i] - timesHours[i - 1];
    const qAvg = 0.5 * (flowsM3s[i] + flowsM3s[i - 1]);
    const tMid = 0.5 * (timesHours[i] + timesHours[i - 1]);
    centroidNumerator += qAvg * dt * tMid;
  }
  const areaUnder = trapz(timesHours, flowsM3s);
  return {
    peakM3s: peak.value,
    timeToPeakHours: timesHours[peak.index],
    volumeM3: volume,
    meanFlowM3s: duration > 0 ? volume / (duration * 3600) : 0,
    centroidTimeHours: areaUnder > 0 ? centroidNumerator / areaUnder : 0,
    durationHours: duration,
  };
}
export function addHydrographs(a, b) {
  assertArray(a, 'a');
  assertArray(b, 'b');
  const n = Math.max(a.length, b.length);
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) out[i] = (a[i] ?? 0) + (b[i] ?? 0);
  return out;
}
export function scaleHydrograph(flows, factor) {
  assertArray(flows, 'flows');
  assertNonNegative(factor, 'factor');
  return flows.map((q) => q * factor);
}
export function lagHydrograph(flows, lagSteps) {
  assertArray(flows, 'flows');
  if (!Number.isInteger(lagSteps) || lagSteps < 0) throw new RangeError('lagSteps >= 0');
  return [...new Array(lagSteps).fill(0), ...flows];
}
export function resampleHydrograph(times, flows, newDt) {
  assertPositive(newDt, 'newDt');
  assertArray(times, 'times', 2);
  const end = times[times.length - 1];
  const steps = Math.floor(end / newDt);
  const newTimes = [];
  const newFlows = [];
  for (let i = 0; i <= steps; i++) {
    const t = i * newDt;
    newTimes.push(t);
    newFlows.push(interp1(times, flows, t));
  }
  return { timesHours: newTimes, flowsM3s: newFlows };
}
export function separateBaseflowStraightLine(flows, startIndex, endIndex) {
  assertArray(flows, 'flows', 3);
  if (startIndex < 0 || endIndex >= flows.length || endIndex <= startIndex) {
    throw new RangeError('invalid separation indices');
  }
  const base = new Array(flows.length);
  for (let i = 0; i < flows.length; i++) {
    if (i <= startIndex) base[i] = flows[i];
    else if (i >= endIndex) base[i] = flows[i];
    else {
      const t = (i - startIndex) / (endIndex - startIndex);
      base[i] = flows[startIndex] + t * (flows[endIndex] - flows[startIndex]);
    }
    base[i] = Math.min(base[i], flows[i]);
  }
  const direct = flows.map((q, i) => Math.max(0, q - base[i]));
  return { baseflow: base, directRunoff: direct };
}
export function digitalFilterBaseflow(flows, alpha = 0.925, passes = 3) {
  assertArray(flows, 'flows', 2);
  assertRange(alpha, 0, 0.999, 'alpha');
  if (!Number.isInteger(passes) || passes < 1) throw new RangeError('passes >= 1');
  let current = [...flows];
  for (let pass = 0; pass < passes; pass++) {
    const quick = new Array(current.length).fill(0);
    const forward = pass % 2 === 0;
    const idx = forward ? [...current.keys()] : [...current.keys()].reverse();
    let prevQuick = 0;
    let prevFlow = current[idx[0]];
    for (const i of idx) {
      const q = alpha * prevQuick + (1 + alpha) / 2 * (current[i] - prevFlow);
      quick[i] = Math.max(0, Math.min(q, current[i]));
      prevQuick = quick[i];
      prevFlow = current[i];
    }
    current = current.map((q, i) => q - quick[i]);
  }
  const baseflow = current.map((q, i) => Math.min(q, flows[i]));
  return { baseflow, directRunoff: flows.map((q, i) => Math.max(0, q - baseflow[i])) };
}
export function deriveUnitHydrograph(directRunoffM3s, excessMm, dtHours) {
  assertArray(directRunoffM3s, 'directRunoffM3s');
  assertPositive(excessMm, 'excessMm');
  assertPositive(dtHours, 'dtHours');
  return directRunoffM3s.map((q) => q / excessMm);
}
export function sCurveFromUH(uhFlows, durationSteps) {
  assertArray(uhFlows, 'uhFlows');
  if (!Number.isInteger(durationSteps) || durationSteps < 1) throw new RangeError('durationSteps >= 1');
  const n = uhFlows.length + durationSteps;
  const s = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    s[i] = (uhFlows[i] ?? 0) + (i >= durationSteps ? s[i - durationSteps] : 0);
  }
  return s;
}
export function changeUHDuration(uhFlows, oldSteps, newSteps) {
  assertArray(uhFlows, 'uhFlows');
  assertPositive(oldSteps, 'oldSteps');
  assertPositive(newSteps, 'newSteps');
  const s = sCurveFromUH(uhFlows, oldSteps);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const lagged = i >= newSteps ? s[i - newSteps] : 0;
    out.push((s[i] - lagged) * oldSteps / newSteps);
  }
  while (out.length > 1 && Math.abs(out[out.length - 1]) < 1e-12) out.pop();
  return out;
}
export function designHydrographSCS(opts) {
  const {
    rainMm, cn, areaKm2, lagHours, durationHours = 1, dtHours = 0.25, baseflowM3s = 0,
  } = opts;
  assertNonNegative(rainMm, 'rainMm');
  assertRange(cn, 1, 100, 'cn');
  const { scsRunoffMm } = opts._scs ?? {};
  const runoffMm = typeof scsRunoffMm === 'function'
    ? scsRunoffMm(rainMm, cn)
    : (() => {
      const s = 25400 / cn - 254;
      const ia = 0.2 * s;
      return rainMm <= ia ? 0 : (rainMm - ia) ** 2 / (rainMm - ia + s);
    })();
  const tp = scsTimeToPeakHours(durationHours, lagHours);
  const steps = Math.max(1, Math.round(durationHours / dtHours));
  const excess = new Array(steps).fill(runoffMm / steps);
  const hydro = hydrographFromExcess(excess, areaKm2, tp, dtHours, baseflowM3s);
  return { runoffMm, timeToPeakHours: tp, ...hydro };
}
export function peakAttenuation(inflowPeak, outflowPeak) {
  assertPositive(inflowPeak, 'inflowPeak');
  assertNonNegative(outflowPeak, 'outflowPeak');
  return {
    ratio: outflowPeak / inflowPeak,
    reductionPercent: (1 - outflowPeak / inflowPeak) * 100,
  };
}
export function hydrographCentroidLag(rainTimes, rainDepths, flowTimes, flows) {
  const rainStats = hydrographStats(rainTimes, rainDepths);
  const flowStats = hydrographStats(flowTimes, flows);
  return flowStats.centroidTimeHours - rainStats.centroidTimeHours;
}
export function flowExceedanceDuration(timesHours, flowsM3s, thresholdM3s) {
  assertArray(timesHours, 'timesHours', 2);
  assertNonNegative(thresholdM3s, 'thresholdM3s');
  let hours = 0;
  for (let i = 1; i < timesHours.length; i++) {
    const dt = timesHours[i] - timesHours[i - 1];
    const above0 = flowsM3s[i - 1] > thresholdM3s;
    const above1 = flowsM3s[i] > thresholdM3s;
    if (above0 && above1) hours += dt;
    else if (above0 !== above1) hours += dt / 2;
  }
  return hours;
}
export function risingLimbRate(timesHours, flowsM3s) {
  assertArray(timesHours, 'timesHours', 2);
  let maxRate = 0;
  let atTime = timesHours[0];
  for (let i = 1; i < timesHours.length; i++) {
    const dt = timesHours[i] - timesHours[i - 1];
    if (dt <= 0) throw new RangeError('times must increase');
    const rate = (flowsM3s[i] - flowsM3s[i - 1]) / dt;
    if (rate > maxRate) {
      maxRate = rate;
      atTime = timesHours[i];
    }
  }
  return { maxRateM3sPerHour: maxRate, atTimeHours: atTime };
}
export function validateUHVolume(uhFlowsPerMm, dtHours, areaKm2, tolerance = 0.05) {
  assertArray(uhFlowsPerMm, 'uhFlowsPerMm', 2);
  const times = uhFlowsPerMm.map((_, i) => i * dtHours);
  const volume = hydrographVolumeM3(times, uhFlowsPerMm);
  const expected = 0.001 * areaKm2 * 1e6;
  const relErr = Math.abs(volume - expected) / expected;
  return { volumeM3: volume, expectedM3: expected, relativeError: relErr, ok: relErr <= tolerance };
}
export function normalizeUHVolume(uhFlowsPerMm, dtHours, areaKm2) {
  const check = validateUHVolume(uhFlowsPerMm, dtHours, areaKm2, 1e9);
  if (check.volumeM3 <= 0) throw new RangeError('UH volume must be > 0');
  const factor = check.expectedM3 / check.volumeM3;
  return uhFlowsPerMm.map((q) => q * factor);
}
