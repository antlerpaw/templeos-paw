import { BBox, Vec2, pointInPolygon, segmentSegmentIntersection } from "./geometry.mjs";
import { entityBounds, distanceToEntity, sampleEntity, gripPoints, isClosedEntity } from "./primitives.mjs";
export class SelectionSet {
  constructor(ids = []) {
    this.ids = new Set(ids);
    this.previous = new Set();
  }
  get size() {
    return this.ids.size;
  }
  has(id) {
    return this.ids.has(id);
  }
  add(id) {
    this.ids.add(id);
    return this;
  }
  addMany(ids) {
    for (const id of ids) this.ids.add(id);
    return this;
  }
  remove(id) {
    return this.ids.delete(id);
  }
  toggle(id) {
    if (this.ids.has(id)) {
      this.ids.delete(id);
      return false;
    }
    this.ids.add(id);
    return true;
  }
  clear() {
    this.previous = new Set(this.ids);
    this.ids.clear();
    return this;
  }
  set(ids) {
    this.previous = new Set(this.ids);
    this.ids = new Set(ids);
    return this;
  }
  restorePrevious() {
    const current = this.ids;
    this.ids = this.previous;
    this.previous = current;
    return this;
  }
  toArray() {
    return [...this.ids];
  }
  union(other) {
    return new SelectionSet([...this.ids, ...other.ids]);
  }
  intersect(other) {
    return new SelectionSet(this.toArray().filter((id) => other.has(id)));
  }
  difference(other) {
    return new SelectionSet(this.toArray().filter((id) => !other.has(id)));
  }
  invert(allIds) {
    return new SelectionSet(allIds.filter((id) => !this.has(id)));
  }
  isEmpty() {
    return this.ids.size === 0;
  }
}
export function hitTest(point, entities, tolerance = 0.25, opts = {}) {
  let best = null;
  let bestDist = tolerance;
  for (const entity of entities) {
    if (entity.visible === false) continue;
    if (opts.layerManager && !opts.layerManager.isEntityVisible(entity)) continue;
    if (opts.types && !opts.types.includes(entity.type)) continue;
    if (opts.excludeLocked && opts.layerManager && !opts.layerManager.isEntityEditable(entity)) continue;
    const d = distanceToEntity(entity, point);
    if (d <= bestDist) {
      bestDist = d;
      best = entity;
    }
  }
  return best ? { entity: best, distance: bestDist } : null;
}
export function hitTestAll(point, entities, tolerance = 0.25) {
  return entities
    .filter((e) => e.visible !== false)
    .map((entity) => ({ entity, distance: distanceToEntity(entity, point) }))
    .filter((hit) => hit.distance <= tolerance)
    .sort((a, b) => a.distance - b.distance);
}
export function cycleHit(point, entities, tolerance, currentId = null) {
  const hits = hitTestAll(point, entities, tolerance);
  if (!hits.length) return null;
  if (!currentId) return hits[0];
  const idx = hits.findIndex((h) => h.entity.id === currentId);
  return hits[(idx + 1) % hits.length];
}
function entitySegments(entity) {
  const pts = sampleEntity(entity, 48);
  const segs = [];
  const closed = isClosedEntity(entity);
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) segs.push([pts[i], pts[(i + 1) % pts.length]]);
  return segs;
}
export function windowSelect(box, entities, mode = "window") {
  const rect = box instanceof BBox ? box : new BBox(box.minX, box.minY, box.maxX, box.maxY);
  const selected = [];
  for (const entity of entities) {
    if (entity.visible === false) continue;
    const bounds = entityBounds(entity);
    if (mode === "window") {
      if (rect.containsBox(bounds)) selected.push(entity.id);
    } else if (mode === "crossing") {
      if (rect.intersects(bounds)) selected.push(entity.id);
    } else {
      throw new RangeError(`unknown window mode: ${mode}`);
    }
  }
  return selected;
}
export function crossingSelectPrecise(box, entities) {
  const rect = box instanceof BBox ? box : new BBox(box.minX, box.minY, box.maxX, box.maxY);
  const corners = rect.corners();
  const edges = corners.map((c, i) => [c, corners[(i + 1) % 4]]);
  const selected = [];
  for (const entity of entities) {
    if (entity.visible === false) continue;
    const bounds = entityBounds(entity);
    if (!rect.intersects(bounds)) continue;
    if (rect.containsBox(bounds)) {
      selected.push(entity.id);
      continue;
    }
    let touched = false;
    for (const [a, b] of entitySegments(entity)) {
      if (rect.containsPoint(a) || rect.containsPoint(b)) {
        touched = true;
        break;
      }
      for (const [c, d] of edges) {
        if (segmentSegmentIntersection(a, b, c, d)) {
          touched = true;
          break;
        }
      }
      if (touched) break;
    }
    if (touched) selected.push(entity.id);
  }
  return selected;
}
export function fenceSelect(fencePoints, entities) {
  if (fencePoints.length < 2) return [];
  const selected = [];
  for (const entity of entities) {
    if (entity.visible === false) continue;
    let hit = false;
    for (const [a, b] of entitySegments(entity)) {
      for (let i = 0; i < fencePoints.length - 1; i++) {
        if (segmentSegmentIntersection(a, b, fencePoints[i], fencePoints[i + 1])) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (hit) selected.push(entity.id);
  }
  return selected;
}
export function lassoSelect(lassoPoints, entities, mode = "crossing") {
  if (lassoPoints.length < 3) return [];
  const selected = [];
  for (const entity of entities) {
    if (entity.visible === false) continue;
    const pts = sampleEntity(entity, 32);
    if (mode === "window") {
      if (pts.every((p) => pointInPolygon(p, lassoPoints))) selected.push(entity.id);
    } else {
      const anyInside = pts.some((p) => pointInPolygon(p, lassoPoints));
      const crosses = fenceSelect([...lassoPoints, lassoPoints[0]], [entity]).length > 0;
      if (anyInside || crosses) selected.push(entity.id);
    }
  }
  return selected;
}
export function filterEntities(entities, criteria = {}) {
  return entities.filter((entity) => {
    if (criteria.types && !criteria.types.includes(entity.type)) return false;
    if (criteria.layers && !criteria.layers.includes(entity.layer)) return false;
    if (criteria.colors && !criteria.colors.includes(entity.color)) return false;
    if (criteria.linetypes && !criteria.linetypes.includes(entity.linetype)) return false;
    if (criteria.visibleOnly && entity.visible === false) return false;
    if (criteria.closedOnly && !isClosedEntity(entity)) return false;
    if (criteria.namePattern && !new RegExp(criteria.namePattern, "i").test(entity.name ?? "")) return false;
    if (criteria.minLength !== undefined || criteria.maxLength !== undefined) {
      const { entityLength } = criteria._lengthFn ?? {};
      if (entityLength) {
        const len = entityLength(entity);
        if (criteria.minLength !== undefined && len < criteria.minLength) return false;
        if (criteria.maxLength !== undefined && len > criteria.maxLength) return false;
      }
    }
    return true;
  });
}
export function selectSimilar(seed, entities, match = ["type", "layer"]) {
  return entities
    .filter((entity) => match.every((key) => entity[key] === seed[key]))
    .map((entity) => entity.id);
}
export function selectByLayer(layerName, entities) {
  return entities.filter((e) => e.layer === layerName).map((e) => e.id);
}
export function selectByType(type, entities) {
  return entities.filter((e) => e.type === type).map((e) => e.id);
}
export function gripHitTest(point, entities, tolerance = 0.3) {
  let best = null;
  let bestDist = tolerance;
  for (const entity of entities) {
    for (const grip of gripPoints(entity)) {
      const d = Vec2.from(point).distanceTo(grip.point);
      if (d <= bestDist) {
        bestDist = d;
        best = { entity, grip, distance: d };
      }
    }
  }
  return best;
}
export function moveGrip(entity, grip, newPoint) {
  const e = structuredClone(entity);
  const p = { x: newPoint.x, y: newPoint.y };
  if (e.type === "line") {
    if (grip.role === "start") e.p1 = p;
    else if (grip.role === "end") e.p2 = p;
    else if (grip.role === "mid") {
      const mid = { x: (e.p1.x + e.p2.x) / 2, y: (e.p1.y + e.p2.y) / 2 };
      const dx = p.x - mid.x;
      const dy = p.y - mid.y;
      e.p1 = { x: e.p1.x + dx, y: e.p1.y + dy };
      e.p2 = { x: e.p2.x + dx, y: e.p2.y + dy };
    }
  } else if (e.type === "circle") {
    if (grip.role === "center") e.center = p;
    else e.radius = Math.max(1e-9, Vec2.from(p).distanceTo(e.center));
  } else if (e.type === "arc") {
    if (grip.role === "center") e.center = p;
    else if (grip.role === "start") e.startAngle = Math.atan2(p.y - e.center.y, p.x - e.center.x);
    else if (grip.role === "end") e.endAngle = Math.atan2(p.y - e.center.y, p.x - e.center.x);
    else if (grip.role === "mid") e.radius = Math.max(1e-9, Vec2.from(p).distanceTo(e.center));
  } else if (Array.isArray(e.points) && grip.index !== undefined) {
    e.points[grip.index] = p;
  } else if (e.type === "point") {
    e.position = p;
  } else if (e.type === "text") {
    e.position = p;
  } else if (e.type === "ellipse") {
    if (grip.role === "center") e.center = p;
    else if (grip.role === "major") e.rx = Math.max(1e-9, Vec2.from(p).distanceTo(e.center));
    else if (grip.role === "minor") e.ry = Math.max(1e-9, Vec2.from(p).distanceTo(e.center));
  }
  return e;
}
export function selectionBounds(ids, entitiesById) {
  const box = new BBox();
  for (const id of ids) {
    const entity = entitiesById.get ? entitiesById.get(id) : entitiesById[id];
    if (entity) box.expandByBox(entityBounds(entity));
  }
  return box;
}
export function selectionStats(ids, entitiesById, lengthFn, areaFn) {
  let totalLength = 0;
  let totalArea = 0;
  const byType = {};
  for (const id of ids) {
    const entity = entitiesById.get ? entitiesById.get(id) : entitiesById[id];
    if (!entity) continue;
    totalLength += lengthFn(entity);
    totalArea += areaFn(entity);
    byType[entity.type] = (byType[entity.type] ?? 0) + 1;
  }
  return { count: ids.length ?? ids.size ?? 0, totalLength, totalArea, byType };
}
export class SelectionManager {
  constructor() {
    this.selection = new SelectionSet();
    this.highlighted = new Set();
  }
  pick(point, entities, tolerance, additive = false) {
    const hit = hitTest(point, entities, tolerance);
    if (!additive) this.selection.clear();
    if (hit) {
      if (additive) this.selection.toggle(hit.entity.id);
      else this.selection.add(hit.entity.id);
    }
    return hit;
  }
  window(box, entities, mode = "window", additive = false) {
    const ids = mode === "crossing" ? crossingSelectPrecise(box, entities) : windowSelect(box, entities, mode);
    if (!additive) this.selection.clear();
    this.selection.addMany(ids);
    return ids;
  }
  highlight(ids) {
    this.highlighted = new Set(ids);
  }
  clearHighlight() {
    this.highlighted.clear();
  }
  isSelected(id) {
    return this.selection.has(id);
  }
  isHighlighted(id) {
    return this.highlighted.has(id);
  }
}
