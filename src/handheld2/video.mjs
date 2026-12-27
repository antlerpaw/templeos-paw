import {
  DEFAULT_SHADES,
  DOTS_PER_LINE,
  INT_STAT,
  INT_VBLANK,
  LCDC_BG_ENABLE,
  LCDC_BG_MAP,
  LCDC_DISPLAY_ENABLE,
  LCDC_SPRITE_8X16,
  LCDC_SPRITE_ENABLE,
  LCDC_TILE_DATA,
  LCDC_WINDOW_ENABLE,
  LCDC_WINDOW_MAP,
  LINES_PER_FRAME,
  MAX_SPRITES,
  MODE_DRAWING,
  MODE_HBLANK,
  MODE_OAM_SCAN,
  MODE_VBLANK,
  OAM_BYTES,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  SPRITES_PER_LINE,
  TILE_BYTES,
  VRAM_BANK_BYTES,
  VRAM_BANKS,
  fnv1a,
  rgb555ToRgb888,
} from "./constants.mjs";
export class Video {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.vram = new Uint8Array(VRAM_BANK_BYTES * VRAM_BANKS);
    this.oam = new Uint8Array(OAM_BYTES);
    this.framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.colorIndexBuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.bgPriorityBuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.lcdc = 0x91;
    this.statInterruptBits = 0;
    this.scy = 0;
    this.scx = 0;
    this.ly = 0;
    this.lyc = 0;
    this.bgp = 0xfc;
    this.obp0 = 0xff;
    this.obp1 = 0xff;
    this.wy = 0;
    this.wx = 0;
    this.vramBank = 0;
    this.dot = 0;
    this.mode = MODE_OAM_SCAN;
    this.windowLine = 0;
    this.windowTriggered = false;
    this.frameCount = 0;
    this.onFrame = null;
    this.onHblank = null;
    this.colorMode = true;
    this.bgPaletteRam = new Uint8Array(64);
    this.objPaletteRam = new Uint8Array(64);
    this.bcps = 0;
    this.ocps = 0;
    this.shades = [...DEFAULT_SHADES];
    this.statLine = false;
    this.initDefaultPalettes();
    this.clearFramebuffer();
  }
  initDefaultPalettes() {
    const bgColors = [0x7fff, 0x56b5, 0x294a, 0x0000];
    const objColors = [0x7fff, 0x7c1f, 0x03e0, 0x001f];
    for (let palette = 0; palette < 8; palette += 1) {
      for (let color = 0; color < 4; color += 1) {
        this.writePaletteWord(this.bgPaletteRam, palette, color, bgColors[color]);
        this.writePaletteWord(this.objPaletteRam, palette, color, objColors[color]);
      }
    }
  }
  writePaletteWord(ram, palette, color, value) {
    const offset = palette * 8 + color * 2;
    ram[offset] = value & 0xff;
    ram[offset + 1] = (value >> 8) & 0x7f;
  }
  readPaletteWord(ram, palette, color) {
    const offset = palette * 8 + color * 2;
    return ram[offset] | (ram[offset + 1] << 8);
  }
  clearFramebuffer(rgb = this.shades[0]) {
    this.framebuffer.fill(rgb);
    this.colorIndexBuffer.fill(0);
    this.bgPriorityBuffer.fill(0);
  }
  get displayEnabled() {
    return (this.lcdc & LCDC_DISPLAY_ENABLE) !== 0;
  }
  reset() {
    this.vram.fill(0);
    this.oam.fill(0);
    this.lcdc = 0x91;
    this.statInterruptBits = 0;
    this.scy = 0;
    this.scx = 0;
    this.ly = 0;
    this.lyc = 0;
    this.bgp = 0xfc;
    this.obp0 = 0xff;
    this.obp1 = 0xff;
    this.wy = 0;
    this.wx = 0;
    this.vramBank = 0;
    this.dot = 0;
    this.mode = MODE_OAM_SCAN;
    this.windowLine = 0;
    this.windowTriggered = false;
    this.frameCount = 0;
    this.bcps = 0;
    this.ocps = 0;
    this.statLine = false;
    this.initDefaultPalettes();
    this.clearFramebuffer();
  }
  readVram(address, force = false) {
    if (!force && this.displayEnabled && this.mode === MODE_DRAWING) return 0xff;
    const offset = this.vramBank * VRAM_BANK_BYTES + (address - 0x8000);
    return this.vram[offset & (this.vram.length - 1)];
  }
  writeVram(address, value, force = false) {
    if (!force && this.displayEnabled && this.mode === MODE_DRAWING) return;
    const offset = this.vramBank * VRAM_BANK_BYTES + (address - 0x8000);
    this.vram[offset & (this.vram.length - 1)] = value & 0xff;
  }
  readVramBank(bank, offset) {
    return this.vram[(bank & 1) * VRAM_BANK_BYTES + (offset & 0x1fff)];
  }
  writeVramBank(bank, offset, value) {
    this.vram[(bank & 1) * VRAM_BANK_BYTES + (offset & 0x1fff)] = value & 0xff;
  }
  readOam(address, force = false) {
    if (!force && this.displayEnabled && (this.mode === MODE_OAM_SCAN || this.mode === MODE_DRAWING)) {
      return 0xff;
    }
    return this.oam[(address - 0xfe00) & 0x9f];
  }
  writeOam(address, value, force = false) {
    if (!force && this.displayEnabled && (this.mode === MODE_OAM_SCAN || this.mode === MODE_DRAWING)) {
      return;
    }
    this.oam[(address - 0xfe00) & 0x9f] = value & 0xff;
  }
  readRegister(address) {
    switch (address) {
      case 0xff40: return this.lcdc;
      case 0xff41: return this.readStat();
      case 0xff42: return this.scy;
      case 0xff43: return this.scx;
      case 0xff44: return this.displayEnabled ? this.ly : 0;
      case 0xff45: return this.lyc;
      case 0xff47: return this.bgp;
      case 0xff48: return this.obp0;
      case 0xff49: return this.obp1;
      case 0xff4a: return this.wy;
      case 0xff4b: return this.wx;
      case 0xff4f: return 0xfe | this.vramBank;
      case 0xff68: return this.bcps;
      case 0xff69: return this.bgPaletteRam[this.bcps & 0x3f];
      case 0xff6a: return this.ocps;
      case 0xff6b: return this.objPaletteRam[this.ocps & 0x3f];
      default: return 0xff;
    }
  }
  writeRegister(address, value) {
    const byte = value & 0xff;
    switch (address) {
      case 0xff40: this.writeLcdc(byte); break;
      case 0xff41: this.statInterruptBits = byte & 0x78; this.updateStatLine(); break;
      case 0xff42: this.scy = byte; break;
      case 0xff43: this.scx = byte; break;
      case 0xff44: break;
      case 0xff45: this.lyc = byte; this.updateStatLine(); break;
      case 0xff47: this.bgp = byte; break;
      case 0xff48: this.obp0 = byte; break;
      case 0xff49: this.obp1 = byte; break;
      case 0xff4a: this.wy = byte; break;
      case 0xff4b: this.wx = byte; break;
      case 0xff4f: this.vramBank = byte & 1; break;
      case 0xff68: this.bcps = byte; break;
      case 0xff69: this.writePaletteData("bg", byte); break;
      case 0xff6a: this.ocps = byte; break;
      case 0xff6b: this.writePaletteData("obj", byte); break;
      default: break;
    }
  }
  writePaletteData(kind, byte) {
    if (kind === "bg") {
      this.bgPaletteRam[this.bcps & 0x3f] = byte;
      if (this.bcps & 0x80) this.bcps = 0x80 | ((this.bcps + 1) & 0x3f);
    } else {
      this.objPaletteRam[this.ocps & 0x3f] = byte;
      if (this.ocps & 0x80) this.ocps = 0x80 | ((this.ocps + 1) & 0x3f);
    }
  }
  writeLcdc(byte) {
    const wasEnabled = this.displayEnabled;
    this.lcdc = byte;
    const nowEnabled = this.displayEnabled;
    if (wasEnabled && !nowEnabled) {
      this.ly = 0;
      this.dot = 0;
      this.mode = MODE_HBLANK;
      this.windowLine = 0;
      this.clearFramebuffer();
    }
    if (!wasEnabled && nowEnabled) {
      this.ly = 0;
      this.dot = 0;
      this.mode = MODE_OAM_SCAN;
      this.windowLine = 0;
      this.windowTriggered = false;
    }
    this.updateStatLine();
  }
  readStat() {
    const coincidence = this.ly === this.lyc ? 0x04 : 0;
    return 0x80 | this.statInterruptBits | coincidence | (this.displayEnabled ? this.mode : 0);
  }
  updateStatLine() {
    if (!this.displayEnabled) {
      this.statLine = false;
      return;
    }
    let line = false;
    if ((this.statInterruptBits & 0x08) && this.mode === MODE_HBLANK) line = true;
    if ((this.statInterruptBits & 0x10) && this.mode === MODE_VBLANK) line = true;
    if ((this.statInterruptBits & 0x20) && this.mode === MODE_OAM_SCAN) line = true;
    if ((this.statInterruptBits & 0x40) && this.ly === this.lyc) line = true;
    if (line && !this.statLine) this.interrupts.request(INT_STAT);
    this.statLine = line;
  }
  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.updateStatLine();
  }
  step(cycles) {
    if (!this.displayEnabled) return;
    let remaining = cycles;
    while (remaining > 0) {
      const stepSize = Math.min(remaining, 4);
      remaining -= stepSize;
      this.dot += stepSize;
      this.advanceModeMachine();
    }
  }
  advanceModeMachine() {
    if (this.ly >= SCREEN_HEIGHT) {
      this.setMode(MODE_VBLANK);
    } else if (this.dot < 80) {
      this.setMode(MODE_OAM_SCAN);
    } else if (this.dot < 252) {
      if (this.mode !== MODE_DRAWING) {
        this.setMode(MODE_DRAWING);
        this.renderScanline(this.ly);
      }
    } else if (this.mode !== MODE_HBLANK) {
      this.setMode(MODE_HBLANK);
      if (this.onHblank) this.onHblank();
    }
    if (this.dot >= DOTS_PER_LINE) {
      this.dot -= DOTS_PER_LINE;
      this.finishLine();
    }
  }
  finishLine() {
    if (this.windowTriggered && this.ly < SCREEN_HEIGHT) {
      this.windowLine += 1;
    }
    this.windowTriggered = false;
    this.ly += 1;
    if (this.ly === SCREEN_HEIGHT) {
      this.setMode(MODE_VBLANK);
      this.interrupts.request(INT_VBLANK);
      this.frameCount += 1;
      if (this.onFrame) this.onFrame(this.framebuffer, this.frameCount);
    }
    if (this.ly >= LINES_PER_FRAME) {
      this.ly = 0;
      this.windowLine = 0;
      this.setMode(MODE_OAM_SCAN);
    }
    this.updateStatLine();
  }
  tileDataOffset(tileIndex, bank) {
    let offset;
    if (this.lcdc & LCDC_TILE_DATA) {
      offset = tileIndex * TILE_BYTES;
    } else {
      const signed = tileIndex < 128 ? tileIndex : tileIndex - 256;
      offset = 0x1000 + signed * TILE_BYTES;
    }
    return bank * VRAM_BANK_BYTES + (offset & 0x1fff);
  }
  tilePixel(tileIndex, bank, x, y) {
    const rowOffset = this.tileDataOffset(tileIndex, bank) + (y & 7) * 2;
    const low = this.vram[rowOffset];
    const high = this.vram[rowOffset + 1];
    const bit = 7 - (x & 7);
    return ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
  }
  bgColor(palette, colorIndex) {
    if (this.colorMode) {
      return rgb555ToRgb888(this.readPaletteWord(this.bgPaletteRam, palette, colorIndex));
    }
    const shade = (this.bgp >> (colorIndex * 2)) & 3;
    return this.shades[shade];
  }
  objColor(palette, colorIndex, useObp1) {
    if (this.colorMode) {
      return rgb555ToRgb888(this.readPaletteWord(this.objPaletteRam, palette, colorIndex));
    }
    const register = useObp1 ? this.obp1 : this.obp0;
    const shade = (register >> (colorIndex * 2)) & 3;
    return this.shades[shade];
  }
  renderScanline(line) {
    if (line >= SCREEN_HEIGHT) return;
    const rowBase = line * SCREEN_WIDTH;
    const bgEnabled = (this.lcdc & LCDC_BG_ENABLE) !== 0 || this.colorMode;
    const windowEnabled = bgEnabled
      && (this.lcdc & LCDC_WINDOW_ENABLE) !== 0
      && this.wy <= line
      && this.wx <= 166;
    if (windowEnabled) this.windowTriggered = true;
    const bgMapBase = this.lcdc & LCDC_BG_MAP ? 0x1c00 : 0x1800;
    const windowMapBase = this.lcdc & LCDC_WINDOW_MAP ? 0x1c00 : 0x1800;
    for (let x = 0; x < SCREEN_WIDTH; x += 1) {
      let colorIndex = 0;
      let palette = 0;
      let priority = 0;
      if (bgEnabled) {
        const inWindow = windowEnabled && x + 7 >= this.wx;
        let mapX;
        let mapY;
        let mapBase;
        if (inWindow) {
          mapX = x + 7 - this.wx;
          mapY = this.windowLine;
          mapBase = windowMapBase;
        } else {
          mapX = (x + this.scx) & 0xff;
          mapY = (line + this.scy) & 0xff;
          mapBase = bgMapBase;
        }
        const tileColumn = (mapX >> 3) & 31;
        const tileRow = (mapY >> 3) & 31;
        const mapOffset = mapBase + tileRow * 32 + tileColumn;
        const tileIndex = this.vram[mapOffset];
        const attr = this.colorMode ? this.vram[VRAM_BANK_BYTES + mapOffset] : 0;
        palette = attr & 7;
        const bank = (attr >> 3) & 1;
        priority = (attr >> 7) & 1;
        let pixelX = mapX & 7;
        let pixelY = mapY & 7;
        if (attr & 0x20) pixelX = 7 - pixelX;
        if (attr & 0x40) pixelY = 7 - pixelY;
        colorIndex = this.tilePixel(tileIndex, bank, pixelX, pixelY);
      }
      this.colorIndexBuffer[rowBase + x] = colorIndex;
      this.bgPriorityBuffer[rowBase + x] = priority;
      this.framebuffer[rowBase + x] = this.bgColor(palette, colorIndex);
    }
    if (this.lcdc & LCDC_SPRITE_ENABLE) {
      this.renderSprites(line, rowBase);
    }
  }
  collectLineSprites(line) {
    const height = this.lcdc & LCDC_SPRITE_8X16 ? 16 : 8;
    const found = [];
    for (let index = 0; index < MAX_SPRITES; index += 1) {
      const offset = index * 4;
      const spriteY = this.oam[offset] - 16;
      if (line >= spriteY && line < spriteY + height) {
        found.push(index);
        if (found.length >= SPRITES_PER_LINE) break;
      }
    }
    if (!this.colorMode) {
      found.sort((a, b) => {
        const xDiff = this.oam[a * 4 + 1] - this.oam[b * 4 + 1];
        return xDiff !== 0 ? xDiff : a - b;
      });
    }
    return found;
  }
  renderSprites(line, rowBase) {
    const height = this.lcdc & LCDC_SPRITE_8X16 ? 16 : 8;
    const sprites = this.collectLineSprites(line);
    const drawn = new Uint8Array(SCREEN_WIDTH);
    for (const index of sprites) {
      const offset = index * 4;
      const spriteY = this.oam[offset] - 16;
      const spriteX = this.oam[offset + 1] - 8;
      let tileIndex = this.oam[offset + 2];
      const attr = this.oam[offset + 3];
      if (height === 16) tileIndex &= 0xfe;
      let pixelY = line - spriteY;
      if (attr & 0x40) pixelY = height - 1 - pixelY;
      const tileForRow = height === 16 && pixelY >= 8 ? tileIndex + 1 : tileIndex;
      const rowInTile = pixelY & 7;
      const bank = this.colorMode ? (attr >> 3) & 1 : 0;
      const palette = attr & 7;
      const behindBg = (attr & 0x80) !== 0;
      for (let px = 0; px < 8; px += 1) {
        const screenX = spriteX + px;
        if (screenX < 0 || screenX >= SCREEN_WIDTH) continue;
        if (drawn[screenX]) continue;
        const pixelX = attr & 0x20 ? 7 - px : px;
        const colorIndex = this.tilePixel(tileForRow, bank, pixelX, rowInTile);
        if (colorIndex === 0) continue;
        const bgIndex = this.colorIndexBuffer[rowBase + screenX];
        const bgPriority = this.bgPriorityBuffer[rowBase + screenX];
        if (bgIndex !== 0 && (behindBg || bgPriority)) {
          drawn[screenX] = 1;
          continue;
        }
        drawn[screenX] = 1;
        this.framebuffer[rowBase + screenX] = this.objColor(palette, colorIndex, (attr & 0x10) !== 0);
      }
    }
  }
  renderFrameNow() {
    this.windowLine = 0;
    for (let line = 0; line < SCREEN_HEIGHT; line += 1) {
      this.windowTriggered = false;
      this.renderScanline(line);
      if (this.windowTriggered) this.windowLine += 1;
    }
    return this.framebuffer;
  }
  getPixel(x, y) {
    if (x < 0 || x >= SCREEN_WIDTH || y < 0 || y >= SCREEN_HEIGHT) return 0;
    return this.framebuffer[y * SCREEN_WIDTH + x];
  }
  framebufferRgba() {
    const out = new Uint8ClampedArray(SCREEN_WIDTH * SCREEN_HEIGHT * 4);
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      const rgb = this.framebuffer[i];
      out[i * 4] = (rgb >> 16) & 0xff;
      out[i * 4 + 1] = (rgb >> 8) & 0xff;
      out[i * 4 + 2] = rgb & 0xff;
      out[i * 4 + 3] = 0xff;
    }
    return out;
  }
  frameChecksum() {
    const bytes = new Uint8Array(this.framebuffer.length * 3);
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      bytes[i * 3] = (this.framebuffer[i] >> 16) & 0xff;
      bytes[i * 3 + 1] = (this.framebuffer[i] >> 8) & 0xff;
      bytes[i * 3 + 2] = this.framebuffer[i] & 0xff;
    }
    return fnv1a(bytes);
  }
  decodeTile(tileIndex, bank = 0) {
    const pixels = new Uint8Array(64);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        pixels[y * 8 + x] = this.tilePixel(tileIndex, bank, x, y);
      }
    }
    return pixels;
  }
  encodeTile(pixels, tileIndex, bank = 0) {
    const base = bank * VRAM_BANK_BYTES + (tileIndex & 0xff) * TILE_BYTES;
    for (let y = 0; y < 8; y += 1) {
      let low = 0;
      let high = 0;
      for (let x = 0; x < 8; x += 1) {
        const color = pixels[y * 8 + x] & 3;
        const bit = 7 - x;
        if (color & 1) low |= 1 << bit;
        if (color & 2) high |= 1 << bit;
      }
      this.vram[base + y * 2] = low;
      this.vram[base + y * 2 + 1] = high;
    }
  }
  spriteInfo(index) {
    const offset = (index & 39) * 4;
    return {
      index,
      y: this.oam[offset] - 16,
      x: this.oam[offset + 1] - 8,
      tile: this.oam[offset + 2],
      attributes: this.oam[offset + 3],
      palette: this.oam[offset + 3] & 7,
      bank: (this.oam[offset + 3] >> 3) & 1,
      flipX: (this.oam[offset + 3] & 0x20) !== 0,
      flipY: (this.oam[offset + 3] & 0x40) !== 0,
      behindBg: (this.oam[offset + 3] & 0x80) !== 0,
    };
  }
  serialize() {
    return {
      vram: new Uint8Array(this.vram),
      oam: new Uint8Array(this.oam),
      lcdc: this.lcdc,
      statInterruptBits: this.statInterruptBits,
      scy: this.scy,
      scx: this.scx,
      ly: this.ly,
      lyc: this.lyc,
      bgp: this.bgp,
      obp0: this.obp0,
      obp1: this.obp1,
      wy: this.wy,
      wx: this.wx,
      vramBank: this.vramBank,
      dot: this.dot,
      mode: this.mode,
      windowLine: this.windowLine,
      frameCount: this.frameCount,
      colorMode: this.colorMode,
      bgPaletteRam: new Uint8Array(this.bgPaletteRam),
      objPaletteRam: new Uint8Array(this.objPaletteRam),
      bcps: this.bcps,
      ocps: this.ocps,
    };
  }
  deserialize(state) {
    this.vram.set(state.vram.subarray(0, this.vram.length));
    this.oam.set(state.oam.subarray(0, this.oam.length));
    this.lcdc = state.lcdc & 0xff;
    this.statInterruptBits = state.statInterruptBits & 0x78;
    this.scy = state.scy & 0xff;
    this.scx = state.scx & 0xff;
    this.ly = state.ly & 0xff;
    this.lyc = state.lyc & 0xff;
    this.bgp = state.bgp & 0xff;
    this.obp0 = state.obp0 & 0xff;
    this.obp1 = state.obp1 & 0xff;
    this.wy = state.wy & 0xff;
    this.wx = state.wx & 0xff;
    this.vramBank = state.vramBank & 1;
    this.dot = state.dot | 0;
    this.mode = state.mode & 3;
    this.windowLine = state.windowLine | 0;
    this.frameCount = state.frameCount | 0;
    this.colorMode = Boolean(state.colorMode);
    this.bgPaletteRam.set(state.bgPaletteRam.subarray(0, 64));
    this.objPaletteRam.set(state.objPaletteRam.subarray(0, 64));
    this.bcps = state.bcps & 0xff;
    this.ocps = state.ocps & 0xff;
    this.statLine = false;
    this.renderFrameNow();
  }
}
