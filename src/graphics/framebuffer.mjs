import { Palette, PALETTE_SIZE } from "./palette.mjs";
export const SCREEN_WIDTH = 640;
export const SCREEN_HEIGHT = 480;
export function checkColorIndex(color) {
  if (!Number.isInteger(color) || color < 0 || color >= PALETTE_SIZE) {
    throw new RangeError(`color index out of range: ${color}`);
  }
  return color;
}
export function makeRect(x, y, width, height) {
  return { x: Math.floor(x), y: Math.floor(y), width: Math.floor(width), height: Math.floor(height) };
}
export function rectRight(rect) {
  return rect.x + rect.width;
}
export function rectBottom(rect) {
  return rect.y + rect.height;
}
export function rectArea(rect) {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}
export function rectContains(rect, x, y) {
  return x >= rect.x && y >= rect.y && x < rectRight(rect) && y < rectBottom(rect);
}
export function rectsOverlap(a, b) {
  return a.x < rectRight(b) && rectRight(a) > b.x && a.y < rectBottom(b) && rectBottom(a) > b.y;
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
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(rectRight(a), rectRight(b));
  const bottom = Math.max(rectBottom(a), rectBottom(b));
  return { x, y, width: right - x, height: bottom - y };
}
export function expandRect(rect, amount) {
  return {
    x: rect.x - amount,
    y: rect.y - amount,
    width: rect.width + amount * 2,
    height: rect.height + amount * 2,
  };
}
export class Framebuffer {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT, fill = 0) {
    if (!Number.isInteger(width) || width <= 0) throw new RangeError("width must be a positive integer");
    if (!Number.isInteger(height) || height <= 0) throw new RangeError("height must be a positive integer");
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height);
    this.clip = { x: 0, y: 0, width, height };
    this.clipStack = [];
    this.dirty = null;
    this.palette = new Palette();
    this.clear(fill);
  }
  get size() {
    return this.width * this.height;
  }
  index(x, y) {
    return y * this.width + x;
  }
  inBounds(x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  inClip(x, y) {
    return rectContains(this.clip, x, y);
  }
  markDirty(x, y, width = 1, height = 1) {
    const rect = intersectRects({ x, y, width, height }, { x: 0, y: 0, width: this.width, height: this.height });
    if (rect) this.dirty = unionRects(this.dirty, rect);
  }
  takeDirty() {
    const dirty = this.dirty;
    this.dirty = null;
    return dirty;
  }
  peekDirty() {
    return this.dirty ? { ...this.dirty } : null;
  }
  clear(color = 0) {
    checkColorIndex(color);
    this.pixels.fill(color);
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  setPixel(x, y, color) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (!this.inBounds(px, py) || !this.inClip(px, py)) return false;
    checkColorIndex(color);
    this.pixels[this.index(px, py)] = color;
    this.markDirty(px, py);
    return true;
  }
  setPixelUnchecked(x, y, color) {
    this.pixels[y * this.width + x] = color & 15;
  }
  getPixel(x, y, fallback = 0) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (!this.inBounds(px, py)) return fallback;
    return this.pixels[this.index(px, py)];
  }
  getPixelWrapped(x, y) {
    const px = ((Math.floor(x) % this.width) + this.width) % this.width;
    const py = ((Math.floor(y) % this.height) + this.height) % this.height;
    return this.pixels[this.index(px, py)];
  }
  setPixelWrapped(x, y, color) {
    checkColorIndex(color);
    const px = ((Math.floor(x) % this.width) + this.width) % this.width;
    const py = ((Math.floor(y) % this.height) + this.height) % this.height;
    this.pixels[this.index(px, py)] = color;
    this.markDirty(px, py);
    return true;
  }
  setClip(x, y, width, height) {
    const rect = intersectRects(
      { x: Math.floor(x), y: Math.floor(y), width: Math.floor(width), height: Math.floor(height) },
      { x: 0, y: 0, width: this.width, height: this.height },
    );
    this.clip = rect || { x: 0, y: 0, width: 0, height: 0 };
    return { ...this.clip };
  }
  resetClip() {
    this.clip = { x: 0, y: 0, width: this.width, height: this.height };
    return { ...this.clip };
  }
  pushClip(x, y, width, height) {
    this.clipStack.push({ ...this.clip });
    if (x !== undefined) {
      const wanted = { x: Math.floor(x), y: Math.floor(y), width: Math.floor(width), height: Math.floor(height) };
      this.clip = intersectRects(this.clip, wanted) || { x: 0, y: 0, width: 0, height: 0 };
    }
    return { ...this.clip };
  }
  popClip() {
    const previous = this.clipStack.pop();
    if (previous) this.clip = previous;
    return { ...this.clip };
  }
  withClip(x, y, width, height, fn) {
    this.pushClip(x, y, width, height);
    try {
      return fn(this);
    } finally {
      this.popClip();
    }
  }
  fillRect(x, y, width, height, color) {
    checkColorIndex(color);
    const rect = intersectRects(
      { x: Math.floor(x), y: Math.floor(y), width: Math.floor(width), height: Math.floor(height) },
      this.clip,
    );
    if (!rect) return 0;
    for (let row = rect.y; row < rect.y + rect.height; row++) {
      const start = row * this.width + rect.x;
      this.pixels.fill(color, start, start + rect.width);
    }
    this.markDirty(rect.x, rect.y, rect.width, rect.height);
    return rect.width * rect.height;
  }
  hLine(x, y, length, color) {
    if (length < 0) return this.hLine(x + length + 1, y, -length, color);
    return this.fillRect(x, y, length, 1, color);
  }
  vLine(x, y, length, color) {
    if (length < 0) return this.vLine(x, y + length + 1, -length, color);
    return this.fillRect(x, y, 1, length, color);
  }
  copy() {
    const result = new Framebuffer(this.width, this.height);
    result.pixels.set(this.pixels);
    result.palette = this.palette.clone();
    result.clip = { ...this.clip };
    return result;
  }
  copyFrom(other) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new RangeError("framebuffer sizes must match for copyFrom");
    }
    this.pixels.set(other.pixels);
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  blitFrom(source, sx, sy, width, height, dx, dy, transparent = -1) {
    let written = 0;
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const sourceX = sx + col;
        const sourceY = sy + row;
        if (!source.inBounds(sourceX, sourceY)) continue;
        const color = source.pixels[source.index(sourceX, sourceY)];
        if (color === transparent) continue;
        if (this.setPixel(dx + col, dy + row, color)) written++;
      }
    }
    return written;
  }
  scroll(dx, dy, fill = 0) {
    checkColorIndex(fill);
    const source = new Uint8Array(this.pixels);
    this.pixels.fill(fill);
    for (let y = 0; y < this.height; y++) {
      const sourceY = y - dy;
      if (sourceY < 0 || sourceY >= this.height) continue;
      for (let x = 0; x < this.width; x++) {
        const sourceX = x - dx;
        if (sourceX < 0 || sourceX >= this.width) continue;
        this.pixels[this.index(x, y)] = source[sourceY * this.width + sourceX];
      }
    }
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  scrollWrapped(dx, dy) {
    const source = new Uint8Array(this.pixels);
    const shiftX = ((dx % this.width) + this.width) % this.width;
    const shiftY = ((dy % this.height) + this.height) % this.height;
    for (let y = 0; y < this.height; y++) {
      const sourceY = (y - shiftY + this.height) % this.height;
      for (let x = 0; x < this.width; x++) {
        const sourceX = (x - shiftX + this.width) % this.width;
        this.pixels[this.index(x, y)] = source[sourceY * this.width + sourceX];
      }
    }
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  flipHorizontal() {
    for (let y = 0; y < this.height; y++) {
      const rowStart = y * this.width;
      for (let x = 0; x < Math.floor(this.width / 2); x++) {
        const a = rowStart + x;
        const b = rowStart + this.width - 1 - x;
        [this.pixels[a], this.pixels[b]] = [this.pixels[b], this.pixels[a]];
      }
    }
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  flipVertical() {
    const row = new Uint8Array(this.width);
    for (let y = 0; y < Math.floor(this.height / 2); y++) {
      const top = y * this.width;
      const bottom = (this.height - 1 - y) * this.width;
      row.set(this.pixels.subarray(top, top + this.width));
      this.pixels.copyWithin(top, bottom, bottom + this.width);
      this.pixels.set(row, bottom);
    }
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  crop(x, y, width, height, fill = 0) {
    const result = new Framebuffer(width, height, fill);
    result.blitFrom(this, x, y, width, height, 0, 0);
    result.palette = this.palette.clone();
    return result;
  }
  resized(width, height, fill = 0) {
    const result = new Framebuffer(width, height, fill);
    for (let y = 0; y < height; y++) {
      const sourceY = Math.floor((y / height) * this.height);
      for (let x = 0; x < width; x++) {
        const sourceX = Math.floor((x / width) * this.width);
        result.pixels[result.index(x, y)] = this.pixels[this.index(sourceX, sourceY)];
      }
    }
    result.palette = this.palette.clone();
    return result;
  }
  replaceColor(from, to) {
    checkColorIndex(from);
    checkColorIndex(to);
    let count = 0;
    for (let i = 0; i < this.pixels.length; i++) {
      if (this.pixels[i] === from) {
        this.pixels[i] = to;
        count++;
      }
    }
    if (count > 0) this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return count;
  }
  mapColors(table) {
    if (!table || table.length !== PALETTE_SIZE) throw new RangeError("color map must have 16 entries");
    const checked = table.map((c) => checkColorIndex(c));
    for (let i = 0; i < this.pixels.length; i++) this.pixels[i] = checked[this.pixels[i]];
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  xorColor(color) {
    checkColorIndex(color);
    for (let i = 0; i < this.pixels.length; i++) this.pixels[i] ^= color;
    this.dirty = { x: 0, y: 0, width: this.width, height: this.height };
    return this;
  }
  histogram() {
    const counts = new Array(PALETTE_SIZE).fill(0);
    for (const pixel of this.pixels) counts[pixel]++;
    return counts;
  }
  countColor(color) {
    checkColorIndex(color);
    let count = 0;
    for (const pixel of this.pixels) if (pixel === color) count++;
    return count;
  }
  dominantColor(exclude = []) {
    const counts = this.histogram();
    let best = -1;
    let bestCount = -1;
    for (let i = 0; i < PALETTE_SIZE; i++) {
      if (exclude.includes(i)) continue;
      if (counts[i] > bestCount) {
        bestCount = counts[i];
        best = i;
      }
    }
    return best;
  }
  boundingBox(color = null) {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const pixel = this.pixels[this.index(x, y)];
        const match = color === null ? pixel !== 0 : pixel === color;
        if (!match) continue;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  checksum() {
    let hash = 0x811c9dc5;
    for (const pixel of this.pixels) {
      hash ^= pixel;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= this.width;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= this.height;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    return hash >>> 0;
  }
  equals(other) {
    if (!other || other.width !== this.width || other.height !== this.height) return false;
    for (let i = 0; i < this.pixels.length; i++) {
      if (this.pixels[i] !== other.pixels[i]) return false;
    }
    return true;
  }
  differenceCount(other) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new RangeError("framebuffer sizes must match for differenceCount");
    }
    let count = 0;
    for (let i = 0; i < this.pixels.length; i++) if (this.pixels[i] !== other.pixels[i]) count++;
    return count;
  }
  toRGBA(palette = this.palette) {
    const data = new Uint8ClampedArray(this.width * this.height * 4);
    for (let i = 0; i < this.pixels.length; i++) {
      const [r, g, b] = palette.colors[this.pixels[i]];
      const offset = i * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
    return data;
  }
  static fromRGBA(data, width, height, palette = new Palette()) {
    if (data.length !== width * height * 4) throw new RangeError("RGBA data length does not match dimensions");
    const result = new Framebuffer(width, height);
    result.palette = palette.clone();
    for (let i = 0; i < width * height; i++) {
      const offset = i * 4;
      result.pixels[i] = palette.nearest([data[offset], data[offset + 1], data[offset + 2]]);
    }
    return result;
  }
  toPPM(palette = this.palette) {
    const header = new TextEncoder().encode(`P6\n${this.width} ${this.height}\n255\n`);
    const body = new Uint8Array(this.width * this.height * 3);
    for (let i = 0; i < this.pixels.length; i++) {
      const [r, g, b] = palette.colors[this.pixels[i]];
      body[i * 3] = r;
      body[i * 3 + 1] = g;
      body[i * 3 + 2] = b;
    }
    const out = new Uint8Array(header.length + body.length);
    out.set(header, 0);
    out.set(body, header.length);
    return out;
  }
  pack4Bit() {
    const out = new Uint8Array(Math.ceil(this.pixels.length / 2));
    for (let i = 0; i < this.pixels.length; i += 2) {
      const hi = this.pixels[i] & 15;
      const lo = i + 1 < this.pixels.length ? this.pixels[i + 1] & 15 : 0;
      out[i / 2] = (hi << 4) | lo;
    }
    return out;
  }
  static unpack4Bit(bytes, width, height) {
    const result = new Framebuffer(width, height);
    if (bytes.length < Math.ceil((width * height) / 2)) throw new RangeError("packed data too short");
    for (let i = 0; i < width * height; i++) {
      const byte = bytes[Math.floor(i / 2)];
      result.pixels[i] = i % 2 === 0 ? byte >> 4 : byte & 15;
    }
    return result;
  }
  forEachPixel(fn) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        fn(x, y, this.pixels[this.index(x, y)]);
      }
    }
  }
}
export class DoubleBuffer {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
    this.front = new Framebuffer(width, height);
    this.back = new Framebuffer(width, height);
    this.frameCount = 0;
  }
  get width() {
    return this.back.width;
  }
  get height() {
    return this.back.height;
  }
  get palette() {
    return this.back.palette;
  }
  set palette(value) {
    this.back.palette = value;
    this.front.palette = value;
  }
  clear(color = 0) {
    this.back.clear(color);
    return this.back;
  }
  swap() {
    [this.front, this.back] = [this.back, this.front];
    this.frameCount++;
    return this.front;
  }
  presentTo(target) {
    target.copyFrom(this.front);
    return target;
  }
  renderFrame(drawFn) {
    drawFn(this.back, this.frameCount);
    return this.swap();
  }
}
export function createScreen(fill = 0) {
  return new Framebuffer(SCREEN_WIDTH, SCREEN_HEIGHT, fill);
}
