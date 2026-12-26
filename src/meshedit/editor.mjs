// editor.mjs - document model tying everything together: named
// objects, selection, undo/redo history, raycast picking, and a
// small command layer so a UI (or tests) can drive edits by name.
import { Mesh, HalfEdgeMesh, mergeMeshes } from './mesh.mjs';
import { Selection } from './selection.mjs';
import { createPrimitive } from './primitives.mjs';
import * as ops from './ops.mjs';
import * as booleanOps from './boolean.mjs';
import * as uvOps from './uv.mjs';
import * as sculptOps from './sculpt.mjs';
import { exportMesh, importMesh } from './io.mjs';
import {
  add, sub, scale, normalize, rayTriangle, closestPointOnTriangle,
  distance, EPS,
} from './vec.mjs';

export class EditorObject {
  constructor(mesh, { visible = true } = {}) {
    this.mesh = mesh;
    this.name = mesh.name;
    this.visible = visible;
    this.selection = new Selection('face');
  }
  stats() { return this.mesh.stats(); }
}

export class MeshEditor {
  constructor() {
    this.objects = [];
    this.activeIndex = -1;
    this.undoStack = [];
    this.redoStack = [];
    this.historyLimit = 100;
  }
  get active() { return this.objects[this.activeIndex] || null; }
  get activeMesh() { return this.active ? this.active.mesh : null; }
  addObject(mesh, { select = true } = {}) {
    const obj = new EditorObject(mesh);
    // Unique names.
    const base = obj.name;
    let suffix = 1;
    while (this.objects.some((o) => o.name === obj.name)) {
      suffix++;
      obj.name = `${base}.${String(suffix).padStart(3, '0')}`;
    }
    obj.mesh.name = obj.name;
    this.objects.push(obj);
    if (select) this.activeIndex = this.objects.length - 1;
    return obj;
  }
  addPrimitive(name, opts = {}) {
    return this.addObject(createPrimitive(name, opts));
  }
  removeObject(index = this.activeIndex) {
    if (index < 0 || index >= this.objects.length) return null;
    const [removed] = this.objects.splice(index, 1);
    if (this.activeIndex >= this.objects.length) this.activeIndex = this.objects.length - 1;
    return removed;
  }
  setActive(index) {
    if (index >= 0 && index < this.objects.length) this.activeIndex = index;
    return this.active;
  }
  duplicateActive() {
    if (!this.active) return null;
    return this.addObject(this.activeMesh.clone());
  }
  // --- history ---
  snapshot() {
    return JSON.stringify({
      objects: this.objects.map((o) => ({
        name: o.name, visible: o.visible,
        positions: o.mesh.positions, faces: o.mesh.faces,
        faceUVs: o.mesh.faceUVs, groups: o.mesh.groups,
        selection: o.selection.toJSON(),
      })),
      activeIndex: this.activeIndex,
    });
  }
  restore(json) {
    const data = JSON.parse(json);
    this.objects = data.objects.map((o) => {
      const obj = new EditorObject(new Mesh(o.positions, o.faces, {
        faceUVs: o.faceUVs, groups: o.groups, name: o.name,
      }), { visible: o.visible });
      obj.selection = Selection.fromJSON(o.selection);
      return obj;
    });
    this.activeIndex = data.activeIndex;
  }
  pushHistory() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this.restore(this.undoStack.pop());
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this.restore(this.redoStack.pop());
    return true;
  }
  // Apply a mesh->mesh function to the active object with history.
  applyToActive(fn, { recordHistory = true } = {}) {
    if (!this.active) throw new Error('no active object');
    if (recordHistory) this.pushHistory();
    const name = this.active.name;
    this.active.mesh = fn(this.active.mesh);
    this.active.mesh.name = name;
    return this.active.mesh;
  }
  // --- common commands ---
  extrudeSelected(opts = {}) {
    const faces = [...this.active.selection.selectedFaces(this.activeMesh)];
    if (!faces.length) return this.activeMesh;
    return this.applyToActive((m) => ops.extrudeFaces(m, faces, opts));
  }
  insetSelected(opts = {}) {
    const faces = [...this.active.selection.selectedFaces(this.activeMesh)];
    if (!faces.length) return this.activeMesh;
    return this.applyToActive((m) => ops.insetFaces(m, faces, opts));
  }
  deleteSelected() {
    const faces = [...this.active.selection.selectedFaces(this.activeMesh)];
    if (!faces.length) return this.activeMesh;
    const result = this.applyToActive((m) => ops.deleteFaces(m, faces));
    this.active.selection.clear();
    return result;
  }
  subdivideActive(opts = {}) {
    return this.applyToActive((m) => ops.subdivide(m, opts));
  }
  bevelActive(opts = {}) {
    return this.applyToActive((m) => ops.bevelMesh(m, opts));
  }
  smoothActive(opts = {}) {
    return this.applyToActive((m) => ops.smooth(m, opts));
  }
  triangulateActive() {
    return this.applyToActive((m) => ops.triangulate(m));
  }
  mirrorActive(opts = {}) {
    return this.applyToActive((m) => ops.mirror(m, opts));
  }
  solidifyActive(opts = {}) {
    return this.applyToActive((m) => ops.solidify(m, opts));
  }
  flipActive() {
    return this.applyToActive((m) => ops.flipFaces(m));
  }
  uvUnwrapActive(method = 'smart', opts = {}) {
    const fns = {
      smart: uvOps.uvSmartProject, atlas: uvOps.uvAtlas, box: uvOps.uvBox,
      planar: uvOps.uvPlanar, cylindrical: uvOps.uvCylindrical,
      spherical: uvOps.uvSpherical,
    };
    const fn = fns[method];
    if (!fn) throw new Error(`unknown unwrap method: ${method}`);
    return this.applyToActive((m) => fn(m, opts));
  }
  sculptActive(brush, dab) {
    return this.applyToActive((m) => sculptOps.applyBrush(m, brush, dab));
  }
  booleanWith(otherIndex, op = 'union') {
    const other = this.objects[otherIndex];
    if (!this.active || !other) throw new Error('boolean needs two objects');
    const result = booleanOps.booleanOp(this.activeMesh, other.mesh, op);
    this.pushHistory();
    this.active.mesh = result;
    this.removeObject(otherIndex);
    return result;
  }
  joinAll() {
    if (!this.objects.length) return null;
    this.pushHistory();
    const merged = mergeMeshes(this.objects.map((o) => o.mesh), 'joined');
    this.objects = [new EditorObject(merged)];
    this.activeIndex = 0;
    return merged;
  }
  exportActive(format = 'obj') {
    if (!this.active) throw new Error('no active object');
    return exportMesh(this.activeMesh, format);
  }
  importData(data, filename = '') {
    return this.addObject(importMesh(data, filename));
  }
  sceneStats() {
    return {
      objects: this.objects.length,
      vertices: this.objects.reduce((s, o) => s + o.mesh.vertexCount, 0),
      faces: this.objects.reduce((s, o) => s + o.mesh.faceCount, 0),
      active: this.active ? this.active.name : null,
    };
  }
}

