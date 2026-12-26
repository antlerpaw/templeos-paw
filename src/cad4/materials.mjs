// Isotropic linear-elastic and thermal material models for CAD4.
import { zeroMatrix } from './linalg.mjs';

export class Material {
  constructor(props) {
    if (!props || typeof props !== 'object') throw new Error('material props required');
    this.name = props.name ?? 'custom';
    this.youngsModulus = props.youngsModulus ?? props.E;
    this.poissonRatio = props.poissonRatio ?? props.nu ?? 0.3;
    this.density = props.density ?? props.rho ?? 0;
    this.yieldStrength = props.yieldStrength ?? props.sigmaY ?? Infinity;
    this.ultimateStrength = props.ultimateStrength ?? Infinity;
    this.thermalConductivity = props.thermalConductivity ?? props.k ?? 0;
    this.specificHeat = props.specificHeat ?? props.cp ?? 0;
    this.thermalExpansion = props.thermalExpansion ?? props.alpha ?? 0;
    this.dampingRatio = props.dampingRatio ?? 0.01;
    this.validate();
  }
  validate() {
    if (!(this.youngsModulus > 0)) throw new Error(`${this.name}: E must be positive`);
    if (!(this.poissonRatio > -1 && this.poissonRatio < 0.5)) {
      throw new Error(`${this.name}: poisson ratio must be in (-1, 0.5)`);
    }
    if (this.density < 0) throw new Error(`${this.name}: density cannot be negative`);
    if (this.thermalConductivity < 0) throw new Error(`${this.name}: k cannot be negative`);
    if (this.specificHeat < 0) throw new Error(`${this.name}: cp cannot be negative`);
    return true;
  }
  get E() {
    return this.youngsModulus;
  }
  get nu() {
    return this.poissonRatio;
  }
  get rho() {
    return this.density;
  }
  get shearModulus() {
    return this.E / (2 * (1 + this.nu));
  }
  get bulkModulus() {
    return this.E / (3 * (1 - 2 * this.nu));
  }
  get lameLambda() {
    return (this.E * this.nu) / ((1 + this.nu) * (1 - 2 * this.nu));
  }
  get lameMu() {
    return this.shearModulus;
  }
  get pWaveSpeed() {
    if (!this.rho) return Infinity;
    return Math.sqrt((this.lameLambda + 2 * this.lameMu) / this.rho);
  }
  get sWaveSpeed() {
    if (!this.rho) return Infinity;
    return Math.sqrt(this.lameMu / this.rho);
  }
  get barWaveSpeed() {
    if (!this.rho) return Infinity;
    return Math.sqrt(this.E / this.rho);
  }
  get thermalDiffusivity() {
    if (!this.rho || !this.specificHeat) return 0;
    return this.thermalConductivity / (this.rho * this.specificHeat);
  }
  // Plane-stress constitutive matrix, Voigt order [xx, yy, xy] engineering shear.
  planeStressD() {
    const { E, nu } = this;
    const f = E / (1 - nu * nu);
    const d = zeroMatrix(3);
    d[0][0] = f;
    d[0][1] = f * nu;
    d[1][0] = f * nu;
    d[1][1] = f;
    d[2][2] = (f * (1 - nu)) / 2;
    return d;
  }
  planeStrainD() {
    const { E, nu } = this;
    const f = E / ((1 + nu) * (1 - 2 * nu));
    const d = zeroMatrix(3);
    d[0][0] = f * (1 - nu);
    d[0][1] = f * nu;
    d[1][0] = f * nu;
    d[1][1] = f * (1 - nu);
    d[2][2] = (f * (1 - 2 * nu)) / 2;
    return d;
  }
  axisymmetricD() {
    // Voigt order [rr, zz, theta, rz].
    const { E, nu } = this;
    const f = E / ((1 + nu) * (1 - 2 * nu));
    const d = zeroMatrix(4);
    const diag = f * (1 - nu);
    const off = f * nu;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) d[i][j] = i === j ? diag : off;
    }
    d[3][3] = (f * (1 - 2 * nu)) / 2;
    return d;
  }
  // 3D constitutive matrix, Voigt [xx, yy, zz, xy, yz, zx].
  solidD() {
    const lam = this.lameLambda;
    const mu = this.lameMu;
    const d = zeroMatrix(6);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) d[i][j] = i === j ? lam + 2 * mu : lam;
    }
    d[3][3] = mu;
    d[4][4] = mu;
    d[5][5] = mu;
    return d;
  }
  // Thermal conductivity tensor (isotropic, optionally scaled per axis).
  conductivityTensor(scale = [1, 1, 1]) {
    const k = this.thermalConductivity;
    return [
      Float64Array.from([k * scale[0], 0, 0]),
      Float64Array.from([0, k * scale[1], 0]),
      Float64Array.from([0, 0, k * scale[2]]),
    ];
  }
  // Stress from engineering strain vector for the requested model.
  stressFromStrain(strain, model = 'planeStress') {
    let d;
    if (model === 'planeStress') d = this.planeStressD();
    else if (model === 'planeStrain') d = this.planeStrainD();
    else if (model === 'solid') d = this.solidD();
    else if (model === 'axisymmetric') d = this.axisymmetricD();
    else throw new Error(`unknown constitutive model ${model}`);
    const out = new Float64Array(d.length);
    for (let i = 0; i < d.length; i++) {
      let s = 0;
      for (let j = 0; j < d.length; j++) s += d[i][j] * strain[j];
      out[i] = s;
    }
    return out;
  }
  // Thermal strain vector for a temperature change.
  thermalStrain(deltaT, model = 'solid') {
    const a = this.thermalExpansion * deltaT;
    if (model === 'planeStress' || model === 'planeStrain') {
      return Float64Array.from([a, a, 0]);
    }
    if (model === 'axisymmetric') return Float64Array.from([a, a, a, 0]);
    return Float64Array.from([a, a, a, 0, 0, 0]);
  }
  // Thermal stress if expansion is fully constrained.
  constrainedThermalStress(deltaT) {
    return (-this.E * this.thermalExpansion * deltaT) / (1 - 2 * this.nu);
  }
  safetyFactor(vonMisesStress) {
    if (!Number.isFinite(this.yieldStrength)) return Infinity;
    if (vonMisesStress === 0) return Infinity;
    return this.yieldStrength / Math.abs(vonMisesStress);
  }
  utilization(vonMisesStress) {
    if (!Number.isFinite(this.yieldStrength)) return 0;
    return Math.abs(vonMisesStress) / this.yieldStrength;
  }
  clone(overrides = {}) {
    return new Material({
      name: this.name,
      E: this.E,
      nu: this.nu,
      rho: this.rho,
      yieldStrength: this.yieldStrength,
      ultimateStrength: this.ultimateStrength,
      k: this.thermalConductivity,
      cp: this.specificHeat,
      alpha: this.thermalExpansion,
      dampingRatio: this.dampingRatio,
      ...overrides,
    });
  }
  toJSON() {
    return {
      name: this.name,
      youngsModulus: this.youngsModulus,
      poissonRatio: this.poissonRatio,
      density: this.density,
      yieldStrength: Number.isFinite(this.yieldStrength) ? this.yieldStrength : null,
      ultimateStrength: Number.isFinite(this.ultimateStrength) ? this.ultimateStrength : null,
      thermalConductivity: this.thermalConductivity,
      specificHeat: this.specificHeat,
      thermalExpansion: this.thermalExpansion,
      dampingRatio: this.dampingRatio,
    };
  }
  static fromJSON(obj) {
    return new Material({
      ...obj,
      yieldStrength: obj.yieldStrength ?? Infinity,
      ultimateStrength: obj.ultimateStrength ?? Infinity,
    });
  }
}
// SI units throughout: Pa, kg/m^3, W/(m K), J/(kg K), 1/K.
export const MATERIALS = Object.freeze({
  steel: new Material({
    name: 'steel', E: 210e9, nu: 0.3, rho: 7850, yieldStrength: 355e6,
    ultimateStrength: 510e6, k: 50, cp: 490, alpha: 12e-6,
  }),
  stainlessSteel: new Material({
    name: 'stainlessSteel', E: 193e9, nu: 0.3, rho: 8000, yieldStrength: 215e6,
    ultimateStrength: 505e6, k: 16, cp: 500, alpha: 17e-6,
  }),
  aluminum: new Material({
    name: 'aluminum', E: 69e9, nu: 0.33, rho: 2700, yieldStrength: 276e6,
    ultimateStrength: 310e6, k: 167, cp: 900, alpha: 23e-6,
  }),
  titanium: new Material({
    name: 'titanium', E: 114e9, nu: 0.34, rho: 4430, yieldStrength: 880e6,
    ultimateStrength: 950e6, k: 6.7, cp: 526, alpha: 8.6e-6,
  }),
  copper: new Material({
    name: 'copper', E: 117e9, nu: 0.34, rho: 8960, yieldStrength: 70e6,
    ultimateStrength: 220e6, k: 401, cp: 385, alpha: 17e-6,
  }),
  brass: new Material({
    name: 'brass', E: 97e9, nu: 0.34, rho: 8500, yieldStrength: 150e6,
    ultimateStrength: 340e6, k: 109, cp: 380, alpha: 19e-6,
  }),
  concrete: new Material({
    name: 'concrete', E: 30e9, nu: 0.2, rho: 2400, yieldStrength: 30e6,
    ultimateStrength: 38e6, k: 1.4, cp: 880, alpha: 10e-6,
  }),
  glass: new Material({
    name: 'glass', E: 70e9, nu: 0.22, rho: 2500, yieldStrength: 50e6,
    ultimateStrength: 50e6, k: 1.0, cp: 840, alpha: 9e-6,
  }),
  absPolymer: new Material({
    name: 'absPolymer', E: 2.3e9, nu: 0.35, rho: 1050, yieldStrength: 40e6,
    ultimateStrength: 45e6, k: 0.17, cp: 1400, alpha: 90e-6,
  }),
  oakWood: new Material({
    name: 'oakWood', E: 11e9, nu: 0.35, rho: 720, yieldStrength: 40e6,
    ultimateStrength: 55e6, k: 0.17, cp: 1700, alpha: 5e-6,
  }),
  castIron: new Material({
    name: 'castIron', E: 110e9, nu: 0.26, rho: 7200, yieldStrength: 250e6,
    ultimateStrength: 300e6, k: 52, cp: 460, alpha: 11e-6,
  }),
  magnesium: new Material({
    name: 'magnesium', E: 45e9, nu: 0.29, rho: 1740, yieldStrength: 160e6,
    ultimateStrength: 240e6, k: 156, cp: 1020, alpha: 26e-6,
  }),
});
export function getMaterial(nameOrMaterial) {
  if (nameOrMaterial instanceof Material) return nameOrMaterial;
  if (typeof nameOrMaterial === 'string') {
    const m = MATERIALS[nameOrMaterial];
    if (!m) throw new Error(`unknown material ${nameOrMaterial}`);
    return m;
  }
  if (nameOrMaterial && typeof nameOrMaterial === 'object') {
    return new Material(nameOrMaterial);
  }
  throw new Error('material must be a name, Material, or props object');
}
export function listMaterials() {
  return Object.keys(MATERIALS);
}
// Cross-section helpers for beam/truss elements.
export function rectangularSection(width, height) {
  if (!(width > 0 && height > 0)) throw new Error('section dimensions must be positive');
  const area = width * height;
  const iy = (height * width ** 3) / 12;
  const iz = (width * height ** 3) / 12;
  // Saint-Venant torsion constant approximation for a rectangle.
  const a = Math.max(width, height);
  const b = Math.min(width, height);
  const j = a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4)));
  return {
    type: 'rectangle', width, height, area, iy, iz, j,
    cy: width / 2, cz: height / 2,
    sectionModulusY: iy / (width / 2),
    sectionModulusZ: iz / (height / 2),
    radiusGyrationY: Math.sqrt(iy / area),
    radiusGyrationZ: Math.sqrt(iz / area),
  };
}
export function circularSection(diameter) {
  if (!(diameter > 0)) throw new Error('diameter must be positive');
  const r = diameter / 2;
  const area = Math.PI * r * r;
  const i = (Math.PI * diameter ** 4) / 64;
  return {
    type: 'circle', diameter, area, iy: i, iz: i, j: 2 * i,
    cy: r, cz: r,
    sectionModulusY: i / r,
    sectionModulusZ: i / r,
    radiusGyrationY: Math.sqrt(i / area),
    radiusGyrationZ: Math.sqrt(i / area),
  };
}
export function hollowCircularSection(outerDiameter, innerDiameter) {
  if (!(outerDiameter > innerDiameter && innerDiameter > 0)) {
    throw new Error('need outerDiameter > innerDiameter > 0');
  }
  const area = (Math.PI / 4) * (outerDiameter ** 2 - innerDiameter ** 2);
  const i = (Math.PI / 64) * (outerDiameter ** 4 - innerDiameter ** 4);
  const r = outerDiameter / 2;
  return {
    type: 'hollowCircle', outerDiameter, innerDiameter, area, iy: i, iz: i, j: 2 * i,
    cy: r, cz: r,
    sectionModulusY: i / r,
    sectionModulusZ: i / r,
    radiusGyrationY: Math.sqrt(i / area),
    radiusGyrationZ: Math.sqrt(i / area),
  };
}
export function iBeamSection(height, flangeWidth, flangeThick, webThick) {
  const dims = [height, flangeWidth, flangeThick, webThick];
  if (dims.some((d) => !(d > 0))) throw new Error('I-beam dimensions must be positive');
  const webHeight = height - 2 * flangeThick;
  if (webHeight <= 0) throw new Error('flanges thicker than beam height');
  const area = 2 * flangeWidth * flangeThick + webHeight * webThick;
  const iz = (flangeWidth * height ** 3
    - (flangeWidth - webThick) * webHeight ** 3) / 12;
  const iy = (2 * flangeThick * flangeWidth ** 3 + webHeight * webThick ** 3) / 12;
  const j = (2 * flangeWidth * flangeThick ** 3 + webHeight * webThick ** 3) / 3;
  return {
    type: 'iBeam', height, flangeWidth, flangeThick, webThick, area, iy, iz, j,
    cy: flangeWidth / 2, cz: height / 2,
    sectionModulusY: iy / (flangeWidth / 2),
    sectionModulusZ: iz / (height / 2),
    radiusGyrationY: Math.sqrt(iy / area),
    radiusGyrationZ: Math.sqrt(iz / area),
  };
}
// Failure criteria on a principal-stress triple.
export function vonMisesFromPrincipals(s1, s2, s3 = 0) {
  const a = (s1 - s2) ** 2;
  const b = (s2 - s3) ** 2;
  const c = (s3 - s1) ** 2;
  return Math.sqrt(0.5 * (a + b + c));
}
export function trescaFromPrincipals(s1, s2, s3 = 0) {
  return Math.max(Math.abs(s1 - s2), Math.abs(s2 - s3), Math.abs(s3 - s1));
}
export function hydrostaticStress(s1, s2, s3 = 0) {
  return (s1 + s2 + s3) / 3;
}
export function deviatoricStress(s1, s2, s3 = 0) {
  const p = hydrostaticStress(s1, s2, s3);
  return [s1 - p, s2 - p, s3 - p];
}
export function stressTriaxiality(s1, s2, s3 = 0) {
  const vm = vonMisesFromPrincipals(s1, s2, s3);
  if (vm === 0) return 0;
  return hydrostaticStress(s1, s2, s3) / vm;
}
// Rank materials by specific stiffness / strength for lightweight design.
export function rankMaterialsBy(metric) {
  const entries = Object.values(MATERIALS).map((m) => {
    let value;
    if (metric === 'specificStiffness') value = m.E / m.rho;
    else if (metric === 'specificStrength') value = m.yieldStrength / m.rho;
    else if (metric === 'thermalDiffusivity') value = m.thermalDiffusivity;
    else if (metric === 'conductivity') value = m.thermalConductivity;
    else throw new Error(`unknown ranking metric ${metric}`);
    return { name: m.name, value };
  });
  entries.sort((a, b) => b.value - a.value);
  return entries;
}
