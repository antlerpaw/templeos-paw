// labels.js — symbol/label placement with collision detection for
// offline-rendered vector tiles. Greedy placement by priority over a
// spatial-hash collision index; multiple anchor candidates per label;
// line-following label anchors. No dependencies.

export const ANCHORS = Object.freeze([
  'center', 'top', 'bottom', 'left', 'right',
  'top-left', 'top-right', 'bottom-left', 'bottom-right',
]);

// Rough per-character advance widths as a fraction of font size. Good
// enough for collision boxes when real glyph metrics are unavailable
// offline; callers with font metrics can pass measureText instead.
const NARROW = new Set("iljtf.,:;'!|()[] ".split(''));
const WIDE = new Set('mwMW@%'.split(''));

export function estimateCharWidth(char, fontSize) {
  if (char === ' ') return fontSize * 0.28;
  if (NARROW.has(char)) return fontSize * 0.32;
  if (WIDE.has(char)) return fontSize * 0.92;
  if (char >= 'A' && char <= 'Z') return fontSize * 0.68;
  if (char >= '0' && char <= '9') return fontSize * 0.56;
  // CJK and other wide scripts.
  if (char.codePointAt(0) >= 0x2e80) return fontSize * 1.0;
  return fontSize * 0.54;
}

export function estimateTextWidth(text, fontSize = 12, letterSpacing = 0) {
  let width = 0;
  for (const char of String(text)) {
    width += estimateCharWidth(char, fontSize) + letterSpacing;
  }
  return width;
}

