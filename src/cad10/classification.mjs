import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, logInterpolateTable, clamp } from "./core.mjs";
export function voidRatioFromPorosity(porosity) {
  requireRange(porosity, "porosity", 0, 0.999999);
  return porosity / (1 - porosity);
}
export function porosityFromVoidRatio(voidRatio) {
  requireNonNegative(voidRatio, "voidRatio");
  return voidRatio / (1 + voidRatio);
}
export function saturationFromWaterContent(input) {
  requireObject(input, "input");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requirePositive(input.voidRatio, "voidRatio");
  return w * gs / e;
}
export function waterContentFromSaturation(input) {
  requireObject(input, "input");
  const s = requireRange(input.saturation, "saturation", 0, 1.5);
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requirePositive(input.voidRatio, "voidRatio");
  return s * e / gs;
}
export function dryUnitWeight(input) {
  requireObject(input, "input");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requireNonNegative(input.voidRatio, "voidRatio");
  const gw = input.gammaWater ?? 9.81;
  requirePositive(gw, "gammaWater");
  return gs * gw / (1 + e);
}
export function saturatedUnitWeight(input) {
  requireObject(input, "input");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requireNonNegative(input.voidRatio, "voidRatio");
  const gw = input.gammaWater ?? 9.81;
  requirePositive(gw, "gammaWater");
  return (gs + e) * gw / (1 + e);
}
export function moistUnitWeight(input) {
  requireObject(input, "input");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const e = requireNonNegative(input.voidRatio, "voidRatio");
  const s = requireRange(input.saturation, "saturation", 0, 1);
  const gw = input.gammaWater ?? 9.81;
  requirePositive(gw, "gammaWater");
  return (gs + s * e) * gw / (1 + e);
}
export function buoyantUnitWeight(input) {
  const gw = input.gammaWater ?? 9.81;
  return saturatedUnitWeight(input) - gw;
}
export function unitWeightFromWaterContent(input) {
  requireObject(input, "input");
  const gd = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const w = requireNonNegative(input.waterContent, "waterContent");
  return gd * (1 + w);
}
export function dryUnitWeightFromMoist(input) {
  requireObject(input, "input");
  const g = requirePositive(input.moistUnitWeight, "moistUnitWeight");
  const w = requireNonNegative(input.waterContent, "waterContent");
  return g / (1 + w);
}
export function voidRatioFromDryUnitWeight(input) {
  requireObject(input, "input");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const gd = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const gw = input.gammaWater ?? 9.81;
  return gs * gw / gd - 1;
}
export function relativeDensity(input) {
  requireObject(input, "input");
  const e = requireNonNegative(input.voidRatio, "voidRatio");
  const emax = requirePositive(input.eMax, "eMax");
  const emin = requireNonNegative(input.eMin, "eMin");
  if (emax <= emin) {
    throw new RangeError("eMax must exceed eMin");
  }
  return (emax - e) / (emax - emin);
}
export function relativeDensityFromDryDensity(input) {
  requireObject(input, "input");
  const gd = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const gdMax = requirePositive(input.dryUnitWeightMax, "dryUnitWeightMax");
  const gdMin = requirePositive(input.dryUnitWeightMin, "dryUnitWeightMin");
  if (gdMax <= gdMin) {
    throw new RangeError("dryUnitWeightMax must exceed min");
  }
  const numerator = 1 / gdMin - 1 / gd;
  const denominator = 1 / gdMin - 1 / gdMax;
  return numerator / denominator;
}
export function densityDescription(dr) {
  requireFinite(dr, "dr");
  if (dr < 0.15) {
    return "very loose";
  }
  if (dr < 0.35) {
    return "loose";
  }
  if (dr < 0.65) {
    return "medium dense";
  }
  if (dr < 0.85) {
    return "dense";
  }
  return "very dense";
}
export function plasticityIndex(input) {
  requireObject(input, "input");
  const ll = requireNonNegative(input.liquidLimit, "liquidLimit");
  const pl = requireNonNegative(input.plasticLimit, "plasticLimit");
  if (pl > ll) {
    throw new RangeError("plasticLimit cannot exceed liquidLimit");
  }
  return ll - pl;
}
export function liquidityIndex(input) {
  requireObject(input, "input");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const pl = requireNonNegative(input.plasticLimit, "plasticLimit");
  const pi = plasticityIndex(input);
  requirePositive(pi, "plasticityIndex");
  return (w - pl) / pi;
}
export function consistencyIndex(input) {
  requireObject(input, "input");
  const ll = requireNonNegative(input.liquidLimit, "liquidLimit");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const pi = plasticityIndex(input);
  requirePositive(pi, "plasticityIndex");
  return (ll - w) / pi;
}
export function activity(input) {
  requireObject(input, "input");
  const pi = plasticityIndex(input);
  const clay = requirePositive(input.clayPercent, "clayPercent");
  return pi / clay;
}
export function activityDescription(value) {
  requireNonNegative(value, "activity");
  if (value < 0.75) {
    return "inactive";
  }
  if (value <= 1.25) {
    return "normal";
  }
  return "active";
}
export function aLinePlasticityIndex(liquidLimit) {
  requireNonNegative(liquidLimit, "liquidLimit");
  return 0.73 * (liquidLimit - 20);
}
export function uLinePlasticityIndex(liquidLimit) {
  requireNonNegative(liquidLimit, "liquidLimit");
  return 0.9 * (liquidLimit - 8);
}
export function shrinkageLimitEstimate(input) {
  requireObject(input, "input");
  const ll = requireNonNegative(input.liquidLimit, "liquidLimit");
  const pi = plasticityIndex(input);
  return Math.max(0, ll - 1.0 * pi * 0.65);
}
export function gradationDiameter(sieveData, percentPassing) {
  requireArray(sieveData, "sieveData", 2);
  requireRange(percentPassing, "percentPassing", 0, 100);
  const rows = sieveData.map((row) => ({ x: requirePositive(row.sizeMm, "sizeMm"), y: requireRange(row.percentPassing, "percentPassing", 0, 100) }));
  rows.sort((a, b) => a.y - b.y);
  if (percentPassing <= rows[0].y) {
    return rows[0].x;
  }
  const last = rows[rows.length - 1];
  if (percentPassing >= last.y) {
    return last.x;
  }
  for (let i = 1; i < rows.length; i++) {
    if (percentPassing <= rows[i].y) {
      const y0 = rows[i - 1].y;
      const y1 = rows[i].y;
      if (y1 === y0) {
        return rows[i].x;
      }
      const t = (percentPassing - y0) / (y1 - y0);
      const logD = Math.log10(rows[i - 1].x) + t * (Math.log10(rows[i].x) - Math.log10(rows[i - 1].x));
      return 10 ** logD;
    }
  }
  return last.x;
}
export function percentPassingAtSize(sieveData, sizeMm) {
  requireArray(sieveData, "sieveData", 2);
  requirePositive(sizeMm, "sizeMm");
  const table = sieveData.map((row) => ({ x: row.sizeMm, y: row.percentPassing }));
  return clamp(logInterpolateTable(table, sizeMm), 0, 100);
}
export function gradationCoefficients(sieveData) {
  const d10 = gradationDiameter(sieveData, 10);
  const d30 = gradationDiameter(sieveData, 30);
  const d60 = gradationDiameter(sieveData, 60);
  const cu = d60 / d10;
  const cc = (d30 * d30) / (d10 * d60);
  return { d10, d30, d60, cu, cc };
}
export function coefficientsFromDiameters(input) {
  requireObject(input, "input");
  const d10 = requirePositive(input.d10, "d10");
  const d30 = requirePositive(input.d30, "d30");
  const d60 = requirePositive(input.d60, "d60");
  return { d10, d30, d60, cu: d60 / d10, cc: d30 * d30 / (d10 * d60) };
}
export function isWellGradedGravel(cu, cc) {
  requirePositive(cu, "cu");
  requirePositive(cc, "cc");
  return cu >= 4 && cc >= 1 && cc <= 3;
}
export function isWellGradedSand(cu, cc) {
  requirePositive(cu, "cu");
  requirePositive(cc, "cc");
  return cu >= 6 && cc >= 1 && cc <= 3;
}
export function finesPlasticitySymbol(input) {
  requireObject(input, "input");
  const ll = requireNonNegative(input.liquidLimit ?? 0, "liquidLimit");
  const pi = input.plasticityIndex ?? plasticityIndex({ liquidLimit: ll, plasticLimit: input.plasticLimit ?? ll });
  requireNonNegative(pi, "plasticityIndex");
  const aLine = aLinePlasticityIndex(ll);
  if (pi < 4 || pi < aLine) {
    return "M";
  }
  if (pi > 7 && pi >= aLine) {
    return "C";
  }
  return "C-M";
}
export function classifyUSCS(input) {
  requireObject(input, "input");
  const fines = requireRange(input.percentFines, "percentFines", 0, 100);
  const gravel = requireRange(input.percentGravel ?? 0, "percentGravel", 0, 100);
  const sand = requireRange(input.percentSand ?? Math.max(0, 100 - fines - gravel), "percentSand", 0, 100);
  const ll = requireNonNegative(input.liquidLimit ?? 0, "liquidLimit");
  const pl = requireNonNegative(input.plasticLimit ?? ll, "plasticLimit");
  const pi = input.plasticityIndex ?? Math.max(0, ll - pl);
  const organic = Boolean(input.organic);
  if (fines >= 50) {
    return classifyFineGrainedUSCS({ liquidLimit: ll, plasticityIndex: pi, organic });
  }
  const coarseIsGravel = gravel > sand;
  const primary = coarseIsGravel ? "G" : "S";
  const cu = input.cu;
  const cc = input.cc;
  let gradation = "P";
  if (cu !== undefined && cc !== undefined) {
    const well = coarseIsGravel ? isWellGradedGravel(cu, cc) : isWellGradedSand(cu, cc);
    gradation = well ? "W" : "P";
  }
  if (fines < 5) {
    const symbol = primary + gradation;
    return { symbol, groupName: coarseName(symbol), fines, gravel, sand, plasticityIndex: pi, liquidLimit: ll };
  }
  const fineSymbol = finesPlasticitySymbol({ liquidLimit: ll, plasticityIndex: pi });
  if (fines > 12) {
    if (fineSymbol === "C-M") {
      const symbol = primary + "C-" + primary + "M";
      return { symbol, groupName: coarseName(primary + "C") + " / " + coarseName(primary + "M"), fines, gravel, sand, plasticityIndex: pi, liquidLimit: ll };
    }
    const symbol = primary + fineSymbol;
    return { symbol, groupName: coarseName(symbol), fines, gravel, sand, plasticityIndex: pi, liquidLimit: ll };
  }
  if (fineSymbol === "C-M") {
    const symbol = primary + gradation + "-" + primary + "C-" + primary + "M";
    return { symbol, groupName: "dual symbol transitional fines", fines, gravel, sand, plasticityIndex: pi, liquidLimit: ll };
  }
  const symbol = primary + gradation + "-" + primary + fineSymbol;
  return { symbol, groupName: coarseName(primary + gradation) + " with fines", fines, gravel, sand, plasticityIndex: pi, liquidLimit: ll };
}
export function classifyFineGrainedUSCS(input) {
  requireObject(input, "input");
  const ll = requireNonNegative(input.liquidLimit, "liquidLimit");
  const pi = requireNonNegative(input.plasticityIndex, "plasticityIndex");
  const organic = Boolean(input.organic);
  const high = ll >= 50;
  const aLine = aLinePlasticityIndex(ll);
  let symbol;
  let groupName;
  if (organic) {
    symbol = high ? "OH" : "OL";
    groupName = high ? "organic clay of high plasticity" : "organic silt or clay of low plasticity";
    return { symbol, groupName, liquidLimit: ll, plasticityIndex: pi, aLine };
  }
  if (pi >= aLine && pi > 7) {
    symbol = high ? "CH" : "CL";
    groupName = high ? "fat clay" : "lean clay";
  } else if (pi >= 4 && pi <= 7 && pi >= aLine) {
    symbol = "CL-ML";
    groupName = "silty clay";
  } else {
    symbol = high ? "MH" : "ML";
    groupName = high ? "elastic silt" : "silt";
  }
  return { symbol, groupName, liquidLimit: ll, plasticityIndex: pi, aLine };
}
export function coarseName(symbol) {
  const names = {
    GW: "well-graded gravel",
    GP: "poorly graded gravel",
    GM: "silty gravel",
    GC: "clayey gravel",
    SW: "well-graded sand",
    SP: "poorly graded sand",
    SM: "silty sand",
    SC: "clayey sand",
  };
  return names[symbol] ?? "coarse-grained soil " + symbol;
}
export function aashtoGroupIndex(input) {
  requireObject(input, "input");
  const f200 = requireRange(input.percentPassing200, "percentPassing200", 0, 100);
  const ll = requireNonNegative(input.liquidLimit ?? 0, "liquidLimit");
  const pi = requireNonNegative(input.plasticityIndex ?? 0, "plasticityIndex");
  const a = clamp(f200 - 35, 0, 40);
  const b = clamp(f200 - 15, 0, 40);
  const c = clamp(ll - 40, 0, 20);
  const d = clamp(pi - 10, 0, 20);
  const gi = 0.2 * a + 0.005 * a * c + 0.01 * b * d;
  return Math.max(0, Math.round(gi));
}
export function classifyAASHTO(input) {
  requireObject(input, "input");
  const f10 = requireRange(input.percentPassing10 ?? 100, "percentPassing10", 0, 100);
  const f40 = requireRange(input.percentPassing40 ?? 100, "percentPassing40", 0, 100);
  const f200 = requireRange(input.percentPassing200, "percentPassing200", 0, 100);
  const ll = requireNonNegative(input.liquidLimit ?? 0, "liquidLimit");
  const pi = requireNonNegative(input.plasticityIndex ?? 0, "plasticityIndex");
  const gi = aashtoGroupIndex(input);
  let group;
  if (f200 <= 35) {
    if (f10 <= 50 && f40 <= 30 && f200 <= 15 && pi <= 6) {
      group = "A-1-a";
    } else if (f40 <= 50 && f200 <= 25 && pi <= 6) {
      group = "A-1-b";
    } else if (f40 >= 51 && f200 <= 10 && pi === 0) {
      group = "A-3";
    } else if (ll <= 40 && pi <= 10) {
      group = "A-2-4";
    } else if (ll >= 41 && pi <= 10) {
      group = "A-2-5";
    } else if (ll <= 40 && pi >= 11) {
      group = "A-2-6";
    } else {
      group = "A-2-7";
    }
  } else if (ll <= 40 && pi <= 10) {
    group = "A-4";
  } else if (ll >= 41 && pi <= 10) {
    group = "A-5";
  } else if (ll <= 40 && pi >= 11) {
    group = "A-6";
  } else if (pi <= ll - 30) {
    group = "A-7-5";
  } else {
    group = "A-7-6";
  }
  const granular = f200 <= 35;
  const rating = granular ? "excellent to good subgrade" : "fair to poor subgrade";
  return { group, groupIndex: gi, symbol: group + "(" + gi + ")", rating, granular };
}
export function uscsFromSieveAndAtterberg(input) {
  requireObject(input, "input");
  const sieve = input.sieveData;
  const fines = percentPassingAtSize(sieve, 0.075);
  const passing475 = percentPassingAtSize(sieve, 4.75);
  const gravel = 100 - passing475;
  const sand = Math.max(0, passing475 - fines);
  const coeff = gradationCoefficients(sieve);
  const result = classifyUSCS({
    percentFines: fines,
    percentGravel: gravel,
    percentSand: sand,
    liquidLimit: input.liquidLimit ?? 0,
    plasticLimit: input.plasticLimit ?? input.liquidLimit ?? 0,
    cu: coeff.cu,
    cc: coeff.cc,
    organic: input.organic,
  });
  return { ...result, ...coeff, percentFines: fines, percentGravel: gravel, percentSand: sand };
}
export function estimateCompressionIndexFromLiquidLimit(ll) {
  requireNonNegative(ll, "liquidLimit");
  return 0.009 * Math.max(0, ll - 10);
}
export function estimateCompressionIndexFromVoidRatio(e0) {
  requireNonNegative(e0, "e0");
  return 0.54 * (e0 - 0.35);
}
export function estimateRecompressionIndex(cc) {
  requireNonNegative(cc, "cc");
  return cc / 6;
}
export function estimateUndrainedStrengthRatio(pi) {
  requireNonNegative(pi, "plasticityIndex");
  return 0.11 + 0.0037 * pi;
}
export function estimatePhiFromSPT(n60) {
  requireNonNegative(n60, "n60");
  return clamp(27 + 0.3 * n60 - 0.00054 * n60 * n60, 25, 45);
}
export function estimatePhiFromRelativeDensity(dr) {
  requireRange(dr, "dr", 0, 1.2);
  return 28 + 12 * clamp(dr, 0, 1);
}
export function estimateElasticModulusFromSPT(n60, soilType = "sand") {
  requireNonNegative(n60, "n60");
  if (soilType === "clay") {
    return 300 * n60;
  }
  if (soilType === "gravel") {
    return 1200 * Math.sqrt(Math.max(n60, 0.01));
  }
  return 500 * (n60 + 15);
}
export function estimatePermeabilityFromD10(d10Mm) {
  requirePositive(d10Mm, "d10Mm");
  const d10Cm = d10Mm / 10;
  return 100 * d10Cm * d10Cm / 100;
}
export function soilConsistencyFromCu(cuKpa) {
  requireNonNegative(cuKpa, "cuKpa");
  if (cuKpa < 12.5) {
    return "very soft";
  }
  if (cuKpa < 25) {
    return "soft";
  }
  if (cuKpa < 50) {
    return "medium stiff";
  }
  if (cuKpa < 100) {
    return "stiff";
  }
  if (cuKpa < 200) {
    return "very stiff";
  }
  return "hard";
}
export function frostSusceptibility(input) {
  requireObject(input, "input");
  const fines = requireRange(input.percentFines, "percentFines", 0, 100);
  const pi = requireNonNegative(input.plasticityIndex ?? 0, "plasticityIndex");
  if (fines < 3) {
    return { level: "negligible", score: 0 };
  }
  if (fines < 10 && pi > 12) {
    return { level: "low", score: 1 };
  }
  if (fines < 30) {
    return { level: "medium", score: 2 };
  }
  return { level: "high", score: 3 };
}
export function liquefactionSusceptibility(input) {
  requireObject(input, "input");
  const fines = requireRange(input.percentFines, "percentFines", 0, 100);
  const ll = requireNonNegative(input.liquidLimit ?? 0, "liquidLimit");
  const pi = requireNonNegative(input.plasticityIndex ?? 0, "plasticityIndex");
  const saturated = Boolean(input.saturated);
  let score = 0;
  if (saturated) {
    score += 2;
  }
  if (fines < 35) {
    score += 2;
  }
  if (ll < 32) {
    score += 1;
  }
  if (pi < 12) {
    score += 1;
  }
  const level = score >= 5 ? "high" : score >= 3 ? "moderate" : "low";
  return { score, level };
}
export function validateSoilSample(sample) {
  requireObject(sample, "sample");
  const issues = [];
  const warnings = [];
  if (sample.liquidLimit !== undefined && sample.plasticLimit !== undefined) {
    if (sample.plasticLimit > sample.liquidLimit) {
      issues.push("plastic limit exceeds liquid limit");
    }
  }
  if (sample.percentFines !== undefined && (sample.percentFines < 0 || sample.percentFines > 100)) {
    issues.push("percent fines outside 0-100");
  }
  if (sample.specificGravity !== undefined && (sample.specificGravity < 2.4 || sample.specificGravity > 2.95)) {
    warnings.push("specific gravity outside typical mineral soil range");
  }
  if (sample.voidRatio !== undefined && sample.voidRatio > 2.5) {
    warnings.push("very high void ratio");
  }
  if (sample.waterContent !== undefined && sample.liquidLimit !== undefined) {
    if (sample.waterContent * 100 > sample.liquidLimit * 1.5) {
      warnings.push("water content far above liquid limit");
    }
  }
  return { valid: issues.length === 0, issues, warnings };
}
