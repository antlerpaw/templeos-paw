// Tile/sprite video unit: 192x144, 2bpp tiles, two 32x32 tilemaps,
// a window layer and 40 sprites (8x8 or 8x16) with flipping and priority.

import {
  DOTS_PER_LINE,
  IO,
  LCDC,
  LINES_PER_FRAME,
  MAX_SPRITES,
  OAM_BYTES,
  PALETTE_THEMES,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  SPRITES_PER_LINE,
  VRAM_SIZE,
} from './constants.mjs';

export const VIDEO_MODE = Object.freeze({
  HBLANK: 0,
  VBLANK: 1,
  OAM_SCAN: 2,
  DRAWING: 3,
});

export class Video {
  constructor() {
    this.vram = new Uint8Array(VRAM_SIZE);
    this.oam = new Uint8Array(OAM_BYTES);
    this.framebuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.reset();
  }

  reset() {
    this.lcdc = 0x91;
    this.statInterruptEnable = 0;
    this.scy = 0;
    this.scx = 0;
    this.ly = 0;
    this.lyc = 0;
    this.bgp = 0xe4;
    this.obp0 = 0xe4;
    this.obp1 = 0xe4;
    this.wy = 0;
    this.wx = 7;
    this.dot = 0;
    this.mode = VIDEO_MODE.OAM_SCAN;
    this.windowLine = 0;
    this.windowDrawnThisLine = false;
    this.statLine = false;
    this.frameCount = 0;
    this.frameReady = false;
    this.onVblank = null;
    this.onStatInterrupt = null;
    this.onHblank = null;
    this.framebuffer.fill(0);
  }

  get enabled() {
    return (this.lcdc & LCDC.ENABLE) !== 0;
  }

  get coincidence() {
    return this.ly === this.lyc;
  }

  readRegister(address) {
    switch (address) {
      case IO.LCDC: return this.lcdc;
      case IO.STAT:
        return (
          0x80 |
          this.statInterruptEnable |
          (this.coincidence ? 0x04 : 0) |
          (this.enabled ? this.mode : 0)
        );
      case IO.SCY: return this.scy;
      case IO.SCX: return this.scx;
      case IO.LY: return this.enabled ? this.ly : 0;
      case IO.LYC: return this.lyc;
      case IO.BGP: return this.bgp;
      case IO.OBP0: return this.obp0;
      case IO.OBP1: return this.obp1;
      case IO.WY: return this.wy;
      case IO.WX: return this.wx;
      default: return 0xff;
    }
  }

  writeRegister(address, value) {
    value &= 0xff;
    switch (address) {
      case IO.LCDC: {
        const wasEnabled = this.enabled;
        this.lcdc = value;
        if (wasEnabled && !this.enabled) {
          this.ly = 0;
          this.dot = 0;
          this.mode = VIDEO_MODE.HBLANK;
          this.windowLine = 0;
          this.framebuffer.fill(0);
        } else if (!wasEnabled && this.enabled) {
          this.ly = 0;
          this.dot = 0;
          this.mode = VIDEO_MODE.OAM_SCAN;
          this.windowLine = 0;
        }
        this.updateStatLine();
        break;
      }
      case IO.STAT:
        this.statInterruptEnable = value & 0x78;
        this.updateStatLine();
        break;
      case IO.SCY: this.scy = value; break;
      case IO.SCX: this.scx = value; break;
      case IO.LY: break;
      case IO.LYC:
        this.lyc = value;
        this.updateStatLine();
        break;
      case IO.BGP: this.bgp = value; break;
      case IO.OBP0: this.obp0 = value; break;
      case IO.OBP1: this.obp1 = value; break;
      case IO.WY: this.wy = value; break;
      case IO.WX: this.wx = value; break;
      default: break;
    }
  }

  readVram(address) {
    if (this.enabled && this.mode === VIDEO_MODE.DRAWING) return 0xff;
    return this.vram[address - 0x8000];
  }

  writeVram(address, value) {
    if (this.enabled && this.mode === VIDEO_MODE.DRAWING) return;
    this.vram[address - 0x8000] = value & 0xff;
  }

  readOam(address) {
    if (
      this.enabled &&
      (this.mode === VIDEO_MODE.OAM_SCAN || this.mode === VIDEO_MODE.DRAWING)
    ) {
      return 0xff;
    }
    return this.oam[address - 0xfe00];
  }

  writeOam(address, value) {
    if (
      this.enabled &&
      (this.mode === VIDEO_MODE.OAM_SCAN || this.mode === VIDEO_MODE.DRAWING)
    ) {
      return;
    }
    this.oam[address - 0xfe00] = value & 0xff;
  }

  // DMA and HDMA write through these paths, bypassing mode restrictions.
  dmaWriteOam(index, value) {
    if (index >= 0 && index < OAM_BYTES) this.oam[index] = value & 0xff;
  }