/** Greedy word wrap to maxWidth (pixels). Long words are hard-split. */
export function wrapText(text, maxWidth, fontSize = 12, measure = null) {
  const widthOf = measure ?? ((t) => estimateTextWidth(t, fontSize));
  const words = String(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let line = '';
  const pushWord = (word) => {
    if (widthOf(word) <= maxWidth) {
      line = word;
      return;
    }
    // Hard-split an over-long word by characters.
    let chunk = '';
    for (const char of word) {
      if (chunk && widthOf(chunk + char) > maxWidth) {
        lines.push(chunk);
        chunk = char;
      } else {
        chunk += char;
      }
    }
    line = chunk;
  };
  for (const word of words) {
    if (!line) {
      pushWord(word);
    } else if (widthOf(`${line} ${word}`) <= maxWidth) {
      line = `${line} ${word}`;
    } else {
      lines.push(line);
      line = '';
      pushWord(word);
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function measureLabel(text, {
  fontSize = 12,
  maxWidth = Infinity,
  lineHeight = 1.2,
  letterSpacing = 0,
  measureText = null,
} = {}) {
  const widthOf = measureText
    ?? ((t) => estimateTextWidth(t, fontSize, letterSpacing));
  const lines = Number.isFinite(maxWidth)
    ? wrapText(text, maxWidth, fontSize, widthOf)
    : [String(text)];
  const width = lines.reduce((max, line) => Math.max(max, widthOf(line)), 0);
  return {
    lines,
    width,
    height: lines.length * fontSize * lineHeight,
    fontSize,
  };
}

// --------------------------------------------------------------------- boxes

export function makeBox(x, y, width, height) {
  return { minX: x, minY: y, maxX: x + width, maxY: y + height, width, height };
}

export function expandBox(box, padding) {
  return {
    minX: box.minX - padding,
    minY: box.minY - padding,
    maxX: box.maxX + padding,
    maxY: box.maxY + padding,
    width: box.width + padding * 2,
    height: box.height + padding * 2,
  };
}

export function boxesOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX
    && a.minY < b.maxY && a.maxY > b.minY;
}

export function boxContainsPoint(box, x, y) {
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
}

export function boxArea(box) {
  return Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY);
}

export function boxIntersectionArea(a, b) {
  const width = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const height = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * Spatial-hash collision index. Boxes are registered in every grid cell
 * they touch, so collision queries only test nearby boxes.
 */
export class CollisionIndex {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.boxes = new Map();
  }

  get size() {
    return this.boxes.size;
  }

  cellKeysFor(box) {
    const keys = [];
    const minCx = Math.floor(box.minX / this.cellSize);
    const maxCx = Math.floor(box.maxX / this.cellSize);
    const minCy = Math.floor(box.minY / this.cellSize);
    const maxCy = Math.floor(box.maxY / this.cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) keys.push(`${cx},${cy}`);
    }
    return keys;
  }

  insert(box, id) {
    if (this.boxes.has(id)) this.remove(id);
    this.boxes.set(id, box);
    for (const key of this.cellKeysFor(box)) {
      if (!this.cells.has(key)) this.cells.set(key, new Set());
      this.cells.get(key).add(id);
    }
    return this;
  }

  remove(id) {
    const box = this.boxes.get(id);
    if (!box) return false;
    for (const key of this.cellKeysFor(box)) {
      const cell = this.cells.get(key);
      if (cell) {
        cell.delete(id);
        if (!cell.size) this.cells.delete(key);
      }
    }
    this.boxes.delete(id);
    return true;
  }

  clear() {
    this.cells.clear();
    this.boxes.clear();
  }

  /** Ids whose boxes overlap the query box. */
  query(box, { excludeId = null } = {}) {
    const found = new Set();
    for (const key of this.cellKeysFor(box)) {
      const cell = this.cells.get(key);
      if (!cell) continue;
      for (const id of cell) {
        if (id === excludeId || found.has(id)) continue;
        if (boxesOverlap(box, this.boxes.get(id))) found.add(id);
      }
    }
    return [...found];
  }

  collides(box, options) {
    return this.query(box, options).length > 0;
  }
}

// ------------------------------------------------------------------ anchors

/**
 * Box for a label of size (width,height) anchored at point (x,y).
 * `offset` pushes the box away from the point along the anchor direction.
 */
export function anchoredBox(x, y, width, height, anchor = 'center', offset = 0) {
  let left;
  let top;
  switch (anchor) {
    case 'center': left = x - width / 2; top = y - height / 2; break;
    case 'top': left = x - width / 2; top = y + offset; break;
    case 'bottom': left = x - width / 2; top = y - height - offset; break;
    case 'left': left = x + offset; top = y - height / 2; break;
    case 'right': left = x - width - offset; top = y - height / 2; break;
    case 'top-left': left = x + offset; top = y + offset; break;
    case 'top-right': left = x - width - offset; top = y + offset; break;
    case 'bottom-left': left = x + offset; top = y - height - offset; break;
    case 'bottom-right': left = x - width - offset; top = y - height - offset; break;
    default: throw new RangeError(`anchoredBox: unknown anchor ${anchor}`);
  }
  return makeBox(left, top, width, height);
}

const AUTO_ANCHOR_ORDER = [
  'bottom', 'top', 'left', 'right',
  'bottom-left', 'bottom-right', 'top-left', 'top-right', 'center',
];

function candidateAnchors(candidate) {
  if (Array.isArray(candidate.anchors) && candidate.anchors.length) {
    return candidate.anchors;
  }
  if (candidate.anchor && candidate.anchor !== 'auto') return [candidate.anchor];
  return AUTO_ANCHOR_ORDER;
}

/**
 * Greedy label placement.
 *
 * candidates: [{ id, text, x, y, priority=0, fontSize=12, anchor='auto',
 *   anchors, offset=2, maxWidth, allowOverlap=false, iconSize }]
 * options: { width, height, padding=2, measureText, index }
 *   width/height bound the viewport; boxes outside are rejected unless
 *   options.allowOutside is set.
 *
 * Higher priority wins; ties break by id for determinism. A candidate
 * with an icon reserves an icon box at its point plus the label box.
 * Returns { placed, rejected, index } where placed entries carry the
 * chosen anchor, box, lines and iconBox (when present).
 */
export function placeLabels(candidates, options = {}) {
  const {
    width = Infinity,
    height = Infinity,
    padding = 2,
    allowOutside = false,
    measureText = null,
  } = options;
  const index = options.index ?? new CollisionIndex();
  const sorted = [...candidates].sort((a, b) => {
    const byPriority = (b.priority ?? 0) - (a.priority ?? 0);
    if (byPriority !== 0) return byPriority;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
  const placed = [];
  const rejected = [];
  for (const candidate of sorted) {
    const fontSize = candidate.fontSize ?? 12;
    const measured = measureLabel(candidate.text ?? '', {
      fontSize,
      maxWidth: candidate.maxWidth ?? Infinity,
      letterSpacing: candidate.letterSpacing ?? 0,
      measureText,
    });
    const offset = candidate.offset ?? 2;
    const iconBox = candidate.iconSize
      ? makeBox(
        candidate.x - candidate.iconSize / 2,
        candidate.y - candidate.iconSize / 2,
        candidate.iconSize,
        candidate.iconSize,
      )
      : null;
    let chosen = null;
    for (const anchor of candidateAnchors(candidate)) {
      const box = anchoredBox(
        candidate.x, candidate.y, measured.width, measured.height, anchor, offset,
      );
      if (!allowOutside
        && (box.minX < 0 || box.minY < 0 || box.maxX > width || box.maxY > height)) {
        continue;
      }
      if (!candidate.allowOverlap) {
        const padded = expandBox(box, padding);
        if (index.collides(padded)) continue;
        if (iconBox && index.collides(expandBox(iconBox, padding))) continue;
      }
      chosen = { anchor, box };
      break;
    }
    if (!chosen) {
      rejected.push({ ...candidate, reason: 'collision' });
      continue;
    }
    const entry = {
      ...candidate,
      anchor: chosen.anchor,
      box: chosen.box,
      lines: measured.lines,
      textWidth: measured.width,
      textHeight: measured.height,
      iconBox,
    };
    placed.push(entry);
    if (!candidate.allowOverlap) {
      index.insert(chosen.box, candidate.id);
      if (iconBox) index.insert(iconBox, `${candidate.id}#icon`);
    }
  }
  return { placed, rejected, index };
}

/** Place labels for point features projected by `project(lon,lat)->{x,y}`. */
export function placeFeatureLabels(features, project, options = {}) {
  const candidates = [];
  for (const feature of features) {
    const coords = feature.geometry?.coordinates;
    if (!coords) continue;
    const text = options.textField
      ? feature.properties?.[options.textField]
      : feature.properties?.name;
    if (!text) continue;
    const point = project(coords[0], coords[1]);
    candidates.push({
      id: feature.id ?? text,
      text: String(text),
      x: point.x,
      y: point.y,
      priority: feature.properties?.priority
        ?? feature.properties?.importance
        ?? 0,
      fontSize: options.fontSize ?? 12,
      anchor: options.anchor ?? 'auto',
      iconSize: options.iconSize,
      maxWidth: options.maxWidth,
    });
  }
  return placeLabels(candidates, options);
}

// -------------------------------------------------------------- line labels

export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1],
    );
  }
  return total;
}

