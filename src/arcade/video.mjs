export const SCREEN_WIDTH = 256;
export const SCREEN_HEIGHT = 240;
export const TILE_SIZE = 8;
export const TILES_X = 32;
export const TILES_Y = 30;
export const MAX_SPRITES = 64;
export const MASTER_PALETTE = Object.freeze([
  [84, 84, 84], [0, 30, 116], [8, 16, 144], [48, 0, 136],
  [68, 0, 100], [92, 0, 48], [84, 4, 0], [60, 24, 0],
  [32, 42, 0], [8, 58, 0], [0, 64, 0], [0, 60, 0],
  [0, 50, 60], [0, 0, 0], [0, 0, 0], [0, 0, 0],
  [152, 150, 152], [8, 76, 196], [48, 50, 236], [92, 30, 228],
  [136, 20, 176], [160, 20, 100], [152, 34, 32], [120, 60, 0],
  [84, 90, 0], [40, 114, 0], [8, 124, 0], [0, 118, 40],
  [0, 102, 120], [0, 0, 0], [0, 0, 0], [0, 0, 0],
  [236, 238, 236], [76, 154, 236], [120, 124, 236], [176, 98, 236],
  [228, 84, 236], [236, 88, 180], [236, 106, 100], [212, 136, 32],
  [160, 170, 0], [116, 196, 0], [76, 208, 32], [56, 204, 108],
  [56, 180, 204], [60, 60, 60], [0, 0, 0], [0, 0, 0],
  [236, 238, 236], [168, 204, 236], [188, 188, 236], [212, 178, 236],
  [236, 174, 236], [236, 174, 212], [236, 180, 176], [228, 196, 144],
  [204, 210, 120], [180, 222, 120], [168, 226, 144], [152, 226, 180],
  [160, 214, 228], [160, 162, 160], [0, 0, 0], [0, 0, 0],
]);
export const CTRL_NMI_ENABLE = 0x80;
export const CTRL_SPRITE_8X16 = 0x20;
export const CTRL_BG_PATTERN = 0x10;
export const CTRL_SPR_PATTERN = 0x08;
export const CTRL_VRAM_INC32 = 0x04;
export const MASK_GREYSCALE = 0x01;
export const MASK_SHOW_BG_LEFT = 0x02;
export const MASK_SHOW_SPR_LEFT = 0x04;
export const MASK_SHOW_BG = 0x08;
export const MASK_SHOW_SPR = 0x10;
export const MASK_EMPH_RED = 0x20;
export const MASK_EMPH_GREEN = 0x40;
export const MASK_EMPH_BLUE = 0x80;
export const STATUS_VBLANK = 0x80;
export const STATUS_SPR0_HIT = 0x40;
export const STATUS_OVERFLOW = 0x20;
export function paletteColor(index) {
  const entry = MASTER_PALETTE[index & 0x3f];
  return [entry[0], entry[1], entry[2]];
}
export function rgbToHex(r, g, b) {
  const part = (v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}
export function makeTile(rows) {
  if (!Array.isArray(rows) || rows.length !== 8) {
    throw new RangeError("makeTile expects exactly 8 rows");
  }
  const lo = new Uint8Array(8);
  const hi = new Uint8Array(8);
  for (let y = 0; y < 8; y += 1) {
    const row = String(rows[y]);
    if (row.length !== 8) throw new RangeError(`tile row ${y} must have 8 pixels`);
    for (let x = 0; x < 8; x += 1) {
      const ch = row[x];
      let value = 0;
      if (ch === "." || ch === "0" || ch === " ") value = 0;
      else if (ch === "1" || ch === ":") value = 1;
      else if (ch === "2" || ch === "o") value = 2;
      else if (ch === "3" || ch === "#") value = 3;
      else throw new RangeError(`bad tile pixel '${ch}' at ${x},${y}`);
      const bit = 7 - x;
      if (value & 1) lo[y] |= 1 << bit;
      if (value & 2) hi[y] |= 1 << bit;
    }
  }
  const out = new Uint8Array(16);
  out.set(lo, 0);
  out.set(hi, 8);
  return out;
}
export function decodeTile(bytes, offset = 0) {
  const pixels = new Uint8Array(64);
  for (let y = 0; y < 8; y += 1) {
    const lo = bytes[offset + y] ?? 0;
    const hi = bytes[offset + y + 8] ?? 0;
    for (let x = 0; x < 8; x += 1) {
      const bit = 7 - x;
      pixels[y * 8 + x] = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
    }
  }
  return pixels;
}
export function encodeTile(pixels) {
  if (pixels.length !== 64) throw new RangeError("encodeTile expects 64 pixels");
  const out = new Uint8Array(16);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const value = pixels[y * 8 + x] & 3;
      const bit = 7 - x;
      if (value & 1) out[y] |= 1 << bit;
      if (value & 2) out[y + 8] |= 1 << bit;
    }
  }
  return out;
}
export function flipTilePixels(pixels, flipX, flipY) {
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const sx = flipX ? 7 - x : x;
      const sy = flipY ? 7 - y : y;
      out[y * 8 + x] = pixels[sy * 8 + sx];
    }
  }
  return out;
}
export class FrameBuffer {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
    this.clear(0, 0, 0);
  }
  clear(r, g, b, a = 255) {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = a;
    }
  }
  setPixel(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    const i = (y * this.width + x) * 4;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = a;
    return true;
  }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  fillRect(x, y, w, h, r, g, b) {
    for (let yy = y; yy < y + h; yy += 1) {
      for (let xx = x; xx < x + w; xx += 1) this.setPixel(xx, yy, r, g, b);
    }
  }
  drawRect(x, y, w, h, r, g, b) {
    for (let xx = x; xx < x + w; xx += 1) {
      this.setPixel(xx, y, r, g, b);
      this.setPixel(xx, y + h - 1, r, g, b);
    }
    for (let yy = y; yy < y + h; yy += 1) {
      this.setPixel(x, yy, r, g, b);
      this.setPixel(x + w - 1, yy, r, g, b);
    }
  }
  drawLine(x0, y0, x1, y1, r, g, b) {
    let dx = Math.abs(x1 - x0);
    let dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.setPixel(x, y, r, g, b);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }
  blit(source, dx, dy, transparent = null) {
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const [r, g, b, a] = source.getPixel(x, y);
        if (transparent && r === transparent[0] && g === transparent[1] && b === transparent[2]) continue;
        if (a === 0) continue;
        this.setPixel(dx + x, dy + y, r, g, b, a);
      }
    }
  }
  scaleNearest(factor) {
    if (!Number.isInteger(factor) || factor < 1) throw new RangeError("scale factor must be a positive integer");
    const out = new FrameBuffer(this.width * factor, this.height * factor);
    for (let y = 0; y < out.height; y += 1) {
      for (let x = 0; x < out.width; x += 1) {
        const [r, g, b, a] = this.getPixel(Math.floor(x / factor), Math.floor(y / factor));
        out.setPixel(x, y, r, g, b, a);
      }
    }
    return out;
  }
  checksum() {
    let hash = 0x811c9dc5;
    for (let i = 0; i < this.data.length; i += 1) {
      hash ^= this.data[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }
  countColor(r, g, b) {
    let count = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i] === r && this.data[i + 1] === g && this.data[i + 2] === b) count += 1;
    }
    return count;
  }
  toPPM() {
    const header = new TextEncoder().encode(`P6\n${this.width} ${this.height}\n255\n`);
    const body = new Uint8Array(this.width * this.height * 3);
    let j = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      body[j] = this.data[i];
      body[j + 1] = this.data[i + 1];
      body[j + 2] = this.data[i + 2];
      j += 3;
    }
    const out = new Uint8Array(header.length + body.length);
    out.set(header, 0);
    out.set(body, header.length);
    return out;
  }
  toAscii( ramp = " .:-=+*#%@") {
    const lines = [];
    const stepX = Math.max(1, Math.floor(this.width / 64));
    const stepY = stepX * 2;
    for (let y = 0; y < this.height; y += stepY) {
      let line = "";
      for (let x = 0; x < this.width; x += stepX) {
        const [r, g, b] = this.getPixel(x, y);
        const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
        const idx = Math.min(ramp.length - 1, Math.floor(lum * ramp.length));
        line += ramp[idx];
      }
      lines.push(line);
    }
    return lines.join("\n");
  }
}
export class ArcadeVideo {
  constructor(options = {}) {
    this.chr = new Uint8Array(options.chrSize ?? 0x2000);
    this.nametable = new Uint8Array(0x1000);
    this.paletteRam = new Uint8Array(32);
    this.oam = new Uint8Array(256);
    this.mirroring = options.mirroring ?? "horizontal";
    this.ctrl = 0;
    this.mask = MASK_SHOW_BG | MASK_SHOW_SPR | MASK_SHOW_BG_LEFT | MASK_SHOW_SPR_LEFT;
    this.status = 0;
    this.oamAddr = 0;
    this.scrollX = 0;
    this.scrollY = 0;
    this.vramAddr = 0;
    this.writeLatch = false;
    this.readBuffer = 0;
    this.scanline = 0;
    this.dot = 0;
    this.frame = 0;
    this.nmiPending = false;
    this.frameBuffer = new FrameBuffer();
    this.bgPixels = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
    for (let i = 0; i < 256; i += 4) this.oam[i] = 0xf8;
    this.paletteRam.set([
      0x0f, 0x00, 0x10, 0x20, 0x0f, 0x06, 0x16, 0x26,
      0x0f, 0x09, 0x19, 0x29, 0x0f, 0x0c, 0x1c, 0x2c,
      0x0f, 0x00, 0x10, 0x20, 0x0f, 0x06, 0x16, 0x26,
      0x0f, 0x09, 0x19, 0x29, 0x0f, 0x0c, 0x1c, 0x2c,
    ]);
  }
  reset() {
    this.ctrl = 0;
    this.mask = MASK_SHOW_BG | MASK_SHOW_SPR | MASK_SHOW_BG_LEFT | MASK_SHOW_SPR_LEFT;
    this.status = 0;
    this.scrollX = 0;
    this.scrollY = 0;
    this.vramAddr = 0;
    this.writeLatch = false;
    this.scanline = 0;
    this.dot = 0;
    this.nmiPending = false;
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
  }
  loadChr(bytes, offset = 0) {
    const count = Math.min(bytes.length, this.chr.length - offset);
    if (count > 0) this.chr.set(bytes.subarray(0, count), offset);
    return count;
  }
  setTilePattern(index, tileBytes, bank = 0) {
    const offset = bank * 0x1000 + (index & 0xff) * 16;
    this.chr.set(tileBytes.subarray(0, 16), offset);
  }
  mirrorAddress(address) {
    const addr = address & 0x0fff;
    if (this.mirroring === "vertical") return addr & 0x07ff;
    if (this.mirroring === "single-low") return addr & 0x03ff;
    if (this.mirroring === "single-high") return 0x0400 | (addr & 0x03ff);
    if (this.mirroring === "four") return addr;
    return (addr & 0x03ff) | ((addr >> 1) & 0x0400);
  }
  ppuRead(address) {
    let addr = address & 0x3fff;
    if (addr >= 0x3000 && addr < 0x3f00) addr -= 0x1000;
    if (addr < 0x2000) return this.chr[addr % this.chr.length] ?? 0;
    if (addr < 0x3f00) return this.nametable[this.mirrorAddress(addr - 0x2000)];
    return this.readPalette(addr);
  }
  ppuWrite(address, value) {
    let addr = address & 0x3fff;
    const v = value & 0xff;
    if (addr >= 0x3000 && addr < 0x3f00) addr -= 0x1000;
    if (addr < 0x2000) {
      this.chr[addr % this.chr.length] = v;
      return;
    }
    if (addr < 0x3f00) {
      this.nametable[this.mirrorAddress(addr - 0x2000)] = v;
      return;
    }
    this.writePalette(addr, v);
  }
  paletteIndex(address) {
    let index = address & 0x1f;
    if (index === 0x10 || index === 0x14 || index === 0x18 || index === 0x1c) index -= 0x10;
    return index;
  }
  readPalette(address) {
    let value = this.paletteRam[this.paletteIndex(address)] & 0x3f;
    if (this.mask & MASK_GREYSCALE) value &= 0x30;
    return value;
  }
  writePalette(address, value) {
    this.paletteRam[this.paletteIndex(address)] = value & 0x3f;
  }
  setPalette(paletteIndex, colors) {
    const base = (paletteIndex & 7) * 4;
    for (let i = 0; i < Math.min(4, colors.length); i += 1) {
      this.paletteRam[(base + i) & 0x1f] = colors[i] & 0x3f;
    }
  }
  getPalette(paletteIndex) {
    const base = (paletteIndex & 7) * 4;
    return [0, 1, 2, 3].map((i) => this.paletteRam[(base + i) & 0x1f]);
  }
  writeRegister(index, value) {
    const v = value & 0xff;
    switch (index & 7) {
      case 0:
        this.ctrl = v;
        break;
      case 1:
        this.mask = v;
        break;
      case 2:
        break;
      case 3:
        this.oamAddr = v;
        break;
      case 4:
        this.oam[this.oamAddr] = v;
        this.oamAddr = (this.oamAddr + 1) & 0xff;
        break;
      case 5:
        if (!this.writeLatch) this.scrollX = v;
        else this.scrollY = v;
        this.writeLatch = !this.writeLatch;
        break;
      case 6:
        if (!this.writeLatch) this.vramAddr = ((v & 0x3f) << 8) | (this.vramAddr & 0xff);
        else this.vramAddr = (this.vramAddr & 0x3f00) | v;
        this.writeLatch = !this.writeLatch;
        break;
      case 7:
        this.ppuWrite(this.vramAddr, v);
        this.vramAddr = (this.vramAddr + ((this.ctrl & CTRL_VRAM_INC32) ? 32 : 1)) & 0x3fff;
        break;
      default:
        break;
    }
  }
  readRegister(index) {
    switch (index & 7) {
      case 2: {
        let value = this.status & 0xe0;
        if (this.spriteZeroHit) value |= STATUS_SPR0_HIT;
        if (this.spriteOverflow) value |= STATUS_OVERFLOW;
        this.status &= ~STATUS_VBLANK;
        this.writeLatch = false;
        return value;
      }
      case 4:
        return this.oam[this.oamAddr];
      case 7: {
        let value;
        if (this.vramAddr >= 0x3f00) {
          value = this.readPalette(this.vramAddr);
          this.readBuffer = this.ppuRead(this.vramAddr - 0x1000);
        } else {
          value = this.readBuffer;
          this.readBuffer = this.ppuRead(this.vramAddr);
        }
        this.vramAddr = (this.vramAddr + ((this.ctrl & CTRL_VRAM_INC32) ? 32 : 1)) & 0x3fff;
        return value;
      }
      default:
        return 0;
    }
  }
  setScroll(x, y) {
    this.scrollX = x & 0xff;
    this.scrollY = y & 0xff;
  }
  setTile(tx, ty, tileIndex, nametable = 0) {
    const x = ((tx % TILES_X) + TILES_X) % TILES_X;
    const y = ((ty % TILES_Y) + TILES_Y) % TILES_Y;
    const address = 0x2000 + (nametable & 3) * 0x400 + y * TILES_X + x;
    this.ppuWrite(address, tileIndex);
  }
  getTile(tx, ty, nametable = 0) {
    const x = ((tx % TILES_X) + TILES_X) % TILES_X;
    const y = ((ty % TILES_Y) + TILES_Y) % TILES_Y;
    return this.ppuRead(0x2000 + (nametable & 3) * 0x400 + y * TILES_X + x);
  }
  setAttribute(tx, ty, palette, nametable = 0) {
    const attrX = Math.floor(tx / 4);
    const attrY = Math.floor(ty / 4);
    const address = 0x2000 + (nametable & 3) * 0x400 + 0x3c0 + attrY * 8 + attrX;
    let value = this.ppuRead(address);
    const shift = ((ty & 2) ? 4 : 0) | ((tx & 2) ? 2 : 0);
    value = (value & ~(3 << shift)) | ((palette & 3) << shift);
    this.ppuWrite(address, value);
  }
  getAttribute(tx, ty, nametable = 0) {
    const attrX = Math.floor(tx / 4);
    const attrY = Math.floor(ty / 4);
    const address = 0x2000 + (nametable & 3) * 0x400 + 0x3c0 + attrY * 8 + attrX;
    const value = this.ppuRead(address);
    const shift = ((ty & 2) ? 4 : 0) | ((tx & 2) ? 2 : 0);
    return (value >> shift) & 3;
  }
  writeText(tx, ty, text, baseTile = 0, palette = 0) {
    let x = tx;
    let y = ty;
    for (const ch of String(text)) {
      if (ch === "\n") {
        x = tx;
        y += 1;
        continue;
      }
      this.setTile(x, y, (baseTile + ch.charCodeAt(0)) & 0xff);
      this.setAttribute(x, y, palette);
      x += 1;
      if (x >= TILES_X) {
        x = 0;
        y += 1;
      }
    }
    return { x, y };
  }
  fillTiles(tileIndex, palette = 0) {
    for (let y = 0; y < TILES_Y; y += 1) {
      for (let x = 0; x < TILES_X; x += 1) {
        this.setTile(x, y, tileIndex);
        this.setAttribute(x, y, palette);
      }
    }
  }
  drawTileRect(tx, ty, w, h, tileIndex, palette = 0) {
    for (let y = ty; y < ty + h; y += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        this.setTile(x, y, tileIndex);
        this.setAttribute(x, y, palette);
      }
    }
  }
  setSprite(index, x, y, tile, attributes = 0) {
    const base = (index & 63) * 4;
    this.oam[base] = y & 0xff;
    this.oam[base + 1] = tile & 0xff;
    this.oam[base + 2] = attributes & 0xff;
    this.oam[base + 3] = x & 0xff;
  }
  getSprite(index) {
    const base = (index & 63) * 4;
    return {
      y: this.oam[base],
      tile: this.oam[base + 1],
      attributes: this.oam[base + 2],
      x: this.oam[base + 3],
      palette: this.oam[base + 2] & 3,
      behind: (this.oam[base + 2] & 0x20) !== 0,
      flipX: (this.oam[base + 2] & 0x40) !== 0,
      flipY: (this.oam[base + 2] & 0x80) !== 0,
    };
  }
  hideSprite(index) {
    this.oam[(index & 63) * 4] = 0xf8;
  }
  hideAllSprites() {
    for (let i = 0; i < MAX_SPRITES; i += 1) this.hideSprite(i);
  }
  dmaOam(bytes) {
    const count = Math.min(256, bytes.length);
    for (let i = 0; i < count; i += 1) {
      this.oam[(this.oamAddr + i) & 0xff] = bytes[i] & 0xff;
    }
    return count;
  }
  backgroundPixelAt(screenX, screenY) {
    const worldX = (screenX + this.scrollX) & 0x1ff;
    const worldY = (screenY + this.scrollY) % 480;
    const nametableX = worldX >= 256 ? 1 : 0;
    const nametableY = worldY >= 240 ? 2 : 0;
    const localX = worldX & 0xff;
    const localY = worldY % 240;
    const tx = Math.floor(localX / 8);
    const ty = Math.floor(localY / 8);
    const tileIndex = this.getTile(tx, ty, nametableX | nametableY);
    const patternBase = (this.ctrl & CTRL_BG_PATTERN) ? 0x1000 : 0;
    const row = localY & 7;
    const lo = this.chr[(patternBase + tileIndex * 16 + row) % this.chr.length];
    const hi = this.chr[(patternBase + tileIndex * 16 + row + 8) % this.chr.length];
    const bit = 7 - (localX & 7);
    const value = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
    const palette = this.getAttribute(tx, ty, nametableX | nametableY);
    return { value, palette, tileIndex, tx, ty };
  }
  colorFor(paletteIndex, pixelValue, sprite = false) {
    if (pixelValue === 0) {
      const backdrop = this.readPalette(0x3f00);
      return paletteColor(backdrop);
    }
    const base = sprite ? 0x10 : 0;
    const entry = this.paletteRam[base + (paletteIndex & 3) * 4 + pixelValue];
    let [r, g, b] = paletteColor(entry);
    if (this.mask & MASK_EMPH_RED) {
      g = Math.floor(g * 0.75);
      b = Math.floor(b * 0.75);
    }
    if (this.mask & MASK_EMPH_GREEN) {
      r = Math.floor(r * 0.75);
      b = Math.floor(b * 0.75);
    }
    if (this.mask & MASK_EMPH_BLUE) {
      r = Math.floor(r * 0.75);
      g = Math.floor(g * 0.75);
    }
    if (this.mask & MASK_GREYSCALE) {
      const grey = Math.floor((r + g + b) / 3);
      r = grey;
      g = grey;
      b = grey;
    }
    return [r, g, b];
  }
  spritesOnScanline(y) {
    const height = (this.ctrl & CTRL_SPRITE_8X16) ? 16 : 8;
    const found = [];
    for (let i = 0; i < MAX_SPRITES; i += 1) {
      const sprite = this.getSprite(i);
      const top = sprite.y + 1;
      if (y >= top && y < top + height) found.push({ index: i, ...sprite });
    }
    return found;
  }
  spritePixel(sprite, screenX, screenY) {
    const height = (this.ctrl & CTRL_SPRITE_8X16) ? 16 : 8;
    let localX = screenX - sprite.x;
    let localY = screenY - (sprite.y + 1);
    if (localX < 0 || localX >= 8 || localY < 0 || localY >= height) return 0;
    if (sprite.flipX) localX = 7 - localX;
    if (sprite.flipY) localY = height - 1 - localY;
    let patternBase;
    let tileIndex;
    if (height === 16) {
      patternBase = (sprite.tile & 1) ? 0x1000 : 0;
      tileIndex = (sprite.tile & 0xfe) + (localY >= 8 ? 1 : 0);
    } else {
      patternBase = (this.ctrl & CTRL_SPR_PATTERN) ? 0x1000 : 0;
      tileIndex = sprite.tile;
    }
    const row = localY & 7;
    const offset = patternBase + tileIndex * 16 + row;
    const lo = this.chr[offset % this.chr.length];
    const hi = this.chr[(offset + 8) % this.chr.length];
    const bit = 7 - localX;
    return ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
  }
  renderScanline(y) {
    const showBg = (this.mask & MASK_SHOW_BG) !== 0;
    const showSpr = (this.mask & MASK_SHOW_SPR) !== 0;
    const lineSprites = showSpr ? this.spritesOnScanline(y) : [];
    if (lineSprites.length > 8) this.spriteOverflow = true;
    const visibleSprites = lineSprites.slice(0, 8);
    for (let x = 0; x < SCREEN_WIDTH; x += 1) {
      let bgValue = 0;
      let bgPalette = 0;
      if (showBg && (x >= 8 || (this.mask & MASK_SHOW_BG_LEFT))) {
        const bg = this.backgroundPixelAt(x, y);
        bgValue = bg.value;
        bgPalette = bg.palette;
      }
      this.bgPixels[y * SCREEN_WIDTH + x] = bgValue;
      let sprValue = 0;
      let sprPalette = 0;
      let sprBehind = false;
      let sprIndex = -1;
      if (showSpr && (x >= 8 || (this.mask & MASK_SHOW_SPR_LEFT))) {
        for (const sprite of visibleSprites) {
          const value = this.spritePixel(sprite, x, y);
          if (value !== 0) {
            sprValue = value;
            sprPalette = sprite.palette;
            sprBehind = sprite.behind;
            sprIndex = sprite.index;
            break;
          }
        }
      }
      if (sprIndex === 0 && sprValue !== 0 && bgValue !== 0 && x < 255) {
        this.spriteZeroHit = true;
      }
      let rgb;
      if (sprValue !== 0 && (bgValue === 0 || !sprBehind)) {
        rgb = this.colorFor(sprPalette, sprValue, true);
      } else if (bgValue !== 0) {
        rgb = this.colorFor(bgPalette, bgValue, false);
      } else if (sprValue !== 0) {
        rgb = this.colorFor(sprPalette, sprValue, true);
      } else {
        rgb = this.colorFor(0, 0, false);
      }
      this.frameBuffer.setPixel(x, y, rgb[0], rgb[1], rgb[2]);
    }
  }
  renderFrame() {
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
    for (let y = 0; y < SCREEN_HEIGHT; y += 1) this.renderScanline(y);
    this.frame += 1;
    return this.frameBuffer;
  }
  tickDots(dots) {
    let remaining = dots;
    let enteredVblank = false;
    while (remaining > 0) {
      const step = Math.min(remaining, 341 - this.dot);
      this.dot += step;
      remaining -= step;
      if (this.dot >= 341) {
        this.dot = 0;
        this.scanline += 1;
        if (this.scanline === 241) {
          this.status |= STATUS_VBLANK;
          enteredVblank = true;
          if (this.ctrl & CTRL_NMI_ENABLE) this.nmiPending = true;
        }
        if (this.scanline === 261) {
          this.status &= ~STATUS_VBLANK;
          this.spriteZeroHit = false;
          this.spriteOverflow = false;
        }
        if (this.scanline >= 262) {
          this.scanline = 0;
          this.renderFrame();
        }
      }
    }
    return enteredVblank;
  }
  get inVblank() {
    return this.scanline >= 241 && this.scanline < 261;
  }
  consumeNmi() {
    const pending = this.nmiPending;
    this.nmiPending = false;
    return pending;
  }
  snapshot() {
    return {
      chr: Uint8Array.from(this.chr),
      nametable: Uint8Array.from(this.nametable),
      paletteRam: Uint8Array.from(this.paletteRam),
      oam: Uint8Array.from(this.oam),
      ctrl: this.ctrl,
      mask: this.mask,
      status: this.status,
      oamAddr: this.oamAddr,
      scrollX: this.scrollX,
      scrollY: this.scrollY,
      vramAddr: this.vramAddr,
      writeLatch: this.writeLatch,
      readBuffer: this.readBuffer,
      scanline: this.scanline,
      dot: this.dot,
      frame: this.frame,
      mirroring: this.mirroring,
    };
  }
  restore(state) {
    this.chr.set(state.chr.subarray(0, this.chr.length));
    this.nametable.set(state.nametable);
    this.paletteRam.set(state.paletteRam);
    this.oam.set(state.oam);
    this.ctrl = state.ctrl & 0xff;
    this.mask = state.mask & 0xff;
    this.status = state.status & 0xff;
    this.oamAddr = state.oamAddr & 0xff;
    this.scrollX = state.scrollX & 0xff;
    this.scrollY = state.scrollY & 0xff;
    this.vramAddr = state.vramAddr & 0x3fff;
    this.writeLatch = Boolean(state.writeLatch);
    this.readBuffer = state.readBuffer & 0xff;
    this.scanline = state.scanline | 0;
    this.dot = state.dot | 0;
    this.frame = state.frame | 0;
    if (state.mirroring) this.mirroring = state.mirroring;
  }
}
export function buildFontTiles() {
  const glyphs = {
    " ": ["........", "........", "........", "........", "........", "........", "........", "........"],
    A: [".##.....", "#..#....", "#..#....", "####....", "#..#....", "#..#....", "#..#....", "........"],
    B: ["###.....", "#..#....", "#..#....", "###.....", "#..#....", "#..#....", "###.....", "........"],
    C: [".###....", "#.......", "#.......", "#.......", "#.......", "#.......", ".###....", "........"],
    D: ["##......", "#.#.....", "#..#....", "#..#....", "#..#....", "#.#.....", "##......", "........"],
    E: ["####....", "#.......", "#.......", "###.....", "#.......", "#.......", "####....", "........"],
    F: ["####....", "#.......", "#.......", "###.....", "#.......", "#.......", "#.......", "........"],
    G: [".###....", "#.......", "#.......", "#.##....", "#..#....", "#..#....", ".##.....", "........"],
    H: ["#..#....", "#..#....", "#..#....", "####....", "#..#....", "#..#....", "#..#....", "........"],
    I: [".###....", "..#.....", "..#.....", "..#.....", "..#.....", "..#.....", ".###....", "........"],
    J: ["..###...", "...#....", "...#....", "...#....", "...#....", "#..#....", ".##.....", "........"],
    K: ["#..#....", "#.#.....", "##......", "#.......", "##......", "#.#.....", "#..#....", "........"],
    L: ["#.......", "#.......", "#.......", "#.......", "#.......", "#.......", "####....", "........"],
    M: ["#...#...", "##.##...", "#.#.#...", "#.#.#...", "#...#...", "#...#...", "#...#...", "........"],
    N: ["#..#....", "##.#....", "#.##....", "#..#....", "#..#....", "#..#....", "#..#....", "........"],
    O: [".##.....", "#..#....", "#..#....", "#..#....", "#..#....", "#..#....", ".##.....", "........"],
    P: ["###.....", "#..#....", "#..#....", "###.....", "#.......", "#.......", "#.......", "........"],
    Q: [".##.....", "#..#....", "#..#....", "#..#....", "#.##....", "#..#....", ".##.#...", "........"],
    R: ["###.....", "#..#....", "#..#....", "###.....", "##......", "#.#.....", "#..#....", "........"],
    S: [".####...", "#.......", "#.......", ".###....", "....#...", "....#...", "####....", "........"],
    T: ["#####...", "..#.....", "..#.....", "..#.....", "..#.....", "..#.....", "..#.....", "........"],
    U: ["#..#....", "#..#....", "#..#....", "#..#....", "#..#....", "#..#....", ".##.....", "........"],
    V: ["#..#....", "#..#....", "#..#....", "#..#....", "#..#....", ".#.#....", "..#.....", "........"],
    W: ["#...#...", "#...#...", "#...#...", "#.#.#...", "#.#.#...", "##.##...", "#...#...", "........"],
    X: ["#..#....", ".##.....", "..#.....", "..#.....", "..#.....", ".##.....", "#..#....", "........"],
    Y: ["#..#....", "#..#....", ".#.#....", "..#.....", "..#.....", "..#.....", "..#.....", "........"],
    Z: ["#####...", "....#...", "...#....", "..#.....", ".#......", "#.......", "#####...", "........"],
    0: [".##.....", "#..#....", "#.##....", "##.#....", "#..#....", "#..#....", ".##.....", "........"],
    1: ["..#.....", ".##.....", "..#.....", "..#.....", "..#.....", "..#.....", ".###....", "........"],
    2: [".##.....", "#..#....", "....#...", "...#....", "..#.....", ".#......", "#####...", "........"],
    3: ["####....", "....#...", "....#...", ".###....", "....#...", "....#...", "####....", "........"],
    4: ["...#....", "..##....", ".#.#....", "#..#....", "#####...", "...#....", "...#....", "........"],
    5: ["#####...", "#.......", "####....", "....#...", "....#...", "#..#....", ".##.....", "........"],
    6: [".###....", "#.......", "#.......", "####....", "#..#....", "#..#....", ".##.....", "........"],
    7: ["#####...", "....#...", "...#....", "..#.....", "..#.....", "..#.....", "..#.....", "........"],
    8: [".##.....", "#..#....", "#..#....", ".##.....", "#..#....", "#..#....", ".##.....", "........"],
    9: [".##.....", "#..#....", "#..#....", ".###....", "....#...", "....#...", "####....", "........"],
    "!": ["..#.....", "..#.....", "..#.....", "..#.....", "..#.....", "........", "..#.....", "........"],
    "?": [".##.....", "#..#....", "....#...", "...#....", "..#.....", "........", "..#.....", "........"],
    ".": ["........", "........", "........", "........", "........", "........", "..#.....", "........"],
    "-": ["........", "........", "........", "#####...", "........", "........", "........", "........"],
    ":": ["........", "..#.....", "........", "........", "........", "..#.....", "........", "........"],
    "/": ["....#...", "....#...", "...#....", "..#.....", ".#......", "#.......", "#.......", "........"],
  };
  const chr = new Uint8Array(0x1000);
  for (const [ch, rows] of Object.entries(glyphs)) {
    const tile = makeTile(rows.map((row) => row.replaceAll("#", "3")));
    chr.set(tile, ch.charCodeAt(0) * 16);
  }
  return chr;
}
