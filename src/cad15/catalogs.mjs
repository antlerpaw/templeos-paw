import { assertNum, assertRange } from './core.mjs';
export const HYDROLOGIC_SOIL_GROUPS = [
  { group: 'A', minInfiltrationMmH: 7.6, description: 'sand, gravel, high infiltration' },
  { group: 'B', minInfiltrationMmH: 3.8, description: 'silt loam, moderate infiltration' },
  { group: 'C', minInfiltrationMmH: 1.3, description: 'clay loam, slow infiltration' },
  { group: 'D', minInfiltrationMmH: 0.0, description: 'clay, very slow infiltration' },
];
export const CURVE_NUMBERS = [
  { landUse: 'paved parking, roofs, driveways', condition: 'impervious', A: 98, B: 98, C: 98, D: 98 },
  { landUse: 'open water', condition: 'water', A: 100, B: 100, C: 100, D: 100 },
  { landUse: 'open space lawn', condition: 'poor', A: 68, B: 79, C: 86, D: 89 },
  { landUse: 'open space lawn', condition: 'fair', A: 49, B: 69, C: 79, D: 84 },
  { landUse: 'open space lawn', condition: 'good', A: 39, B: 61, C: 74, D: 80 },
  { landUse: 'impervious 65% residential', condition: '1/8 acre lots', A: 77, B: 85, C: 90, D: 92 },
  { landUse: 'impervious 38% residential', condition: '1/4 acre lots', A: 61, B: 75, C: 83, D: 87 },
  { landUse: 'impervious 30% residential', condition: '1/3 acre lots', A: 57, B: 72, C: 81, D: 86 },
  { landUse: 'impervious 25% residential', condition: '1/2 acre lots', A: 54, B: 70, C: 80, D: 85 },
  { landUse: 'impervious 20% residential', condition: '1 acre lots', A: 51, B: 68, C: 79, D: 84 },
  { landUse: 'impervious 12% residential', condition: '2 acre lots', A: 47, B: 65, C: 77, D: 82 },
  { landUse: 'commercial and business', condition: '85% impervious', A: 89, B: 92, C: 94, D: 95 },
  { landUse: 'industrial', condition: '72% impervious', A: 81, B: 88, C: 91, D: 93 },
  { landUse: 'gravel roads', condition: 'right of way', A: 76, B: 85, C: 89, D: 91 },
  { landUse: 'dirt roads', condition: 'right of way', A: 72, B: 82, C: 87, D: 89 },
  { landUse: 'row crops straight row', condition: 'poor', A: 72, B: 81, C: 88, D: 91 },
  { landUse: 'row crops straight row', condition: 'good', A: 67, B: 78, C: 85, D: 89 },
  { landUse: 'row crops contoured', condition: 'good', A: 65, B: 75, C: 82, D: 86 },
  { landUse: 'row crops contoured terraced', condition: 'good', A: 62, B: 71, C: 78, D: 81 },
  { landUse: 'small grain straight row', condition: 'good', A: 63, B: 75, C: 83, D: 87 },
  { landUse: 'small grain contoured', condition: 'good', A: 61, B: 73, C: 81, D: 85 },
  { landUse: 'close-seeded legumes rotation', condition: 'good', A: 58, B: 72, C: 81, D: 85 },
  { landUse: 'pasture or range', condition: 'poor', A: 68, B: 79, C: 86, D: 89 },
  { landUse: 'pasture or range', condition: 'fair', A: 49, B: 69, C: 79, D: 84 },
  { landUse: 'pasture or range', condition: 'good', A: 39, B: 61, C: 74, D: 80 },
  { landUse: 'meadow continuous grass', condition: 'protected', A: 30, B: 58, C: 71, D: 78 },
  { landUse: 'brush weed grass mix', condition: 'poor', A: 48, B: 67, C: 77, D: 83 },
  { landUse: 'brush weed grass mix', condition: 'fair', A: 35, B: 56, C: 70, D: 77 },
  { landUse: 'brush weed grass mix', condition: 'good', A: 30, B: 48, C: 65, D: 73 },
  { landUse: 'woods', condition: 'poor', A: 45, B: 66, C: 77, D: 83 },
  { landUse: 'woods', condition: 'fair', A: 36, B: 60, C: 73, D: 79 },
  { landUse: 'woods', condition: 'good', A: 30, B: 55, C: 70, D: 77 },
  { landUse: 'farmsteads buildings lanes', condition: 'farm', A: 59, B: 74, C: 82, D: 86 },
  { landUse: 'newly graded areas', condition: 'bare', A: 77, B: 86, C: 91, D: 94 },
  { landUse: 'fallow bare soil', condition: 'bare', A: 77, B: 86, C: 91, D: 94 },
  { landUse: 'desert shrub', condition: 'poor', A: 63, B: 77, C: 85, D: 88 },
  { landUse: 'desert shrub', condition: 'fair', A: 55, B: 72, C: 81, D: 86 },
  { landUse: 'desert shrub', condition: 'good', A: 49, B: 68, C: 79, D: 84 },
];
export function curveNumber(landUse, condition, soilGroup) {
  const g = String(soilGroup).toUpperCase();
  if (!['A', 'B', 'C', 'D'].includes(g)) throw new RangeError(`unknown soil group ${soilGroup}`);
  const row = CURVE_NUMBERS.find((r) => r.landUse === landUse && r.condition === condition);
  if (!row) throw new RangeError(`no CN entry for ${landUse} / ${condition}`);
  return row[g];
}
export function findCurveNumbers(text) {
  const q = String(text).toLowerCase();
  return CURVE_NUMBERS.filter((r) => r.landUse.includes(q) || r.condition.includes(q));
}
export function compositeCurveNumber(parcels) {
  if (!Array.isArray(parcels) || parcels.length === 0) throw new TypeError('parcels required');
  let areaSum = 0;
  let weighted = 0;
  for (const p of parcels) {
    assertNum(p.area, 'parcel.area');
    assertRange(p.cn, 1, 100, 'parcel.cn');
    if (p.area <= 0) throw new RangeError('parcel.area must be > 0');
    areaSum += p.area;
    weighted += p.area * p.cn;
  }
  return weighted / areaSum;
}
export const MANNING_N = [
  { material: 'glass', n: 0.010, category: 'smooth' },
  { material: 'brass and copper', n: 0.011, category: 'smooth' },
  { material: 'steel smooth', n: 0.012, category: 'metal' },
  { material: 'painted steel', n: 0.014, category: 'metal' },
  { material: 'cast iron', n: 0.013, category: 'metal' },
  { material: 'concrete finished', n: 0.012, category: 'concrete' },
  { material: 'concrete unfinished', n: 0.014, category: 'concrete' },
  { material: 'concrete float finish channel', n: 0.015, category: 'concrete' },
  { material: 'asphalt', n: 0.016, category: 'pavement' },
  { material: 'brickwork', n: 0.015, category: 'masonry' },
  { material: 'vitrified clay pipe', n: 0.013, category: 'pipe' },
  { material: 'pvc pipe', n: 0.009, category: 'pipe' },
  { material: 'hdpe pipe', n: 0.009, category: 'pipe' },
  { material: 'corrugated metal pipe', n: 0.022, category: 'pipe' },
  { material: 'earth channel straight clean', n: 0.022, category: 'earth' },
  { material: 'earth channel winding some weeds', n: 0.027, category: 'earth' },
  { material: 'earth channel winding stones weeds', n: 0.035, category: 'earth' },
  { material: 'gravel bed channel', n: 0.025, category: 'earth' },
  { material: 'rock cut channel smooth', n: 0.035, category: 'rock' },
  { material: 'rock cut channel jagged', n: 0.040, category: 'rock' },
  { material: 'natural stream clean straight', n: 0.030, category: 'stream' },
  { material: 'natural stream winding pools', n: 0.040, category: 'stream' },
  { material: 'natural stream sluggish weeds deep pools', n: 0.070, category: 'stream' },
  { material: 'floodplain pasture no brush', n: 0.033, category: 'floodplain' },
  { material: 'floodplain light brush trees', n: 0.050, category: 'floodplain' },
  { material: 'floodplain medium brush', n: 0.070, category: 'floodplain' },
  { material: 'floodplain dense brush', n: 0.100, category: 'floodplain' },
  { material: 'floodplain dense trees', n: 0.120, category: 'floodplain' },
  { material: 'grass lined channel good stand', n: 0.035, category: 'grass' },
  { material: 'riprap', n: 0.035, category: 'armour' },
  { material: 'gabion', n: 0.030, category: 'armour' },
  { material: 'timber planed', n: 0.012, category: 'timber' },
  { material: 'timber unplaned', n: 0.013, category: 'timber' },
];
export function manningN(material) {
  const row = MANNING_N.find((r) => r.material === material);
  if (!row) throw new RangeError(`unknown Manning material ${material}`);
  return row.n;
}
export function manningByCategory(category) {
  return MANNING_N.filter((r) => r.category === category);
}
export function compositeManningHorton(perimeterParts) {
  if (!Array.isArray(perimeterParts) || perimeterParts.length === 0) throw new TypeError('parts required');
  let pSum = 0;
  let weighted = 0;
  for (const part of perimeterParts) {
    assertNum(part.perimeter, 'perimeter');
    assertNum(part.n, 'n');
    if (part.perimeter <= 0 || part.n <= 0) throw new RangeError('perimeter and n must be > 0');
    pSum += part.perimeter;
    weighted += part.perimeter * part.n ** 1.5;
  }
  return (weighted / pSum) ** (2 / 3);
}
export const PIPE_MATERIALS = [
  { material: 'pvc', roughnessMm: 0.0015, hazenWilliamsC: 150, maxVelocityMs: 5 },
  { material: 'hdpe', roughnessMm: 0.007, hazenWilliamsC: 140, maxVelocityMs: 5 },
  { material: 'drawn copper', roughnessMm: 0.0015, hazenWilliamsC: 140, maxVelocityMs: 3 },
  { material: 'commercial steel', roughnessMm: 0.045, hazenWilliamsC: 120, maxVelocityMs: 5 },
  { material: 'galvanized iron', roughnessMm: 0.15, hazenWilliamsC: 120, maxVelocityMs: 4 },
  { material: 'cast iron uncoated', roughnessMm: 0.26, hazenWilliamsC: 100, maxVelocityMs: 4 },
  { material: 'ductile iron cement lined', roughnessMm: 0.12, hazenWilliamsC: 130, maxVelocityMs: 5 },
  { material: 'concrete smooth', roughnessMm: 0.025, hazenWilliamsC: 130, maxVelocityMs: 5 },
  { material: 'concrete typical', roughnessMm: 0.3, hazenWilliamsC: 120, maxVelocityMs: 5 },
  { material: 'concrete rough', roughnessMm: 3.0, hazenWilliamsC: 100, maxVelocityMs: 4 },
  { material: 'vitrified clay', roughnessMm: 0.01, hazenWilliamsC: 110, maxVelocityMs: 4 },
  { material: 'stainless steel', roughnessMm: 0.015, hazenWilliamsC: 140, maxVelocityMs: 5 },
  { material: 'asbestos cement', roughnessMm: 0.025, hazenWilliamsC: 140, maxVelocityMs: 4 },
  { material: 'wood stave', roughnessMm: 0.18, hazenWilliamsC: 120, maxVelocityMs: 3 },
  { material: 'riveted steel', roughnessMm: 0.9, hazenWilliamsC: 100, maxVelocityMs: 4 },
  { material: 'corrugated metal', roughnessMm: 3.0, hazenWilliamsC: 60, maxVelocityMs: 4 },
];
export function pipeMaterial(material) {
  const row = PIPE_MATERIALS.find((r) => r.material === material);
  if (!row) throw new RangeError(`unknown pipe material ${material}`);
  return { ...row };
}
export const STANDARD_PIPE_DIAMETERS_MM = [
  15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300, 350, 400,
  450, 500, 600, 700, 800, 900, 1000, 1200, 1400, 1600, 1800, 2000,
];
export function nextStandardDiameterMm(requiredMm) {
  assertNum(requiredMm, 'requiredMm');
  for (const d of STANDARD_PIPE_DIAMETERS_MM) if (d >= requiredMm) return d;
  throw new RangeError(`required diameter ${requiredMm} mm exceeds catalogue`);
}
export const MINOR_LOSS_K = [
  { fitting: 'sharp entrance', k: 0.50 },
  { fitting: 'rounded entrance r/d 0.1', k: 0.23 },
  { fitting: 'well rounded entrance', k: 0.04 },
  { fitting: 'reentrant entrance', k: 0.78 },
  { fitting: 'pipe exit', k: 1.00 },
  { fitting: 'gate valve fully open', k: 0.15 },
  { fitting: 'gate valve half open', k: 2.10 },
  { fitting: 'globe valve fully open', k: 10.0 },
  { fitting: 'angle valve fully open', k: 5.0 },
  { fitting: 'swing check valve', k: 2.50 },
  { fitting: '90 elbow flanged regular', k: 0.30 },
  { fitting: '90 elbow threaded regular', k: 1.50 },
  { fitting: '45 elbow flanged', k: 0.20 },
  { fitting: '45 elbow threaded', k: 0.40 },
  { fitting: 'tee through flow flanged', k: 0.20 },
  { fitting: 'tee branch flow flanged', k: 1.00 },
  { fitting: 'sudden contraction d/D 0.5', k: 0.37 },
  { fitting: 'sudden expansion d/D 0.5', k: 0.56 },
  { fitting: 'foot valve with strainer', k: 2.50 },
  { fitting: 'strainer', k: 0.80 },
];
export function minorLossK(fitting) {
  const row = MINOR_LOSS_K.find((r) => r.fitting === fitting);
  if (!row) throw new RangeError(`unknown fitting ${fitting}`);
  return row.k;
}
export const SOIL_INFILTRATION = [
  { soil: 'sand', ksMmH: 210, suctionMm: 49, porosity: 0.437, fieldCapacity: 0.091 },
  { soil: 'loamy sand', ksMmH: 61, suctionMm: 61, porosity: 0.437, fieldCapacity: 0.125 },
  { soil: 'sandy loam', ksMmH: 25, suctionMm: 110, porosity: 0.453, fieldCapacity: 0.207 },
  { soil: 'loam', ksMmH: 13, suctionMm: 89, porosity: 0.463, fieldCapacity: 0.270 },
  { soil: 'silt loam', ksMmH: 6.8, suctionMm: 166, porosity: 0.501, fieldCapacity: 0.330 },
  { soil: 'sandy clay loam', ksMmH: 4.3, suctionMm: 218, porosity: 0.398, fieldCapacity: 0.255 },
  { soil: 'clay loam', ksMmH: 2.3, suctionMm: 208, porosity: 0.464, fieldCapacity: 0.318 },
  { soil: 'silty clay loam', ksMmH: 1.5, suctionMm: 273, porosity: 0.471, fieldCapacity: 0.366 },
  { soil: 'sandy clay', ksMmH: 1.2, suctionMm: 239, porosity: 0.430, fieldCapacity: 0.339 },
  { soil: 'silty clay', ksMmH: 0.9, suctionMm: 292, porosity: 0.479, fieldCapacity: 0.387 },
  { soil: 'clay', ksMmH: 0.6, suctionMm: 316, porosity: 0.475, fieldCapacity: 0.396 },
];
export function soilInfiltration(soil) {
  const row = SOIL_INFILTRATION.find((r) => r.soil === soil);
  if (!row) throw new RangeError(`unknown soil ${soil}`);
  return { ...row };
}
export const EROSION_K = [
  { soil: 'sand', kFactor: 0.02 },
  { soil: 'sandy loam', kFactor: 0.15 },
  { soil: 'loam', kFactor: 0.28 },
  { soil: 'silt loam', kFactor: 0.48 },
  { soil: 'clay loam', kFactor: 0.32 },
  { soil: 'clay', kFactor: 0.25 },
  { soil: 'organic soil', kFactor: 0.12 },
];
export const COVER_C = [
  { cover: 'bare fallow', cFactor: 1.0 },
  { cover: 'row crop conventional', cFactor: 0.40 },
  { cover: 'row crop no till', cFactor: 0.15 },
  { cover: 'small grain', cFactor: 0.20 },
  { cover: 'pasture good', cFactor: 0.02 },
  { cover: 'meadow', cFactor: 0.01 },
  { cover: 'forest undisturbed', cFactor: 0.001 },
  { cover: 'forest harvested', cFactor: 0.05 },
  { cover: 'construction bare graded', cFactor: 1.0 },
  { cover: 'mulched 2 t/ha', cFactor: 0.10 },
  { cover: 'grass buffer strip', cFactor: 0.01 },
];
export function coverFactor(cover) {
  const row = COVER_C.find((r) => r.cover === cover);
  if (!row) throw new RangeError(`unknown cover ${cover}`);
  return row.cFactor;
}
export const IDF_EXAMPLES = [
  { city: 'Warsaw example', a: 1100, b: 12, c: 0.75, note: 'illustrative coefficients, verify locally' },
  { city: 'Krakow example', a: 1250, b: 14, c: 0.78, note: 'illustrative coefficients, verify locally' },
  { city: 'Gdansk example', a: 950, b: 10, c: 0.72, note: 'illustrative coefficients, verify locally' },
  { city: 'generic lowland', a: 900, b: 10, c: 0.70, note: 'illustrative coefficients, verify locally' },
  { city: 'generic upland', a: 1400, b: 15, c: 0.80, note: 'illustrative coefficients, verify locally' },
];
export function idfCoefficients(city) {
  const row = IDF_EXAMPLES.find((r) => r.city === city);
  if (!row) throw new RangeError(`unknown IDF example ${city}`);
  return { ...row };
}
export const REAERATION_FORMULAS = [
  { name: 'oconnor-dobbins', validDepthM: [0.3, 9], validVelocityMs: [0.15, 1.5] },
  { name: 'churchill', validDepthM: [0.6, 3.4], validVelocityMs: [0.6, 1.8] },
  { name: 'owens-gibbs', validDepthM: [0.1, 0.7], validVelocityMs: [0.03, 0.55] },
  { name: 'tsivoglou', validDepthM: [0.1, 10], validVelocityMs: [0.05, 3] },
];
export const PUMP_TYPES = [
  { type: 'centrifugal end suction', specificSpeedRange: [500, 4000], typicalEfficiency: 0.78 },
  { type: 'centrifugal double suction', specificSpeedRange: [1000, 6000], typicalEfficiency: 0.85 },
  { type: 'mixed flow', specificSpeedRange: [4000, 10000], typicalEfficiency: 0.86 },
  { type: 'axial flow propeller', specificSpeedRange: [8000, 20000], typicalEfficiency: 0.82 },
  { type: 'submersible sewage', specificSpeedRange: [500, 3000], typicalEfficiency: 0.70 },
  { type: 'vertical turbine', specificSpeedRange: [1000, 6000], typicalEfficiency: 0.82 },
];
export function pumpTypeForSpecificSpeed(ns) {
  assertNum(ns, 'ns');
  return PUMP_TYPES.filter((p) => ns >= p.specificSpeedRange[0] && ns <= p.specificSpeedRange[1]);
}
export const WEIR_TYPES = [
  { type: 'sharp crested rectangular', cd: 0.62, formula: 'Q = Cd*(2/3)*b*sqrt(2g)*H^1.5' },
  { type: 'broad crested', cd: 0.55, formula: 'Q = Cd*b*sqrt(g)*H^1.5 approx' },
  { type: 'ogee spillway', cd: 0.75, formula: 'Q = C*L*H^1.5 with C about 2.2 SI' },
  { type: '90 degree v-notch', cd: 0.58, formula: 'Q = Cd*(8/15)*tan(theta/2)*sqrt(2g)*H^2.5' },
  { type: 'cipolletti trapezoidal', cd: 0.63, formula: 'Q = 1.86*b*H^1.5 SI approx' },
];
export function catalogSummary() {
  return {
    curveNumbers: CURVE_NUMBERS.length,
    manningMaterials: MANNING_N.length,
    pipeMaterials: PIPE_MATERIALS.length,
    fittings: MINOR_LOSS_K.length,
    soils: SOIL_INFILTRATION.length,
    standardDiameters: STANDARD_PIPE_DIAMETERS_MM.length,
    idfExamples: IDF_EXAMPLES.length,
    pumpTypes: PUMP_TYPES.length,
  };
}
