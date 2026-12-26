import { INTERRUPT } from "./peripherals.mjs";

export const SCREEN_WIDTH = 160;
export const SCREEN_HEIGHT = 144;
export const DOTS_PER_LINE = 456;
export const LINES_PER_FRAME = 154;
export const CYCLES_PER_FRAME = DOTS_PER_LINE * LINES_PER_FRAME;

export const LCDC = Object.freeze({
  BG_ENABLE: 0x01,
  OBJ_ENABLE: 0x02,
  OBJ_SIZE: 0x04,
  BG_MAP: 0x08,
  TILE_DATA: 0x10,
  WINDOW_ENABLE: 0x20,
  WINDOW_MAP: 0x40,
  LCD_ENABLE: 0x80,
});

export const STAT = Object.freeze({
  MODE_MASK: 0x03,
  LYC_MATCH: 0x04,
  MODE0_IRQ: 0x08,
  MODE1_IRQ: 0x10,
  MODE2_IRQ: 0x20,
  LYC_IRQ: 0x40,
});

export const DMG_PALETTE = Object.freeze([
  [155, 188, 15],
  [139, 172, 15],
  [48, 98, 48],
  [15, 56, 15],
]);

export const GRAY_PALETTE = Object.freeze([
  [255, 255, 255],
  [170, 170, 170],
  [85, 85, 85],
  [0, 0, 0],
]);

export class PPU {
  constructor(mmu, interrupts) {
    this.mmu = mmu;
    this.interrupts = interrupts;
    this.framebuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.bgColorIds = new Uint8Array(SCREEN_WIDTH);
    this.reset();
  }

  reset() {
    this.lcdc = 0x91;
    this.stat = 0x85;
    this.scy = 0x00;
    this.scx = 0x00;
    this.ly = 0x00;
    this.lyc = 0x00;
    this.bgp = 0xfc;
    this.obp0 = 0xff;
    this.obp1 = 0xff;
    this.wy = 0x00;
    this.wx = 0x00;
    this.dot = 0;
    this.mode = 2;
    this.windowLine = 0;
    this.windowTriggered = false;
    this.statIrqLine = false;
    this.frameCount = 0;
    this.frameReady = false;
    this.framebuffer.fill(0);
    this.syncMmuState();
  }

  get lcdEnabled() {
    return (this.lcdc & LCDC.LCD_ENABLE) !== 0;
  }

  syncMmuState() {
    this.mmu.ppuMode = this.lcdEnabled ? this.mode : 0;
    this.mmu.lcdEnabled = this.lcdEnabled;
  }

  read(address) {
    switch (address) {
      case 0xff40: return this.lcdc;
      case 0xff41: return 0x80 | (this.stat & 0x78) | (this.ly === this.lyc ? STAT.LYC_MATCH : 0) | (this.lcdEnabled ? this.mode : 0);
      case 0xff42: return this.scy;
      case 0xff43: return this.scx;
      case 0xff44: return this.lcdEnabled ? this.ly : 0x00;
      case 0xff45: return this.lyc;
      case 0xff47: return this.bgp;
      case 0xff48: return this.obp0;
      case 0xff49: return this.obp1;
      case 0xff4a: return this.wy;
      case 0xff4b: return this.wx;
      default: return undefined;
    }
  }

  write(address, value) {
    value &= 0xff;
    switch (address) {
      case 0xff40: this.writeLcdc(value); return true;
      case 0xff41: this.stat = (this.stat & 0x07) | (value & 0x78); this.updateStatIrq(); return true;
      case 0xff42: this.scy = value; return true;
      case 0xff43: this.scx = value; return true;
      case 0xff44: return true;
      case 0xff45: this.lyc = value; this.updateStatIrq(); return true;
      case 0xff47: this.bgp = value; return true;
      case 0xff48: this.obp0 = value; return true;
      case 0xff49: this.obp1 = value; return true;
      case 0xff4a: this.wy = value; return true;
      case 0xff4b: this.wx = value; return true;
      default: return false;
    }
  }

  writeLcdc(value) {
    const wasEnabled = this.lcdEnabled;
    this.lcdc = value;
    if (wasEnabled && !this.lcdEnabled) {
      this.ly = 0;
      this.dot = 0;
      this.mode = 0;
      this.windowLine = 0;
      this.windowTriggered = false;
      this.framebuffer.fill(0);
    }
    if (!wasEnabled && this.lcdEnabled) {
      this.ly = 0;
      this.dot = 0;
      this.mode = 2;
      this.windowLine = 0;
      this.windowTriggered = false;
    }
    this.syncMmuState();
    this.updateStatIrq();
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.syncMmuState();
    this.updateStatIrq();
  }

