import { checkColorIndex } from "./framebuffer.mjs";
export const SPRITE_MAGIC = "PAWSPR01";
export const DEFAULT_CHAR_MAP = Object.freeze({
  ".": 0, " ": 0, "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7,
  "8": 8, "9": 9, a: 10, b: 11, c: 12, d: 13, e: 14, f: 15,
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, "#": 15, "*": 14, "+": 12, "-": 8,
});
export class Sprite {
  constructor(width, height, pixels = null, transparent = 0, name = "") {
    if (!Number.isInteger(width) || width <= 0) throw new RangeError("sprite width must be positive");
    if (!Number.isInteger(height) || height <= 0) throw new RangeError("sprite height must be positive");
    this.width = width;
    this.height = height;
    this.transparent = transparent;
    this.name = name;
    this.pixels = new Uint8Array(width * height);
    if (pixels) {
      if (pixels.length !== width * height) throw new RangeError("sprite pixel count does not match dimensions");
      for (let i = 0; i < pixels.length; i++) this.pixels[i] = checkColorIndex(pixels[i]);
    }
    this.anchorX = Math.floor(width / 2);
    this.anchorY = Math.floor(height / 2);
  }
  static fromRows(rows, charMap = DEFAULT_CHAR_MAP, transparent = 0, name = "") {
    if (!rows || rows.length === 0) throw new RangeError("sprite rows must not be empty");
    const width = Math.max(...rows.map((row) => row.length));
    const sprite = new Sprite(width, rows.length, null, transparent, name);
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (!(ch in charMap)) throw new RangeError(`unknown sprite character: ${ch}`);
        sprite.pixels[y * width + x] = checkColorIndex(charMap[ch]);
      });
      for (let x = row.length; x < width; x++) sprite.pixels[y * width + x] = transparent;
    });
    return sprite;
  }
  static filled(width, height, color, transparent = 0) {
    const sprite = new Sprite(width, height, null, transparent);
    sprite.pixels.fill(checkColorIndex(color));
    return sprite;
  }
  static fromFramebuffer(fb, x, y, width, height, transparent = 0) {
    const sprite = new Sprite(width, height, null, transparent);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        sprite.pixels[row * width + col] = fb.getPixel(x + col, y + row, transparent);
      }
    }
    return sprite;
  }
  index(x, y) {
    return y * this.width + x;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  getPixel(x, y) {
    if (!this.inBounds(x, y)) return this.transparent;
    return this.pixels[this.index(x, y)];
  }
  setPixel(x, y, color) {
    if (!this.inBounds(x, y)) return false;
    this.pixels[this.index(x, y)] = checkColorIndex(color);
    return true;
  }
  clone(name = this.name) {
    const copy = new Sprite(this.width, this.height, this.pixels, this.transparent, name);
    copy.anchorX = this.anchorX;
    copy.anchorY = this.anchorY;
    return copy;
  }
  setAnchor(x, y) {
    this.anchorX = x;
    this.anchorY = y;
    return this;
  }
  crop(x, y, width, height) {
    const result = new Sprite(width, height, null, this.transparent, this.name);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        result.pixels[row * width + col] = this.getPixel(x + col, y + row);
      }
    }
    return result;
  }
  flipped(horizontal = true, vertical = false) {
    const result = new Sprite(this.width, this.height, null, this.transparent, this.name);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const sx = horizontal ? this.width - 1 - x : x;
        const sy = vertical ? this.height - 1 - y : y;
        result.pixels[result.index(x, y)] = this.pixels[this.index(sx, sy)];
      }
    }
    return result;
  }
  rotated90(clockwise = true) {
    const result = new Sprite(this.height, this.width, null, this.transparent, this.name);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const dx = clockwise ? this.height - 1 - y : y;
        const dy = clockwise ? x : this.width - 1 - x;
        result.pixels[result.index(dx, dy)] = this.pixels[this.index(x, y)];
      }
    }
    return result;
  }
  rotated180() {
    return this.flipped(true, true);
  }
  scaled(scaleX, scaleY = scaleX) {
    if (!(scaleX > 0) || !(scaleY > 0)) throw new RangeError("sprite scale must be positive");
    const width = Math.max(1, Math.round(this.width * scaleX));
    const height = Math.max(1, Math.round(this.height * scaleY));
    const result = new Sprite(width, height, null, this.transparent, this.name);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(this.height - 1, Math.floor(y / scaleY));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(this.width - 1, Math.floor(x / scaleX));
        result.pixels[result.index(x, y)] = this.pixels[this.index(sx, sy)];
      }
    }
    return result;
  }
  remapped(table) {
    if (!table || table.length !== 16) throw new RangeError("remap table must have 16 entries");
    const result = this.clone();
    for (let i = 0; i < result.pixels.length; i++) {
      if (result.pixels[i] !== this.transparent) result.pixels[i] = checkColorIndex(table[result.pixels[i]]);
    }
    return result;
  }
  tinted(color) {
    checkColorIndex(color);
    const result = this.clone();
    for (let i = 0; i < result.pixels.length; i++) {
      if (result.pixels[i] !== this.transparent) result.pixels[i] = color;
    }
    return result;
  }
  silhouette(color = 15) {
    return this.tinted(color);
  }
  outlined(color = 15, diagonal = false) {
    const result = this.clone();
    const offsets = diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.getPixel(x, y) !== this.transparent) continue;
        const nearSolid = offsets.some(([ox, oy]) => {
          const nx = x + ox;
          const ny = y + oy;
          return this.inBounds(nx, ny) && this.getPixel(nx, ny) !== this.transparent;
        });
        if (nearSolid) result.pixels[result.index(x, y)] = checkColorIndex(color);
      }
    }
    return result;
  }
  opaqueBounds() {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.pixels[this.index(x, y)] === this.transparent) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  trimmed() {
    const bounds = this.opaqueBounds();
    if (!bounds) return new Sprite(1, 1, [this.transparent], this.transparent, this.name);
    return this.crop(bounds.x, bounds.y, bounds.width, bounds.height);
  }
  opaqueCount() {
    let count = 0;
    for (const pixel of this.pixels) if (pixel !== this.transparent) count++;
    return count;
  }
  histogram() {
    const counts = new Array(16).fill(0);
    for (const pixel of this.pixels) counts[pixel]++;
    return counts;
  }
  toRows(charMap = null) {
    const inverse = {};
    const source = charMap || DEFAULT_CHAR_MAP;
    for (const [ch, value] of Object.entries(source)) {
      if (!(value in inverse) || ch === ".") inverse[value] = ch;
    }
    inverse[this.transparent] = ".";
    const rows = [];
    for (let y = 0; y < this.height; y++) {
      let row = "";
      for (let x = 0; x < this.width; x++) row += inverse[this.pixels[this.index(x, y)]] ?? "?";
      rows.push(row);
    }
    return rows;
  }
  encode() {
    const runs = [];
    let i = 0;
    while (i < this.pixels.length) {
      const color = this.pixels[i];
      let count = 1;
      while (i + count < this.pixels.length && this.pixels[i + count] === color && count < 255) count++;
      runs.push(count, color);
      i += count;
    }
    const nameBytes = new TextEncoder().encode(this.name.slice(0, 255));
    const headerSize = 8 + 2 + 2 + 1 + 1 + 1;
    const out = new Uint8Array(headerSize + nameBytes.length + runs.length);
    out.set(new TextEncoder().encode(SPRITE_MAGIC), 0);
    const view = new DataView(out.buffer);
    view.setUint16(8, this.width, true);
    view.setUint16(10, this.height, true);
    out[12] = this.transparent & 15;
    out[13] = nameBytes.length;
    out[14] = 1;
    out.set(nameBytes, headerSize);
    out.set(runs, headerSize + nameBytes.length);
    return out;
  }
  static decode(bytes) {
    if (!bytes || bytes.length < 15) throw new RangeError("sprite data too short");
    const magic = new TextDecoder().decode(bytes.subarray(0, 8));
    if (magic !== SPRITE_MAGIC) throw new RangeError("invalid sprite magic");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(8, true);
    const height = view.getUint16(10, true);
    const transparent = bytes[12] & 15;
    const nameLength = bytes[13];
    const encoding = bytes[14];
    if (encoding !== 1) throw new RangeError(`unsupported sprite encoding: ${encoding}`);
    const headerSize = 15;
    if (bytes.length < headerSize + nameLength) throw new RangeError("sprite name truncated");
    const name = new TextDecoder().decode(bytes.subarray(headerSize, headerSize + nameLength));
    const pixels = new Uint8Array(width * height);
    let offset = headerSize + nameLength;
    let written = 0;
    while (written < pixels.length) {
      if (offset + 1 >= bytes.length + 1 || offset + 2 > bytes.length) throw new RangeError("sprite RLE data truncated");
      const count = bytes[offset];
      const color = bytes[offset + 1] & 15;
      offset += 2;
      if (count === 0) throw new RangeError("sprite RLE run length must not be zero");
      if (written + count > pixels.length) throw new RangeError("sprite RLE data overflows dimensions");
      pixels.fill(color, written, written + count);
      written += count;
    }
    return new Sprite(width, height, pixels, transparent, name);
  }
  blit(fb, dx, dy, options = {}) {
    const flipX = options.flipX ?? false;
    const flipY = options.flipY ?? false;
    const scaleX = options.scaleX ?? options.scale ?? 1;
    const scaleY = options.scaleY ?? options.scale ?? 1;
    const rotation = options.rotation ?? 0;
    const transparent = options.transparent ?? this.transparent;
    const remap = options.remap ?? null;
    const tint = options.tint ?? null;
    const useAnchor = options.anchor ?? false;
    if (!(scaleX > 0) || !(scaleY > 0)) throw new RangeError("blit scale must be positive");
    const originX = dx - (useAnchor ? this.anchorX * scaleX : 0);
    const originY = dy - (useAnchor ? this.anchorY * scaleY : 0);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const corners = [[0, 0], [this.width, 0], [0, this.height], [this.width, this.height]].map(([x, y]) => {
      const sx = (flipX ? this.width - x : x) * scaleX;
      const sy = (flipY ? this.height - y : y) * scaleY;
      const cx = (this.width * scaleX) / 2;
      const cy = (this.height * scaleY) / 2;
      const rx = cx + (sx - cx) * cos - (sy - cy) * sin;
      const ry = cy + (sx - cx) * sin + (sy - cy) * cos;
      return [originX + rx, originY + ry];
    });
    const minX = Math.floor(Math.min(...corners.map((c) => c[0])));
    const maxX = Math.ceil(Math.max(...corners.map((c) => c[0])));
    const minY = Math.floor(Math.min(...corners.map((c) => c[1])));
    const maxY = Math.ceil(Math.max(...corners.map((c) => c[1])));
    const centerX = originX + (this.width * scaleX) / 2;
    const centerY = originY + (this.height * scaleY) / 2;
    let drawn = 0;
    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const relX = x + 0.5 - centerX;
        const relY = y + 0.5 - centerY;
        const unrotX = relX * cos + relY * sin + (this.width * scaleX) / 2;
        const unrotY = -relX * sin + relY * cos + (this.height * scaleY) / 2;
        let sourceX = Math.floor(unrotX / scaleX);
        let sourceY = Math.floor(unrotY / scaleY);
        if (flipX) sourceX = this.width - 1 - sourceX;
        if (flipY) sourceY = this.height - 1 - sourceY;
        if (!this.inBounds(sourceX, sourceY)) continue;
        let color = this.pixels[this.index(sourceX, sourceY)];
        if (color === transparent) continue;
        if (remap) color = remap[color];
        if (tint !== null) color = tint;
        if (fb.setPixel(x, y, color)) drawn++;
      }
    }
    return drawn;
  }
  blitRegion(fb, sx, sy, width, height, dx, dy, options = {}) {
    return this.crop(sx, sy, width, height).blit(fb, dx, dy, options);
  }
  drawCentered(fb, cx, cy, options = {}) {
    const scaleX = options.scaleX ?? options.scale ?? 1;
    const scaleY = options.scaleY ?? options.scale ?? 1;
    return this.blit(fb, cx - (this.width * scaleX) / 2, cy - (this.height * scaleY) / 2, options);
  }
  collidesWith(other, thisX, thisY, otherX, otherY) {
    const left = Math.max(thisX, otherX);
    const top = Math.max(thisY, otherY);
    const right = Math.min(thisX + this.width, otherX + other.width);
    const bottom = Math.min(thisY + this.height, otherY + other.height);
    if (right <= left || bottom <= top) return false;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const a = this.getPixel(x - thisX, y - thisY);
        const b = other.getPixel(x - otherX, y - otherY);
        if (a !== this.transparent && b !== other.transparent) return true;
      }
    }
    return false;
  }
  collidesRect(x, y, rect) {
    const bounds = this.opaqueBounds();
    if (!bounds) return false;
    const left = x + bounds.x;
    const top = y + bounds.y;
    return left < rect.x + rect.width && left + bounds.width > rect.x
      && top < rect.y + rect.height && top + bounds.height > rect.y;
  }
}
export class SpriteSheet {
  constructor(sprite, frameWidth, frameHeight) {
    this.sprite = sprite;
    this.frameWidth = frameWidth;
    this.frameHeight = frameHeight;
    this.columns = Math.floor(sprite.width / frameWidth);
    this.rows = Math.floor(sprite.height / frameHeight);
    if (this.columns <= 0 || this.rows <= 0) throw new RangeError("frame size exceeds sprite sheet");
    this.cache = new Map();
  }
  get frameCount() {
    return this.columns * this.rows;
  }
  frame(index) {
    const normalized = ((index % this.frameCount) + this.frameCount) % this.frameCount;
    if (this.cache.has(normalized)) return this.cache.get(normalized);
    const col = normalized % this.columns;
    const row = Math.floor(normalized / this.columns);
    const frame = this.sprite.crop(col * this.frameWidth, row * this.frameHeight, this.frameWidth, this.frameHeight);
    this.cache.set(normalized, frame);
    return frame;
  }
  frameAt(col, row) {
    return this.frame(row * this.columns + col);
  }
  blitFrame(fb, index, dx, dy, options = {}) {
    return this.frame(index).blit(fb, dx, dy, options);
  }
  allFrames() {
    const frames = [];
    for (let i = 0; i < this.frameCount; i++) frames.push(this.frame(i));
    return frames;
  }
}
export class SpriteAnimation {
  constructor(frames, frameDuration = 0.12, mode = "loop") {
    if (!frames || frames.length === 0) throw new RangeError("animation needs at least one frame");
    if (!(frameDuration > 0)) throw new RangeError("frame duration must be positive");
    this.frames = frames;
    this.frameDuration = frameDuration;
    this.mode = mode;
    this.time = 0;
    this.playing = true;
    this.finished = false;
  }
  get duration() {
    return this.frames.length * this.frameDuration;
  }
  get frameIndex() {
    const raw = Math.floor(this.time / this.frameDuration);
    if (this.mode === "once") return Math.min(this.frames.length - 1, raw);
    if (this.mode === "pingpong") {
      if (this.frames.length === 1) return 0;
      const cycle = (this.frames.length - 1) * 2;
      const pos = ((raw % cycle) + cycle) % cycle;
      return pos < this.frames.length ? pos : cycle - pos;
    }
    return ((raw % this.frames.length) + this.frames.length) % this.frames.length;
  }
  get currentFrame() {
    return this.frames[this.frameIndex];
  }
  update(dt) {
    if (!this.playing) return this.currentFrame;
    this.time += Math.max(0, dt);
    if (this.mode === "once" && this.time >= this.duration) {
      this.time = this.duration;
      this.finished = true;
      this.playing = false;
    }
    return this.currentFrame;
  }
  reset() {
    this.time = 0;
    this.finished = false;
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  resume() {
    if (!this.finished) this.playing = true;
  }
  seek(time) {
    this.time = Math.max(0, time);
    this.finished = this.mode === "once" && this.time >= this.duration;
    return this.currentFrame;
  }
  draw(fb, x, y, options = {}) {
    return this.currentFrame.blit(fb, x, y, options);
  }
}
export function makePawSprite(color = 13, padColor = 12) {
  const rows = [
    "..cc....cc..",
    ".cccc..cccc.",
    ".cccc..cccc.",
    "..cc....cc..",
    "....pppp....",
    "..pppppppp..",
    ".pppppppppp.",
    ".pppppppppp.",
    "..pppppppp..",
    "...pppppp...",
  ];
  return Sprite.fromRows(rows, { ".": 0, c: color, p: padColor }, 0, "paw");
}
export function makeHeartSprite(color = 12) {
  const rows = [
    ".cc...cc.",
    "cccc.cccc",
    "ccccccccc",
    "ccccccccc",
    ".ccccccc.",
    "..ccccc..",
    "...ccc...",
    "....c....",
  ];
  return Sprite.fromRows(rows, { ".": 0, c: color }, 0, "heart");
}
export function makeStarSprite(color = 14) {
  const rows = [
    "....c....",
    "....c....",
    "...ccc...",
    "ccccccccc",
    ".ccccccc.",
    "..ccccc..",
    ".ccc.ccc.",
    "cc.....cc",
  ];
  return Sprite.fromRows(rows, { ".": 0, c: color }, 0, "star");
}
