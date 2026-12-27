// Cross-section properties and catalogues. SI units (m, m^2, m^4, m^3).
// Ix is the strong-axis second moment for I-sections (depth along local y).
function finishSection(s) {
  s.rx = Math.sqrt(s.Ix / s.A);
  s.ry = Math.sqrt(s.Iy / s.A);
  s.Wx = s.Wx ?? s.Ix / (s.h / 2);
  s.Wy = s.Wy ?? s.Iy / (s.b / 2);
  s.WplX = s.WplX ?? 1.12 * s.Wx;
  s.WplY = s.WplY ?? 1.5 * s.Wy;
  s.massPerM = s.massPerM ?? null;
  return s;
}
export function rectSection(b, h, opts = {}) {
  const A = b * h;
  const Ix = (b * Math.pow(h, 3)) / 12;
  const Iy = (h * Math.pow(b, 3)) / 12;
  const long = Math.max(b, h);
  const short = Math.min(b, h);
  const ratio = long / short;
  const beta = ratio <= 1.5 ? 0.141 : ratio <= 2 ? 0.166 : ratio <= 3 ? 0.196 : ratio <= 5 ? 0.229 : 0.333;
  const J = beta * long * Math.pow(short, 3);
  return finishSection({
    name: opts.name ?? `RECT ${Math.round(b * 1000)}x${Math.round(h * 1000)}`,
    kind: "rect",
    b,
    h,
    A,
    Ix,
    Iy,
    J,
    Cw: 0,
    Wx: (b * h * h) / 6,
    Wy: (h * b * b) / 6,
    WplX: (b * h * h) / 4,
    WplY: (h * b * b) / 4,
    AvY: (5 / 6) * A,
    AvZ: (5 / 6) * A,
    density: opts.density ?? null,
  });
}
export function circleSection(d, opts = {}) {
  const r = d / 2;
  const A = Math.PI * r * r;
  const I = (Math.PI * Math.pow(r, 4)) / 4;
  return finishSection({
    name: opts.name ?? `CIRC D${Math.round(d * 1000)}`,
    kind: "circle",
    b: d,
    h: d,
    A,
    Ix: I,
    Iy: I,
    J: 2 * I,
    Cw: 0,
    Wx: (Math.PI * Math.pow(d, 3)) / 32,
    Wy: (Math.PI * Math.pow(d, 3)) / 32,
    WplX: Math.pow(d, 3) / 6,
    WplY: Math.pow(d, 3) / 6,
    AvY: 0.9 * A,
    AvZ: 0.9 * A,
    density: opts.density ?? null,
  });
}
export function chsSection(d, t, opts = {}) {
  const di = d - 2 * t;
  if (di <= 0) throw new Error("CHS wall too thick");
  const A = (Math.PI / 4) * (d * d - di * di);
  const I = (Math.PI / 64) * (Math.pow(d, 4) - Math.pow(di, 4));
  const W = (2 * I) / d;
  const Wpl = (Math.pow(d, 3) - Math.pow(di, 3)) / 6;
  return finishSection({
    name: opts.name ?? `CHS ${Math.round(d * 1000)}x${t * 1000}`,
    kind: "chs",
    b: d,
    h: d,
    t,
    A,
    Ix: I,
    Iy: I,
    J: 2 * I,
    Cw: 0,
    Wx: W,
    Wy: W,
    WplX: Wpl,
    WplY: Wpl,
    AvY: (2 / Math.PI) * A,
    AvZ: (2 / Math.PI) * A,
    massPerM: A * 7850,
  });
}
export function rhsSection(b, h, t, opts = {}) {
  const bi = b - 2 * t;
  const hi = h - 2 * t;
  if (bi <= 0 || hi <= 0) throw new Error("RHS wall too thick");
  const A = b * h - bi * hi;
  const Ix = (b * Math.pow(h, 3) - bi * Math.pow(hi, 3)) / 12;
  const Iy = (h * Math.pow(b, 3) - hi * Math.pow(bi, 3)) / 12;
  const Am = (b - t) * (h - t);
  const J = (2 * t * Am * Am) / (b + h - 2 * t);
  return finishSection({
    name: opts.name ?? `RHS ${Math.round(h * 1000)}x${Math.round(b * 1000)}x${t * 1000}`,
    kind: "rhs",
    b,
    h,
    t,
    A,
    Ix,
    Iy,
    J,
    Cw: 0,
    Wx: Ix / (h / 2),
    Wy: Iy / (b / 2),
    WplX: (b * h * h - bi * hi * hi) / 4,
    WplY: (h * b * b - hi * bi * bi) / 4,
    AvY: (A * h) / (b + h),
    AvZ: (A * b) / (b + h),
    massPerM: A * 7850,
  });
}
// I-section from three rectangles (fillets neglected; catalogue masses are
// therefore a few percent low, which is stated wherever it matters).
export function iSection(h, b, tw, tf, opts = {}) {
  const hw = h - 2 * tf;
  if (hw <= 0) throw new Error("flanges overlap in I-section");
  const A = 2 * b * tf + hw * tw;
  const Ix =
    (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;
  const Iy = (2 * tf * Math.pow(b, 3) + hw * Math.pow(tw, 3)) / 12;
  const J = (2 * b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
  const hs = h - tf;
  const Cw = (Iy * hs * hs) / 4;
  const WplX = b * tf * (h - tf) + (tw * hw * hw) / 4;
  const WplY = (tf * b * b) / 2 + (hw * tw * tw) / 4;
  const AvZ = Math.max(A - 2 * b * tf + (tw + 2 * (opts.r ?? 0)) * tf, hw * tw);
  return finishSection({
    name: opts.name ?? `I ${Math.round(h * 1000)}x${Math.round(b * 1000)}`,
    kind: opts.kind ?? "i",
    b,
    h,
    tw,
    tf,
    r: opts.r ?? 0,
    A,
    Ix,
    Iy,
    J,
    Cw,
    Wx: Ix / (h / 2),
    Wy: Iy / (b / 2),
    WplX,
    WplY,
    AvY: 2 * b * tf,
    AvZ,
    massPerM: A * 7850,
  });
}
export function channelSection(h, b, tw, tf, opts = {}) {
  const hw = h - 2 * tf;
  const A = 2 * b * tf + hw * tw;
  const xBar =
    (2 * b * tf * (b / 2) + hw * tw * (tw / 2)) / A;
  const Ix = (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;
  const IyRaw =
    (2 * tf * Math.pow(b, 3)) / 12 +
    2 * b * tf * Math.pow(b / 2 - xBar, 2) +
    (hw * Math.pow(tw, 3)) / 12 +
    hw * tw * Math.pow(xBar - tw / 2, 2);
  const J = (2 * b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
  const sec = finishSection({
    name: opts.name ?? `U ${Math.round(h * 1000)}`,
    kind: "channel",
    b,
    h,
    tw,
    tf,
    A,
    Ix,
    Iy: IyRaw,
    J,
    Cw: 0,
    Wx: Ix / (h / 2),
    Wy: IyRaw / Math.max(xBar, b - xBar),
    AvY: 2 * b * tf,
    AvZ: hw * tw,
    massPerM: A * 7850,
  });
  sec.xBar = xBar;
  sec.e0 = xBar;
  return sec;
}
export function angleSection(b, h, t, opts = {}) {
  const A = t * (b + h - t);
  const yBar = (t * h * (h / 2) + t * (b - t) * (t / 2)) / A;
  const xBar = (t * b * (b / 2) + t * (h - t) * (t / 2)) / A;
  const Ix =
    (t * Math.pow(h, 3)) / 12 +
    t * h * Math.pow(h / 2 - yBar, 2) +
    ((b - t) * Math.pow(t, 3)) / 12 +
    t * (b - t) * Math.pow(yBar - t / 2, 2);
  const Iy =
    (t * Math.pow(b, 3)) / 12 +
    t * b * Math.pow(b / 2 - xBar, 2) +
    ((h - t) * Math.pow(t, 3)) / 12 +
    t * (h - t) * Math.pow(xBar - t / 2, 2);
  const J = ((b + h - t) * Math.pow(t, 3)) / 3;
  const sec = finishSection({
    name: opts.name ?? `L ${Math.round(h * 1000)}x${Math.round(b * 1000)}x${t * 1000}`,
    kind: "angle",
    b,
    h,
    t,
    A,
    Ix,
    Iy,
    J,
    Cw: 0,
    Wx: Ix / Math.max(yBar, h - yBar),
    Wy: Iy / Math.max(xBar, b - xBar),
    AvY: b * t,
    AvZ: h * t,
    massPerM: A * 7850,
  });
  sec.xBar = xBar;
  sec.yBar = yBar;
  return sec;
}
export function teeSection(h, b, tw, tf, opts = {}) {
  const hw = h - tf;
  const A = b * tf + hw * tw;
  const yBar = (b * tf * (h - tf / 2) + hw * tw * (hw / 2)) / A;
  const Ix =
    (b * Math.pow(tf, 3)) / 12 +
    b * tf * Math.pow(h - tf / 2 - yBar, 2) +
    (tw * Math.pow(hw, 3)) / 12 +
    hw * tw * Math.pow(yBar - hw / 2, 2);
  const Iy = (tf * Math.pow(b, 3) + hw * Math.pow(tw, 3)) / 12;
  const J = (b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
  const sec = finishSection({
    name: opts.name ?? `T ${Math.round(h * 1000)}x${Math.round(b * 1000)}`,
    kind: "tee",
    b,
    h,
    tw,
    tf,
    A,
    Ix,
    Iy,
    J,
    Cw: 0,
    Wx: Ix / Math.max(yBar, h - yBar),
    Wy: Iy / (b / 2),
    AvY: b * tf,
    AvZ: hw * tw,
    massPerM: A * 7850,
  });
  sec.yBar = yBar;
  return sec;
}
export function plateGirder(hw, tw, bf, tf, opts = {}) {
  const sec = iSection(hw + 2 * tf, bf, tw, tf, {
    name: opts.name ?? `PG ${Math.round((hw + 2 * tf) * 1000)}`,
    kind: "plate-girder",
  });
  sec.hw = hw;
  sec.webSlenderness = hw / tw;
  sec.flangeSlenderness = bf / 2 / tf;
  return sec;
}
// Polygon section properties by line integrals (vertices in order, m).
export function polygonSection(points, opts = {}) {
  const n = points.length;
  if (n < 3) throw new Error("polygon needs at least 3 points");
  let crossSum = 0;
  let cxSum = 0;
  let cySum = 0;
  let ixSum = 0;
  let iySum = 0;
  let ixySum = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % n];
    const cross = x1 * y2 - x2 * y1;
    crossSum += cross;
    cxSum += (x1 + x2) * cross;
    cySum += (y1 + y2) * cross;
    ixSum += cross * (y1 * y1 + y1 * y2 + y2 * y2);
    iySum += cross * (x1 * x1 + x1 * x2 + x2 * x2);
    ixySum += cross * (x1 * y2 + 2 * x1 * y1 + 2 * x2 * y2 + x2 * y1);
  }
  const A = crossSum / 2;
  if (A === 0) throw new Error("degenerate polygon");
  const cx = cxSum / (6 * A);
  const cy = cySum / (6 * A);
  const Ix0 = ixSum / 12;
  const Iy0 = iySum / 12;
  const Ixy0 = ixySum / 24;
  const Ix = Ix0 - A * cy * cy;
  const Iy = Iy0 - A * cx * cx;
  const Ixy = Ixy0 - A * cx * cy;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const b = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const avg = (Ix + Iy) / 2;
  const dev = Math.sqrt(Math.pow((Ix - Iy) / 2, 2) + Ixy * Ixy);
  const sec = finishSection({
    name: opts.name ?? "POLYGON",
    kind: "polygon",
    b,
    h,
    A: Math.abs(A),
    Ix: Math.abs(Ix),
    Iy: Math.abs(Iy),
    Ixy,
    I1: avg + dev,
    I2: avg - dev,
    principalAngle: 0.5 * Math.atan2(-2 * Ixy, Ix - Iy),
    J: Math.abs(Ix) + Math.abs(Iy),
    Cw: 0,
    AvY: (5 / 6) * Math.abs(A),
    AvZ: (5 / 6) * Math.abs(A),
  });
  sec.cx = cx;
  sec.cy = cy;
  return sec;
}
// Built-up section from rectangles {b,h,x,y} with x,y = rectangle centroid.
export function builtUpSection(rects, opts = {}) {
  let A = 0;
  let sx = 0;
  let sy = 0;
  for (const r of rects) {
    const a = r.b * r.h;
    A += a;
    sx += a * r.x;
    sy += a * r.y;
  }
  const cx = sx / A;
  const cy = sy / A;
  let Ix = 0;
  let Iy = 0;
  let J = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    const a = r.b * r.h;
    Ix += (r.b * Math.pow(r.h, 3)) / 12 + a * Math.pow(r.y - cy, 2);
    Iy += (r.h * Math.pow(r.b, 3)) / 12 + a * Math.pow(r.x - cx, 2);
    J += (Math.max(r.b, r.h) * Math.pow(Math.min(r.b, r.h), 3)) / 3;
    minX = Math.min(minX, r.x - r.b / 2);
    maxX = Math.max(maxX, r.x + r.b / 2);
    minY = Math.min(minY, r.y - r.h / 2);
    maxY = Math.max(maxY, r.y + r.h / 2);
  }
  const sec = finishSection({
    name: opts.name ?? "BUILT-UP",
    kind: "built-up",
    b: maxX - minX,
    h: maxY - minY,
    A,
    Ix,
    Iy,
    J,
    Cw: 0,
    AvY: (5 / 6) * A,
    AvZ: (5 / 6) * A,
  });
  sec.cx = cx;
  sec.cy = cy;
  return sec;
}
// Transformed composite section: steel I + concrete slab (short-term n).
export function compositeSection(steel, slabB, slabH, modularRatio) {
  const bEff = slabB / modularRatio;
  const aSlab = bEff * slabH;
  const ySteel = steel.h / 2;
  const ySlab = steel.h + slabH / 2;
  const A = steel.A + aSlab;
  const yBar = (steel.A * ySteel + aSlab * ySlab) / A;
  const Ix =
    steel.Ix +
    steel.A * Math.pow(yBar - ySteel, 2) +
    (bEff * Math.pow(slabH, 3)) / 12 +
    aSlab * Math.pow(ySlab - yBar, 2);
  const sec = finishSection({
    name: `COMP ${steel.name}+${Math.round(slabH * 1000)}`,
    kind: "composite",
    b: Math.max(steel.b, slabB),
    h: steel.h + slabH,
    A,
    Ix,
    Iy: steel.Iy + (slabH * Math.pow(bEff, 3)) / 12,
    J: steel.J,
    Cw: steel.Cw,
    AvY: steel.AvY,
    AvZ: steel.AvZ,
  });
  sec.yBar = yBar;
  sec.steel = steel;
  sec.slabB = slabB;
  sec.slabH = slabH;
  sec.modularRatio = modularRatio;
  return sec;
}
// Catalogue data in mm: [designation, h, b, tw, tf, r]
const IPE_DATA = [
  ["IPE80", 80, 46, 3.8, 5.2, 5],
  ["IPE100", 100, 55, 4.1, 5.7, 7],
  ["IPE120", 120, 64, 4.4, 6.3, 7],
  ["IPE140", 140, 73, 4.7, 6.9, 7],
  ["IPE160", 160, 82, 5.0, 7.4, 9],
  ["IPE180", 180, 91, 5.3, 8.0, 9],
  ["IPE200", 200, 100, 5.6, 8.5, 12],
  ["IPE220", 220, 110, 5.9, 9.2, 12],
  ["IPE240", 240, 120, 6.2, 9.8, 15],
  ["IPE270", 270, 135, 6.6, 10.2, 15],
  ["IPE300", 300, 150, 7.1, 10.7, 15],
  ["IPE330", 330, 160, 7.5, 11.5, 18],
  ["IPE360", 360, 170, 8.0, 12.7, 18],
  ["IPE400", 400, 180, 8.6, 13.5, 21],
  ["IPE450", 450, 190, 9.4, 14.6, 21],
  ["IPE500", 500, 200, 10.2, 16.0, 21],
  ["IPE550", 550, 210, 11.1, 17.2, 24],
  ["IPE600", 600, 220, 12.0, 19.0, 24],
];
const HEA_DATA = [
  ["HEA100", 96, 100, 5.0, 8.0, 12],
  ["HEA120", 114, 120, 5.0, 8.0, 12],
  ["HEA140", 133, 140, 5.5, 8.5, 12],
  ["HEA160", 152, 160, 6.0, 9.0, 15],
  ["HEA180", 171, 180, 6.0, 9.5, 15],
  ["HEA200", 190, 200, 6.5, 10.0, 18],
  ["HEA220", 210, 220, 7.0, 11.0, 18],
  ["HEA240", 230, 240, 7.5, 12.0, 21],
  ["HEA260", 250, 260, 7.5, 12.5, 24],
  ["HEA280", 270, 280, 8.0, 13.0, 24],
  ["HEA300", 290, 300, 8.5, 14.0, 27],
  ["HEA320", 310, 300, 9.0, 15.5, 27],
  ["HEA340", 330, 300, 9.5, 16.5, 27],
  ["HEA360", 350, 300, 10.0, 17.5, 27],
  ["HEA400", 390, 300, 11.0, 19.0, 27],
  ["HEA450", 440, 300, 11.5, 21.0, 27],
  ["HEA500", 490, 300, 12.0, 23.0, 27],
  ["HEA600", 590, 300, 13.0, 25.0, 27],
];
const HEB_DATA = [
  ["HEB100", 100, 100, 6.0, 10.0, 12],
  ["HEB120", 120, 120, 6.5, 11.0, 12],
  ["HEB140", 140, 140, 7.0, 12.0, 12],
  ["HEB160", 160, 160, 8.0, 13.0, 15],
  ["HEB180", 180, 180, 8.5, 14.0, 15],
  ["HEB200", 200, 200, 9.0, 15.0, 18],
  ["HEB220", 220, 220, 9.5, 16.0, 18],
  ["HEB240", 240, 240, 10.0, 17.0, 21],
  ["HEB260", 260, 260, 10.0, 17.5, 24],
  ["HEB280", 280, 280, 10.5, 18.0, 24],
  ["HEB300", 300, 300, 11.0, 19.0, 27],
  ["HEB320", 320, 300, 11.5, 20.5, 27],
  ["HEB340", 340, 300, 12.0, 21.5, 27],
  ["HEB360", 360, 300, 12.5, 22.5, 27],
  ["HEB400", 400, 300, 13.5, 24.0, 27],
  ["HEB450", 450, 300, 14.0, 26.0, 27],
  ["HEB500", 500, 300, 14.5, 28.0, 27],
  ["HEB600", 600, 300, 15.5, 30.0, 27],
];
const HEM_DATA = [
  ["HEM100", 120, 106, 12.0, 20.0, 12],
  ["HEM140", 160, 146, 13.0, 22.0, 12],
  ["HEM180", 200, 186, 14.5, 24.0, 15],
  ["HEM200", 220, 206, 15.0, 25.0, 18],
  ["HEM240", 270, 248, 18.0, 32.0, 21],
  ["HEM300", 340, 310, 21.0, 39.0, 27],
  ["HEM400", 432, 306, 21.0, 40.0, 27],
];
const UPN_DATA = [
  ["UPN80", 80, 45, 6.0, 8.0],
  ["UPN100", 100, 50, 6.0, 8.5],
  ["UPN120", 120, 55, 7.0, 9.0],
  ["UPN140", 140, 60, 7.0, 10.0],
  ["UPN160", 160, 65, 7.5, 10.5],
  ["UPN180", 180, 70, 8.0, 11.0],
  ["UPN200", 200, 75, 8.5, 11.5],
  ["UPN220", 220, 80, 9.0, 12.5],
  ["UPN240", 240, 85, 9.5, 13.0],
  ["UPN260", 260, 90, 10.0, 14.0],
  ["UPN300", 300, 100, 10.0, 15.0],
  ["UPN400", 400, 110, 13.5, 18.0],
];
function catalogueFrom(data, maker) {
  const out = {};
  for (const row of data) out[row[0]] = maker(row);
  return out;
}
export const STEEL_CATALOG = {
  ...catalogueFrom(IPE_DATA, ([name, h, b, tw, tf, r]) =>
    iSection(h / 1000, b / 1000, tw / 1000, tf / 1000, { name, r: r / 1000 }),
  ),
  ...catalogueFrom(HEA_DATA, ([name, h, b, tw, tf, r]) =>
    iSection(h / 1000, b / 1000, tw / 1000, tf / 1000, { name, r: r / 1000 }),
  ),
  ...catalogueFrom(HEB_DATA, ([name, h, b, tw, tf, r]) =>
    iSection(h / 1000, b / 1000, tw / 1000, tf / 1000, { name, r: r / 1000 }),
  ),
  ...catalogueFrom(HEM_DATA, ([name, h, b, tw, tf, r]) =>
    iSection(h / 1000, b / 1000, tw / 1000, tf / 1000, { name, r: r / 1000 }),
  ),
  ...catalogueFrom(UPN_DATA, ([name, h, b, tw, tf]) =>
    channelSection(h / 1000, b / 1000, tw / 1000, tf / 1000, { name }),
  ),
};
const CHS_SIZES = [21.3, 26.9, 33.7, 42.4, 48.3, 60.3, 76.1, 88.9, 114.3, 139.7, 168.3, 193.7, 219.1, 273, 323.9, 355.6, 406.4, 457, 508];
for (const d of CHS_SIZES) {
  for (const t of [3.2, 4, 5, 6.3, 8, 10, 12.5]) {
    if (2 * t < d * 0.6) {
      const name = `CHS${d}x${t}`;
      STEEL_CATALOG[name] = chsSection(d / 1000, t / 1000, { name });
    }
  }
}
const RHS_SIZES = [
  [50, 30], [60, 40], [80, 40], [80, 60], [100, 50], [100, 60],
  [120, 60], [120, 80], [140, 80], [160, 80], [180, 100], [200, 100],
  [200, 120], [250, 150], [300, 200], [400, 200],
];
for (const [h, b] of RHS_SIZES) {
  for (const t of [3, 4, 5, 6.3, 8, 10]) {
    if (2 * t < b) {
      const name = `RHS${h}x${b}x${t}`;
      STEEL_CATALOG[name] = rhsSection(b / 1000, h / 1000, t / 1000, { name });
    }
  }
}
const SHS_SIZES = [40, 50, 60, 70, 80, 90, 100, 120, 140, 150, 180, 200, 250, 300];
for (const s of SHS_SIZES) {
  for (const t of [3, 4, 5, 6.3, 8, 10, 12.5]) {
    if (2 * t < s) {
      const name = `SHS${s}x${t}`;
      STEEL_CATALOG[name] = rhsSection(s / 1000, s / 1000, t / 1000, { name });
    }
  }
}
const ANGLE_SIZES = [40, 50, 60, 70, 80, 90, 100, 120, 150, 200];
for (const s of ANGLE_SIZES) {
  for (const t of [4, 5, 6, 8, 10, 12, 15, 20]) {
    if (t < s / 2) {
      const name = `L${s}x${s}x${t}`;
      STEEL_CATALOG[name] = angleSection(s / 1000, s / 1000, t / 1000, { name });
    }
  }
}
export function steelSection(name) {
  const sec = STEEL_CATALOG[name];
  if (!sec) throw new Error(`unknown steel section ${name}`);
  return sec;
}
export function listSteelSections(prefix = "") {
  return Object.keys(STEEL_CATALOG).filter((n) => n.startsWith(prefix));
}
// Lightest catalogue section (optionally by family) meeting a predicate.
export function lightestSection(predicate, prefix = "") {
  let best = null;
  for (const sec of Object.values(STEEL_CATALOG)) {
    if (prefix && !sec.name.startsWith(prefix)) continue;
    if (!predicate(sec)) continue;
    if (!best || sec.massPerM < best.massPerM) best = sec;
  }
  return best;
}
export const TIMBER_SIZES = [
  [45, 95], [45, 120], [45, 145], [45, 170], [45, 195], [45, 220], [45, 245],
  [60, 120], [60, 160], [60, 200], [60, 240], [80, 160], [80, 200], [80, 240],
  [100, 100], [100, 150], [100, 200], [120, 120], [120, 200], [140, 140],
  [160, 160], [180, 180], [200, 200], [90, 270], [90, 315], [115, 360],
  [140, 400], [160, 480], [200, 600],
];
export const TIMBER_CATALOG = {};
for (const [b, h] of TIMBER_SIZES) {
  const name = `T${b}x${h}`;
  const sec = rectSection(b / 1000, h / 1000, { name });
  sec.kind = "timber-rect";
  TIMBER_CATALOG[name] = sec;
}
export function timberSection(name) {
  const sec = TIMBER_CATALOG[name];
  if (!sec) throw new Error(`unknown timber section ${name}`);
  return sec;
}
export function concreteRect(b, h, opts = {}) {
  const sec = rectSection(b, h, opts);
  sec.kind = "concrete-rect";
  sec.cover = opts.cover ?? 0.035;
  return sec;
}
export function concreteTee(bf, hf, bw, h, opts = {}) {
  const sec = builtUpSection(
    [
      { b: bf, h: hf, x: 0, y: h - hf / 2 },
      { b: bw, h: h - hf, x: 0, y: (h - hf) / 2 },
    ],
    { name: opts.name ?? `CT ${Math.round(bf * 1000)}/${Math.round(h * 1000)}` },
  );
  sec.kind = "concrete-tee";
  sec.bf = bf;
  sec.hf = hf;
  sec.bw = bw;
  sec.cover = opts.cover ?? 0.035;
  return sec;
}
// EC3 cross-section classification for I-sections in bending/compression.
export function classifyISection(sec, fy, opts = {}) {
  const eps = Math.sqrt(235e6 / fy);
  const cFlange = (sec.b - sec.tw - 2 * (sec.r ?? 0)) / 2;
  const flangeRatio = cFlange / sec.tf;
  const cWeb = sec.h - 2 * sec.tf - 2 * (sec.r ?? 0);
  const webRatio = cWeb / sec.tw;
  const compression = opts.compression ?? 0;
  const alpha = Math.min(1, Math.max(0, 0.5 + compression / 2));
  const flangeClass =
    flangeRatio <= 9 * eps ? 1 : flangeRatio <= 10 * eps ? 2 : flangeRatio <= 14 * eps ? 3 : 4;
  let webClass;
  if (alpha > 0.5) {
    const limit1 = (396 * eps) / (13 * alpha - 1);
    const limit2 = (456 * eps) / (13 * alpha - 1);
    webClass = webRatio <= limit1 ? 1 : webRatio <= limit2 ? 2 : webRatio <= 42 * eps ? 3 : 4;
  } else {
    const limit1 = (36 * eps) / alpha;
    const limit2 = (41.5 * eps) / alpha;
    webClass = webRatio <= limit1 ? 1 : webRatio <= limit2 ? 2 : webRatio <= 42 * eps ? 3 : 4;
  }
  return {
    class: Math.max(flangeClass, webClass),
    flangeClass,
    webClass,
    flangeRatio,
    webRatio,
    epsilon: eps,
  };
}
export function classifyCHS(sec, fy) {
  const eps2 = 235e6 / fy;
  const ratio = sec.h / sec.t;
  const cls = ratio <= 50 * eps2 ? 1 : ratio <= 70 * eps2 ? 2 : ratio <= 90 * eps2 ? 3 : 4;
  return { class: cls, ratio, epsilon2: eps2 };
}
export function classifyRHS(sec, fy) {
  const eps = Math.sqrt(235e6 / fy);
  const flangeRatio = (sec.b - 3 * sec.t) / sec.t;
  const webRatio = (sec.h - 3 * sec.t) / sec.t;
  const flangeClass =
    flangeRatio <= 33 * eps ? 1 : flangeRatio <= 38 * eps ? 2 : flangeRatio <= 42 * eps ? 3 : 4;
  const webClass =
    webRatio <= 72 * eps ? 1 : webRatio <= 83 * eps ? 2 : webRatio <= 124 * eps ? 3 : 4;
  return {
    class: Math.max(flangeClass, webClass),
    flangeClass,
    webClass,
    flangeRatio,
    webRatio,
    epsilon: eps,
  };
}
// Effective width factor for a plate element (EC3-1-5), internal element.
export function effectiveWidthFactor(lambdaP, psi = 1) {
  if (lambdaP <= 0.673) return 1;
  const rho = (lambdaP - 0.055 * (3 + psi)) / (lambdaP * lambdaP);
  return Math.min(1, rho);
}
export function plateBucklingStress(t, width, E = 210e9, kSigma = 4) {
  const nu = 0.3;
  const factor = (Math.PI * Math.PI * E) / (12 * (1 - nu * nu));
  return kSigma * factor * Math.pow(t / width, 2);
}
// Element property bundle for the frame solver from a section + material.
export function elementProps(section, material, opts = {}) {
  const E = material.E ?? material.Ecm;
  const G = material.G ?? material.GMean ?? E / (2 * (1 + (material.nu ?? 0.3)));
  return {
    E,
    G,
    A: section.A,
    I: section.Ix,
    Iy: section.Iy,
    Iz: section.Ix,
    J: section.J ?? 0,
    Cw: section.Cw ?? 0,
    AvY: section.AvY ?? section.A,
    AvZ: section.AvZ ?? section.A,
    density: material.density ?? section.density ?? 0,
    alphaT: material.alphaT ?? 0,
    section,
    material,
    shearDeformation: opts.shearDeformation ?? false,
  };
}
export function sectionSummary(sec) {
  return {
    name: sec.name,
    kind: sec.kind,
    b_mm: sec.b * 1000,
    h_mm: sec.h * 1000,
    A_cm2: sec.A * 1e4,
    Ix_cm4: sec.Ix * 1e8,
    Iy_cm4: sec.Iy * 1e8,
    Wx_cm3: sec.Wx * 1e6,
    Wy_cm3: sec.Wy * 1e6,
    WplX_cm3: sec.WplX * 1e6,
    rx_cm: sec.rx * 100,
    ry_cm: sec.ry * 100,
    massPerM: sec.massPerM,
  };
}