  dmaWriteVram(offset, value) {
    if (offset >= 0 && offset < VRAM_SIZE) this.vram[offset] = value & 0xff;
  }

  updateStatLine() {
    if (!this.enabled) {
      this.statLine = false;
      return;
    }
    const enable = this.statInterruptEnable;
    const line =
      ((enable & 0x40) !== 0 && this.coincidence) ||
      ((enable & 0x20) !== 0 && this.mode === VIDEO_MODE.OAM_SCAN) ||
      ((enable & 0x10) !== 0 && this.mode === VIDEO_MODE.VBLANK) ||
      ((enable & 0x08) !== 0 && this.mode === VIDEO_MODE.HBLANK);
    if (line && !this.statLine && this.onStatInterrupt) {
      this.onStatInterrupt();
    }
    this.statLine = line;
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.updateStatLine();
    if (mode === VIDEO_MODE.HBLANK && this.onHblank) {
      this.onHblank(this.ly);
    }
  }

  step(cycles) {
    if (!this.enabled) return;
    let remaining = cycles;
    while (remaining > 0) {
      const untilLineEnd = DOTS_PER_LINE - this.dot;
      const advance = Math.min(remaining, untilLineEnd);
      const previousDot = this.dot;
      this.dot += advance;
      remaining -= advance;
      if (this.ly < SCREEN_HEIGHT) {
        if (previousDot < 80 && this.dot >= 80) {
          this.setMode(VIDEO_MODE.DRAWING);
          this.renderScanline(this.ly);
        } else if (previousDot < 252 && this.dot >= 252) {
          this.setMode(VIDEO_MODE.HBLANK);
        }
      }
      if (this.dot >= DOTS_PER_LINE) {
        this.dot = 0;
        this.advanceLine();
      }
    }
  }

  advanceLine() {
    if (this.windowDrawnThisLine) {
      this.windowLine += 1;
      this.windowDrawnThisLine = false;
    }
    this.ly += 1;
    if (this.ly === SCREEN_HEIGHT) {
      this.setMode(VIDEO_MODE.VBLANK);
      this.frameCount += 1;
      this.frameReady = true;
      if (this.onVblank) this.onVblank();
    } else if (this.ly >= LINES_PER_FRAME) {
      this.ly = 0;
      this.windowLine = 0;
      this.setMode(VIDEO_MODE.OAM_SCAN);
    } else if (this.ly < SCREEN_HEIGHT) {
      this.setMode(VIDEO_MODE.OAM_SCAN);
    }
    this.updateStatLine();
  }

  tileDataOffset(tileIndex) {
    if ((this.lcdc & LCDC.TILE_DATA) !== 0) {
      return tileIndex * 16;
    }
    const signed = tileIndex >= 0x80 ? tileIndex - 0x100 : tileIndex;
    return 0x1000 + signed * 16;
  }

  tilePixel(tileIndex, x, y) {
    const offset = this.tileDataOffset(tileIndex) + y * 2;
    const low = this.vram[offset];
    const high = this.vram[offset + 1];
    const bit = 7 - x;
    return (((high >> bit) & 1) << 1) | ((low >> bit) & 1);
  }

  spriteTilePixel(tileIndex, x, y) {
    const offset = (tileIndex & 0xff) * 16 + y * 2;
    const low = this.vram[offset];
    const high = this.vram[offset + 1];
    const bit = 7 - x;
    return (((high >> bit) & 1) << 1) | ((low >> bit) & 1);
  }

  backgroundPixel(screenX, screenY) {
    const bgEnabled = (this.lcdc & LCDC.BG_ENABLE) !== 0;
    if (!bgEnabled) return { color: 0, shade: 0 };
    const windowVisible =
      (this.lcdc & LCDC.WINDOW_ENABLE) !== 0 &&
      screenY >= this.wy &&
      screenX >= this.wx - 7 &&
      this.wx <= SCREEN_WIDTH + 6;
    let mapBase;
    let pixelX;
    let pixelY;
    if (windowVisible) {
      mapBase = (this.lcdc & LCDC.WINDOW_MAP) !== 0 ? 0x1c00 : 0x1800;
      pixelX = screenX - (this.wx - 7);
      pixelY = this.windowLine;
      this.windowDrawnThisLine = true;
    } else {
      mapBase = (this.lcdc & LCDC.BG_MAP) !== 0 ? 0x1c00 : 0x1800;
      pixelX = (screenX + this.scx) & 0xff;
      pixelY = (screenY + this.scy) & 0xff;
    }
    const tileX = pixelX >> 3;
    const tileY = pixelY >> 3;
    const tileIndex = this.vram[mapBase + tileY * 32 + tileX];
    const color = this.tilePixel(tileIndex, pixelX & 7, pixelY & 7);
    const shade = (this.bgp >> (color * 2)) & 3;
    return { color, shade };
  }

