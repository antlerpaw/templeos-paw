import {
  G, assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  bisect, clamp, interp1,
} from './core.mjs';
export function rectSection(widthM, depthM) {
  assertPositive(widthM, 'widthM');
  assertNonNegative(depthM, 'depthM');
  const area = widthM * depthM;
  const wetted = widthM + 2 * depthM;
  return {
    type: 'rectangular', widthM, depthM, area,
    wettedPerimeter: wetted,
    hydraulicRadius: wetted > 0 ? area / wetted : 0,
    topWidth: widthM,
    hydraulicDepth: depthM,
  };
}
export function trapSection(bottomWidthM, depthM, sideSlope) {
  assertPositive(bottomWidthM, 'bottomWidthM');
  assertNonNegative(depthM, 'depthM');
  assertNonNegative(sideSlope, 'sideSlope');
  const topWidth = bottomWidthM + 2 * sideSlope * depthM;
  const area = (bottomWidthM + sideSlope * depthM) * depthM;
  const wetted = bottomWidthM + 2 * depthM * Math.sqrt(1 + sideSlope ** 2);
  return {
    type: 'trapezoidal', bottomWidthM, depthM, sideSlope, area,
    wettedPerimeter: wetted,
    hydraulicRadius: wetted > 0 ? area / wetted : 0,
    topWidth,
    hydraulicDepth: topWidth > 0 ? area / topWidth : 0,
  };
}
export function triangularSection(depthM, sideSlope) {
  assertNonNegative(depthM, 'depthM');
  assertPositive(sideSlope, 'sideSlope');
  return trapSection(0.000001, depthM, sideSlope);
}
export function circularSection(diameterM, depthM) {
  assertPositive(diameterM, 'diameterM');
  assertRange(depthM, 0, diameterM, 'depthM');
  if (depthM === 0) {
    return { type: 'circular', diameterM, depthM, area: 0, wettedPerimeter: 0, hydraulicRadius: 0, topWidth: 0, hydraulicDepth: 0, thetaRad: 0 };
  }
  const ratio = clamp(1 - 2 * depthM / diameterM, -1, 1);
  const theta = 2 * Math.acos(ratio);
  const area = diameterM ** 2 / 8 * (theta - Math.sin(theta));
  const wetted = diameterM * theta / 2;
  const topWidth = 2 * Math.sqrt(Math.max(0, depthM * (diameterM - depthM)));
  return {
    type: 'circular', diameterM, depthM, area,
    wettedPerimeter: wetted,
    hydraulicRadius: wetted > 0 ? area / wetted : 0,
    topWidth,
    hydraulicDepth: topWidth > 0 ? area / topWidth : 0,
    thetaRad: theta,
  };
}
export function parabolicSection(topWidthAtDepthM, depthM) {
  assertPositive(topWidthAtDepthM, 'topWidthAtDepthM');
  assertNonNegative(depthM, 'depthM');
  const area = 2 / 3 * topWidthAtDepthM * depthM;
  const wetted = topWidthAtDepthM + 8 * depthM ** 2 / (3 * topWidthAtDepthM);
  return {
    type: 'parabolic', depthM, area, wettedPerimeter: wetted,
    hydraulicRadius: area / wetted, topWidth: topWidthAtDepthM,
    hydraulicDepth: area / topWidthAtDepthM,
  };
}
export function sectionFromSpec(spec, depthM) {
  if (!spec || typeof spec !== 'object') throw new TypeError('spec required');
  if (spec.type === 'rectangular') return rectSection(spec.widthM, depthM);
  if (spec.type === 'trapezoidal') return trapSection(spec.bottomWidthM, depthM, spec.sideSlope);
  if (spec.type === 'circular') return circularSection(spec.diameterM, depthM);
  if (spec.type === 'triangular') return triangularSection(depthM, spec.sideSlope);
  throw new RangeError(`unknown section type ${spec.type}`);
}
export function manningDischarge(section, n, slope) {
  assertPositive(n, 'n');
  assertPositive(slope, 'slope');
  if (section.area <= 0) return 0;
  return section.area * section.hydraulicRadius ** (2 / 3) * Math.sqrt(slope) / n;
}
export function manningVelocity(section, n, slope) {
  assertPositive(n, 'n');
  assertPositive(slope, 'slope');
  if (section.area <= 0) return 0;
  return section.hydraulicRadius ** (2 / 3) * Math.sqrt(slope) / n;
}
export function conveyance(section, n) {
  assertPositive(n, 'n');
  return section.area * section.hydraulicRadius ** (2 / 3) / n;
}
export function frictionSlope(dischargeM3s, section, n) {
  assertNonNegative(dischargeM3s, 'dischargeM3s');
  const k = conveyance(section, n);
  if (k <= 0) throw new RangeError('zero conveyance');
  return (dischargeM3s / k) ** 2;
}
export function normalDepth(spec, dischargeM3s, n, slope, maxDepthM = 50) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertPositive(maxDepthM, 'maxDepthM');
  const upper = spec.type === 'circular' ? spec.diameterM * 0.999 : maxDepthM;
  const qAtUpper = manningDischarge(sectionFromSpec(spec, upper), n, slope);
  if (qAtUpper < dischargeM3s) throw new RangeError(`discharge exceeds capacity at max depth (${qAtUpper})`);
  return bisect(
    (y) => manningDischarge(sectionFromSpec(spec, y), n, slope) - dischargeM3s,
    1e-7, upper, 1e-10,
  );
}
export function criticalDepth(spec, dischargeM3s, maxDepthM = 50) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  const upper = spec.type === 'circular' ? spec.diameterM * 0.999 : maxDepthM;
  const f = (y) => {
    const s = sectionFromSpec(spec, y);
    if (s.topWidth <= 0 || s.area <= 0) return -1;
    return dischargeM3s ** 2 * s.topWidth / (G * s.area ** 3) - 1;
  };
  if (f(1e-5) * f(upper) > 0) throw new RangeError('critical depth not bracketed');
  return bisect(f, 1e-5, upper, 1e-10);
}
export function criticalDepthRect(widthM, dischargeM3s) {
  assertPositive(widthM, 'widthM');
  assertPositive(dischargeM3s, 'dischargeM3s');
  const q = dischargeM3s / widthM;
  return (q ** 2 / G) ** (1 / 3);
}
export function specificEnergy(depthM, dischargeM3s, section) {
  assertNonNegative(depthM, 'depthM');
  assertNonNegative(dischargeM3s, 'dischargeM3s');
  if (section.area <= 0) return depthM;
  const velocity = dischargeM3s / section.area;
  return depthM + velocity ** 2 / (2 * G);
}
export function froudeNumber(dischargeM3s, section) {
  assertNonNegative(dischargeM3s, 'dischargeM3s');
  if (section.area <= 0 || section.hydraulicDepth <= 0) return 0;
  const velocity = dischargeM3s / section.area;
  return velocity / Math.sqrt(G * section.hydraulicDepth);
}
export function flowRegime(dischargeM3s, section) {
  const fr = froudeNumber(dischargeM3s, section);
  return { froude: fr, regime: fr < 0.95 ? 'subcritical' : fr > 1.05 ? 'supercritical' : 'critical' };
}
export function alternateDepthsRect(widthM, dischargeM3s, knownDepthM) {
  const yc = criticalDepthRect(widthM, dischargeM3s);
  const section = rectSection(widthM, knownDepthM);
  const energy = specificEnergy(knownDepthM, dischargeM3s, section);
  const f = (y) => specificEnergy(y, dischargeM3s, rectSection(widthM, y)) - energy;
  let alternate;
  if (knownDepthM > yc) alternate = bisect(f, 1e-6, yc * 0.9999, 1e-10);
  else alternate = bisect(f, yc * 1.0001, energy * 2 + 1, 1e-10);
  return { knownDepthM, alternateDepthM: alternate, criticalDepthM: yc, specificEnergyM: energy };
}
export function hydraulicJumpRect(widthM, dischargeM3s, upstreamDepthM) {
  assertPositive(widthM, 'widthM');
  assertPositive(upstreamDepthM, 'upstreamDepthM');
  const q = dischargeM3s / widthM;
  const v1 = q / upstreamDepthM;
  const fr1 = v1 / Math.sqrt(G * upstreamDepthM);
  if (fr1 <= 1) throw new RangeError('hydraulic jump requires supercritical upstream flow');
  const y2 = upstreamDepthM / 2 * (Math.sqrt(1 + 8 * fr1 ** 2) - 1);
  const energyLoss = (y2 - upstreamDepthM) ** 3 / (4 * upstreamDepthM * y2);
  const length = 6 * (y2 - upstreamDepthM);
  return {
    upstreamDepthM, sequentDepthM: y2, froude1: fr1,
    energyLossM: energyLoss, jumpLengthM: length,
    efficiency: 1 - energyLoss / specificEnergy(upstreamDepthM, dischargeM3s, rectSection(widthM, upstreamDepthM)),
  };
}
export function momentumFunctionRect(widthM, dischargeM3s, depthM) {
  assertPositive(depthM, 'depthM');
  const q = dischargeM3s / widthM;
  return q ** 2 / (G * depthM) + depthM ** 2 / 2;
}
export function bestHydraulicTrapSection(areaM2, sideSlope) {
  assertPositive(areaM2, 'areaM2');
  assertNonNegative(sideSlope, 'sideSlope');
  const depth = Math.sqrt(areaM2 / (2 * Math.sqrt(1 + sideSlope ** 2) - sideSlope));
  const bottomWidth = 2 * depth * (Math.sqrt(1 + sideSlope ** 2) - sideSlope);
  return { depthM: depth, bottomWidthM: bottomWidth, section: trapSection(bottomWidth, depth, sideSlope) };
}
export function designChannelForFlow(dischargeM3s, n, slope, sideSlope, widthDepthRatio = 2) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertPositive(widthDepthRatio, 'widthDepthRatio');
  const depth = bisect((y) => {
    const section = trapSection(widthDepthRatio * y, y, sideSlope);
    return manningDischarge(section, n, slope) - dischargeM3s;
  }, 1e-6, 100, 1e-10);
  const bottomWidth = widthDepthRatio * depth;
  const section = trapSection(bottomWidth, depth, sideSlope);
  return {
    depthM: depth, bottomWidthM: bottomWidth, section,
    velocityMs: dischargeM3s / section.area,
    froude: froudeNumber(dischargeM3s, section),
  };
}
export function ratingCurveChannel(spec, n, slope, depths) {
  assertArray(depths, 'depths', 2);
  return depths.map((depthM) => {
    const section = sectionFromSpec(spec, depthM);
    return {
      depthM,
      areaM2: section.area,
      dischargeM3s: manningDischarge(section, n, slope),
      velocityMs: manningVelocity(section, n, slope),
      froude: froudeNumber(manningDischarge(section, n, slope), section),
    };
  });
}
export function compoundSection(mainSpec, mainDepthM, floodplainWidthM, floodplainDepthM) {
  const main = sectionFromSpec(mainSpec, mainDepthM);
  assertNonNegative(floodplainWidthM, 'floodplainWidthM');
  assertNonNegative(floodplainDepthM, 'floodplainDepthM');
  const fpArea = floodplainWidthM * floodplainDepthM;
  const fpWetted = floodplainWidthM + floodplainDepthM;
  return {
    main, floodplainArea: fpArea,
    totalArea: main.area + fpArea,
    floodplainHydraulicRadius: fpWetted > 0 ? fpArea / fpWetted : 0,
    topWidth: main.topWidth + floodplainWidthM,
  };
}
export function compoundDischarge(mainSpec, mainDepthM, mainN, fpWidthM, fpDepthM, fpN, slope) {
  const compound = compoundSection(mainSpec, mainDepthM, fpWidthM, fpDepthM);
  assertPositive(slope, 'slope');
  const mainQ = manningDischarge(compound.main, mainN, slope);
  const fpSection = {
    area: compound.floodplainArea,
    hydraulicRadius: compound.floodplainHydraulicRadius,
  };
  const fpQ = fpSection.area > 0 ? manningDischarge(fpSection, fpN, slope) : 0;
  return { totalM3s: mainQ + fpQ, mainChannelM3s: mainQ, floodplainM3s: fpQ, compound };
}
export function directStepGVF(spec, dischargeM3s, n, slope, startDepthM, depthStepM, steps) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertNum(depthStepM, 'depthStepM');
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError('steps >= 1');
  const profile = [{ depthM: startDepthM, distanceM: 0 }];
  let distance = 0;
  let prevDepth = startDepthM;
  for (let i = 1; i <= steps; i++) {
    const depth = startDepthM + i * depthStepM;
    if (depth <= 0) throw new RangeError('depth became non-positive in GVF');
    const sPrev = sectionFromSpec(spec, prevDepth);
    const sCurr = sectionFromSpec(spec, depth);
    const ePrev = specificEnergy(prevDepth, dischargeM3s, sPrev);
    const eCurr = specificEnergy(depth, dischargeM3s, sCurr);
    const sfAvg = 0.5 * (frictionSlope(dischargeM3s, sPrev, n) + frictionSlope(dischargeM3s, sCurr, n));
    const denom = slope - sfAvg;
    if (Math.abs(denom) < 1e-12) throw new RangeError('GVF denominator near zero (uniform flow)');
    distance += (eCurr - ePrev) / denom;
    profile.push({ depthM: depth, distanceM: distance, frictionSlope: sfAvg, specificEnergyM: eCurr });
    prevDepth = depth;
  }
  return profile;
}
export function standardStepReach(opts) {
  const {
    upstreamSpec, downstreamSpec, dischargeM3s, n, lengthM,
    downstreamWaterElevation, upstreamBedElevation, downstreamBedElevation,
    contractionCoeff = 0.1, expansionCoeff = 0.3,
  } = opts;
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertPositive(lengthM, 'lengthM');
  const downDepth = downstreamWaterElevation - downstreamBedElevation;
  if (downDepth <= 0) throw new RangeError('downstream depth must be > 0');
  const downSection = sectionFromSpec(downstreamSpec, downDepth);
  const downVelocity = dischargeM3s / downSection.area;
  const downHead = downstreamWaterElevation + downVelocity ** 2 / (2 * G);
  const sfDown = frictionSlope(dischargeM3s, downSection, n);
  const solve = (upDepth) => {
    const upSection = sectionFromSpec(upstreamSpec, upDepth);
    const upVelocity = dischargeM3s / upSection.area;
    const upHead = upstreamBedElevation + upDepth + upVelocity ** 2 / (2 * G);
    const sfAvg = 0.5 * (sfDown + frictionSlope(dischargeM3s, upSection, n));
    const velocityHeadDiff = Math.abs(upVelocity ** 2 - downVelocity ** 2) / (2 * G);
    const minorCoeff = upVelocity > downVelocity ? contractionCoeff : expansionCoeff;
    const losses = sfAvg * lengthM + minorCoeff * velocityHeadDiff;
    return upHead - downHead - losses;
  };
  const depth = bisect(solve, 0.01, 100, 1e-9);
  const section = sectionFromSpec(upstreamSpec, depth);
  return {
    upstreamDepthM: depth,
    upstreamWaterElevation: upstreamBedElevation + depth,
    upstreamVelocityMs: dischargeM3s / section.area,
    frictionSlopeDownstream: sfDown,
  };
}
export function culvertOutletControl(opts) {
  const { diameterM, lengthM, n, dischargeM3s, entranceK = 0.5, tailwaterDepthM, slope } = opts;
  assertPositive(diameterM, 'diameterM');
  assertPositive(lengthM, 'lengthM');
  assertPositive(dischargeM3s, 'dischargeM3s');
  const full = circularSection(diameterM, diameterM * 0.999);
  const velocity = dischargeM3s / full.area;
  const velocityHead = velocity ** 2 / (2 * G);
  const friction = frictionSlope(dischargeM3s, full, n) * lengthM;
  const entrance = entranceK * velocityHead;
  const exit = velocityHead;
  const headLoss = entrance + friction + exit;
  const headwater = Math.max(tailwaterDepthM, diameterM * 0.5) + headLoss - slope * lengthM;
  return { velocityMs: velocity, headLossM: headLoss, headwaterDepthM: headwater, frictionLossM: friction };
}
export function culvertInletControl(diameterM, dischargeM3s, coeff = 0.9) {
  assertPositive(diameterM, 'diameterM');
  assertPositive(dischargeM3s, 'dischargeM3s');
  const area = Math.PI * diameterM ** 2 / 4;
  const head = (dischargeM3s / (coeff * area)) ** 2 / (2 * G);
  return { headwaterDepthM: head + diameterM * 0.5, orificeHeadM: head };
}
export function culvertDesign(opts) {
  const outlet = culvertOutletControl(opts);
  const inlet = culvertInletControl(opts.diameterM, opts.dischargeM3s);
  const controlling = outlet.headwaterDepthM >= inlet.headwaterDepthM ? 'outlet' : 'inlet';
  return {
    ...outlet,
    inletHeadwaterDepthM: inlet.headwaterDepthM,
    controlling,
    headwaterDepthM: Math.max(outlet.headwaterDepthM, inlet.headwaterDepthM),
  };
}
export function shearStressPa(section, slope, density = 998.2) {
  assertPositive(slope, 'slope');
  return density * G * section.hydraulicRadius * slope;
}
export function permissibleVelocityCheck(velocityMs, material) {
  assertNonNegative(velocityMs, 'velocityMs');
  const limits = { sand: 0.5, silt: 0.7, clay: 1.2, gravel: 1.8, grass: 2.0, riprap: 3.5, concrete: 6.0 };
  const limit = limits[material];
  if (limit === undefined) throw new RangeError(`unknown material ${material}`);
  return { velocityMs, limitMs: limit, ok: velocityMs <= limit, marginMs: limit - velocityMs };
}
export function tractiveForceCheck(section, slope, criticalShearPa) {
  assertPositive(criticalShearPa, 'criticalShearPa');
  const tau = shearStressPa(section, slope);
  return { shearPa: tau, criticalPa: criticalShearPa, ok: tau <= criticalShearPa, factorOfSafety: criticalShearPa / tau };
}
export function channelCapacityWithFreeboard(spec, bankfullDepthM, freeboardM, n, slope) {
  assertPositive(bankfullDepthM, 'bankfullDepthM');
  assertNonNegative(freeboardM, 'freeboardM');
  const designDepth = bankfullDepthM - freeboardM;
  if (designDepth <= 0) throw new RangeError('freeboard exceeds bankfull depth');
  const section = sectionFromSpec(spec, designDepth);
  return {
    designDepthM: designDepth,
    capacityM3s: manningDischarge(section, n, slope),
    bankfullCapacityM3s: manningDischarge(sectionFromSpec(spec, bankfullDepthM), n, slope),
    section,
  };
}
export function depthForVelocity(spec, targetVelocityMs, n, slope) {
  assertPositive(targetVelocityMs, 'targetVelocityMs');
  const upper = spec.type === 'circular' ? spec.diameterM * 0.999 : 50;
  return bisect((y) => manningVelocity(sectionFromSpec(spec, y), n, slope) - targetVelocityMs, 1e-7, upper, 1e-10);
}
export function sequentDepthGeneral(spec, dischargeM3s, upstreamDepthM) {
  const up = sectionFromSpec(spec, upstreamDepthM);
  const momentum = (y) => {
    const s = sectionFromSpec(spec, y);
    const centroidDepthApprox = y / 2;
    return dischargeM3s ** 2 / (G * s.area) + centroidDepthApprox * s.area;
  };
  const target = momentum(upstreamDepthM);
  const yc = criticalDepth(spec, dischargeM3s);
  if (upstreamDepthM >= yc) throw new RangeError('upstream must be supercritical for jump');
  return bisect((y) => momentum(y) - target, yc * 1.001, 100, 1e-9);
}
export function energyGradeLine(profile, dischargeM3s) {
  if (!Array.isArray(profile) || profile.length === 0) throw new TypeError('profile required');
  return profile.map((point) => {
    const velocity = dischargeM3s / point.areaM2;
    return {
      stationM: point.stationM,
      waterElevation: point.waterElevation,
      energyElevation: point.waterElevation + velocity ** 2 / (2 * G),
      velocityMs: velocity,
    };
  });
}
