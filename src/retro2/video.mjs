import { U8, clamp, clampByte, lerp } from "./util.mjs";
export const SCREEN_W = 256;
export const SCREEN_H = 224;
export const TILE_SIZE = 8;
export const TILE_BYTES = 16;
export const TILE_COUNT = 512;
export const MAP_W = 32;
export const MAP_H = 32;
export const MAX_SPRITES = 64;
export const MASTER_PALETTE = [
  0x000000, 0x1d2b53, 0x7e2553, 0x008751, 0xab5236, 0x5f574f, 0xc2c3c7, 0xfff1e8,
  0xff004d, 0xffa300, 0xffec27, 0x00e436, 0x29adff, 0x83769c, 0xff77a8, 0xffccaa,
  0x111111, 0x333c57, 0x993366, 0x00aa66, 0xcc6644, 0x776655, 0xdddddd, 0xffffff,
  0xff3366, 0xffbb33, 0xffff66, 0x33ff77, 0x33ccff, 0x9988cc, 0xff99cc, 0xffddbb,
  0x222222, 0x445588, 0xbb4488, 0x22cc88, 0xee8855, 0x998877, 0xeeeeee, 0xffffee,
  0xff5577, 0xffcc55, 0xffff88, 0x55ff99, 0x55ddff, 0xbbaaee, 0xffbbee, 0xffeedd,
  0x090909, 0x162040, 0x5c1a40, 0x006040, 0x803828, 0x484040, 0x9a9a9a, 0xe8e0d0,
  0xc00030, 0xc07000, 0xc0b000, 0x00a028, 0x0080c0, 0x605078, 0xc05080, 0xc09878,
];
export function rgbToHex(rgb) {
  return `#${rgb.toString(16).padStart(6, "0")}`;
}
export function splitRgb(rgb) {
  return { r: (rgb >> 16) & U8, g: (rgb >> 8) & U8, b: rgb & U8 };
}
export function joinRgb(r, g, b) {
  return (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
}
export function blendRgb(a, b, t) {
  const ca = splitRgb(a);
  const cb = splitRgb(b);
  return joinRgb(lerp(ca.r, cb.r, t), lerp(ca.g, cb.g, t), lerp(ca.b, cb.b, t));
}
export function grayscaleRgb(rgb) {
  const { r, g, b } = splitRgb(rgb);
  const y = clampByte(0.299 * r + 0.587 * g + 0.114 * b);
  return joinRgb(y, y, y);
}
export function encodeTile(pixels) {
  if (pixels.length !== 64) throw new RangeError("tile needs 64 pixels");
  const out = new Uint8Array(TILE_BYTES);
  for (let row = 0; row < 8; row += 1) {
    let lo = 0;
    let hi = 0;
    for (let col = 0; col < 8; col += 1) {
      const value = pixels[row * 8 + col] & 3;
      const bit = 7 - col;
      if (value & 1) lo |= 1 << bit;
      if (value & 2) hi |= 1 << bit;
    }
    out[row] = lo;
    out[row + 8] = hi;
  }
  return out;
}
export function decodeTile(bytes, offset = 0) {
  const pixels = new Uint8Array(64);
  for (let row = 0; row < 8; row += 1) {
    const lo = bytes[offset + row];
    const hi = bytes[offset + row + 8];
    for (let col = 0; col < 8; col += 1) {
      const bit = 7 - col;
      pixels[row * 8 + col] = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
    }
  }
  return pixels;
}
export function flipTileH(pixels) {
  const out = new Uint8Array(64);
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) out[row * 8 + col] = pixels[row * 8 + (7 - col)];
  }
  return out;
}
export function flipTileV(pixels) {
  const out = new Uint8Array(64);
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) out[row * 8 + col] = pixels[(7 - row) * 8 + col];
  }
  return out;
}
export function rotateTile90(pixels) {
  const out = new Uint8Array(64);
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) out[col * 8 + (7 - row)] = pixels[row * 8 + col];
  }
  return out;
}
const FONT_ROWS = {
  " ": [0, 0, 0, 0, 0, 0, 0, 0],
  A: [0x3c, 0x66, 0x66, 0x7e, 0x66, 0x66, 0x66, 0],
  B: [0x7c, 0x66, 0x66, 0x7c, 0x66, 0x66, 0x7c, 0],
  C: [0x3c, 0x66, 0x60, 0x60, 0x60, 0x66, 0x3c, 0],
  D: [0x78, 0x6c, 0x66, 0x66, 0x66, 0x6c, 0x78, 0],
  E: [0x7e, 0x60, 0x60, 0x7c, 0x60, 0x60, 0x7e, 0],
  F: [0x7e, 0x60, 0x60, 0x7c, 0x60, 0x60, 0x60, 0],
  G: [0x3c, 0x66, 0x60, 0x6e, 0x66, 0x66, 0x3e, 0],
  H: [0x66, 0x66, 0x66, 0x7e, 0x66, 0x66, 0x66, 0],
  I: [0x3c, 0x18, 0x18, 0x18, 0x18, 0x18, 0x3c, 0],
  J: [0x1e, 0x0c, 0x0c, 0x0c, 0x0c, 0x6c, 0x38, 0],
  K: [0x66, 0x6c, 0x78, 0x70, 0x78, 0x6c, 0x66, 0],
  L: [0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x7e, 0],
  M: [0x63, 0x77, 0x7f, 0x6b, 0x63, 0x63, 0x63, 0],
  N: [0x66, 0x76, 0x7e, 0x7e, 0x6e, 0x66, 0x66, 0],
  O: [0x3c, 0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0],
  P: [0x7c, 0x66, 0x66, 0x7c, 0x60, 0x60, 0x60, 0],
  Q: [0x3c, 0x66, 0x66, 0x66, 0x6a, 0x6c, 0x36, 0],
  R: [0x7c, 0x66, 0x66, 0x7c, 0x78, 0x6c, 0x66, 0],
  S: [0x3e, 0x60, 0x60, 0x3c, 0x06, 0x06, 0x7c, 0],
  T: [0x7e, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0],
  U: [0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0],
  V: [0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0x18, 0],
  W: [0x63, 0x63, 0x63, 0x6b, 0x7f, 0x77, 0x63, 0],
  X: [0x66, 0x3c, 0x18, 0x18, 0x18, 0x3c, 0x66, 0],
  Y: [0x66, 0x66, 0x3c, 0x18, 0x18, 0x18, 0x18, 0],
  Z: [0x7e, 0x06, 0x0c, 0x18, 0x30, 0x60, 0x7e, 0],
  0: [0x3c, 0x66, 0x6e, 0x76, 0x66, 0x66, 0x3c, 0],
  1: [0x18, 0x38, 0x18, 0x18, 0x18, 0x18, 0x3c, 0],
  2: [0x3c, 0x66, 0x06, 0x0c, 0x30, 0x60, 0x7e, 0],
  3: [0x3c, 0x66, 0x06, 0x1c, 0x06, 0x66, 0x3c, 0],
  4: [0x0c, 0x1c, 0x3c, 0x6c, 0x7e, 0x0c, 0x0c, 0],
  5: [0x7e, 0x60, 0x7c, 0x06, 0x06, 0x66, 0x3c, 0],
  6: [0x3c, 0x60, 0x7c, 0x66, 0x66, 0x66, 0x3c, 0],
  7: [0x7e, 0x06, 0x0c, 0x18, 0x18, 0x18, 0x18, 0],
  8: [0x3c, 0x66, 0x66, 0x3c, 0x66, 0x66, 0x3c, 0],
  9: [0x3c, 0x66, 0x66, 0x3e, 0x06, 0x0c, 0x38, 0],
  "!": [0x18, 0x18, 0x18, 0x18, 0x18, 0, 0x18, 0],
  "?": [0x3c, 0x66, 0x06, 0x0c, 0x18, 0, 0x18, 0],
  ".": [0, 0, 0, 0, 0, 0x18, 0x18, 0],
  ",": [0, 0, 0, 0, 0x18, 0x18, 0x30, 0],
  ":": [0, 0x18, 0x18, 0, 0x18, 0x18, 0, 0],
  "-": [0, 0, 0, 0x7e, 0, 0, 0, 0],
  "+": [0, 0x18, 0x18, 0x7e, 0x18, 0x18, 0, 0],
  "*": [0, 0x66, 0x3c, 0x7e, 0x3c, 0x66, 0, 0],
  "/": [0x06, 0x0c, 0x18, 0x30, 0x60, 0, 0, 0],
  "(": [0x0c, 0x18, 0x30, 0x30, 0x30, 0x18, 0x0c, 0],
  ")": [0x30, 0x18, 0x0c, 0x0c, 0x0c, 0x18, 0x30, 0],
  "<": [0x0c, 0x18, 0x30, 0x60, 0x30, 0x18, 0x0c, 0],
  ">": [0x30, 0x18, 0x0c, 0x06, 0x0c, 0x18, 0x30, 0],
  "=": [0, 0, 0x7e, 0, 0x7e, 0, 0, 0],
  "#": [0x36, 0x36, 0x7f, 0x36, 0x7f, 0x36, 0x36, 0],
  "%": [0x62, 0x64, 0x08, 0x10, 0x20, 0x4c, 0x8c, 0],
  "'": [0x18, 0x18, 0x30, 0, 0, 0, 0, 0],
  "_": [0, 0, 0, 0, 0, 0, 0x7e, 0],
};
export function fontTileFor(char) {
  const key = String(char).toUpperCase();
  const rows = FONT_ROWS[key] || FONT_ROWS["?"];
  const pixels = new Uint8Array(64);
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      pixels[row * 8 + col] = (rows[row] >> (7 - col)) & 1 ? 3 : 0;
    }
  }
  return pixels;
}
export class Video {
  constructor() {
    this.vram = new Uint8Array(TILE_COUNT * TILE_BYTES);
    this.tilemap = new Uint16Array(MAP_W * MAP_H);
    this.attributes = new Uint8Array(MAP_W * MAP_H);
    this.windowMap = new Uint16Array(MAP_W * MAP_H);
    this.bgPalettes = new Uint8Array(16);
    this.spritePalettes = new Uint8Array(16);
    this.oam = new Uint8Array(MAX_SPRITES * 4);
    this.framebuffer = new Uint32Array(SCREEN_W * SCREEN_H);
    this.indexFramebuffer = new Uint8Array(SCREEN_W * SCREEN_H);
    this.scrollX = 0;
    this.scrollY = 0;
    this.windowX = 0;
    this.windowY = 0;
    this.windowEnabled = false;
    this.bgEnabled = true;
    this.spritesEnabled = true;
    this.spriteSize16 = false;
    this.backdrop = 0;
    this.scanline = 0;
    this.frame = 0;
    this.vblank = false;
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
    this.control = 0;
    this.status = 0;
    this.vramAddress = 0;
    this.oamAddress = 0;
    this.paletteIndex = 0;
    this.brightness = 255;
    this.grayscale = false;
    this.emphasis = 0;
    this.rasterEffects = new Map();
    this.lineScrollX = new Int16Array(SCREEN_H);
    this.useLineScroll = false;
    this.resetPalettes();
    this.hideAllSprites();
  }
  reset() {
    this.vram.fill(0);
    this.tilemap.fill(0);
    this.attributes.fill(0);
    this.windowMap.fill(0);
    this.framebuffer.fill(0);
    this.scrollX = 0;
    this.scrollY = 0;
    this.scanline = 0;
    this.frame = 0;
    this.vblank = false;
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
    this.control = 0;
    this.vramAddress = 0;
    this.oamAddress = 0;
    this.paletteIndex = 0;
    this.brightness = 255;
    this.grayscale = false;
    this.emphasis = 0;
    this.rasterEffects.clear();
    this.resetPalettes();
    this.hideAllSprites();
  }
  resetPalettes() {
    const defaults = [0x0f, 0x00, 0x10, 0x20, 0x0f, 0x06, 0x16, 0x26, 0x0f, 0x09, 0x19, 0x29, 0x0f, 0x0c, 0x1c, 0x2c];
    for (let i = 0; i < 16; i += 1) {
      this.bgPalettes[i] = defaults[i] % MASTER_PALETTE.length;
      this.spritePalettes[i] = defaults[(i + 4) % 16] % MASTER_PALETTE.length;
    }
  }
  hideAllSprites() {
    for (let i = 0; i < MAX_SPRITES; i += 1) {
      this.oam[i * 4] = 0xf8;
      this.oam[i * 4 + 1] = 0;
      this.oam[i * 4 + 2] = 0;
      this.oam[i * 4 + 3] = 0;
    }
  }
  loadTiles(startTile, bytes) {
    const offset = startTile * TILE_BYTES;
    const length = Math.min(bytes.length, this.vram.length - offset);
    this.vram.set(bytes.subarray(0, length), offset);
    return Math.floor(length / TILE_BYTES);
  }
  setTile(tileIndex, pixels) {
    const encoded = encodeTile(pixels);
    this.vram.set(encoded, (tileIndex % TILE_COUNT) * TILE_BYTES);
  }
  getTilePixels(tileIndex) {
    return decodeTile(this.vram, (tileIndex % TILE_COUNT) * TILE_BYTES);
  }
  loadFont(startTile = 0x20) {
    const chars = " !\"#%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
    for (let i = 0; i < chars.length; i += 1) {
      this.setTile(startTile + i, fontTileFor(chars[i]));
    }
    return chars.length;
  }
  tileForChar(char, startTile = 0x20) {
    const chars = " !\"#%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
    const idx = chars.indexOf(String(char).toUpperCase());
    return startTile + (idx >= 0 ? idx : chars.indexOf("?"));
  }
  setTileAt(tx, ty, tile, palette = 0) {
    const x = ((tx % MAP_W) + MAP_W) % MAP_W;
    const y = ((ty % MAP_H) + MAP_H) % MAP_H;
    this.tilemap[y * MAP_W + x] = tile % TILE_COUNT;
    this.attributes[y * MAP_W + x] = palette & 3;
  }
  getTileAt(tx, ty) {
    const x = ((tx % MAP_W) + MAP_W) % MAP_W;
    const y = ((ty % MAP_H) + MAP_H) % MAP_H;
    return this.tilemap[y * MAP_W + x];
  }
  fillTilemap(tile, palette = 0) {
    this.tilemap.fill(tile % TILE_COUNT);
    this.attributes.fill(palette & 3);
  }
  writeText(tx, ty, text, palette = 0, startTile = 0x20) {
    let x = tx;
    let y = ty;
    for (const char of String(text)) {
      if (char === "\n") {
        x = tx;
        y += 1;
        continue;
      }
      this.setTileAt(x, y, this.tileForChar(char, startTile), palette);
      x += 1;
      if (x >= MAP_W) {
        x = 0;
        y += 1;
      }
    }
    return { x, y };
  }
  setSprite(index, x, y, tile, attributes = 0) {
    const base = (index % MAX_SPRITES) * 4;
    this.oam[base] = y & U8;
    this.oam[base + 1] = tile & U8;
    this.oam[base + 2] = attributes & U8;
    this.oam[base + 3] = x & U8;
  }
  getSprite(index) {
    const base = (index % MAX_SPRITES) * 4;
    return {
      y: this.oam[base],
      tile: this.oam[base + 1],
      attributes: this.oam[base + 2],
      x: this.oam[base + 3],
      palette: this.oam[base + 2] & 3,
      behindBg: (this.oam[base + 2] & 0x20) !== 0,
      flipH: (this.oam[base + 2] & 0x40) !== 0,
      flipV: (this.oam[base + 2] & 0x80) !== 0,
    };
  }
  setPaletteColor(isSprite, palette, colorIndex, masterIndex) {
    const target = isSprite ? this.spritePalettes : this.bgPalettes;
    target[(palette & 3) * 4 + (colorIndex & 3)] = masterIndex % MASTER_PALETTE.length;
  }
  getPaletteColor(isSprite, palette, colorIndex) {
    const target = isSprite ? this.spritePalettes : this.bgPalettes;
    return target[(palette & 3) * 4 + (colorIndex & 3)];
  }
  resolveColor(masterIndex) {
    let rgb = MASTER_PALETTE[masterIndex % MASTER_PALETTE.length];
    if (this.grayscale) rgb = grayscaleRgb(rgb);
    if (this.emphasis !== 0) {
      const { r, g, b } = splitRgb(rgb);
      rgb = joinRgb(
        this.emphasis & 1 ? r * 1.2 : r * 0.85,
        this.emphasis & 2 ? g * 1.2 : g * 0.85,
        this.emphasis & 4 ? b * 1.2 : b * 0.85,
      );
    }
    if (this.brightness !== 255) {
      const { r, g, b } = splitRgb(rgb);
      const scale = this.brightness / 255;
      rgb = joinRgb(r * scale, g * scale, b * scale);
    }
    return rgb;
  }
  tilePixel(tileIndex, px, py) {
    const offset = (tileIndex % TILE_COUNT) * TILE_BYTES;
    const lo = this.vram[offset + py];
    const hi = this.vram[offset + py + 8];
    const bit = 7 - px;
    return ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
  }
  backgroundPixel(screenX, screenY) {
    if (!this.bgEnabled) return { value: 0, palette: 0 };
    let worldX;
    let worldY;
    let map = this.tilemap;
    if (this.windowEnabled && screenX >= this.windowX && screenY >= this.windowY) {
      worldX = screenX - this.windowX;
      worldY = screenY - this.windowY;
      map = this.windowMap;
    } else {
      const extraScroll = this.useLineScroll ? this.lineScrollX[screenY] : 0;
      worldX = (screenX + this.scrollX + extraScroll) & 0xff;
      worldY = (screenY + this.scrollY) % (MAP_H * 8);
    }
    const tx = Math.floor(worldX / 8) % MAP_W;
    const ty = Math.floor(worldY / 8) % MAP_H;
    const tile = map[ty * MAP_W + tx];
    const palette = this.attributes[ty * MAP_W + tx] & 3;
    const value = this.tilePixel(tile, worldX % 8, worldY % 8);
    return { value, palette };
  }
  renderScanline(y) {
    const effect = this.rasterEffects.get(y);
    if (effect) effect(this, y);
    const spritesOnLine = [];
    if (this.spritesEnabled) {
      const height = this.spriteSize16 ? 16 : 8;
      for (let i = 0; i < MAX_SPRITES; i += 1) {
        const sprite = this.getSprite(i);
        if (y >= sprite.y && y < sprite.y + height) spritesOnLine.push({ index: i, ...sprite });
        if (spritesOnLine.length > 8) this.spriteOverflow = true;
      }
    }
    for (let x = 0; x < SCREEN_W; x += 1) {
      const bg = this.backgroundPixel(x, y);
      let master = bg.value === 0
        ? this.bgPalettes[0]
        : this.bgPalettes[bg.palette * 4 + bg.value];
      let chosenSprite = null;
      let spriteValue = 0;
      for (const sprite of spritesOnLine.slice(0, 8)) {
        const localX = x - sprite.x;
        const height = this.spriteSize16 ? 16 : 8;
        if (localX < 0 || localX >= 8) continue;
        let localY = y - sprite.y;
        let px = sprite.flipH ? 7 - localX : localX;
        let py = sprite.flipV ? height - 1 - localY : localY;
        let tile = sprite.tile;
        if (this.spriteSize16) {
          tile = (sprite.tile & 0xfe) + (py >= 8 ? 1 : 0);
          py = py % 8;
        }
        const value = this.tilePixel(tile, px, py);
        if (value !== 0) {
          chosenSprite = sprite;
          spriteValue = value;
          break;
        }
      }
      if (chosenSprite) {
        if (chosenSprite.index === 0 && bg.value !== 0 && x < 255) {
          this.spriteZeroHit = true;
        }
        if (!chosenSprite.behindBg || bg.value === 0) {
          master = this.spritePalettes[chosenSprite.palette * 4 + spriteValue];
        }
      }
      const idx = y * SCREEN_W + x;
      this.indexFramebuffer[idx] = master;
      this.framebuffer[idx] = this.resolveColor(master);
    }
  }
  renderFrame() {
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
    for (let y = 0; y < SCREEN_H; y += 1) this.renderScanline(y);
    this.frame += 1;
    this.vblank = true;
    this.scanline = SCREEN_H;
    return this.framebuffer;
  }
  beginFrame() {
    this.vblank = false;
    this.scanline = 0;
    this.spriteZeroHit = false;
    this.spriteOverflow = false;
  }
  stepScanline() {
    if (this.scanline < SCREEN_H) {
      this.renderScanline(this.scanline);
      this.scanline += 1;
      if (this.scanline >= SCREEN_H) {
        this.vblank = true;
        this.frame += 1;
      }
      return this.scanline;
    }
    this.scanline += 1;
    if (this.scanline >= SCREEN_H + 20) this.beginFrame();
    return this.scanline;
  }
  readRegister(offset) {
    if (offset === 0x00) return this.control;
    if (offset === 0x01) {
      let status = 0;
      if (this.vblank) status |= 0x80;
      if (this.spriteZeroHit) status |= 0x40;
      if (this.spriteOverflow) status |= 0x20;
      this.vblank = false;
      return status;
    }
    if (offset === 0x02) return this.scrollX;
    if (offset === 0x03) return this.scrollY;
    if (offset === 0x04) return this.vram[this.vramAddress % this.vram.length];
    if (offset === 0x05) return this.oam[this.oamAddress % this.oam.length];
    if (offset === 0x06) return this.frame & U8;
    if (offset === 0x07) return this.scanline & U8;
    if (offset === 0x08) return this.brightness;
    return 0;
  }
  writeRegister(offset, value) {
    const byte = value & U8;
    if (offset === 0x00) {
      this.control = byte;
      this.bgEnabled = (byte & 1) !== 0;
      this.spritesEnabled = (byte & 2) !== 0;
      this.spriteSize16 = (byte & 4) !== 0;
      this.windowEnabled = (byte & 8) !== 0;
      this.grayscale = (byte & 16) !== 0;
      this.useLineScroll = (byte & 32) !== 0;
    } else if (offset === 0x02) {
      this.scrollX = byte;
    } else if (offset === 0x03) {
      this.scrollY = byte;
    } else if (offset === 0x04) {
      this.vramAddress = (this.vramAddress & 0xff00) | byte;
    } else if (offset === 0x05) {
      this.vramAddress = (this.vramAddress & 0x00ff) | (byte << 8);
    } else if (offset === 0x06) {
      this.vram[this.vramAddress % this.vram.length] = byte;
      this.vramAddress = (this.vramAddress + 1) & 0xffff;
    } else if (offset === 0x07) {
      this.oamAddress = byte;
    } else if (offset === 0x08) {
      this.oam[this.oamAddress % this.oam.length] = byte;
      this.oamAddress = (this.oamAddress + 1) & U8;
    } else if (offset === 0x09) {
      this.paletteIndex = byte & 0x1f;
    } else if (offset === 0x0a) {
      if (this.paletteIndex < 16) this.bgPalettes[this.paletteIndex] = byte % MASTER_PALETTE.length;
      else this.spritePalettes[this.paletteIndex - 16] = byte % MASTER_PALETTE.length;
      this.paletteIndex = (this.paletteIndex + 1) & 0x1f;
    } else if (offset === 0x0b) {
      this.windowX = byte;
    } else if (offset === 0x0c) {
      this.windowY = byte;
    } else if (offset === 0x0d) {
      this.brightness = byte;
    } else if (offset === 0x0e) {
      this.emphasis = byte & 7;
    } else if (offset === 0x0f) {
      const tx = this.vramAddress % MAP_W;
      const ty = Math.floor(this.vramAddress / MAP_W) % MAP_H;
      this.setTileAt(tx, ty, byte, this.paletteIndex & 3);
      this.vramAddress += 1;
    }
  }
  setRasterEffect(scanline, fn) {
    this.rasterEffects.set(clamp(scanline, 0, SCREEN_H - 1), fn);
  }
  clearRasterEffects() {
    this.rasterEffects.clear();
  }
  applyWaveScroll(amplitude, phase, period = 32) {
    this.useLineScroll = true;
    for (let y = 0; y < SCREEN_H; y += 1) {
      this.lineScrollX[y] = Math.round(Math.sin(((y + phase) / period) * Math.PI * 2) * amplitude);
    }
  }
  drawRectTiles(tx, ty, width, height, tile, palette = 0) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) this.setTileAt(tx + x, ty + y, tile, palette);
    }
  }
  drawBox(tx, ty, width, height, tiles, palette = 0) {
    const [tl, top, tr, left, fill, right, bl, bottom, br] = tiles;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let tile = fill;
        if (y === 0 && x === 0) tile = tl;
        else if (y === 0 && x === width - 1) tile = tr;
        else if (y === height - 1 && x === 0) tile = bl;
        else if (y === height - 1 && x === width - 1) tile = br;
        else if (y === 0) tile = top;
        else if (y === height - 1) tile = bottom;
        else if (x === 0) tile = left;
        else if (x === width - 1) tile = right;
        this.setTileAt(tx + x, ty + y, tile, palette);
      }
    }
  }
  framebufferToPpm() {
    const header = `P6\n${SCREEN_W} ${SCREEN_H}\n255\n`;
    const bytes = new Uint8Array(header.length + SCREEN_W * SCREEN_H * 3);
    for (let i = 0; i < header.length; i += 1) bytes[i] = header.charCodeAt(i);
    let pos = header.length;
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      const { r, g, b } = splitRgb(this.framebuffer[i]);
      bytes[pos] = r;
      bytes[pos + 1] = g;
      bytes[pos + 2] = b;
      pos += 3;
    }
    return bytes;
  }
  countColors() {
    const counts = new Map();
    for (let i = 0; i < this.indexFramebuffer.length; i += 1) {
      const key = this.indexFramebuffer[i];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }
  pixelAt(x, y) {
    if (x < 0 || x >= SCREEN_W || y < 0 || y >= SCREEN_H) return 0;
    return this.framebuffer[y * SCREEN_W + x];
  }
  snapshot() {
    return {
      vram: Uint8Array.from(this.vram),
      tilemap: Uint16Array.from(this.tilemap),
      attributes: Uint8Array.from(this.attributes),
      windowMap: Uint16Array.from(this.windowMap),
      bgPalettes: Uint8Array.from(this.bgPalettes),
      spritePalettes: Uint8Array.from(this.spritePalettes),
      oam: Uint8Array.from(this.oam),
      scrollX: this.scrollX, scrollY: this.scrollY,
      windowX: this.windowX, windowY: this.windowY,
      windowEnabled: this.windowEnabled,
      bgEnabled: this.bgEnabled, spritesEnabled: this.spritesEnabled,
      spriteSize16: this.spriteSize16, backdrop: this.backdrop,
      scanline: this.scanline, frame: this.frame, vblank: this.vblank,
      control: this.control, brightness: this.brightness,
      grayscale: this.grayscale, emphasis: this.emphasis,
    };
  }
  restore(state) {
    this.vram.set(state.vram);
    this.tilemap.set(state.tilemap);
    this.attributes.set(state.attributes);
    this.windowMap.set(state.windowMap);
    this.bgPalettes.set(state.bgPalettes);
    this.spritePalettes.set(state.spritePalettes);
    this.oam.set(state.oam);
    this.scrollX = state.scrollX;
    this.scrollY = state.scrollY;
    this.windowX = state.windowX;
    this.windowY = state.windowY;
    this.windowEnabled = state.windowEnabled;
    this.bgEnabled = state.bgEnabled;
    this.spritesEnabled = state.spritesEnabled;
    this.spriteSize16 = state.spriteSize16;
    this.backdrop = state.backdrop;
    this.scanline = state.scanline;
    this.frame = state.frame;
    this.vblank = state.vblank;
    this.control = state.control;
    this.brightness = state.brightness;
    this.grayscale = state.grayscale;
    this.emphasis = state.emphasis;
  }
}
