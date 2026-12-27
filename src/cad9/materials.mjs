// Material models in SI units: Pa, kg/m^3, 1/K. EC-like design values.
export const STEEL_GRADES = {
  S235: { fy: 235e6, fu: 360e6 },
  S275: { fy: 275e6, fu: 430e6 },
  S355: { fy: 355e6, fu: 510e6 },
  S420: { fy: 420e6, fu: 520e6 },
  S460: { fy: 460e6, fu: 540e6 },
  S690: { fy: 690e6, fu: 770e6 },
};
export function steelGrade(name = "S355", thickness = 0.016) {
  const base = STEEL_GRADES[name];
  if (!base) throw new Error(`unknown steel grade ${name}`);
  let fy = base.fy;
  if (thickness > 0.04) fy *= 0.94;
  else if (thickness > 0.025) fy *= 0.97;
  return {
    kind: "steel",
    name,
    E: 210e9,
    G: 210e9 / (2 * 1.3),
    nu: 0.3,
    density: 7850,
    alphaT: 12e-6,
    fy,
    fu: base.fu,
    gammaM0: 1.0,
    gammaM1: 1.0,
    gammaM2: 1.25,
  };
}
export const CONCRETE_CLASSES = {
  "C12/15": 12,
  "C16/20": 16,
  "C20/25": 20,
  "C25/30": 25,
  "C30/37": 30,
  "C35/45": 35,
  "C40/50": 40,
  "C45/55": 45,
  "C50/60": 50,
  "C55/67": 55,
  "C60/75": 60,
  "C70/85": 70,
  "C80/95": 80,
  "C90/105": 90,
};
export function concreteClass(name = "C30/37") {
  const fckMPa = CONCRETE_CLASSES[name];
  if (!fckMPa) throw new Error(`unknown concrete class ${name}`);
  const fcmMPa = fckMPa + 8;
  const fctmMPa =
    fckMPa <= 50
      ? 0.3 * Math.pow(fckMPa, 2 / 3)
      : 2.12 * Math.log(1 + fcmMPa / 10);
  const ecmMPa = 22000 * Math.pow(fcmMPa / 10, 0.3);
  const epsC1 = Math.min(0.7 * Math.pow(fcmMPa, 0.31), 2.8) / 1000;
  const epsCu1 = fckMPa < 50 ? 3.5 / 1000 : (2.8 + 27 * Math.pow((98 - fcmMPa) / 100, 4)) / 1000;
  const epsC2 = fckMPa < 50 ? 2.0 / 1000 : (2.0 + 0.085 * Math.pow(fckMPa - 50, 0.53)) / 1000;
  const epsCu2 = fckMPa < 50 ? 3.5 / 1000 : (2.6 + 35 * Math.pow((90 - fckMPa) / 100, 4)) / 1000;
  const nExp = fckMPa < 50 ? 2.0 : 1.4 + 23.4 * Math.pow((90 - fckMPa) / 100, 4);
  return {
    kind: "concrete",
    name,
    fck: fckMPa * 1e6,
    fcm: fcmMPa * 1e6,
    fctm: fctmMPa * 1e6,
    fctk005: 0.7 * fctmMPa * 1e6,
    fctk095: 1.3 * fctmMPa * 1e6,
    Ecm: ecmMPa * 1e6,
    E: ecmMPa * 1e6,
    nu: 0.2,
    density: 2500,
    alphaT: 10e-6,
    epsC1,
    epsCu1,
    epsC2,
    epsCu2,
    nExp,
    gammaC: 1.5,
    alphaCc: 0.85,
    alphaCt: 1.0,
  };
}
export function concreteDesignStrength(mat) {
  return (mat.alphaCc * mat.fck) / mat.gammaC;
}
export function concreteTensileDesign(mat) {
  return (mat.alphaCt * mat.fctk005) / mat.gammaC;
}
// EC2 parabola-rectangle stress-strain law, compression positive strain.
export function concreteStress(mat, eps) {
  const fcd = concreteDesignStrength(mat);
  if (eps <= 0) {
    const fctd = concreteTensileDesign(mat);
    return Math.max(mat.Ecm * eps, -fctd);
  }
  if (eps >= mat.epsCu2) return eps > mat.epsCu2 * 1.0001 ? 0 : fcd;
  if (eps >= mat.epsC2) return fcd;
  const ratio = eps / mat.epsC2;
  return fcd * (1 - Math.pow(1 - ratio, mat.nExp));
}
// EC2 mean stress-strain curve (nonlinear analysis), compression positive.
export function concreteMeanStress(mat, eps) {
  if (eps <= 0) return mat.Ecm * eps;
  const eta = eps / mat.epsC1;
  const k = (1.05 * mat.Ecm * mat.epsC1) / mat.fcm;
  if (eta > 1 && eps > mat.epsCu1) return 0;
  const denom = 1 + (k - 2) * eta;
  if (denom <= 0) return 0;
  return (mat.fcm * (k * eta - eta * eta)) / denom;
}
// Creep coefficient phi(t,t0), EC2 Annex B simplified for RH and member size.
export function creepCoefficient(mat, opts = {}) {
  const t = opts.tDays ?? 36500;
  const t0 = opts.t0Days ?? 28;
  const rh = opts.rh ?? 70;
  const h0 = opts.h0mm ?? 200;
  if (t <= t0) return 0;
  const fcmMPa = mat.fcm / 1e6;
  const alpha1 = Math.pow(35 / fcmMPa, 0.7);
  const alpha2 = Math.pow(35 / fcmMPa, 0.2);
  const alpha3 = Math.pow(35 / fcmMPa, 0.5);
  let phiRH;
  if (fcmMPa <= 35) phiRH = 1 + (1 - rh / 100) / (0.1 * Math.cbrt(h0));
  else
    phiRH =
      (1 + ((1 - rh / 100) / (0.1 * Math.cbrt(h0))) * alpha1) * alpha2;
  const betaFcm = 16.8 / Math.sqrt(fcmMPa);
  const betaT0 = 1 / (0.1 + Math.pow(t0, 0.2));
  const phi0 = phiRH * betaFcm * betaT0;
  const betaH = Math.min(
    1.5 * (1 + Math.pow(0.012 * rh, 18)) * h0 + 250 * alpha3,
    1500 * alpha3,
  );
  const betaC = Math.pow((t - t0) / (betaH + t - t0), 0.3);
  return phi0 * betaC;
}
export function effectiveModulus(mat, phi) {
  return mat.Ecm / (1 + phi);
}
// Drying + autogenous shrinkage strain (negative = shortening), EC2 3.1.4.
export function shrinkageStrain(mat, opts = {}) {
  const t = opts.tDays ?? 36500;
  const ts = opts.tsDays ?? 7;
  const rh = opts.rh ?? 70;
  const h0 = opts.h0mm ?? 200;
  const cement = opts.cement ?? "N";
  const fcmMPa = mat.fcm / 1e6;
  const fckMPa = mat.fck / 1e6;
  const alphaDs1 = cement === "S" ? 3 : cement === "R" ? 6 : 4;
  const alphaDs2 = cement === "S" ? 0.13 : cement === "R" ? 0.11 : 0.12;
  const betaRH = 1.55 * (1 - Math.pow(rh / 100, 3));
  const epsCd0 =
    0.85 *
    ((220 + 110 * alphaDs1) *
      Math.exp((-alphaDs2 * fcmMPa) / 10) *
      1e-6) *
    betaRH;
  const khTable = [
    [100, 1.0],
    [200, 0.85],
    [300, 0.75],
    [500, 0.7],
  ];
  let kh = 0.7;
  for (let i = 0; i < khTable.length; i++) {
    if (h0 <= khTable[i][0]) {
      if (i === 0) kh = khTable[0][1];
      else {
        const [hA, kA] = khTable[i - 1];
        const [hB, kB] = khTable[i];
        kh = kA + ((kB - kA) * (h0 - hA)) / (hB - hA);
      }
      break;
    }
  }
  const betaDs =
    t <= ts ? 0 : (t - ts) / (t - ts + 0.04 * Math.sqrt(Math.pow(h0, 3)));
  const epsCd = betaDs * kh * epsCd0;
  const epsCaInf = 2.5 * (fckMPa - 10) * 1e-6;
  const betaAs = 1 - Math.exp(-0.2 * Math.sqrt(t));
  const epsCa = betaAs * epsCaInf;
  return -(epsCd + epsCa);
}
export function rebarSteel(name = "B500B") {
  const grades = {
    B400: 400e6,
    B500A: 500e6,
    B500B: 500e6,
    B500C: 500e6,
    B600: 600e6,
  };
  const fyk = grades[name];
  if (!fyk) throw new Error(`unknown rebar grade ${name}`);
  return {
    kind: "rebar",
    name,
    E: 200e9,
    density: 7850,
    fyk,
    fyd: fyk / 1.15,
    gammaS: 1.15,
    epsUd: 0.045,
    k: name === "B500C" ? 1.15 : 1.08,
  };
}
export function rebarStress(mat, eps) {
  const limit = mat.fyd;
  const s = mat.E * eps;
  if (Math.abs(eps) > mat.epsUd) return 0;
  return Math.max(-limit, Math.min(limit, s));
}
export const TIMBER_CLASSES = {
  C14: { fmK: 14, ft0K: 8, fc0K: 16, fvK: 3.0, e0Mean: 7.0, rhoK: 290 },
  C16: { fmK: 16, ft0K: 10, fc0K: 17, fvK: 3.2, e0Mean: 8.0, rhoK: 310 },
  C18: { fmK: 18, ft0K: 11, fc0K: 18, fvK: 3.4, e0Mean: 9.0, rhoK: 320 },
  C20: { fmK: 20, ft0K: 12, fc0K: 19, fvK: 3.6, e0Mean: 9.5, rhoK: 330 },
  C22: { fmK: 22, ft0K: 13, fc0K: 20, fvK: 3.8, e0Mean: 10.0, rhoK: 340 },
  C24: { fmK: 24, ft0K: 14, fc0K: 21, fvK: 4.0, e0Mean: 11.0, rhoK: 350 },
  C27: { fmK: 27, ft0K: 16, fc0K: 22, fvK: 4.0, e0Mean: 11.5, rhoK: 370 },
  C30: { fmK: 30, ft0K: 18, fc0K: 23, fvK: 4.0, e0Mean: 12.0, rhoK: 380 },
  C35: { fmK: 35, ft0K: 21, fc0K: 25, fvK: 4.0, e0Mean: 13.0, rhoK: 400 },
  C40: { fmK: 40, ft0K: 24, fc0K: 26, fvK: 4.0, e0Mean: 14.0, rhoK: 420 },
  GL24h: { fmK: 24, ft0K: 19.2, fc0K: 24, fvK: 3.5, e0Mean: 11.5, rhoK: 385 },
  GL28h: { fmK: 28, ft0K: 22.4, fc0K: 28, fvK: 3.5, e0Mean: 12.6, rhoK: 425 },
  GL32h: { fmK: 32, ft0K: 25.6, fc0K: 32, fvK: 3.5, e0Mean: 13.7, rhoK: 440 },
  GL24c: { fmK: 24, ft0K: 17, fc0K: 21, fvK: 3.5, e0Mean: 11.0, rhoK: 365 },
  GL28c: { fmK: 28, ft0K: 19.5, fc0K: 24, fvK: 3.5, e0Mean: 12.0, rhoK: 390 },
  GL32c: { fmK: 32, ft0K: 22.5, fc0K: 24.5, fvK: 3.5, e0Mean: 13.0, rhoK: 410 },
  D30: { fmK: 30, ft0K: 18, fc0K: 23, fvK: 4.0, e0Mean: 11.0, rhoK: 530 },
  D40: { fmK: 40, ft0K: 24, fc0K: 26, fvK: 4.0, e0Mean: 13.0, rhoK: 590 },
  D50: { fmK: 50, ft0K: 30, fc0K: 29, fvK: 4.0, e0Mean: 14.0, rhoK: 650 },
};
export function timberClass(name = "C24") {
  const base = TIMBER_CLASSES[name];
  if (!base) throw new Error(`unknown timber class ${name}`);
  const glulam = name.startsWith("GL");
  return {
    kind: "timber",
    name,
    glulam,
    fmK: base.fmK * 1e6,
    ft0K: base.ft0K * 1e6,
    ft90K: 0.4e6,
    fc0K: base.fc0K * 1e6,
    fc90K: (glulam ? 2.5 : 2.2) * 1e6,
    fvK: base.fvK * 1e6,
    E: base.e0Mean * 1e9,
    E0Mean: base.e0Mean * 1e9,
    E005: base.e0Mean * 1e9 * (2 / 3),
    E90Mean: base.e0Mean * 1e9 / 30,
    GMean: base.e0Mean * 1e9 / 16,
    rhoK: base.rhoK,
    density: base.rhoK * 1.2,
    gammaM: glulam ? 1.25 : 1.3,
    alphaT: 5e-6,
  };
}
// EC5 kmod by load duration class and service class.
export function timberKmod(duration = "medium", serviceClass = 1) {
  const table = {
    permanent: [0.6, 0.6, 0.5],
    long: [0.7, 0.7, 0.55],
    medium: [0.8, 0.8, 0.65],
    short: [0.9, 0.9, 0.7],
    instantaneous: [1.1, 1.1, 0.9],
  };
  const row = table[duration];
  if (!row) throw new Error(`unknown load duration ${duration}`);
  return row[Math.min(3, Math.max(1, serviceClass)) - 1];
}
export function timberKdef(serviceClass = 1) {
  return [0.6, 0.8, 2.0][Math.min(3, Math.max(1, serviceClass)) - 1];
}
export function timberDesignStrength(mat, charValue, opts = {}) {
  const kmod = timberKmod(opts.duration ?? "medium", opts.serviceClass ?? 1);
  return (kmod * charValue) / mat.gammaM;
}
export function aluminiumAlloy(name = "6082-T6") {
  const alloys = {
    "6060-T6": { f0: 160e6, fu: 200e6 },
    "6063-T6": { f0: 170e6, fu: 215e6 },
    "6082-T6": { f0: 260e6, fu: 310e6 },
    "5083-H111": { f0: 125e6, fu: 270e6 },
    "7020-T6": { f0: 290e6, fu: 350e6 },
  };
  const base = alloys[name];
  if (!base) throw new Error(`unknown aluminium alloy ${name}`);
  return {
    kind: "aluminium",
    name,
    E: 70000e6,
    G: 27000e6,
    nu: 0.3,
    density: 2700,
    alphaT: 23e-6,
    f0: base.f0,
    fu: base.fu,
    gammaM1: 1.1,
    gammaM2: 1.25,
  };
}
export function masonryUnit(fb = 15e6, mortar = "M5") {
  const mortarFm = { M1: 1e6, M2: 2.5e6, M5: 5e6, M10: 10e6, M15: 15e6, M20: 20e6 };
  const fm = mortarFm[mortar];
  if (!fm) throw new Error(`unknown mortar ${mortar}`);
  const fk = 0.55 * Math.pow(fb / 1e6, 0.7) * Math.pow(fm / 1e6, 0.3) * 1e6;
  return {
    kind: "masonry",
    fb,
    fm,
    fk,
    E: 1000 * fk,
    density: 1800,
    gammaM: 2.0,
    alphaT: 6e-6,
  };
}
export function soilMaterial(opts = {}) {
  return {
    kind: "soil",
    phiDeg: opts.phiDeg ?? 30,
    cohesion: opts.cohesion ?? 0,
    density: opts.density ?? 1800,
    unitWeight: (opts.density ?? 1800) * 9.81,
    E: opts.E ?? 30e6,
    nu: opts.nu ?? 0.3,
    ks: opts.ks ?? 30e6,
  };
}
export function materialByName(name) {
  if (STEEL_GRADES[name]) return steelGrade(name);
  if (CONCRETE_CLASSES[name]) return concreteClass(name);
  if (TIMBER_CLASSES[name]) return timberClass(name);
  if (name.startsWith("B5") || name.startsWith("B4") || name.startsWith("B6"))
    return rebarSteel(name);
  throw new Error(`cannot resolve material ${name}`);
}
export function thermalStrain(mat, deltaT) {
  return mat.alphaT * deltaT;
}
export function selfWeightPerLength(mat, area) {
  return mat.density * area * 9.81;
}
