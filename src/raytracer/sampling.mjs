import { Vec3, PI, TAU, clamp, localToWorld } from './vec.mjs';
export function uniformDisk(u1, u2) {
  const r = Math.sqrt(u1), theta = TAU * u2;
  return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
}
export function concentricDisk(u1, u2) {
  const sx = 2 * u1 - 1, sy = 2 * u2 - 1;
  if (sx === 0 && sy === 0) return { x: 0, y: 0 };
  let r, theta;
  if (Math.abs(sx) > Math.abs(sy)) { r = sx; theta = (PI / 4) * (sy / sx); }
  else { r = sy; theta = PI / 2 - (PI / 4) * (sx / sy); }
  return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
}
export function uniformSphere(u1, u2) {
  const z = 1 - 2 * u1, r = Math.sqrt(Math.max(0, 1 - z * z)), phi = TAU * u2;
  return new Vec3(r * Math.cos(phi), r * Math.sin(phi), z);
}
export const uniformSpherePdf = () => 1 / (4 * PI);
export function uniformHemisphere(u1, u2) {
  const z = u1, r = Math.sqrt(Math.max(0, 1 - z * z)), phi = TAU * u2;
  return new Vec3(r * Math.cos(phi), r * Math.sin(phi), z);
}
export const uniformHemispherePdf = () => 1 / (2 * PI);
export function cosineHemisphere(u1, u2) {
  const d = concentricDisk(u1, u2);
  const z = Math.sqrt(Math.max(0, 1 - d.x * d.x - d.y * d.y));
  return new Vec3(d.x, d.y, z);
}
export function cosineHemispherePdf(cosTheta) { return Math.max(0, cosTheta) / PI; }
export function cosinePowerHemisphere(u1, u2, exponent) {
  const cosTheta = Math.pow(u1, 1 / (exponent + 1));
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = TAU * u2;
  return new Vec3(sinTheta * Math.cos(phi), sinTheta * Math.sin(phi), cosTheta);
}
export function cosinePowerPdf(cosTheta, exponent) {
  return cosTheta <= 0 ? 0 : (exponent + 1) / TAU * Math.pow(cosTheta, exponent);
}
export function sampleDirectionCosine(normal, rng) {
  const local = cosineHemisphere(rng.nextFloat(), rng.nextFloat());
  const basis = normal.normalized().orthonormalBasis();
  const mapped = new Vec3(local.x, local.z, local.y);
  const dir = basis.u.scale(mapped.x).add(basis.w.scale(mapped.y)).add(basis.v.scale(mapped.z)).normalized();
  return { direction: dir, pdf: cosineHemispherePdf(Math.max(0, dir.dot(normal.normalized()))) };
}
export function sampleDirectionUniformHemisphere(normal, rng) {
  const local = uniformHemisphere(rng.nextFloat(), rng.nextFloat());
  const n = normal.normalized();
  const basis = n.orthonormalBasis();
  const dir = basis.u.scale(local.x).add(basis.v.scale(local.y)).add(n.scale(local.z)).normalized();
  return { direction: dir, pdf: uniformHemispherePdf() };
}
export function sampleTriangle(u1, u2) {
  const su = Math.sqrt(u1);
  return { b0: 1 - su, b1: u2 * su, b2: 1 - u2 * su - (1 - su) };
}
export function sampleCone(u1, u2, cosThetaMax) {
  const cosTheta = (1 - u1) + u1 * cosThetaMax;
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = TAU * u2;
  return new Vec3(Math.cos(phi) * sinTheta, Math.sin(phi) * sinTheta, cosTheta);
}
export function conePdf(cosThetaMax) { return 1 / (TAU * (1 - cosThetaMax)); }
export function ggxD(cosThetaH, alpha) {
  if (cosThetaH <= 0) return 0;
  const a2 = alpha * alpha;
  const denom = cosThetaH * cosThetaH * (a2 - 1) + 1;
  return a2 / (PI * denom * denom);
}
export function ggxG1(cosTheta, alpha) {
  if (cosTheta <= 0) return 0;
  const a2 = alpha * alpha;
  return 2 * cosTheta / (cosTheta + Math.sqrt(a2 + (1 - a2) * cosTheta * cosTheta));
}
export function ggxG(cosI, cosO, alpha) { return ggxG1(cosI, alpha) * ggxG1(cosO, alpha); }
export function sampleGGX(u1, u2, alpha) {
  const phi = TAU * u1;
  const cosTheta = Math.sqrt((1 - u2) / (1 + (alpha * alpha - 1) * u2));
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  return new Vec3(sinTheta * Math.cos(phi), sinTheta * Math.sin(phi), cosTheta);
}
export function ggxPdf(cosThetaH, cosThetaO, alpha) {
  if (cosThetaO <= 0) return 0;
  return ggxD(cosThetaH, alpha) * cosThetaH / (4 * cosThetaO);
}
export function fresnelSchlick(cosTheta, f0) {
  const m = clamp(1 - cosTheta, 0, 1);
  if (typeof f0 === 'number') return f0 + (1 - f0) * Math.pow(m, 5);
  return f0.add(Vec3.one().sub(f0).scale(Math.pow(m, 5)));
}
export function fresnelDielectric(cosThetaI, etaI, etaT) {
  let cosI = clamp(cosThetaI, -1, 1);
  let ei = etaI, et = etaT;
  if (cosI < 0) { [ei, et] = [et, ei]; cosI = -cosI; }
  const sinI = Math.sqrt(Math.max(0, 1 - cosI * cosI));
  const sinT = ei / et * sinI;
  if (sinT >= 1) return 1;
  const cosT = Math.sqrt(Math.max(0, 1 - sinT * sinT));
  const rPar = (et * cosI - ei * cosT) / (et * cosI + ei * cosT);
  const rPerp = (ei * cosI - et * cosT) / (ei * cosI + et * cosT);
  return (rPar * rPar + rPerp * rPerp) / 2;
}
export function schlickApprox(cosTheta, refIdx) {
  let r0 = (1 - refIdx) / (1 + refIdx); r0 *= r0;
  return r0 + (1 - r0) * Math.pow(1 - cosTheta, 5);
}
export function powerHeuristic(nf, fPdf, ng, gPdf, beta = 2) {
  const f = nf * fPdf, g = ng * gPdf;
  const fp = Math.pow(f, beta), gp = Math.pow(g, beta);
  return fp + gp === 0 ? 0 : fp / (fp + gp);
}
export function balanceHeuristic(nf, fPdf, ng, gPdf) {
  const f = nf * fPdf, g = ng * gPdf;
  return f + g === 0 ? 0 : f / (f + g);
}
export function stratifiedGrid(nx, ny, rng) {
  const pts = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) pts.push({ x: (x + rng.nextFloat()) / nx, y: (y + rng.nextFloat()) / ny });
  return rng.shuffle(pts);
}
export function jitteredSamples(n, rng) {
  const side = Math.ceil(Math.sqrt(n));
  return stratifiedGrid(side, side, rng).slice(0, n);
}
export function poissonDisk(width, height, radius, rng, attempts = 30) {
  const cell = radius / Math.SQRT2;
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const grid = new Array(cols * rows).fill(-1);
  const points = [], active = [];
  const insert = (p) => { grid[Math.floor(p.y / cell) * cols + Math.floor(p.x / cell)] = points.length; points.push(p); active.push(p); };
  insert({ x: rng.range(0, width), y: rng.range(0, height) });
  while (active.length) {
    const idx = rng.int(0, active.length), p = active[idx];
    let found = false;
    for (let k = 0; k < attempts; k++) {
      const ang = rng.range(0, TAU), dist = rng.range(radius, 2 * radius);
      const q = { x: p.x + Math.cos(ang) * dist, y: p.y + Math.sin(ang) * dist };
      if (q.x < 0 || q.y < 0 || q.x >= width || q.y >= height) continue;
      const gx = Math.floor(q.x / cell), gy = Math.floor(q.y / cell);
      let ok = true;
      for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = gx + dx, ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const other = grid[ny * cols + nx];
        if (other >= 0 && Math.hypot(points[other].x - q.x, points[other].y - q.y) < radius) { ok = false; break; }
      }
      if (ok) { insert(q); found = true; break; }
    }
    if (!found) active.splice(idx, 1);
  }
  return points;
}
export function sampleExponentialDisk(u1, u2) {
  const r = Math.sqrt(-Math.log(1 - u1 * 0.999)), theta = TAU * u2;
  return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
}
export function russianRoulette(throughput, rng, minProb = 0.05, maxProb = 0.95) {
  const p = clamp(Math.max(throughput.x, throughput.y, throughput.z), minProb, maxProb);
  if (rng.nextFloat() > p) return { survive: false, probability: p, scale: 0 };
  return { survive: true, probability: p, scale: 1 / p };
}
export function solidAngleToAreaPdf(pdfSolid, distSq, cosTheta) {
  return cosTheta <= 0 ? 0 : pdfSolid * distSq / cosTheta;
}
export function areaToSolidAnglePdf(pdfArea, distSq, cosTheta) {
  return distSq === 0 ? 0 : pdfArea * cosTheta / distSq;
}
export function sampleSphereLight(center, radius, point, rng) {
  const toCenter = center.sub(point);
  const distSq = toCenter.lengthSquared();
  const dist = Math.sqrt(distSq);
  if (dist <= radius) return null;
  const cosThetaMax = Math.sqrt(Math.max(0, 1 - radius * radius / distSq));
  const local = sampleCone(rng.nextFloat(), rng.nextFloat(), cosThetaMax);
  const basis = toCenter.div(dist).orthonormalBasis();
  const dir = basis.u.scale(local.x).add(basis.v.scale(local.y)).add(basis.w.scale(local.z)).normalized();
  return { direction: dir, pdf: conePdf(cosThetaMax), distance: dist, cosThetaMax };
}
