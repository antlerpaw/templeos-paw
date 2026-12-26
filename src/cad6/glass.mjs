import { clamp } from './vec.mjs';
export const WAVELENGTHS = {
  e: 0.54607,
  d: 0.58756,
  F: 0.48613,
  C: 0.65627,
  g: 0.43583,
  h: 0.40466,
  i: 0.36501,
  r: 0.70652,
  s: 0.85211,
  t: 1.01398,
  HeNe: 0.6328,
  NdYAG: 1.064,
  green532: 0.532,
  blue450: 0.45,
  red650: 0.65,
};
export const SPECTRAL_LINES = Object.entries(WAVELENGTHS).map(([name, um]) => ({ name, um, nm: um * 1000 }));
function sellmeier(name, B, C, extra = {}) {
  return { name, model: 'sellmeier', B, C, ...extra };
}
function cauchy(name, A, B, C, extra = {}) {
  return { name, model: 'cauchy', A, B, C, ...extra };
}
export const GLASS_CATALOG = {
  AIR: { name: 'AIR', model: 'constant', n: 1.0, density: 0.0012 },
  VACUUM: { name: 'VACUUM', model: 'constant', n: 1.0, density: 0 },
  BK7: sellmeier('BK7', [1.03961212, 0.231792344, 1.01046945], [0.00600069867, 0.0200179144, 103.560653], { density: 2.51, maker: 'Schott' }),
  'N-BK7': sellmeier('N-BK7', [1.03961212, 0.231792344, 1.01046945], [0.00600069867, 0.0200179144, 103.560653], { density: 2.51, maker: 'Schott' }),
  FUSED_SILICA: sellmeier('FUSED_SILICA', [0.6961663, 0.4079426, 0.8974794], [0.00467914826, 0.0135120631, 97.9340025], { density: 2.2 }),
  FS: sellmeier('FS', [0.6961663, 0.4079426, 0.8974794], [0.00467914826, 0.0135120631, 97.9340025], { density: 2.2 }),
  F2: sellmeier('F2', [1.34533359, 0.209073176, 0.937357162], [0.00997743871, 0.0470450767, 111.886764], { density: 3.61 }),
  SF10: sellmeier('SF10', [1.62153902, 0.256287842, 1.64447552], [0.0122241457, 0.0581983954, 147.468793], { density: 4.28 }),
  SF11: sellmeier('SF11', [1.73759695, 0.313747346, 1.89878101], [0.013188707, 0.0623068142, 155.23629], { density: 4.74 }),
  SF5: sellmeier('SF5', [1.52481889, 0.187085527, 1.42729015], [0.011254756, 0.0588995392, 129.141675], { density: 4.03 }),
  BaK4: sellmeier('BaK4', [1.28834673, 0.132817385, 0.945395373], [0.00779980626, 0.0223825139, 107.297794], { density: 3.05 }),
  BAK4: sellmeier('BAK4', [1.28834673, 0.132817385, 0.945395373], [0.00779980626, 0.0223825139, 107.297794], { density: 3.05 }),
  SK16: sellmeier('SK16', [1.34317774, 0.241144399, 0.994567963], [0.00704687337, 0.0229006137, 92.7508526], { density: 3.38 }),
  SK11: sellmeier('SK11', [1.24070045, 0.229819733, 0.98486618], [0.00680356485, 0.0222643688, 94.9969782], { density: 3.16 }),
  LaK9: sellmeier('LaK9', [1.24923668, 0.266713654, 0.94187109], [0.00585104295, 0.0199919919, 99.9999999], { density: 3.62 }),
  LAK9: sellmeier('LAK9', [1.24923668, 0.266713654, 0.94187109], [0.00585104295, 0.0199919919, 99.9999999], { density: 3.62 }),
  LaSFN9: sellmeier('LaSFN9', [2.00029547, 0.298926886, 1.80691843], [0.0121426017, 0.0538736236, 156.530829], { density: 4.44 }),
  K5: sellmeier('K5', [1.00446927, 0.24470436, 0.97689737], [0.00585773319, 0.0198907132, 104.847355], { density: 2.59 }),
  FK5: sellmeier('FK5', [0.9367438, 0.2190347, 0.9034027], [0.0050774, 0.0166753, 86.7744], { density: 2.45 }),
  CaF2: sellmeier('CaF2', [0.5675888, 0.4710914, 3.8484723], [0.00252643, 0.010078333, 1200.556], { density: 3.18 }),
  CAF2: sellmeier('CAF2', [0.5675888, 0.4710914, 3.8484723], [0.00252643, 0.010078333, 1200.556], { density: 3.18 }),
  MgF2: sellmeier('MgF2', [0.48755108, 0.39875031, 2.3120353], [0.001882178, 0.008951888, 566.13559], { density: 3.18 }),
  Sapphire: sellmeier('Sapphire', [1.4313493, 0.65054713, 5.3414021], [0.0052799261, 0.0142382647, 325.01783], { density: 3.98 }),
  ZnSe: sellmeier('ZnSe', [4.45813734, 0.467216334, 2.8956629], [0.200859853, 0.391371166, 47.1362108], { density: 5.27 }),
  Silicon: sellmeier('Silicon', [10.6684293, 0.0030434748, 1.54133408], [0.301516485, 1.13475115, 1104.0], { density: 2.33 }),
  Germanium: sellmeier('Germanium', [0.5675888, 15.2, 0.0], [0.00252643, 0.14, 1200.0], { density: 5.32 }),
  PMMA: cauchy('PMMA', 1.4785, 0.00479, 0.000185, { density: 1.19 }),
  Acrylic: cauchy('Acrylic', 1.4785, 0.00479, 0.000185, { density: 1.19 }),
  Polycarbonate: cauchy('Polycarbonate', 1.565, 0.0078, 0.00032, { density: 1.2 }),
  PC: cauchy('PC', 1.565, 0.0078, 0.00032, { density: 1.2 }),
  COC: cauchy('COC', 1.519, 0.0046, 0.00015, { density: 1.02 }),
  Zeonex: cauchy('Zeonex', 1.519, 0.0046, 0.00015, { density: 1.02 }),
  Water: cauchy('Water', 1.3199, 0.00337, 0.0, { density: 1.0 }),
  BK10: sellmeier('BK10', [1.02290462, 0.256061842, 0.998438031], [0.00587882206, 0.0198614632, 103.022959], { density: 2.56 }),
  D263: sellmeier('D263', [1.03961212, 0.231792344, 1.01046945], [0.00600069867, 0.0200179144, 103.560653], { density: 2.51 }),
  Hoya_BACD12: sellmeier('Hoya_BACD12', [1.28834673, 0.132817385, 0.945395373], [0.00779980626, 0.0223825139, 107.297794], { density: 3.05 }),
};
export function listGlasses() {
  return Object.keys(GLASS_CATALOG).sort();
}
export function getGlass(nameOrObj) {
  if (nameOrObj == null) return GLASS_CATALOG.AIR;
  if (typeof nameOrObj === 'number') return { name: `n=${nameOrObj}`, model: 'constant', n: nameOrObj };
  if (typeof nameOrObj === 'object') return nameOrObj;
  const key = String(nameOrObj);
  if (GLASS_CATALOG[key]) return GLASS_CATALOG[key];
  const upper = key.toUpperCase();
  if (GLASS_CATALOG[upper]) return GLASS_CATALOG[upper];
  for (const g of Object.values(GLASS_CATALOG)) {
    if (g.name.toUpperCase() === upper) return g;
  }
  throw new RangeError(`unknown glass: ${key}`);
}
export function hasGlass(name) {
  try {
    getGlass(name);
    return true;
  } catch {
    return false;
  }
}
export function refractiveIndex(glass, wavelengthUm = WAVELENGTHS.d) {
  const g = getGlass(glass);
  const lam = wavelengthUm;
  if (!(lam > 0.05 && lam < 20)) throw new RangeError(`wavelength out of range um: ${lam}`);
  if (g.model === 'constant') return g.n;
  if (g.model === 'cauchy') {
    const l2 = lam * lam;
    return g.A + g.B / l2 + g.C / (l2 * l2);
  }
  if (g.model === 'sellmeier') {
    const l2 = lam * lam;
    let n2 = 1;
    for (let i = 0; i < g.B.length; i++) {
      n2 += (g.B[i] * l2) / (l2 - g.C[i]);
    }
    if (n2 <= 0) throw new RangeError(`Sellmeier gives n^2<=0 for ${g.name} at ${lam}um`);
    return Math.sqrt(n2);
  }
  if (g.model === 'schott') {
    const l2 = lam * lam;
    const c = g.coeffs;
    const n2 = c[0] + c[1] * l2 + c[2] / l2 + c[3] / l2 ** 2 + c[4] / l2 ** 3 + c[5] / l2 ** 4;
    return Math.sqrt(n2);
  }
  if (g.model === 'herzberger') {
    const l2 = lam * lam;
    const c = g.coeffs;
    return c[0] + c[1] / (l2 - 0.028) + c[2] / (l2 - 0.028) ** 2 + c[3] * l2 + c[4] * l2 ** 2 + c[5] * l2 ** 3;
  }
  throw new RangeError(`unknown glass model ${g.model}`);
}
export function indexAt(glass, wavelengthUm) {
  return refractiveIndex(glass, wavelengthUm);
}
export function dnDlambda(glass, wavelengthUm = WAVELENGTHS.d) {
  const h = 1e-5;
  const a = refractiveIndex(glass, wavelengthUm - h);
  const b = refractiveIndex(glass, wavelengthUm + h);
  return (b - a) / (2 * h);
}
export function groupIndex(glass, wavelengthUm = WAVELENGTHS.d) {
  const n = refractiveIndex(glass, wavelengthUm);
  return n - wavelengthUm * dnDlambda(glass, wavelengthUm);
}
export function abbeNumber(glass, kind = 'd') {
  if (kind === 'e') {
    const ne = refractiveIndex(glass, WAVELENGTHS.e);
    const nF = refractiveIndex(glass, 0.47999);
    const nC = refractiveIndex(glass, 0.64385);
    return (ne - 1) / (nF - nC);
  }
  const nd = refractiveIndex(glass, WAVELENGTHS.d);
  const nF = refractiveIndex(glass, WAVELENGTHS.F);
  const nC = refractiveIndex(glass, WAVELENGTHS.C);
  if (Math.abs(nF - nC) < 1e-12) return Infinity;
  return (nd - 1) / (nF - nC);
}
export function principalDispersion(glass) {
  return refractiveIndex(glass, WAVELENGTHS.F) - refractiveIndex(glass, WAVELENGTHS.C);
}
export function partialDispersion(glass, lam1 = WAVELENGTHS.g, lam2 = WAVELENGTHS.F) {
  const num = refractiveIndex(glass, lam1) - refractiveIndex(glass, lam2);
  const den = principalDispersion(glass);
  return num / den;
}
export function glassCode(glass) {
  const nd = refractiveIndex(glass, WAVELENGTHS.d);
  const vd = abbeNumber(glass);
  const nPart = Math.round((nd - 1) * 1000);
  const vPart = Math.round(vd * 10);
  return `${String(nPart).padStart(3, '0')}${String(vPart).padStart(3, '0')}`;
}
export function glassInfo(glass) {
  const g = getGlass(glass);
  const nd = refractiveIndex(g, WAVELENGTHS.d);
  const ne = refractiveIndex(g, WAVELENGTHS.e);
  const nF = refractiveIndex(g, WAVELENGTHS.F);
  const nC = refractiveIndex(g, WAVELENGTHS.C);
  const ng = refractiveIndex(g, WAVELENGTHS.g);
  return {
    name: g.name,
    model: g.model,
    nd,
    ne,
    nF,
    nC,
    ng,
    vd: abbeNumber(g),
    ve: abbeNumber(g, 'e'),
    dispersionFC: nF - nC,
    partialGF: partialDispersion(g),
    code: glassCode(g),
    density: g.density ?? null,
    dnDlambda_d: dnDlambda(g, WAVELENGTHS.d),
    groupIndex_d: groupIndex(g, WAVELENGTHS.d),
  };
}
export function catalogTable() {
  const seen = new Set();
  const rows = [];
  for (const g of Object.values(GLASS_CATALOG)) {
    if (seen.has(g.name)) continue;
    seen.add(g.name);
    try {
      rows.push(glassInfo(g));
    } catch {
      rows.push({ name: g.name, model: g.model, nd: NaN });
    }
  }
  rows.sort((a, b) => (a.nd || 0) - (b.nd || 0));
  return rows;
}
export function findGlasses({ ndMin = 1, ndMax = 3, vdMin = 0, vdMax = 200 } = {}) {
  return catalogTable().filter((r) => r.nd >= ndMin && r.nd <= ndMax && r.vd >= vdMin && r.vd <= vdMax);
}
export function crownFlintPairs(targetVdDiff = 25) {
  const table = catalogTable().filter((r) => Number.isFinite(r.vd) && r.nd > 1.3);
  const pairs = [];
  for (const a of table) {
    for (const b of table) {
      if (a.name >= b.name) continue;
      const diff = Math.abs(a.vd - b.vd);
      if (diff >= targetVdDiff) pairs.push({ crown: a.vd > b.vd ? a : b, flint: a.vd > b.vd ? b : a, vdDiff: diff });
    }
  }
  pairs.sort((x, y) => y.vdDiff - x.vdDiff);
  return pairs;
}
export function sellmeierFromNdVd(nd, vd, name = 'CUSTOM') {
  const nFminusC = (nd - 1) / vd;
  const guessB = [nd * nd - 1, 0.2, 0.9];
  const glass = sellmeier(name, guessB, [0.006, 0.02, 100]);
  let scale = 1;
  for (let iter = 0; iter < 60; iter++) {
    const cur = refractiveIndex(glass, WAVELENGTHS.d);
    const err = cur - nd;
    if (Math.abs(err) < 1e-9) break;
    scale *= 1 - err * 0.8;
    glass.B[0] = guessB[0] * scale;
  }
  const disp = principalDispersion(glass);
  const ratio = nFminusC / Math.max(disp, 1e-9);
  glass.C[0] = clamp(0.006 * ratio, 0.001, 0.03);
  glass.C[1] = clamp(0.02 * ratio, 0.005, 0.08);
  for (let iter = 0; iter < 60; iter++) {
    const cur = refractiveIndex(glass, WAVELENGTHS.d);
    const err = cur - nd;
    if (Math.abs(err) < 1e-10) break;
    glass.B[0] *= 1 - err * 0.7;
  }
  glass.nominalNd = nd;
  glass.nominalVd = vd;
  return glass;
}
export function cauchyFromNdVd(nd, vd, name = 'CUSTOM_CAUCHY') {
  const nFminusC = (nd - 1) / vd;
  const invF = 1 / WAVELENGTHS.F ** 2;
  const invC = 1 / WAVELENGTHS.C ** 2;
  const B = nFminusC / (invF - invC);
  const A = nd - B / WAVELENGTHS.d ** 2;
  return cauchy(name, A, B, 0);
}
export function thermoOpticDnDt(glass, wavelengthUm = WAVELENGTHS.d) {
  const g = getGlass(glass);
  if (typeof g.dndt === 'number') return g.dndt;
  const nd = refractiveIndex(g, wavelengthUm);
  if (g.name === 'FUSED_SILICA' || g.name === 'FS') return 9.8e-6;
  if (g.name === 'CaF2' || g.name === 'CAF2') return -10.6e-6;
  if (g.name === 'PMMA' || g.name === 'Acrylic') return -105e-6;
  if (g.name === 'Polycarbonate' || g.name === 'PC') return -107e-6;
  if (nd > 1.8) return 8e-6;
  if (nd > 1.6) return 5e-6;
  return 3e-6;
}
export function indexAtTemperature(glass, wavelengthUm, tempC, refC = 20) {
  const n0 = refractiveIndex(glass, wavelengthUm);
  return n0 + thermoOpticDnDt(glass, wavelengthUm) * (tempC - refC);
}
export function criticalAngleDeg(n1, n2) {
  if (n1 <= n2) return 90;
  return (Math.asin(n2 / n1) * 180) / Math.PI;
}
export function brewsterAngleDeg(n1, n2) {
  return (Math.atan2(n2, n1) * 180) / Math.PI;
}
export function normalIncidenceReflectance(n1, n2) {
  return ((n1 - n2) / (n1 + n2)) ** 2;
}
export function opticalPathLength(geometricMm, glass, wavelengthUm = WAVELENGTHS.d) {
  return geometricMm * refractiveIndex(glass, wavelengthUm);
}
export function phaseDelayWaves(geometricMm, glass, wavelengthUm = WAVELENGTHS.d) {
  const opl = opticalPathLength(geometricMm, glass, wavelengthUm);
  return opl / (wavelengthUm / 1000);
}
export function dispersionCurve(glass, lamMin = 0.4, lamMax = 0.7, steps = 31) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const lam = lamMin + ((lamMax - lamMin) * i) / Math.max(1, steps - 1);
    pts.push({ wavelengthUm: lam, wavelengthNm: lam * 1000, n: refractiveIndex(glass, lam) });
  }
  return pts;
}
export function achromatPowerSplit(totalPower, glass1, glass2) {
  const v1 = abbeNumber(glass1);
  const v2 = abbeNumber(glass2);
  if (Math.abs(v1 - v2) < 1e-9) throw new RangeError('achromat needs different Abbe numbers');
  const phi1 = (totalPower * v1) / (v1 - v2);
  const phi2 = (-totalPower * v2) / (v1 - v2);
  return { phi1, phi2, f1: 1 / phi1, f2: 1 / phi2, v1, v2 };
}
export function secondarySpectrumEstimate(totalPower, glass1, glass2) {
  const p1 = partialDispersion(glass1);
  const p2 = partialDispersion(glass2);
  const v1 = abbeNumber(glass1);
  const v2 = abbeNumber(glass2);
  const f = 1 / totalPower;
  return (f * (p1 - p2)) / (v1 - v2);
}
export const STANDARD_WAVELENGTH_SETS = {
  visible: [WAVELENGTHS.F, WAVELENGTHS.d, WAVELENGTHS.C],
  photopic: [0.45, 0.55, 0.65],
  rgb: [0.65, 0.532, 0.45],
  nir: [0.85, 0.94, 1.064],
  uv: [0.365, 0.405, 0.436],
};
export function weightedIndex(glass, wavelengths, weights) {
  let s = 0;
  let w = 0;
  for (let i = 0; i < wavelengths.length; i++) {
    const wi = weights ? weights[i] : 1;
    s += wi * refractiveIndex(glass, wavelengths[i]);
    w += wi;
  }
  return s / w;
}
