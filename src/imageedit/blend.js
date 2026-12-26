import { RGBAImage, clamp, clampByte, normalizeColor } from "./image.js";
import { rgbToHsl, hslToRgb, luminance } from "./color.js";

function norm(v) { return clamp(v, 0, 255) / 255; }
function denorm(v) { return clampByte(clamp(v, 0, 1) * 255); }

export const BLEND_MODES = Object.freeze([
  "normal", "multiply", "screen", "overlay", "darken", "lighten",
  "color-dodge", "color-burn", "hard-light", "soft-light", "difference",
  "exclusion", "hue", "saturation", "color", "luminosity", "add",
  "subtract", "divide", "vivid-light", "linear-light", "pin-light",
  "hard-mix", "darker-color", "lighter-color",
]);

export function blendChannel(mode, base, blend) {
  const b = norm(base);
  const s = norm(blend);
  switch (mode) {
    case "normal": return blend;
    case "multiply": return denorm(b * s);
    case "screen": return denorm(1 - (1 - b) * (1 - s));
    case "overlay": return denorm(b < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s));
    case "darken": return Math.min(base, blend);
    case "lighten": return Math.max(base, blend);
    case "color-dodge": return s >= 1 ? 255 : denorm(Math.min(1, b / (1 - s)));
    case "color-burn": return s <= 0 ? 0 : denorm(1 - Math.min(1, (1 - b) / s));
    case "hard-light": return denorm(s < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s));
    case "soft-light": {
      if (s < 0.5) return denorm(b - (1 - 2 * s) * b * (1 - b));
      const d = b < 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return denorm(b + (2 * s - 1) * (d - b));
    }
    case "difference": return Math.abs(base - blend);
    case "exclusion": return denorm(b + s - 2 * b * s);
    case "add": return clampByte(base + blend);
    case "subtract": return clampByte(base + blend - 255);
    case "divide": return blend === 0 ? 255 : clampByte((base / blend) * 255);
    case "vivid-light":
      return s < 0.5
        ? blendChannel("color-burn", base, blend * 2)
        : blendChannel("color-dodge", base, (blend - 128) * 2);
    case "linear-light":
      return clampByte(base + 2 * (blend - 128));
    case "pin-light":
      if (s < 0.5) return Math.min(base, blend * 2);
      return Math.max(base, (blend - 128) * 2);
    case "hard-mix":
      return blendChannel("vivid-light", base, blend) < 128 ? 0 : 255;
    default:
      throw new RangeError(`unknown blend mode: ${mode}`);
  }
}

export function blendColors(baseColor, blendColor, mode = "normal", opacity = 1) {
  const base = normalizeColor(baseColor);
  const blend = normalizeColor(blendColor);
  const op = clamp(opacity, 0, 1) * (blend.a / 255);
  let result;
  if (mode === "hue" || mode === "saturation" || mode === "color" || mode === "luminosity") {
    const bh = rgbToHsl(base);
    const sh = rgbToHsl(blend);
    if (mode === "hue") result = hslToRgb(sh.h, bh.s, bh.l, 255);
    else if (mode === "saturation") result = hslToRgb(bh.h, sh.s, bh.l, 255);
    else if (mode === "color") result = hslToRgb(sh.h, sh.s, bh.l, 255);
    else result = hslToRgb(bh.h, bh.s, sh.l, 255);
  } else if (mode === "darker-color") {
    result = luminance(base) <= luminance(blend) ? { ...base } : { ...blend };
  } else if (mode === "lighter-color") {
    result = luminance(base) >= luminance(blend) ? { ...base } : { ...blend };
  } else {
    result = {
      r: blendChannel(mode, base.r, blend.r),
      g: blendChannel(mode, base.g, blend.g),
      b: blendChannel(mode, base.b, blend.b),
      a: 255,
    };
  }
  const baseA = base.a / 255;
  const outA = op + baseA * (1 - op);
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (res, bas) => (res * op + bas * baseA * (1 - op)) / outA;
  return {
    r: clampByte(mix(result.r, base.r)),
    g: clampByte(mix(result.g, base.g)),
    b: clampByte(mix(result.b, base.b)),
    a: clampByte(outA * 255),
  };
}