  spritesOnLine(line) {
    const tall = (this.lcdc & LCDC.SPRITE_TALL) !== 0;
    const height = tall ? 16 : 8;
    const found = [];
    for (let i = 0; i < MAX_SPRITES; i += 1) {
      const base = i * 4;
      const spriteY = this.oam[base] - 16;
      if (line >= spriteY && line < spriteY + height) {
        found.push({
          index: i,
          y: spriteY,
          x: this.oam[base + 1] - 8,
          tile: this.oam[base + 2],
          attr: this.oam[base + 3],
        });
        if (found.length >= SPRITES_PER_LINE) break;
      }
    }
    return found;
  }

  renderScanline(line) {
    if (line < 0 || line >= SCREEN_HEIGHT) return;
    const rowStart = line * SCREEN_WIDTH;
    const bgColors = new Uint8Array(SCREEN_WIDTH);
    for (let x = 0; x < SCREEN_WIDTH; x += 1) {
      const pixel = this.backgroundPixel(x, line);
      bgColors[x] = pixel.color;
      this.framebuffer[rowStart + x] = pixel.shade;
    }
    if ((this.lcdc & LCDC.SPRITES_ENABLE) === 0) return;
    const tall = (this.lcdc & LCDC.SPRITE_TALL) !== 0;
    const height = tall ? 16 : 8;
    const sprites = this.spritesOnLine(line);
    // Draw in reverse OAM order so earlier sprites win overlapping pixels.
    for (let s = sprites.length - 1; s >= 0; s -= 1) {
      const sprite = sprites[s];
      if (sprite.x <= -8 || sprite.x >= SCREEN_WIDTH) continue;
      let row = line - sprite.y;
      if ((sprite.attr & 0x40) !== 0) row = height - 1 - row;
      let tile = sprite.tile;
      if (tall) {
        tile &= 0xfe;
        if (row >= 8) {
          tile += 1;
          row -= 8;
        }
      }
      const palette = (sprite.attr & 0x10) !== 0 ? this.obp1 : this.obp0;
      const behindBg = (sprite.attr & 0x80) !== 0;
      for (let px = 0; px < 8; px += 1) {
        const screenX = sprite.x + px;
        if (screenX < 0 || screenX >= SCREEN_WIDTH) continue;
        const sourceX = (sprite.attr & 0x20) !== 0 ? 7 - px : px;
        const color = this.spriteTilePixel(tile, sourceX, row);
        if (color === 0) continue;
        if (behindBg && bgColors[screenX] !== 0) continue;
        this.framebuffer[rowStart + screenX] =
          (palette >> (color * 2)) & 3;
      }
    }
  }

  renderFrame() {
    const savedWindowLine = this.windowLine;
    this.windowLine = 0;
    for (let line = 0; line < SCREEN_HEIGHT; line += 1) {
      this.windowDrawnThisLine = false;
      this.renderScanline(line);
      if (this.windowDrawnThisLine) this.windowLine += 1;
    }
    this.windowDrawnThisLine = false;
    this.windowLine = savedWindowLine;
    return this.framebuffer;
  }

  toRGBA(themeName = 'paw', target = null) {
    const theme = PALETTE_THEMES[themeName] ?? PALETTE_THEMES.paw;
    const out =
      target ?? new Uint8ClampedArray(SCREEN_WIDTH * SCREEN_HEIGHT * 4);
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      const rgba = theme[this.framebuffer[i] & 3];
      out[i * 4] = rgba[0];
      out[i * 4 + 1] = rgba[1];
      out[i * 4 + 2] = rgba[2];
      out[i * 4 + 3] = rgba[3];
    }
    return out;
  }

  shadeHistogram() {
    const counts = [0, 0, 0, 0];
    for (const shade of this.framebuffer) counts[shade & 3] += 1;
    return counts;
  }

  snapshotState() {
    return {
      vram: new Uint8Array(this.vram),
      oam: new Uint8Array(this.oam),
      framebuffer: new Uint8Array(this.framebuffer),
      lcdc: this.lcdc,
      statInterruptEnable: this.statInterruptEnable,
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
      windowDrawnThisLine: this.windowDrawnThisLine,
      statLine: this.statLine,
      frameCount: this.frameCount,
    };
  }

  restoreState(state) {
    this.vram.set(state.vram);
    this.oam.set(state.oam);
    this.framebuffer.set(state.framebuffer);
    this.lcdc = state.lcdc;
    this.statInterruptEnable = state.statInterruptEnable;
    this.scy = state.scy;
    this.scx = state.scx;
    this.ly = state.ly;
    this.lyc = state.lyc;
    this.bgp = state.bgp;
    this.obp0 = state.obp0;
    this.obp1 = state.obp1;
    this.wy = state.wy;
    this.wx = state.wx;
    this.dot = state.dot;
    this.mode = state.mode;
    this.windowLine = state.windowLine;
    this.windowDrawnThisLine = state.windowDrawnThisLine;
    this.statLine = state.statLine;
    this.frameCount = state.frameCount;
    this.frameReady = false;
  }
}
