import { IO_REG } from "./memory.mjs";
export const SCREEN_WIDTH = 240;
export const SCREEN_HEIGHT = 160;
export const TOTAL_SCANLINES = 228;
export const CYCLES_PER_SCANLINE = 1232;
export const HBLANK_START_CYCLE = 960;
export function bgr555ToArgb(color) {
  const r5 = color & 31;
  const g5 = (color >> 5) & 31;
  const b5 = (color >> 10) & 31;
  const r = (r5 << 3) | (r5 >> 2);
  const g = (g5 << 3) | (g5 >> 2);
  const b = (b5 << 3) | (b5 >> 2);
  return (0xff000000 | (r << 16) | (g << 8) | b) >>> 0;
}
export function argbToBgr555(argb) {
  const r = (argb >> 16) & 0xff;
  const g = (argb >> 8) & 0xff;
  const b = argb & 0xff;
  return ((r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10)) & 0x7fff;
}
export function blendColors(top, bottom, eva, evb) {
  const a = Math.min(16, eva);
  const b = Math.min(16, evb);
  const tr = (top >> 16) & 0xff;
  const tg = (top >> 8) & 0xff;
  const tb = top & 0xff;
  const br = (bottom >> 16) & 0xff;
  const bg = (bottom >> 8) & 0xff;
  const bb = bottom & 0xff;
  const r = Math.min(255, Math.floor((tr * a + br * b) / 16));
  const g = Math.min(255, Math.floor((tg * a + bg * b) / 16));
  const bl = Math.min(255, Math.floor((tb * a + bb * b) / 16));
  return (0xff000000 | (r << 16) | (g << 8) | bl) >>> 0;
}
export function brightenColor(color, evy) {
  const amount = Math.min(16, evy);
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const nr = Math.min(255, r + Math.floor(((255 - r) * amount) / 16));
  const ng = Math.min(255, g + Math.floor(((255 - g) * amount) / 16));
  const nb = Math.min(255, b + Math.floor(((255 - b) * amount) / 16));
  return (0xff000000 | (nr << 16) | (ng << 8) | nb) >>> 0;
}
export function darkenColor(color, evy) {
  const amount = Math.min(16, evy);
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const nr = r - Math.floor((r * amount) / 16);
  const ng = g - Math.floor((g * amount) / 16);
  const nb = b - Math.floor((b * amount) / 16);
  return (0xff000000 | (nr << 16) | (ng << 8) | nb) >>> 0;
}
const SPRITE_SIZES = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];
export function spriteDimensions(shape, size) {
  const row = SPRITE_SIZES[shape & 3];
  if (!row) return [8, 8];
  return row[size & 3].slice();
}
export class Ppu {
  constructor(memory) {
    this.memory = memory;
    this.framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.scanline = 0;
    this.cycleInLine = 0;
    this.frameCount = 0;
    this.onVBlank = null;
    this.onHBlank = null;
    this.onVCountMatch = null;
    this.affineRefX = [0, 0];
    this.affineRefY = [0, 0];
    this.inVBlank = false;
    this.inHBlank = false;
  }
  reset() {
    this.framebuffer.fill(0xff000000);
    this.scanline = 0;
    this.cycleInLine = 0;
    this.frameCount = 0;
    this.inVBlank = false;
    this.inHBlank = false;
    this.affineRefX = [0, 0];
    this.affineRefY = [0, 0];
    this.updateDispstat();
  }
  dispcnt() {
    return this.memory.readIo16(IO_REG.DISPCNT);
  }
  mode() {
    return this.dispcnt() & 7;
  }
  forcedBlank() {
    return ((this.dispcnt() >> 7) & 1) === 1;
  }
  bgEnabled(index) {
    return ((this.dispcnt() >> (8 + index)) & 1) === 1;
  }
  objEnabled() {
    return ((this.dispcnt() >> 12) & 1) === 1;
  }
  objMapping1d() {
    return ((this.dispcnt() >> 6) & 1) === 1;
  }
  frameSelect() {
    return (this.dispcnt() >> 4) & 1;
  }
  window0Enabled() {
    return ((this.dispcnt() >> 13) & 1) === 1;
  }
  window1Enabled() {
    return ((this.dispcnt() >> 14) & 1) === 1;
  }
  objWindowEnabled() {
    return ((this.dispcnt() >> 15) & 1) === 1;
  }
  bgControl(index) {
    const addresses = [IO_REG.BG0CNT, IO_REG.BG1CNT, IO_REG.BG2CNT, IO_REG.BG3CNT];
    return this.memory.readIo16(addresses[index]);
  }
  bgPriority(index) {
    return this.bgControl(index) & 3;
  }
  bgCharBlock(index) {
    return (this.bgControl(index) >> 2) & 3;
  }
  bgMosaic(index) {
    return ((this.bgControl(index) >> 6) & 1) === 1;
  }
  bgColorMode8(index) {
    return ((this.bgControl(index) >> 7) & 1) === 1;
  }
  bgScreenBlock(index) {
    return (this.bgControl(index) >> 8) & 31;
  }
  bgAffineWrap(index) {
    return ((this.bgControl(index) >> 13) & 1) === 1;
  }
  bgScreenSize(index) {
    return (this.bgControl(index) >> 14) & 3;
  }
  bgScrollX(index) {
    const addresses = [IO_REG.BG0HOFS, IO_REG.BG1HOFS, IO_REG.BG2HOFS, IO_REG.BG3HOFS];
    return this.memory.readIo16(addresses[index]) & 0x1ff;
  }
  bgScrollY(index) {
    const addresses = [IO_REG.BG0VOFS, IO_REG.BG1VOFS, IO_REG.BG2VOFS, IO_REG.BG3VOFS];
    return this.memory.readIo16(addresses[index]) & 0x1ff;
  }
  paletteColor(index, spritePalette = false) {
    const base = spritePalette ? 0x200 : 0;
    const offset = base + (index & 0xff) * 2;
    const raw = this.memory.palette[offset] | (this.memory.palette[offset + 1] << 8);
    return bgr555ToArgb(raw);
  }
  backdropColor() {
    return this.paletteColor(0, false);
  }
  updateDispstat() {
    let stat = this.memory.readIo16(IO_REG.DISPSTAT);
    stat &= ~0x0007;
    if (this.scanline >= SCREEN_HEIGHT) stat |= 0x0001;
    if (this.inHBlank) stat |= 0x0002;
    const lyc = (stat >> 8) & 0xff;
    if (this.scanline === lyc) stat |= 0x0004;
    this.memory.writeIo16Raw(IO_REG.DISPSTAT, stat);
    this.memory.writeIo16Raw(IO_REG.VCOUNT, this.scanline);
  }
  step(cycles) {
    let remaining = cycles;
    const events = [];
    while (remaining > 0) {
      const untilHBlank = HBLANK_START_CYCLE - this.cycleInLine;
      const untilLineEnd = CYCLES_PER_SCANLINE - this.cycleInLine;
      let chunk;
      if (!this.inHBlank && untilHBlank > 0) {
        chunk = Math.min(remaining, untilHBlank);
      } else {
        chunk = Math.min(remaining, untilLineEnd);
      }
      this.cycleInLine += chunk;
      remaining -= chunk;
      if (this.cycleInLine === HBLANK_START_CYCLE && !this.inHBlank) {
        this.inHBlank = true;
        if (this.scanline < SCREEN_HEIGHT) {
          this.renderScanline(this.scanline);
        }
        events.push({ type: "hblank", scanline: this.scanline });
        if (this.onHBlank) this.onHBlank(this.scanline);
        this.updateDispstat();
      }
      if (this.cycleInLine >= CYCLES_PER_SCANLINE) {
        this.cycleInLine = 0;
        this.inHBlank = false;
        this.scanline++;
        if (this.scanline === SCREEN_HEIGHT) {
          this.inVBlank = true;
          events.push({ type: "vblank", scanline: this.scanline });
          if (this.onVBlank) this.onVBlank();
          this.latchAffineRefs();
        }
        if (this.scanline >= TOTAL_SCANLINES) {
          this.scanline = 0;
          this.inVBlank = false;
          this.frameCount++;
          events.push({ type: "frame", frame: this.frameCount });
          this.latchAffineRefs();
        }
        const stat = this.memory.readIo16(IO_REG.DISPSTAT);
        const lyc = (stat >> 8) & 0xff;
        if (this.scanline === lyc) {
          events.push({ type: "vcount", scanline: this.scanline });
          if (this.onVCountMatch) this.onVCountMatch(this.scanline);
        }
        this.updateDispstat();
      }
      if (chunk === 0) break;
    }
    return events;
  }
  latchAffineRefs() {
    this.affineRefX[0] = this.readSigned32(IO_REG.BG2X);
    this.affineRefY[0] = this.readSigned32(IO_REG.BG2Y);
    this.affineRefX[1] = this.readSigned32(IO_REG.BG3X);
    this.affineRefY[1] = this.readSigned32(IO_REG.BG3Y);
  }
  readSigned32(address) {
    const raw = this.memory.readIo32(address) & 0x0fffffff;
    if (raw & 0x08000000) return raw - 0x10000000;
    return raw;
  }
  affineParams(bgIndex) {
    if (bgIndex === 2) {
      return {
        pa: this.sign16(this.memory.readIo16(IO_REG.BG2PA)),
        pb: this.sign16(this.memory.readIo16(IO_REG.BG2PB)),
        pc: this.sign16(this.memory.readIo16(IO_REG.BG2PC)),
        pd: this.sign16(this.memory.readIo16(IO_REG.BG2PD)),
        refX: this.readSigned32(IO_REG.BG2X),
        refY: this.readSigned32(IO_REG.BG2Y),
      };
    }
    return {
      pa: this.sign16(this.memory.readIo16(IO_REG.BG3PA)),
      pb: this.sign16(this.memory.readIo16(IO_REG.BG3PB)),
      pc: this.sign16(this.memory.readIo16(IO_REG.BG3PC)),
      pd: this.sign16(this.memory.readIo16(IO_REG.BG3PD)),
      refX: this.readSigned32(IO_REG.BG3X),
      refY: this.readSigned32(IO_REG.BG3Y),
    };
  }
  sign16(value) {
    return value & 0x8000 ? value - 0x10000 : value;
  }
  textBgPixel(bgIndex, screenX, screenY) {
    const sizeCode = this.bgScreenSize(bgIndex);
    const widths = [256, 512, 256, 512];
    const heights = [256, 256, 512, 512];
    const width = widths[sizeCode];
    const height = heights[sizeCode];
    let x = (screenX + this.bgScrollX(bgIndex)) % width;
    let y = (screenY + this.bgScrollY(bgIndex)) % height;
    if (this.bgMosaic(bgIndex)) {
      const mosaic = this.memory.readIo16(IO_REG.MOSAIC);
      const mx = (mosaic & 15) + 1;
      const my = ((mosaic >> 4) & 15) + 1;
      x = x - (x % mx);
      y = y - (y % my);
    }
    const tileX = Math.floor(x / 8);
    const tileY = Math.floor(y / 8);
    const screenBlockBase = this.bgScreenBlock(bgIndex) * 0x800;
    let blockOffset = 0;
    if (width === 512 && tileX >= 32) blockOffset += 0x800;
    if (height === 512 && tileY >= 32) blockOffset += width === 512 ? 0x1000 : 0x800;
    const entryOffset = screenBlockBase + blockOffset + ((tileY % 32) * 32 + (tileX % 32)) * 2;
    const entry = this.memory.vram[entryOffset] | (this.memory.vram[entryOffset + 1] << 8);
    const tileNumber = entry & 0x3ff;
    const flipX = ((entry >> 10) & 1) === 1;
    const flipY = ((entry >> 11) & 1) === 1;
    const paletteBank = (entry >> 12) & 15;
    let pixelX = x % 8;
    let pixelY = y % 8;
    if (flipX) pixelX = 7 - pixelX;
    if (flipY) pixelY = 7 - pixelY;
    const charBase = this.bgCharBlock(bgIndex) * 0x4000;
    if (this.bgColorMode8(bgIndex)) {
      const tileOffset = charBase + tileNumber * 64 + pixelY * 8 + pixelX;
      const colorIndex = this.memory.vram[tileOffset & 0x17fff];
      if (colorIndex === 0) return null;
      return { color: this.paletteColor(colorIndex, false), index: colorIndex };
    }
    const tileOffset = charBase + tileNumber * 32 + pixelY * 4 + Math.floor(pixelX / 2);
    const packed = this.memory.vram[tileOffset & 0x17fff];
    const nibble = pixelX % 2 === 0 ? packed & 15 : (packed >> 4) & 15;
    if (nibble === 0) return null;
    const colorIndex = paletteBank * 16 + nibble;
    return { color: this.paletteColor(colorIndex, false), index: colorIndex };
  }
  affineBgPixel(bgIndex, screenX, screenY) {
    const params = this.affineParams(bgIndex);
    const sizeCode = this.bgScreenSize(bgIndex);
    const sizes = [128, 256, 512, 1024];
    const size = sizes[sizeCode];
    const tilesPerRow = size / 8;
    let textureX = Math.floor((params.refX + params.pa * screenX + params.pb * screenY) / 256);
    let textureY = Math.floor((params.refY + params.pc * screenX + params.pd * screenY) / 256);
    if (this.bgAffineWrap(bgIndex)) {
      textureX = ((textureX % size) + size) % size;
      textureY = ((textureY % size) + size) % size;
    } else {
      if (textureX < 0 || textureY < 0 || textureX >= size || textureY >= size) return null;
    }
    const tileX = Math.floor(textureX / 8);
    const tileY = Math.floor(textureY / 8);
    const screenBase = this.bgScreenBlock(bgIndex) * 0x800;
    const tileNumber = this.memory.vram[screenBase + tileY * tilesPerRow + tileX];
    const charBase = this.bgCharBlock(bgIndex) * 0x4000;
    const pixelX = textureX % 8;
    const pixelY = textureY % 8;
    const tileOffset = charBase + tileNumber * 64 + pixelY * 8 + pixelX;
    const colorIndex = this.memory.vram[tileOffset & 0x17fff];
    if (colorIndex === 0) return null;
    return { color: this.paletteColor(colorIndex, false), index: colorIndex };
  }
  bitmapPixel(screenX, screenY) {
    const mode = this.mode();
    if (mode === 3) {
      if (!this.bgEnabled(2)) return null;
      const offset = (screenY * SCREEN_WIDTH + screenX) * 2;
      const raw = this.memory.vram[offset] | (this.memory.vram[offset + 1] << 8);
      return { color: bgr555ToArgb(raw), index: 1 };
    }
    if (mode === 4) {
      if (!this.bgEnabled(2)) return null;
      const base = this.frameSelect() ? 0xa000 : 0;
      const offset = base + screenY * SCREEN_WIDTH + screenX;
      const colorIndex = this.memory.vram[offset];
      if (colorIndex === 0) return null;
      return { color: this.paletteColor(colorIndex, false), index: colorIndex };
    }
    if (mode === 5) {
      if (!this.bgEnabled(2)) return null;
      if (screenX >= 160 || screenY >= 128) return null;
      const base = this.frameSelect() ? 0xa000 : 0;
      const offset = base + (screenY * 160 + screenX) * 2;
      const raw = this.memory.vram[offset] | (this.memory.vram[offset + 1] << 8);
      return { color: bgr555ToArgb(raw), index: 1 };
    }
    return null;
  }
  bgLayerPixel(bgIndex, screenX, screenY) {
    const mode = this.mode();
    if (mode >= 3) {
      if (bgIndex !== 2) return null;
      return this.bitmapPixel(screenX, screenY);
    }
    if (mode === 0) {
      return this.textBgPixel(bgIndex, screenX, screenY);
    }
    if (mode === 1) {
      if (bgIndex === 3) return null;
      if (bgIndex === 2) return this.affineBgPixel(bgIndex, screenX, screenY);
      return this.textBgPixel(bgIndex, screenX, screenY);
    }
    if (mode === 2) {
      if (bgIndex < 2) return null;
      return this.affineBgPixel(bgIndex, screenX, screenY);
    }
    return null;
  }
  readOamEntry(index) {
    const offset = index * 8;
    const attr0 = this.memory.oam[offset] | (this.memory.oam[offset + 1] << 8);
    const attr1 = this.memory.oam[offset + 2] | (this.memory.oam[offset + 3] << 8);
    const attr2 = this.memory.oam[offset + 4] | (this.memory.oam[offset + 5] << 8);
    return { attr0, attr1, attr2 };
  }
  spriteAffineParams(group) {
    const base = group * 32;
    const read = (slot) => {
      const offset = base + slot * 8 + 6;
      const raw = this.memory.oam[offset] | (this.memory.oam[offset + 1] << 8);
      return this.sign16(raw);
    };
    return { pa: read(0), pb: read(1), pc: read(2), pd: read(3) };
  }
  spritePixelAt(entry, index, screenX, screenY) {
    const attr0 = entry.attr0;
    const attr1 = entry.attr1;
    const attr2 = entry.attr2;
    const y = attr0 & 0xff;
    const affine = ((attr0 >> 8) & 1) === 1;
    const doubleSize = ((attr0 >> 9) & 1) === 1;
    const objMode = (attr0 >> 10) & 3;
    const mosaic = ((attr0 >> 12) & 1) === 1;
    const color8 = ((attr0 >> 13) & 1) === 1;
    const shape = (attr0 >> 14) & 3;
    if (shape === 3) return null;
    if (!affine && doubleSize) return null;
    const xRaw = attr1 & 0x1ff;
    const x = xRaw >= 256 ? xRaw - 512 : xRaw;
    const sizeCode = (attr1 >> 14) & 3;
    const dims = spriteDimensions(shape, sizeCode);
    const width = dims[0];
    const height = dims[1];
    const drawWidth = affine && doubleSize ? width * 2 : width;
    const drawHeight = affine && doubleSize ? height * 2 : height;
    let localX = screenX - x;
    let localY = screenY - ((y >= 160 && y < 256) ? y - 256 : y);
    if (localX < 0 || localY < 0 || localX >= drawWidth || localY >= drawHeight) return null;
    let texX;
    let texY;
    if (affine) {
      const group = (attr1 >> 9) & 31;
      const params = this.spriteAffineParams(group);
      const centerX = drawWidth / 2;
      const centerY = drawHeight / 2;
      const dx = localX - centerX;
      const dy = localY - centerY;
      texX = Math.floor((params.pa * dx + params.pb * dy) / 256) + width / 2;
      texY = Math.floor((params.pc * dx + params.pd * dy) / 256) + height / 2;
      if (texX < 0 || texY < 0 || texX >= width || texY >= height) return null;
    } else {
      texX = localX;
      texY = localY;
      if ((attr1 >> 12) & 1) texX = width - 1 - texX;
      if ((attr1 >> 13) & 1) texY = height - 1 - texY;
    }
    if (mosaic) {
      const mosaicReg = this.memory.readIo16(IO_REG.MOSAIC);
      const mx = ((mosaicReg >> 8) & 15) + 1;
      const my = ((mosaicReg >> 12) & 15) + 1;
      texX = texX - (texX % mx);
      texY = texY - (texY % my);
    }
    const tileNumber = attr2 & 0x3ff;
    const priority = (attr2 >> 10) & 3;
    const paletteBank = (attr2 >> 12) & 15;
    const tileX = Math.floor(texX / 8);
    const tileY = Math.floor(texY / 8);
    const pixelX = texX % 8;
    const pixelY = texY % 8;
    const mode = this.mode();
    const objBase = mode >= 3 ? 0x14000 : 0x10000;
    let tileIndex;
    if (this.objMapping1d()) {
      const tilesWide = width / 8;
      const stride = color8 ? 2 : 1;
      tileIndex = tileNumber + (tileY * tilesWide + tileX) * stride;
    } else {
      const stride = color8 ? 2 : 1;
      tileIndex = tileNumber + tileY * 32 + tileX * stride;
    }
    if (color8) {
      const offset = objBase + tileIndex * 32 + pixelY * 8 + pixelX;
      const colorIndex = this.memory.vram[offset & 0x17fff];
      if (colorIndex === 0) return null;
      return {
        color: this.paletteColor(colorIndex, true),
        index: colorIndex,
        priority,
        objMode,
        spriteIndex: index,
      };
    }
    const offset = objBase + tileIndex * 32 + pixelY * 4 + Math.floor(pixelX / 2);
    const packed = this.memory.vram[offset & 0x17fff];
    const nibble = pixelX % 2 === 0 ? packed & 15 : (packed >> 4) & 15;
    if (nibble === 0) return null;
    const colorIndex = paletteBank * 16 + nibble;
    return {
      color: this.paletteColor(colorIndex, true),
      index: colorIndex,
      priority,
      objMode,
      spriteIndex: index,
    };
  }
  windowMaskAt(screenX, screenY, objWindowPixel) {
    const anyWindow = this.window0Enabled() || this.window1Enabled() || this.objWindowEnabled();
    if (!anyWindow) return 0x3f;
    const winin = this.memory.readIo16(IO_REG.WININ);
    const winout = this.memory.readIo16(IO_REG.WINOUT);
    if (this.window0Enabled() && this.insideWindow(0, screenX, screenY)) {
      return winin & 0x3f;
    }
    if (this.window1Enabled() && this.insideWindow(1, screenX, screenY)) {
      return (winin >> 8) & 0x3f;
    }
    if (this.objWindowEnabled() && objWindowPixel) {
      return (winout >> 8) & 0x3f;
    }
    return winout & 0x3f;
  }
  insideWindow(which, screenX, screenY) {
    const hReg = which === 0 ? IO_REG.WIN0H : IO_REG.WIN1H;
    const vReg = which === 0 ? IO_REG.WIN0V : IO_REG.WIN1V;
    const h = this.memory.readIo16(hReg);
    const v = this.memory.readIo16(vReg);
    const x1 = (h >> 8) & 0xff;
    const x2 = h & 0xff;
    const y1 = (v >> 8) & 0xff;
    const y2 = v & 0xff;
    const insideX = x1 <= x2 ? screenX >= x1 && screenX < x2 : screenX >= x1 || screenX < x2;
    const insideY = y1 <= y2 ? screenY >= y1 && screenY < y2 : screenY >= y1 || screenY < y2;
    return insideX && insideY;
  }
  renderScanline(y) {
    if (y < 0 || y >= SCREEN_HEIGHT) return;
    const rowBase = y * SCREEN_WIDTH;
    if (this.forcedBlank()) {
      for (let x = 0; x < SCREEN_WIDTH; x++) {
        this.framebuffer[rowBase + x] = 0xffffffff;
      }
      return;
    }
    const sprites = [];
    if (this.objEnabled()) {
      for (let i = 0; i < 128; i++) {
        sprites.push(this.readOamEntry(i));
      }
    }
    const bldcnt = this.memory.readIo16(IO_REG.BLDCNT);
    const blendMode = (bldcnt >> 6) & 3;
    const firstTargets = bldcnt & 0x3f;
    const secondTargets = (bldcnt >> 8) & 0x3f;
    const bldalpha = this.memory.readIo16(IO_REG.BLDALPHA);
    const eva = bldalpha & 31;
    const evb = (bldalpha >> 8) & 31;
    const evy = this.memory.readIo16(IO_REG.BLDY) & 31;
    for (let x = 0; x < SCREEN_WIDTH; x++) {
      const candidates = [];
      let objWindowPixel = false;
      let bestSprite = null;
      for (let i = 0; i < sprites.length; i++) {
        const pixel = this.spritePixelAt(sprites[i], i, x, y);
        if (!pixel) continue;
        if (pixel.objMode === 2) {
          objWindowPixel = true;
          continue;
        }
        if (pixel.objMode === 3) continue;
        if (!bestSprite) {
          bestSprite = pixel;
        } else if (pixel.priority < bestSprite.priority) {
          bestSprite = pixel;
        }
      }
      const mask = this.windowMaskAt(x, y, objWindowPixel);
      const effectsEnabled = ((mask >> 5) & 1) === 1;
      for (let bg = 0; bg < 4; bg++) {
        if (!this.bgEnabled(bg)) continue;
        if (!((mask >> bg) & 1)) continue;
        const pixel = this.bgLayerPixel(bg, x, y);
        if (!pixel) continue;
        candidates.push({
          color: pixel.color,
          priority: this.bgPriority(bg),
          order: bg + 1,
          layerBit: 1 << bg,
          semiTransparent: false,
        });
      }
      if (bestSprite && ((mask >> 4) & 1)) {
        candidates.push({
          color: bestSprite.color,
          priority: bestSprite.priority,
          order: 0,
          layerBit: 1 << 4,
          semiTransparent: bestSprite.objMode === 1,
        });
      }
      candidates.push({
        color: this.backdropColor(),
        priority: 4,
        order: 9,
        layerBit: 1 << 5,
        semiTransparent: false,
      });
      candidates.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.order - b.order;
      });
      const top = candidates[0];
      const second = candidates[1] || top;
      let output = top.color;
      const wantsBlend = top.semiTransparent || (blendMode === 1 && (firstTargets & top.layerBit) && (secondTargets & second.layerBit));
      if (effectsEnabled && wantsBlend && second !== top) {
        output = blendColors(top.color, second.color, eva, evb);
      } else if (effectsEnabled && blendMode === 2 && (firstTargets & top.layerBit)) {
        output = brightenColor(top.color, evy);
      } else if (effectsEnabled && blendMode === 3 && (firstTargets & top.layerBit)) {
        output = darkenColor(top.color, evy);
      }
      this.framebuffer[rowBase + x] = output >>> 0;
    }
  }
  renderFrame() {
    for (let y = 0; y < SCREEN_HEIGHT; y++) {
      this.renderScanline(y);
    }
    return this.framebuffer;
  }
  pixelAt(x, y) {
    if (x < 0 || x >= SCREEN_WIDTH || y < 0 || y >= SCREEN_HEIGHT) return 0;
    return this.framebuffer[y * SCREEN_WIDTH + x] >>> 0;
  }
  snapshot() {
    return {
      scanline: this.scanline,
      cycleInLine: this.cycleInLine,
      frameCount: this.frameCount,
      framebuffer: new Uint32Array(this.framebuffer),
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.scanline = snapshot.scanline || 0;
    this.cycleInLine = snapshot.cycleInLine || 0;
    this.frameCount = snapshot.frameCount || 0;
    if (snapshot.framebuffer) {
      this.framebuffer.set(snapshot.framebuffer.subarray(0, this.framebuffer.length));
    }
    this.inVBlank = this.scanline >= SCREEN_HEIGHT;
    this.inHBlank = this.cycleInLine >= HBLANK_START_CYCLE;
    this.updateDispstat();
    return true;
  }
}