export function compositeOver(dst, src, dx = 0, dy = 0, opacity = 1, mode = "normal") {
  const out = dst.clone();
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      const ty = y + dy;
      if (!out.inBounds(tx, ty)) continue;
      out.setPixel(tx, ty, blendColors(out.getPixel(tx, ty), src.getPixel(x, y), mode, opacity));
    }
  }
  return out;
}

let layerSeq = 1;
export class Layer {
  constructor(image, options = {}) {
    if (!(image instanceof RGBAImage)) throw new TypeError("Layer requires RGBAImage");
    this.id = options.id ?? `layer-${layerSeq++}`;
    this.name = options.name ?? this.id;
    this.image = image;
    this.x = Math.floor(options.x ?? 0);
    this.y = Math.floor(options.y ?? 0);
    this.opacity = clamp(options.opacity ?? 1, 0, 1);
    this.blendMode = options.blendMode ?? "normal";
    if (!BLEND_MODES.includes(this.blendMode)) throw new RangeError(`bad blendMode ${this.blendMode}`);
    this.visible = options.visible ?? true;
    this.locked = options.locked ?? false;
    this.mask = options.mask ?? null;
  }
  get width() { return this.image.width; }
  get height() { return this.image.height; }
  clone() {
    return new Layer(this.image.clone(), {
      name: `${this.name} copy`,
      x: this.x,
      y: this.y,
      opacity: this.opacity,
      blendMode: this.blendMode,
      visible: this.visible,
      locked: this.locked,
      mask: this.mask ? this.mask.clone() : null,
    });
  }
  setOpacity(v) { this.opacity = clamp(v, 0, 1); return this; }
  setBlendMode(mode) {
    if (!BLEND_MODES.includes(mode)) throw new RangeError(`bad blendMode ${mode}`);
    this.blendMode = mode;
    return this;
  }
  moveTo(x, y) { this.x = Math.floor(x); this.y = Math.floor(y); return this; }
  moveBy(dx, dy) { this.x += Math.floor(dx); this.y += Math.floor(dy); return this; }
  bounds() {
    return { x: this.x, y: this.y, width: this.width, height: this.height,
      right: this.x + this.width, bottom: this.y + this.height };
  }
  containsPoint(x, y) {
    return x >= this.x && y >= this.y && x < this.x + this.width && y < this.y + this.height;
  }
  pixelAt(canvasX, canvasY) {
    if (!this.containsPoint(canvasX, canvasY)) return { r: 0, g: 0, b: 0, a: 0 };
    const p = this.image.getPixel(canvasX - this.x, canvasY - this.y);
    if (this.mask) {
      const m = this.mask.getPixel(canvasX - this.x, canvasY - this.y);
      p.a = Math.round(p.a * (m.r / 255));
    }
    return p;
  }
  applyMask() {
    if (!this.mask) return this;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const p = this.image.getPixel(x, y);
        const m = this.mask.getPixel(x, y);
        p.a = Math.round(p.a * (m.r / 255));
        this.image.setPixel(x, y, p);
      }
    }
    this.mask = null;
    return this;
  }
  createMask(fillValue = 255) {
    this.mask = new RGBAImage(this.width, this.height,
      { r: fillValue, g: fillValue, b: fillValue, a: 255 });
    return this.mask;
  }
}

