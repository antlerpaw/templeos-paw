// Integer geometry for the 640x480 display: rectangles, points,
// clipping, letterboxing and hit-testing. Everything here is pure
// and allocation-light because the renderer calls it per primitive.

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clampInt(value, min, max) {
  return clamp(Math.trunc(value) || 0, min, max);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function makeRect(x, y, width, height) {
  return {
    x: Math.trunc(x) || 0,
    y: Math.trunc(y) || 0,
    width: Math.max(0, Math.trunc(width) || 0),
    height: Math.max(0, Math.trunc(height) || 0),
  };
}

export function rectRight(rect) {
  return rect.x + rect.width;
}

export function rectBottom(rect) {
  return rect.y + rect.height;
}

export function rectArea(rect) {
  return rect.width * rect.height;
}

export function rectIsEmpty(rect) {
  return !rect || rect.width <= 0 || rect.height <= 0;
}

export function rectContainsPoint(rect, x, y) {
  return x >= rect.x && y >= rect.y
    && x < rect.x + rect.width && y < rect.y + rect.height;
}

export function rectContainsRect(outer, inner) {
  return inner.x >= outer.x && inner.y >= outer.y
    && rectRight(inner) <= rectRight(outer)
    && rectBottom(inner) <= rectBottom(outer);
}

export function rectsIntersect(a, b) {
  return a.x < rectRight(b) && b.x < rectRight(a)
    && a.y < rectBottom(b) && b.y < rectBottom(a);
}

export function intersectRects(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(rectRight(a), rectRight(b));
  const bottom = Math.min(rectBottom(a), rectBottom(b));
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

export function unionRects(a, b) {
  if (rectIsEmpty(a)) return b ? { ...b } : null;
  if (rectIsEmpty(b)) return { ...a };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(rectRight(a), rectRight(b));
  const bottom = Math.max(rectBottom(a), rectBottom(b));
  return { x, y, width: right - x, height: bottom - y };
}

export function expandRect(rect, amount) {
  const n = Math.trunc(amount) || 0;
  return {
    x: rect.x - n,
    y: rect.y - n,
    width: rect.width + n * 2,
    height: rect.height + n * 2,
  };
}

export function insetRect(rect, amount) {
  const n = Math.trunc(amount) || 0;
  return {
    x: rect.x + n,
    y: rect.y + n,
    width: Math.max(0, rect.width - n * 2),
    height: Math.max(0, rect.height - n * 2),
  };
}

export function offsetRect(rect, dx, dy) {
  return { x: rect.x + dx, y: rect.y + dy, width: rect.width, height: rect.height };
}

export function centerRectIn(inner, outer) {
  return {
    x: outer.x + Math.floor((outer.width - inner.width) / 2),
    y: outer.y + Math.floor((outer.height - inner.height) / 2),
    width: inner.width,
    height: inner.height,
  };
}

export function clampRectInside(rect, bounds) {
  const width = Math.min(rect.width, bounds.width);
  const height = Math.min(rect.height, bounds.height);
  return {
    x: clamp(rect.x, bounds.x, rectRight(bounds) - width),
    y: clamp(rect.y, bounds.y, rectBottom(bounds) - height),
    width,
    height,
  };
}

export function rectEquals(a, b) {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y
    && a.width === b.width && a.height === b.height;
}

export function rectToString(rect) {
  if (!rect) return 'null';
  return `${rect.x},${rect.y} ${rect.width}x${rect.height}`;
}

// Subtract `hole` from `rect`, returning up to four rectangles that
// cover the remainder. The dirty-region tracker uses this to keep
// repaint areas tight when a window moves over another one.
export function subtractRect(rect, hole) {
  const overlap = intersectRects(rect, hole);
  if (!overlap) return [{ ...rect }];
  const pieces = [];
  if (overlap.y > rect.y) {
    pieces.push({
      x: rect.x, y: rect.y,
      width: rect.width, height: overlap.y - rect.y,
    });
  }
  if (rectBottom(overlap) < rectBottom(rect)) {
    pieces.push({
      x: rect.x, y: rectBottom(overlap),
      width: rect.width, height: rectBottom(rect) - rectBottom(overlap),
    });
  }
  if (overlap.x > rect.x) {
    pieces.push({
      x: rect.x, y: overlap.y,
      width: overlap.x - rect.x, height: overlap.height,
    });
  }
  if (rectRight(overlap) < rectRight(rect)) {
    pieces.push({
      x: rectRight(overlap), y: overlap.y,
      width: rectRight(rect) - rectRight(overlap), height: overlap.height,
    });
  }
  return pieces.filter((piece) => !rectIsEmpty(piece));
}

// Merge a list of rectangles into a smaller list by repeatedly
// unioning any pair that overlaps or touches. Bounded iterations keep
// pathological inputs (thousands of 1px dirty rects) from spinning;
// beyond the cap the caller should just repaint everything.
export function mergeRects(rects, maxRects = 32) {
  const list = rects.filter((r) => !rectIsEmpty(r)).map((r) => ({ ...r }));
  let merged = true;
  let guard = 0;
  while (merged && list.length > 1 && guard < 64) {
    merged = false;
    guard += 1;
    for (let i = 0; i < list.length && !merged; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const grown = expandRect(list[i], 1);
        if (rectsIntersect(grown, list[j])) {
          list[i] = unionRects(list[i], list[j]);
          list.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  if (list.length > maxRects) {
    let all = list[0];
    for (let i = 1; i < list.length; i += 1) all = unionRects(all, list[i]);
    return [all];
  }
  return list;
}

export function totalRectArea(rects) {
  let sum = 0;
  for (const rect of rects) sum += rectArea(rect);
  return sum;
}

// Letterbox computation: fit a source rectangle (the 640x480
// framebuffer) into a destination box (the browser window / canvas
// CSS size) preserving aspect ratio. With integerOnly the scale is
// floored to a whole number when that still fits, which gives crisp
// pixels on large monitors; small windows fall back to fractional.
export function letterbox(srcWidth, srcHeight, dstWidth, dstHeight, options = {}) {
  const safeDstW = Math.max(1, Math.floor(dstWidth) || 1);
  const safeDstH = Math.max(1, Math.floor(dstHeight) || 1);
  const fitScale = Math.min(safeDstW / srcWidth, safeDstH / srcHeight);
  let scale = fitScale;
  if (options.integerOnly !== false && fitScale >= 1) {
    scale = Math.max(1, Math.floor(fitScale));
  }
  if (options.maxScale && scale > options.maxScale) scale = options.maxScale;
  const width = Math.max(1, Math.floor(srcWidth * scale));
  const height = Math.max(1, Math.floor(srcHeight * scale));
  const x = Math.floor((safeDstW - width) / 2);
  const y = Math.floor((safeDstH - height) / 2);
  return {
    x, y, width, height, scale,
    barLeft: x,
    barTop: y,
    barRight: safeDstW - x - width,
    barBottom: safeDstH - y - height,
    fillsWidth: width >= safeDstW,
    fillsHeight: height >= safeDstH,
  };
}

// Map a point from destination (CSS pixel) space back into source
// (framebuffer) space through a letterbox. Returns null when the
// point lands in a letterbox bar, so clicks there can be ignored
// instead of clamping to a wrong edge pixel.
export function destinationToSource(box, srcWidth, srcHeight, px, py) {
  if (px < box.x || py < box.y) return null;
  if (px >= box.x + box.width || py >= box.y + box.height) return null;
  const sx = Math.floor(((px - box.x) / box.width) * srcWidth);
  const sy = Math.floor(((py - box.y) / box.height) * srcHeight);
  return {
    x: clamp(sx, 0, srcWidth - 1),
    y: clamp(sy, 0, srcHeight - 1),
  };
}

export function sourceToDestination(box, srcWidth, srcHeight, sx, sy) {
  return {
    x: box.x + (sx / srcWidth) * box.width,
    y: box.y + (sy / srcHeight) * box.height,
    width: box.width / srcWidth,
    height: box.height / srcHeight,
  };
}

export function distance(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

export function angleDegrees(x1, y1, x2, y2) {
  const radians = Math.atan2(y2 - y1, x2 - x1);
  const degrees = (radians * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

export function snapToGrid(value, grid) {
  const step = Math.max(1, Math.trunc(grid) || 1);
  return Math.round(value / step) * step;
}

export function pointInCircle(px, py, cx, cy, radius) {
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= radius * radius;
}

// Which resize handle (if any) a point is over, for a window rect.
// Handles are named by compass direction; corners win over edges
// because they are checked with the larger grab area first.
export function resizeHandleAt(rect, x, y, grab = 6) {
  const left = Math.abs(x - rect.x) <= grab;
  const right = Math.abs(x - (rectRight(rect) - 1)) <= grab;
  const top = Math.abs(y - rect.y) <= grab;
  const bottom = Math.abs(y - (rectBottom(rect) - 1)) <= grab;
  const insideX = x >= rect.x - grab && x < rectRight(rect) + grab;
  const insideY = y >= rect.y - grab && y < rectBottom(rect) + grab;
  if (!insideX || !insideY) return null;
  if (top && left) return 'nw';
  if (top && right) return 'ne';
  if (bottom && left) return 'sw';
  if (bottom && right) return 'se';
  if (top) return 'n';
  if (bottom) return 's';
  if (left) return 'w';
  if (right) return 'e';
  return null;
}

export function applyResize(rect, handle, dx, dy, minWidth = 80, minHeight = 48) {
  let { x, y, width, height } = rect;
  if (handle.includes('e')) width = Math.max(minWidth, width + dx);
  if (handle.includes('s')) height = Math.max(minHeight, height + dy);
  if (handle.includes('w')) {
    const newWidth = Math.max(minWidth, width - dx);
    x += width - newWidth;
    width = newWidth;
  }
  if (handle.includes('n')) {
    const newHeight = Math.max(minHeight, height - dy);
    y += height - newHeight;
    height = newHeight;
  }
  return { x, y, width, height };
}

// Split a rectangle into a grid of cells (icon layout, tile maps).
export function gridCells(area, columns, rows, gapX = 0, gapY = 0) {
  const cols = Math.max(1, Math.trunc(columns) || 1);
  const rowCount = Math.max(1, Math.trunc(rows) || 1);
  const cellWidth = Math.floor((area.width - gapX * (cols - 1)) / cols);
  const cellHeight = Math.floor((area.height - gapY * (rowCount - 1)) / rowCount);
  const cells = [];
  for (let row = 0; row < rowCount; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      cells.push({
        x: area.x + col * (cellWidth + gapX),
        y: area.y + row * (cellHeight + gapY),
        width: cellWidth,
        height: cellHeight,
        col,
        row,
        index: row * cols + col,
      });
    }
  }
  return cells;
}

export function flowLayout(items, area, itemWidth, itemHeight, gap = 8) {
  const perRow = Math.max(1, Math.floor((area.width + gap) / (itemWidth + gap)));
  return items.map((item, index) => {
    const col = index % perRow;
    const row = Math.floor(index / perRow);
    return {
      item,
      index,
      rect: {
        x: area.x + col * (itemWidth + gap),
        y: area.y + row * (itemHeight + gap),
        width: itemWidth,
        height: itemHeight,
      },
    };
  });
}

export class DirtyRegion {
  constructor(bounds) {
    this.bounds = bounds ? { ...bounds } : null;
    this.rects = [];
    this.fullRedraw = false;
  }

  add(rect) {
    if (this.fullRedraw) return;
    if (rectIsEmpty(rect)) return;
    let clipped = { ...rect };
    if (this.bounds) {
      const hit = intersectRects(clipped, this.bounds);
      if (!hit) return;
      clipped = hit;
    }
    this.rects.push(clipped);
    if (this.rects.length > 128) {
      this.rects = mergeRects(this.rects, 16);
      if (this.bounds && this.rects.length === 1
        && rectArea(this.rects[0]) >= rectArea(this.bounds) * 0.9) {
        this.markFull();
      }
    }
  }

  addPoint(x, y) {
    this.add({ x, y, width: 1, height: 1 });
  }

  markFull() {
    this.fullRedraw = true;
    this.rects = this.bounds ? [{ ...this.bounds }] : [];
  }

  get isEmpty() {
    return !this.fullRedraw && this.rects.length === 0;
  }

  get area() {
    if (this.fullRedraw && this.bounds) return rectArea(this.bounds);
    return totalRectArea(this.rects);
  }

  coverage() {
    if (!this.bounds || rectArea(this.bounds) === 0) return 0;
    return Math.min(1, this.area / rectArea(this.bounds));
  }

  // Consume the accumulated region. Merging happens here, once per
  // frame, instead of on every primitive that dirties a rectangle.
  take() {
    if (this.fullRedraw) {
      const result = this.bounds ? [{ ...this.bounds }] : [];
      this.clear();
      return result;
    }
    const merged = mergeRects(this.rects, 24);
    this.clear();
    return merged;
  }

  peek() {
    if (this.fullRedraw) return this.bounds ? [{ ...this.bounds }] : [];
    return mergeRects(this.rects, 24);
  }

  clear() {
    this.rects = [];
    this.fullRedraw = false;
  }

  contains(x, y) {
    if (this.fullRedraw) return true;
    return this.rects.some((rect) => rectContainsPoint(rect, x, y));
  }
}