/** Point (and direction) at a given arc-length along a polyline. */
export function pointAlongLine(points, distance) {
  if (!points.length) return null;
  if (points.length === 1) return { x: points[0][0], y: points[0][1], angle: 0 };
  let remaining = distance;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const segmentLength = Math.hypot(bx - ax, by - ay);
    if (remaining <= segmentLength || i === points.length - 1) {
      const t = segmentLength === 0
        ? 0
        : Math.min(1, Math.max(0, remaining / segmentLength));
      return {
        x: ax + (bx - ax) * t,
        y: ay + (by - ay) * t,
        angle: Math.atan2(by - ay, bx - ax),
        segmentIndex: i - 1,
      };
    }
    remaining -= segmentLength;
  }
  const last = points[points.length - 1];
  return { x: last[0], y: last[1], angle: 0, segmentIndex: points.length - 2 };
}

/** Flip an angle so text is never upside down; returns radians in (-pi/2, pi/2]. */
export function readableAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  if (a > Math.PI / 2) a -= Math.PI;
  if (a < -Math.PI / 2) a += Math.PI;
  return a;
}

/**
 * Anchor for a label following a line (road/river names). Returns null
 * when the line is too short for the text, mirroring symbol-placement:
 * line behaviour. `position` is 0..1 along the line (default middle).
 */
export function labelAlongLine(points, text, {
  fontSize = 12,
  position = 0.5,
  minLengthRatio = 1,
  measureText = null,
} = {}) {
  const total = polylineLength(points);
  const textWidth = measureText
    ? measureText(text)
    : estimateTextWidth(text, fontSize);
  if (total < textWidth * minLengthRatio) return null;
  const at = pointAlongLine(points, total * position);
  if (!at) return null;
  const angle = readableAngle(at.angle);
  // Approximate the rotated label with its axis-aligned bounding box.
  const height = fontSize * 1.2;
  const boxWidth = Math.abs(textWidth * Math.cos(angle))
    + Math.abs(height * Math.sin(angle));
  const boxHeight = Math.abs(textWidth * Math.sin(angle))
    + Math.abs(height * Math.cos(angle));
  return {
    x: at.x,
    y: at.y,
    angle,
    angleDegrees: angle * 180 / Math.PI,
    textWidth,
    box: makeBox(at.x - boxWidth / 2, at.y - boxHeight / 2, boxWidth, boxHeight),
  };
}

/**
 * Repeated labels along a long line, spaced `spacing` px apart
 * (symbol-spacing). Returns anchor objects like labelAlongLine.
 */
export function repeatedLineLabels(points, text, {
  fontSize = 12,
  spacing = 250,
  measureText = null,
} = {}) {
  const total = polylineLength(points);
  const textWidth = measureText
    ? measureText(text)
    : estimateTextWidth(text, fontSize);
  if (total < textWidth) return [];
  const count = Math.max(1, Math.floor(total / spacing));
  const anchors = [];
  for (let i = 0; i < count; i++) {
    const position = (i + 0.5) / count;
    const anchor = labelAlongLine(points, text, { fontSize, position, measureText });
    if (anchor) anchors.push(anchor);
  }
  return anchors;
}

// ----------------------------------------------------------------- declutter

/**
 * Drop lower-priority placed labels that overlap a higher-priority one
 * (e.g. after a zoom change moved boxes). Input order is priority order
 * as produced by placeLabels; returns the survivors.
 */
export function declutter(placed, padding = 0) {
  const index = new CollisionIndex();
  const kept = [];
  const dropped = [];
  for (const entry of placed) {
    if (entry.allowOverlap || !index.collides(expandBox(entry.box, padding))) {
      kept.push(entry);
      if (!entry.allowOverlap) index.insert(entry.box, entry.id);
    } else {
      dropped.push(entry);
    }
  }
  return { kept, dropped };
}

export function placementStats(result) {
  const total = result.placed.length + result.rejected.length;
  return {
    total,
    placed: result.placed.length,
    rejected: result.rejected.length,
    placementRate: total ? result.placed.length / total : 1,
  };
}
