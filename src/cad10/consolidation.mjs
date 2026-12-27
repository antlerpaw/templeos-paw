import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, clamp, GAMMA_WATER } from "./core.mjs";
export function degreeOfConsolidation(timeFactor) {
  requireNonNegative(timeFactor, "timeFactor");
  if (timeFactor === 0) {
    return 0;
  }
  if (timeFactor < 0.2827) {
    return clamp(Math.sqrt(4 * timeFactor / Math.PI), 0, 1);
  }
  const exponent = -Math.PI * Math.PI * timeFactor / 4;
  return clamp(1 - 8 / (Math.PI * Math.PI) * Math.exp(exponent), 0, 1);
}
export function degreeOfConsolidationSeries(timeFactor, terms = 50) {
  requireNonNegative(timeFactor, "timeFactor");
  requirePositive(terms, "terms");
  let sum = 0;
  for (let m = 0; m < terms; m++) {
    const odd = 2 * m + 1;
    const coefficient = 8 / (odd * odd * Math.PI * Math.PI);
    const exponent = -odd * odd * Math.PI * Math.PI * timeFactor / 4;
    sum += coefficient * Math.exp(exponent);
  }
  return clamp(1 - sum, 0, 1);
}
export function timeFactorForDegree(degree) {
  requireRange(degree, "degree", 0, 0.999999);
  if (degree === 0) {
    return 0;
  }
  if (degree < 0.6) {
    return Math.PI / 4 * degree * degree;
  }
  return -4 / (Math.PI * Math.PI) * Math.log((1 - degree) * Math.PI * Math.PI / 8);
}
export function timeFactor(input) {
  requireObject(input, "input");
  const cv = requirePositive(input.cv, "cv");
  const time = requireNonNegative(input.time, "time");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  return cv * time / (hdr * hdr);
}
export function consolidationTime(input) {
  requireObject(input, "input");
  const cv = requirePositive(input.cv, "cv");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const degree = input.degree ?? 0.9;
  const tv = input.timeFactor ?? timeFactorForDegree(degree);
  requireNonNegative(tv, "timeFactor");
  return tv * hdr * hdr / cv;
}
export function drainagePath(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const drainage = input.drainage ?? "double";
  if (drainage === "double") {
    return thickness / 2;
  }
  if (drainage === "single") {
    return thickness;
  }
  throw new RangeError("drainage must be single or double");
}
export function primaryConsolidationSettlement(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const e0 = requireNonNegative(input.e0, "e0");
  const cc = requireNonNegative(input.cc, "cc");
  const sigma0 = requirePositive(input.sigma0, "sigma0");
  const delta = requireFinite(input.deltaSigma, "deltaSigma");
  if (sigma0 + delta <= 0) {
    throw new RangeError("final stress must be positive");
  }
  const ratio = (sigma0 + delta) / sigma0;
  const settlement = cc / (1 + e0) * thickness * Math.log10(ratio);
  return { settlement, finalStress: sigma0 + delta, stressRatio: ratio };
}
export function settlementWithPreconsolidation(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const e0 = requireNonNegative(input.e0, "e0");
  const cc = requireNonNegative(input.cc, "cc");
  const cr = requireNonNegative(input.cr ?? cc / 6, "cr");
  const sigma0 = requirePositive(input.sigma0, "sigma0");
  const delta = requireFinite(input.deltaSigma, "deltaSigma");
  const sigmaP = requirePositive(input.preconsolidationStress, "preconsolidationStress");
  const sigmaF = sigma0 + delta;
  if (sigmaF <= 0) {
    throw new RangeError("final stress must be positive");
  }
  const factor = thickness / (1 + e0);
  let settlement;
  let regime;
  if (sigmaF <= sigmaP) {
    settlement = factor * cr * Math.log10(sigmaF / sigma0);
    regime = "recompression only";
  } else if (sigma0 >= sigmaP) {
    settlement = factor * cc * Math.log10(sigmaF / sigma0);
    regime = "virgin compression only";
  } else {
    const recompression = factor * cr * Math.log10(sigmaP / sigma0);
    const virgin = factor * cc * Math.log10(sigmaF / sigmaP);
    settlement = recompression + virgin;
    regime = "recompression then virgin";
  }
  return { settlement, regime, ocr: sigmaP / sigma0, finalStress: sigmaF };
}
export function settlementFromMv(input) {
  requireObject(input, "input");
  const mv = requireNonNegative(input.mv, "mv");
  const delta = requireFinite(input.deltaSigma, "deltaSigma");
  const thickness = requirePositive(input.thickness, "thickness");
  return mv * delta * thickness;
}
export function coefficientOfVolumeCompressibility(input) {
  requireObject(input, "input");
  const e0 = requireNonNegative(input.e0, "e0");
  const deltaE = requireFinite(input.deltaVoidRatio, "deltaVoidRatio");
  const deltaSigma = requireFinite(input.deltaSigma, "deltaSigma");
  requirePositive(Math.abs(deltaSigma), "deltaSigma");
  const av = Math.abs(deltaE / deltaSigma);
  return { av, mv: av / (1 + e0) };
}
export function coefficientOfCompressibility(input) {
  requireObject(input, "input");
  const e1 = requireNonNegative(input.e1, "e1");
  const e2 = requireNonNegative(input.e2, "e2");
  const s1 = requirePositive(input.sigma1, "sigma1");
  const s2 = requirePositive(input.sigma2, "sigma2");
  if (s1 === s2) {
    throw new RangeError("stresses must differ");
  }
  return Math.abs((e1 - e2) / (s2 - s1));
}
export function compressionIndexFromTests(input) {
  requireObject(input, "input");
  const e1 = requireNonNegative(input.e1, "e1");
  const e2 = requireNonNegative(input.e2, "e2");
  const s1 = requirePositive(input.sigma1, "sigma1");
  const s2 = requirePositive(input.sigma2, "sigma2");
  if (s1 === s2) {
    throw new RangeError("stresses must differ");
  }
  return Math.abs((e1 - e2) / Math.log10(s2 / s1));
}
export function cvFromT50(input) {
  requireObject(input, "input");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const t50 = requirePositive(input.t50, "t50");
  return 0.197 * hdr * hdr / t50;
}
export function cvFromT90(input) {
  requireObject(input, "input");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const t90 = requirePositive(input.t90, "t90");
  return 0.848 * hdr * hdr / t90;
}
export function cvFromPermeability(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const mv = requirePositive(input.mv, "mv");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  requirePositive(gammaWater, "gammaWater");
  return k / (mv * gammaWater);
}
export function permeabilityFromCv(input) {
  requireObject(input, "input");
  const cv = requirePositive(input.cv, "cv");
  const mv = requirePositive(input.mv, "mv");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  return cv * mv * gammaWater;
}
export function secondaryCompressionSettlement(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const eP = requireNonNegative(input.eAtEndOfPrimary ?? input.e0 ?? 0, "eAtEndOfPrimary");
  const cAlpha = requireNonNegative(input.cAlpha, "cAlpha");
  const t1 = requirePositive(input.t1, "t1");
  const t2 = requirePositive(input.t2, "t2");
  if (t2 <= t1) {
    throw new RangeError("t2 must exceed t1");
  }
  const cAlphaEpsilon = cAlpha / (1 + eP);
  const settlement = cAlphaEpsilon * thickness * Math.log10(t2 / t1);
  return { settlement, cAlphaEpsilon };
}
export function settlementAtTime(input) {
  requireObject(input, "input");
  const ultimate = requireFinite(input.ultimateSettlement, "ultimateSettlement");
  const cv = requirePositive(input.cv, "cv");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const time = requireNonNegative(input.time, "time");
  const tv = cv * time / (hdr * hdr);
  const degree = degreeOfConsolidation(tv);
  return { settlement: ultimate * degree, degree, timeFactor: tv };
}
export function settlementTimeCurve(input) {
  requireObject(input, "input");
  const times = requireArray(input.times, "times", 1);
  return times.map((time) => {
    const result = settlementAtTime({ ultimateSettlement: input.ultimateSettlement, cv: input.cv, drainagePath: input.drainagePath, time });
    return { time, ...result };
  });
}
export function excessPorePressureAtDepth(input) {
  requireObject(input, "input");
  const u0 = requireFinite(input.initialExcessPorePressure, "initialExcessPorePressure");
  const z = requireNonNegative(input.depth, "depth");
  const thickness = requirePositive(input.thickness, "thickness");
  const cv = requirePositive(input.cv, "cv");
  const time = requireNonNegative(input.time, "time");
  const drainage = input.drainage ?? "double";
  const hdr = drainagePath({ thickness, drainage });
  const tv = cv * time / (hdr * hdr);
  const terms = Math.floor(input.terms ?? 50);
  let sum = 0;
  for (let m = 0; m < terms; m++) {
    const odd = 2 * m + 1;
    const lambda = odd * Math.PI / 2;
    let spatial;
    if (drainage === "double") {
      spatial = Math.sin(lambda * z / hdr);
      if (z > hdr) {
        spatial = Math.sin(lambda * (thickness - z) / hdr);
      }
    } else {
      spatial = Math.sin(lambda * z / thickness);
    }
    const coefficient = 4 / (odd * Math.PI);
    const decay = Math.exp(-lambda * lambda * tv);
    sum += coefficient * spatial * decay;
  }
  return { porePressure: u0 * sum, timeFactor: tv, drainagePath: hdr };
}
export function isochrone(input) {
  requireObject(input, "input");
  const depths = requireArray(input.depths, "depths", 1);
  return depths.map((depth) => {
    const result = excessPorePressureAtDepth({ ...input, depth });
    return { depth, porePressure: result.porePressure };
  });
}
export function radialDegreeOfConsolidation(input) {
  requireObject(input, "input");
  const ch = requirePositive(input.ch, "ch");
  const time = requireNonNegative(input.time, "time");
  const de = requirePositive(input.influenceDiameter, "influenceDiameter");
  const dw = requirePositive(input.drainDiameter, "drainDiameter");
  if (de <= dw) {
    throw new RangeError("influenceDiameter must exceed drainDiameter");
  }
  const n = de / dw;
  const fn = Math.log(n) - 0.75;
  requirePositive(fn, "Barron F(n)");
  const tr = ch * time / (de * de);
  const degree = 1 - Math.exp(-8 * tr / fn);
  return { degree: clamp(degree, 0, 1), timeFactorRadial: tr, n, fn };
}
export function hansboDrainFactor(input) {
  requireObject(input, "input");
  const de = requirePositive(input.influenceDiameter, "influenceDiameter");
  const dw = requirePositive(input.drainEquivalentDiameter, "drainEquivalentDiameter");
  const khKs = requirePositive(input.khOverKs ?? 1, "khOverKs");
  const smearRatio = requirePositive(input.smearRatio ?? 1, "smearRatio");
  const length = requireNonNegative(input.drainLength ?? 0, "drainLength");
  const kh = requirePositive(input.horizontalPermeability ?? 1e-9, "horizontalPermeability");
  const qw = requirePositive(input.dischargeCapacity ?? 1e9, "dischargeCapacity");
  const n = de / dw;
  const ideal = Math.log(n) - 0.75;
  const smear = (khKs - 1) * Math.log(smearRatio);
  const wellResistance = Math.PI * kh * length * length / qw;
  return { factor: ideal + smear + wellResistance, ideal, smear, wellResistance, n };
}
export function verticalDrainSpacing(input) {
  requireObject(input, "input");
  const pattern = input.pattern ?? "triangular";
  const spacing = requirePositive(input.spacing, "spacing");
  if (pattern === "triangular") {
    return 1.05 * spacing;
  }
  if (pattern === "square") {
    return 1.13 * spacing;
  }
  throw new RangeError("pattern must be triangular or square");
}
export function combinedDegreeOfConsolidation(uv, ur) {
  requireRange(uv, "uv", 0, 1);
  requireRange(ur, "ur", 0, 1);
  return 1 - (1 - uv) * (1 - ur);
}
export function stagedLoadingSettlement(input) {
  requireObject(input, "input");
  const stages = requireArray(input.stages, "stages", 1);
  const cv = requirePositive(input.cv, "cv");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const time = requireNonNegative(input.time, "time");
  let total = 0;
  const details = [];
  for (const stage of stages) {
    const start = requireNonNegative(stage.startTime ?? 0, "stage.startTime");
    const ultimate = requireFinite(stage.ultimateSettlement, "stage.ultimateSettlement");
    const elapsed = Math.max(0, time - start);
    const tv = cv * elapsed / (hdr * hdr);
    const degree = elapsed === 0 ? 0 : degreeOfConsolidation(tv);
    const contribution = ultimate * degree;
    total += contribution;
    details.push({ startTime: start, elapsed, degree, contribution });
  }
  return { settlement: total, details };
}
export function surchargePreloadingTime(input) {
  requireObject(input, "input");
  const requiredDegree = requireRange(input.requiredDegree, "requiredDegree", 0.01, 0.999);
  const cv = requirePositive(input.cv, "cv");
  const hdr = requirePositive(input.drainagePath, "drainagePath");
  const tv = timeFactorForDegree(requiredDegree);
  return { time: tv * hdr * hdr / cv, timeFactor: tv };
}
export function asaoakaObservationalFit(points) {
  requireArray(points, "points", 3);
  const rows = [...points].sort((a, b) => a.time - b.time);
  const dt = rows[1].time - rows[0].time;
  requirePositive(dt, "time interval");
  const xs = [];
  const ys = [];
  for (let i = 0; i < rows.length - 1; i++) {
    xs.push(requireFinite(rows[i].settlement, "settlement"));
    ys.push(requireFinite(rows[i + 1].settlement, "settlement"));
  }
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  requirePositive(sxx, "settlement variance");
  const beta1 = sxy / sxx;
  const beta0 = my - beta1 * mx;
  if (beta1 >= 1) {
    throw new RangeError("Asaoka slope must be < 1");
  }
  const ultimate = beta0 / (1 - beta1);
  return { ultimateSettlement: ultimate, beta0, beta1, interval: dt };
}
export function hyperbolicSettlementFit(points) {
  requireArray(points, "points", 3);
  const rows = points.filter((p) => p.time > 0 && p.settlement > 0);
  requireArray(rows, "positive points", 3);
  const xs = rows.map((p) => p.time);
  const ys = rows.map((p) => p.time / p.settlement);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  requirePositive(slope, "hyperbolic slope");
  return { ultimateSettlement: 1 / slope, slope, intercept };
}
export function consolidationLayerSettlement(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  let total = 0;
  const details = [];
  for (const layer of layers) {
    let result;
    if (layer.preconsolidationStress !== undefined) {
      result = settlementWithPreconsolidation(layer);
    } else if (layer.mv !== undefined) {
      result = { settlement: settlementFromMv(layer), regime: "mv method" };
    } else {
      result = primaryConsolidationSettlement(layer);
    }
    total += result.settlement;
    details.push({ name: layer.name ?? "layer", ...result });
  }
  return { totalSettlement: total, details };
}
export function voidRatioAtStress(input) {
  requireObject(input, "input");
  const e0 = requireNonNegative(input.e0, "e0");
  const cc = requireNonNegative(input.cc, "cc");
  const sigma0 = requirePositive(input.sigma0, "sigma0");
  const sigma = requirePositive(input.sigma, "sigma");
  return e0 - cc * Math.log10(sigma / sigma0);
}
export function stressFromVoidRatio(input) {
  requireObject(input, "input");
  const e0 = requireNonNegative(input.e0, "e0");
  const e = requireNonNegative(input.e, "e");
  const cc = requirePositive(input.cc, "cc");
  const sigma0 = requirePositive(input.sigma0, "sigma0");
  return sigma0 * 10 ** ((e0 - e) / cc);
}