// ---- picking ----
// Raycast against a mesh; returns closest hit {face, point, t,
// barycentric, normal} or null.
export function raycastMesh(mesh, origin, dir) {
  const direction = normalize(dir);
  let best = null;
  mesh.faces.forEach((f, fi) => {
    for (let i = 1; i + 1 < f.length; i++) {
      const a = mesh.positions[f[0]];
      const b = mesh.positions[f[i]];
      const c = mesh.positions[f[i + 1]];
      const hit = rayTriangle(origin, direction, a, b, c);
      if (hit && (!best || hit.t < best.t)) {
        best = {
          face: fi, t: hit.t, point: hit.point,
          barycentric: [1 - hit.u - hit.v, hit.u, hit.v],
          triangle: [f[0], f[i], f[i + 1]],
          normal: mesh.faceNormal(fi),
        };
      }
    }
  });
  return best;
}
export function raycastScene(editor, origin, dir) {
  let best = null;
  editor.objects.forEach((obj, index) => {
    if (!obj.visible) return;
    const hit = raycastMesh(obj.mesh, origin, dir);
    if (hit && (!best || hit.t < best.t)) best = { ...hit, objectIndex: index, object: obj };
  });
  return best;
}
// Closest vertex / edge / face to a point (for snap & brush centre).
export function closestVertex(mesh, point) {
  let best = -1, bestDist = Infinity;
  mesh.positions.forEach((p, i) => {
    const d = distance(p, point);
    if (d < bestDist) { bestDist = d; best = i; }
  });
  return { index: best, distance: bestDist, point: mesh.positions[best] };
}
export function closestFace(mesh, point) {
  let best = -1, bestDist = Infinity, bestPoint = null;
  mesh.faces.forEach((f, fi) => {
    for (let i = 1; i + 1 < f.length; i++) {
      const cp = closestPointOnTriangle(point,
        mesh.positions[f[0]], mesh.positions[f[i]], mesh.positions[f[i + 1]]);
      const d = distance(cp, point);
      if (d < bestDist) { bestDist = d; best = fi; bestPoint = cp; }
    }
  });
  return { index: best, distance: bestDist, point: bestPoint };
}
export function closestEdge(mesh, point) {
  const he = new HalfEdgeMesh(mesh);
  let best = -1, bestDist = Infinity, bestPoint = null;
  he.edges.forEach((e, ei) => {
    const a = mesh.positions[e.a], b = mesh.positions[e.b];
    const ab = sub(b, a);
    const t = Math.min(1, Math.max(0,
      ((point[0] - a[0]) * ab[0] + (point[1] - a[1]) * ab[1] + (point[2] - a[2]) * ab[2]) /
      (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || EPS)));
    const cp = add(a, scale(ab, t));
    const d = distance(cp, point);
    if (d < bestDist) { bestDist = d; best = ei; bestPoint = cp; }
  });
  return { index: best, distance: bestDist, point: bestPoint };
}
// Snap a point to grid / vertex / edge / face within threshold.
export function snapPoint(mesh, point, { grid = 0, threshold = 0.05 } = {}) {
  if (mesh) {
    const v = closestVertex(mesh, point);
    if (v.distance <= threshold) return { point: [...v.point], type: 'vertex', index: v.index };
    const e = closestEdge(mesh, point);
    if (e.distance <= threshold) return { point: e.point, type: 'edge', index: e.index };
  }
  if (grid > 0) {
    return { point: point.map((c) => Math.round(c / grid) * grid), type: 'grid' };
  }
  return { point: [...point], type: 'none' };
}
// Proportional editing: move selected vertices by delta, neighbours
// fall off with distance (smooth / linear / sharp / sphere).
export function proportionalMove(mesh, selectedVertices, delta, {
  radius = 0.5, falloff = 'smooth',
} = {}) {
  const selected = new Set(selectedVertices);
  const falloffs = {
    smooth: (t) => { const x = 1 - t; return x * x * (3 - 2 * x); },
    linear: (t) => 1 - t,
    sharp: (t) => (1 - t) ** 2,
    sphere: (t) => Math.sqrt(Math.max(0, 1 - t * t)),
  };
  const fn = falloffs[falloff] || falloffs.smooth;
  const out = mesh.clone();
  out.positions = mesh.positions.map((p, i) => {
    if (selected.has(i)) return add(p, delta);
    let minDist = Infinity;
    for (const v of selected) minDist = Math.min(minDist, distance(p, mesh.positions[v]));
    if (minDist >= radius) return [...p];
    return add(p, scale(delta, fn(minDist / radius)));
  });
  return out;
}
// Measure helpers for the UI status bar.
export function measureDistance(mesh, a, b) {
  return distance(mesh.positions[a], mesh.positions[b]);
}
export function measureAngle(mesh, a, b, c) {
  const ba = normalize(sub(mesh.positions[a], mesh.positions[b]));
  const bc = normalize(sub(mesh.positions[c], mesh.positions[b]));
  return Math.acos(Math.min(1, Math.max(-1,
    ba[0] * bc[0] + ba[1] * bc[1] + ba[2] * bc[2])));
}
