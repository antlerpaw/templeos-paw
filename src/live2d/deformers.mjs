import { Affine, Vec2, clamp, clamp01, degToRad, inverseLerp, lerp } from "./math.mjs";
import { findKeyformBracket } from "./parameters.mjs";
export class DeformerError extends Error {
  constructor(message, deformerId = null) {
    super(message);
    this.name = "DeformerError";
    this.deformerId = deformerId;
  }
}
export function bilinearSample(grid, cols, rows, u, v) {
  const x = clamp01(u) * (cols - 1);
  const y = clamp01(v) * (rows - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const p00 = grid[y0 * cols + x0];
  const p10 = grid[y0 * cols + x1];
  const p01 = grid[y1 * cols + x0];
  const p11 = grid[y1 * cols + x1];
  const top = p00.lerpTo(p10, tx);
  const bottom = p01.lerpTo(p11, tx);
  return top.lerpTo(bottom, ty);
}
export function bilinearWeights(cols, rows, u, v) {
  const x = clamp01(u) * (cols - 1);
  const y = clamp01(v) * (rows - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const entries = [
    { index: y0 * cols + x0, weight: (1 - tx) * (1 - ty) },
    { index: y0 * cols + x1, weight: tx * (1 - ty) },
    { index: y1 * cols + x0, weight: (1 - tx) * ty },
    { index: y1 * cols + x1, weight: tx * ty },
  ];
  const merged = new Map();
  for (const entry of entries) merged.set(entry.index, (merged.get(entry.index) || 0) + entry.weight);
  return [...merged.entries()].map(([index, weight]) => ({ index, weight }));
}
export class WarpDeformer {
  constructor(raw = {}) {
    this.id = raw.id || "warp";
    this.type = "warp";
    this.parentId = raw.parentId || raw.parent || null;
    this.cols = Math.max(2, Math.floor(raw.cols || raw.columns || 3));
    this.rows = Math.max(2, Math.floor(raw.rows || 3));
    this.bounds = {
      minX: raw.bounds?.minX ?? raw.x ?? -1,
      minY: raw.bounds?.minY ?? raw.y ?? -1,
      maxX: raw.bounds?.maxX ?? (raw.x ?? -1) + (raw.width ?? 2),
      maxY: raw.bounds?.maxY ?? (raw.y ?? -1) + (raw.height ?? 2),
    };
    this.restGrid = this.buildRestGrid(raw.grid || raw.controlPoints);
    this.grid = this.restGrid.map((p) => p.clone());
    this.keyforms = (raw.keyforms || []).map((keyform) => this.normalizeKeyform(keyform));
    this.opacity = raw.opacity ?? 1;
    this.isQuadTransform = Boolean(raw.isQuadTransform);
  }
  buildRestGrid(supplied) {
    const points = [];
    if (Array.isArray(supplied) && supplied.length === this.cols * this.rows) {
      return supplied.map((p) => Vec2.from(p));
    }
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const u = col / (this.cols - 1);
        const v = row / (this.rows - 1);
        points.push(new Vec2(lerp(this.bounds.minX, this.bounds.maxX, u), lerp(this.bounds.minY, this.bounds.maxY, v)));
      }
    }
    return points;
  }
  normalizeKeyform(keyform) {
    const offsets = (keyform.offsets || keyform.grid || []).map((p) => Vec2.from(p));
    while (offsets.length < this.cols * this.rows) offsets.push(new Vec2());
    return {
      parameterId: keyform.parameterId || keyform.parameter || null,
      key: keyform.key ?? keyform.value ?? 0,
      keys: keyform.keys || null,
      offsets: offsets.slice(0, this.cols * this.rows),
      opacity: keyform.opacity ?? null,
    };
  }
  reset() {
    this.grid = this.restGrid.map((p) => p.clone());
    return this;
  }
  controlPoint(col, row) {
    return this.grid[clamp(row, 0, this.rows - 1) * this.cols + clamp(col, 0, this.cols - 1)];
  }
  setControlPoint(col, row, point) {
    const index = clamp(row, 0, this.rows - 1) * this.cols + clamp(col, 0, this.cols - 1);
    this.grid[index] = Vec2.from(point);
    return this;
  }
  offsetControlPoint(col, row, delta) {
    const current = this.controlPoint(col, row);
    return this.setControlPoint(col, row, current.add(Vec2.from(delta)));
  }
  uvFor(point) {
    const p = Vec2.from(point);
    return {
      u: inverseLerp(this.bounds.minX, this.bounds.maxX, p.x),
      v: inverseLerp(this.bounds.minY, this.bounds.maxY, p.y),
    };
  }
  contains(point, margin = 0) {
    const p = Vec2.from(point);
    return (
      p.x >= this.bounds.minX - margin &&
      p.x <= this.bounds.maxX + margin &&
      p.y >= this.bounds.minY - margin &&
      p.y <= this.bounds.maxY + margin
    );
  }
  deformPoint(point) {
    const p = Vec2.from(point);
    const { u, v } = this.uvFor(p);
    if (u < 0 || u > 1 || v < 0 || v > 1) {
      const rest = bilinearSample(this.restGrid, this.cols, this.rows, u, v);
      const warped = bilinearSample(this.grid, this.cols, this.rows, u, v);
      return p.add(warped.sub(rest));
    }
    return bilinearSample(this.grid, this.cols, this.rows, u, v);
  }
  deformPoints(points) {
    return points.map((point) => this.deformPoint(point));
  }
  displacementAt(point) {
    const p = Vec2.from(point);
    return this.deformPoint(p).sub(p);
  }
  applyKeyforms(parameters) {
    this.reset();
    const byParameter = new Map();
    for (const keyform of this.keyforms) {
      if (!keyform.parameterId) continue;
      if (!byParameter.has(keyform.parameterId)) byParameter.set(keyform.parameterId, []);
      byParameter.get(keyform.parameterId).push(keyform);
    }
    for (const [parameterId, keyforms] of byParameter) {
      const value = parameters?.get ? parameters.get(parameterId, 0) : parameters?.[parameterId] ?? 0;
      const sorted = [...keyforms].sort((a, b) => a.key - b.key);
      const bracket = findKeyformBracket(sorted.map((k) => k.key), value);
      const lower = sorted.find((k) => k.key === bracket.lower) || sorted[0];
      const upper = sorted.find((k) => k.key === bracket.upper) || lower;
      for (let i = 0; i < this.grid.length; i += 1) {
        const offset = lower.offsets[i].lerpTo(upper.offsets[i], bracket.t);
        this.grid[i] = this.grid[i].add(offset);
      }
    }
    return this;
  }
  applyDirectOffsets(offsets, weight = 1) {
    for (let i = 0; i < Math.min(offsets.length, this.grid.length); i += 1) {
      this.grid[i] = this.grid[i].add(Vec2.from(offsets[i]).scale(weight));
    }
    return this;
  }
  bend(amount, axis = "x") {
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const u = col / (this.cols - 1);
        const v = row / (this.rows - 1);
        const index = row * this.cols + col;
        if (axis === "x") this.grid[index].y += Math.sin(u * Math.PI) * amount;
        else this.grid[index].x += Math.sin(v * Math.PI) * amount;
      }
    }
    return this;
  }
  twist(angleDegrees) {
    const center = new Vec2((this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2);
    const maxRadius = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxY - this.bounds.minY) / 2 || 1;
    this.grid = this.grid.map((point) => {
      const radius = point.distanceTo(center) / maxRadius;
      return point.rotate(degToRad(angleDegrees) * radius, center);
    });
    return this;
  }
  scaleAboutCenter(sx, sy = sx) {
    const center = new Vec2((this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2);
    this.grid = this.grid.map((point) => new Vec2(center.x + (point.x - center.x) * sx, center.y + (point.y - center.y) * sy));
    return this;
  }
  toJSON() {
    return {
      id: this.id,
      type: this.type,
      parentId: this.parentId,
      cols: this.cols,
      rows: this.rows,
      bounds: { ...this.bounds },
      grid: this.restGrid.map((p) => p.toArray()),
      keyforms: this.keyforms.map((k) => ({
        parameterId: k.parameterId,
        key: k.key,
        offsets: k.offsets.map((p) => p.toArray()),
      })),
    };
  }
}
export class RotationDeformer {
  constructor(raw = {}) {
    this.id = raw.id || "rotation";
    this.type = "rotation";
    this.parentId = raw.parentId || raw.parent || null;
    this.pivot = Vec2.from(raw.pivot || raw.origin || [0, 0]);
    this.angle = raw.angle || 0;
    this.baseAngle = raw.baseAngle || 0;
    this.scale = raw.scale ?? 1;
    this.scaleX = raw.scaleX ?? this.scale;
    this.scaleY = raw.scaleY ?? this.scale;
    this.reflectX = Boolean(raw.reflectX);
    this.reflectY = Boolean(raw.reflectY);
    this.keyforms = (raw.keyforms || []).map((keyform) => ({
      parameterId: keyform.parameterId || keyform.parameter || null,
      key: keyform.key ?? keyform.value ?? 0,
      angle: keyform.angle ?? 0,
      pivot: keyform.pivot ? Vec2.from(keyform.pivot) : null,
      scale: keyform.scale ?? null,
    }));
    this.currentAngle = this.angle;
    this.currentPivot = this.pivot.clone();
    this.currentScale = this.scale;
  }
  reset() {
    this.currentAngle = this.angle;
    this.currentPivot = this.pivot.clone();
    this.currentScale = this.scale;
    return this;
  }
  applyKeyforms(parameters) {
    this.reset();
    const byParameter = new Map();
    for (const keyform of this.keyforms) {
      if (!keyform.parameterId) continue;
      if (!byParameter.has(keyform.parameterId)) byParameter.set(keyform.parameterId, []);
      byParameter.get(keyform.parameterId).push(keyform);
    }
    for (const [parameterId, keyforms] of byParameter) {
      const value = parameters?.get ? parameters.get(parameterId, 0) : parameters?.[parameterId] ?? 0;
      const sorted = [...keyforms].sort((a, b) => a.key - b.key);
      const bracket = findKeyformBracket(sorted.map((k) => k.key), value);
      const lower = sorted.find((k) => k.key === bracket.lower) || sorted[0];
      const upper = sorted.find((k) => k.key === bracket.upper) || lower;
      this.currentAngle += lerp(lower.angle, upper.angle, bracket.t);
      if (lower.pivot && upper.pivot) {
        this.currentPivot = lower.pivot.lerpTo(upper.pivot, bracket.t);
      }
      if (lower.scale !== null && upper.scale !== null) {
        this.currentScale = lerp(lower.scale, upper.scale, bracket.t);
      }
    }
    return this;
  }
  setAngle(degrees) {
    this.currentAngle = degrees;
    return this;
  }
  matrix() {
    const sx = this.currentScale * this.scaleX * (this.reflectX ? -1 : 1);
    const sy = this.currentScale * this.scaleY * (this.reflectY ? -1 : 1);
    return Affine.translation(this.currentPivot.x, this.currentPivot.y)
      .multiply(Affine.rotation(degToRad(this.baseAngle + this.currentAngle)))
      .multiply(Affine.scaling(sx, sy))
      .multiply(Affine.translation(-this.currentPivot.x, -this.currentPivot.y));
  }
  deformPoint(point) {
    return this.matrix().apply(Vec2.from(point));
  }
  deformPoints(points) {
    const matrix = this.matrix();
    return points.map((point) => matrix.apply(Vec2.from(point)));
  }
  toJSON() {
    return {
      id: this.id,
      type: this.type,
      parentId: this.parentId,
      pivot: this.pivot.toArray(),
      angle: this.angle,
      baseAngle: this.baseAngle,
      scale: this.scale,
      keyforms: this.keyforms.map((k) => ({
        parameterId: k.parameterId,
        key: k.key,
        angle: k.angle,
        pivot: k.pivot ? k.pivot.toArray() : null,
        scale: k.scale,
      })),
    };
  }
}
export function createDeformer(raw) {
  if (!raw || typeof raw !== "object") throw new DeformerError("deformer must be an object");
  if (raw.type === "warp") return new WarpDeformer(raw);
  if (raw.type === "rotation") return new RotationDeformer(raw);
  throw new DeformerError(`unknown deformer type: ${raw.type}`, raw.id || null);
}
export class DeformerTree {
  constructor(deformers = []) {
    this.deformers = new Map();
    for (const raw of deformers) {
      const deformer = raw instanceof WarpDeformer || raw instanceof RotationDeformer ? raw : createDeformer(raw);
      if (this.deformers.has(deformer.id)) throw new DeformerError(`duplicate deformer: ${deformer.id}`, deformer.id);
      this.deformers.set(deformer.id, deformer);
    }
    this.validateParents();
  }
  validateParents() {
    for (const deformer of this.deformers.values()) {
      if (deformer.parentId && !this.deformers.has(deformer.parentId)) {
        throw new DeformerError(`deformer ${deformer.id} has missing parent ${deformer.parentId}`, deformer.id);
      }
    }
    for (const id of this.deformers.keys()) this.chainFor(id);
    return true;
  }
  get(id) {
    return this.deformers.get(id) || null;
  }
  ids() {
    return [...this.deformers.keys()];
  }
  chainFor(id) {
    if (!id) return [];
    const chain = [];
    const seen = new Set();
    let current = this.deformers.get(id);
    if (!current) throw new DeformerError(`unknown deformer: ${id}`, id);
    while (current) {
      if (seen.has(current.id)) throw new DeformerError(`deformer cycle at ${current.id}`, current.id);
      seen.add(current.id);
      chain.unshift(current);
      current = current.parentId ? this.deformers.get(current.parentId) : null;
    }
    return chain;
  }
  childrenOf(id) {
    return [...this.deformers.values()].filter((d) => d.parentId === id);
  }
  roots() {
    return [...this.deformers.values()].filter((d) => !d.parentId);
  }
  update(parameters) {
    for (const deformer of this.deformers.values()) deformer.applyKeyforms(parameters);
    return this;
  }
  reset() {
    for (const deformer of this.deformers.values()) deformer.reset();
    return this;
  }
  deformPoint(point, deformerId) {
    let result = Vec2.from(point);
    for (const deformer of this.chainFor(deformerId)) {
      result = deformer.deformPoint(result);
    }
    return result;
  }
  deformPoints(points, deformerId) {
    if (!deformerId) return points.map((p) => Vec2.from(p));
    let result = points.map((p) => Vec2.from(p));
    for (const deformer of this.chainFor(deformerId)) {
      result = deformer.deformPoints(result);
    }
    return result;
  }
  depthOf(id) {
    return this.chainFor(id).length;
  }
  topologicalOrder() {
    const ordered = [];
    const visited = new Set();
    const visit = (deformer) => {
      if (visited.has(deformer.id)) return;
      if (deformer.parentId) visit(this.deformers.get(deformer.parentId));
      visited.add(deformer.id);
      ordered.push(deformer);
    };
    for (const deformer of this.deformers.values()) visit(deformer);
    return ordered;
  }
}
export class KeyformGrid2D {
  constructor(parameterX, keysX, parameterY, keysY, values) {
    this.parameterX = parameterX;
    this.keysX = [...keysX].sort((a, b) => a - b);
    this.parameterY = parameterY;
    this.keysY = [...keysY].sort((a, b) => a - b);
    this.values = values;
  }
  valueAt(col, row) {
    return this.values[row * this.keysX.length + col];
  }
  evaluate(x, y) {
    const bx = findKeyformBracket(this.keysX, x);
    const by = findKeyformBracket(this.keysY, y);
    const col0 = this.keysX.indexOf(bx.lower);
    const col1 = this.keysX.indexOf(bx.upper);
    const row0 = this.keysY.indexOf(by.lower);
    const row1 = this.keysY.indexOf(by.upper);
    const top = lerp(this.valueAt(col0, row0), this.valueAt(col1, row0), bx.t);
    const bottom = lerp(this.valueAt(col0, row1), this.valueAt(col1, row1), bx.t);
    return lerp(top, bottom, by.t);
  }
  evaluateFromStore(store) {
    return this.evaluate(store.get(this.parameterX, 0), store.get(this.parameterY, 0));
  }
}
export function blendPointSets(sets, weights) {
  if (!sets.length) return [];
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  const count = sets[0].length;
  const result = [];
  for (let i = 0; i < count; i += 1) {
    let x = 0;
    let y = 0;
    for (let s = 0; s < sets.length; s += 1) {
      const weight = (weights[s] || 0) / total;
      x += sets[s][i].x * weight;
      y += sets[s][i].y * weight;
    }
    result.push(new Vec2(x, y));
  }
  return result;
}
