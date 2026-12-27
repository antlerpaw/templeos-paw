import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, clamp, GAMMA_WATER } from "./core.mjs";
export function darcyVelocity(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const gradient = requireFinite(input.hydraulicGradient, "hydraulicGradient");
  return k * gradient;
}
export function darcyFlow(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const area = requirePositive(input.area, "area");
  let gradient;
  if (input.hydraulicGradient !== undefined) {
    gradient = requireFinite(input.hydraulicGradient, "hydraulicGradient");
  } else {
    const headLoss = requireFinite(input.headLoss, "headLoss");
    const length = requirePositive(input.length, "length");
    gradient = headLoss / length;
  }
  const velocity = k * gradient;
  const flow = velocity * area;
  const porosity = input.porosity;
  const seepageVelocity = porosity === undefined ? null : velocity / requireRange(porosity, "porosity", 0.01, 0.99);
  return { flow, velocity, hydraulicGradient: gradient, seepageVelocity };
}
export function criticalHydraulicGradient(input) {
  requireObject(input, "input");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requireNonNegative(input.voidRatio, "voidRatio");
  return (gs - 1) / (1 + e);
}
export function pipingFactorOfSafety(input) {
  requireObject(input, "input");
  const ic = input.criticalGradient ?? criticalHydraulicGradient(input);
  const exitGradient = requirePositive(input.exitGradient, "exitGradient");
  requirePositive(ic, "criticalGradient");
  return { factorOfSafety: ic / exitGradient, criticalGradient: ic, exitGradient, safe: ic / exitGradient >= 3 };
}
export function seepageForce(input) {
  requireObject(input, "input");
  const gradient = requireFinite(input.hydraulicGradient, "hydraulicGradient");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  requirePositive(gammaWater, "gammaWater");
  return gradient * gammaWater;
}
export function effectiveStressWithSeepage(input) {
  requireObject(input, "input");
  const depth = requirePositive(input.depth, "depth");
  const gammaSat = requirePositive(input.saturatedUnitWeight, "saturatedUnitWeight");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const gradient = requireFinite(input.hydraulicGradient ?? 0, "hydraulicGradient");
  const direction = input.direction ?? "downward";
  const gammaBuoyant = gammaSat - gammaWater;
  let effectiveUnitWeight;
  if (direction === "downward") {
    effectiveUnitWeight = gammaBuoyant + gradient * gammaWater;
  } else if (direction === "upward") {
    effectiveUnitWeight = gammaBuoyant - gradient * gammaWater;
  } else {
    throw new RangeError("direction must be upward or downward");
  }
  return { effectiveStress: effectiveUnitWeight * depth, effectiveUnitWeight, gammaBuoyant, quickCondition: effectiveUnitWeight <= 0 };
}
export function constantHeadPermeability(input) {
  requireObject(input, "input");
  const volume = requirePositive(input.volume, "volume");
  const length = requirePositive(input.length, "length");
  const area = requirePositive(input.area, "area");
  const head = requirePositive(input.head, "head");
  const time = requirePositive(input.time, "time");
  return volume * length / (area * head * time);
}
export function fallingHeadPermeability(input) {
  requireObject(input, "input");
  const standpipeArea = requirePositive(input.standpipeArea, "standpipeArea");
  const length = requirePositive(input.length, "length");
  const area = requirePositive(input.area, "area");
  const time = requirePositive(input.time, "time");
  const h1 = requirePositive(input.initialHead, "initialHead");
  const h2 = requirePositive(input.finalHead, "finalHead");
  if (h2 >= h1) {
    throw new RangeError("finalHead must be below initialHead");
  }
  return standpipeArea * length / (area * time) * Math.log(h1 / h2);
}
export function hazenPermeability(input) {
  requireObject(input, "input");
  const d10Mm = requirePositive(input.d10Mm, "d10Mm");
  const coefficient = requirePositive(input.coefficient ?? 100, "coefficient");
  const d10Cm = d10Mm / 10;
  const kCmPerSec = coefficient * d10Cm * d10Cm;
  return { permeabilityMPerSec: kCmPerSec / 100, permeabilityCmPerSec: kCmPerSec };
}
export function kozenyCarmanPermeability(input) {
  requireObject(input, "input");
  const d10Mm = requirePositive(input.d10Mm, "d10Mm");
  const e = requirePositive(input.voidRatio, "voidRatio");
  const shapeFactor = requirePositive(input.shapeFactor ?? 1, "shapeFactor");
  const intrinsic = shapeFactor * (d10Mm / 1000) ** 2 * e ** 3 / (180 * (1 + e) ** 2);
  const hydraulic = intrinsic * GAMMA_WATER * 1000 / 0.001;
  return { intrinsicPermeability: intrinsic, hydraulicConductivity: hydraulic };
}
export function equivalentPermeabilityHorizontal(layers) {
  requireArray(layers, "layers", 1);
  let totalThickness = 0;
  let weighted = 0;
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "thickness");
    const k = requirePositive(layer.permeability, "permeability");
    totalThickness += thickness;
    weighted += k * thickness;
  }
  return weighted / totalThickness;
}
export function equivalentPermeabilityVertical(layers) {
  requireArray(layers, "layers", 1);
  let totalThickness = 0;
  let resistance = 0;
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "thickness");
    const k = requirePositive(layer.permeability, "permeability");
    totalThickness += thickness;
    resistance += thickness / k;
  }
  return totalThickness / resistance;
}
export function anisotropyRatio(layers) {
  const kh = equivalentPermeabilityHorizontal(layers);
  const kv = equivalentPermeabilityVertical(layers);
  return { kh, kv, ratio: kh / kv };
}
export function flowNetFlow(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const head = requirePositive(input.headDifference, "headDifference");
  const nf = requirePositive(input.flowChannels, "flowChannels");
  const nd = requirePositive(input.equipotentialDrops, "equipotentialDrops");
  const width = requirePositive(input.width ?? 1, "width");
  const flowPerUnit = k * head * nf / nd;
  return { flowPerUnitLength: flowPerUnit, totalFlow: flowPerUnit * width, headPerDrop: head / nd };
}
export function exitGradientFromFlowNet(input) {
  requireObject(input, "input");
  const headPerDrop = requirePositive(input.headPerDrop, "headPerDrop");
  const lastFieldLength = requirePositive(input.lastFieldLength, "lastFieldLength");
  return headPerDrop / lastFieldLength;
}
export function upliftPressureDistribution(input) {
  requireObject(input, "input");
  const upstreamHead = requireFinite(input.upstreamHead, "upstreamHead");
  const downstreamHead = requireFinite(input.downstreamHead, "downstreamHead");
  const positions = requireArray(input.positions, "positions", 1);
  const baseLength = requirePositive(input.baseLength, "baseLength");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const rows = positions.map((x) => {
    requireRange(x, "position", 0, baseLength);
    const head = upstreamHead + (downstreamHead - upstreamHead) * x / baseLength;
    return { x, head, pressure: head * gammaWater };
  });
  let upliftForce = 0;
  for (let i = 1; i < rows.length; i++) {
    const dx = rows[i].x - rows[i - 1].x;
    upliftForce += dx * (rows[i].pressure + rows[i - 1].pressure) / 2;
  }
  return { distribution: rows, upliftForcePerUnitLength: upliftForce };
}
export function dupuitFlow(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const h1 = requireNonNegative(input.upstreamSaturatedThickness, "upstreamSaturatedThickness");
  const h2 = requireNonNegative(input.downstreamSaturatedThickness, "downstreamSaturatedThickness");
  const length = requirePositive(input.length, "length");
  const width = requirePositive(input.width ?? 1, "width");
  const flowPerUnit = k * (h1 * h1 - h2 * h2) / (2 * length);
  return { flowPerUnitLength: flowPerUnit, totalFlow: flowPerUnit * width };
}
export function dupuitWaterTableProfile(input) {
  requireObject(input, "input");
  const h1 = requireNonNegative(input.upstreamSaturatedThickness, "upstreamSaturatedThickness");
  const h2 = requireNonNegative(input.downstreamSaturatedThickness, "downstreamSaturatedThickness");
  const length = requirePositive(input.length, "length");
  const positions = requireArray(input.positions, "positions", 1);
  return positions.map((x) => {
    requireRange(x, "position", 0, length);
    const hSquared = h1 * h1 - (h1 * h1 - h2 * h2) * x / length;
    return { x, saturatedThickness: Math.sqrt(Math.max(0, hSquared)) };
  });
}
export function wellFlowConfined(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const thickness = requirePositive(input.aquiferThickness, "aquiferThickness");
  const drawdown = requireFinite(input.drawdown, "drawdown");
  const radiusInfluence = requirePositive(input.radiusOfInfluence, "radiusOfInfluence");
  const wellRadius = requirePositive(input.wellRadius, "wellRadius");
  if (radiusInfluence <= wellRadius) {
    throw new RangeError("radiusOfInfluence must exceed wellRadius");
  }
  const flow = 2 * Math.PI * k * thickness * drawdown / Math.log(radiusInfluence / wellRadius);
  return { flow, transmissivity: k * thickness };
}
export function wellFlowUnconfined(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const saturatedThickness = requirePositive(input.saturatedThickness, "saturatedThickness");
  const drawdown = requireNonNegative(input.drawdown, "drawdown");
  const radiusInfluence = requirePositive(input.radiusOfInfluence, "radiusOfInfluence");
  const wellRadius = requirePositive(input.wellRadius, "wellRadius");
  const hWell = saturatedThickness - drawdown;
  if (hWell < 0) {
    throw new RangeError("drawdown exceeds saturated thickness");
  }
  const flow = Math.PI * k * (saturatedThickness ** 2 - hWell ** 2) / Math.log(radiusInfluence / wellRadius);
  return { flow, waterDepthInWell: hWell };
}
export function sichardtRadiusOfInfluence(input) {
  requireObject(input, "input");
  const drawdown = requirePositive(input.drawdown, "drawdown");
  const k = requirePositive(input.permeability, "permeability");
  return 3000 * drawdown * Math.sqrt(k);
}
export function trenchDewateringFlow(input) {
  requireObject(input, "input");
  const k = requirePositive(input.permeability, "permeability");
  const saturatedThickness = requirePositive(input.saturatedThickness, "saturatedThickness");
  const targetDepth = requireNonNegative(input.targetWaterDepth, "targetWaterDepth");
  const radiusInfluence = requirePositive(input.radiusOfInfluence, "radiusOfInfluence");
  const trenchLength = requirePositive(input.trenchLength, "trenchLength");
  const trenchWidth = requirePositive(input.trenchWidth ?? 1, "trenchWidth");
  const equivalentRadius = Math.sqrt(trenchLength * trenchWidth / Math.PI);
  const result = wellFlowUnconfined({ permeability: k, saturatedThickness, drawdown: saturatedThickness - targetDepth, radiusOfInfluence, wellRadius: equivalentRadius });
  return { ...result, equivalentRadius };
}
export function laplaceFlowNetLite(input) {
  requireObject(input, "input");
  const nx = Math.max(3, Math.floor(input.nx ?? 21));
  const ny = Math.max(3, Math.floor(input.ny ?? 11));
  const upstreamHead = requireFinite(input.upstreamHead ?? 10, "upstreamHead");
  const downstreamHead = requireFinite(input.downstreamHead ?? 0, "downstreamHead");
  const iterations = Math.floor(input.iterations ?? 2000);
  const tolerance = requirePositive(input.tolerance ?? 1e-8, "tolerance");
  const impermeableBottom = input.impermeableBottom ?? true;
  let grid = [];
  for (let j = 0; j < ny; j++) {
    const row = [];
    for (let i = 0; i < nx; i++) {
      row.push(upstreamHead + (downstreamHead - upstreamHead) * i / (nx - 1));
    }
    grid.push(row);
  }
  const fixed = [];
  for (let j = 0; j < ny; j++) {
    const row = [];
    for (let i = 0; i < nx; i++) {
      row.push(i === 0 || i === nx - 1);
    }
    fixed.push(row);
  }
  if (input.barrier) {
    const bx = clamp(Math.floor(input.barrier.xFraction * (nx - 1)), 1, nx - 2);
    const depthCells = clamp(Math.floor(input.barrier.depthFraction * ny), 1, ny - 1);
    for (let j = 0; j < depthCells; j++) {
      fixed[j][bx] = true;
      grid[j][bx] = upstreamHead + (downstreamHead - upstreamHead) * bx / (nx - 1);
    }
  }
  let maxChange = Infinity;
  let performed = 0;
  for (let iter = 0; iter < iterations; iter++) {
    performed = iter + 1;
    maxChange = 0;
    const next = grid.map((row) => [...row]);
    for (let j = 0; j < ny; j++) {
      for (let i = 1; i < nx - 1; i++) {
        if (fixed[j][i]) {
          continue;
        }
        const left = grid[j][i - 1];
        const right = grid[j][i + 1];
        const up = j === 0 ? grid[j][i] : grid[j - 1][i];
        const down = j === ny - 1 ? (impermeableBottom ? grid[j][i] : grid[j][i]) : grid[j + 1][i];
        const value = (left + right + up + down) / 4;
        next[j][i] = value;
        maxChange = Math.max(maxChange, Math.abs(value - grid[j][i]));
      }
    }
    grid = next;
    if (maxChange < tolerance) {
      break;
    }
  }
  const midRow = grid[Math.floor(ny / 2)];
  const equipotentials = [];
  const drops = Math.floor(input.equipotentialDrops ?? 10);
  for (let d = 0; d <= drops; d++) {
    equipotentials.push(upstreamHead + (downstreamHead - upstreamHead) * d / drops);
  }
  return { grid, nx, ny, iterations: performed, maxChange, midRowHeads: midRow, equipotentialHeads: equipotentials, headDifference: upstreamHead - downstreamHead };
}
export function flowFromLaplaceGrid(input) {
  requireObject(input, "input");
  const solution = input.solution ?? laplaceFlowNetLite(input);
  const k = requirePositive(input.permeability, "permeability");
  const domainWidth = requirePositive(input.domainWidth, "domainWidth");
  const domainHeight = requirePositive(input.domainHeight, "domainHeight");
  const dx = domainWidth / (solution.nx - 1);
  const dy = domainHeight / (solution.ny - 1);
  const column = Math.floor(solution.nx / 2);
  let flow = 0;
  for (let j = 0; j < solution.ny; j++) {
    const gradient = (solution.grid[j][column - 1] - solution.grid[j][column + 1]) / (2 * dx);
    flow += k * gradient * dy;
  }
  return { flowPerUnitLength: flow, dx, dy };
}
export function permeabilityDescription(k) {
  requirePositive(k, "permeability");
  if (k > 1e-2) {
    return "very high, gravel";
  }
  if (k > 1e-4) {
    return "high, sand";
  }
  if (k > 1e-6) {
    return "medium, silty sand";
  }
  if (k > 1e-8) {
    return "low, silt";
  }
  if (k > 1e-10) {
    return "very low, clay";
  }
  return "practically impermeable";
}
export function travelTime(input) {
  requireObject(input, "input");
  const distance = requirePositive(input.distance, "distance");
  const k = requirePositive(input.permeability, "permeability");
  const gradient = requirePositive(input.hydraulicGradient, "hydraulicGradient");
  const porosity = requireRange(input.porosity, "porosity", 0.01, 0.99);
  const retardation = requirePositive(input.retardationFactor ?? 1, "retardationFactor");
  const seepageVelocity = k * gradient / porosity;
  return { travelTime: distance * retardation / seepageVelocity, seepageVelocity };
}