  statIrqSignal() {
    if (!this.lcdEnabled) return false;
    if (this.ly === this.lyc && (this.stat & STAT.LYC_IRQ) !== 0) return true;
    if (this.mode === 0 && (this.stat & STAT.MODE0_IRQ) !== 0) return true;
    if (this.mode === 1 && (this.stat & STAT.MODE1_IRQ) !== 0) return true;
    if (this.mode === 2 && (this.stat & STAT.MODE2_IRQ) !== 0) return true;
    return false;
  }

  updateStatIrq() {
    const signal = this.statIrqSignal();
    if (signal && !this.statIrqLine) {
      this.interrupts.request(INTERRUPT.LCD_STAT);
    }
    this.statIrqLine = signal;
  }

  step(cycles) {
    if (!this.lcdEnabled) {
      this.syncMmuState();
      return;
    }
    let remaining = cycles;
    while (remaining > 0) {
      const stepSize = Math.min(remaining, 4);
      remaining -= stepSize;
      this.dot += stepSize;
      this.updateModeForDot();
      if (this.dot >= DOTS_PER_LINE) {
        this.dot -= DOTS_PER_LINE;
        this.advanceLine();
      }
    }
  }

  updateModeForDot() {
    if (this.ly >= SCREEN_HEIGHT) {
      this.setMode(1);
      return;
    }
    if (this.dot < 80) {
      this.setMode(2);
    } else if (this.dot < 252) {
      if (this.mode !== 3) {
        this.setMode(3);
        this.renderScanline(this.ly);
      }
    } else {
      this.setMode(0);
    }
  }

  advanceLine() {
    if (this.windowTriggered && this.ly < SCREEN_HEIGHT) {
      this.windowLine += 1;
    }
    this.windowTriggered = false;
    this.ly += 1;
    if (this.ly === SCREEN_HEIGHT) {
      this.setMode(1);
      this.interrupts.request(INTERRUPT.VBLANK);
      this.frameCount += 1;
      this.frameReady = true;
    }
    if (this.ly >= LINES_PER_FRAME) {
      this.ly = 0;
      this.windowLine = 0;
      this.setMode(2);
    }
    this.updateStatIrq();
  }

  tileDataAddress(tileIndex) {
    if ((this.lcdc & LCDC.TILE_DATA) !== 0) {
      return tileIndex * 16;
    }
    const signed = tileIndex < 128 ? tileIndex : tileIndex - 256;
    return 0x1000 + signed * 16;
  }

  fetchTilePixel(mapBase, tileX, tileY, pixelX, pixelY) {
    const mapOffset = mapBase + tileY * 32 + tileX;
    const tileIndex = this.mmu.vram[mapOffset & 0x1fff];
    const dataAddress = this.tileDataAddress(tileIndex) + pixelY * 2;
    const low = this.mmu.vram[dataAddress & 0x1fff];
    const high = this.mmu.vram[(dataAddress + 1) & 0x1fff];
    const bit = 7 - pixelX;
    return (((high >> bit) & 1) << 1) | ((low >> bit) & 1);
  }

  bgMapBase() {
    return (this.lcdc & LCDC.BG_MAP) !== 0 ? 0x1c00 : 0x1800;
  }

  windowMapBase() {
    return (this.lcdc & LCDC.WINDOW_MAP) !== 0 ? 0x1c00 : 0x1800;
  }

  windowVisibleOnLine(line) {
    if ((this.lcdc & LCDC.WINDOW_ENABLE) === 0) return false;
    if ((this.lcdc & LCDC.BG_ENABLE) === 0) return false;
    if (this.wy > line) return false;
    if (this.wx > 166) return false;
    return true;
  }

  renderScanline(line) {
    if (line >= SCREEN_HEIGHT) return;
    const rowOffset = line * SCREEN_WIDTH;
    this.renderBackground(line, rowOffset);
    this.renderSprites(line, rowOffset);
  }

  renderBackground(line, rowOffset) {
    const bgEnabled = (this.lcdc & LCDC.BG_ENABLE) !== 0;
    const windowVisible = this.windowVisibleOnLine(line);
    if (windowVisible) this.windowTriggered = true;
    for (let x = 0; x < SCREEN_WIDTH; x++) {
      let colorId = 0;
      if (bgEnabled) {
        const useWindow = windowVisible && x + 7 >= this.wx;
        if (useWindow) {
          const wx = x + 7 - this.wx;
          const wy = this.windowLine;
          colorId = this.fetchTilePixel(
            this.windowMapBase(),
            (wx >> 3) & 31,
            (wy >> 3) & 31,
            wx & 7,
            wy & 7,
          );
        } else {
          const bgX = (x + this.scx) & 0xff;
          const bgY = (line + this.scy) & 0xff;
          colorId = this.fetchTilePixel(
            this.bgMapBase(),
            bgX >> 3,
            bgY >> 3,
            bgX & 7,
            bgY & 7,
          );
        }
      }
      this.bgColorIds[x] = colorId;
      this.framebuffer[rowOffset + x] = (this.bgp >> (colorId * 2)) & 0x03;
    }
  }

