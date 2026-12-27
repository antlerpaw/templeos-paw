import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, airViscosity, clamp } from "./constants.mjs";
export function circularAreaM2(diameterM) {
  assertPositive("diameterM", diameterM);
  return Math.PI * diameterM * diameterM / 4;
}
export function rectangularAreaM2(widthM, heightM) {
  assertPositive("widthM", widthM);
  assertPositive("heightM", heightM);
  return widthM * heightM;
}
export function hydraulicDiameterM(widthM, heightM) {
  assertPositive("widthM", widthM);
  assertPositive("heightM", heightM);
  return 2 * widthM * heightM / (widthM + heightM);
}
export function equivalentDiameterM(widthM, heightM) {
  assertPositive("widthM", widthM);
  assertPositive("heightM", heightM);
  return 1.3 * (widthM * heightM) ** 0.625 / (widthM + heightM) ** 0.25;
}
export function aspectRatio(widthM, heightM) {
  assertPositive("widthM", widthM);
  assertPositive("heightM", heightM);
  return Math.max(widthM, heightM) / Math.min(widthM, heightM);
}
export function velocityMs(volumeFlowM3s, areaM2) {
  assertFinite("volumeFlowM3s", volumeFlowM3s);
  assertPositive("areaM2", areaM2);
  return volumeFlowM3s / areaM2;
}
export function velocityPressurePa(velocity, densityKgM3 = 1.2) {
  assertFinite("velocity", velocity);
  assertPositive("densityKgM3", densityKgM3);
  return 0.5 * densityKgM3 * velocity * velocity;
}
export function velocityFromPressurePa(pressurePa, densityKgM3 = 1.2) {
  assertNonNegative("pressurePa", pressurePa);
  assertPositive("densityKgM3", densityKgM3);
  return Math.sqrt(2 * pressurePa / densityKgM3);
}
export function reynoldsNumber(velocity, diameterM, densityKgM3 = 1.2, viscosityPas = 0.00001825) {
  assertFinite("velocity", velocity);
  assertPositive("diameterM", diameterM);
  assertPositive("densityKgM3", densityKgM3);
  assertPositive("viscosityPas", viscosityPas);
  return densityKgM3 * Math.abs(velocity) * diameterM / viscosityPas;
}
export function flowRegime(reynolds) {
  assertNonNegative("reynolds", reynolds);
  if (reynolds < 2300) return "laminar";
  if (reynolds < 4000) return "transitional";
  return "turbulent";
}
export function frictionFactor(reynolds, roughnessM, diameterM) {
  assertPositive("reynolds", reynolds);
  assertNonNegative("roughnessM", roughnessM);
  assertPositive("diameterM", diameterM);
  if (reynolds < 2300) return 64 / reynolds;
  const relativeRoughness = roughnessM / diameterM;
  const haaland = -1.8 * Math.log10((relativeRoughness / 3.7) ** 1.11 + 6.9 / reynolds);
  return 1 / (haaland * haaland);
}
export function frictionFactorColebrook(reynolds, roughnessM, diameterM) {
  assertPositive("reynolds", reynolds);
  if (reynolds < 2300) return 64 / reynolds;
  let f = frictionFactor(reynolds, roughnessM, diameterM);
  const rr = roughnessM / diameterM;
  for (let i = 0; i < 50; i++) {
    const next = 1 / (-2 * Math.log10(rr / 3.7 + 2.51 / (reynolds * Math.sqrt(f)))) ** 2;
    if (Math.abs(next - f) < 1e-12) return next;
    f = next;
  }
  return f;
}
export function darcyPressureDropPa(options) {
  const { volumeFlowM3s, diameterM, lengthM, roughnessM = 0.00009, densityKgM3 = 1.2, tempC = 20 } = options;
  assertNonNegative("lengthM", lengthM);
  const area = circularAreaM2(diameterM);
  const v = velocityMs(volumeFlowM3s, area);
  const viscosity = airViscosity(tempC);
  const re = reynoldsNumber(v, diameterM, densityKgM3, viscosity);
  const f = re > 0 ? frictionFactor(re, roughnessM, diameterM) : 0;
  const dynamic = velocityPressurePa(v, densityKgM3);
  const pressureDropPa = f * (lengthM / diameterM) * dynamic;
  return Object.freeze({
    velocityMs: v, areaM2: area, reynolds: re, regime: flowRegime(re),
    frictionFactor: f, velocityPressurePa: dynamic, pressureDropPa,
    pressureGradientPaPerM: lengthM > 0 ? pressureDropPa / lengthM : 0,
  });
}
export function rectangularDuctPressureDropPa(options) {
  const { volumeFlowM3s, widthM, heightM, lengthM, roughnessM = 0.00009, densityKgM3 = 1.2, tempC = 20 } = options;
  const area = rectangularAreaM2(widthM, heightM);
  const de = equivalentDiameterM(widthM, heightM);
  const dh = hydraulicDiameterM(widthM, heightM);
  const v = velocityMs(volumeFlowM3s, area);
  const re = reynoldsNumber(v, dh, densityKgM3, airViscosity(tempC));
  const f = re > 0 ? frictionFactor(re, roughnessM, dh) : 0;
  const dynamic = velocityPressurePa(v, densityKgM3);
  const pressureDropPa = f * (lengthM / dh) * dynamic;
  return Object.freeze({
    velocityMs: v, areaM2: area, equivalentDiameterM: de, hydraulicDiameterM: dh,
    aspectRatio: aspectRatio(widthM, heightM), reynolds: re, frictionFactor: f,
    velocityPressurePa: dynamic, pressureDropPa,
    pressureGradientPaPerM: lengthM > 0 ? pressureDropPa / lengthM : 0,
  });
}
export const FITTING_COEFFICIENTS = Object.freeze({
  elbow90Smooth: 0.35,
  elbow90Mitered: 1.15,
  elbow90Flanged: 0.25,
  elbow45Smooth: 0.18,
  elbow45Mitered: 0.42,
  teeBranch: 1.0,
  teeThrough: 0.25,
  teeBranch45: 0.45,
  reducerGradual: 0.12,
  reducerAbrupt: 0.5,
  expansionGradual: 0.25,
  expansionAbrupt: 0.82,
  damperOpen: 0.19,
  damperHalf: 2.1,
  damperThreeQuarterClosed: 12.5,
  grille: 1.2,
  diffuser: 1.5,
  filterClean: 2.5,
  filterDirty: 6.0,
  coilDry: 3.2,
  coilWet: 5.1,
  silencer: 1.8,
  entrySharp: 0.5,
  entryRounded: 0.04,
  exitLoss: 1.0,
  flexDuctBend: 0.9,
  wyeBranch: 0.6,
  crossBranch: 1.4,
  backdraftDamper: 0.85,
  fireDamper: 0.55,
});
export function fittingLossPa(fittingName, velocity, densityKgM3 = 1.2) {
  const k = FITTING_COEFFICIENTS[fittingName];
  if (k === undefined) throw new RangeError("unknown fitting " + fittingName);
  return k * velocityPressurePa(velocity, densityKgM3);
}
export function fittingLossFromKPa(k, velocity, densityKgM3 = 1.2) {
  assertNonNegative("k", k);
  return k * velocityPressurePa(velocity, densityKgM3);
}
export function elbowCoefficient(radiusRatio, angleDeg = 90, vaned = false) {
  assertPositive("radiusRatio", radiusRatio);
  assertRange("angleDeg", angleDeg, 0, 180);
  let k = 0.35 * (1.5 / radiusRatio) ** 0.7;
  k *= angleDeg / 90;
  if (vaned) k *= 0.55;
  return k;
}
export function expansionCoefficient(areaSmallM2, areaLargeM2, gradual = false) {
  assertPositive("areaSmallM2", areaSmallM2);
  assertPositive("areaLargeM2", areaLargeM2);
  if (areaLargeM2 < areaSmallM2) throw new RangeError("areaLargeM2 must be >= areaSmallM2");
  const ratio = areaSmallM2 / areaLargeM2;
  const abrupt = (1 - ratio) ** 2;
  return gradual ? abrupt * 0.35 : abrupt;
}
export function contractionCoefficient(areaSmallM2, areaLargeM2, gradual = false) {
  assertPositive("areaSmallM2", areaSmallM2);
  assertPositive("areaLargeM2", areaLargeM2);
  const ratio = areaSmallM2 / areaLargeM2;
  const abrupt = 0.5 * (1 - ratio);
  return gradual ? abrupt * 0.3 : abrupt;
}
export function sizeDuctEqualFriction(volumeFlowM3s, targetGradientPaPerM, roughnessM = 0.00009, densityKgM3 = 1.2) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertPositive("targetGradientPaPerM", targetGradientPaPerM);
  let lo = 0.05;
  let hi = 3;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const result = darcyPressureDropPa({ volumeFlowM3s, diameterM: mid, lengthM: 1, roughnessM, densityKgM3 });
    if (result.pressureGradientPaPerM > targetGradientPaPerM) lo = mid;
    else hi = mid;
  }
  const diameterM = (lo + hi) / 2;
  const check = darcyPressureDropPa({ volumeFlowM3s, diameterM, lengthM: 1, roughnessM, densityKgM3 });
  return Object.freeze({ diameterM, diameterMm: diameterM * 1000, velocityMs: check.velocityMs, pressureGradientPaPerM: check.pressureGradientPaPerM, areaM2: check.areaM2 });
}
export function sizeDuctByVelocity(volumeFlowM3s, targetVelocityMs) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertPositive("targetVelocityMs", targetVelocityMs);
  const areaM2 = volumeFlowM3s / targetVelocityMs;
  const diameterM = Math.sqrt(4 * areaM2 / Math.PI);
  return Object.freeze({ areaM2, diameterM, diameterMm: diameterM * 1000, velocityMs: targetVelocityMs });
}
export const STANDARD_DUCT_DIAMETERS_MM = Object.freeze([80, 100, 125, 160, 200, 250, 315, 355, 400, 450, 500, 560, 630, 710, 800, 900, 1000, 1120, 1250, 1400, 1600]);
export function nextStandardDiameterMm(requiredMm) {
  assertPositive("requiredMm", requiredMm);
  for (const d of STANDARD_DUCT_DIAMETERS_MM) if (d >= requiredMm) return d;
  throw new RangeError("required diameter exceeds standard range");
}
export function ductRunPressurePa(segments) {
  assertArray("segments", segments, 1);
  let totalPa = 0;
  const details = [];
  for (const segment of segments) {
    let frictionPa = 0;
    let velocity = 0;
    if (segment.diameterM) {
      const result = darcyPressureDropPa(segment);
      frictionPa = result.pressureDropPa;
      velocity = result.velocityMs;
    } else {
      const result = rectangularDuctPressureDropPa(segment);
      frictionPa = result.pressureDropPa;
      velocity = result.velocityMs;
    }
    let fittingsPa = 0;
    for (const fitting of segment.fittings ?? []) {
      if (typeof fitting === "string") fittingsPa += fittingLossPa(fitting, velocity, segment.densityKgM3 ?? 1.2);
      else fittingsPa += fittingLossFromKPa(fitting.k, velocity, segment.densityKgM3 ?? 1.2) * (fitting.count ?? 1);
    }
    const segmentTotal = frictionPa + fittingsPa;
    totalPa += segmentTotal;
    details.push(Object.freeze({ name: segment.name ?? "segment", frictionPa, fittingsPa, totalPa: segmentTotal, velocityMs: velocity }));
  }
  return Object.freeze({ totalPa, details });
}
export function criticalPathPa(paths) {
  assertArray("paths", paths, 1);
  let best = null;
  for (const path of paths) {
    const result = ductRunPressurePa(path.segments);
    if (best === null || result.totalPa > best.totalPa) {
      best = Object.freeze({ name: path.name, totalPa: result.totalPa, details: result.details });
    }
  }
  return best;
}
export function balancingDamperK(requiredExtraPa, velocity, densityKgM3 = 1.2) {
  assertNonNegative("requiredExtraPa", requiredExtraPa);
  const dynamic = velocityPressurePa(velocity, densityKgM3);
  if (dynamic === 0) throw new RangeError("velocity must be non-zero");
  return requiredExtraPa / dynamic;
}
export function ductLeakageM3s(surfaceAreaM2, pressurePa, leakageClass = 0.003) {
  assertNonNegative("surfaceAreaM2", surfaceAreaM2);
  assertNonNegative("pressurePa", pressurePa);
  assertPositive("leakageClass", leakageClass);
  return leakageClass * surfaceAreaM2 * (pressurePa / 250) ** 0.65 / 1000;
}
export function ductSurfaceAreaM2(diameterM, lengthM) {
  assertPositive("diameterM", diameterM);
  assertNonNegative("lengthM", lengthM);
  return Math.PI * diameterM * lengthM;
}
export function rectangularSurfaceAreaM2(widthM, heightM, lengthM) {
  assertPositive("widthM", widthM);
  assertPositive("heightM", heightM);
  assertNonNegative("lengthM", lengthM);
  return 2 * (widthM + heightM) * lengthM;
}
export function ductInsulationHeatW(diameterM, lengthM, insulationThicknessM, conductivityWmK, airTempC, ambientTempC) {
  assertPositive("diameterM", diameterM);
  assertPositive("insulationThicknessM", insulationThicknessM);
  assertPositive("conductivityWmK", conductivityWmK);
  const r1 = diameterM / 2;
  const r2 = r1 + insulationThicknessM;
  const heatPerM = 2 * Math.PI * conductivityWmK * (airTempC - ambientTempC) / Math.log(r2 / r1);
  return heatPerM * lengthM;
}
export function staticRegainPa(velocityUpstream, velocityDownstream, densityKgM3 = 1.2, regainFactor = 0.75) {
  assertRange("regainFactor", regainFactor, 0, 1);
  return regainFactor * (velocityPressurePa(velocityUpstream, densityKgM3) - velocityPressurePa(velocityDownstream, densityKgM3));
}
export function noiseEstimateDbA(velocityMs, diameterM, distanceM = 1) {
  assertNonNegative("velocityMs", velocityMs);
  assertPositive("diameterM", diameterM);
  assertPositive("distanceM", distanceM);
  if (velocityMs === 0) return 0;
  return 10 + 50 * Math.log10(velocityMs) + 10 * Math.log10(diameterM) - 20 * Math.log10(distanceM);
}
export function terminalThrowM(volumeFlowM3s, outletAreaM2, terminalVelocityMs = 0.25) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertPositive("outletAreaM2", outletAreaM2);
  assertPositive("terminalVelocityMs", terminalVelocityMs);
  const v0 = volumeFlowM3s / outletAreaM2;
  const equivalentDiameter = Math.sqrt(4 * outletAreaM2 / Math.PI);
  return 6.2 * equivalentDiameter * v0 / terminalVelocityMs / 6.2 * 2.5;
}
export function airChangesPerHour(volumeFlowM3s, roomVolumeM3) {
  assertNonNegative("volumeFlowM3s", volumeFlowM3s);
  assertPositive("roomVolumeM3", roomVolumeM3);
  return volumeFlowM3s * 3600 / roomVolumeM3;
}
export function flowForAirChanges(ach, roomVolumeM3) {
  assertNonNegative("ach", ach);
  assertPositive("roomVolumeM3", roomVolumeM3);
  return ach * roomVolumeM3 / 3600;
}
export function pipePressureDropPa(options) {
  const { volumeFlowM3s, diameterM, lengthM, roughnessM = 0.000045, densityKgM3 = 998, viscosityPas = 0.001002 } = options;
  const area = circularAreaM2(diameterM);
  const v = velocityMs(volumeFlowM3s, area);
  const re = reynoldsNumber(v, diameterM, densityKgM3, viscosityPas);
  const f = re > 0 ? frictionFactor(re, roughnessM, diameterM) : 0;
  const pressureDropPa = f * (lengthM / diameterM) * velocityPressurePa(v, densityKgM3);
  return Object.freeze({ velocityMs: v, reynolds: re, frictionFactor: f, pressureDropPa, headLossM: pressureDropPa / (densityKgM3 * 9.80665), pressureGradientPaPerM: lengthM > 0 ? pressureDropPa / lengthM : 0 });
}
export function sizePipeByVelocity(volumeFlowM3s, targetVelocityMs) {
  return sizeDuctByVelocity(volumeFlowM3s, targetVelocityMs);
}
export function hazenWilliamsHeadLossM(volumeFlowM3s, diameterM, lengthM, cFactor = 130) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertPositive("diameterM", diameterM);
  assertNonNegative("lengthM", lengthM);
  assertPositive("cFactor", cFactor);
  return 10.67 * lengthM * volumeFlowM3s ** 1.852 / (cFactor ** 1.852 * diameterM ** 4.87);
}
export function minorLossHeadM(k, velocityMs) {
  assertNonNegative("k", k);
  return k * velocityMs * velocityMs / (2 * 9.80665);
}
export function checkDuctVelocity(velocity, application = "branch") {
  const limits = { main: 9, branch: 6, terminal: 4, residential: 5, hospital: 6, library: 4 };
  const limit = limits[application];
  if (limit === undefined) throw new RangeError("unknown application " + application);
  return Object.freeze({ velocityMs: velocity, limitMs: limit, ok: velocity <= limit, marginMs: limit - velocity });
}
export function parallelDuctFlowSplit(totalFlowM3s, resistances) {
  assertPositive("totalFlowM3s", totalFlowM3s);
  assertArray("resistances", resistances, 1);
  const conductances = resistances.map((r) => {
    assertPositive("resistance", r);
    return 1 / Math.sqrt(r);
  });
  const totalConductance = conductances.reduce((a, b) => a + b, 0);
  const flows = conductances.map((c) => totalFlowM3s * c / totalConductance);
  const pressurePa = resistances[0] * flows[0] * flows[0];
  return Object.freeze({ flowsM3s: flows, pressurePa });
}
export function seriesResistance(resistances) {
  assertArray("resistances", resistances);
  return resistances.reduce((acc, r) => acc + assertNonNegative("resistance", r), 0);
}
export function parallelResistance(resistances) {
  assertArray("resistances", resistances, 1);
  const conductance = resistances.reduce((acc, r) => acc + 1 / Math.sqrt(assertPositive("resistance", r)), 0);
  return 1 / (conductance * conductance);
}
export function clampVelocityDesign(volumeFlowM3s, minVelocity, maxVelocity) {
  const atMax = sizeDuctByVelocity(volumeFlowM3s, maxVelocity);
  const atMin = sizeDuctByVelocity(volumeFlowM3s, minVelocity);
  return Object.freeze({ minDiameterM: atMax.diameterM, maxDiameterM: atMin.diameterM, recommendedMm: nextStandardDiameterMm(atMax.diameterMm) });
}
