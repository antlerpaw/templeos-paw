import {
  Affine,
  Vec2,
  boundingBox,
  clamp01,
  lerp,
  pointInTriangle,
  polygonCentroid,
  triangleArea,
  triangulatePolygon,
} from "./math.mjs";
export class MeshError extends Error {
  constructor(message) {
    super(message);
    this.name = "MeshError";
  }
}
export class Mesh {
  constructor(raw = {}) {
    this.id = raw.id || "mesh";
    this.positions = (raw.positions || raw.vertices || []).map((p) => Vec2.from(p));
    this.uvs = (raw.uvs || raw.uv || []).map((p) => Vec2.from(p));
    while (this.uvs.length < this.positions.length) this.uvs.push(new Vec2());
    this.indices = [...(raw.indices || raw.triangles || [])];
    this.textureIndex = raw.textureIndex ?? raw.texture ?? 0;
    this.opacity = raw.opacity ?? 1;
    this.renderOrder = raw.renderOrder ?? raw.drawOrder ?? 0;
    this.blendMode = raw.blendMode || "normal";
    this.masks = [...(raw.masks || raw.clipMasks || [])];
    this.invertedMask = Boolean(raw.invertedMask);
    this.parentDeformerId = raw.parentDeformerId || raw.deformerId || raw.parent || null;
    this.partId = raw.partId || raw.part || null;
    this.color = raw.color || "#ffffff";
    this.visible = raw.visible !== false;
    if (this.indices.length === 0 && this.positions.length >= 3) {
      this.indices = triangulatePolygon(this.positions);
    }
    this.validate();
  }
  validate() {
    if (this.indices.length % 3 !== 0) throw new MeshError(`mesh ${this.id}: indices must be triples`);
    for (const index of this.indices) {
      if (!Number.isInteger(index) || index < 0 || index >= this.positions.length) {
        throw new MeshError(`mesh ${this.id}: index ${index} out of range`);
      }
    }
    return true;
  }
  get vertexCount() {
    return this.positions.length;
  }
  get triangleCount() {
    return this.indices.length / 3;
  }
  triangles() {
    const result = [];
    for (let i = 0; i < this.indices.length; i += 3) {
      result.push([this.indices[i], this.indices[i + 1], this.indices[i + 2]]);
    }
    return result;
  }
  trianglePoints(triangleIndex, positions = this.positions) {
    const base = triangleIndex * 3;
    return [
      positions[this.indices[base]],
      positions[this.indices[base + 1]],
      positions[this.indices[base + 2]],
    ];
  }
  bounds(positions = this.positions) {
    return boundingBox(positions);
  }
  centroid(positions = this.positions) {
    if (!positions.length) return new Vec2();
    const sum = positions.reduce((acc, p) => acc.add(p), new Vec2());
    return sum.scale(1 / positions.length);
  }
  area(positions = this.positions) {
    let total = 0;
    for (let i = 0; i < this.triangleCount; i += 1) {
      const [a, b, c] = this.trianglePoints(i, positions);
      total += triangleArea(a, b, c);
    }
    return total;
  }
  edges() {
    const seen = new Map();
    for (const [a, b, c] of this.triangles()) {
      for (const [from, to] of [[a, b], [b, c], [c, a]]) {
        const key = from < to ? `${from}:${to}` : `${to}:${from}`;
        if (!seen.has(key)) seen.set(key, { from: Math.min(from, to), to: Math.max(from, to), count: 0 });
        seen.get(key).count += 1;
      }
    }
    return [...seen.values()];
  }
  boundaryEdges() {
    return this.edges().filter((edge) => edge.count === 1);
  }
  adjacency() {
    const neighbors = this.positions.map(() => new Set());
    for (const edge of this.edges()) {
      neighbors[edge.from].add(edge.to);
      neighbors[edge.to].add(edge.from);
    }
    return neighbors.map((set) => [...set].sort((a, b) => a - b));
  }
  containsPoint(point, positions = this.positions) {
    const p = Vec2.from(point);
    for (let i = 0; i < this.triangleCount; i += 1) {
      const [a, b, c] = this.trianglePoints(i, positions);
      if (pointInTriangle(p, a, b, c)) return true;
    }
    return false;
  }
  transformed(matrix) {
    return this.positions.map((p) => matrix.apply(p));
  }
  clone(overrides = {}) {
    return new Mesh({
      id: this.id,
      positions: this.positions.map((p) => p.toArray()),
      uvs: this.uvs.map((p) => p.toArray()),
      indices: [...this.indices],
      textureIndex: this.textureIndex,
      opacity: this.opacity,
      renderOrder: this.renderOrder,
      blendMode: this.blendMode,
      masks: [...this.masks],
      invertedMask: this.invertedMask,
      parentDeformerId: this.parentDeformerId,
      partId: this.partId,
      color: this.color,
      visible: this.visible,
      ...overrides,
    });
  }
  toJSON() {
    return {
      id: this.id,
      positions: this.positions.map((p) => p.toArray()),
      uvs: this.uvs.map((p) => p.toArray()),
      indices: [...this.indices],
      textureIndex: this.textureIndex,
      opacity: this.opacity,
      renderOrder: this.renderOrder,
      blendMode: this.blendMode,
      masks: [...this.masks],
      parentDeformerId: this.parentDeformerId,
      partId: this.partId,
      color: this.color,
    };
  }
}
export function meshFromOutline(id, outline, uvBounds = null, options = {}) {
  const positions = outline.map((p) => Vec2.from(p));
  const box = uvBounds || boundingBox(positions);
  const uvs = positions.map(
    (p) =>
      new Vec2(
        box.width === 0 ? 0 : (p.x - box.minX) / box.width,
        box.height === 0 ? 0 : (p.y - box.minY) / box.height,
      ),
  );
  return new Mesh({ id, positions, uvs, indices: triangulatePolygon(positions), ...options });
}
export function gridMesh(id, bounds, cols, rows, options = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const u = col / cols;
      const v = row / rows;
      positions.push(new Vec2(lerp(bounds.minX, bounds.maxX, u), lerp(bounds.minY, bounds.maxY, v)));
      uvs.push(new Vec2(u, v));
    }
  }
  const stride = cols + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const a = row * stride + col;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  return new Mesh({ id, positions, uvs, indices, ...options });
}
export function ellipseMesh(id, center, radiusX, radiusY, segments = 24, options = {}) {
  const c = Vec2.from(center);
  const positions = [c.clone()];
  const uvs = [new Vec2(0.5, 0.5)];
  const indices = [];
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    const x = c.x + Math.cos(angle) * radiusX;
    const y = c.y + Math.sin(angle) * radiusY;
    positions.push(new Vec2(x, y));
    uvs.push(new Vec2(0.5 + Math.cos(angle) * 0.5, 0.5 + Math.sin(angle) * 0.5));
  }
  for (let i = 0; i < segments; i += 1) {
    indices.push(0, 1 + i, 1 + ((i + 1) % segments));
  }
  return new Mesh({ id, positions, uvs, indices, ...options });
}
export function subdivideMesh(mesh) {
  const positions = mesh.positions.map((p) => p.clone());
  const uvs = mesh.uvs.map((p) => p.clone());
  const midpointCache = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (midpointCache.has(key)) return midpointCache.get(key);
    const index = positions.length;
    positions.push(mesh.positions[a].lerpTo(mesh.positions[b], 0.5));
    uvs.push(mesh.uvs[a].lerpTo(mesh.uvs[b], 0.5));
    midpointCache.set(key, index);
    return index;
  };
  const indices = [];
  for (const [a, b, c] of mesh.triangles()) {
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    indices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return mesh.clone({ positions: positions.map((p) => p.toArray()), uvs: uvs.map((p) => p.toArray()), indices });
}
export function weldVertices(mesh, epsilon = 1e-6) {
  const kept = [];
  const keptUvs = [];
  const remap = new Map();
  const positions = [];
  const uvs = [];
  mesh.positions.forEach((point, index) => {
    let found = -1;
    for (let i = 0; i < kept.length; i += 1) {
      if (point.distanceTo(kept[i]) <= epsilon && mesh.uvs[index].distanceTo(keptUvs[i]) <= epsilon) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      found = positions.length;
      kept.push(point);
      keptUvs.push(mesh.uvs[index]);
      positions.push(point.toArray());
      uvs.push(mesh.uvs[index].toArray());
    }
    remap.set(index, found);
  });
  const indices = [];
  for (const [a, b, c] of mesh.triangles()) {
    const mapped = [remap.get(a), remap.get(b), remap.get(c)];
    if (new Set(mapped).size === 3) indices.push(...mapped);
  }
  return mesh.clone({ positions, uvs, indices });
}
export function removeDegenerateTriangles(mesh, minArea = 1e-12) {
  const indices = [];
  for (const [a, b, c] of mesh.triangles()) {
    if (triangleArea(mesh.positions[a], mesh.positions[b], mesh.positions[c]) > minArea) {
      indices.push(a, b, c);
    }
  }
  return mesh.clone({ indices });
}
export function flipMeshY(mesh) {
  const indices = [];
  for (const [a, b, c] of mesh.triangles()) indices.push(a, c, b);
  return mesh.clone({
    positions: mesh.positions.map((p) => [p.x, -p.y]),
    uvs: mesh.uvs.map((p) => [p.x, 1 - p.y]),
    indices,
  });
}
export class SkinWeights {
  constructor(vertexCount, influences = []) {
    this.vertexCount = vertexCount;
    this.influences = Array.from({ length: vertexCount }, () => []);
    for (const influence of influences) this.add(influence.vertex, influence.bone, influence.weight);
    this.normalizeAll();
  }
  add(vertex, bone, weight) {
    if (vertex < 0 || vertex >= this.vertexCount) throw new MeshError(`skin vertex ${vertex} out of range`);
    const existing = this.influences[vertex].find((item) => item.bone === bone);
    if (existing) existing.weight += weight;
    else this.influences[vertex].push({ bone, weight });
    return this;
  }
  setVertex(vertex, entries) {
    this.influences[vertex] = entries.map((entry) => ({ bone: entry.bone, weight: entry.weight }));
    this.normalizeVertex(vertex);
    return this;
  }
  normalizeVertex(vertex) {
    const entries = this.influences[vertex].filter((entry) => entry.weight > 0);
    const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
    if (total <= 0) {
      this.influences[vertex] = [{ bone: 0, weight: 1 }];
      return this;
    }
    this.influences[vertex] = entries
      .map((entry) => ({ bone: entry.bone, weight: entry.weight / total }))
      .sort((a, b) => b.weight - a.weight);
    return this;
  }
  normalizeAll() {
    for (let i = 0; i < this.vertexCount; i += 1) this.normalizeVertex(i);
    return this;
  }
  prune(maxInfluences = 4, threshold = 0.001) {
    for (let i = 0; i < this.vertexCount; i += 1) {
      this.influences[i] = this.influences[i].filter((e) => e.weight >= threshold).slice(0, maxInfluences);
      this.normalizeVertex(i);
    }
    return this;
  }
  weightFor(vertex, bone) {
    return this.influences[vertex].find((entry) => entry.bone === bone)?.weight || 0;
  }
  dominantBone(vertex) {
    return this.influences[vertex][0]?.bone ?? 0;
  }
  apply(positions, boneMatrices) {
    return positions.map((point, vertex) => {
      let x = 0;
      let y = 0;
      for (const influence of this.influences[vertex]) {
        const matrix = boneMatrices[influence.bone] || Affine.identity();
        const transformed = matrix.apply(point);
        x += transformed.x * influence.weight;
        y += transformed.y * influence.weight;
      }
      return new Vec2(x, y);
    });
  }
}
export function computeDistanceSkinWeights(positions, bonePoints, falloff = 2) {
  const bones = bonePoints.map((p) => Vec2.from(p));
  const influences = [];
  positions.forEach((point, vertex) => {
    bones.forEach((bonePoint, bone) => {
      const distance = Math.max(1e-6, point.distanceTo(bonePoint));
      influences.push({ vertex, bone, weight: 1 / distance ** falloff });
    });
  });
  return new SkinWeights(positions.length, influences);
}
export function smoothSkinWeights(weights, mesh, iterations = 1, strength = 0.5) {
  const adjacency = mesh.adjacency();
  let current = weights;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new SkinWeights(mesh.vertexCount);
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      const accumulated = new Map();
      const addEntries = (entries, factor) => {
        for (const entry of entries) accumulated.set(entry.bone, (accumulated.get(entry.bone) || 0) + entry.weight * factor);
      };
      addEntries(current.influences[vertex], 1 - strength);
      const neighbors = adjacency[vertex];
      if (neighbors.length) {
        for (const neighbor of neighbors) addEntries(current.influences[neighbor], strength / neighbors.length);
      } else {
        addEntries(current.influences[vertex], strength);
      }
      next.setVertex(vertex, [...accumulated.entries()].map(([bone, weight]) => ({ bone, weight })));
    }
    current = next;
  }
  return current;
}
export class BlendShape {
  constructor(id, offsets, parameterId = null) {
    this.id = id;
    this.offsets = offsets.map((p) => Vec2.from(p));
    this.parameterId = parameterId;
  }
  apply(positions, weight) {
    const w = clamp01(weight);
    return positions.map((point, i) => point.add((this.offsets[i] || new Vec2()).scale(w)));
  }
  static fromTarget(id, basePositions, targetPositions, parameterId = null) {
    const offsets = targetPositions.map((target, i) => Vec2.from(target).sub(basePositions[i]));
    return new BlendShape(id, offsets, parameterId);
  }
}
export function applyBlendShapes(positions, shapesWithWeights) {
  let result = positions.map((p) => p.clone());
  for (const { shape, weight } of shapesWithWeights) result = shape.apply(result, weight);
  return result;
}
export function computeVertexOpacityGradient(mesh, direction, minOpacity = 0, maxOpacity = 1) {
  const box = mesh.bounds();
  const dir = Vec2.from(direction).normalize();
  return mesh.positions.map((point) => {
    const normalized = new Vec2(
      box.width === 0 ? 0 : (point.x - box.minX) / box.width,
      box.height === 0 ? 0 : (point.y - box.minY) / box.height,
    );
    const t = clamp01(normalized.dot(dir) / Math.max(1e-9, Math.abs(dir.x) + Math.abs(dir.y)) + 0.5 - 0.5 * (Math.abs(dir.x) + Math.abs(dir.y)) / Math.max(1e-9, Math.abs(dir.x) + Math.abs(dir.y)));
    return lerp(minOpacity, maxOpacity, clamp01(t));
  });
}
export function outlineOfMesh(mesh, positions = mesh.positions) {
  const boundary = mesh.boundaryEdges();
  if (!boundary.length) return [];
  const nextByStart = new Map();
  for (const edge of boundary) {
    if (!nextByStart.has(edge.from)) nextByStart.set(edge.from, []);
    if (!nextByStart.has(edge.to)) nextByStart.set(edge.to, []);
    nextByStart.get(edge.from).push(edge.to);
    nextByStart.get(edge.to).push(edge.from);
  }
  const outline = [boundary[0].from];
  let previous = -1;
  let current = boundary[0].from;
  for (let guard = 0; guard < boundary.length + 2; guard += 1) {
    const candidates = nextByStart.get(current) || [];
    const next = candidates.find((candidate) => candidate !== previous) ?? candidates[0];
    if (next === undefined || next === outline[0]) break;
    outline.push(next);
    previous = current;
    current = next;
  }
  return outline.map((index) => positions[index].clone());
}
export function meshStats(mesh) {
  return {
    id: mesh.id,
    vertices: mesh.vertexCount,
    triangles: mesh.triangleCount,
    area: mesh.area(),
    bounds: mesh.bounds(),
    centroid: polygonCentroid(mesh.positions),
    boundaryEdges: mesh.boundaryEdges().length,
  };
}
