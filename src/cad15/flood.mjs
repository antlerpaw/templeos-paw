import {
  G, assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  assertIncreasing, bisect, interp1, clamp, trapz,
} from './core.mjs';
export function crossSectionGeometry(stations, elevations, waterElevation) {
  assertIncreasing(stations, 'stations');
  assertArray(elevations, 'elevations', stations.length);
  assertNum(waterElevation, 'waterElevation');
  let area = 0;
  let wetted = 0;
  let topWidth = 0;
  let maxDepth = 0;
  for (let i = 1; i < stations.length; i++) {
    const dx = stations[i] - stations[i - 1];
    const d0 = Math.max(0, waterElevation - elevations[i - 1]);
    const d1 = Math.max(0, waterElevation - elevations[i]);
    maxDepth = Math.max(maxDepth, d0, d1);
    if (d0 === 0 && d1 === 0) continue;
    if (d0 > 0 && d1 > 0) {
      area += 0.5 * (d0 + d1) * dx;
      topWidth += dx;
      wetted += Math.hypot(dx, elevations[i] - elevations[i - 1]);
    } else {
      const signed0 = waterElevation - elevations[i - 1];
      const signed1 = waterElevation - elevations[i];
      const wetFraction = Math.max(signed0, signed1) / (Math.abs(signed0 - signed1) || 1);
      const wetDx = dx * Math.min(1, wetFraction);
      area += 0.5 * Math.max(d0, d1) * wetDx;
      topWidth += wetDx;
      wetted += Math.hypot(wetDx, Math.max(d0, d1));
    }
  }
  return {
    areaM2: area,
    wettedPerimeterM: wetted,
    hydraulicRadiusM: wetted > 0 ? area / wetted : 0,
    topWidthM: topWidth,
    maxDepthM: maxDepth,
    hydraulicDepthM: topWidth > 0 ? area / topWidth : 0,
    waterElevation,
  };
}
export function subdividedConveyance(section, waterElevation, zones) {
  if (!Array.isArray(zones) || zones.length === 0) throw new TypeError('zones required');
  let totalConveyance = 0;
  const details = zones.map((zone) => {
    const geometry = crossSectionGeometry(zone.stations, zone.elevations, waterElevation);
    assertPositive(zone.n, 'zone.n');
    const conveyance = geometry.areaM2 > 0
      ? geometry.areaM2 * geometry.hydraulicRadiusM ** (2 / 3) / zone.n
      : 0;
    totalConveyance += conveyance;
    return { name: zone.name, ...geometry, conveyance, n: zone.n };
  });
  const totalArea = details.reduce((s, d) => s + d.areaM2, 0);
  return { totalConveyance, totalAreaM2: totalArea, zones: details, sectionName: section?.name ?? null };
}
export function conveyanceDischarge(conveyance, frictionSlope) {
  assertNonNegative(conveyance, 'conveyance');
  assertNonNegative(frictionSlope, 'frictionSlope');
  return conveyance * Math.sqrt(frictionSlope);
}
export function normalDepthFromSection(stations, elevations, dischargeM3s, n, slope) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertPositive(n, 'n');
  assertPositive(slope, 'slope');
  const minElev = Math.min(...elevations);
  const maxElev = Math.max(...elevations);
  const dischargeAt = (waterElev) => {
    const g = crossSectionGeometry(stations, elevations, waterElev);
    if (g.areaM2 <= 0) return 0;
    return g.areaM2 * g.hydraulicRadiusM ** (2 / 3) * Math.sqrt(slope) / n;
  };
  if (dischargeAt(maxElev) < dischargeM3s) throw new RangeError('discharge exceeds section capacity');
  const waterElevation = bisect((e) => dischargeAt(e) - dischargeM3s, minElev + 1e-6, maxElev, 1e-10);
  return { waterElevation, depthM: waterElevation - minElev, geometry: crossSectionGeometry(stations, elevations, waterElevation) };
}
export function criticalDepthFromSection(stations, elevations, dischargeM3s) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  const minElev = Math.min(...elevations);
  const maxElev = Math.max(...elevations);
  const f = (waterElev) => {
    const g = crossSectionGeometry(stations, elevations, waterElev);
    if (g.areaM2 <= 0 || g.topWidthM <= 0) return -1;
    return dischargeM3s ** 2 * g.topWidthM / (G * g.areaM2 ** 3) - 1;
  };
  if (f(minElev + 0.01) * f(maxElev) > 0) throw new RangeError('critical depth not bracketed in section');
  const waterElevation = bisect(f, minElev + 0.01, maxElev, 1e-10);
  return { waterElevation, depthM: waterElevation - minElev, geometry: crossSectionGeometry(stations, elevations, waterElevation) };
}
export function standardStepProfile(sections, dischargeM3s, downstreamWaterElevation, options = {}) {
  if (!Array.isArray(sections) || sections.length < 2) throw new TypeError('at least two sections, downstream first');
  assertPositive(dischargeM3s, 'dischargeM3s');
  const contraction = options.contractionCoeff ?? 0.1;
  const expansion = options.expansionCoeff ?? 0.3;
  const profile = [];
  let down = sections[0];
  let downWater = downstreamWaterElevation;
  const geometryOf = (section, water) => {
    if (section.zones) {
      const sub = subdividedConveyance(section, water, section.zones);
      return { areaM2: sub.totalAreaM2, conveyance: sub.totalConveyance, topWidthM: sub.zones.reduce((s, z) => s + z.topWidthM, 0) };
    }
    const g = crossSectionGeometry(section.stations, section.elevations, water);
    const conveyance = g.areaM2 > 0 ? g.areaM2 * g.hydraulicRadiusM ** (2 / 3) / section.n : 0;
    return { ...g, conveyance };
  };
  let downGeom = geometryOf(down, downWater);
  if (downGeom.areaM2 <= 0) throw new RangeError('downstream section dry at given water level');
  profile.push(makeProfilePoint(down, downWater, downGeom, dischargeM3s, 0));
  for (let i = 1; i < sections.length; i++) {
    const up = sections[i];
    const reachLength = Math.abs(up.chainageM - down.chainageM);
    assertPositive(reachLength, 'reachLength');
    const downVelocity = dischargeM3s / downGeom.areaM2;
    const downHead = downWater + downVelocity ** 2 / (2 * G);
    const sfDown = (dischargeM3s / downGeom.conveyance) ** 2;
    const bedMin = up.zones
      ? Math.min(...up.zones.flatMap((z) => z.elevations))
      : Math.min(...up.elevations);
    const bedMax = up.zones
      ? Math.max(...up.zones.flatMap((z) => z.elevations))
      : Math.max(...up.elevations);
    const residual = (water) => {
      const geom = geometryOf(up, water);
      if (geom.areaM2 <= 0 || geom.conveyance <= 0) return -1e6;
      const velocity = dischargeM3s / geom.areaM2;
      const head = water + velocity ** 2 / (2 * G);
      const sfAvg = 0.5 * (sfDown + (dischargeM3s / geom.conveyance) ** 2);
      const minorCoeff = velocity > downVelocity ? contraction : expansion;
      const minor = minorCoeff * Math.abs(velocity ** 2 - downVelocity ** 2) / (2 * G);
      return head - downHead - sfAvg * reachLength - minor;
    };
    let lo = bedMin + 0.01;
    let hi = Math.max(bedMax, downWater + reachLength * 0.1 + 5);
    while (residual(hi) < 0 && hi < bedMax + 200) hi += 10;
    if (residual(lo) > 0) throw new RangeError(`no subcritical solution at section ${up.name ?? i}`);
    const water = bisect(residual, lo, hi, 1e-9);
    const geom = geometryOf(up, water);
    const sfAvg = 0.5 * (sfDown + (dischargeM3s / geom.conveyance) ** 2);
    profile.push(makeProfilePoint(up, water, geom, dischargeM3s, sfAvg));
    down = up;
    downWater = water;
    downGeom = geom;
  }
  return profile;
}
function makeProfilePoint(section, waterElevation, geometry, dischargeM3s, frictionSlope) {
  const velocity = geometry.areaM2 > 0 ? dischargeM3s / geometry.areaM2 : 0;
  const hydraulicDepth = geometry.topWidthM > 0 ? geometry.areaM2 / geometry.topWidthM : 0;
  return {
    name: section.name ?? null,
    chainageM: section.chainageM,
    waterElevation,
    areaM2: geometry.areaM2,
    topWidthM: geometry.topWidthM,
    velocityMs: velocity,
    velocityHeadM: velocity ** 2 / (2 * G),
    energyElevation: waterElevation + velocity ** 2 / (2 * G),
    froude: hydraulicDepth > 0 ? velocity / Math.sqrt(G * hydraulicDepth) : 0,
    frictionSlope,
    conveyance: geometry.conveyance,
  };
}
export function floodExtentStations(stations, elevations, waterElevation) {
  assertIncreasing(stations, 'stations');
  const wet = [];
  for (let i = 0; i < stations.length; i++) {
    if (elevations[i] < waterElevation) wet.push(stations[i]);
  }
  if (wet.length === 0) return { flooded: false, leftStation: null, rightStation: null, widthM: 0 };
  let left = wet[0];
  let right = wet[wet.length - 1];
  for (let i = 1; i < stations.length; i++) {
    if (elevations[i - 1] >= waterElevation && elevations[i] < waterElevation) {
      const t = (waterElevation - elevations[i - 1]) / (elevations[i] - elevations[i - 1]);
      left = stations[i - 1] + t * (stations[i] - stations[i - 1]);
      break;
    }
  }
  for (let i = stations.length - 2; i >= 0; i--) {
    if (elevations[i + 1] >= waterElevation && elevations[i] < waterElevation) {
      const t = (waterElevation - elevations[i]) / (elevations[i + 1] - elevations[i]);
      right = stations[i] + t * (stations[i + 1] - stations[i]);
      break;
    }
  }
  return { flooded: true, leftStation: left, rightStation: right, widthM: right - left };
}
export function leveeFreeboardCheck(profile, leveeCrestByChainage, requiredFreeboardM = 0.5) {
  if (!Array.isArray(profile) || profile.length === 0) throw new TypeError('profile required');
  return profile.map((point) => {
    const crest = interp1(
      leveeCrestByChainage.map((p) => p.chainageM),
      leveeCrestByChainage.map((p) => p.crestElevation),
      point.chainageM,
    );
    const freeboard = crest - point.waterElevation;
    return {
      chainageM: point.chainageM, waterElevation: point.waterElevation,
      crestElevation: crest, freeboardM: freeboard,
      ok: freeboard >= requiredFreeboardM, overtopped: freeboard < 0,
    };
  });
}
export function bridgeAffluxM(dischargeM3s, bridgeAreaM2, approachAreaM2, coeff = 1.0) {
  assertPositive(dischargeM3s, 'dischargeM3s');
  assertPositive(bridgeAreaM2, 'bridgeAreaM2');
  assertPositive(approachAreaM2, 'approachAreaM2');
  const vBridge = dischargeM3s / bridgeAreaM2;
  const vApproach = dischargeM3s / approachAreaM2;
  return coeff * Math.max(0, vBridge ** 2 - vApproach ** 2) / (2 * G);
}
export function floodDamageAtDepth(depthM, maxDamage, curveType = 'residential') {
  assertNonNegative(depthM, 'depthM');
  assertNonNegative(maxDamage, 'maxDamage');
  const curves = {
    residential: [[0, 0], [0.5, 0.25], [1, 0.45], [2, 0.65], [3, 0.8], [5, 1]],
    commercial: [[0, 0], [0.5, 0.35], [1, 0.55], [2, 0.75], [3, 0.88], [5, 1]],
    agricultural: [[0, 0], [0.3, 0.4], [0.7, 0.75], [1.5, 1], [5, 1]],
    infrastructure: [[0, 0], [0.5, 0.1], [1, 0.3], [2, 0.6], [4, 1]],
  };
  const curve = curves[curveType];
  if (!curve) throw new RangeError(`unknown damage curve ${curveType}`);
  const fraction = interp1(curve.map((p) => p[0]), curve.map((p) => p[1]), depthM);
  return { fraction, damage: fraction * maxDamage };
}
export function expectedAnnualDamage(events) {
  if (!Array.isArray(events) || events.length < 2) throw new TypeError('at least two events');
  const sorted = [...events].sort((a, b) => a.exceedanceProbability - b.exceedanceProbability);
  for (const e of sorted) {
    assertRange(e.exceedanceProbability, 0, 1, 'exceedanceProbability');
    assertNonNegative(e.damage, 'damage');
  }
  const probs = sorted.map((e) => e.exceedanceProbability);
  const damages = sorted.map((e) => e.damage);
  return trapz(probs, damages);
}
export function returnPeriodFromProbability(exceedanceProbability) {
  assertRange(exceedanceProbability, 0.000001, 1, 'exceedanceProbability');
  return 1 / exceedanceProbability;
}
export function probabilityAtLeastOnce(returnPeriodYears, years) {
  assertPositive(returnPeriodYears, 'returnPeriodYears');
  assertPositive(years, 'years');
  return 1 - (1 - 1 / returnPeriodYears) ** years;
}
export function floodFrequencyTable(meanFlow, stdFlow, returnPeriods) {
  assertArray(returnPeriods, 'returnPeriods');
  return returnPeriods.map((t) => {
    assertPositive(t, 'returnPeriod');
    const y = -Math.log(-Math.log(1 - 1 / t));
    const beta = stdFlow * Math.sqrt(6) / Math.PI;
    const mu = meanFlow - 0.5772156649 * beta;
    return { returnPeriodYears: t, exceedanceProbability: 1 / t, flowM3s: mu + beta * y };
  });
}
export function manningFloodplainVelocity(depthM, n, slope) {
  assertNonNegative(depthM, 'depthM');
  assertPositive(n, 'n');
  assertPositive(slope, 'slope');
  if (depthM === 0) return 0;
  return depthM ** (2 / 3) * Math.sqrt(slope) / n;
}
export function floodWaveCelerity(velocityMs) {
  assertNonNegative(velocityMs, 'velocityMs');
  return 5 / 3 * velocityMs;
}
export function inundationVolumeM3(profile, reachLengthsM) {
  if (!Array.isArray(profile) || profile.length < 2) throw new TypeError('profile with 2+ points');
  assertArray(reachLengthsM, 'reachLengthsM', profile.length - 1);
  let volume = 0;
  for (let i = 1; i < profile.length; i++) {
    volume += 0.5 * (profile[i].areaM2 + profile[i - 1].areaM2) * reachLengthsM[i - 1];
  }
  return volume;
}
export function ratingCurveFromProfile(dischargeList, profileForDischarge) {
  assertArray(dischargeList, 'dischargeList');
  if (typeof profileForDischarge !== 'function') throw new TypeError('profileForDischarge function required');
  return dischargeList.map((q) => {
    const profile = profileForDischarge(q);
    return { dischargeM3s: q, maxWaterElevation: Math.max(...profile.map((p) => p.waterElevation)) };
  });
}
export function designFloodWithClimateFactor(baseFlowM3s, factorPercent) {
  assertPositive(baseFlowM3s, 'baseFlowM3s');
  assertRange(factorPercent, -50, 200, 'factorPercent');
  return baseFlowM3s * (1 + factorPercent / 100);
}
export function floodRiskScore(probability, consequence, vulnerability = 1) {
  assertRange(probability, 0, 1, 'probability');
  assertNonNegative(consequence, 'consequence');
  assertRange(vulnerability, 0, 1, 'vulnerability');
  return probability * consequence * vulnerability;
}
export function interpolateWaterSurface(profile, chainageM) {
  if (!Array.isArray(profile) || profile.length < 2) throw new TypeError('profile required');
  const sorted = [...profile].sort((a, b) => a.chainageM - b.chainageM);
  return interp1(sorted.map((p) => p.chainageM), sorted.map((p) => p.waterElevation), chainageM);
}
export function floodDepthAtGround(profile, chainageM, groundElevation) {
  const water = interpolateWaterSurface(profile, chainageM);
  return { waterElevation: water, depthM: Math.max(0, water - groundElevation), flooded: water > groundElevation };
}
export function hazardRating(depthM, velocityMs, debrisFactor = 0) {
  assertNonNegative(depthM, 'depthM');
  assertNonNegative(velocityMs, 'velocityMs');
  assertRange(debrisFactor, 0, 1, 'debrisFactor');
  const hr = depthM * (velocityMs + 0.5) + debrisFactor;
  const category = hr < 0.75 ? 'low' : hr < 1.25 ? 'moderate' : hr < 2 ? 'significant' : 'extreme';
  return { hazardRating: hr, category };
}
export function culvertBlockageCapacity(baseCapacityM3s, blockageFraction) {
  assertPositive(baseCapacityM3s, 'baseCapacityM3s');
  assertRange(blockageFraction, 0, 0.95, 'blockageFraction');
  return baseCapacityM3s * (1 - blockageFraction) ** 1.5;
}
export function storageCompensationVolume(fillAreaM2, fillDepthM, compensationRatio = 1) {
  assertNonNegative(fillAreaM2, 'fillAreaM2');
  assertNonNegative(fillDepthM, 'fillDepthM');
  assertPositive(compensationRatio, 'compensationRatio');
  return fillAreaM2 * fillDepthM * compensationRatio;
}
export function backwaterLengthM(depthIncreaseM, slope) {
  assertNonNegative(depthIncreaseM, 'depthIncreaseM');
  assertPositive(slope, 'slope');
  return depthIncreaseM / slope;
}
export function tidalBoundaryLevel(meanLevelM, amplitudeM, timeHours, periodHours = 12.42) {
  assertNum(meanLevelM, 'meanLevelM');
  assertNonNegative(amplitudeM, 'amplitudeM');
  assertPositive(periodHours, 'periodHours');
  return meanLevelM + amplitudeM * Math.cos(2 * Math.PI * timeHours / periodHours);
}
