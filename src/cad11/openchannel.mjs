import {
  G, HydraulicsError, bisect, brent, clamp, requireFinite, requireNonNegative,
  requirePositive, velocityHead,
} from "./core.mjs";

export const MANNING_N = Object.freeze({
  glass: 0.010,
  smoothConcrete: 0.012,
  finishedConcrete: 0.014,
  unfinishedConcrete: 0.017,
  asphalt: 0.016,
  brick: 0.015,
  earthStraightClean: 0.022,
  earthWinding: 0.025,
  earthWeedy: 0.030,
  gravelBed: 0.028,
  cobbleBed: 0.035,
  naturalStreamClean: 0.030,
  naturalStreamWeedy: 0.050,
  floodplainPasture: 0.035,
  floodplainBrush: 0.070,
  corrugatedMetal: 0.024,
  pvcPipe: 0.009,
  clayPipe: 0.013,
  castIronPipe: 0.013,
  riprap: 0.040,
});
export function manningNFor(surface) {
  const value = MANNING_N[surface];
  if (value === undefined) throw new HydraulicsError(`unknown surface: ${surface}`, "VALIDATION");
  return value;
}
export function rectangularSection(width, depth) {
  requirePositive(width, "width");
  requireNonNegative(depth, "depth");
  const area = width * depth;
  const wettedPerimeter = width + 2 * depth;
  return sectionProps({ area, wettedPerimeter, topWidth: width, depth, width });
}
export function trapezoidalSection(bottomWidth, depth, sideSlope) {
  requireNonNegative(bottomWidth, "bottomWidth");
  requireNonNegative(depth, "depth");
  requireNonNegative(sideSlope, "sideSlope");
  const area = (bottomWidth + sideSlope * depth) * depth;
  const wettedPerimeter = bottomWidth + 2 * depth * Math.sqrt(1 + sideSlope ** 2);
  const topWidth = bottomWidth + 2 * sideSlope * depth;
  return sectionProps({ area, wettedPerimeter, topWidth, depth, bottomWidth, sideSlope });
}
export function triangularSection(depth, sideSlope) {
  return trapezoidalSection(0, depth, sideSlope);
}
export function circularSection(diameter, depth) {
  requirePositive(diameter, "diameter");
  requireNonNegative(depth, "depth");
  const y = clamp(depth, 0, diameter);
  if (y === 0) return sectionProps({ area: 0, wettedPerimeter: 0, topWidth: 0, depth: 0, diameter });
  if (y === diameter) {
    return sectionProps({
      area: (Math.PI * diameter ** 2) / 4,
      wettedPerimeter: Math.PI * diameter,
      topWidth: 0,
      depth,
      diameter,
    });
  }
  const theta = 2 * Math.acos(1 - (2 * y) / diameter);
  const area = (diameter ** 2 / 8) * (theta - Math.sin(theta));
  const wettedPerimeter = (diameter * theta) / 2;
  const topWidth = 2 * Math.sqrt(y * (diameter - y));
  return sectionProps({ area, wettedPerimeter, topWidth, depth, diameter, theta });
}
export function parabolicSection(topWidthAtDepth, depth, referenceDepth = null) {
  requirePositive(topWidthAtDepth, "topWidthAtDepth");
  requireNonNegative(depth, "depth");
  const ref = referenceDepth ?? depth;
  requirePositive(ref, "referenceDepth");
  const topWidth = topWidthAtDepth * Math.sqrt(depth / ref);
  const area = (2 / 3) * topWidth * depth;
  const wettedPerimeter = topWidth + (8 * depth ** 2) / (3 * topWidth || 1);
  return sectionProps({ area, wettedPerimeter, topWidth, depth });
}
function sectionProps(props) {
  const hydraulicRadius = props.wettedPerimeter > 0 ? props.area / props.wettedPerimeter : 0;
  const hydraulicDepth = props.topWidth > 0 ? props.area / props.topWidth : 0;
  return { ...props, hydraulicRadius, hydraulicDepth };
}
export function sectionForDepth(section, depth) {
  if (!section || typeof section !== "object") throw new HydraulicsError("section must be an object", "VALIDATION");
  switch (section.type) {
    case "rectangular": return rectangularSection(section.width, depth);
    case "trapezoidal": return trapezoidalSection(section.bottomWidth, depth, section.sideSlope);
    case "triangular": return triangularSection(depth, section.sideSlope);
    case "circular": return circularSection(section.diameter, depth);
    case "parabolic": return parabolicSection(section.topWidth, depth, section.referenceDepth ?? depth);
    default: throw new HydraulicsError(`unknown section type: ${section.type}`, "VALIDATION");
  }
}
export function manningFlow(section, depth, slope, manningN) {
  requirePositive(slope, "slope");
  requirePositive(manningN, "manningN");
  const props = sectionForDepth(section, depth);
  if (props.area === 0) return { ...props, flow: 0, velocity: 0, froude: 0 };
  const velocity = (1 / manningN) * props.hydraulicRadius ** (2 / 3) * Math.sqrt(slope);
  const flow = velocity * props.area;
  return { ...props, flow, velocity, froude: froudeNumber(velocity, props.hydraulicDepth), slope, manningN };
}
export function manningVelocity(hydraulicRadius, slope, manningN) {
  requirePositive(hydraulicRadius, "hydraulicRadius");
  requirePositive(slope, "slope");
  requirePositive(manningN, "manningN");
  return (1 / manningN) * hydraulicRadius ** (2 / 3) * Math.sqrt(slope);
}
export function frictionSlopeManning(section, depth, flow, manningN) {
  const props = sectionForDepth(section, depth);
  if (props.area === 0) throw new HydraulicsError("zero area section", "VALIDATION");
  const conveyance = (1 / manningN) * props.area * props.hydraulicRadius ** (2 / 3);
  return (flow / conveyance) ** 2;
}
export function conveyance(section, depth, manningN) {
  const props = sectionForDepth(section, depth);
  return (1 / manningN) * props.area * props.hydraulicRadius ** (2 / 3);
}
export function froudeNumber(velocity, hydraulicDepth) {
  requireFinite(velocity, "velocity");
  if (hydraulicDepth <= 0) return 0;
  return Math.abs(velocity) / Math.sqrt(G * hydraulicDepth);
}
export function flowRegimeOpenChannel(froude) {
  if (froude < 0.99) return "subcritical";
  if (froude > 1.01) return "supercritical";
  return "critical";
}
export function normalDepth(section, flow, slope, manningN, options = {}) {
  requirePositive(flow, "flow");
  requirePositive(slope, "slope");
  requirePositive(manningN, "manningN");
  const maxDepth = options.maxDepth ?? defaultMaxDepth(section);
  const fn = (y) => manningFlow(section, y, slope, manningN).flow - flow;
  if (fn(maxDepth) < 0) {
    throw new HydraulicsError(`normal depth exceeds maxDepth=${maxDepth} for flow=${flow}`, "NO_SOLUTION");
  }
  const solved = brent(fn, 1e-9, maxDepth, { tol: 1e-12 });
  const result = manningFlow(section, solved.root, slope, manningN);
  return { depth: solved.root, ...result, iterations: solved.iterations };
}
function defaultMaxDepth(section) {
  if (section.type === "circular") return section.diameter * 0.999;
  return 50;
}
export function criticalDepth(section, flow, options = {}) {
  requirePositive(flow, "flow");
  const maxDepth = options.maxDepth ?? defaultMaxDepth(section);
  const fn = (y) => {
    const props = sectionForDepth(section, y);
    if (props.topWidth <= 0 || props.area <= 0) return Number.NaN;
    return (flow ** 2 * props.topWidth) / (G * props.area ** 3) - 1;
  };
  let lo = 1e-7;
  let hi = maxDepth;
  if (section.type === "rectangular") {
    const yc = (flow ** 2 / (G * section.width ** 2)) ** (1 / 3);
    const props = sectionForDepth(section, yc);
    return { depth: yc, ...props, velocity: flow / props.area, froude: 1, specificEnergy: yc + velocityHead(flow / props.area) };
  }
  if (section.type === "triangular") {
    const yc = ((2 * flow ** 2) / (G * section.sideSlope ** 2)) ** 0.2;
    const props = sectionForDepth(section, yc);
    return { depth: yc, ...props, velocity: flow / props.area, froude: 1, specificEnergy: yc + velocityHead(flow / props.area) };
  }
  let flo = fn(lo);
  while (!Number.isFinite(flo) && lo < hi) {
    lo *= 10;
    flo = fn(lo);
  }
  const fhi = fn(hi);
  if (Math.sign(flo) === Math.sign(fhi)) {
    throw new HydraulicsError("critical depth not bracketed", "NO_SOLUTION");
  }
  const solved = brent(fn, lo, hi, { tol: 1e-12 });
  const props = sectionForDepth(section, solved.root);
  const velocity = flow / props.area;
  return {
    depth: solved.root,
    ...props,
    velocity,
    froude: froudeNumber(velocity, props.hydraulicDepth),
    specificEnergy: solved.root + velocityHead(velocity),
  };
}
export function criticalSlope(section, flow, manningN) {
  const crit = criticalDepth(section, flow);
  return frictionSlopeManning(section, crit.depth, flow, manningN);
}
export function specificEnergy(section, depth, flow) {
  const props = sectionForDepth(section, depth);
  if (props.area === 0) return Infinity;
  return depth + velocityHead(flow / props.area);
}
export function specificForce(section, depth, flow) {
  const props = sectionForDepth(section, depth);
  if (props.area === 0) return Infinity;
  const centroidDepth = centroidDepthBelowSurface(section, depth, props);
  return (flow ** 2) / (G * props.area) + centroidDepth * props.area;
}
export function centroidDepthBelowSurface(section, depth, props = null) {
  const p = props ?? sectionForDepth(section, depth);
  switch (section.type) {
    case "rectangular": return depth / 2;
    case "triangular": return depth / 3;
    case "trapezoidal": {
      const b = section.bottomWidth;
      const z = section.sideSlope;
      const numerator = depth ** 2 * (3 * b + 2 * z * depth);
      const denominator = 6 * (b + z * depth) * depth;
      return denominator === 0 ? 0 : numerator / denominator;
    }
    case "circular": {
      if (p.area === 0) return 0;
      const r = section.diameter / 2;
      const theta = p.theta ?? 2 * Math.acos(1 - depth / r);
      const centroidFromCentre = (2 * r * Math.sin(theta / 2) ** 3) / (3 * (theta - Math.sin(theta)) / 2) / 2;
      return depth - (r - centroidFromCentre);
    }
    default: return depth * 0.4;
  }
}
export function alternateDepths(section, flow, energy) {
  requirePositive(flow, "flow");
  requirePositive(energy, "energy");
  const crit = criticalDepth(section, flow);
  if (energy < crit.specificEnergy - 1e-9) {
    throw new HydraulicsError("energy below critical specific energy: no alternate depths", "NO_SOLUTION");
  }
  const fn = (y) => specificEnergy(section, y, flow) - energy;
  const superCritical = brent(fn, 1e-7, crit.depth, { tol: 1e-12 }).root;
  const maxDepth = defaultMaxDepth(section);
  const subCritical = brent(fn, crit.depth, Math.min(maxDepth, energy), { tol: 1e-12 }).root;
  return { supercriticalDepth: superCritical, subcriticalDepth: subCritical, criticalDepth: crit.depth };
}
export function hydraulicJumpRectangular({ width, flow, upstreamDepth }) {
  requirePositive(width, "width");
  requirePositive(flow, "flow");
  requirePositive(upstreamDepth, "upstreamDepth");
  const q = flow / width;
  const v1 = q / upstreamDepth;
  const fr1 = froudeNumber(v1, upstreamDepth);
  if (fr1 <= 1) throw new HydraulicsError("hydraulic jump requires supercritical upstream flow", "VALIDATION");
  const y2 = (upstreamDepth / 2) * (Math.sqrt(1 + 8 * fr1 ** 2) - 1);
  const v2 = q / y2;
  const e1 = upstreamDepth + velocityHead(v1);
  const e2 = y2 + velocityHead(v2);
  const jumpType = fr1 < 1.7 ? "undular" : fr1 < 2.5 ? "weak" : fr1 < 4.5 ? "oscillating" : fr1 < 9 ? "steady" : "strong";
  return {
    upstreamDepth,
    downstreamDepth: y2,
    upstreamVelocity: v1,
    downstreamVelocity: v2,
    upstreamFroude: fr1,
    downstreamFroude: froudeNumber(v2, y2),
    energyLoss: e1 - e2,
    energyLossFormula: (y2 - upstreamDepth) ** 3 / (4 * upstreamDepth * y2),
    jumpLength: 6 * (y2 - upstreamDepth),
    rollerLength: 4.5 * (y2 - upstreamDepth),
    efficiency: e2 / e1,
    jumpType,
  };
}
export function sequentDepthGeneral(section, flow, upstreamDepth) {
  const target = specificForce(section, upstreamDepth, flow);
  const crit = criticalDepth(section, flow);
  const fn = (y) => specificForce(section, y, flow) - target;
  const maxDepth = defaultMaxDepth(section);
  const solved = brent(fn, crit.depth, maxDepth, { tol: 1e-11 });
  return { upstreamDepth, downstreamDepth: solved.root, specificForce: target };
}
export function graduallyVariedProfile({ section, flow, slope, manningN, startDepth, length, steps = 100, direction = "downstream" }) {
  requirePositive(flow, "flow");
  requirePositive(length, "length");
  requirePositive(steps, "steps");
  const dxTotal = direction === "downstream" ? length : -length;
  const dx = dxTotal / steps;
  const points = [];
  let depth = startDepth;
  let x = 0;
  const dydx = (y) => {
    const props = sectionForDepth(section, y);
    const velocity = flow / props.area;
    const fr2 = velocity ** 2 / (G * props.hydraulicDepth);
    const sf = frictionSlopeManning(section, y, flow, manningN);
    return (slope - sf) / (1 - fr2);
  };
  for (let i = 0; i <= steps; i++) {
    const props = sectionForDepth(section, depth);
    const velocity = flow / props.area;
    points.push({
      chainage: x,
      depth,
      velocity,
      froude: froudeNumber(velocity, props.hydraulicDepth),
      specificEnergy: depth + velocityHead(velocity),
      frictionSlope: frictionSlopeManning(section, depth, flow, manningN),
    });
    if (i === steps) break;
    const k1 = dydx(depth);
    const k2 = dydx(Math.max(1e-6, depth + (dx / 2) * k1));
    const k3 = dydx(Math.max(1e-6, depth + (dx / 2) * k2));
    const k4 = dydx(Math.max(1e-6, depth + dx * k3));
    depth = Math.max(1e-6, depth + (dx / 6) * (k1 + 2 * k2 + 2 * k3 + k4));
    x += dx;
  }
  return points;
}
export function standardStepProfile({ section, flow, slope, manningN, startDepth, startChainage = 0, chainages, bedElevationAtStart = 0 }) {
  requirePositive(flow, "flow");
  if (!Array.isArray(chainages) || chainages.length < 2) {
    throw new HydraulicsError("chainages needs >=2 values", "VALIDATION");
  }
  const points = [];
  let prevDepth = startDepth;
  let prevChainage = startChainage;
  let prevBed = bedElevationAtStart;
  const energyAt = (bed, depth) => bed + depth + velocityHead(flow / sectionForDepth(section, depth).area);
  let prevEnergy = energyAt(prevBed, prevDepth);
  let prevSf = frictionSlopeManning(section, prevDepth, flow, manningN);
  points.push({ chainage: prevChainage, bedElevation: prevBed, depth: prevDepth, waterSurface: prevBed + prevDepth, totalHead: prevEnergy });
  for (const chainage of chainages.slice(1)) {
    const dx = chainage - prevChainage;
    const bed = prevBed - slope * dx;
    const fn = (y) => {
      const sf = frictionSlopeManning(section, y, flow, manningN);
      const frictionLoss = 0.5 * (sf + prevSf) * Math.abs(dx);
      const directionSign = dx >= 0 ? 1 : -1;
      return energyAt(bed, y) - (prevEnergy - directionSign * frictionLoss);
    };
    const maxDepth = defaultMaxDepth(section);
    let root = null;
    let bestDistance = Infinity;
    let prevY = 1e-4;
    let prevF = fn(prevY);
    for (let i = 1; i <= 400; i++) {
      const y = 1e-4 + ((maxDepth - 1e-4) * i) / 400;
      const fy = fn(y);
      if (Number.isFinite(fy) && Number.isFinite(prevF) && Math.sign(fy) !== Math.sign(prevF)) {
        const candidate = bisect(fn, prevY, y, { tol: 1e-12 }).root;
        const distance = Math.abs(candidate - prevDepth);
        if (distance < bestDistance) {
          bestDistance = distance;
          root = candidate;
        }
      }
      prevY = y;
      prevF = fy;
    }
    if (root === null) {
      throw new HydraulicsError(`standard step: no depth solution at chainage ${chainage}`, "NO_SOLUTION");
    }
    const energy = energyAt(bed, root);
    points.push({ chainage, bedElevation: bed, depth: root, waterSurface: bed + root, totalHead: energy });
    prevDepth = root;
    prevChainage = chainage;
    prevBed = bed;
    prevEnergy = energy;
    prevSf = frictionSlopeManning(section, root, flow, manningN);
  }
  return points;
}
export function profileClassification(section, flow, slope, manningN, depth) {
  const yn = normalDepth(section, flow, slope, manningN).depth;
  const yc = criticalDepth(section, flow).depth;
  const slopeType = yn > yc ? "mild" : yn < yc ? "steep" : "critical";
  let zone;
  const upper = Math.max(yn, yc);
  const lower = Math.min(yn, yc);
  if (depth > upper) zone = 1;
  else if (depth < lower) zone = 3;
  else zone = 2;
  const letter = slopeType === "mild" ? "M" : slopeType === "steep" ? "S" : "C";
  return { normalDepth: yn, criticalDepth: yc, slopeType, zone, profile: `${letter}${zone}` };
}
export function sharpCrestedWeirFlow({ crestLength, head, dischargeCoefficient = 0.62, endContractions = 0 }) {
  requirePositive(crestLength, "crestLength");
  requireNonNegative(head, "head");
  const effectiveLength = Math.max(0, crestLength - 0.2 * endContractions * head);
  const flow = dischargeCoefficient * (2 / 3) * Math.sqrt(2 * G) * effectiveLength * head ** 1.5;
  return { flow, effectiveLength, head };
}
export function broadCrestedWeirFlow({ crestLength, head, dischargeCoefficient = 0.85 }) {
  requirePositive(crestLength, "crestLength");
  requireNonNegative(head, "head");
  const coefficient = dischargeCoefficient * 1.705;
  return { flow: coefficient * crestLength * head ** 1.5, coefficient };
}
export function vNotchWeirFlow({ angleDegrees, head, dischargeCoefficient = 0.58 }) {
  requirePositive(angleDegrees, "angleDegrees");
  requireNonNegative(head, "head");
  const flow = dischargeCoefficient * (8 / 15) * Math.sqrt(2 * G) * Math.tan((angleDegrees * Math.PI) / 360) * head ** 2.5;
  return { flow, head };
}
export function cipollettiWeirFlow({ crestLength, head }) {
  requirePositive(crestLength, "crestLength");
  requireNonNegative(head, "head");
  return { flow: 1.859 * crestLength * head ** 1.5 };
}
export function submergedWeirFlow({ crestLength, upstreamHead, downstreamHead, dischargeCoefficient = 0.62 }) {
  requirePositive(crestLength, "crestLength");
  const free = sharpCrestedWeirFlow({ crestLength, head: upstreamHead, dischargeCoefficient }).flow;
  const ratio = clamp(downstreamHead / Math.max(upstreamHead, 1e-12), 0, 1);
  const reduction = (1 - ratio ** 1.5) ** 0.385;
  return { flow: free * reduction, freeFlow: free, submergenceRatio: ratio, reductionFactor: reduction };
}
export function weirHeadForFlow(kind, flow, params) {
  requirePositive(flow, "flow");
  const fn = (h) => {
    if (kind === "sharp") return sharpCrestedWeirFlow({ ...params, head: h }).flow - flow;
    if (kind === "broad") return broadCrestedWeirFlow({ ...params, head: h }).flow - flow;
    if (kind === "v-notch") return vNotchWeirFlow({ ...params, head: h }).flow - flow;
    if (kind === "cipolletti") return cipollettiWeirFlow({ ...params, head: h }).flow - flow;
    throw new HydraulicsError(`unknown weir kind: ${kind}`, "VALIDATION");
  };
  return brent(fn, 1e-9, 20, { tol: 1e-12 }).root;
}
export function sluiceGateFlow({ width, gateOpening, upstreamDepth, downstreamDepth = 0, contractionCoefficient = 0.61 }) {
  requirePositive(width, "width");
  requirePositive(gateOpening, "gateOpening");
  requirePositive(upstreamDepth, "upstreamDepth");
  const contracted = contractionCoefficient * gateOpening;
  const freeFlow = width * contracted * Math.sqrt((2 * G * upstreamDepth) / (1 + contracted / upstreamDepth));
  const submerged = downstreamDepth > contracted;
  const flow = submerged
    ? width * contracted * Math.sqrt(2 * G * Math.max(0, upstreamDepth - downstreamDepth))
    : freeFlow;
  return { flow, contractedDepth: contracted, submerged, velocity: flow / (width * contracted) };
}
export function culvertInletControl({ diameter, flow, headwaterDepth, entranceCoefficient = 0.5, length, slope, manningN = 0.013 }) {
  requirePositive(diameter, "diameter");
  requirePositive(flow, "flow");
  const area = (Math.PI * diameter ** 2) / 4;
  const velocity = flow / area;
  const critical = criticalDepth({ type: "circular", diameter }, Math.min(flow, 0.999 * manningFlow({ type: "circular", diameter }, diameter * 0.99, slope || 0.01, manningN).flow || flow));
  const inletHead = critical.depth + (1 + entranceCoefficient) * velocityHead(velocity);
  const friction = length ? frictionSlopeManning({ type: "circular", diameter }, diameter * 0.99, flow, manningN) * length : 0;
  const outletHead = friction + velocityHead(velocity);
  const controlling = inletHead >= outletHead ? "inlet" : "outlet";
  return {
    velocity,
    inletControlHeadwater: inletHead,
    outletControlHeadwater: outletHead,
    controlling,
    headwaterDepth: headwaterDepth ?? Math.max(inletHead, outletHead),
    capacityOk: headwaterDepth === undefined ? null : headwaterDepth >= Math.max(inletHead, outletHead),
  };
}
export function circularChannelCapacity(diameter, slope, manningN) {
  const full = manningFlow({ type: "circular", diameter }, diameter * 0.999, slope, manningN);
  let best = { depth: 0, flow: 0 };
  for (let i = 1; i < 200; i++) {
    const depth = (diameter * i) / 200;
    const result = manningFlow({ type: "circular", diameter }, depth, slope, manningN);
    if (result.flow > best.flow) best = { depth, flow: result.flow, velocity: result.velocity };
  }
  const half = manningFlow({ type: "circular", diameter }, diameter / 2, slope, manningN);
  return {
    fullFlow: full.flow,
    fullVelocity: full.velocity,
    maxFlow: best.flow,
    depthAtMaxFlow: best.depth,
    depthRatioAtMaxFlow: best.depth / diameter,
    halfFullFlow: half.flow,
    halfFullVelocity: half.velocity,
  };
}
export function bestHydraulicSectionRectangular(flow, slope, manningN) {
  requirePositive(flow, "flow");
  const fn = (y) => manningFlow({ type: "rectangular", width: 2 * y }, y, slope, manningN).flow - flow;
  const depth = brent(fn, 1e-6, 50, { tol: 1e-12 }).root;
  return { depth, width: 2 * depth, area: 2 * depth ** 2, hydraulicRadius: depth / 2 };
}
export function bestHydraulicSectionTrapezoidal(flow, slope, manningN, sideSlope) {
  requirePositive(flow, "flow");
  const bottomWidthFor = (y) => 2 * y * (Math.sqrt(1 + sideSlope ** 2) - sideSlope);
  const fn = (y) => manningFlow({ type: "trapezoidal", bottomWidth: bottomWidthFor(y), sideSlope }, y, slope, manningN).flow - flow;
  const depth = brent(fn, 1e-6, 50, { tol: 1e-12 }).root;
  return { depth, bottomWidth: bottomWidthFor(depth), hydraulicRadius: depth / 2 };
}
export function shearStress(section, depth, slope, density = 998.2) {
  const props = sectionForDepth(section, depth);
  return density * G * props.hydraulicRadius * slope;
}
export function tractiveForceCheck(section, depth, slope, permissiblePa) {
  const tau = shearStress(section, depth, slope);
  return { shearStressPa: tau, permissiblePa, ok: tau <= permissiblePa, utilisation: tau / permissiblePa };
}
export function ratingCurve(section, slope, manningN, depths) {
  return depths.map((depth) => {
    const result = manningFlow(section, depth, slope, manningN);
    return { depth, flow: result.flow, velocity: result.velocity, area: result.area, froude: result.froude };
  });
}
export function compoundChannelFlow(subsections, slope) {
  requirePositive(slope, "slope");
  let totalFlow = 0;
  const details = subsections.map((sub) => {
    const props = sectionForDepth(sub.section, sub.depth);
    const velocity = manningVelocity(props.hydraulicRadius, slope, sub.manningN);
    const flow = velocity * props.area;
    totalFlow += flow;
    return { name: sub.name ?? null, area: props.area, velocity, flow, manningN: sub.manningN };
  });
  return { totalFlow, details };
}
export function backwaterLength({ depthChange, slope, froude = 0 }) {
  requirePositive(slope, "slope");
  return Math.abs(depthChange) / (slope * Math.max(0.1, 1 - froude ** 2));
}
export function affluxAtBridge({ flow, naturalArea, contractedArea, dischargeCoefficient = 0.9 }) {
  requirePositive(naturalArea, "naturalArea");
  requirePositive(contractedArea, "contractedArea");
  const vNatural = flow / naturalArea;
  const vContracted = flow / contractedArea;
  const afflux = (velocityHead(vContracted) - velocityHead(vNatural)) / dischargeCoefficient ** 2;
  return { afflux: Math.max(0, afflux), vNatural, vContracted };
}
