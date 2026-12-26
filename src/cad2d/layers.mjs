export const ACI_COLORS = new Map([
  [1, "#ff0000"], [2, "#ffff00"], [3, "#00ff00"], [4, "#00ffff"],
  [5, "#0000ff"], [6, "#ff00ff"], [7, "#ffffff"], [8, "#808080"],
  [9, "#c0c0c0"], [10, "#ff0000"], [11, "#ff7f7f"], [12, "#cc0000"],
  [20, "#ff7f00"], [30, "#ff7f00"], [40, "#ffbf00"], [50, "#ffff00"],
  [60, "#bfff00"], [70, "#7fff00"], [80, "#3fff00"], [90, "#00ff00"],
  [100, "#00ff3f"], [110, "#00ff7f"], [120, "#00ffbf"], [130, "#00ffff"],
  [140, "#00bfff"], [150, "#007fff"], [160, "#003fff"], [170, "#0000ff"],
  [180, "#3f00ff"], [190, "#7f00ff"], [200, "#bf00ff"], [210, "#ff00ff"],
  [220, "#ff00bf"], [230, "#ff007f"], [240, "#ff003f"], [250, "#333333"],
  [251, "#505050"], [252, "#696969"], [253, "#828282"], [254, "#bebebe"],
  [255, "#ffffff"], [256, "ByLayer"], [0, "ByBlock"],
]);
export function aciToHex(index) {
  if (ACI_COLORS.has(index)) return ACI_COLORS.get(index);
  if (!Number.isInteger(index) || index < 1 || index > 255) throw new RangeError("ACI index out of range");
  const hue = ((index - 10) % 240) / 240;
  const lightness = 0.35 + ((Math.floor((index - 10) / 24) % 10) / 10) * 0.4;
  const c = (1 - Math.abs(2 * lightness - 1)) * 1;
  const x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
  const m = lightness - c / 2;
  let rgb = [0, 0, 0];
  const sector = Math.floor(hue * 6) % 6;
  if (sector === 0) rgb = [c, x, 0];
  if (sector === 1) rgb = [x, c, 0];
  if (sector === 2) rgb = [0, c, x];
  if (sector === 3) rgb = [0, x, c];
  if (sector === 4) rgb = [x, 0, c];
  if (sector === 5) rgb = [c, 0, x];
  const hex = rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
  return `#${hex}`;
}
export function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new TypeError(`invalid hex color: ${hex}`);
  const n = parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
export function rgbToHex(r, g, b) {
  const part = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}
