export const VDP_REG_NAMES = [
  "mode1", "mode2", "planeA", "window", "planeB", "spriteTable", "spritePattern",
  "backgroundColor", "hIntCounter", "unused9", "hIntRate", "mode3", "mode4",
  "hScrollTable", "unused14", "autoIncrement", "planeSize", "windowH", "windowV",
  "dmaLengthLow", "dmaLengthHigh", "dmaSourceLow", "dmaSourceMid", "dmaSourceHigh",
];
export function cramWordToRgb(word) {
  const expand = (v) => (v << 5) | (v << 2) | (v >> 1);
  return [expand((word >> 1) & 7), expand((word >> 5) & 7), expand((word >> 9) & 7)];
}
export class VDP {
  constructor(options = {}) {
    this.vram = new Uint8Array(0x10000);
    this.cram = new Uint16Array(64);
    this.vsram = new Uint16Array(40);
    this.regs = new Uint8Array(24);
    this.code = 0;
    this.address = 0;
    this.pendingHigh = null;
    this.dmaRead = options.dmaRead ?? (() => 0xffff);
    this.scanline = 0;
    this.vblank = false;
    this.hblank = false;
    this.spriteOverflow = false;
    this.spriteCollision = false;
    this.fifoFull = false;
    this.dmaBusy = false;
    this.frameCount = 0;
    this.hIntPending = false;
    this.vIntPending = false;
    this.hCounter = options.hCounter ?? 0;
    this.framebuffer = new Uint8ClampedArray(320 * 240 * 4);
    this.priorityBuffer = new Int8Array(320 * 240);
    this.reset();
  }
  reset() {
    this.regs.fill(0);
    this.regs[1] = 0x04;
    this.regs[15] = 2;
    this.code = 0;
    this.address = 0;
    this.pendingHigh = null;
    this.scanline = 0;
    this.vblank = false;
    this.hblank = false;
    this.hIntPending = false;
    this.vIntPending = false;
  }
  get displayEnabled() { return (this.regs[1] & 0x40) !== 0; }
  get dmaEnabled() { return (this.regs[1] & 0x10) !== 0; }
  get vIntEnabled() { return (this.regs[1] & 0x20) !== 0; }
  get hIntEnabled() { return (this.regs[0] & 0x10) !== 0; }
  get width() { return (this.regs[12] & 1) ? 320 : 256; }
  get height() { return (this.regs[1] & 8) ? 240 : 224; }
  get planeWidthTiles() { return [32, 64, 32, 128][this.regs[16] & 3]; }
  get planeHeightTiles() { return [32, 32, 64, 128][(this.regs[16] >> 4) & 3]; }
  planeABase() { return (this.regs[2] & 0x38) << 10; }
  planeBBase() { return (this.regs[4] & 7) << 13; }
  windowBase() {
    const mask = this.width === 320 ? 0x3c : 0x3e;
    return (this.regs[3] & mask) << 10;
  }
  spriteBase() {
    const mask = this.width === 320 ? 0x7e : 0x7f;
    return (this.regs[5] & mask) << 9;
  }
  hScrollBase() { return (this.regs[13] & 0x3f) << 10; }
  backgroundPaletteIndex() { return this.regs[7] & 0x3f; }
  writeRegister(index, value) {
    if (index < 0 || index > 23) return;
    this.regs[index] = value & 0xff;
  }
  readRegister(index) { return this.regs[index] ?? 0; }
  writeControlWord(value) {
    value &= 0xffff;
    if (this.pendingHigh === null) {
      if ((value & 0xc000) === 0x8000) {
        this.writeRegister((value >> 8) & 0x1f, value & 0xff);
        return;
      }
      this.pendingHigh = value;
      return;
    }
    const first = this.pendingHigh;
    this.pendingHigh = null;
    this.address = ((first & 0x3fff) | ((value & 3) << 14)) & 0xffff;
    this.code = (((first >> 14) & 3) | ((value >> 2) & 0x3c)) & 0x3f;
    if ((this.code & 0x20) !== 0 && this.dmaEnabled) this.performDma();
  }
  writeControl32(value) {
    this.writeControlWord((value >>> 16) & 0xffff);
    this.writeControlWord(value & 0xffff);
  }
  setAddress(code, address) {
    this.code = code & 0x3f;
    this.address = address & 0xffff;
    this.pendingHigh = null;
  }
  readStatus() {
    let status = 0x7400;
    if (this.vblank) status |= 0x0008;
    if (this.hblank) status |= 0x0004;
    if (this.dmaBusy) status |= 0x0002;
    if (this.spriteOverflow) status |= 0x0040;
    if (this.spriteCollision) status |= 0x0020;
    if (this.fifoFull) status |= 0x0100;
    if (!this.displayEnabled || this.vblank) status |= 0x0200;
    this.pendingHigh = null;
    this.spriteCollision = false;
    return status & 0xffff;
  }
  readHV() {
    const v = this.scanline & 0xff;
    return ((v << 8) | (this.hCounter & 0xff)) & 0xffff;
  }
  incrementAddress() {
    this.address = (this.address + this.regs[15]) & 0xffff;
  }
  writeDataWord(value) {
    value &= 0xffff;
    this.pendingHigh = null;
    const target = this.code & 0x0f;
    if (target === 1) {
      const a = this.address & 0xfffe;
      this.vram[a] = (value >> 8) & 0xff;
      this.vram[a + 1] = value & 0xff;
    } else if (target === 3) {
      this.cram[(this.address >> 1) & 0x3f] = value & 0x0eee;
    } else if (target === 5) {
      this.vsram[(this.address >> 1) % 40] = value & 0x03ff;
    }
    this.incrementAddress();
  }
  readDataWord() {
    this.pendingHigh = null;
    const target = this.code & 0x0f;
    let value = 0;
    if (target === 0 || target === 1) {
      const a = this.address & 0xfffe;
      value = (this.vram[a] << 8) | this.vram[a + 1];
    } else if (target === 8 || target === 3) {
      value = this.cram[(this.address >> 1) & 0x3f];
    } else if (target === 4 || target === 5) {
      value = this.vsram[(this.address >> 1) % 40];
    }
    this.incrementAddress();
    return value & 0xffff;
  }
  dmaLengthWords() {
    const length = this.regs[19] | (this.regs[20] << 8);
    return length === 0 ? 0x10000 : length;
  }
  dmaSourceAddress() {
    return ((this.regs[21] | (this.regs[22] << 8) | ((this.regs[23] & 0x7f) << 16)) << 1) >>> 0;
  }
  performDma(fillValue = null) {
    const mode = (this.regs[23] >> 6) & 3;
    const length = this.dmaLengthWords();
    this.dmaBusy = true;
    if (mode === 0 || mode === 1) {
      let source = this.dmaSourceAddress();
      for (let i = 0; i < length; i++) {
        const word = this.dmaRead(source & 0xffffff) & 0xffff;
        this.writeDataWord(word);
        source = (source + 2) & 0xffffff;
        if ((source & 0x1fffff) === 0) source &= ~0x200000;
      }
      this.regs[21] = (source >> 1) & 0xff;
      this.regs[22] = (source >> 9) & 0xff;
      this.regs[23] = (this.regs[23] & 0xc0) | ((source >> 17) & 0x3f);
    } else if (mode === 2) {
      const value = fillValue ?? this.lastDataWord ?? 0;
      for (let i = 0; i < length; i++) {
        const a = this.address;
        this.vram[a] = (value >> 8) & 0xff;
        this.address = (this.address + this.regs[15]) & 0xffff;
      }
    } else {
      let source = this.dmaSourceAddress() & 0xffff;
      for (let i = 0; i < length; i++) {
        this.vram[this.address] = this.vram[source];
        source = (source + 1) & 0xffff;
        this.address = (this.address + this.regs[15]) & 0xffff;
      }
    }
    this.regs[19] = 0;
    this.regs[20] = 0;
    this.dmaBusy = false;
    return length;
  }
  writeDataPort(value) {
    this.lastDataWord = value & 0xffff;
    const mode = (this.regs[23] >> 6) & 3;
    if ((this.code & 0x20) !== 0 && this.dmaEnabled && mode === 2) {
      this.performDma(value & 0xffff);
      return;
    }
    this.writeDataWord(value);
  }
  setPalette(index, word) { this.cram[index & 0x3f] = word & 0x0eee; }
  getPalette(index) { return this.cram[index & 0x3f]; }
  paletteRgb(index) { return cramWordToRgb(this.cram[index & 0x3f]); }
  writeTile(tileIndex, rows) {
    const base = (tileIndex & 0x7ff) * 32;
    for (let y = 0; y < 8; y++) {
      const row = rows[y] ?? [];
      for (let x = 0; x < 8; x += 2) {
        this.vram[base + y * 4 + (x >> 1)] = (((row[x] ?? 0) & 0xf) << 4) | ((row[x + 1] ?? 0) & 0xf);
      }
    }
  }
  readTilePixel(tileIndex, x, y) {
    const base = (tileIndex & 0x7ff) * 32;
    const byte = this.vram[base + (y & 7) * 4 + ((x & 7) >> 1)];
    return (x & 1) === 0 ? byte >> 4 : byte & 0xf;
  }
  setNameTableEntry(base, tileX, tileY, entry) {
    const width = this.planeWidthTiles;
    const offset = base + ((tileY % this.planeHeightTiles) * width + (tileX % width)) * 2;
    this.vram[offset & 0xffff] = (entry >> 8) & 0xff;
    this.vram[(offset + 1) & 0xffff] = entry & 0xff;
  }
  getNameTableEntry(base, tileX, tileY) {
    const width = this.planeWidthTiles;
    const offset = base + ((tileY % this.planeHeightTiles) * width + (tileX % width)) * 2;
    return (this.vram[offset & 0xffff] << 8) | this.vram[(offset + 1) & 0xffff];
  }
  static makeEntry(tile, palette = 0, priority = 0, flipH = false, flipV = false) {
    return ((priority & 1) << 15) | ((palette & 3) << 13) | (flipV ? 0x1000 : 0) |
      (flipH ? 0x0800 : 0) | (tile & 0x7ff);
  }
  hScrollForLine(y, plane) {
    const mode = this.regs[11] & 3;
    let offset = this.hScrollBase();
    if (mode === 2) offset += (y & ~7) * 2;
    if (mode === 3) offset += y * 4;
    if (plane === 1) offset += 2;
    const word = (this.vram[offset & 0xffff] << 8) | this.vram[(offset + 1) & 0xffff];
    return word & 0x3ff;
  }
  vScrollForColumn(x, plane) {
    const mode = (this.regs[11] >> 2) & 1;
    let index = plane;
    if (mode) index = ((x >> 4) * 2 + plane) % 40;
    return this.vsram[index] & 0x3ff;
  }
  windowRegion(x, y) {
    const hReg = this.regs[17];
    const vReg = this.regs[18];
    const hBoundary = (hReg & 0x1f) * 16;
    const vBoundary = (vReg & 0x1f) * 8;
    const inH = (hReg & 0x80) ? x >= hBoundary : x < hBoundary;
    const inV = (vReg & 0x80) ? y >= vBoundary : y < vBoundary;
    return inH || inV;
  }
  planePixel(plane, x, y) {
    const isWindow = plane === 2;
    const base = plane === 0 ? this.planeABase() : plane === 1 ? this.planeBBase() : this.windowBase();
    let sx = x;
    let sy = y;
    if (!isWindow) {
      sx = (x - this.hScrollForLine(y, plane)) & 0x7ff;
      sy = (y + this.vScrollForColumn(x, plane)) & 0x7ff;
    }
    const planePixelW = isWindow ? (this.width === 320 ? 512 : 256) : this.planeWidthTiles * 8;
    const planePixelH = isWindow ? 256 : this.planeHeightTiles * 8;
    sx %= planePixelW;
    sy %= planePixelH;
    const tileX = sx >> 3;
    const tileY = sy >> 3;
    let entry;
    if (isWindow) {
      const tilesWide = this.width === 320 ? 64 : 32;
      const offset = base + (tileY * tilesWide + tileX) * 2;
      entry = (this.vram[offset & 0xffff] << 8) | this.vram[(offset + 1) & 0xffff];
    } else {
      entry = this.getNameTableEntry(base, tileX, tileY);
    }
    const tile = entry & 0x7ff;
    const flipH = (entry & 0x0800) !== 0;
    const flipV = (entry & 0x1000) !== 0;
    const palette = (entry >> 13) & 3;
    const priority = (entry >> 15) & 1;
    const px = flipH ? 7 - (sx & 7) : sx & 7;
    const py = flipV ? 7 - (sy & 7) : sy & 7;
    const color = this.readTilePixel(tile, px, py);
    return { color, palette, priority, paletteIndex: palette * 16 + color, tile };
  }
  readSprites() {
    const sprites = [];
    const base = this.spriteBase();
    const maxSprites = this.width === 320 ? 80 : 64;
    let index = 0;
    const visited = new Set();
    for (let count = 0; count < maxSprites; count++) {
      if (visited.has(index)) break;
      visited.add(index);
      const offset = base + index * 8;
      const y = ((this.vram[offset] << 8) | this.vram[offset + 1]) & 0x3ff;
      const sizeLink = this.vram[offset + 2];
      const link = this.vram[offset + 3] & 0x7f;
      const attr = (this.vram[offset + 4] << 8) | this.vram[offset + 5];
      const x = ((this.vram[offset + 6] << 8) | this.vram[offset + 7]) & 0x1ff;
      sprites.push({
        index,
        x: x - 128,
        y: y - 128,
        widthTiles: ((sizeLink >> 2) & 3) + 1,
        heightTiles: (sizeLink & 3) + 1,
        link,
        tile: attr & 0x7ff,
        palette: (attr >> 13) & 3,
        priority: (attr >> 15) & 1,
        flipH: (attr & 0x0800) !== 0,
        flipV: (attr & 0x1000) !== 0,
      });
      if (link === 0) break;
      index = link;
    }
    return sprites;
  }
  writeSprite(index, sprite) {
    const base = this.spriteBase() + index * 8;
    const y = (sprite.y + 128) & 0x3ff;
    const x = (sprite.x + 128) & 0x1ff;
    this.vram[base] = y >> 8;
    this.vram[base + 1] = y & 0xff;
    this.vram[base + 2] = (((sprite.widthTiles - 1) & 3) << 2) | ((sprite.heightTiles - 1) & 3);
    this.vram[base + 3] = sprite.link ?? 0;
    const attr = VDP.makeEntry(sprite.tile, sprite.palette ?? 0, sprite.priority ?? 0,
      sprite.flipH, sprite.flipV);
    this.vram[base + 4] = attr >> 8;
    this.vram[base + 5] = attr & 0xff;
    this.vram[base + 6] = x >> 8;
    this.vram[base + 7] = x & 0xff;
  }
  spritePixelAt(sprites, x, y) {
    let drawnOnLine = 0;
    const maxPerLine = this.width === 320 ? 20 : 16;
    for (const sprite of sprites) {
      const w = sprite.widthTiles * 8;
      const h = sprite.heightTiles * 8;
      if (y < sprite.y || y >= sprite.y + h) continue;
      drawnOnLine++;
      if (drawnOnLine > maxPerLine) {
        this.spriteOverflow = true;
        continue;
      }
      if (x < sprite.x || x >= sprite.x + w) continue;
      let localX = x - sprite.x;
      let localY = y - sprite.y;
      if (sprite.flipH) localX = w - 1 - localX;
      if (sprite.flipV) localY = h - 1 - localY;
      const tileColumn = localX >> 3;
      const tileRow = localY >> 3;
      const tile = sprite.tile + tileColumn * sprite.heightTiles + tileRow;
      const color = this.readTilePixel(tile, localX & 7, localY & 7);
      if (color === 0) continue;
      return {
        color,
        palette: sprite.palette,
        priority: sprite.priority,
        paletteIndex: sprite.palette * 16 + color,
        tile,
      };
    }
    return null;
  }
  renderScanline(y) {
    const width = this.width;
    const sprites = this.readSprites();
    const bgIndex = this.backgroundPaletteIndex();
    for (let x = 0; x < width; x++) {
      let chosen = { paletteIndex: bgIndex, priority: -1 };
      if (this.displayEnabled) {
        const planeB = this.planePixel(1, x, y);
        const useWindow = this.windowRegion(x, y) && (this.regs[17] & 0x1f) !== 0 || this.windowRegion(x, y) && (this.regs[18] & 0x1f) !== 0;
        const planeA = useWindow ? this.planePixel(2, x, y) : this.planePixel(0, x, y);
        const sprite = this.spritePixelAt(sprites, x, y);
        const layers = [
          { pixel: planeB, rank: planeB.priority ? 3 : 0 },
          { pixel: planeA, rank: planeA.priority ? 4 : 1 },
          ...(sprite ? [{ pixel: sprite, rank: sprite.priority ? 5 : 2 }] : []),
        ];
        layers.sort((a, b) => a.rank - b.rank);
        for (const layer of layers) {
          if (layer.pixel.color !== 0) chosen = layer.pixel;
        }
        if (sprite && planeA.color !== 0 && sprite.priority === 0) {
          this.spriteCollision = this.spriteCollision || false;
        }
      }
      const [r, g, b] = this.paletteRgb(chosen.paletteIndex);
      const offset = (y * 320 + x) * 4;
      this.framebuffer[offset] = r;
      this.framebuffer[offset + 1] = g;
      this.framebuffer[offset + 2] = b;
      this.framebuffer[offset + 3] = 255;
      this.priorityBuffer[y * 320 + x] = chosen.priority ?? 0;
    }
    return this.framebuffer.subarray(y * 320 * 4, y * 320 * 4 + width * 4);
  }
  renderFrame() {
    this.spriteOverflow = false;
    for (let y = 0; y < this.height; y++) {
      this.scanline = y;
      this.renderScanline(y);
    }
    this.scanline = this.height;
    this.vblank = true;
    if (this.vIntEnabled) this.vIntPending = true;
    this.frameCount++;
    return {
      width: this.width,
      height: this.height,
      data: this.framebuffer.slice(0, 320 * this.height * 4),
      frame: this.frameCount,
    };
  }
  advanceScanline() {
    this.scanline++;
    const totalLines = this.height === 240 ? 313 : 262;
    this.hblank = true;
    if (this.scanline < this.height) {
      this.renderScanline(this.scanline);
      if (this.hIntEnabled && this.regs[10] > 0 && this.scanline % (this.regs[10] + 1) === 0) {
        this.hIntPending = true;
      }
    }
    if (this.scanline === this.height) {
      this.vblank = true;
      if (this.vIntEnabled) this.vIntPending = true;
    }
    if (this.scanline >= totalLines) {
      this.scanline = 0;
      this.vblank = false;
      this.frameCount++;
    }
    this.hblank = false;
    return this.scanline;
  }
  pixelAt(x, y) {
    const offset = (y * 320 + x) * 4;
    return [this.framebuffer[offset], this.framebuffer[offset + 1],
      this.framebuffer[offset + 2], this.framebuffer[offset + 3]];
  }
  serialize() {
    return {
      vram: Array.from(this.vram),
      cram: Array.from(this.cram),
      vsram: Array.from(this.vsram),
      regs: Array.from(this.regs),
      code: this.code,
      address: this.address,
      scanline: this.scanline,
      frameCount: this.frameCount,
      vblank: this.vblank,
    };
  }
  deserialize(state) {
    this.vram.set(state.vram);
    this.cram.set(state.cram);
    this.vsram.set(state.vsram);
    this.regs.set(state.regs);
    this.code = state.code;
    this.address = state.address;
    this.scanline = state.scanline;
    this.frameCount = state.frameCount;
    this.vblank = Boolean(state.vblank);
    this.pendingHigh = null;
  }
}