  collectSprites(line) {
    const height = (this.lcdc & LCDC.OBJ_SIZE) !== 0 ? 16 : 8;
    const sprites = [];
    for (let i = 0; i < 40 && sprites.length < 10; i++) {
      const offset = i * 4;
      const y = this.mmu.oam[offset] - 16;
      const x = this.mmu.oam[offset + 1] - 8;
      const tile = this.mmu.oam[offset + 2];
      const attrs = this.mmu.oam[offset + 3];
      if (line < y || line >= y + height) continue;
      sprites.push({ index: i, y, x, tile, attrs, height });
    }
    sprites.sort((a, b) => (a.x - b.x) || (a.index - b.index));
    return sprites;
  }

  spritePixel(sprite, line, screenX) {
    let row = line - sprite.y;
    let column = screenX - sprite.x;
    if ((sprite.attrs & 0x40) !== 0) row = sprite.height - 1 - row;
    if ((sprite.attrs & 0x20) !== 0) column = 7 - column;
    let tile = sprite.tile;
    if (sprite.height === 16) {
      tile = (tile & 0xfe) + (row >= 8 ? 1 : 0);
      row &= 7;
    }
    const dataAddress = tile * 16 + row * 2;
    const low = this.mmu.vram[dataAddress & 0x1fff];
    const high = this.mmu.vram[(dataAddress + 1) & 0x1fff];
    const bit = 7 - column;
    return (((high >> bit) & 1) << 1) | ((low >> bit) & 1);
  }

  renderSprites(line, rowOffset) {
    if ((this.lcdc & LCDC.OBJ_ENABLE) === 0) return;
    const sprites = this.collectSprites(line);
    const drawn = new Uint8Array(SCREEN_WIDTH);
    for (const sprite of sprites) {
      const palette = (sprite.attrs & 0x10) !== 0 ? this.obp1 : this.obp0;
      const behindBg = (sprite.attrs & 0x80) !== 0;
      for (let column = 0; column < 8; column++) {
        const screenX = sprite.x + column;
        if (screenX < 0 || screenX >= SCREEN_WIDTH) continue;
        if (drawn[screenX]) continue;
        const colorId = this.spritePixel(sprite, line, screenX);
        if (colorId === 0) continue;
        drawn[screenX] = 1;
        if (behindBg && this.bgColorIds[screenX] !== 0) continue;
        this.framebuffer[rowOffset + screenX] = (palette >> (colorId * 2)) & 0x03;
      }
    }
  }

  renderFrame() {
    for (let line = 0; line < SCREEN_HEIGHT; line++) {
      this.windowLine = this.windowVisibleOnLine(line) ? Math.max(0, line - this.wy) : this.windowLine;
      this.renderScanline(line);
    }
    return this.framebuffer;
  }

  toRgba(palette = DMG_PALETTE) {
    const rgba = new Uint8ClampedArray(SCREEN_WIDTH * SCREEN_HEIGHT * 4);
    for (let i = 0; i < this.framebuffer.length; i++) {
      const [r, g, b] = palette[this.framebuffer[i] & 0x03];
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }

  checksum() {
    let hash = 0x811c9dc5;
    for (let i = 0; i < this.framebuffer.length; i++) {
      hash ^= this.framebuffer[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }

  serialize() {
    return {
      lcdc: this.lcdc,
      stat: this.stat,
      scy: this.scy,
      scx: this.scx,
      ly: this.ly,
      lyc: this.lyc,
      bgp: this.bgp,
      obp0: this.obp0,
      obp1: this.obp1,
      wy: this.wy,
      wx: this.wx,
      dot: this.dot,
      mode: this.mode,
      windowLine: this.windowLine,
      frameCount: this.frameCount,
      framebuffer: Array.from(this.framebuffer),
    };
  }

  deserialize(state) {
    if (!state) return;
    this.lcdc = state.lcdc ?? 0x91;
    this.stat = state.stat ?? 0x85;
    this.scy = state.scy ?? 0;
    this.scx = state.scx ?? 0;
    this.ly = state.ly ?? 0;
    this.lyc = state.lyc ?? 0;
    this.bgp = state.bgp ?? 0xfc;
    this.obp0 = state.obp0 ?? 0xff;
    this.obp1 = state.obp1 ?? 0xff;
    this.wy = state.wy ?? 0;
    this.wx = state.wx ?? 0;
    this.dot = state.dot ?? 0;
    this.mode = state.mode ?? 2;
    this.windowLine = state.windowLine ?? 0;
    this.frameCount = state.frameCount ?? 0;
    if (Array.isArray(state.framebuffer)) this.framebuffer.set(state.framebuffer);
    this.syncMmuState();
  }
}
