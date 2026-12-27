import {
  IO, LCD_BG_ENABLE, LCD_DISPLAY_ENABLE, LCD_SPRITE_8X16,
  LCD_SPRITE_ENABLE, LCD_TILEDATA_SELECT, LCD_TILEMAP_SELECT,
  LCD_WINDOW_ENABLE, MAX_SPRITES, PALETTE_RGB, SCREEN_H, SCREEN_W,
  SPRITES_PER_LINE, TILE_H, TILE_W,
} from "./constants.mjs";
import { clamp, crc32 } from "./util.mjs";

export const FONT_8X8 = buildFont();
function buildFont() {
  const glyphs = {
    " ": [0, 0, 0, 0, 0, 0, 0, 0],
    A: [0x3c, 0x66, 0x66, 0x7e, 0x66, 0x66, 0x66, 0],
    B: [0x7c, 0x66, 0x66, 0x7c, 0x66, 0x66, 0x7c, 0],
    C: [0x3c, 0x66, 0x60, 0x60, 0x60, 0x66, 0x3c, 0],
    D: [0x78, 0x6c, 0x66, 0x66, 0x66, 0x6c, 0x78, 0],
    E: [0x7e, 0x60, 0x60, 0x78, 0x60, 0x60, 0x7e, 0],
    F: [0x7e, 0x60, 0x60, 0x78, 0x60, 0x60, 0x60, 0],
    G: [0x3c, 0x66, 0x60, 0x6e, 0x66, 0x66, 0x3c, 0],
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
    S: [0x3c, 0x66, 0x60, 0x3c, 0x06, 0x66, 0x3c, 0],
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
    ".": [0, 0, 0, 0, 0, 0, 0x18, 0],
    "-": [0, 0, 0, 0x7e, 0, 0, 0, 0],
    ":": [0, 0x18, 0, 0, 0, 0x18, 0, 0],
    "/": [0x06, 0x0c, 0x18, 0x18, 0x30, 0x60, 0, 0],
    "*": [0, 0x66, 0x3c, 0x7e, 0x3c, 0x66, 0, 0],
    "+": [0, 0x18, 0x18, 0x7e, 0x18, 0x18, 0, 0],
    "?": [0x3c, 0x66, 0x06, 0x0c, 0x18, 0, 0x18, 0],
  };
  const font = new Uint8Array(128 * 16);
  for (const [ch, rows] of Object.entries(glyphs)) {
    const base = ch.charCodeAt(0) * 16;
    for (let y = 0; y < 8; y++) {
      font[base + y * 2] = rows[y];
      font[base + y * 2 + 1] = rows[y];
    }
  }
  return font;
}
export class Video {
  constructor(memory, options = {}) {
    this.memory = memory;
    this.onVblank = options.onVblank ?? null;
    this.onScanline = options.onScanline ?? null;
    this.framebuffer = new Uint8Array(SCREEN_W * SCREEN_H);
    this.rgb = new Uint8ClampedArray(SCREEN_W * SCREEN_H * 4);
    this.palette = PALETTE_RGB.map((rgb) => [...rgb]);
    this.reset();
  }
  reset() {
    this.ctrl = LCD_DISPLAY_ENABLE | LCD_BG_ENABLE | LCD_SPRITE_ENABLE;
    this.status = 0;
    this.scrollX = 0;
    this.scrollY = 0;
    this.scanline = 0;
    this.scanlineCmp = 0;
    this.bgPaletteMap = 0xe4;
    this.spritePaletteMap = 0xe4;
    this.windowX = 0;
    this.windowY = 0;
    this.frame = 0;
    this.dot = 0;
    this.mode = 2;
    this.framebuffer.fill(0);
    this.palette = PALETTE_RGB.map((rgb) => [...rgb]);
    this.spriteOverflow = false;
  }
  readIo(offset) {
    switch (offset) {
      case IO.LCD_CTRL: return this.ctrl;
      case IO.LCD_STATUS:
        return (this.status & 0xf8) | this.mode |
          (this.scanline === this.scanlineCmp ? 0x04 : 0);
      case IO.SCROLL_X: return this.scrollX;
      case IO.SCROLL_Y: return this.scrollY;
      case IO.SCANLINE: return this.scanline;
      case IO.SCANLINE_CMP: return this.scanlineCmp;
      case IO.BG_PALETTE: return this.bgPaletteMap;
      case IO.SPRITE_PALETTE: return this.spritePaletteMap;
      case IO.WINDOW_X: return this.windowX;
      case IO.WINDOW_Y: return this.windowY;
      default: return null;
    }
  }
  writeIo(offset, value) {
    switch (offset) {
      case IO.LCD_CTRL: this.ctrl = value; return true;
      case IO.LCD_STATUS: this.status = value & 0xf8; return true;
      case IO.SCROLL_X: this.scrollX = value; return true;
      case IO.SCROLL_Y: this.scrollY = value; return true;
      case IO.SCANLINE: return true;
      case IO.SCANLINE_CMP: this.scanlineCmp = value; return true;
      case IO.BG_PALETTE: this.bgPaletteMap = value; return true;
      case IO.SPRITE_PALETTE: this.spritePaletteMap = value; return true;
      case IO.WINDOW_X: this.windowX = value; return true;
      case IO.WINDOW_Y: this.windowY = value; return true;
      default: return false;
    }
  }
  setPaletteColor(index, r, g, b) {
    this.palette[index & 15] = [r & 255, g & 255, b & 255];
  }
  getPaletteColor(index) {
    return [...this.palette[index & 15]];
  }
  tileDataBase() {
    return (this.ctrl & LCD_TILEDATA_SELECT) ? 0x0800 : 0x0000;
  }
  tileMapBase(windowLayer = false) {
    const selected = (this.ctrl & LCD_TILEMAP_SELECT) !== 0;
    if (windowLayer) return selected ? 0x1c00 : 0x1800;
    return selected ? 0x1800 : 0x1c00;
  }
  vramByte(offset) {
    const bank = this.memory.vramBank % this.memory.vramBanks;
    return this.memory.vram[bank * 0x4000 + (offset & 0x3fff)];
  }
  setVramByte(offset, value) {
    const bank = this.memory.vramBank % this.memory.vramBanks;
    this.memory.vram[bank * 0x4000 + (offset & 0x3fff)] = value & 0xff;
  }
  loadTiles(bytes, startTile = 0) {
    for (let i = 0; i < bytes.length; i++) {
      this.setVramByte(this.tileDataBase() + startTile * 16 + i, bytes[i]);
    }
  }
  loadFont(startTile = 32) {
    for (let i = 0; i < FONT_8X8.length; i++) {
      this.setVramByte(startTile * 16 + i - 32 * 16, FONT_8X8[i]);
    }
  }
  writeTile(tileIndex, pixels) {
    if (pixels.length !== 64) throw new Error("tile needs 64 pixels");
    for (let y = 0; y < 8; y++) {
      let lo = 0;
      let hi = 0;
      for (let x = 0; x < 8; x++) {
        const color = pixels[y * 8 + x] & 3;
        const bit = 7 - x;
        if (color & 1) lo |= 1 << bit;
        if (color & 2) hi |= 1 << bit;
      }
      this.setVramByte(tileIndex * 16 + y * 2, lo);
      this.setVramByte(tileIndex * 16 + y * 2 + 1, hi);
    }
  }
  readTile(tileIndex) {
    const pixels = new Uint8Array(64);
    for (let y = 0; y < 8; y++) {
      const lo = this.vramByte(tileIndex * 16 + y * 2);
      const hi = this.vramByte(tileIndex * 16 + y * 2 + 1);
      for (let x = 0; x < 8; x++) {
        const bit = 7 - x;
        pixels[y * 8 + x] = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
      }
    }
    return pixels;
  }
  setTileMapCell(tx, ty, tile, windowLayer = false) {
    const base = this.tileMapBase(windowLayer);
    this.setVramByte(base + (ty & 31) * 32 + (tx & 31), tile);
  }
  getTileMapCell(tx, ty, windowLayer = false) {
    const base = this.tileMapBase(windowLayer);
    return this.vramByte(base + (ty & 31) * 32 + (tx & 31));
  }
  printText(tx, ty, text, windowLayer = false) {
    let x = tx;
    let y = ty;
    for (const ch of String(text)) {
      if (ch === "\n") { x = tx; y++; continue; }
      this.setTileMapCell(x, y, ch.toUpperCase().charCodeAt(0) & 0x7f, windowLayer);
      x++;
      if (x >= 20) { x = tx; y++; }
    }
    return { x, y };
  }
  clearTileMap(tile = 32, windowLayer = false) {
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) this.setTileMapCell(x, y, tile, windowLayer);
    }
  }
  setSprite(index, { x = 0, y = 0, tile = 0, flags = 0 } = {}) {
    if (index < 0 || index >= MAX_SPRITES) throw new Error("sprite index");
    const base = index * 4;
    this.memory.oam[base] = y & 0xff;
    this.memory.oam[base + 1] = x & 0xff;
    this.memory.oam[base + 2] = tile & 0xff;
    this.memory.oam[base + 3] = flags & 0xff;
  }
  getSprite(index) {
    const base = index * 4;
    return {
      index,
      y: this.memory.oam[base],
      x: this.memory.oam[base + 1],
      tile: this.memory.oam[base + 2],
      flags: this.memory.oam[base + 3],
      flipX: (this.memory.oam[base + 3] & 0x20) !== 0,
      flipY: (this.memory.oam[base + 3] & 0x40) !== 0,
      behindBg: (this.memory.oam[base + 3] & 0x80) !== 0,
      palette: (this.memory.oam[base + 3] >> 2) & 3,
    };
  }
  hideAllSprites() {
    for (let i = 0; i < MAX_SPRITES; i++) this.setSprite(i, { x: 0, y: 0 });
  }
  mapShade(mapByte, shade) {
    return (mapByte >> ((shade & 3) * 2)) & 3;
  }
  tilePixel(tileIndex, x, y) {
    const base = this.tileDataBase() + (tileIndex & 0xff) * 16 + (y & 7) * 2;
    const lo = this.vramByte(base);
    const hi = this.vramByte(base + 1);
    const bit = 7 - (x & 7);
    return ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
  }
  backgroundPixel(screenX, screenY) {
    if ((this.ctrl & LCD_BG_ENABLE) === 0) return 0;
    const useWindow = (this.ctrl & LCD_WINDOW_ENABLE) !== 0 &&
      screenY >= this.windowY && screenX >= this.windowX;
    const worldX = useWindow ? screenX - this.windowX : (screenX + this.scrollX) & 0xff;
    const worldY = useWindow ? screenY - this.windowY : (screenY + this.scrollY) & 0xff;
    const tile = this.getTileMapCell(worldX >> 3, worldY >> 3, useWindow);
    return this.tilePixel(tile, worldX & 7, worldY & 7);
  }
  spritesOnLine(y) {
    const height = (this.ctrl & LCD_SPRITE_8X16) ? 16 : 8;
    const found = [];
    for (let i = 0; i < MAX_SPRITES; i++) {
      const sprite = this.getSprite(i);
      const top = sprite.y - 16;
      if (y >= top && y < top + height && sprite.x !== 0) found.push(sprite);
    }
    found.sort((a, b) => a.x - b.x || a.index - b.index);
    this.spriteOverflow = found.length > SPRITES_PER_LINE;
    return found.slice(0, SPRITES_PER_LINE);
  }
  renderScanline(y) {
    if (y < 0 || y >= SCREEN_H) return;
    const displayOn = (this.ctrl & LCD_DISPLAY_ENABLE) !== 0;
    for (let x = 0; x < SCREEN_W; x++) {
      const shade = displayOn ? this.backgroundPixel(x, y) : 0;
      const colorIndex = this.mapShade(this.bgPaletteMap, shade) +
        (shade === 0 ? 0 : 0);
      this.framebuffer[y * SCREEN_W + x] = displayOn ? colorIndex : 0;
    }
    if (!displayOn || (this.ctrl & LCD_SPRITE_ENABLE) === 0) return;
    const height = (this.ctrl & LCD_SPRITE_8X16) ? 16 : 8;
    const sprites = this.spritesOnLine(y);
    for (let s = sprites.length - 1; s >= 0; s--) {
      const sprite = sprites[s];
      let row = y - (sprite.y - 16);
      if (sprite.flipY) row = height - 1 - row;
      const tile = height === 16
        ? (sprite.tile & 0xfe) + (row >= 8 ? 1 : 0)
        : sprite.tile;
      for (let px = 0; px < 8; px++) {
        const screenX = sprite.x - 8 + px;
        if (screenX < 0 || screenX >= SCREEN_W) continue;
        const tileX = sprite.flipX ? 7 - px : px;
        const shade = this.tilePixel(tile, tileX, row & 7);
        if (shade === 0) continue;
        const bgShade = this.backgroundPixel(screenX, y);
        if (sprite.behindBg && bgShade !== 0) continue;
        const mapped = this.mapShade(this.spritePaletteMap, shade);
        this.framebuffer[y * SCREEN_W + screenX] =
          (sprite.palette * 4 + mapped) & 15;
      }
    }
  }
  renderFrame() {
    for (let y = 0; y < SCREEN_H; y++) this.renderScanline(y);
    this.convertToRgb();
    this.frame++;
    return this.framebuffer;
  }
  convertToRgb() {
    for (let i = 0; i < this.framebuffer.length; i++) {
      const [r, g, b] = this.palette[this.framebuffer[i] & 15];
      this.rgb[i * 4] = r;
      this.rgb[i * 4 + 1] = g;
      this.rgb[i * 4 + 2] = b;
      this.rgb[i * 4 + 3] = 255;
    }
    return this.rgb;
  }
  step(cycles) {
    this.dot += cycles;
    let events = 0;
    while (this.dot >= 456) {
      this.dot -= 456;
      this.scanline++;
      events++;
      if (this.scanline < SCREEN_H) {
        this.mode = 3;
        this.renderScanline(this.scanline);
        if (this.onScanline) this.onScanline(this.scanline);
      } else if (this.scanline === SCREEN_H) {
        this.mode = 1;
        this.convertToRgb();
        this.frame++;
        if (this.onVblank) this.onVblank(this.frame);
      } else if (this.scanline >= 154) {
        this.scanline = 0;
        this.mode = 2;
      } else {
        this.mode = 1;
      }
    }
    if (this.scanline < SCREEN_H && this.mode !== 3) {
      this.mode = this.dot < 80 ? 2 : this.dot < 252 ? 3 : 0;
    }
    return events;
  }
  pixelAt(x, y) {
    if (x < 0 || x >= SCREEN_W || y < 0 || y >= SCREEN_H) return -1;
    return this.framebuffer[y * SCREEN_W + x];
  }
  setPixel(x, y, color) {
    if (x < 0 || x >= SCREEN_W || y < 0 || y >= SCREEN_H) return;
    this.framebuffer[y * SCREEN_W + x] = color & 15;
  }
  drawLine(x0, y0, x1, y1, color) {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const dx = Math.abs(Math.round(x1) - x);
    const sx = x < x1 ? 1 : -1;
    const dy = -Math.abs(Math.round(y1) - y);
    const sy = y < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.setPixel(x, y, color);
      if (x === Math.round(x1) && y === Math.round(y1)) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }
  drawRect(x, y, w, h, color, filled = false) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (filled || xx === x || yy === y || xx === x + w - 1 || yy === y + h - 1) {
          this.setPixel(xx, yy, color);
        }
      }
    }
  }
  drawCircle(cx, cy, radius, color) {
    for (let angle = 0; angle < 360; angle += 2) {
      const rad = angle * Math.PI / 180;
      this.setPixel(
        Math.round(cx + Math.cos(rad) * radius),
        Math.round(cy + Math.sin(rad) * radius), color);
    }
  }
  floodFill(x, y, color) {
    const target = this.pixelAt(x, y);
    if (target < 0 || target === (color & 15)) return 0;
    const stack = [[x, y]];
    let filled = 0;
    while (stack.length > 0) {
      const [cx, cy] = stack.pop();
      if (this.pixelAt(cx, cy) !== target) continue;
      this.setPixel(cx, cy, color);
      filled++;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    return filled;
  }
  toPpm() {
    this.convertToRgb();
    const header = `P6\n${SCREEN_W} ${SCREEN_H}\n255\n`;
    const out = new Uint8Array(header.length + SCREEN_W * SCREEN_H * 3);
    for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
    for (let i = 0; i < SCREEN_W * SCREEN_H; i++) {
      out[header.length + i * 3] = this.rgb[i * 4];
      out[header.length + i * 3 + 1] = this.rgb[i * 4 + 1];
      out[header.length + i * 3 + 2] = this.rgb[i * 4 + 2];
    }
    return out;
  }
  toAscii(chars = " .:-=+*#%@") {
    const lines = [];
    for (let y = 0; y < SCREEN_H; y += 4) {
      let line = "";
      for (let x = 0; x < SCREEN_W; x += 2) {
        const value = this.pixelAt(x, y);
        line += chars[clamp(Math.floor(value / 16 * chars.length), 0, chars.length - 1)];
      }
      lines.push(line);
    }
    return lines.join("\n");
  }
  checksum() {
    return crc32(this.framebuffer);
  }
  snapshot() {
    return {
      ctrl: this.ctrl, status: this.status, scrollX: this.scrollX,
      scrollY: this.scrollY, scanline: this.scanline,
      scanlineCmp: this.scanlineCmp, bgPaletteMap: this.bgPaletteMap,
      spritePaletteMap: this.spritePaletteMap, windowX: this.windowX,
      windowY: this.windowY, frame: this.frame, dot: this.dot,
      mode: this.mode, palette: this.palette.map((c) => [...c]),
      framebuffer: this.framebuffer.slice(),
    };
  }
  restore(state) {
    Object.assign(this, {
      ctrl: state.ctrl, status: state.status, scrollX: state.scrollX,
      scrollY: state.scrollY, scanline: state.scanline,
      scanlineCmp: state.scanlineCmp, bgPaletteMap: state.bgPaletteMap,
      spritePaletteMap: state.spritePaletteMap, windowX: state.windowX,
      windowY: state.windowY, frame: state.frame, dot: state.dot,
      mode: state.mode,
    });
    this.palette = state.palette.map((c) => [...c]);
    this.framebuffer.set(state.framebuffer);
    this.convertToRgb();
  }
}
export function makeTileFromRows(rows, ink = 3, paper = 0) {
  const pixels = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const row = rows[y] ?? "";
    for (let x = 0; x < 8; x++) {
      pixels[y * 8 + x] = row[x] && row[x] !== "." && row[x] !== " "
        ? ink : paper;
    }
  }
  return pixels;
}
