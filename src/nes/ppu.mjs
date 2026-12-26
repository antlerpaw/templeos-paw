import { MIRRORING } from "./ines.mjs";
import { paletteIndexToAbgr } from "./palette.mjs";

export const SCREEN_WIDTH = 256;
export const SCREEN_HEIGHT = 240;

export class PPU {
  constructor(mapper) {
    this.mapper = mapper;
    this.vram = new Uint8Array(0x800);
    this.palette = new Uint8Array(32);
    this.oam = new Uint8Array(256);
    this.framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.indexedFramebuffer = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT);
    this.onNmi = null;
    this.reset();
  }

  reset() {
    this.ctrl = 0;
    this.mask = 0;
    this.status = 0;
    this.oamAddr = 0;
    this.v = 0;
    this.t = 0;
    this.x = 0;
    this.w = false;
    this.readBuffer = 0;
    this.scanline = 0;
    this.dot = 0;
    this.frame = 0;
    this.oddFrame = false;
    this.bgShiftLo = 0;
    this.bgShiftHi = 0;
    this.attrShiftLo = 0;
    this.attrShiftHi = 0;
    this.nextTileId = 0;
    this.nextTileAttr = 0;
    this.nextTileLo = 0;
    this.nextTileHi = 0;
    this.spriteLine = [];
    this.spriteLineY = -1;
    this.frameComplete = false;
  }

  renderingEnabled() {
    return (this.mask & 0x18) !== 0;
  }

  backgroundEnabled() {
    return (this.mask & 0x08) !== 0;
  }

  spritesEnabled() {
    return (this.mask & 0x10) !== 0;
  }

  nmiEnabled() {
    return (this.ctrl & 0x80) !== 0;
  }

  spriteHeight() {
    return (this.ctrl & 0x20) !== 0 ? 16 : 8;
  }

  backgroundPatternBase() {
    return (this.ctrl & 0x10) !== 0 ? 0x1000 : 0x0000;
  }

  spritePatternBase() {
    return (this.ctrl & 0x08) !== 0 ? 0x1000 : 0x0000;
  }

  vramIncrement() {
    return (this.ctrl & 0x04) !== 0 ? 32 : 1;
  }

  nametableIndex(address) {
    const addr = 0x2000 + (address & 0x0fff);
    const table = (addr >> 10) & 0x03;
    const mirroring = this.mapper.mirroring();
    let physical;
    if (mirroring === MIRRORING.VERTICAL) {
      physical = table & 0x01;
    } else if (mirroring === MIRRORING.SINGLE_LOW) {
      physical = 0;
    } else if (mirroring === MIRRORING.SINGLE_HIGH) {
      physical = 1;
    } else if (mirroring === MIRRORING.FOUR_SCREEN) {
      physical = table & 0x01;
    } else {
      physical = (table >> 1) & 0x01;
    }
    return physical * 0x400 + (addr & 0x03ff);
  }

  paletteIndex(address) {
    let index = address & 0x1f;
    if (index === 0x10 || index === 0x14 || index === 0x18 || index === 0x1c) {
      index -= 0x10;
    }
    return index;
  }

  ppuRead(address) {
    let addr = address & 0x3fff;
    if (addr < 0x2000) {
      return this.mapper.ppuRead(addr) & 0xff;
    }
    if (addr < 0x3f00) {
      return this.vram[this.nametableIndex(addr)];
    }
    addr = 0x3f00 + (addr & 0x1f);
    let value = this.palette[this.paletteIndex(addr)];
    if ((this.mask & 0x01) !== 0) {
      value &= 0x30;
    }
    return value & 0x3f;
  }

  ppuWrite(address, value) {
    let addr = address & 0x3fff;
    const byte = value & 0xff;
    if (addr < 0x2000) {
      this.mapper.ppuWrite(addr, byte);
      return;
    }
    if (addr < 0x3f00) {
      this.vram[this.nametableIndex(addr)] = byte;
      return;
    }
    addr = 0x3f00 + (addr & 0x1f);
    this.palette[this.paletteIndex(addr)] = byte & 0x3f;
  }

  cpuRead(register) {
    switch (register & 0x07) {
      case 2: {
        const value = (this.status & 0xe0) | (this.readBuffer & 0x1f);
        this.status &= ~0x80;
        this.w = false;
        return value;
      }
      case 4:
        return this.oam[this.oamAddr];
      case 7: {
        let value;
        const addr = this.v & 0x3fff;
        if (addr >= 0x3f00) {
          value = this.ppuRead(addr);
          this.readBuffer = this.ppuRead(addr - 0x1000);
        } else {
          value = this.readBuffer;
          this.readBuffer = this.ppuRead(addr);
        }
        this.v = (this.v + this.vramIncrement()) & 0x7fff;
        return value;
      }
      default:
        return this.readBuffer & 0xff;
    }
  }

  cpuWrite(register, value) {
    const byte = value & 0xff;
    switch (register & 0x07) {
      case 0: {
        const wasNmiEnabled = this.nmiEnabled();
        this.ctrl = byte;
        this.t = (this.t & 0xf3ff) | ((byte & 0x03) << 10);
        if (!wasNmiEnabled && this.nmiEnabled() && (this.status & 0x80) !== 0) {
          this.fireNmi();
        }
        break;
      }
      case 1:
        this.mask = byte;
        break;
      case 2:
        break;
      case 3:
        this.oamAddr = byte;
        break;
      case 4:
        this.oam[this.oamAddr] = byte;
        this.oamAddr = (this.oamAddr + 1) & 0xff;
        break;
      case 5:
        if (!this.w) {
          this.x = byte & 0x07;
          this.t = (this.t & 0xffe0) | (byte >> 3);
        } else {
          this.t = (this.t & 0x8c1f) | ((byte & 0x07) << 12) | ((byte & 0xf8) << 2);
        }
        this.w = !this.w;
        break;
      case 6:
        if (!this.w) {
          this.t = (this.t & 0x00ff) | ((byte & 0x3f) << 8);
        } else {
          this.t = (this.t & 0xff00) | byte;
          this.v = this.t;
        }
        this.w = !this.w;
        break;
      case 7:
        this.ppuWrite(this.v & 0x3fff, byte);
        this.v = (this.v + this.vramIncrement()) & 0x7fff;
        break;
      default:
        break;
    }
  }

  fireNmi() {
    if (this.onNmi) {
      this.onNmi();
    }
  }

  incrementCoarseX() {
    if ((this.v & 0x001f) === 31) {
      this.v &= ~0x001f;
      this.v ^= 0x0400;
    } else {
      this.v += 1;
    }
  }

  incrementY() {
    if ((this.v & 0x7000) !== 0x7000) {
      this.v += 0x1000;
      return;
    }
    this.v &= ~0x7000;
    let coarseY = (this.v >> 5) & 0x1f;
    if (coarseY === 29) {
      coarseY = 0;
      this.v ^= 0x0800;
    } else if (coarseY === 31) {
      coarseY = 0;
    } else {
      coarseY += 1;
    }
    this.v = (this.v & ~0x03e0) | (coarseY << 5);
  }

  copyHorizontalBits() {
    this.v = (this.v & ~0x041f) | (this.t & 0x041f);
  }

  copyVerticalBits() {
    this.v = (this.v & ~0x7be0) | (this.t & 0x7be0);
  }

  loadBackgroundShifters() {
    this.bgShiftLo = (this.bgShiftLo & 0xff00) | this.nextTileLo;
    this.bgShiftHi = (this.bgShiftHi & 0xff00) | this.nextTileHi;
    const attrLo = (this.nextTileAttr & 0x01) !== 0 ? 0xff : 0x00;
    const attrHi = (this.nextTileAttr & 0x02) !== 0 ? 0xff : 0x00;
    this.attrShiftLo = (this.attrShiftLo & 0xff00) | attrLo;
    this.attrShiftHi = (this.attrShiftHi & 0xff00) | attrHi;
  }

  shiftBackgroundShifters() {
    this.bgShiftLo = (this.bgShiftLo << 1) & 0xffff;
    this.bgShiftHi = (this.bgShiftHi << 1) & 0xffff;
    this.attrShiftLo = (this.attrShiftLo << 1) & 0xffff;
    this.attrShiftHi = (this.attrShiftHi << 1) & 0xffff;
  }

  fetchBackgroundByte(phase) {
    if (phase === 0) {
      const address = 0x2000 | (this.v & 0x0fff);
      this.nextTileId = this.ppuRead(address);
    } else if (phase === 2) {
      const address =
        0x23c0 |
        (this.v & 0x0c00) |
        ((this.v >> 4) & 0x38) |
        ((this.v >> 2) & 0x07);
      let attr = this.ppuRead(address);
      if ((this.v & 0x02) !== 0) {
        attr >>= 2;
      }
      if ((this.v & 0x40) !== 0) {
        attr >>= 4;
      }
      this.nextTileAttr = attr & 0x03;
    } else if (phase === 4) {
      const fineY = (this.v >> 12) & 0x07;
      const address = this.backgroundPatternBase() + this.nextTileId * 16 + fineY;
      this.nextTileLo = this.ppuRead(address);
    } else if (phase === 6) {
      const fineY = (this.v >> 12) & 0x07;
      const address = this.backgroundPatternBase() + this.nextTileId * 16 + fineY + 8;
      this.nextTileHi = this.ppuRead(address);
    }
  }

  evaluateSprites(scanline) {
    const height = this.spriteHeight();
    const found = [];
    let overflow = false;
    for (let i = 0; i < 64; i += 1) {
      const y = this.oam[i * 4];
      const tile = this.oam[i * 4 + 1];
      const attr = this.oam[i * 4 + 2];
      const x = this.oam[i * 4 + 3];
      const row = scanline - y;
      if (row < 0 || row >= height) {
        continue;
      }
      if (found.length >= 8) {
        overflow = true;
        continue;
      }
      let patternRow = row;
      if ((attr & 0x80) !== 0) {
        patternRow = height - 1 - row;
      }
      let tileIndex = tile;
      let base = this.spritePatternBase();
      if (height === 16) {
        base = (tile & 0x01) !== 0 ? 0x1000 : 0x0000;
        tileIndex = tile & 0xfe;
        if (patternRow >= 8) {
          tileIndex += 1;
          patternRow -= 8;
        }
      }
      const address = base + tileIndex * 16 + patternRow;
      let lo = this.ppuRead(address);
      let hi = this.ppuRead(address + 8);
      if ((attr & 0x40) !== 0) {
        lo = reverseBits(lo);
        hi = reverseBits(hi);
      }
      found.push({
        index: i,
        x,
        lo,
        hi,
        palette: attr & 0x03,
        priority: (attr & 0x20) !== 0,
      });
    }
    if (overflow && this.renderingEnabled()) {
      this.status |= 0x20;
    }
    this.spriteLine = found;
    this.spriteLineY = scanline;
  }

  backgroundPixel(screenX) {
    if (!this.backgroundEnabled()) {
      return { value: 0, palette: 0 };
    }
    if (screenX < 8 && (this.mask & 0x02) === 0) {
      return { value: 0, palette: 0 };
    }
    const bit = 0x8000 >> this.x;
    const lo = (this.bgShiftLo & bit) !== 0 ? 1 : 0;
    const hi = (this.bgShiftHi & bit) !== 0 ? 2 : 0;
    const attrLo = (this.attrShiftLo & bit) !== 0 ? 1 : 0;
    const attrHi = (this.attrShiftHi & bit) !== 0 ? 2 : 0;
    return { value: lo | hi, palette: attrLo | attrHi };
  }

  spritePixel(screenX) {
    if (!this.spritesEnabled()) {
      return null;
    }
    if (screenX < 8 && (this.mask & 0x04) === 0) {
      return null;
    }
    for (const sprite of this.spriteLine) {
      const offset = screenX - sprite.x;
      if (offset < 0 || offset > 7) {
        continue;
      }
      const bit = 0x80 >> offset;
      const lo = (sprite.lo & bit) !== 0 ? 1 : 0;
      const hi = (sprite.hi & bit) !== 0 ? 2 : 0;
      const value = lo | hi;
      if (value === 0) {
        continue;
      }
      return {
        value,
        palette: sprite.palette,
        priority: sprite.priority,
        index: sprite.index,
      };
    }
    return null;
  }

  renderPixel() {
    const screenX = this.dot - 1;
    const screenY = this.scanline;
    if (screenX < 0 || screenX >= SCREEN_WIDTH) {
      return;
    }
    if (screenY < 0 || screenY >= SCREEN_HEIGHT) {
      return;
    }
    const bg = this.backgroundPixel(screenX);
    const sprite = this.spritePixel(screenX);
    if (
      sprite !== null &&
      sprite.index === 0 &&
      bg.value !== 0 &&
      screenX < 255 &&
      this.backgroundEnabled() &&
      this.spritesEnabled()
    ) {
      const leftClipped =
        screenX < 8 && ((this.mask & 0x02) === 0 || (this.mask & 0x04) === 0);
      if (!leftClipped) {
        this.status |= 0x40;
      }
    }
    let paletteAddress;
    if (bg.value === 0 && sprite === null) {
      paletteAddress = 0x3f00;
    } else if (bg.value === 0) {
      paletteAddress = 0x3f10 + sprite.palette * 4 + sprite.value;
    } else if (sprite === null) {
      paletteAddress = 0x3f00 + bg.palette * 4 + bg.value;
    } else if (!sprite.priority) {
      paletteAddress = 0x3f10 + sprite.palette * 4 + sprite.value;
    } else {
      paletteAddress = 0x3f00 + bg.palette * 4 + bg.value;
    }
    const colorIndex = this.ppuRead(paletteAddress);
    const position = screenY * SCREEN_WIDTH + screenX;
    this.indexedFramebuffer[position] = colorIndex;
    this.framebuffer[position] = paletteIndexToAbgr(
      colorIndex,
      (this.mask & 0x01) !== 0,
      (this.mask >> 5) & 0x07,
    );
  }

  stepDot() {
    const visible = this.scanline >= 0 && this.scanline < SCREEN_HEIGHT;
    const preRender = this.scanline === 261;
    if (visible && this.dot === 0 && this.spriteLineY !== this.scanline) {
      this.evaluateSprites(this.scanline);
    }
    if (visible || preRender) {
      if (visible && this.dot >= 1 && this.dot <= 256) {
        this.renderPixel();
      }
      if (this.renderingEnabled()) {
        if ((this.dot >= 1 && this.dot <= 256) || (this.dot >= 321 && this.dot <= 336)) {
          const phase = (this.dot - 1) % 8;
          this.fetchBackgroundByte(phase);
          this.shiftBackgroundShifters();
          if (phase === 7) {
            this.loadBackgroundShifters();
            this.incrementCoarseX();
          }
        }
        if (this.dot === 256) {
          this.incrementY();
        }
        if (this.dot === 257) {
          this.copyHorizontalBits();
        }
        if (preRender && this.dot >= 280 && this.dot <= 304) {
          this.copyVerticalBits();
        }
      }
    }
    if (this.scanline === 241 && this.dot === 1) {
      this.status |= 0x80;
      if (this.nmiEnabled()) {
        this.fireNmi();
      }
    }
    if (preRender && this.dot === 1) {
      this.status &= ~0xe0;
      this.spriteLineY = -1;
    }
    this.dot += 1;
    if (this.scanline === 261 && this.dot === 340 && this.oddFrame && this.renderingEnabled()) {
      this.dot = 341;
    }
    if (this.dot > 340) {
      this.dot = 0;
      this.scanline += 1;
      if (this.scanline > 261) {
        this.scanline = 0;
        this.frame += 1;
        this.oddFrame = !this.oddFrame;
        this.frameComplete = true;
      }
    }
  }

  step(cycles) {
    const dots = cycles * 3;
    for (let i = 0; i < dots; i += 1) {
      this.stepDot();
    }
  }

  runFrame(maxDots = 400000) {
    this.frameComplete = false;
    let dots = 0;
    while (!this.frameComplete && dots < maxDots) {
      this.stepDot();
      dots += 1;
    }
    return dots;
  }

  setNametableByte(address, value) {
    this.ppuWrite(address, value);
  }

  getPixel(x, y) {
    return this.framebuffer[y * SCREEN_WIDTH + x];
  }

  getIndexedPixel(x, y) {
    return this.indexedFramebuffer[y * SCREEN_WIDTH + x];
  }

  serialize() {
    return {
      ctrl: this.ctrl,
      mask: this.mask,
      status: this.status,
      oamAddr: this.oamAddr,
      v: this.v,
      t: this.t,
      x: this.x,
      w: this.w,
      readBuffer: this.readBuffer,
      scanline: this.scanline,
      dot: this.dot,
      frame: this.frame,
      oddFrame: this.oddFrame,
      vram: Array.from(this.vram),
      palette: Array.from(this.palette),
      oam: Array.from(this.oam),
      framebuffer: Array.from(this.framebuffer),
      indexedFramebuffer: Array.from(this.indexedFramebuffer),
      bgShiftLo: this.bgShiftLo,
      bgShiftHi: this.bgShiftHi,
      attrShiftLo: this.attrShiftLo,
      attrShiftHi: this.attrShiftHi,
      nextTileId: this.nextTileId,
      nextTileAttr: this.nextTileAttr,
      nextTileLo: this.nextTileLo,
      nextTileHi: this.nextTileHi,
    };
  }

  restore(state) {
    this.ctrl = state.ctrl & 0xff;
    this.mask = state.mask & 0xff;
    this.status = state.status & 0xff;
    this.oamAddr = state.oamAddr & 0xff;
    this.v = state.v & 0x7fff;
    this.t = state.t & 0x7fff;
    this.x = state.x & 0x07;
    this.w = Boolean(state.w);
    this.readBuffer = state.readBuffer & 0xff;
    this.scanline = state.scanline;
    this.dot = state.dot;
    this.frame = state.frame;
    this.oddFrame = Boolean(state.oddFrame);
    this.vram.set(state.vram);
    this.palette.set(state.palette);
    this.oam.set(state.oam);
    if (state.framebuffer) {
      this.framebuffer.set(state.framebuffer);
    }
    if (state.indexedFramebuffer) {
      this.indexedFramebuffer.set(state.indexedFramebuffer);
    }
    this.bgShiftLo = state.bgShiftLo & 0xffff;
    this.bgShiftHi = state.bgShiftHi & 0xffff;
    this.attrShiftLo = state.attrShiftLo & 0xffff;
    this.attrShiftHi = state.attrShiftHi & 0xffff;
    this.nextTileId = state.nextTileId & 0xff;
    this.nextTileAttr = state.nextTileAttr & 0x03;
    this.nextTileLo = state.nextTileLo & 0xff;
    this.nextTileHi = state.nextTileHi & 0xff;
    this.spriteLine = [];
    this.spriteLineY = -1;
  }
}

export function reverseBits(value) {
  let result = 0;
  let input = value & 0xff;
  for (let i = 0; i < 8; i += 1) {
    result = (result << 1) | (input & 1);
    input >>= 1;
  }
  return result;
}