export const LINETYPES = {
  Continuous: { name: "Continuous", pattern: [], description: "Solid line" },
  Hidden: { name: "Hidden", pattern: [6, -3], description: "Hidden edges" },
  Center: { name: "Center", pattern: [30, -5, 5, -5], description: "Center lines" },
  Phantom: { name: "Phantom", pattern: [30, -5, 5, -5, 5, -5], description: "Phantom lines" },
  DashDot: { name: "DashDot", pattern: [12, -4, 2, -4], description: "Dash dot" },
  Dashed: { name: "Dashed", pattern: [12, -6], description: "Dashed" },
  Dotted: { name: "Dotted", pattern: [1, -4], description: "Dotted" },
  Border: { name: "Border", pattern: [24, -6, 24, -6, 2, -6], description: "Border" },
  Divide: { name: "Divide", pattern: [24, -6, 2, -6, 2, -6], description: "Divide" },
  Dot2: { name: "Dot2", pattern: [1, -6, 1, -6], description: "Double dot" },
};
export function dashPatternFor(linetype, scale = 1) {
  const def = LINETYPES[linetype] ?? LINETYPES.Continuous;
  return def.pattern.map((v) => Math.abs(v) * scale);
}
export function dashSegments(p1, p2, pattern) {
  if (!pattern || pattern.length === 0) return [[p1, p2]];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return [];
  const ux = dx / length;
  const uy = dy / length;
  const segments = [];
  let pos = 0;
  let idx = 0;
  let drawing = true;
  while (pos < length) {
    const step = Math.min(Math.abs(pattern[idx % pattern.length]), length - pos);
    if (drawing && step > 0) {
      segments.push([
        { x: p1.x + ux * pos, y: p1.y + uy * pos },
        { x: p1.x + ux * (pos + step), y: p1.y + uy * (pos + step) },
      ]);
    }
    pos += step;
    idx += 1;
    drawing = !drawing;
    if (step === 0) break;
  }
  return segments;
}
export class Layer {
  constructor(name, opts = {}) {
    if (typeof name !== "string" || name.trim() === "") throw new TypeError("layer name required");
    if (/[<>/\\":;?*|,=`]/.test(name)) throw new TypeError(`invalid layer name: ${name}`);
    this.name = name;
    this.color = opts.color ?? 7;
    this.linetype = opts.linetype ?? "Continuous";
    this.lineweight = opts.lineweight ?? 0.25;
    this.visible = opts.visible ?? true;
    this.frozen = opts.frozen ?? false;
    this.locked = opts.locked ?? false;
    this.plottable = opts.plottable ?? true;
    this.transparency = opts.transparency ?? 0;
    this.description = opts.description ?? "";
    this.isDefpoints = name.toLowerCase() === "defpoints";
    if (this.isDefpoints) this.plottable = false;
  }
  get effectivelyVisible() {
    return this.visible && !this.frozen;
  }
  get editable() {
    return !this.locked && !this.frozen;
  }
  hexColor() {
    return typeof this.color === "string" ? this.color : aciToHex(this.color);
  }
  clone() {
    return new Layer(this.name, { ...this });
  }
  toJSON() {
    return {
      name: this.name,
      color: this.color,
      linetype: this.linetype,
      lineweight: this.lineweight,
      visible: this.visible,
      frozen: this.frozen,
      locked: this.locked,
      plottable: this.plottable,
      transparency: this.transparency,
      description: this.description,
    };
  }
  static fromJSON(data) {
    return new Layer(data.name, data);
  }
}
export class LayerManager {
  constructor() {
    this.layers = new Map();
    this.currentName = "0";
    this.add(new Layer("0", { color: 7, description: "Default layer" }));
    this.add(new Layer("Defpoints", { color: 7, plottable: false }));
  }
  add(layer) {
    const key = layer.name.toLowerCase();
    if (this.layers.has(key)) throw new Error(`layer already exists: ${layer.name}`);
    this.layers.set(key, layer);
    return layer;
  }
  ensure(name, opts = {}) {
    const existing = this.get(name);
    if (existing) return existing;
    return this.add(new Layer(name, opts));
  }
  get(name) {
    return this.layers.get(String(name).toLowerCase()) ?? null;
  }
  has(name) {
    return this.layers.has(String(name).toLowerCase());
  }
  remove(name) {
    const key = String(name).toLowerCase();
    if (key === "0") throw new Error("cannot delete layer 0");
    if (key === this.currentName.toLowerCase()) throw new Error("cannot delete current layer");
    return this.layers.delete(key);
  }
  rename(oldName, newName) {
    const layer = this.get(oldName);
    if (!layer) throw new Error(`no such layer: ${oldName}`);
    if (oldName === "0") throw new Error("cannot rename layer 0");
    if (this.has(newName)) throw new Error(`layer already exists: ${newName}`);
    this.layers.delete(oldName.toLowerCase());
    layer.name = newName;
    this.layers.set(newName.toLowerCase(), layer);
    if (this.currentName.toLowerCase() === oldName.toLowerCase()) this.currentName = newName;
    return layer;
  }
  setCurrent(name) {
    const layer = this.get(name);
    if (!layer) throw new Error(`no such layer: ${name}`);
    if (layer.frozen) throw new Error("cannot make a frozen layer current");
    this.currentName = layer.name;
    return layer;
  }
  current() {
    return this.get(this.currentName);
  }
  list() {
    return [...this.layers.values()];
  }
  names() {
    return this.list().map((l) => l.name);
  }
  visibleLayers() {
    return this.list().filter((l) => l.effectivelyVisible);
  }
  purge(usedNames) {
    const used = new Set([...usedNames].map((n) => String(n).toLowerCase()));
    const removed = [];
    for (const layer of this.list()) {
      const key = layer.name.toLowerCase();
      if (key === "0" || key === "defpoints") continue;
      if (key === this.currentName.toLowerCase()) continue;
      if (!used.has(key)) {
        this.layers.delete(key);
        removed.push(layer.name);
      }
    }
    return removed;
  }
  isolate(name) {
    const keep = this.get(name);
    if (!keep) throw new Error(`no such layer: ${name}`);
    const changed = [];
    for (const layer of this.list()) {
      const shouldShow = layer === keep;
      if (layer.visible !== shouldShow) {
        layer.visible = shouldShow;
        changed.push(layer.name);
      }
    }
    return changed;
  }
  showAll() {
    for (const layer of this.list()) {
      layer.visible = true;
      layer.frozen = false;
    }
  }
  resolveStyle(entity) {
    const layer = this.get(entity.layer) ?? this.current();
    const color = entity.color ?? layer.color;
    return {
      layer: layer.name,
      color,
      hex: typeof color === "string" ? color : aciToHex(color),
      linetype: entity.linetype ?? layer.linetype,
      lineweight: entity.lineweight ?? layer.lineweight,
      visible: entity.visible !== false && layer.effectivelyVisible,
      locked: entity.locked === true || layer.locked,
      plottable: layer.plottable,
      transparency: layer.transparency,
    };
  }
  isEntityVisible(entity) {
    if (entity.visible === false) return false;
    const layer = this.get(entity.layer);
    return layer ? layer.effectivelyVisible : true;
  }
  isEntityEditable(entity) {
    if (entity.locked) return false;
    const layer = this.get(entity.layer);
    return layer ? layer.editable : true;
  }
  countByLayer(entities) {
    const counts = new Map();
    for (const name of this.names()) counts.set(name, 0);
    for (const e of entities) counts.set(e.layer, (counts.get(e.layer) ?? 0) + 1);
    return counts;
  }
  toJSON() {
    return { current: this.currentName, layers: this.list().map((l) => l.toJSON()) };
  }
  static fromJSON(data) {
    const manager = new LayerManager();
    manager.layers.clear();
    for (const item of data.layers ?? []) manager.add(Layer.fromJSON(item));
    if (!manager.has("0")) manager.add(new Layer("0"));
    manager.currentName = data.current ?? "0";
    if (!manager.has(manager.currentName)) manager.currentName = "0";
    return manager;
  }
}
export const STANDARD_LAYERS = [
  ["WALLS", 7, "Continuous", 0.5],
  ["DOORS", 3, "Continuous", 0.25],
  ["WINDOWS", 4, "Continuous", 0.25],
  ["DIMENSIONS", 2, "Continuous", 0.18],
  ["CENTERLINES", 1, "Center", 0.18],
  ["HIDDEN", 8, "Hidden", 0.18],
  ["HATCH", 9, "Continuous", 0.18],
  ["TEXT", 7, "Continuous", 0.25],
  ["FURNITURE", 6, "Continuous", 0.25],
  ["ELECTRICAL", 2, "Continuous", 0.25],
  ["PLUMBING", 5, "Continuous", 0.25],
  ["GRID", 8, "Continuous", 0.13],
  ["CONSTRUCTION", 9, "Phantom", 0.13],
];
export function createStandardLayers(manager) {
  const created = [];
  for (const [name, color, linetype, lineweight] of STANDARD_LAYERS) {
    if (!manager.has(name)) created.push(manager.add(new Layer(name, { color, linetype, lineweight })).name);
  }
  return created;
}
