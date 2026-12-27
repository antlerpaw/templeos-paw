// Member design checks, EC-like: steel (EC3), concrete (EC2), timber (EC5),
// foundations (EC7-like) and simple connections. Forces in N, moments in Nm.
import {
  concreteDesignStrength,
  timberKmod,
  timberKdef,
} from "./materials.mjs";
import { classifyISection } from "./sections.mjs";

const clamp01 = (v) => Math.max(0, Math.min(1, v));
// ---------- Steel ----------
export const BUCKLING_CURVES = {
  a0: 0.13,
  a: 0.21,
  b: 0.34,
  c: 0.49,
  d: 0.76,
};
export function bucklingReduction(lambdaBar, curve = "b") {
  const alpha = BUCKLING_CURVES[curve];
  if (alpha === undefined) throw new Error(`unknown buckling curve ${curve}`);
  if (lambdaBar <= 0.2) return 1;
  const phi = 0.5 * (1 + alpha * (lambdaBar - 0.2) + lambdaBar * lambdaBar);
  const chi = 1 / (phi + Math.sqrt(Math.max(phi * phi - lambdaBar * lambdaBar, 0)));
  return Math.min(1, chi);
}
export function steelCurveFor(sec, axis = "y", fy = 355e6) {
  if (sec.kind === "chs" || sec.kind === "rhs") return fy > 460e6 ? "a" : "a";
  const hOverB = sec.h / sec.b;
  const tf = sec.tf ?? 0.02;
  if (hOverB > 1.2) {
    if (tf <= 0.04) return axis === "y" ? "a" : "b";
    return axis === "y" ? "b" : "c";
  }
  if (tf <= 0.1) return axis === "y" ? "b" : "c";
  return axis === "y" ? "d" : "d";
}
export function steelTensionResistance(sec, mat, opts = {}) {
  const gammaM0 = opts.gammaM0 ?? mat.gammaM0 ?? 1.0;
  const gammaM2 = opts.gammaM2 ?? mat.gammaM2 ?? 1.25;
  const nPlRd = (sec.A * mat.fy) / gammaM0;
  let nURd = Infinity;
  if (opts.aNet) nURd = (0.9 * opts.aNet * mat.fu) / gammaM2;
  return { nPlRd, nURd, nRd: Math.min(nPlRd, nURd) };
}
export function steelCompressionResistance(sec, mat, opts = {}) {
  const gammaM1 = opts.gammaM1 ?? mat.gammaM1 ?? 1.0;
  const cls = sec.tf ? classifyISection(sec, mat.fy, { compression: 1 }).class : 2;
  const aEff = cls === 4 ? sec.A * (opts.effectiveRatio ?? 0.85) : sec.A;
  const nRk = aEff * mat.fy;
  const results = {};
  for (const axis of ["y", "z"]) {
    const length = axis === "y" ? (opts.lCrY ?? opts.lCr ?? 1) : (opts.lCrZ ?? opts.lCr ?? 1);
    const radius = axis === "y" ? sec.rx : sec.ry;
    const lambda = length / radius;
    const lambda1 = Math.PI * Math.sqrt(mat.E / mat.fy);
    const lambdaBar = lambda / lambda1;
    const curve = opts.curve ?? steelCurveFor(sec, axis === "y" ? "y" : "z", mat.fy);
    const chi = bucklingReduction(lambdaBar, curve);
    results[axis] = {
      length,
      lambda,
      lambdaBar,
      curve,
      chi,
      nBRd: (chi * nRk) / gammaM1,
    };
  }
  const governing = results.y.nBRd < results.z.nBRd ? "y" : "z";
  return {
    nRk,
    sectionClass: cls,
    axes: results,
    governingAxis: governing,
    nBRd: results[governing].nBRd,
    squashLoad: (sec.A * mat.fy) / gammaM1,
  };
}
export function eulerBucklingLoad(E, I, lCr) {
  return (Math.PI * Math.PI * E * I) / (lCr * lCr);
}
export function steelBendingResistance(sec, mat, opts = {}) {
  const gammaM0 = opts.gammaM0 ?? mat.gammaM0 ?? 1.0;
  const cls = sec.tf ? classifyISection(sec, mat.fy).class : 2;
  const w = cls <= 2 ? sec.WplX : sec.Wx;
  const mCRd = (w * mat.fy) / gammaM0;
  return { mCRd, sectionClass: cls, modulusUsed: w };
}
// Elastic critical moment for lateral-torsional buckling (uniform moment,
// fork supports), with moment gradient factor C1.
export function criticalMomentLTB(sec, mat, length, opts = {}) {
  const c1 = opts.c1 ?? 1.0;
  const kz = opts.kz ?? 1.0;
  const kw = opts.kw ?? 1.0;
  const zg = opts.zg ?? 0;
  const E = mat.E;
  const G = mat.G;
  const term1 = (kz / kw) * (kz / kw) * (sec.Cw / sec.Iy);
  const term2 = (Math.pow(kz * length, 2) * G * sec.J) / (Math.PI * Math.PI * E * sec.Iy);
  const inner = Math.sqrt(term1 + term2 + Math.pow(0.5 * zg, 2)) - 0.5 * zg;
  const mCr =
    ((c1 * Math.PI * Math.PI * E * sec.Iy) / Math.pow(kz * length, 2)) * inner;
  return mCr;
}
export function momentGradientFactor(m1, m2, opts = {}) {
  if (opts.uniformLoad) return 1.13;
  if (opts.pointLoadMid) return 1.35;
  const psi = m2 === 0 ? 0 : m1 / m2;
  const psiClamped = Math.max(-1, Math.min(1, psi));
  return Math.min(2.7, 1.88 - 1.4 * psiClamped + 0.52 * psiClamped * psiClamped);
}
export function steelLTBResistance(sec, mat, length, opts = {}) {
  const gammaM1 = opts.gammaM1 ?? mat.gammaM1 ?? 1.0;
  const cls = sec.tf ? classifyISection(sec, mat.fy).class : 2;
  const w = cls <= 2 ? sec.WplX : sec.Wx;
  const mCr = criticalMomentLTB(sec, mat, length, opts);
  const lambdaLT = Math.sqrt((w * mat.fy) / mCr);
  const lambdaLT0 = opts.rolled ? 0.4 : 0.2;
  const beta = opts.rolled ? 0.75 : 1.0;
  const alphaLT = opts.rolled ? 0.34 : 0.49;
  let chiLT;
  if (lambdaLT <= lambdaLT0) chiLT = 1;
  else {
    const phi =
      0.5 * (1 + alphaLT * (lambdaLT - lambdaLT0) + beta * lambdaLT * lambdaLT);
    chiLT =
      1 /
      (phi + Math.sqrt(Math.max(phi * phi - beta * lambdaLT * lambdaLT, 0)));
    chiLT = Math.min(1, 1 / (lambdaLT * lambdaLT), chiLT);
  }
  const f = opts.momentShapeFactor ?? 1;
  const chiLTMod = Math.min(1, chiLT / f);
  return {
    mCr,
    lambdaLT,
    chiLT,
    chiLTMod,
    mBRd: (chiLTMod * w * mat.fy) / gammaM1,
  };
}
export function steelShearResistance(sec, mat, opts = {}) {
  const gammaM0 = opts.gammaM0 ?? mat.gammaM0 ?? 1.0;
  const av = opts.axis === "y" ? sec.AvY : sec.AvZ;
  const vPlRd = (av * mat.fy) / (Math.sqrt(3) * gammaM0);
  let webBuckling = null;
  if (sec.tw && sec.h) {
    const hw = sec.h - 2 * (sec.tf ?? 0);
    const eta = mat.fy <= 460e6 ? 1.2 : 1.0;
    const eps = Math.sqrt(235e6 / mat.fy);
    const limit = (72 * eps) / eta;
    webBuckling = {
      hwOverTw: hw / sec.tw,
      limit,
      checkRequired: hw / sec.tw > limit,
    };
  }
  return { vPlRd, av, webBuckling };
}
export function steelTorsionResistance(sec, mat) {
  const gammaM0 = mat.gammaM0 ?? 1.0;
  const tauRd = mat.fy / (Math.sqrt(3) * gammaM0);
  let wT;
  if (sec.kind === "chs") wT = 2 * sec.Wx;
  else if (sec.kind === "rhs") {
    const am = (sec.b - sec.t) * (sec.h - sec.t);
    wT = 2 * am * sec.t;
  } else wT = sec.J / Math.max(sec.tf ?? 0.01, sec.tw ?? 0.01);
  return { tRd: wT * tauRd, wT, tauRd };
}
// EC3 6.3.3 interaction for combined compression + bending (simplified k).
export function steelCombinedCheck(sec, mat, forces, opts = {}) {
  const nEd = Math.max(0, -(forces.N ?? 0));
  const myEd = Math.abs(forces.My ?? forces.M ?? 0);
  const mzEd = Math.abs(forces.Mz ?? 0);
  const comp = steelCompressionResistance(sec, mat, opts);
  const ltb = steelLTBResistance(sec, mat, opts.lLT ?? opts.lCr ?? 1, opts);
  const gammaM1 = mat.gammaM1 ?? 1.0;
  const nRk = sec.A * mat.fy;
  const myRk = sec.WplX * mat.fy;
  const mzRk = sec.WplY * mat.fy;
  const lambdaY = comp.axes.y.lambdaBar;
  const lambdaZ = comp.axes.z.lambdaBar;
  const cmy = opts.cmy ?? 0.9;
  const cmz = opts.cmz ?? 0.9;
  const nRatioY = nEd / ((comp.axes.y.chi * nRk) / gammaM1);
  const nRatioZ = nEd / ((comp.axes.z.chi * nRk) / gammaM1);
  const kyy = Math.min(
    cmy * (1 + (lambdaY - 0.2) * nRatioY),
    cmy * (1 + 0.8 * nRatioY),
  );
  const kzz = Math.min(
    cmz * (1 + (2 * lambdaZ - 0.6) * nRatioZ),
    cmz * (1 + 1.4 * nRatioZ),
  );
  const kyz = 0.6 * kzz;
  const kzy = Math.max(0.6, 1 - (0.1 * lambdaZ * nEd) / ((comp.axes.z.chi * nRk) / gammaM1));
  const eqY =
    nRatioY +
    (kyy * myEd) / ((ltb.chiLTMod * myRk) / gammaM1) +
    (kyz * mzEd) / (mzRk / gammaM1);
  const eqZ =
    nRatioZ +
    (kzy * myEd) / ((ltb.chiLTMod * myRk) / gammaM1) +
    (kzz * mzEd) / (mzRk / gammaM1);
  return {
    utilisation: Math.max(eqY, eqZ),
    eqY,
    eqZ,
    kyy,
    kzz,
    kyz,
    kzy,
    compression: comp,
    ltb,
  };
}
export function steelMemberCheck(sec, mat, forces, opts = {}) {
  const checks = {};
  const N = forces.N ?? 0;
  if (N >= 0) {
    const t = steelTensionResistance(sec, mat, opts);
    checks.tension = { utilisation: N / t.nRd, resistance: t.nRd };
  } else {
    const c = steelCompressionResistance(sec, mat, opts);
    checks.compression = { utilisation: -N / c.nBRd, resistance: c.nBRd, detail: c };
  }
  const M = Math.abs(forces.M ?? forces.My ?? 0);
  if (M > 0) {
    const b = steelBendingResistance(sec, mat, opts);
    checks.bending = { utilisation: M / b.mCRd, resistance: b.mCRd };
    if (opts.lLT) {
      const ltb = steelLTBResistance(sec, mat, opts.lLT, opts);
      checks.ltb = { utilisation: M / ltb.mBRd, resistance: ltb.mBRd, detail: ltb };
    }
  }
  const V = Math.abs(forces.V ?? 0);
  if (V > 0) {
    const s = steelShearResistance(sec, mat, opts);
    checks.shear = { utilisation: V / s.vPlRd, resistance: s.vPlRd };
    if (checks.bending && V > 0.5 * s.vPlRd) {
      const rho = Math.pow((2 * V) / s.vPlRd - 1, 2);
      const reducedFy = (1 - rho) * mat.fy;
      const mReduced = sec.WplX * reducedFy;
      checks.bendingShear = { utilisation: M / mReduced, resistance: mReduced, rho };
    }
  }
  if (N < 0 && M > 0) {
    const comb = steelCombinedCheck(sec, mat, forces, opts);
    checks.combined = { utilisation: comb.utilisation, detail: comb };
  }
  const governing = Object.entries(checks).reduce(
    (best, [name, c]) => (c.utilisation > best.utilisation ? { name, ...c } : best),
    { name: "none", utilisation: 0 },
  );
  return { checks, governing, ok: governing.utilisation <= 1 };
}
// ---------- Reinforced concrete ----------
export function barArea(diameter, count = 1) {
  return count * (Math.PI * diameter * diameter) / 4;
}
export function rcBeamFlexure(sec, concrete, rebar, opts = {}) {
  const b = opts.b ?? sec.b;
  const h = opts.h ?? sec.h;
  const cover = opts.cover ?? sec.cover ?? 0.035;
  const linkDia = opts.linkDia ?? 0.008;
  const barDia = opts.barDia ?? 0.02;
  const d = h - cover - linkDia - barDia / 2;
  const fcd = concreteDesignStrength(concrete);
  const fyd = rebar.fyd;
  const asMin = Math.max(
    (0.26 * (concrete.fctm / rebar.fyk) * b * d),
    0.0013 * b * d,
  );
  const asMax = 0.04 * b * h;
  function capacity(asTension, asCompression = 0, dPrime = cover + linkDia + barDia / 2) {
    const lambda = concrete.fck <= 50e6 ? 0.8 : 0.8 - (concrete.fck / 1e6 - 50) / 400;
    const eta = concrete.fck <= 50e6 ? 1.0 : 1.0 - (concrete.fck / 1e6 - 50) / 200;
    let x =
      (asTension * fyd - asCompression * fyd) / (lambda * eta * fcd * b);
    x = Math.max(x, 0.001);
    const z = d - (lambda * x) / 2;
    const mRd = eta * fcd * b * lambda * x * z + asCompression * fyd * (d - dPrime);
    const epsSteel = (concrete.epsCu2 * (d - x)) / x;
    return { mRd, x, z, xOverD: x / d, epsSteel, ductile: x / d <= 0.45 };
  }
  function requiredSteel(mEd) {
    const k = mEd / (b * d * d * fcd);
    const kPrime = opts.kPrime ?? 0.167;
    if (k <= kPrime) {
      const xi = 1 - Math.sqrt(Math.max(0, 1 - 2 * k));
      const z = d * (1 - xi / 2);
      const as = mEd / (fyd * z);
      return { as: Math.max(as, asMin), z, k, doublyReinforced: false };
    }
    const xiPrime = 1 - Math.sqrt(Math.max(0, 1 - 2 * kPrime));
    const zPrime = d * (1 - xiPrime / 2);
    const dPrime = cover + linkDia + barDia / 2;
    const asComp = ((k - kPrime) * fcd * b * d * d) / (fyd * (d - dPrime));
    const asTens = (kPrime * fcd * b * d * d) / (fyd * zPrime) + asComp;
    return { as: asTens, asCompression: asComp, z: zPrime, k, doublyReinforced: true };
  }
  return { d, fcd, fyd, asMin, asMax, capacity, requiredSteel };
}
export function rcBeamShear(sec, concrete, rebar, opts = {}) {
  const bw = opts.bw ?? sec.bw ?? sec.b;
  const d = opts.d ?? sec.h - 0.05;
  const fcd = concreteDesignStrength(concrete);
  const nu1 = 0.6 * (1 - concrete.fck / (250e6));
  const alphaCw = 1;
  const thetaDeg = opts.thetaDeg ?? 21.8;
  const theta = (thetaDeg * Math.PI) / 180;
  const cotTheta = 1 / Math.tan(theta);
  const vRdMax =
    (alphaCw * bw * (0.9 * d) * nu1 * fcd) / (cotTheta + Math.tan(theta));
  const k = Math.min(2, 1 + Math.sqrt(200 / (d * 1000)));
  const rhoL = Math.min(0.02, (opts.asLongitudinal ?? 0.001) / (bw * d));
  const vRdC =
    Math.max(
      (0.18 / concrete.gammaC) * k * Math.pow(100 * rhoL * (concrete.fck / 1e6), 1 / 3),
      0.035 * Math.pow(k, 1.5) * Math.sqrt(concrete.fck / 1e6),
    ) *
    1e6 *
    bw *
    d;
  function linksRequired(vEd, legs = 2, linkDia = 0.008) {
    const asw = barArea(linkDia, legs);
    const fywd = rebar.fyd;
    const s = (asw * (0.9 * d) * fywd * cotTheta) / vEd;
    const rhoWmin = (0.08 * Math.sqrt(concrete.fck / 1e6)) / (rebar.fyk / 1e6);
    const sMaxRho = asw / (rhoWmin * bw);
    const sMax = Math.min(0.75 * d, 0.6);
    return {
      spacing: Math.min(s, sMaxRho, sMax),
      spacingByShear: s,
      sMax,
      rhoWmin,
    };
  }
  return { vRdMax, vRdC, cotTheta, k, rhoL, linksRequired };
}
export function rcColumnInteraction(sec, concrete, rebar, opts = {}) {
  const b = sec.b;
  const h = sec.h;
  const cover = opts.cover ?? sec.cover ?? 0.035;
  const dPrime = cover + 0.01;
  const d = h - dPrime;
  const fcd = concreteDesignStrength(concrete);
  const fyd = rebar.fyd;
  const asTotal = opts.asTotal ?? 0.01 * b * h;
  const asFace = asTotal / 2;
  const lambda = 0.8;
  const eta = 1.0;
  function pointAt(x) {
    const epsCu = concrete.epsCu2;
    const stressSteel = (y) => {
      const eps = (epsCu * (x - y)) / x;
      return Math.max(-fyd, Math.min(fyd, rebar.E * eps));
    };
    const compressionDepth = Math.min(lambda * x, h);
    const cForce = eta * fcd * b * compressionDepth;
    const fTop = asFace * stressSteel(dPrime);
    const fBottom = asFace * stressSteel(d);
    const n = cForce + fTop + fBottom;
    const m =
      cForce * (h / 2 - compressionDepth / 2) +
      fTop * (h / 2 - dPrime) +
      fBottom * (h / 2 - d);
    return { N: n, M: m, x };
  }
  const points = [];
  for (const ratio of [0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.5, 2.5, 5]) {
    points.push(pointAt(ratio * h));
  }
  const nRdMax = 0.85 * fcd * b * h + asTotal * fyd;
  const nTension = -asTotal * fyd;
  function utilisation(nEd, mEd) {
    const mAbs = Math.abs(mEd);
    if (nEd > nRdMax) return { utilisation: nEd / nRdMax, mode: "crushing" };
    if (nEd < nTension) return { utilisation: nEd / nTension, mode: "tension" };
    let mCapacity = 0;
    const sorted = [...points].sort((a, b2) => a.N - b2.N);
    for (let i = 0; i < sorted.length - 1; i++) {
      const p1 = sorted[i];
      const p2 = sorted[i + 1];
      if (nEd >= Math.min(p1.N, p2.N) && nEd <= Math.max(p1.N, p2.N)) {
        const f = p2.N === p1.N ? 0 : (nEd - p1.N) / (p2.N - p1.N);
        mCapacity = Math.abs(p1.M + f * (p2.M - p1.M));
        break;
      }
    }
    if (mCapacity === 0) mCapacity = Math.max(...points.map((p) => Math.abs(p.M)));
    return {
      utilisation: mCapacity > 0 ? mAbs / mCapacity : Infinity,
      mCapacity,
      mode: "interaction",
    };
  }
  return { points, nRdMax, nTension, utilisation, asTotal };
}
export function rcSlenderness(length, radiusGyration) {
  return length / radiusGyration;
}
export function rcColumnSecondOrder(sec, concrete, rebar, opts = {}) {
  const l0 = opts.l0 ?? 3;
  const i = sec.h / Math.sqrt(12);
  const lambda = l0 / i;
  const nEd = opts.nEd ?? 0;
  const fcd = concreteDesignStrength(concrete);
  const n = nEd / (sec.b * sec.h * fcd);
  const omega = ((opts.asTotal ?? 0.01 * sec.b * sec.h) * rebar.fyd) / (sec.b * sec.h * fcd);
  const a = 1 / (1 + 0.2 * (opts.phiEff ?? 1));
  const bFac = Math.sqrt(1 + 2 * omega);
  const cFac = 1.7 - (opts.rm ?? 0);
  const lambdaLim = (20 * a * bFac * cFac) / Math.sqrt(Math.max(n, 0.01));
  const e2 = lambda > lambdaLim ? (Math.pow(lambda, 2) * 0.1 * sec.h) / (10 * 0.45 * 0.9) / 1000 * 10 : 0;
  return {
    lambda,
    lambdaLim,
    slender: lambda > lambdaLim,
    eccentricitySecondOrder: e2,
    momentSecondOrder: nEd * e2,
  };
}
export function rcCrackWidth(opts = {}) {
  const cover = opts.cover ?? 0.035;
  const barDia = opts.barDia ?? 0.016;
  const rhoEff = opts.rhoEff ?? 0.01;
  const sigmaS = opts.sigmaS ?? 250e6;
  const fctm = opts.fctm ?? 2.9e6;
  const alphaE = opts.alphaE ?? 6.5;
  const kt = opts.longTerm ? 0.4 : 0.6;
  const srMax = 3.4 * cover + (0.425 * 0.8 * 0.5 * barDia) / rhoEff;
  const epsDiff = Math.max(
    (sigmaS - (kt * fctm * (1 + alphaE * rhoEff)) / rhoEff) / 200e9,
    (0.6 * sigmaS) / 200e9,
  );
  return { wk: srMax * epsDiff, srMax, epsDiff };
}
export function rcDeflectionSpanDepth(span, d, opts = {}) {
  const rho = opts.rho ?? 0.005;
  const rho0 = 0.001 * Math.sqrt(opts.fckMPa ?? 30);
  const k = opts.system ?? 1.0;
  let limit;
  if (rho <= rho0) {
    limit =
      k * (11 + (1.5 * Math.sqrt(opts.fckMPa ?? 30) * rho0) / rho +
        3.2 * Math.sqrt(opts.fckMPa ?? 30) * Math.pow((rho0 / rho - 1), 1.5));
  } else {
    const rhoPrime = opts.rhoPrime ?? 0;
    limit =
      k * (11 + (1.5 * Math.sqrt(opts.fckMPa ?? 30) * rho0) / (rho - rhoPrime) +
        (Math.sqrt(opts.fckMPa ?? 30) / 12) * Math.sqrt(rhoPrime / rho0));
  }
  const actual = span / d;
  return { limit, actual, ok: actual <= limit };
}
export function punchingShear(opts = {}) {
  const d = opts.d ?? 0.2;
  const columnB = opts.columnB ?? 0.4;
  const columnH = opts.columnH ?? 0.4;
  const beta = opts.beta ?? 1.15;
  const vEdForce = opts.vEd ?? 0;
  const u0 = 2 * (columnB + columnH);
  const u1 = u0 + 4 * Math.PI * d;
  const fckMPa = opts.fckMPa ?? 30;
  const k = Math.min(2, 1 + Math.sqrt(200 / (d * 1000)));
  const rho = Math.min(0.02, opts.rho ?? 0.005);
  const vRdC =
    Math.max(
      (0.18 / 1.5) * k * Math.pow(100 * rho * fckMPa, 1 / 3),
      0.035 * Math.pow(k, 1.5) * Math.sqrt(fckMPa),
    ) * 1e6;
  const vEd1 = (beta * vEdForce) / (u1 * d);
  const nu = 0.6 * (1 - fckMPa / 250);
  const vRdMax = 0.4 * nu * ((0.85 * fckMPa * 1e6) / 1.5);
  const vEd0 = (beta * vEdForce) / (u0 * d);
  return {
    u0,
    u1,
    vEd0,
    vEd1,
    vRdC,
    vRdMax,
    utilisation: Math.max(vEd1 / vRdC, vEd0 / vRdMax),
  };
}
// ---------- Timber ----------
export function timberMemberCheck(sec, mat, forces, opts = {}) {
  const kmod = timberKmod(opts.duration ?? "medium", opts.serviceClass ?? 1);
  const fmD = (kmod * mat.fmK) / mat.gammaM;
  const ftD = (kmod * mat.ft0K) / mat.gammaM;
  const fcD = (kmod * mat.fc0K) / mat.gammaM;
  const fvD = (kmod * mat.fvK) / mat.gammaM;
  const kh = mat.glulam
    ? Math.min(1.1, Math.pow(600 / (sec.h * 1000), 0.1))
    : Math.min(1.3, Math.pow(150 / (sec.h * 1000), 0.2));
  const checks = {};
  const N = forces.N ?? 0;
  const M = Math.abs(forces.M ?? 0);
  const V = Math.abs(forces.V ?? 0);
  if (N > 0) {
    const sigma = N / sec.A;
    checks.tension = { utilisation: sigma / ftD, sigma, strength: ftD };
  }
  let kc = 1;
  if (N < 0) {
    const lCr = opts.lCr ?? 1;
    const lambdaRel = (lCr / sec.ry / Math.PI) * Math.sqrt(mat.fc0K / mat.E005);
    const betaC = mat.glulam ? 0.1 : 0.2;
    const k = 0.5 * (1 + betaC * (lambdaRel - 0.3) + lambdaRel * lambdaRel);
    kc = lambdaRel <= 0.3 ? 1 : 1 / (k + Math.sqrt(Math.max(k * k - lambdaRel * lambdaRel, 0)));
    const sigma = -N / sec.A;
    checks.compression = {
      utilisation: sigma / (kc * fcD),
      sigma,
      strength: kc * fcD,
      kc,
      lambdaRel,
    };
  }
  if (M > 0) {
    const sigma = M / sec.Wx;
    let kcrit = 1;
    if (opts.lEff) {
      const sigmaMCrit =
        (0.78 * sec.b * sec.b * mat.E005) / (sec.h * opts.lEff);
      const lambdaRelM = Math.sqrt(mat.fmK / sigmaMCrit);
      if (lambdaRelM <= 0.75) kcrit = 1;
      else if (lambdaRelM <= 1.4) kcrit = 1.56 - 0.75 * lambdaRelM;
      else kcrit = 1 / (lambdaRelM * lambdaRelM);
      checks.ltb = { kcrit, lambdaRelM, sigmaMCrit };
    }
    checks.bending = {
      utilisation: sigma / (kcrit * kh * fmD),
      sigma,
      strength: kcrit * kh * fmD,
    };
  }
  if (V > 0) {
    const kcr = opts.cracked ? 0.67 : 1.0;
    const tau = (1.5 * V) / (kcr * sec.b * sec.h);
    checks.shear = { utilisation: tau / fvD, tau, strength: fvD };
  }
  if (N !== 0 && M > 0) {
    const sigmaN = Math.abs(N) / sec.A;
    const sigmaM = M / sec.Wx;
    if (N > 0) {
      checks.combined = {
        utilisation: sigmaN / ftD + sigmaM / (kh * fmD),
      };
    } else {
      const u1 = Math.pow(sigmaN / (kc * fcD), 2) + sigmaM / (kh * fmD);
      checks.combined = { utilisation: u1 };
    }
  }
  const governing = Object.entries(checks)
    .filter(([, c]) => c.utilisation !== undefined)
    .reduce(
      (best, [name, c]) => (c.utilisation > best.utilisation ? { name, ...c } : best),
      { name: "none", utilisation: 0 },
    );
  return { checks, governing, ok: governing.utilisation <= 1, kmod, kh };
}
export function timberCreepDeflection(instantDeflection, opts = {}) {
  const kdef = timberKdef(opts.serviceClass ?? 1);
  const psi2 = opts.psi2 ?? 0.3;
  const final =
    instantDeflection.permanent * (1 + kdef) +
    instantDeflection.variable * (1 + psi2 * kdef);
  return { final, kdef };
}
export function timberBearing(sec, mat, force, bearingLength, opts = {}) {
  const kmod = timberKmod(opts.duration ?? "medium", opts.serviceClass ?? 1);
  const fc90D = (kmod * mat.fc90K) / mat.gammaM;
  const kc90 = opts.kc90 ?? 1.25;
  const area = sec.b * bearingLength;
  const sigma = force / area;
  return { utilisation: sigma / (kc90 * fc90D), sigma, strength: kc90 * fc90D };
}
// ---------- Foundations ----------
export function bearingCapacityFactors(phiDeg) {
  const phi = (phiDeg * Math.PI) / 180;
  const nq = Math.exp(Math.PI * Math.tan(phi)) * Math.pow(Math.tan(Math.PI / 4 + phi / 2), 2);
  const nc = phiDeg === 0 ? 5.14 : (nq - 1) / Math.tan(phi);
  const ngamma = 2 * (nq - 1) * Math.tan(phi);
  return { nc, nq, ngamma };
}
export function padFoundationCheck(opts = {}) {
  const B = opts.B ?? 2;
  const L = opts.L ?? 2;
  const depth = opts.depth ?? 1;
  const soil = opts.soil ?? { phiDeg: 30, cohesion: 0, unitWeight: 18000 };
  const N = opts.N ?? 0;
  const Mx = opts.Mx ?? 0;
  const My = opts.My ?? 0;
  const H = opts.H ?? 0;
  const ex = N !== 0 ? Math.abs(My) / N : 0;
  const ey = N !== 0 ? Math.abs(Mx) / N : 0;
  const bEff = B - 2 * ex;
  const lEff = L - 2 * ey;
  const factors = bearingCapacityFactors(soil.phiDeg);
  const shapeB = 1 - 0.3 * (bEff / lEff);
  const shapeL = 1 + 0.2 * (bEff / lEff);
  const qUlt =
    soil.cohesion * factors.nc * shapeL +
    soil.unitWeight * depth * factors.nq +
    0.5 * soil.unitWeight * bEff * factors.ngamma * shapeB;
  const qEd = bEff > 0 && lEff > 0 ? N / (bEff * lEff) : Infinity;
  const gammaRv = opts.gammaRv ?? 1.4;
  const slidingResistance =
    (N * Math.tan(((soil.phiDeg * 2) / 3) * (Math.PI / 180))) / (opts.gammaRh ?? 1.1);
  const overturningMoment = Math.abs(Mx) + Math.abs(My);
  const stabilisingMoment = N * Math.min(B, L) / 2;
  const qMax =
    (N / (B * L)) *
    (1 + (6 * ex) / B + (6 * ey) / L);
  const qMin =
    (N / (B * L)) *
    (1 - (6 * ex) / B - (6 * ey) / L);
  return {
    ex,
    ey,
    bEff,
    lEff,
    qUlt,
    qEd,
    bearingUtilisation: qEd / (qUlt / gammaRv),
    slidingUtilisation: slidingResistance > 0 ? H / slidingResistance : 0,
    overturningUtilisation:
      stabilisingMoment > 0 ? overturningMoment / stabilisingMoment : 0,
    qMax,
    qMin,
    fullContact: qMin >= 0,
    factors,
  };
}
export function elasticSettlement(opts = {}) {
  const q = opts.q ?? 100e3;
  const B = opts.B ?? 2;
  const E = opts.E ?? 30e6;
  const nu = opts.nu ?? 0.3;
  const shapeFactor = opts.shapeFactor ?? 0.82;
  return (q * B * (1 - nu * nu) * shapeFactor) / E;
}
export function winklerPressure(settlement, ks) {
  return ks * settlement;
}
export function pileCapacity(opts = {}) {
  const diameter = opts.diameter ?? 0.6;
  const length = opts.length ?? 10;
  const soil = opts.soil ?? { phiDeg: 30, cohesion: 0, unitWeight: 18000 };
  const area = (Math.PI * diameter * diameter) / 4;
  const perimeter = Math.PI * diameter;
  const sigmaV = soil.unitWeight * length;
  const factors = bearingCapacityFactors(soil.phiDeg);
  const qBase = soil.cohesion * factors.nc + sigmaV * factors.nq;
  const k0 = 1 - Math.sin((soil.phiDeg * Math.PI) / 180);
  const delta = ((soil.phiDeg * 2) / 3) * (Math.PI / 180);
  const shaftFriction = k0 * (sigmaV / 2) * Math.tan(delta) + soil.cohesion;
  const rBase = qBase * area;
  const rShaft = shaftFriction * perimeter * length;
  const gammaB = opts.gammaB ?? 1.1;
  const gammaS = opts.gammaS ?? 1.1;
  return {
    rBase,
    rShaft,
    rTotal: rBase + rShaft,
    rDesign: rBase / gammaB + rShaft / gammaS,
    qBase,
    shaftFriction,
  };
}
export function pileGroupDistribution(piles, N, Mx, My) {
  const n = piles.length;
  const cx = piles.reduce((s, p) => s + p.x, 0) / n;
  const cy = piles.reduce((s, p) => s + p.y, 0) / n;
  let ixx = 0;
  let iyy = 0;
  for (const p of piles) {
    ixx += Math.pow(p.y - cy, 2);
    iyy += Math.pow(p.x - cx, 2);
  }
  return piles.map((p) => ({
    ...p,
    force:
      N / n +
      (ixx > 0 ? (Mx * (p.y - cy)) / ixx : 0) +
      (iyy > 0 ? (My * (p.x - cx)) / iyy : 0),
  }));
}
export function retainingWallCheck(opts = {}) {
  const H = opts.height ?? 3;
  const baseWidth = opts.baseWidth ?? 2;
  const soil = opts.soil ?? { phiDeg: 30, unitWeight: 18000, cohesion: 0 };
  const phi = (soil.phiDeg * Math.PI) / 180;
  const ka = Math.pow(Math.tan(Math.PI / 4 - phi / 2), 2);
  const surcharge = opts.surcharge ?? 0;
  const paSoil = 0.5 * ka * soil.unitWeight * H * H;
  const paSurcharge = ka * surcharge * H;
  const pa = paSoil + paSurcharge;
  const wallWeight = opts.wallWeight ?? 60000;
  const soilOnHeel = opts.soilOnHeel ?? 0;
  const vertical = wallWeight + soilOnHeel;
  const overturning = paSoil * (H / 3) + paSurcharge * (H / 2);
  const stabilising = vertical * (baseWidth / 2);
  const slidingResistance = vertical * Math.tan(phi * (2 / 3));
  return {
    ka,
    pa,
    overturningUtilisation: overturning / stabilising,
    slidingUtilisation: pa / slidingResistance,
    eccentricity: baseWidth / 2 - (stabilising - overturning) / vertical,
  };
}
// ---------- Connections ----------
export const BOLT_GRADES = {
  "4.6": { fub: 400e6, fyb: 240e6 },
  "5.6": { fub: 500e6, fyb: 300e6 },
  "8.8": { fub: 800e6, fyb: 640e6 },
  "10.9": { fub: 1000e6, fyb: 900e6 },
};
export function boltShearResistance(diameter, grade = "8.8", opts = {}) {
  const bolt = BOLT_GRADES[grade];
  if (!bolt) throw new Error(`unknown bolt grade ${grade}`);
  const as = opts.stressArea ?? 0.78 * (Math.PI * diameter * diameter) / 4;
  const alphaV = grade === "4.6" || grade === "5.6" || grade === "8.8" ? 0.6 : 0.5;
  const gammaM2 = opts.gammaM2 ?? 1.25;
  const planes = opts.shearPlanes ?? 1;
  return {
    fvRd: (alphaV * bolt.fub * as * planes) / gammaM2,
    stressArea: as,
  };
}
export function boltTensionResistance(diameter, grade = "8.8", opts = {}) {
  const bolt = BOLT_GRADES[grade];
  const as = opts.stressArea ?? 0.78 * (Math.PI * diameter * diameter) / 4;
  const gammaM2 = opts.gammaM2 ?? 1.25;
  return { ftRd: (0.9 * bolt.fub * as) / gammaM2, stressArea: as };
}
export function boltBearingResistance(diameter, plateThickness, fuPlate, opts = {}) {
  const gammaM2 = opts.gammaM2 ?? 1.25;
  const e1 = opts.e1 ?? 2.5 * diameter;
  const p1 = opts.p1 ?? 3 * diameter;
  const d0 = diameter + 0.002;
  const alphaB = Math.min(e1 / (3 * d0), p1 / (3 * d0) - 0.25, (opts.fub ?? 800e6) / fuPlate, 1);
  const k1 = Math.min(2.8 * ((opts.e2 ?? 1.5 * diameter) / d0) - 1.7, 2.5);
  return {
    fbRd: (k1 * alphaB * fuPlate * diameter * plateThickness) / gammaM2,
    alphaB,
    k1,
  };
}
export function boltCombinedCheck(fvEd, ftEd, fvRd, ftRd) {
  return fvEd / fvRd + ftEd / (1.4 * ftRd);
}
export function weldResistance(throat, length, mat, opts = {}) {
  const betaW = mat.fy <= 275e6 ? 0.85 : mat.fy <= 355e6 ? 0.9 : 1.0;
  const gammaM2 = opts.gammaM2 ?? 1.25;
  const fvwD = mat.fu / (Math.sqrt(3) * betaW * gammaM2);
  return { resistance: fvwD * throat * length, fvwD, betaW };
}
export function filletWeldGroupCheck(forces, welds, mat) {
  let area = 0;
  let ix = 0;
  let iy = 0;
  for (const w of welds) {
    const a = w.throat * w.length;
    area += a;
    ix += a * w.y * w.y;
    iy += a * w.x * w.x;
  }
  const sigmaN = (forces.N ?? 0) / area;
  const tauV = (forces.V ?? 0) / area;
  const sigmaM = ix > 0 ? ((forces.M ?? 0) * Math.max(...welds.map((w) => Math.abs(w.y)))) / ix : 0;
  const equivalent = Math.sqrt(Math.pow(sigmaN + sigmaM, 2) + 3 * tauV * tauV);
  const betaW = mat.fy <= 355e6 ? 0.9 : 1.0;
  const limit = mat.fu / (betaW * 1.25);
  return { equivalent, limit, utilisation: equivalent / limit, area, ix, iy };
}
export function basePlateCheck(opts = {}) {
  const N = opts.N ?? 0;
  const plateB = opts.plateB ?? 0.4;
  const plateL = opts.plateL ?? 0.4;
  const fck = opts.fck ?? 30e6;
  const fjd = (0.85 * fck) / 1.5;
  const area = plateB * plateL;
  const sigma = N / area;
  const c = opts.projection ?? 0.05;
  const fyPlate = opts.fyPlate ?? 355e6;
  const tRequired = c * Math.sqrt((3 * sigma) / fyPlate);
  return {
    sigma,
    fjd,
    utilisation: sigma / fjd,
    tRequired,
  };
}
export function deflectionLimit(span, type = "floor") {
  const ratios = {
    roof: 200,
    floor: 250,
    floorVibration: 360,
    cladding: 500,
    crane: 600,
    cantilever: 125,
  };
  const ratio = ratios[type] ?? 250;
  return { limit: span / ratio, ratio };
}
export function utilisationSummary(checks) {
  const entries = Object.entries(checks).filter(
    ([, c]) => typeof c === "object" && c.utilisation !== undefined,
  );
  const governing = entries.reduce(
    (best, [name, c]) => (c.utilisation > best.utilisation ? { name, utilisation: c.utilisation } : best),
    { name: "none", utilisation: 0 },
  );
  return { governing, ok: governing.utilisation <= 1, count: entries.length };
}
export { clamp01 };
