import { HydraulicsError, requirePositive } from "./core.mjs";
import { HAZEN_WILLIAMS_C, ROUGHNESS_M, pipeHeadLoss } from "./pipes.mjs";
import {
  efficiencyParabola, npshRequiredQuadratic, pumpCurveQuadratic,
} from "./pumps.mjs";

function pipeSize(dn, outerDiameterMm, wallMm, material, pressureClassBar) {
  return Object.freeze({
    dn,
    outerDiameter: outerDiameterMm / 1000,
    wallThickness: wallMm / 1000,
    innerDiameter: (outerDiameterMm - 2 * wallMm) / 1000,
    diameter: (outerDiameterMm - 2 * wallMm) / 1000,
    material,
    pressureClassBar,
    roughness: ROUGHNESS_M[material],
    hazenWilliamsC: HAZEN_WILLIAMS_C[material],
  });
}
export const PIPE_CATALOG = Object.freeze([
  pipeSize(15, 20, 1.9, "pvc", 16),
  pipeSize(20, 25, 2.3, "pvc", 16),
  pipeSize(25, 32, 2.9, "pvc", 16),
  pipeSize(32, 40, 3.7, "pvc", 16),
  pipeSize(40, 50, 4.6, "pvc", 16),
  pipeSize(50, 63, 5.8, "pvc", 16),
  pipeSize(65, 75, 6.8, "pvc", 16),
  pipeSize(80, 90, 8.2, "pvc", 16),
  pipeSize(100, 110, 10.0, "pvc", 16),
  pipeSize(125, 140, 12.7, "pvc", 16),
  pipeSize(150, 160, 14.6, "pvc", 16),
  pipeSize(200, 225, 20.5, "pvc", 16),
  pipeSize(250, 280, 25.4, "pvc", 16),
  pipeSize(300, 315, 28.6, "pvc", 16),
  pipeSize(400, 400, 36.3, "pvc", 16),
  pipeSize(500, 500, 45.4, "pvc", 16),
  pipeSize(25, 32, 3.0, "hdpe", 16),
  pipeSize(32, 40, 3.7, "hdpe", 16),
  pipeSize(40, 50, 4.6, "hdpe", 16),
  pipeSize(50, 63, 5.8, "hdpe", 16),
  pipeSize(65, 75, 6.8, "hdpe", 16),
  pipeSize(80, 90, 8.2, "hdpe", 16),
  pipeSize(100, 110, 10.0, "hdpe", 16),
  pipeSize(125, 140, 12.7, "hdpe", 16),
  pipeSize(150, 160, 14.6, "hdpe", 16),
  pipeSize(200, 225, 20.5, "hdpe", 16),
  pipeSize(250, 280, 25.4, "hdpe", 16),
  pipeSize(300, 315, 28.6, "hdpe", 16),
  pipeSize(400, 400, 36.3, "hdpe", 16),
  pipeSize(500, 500, 45.4, "hdpe", 16),
  pipeSize(600, 630, 57.2, "hdpe", 16),
  pipeSize(80, 98, 6.0, "ductileIronCementLined", 40),
  pipeSize(100, 118, 6.0, "ductileIronCementLined", 40),
  pipeSize(125, 144, 6.5, "ductileIronCementLined", 40),
  pipeSize(150, 170, 6.5, "ductileIronCementLined", 40),
  pipeSize(200, 222, 7.0, "ductileIronCementLined", 40),
  pipeSize(250, 274, 7.5, "ductileIronCementLined", 40),
  pipeSize(300, 326, 8.0, "ductileIronCementLined", 40),
  pipeSize(350, 378, 8.5, "ductileIronCementLined", 40),
  pipeSize(400, 429, 9.0, "ductileIronCementLined", 40),
  pipeSize(450, 480, 9.5, "ductileIronCementLined", 40),
  pipeSize(500, 532, 10.0, "ductileIronCementLined", 40),
  pipeSize(600, 635, 11.0, "ductileIronCementLined", 40),
  pipeSize(700, 738, 12.0, "ductileIronCementLined", 40),
  pipeSize(800, 842, 13.0, "ductileIronCementLined", 40),
  pipeSize(900, 945, 14.0, "ductileIronCementLined", 40),
  pipeSize(1000, 1048, 15.0, "ductileIronCementLined", 40),
  pipeSize(15, 21.3, 2.6, "commercialSteel", 25),
  pipeSize(20, 26.9, 2.6, "commercialSteel", 25),
  pipeSize(25, 33.7, 3.2, "commercialSteel", 25),
  pipeSize(32, 42.4, 3.2, "commercialSteel", 25),
  pipeSize(40, 48.3, 3.2, "commercialSteel", 25),
  pipeSize(50, 60.3, 3.6, "commercialSteel", 25),
  pipeSize(65, 76.1, 3.6, "commercialSteel", 25),
  pipeSize(80, 88.9, 4.0, "commercialSteel", 25),
  pipeSize(100, 114.3, 4.5, "commercialSteel", 25),
  pipeSize(125, 139.7, 4.5, "commercialSteel", 25),
  pipeSize(150, 168.3, 4.5, "commercialSteel", 25),
  pipeSize(200, 219.1, 6.3, "commercialSteel", 25),
  pipeSize(250, 273.0, 6.3, "commercialSteel", 25),
  pipeSize(300, 323.9, 7.1, "commercialSteel", 25),
  pipeSize(350, 355.6, 8.0, "commercialSteel", 25),
  pipeSize(400, 406.4, 8.8, "commercialSteel", 25),
  pipeSize(500, 508.0, 11.0, "commercialSteel", 25),
  pipeSize(600, 610.0, 12.5, "commercialSteel", 25),
  pipeSize(15, 15, 1.0, "drawnCopper", 25),
  pipeSize(22, 22, 1.0, "drawnCopper", 25),
  pipeSize(28, 28, 1.2, "drawnCopper", 25),
  pipeSize(35, 35, 1.2, "drawnCopper", 25),
  pipeSize(42, 42, 1.5, "drawnCopper", 25),
  pipeSize(54, 54, 1.5, "drawnCopper", 25),
  pipeSize(76, 76.1, 2.0, "drawnCopper", 25),
  pipeSize(108, 108, 2.5, "drawnCopper", 25),
  pipeSize(150, 150, 3.0, "concreteSmooth", 10),
  pipeSize(200, 200, 4.0, "concreteSmooth", 10),
  pipeSize(300, 300, 6.0, "concreteSmooth", 10),
  pipeSize(400, 400, 8.0, "concreteSmooth", 10),
  pipeSize(500, 500, 10.0, "concreteSmooth", 10),
  pipeSize(600, 600, 12.0, "concreteSmooth", 10),
  pipeSize(800, 800, 16.0, "concreteSmooth", 10),
  pipeSize(1000, 1000, 20.0, "concreteSmooth", 10),
  pipeSize(1200, 1200, 24.0, "concreteSmooth", 10),
  pipeSize(1500, 1500, 30.0, "concreteSmooth", 10),
  pipeSize(1800, 1800, 36.0, "concreteSmooth", 10),
  pipeSize(2000, 2000, 40.0, "concreteSmooth", 10),
]);
export function pipesByMaterial(material) {
  return PIPE_CATALOG.filter((p) => p.material === material);
}
export function pipeByDn(dn, material = null) {
  const found = PIPE_CATALOG.find((p) => p.dn === dn && (material === null || p.material === material));
  if (!found) throw new HydraulicsError(`no catalog pipe DN${dn} material=${material}`, "VALIDATION");
  return found;
}
export function nearestPipeSize(requiredDiameter, material = null) {
  requirePositive(requiredDiameter, "requiredDiameter");
  const pool = material ? pipesByMaterial(material) : [...PIPE_CATALOG];
  if (!pool.length) throw new HydraulicsError(`no pipes for material ${material}`, "VALIDATION");
  const sorted = [...pool].sort((a, b) => a.innerDiameter - b.innerDiameter);
  return sorted.find((p) => p.innerDiameter >= requiredDiameter) ?? sorted[sorted.length - 1];
}
export function catalogPipeSizing(flow, options = {}) {
  const material = options.material ?? "ductileIronCementLined";
  const length = options.length ?? 1000;
  const maxGradient = options.maxGradient ?? 0.005;
  const maxVelocity = options.maxVelocity ?? 2.0;
  const minVelocity = options.minVelocity ?? 0.3;
  const candidates = pipesByMaterial(material).map((pipe) => {
    const result = pipeHeadLoss({ ...pipe, length }, flow, options);
    const gradient = Math.abs(result.headLoss) / length;
    return {
      ...pipe,
      velocity: result.velocity,
      gradient,
      headLossPerKm: gradient * 1000,
      ok: gradient <= maxGradient && Math.abs(result.velocity) <= maxVelocity && Math.abs(result.velocity) >= minVelocity,
    };
  });
  return { chosen: candidates.find((c) => c.ok) ?? null, candidates };
}
function pumpModel(id, name, shutoffHead, coefficient, bepFlow, bepEfficiency, npshrBase, npshrCoeff, rpm, motorKw) {
  return Object.freeze({
    id,
    name,
    shutoffHead,
    coefficient,
    bepFlow,
    bepEfficiency,
    rpm,
    motorKw,
    curve: pumpCurveQuadratic(shutoffHead, coefficient),
    efficiency: efficiencyParabola(bepFlow, bepEfficiency),
    npshr: npshRequiredQuadratic(npshrBase, npshrCoeff),
  });
}
export const PUMP_CATALOG = Object.freeze([
  pumpModel("P-01", "circulator small", 6, 40000, 0.002, 0.45, 0.8, 20000, 2900, 0.37),
  pumpModel("P-02", "circulator medium", 10, 25000, 0.004, 0.55, 1.0, 15000, 2900, 0.75),
  pumpModel("P-03", "booster domestic", 35, 30000, 0.003, 0.60, 1.5, 30000, 2900, 1.5),
  pumpModel("P-04", "booster building", 55, 12000, 0.008, 0.68, 2.0, 12000, 2900, 5.5),
  pumpModel("P-05", "end-suction 32-160", 32, 9000, 0.010, 0.72, 2.2, 9000, 2900, 5.5),
  pumpModel("P-06", "end-suction 50-200", 50, 3500, 0.020, 0.76, 2.5, 4000, 2900, 15),
  pumpModel("P-07", "end-suction 65-250", 72, 1800, 0.035, 0.79, 3.0, 1800, 2900, 37),
  pumpModel("P-08", "end-suction 80-315", 110, 900, 0.055, 0.81, 3.5, 900, 2900, 75),
  pumpModel("P-09", "end-suction 100-400", 145, 450, 0.085, 0.83, 4.0, 500, 2900, 160),
  pumpModel("P-10", "split-case 150", 60, 700, 0.110, 0.84, 3.2, 350, 1450, 90),
  pumpModel("P-11", "split-case 200", 80, 300, 0.180, 0.86, 3.8, 180, 1450, 200),
  pumpModel("P-12", "split-case 300", 95, 110, 0.320, 0.87, 4.5, 70, 1450, 450),
  pumpModel("P-13", "vertical turbine", 120, 600, 0.060, 0.80, 5.0, 600, 2900, 110),
  pumpModel("P-14", "borehole 6in", 90, 25000, 0.004, 0.65, 1.0, 20000, 2900, 5.5),
  pumpModel("P-15", "borehole 8in", 140, 8000, 0.010, 0.70, 1.2, 8000, 2900, 22),
  pumpModel("P-16", "sewage submersible", 18, 1500, 0.030, 0.65, 2.0, 1200, 1450, 7.5),
  pumpModel("P-17", "sewage dry-pit", 28, 500, 0.070, 0.72, 2.8, 400, 1450, 30),
  pumpModel("P-18", "stormwater axial", 8, 60, 0.250, 0.78, 3.0, 40, 980, 30),
  pumpModel("P-19", "irrigation", 45, 2500, 0.025, 0.75, 2.4, 2500, 2900, 18.5),
  pumpModel("P-20", "fire pump", 90, 1200, 0.050, 0.78, 3.5, 900, 2900, 75),
  pumpModel("P-21", "jockey pump", 95, 80000, 0.0015, 0.40, 1.0, 50000, 2900, 2.2),
  pumpModel("P-22", "condensate", 25, 60000, 0.0018, 0.50, 0.9, 40000, 2900, 1.1),
  pumpModel("P-23", "multistage high-head", 220, 15000, 0.006, 0.70, 2.5, 15000, 2900, 22),
  pumpModel("P-24", "multistage process", 320, 6000, 0.012, 0.74, 3.0, 6000, 2900, 55),
]);
export function pumpById(id) {
  const found = PUMP_CATALOG.find((p) => p.id === id);
  if (!found) throw new HydraulicsError(`unknown pump: ${id}`, "VALIDATION");
  return found;
}
export function selectPumpsForDuty({ flow, head, tolerance = 0.25 }) {
  requirePositive(flow, "flow");
  requirePositive(head, "head");
  const scored = PUMP_CATALOG.map((pump) => {
    const headAtDuty = pump.curve.headAt(flow);
    const efficiency = pump.efficiency.efficiencyAt(flow);
    const headError = Math.abs(headAtDuty - head) / head;
    const bepRatio = flow / pump.bepFlow;
    const score = headError * 2 + Math.abs(bepRatio - 1) + (1 - efficiency);
    return { pump, headAtDuty, efficiency, bepRatio, headError, score, feasible: headAtDuty >= head * (1 - tolerance) };
  }).filter((s) => s.feasible).sort((a, b) => a.score - b.score);
  return scored;
}
export const VALVE_CATALOG = Object.freeze([
  { type: "gate", dn: 50, kOpen: 0.15, pressureClassBar: 16 },
  { type: "gate", dn: 100, kOpen: 0.15, pressureClassBar: 16 },
  { type: "gate", dn: 200, kOpen: 0.15, pressureClassBar: 16 },
  { type: "gate", dn: 300, kOpen: 0.15, pressureClassBar: 16 },
  { type: "butterfly", dn: 100, kOpen: 0.6, pressureClassBar: 16 },
  { type: "butterfly", dn: 200, kOpen: 0.6, pressureClassBar: 16 },
  { type: "butterfly", dn: 400, kOpen: 0.6, pressureClassBar: 16 },
  { type: "butterfly", dn: 600, kOpen: 0.6, pressureClassBar: 16 },
  { type: "ball", dn: 25, kOpen: 0.05, pressureClassBar: 25 },
  { type: "ball", dn: 50, kOpen: 0.05, pressureClassBar: 25 },
  { type: "ball", dn: 100, kOpen: 0.05, pressureClassBar: 25 },
  { type: "globe", dn: 25, kOpen: 10, pressureClassBar: 25 },
  { type: "globe", dn: 50, kOpen: 10, pressureClassBar: 25 },
  { type: "check-swing", dn: 100, kOpen: 2.5, pressureClassBar: 16 },
  { type: "check-swing", dn: 200, kOpen: 2.5, pressureClassBar: 16 },
  { type: "check-spring", dn: 50, kOpen: 3.5, pressureClassBar: 16 },
  { type: "pressure-reducing", dn: 80, kOpen: 4.0, pressureClassBar: 16 },
  { type: "pressure-reducing", dn: 150, kOpen: 4.0, pressureClassBar: 16 },
  { type: "air-release", dn: 25, kOpen: 1.0, pressureClassBar: 16 },
  { type: "air-release", dn: 50, kOpen: 1.0, pressureClassBar: 16 },
]);
export const MATERIAL_PROPERTIES = Object.freeze(
  Object.fromEntries(
    Object.keys(ROUGHNESS_M).map((material) => [
      material,
      { material, roughnessM: ROUGHNESS_M[material], hazenWilliamsC: HAZEN_WILLIAMS_C[material] },
    ]),
  ),
);
export function catalogSummary() {
  return {
    pipeCount: PIPE_CATALOG.length,
    pumpCount: PUMP_CATALOG.length,
    valveCount: VALVE_CATALOG.length,
    materials: [...new Set(PIPE_CATALOG.map((p) => p.material))],
    dnRange: [Math.min(...PIPE_CATALOG.map((p) => p.dn)), Math.max(...PIPE_CATALOG.map((p) => p.dn))],
  };
}
