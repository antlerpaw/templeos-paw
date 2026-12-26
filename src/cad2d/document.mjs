import { BBox } from "./geometry.mjs";
import { LayerManager, createStandardLayers } from "./layers.mjs";
import { GridIndex } from "./spatial.mjs";
import { CommandStack, AddEntitiesCommand, RemoveEntitiesCommand, ModifyEntitiesCommand } from "./history.mjs";
import { SelectionSet, hitTest, windowSelect } from "./selection.mjs";
import { SnapEngine, GridSettings } from "./snap.mjs";
import { entityBounds, entityLength, entityArea, validateEntity, cloneEntity } from "./primitives.mjs";
import { exportSVG, exportDXF, importDXF, importSVG } from "./io.mjs";
export class CadDocument {
  constructor(opts = {}) {
    this.name = opts.name ?? "Untitled";
    this.units = opts.units ?? "mm";
    this.entities = new Map();
    this.order = [];
    this.layers = opts.layers ?? new LayerManager();
    if (opts.standardLayers) createStandardLayers(this.layers);
    this.index = new GridIndex(opts.cellSize ?? 10);
    this.history = new CommandStack({ limit: opts.historyLimit ?? 200 });
    this.selection = new SelectionSet();
    this.grid = opts.grid ?? new GridSettings();
    this.snap = opts.snap ?? new SnapEngine({ grid: this.grid });
    this.constraints = [];
    this.createdAt = new Date().toISOString();
    this.modifiedAt = this.createdAt;
    this.view = opts.view ?? { center: { x: 0, y: 0 }, scale: 1, rotation: 0 };
  }
  touch() {
    this.modifiedAt = new Date().toISOString();
  }
  get size() {
    return this.entities.size;
  }
  addEntity(entity, opts = {}) {
    if (this.entities.has(entity.id)) throw new Error(`duplicate entity id: ${entity.id}`);
    this.layers.ensure(entity.layer ?? "0");
    if (!entity.layer) entity.layer = this.layers.currentName;
    const errors = validateEntity(entity);
    if (errors.length && opts.validate !== false) throw new Error(`invalid entity: ${errors.join(", ")}`);
    if (opts.record) {
      this.history.execute(new AddEntitiesCommand(this, [entity]));
      return this.getEntity(entity.id);
    }
    this.entities.set(entity.id, entity);
    this.order.push(entity.id);
    this.index.insertEntity(entity);
    this.touch();
    return entity;
  }
  addEntities(entities, opts = {}) {
    if (opts.record) {
      this.history.execute(new AddEntitiesCommand(this, entities));
      return entities.map((e) => this.getEntity(e.id));
    }
    return entities.map((e) => this.addEntity(e, opts));
  }
  getEntity(id) {
    return this.entities.get(id) ?? null;
  }
  hasEntity(id) {
    return this.entities.has(id);
  }
  removeEntity(id, opts = {}) {
    const entity = this.entities.get(id);
    if (!entity) return false;
    if (opts.record) {
      this.history.execute(new RemoveEntitiesCommand(this, [id]));
      return true;
    }
    this.entities.delete(id);
    this.order = this.order.filter((existing) => existing !== id);
    this.index.remove(id);
    this.selection.remove(id);
    this.touch();
    return true;
  }
  removeEntities(ids, opts = {}) {
    if (opts.record) {
      this.history.execute(new RemoveEntitiesCommand(this, ids));
      return ids.length;
    }
    let removed = 0;
    for (const id of ids) if (this.removeEntity(id, opts)) removed += 1;
    return removed;
  }
  replaceEntity(entity, opts = {}) {
    const existing = this.entities.get(entity.id);
    if (!existing) throw new Error(`cannot replace missing entity: ${entity.id}`);
    if (opts.record) {
      this.history.execute(new ModifyEntitiesCommand(this, [existing], [entity], opts.label ?? "Modify"));
      return this.getEntity(entity.id);
    }
    this.layers.ensure(entity.layer ?? "0");
    this.entities.set(entity.id, entity);
    this.index.updateEntity(entity);
    this.touch();
    return entity;
  }
  modifyEntities(afterEntities, label = "Modify") {
    const before = afterEntities.map((e) => this.getEntity(e.id)).filter(Boolean);
    this.history.execute(new ModifyEntitiesCommand(this, before, afterEntities, label));
    return afterEntities.map((e) => this.getEntity(e.id));
  }
  setEntities(entities, opts = {}) {
    void opts;
    this.entities.clear();
    this.order = [];
    this.index.clear();
    this.selection.clear();
    for (const entity of entities) {
      this.layers.ensure(entity.layer ?? "0");
      this.entities.set(entity.id, entity);
      this.order.push(entity.id);
      this.index.insertEntity(entity);
    }
    this.touch();
  }
  listEntities(opts = {}) {
    let list = this.order.map((id) => this.entities.get(id)).filter(Boolean);
    if (opts.visibleOnly) list = list.filter((e) => this.layers.isEntityVisible(e));
    if (opts.layer) list = list.filter((e) => e.layer === opts.layer);
    if (opts.type) list = list.filter((e) => e.type === opts.type);
    if (opts.selectedOnly) list = list.filter((e) => this.selection.has(e.id));
    return list;
  }
  bounds(opts = {}) {
    const box = new BBox();
    for (const entity of this.listEntities(opts)) box.expandByBox(entityBounds(entity));
    return box;
  }
  undo() {
    const cmd = this.history.undo();
    this.rebuildIndex();
    return cmd;
  }
  redo() {
    const cmd = this.history.redo();
    this.rebuildIndex();
    return cmd;
  }
  rebuildIndex() {
    this.index.rebuild(this.listEntities());
  }
  queryBox(box) {
    return this.index.queryBox(box).map((id) => this.getEntity(id)).filter(Boolean);
  }
  queryPoint(point, tolerance = 0) {
    return this.index.queryPoint(point, tolerance).map((id) => this.getEntity(id)).filter(Boolean);
  }
  pick(point, tolerance = 0.25) {
    const candidates = this.queryPoint(point, tolerance + 1);
    const pool = candidates.length ? candidates : this.listEntities();
    return hitTest(point, pool, tolerance, { layerManager: this.layers });
  }
  selectWindow(box, mode = "window", additive = false) {
    const ids = windowSelect(box, this.listEntities({ visibleOnly: true }), mode);
    if (!additive) this.selection.clear();
    this.selection.addMany(ids);
    return ids;
  }
  selectAll() {
    this.selection.set(this.order);
    return this.selection.toArray();
  }
  clearSelection() {
    this.selection.clear();
  }
  selectedEntities() {
    return this.selection.toArray().map((id) => this.getEntity(id)).filter(Boolean);
  }
  deleteSelected() {
    const ids = this.selection.toArray();
    this.removeEntities(ids, { record: true });
    this.selection.clear();
    return ids;
  }
  moveSelected(dx, dy) {
    const { translateEntity } = this._transforms ?? {};
    void translateEntity;
    const moved = this.selectedEntities().map((entity) => {
      const copy = cloneEntity(entity);
      const shift = (p) => ({ x: p.x + dx, y: p.y + dy });
      if (copy.p1) copy.p1 = shift(copy.p1);
      if (copy.p2) copy.p2 = shift(copy.p2);
      if (copy.center) copy.center = shift(copy.center);
      if (copy.position) copy.position = shift(copy.position);
      if (Array.isArray(copy.points)) copy.points = copy.points.map(shift);
      if (copy.boundary) copy.boundary = copy.boundary.map(shift);
      return copy;
    });
    if (moved.length) this.modifyEntities(moved, "Move");
    return moved;
  }
  snapPoint(cursor, opts = {}) {
    return this.snap.snap(cursor, this.listEntities({ visibleOnly: true }), opts);
  }
  addConstraint(constraint) {
    this.constraints.push(constraint);
    return constraint;
  }
  removeConstraint(id) {
    const before = this.constraints.length;
    this.constraints = this.constraints.filter((c) => c.id !== id);
    return this.constraints.length !== before;
  }
  stats() {
    const entities = this.listEntities();
    const byType = {};
    let totalLength = 0;
    let totalArea = 0;
    for (const entity of entities) {
      byType[entity.type] = (byType[entity.type] ?? 0) + 1;
      totalLength += entityLength(entity);
      totalArea += entityArea(entity);
    }
    const box = this.bounds();
    return {
      name: this.name,
      units: this.units,
      entityCount: entities.length,
      layerCount: this.layers.list().length,
      byType,
      totalLength,
      totalArea,
      bounds: box.isEmpty() ? null : box.toJSON(),
      selected: this.selection.size,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
    };
  }
  purgeLayers() {
    const used = new Set(this.listEntities().map((e) => e.layer));
    return this.layers.purge(used);
  }
  audit() {
    const problems = [];
    for (const entity of this.listEntities()) {
      for (const error of validateEntity(entity)) problems.push({ id: entity.id, error });
      if (!this.layers.has(entity.layer)) problems.push({ id: entity.id, error: `missing layer ${entity.layer}` });
    }
    const indexed = new Set(this.index.queryBox(this.bounds().inflated(1000)));
    for (const id of this.order) {
      if (!indexed.has(id)) problems.push({ id, error: "missing from spatial index" });
    }
    return problems;
  }
  toJSON() {
    return {
      format: "templeos-paw-cad2d",
      version: 1,
      name: this.name,
      units: this.units,
      createdAt: this.createdAt,
      modifiedAt: this.modifiedAt,
      layers: this.layers.toJSON(),
      entities: this.listEntities().map((e) => structuredClone(e)),
      constraints: structuredClone(this.constraints),
      view: structuredClone(this.view),
      grid: {
        spacingX: this.grid.spacingX,
        spacingY: this.grid.spacingY,
        snapEnabled: this.grid.snapEnabled,
        gridVisible: this.grid.gridVisible,
      },
    };
  }
  static fromJSON(data) {
    if (data.format !== "templeos-paw-cad2d") throw new TypeError("not a templeos-paw CAD document");
    const doc = new CadDocument({ name: data.name, units: data.units });
    doc.layers = LayerManager.fromJSON(data.layers);
    doc.constraints = data.constraints ?? [];
    doc.view = data.view ?? doc.view;
    if (data.grid) Object.assign(doc.grid, data.grid);
    doc.setEntities(data.entities.map((e) => structuredClone(e)));
    doc.createdAt = data.createdAt ?? doc.createdAt;
    return doc;
  }
  exportSVG(opts = {}) {
    return exportSVG(this.listEntities(), { layerManager: this.layers, ...opts });
  }
  exportDXF(opts = {}) {
    return exportDXF(this.listEntities(), { layerManager: this.layers, ...opts });
  }
  static fromDXF(text, opts = {}) {
    const { entities, layers } = importDXF(text);
    const doc = new CadDocument(opts);
    for (const layer of layers) {
      if (!doc.layers.has(layer.name)) doc.layers.ensure(layer.name, layer);
    }
    doc.setEntities(entities);
    return doc;
  }
  static fromSVG(text, opts = {}) {
    const doc = new CadDocument(opts);
    doc.setEntities(importSVG(text, opts));
    return doc;
  }
  clone() {
    return CadDocument.fromJSON(this.toJSON());
  }
}
export function createDocument(opts = {}) {
  return new CadDocument(opts);
}
