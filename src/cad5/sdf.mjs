import { clamp, requirePositive } from "./grid.mjs";
export function sdfCircle(x, y, cx, cy, radius) {
  const dx = x - cx;
  const dy = y - cy;
  return Math.sqrt(dx * dx + dy * dy) - radius;
}
export function sdfEllipse(x, y, cx, cy, rx, ry) {
  const px = Math.abs(x - cx);
  const py = Math.abs(y - cy);
  const k0 = Math.sqrt((px / rx) * (px / rx) + (py / ry) * (py / ry));
  const k1 = Math.sqrt((px / (rx * rx)) * (px / (rx * rx)) + (py / (ry * ry)) * (py / (ry * ry)));
  if (k1 === 0) {
    return -Math.min(rx, ry);
  }
  return k0 * (k0 - 1) / k1;
}
export function sdfBox(x, y, cx, cy, halfWidth, halfHeight, angle = 0) {
  let px = x - cx;
  let py = y - cy;
  if (angle !== 0) {
    const c = Math.cos(-angle);
    const s = Math.sin(-angle);
    const rx = px * c - py * s;
    const ry = px * s + py * c;
    px = rx;
    py = ry;
  }
  const qx = Math.abs(px) - halfWidth;
  const qy = Math.abs(py) - halfHeight;
  const outsideX = Math.max(qx, 0);
  const outsideY = Math.max(qy, 0);
  const outside = Math.sqrt(outsideX * outsideX + outsideY * outsideY);
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside;
}
export function sdfRoundedBox(x, y, cx, cy, halfWidth, halfHeight, cornerRadius) {
  const r = Math.min(cornerRadius, halfWidth, halfHeight);
  return sdfBox(x, y, cx, cy, halfWidth - r, halfHeight - r) - r;
}
export function sdfSegment(x, y, ax, ay, bx, by, thickness) {
  const pax = x - ax;
  const pay = y - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom === 0 ? 0 : clamp((pax * bax + pay * bay) / denom, 0, 1);
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.sqrt(dx * dx + dy * dy) - thickness;
}
export function sdfUnion(a, b) {
  return Math.min(a, b);
}
export function sdfIntersection(a, b) {
  return Math.max(a, b);
}
export function sdfSubtract(a, b) {
  return Math.max(a, -b);
}
export function sdfSmoothUnion(a, b, k) {
  requirePositive("k", k);
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}
export function nacaThickness(x, thicknessRatio) {
  const xc = clamp(x, 0, 1);
  const a0 = 0.2969;
  const a1 = -0.126;
  const a2 = -0.3516;
  const a3 = 0.2843;
  const a4 = -0.1036;
  const root = Math.sqrt(xc);
  const poly = a0 * root + a1 * xc + a2 * xc * xc + a3 * xc * xc * xc + a4 * xc * xc * xc * xc;
  return 5 * thicknessRatio * poly;
}
export function nacaCamberLine(x, maxCamber, camberPosition) {
  if (maxCamber === 0 || camberPosition === 0) {
    return { y: 0, dydx: 0 };
  }
  const m = maxCamber;
  const p = camberPosition;
  if (x < p) {
    const y = m / (p * p) * (2 * p * x - x * x);
    const dydx = 2 * m / (p * p) * (p - x);
    return { y, dydx };
  }
  const q = 1 - p;
  const y = m / (q * q) * ((1 - 2 * p) + 2 * p * x - x * x);
  const dydx = 2 * m / (q * q) * (p - x);
  return { y, dydx };
}
export function parseNacaCode(code) {
  const text = String(code).padStart(4, "0");
  if (!/^\d{4}$/.test(text)) {
    throw new RangeError("NACA code must have four digits");
  }
  const maxCamber = Number(text[0]) / 100;
  const camberPosition = Number(text[1]) / 10;
  const thicknessRatio = Number(text.slice(2)) / 100;
  if (thicknessRatio <= 0) {
    throw new RangeError("NACA thickness must be positive");
  }
  return { code: text, maxCamber, camberPosition, thicknessRatio };
}
export function nacaSurfacePoints(code, chord, count = 80) {
  const spec = parseNacaCode(code);
  const upper = [];
  const lower = [];
  for (let k = 0; k <= count; k++) {
    const beta = Math.PI * k / count;
    const x = 0.5 * (1 - Math.cos(beta));
    const yt = nacaThickness(x, spec.thicknessRatio);
    const camber = nacaCamberLine(x, spec.maxCamber, spec.camberPosition);
    const theta = Math.atan(camber.dydx);
    const xu = x - yt * Math.sin(theta);
    const yu = camber.y + yt * Math.cos(theta);
    const xl = x + yt * Math.sin(theta);
    const yl = camber.y - yt * Math.cos(theta);
    upper.push([xu * chord, yu * chord]);
    lower.push([xl * chord, yl * chord]);
  }
  return { spec, upper, lower };
}
export function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom === 0 ? 0 : clamp(((px - ax) * bax + (py - ay) * bay) / denom, 0, 1);
  const cx = ax + bax * h;
  const cy = ay + bay * h;
  const dx = px - cx;
  const dy = py - cy;
  return Math.sqrt(dx * dx + dy * dy);
}
export function pointInPolygon(px, py, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const crosses = (yi > py) !== (yj > py);
    if (crosses) {
      const xAtY = xi + (py - yi) * (xj - xi) / (yj - yi);
      if (px < xAtY) {
        inside = !inside;
      }
    }
  }
  return inside;
}
export function polygonSdf(px, py, polygon) {
  let minimum = Number.POSITIVE_INFINITY;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const d = pointSegmentDistance(px, py, polygon[j][0], polygon[j][1], polygon[i][0], polygon[i][1]);
    if (d < minimum) {
      minimum = d;
    }
  }
  return pointInPolygon(px, py, polygon) ? -minimum : minimum;
}
export class Obstacle {
  constructor(kind, params) {
    this.kind = kind;
    this.params = { ...params };
    this.name = params.name ?? kind;
    this.polygon = null;
    if (kind === "naca") {
      this.buildNacaPolygon();
    }
    if (kind === "polygon") {
      this.polygon = params.points.map((p) => [p[0], p[1]]);
    }
  }
  buildNacaPolygon() {
    const chord = this.params.chord ?? 0.4;
    const cx = this.params.cx ?? 0.5;
    const cy = this.params.cy ?? 0.5;
    const angle = this.params.angle ?? 0;
    const surface = nacaSurfacePoints(this.params.code ?? "0012", chord, this.params.samples ?? 90);
    const points = [];
    for (const point of surface.upper) {
      points.push(point);
    }
    for (let k = surface.lower.length - 2; k >= 1; k--) {
      points.push(surface.lower[k]);
    }
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.polygon = points.map(([x, y]) => {
      const lx = x - chord * 0.25;
      const ly = y;
      return [cx + lx * c - ly * s, cy + lx * s + ly * c];
    });
    this.spec = surface.spec;
  }
  sdf(x, y) {
    const p = this.params;
    if (this.kind === "circle") {
      return sdfCircle(x, y, p.cx, p.cy, p.radius);
    }
    if (this.kind === "ellipse") {
      return sdfEllipse(x, y, p.cx, p.cy, p.rx, p.ry);
    }
    if (this.kind === "box" || this.kind === "rectangle") {
      return sdfBox(x, y, p.cx, p.cy, p.halfWidth, p.halfHeight, p.angle ?? 0);
    }
    if (this.kind === "roundedBox") {
      return sdfRoundedBox(x, y, p.cx, p.cy, p.halfWidth, p.halfHeight, p.cornerRadius ?? 0.02);
    }
    if (this.kind === "segment" || this.kind === "plate") {
      return sdfSegment(x, y, p.ax, p.ay, p.bx, p.by, p.thickness ?? 0.01);
    }
    if (this.kind === "naca" || this.kind === "polygon") {
      return polygonSdf(x, y, this.polygon);
    }
    throw new RangeError("unknown obstacle kind " + this.kind);
  }
  contains(x, y) {
    return this.sdf(x, y) < 0;
  }
  normal(x, y, eps = 1e-5) {
    const gx = this.sdf(x + eps, y) - this.sdf(x - eps, y);
    const gy = this.sdf(x, y + eps) - this.sdf(x, y - eps);
    const length = Math.sqrt(gx * gx + gy * gy);
    if (length === 0) {
      return [1, 0];
    }
    return [gx / length, gy / length];
  }
  characteristicLength() {
    const p = this.params;
    if (this.kind === "circle") {
      return 2 * p.radius;
    }
    if (this.kind === "ellipse") {
      return 2 * Math.max(p.rx, p.ry);
    }
    if (this.kind === "box" || this.kind === "rectangle" || this.kind === "roundedBox") {
      return 2 * p.halfHeight;
    }
    if (this.kind === "naca") {
      return p.chord ?? 0.4;
    }
    if (this.kind === "segment" || this.kind === "plate") {
      const dx = p.bx - p.ax;
      const dy = p.by - p.ay;
      return Math.sqrt(dx * dx + dy * dy);
    }
    return 1;
  }
  projectedAreaPerDepth() {
    return this.characteristicLength();
  }
  describe() {
    return {
      kind: this.kind,
      name: this.name,
      characteristicLength: this.characteristicLength(),
      params: { ...this.params },
    };
  }
}
export function circleObstacle(cx, cy, radius, name) {
  requirePositive("radius", radius);
  return new Obstacle("circle", { cx, cy, radius, name: name ?? "circle" });
}
export function rectangleObstacle(cx, cy, width, height, angle = 0, name) {
  requirePositive("width", width);
  requirePositive("height", height);
  return new Obstacle("box", {
    cx,
    cy,
    halfWidth: width / 2,
    halfHeight: height / 2,
    angle,
    name: name ?? "rectangle",
  });
}
export function ellipseObstacle(cx, cy, rx, ry, name) {
  requirePositive("rx", rx);
  requirePositive("ry", ry);
  return new Obstacle("ellipse", { cx, cy, rx, ry, name: name ?? "ellipse" });
}
export function plateObstacle(ax, ay, bx, by, thickness = 0.01, name) {
  requirePositive("thickness", thickness);
  return new Obstacle("segment", { ax, ay, bx, by, thickness, name: name ?? "plate" });
}
export function nacaObstacle(code, cx, cy, chord, angle = 0, name) {
  requirePositive("chord", chord);
  return new Obstacle("naca", {
    code,
    cx,
    cy,
    chord,
    angle,
    name: name ?? ("NACA " + code),
  });
}
export function combinedSdf(obstacles, x, y) {
  let value = Number.POSITIVE_INFINITY;
  for (const obstacle of obstacles) {
    value = Math.min(value, obstacle.sdf(x, y));
  }
  return value;
}
export function rasterizeObstacles(grid, obstacles, options = {}) {
  const margin = options.margin ?? 0;
  let solidCount = 0;
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.cellCenterX(i);
      const y = grid.cellCenterY(j);
      const distance = combinedSdf(obstacles, x, y);
      const idx = grid.cellIndex(i, j);
      grid.sdf[idx] = distance;
      grid.solid[idx] = distance < margin ? 1 : 0;
      if (grid.solid[idx] === 1) {
        solidCount++;
      }
    }
  }
  grid.enforceSolidFaces();
  grid.zeroSolidCells();
  return solidCount;
}
export function addObstacleToGrid(grid, obstacle) {
  let added = 0;
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.cellCenterX(i);
      const y = grid.cellCenterY(j);
      const distance = obstacle.sdf(x, y);
      const idx = grid.cellIndex(i, j);
      if (distance < grid.sdf[idx]) {
        grid.sdf[idx] = distance;
      }
      if (distance < 0 && grid.solid[idx] === 0) {
        grid.solid[idx] = 1;
        added++;
      }
    }
  }
  grid.enforceSolidFaces();
  return added;
}
export function sdfGradient(grid, i, j) {
  const left = grid.sdf[grid.cellIndex(Math.max(i - 1, 0), j)];
  const right = grid.sdf[grid.cellIndex(Math.min(i + 1, grid.nx - 1), j)];
  const bottom = grid.sdf[grid.cellIndex(i, Math.max(j - 1, 0))];
  const top = grid.sdf[grid.cellIndex(i, Math.min(j + 1, grid.ny - 1))];
  const gx = (right - left) / (2 * grid.dx);
  const gy = (top - bottom) / (2 * grid.dy);
  const length = Math.sqrt(gx * gx + gy * gy);
  if (!Number.isFinite(length) || length === 0) {
    return [1, 0];
  }
  return [gx / length, gy / length];
}
export function boundaryCells(grid) {
  const cells = [];
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      if (!grid.isFluid(i, j)) {
        continue;
      }
      const touchesSolid = grid.isSolid(i - 1, j) || grid.isSolid(i + 1, j) ||
        grid.isSolid(i, j - 1) || grid.isSolid(i, j + 1);
      const nearSurface = Math.abs(grid.sdf[grid.cellIndex(i, j)]) < 1.5 * Math.max(grid.dx, grid.dy);
      if (touchesSolid || nearSurface) {
        cells.push({ i, j, x: grid.cellCenterX(i), y: grid.cellCenterY(j) });
      }
    }
  }
  return cells;
}
export function solidBoundaryFaces(grid) {
  const faces = [];
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      if (!grid.isFluid(i, j)) {
        continue;
      }
      if (i + 1 < grid.nx && grid.isSolid(i + 1, j)) {
        faces.push({ i, j, nx: 1, ny: 0, area: grid.dy, side: "right" });
      }
      if (i - 1 >= 0 && grid.isSolid(i - 1, j)) {
        faces.push({ i, j, nx: -1, ny: 0, area: grid.dy, side: "left" });
      }
      if (j + 1 < grid.ny && grid.isSolid(i, j + 1)) {
        faces.push({ i, j, nx: 0, ny: 1, area: grid.dx, side: "top" });
      }
      if (j - 1 >= 0 && grid.isSolid(i, j - 1)) {
        faces.push({ i, j, nx: 0, ny: -1, area: grid.dx, side: "bottom" });
      }
    }
  }
  return faces;
}
export function blockageRatio(grid) {
  return grid.solidCellCount() / grid.cellCount;
}
export function frontalBlockage(grid, obstacles) {
  if (obstacles.length === 0) {
    return 0;
  }
  let projected = 0;
  for (const obstacle of obstacles) {
    projected += obstacle.characteristicLength();
  }
  return projected / grid.ly;
}