export class LayerStack {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.layers = [];
    this.activeIndex = -1;
  }
  get length() { return this.layers.length; }
  addLayer(layer, index = null) {
    if (index === null || index >= this.layers.length) this.layers.push(layer);
    else this.layers.splice(Math.max(0, index), 0, layer);
    this.activeIndex = this.layers.indexOf(layer);
    return layer;
  }
  addImage(image, options = {}) {
    return this.addLayer(new Layer(image, options));
  }
  removeLayer(indexOrId) {
    const idx = typeof indexOrId === "number"
      ? indexOrId
      : this.layers.findIndex((l) => l.id === indexOrId);
    if (idx < 0 || idx >= this.layers.length) return null;
    const [removed] = this.layers.splice(idx, 1);
    if (this.activeIndex >= this.layers.length) this.activeIndex = this.layers.length - 1;
    return removed;
  }
  getLayer(indexOrId) {
    if (typeof indexOrId === "number") return this.layers[indexOrId] ?? null;
    return this.layers.find((l) => l.id === indexOrId || l.name === indexOrId) ?? null;
  }
  get activeLayer() {
    return this.layers[this.activeIndex] ?? null;
  }
  setActive(index) {
    if (index < 0 || index >= this.layers.length) throw new RangeError("active index out of range");
    this.activeIndex = index;
    return this.activeLayer;
  }
  moveLayer(from, to) {
    if (from < 0 || from >= this.layers.length) throw new RangeError("from out of range");
    const clampedTo = clamp(to, 0, this.layers.length - 1);
    const [layer] = this.layers.splice(from, 1);
    this.layers.splice(clampedTo, 0, layer);
    this.activeIndex = clampedTo;
    return layer;
  }
  raiseLayer(index) {
    if (index >= this.layers.length - 1) return false;
    this.moveLayer(index, index + 1);
    return true;
  }
  lowerLayer(index) {
    if (index <= 0) return false;
    this.moveLayer(index, index - 1);
    return true;
  }
  duplicateLayer(index) {
    const src = this.layers[index];
    if (!src) throw new RangeError("duplicate index out of range");
    const copy = src.clone();
    this.layers.splice(index + 1, 0, copy);
    this.activeIndex = index + 1;
    return copy;
  }
  mergeDown(index) {
    if (index <= 0 || index >= this.layers.length) throw new RangeError("cannot merge down");
    const top = this.layers[index];
    const bottom = this.layers[index - 1];
    const merged = new RGBAImage(this.width, this.height);
    const base = compositeOver(merged, bottom.image, bottom.x, bottom.y, bottom.opacity, "normal");
    const result = compositeOver(base, top.image, top.x, top.y, top.opacity, top.blendMode);
    const layer = new Layer(result, { name: `${bottom.name} + ${top.name}` });
    this.layers.splice(index - 1, 2, layer);
    this.activeIndex = index - 1;
    return layer;
  }
  flatten(background = null) {
    let canvas = background
      ? new RGBAImage(this.width, this.height, background)
      : new RGBAImage(this.width, this.height);
    for (const layer of this.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      if (layer.mask) {
        const masked = layer.clone();
        masked.applyMask();
        canvas = compositeOver(canvas, masked.image, layer.x, layer.y, layer.opacity, layer.blendMode);
      } else {
        canvas = compositeOver(canvas, layer.image, layer.x, layer.y, layer.opacity, layer.blendMode);
      }
    }
    return canvas;
  }
  flattenVisible() { return this.flatten(); }
  visibleLayers() { return this.layers.filter((l) => l.visible); }
  hideAllExcept(index) {
    this.layers.forEach((l, i) => { l.visible = i === index; });
    return this;
  }
  showAll() {
    this.layers.forEach((l) => { l.visible = true; });
    return this;
  }
  layerAtPoint(x, y, opaqueOnly = true) {
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const layer = this.layers[i];
      if (!layer.visible || !layer.containsPoint(x, y)) continue;
      if (opaqueOnly && layer.pixelAt(x, y).a === 0) continue;
      return { layer, index: i };
    }
    return null;
  }
  resizeCanvas(width, height) {
    this.width = width;
    this.height = height;
    return this;
  }
  clone() {
    const stack = new LayerStack(this.width, this.height);
    stack.layers = this.layers.map((l) => l.clone());
    stack.activeIndex = this.activeIndex;
    return stack;
  }
  toJSON() {
    return {
      width: this.width,
      height: this.height,
      activeIndex: this.activeIndex,
      layers: this.layers.map((l) => ({
        id: l.id, name: l.name, x: l.x, y: l.y, opacity: l.opacity,
        blendMode: l.blendMode, visible: l.visible, image: l.image.toJSON(),
      })),
    };
  }
  static fromJSON(json) {
    const stack = new LayerStack(json.width, json.height);
    for (const lj of json.layers) {
      stack.addLayer(new Layer(RGBAImage.fromJSON(lj.image), lj));
    }
    stack.activeIndex = json.activeIndex ?? stack.layers.length - 1;
    return stack;
  }
}
