import { Vec2, BBox, polygonArea, pointInPolygon } from "./geometry.mjs";
import { cleanPolygon } from "./clipping.mjs";
export const HATCH_PATTERNS = {
  SOLID: { name: "SOLID", families: [], description: "Solid fill" },
  ANSI31: { name: "ANSI31", families: [{ angle: 45, spacing: 3.175, offset: 0 }], description: "Iron, brick, stone" },
  ANSI32: { name: "ANSI32", families: [{ angle: 45, spacing: 3.175, offset: 0 }, { angle: 135, spacing: 3.175, offset: 0 }], description: "Steel" },
  ANSI33: { name: "ANSI33", families: [{ angle: 45, spacing: 2.2, offset: 0 }, { angle: 135, spacing: 4.4, offset: 0 }], description: "Bronze, brass, copper" },
  ANSI34: { name: "ANSI34", families: [{ angle: 45, spacing: 3.175, offset: 0 }, { angle: 45, spacing: 3.175, offset: 1.1 }], description: "Plastic, rubber" },
  ANSI35: { name: "ANSI35", families: [{ angle: 45, spacing: 3.175, offset: 0 }, { angle: 0, spacing: 6.35, offset: 0 }], description: "Fire brick" },
  ANSI36: { name: "ANSI36", families: [{ angle: 45, spacing: 3.175, offset: 0 }, { angle: 135, spacing: 3.175, offset: 0 }, { angle: 0, spacing: 6.35, offset: 0 }], description: "Marble, slate, glass" },
  ANSI37: { name: "ANSI37", families: [{ angle: 45, spacing: 2.5, offset: 0 }, { angle: 45, spacing: 2.5, offset: 0.8 }, { angle: 135, spacing: 5, offset: 0 }], description: "Lead, zinc" },
  ANSI38: { name: "ANSI38", families: [{ angle: 45, spacing: 3.175, offset: 0 }, { angle: 90, spacing: 6.35, offset: 0 }], description: "Aluminum" },
  ARCONC: { name: "AR-CONC", families: [{ angle: 0, spacing: 12, offset: 0, dash: [2, 6] }, { angle: 60, spacing: 9, offset: 3, dash: [1, 7] }], description: "Concrete aggregate" },
  ARBRSTD: { name: "AR-BRSTD", families: [{ angle: 0, spacing: 4, offset: 0 }, { angle: 90, spacing: 8, offset: 0, dash: [4, 4] }], description: "Brick standard" },
  EARTH: { name: "EARTH", families: [{ angle: 45, spacing: 4, offset: 0, dash: [8, 2, 2, 2] }, { angle: 135, spacing: 4, offset: 2, dash: [8, 2, 2, 2] }], description: "Earth" },
  GRASS: { name: "GRASS", families: [{ angle: 90, spacing: 3, offset: 0, dash: [3, 5] }, { angle: 75, spacing: 4, offset: 1, dash: [2, 6] }], description: "Grass" },
  GRAVEL: { name: "GRAVEL", families: [{ angle: 0, spacing: 5, offset: 0, dash: [1, 4] }, { angle: 60, spacing: 5, offset: 2, dash: [1, 4] }, { angle: 120, spacing: 5, offset: 4, dash: [1, 4] }], description: "Gravel" },
  NET: { name: "NET", families: [{ angle: 0, spacing: 5, offset: 0 }, { angle: 90, spacing: 5, offset: 0 }], description: "Net grid" },
  NET3: { name: "NET3", families: [{ angle: 0, spacing: 5, offset: 0 }, { angle: 60, spacing: 5, offset: 0 }, { angle: 120, spacing: 5, offset: 0 }], description: "Triangular net" },
  SQUARE: { name: "SQUARE", families: [{ angle: 45, spacing: 5, offset: 0 }, { angle: 135, spacing: 5, offset: 0 }], description: "Squares" },
  DOTS: { name: "DOTS", families: [{ angle: 0, spacing: 4, offset: 0, dash: [0.5, 3.5] }, { angle: 90, spacing: 4, offset: 0, dash: [0.5, 3.5] }], description: "Dots" },
  CROSS: { name: "CROSS", families: [{ angle: 0, spacing: 6, offset: 0, dash: [3, 3] }, { angle: 90, spacing: 6, offset: 0, dash: [3, 3] }], description: "Crosses" },
  INSUL: { name: "INSUL", families: [{ angle: 0, spacing: 6, offset: 0, dash: [6, 2] }, { angle: 90, spacing: 3, offset: 0, dash: [2, 4] }], description: "Insulation" },
  WOOD: { name: "WOOD", families: [{ angle: 0, spacing: 3, offset: 0 }, { angle: 0, spacing: 3, offset: 1.2, dash: [10, 4] }], description: "Wood grain" },
};
export function getHatchPattern(name) {
  const key = String(name).toUpperCase().replace("-", "");
  for (const pattern of Object.values(HATCH_PATTERNS)) {
    if (pattern.name.toUpperCase().replace("-", "") === key) return pattern;
  }
  throw new Error(`unknown hatch pattern: ${name}`);
}
function scanlineIntersections(polygon, origin, direction, normal, offsetValue) {
  const ts = [];
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = Vec2.from(polygon[i]);
    const b = Vec2.from(polygon[(i + 1) % n]);
    const da = a.sub(origin).dot(normal) - offsetValue;
    const db = b.sub(origin).dot(normal) - offsetValue;
    if ((da < 0 && db < 0) || (da > 0 && db > 0)) continue;
    if (Math.abs(da - db) < 1e-12) continue;
    const tEdge = da / (da - db);
    if (tEdge < 0 || tEdge > 1) continue;
    const point = a.add(b.sub(a).scale(tEdge));
    ts.push(point.sub(origin).dot(direction));
  }
  ts.sort((x, y) => x - y);
  const deduped = [];
  for (const t of ts) {
    if (!deduped.length || Math.abs(t - deduped[deduped.length - 1]) > 1e-9) deduped.push(t);
  }
  return deduped;
}
function applyDash(start, end, dash, phase = 0) {
  if (!dash || !dash.length) return [[start, end]];
  const a = Vec2.from(start);
  const b = Vec2.from(end);
  const length = a.distanceTo(b);
  if (length === 0) return [];
  const dir = b.sub(a).normalize();
  const cycle = dash.reduce((acc, v) => acc + Math.abs(v), 0);
  if (cycle === 0) return [[start, end]];
  const segments = [];
  let pos = -phase;
  let idx = 0;
  let drawing = true;
  while (pos < length) {
    const step = Math.abs(dash[idx % dash.length]);
    const segStart = Math.max(0, pos);
    const segEnd = Math.min(length, pos + step);
    if (drawing && segEnd > segStart) {
      segments.push([
        { x: a.x + dir.x * segStart, y: a.y + dir.y * segStart },
        { x: a.x + dir.x * segEnd, y: a.y + dir.y * segEnd },
      ]);
    }
    pos += step;
    idx += 1;
    drawing = !drawing;
    if (step === 0) break;
  }
  return segments;
}
export function generateHatchSegments(boundary, opts = {}) {
  const outer = cleanPolygon(boundary);
  if (outer.length < 3) return [];
  const pattern = typeof opts.pattern === "string" || opts.pattern === undefined
    ? getHatchPattern(opts.pattern ?? "ANSI31")
    : opts.pattern;
  if (pattern.name === "SOLID") return [];
  const scale = opts.scale ?? 1;
  const baseAngle = ((opts.angle ?? 0) * Math.PI) / 180;
  const holes = (opts.holes ?? []).map(cleanPolygon).filter((h) => h.length >= 3);
  const box = BBox.fromPoints(outer);
  const origin = opts.origin ?? { x: box.minX, y: box.minY };
  const segments = [];
  for (const family of pattern.families) {
    const angle = baseAngle + (family.angle * Math.PI) / 180;
    const spacing = (opts.spacing ?? family.spacing) * scale;
    if (!(spacing > 0)) continue;
    const direction = new Vec2(Math.cos(angle), Math.sin(angle));
    const normal = direction.perpendicular(true);
    let minOffset = Infinity;
    let maxOffset = -Infinity;
    for (const p of outer) {
      const value = Vec2.from(p).sub(origin).dot(normal);
      minOffset = Math.min(minOffset, value);
      maxOffset = Math.max(maxOffset, value);
    }
    const familyOffset = (family.offset ?? 0) * scale;
    const firstLine = Math.ceil((minOffset - familyOffset) / spacing);
    const lastLine = Math.floor((maxOffset - familyOffset) / spacing);
    for (let line = firstLine; line <= lastLine; line++) {
      const offsetValue = familyOffset + line * spacing;
      const crossings = scanlineIntersections(outer, origin, direction, normal, offsetValue);
      const intervals = [];
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        intervals.push([crossings[i], crossings[i + 1]]);
      }
      let clipped = intervals;
      for (const hole of holes) {
        const holeCrossings = scanlineIntersections(hole, origin, direction, normal, offsetValue);
        const holeIntervals = [];
        for (let i = 0; i + 1 < holeCrossings.length; i += 2) holeIntervals.push([holeCrossings[i], holeCrossings[i + 1]]);
        const next = [];
        for (const [s, e] of clipped) {
          let pieces = [[s, e]];
          for (const [hs, he] of holeIntervals) {
            const kept = [];
            for (const [ps, pe] of pieces) {
              if (he <= ps || hs >= pe) kept.push([ps, pe]);
              else {
                if (hs > ps) kept.push([ps, hs]);
                if (he < pe) kept.push([he, pe]);
              }
            }
            pieces = kept;
          }
          next.push(...pieces);
        }
        clipped = next;
      }
      const base = Vec2.from(origin).add(normal.scale(offsetValue));
      for (const [s, e] of clipped) {
        if (e - s < 1e-9) continue;
        const start = base.add(direction.scale(s));
        const end = base.add(direction.scale(e));
        const dash = family.dash ? family.dash.map((v) => v * scale) : null;
        for (const [ds, de] of applyDash(start, end, dash)) {
          segments.push({ p1: ds, p2: de, angle, spacing });
        }
      }
    }
  }
  return segments;
}
export function hatchArea(boundary, holes = []) {
  let area = polygonArea(boundary);
  for (const hole of holes) area -= polygonArea(hole);
  return Math.max(0, area);
}
export function hatchTotalLength(segments) {
  return segments.reduce((acc, s) => acc + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y), 0);
}
export function validateHatchBoundary(boundary, holes = []) {
  const errors = [];
  if (!Array.isArray(boundary) || boundary.length < 3) errors.push("boundary needs at least 3 points");
  if (polygonArea(boundary ?? []) < 1e-12) errors.push("boundary has zero area");
  holes.forEach((hole, i) => {
    if (hole.length < 3) errors.push(`hole ${i} needs at least 3 points`);
    for (const p of hole) {
      if (!pointInPolygon(p, boundary)) {
        errors.push(`hole ${i} lies outside boundary`);
        break;
      }
    }
  });
  return errors;
}
export function gradientStops(kind = "linear", colors = ["#000000", "#ffffff"]) {
  const presets = {
    linear: [0, 0.5, 1],
    cylindrical: [0, 0.25, 0.5, 0.75, 1],
    spherical: [0, 0.35, 0.7, 1],
    hemispherical: [0, 0.5, 0.85, 1],
    curved: [0, 0.2, 0.45, 0.75, 1],
  };
  const positions = presets[kind] ?? presets.linear;
  return positions.map((offset, i) => {
    const t = i / Math.max(1, positions.length - 1);
    const colorIndex = Math.min(colors.length - 1, Math.floor(t * colors.length));
    return { offset, color: colors[colorIndex], opacity: 1 - offset * 0.15 };
  });
}
export function estimateHatchLineCount(boundary, patternName = "ANSI31", scale = 1) {
  const pattern = getHatchPattern(patternName);
  const box = BBox.fromPoints(boundary);
  const diagonal = Math.hypot(box.width(), box.height());
  let count = 0;
  for (const family of pattern.families) count += Math.ceil(diagonal / (family.spacing * scale));
  return count;
}
