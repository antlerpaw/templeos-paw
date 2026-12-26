import { clamp, insetRect, Rect } from './geometry.mjs';

function visibleChildren(children) {
  return [...children].filter((child) => child.visible !== false);
}
function childMin(child, axis) {
  return axis === 'x' ? (child.minWidth ?? 0) : (child.minHeight ?? 0);
}
function childMax(child, axis) {
  return axis === 'x' ? (child.maxWidth ?? Infinity) : (child.maxHeight ?? Infinity);
}
function childPreferred(child, axis) {
  if (axis === 'x') return child.preferredWidth ?? child.width ?? child.w ?? 0;
  return child.preferredHeight ?? child.height ?? child.h ?? 0;
}
export function applyBounds(child, rect) {
  const r = Rect.from(rect);
  if (typeof child.setBounds === 'function') child.setBounds(r.x, r.y, r.width, r.height);
  else { child.x = r.x; child.y = r.y; child.width = r.width; child.height = r.height; }
  return r;
}
export function distributeSpace(total, items) {
  // items: {base, grow, min, max}; returns sizes summing close to total.
  const sizes = items.map((item) => clamp(item.base, item.min, item.max));
  let remaining = total - sizes.reduce((sum, value) => sum + value, 0);
  let guard = 0;
  while (Math.abs(remaining) > 0.001 && guard++ < 100) {
    const eligible = items
      .map((item, index) => ({ item, index }))
      .filter(({ item, index }) => remaining > 0
        ? item.grow > 0 && sizes[index] < item.max
        : sizes[index] > item.min);
    if (!eligible.length) break;
    const weightSum = eligible.reduce(
      (sum, { item }) => sum + (remaining > 0 ? item.grow : 1), 0);
    let changed = 0;
    for (const { item, index } of eligible) {
      const weight = remaining > 0 ? item.grow : 1;
      const share = remaining * (weight / weightSum);
      const next = clamp(sizes[index] + share, item.min, item.max);
      changed += next - sizes[index];
      sizes[index] = next;
    }
    remaining -= changed;
    if (Math.abs(changed) < 0.001) break;
  }
  return sizes.map((value) => Math.max(0, Math.round(value)));
}
export function flexLayout(bounds, children, options = {}) {
  const direction = options.direction ?? 'row';
  const isRow = direction === 'row' || direction === 'row-reverse';
  const reverse = direction.endsWith('-reverse') || options.reverse;
  const gap = options.gap ?? 4;
  const align = options.align ?? 'stretch';
  const justify = options.justify ?? 'start';
  const area = insetRect(bounds, options.padding ?? 0);
  const items = visibleChildren(children);
  if (!items.length) return [];
  const mainAxis = isRow ? 'x' : 'y';
  const crossAxis = isRow ? 'y' : 'x';
  const mainTotal = Math.max(0, (isRow ? area.width : area.height) - gap * (items.length - 1));
  const crossTotal = isRow ? area.height : area.width;
  const specs = items.map((child) => ({
    base: childPreferred(child, mainAxis),
    grow: child.flexGrow ?? child.flex ?? 0,
    min: childMin(child, mainAxis),
    max: childMax(child, mainAxis),
  }));
  let mainSizes;
  if (justify === 'space-between' || justify === 'space-around' || justify === 'center' || justify === 'end') {
    mainSizes = specs.map((spec) => clamp(spec.base, spec.min, spec.max));
    if (specs.some((spec) => spec.grow > 0)) {
      mainSizes = distributeSpace(mainTotal, specs);
    }
  } else {
    mainSizes = distributeSpace(mainTotal, specs);
  }
  const usedMain = mainSizes.reduce((sum, value) => sum + value, 0) + gap * (items.length - 1);
  const free = Math.max(0, (isRow ? area.width : area.height) - usedMain);
  let cursor = isRow ? area.x : area.y;
  let extraGap = 0;
  if (justify === 'center') cursor += Math.floor(free / 2);
  if (justify === 'end') cursor += free;
  if (justify === 'space-between' && items.length > 1) extraGap = free / (items.length - 1);
  if (justify === 'space-around' && items.length) {
    extraGap = free / items.length;
    cursor += extraGap / 2;
  }
  const ordered = reverse ? [...items].reverse() : items;
  const sizeByChild = new Map(items.map((child, index) => [child, mainSizes[index]]));
  const results = [];
  for (const child of ordered) {
    const mainSize = sizeByChild.get(child);
    const preferredCross = childPreferred(child, crossAxis);
    let crossSize = align === 'stretch' ? crossTotal : preferredCross;
    crossSize = clamp(crossSize, childMin(child, crossAxis), childMax(child, crossAxis));
    crossSize = Math.min(crossSize, crossTotal);
    let crossPos = isRow ? area.y : area.x;
    if (align === 'center') crossPos += Math.floor((crossTotal - crossSize) / 2);
    if (align === 'end') crossPos += crossTotal - crossSize;
    const rect = isRow
      ? new Rect(Math.round(cursor), crossPos, mainSize, crossSize)
      : new Rect(crossPos, Math.round(cursor), crossSize, mainSize);
    applyBounds(child, rect);
    results.push({ child, rect });
    cursor += mainSize + gap + extraGap;
  }
  return results;
}
export function rowLayout(bounds, children, options = {}) {
  return flexLayout(bounds, children, { ...options, direction: 'row' });
}
export function columnLayout(bounds, children, options = {}) {
  return flexLayout(bounds, children, { ...options, direction: 'column' });
}
function resolveTracks(tracks, total, gap) {
  const available = Math.max(0, total - gap * Math.max(0, tracks.length - 1));
  const fixed = tracks.reduce((sum, track) => sum + (typeof track === 'number' ? track : 0), 0);
  const frTotal = tracks.reduce(
    (sum, track) => sum + (typeof track === 'object' ? (track.fr ?? 1) : 0), 0);
  const remaining = Math.max(0, available - fixed);
  return tracks.map((track) => {
    if (typeof track === 'number') return track;
    if (frTotal <= 0) return 0;
    return Math.floor(remaining * ((track.fr ?? 1) / frTotal));
  });
}
export function gridLayout(bounds, children, options = {}) {
  const area = insetRect(bounds, options.padding ?? 0);
  const gapX = options.gapX ?? options.gap ?? 4;
  const gapY = options.gapY ?? options.gap ?? 4;
  const items = visibleChildren(children);
  const columns = options.columns ?? Math.max(1, Math.ceil(Math.sqrt(items.length || 1)));
  const rows = options.rows ?? Math.max(1, Math.ceil(items.length / columns));
  const columnTracks = options.columnTracks ?? Array.from({ length: columns }, () => ({ fr: 1 }));
  const rowTracks = options.rowTracks ?? Array.from({ length: rows }, () => ({ fr: 1 }));
  const colWidths = resolveTracks(columnTracks, area.width, gapX);
  const rowHeights = resolveTracks(rowTracks, area.height, gapY);
  const colX = [];
  const rowY = [];
  let cursor = area.x;
  for (const width of colWidths) { colX.push(cursor); cursor += width + gapX; }
  cursor = area.y;
  for (const height of rowHeights) { rowY.push(cursor); cursor += height + gapY; }
  const results = [];
  items.forEach((child, index) => {
    const placement = child.grid ?? {};
    const col = clamp(placement.column ?? (index % columns), 0, columns - 1);
    const row = clamp(placement.row ?? Math.floor(index / columns), 0, rows - 1);
    const colSpan = clamp(placement.columnSpan ?? 1, 1, columns - col);
    const rowSpan = clamp(placement.rowSpan ?? 1, 1, rows - row);
    let width = 0;
    for (let i = 0; i < colSpan; i++) width += colWidths[col + i] + (i ? gapX : 0);
    let height = 0;
    for (let i = 0; i < rowSpan; i++) height += rowHeights[row + i] + (i ? gapY : 0);
    const rect = new Rect(colX[col], rowY[row], width, height);
    applyBounds(child, rect);
    results.push({ child, rect, row, column: col });
  });
  return results;
}
export function stackLayout(bounds, children, options = {}) {
  const area = insetRect(bounds, options.padding ?? 0);
  return visibleChildren(children).map((child) => {
    const rect = area.clone();
    applyBounds(child, rect);
    return { child, rect };
  });
}
export function dockLayout(bounds, slots, options = {}) {
  // slots: {top, bottom, left, right, center} each {child, size}
  const gap = options.gap ?? 0;
  let area = insetRect(bounds, options.padding ?? 0);
  const results = {};
  const place = (name, rect) => {
    if (!slots[name]) return;
    applyBounds(slots[name].child, rect);
    results[name] = rect;
  };
  if (slots.top) {
    const size = slots.top.size ?? 24;
    place('top', new Rect(area.x, area.y, area.width, size));
    area = new Rect(area.x, area.y + size + gap, area.width, area.height - size - gap);
  }
  if (slots.bottom) {
    const size = slots.bottom.size ?? 24;
    place('bottom', new Rect(area.x, area.bottom - size, area.width, size));
    area = new Rect(area.x, area.y, area.width, area.height - size - gap);
  }
  if (slots.left) {
    const size = slots.left.size ?? 120;
    place('left', new Rect(area.x, area.y, size, area.height));
    area = new Rect(area.x + size + gap, area.y, area.width - size - gap, area.height);
  }
  if (slots.right) {
    const size = slots.right.size ?? 120;
    place('right', new Rect(area.right - size, area.y, size, area.height));
    area = new Rect(area.x, area.y, area.width - size - gap, area.height);
  }
  if (slots.center) place('center', area);
  return results;
}
export function centerRect(container, width, height) {
  const area = Rect.from(container);
  return new Rect(
    area.x + Math.floor((area.width - width) / 2),
    area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  );
}
export function alignRect(container, width, height, horizontal = 'center', vertical = 'center', margin = 0) {
  const area = insetRect(container, margin);
  let x = area.x;
  let y = area.y;
  if (horizontal === 'center') x += Math.floor((area.width - width) / 2);
  if (horizontal === 'end' || horizontal === 'right') x += area.width - width;
  if (vertical === 'center') y += Math.floor((area.height - height) / 2);
  if (vertical === 'end' || vertical === 'bottom') y += area.height - height;
  return new Rect(x, y, width, height);
}
export class LayoutBox {
  constructor(options = {}) {
    this.kind = options.kind ?? 'flex';
    this.options = options;
    this.children = [];
    this.bounds = Rect.from(options.bounds);
  }
  add(child) {
    this.children.push(child);
    return child;
  }
  remove(child) {
    const index = this.children.indexOf(child);
    if (index < 0) return false;
    this.children.splice(index, 1);
    return true;
  }
  layout(bounds = this.bounds) {
    this.bounds = Rect.from(bounds);
    if (this.kind === 'grid') return gridLayout(this.bounds, this.children, this.options);
    if (this.kind === 'stack') return stackLayout(this.bounds, this.children, this.options);
    return flexLayout(this.bounds, this.children, this.options);
  }
}
