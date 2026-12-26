import { Vec2, boundingBox, boxContainsPoint, pointInPolygon } from "./math.mjs";
export class HitArea {
  constructor(raw = {}) {
    this.id = raw.id || raw.name || "hit";
    this.name = raw.name || this.id;
    this.drawableId = raw.drawableId || raw.drawable || null;
    this.shape = raw.shape || (raw.polygon ? "polygon" : raw.radius !== undefined ? "circle" : "rect");
    this.center = raw.center ? Vec2.from(raw.center) : null;
    this.radius = raw.radius ?? 0;
    this.polygon = raw.polygon ? raw.polygon.map((p) => Vec2.from(p)) : null;
    this.bounds = raw.bounds
      ? { ...raw.bounds, width: raw.bounds.maxX - raw.bounds.minX, height: raw.bounds.maxY - raw.bounds.minY }
      : raw.x !== undefined
        ? {
            minX: raw.x,
            minY: raw.y ?? 0,
            maxX: raw.x + (raw.width ?? 0),
            maxY: (raw.y ?? 0) + (raw.height ?? 0),
            width: raw.width ?? 0,
            height: raw.height ?? 0,
          }
        : this.polygon
          ? boundingBox(this.polygon)
          : null;
    this.priority = raw.priority ?? 0;
    this.enabled = raw.enabled !== false;
    this.cursor = raw.cursor || "pointer";
  }
  contains(point, drawablePositions = null) {
    if (!this.enabled) return false;
    const p = Vec2.from(point);
    if (this.shape === "circle" && this.center) {
      return p.distanceTo(this.center) <= this.radius;
    }
    if (this.shape === "polygon" && this.polygon) {
      return pointInPolygon(p, this.polygon);
    }
    if (this.shape === "drawable" && drawablePositions?.length) {
      return pointInPolygon(p, drawablePositions) || boxContainsPoint(boundingBox(drawablePositions), p);
    }
    if (this.bounds) return boxContainsPoint(this.bounds, p);
    if (drawablePositions?.length) return boxContainsPoint(boundingBox(drawablePositions), p);
    return false;
  }
  area(drawablePositions = null) {
    if (this.shape === "circle") return Math.PI * this.radius * this.radius;
    if (this.bounds) return this.bounds.width * this.bounds.height;
    if (drawablePositions?.length) {
      const box = boundingBox(drawablePositions);
      return box.width * box.height;
    }
    return Infinity;
  }
  centerPoint(drawablePositions = null) {
    if (this.center) return this.center.clone();
    if (this.bounds) return new Vec2((this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2);
    if (drawablePositions?.length) {
      const box = boundingBox(drawablePositions);
      return new Vec2((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
    }
    return new Vec2();
  }
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      drawableId: this.drawableId,
      shape: this.shape,
      bounds: this.bounds,
      center: this.center?.toArray() || null,
      radius: this.radius,
      polygon: this.polygon?.map((p) => p.toArray()) || null,
      priority: this.priority,
    };
  }
}
export class HitTester {
  constructor(areas = []) {
    this.areas = areas.map((area) => (area instanceof HitArea ? area : new HitArea(area)));
    this.hoveredId = null;
    this.pressedId = null;
    this.listeners = new Set();
    this.dragStart = null;
    this.lastPoint = null;
  }
  add(area) {
    const item = area instanceof HitArea ? area : new HitArea(area);
    this.areas.push(item);
    return item;
  }
  remove(id) {
    const before = this.areas.length;
    this.areas = this.areas.filter((area) => area.id !== id);
    return this.areas.length !== before;
  }
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }
  test(point, drawablePositionsById = {}) {
    const p = Vec2.from(point);
    const hits = [];
    for (const area of this.areas) {
      const positions = area.drawableId ? drawablePositionsById[area.drawableId] : null;
      if (area.contains(p, positions)) hits.push(area);
    }
    hits.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      const aPositions = a.drawableId ? drawablePositionsById[a.drawableId] : null;
      const bPositions = b.drawableId ? drawablePositionsById[b.drawableId] : null;
      return a.area(aPositions) - b.area(bPositions);
    });
    return hits;
  }
  testFirst(point, drawablePositionsById = {}) {
    return this.test(point, drawablePositionsById)[0] || null;
  }
  pointerMove(point, drawablePositionsById = {}) {
    const p = Vec2.from(point);
    this.lastPoint = p;
    const hit = this.testFirst(p, drawablePositionsById);
    const hitId = hit?.id || null;
    if (hitId !== this.hoveredId) {
      if (this.hoveredId) this.emit({ type: "exit", areaId: this.hoveredId, point: p });
      if (hitId) this.emit({ type: "enter", areaId: hitId, point: p });
      this.hoveredId = hitId;
    }
    if (this.pressedId && this.dragStart) {
      this.emit({
        type: "drag",
        areaId: this.pressedId,
        point: p,
        delta: p.sub(this.dragStart),
      });
    }
    return hit;
  }
  pointerDown(point, drawablePositionsById = {}) {
    const p = Vec2.from(point);
    const hit = this.testFirst(p, drawablePositionsById);
    this.pressedId = hit?.id || null;
    this.dragStart = p;
    if (hit) this.emit({ type: "press", areaId: hit.id, point: p });
    return hit;
  }
  pointerUp(point, drawablePositionsById = {}) {
    const p = Vec2.from(point);
    const hit = this.testFirst(p, drawablePositionsById);
    const wasPressed = this.pressedId;
    if (wasPressed) {
      this.emit({
        type: hit?.id === wasPressed ? "tap" : "release",
        areaId: wasPressed,
        point: p,
        dragDistance: this.dragStart ? p.distanceTo(this.dragStart) : 0,
      });
    }
    this.pressedId = null;
    this.dragStart = null;
    return hit;
  }
  reset() {
    this.hoveredId = null;
    this.pressedId = null;
    this.dragStart = null;
    this.lastPoint = null;
    return this;
  }
}
export function screenToModelPoint(screenPoint, canvasSize, modelScale, modelOffset) {
  const p = Vec2.from(screenPoint);
  const offset = Vec2.from(modelOffset);
  return new Vec2(
    (p.x - canvasSize.width / 2 - offset.x) / modelScale,
    -(p.y - canvasSize.height / 2 - offset.y) / modelScale,
  );
}
export function modelToScreenPoint(modelPoint, canvasSize, modelScale, modelOffset) {
  const p = Vec2.from(modelPoint);
  const offset = Vec2.from(modelOffset);
  return new Vec2(
    canvasSize.width / 2 + offset.x + p.x * modelScale,
    canvasSize.height / 2 + offset.y - p.y * modelScale,
  );
}
