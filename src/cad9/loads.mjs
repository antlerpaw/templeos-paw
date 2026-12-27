// Actions and combinations, EC0/EC1/EC8-like simplified models. SI units.
export const PSI_FACTORS = {
  A: { psi0: 0.7, psi1: 0.5, psi2: 0.3, label: "residential" },
  B: { psi0: 0.7, psi1: 0.5, psi2: 0.3, label: "office" },
  C: { psi0: 0.7, psi1: 0.7, psi2: 0.6, label: "congregation" },
  D: { psi0: 0.7, psi1: 0.7, psi2: 0.6, label: "shopping" },
  E: { psi0: 1.0, psi1: 0.9, psi2: 0.8, label: "storage" },
  F: { psi0: 0.7, psi1: 0.7, psi2: 0.6, label: "traffic light" },
  G: { psi0: 0.7, psi1: 0.5, psi2: 0.3, label: "traffic medium" },
  H: { psi0: 0.0, psi1: 0.0, psi2: 0.0, label: "roof" },
  snow: { psi0: 0.5, psi1: 0.2, psi2: 0.0, label: "snow <=1000m" },
  snowHigh: { psi0: 0.7, psi1: 0.5, psi2: 0.2, label: "snow >1000m" },
  wind: { psi0: 0.6, psi1: 0.2, psi2: 0.0, label: "wind" },
  temperature: { psi0: 0.6, psi1: 0.5, psi2: 0.0, label: "temperature" },
};
export const IMPOSED_LOADS = {
  A: { qk: 2000, Qk: 2000 },
  B: { qk: 3000, Qk: 4000 },
  C1: { qk: 3000, Qk: 4000 },
  C2: { qk: 4000, Qk: 4000 },
  C3: { qk: 5000, Qk: 4000 },
  C4: { qk: 5000, Qk: 7000 },
  C5: { qk: 5000, Qk: 4000 },
  D1: { qk: 5000, Qk: 4000 },
  D2: { qk: 5000, Qk: 7000 },
  E1: { qk: 7500, Qk: 7000 },
  F: { qk: 2500, Qk: 20000 },
  G: { qk: 5000, Qk: 90000 },
  H: { qk: 400, Qk: 1000 },
};
// actions: [{name, type:'G'|'Q'|'A'|'E', category, favourable?}]
// Returns ULS persistent/transient combinations (EN 1990 eq. 6.10), one per
// leading variable action, plus the all-permanent combination.
export function ulsCombinations(actions, opts = {}) {
  const xi = opts.xi ?? 0.85;
  const gammaGsup = opts.gammaGsup ?? 1.35;
  const gammaGinf = opts.gammaGinf ?? 1.0;
  const gammaQ = opts.gammaQ ?? 1.5;
  const permanent = actions.filter((a) => a.type === "G");
  const variable = actions.filter((a) => a.type === "Q");
  const combos = [];
  const baseFactors = (leading) => {
    const factors = {};
    for (const g of permanent)
      factors[g.name] = g.favourable ? gammaGinf : gammaGsup * (opts.useXi && leading ? xi : 1);
    for (const q of variable) {
      if (leading && q.name === leading.name) factors[q.name] = gammaQ;
      else {
        const psi0 = PSI_FACTORS[q.category ?? "B"]?.psi0 ?? 0.7;
        factors[q.name] = gammaQ * psi0;
      }
    }
    return factors;
  };
  if (!variable.length) {
    combos.push({ name: "ULS-G", factors: baseFactors(null) });
  }
  for (const leading of variable) {
    combos.push({
      name: `ULS-${leading.name}`,
      leading: leading.name,
      factors: baseFactors(leading),
    });
  }
  // Favourable permanent variant for uplift / overturning checks.
  const uplift = {};
  for (const g of permanent) uplift[g.name] = gammaGinf;
  for (const q of variable) uplift[q.name] = q.favourable ? 0 : gammaQ;
  combos.push({ name: "ULS-favourable-G", factors: uplift });
  return combos;
}
export function slsCombinations(actions) {
  const permanent = actions.filter((a) => a.type === "G");
  const variable = actions.filter((a) => a.type === "Q");
  const combos = [];
  for (const leading of variable) {
    const characteristic = {};
    const frequent = {};
    for (const g of permanent) {
      characteristic[g.name] = 1;
      frequent[g.name] = 1;
    }
    for (const q of variable) {
      const psi = PSI_FACTORS[q.category ?? "B"] ?? PSI_FACTORS.B;
      if (q.name === leading.name) {
        characteristic[q.name] = 1;
        frequent[q.name] = psi.psi1;
      } else {
        characteristic[q.name] = psi.psi0;
        frequent[q.name] = psi.psi2;
      }
    }
    combos.push({ name: `SLS-char-${leading.name}`, factors: characteristic });
    combos.push({ name: `SLS-freq-${leading.name}`, factors: frequent });
  }
  const quasi = {};
  for (const g of permanent) quasi[g.name] = 1;
  for (const q of variable)
    quasi[q.name] = (PSI_FACTORS[q.category ?? "B"] ?? PSI_FACTORS.B).psi2;
  combos.push({ name: "SLS-quasi-permanent", factors: quasi });
  return combos;
}
export function accidentalCombination(actions, accidentalName) {
  const factors = {};
  for (const a of actions) {
    if (a.type === "G") factors[a.name] = 1;
    else if (a.name === accidentalName) factors[a.name] = 1;
    else if (a.type === "Q") {
      const psi = PSI_FACTORS[a.category ?? "B"] ?? PSI_FACTORS.B;
      factors[a.name] = psi.psi2;
    }
  }
  return { name: `ACC-${accidentalName}`, factors };
}
export function seismicCombination(actions, seismicName) {
  const factors = {};
  for (const a of actions) {
    if (a.type === "G") factors[a.name] = 1;
    else if (a.name === seismicName) factors[a.name] = 1;
    else if (a.type === "Q") {
      const psi = PSI_FACTORS[a.category ?? "B"] ?? PSI_FACTORS.B;
      factors[a.name] = psi.psi2;
    }
  }
  return { name: `SEIS-${seismicName}`, factors };
}
// ---------- Wind (EN 1991-1-4 simplified) ----------
export const TERRAIN = {
  0: { z0: 0.003, zmin: 1 },
  I: { z0: 0.01, zmin: 1 },
  II: { z0: 0.05, zmin: 2 },
  III: { z0: 0.3, zmin: 5 },
  IV: { z0: 1.0, zmin: 10 },
};
export function windBasicVelocity(vb0, opts = {}) {
  const cdir = opts.cdir ?? 1;
  const cseason = opts.cseason ?? 1;
  return cdir * cseason * vb0;
}
export function windMeanVelocity(vb, z, terrain = "II", opts = {}) {
  const t = TERRAIN[terrain];
  if (!t) throw new Error(`unknown terrain ${terrain}`);
  const zEff = Math.max(z, t.zmin);
  const kr = 0.19 * Math.pow(t.z0 / 0.05, 0.07);
  const cr = kr * Math.log(zEff / t.z0);
  const co = opts.orography ?? 1;
  return cr * co * vb;
}
export function windTurbulenceIntensity(z, terrain = "II", opts = {}) {
  const t = TERRAIN[terrain];
  const zEff = Math.max(z, t.zmin);
  const co = opts.orography ?? 1;
  const kI = opts.kI ?? 1;
  return kI / (co * Math.log(zEff / t.z0));
}
export function windPeakPressure(vb, z, terrain = "II", opts = {}) {
  const rho = opts.rho ?? 1.25;
  const vm = windMeanVelocity(vb, z, terrain, opts);
  const iv = windTurbulenceIntensity(z, terrain, opts);
  const qp = (1 + 7 * iv) * 0.5 * rho * vm * vm;
  return { qp, vm, iv, qb: 0.5 * rho * vb * vb };
}
// External pressure coefficients for vertical walls, function of h/d.
export function wallPressureCoefficients(hOverD) {
  const table = [
    [0.25, 0.7, -0.3],
    [1, 0.8, -0.5],
    [5, 0.8, -0.7],
  ];
  if (hOverD <= table[0][0]) return { cpeWindward: table[0][1], cpeLeeward: table[0][2] };
  for (let i = 1; i < table.length; i++) {
    if (hOverD <= table[i][0]) {
      const [x0, w0, l0] = table[i - 1];
      const [x1, w1, l1] = table[i];
      const f = (hOverD - x0) / (x1 - x0);
      return {
        cpeWindward: w0 + f * (w1 - w0),
        cpeLeeward: l0 + f * (l1 - l0),
      };
    }
  }
  return { cpeWindward: 0.8, cpeLeeward: -0.7 };
}
export function roofPressureCoefficients(pitchDeg) {
  const table = [
    [0, -0.7, -0.3],
    [15, -0.9, -0.4],
    [30, -0.5, -0.5],
    [45, 0.0, -0.6],
    [60, 0.7, -0.6],
    [75, 0.8, -0.6],
  ];
  const p = Math.min(75, Math.max(0, pitchDeg));
  for (let i = 1; i < table.length; i++) {
    if (p <= table[i][0]) {
      const [x0, w0, l0] = table[i - 1];
      const [x1, w1, l1] = table[i];
      const f = (p - x0) / (x1 - x0);
      return { cpeWindward: w0 + f * (w1 - w0), cpeLeeward: l0 + f * (l1 - l0) };
    }
  }
  return { cpeWindward: 0.8, cpeLeeward: -0.6 };
}
export function windForce(qp, cpe, cpi, area, cscd = 1) {
  return cscd * qp * (cpe - cpi) * area;
}
// ---------- Snow (EN 1991-1-3 simplified) ----------
export function snowLoadOnRoof(sk, opts = {}) {
  const pitch = opts.pitchDeg ?? 0;
  let mu1;
  if (pitch <= 30) mu1 = 0.8;
  else if (pitch < 60) mu1 = (0.8 * (60 - pitch)) / 30;
  else mu1 = 0;
  const ce = opts.ce ?? 1;
  const ct = opts.ct ?? 1;
  return { s: mu1 * ce * ct * sk, mu1 };
}
export function snowDriftMu2(pitchDeg) {
  if (pitchDeg <= 15) return 0.8;
  if (pitchDeg >= 30) return 0.8 + pitchDeg / 30;
  return 0.8 + pitchDeg / 30;
}
// ---------- Seismic (EN 1998-1 type 1 spectrum) ----------
export const SOIL_SPECTRUM = {
  A: { S: 1.0, TB: 0.15, TC: 0.4, TD: 2.0 },
  B: { S: 1.2, TB: 0.15, TC: 0.5, TD: 2.0 },
  C: { S: 1.15, TB: 0.2, TC: 0.6, TD: 2.0 },
  D: { S: 1.35, TB: 0.2, TC: 0.8, TD: 2.0 },
  E: { S: 1.4, TB: 0.15, TC: 0.5, TD: 2.0 },
};
export function elasticSpectrum(ag, soil = "B", damping = 0.05) {
  const { S, TB, TC, TD } = SOIL_SPECTRUM[soil];
  const eta = Math.max(0.55, Math.sqrt(10 / (5 + damping * 100)));
  return (T) => {
    if (T <= 0) return ag * S;
    if (T < TB) return ag * S * (1 + (T / TB) * (eta * 2.5 - 1));
    if (T < TC) return ag * S * eta * 2.5;
    if (T < TD) return ag * S * eta * 2.5 * (TC / T);
    return ag * S * eta * 2.5 * ((TC * TD) / (T * T));
  };
}
export function designSpectrum(ag, soil = "B", q = 3, beta = 0.2) {
  const { S, TB, TC, TD } = SOIL_SPECTRUM[soil];
  return (T) => {
    if (T <= 0) return ag * S * (2 / 3);
    if (T < TB) return ag * S * (2 / 3 + (T / TB) * (2.5 / q - 2 / 3));
    if (T < TC) return (ag * S * 2.5) / q;
    if (T < TD) return Math.max((ag * S * 2.5 * TC) / (q * T), beta * ag);
    return Math.max((ag * S * 2.5 * TC * TD) / (q * T * T), beta * ag);
  };
}
export function approximatePeriod(height, ct = 0.05) {
  return ct * Math.pow(height, 0.75);
}
export function seismicBaseShear(sd, mass, lambda = 0.85) {
  return sd * mass * lambda;
}
// Lateral force distribution over storeys: Fi proportional to mi*zi.
export function lateralForceDistribution(baseShear, storeys) {
  let denom = 0;
  for (const s of storeys) denom += s.mass * s.z;
  return storeys.map((s) => ({
    z: s.z,
    mass: s.mass,
    force: denom > 0 ? (baseShear * s.mass * s.z) / denom : 0,
  }));
}
// ---------- Earth and water pressure ----------
export function earthPressureCoefficients(phiDeg, deltaDeg = 0) {
  const phi = (phiDeg * Math.PI) / 180;
  const ka = Math.pow(Math.tan(Math.PI / 4 - phi / 2), 2);
  const kp = Math.pow(Math.tan(Math.PI / 4 + phi / 2), 2);
  const k0 = 1 - Math.sin(phi);
  void deltaDeg;
  return { ka, kp, k0 };
}
export function earthPressureAtDepth(z, unitWeight, k, surcharge = 0, cohesion = 0) {
  return Math.max(0, k * (unitWeight * z + surcharge) - 2 * cohesion * Math.sqrt(k));
}
export function hydrostaticPressure(z, rho = 1000) {
  return rho * 9.81 * z;
}
export function hydrostaticResultant(height, width = 1, rho = 1000) {
  const force = 0.5 * rho * 9.81 * height * height * width;
  return { force, lineOfAction: height / 3 };
}
// ---------- Load helpers for frame models ----------
export function tributaryLineLoad(areaLoad, spacing) {
  return areaLoad * spacing;
}
export function slabLoadDistribution(q, lx, ly) {
  const ratio = ly / lx;
  if (ratio >= 2) return { type: "one-way", wx: q, wy: 0 };
  const betaX = Math.pow(ratio, 4) / (1 + Math.pow(ratio, 4));
  return { type: "two-way", qx: q * betaX, qy: q * (1 - betaX) };
}
export function patternLoadCases(spans) {
  const cases = [];
  cases.push({ name: "all", loaded: spans.map(() => true) });
  cases.push({
    name: "alternate-even",
    loaded: spans.map((_, i) => i % 2 === 0),
  });
  cases.push({
    name: "alternate-odd",
    loaded: spans.map((_, i) => i % 2 === 1),
  });
  for (let i = 0; i < spans.length; i++) {
    const loaded = spans.map(() => false);
    loaded[i] = true;
    if (i + 1 < spans.length) loaded[i + 1] = true;
    cases.push({ name: `adjacent-${i}`, loaded });
  }
  return cases;
}
export function movingLoadPositions(spanLength, axleSpacing, step) {
  const positions = [];
  for (let x = -axleSpacing; x <= spanLength + 1e-9; x += step)
    positions.push(x);
  return positions;
}
export function influenceOrdinateSSBeam(x, a, L, quantity = "moment") {
  if (quantity === "reactionA") return (L - a) / L;
  if (quantity === "reactionB") return a / L;
  if (quantity === "moment") {
    if (x <= a) return (x * (L - a)) / L;
    return (a * (L - x)) / L;
  }
  if (quantity === "shear") {
    if (x < a) return -a / L;
    return (L - a) / L;
  }
  throw new Error(`unknown influence quantity ${quantity}`);
}
export function vehicleAxleLoads(model = "LM1") {
  const models = {
    LM1: { axles: [150e3, 150e3], spacing: 1.2, udl: 9000 },
    LM2: { axles: [200e3], spacing: 0, udl: 0 },
    truck: { axles: [60e3, 100e3, 100e3], spacing: 4.0, udl: 0 },
    car: { axles: [15e3, 15e3], spacing: 2.7, udl: 0 },
  };
  const m = models[model];
  if (!m) throw new Error(`unknown vehicle model ${model}`);
  return m;
}
export function temperatureAction(tMax, tMin, t0 = 10) {
  return {
    deltaTUniformRise: tMax - t0,
    deltaTUniformFall: t0 - tMin,
    range: tMax - tMin,
  };
}
export function shrinkageEquivalentTemperature(epsShrinkage, alphaT = 10e-6) {
  return epsShrinkage / alphaT;
}
export function craneLoads(capacity, opts = {}) {
  const phi2 = opts.phi2 ?? 1.15;
  const craneWeight = opts.craneWeight ?? 0.25 * capacity;
  const crabWeight = opts.crabWeight ?? 0.1 * capacity;
  const wheelsPerSide = opts.wheelsPerSide ?? 2;
  const verticalMax =
    (phi2 * capacity + craneWeight + crabWeight) / (2 * wheelsPerSide);
  const verticalMin = (craneWeight + crabWeight) / (2 * wheelsPerSide);
  const horizontal = 0.1 * (capacity + crabWeight);
  return { verticalMax, verticalMin, horizontal };
}
export function fatigueLoadRange(stressRange, cycles, detailCategory = 71) {
  const m = 3;
  const nRef = 2e6;
  const allowable = detailCategory * Math.pow(nRef / cycles, 1 / m);
  return {
    allowableMPa: allowable,
    utilisation: stressRange / allowable,
    damage: Math.pow(stressRange / detailCategory, m) * (cycles / nRef),
  };
}
export function minerDamage(blocks) {
  let damage = 0;
  for (const b of blocks) {
    const cat = b.detailCategory ?? 71;
    damage += Math.pow(b.stressRange / cat, 3) * (b.cycles / 2e6);
  }
  return damage;
}
