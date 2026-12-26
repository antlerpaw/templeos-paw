import { blendRgb555, brightnessScale, clamp, rgb555ToRgba32 } from "./util.mjs";
export const SCREEN_WIDTH = 256;
export const SCREEN_HEIGHT = 224;
export const TOTAL_SCANLINES = 262;
export const VBLANK_SCANLINE = 225;
export const BG_MODE_BPP = Object.freeze([
  Object.freeze([2, 2, 2, 2]),
  Object.freeze([4, 4, 2, 0]),
  Object.freeze([4, 4, 0, 0]),
  Object.freeze([8, 4, 0, 0]),
  Object.freeze([8, 2, 0, 0]),
  Object.freeze([4, 2, 0, 0]),
  Object.freeze([4, 0, 0, 0]),
  Object.freeze([8, 0, 0, 0]),
]);
export const BG_PRIORITY_ORDER = Object.freeze({
  0: [0, 1, 2, 3],
  1: [0, 1, 2],
  2: [0, 1],
  3: [0, 1],
  4: [0, 1],
  5: [0, 1],
  6: [0],
  7: [0, 1],
});
export const SPRITE_SIZES = Object.freeze([
  [8, 16], [8, 32], [8, 64], [16, 32],
  [16, 64], [32, 64], [16, 32], [16, 32],
]);
export function tileBytesForBpp(bpp) {
  return bpp * 8;
}
export function decodeTileRow(vram, tileAddress, row, bpp) {
  const pixels = new Uint8Array(8);
  const base = tileAddress & 0x7fff;
  const planes = [];
  for (let plane = 0; plane < bpp; plane++) {
    const pair = plane >> 1;
    const offset = base + pair * 16 + row * 2 + (plane & 1);
    planes.push(vram[offset & 0x7fff]);
  }
  for (let x = 0; x < 8; x++) {
    const shift = 7 - x;
    let value = 0;
    for (let plane = 0; plane < bpp; plane++) {
      value |= ((planes[plane] >> shift) & 1) << plane;
    }
    pixels[x] = value;
  }
  return pixels;
}
export function decodeTile(vram, tileAddress, bpp) {
  const rows = [];
  for (let row = 0; row < 8; row++) rows.push(decodeTileRow(vram, tileAddress, row, bpp));
  return rows;
}
export function encodeTileRow(pixels, bpp) {
  const bytes = new Uint8Array(bpp);
  for (let plane = 0; plane < bpp; plane++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) {
      if (pixels[x] & (1 << plane)) byte |= 1 << (7 - x);
    }
    bytes[plane] = byte;
  }
  return bytes;
}
export function writeTileRow(vram, tileAddress, row, pixels, bpp) {
  const encoded = encodeTileRow(pixels, bpp);
  for (let plane = 0; plane < bpp; plane++) {
    const pair = plane >> 1;
    const offset = (tileAddress + pair * 16 + row * 2 + (plane & 1)) & 0x7fff;
    vram[offset] = encoded[plane];
  }
}
export class Ppu {
  constructor() {
    this.vram = new Uint8Array(0x10000);
    this.cgram = new Uint16Array(256);
    this.oam = new Uint8Array(544);
    this.framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.priorityBuffer = new Int16Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.registers = new Uint8Array(0x40);
    this.reset();
  }
  reset() {
    this.vram.fill(0);
    this.cgram.fill(0);
    this.oam.fill(0);
    this.framebuffer.fill(0xff000000);
    this.priorityBuffer.fill(-1);
    this.registers.fill(0);
    this.forcedBlank = true;
    this.brightness = 0;
    this.bgMode = 0;
    this.bg3Priority = false;
    this.mosaic = 0;
    this.mosaicBgs = 0;
    this.bgTilemapBase = [0, 0, 0, 0];
    this.bgTilemapSize = [0, 0, 0, 0];
    this.bgCharBase = [0, 0, 0, 0];
    this.bgTileSize16 = [false, false, false, false];
    this.scrollX = [0, 0, 0, 0];
    this.scrollY = [0, 0, 0, 0];
    this.scrollLatch = [0, 0, 0, 0];
    this.scrollToggle = [false, false, false, false];
    this.mainScreen = 0;
    this.subScreen = 0;
    this.windowMaskMain = 0;
    this.windowMaskSub = 0;
    this.window1Left = 0;
    this.window1Right = 255;
    this.window2Left = 0;
    this.window2Right = 255;
    this.windowLogic = [0, 0, 0, 0, 0];
    this.colorMathControl = 0;
    this.colorMathEnable = 0;
    this.fixedColor = 0;
    this.mode7Matrix = [0x0100, 0, 0, 0x0100];
    this.mode7CenterX = 0;
    this.mode7CenterY = 0;
    this.mode7Latch = 0;
    this.mode7Toggle = false;
    this.vramAddress = 0;
    this.vramIncrement = 1;
    this.vramIncrementOnHigh = false;
    this.vramRemap = 0;
    this.vramReadBuffer = 0;
    this.cgramAddress = 0;
    this.cgramLatch = 0;
    this.cgramToggle = false;
    this.oamAddress = 0;
    this.oamLatch = 0;
    this.oamPriorityRotation = false;
    this.spriteSizeSelect = 0;
    this.spriteNameBase = 0;
    this.spriteNameSelect = 0;
    this.scanline = 0;
    this.dot = 0;
    this.frame = 0;
    this.inVblank = false;
    this.inHblank = false;
    this.nmiFlag = false;
    this.spriteOverflow = false;
    this.spriteRangeOver = false;
    this.interlace = false;
    this.overscan = false;
    this.hires = false;
    this.pseudoHires = false;
    this.extSync = false;
    this.displayHeight = SCREEN_HEIGHT;
    this.openBus = 0;
  }
  writeRegister(addr, value) {
    const reg = addr & 0xff;
    const v = value & 0xff;
    this.openBus = v;
    if (reg >= 0x00 && reg <= 0x33) this.registers[reg] = v;
    switch (reg) {
      case 0x00:
        this.forcedBlank = (v & 0x80) !== 0;
        this.brightness = v & 0x0f;
        break;
      case 0x01:
        this.spriteSizeSelect = (v >> 5) & 7;
        this.spriteNameSelect = (v >> 3) & 3;
        this.spriteNameBase = (v & 7) << 13;
        break;
      case 0x02:
        this.oamAddress = (this.oamAddress & 0x100) | v;
        break;
      case 0x03:
        this.oamAddress = (this.oamAddress & 0xff) | ((v & 1) << 8);
        this.oamPriorityRotation = (v & 0x80) !== 0;
        break;
      case 0x04:
        this.writeOam(v);
        break;
      case 0x05:
        this.bgMode = v & 7;
        this.bg3Priority = (v & 8) !== 0;
        for (let i = 0; i < 4; i++) this.bgTileSize16[i] = (v & (0x10 << i)) !== 0;
        break;
      case 0x06:
        this.mosaic = (v >> 4) & 0x0f;
        this.mosaicBgs = v & 0x0f;
        break;
      case 0x07:
      case 0x08:
      case 0x09:
      case 0x0a: {
        const bg = reg - 0x07;
        this.bgTilemapBase[bg] = (v & 0xfc) << 8;
        this.bgTilemapSize[bg] = v & 3;
        break;
      }
      case 0x0b:
        this.bgCharBase[0] = (v & 0x0f) << 12;
        this.bgCharBase[1] = ((v >> 4) & 0x0f) << 12;
        break;
      case 0x0c:
        this.bgCharBase[2] = (v & 0x0f) << 12;
        this.bgCharBase[3] = ((v >> 4) & 0x0f) << 12;
        break;
      case 0x0d:
      case 0x0e:
      case 0x0f:
      case 0x10:
      case 0x11:
      case 0x12:
      case 0x13:
      case 0x14:
        this.writeScroll(reg - 0x0d, v);
        break;
      case 0x15:
        this.vramIncrementOnHigh = (v & 0x80) !== 0;
        this.vramRemap = (v >> 2) & 3;
        this.vramIncrement = [1, 32, 128, 128][v & 3];
        break;
      case 0x16:
        this.vramAddress = (this.vramAddress & 0xff00) | v;
        this.prefetchVram();
        break;
      case 0x17:
        this.vramAddress = (this.vramAddress & 0x00ff) | ((v & 0x7f) << 8);
        this.prefetchVram();
        break;
      case 0x18:
        this.writeVramLow(v);
        break;
      case 0x19:
        this.writeVramHigh(v);
        break;
      case 0x1a:
        this.mode7Repeat = v & 0xc0;
        this.mode7FlipX = (v & 1) !== 0;
        this.mode7FlipY = (v & 2) !== 0;
        break;
      case 0x1b:
      case 0x1c:
      case 0x1d:
      case 0x1e:
        this.writeMode7Matrix(reg - 0x1b, v);
        break;
      case 0x1f:
        this.mode7CenterX = this.writeMode7Center(this.mode7CenterX, v);
        break;
      case 0x20:
        this.mode7CenterY = this.writeMode7Center(this.mode7CenterY, v);
        break;
      case 0x21:
        this.cgramAddress = v;
        this.cgramToggle = false;
        break;
      case 0x22:
        this.writeCgram(v);
        break;
      case 0x23:
        this.windowLogic[0] = v & 0x0f;
        this.windowLogic[1] = (v >> 4) & 0x0f;
        break;
      case 0x24:
        this.windowLogic[2] = v & 0x0f;
        this.windowLogic[3] = (v >> 4) & 0x0f;
        break;
      case 0x25:
        this.windowLogic[4] = v & 0x0f;
        break;
      case 0x26:
        this.window1Left = v;
        break;
      case 0x27:
        this.window1Right = v;
        break;
      case 0x28:
        this.window2Left = v;
        break;
      case 0x29:
        this.window2Right = v;
        break;
      case 0x2a:
        this.windowMaskMain = v;
        break;
      case 0x2b:
        this.windowMaskSub = v;
        break;
      case 0x2c:
        this.mainScreen = v;
        break;
      case 0x2d:
        this.subScreen = v;
        break;
      case 0x2e:
        this.windowMaskMain = v;
        break;
      case 0x2f:
        this.windowMaskSub = v;
        break;
      case 0x30:
        this.colorMathControl = v;
        break;
      case 0x31:
        this.colorMathEnable = v;
        break;
      case 0x32:
        this.writeFixedColor(v);
        break;
      case 0x33:
        this.interlace = (v & 1) !== 0;
        this.overscan = (v & 4) !== 0;
        this.displayHeight = this.overscan ? 239 : 224;
        this.pseudoHires = (v & 8) !== 0;
        this.extSync = (v & 0x40) !== 0;
        break;
      default:
        break;
    }
  }
  writeScroll(index, value) {
    const bg = index >> 1;
    const isY = (index & 1) === 1;
    if (!this.scrollToggle[index]) {
      this.scrollLatch[index] = value;
      this.scrollToggle[index] = true;
    } else {
      const combined = ((value & 3) << 8) | this.scrollLatch[index];
      if (isY) this.scrollY[bg] = combined & 0x3ff;
      else this.scrollX[bg] = combined & 0x3ff;
      this.scrollToggle[index] = false;
    }
    if (this.bgMode === 7 && bg === 0) {
      if (isY) this.mode7ScrollY = value;
      else this.mode7ScrollX = value;
    }
  }
  setScroll(bg, x, y) {
    this.scrollX[bg] = x & 0x3ff;
    this.scrollY[bg] = y & 0x3ff;
  }
  writeMode7Matrix(index, value) {
    if (!this.mode7Toggle) {
      this.mode7Latch = value;
      this.mode7Toggle = true;
    } else {
      let combined = (value << 8) | this.mode7Latch;
      if (combined & 0x8000) combined -= 0x10000;
      this.mode7Matrix[index] = combined;
      this.mode7Toggle = false;
    }
  }
  writeMode7Center(current, value) {
    if (!this.mode7Toggle) {
      this.mode7Latch = value;
      this.mode7Toggle = true;
      return current;
    }
    let combined = ((value & 0x1f) << 8) | this.mode7Latch;
    if (combined & 0x1000) combined -= 0x2000;
    this.mode7Toggle = false;
    return combined;
  }
  writeFixedColor(value) {
    const intensity = value & 0x1f;
    if (value & 0x20) this.fixedColor = (this.fixedColor & ~0x001f) | intensity;
    if (value & 0x40) this.fixedColor = (this.fixedColor & ~0x03e0) | (intensity << 5);
    if (value & 0x80) this.fixedColor = (this.fixedColor & ~0x7c00) | (intensity << 10);
  }
  remapVramAddress(address) {
    let addr = address & 0x7fff;
    if (this.vramRemap === 1) addr = (addr & 0x7f00) | ((addr & 0xe0) >> 5) | ((addr & 0x1f) << 3);
    else if (this.vramRemap === 2) addr = (addr & 0x7e00) | ((addr & 0xc0) >> 6) | ((addr & 0x3f) << 2);
    else if (this.vramRemap === 3) addr = (addr & 0x7c00) | ((addr & 0x80) >> 7) | ((addr & 0x7f) << 1);
    return addr & 0x7fff;
  }
  prefetchVram() {
    const addr = this.remapVramAddress(this.vramAddress) * 2;
    this.vramReadBuffer = this.vram[addr] | (this.vram[addr + 1] << 8);
  }
  advanceVramAddress() {
    this.vramAddress = (this.vramAddress + this.vramIncrement) & 0x7fff;
  }
  writeVramLow(value) {
    const addr = this.remapVramAddress(this.vramAddress) * 2;
    this.vram[addr] = value;
    if (!this.vramIncrementOnHigh) this.advanceVramAddress();
  }
  writeVramHigh(value) {
    const addr = this.remapVramAddress(this.vramAddress) * 2 + 1;
    this.vram[addr] = value;
    if (this.vramIncrementOnHigh) this.advanceVramAddress();
  }
  readVramLow() {
    const result = this.vramReadBuffer & 0xff;
    if (!this.vramIncrementOnHigh) {
      this.advanceVramAddress();
      this.prefetchVram();
    }
    return result;
  }
  readVramHigh() {
    const result = (this.vramReadBuffer >> 8) & 0xff;
    if (this.vramIncrementOnHigh) {
      this.advanceVramAddress();
      this.prefetchVram();
    }
    return result;
  }
  writeCgram(value) {
    if (!this.cgramToggle) {
      this.cgramLatch = value;
      this.cgramToggle = true;
    } else {
      this.cgram[this.cgramAddress] = ((value & 0x7f) << 8) | this.cgramLatch;
      this.cgramAddress = (this.cgramAddress + 1) & 0xff;
      this.cgramToggle = false;
    }
  }
  readCgram() {
    const color = this.cgram[this.cgramAddress];
    if (!this.cgramToggle) {
      this.cgramToggle = true;
      return color & 0xff;
    }
    this.cgramToggle = false;
    this.cgramAddress = (this.cgramAddress + 1) & 0xff;
    return (color >> 8) & 0x7f;
  }
  setPaletteColor(index, color) {
    this.cgram[index & 0xff] = color & 0x7fff;
  }
  getPaletteColor(index) {
    return this.cgram[index & 0xff];
  }
  writeOam(value) {
    const addr = this.oamAddress & 0x1ff;
    if (addr < 0x200 && (addr & 1) === 0) {
      this.oamLatch = value;
    } else if (addr < 0x200) {
      this.oam[addr - 1] = this.oamLatch;
      this.oam[addr] = value;
    } else {
      this.oam[addr] = value;
    }
    this.oamAddress = (this.oamAddress + 1) & 0x1ff;
  }
  readOam() {
    const value = this.oam[this.oamAddress & 0x1ff];
    this.oamAddress = (this.oamAddress + 1) & 0x1ff;
    return value;
  }
  setSprite(index, sprite) {
    const base = (index & 127) * 4;
    this.oam[base] = sprite.x & 0xff;
    this.oam[base + 1] = sprite.y & 0xff;
    this.oam[base + 2] = sprite.tile & 0xff;
    let attr = 0;
    attr |= (sprite.palette & 7) << 1;
    attr |= (sprite.priority & 3) << 4;
    if (sprite.flipX) attr |= 0x40;
    if (sprite.flipY) attr |= 0x80;
    if (sprite.tile & 0x100) attr |= 1;
    this.oam[base + 3] = attr;
    const highIndex = 512 + ((index & 127) >> 2);
    const shift = ((index & 3) * 2);
    let high = this.oam[highIndex] & ~(3 << shift);
    if (sprite.x & 0x100) high |= 1 << shift;
    if (sprite.large) high |= 2 << shift;
    this.oam[highIndex] = high;
  }
  getSprite(index) {
    const i = index & 127;
    const base = i * 4;
    const high = this.oam[512 + (i >> 2)];
    const shift = (i & 3) * 2;
    const attr = this.oam[base + 3];
    return {
      index: i,
      x: this.oam[base] | (((high >> shift) & 1) << 8),
      y: this.oam[base + 1],
      tile: this.oam[base + 2] | ((attr & 1) << 8),
      palette: (attr >> 1) & 7,
      priority: (attr >> 4) & 3,
      flipX: (attr & 0x40) !== 0,
      flipY: (attr & 0x80) !== 0,
      large: ((high >> shift) & 2) !== 0,
    };
  }
  spriteDimensions(large) {
    const pair = SPRITE_SIZES[this.spriteSizeSelect];
    const size = large ? pair[1] : pair[0];
    return { width: size, height: size };
  }
  readRegister(addr) {
    const reg = addr & 0xff;
    switch (reg) {
      case 0x34:
        return this.openBus;
      case 0x35:
        return this.openBus;
      case 0x36:
        return this.openBus;
      case 0x37:
        return this.openBus;
      case 0x38:
        return this.readOam();
      case 0x39:
        return this.readVramLow();
      case 0x3a:
        return this.readVramHigh();
      case 0x3b:
        return this.readCgram();
      case 0x3c:
        return (this.inHblank ? 0x40 : 0) | (this.inVblank ? 0x80 : 0) | (this.openBus & 0x3f);
      case 0x3d: {
        let value = 0x01;
        if (this.spriteRangeOver) value |= 0x40;
        if (this.spriteOverflow) value |= 0x80;
        if (this.interlace) value |= 0x02;
        return value;
      }
      case 0x3e:
        return 0x01;
      case 0x3f:
        return 0x03;
      default:
        return this.openBus;
    }
  }
  bgBpp(bg) {
    return BG_MODE_BPP[this.bgMode][bg] ?? 0;
  }
  tilemapDimensions(bg) {
    const size = this.bgTilemapSize[bg];
    return {
      widthTiles: size & 1 ? 64 : 32,
      heightTiles: size & 2 ? 64 : 32,
    };
  }
  tilemapEntry(bg, tileX, tileY) {
    const dims = this.tilemapDimensions(bg);
    const wrappedX = ((tileX % dims.widthTiles) + dims.widthTiles) % dims.widthTiles;
    const wrappedY = ((tileY % dims.heightTiles) + dims.heightTiles) % dims.heightTiles;
    const screenX = wrappedX >= 32 ? 1 : 0;
    const screenY = wrappedY >= 32 ? 1 : 0;
    let screenIndex = 0;
    if (dims.widthTiles === 64 && dims.heightTiles === 64) screenIndex = screenX + screenY * 2;
    else if (dims.widthTiles === 64) screenIndex = screenX;
    else if (dims.heightTiles === 64) screenIndex = screenY;
    const localX = wrappedX & 31;
    const localY = wrappedY & 31;
    const wordAddress = this.bgTilemapBase[bg] + screenIndex * 0x400 + localY * 32 + localX;
    const byteAddress = (wordAddress & 0x7fff) * 2;
    return this.vram[byteAddress] | (this.vram[byteAddress + 1] << 8);
  }
  bgPixel(bg, screenX, screenY) {
    const bpp = this.bgBpp(bg);
    if (bpp === 0) return null;
    let sourceX = screenX + this.scrollX[bg];
    let sourceY = screenY + this.scrollY[bg];
    if (this.mosaic > 0 && (this.mosaicBgs & (1 << bg))) {
      const block = this.mosaic + 1;
      sourceX = Math.floor(sourceX / block) * block;
      sourceY = Math.floor(sourceY / block) * block;
    }
    const tileSize = this.bgTileSize16[bg] ? 16 : 8;
    const tileX = Math.floor(sourceX / tileSize);
    const tileY = Math.floor(sourceY / tileSize);
    const entry = this.tilemapEntry(bg, tileX, tileY);
    let tileIndex = entry & 0x3ff;
    const palette = (entry >> 10) & 7;
    const priority = (entry >> 13) & 1;
    const flipX = (entry & 0x4000) !== 0;
    const flipY = (entry & 0x8000) !== 0;
    let pixelX = sourceX % tileSize;
    let pixelY = sourceY % tileSize;
    if (flipX) pixelX = tileSize - 1 - pixelX;
    if (flipY) pixelY = tileSize - 1 - pixelY;
    if (tileSize === 16) {
      const subX = pixelX >= 8 ? 1 : 0;
      const subY = pixelY >= 8 ? 16 : 0;
      tileIndex = (tileIndex & ~0x11) | subX | subY;
      pixelX &= 7;
      pixelY &= 7;
    }
    const tileAddress = (this.bgCharBase[bg] + tileIndex * tileBytesForBpp(bpp)) & 0xffff;
    const rowPixels = decodeTileRow(this.vram, tileAddress, pixelY, bpp);
    const colorIndex = rowPixels[pixelX];
    if (colorIndex === 0) return null;
    let paletteIndex;
    if (bpp === 2) paletteIndex = palette * 4 + colorIndex;
    else if (bpp === 4) paletteIndex = palette * 16 + colorIndex;
    else paletteIndex = colorIndex;
    return { paletteIndex, colorIndex, priority, bg, tileIndex, palette };
  }
  mode7Pixel(screenX, screenY) {
    const [a, b, c, d] = this.mode7Matrix;
    const centerX = this.mode7CenterX;
    const centerY = this.mode7CenterY;
    const relX = screenX - 128;
    const relY = screenY - 112;
    let sourceX = Math.floor((a * relX + b * relY) / 256) + centerX + (this.scrollX[0] & 0xff);
    let sourceY = Math.floor((c * relX + d * relY) / 256) + centerY + (this.scrollY[0] & 0xff);
    if (this.mode7FlipX) sourceX = 1023 - sourceX;
    if (this.mode7FlipY) sourceY = 1023 - sourceY;
    const repeat = this.mode7Repeat ?? 0;
    if ((sourceX < 0 || sourceX >= 1024 || sourceY < 0 || sourceY >= 1024) && repeat === 0xc0) return null;
    sourceX = ((sourceX % 1024) + 1024) % 1024;
    sourceY = ((sourceY % 1024) + 1024) % 1024;
    const tileX = sourceX >> 3;
    const tileY = sourceY >> 3;
    const tileIndex = this.vram[(tileY * 128 + tileX) * 2] ?? 0;
    const pixelX = sourceX & 7;
    const pixelY = sourceY & 7;
    const charAddress = tileIndex * 64 + pixelY * 8 + pixelX;
    const colorIndex = this.vram[charAddress * 2 + 1] ?? 0;
    if (colorIndex === 0) return null;
    return { paletteIndex: colorIndex, colorIndex, priority: 0, bg: 0, tileIndex, palette: 0 };
  }
  spritePixel(screenX, screenY) {
    let best = null;
    let spritesOnLine = 0;
    for (let i = 0; i < 128; i++) {
      const sprite = this.getSprite(i);
      const dims = this.spriteDimensions(sprite.large);
      let spriteX = sprite.x;
      if (spriteX >= 256) spriteX -= 512;
      const spriteY = sprite.y + 1;
      const localY = screenY - spriteY;
      if (localY < 0 || localY >= dims.height) continue;
      spritesOnLine++;
      if (spritesOnLine > 32) this.spriteRangeOver = true;
      const localX = screenX - spriteX;
      if (localX < 0 || localX >= dims.width) continue;
      let px = sprite.flipX ? dims.width - 1 - localX : localX;
      let py = sprite.flipY ? dims.height - 1 - localY : localY;
      const tileCol = px >> 3;
      const tileRow = py >> 3;
      px &= 7;
      py &= 7;
      const tileIndex = (sprite.tile + tileCol + tileRow * 16) & 0x1ff;
      const nameBase = this.spriteNameBase + (tileIndex >= 256 ? (this.spriteNameSelect + 1) * 0x1000 : 0);
      const tileAddress = (nameBase + (tileIndex & 0xff) * 32) & 0xffff;
      const rowPixels = decodeTileRow(this.vram, tileAddress, py, 4);
      const colorIndex = rowPixels[px];
      if (colorIndex === 0) continue;
      const candidate = {
        paletteIndex: 128 + sprite.palette * 16 + colorIndex,
        colorIndex,
        priority: sprite.priority,
        spriteIndex: i,
      };
      if (best === null || candidate.priority > best.priority) best = candidate;
      if (best !== null && best.spriteIndex === i && screenX === spriteX) {
        // first opaque sprite wins at equal priority due to iteration order
      }
    }
    return best;
  }
  inWindow(x, layer) {
    const mask = this.windowMaskMain;
    const enable1 = (mask >> (layer * 2)) & 1;
    const invert1 = (mask >> (layer * 2 + 1)) & 1;
    if (!enable1 && layer < 4) return false;
    let inside = x >= this.window1Left && x <= this.window1Right;
    if (invert1) inside = !inside;
    return inside;
  }
  layerEnabled(layer, screen = "main") {
    const mask = screen === "main" ? this.mainScreen : this.subScreen;
    return (mask & (1 << layer)) !== 0;
  }
  renderScanline(y) {
    if (y < 0 || y >= SCREEN_HEIGHT) return;
    const backdrop = brightnessScale(this.cgram[0], this.forcedBlank ? 0 : this.brightness);
    const order = BG_PRIORITY_ORDER[this.bgMode] ?? [0];
    for (let x = 0; x < SCREEN_WIDTH; x++) {
      const index = y * SCREEN_WIDTH + x;
      if (this.forcedBlank) {
        this.framebuffer[index] = 0xff000000;
        this.priorityBuffer[index] = -1;
        continue;
      }
      let chosen = null;
      let chosenPriority = -1;
      if (this.layerEnabled(4)) {
        const sprite = this.spritePixel(x, y);
        if (sprite) {
          chosen = sprite;
          chosenPriority = 10 + sprite.priority * 4;
        }
      }
      for (let position = 0; position < order.length; position++) {
        const bg = order[position];
        if (!this.layerEnabled(bg)) continue;
        const pixel = this.bgMode === 7 && bg === 0 ? this.mode7Pixel(x, y) : this.bgPixel(bg, x, y);
        if (!pixel) continue;
        let priority = (order.length - position) * 4 + pixel.priority * 2;
        if (this.bgMode === 1 && bg === 2 && this.bg3Priority) priority += 20;
        if (priority > chosenPriority) {
          chosen = pixel;
          chosenPriority = priority;
        }
      }
      let color;
      if (chosen) color = this.cgram[chosen.paletteIndex & 0xff];
      else color = this.cgram[0];
      if (chosen && (this.colorMathEnable & 0x3f) !== 0) {
        const subtract = (this.colorMathEnable & 0x80) !== 0;
        const half = (this.colorMathEnable & 0x40) !== 0;
        const mode = subtract ? (half ? "half-subtract" : "subtract") : half ? "half-add" : "add";
        color = blendRgb555(color, this.fixedColor, mode);
      }
      color = brightnessScale(color, this.brightness);
      this.framebuffer[index] = rgb555ToRgba32(color);
      this.priorityBuffer[index] = chosenPriority;
      if (!chosen) this.framebuffer[index] = rgb555ToRgba32(backdrop);
    }
  }
  renderFrame() {
    this.spriteOverflow = false;
    this.spriteRangeOver = false;
    for (let y = 0; y < SCREEN_HEIGHT; y++) this.renderScanline(y);
    this.frame++;
    return this.framebuffer;
  }
  getPixel(x, y) {
    if (x < 0 || x >= SCREEN_WIDTH || y < 0 || y >= SCREEN_HEIGHT) return 0;
    return this.framebuffer[y * SCREEN_WIDTH + x];
  }
  countNonBackdropPixels() {
    const backdrop = rgb555ToRgba32(brightnessScale(this.cgram[0], this.forcedBlank ? 0 : this.brightness));
    let count = 0;
    for (const pixel of this.framebuffer) if (pixel !== backdrop) count++;
    return count;
  }
  advanceDots(dots) {
    let events = [];
    this.dot += dots;
    while (this.dot >= 341) {
      this.dot -= 341;
      this.scanline++;
      if (this.scanline === VBLANK_SCANLINE) {
        this.inVblank = true;
        this.nmiFlag = true;
        events.push("vblank");
      }
      if (this.scanline >= TOTAL_SCANLINES) {
        this.scanline = 0;
        this.inVblank = false;
        this.frame++;
        events.push("frame");
      }
    }
    this.inHblank = this.dot >= 274;
    return events;
  }
  snapshot() {
    return {
      vram: Array.from(this.vram),
      cgram: Array.from(this.cgram),
      oam: Array.from(this.oam),
      forcedBlank: this.forcedBlank,
      brightness: this.brightness,
      bgMode: this.bgMode,
      bg3Priority: this.bg3Priority,
      mosaic: this.mosaic,
      mosaicBgs: this.mosaicBgs,
      bgTilemapBase: [...this.bgTilemapBase],
      bgTilemapSize: [...this.bgTilemapSize],
      bgCharBase: [...this.bgCharBase],
      bgTileSize16: [...this.bgTileSize16],
      scrollX: [...this.scrollX],
      scrollY: [...this.scrollY],
      mainScreen: this.mainScreen,
      subScreen: this.subScreen,
      windowMaskMain: this.windowMaskMain,
      windowMaskSub: this.windowMaskSub,
      window1Left: this.window1Left,
      window1Right: this.window1Right,
      window2Left: this.window2Left,
      window2Right: this.window2Right,
      colorMathControl: this.colorMathControl,
      colorMathEnable: this.colorMathEnable,
      fixedColor: this.fixedColor,
      mode7Matrix: [...this.mode7Matrix],
      mode7CenterX: this.mode7CenterX,
      mode7CenterY: this.mode7CenterY,
      vramAddress: this.vramAddress,
      vramIncrement: this.vramIncrement,
      vramIncrementOnHigh: this.vramIncrementOnHigh,
      cgramAddress: this.cgramAddress,
      oamAddress: this.oamAddress,
      spriteSizeSelect: this.spriteSizeSelect,
      spriteNameBase: this.spriteNameBase,
      spriteNameSelect: this.spriteNameSelect,
      scanline: this.scanline,
      frame: this.frame,
      inVblank: this.inVblank,
    };
  }
  restore(state) {
    this.vram.set(state.vram);
    this.cgram.set(state.cgram);
    this.oam.set(state.oam);
    this.forcedBlank = state.forcedBlank;
    this.brightness = state.brightness;
    this.bgMode = state.bgMode;
    this.bg3Priority = state.bg3Priority;
    this.mosaic = state.mosaic;
    this.mosaicBgs = state.mosaicBgs;
    this.bgTilemapBase = [...state.bgTilemapBase];
    this.bgTilemapSize = [...state.bgTilemapSize];
    this.bgCharBase = [...state.bgCharBase];
    this.bgTileSize16 = [...state.bgTileSize16];
    this.scrollX = [...state.scrollX];
    this.scrollY = [...state.scrollY];
    this.mainScreen = state.mainScreen;
    this.subScreen = state.subScreen;
    this.windowMaskMain = state.windowMaskMain;
    this.windowMaskSub = state.windowMaskSub;
    this.window1Left = state.window1Left;
    this.window1Right = state.window1Right;
    this.window2Left = state.window2Left;
    this.window2Right = state.window2Right;
    this.colorMathControl = state.colorMathControl;
    this.colorMathEnable = state.colorMathEnable;
    this.fixedColor = state.fixedColor;
    this.mode7Matrix = [...state.mode7Matrix];
    this.mode7CenterX = state.mode7CenterX;
    this.mode7CenterY = state.mode7CenterY;
    this.vramAddress = state.vramAddress;
    this.vramIncrement = state.vramIncrement;
    this.vramIncrementOnHigh = state.vramIncrementOnHigh;
    this.cgramAddress = state.cgramAddress;
    this.oamAddress = state.oamAddress;
    this.spriteSizeSelect = state.spriteSizeSelect;
    this.spriteNameBase = state.spriteNameBase;
    this.spriteNameSelect = state.spriteNameSelect;
    this.scanline = state.scanline;
    this.frame = state.frame;
    this.inVblank = state.inVblank;
    this.prefetchVram();
  }
}
export function makeSolidTile(vram, tileAddress, colorIndex, bpp) {
  for (let row = 0; row < 8; row++) {
    writeTileRow(vram, tileAddress, row, new Uint8Array(8).fill(colorIndex), bpp);
  }
}
export function paletteFromRgbTriples(triples) {
  return triples.map(([r, g, b]) => {
    const rr = clamp(Math.round(r / 8), 0, 31);
    const gg = clamp(Math.round(g / 8), 0, 31);
    const bb = clamp(Math.round(b / 8), 0, 31);
    return rr | (gg << 5) | (bb << 10);
  });
}
