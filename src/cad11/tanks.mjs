import {
  G, HydraulicsError, brent, clamp, integrateOde, integrateTrapezoid,
  linearInterpolate, requireFinite, requireNonNegative, requirePositive,
} from "./core.mjs";
import { orificeFlow } from "./pipes.mjs";

export function cylindricalTank({ diameter, height }) {
  requirePositive(diameter, "diameter");
  requirePositive(height, "height");
  const area = (Math.PI * diameter ** 2) / 4;
  return Object.freeze({
    type: "cylindrical",
    diameter,
    height,
    areaAt: () => area,
    volumeAt: (level) => area * clamp(level, 0, height),
    levelForVolume: (volume) => clamp(volume / area, 0, height),
    capacity: area * height,
  });
}
export function rectangularTank({ length, width, height }) {
  requirePositive(length, "length");
  requirePositive(width, "width");
  requirePositive(height, "height");
  const area = length * width;
  return Object.freeze({
    type: "rectangular",
    length,
    width,
    height,
    areaAt: () => area,
    volumeAt: (level) => area * clamp(level, 0, height),
    levelForVolume: (volume) => clamp(volume / area, 0, height),
    capacity: area * height,
  });
}
export function conicalTank({ bottomDiameter, topDiameter, height }) {
  requirePositive(bottomDiameter, "bottomDiameter");
  requirePositive(topDiameter, "topDiameter");
  requirePositive(height, "height");
  const radiusAt = (level) => {
    const r0 = bottomDiameter / 2;
    const r1 = topDiameter / 2;
    return r0 + ((r1 - r0) * clamp(level, 0, height)) / height;
  };
  const volumeAt = (level) => {
    const h = clamp(level, 0, height);
    const r0 = bottomDiameter / 2;
    const rh = radiusAt(h);
    return (Math.PI * h / 3) * (r0 ** 2 + r0 * rh + rh ** 2);
  };
  return Object.freeze({
    type: "conical",
    height,
    areaAt: (level) => Math.PI * radiusAt(level) ** 2,
    volumeAt,
    levelForVolume: (volume) => {
      if (volume <= 0) return 0;
      if (volume >= volumeAt(height)) return height;
      return brent((h) => volumeAt(h) - volume, 0, height, { tol: 1e-12 }).root;
    },
    capacity: volumeAt(height),
  });
}
export function sphericalTank({ diameter }) {
  requirePositive(diameter, "diameter");
  const radius = diameter / 2;
  const volumeAt = (level) => {
    const h = clamp(level, 0, diameter);
    return Math.PI * h ** 2 * (radius - h / 3);
  };
  return Object.freeze({
    type: "spherical",
    diameter,
    height: diameter,
    areaAt: (level) => {
      const h = clamp(level, 0, diameter);
      return Math.PI * h * (diameter - h);
    },
    volumeAt,
    levelForVolume: (volume) => {
      if (volume <= 0) return 0;
      const capacity = volumeAt(diameter);
      if (volume >= capacity) return diameter;
      return brent((h) => volumeAt(h) - volume, 0, diameter, { tol: 1e-12 }).root;
    },
    capacity: volumeAt(diameter),
  });
}
export function horizontalCylinderTank({ diameter, length }) {
  requirePositive(diameter, "diameter");
  requirePositive(length, "length");
  const radius = diameter / 2;
  const segmentArea = (level) => {
    const h = clamp(level, 0, diameter);
    const theta = 2 * Math.acos((radius - h) / radius);
    return 0.5 * radius ** 2 * (theta - Math.sin(theta));
  };
  const volumeAt = (level) => segmentArea(level) * length;
  return Object.freeze({
    type: "horizontal-cylinder",
    diameter,
    length,
    height: diameter,
    areaAt: (level) => {
      const h = clamp(level, 0, diameter);
      const chord = 2 * Math.sqrt(Math.max(0, h * (diameter - h)));
      return chord * length;
    },
    volumeAt,
    levelForVolume: (volume) => {
      if (volume <= 0) return 0;
      const capacity = volumeAt(diameter);
      if (volume >= capacity) return diameter;
      return brent((h) => volumeAt(h) - volume, 0, diameter, { tol: 1e-12 }).root;
    },
    capacity: volumeAt(diameter),
  });
}
export function stageStorageTable(tank, levels) {
  return levels.map((level) => ({
    level,
    area: tank.areaAt(level),
    volume: tank.volumeAt(level),
  }));
}
export function tankFromStageStorage(points) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new HydraulicsError("stage-storage needs >=2 points", "VALIDATION");
  }
  const sorted = [...points].sort((a, b) => a.level - b.level);
  const levels = sorted.map((p) => p.level);
  const volumes = sorted.map((p) => p.volume);
  const height = levels[levels.length - 1];
  return Object.freeze({
    type: "stage-storage",
    height,
    areaAt: (level) => {
      const eps = 1e-4;
      const lo = Math.max(levels[0], level - eps);
      const hi = Math.min(height, level + eps);
      return (linearInterpolate(levels, volumes, hi) - linearInterpolate(levels, volumes, lo)) / (hi - lo);
    },
    volumeAt: (level) => linearInterpolate(levels, volumes, clamp(level, levels[0], height)),
    levelForVolume: (volume) => linearInterpolate(volumes, levels, clamp(volume, volumes[0], volumes[volumes.length - 1])),
    capacity: volumes[volumes.length - 1],
  });
}
export function torricelliVelocity(head, dischargeCoefficient = 0.62) {
  requireNonNegative(head, "head");
  return dischargeCoefficient * Math.sqrt(2 * G * head);
}
export function tankDrainingTime({ tank, orificeDiameter, initialLevel, finalLevel = 0, dischargeCoefficient = 0.62 }) {
  requirePositive(orificeDiameter, "orificeDiameter");
  requirePositive(initialLevel, "initialLevel");
  requireNonNegative(finalLevel, "finalLevel");
  if (finalLevel >= initialLevel) throw new HydraulicsError("finalLevel must be below initialLevel", "VALIDATION");
  const orificeArea = (Math.PI * orificeDiameter ** 2) / 4;
  const denominator = dischargeCoefficient * orificeArea * Math.sqrt(2 * G);
  const steps = 2000;
  const roots = [];
  const values = [];
  for (let i = 0; i <= steps; i++) {
    const u = Math.sqrt(finalLevel) + ((Math.sqrt(initialLevel) - Math.sqrt(finalLevel)) * i) / steps;
    roots.push(u);
    values.push((2 * tank.areaAt(u * u)) / denominator);
  }
  return { drainingTimeSeconds: integrateTrapezoid(roots, values), initialLevel, finalLevel };
}
export function simulateTank({ tank, initialLevel, inflow = 0, outflow = null, orifice = null, duration, dt = 10 }) {
  requirePositive(duration, "duration");
  requirePositive(dt, "dt");
  const inflowAt = typeof inflow === "function" ? inflow : () => inflow;
  const deriv = (t, y) => {
    const level = clamp(y[0], 0, tank.height);
    let qOut = 0;
    if (orifice) {
      qOut += orificeFlow({ diameter: orifice.diameter, headDifference: level, dischargeCoefficient: orifice.dischargeCoefficient ?? 0.62 });
    }
    if (typeof outflow === "function") qOut += outflow(t, level);
    else if (outflow !== null) qOut += outflow;
    const area = Math.max(tank.areaAt(level), 1e-9);
    let dhdt = (inflowAt(t, level) - qOut) / area;
    if (level <= 0 && dhdt < 0) dhdt = 0;
    if (level >= tank.height && dhdt > 0) dhdt = 0;
    return [dhdt];
  };
  const integrated = integrateOde(deriv, 0, [initialLevel], duration, dt);
  const series = integrated.times.map((time, i) => {
    const level = clamp(integrated.states[i][0], 0, tank.height);
    return { time, level, volume: tank.volumeAt(level) };
  });
  return {
    series,
    finalLevel: series[series.length - 1].level,
    maxLevel: Math.max(...series.map((s) => s.level)),
    minLevel: Math.min(...series.map((s) => s.level)),
    overflow: series.some((s) => s.level >= tank.height - 1e-9),
    empty: series.some((s) => s.level <= 1e-9),
  };
}
export function twoTankEqualisation({ tankA, tankB, levelA, levelB, connectionDiameter, dischargeCoefficient = 0.62, duration = 3600, dt = 5 }) {
  const deriv = (t, y) => {
    const [ha, hb] = y;
    const flow = orificeFlow({ diameter: connectionDiameter, headDifference: ha - hb, dischargeCoefficient });
    return [-flow / Math.max(tankA.areaAt(ha), 1e-9), flow / Math.max(tankB.areaAt(hb), 1e-9)];
  };
  const integrated = integrateOde(deriv, 0, [levelA, levelB], duration, dt);
  const series = integrated.times.map((time, i) => ({
    time,
    levelA: integrated.states[i][0],
    levelB: integrated.states[i][1],
  }));
  const totalVolume = tankA.volumeAt(levelA) + tankB.volumeAt(levelB);
  const equilibriumLevel = brent(
    (h) => tankA.volumeAt(h) + tankB.volumeAt(h) - totalVolume,
    0,
    Math.max(tankA.height, tankB.height),
    { tol: 1e-12 },
  ).root;
  return { series, equilibriumLevel, totalVolume };
}
export function detentionRouting({ tank, inflowHydrograph, outletRating, dt }) {
  requirePositive(dt, "dt");
  if (!Array.isArray(inflowHydrograph) || inflowHydrograph.length < 2) {
    throw new HydraulicsError("inflowHydrograph needs >=2 flows", "VALIDATION");
  }
  let storage = 0;
  const series = [];
  for (let i = 0; i < inflowHydrograph.length; i++) {
    const level = tank.levelForVolume(storage);
    const outflow = outletRating(level);
    series.push({ time: i * dt, inflow: inflowHydrograph[i], outflow, storage, level });
    const nextInflow = inflowHydrograph[Math.min(i + 1, inflowHydrograph.length - 1)];
    const meanInflow = 0.5 * (inflowHydrograph[i] + nextInflow);
    storage = Math.max(0, storage + (meanInflow - outflow) * dt);
    storage = Math.min(storage, tank.capacity);
  }
  return {
    series,
    peakInflow: Math.max(...inflowHydrograph),
    peakOutflow: Math.max(...series.map((s) => s.outflow)),
    maxStorage: Math.max(...series.map((s) => s.storage)),
    maxLevel: Math.max(...series.map((s) => s.level)),
    attenuationRatio: Math.max(...series.map((s) => s.outflow)) / Math.max(...inflowHydrograph),
  };
}
export function modifiedPulsRouting({ storageOutflowCurve, inflowHydrograph, dt }) {
  requirePositive(dt, "dt");
  const sorted = [...storageOutflowCurve].sort((a, b) => a.outflow - b.outflow);
  const indicator = sorted.map((p) => (2 * p.storage) / dt + p.outflow);
  const outflows = sorted.map((p) => p.outflow);
  let outflow = outflows[0];
  const series = [];
  for (let i = 0; i < inflowHydrograph.length; i++) {
    series.push({ time: i * dt, inflow: inflowHydrograph[i], outflow });
    if (i === inflowHydrograph.length - 1) break;
    const rhs = inflowHydrograph[i] + inflowHydrograph[i + 1] + ((2 * linearInterpolate(outflows, sorted.map((p) => p.storage), outflow)) / dt - outflow);
    outflow = linearInterpolate(indicator, outflows, rhs);
  }
  return {
    series,
    peakOutflow: Math.max(...series.map((s) => s.outflow)),
    peakInflow: Math.max(...inflowHydrograph),
  };
}
export function requiredStorageRippl(inflowSeries, demandFlow, dt) {
  requirePositive(dt, "dt");
  let cumulative = 0;
  let minCumulative = 0;
  let maxDeficit = 0;
  const series = inflowSeries.map((inflow, i) => {
    cumulative += (inflow - demandFlow) * dt;
    minCumulative = Math.min(minCumulative, cumulative);
    maxDeficit = Math.max(maxDeficit, -cumulative);
    return { time: i * dt, inflow, cumulativeSurplus: cumulative };
  });
  return { requiredStorage: maxDeficit, series };
}
export function serviceReservoirSizing({ dailyDemandM3, balancingFraction = 0.25, fireReserveM3 = 0, emergencyHours = 6 }) {
  requirePositive(dailyDemandM3, "dailyDemandM3");
  const balancing = dailyDemandM3 * balancingFraction;
  const emergency = (dailyDemandM3 / 24) * emergencyHours;
  return {
    balancingStorageM3: balancing,
    emergencyStorageM3: emergency,
    fireReserveM3,
    totalStorageM3: balancing + emergency + fireReserveM3,
  };
}
export function tankTurnover({ volume, dailyThroughflow }) {
  requirePositive(volume, "volume");
  requirePositive(dailyThroughflow, "dailyThroughflow");
  const residenceDays = volume / dailyThroughflow;
  return {
    residenceDays,
    residenceHours: residenceDays * 24,
    turnoverPerDay: dailyThroughflow / volume,
    staleRisk: residenceDays > 3 ? "high" : residenceDays > 1.5 ? "moderate" : "low",
  };
}
export function overflowWeirCheck({ tank, level, crestLevel, crestLength, inflow }) {
  const head = Math.max(0, level - crestLevel);
  const capacity = 1.7 * crestLength * head ** 1.5;
  return {
    head,
    overflowCapacity: capacity,
    inflow,
    ok: capacity >= inflow,
    freeboard: tank.height - level,
  };
}
export function hydrostaticForceOnWall({ depth, width, density = 998.2 }) {
  requirePositive(depth, "depth");
  requirePositive(width, "width");
  const force = 0.5 * density * G * depth ** 2 * width;
  return {
    forceN: force,
    lineOfActionFromSurface: (2 / 3) * depth,
    maxPressurePa: density * G * depth,
    overturningMomentNm: force * (depth / 3),
  };
}
export function hydrostaticForceCurvedSurface({ radius, depth, width, density = 998.2 }) {
  requirePositive(radius, "radius");
  requirePositive(depth, "depth");
  const horizontal = 0.5 * density * G * depth ** 2 * width;
  const displacedArea = (Math.PI * radius ** 2) / 4;
  const vertical = density * G * displacedArea * width;
  return {
    horizontalN: horizontal,
    verticalN: vertical,
    resultantN: Math.hypot(horizontal, vertical),
    angleDegrees: (Math.atan2(vertical, horizontal) * 180) / Math.PI,
  };
}
export function buoyancyCheck({ submergedVolume, weightN, density = 998.2 }) {
  requirePositive(submergedVolume, "submergedVolume");
  const buoyantForce = density * G * submergedVolume;
  return {
    buoyantForceN: buoyantForce,
    weightN,
    netForceN: buoyantForce - weightN,
    floats: buoyantForce > weightN,
    factorAgainstUplift: weightN / buoyantForce,
  };
}
export function pressureVesselHoopStress({ pressurePa, diameter, wallThickness, allowableStressPa }) {
  requirePositive(diameter, "diameter");
  requirePositive(wallThickness, "wallThickness");
  const hoop = (pressurePa * diameter) / (2 * wallThickness);
  const longitudinal = (pressurePa * diameter) / (4 * wallThickness);
  return {
    hoopStressPa: hoop,
    longitudinalStressPa: longitudinal,
    utilisation: allowableStressPa ? hoop / allowableStressPa : null,
    ok: allowableStressPa ? hoop <= allowableStressPa : null,
  };
}
