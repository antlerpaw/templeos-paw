import { blendRgb555, clamp, decodeU16BE, encodeU16BE, rgb555ToRgba, unpackRgb555 } from "./util.mjs";
export const VDP2_LAYER = Object.freeze({
  nbg0: "nbg0",
  nbg1: "nbg1",
  nbg2: "nbg2",
  nbg3: "nbg3",
  rbg0: "rbg0",
  sprite: "sprite",
  back: "back",
});
export class Vdp2Layer {
  constructor(name) {
    this.name = name;
    this.enabled = false;
    this.priority = 0;
    this.scrollX = 0;
    this.scrollY = 0;
    this.mapAddress = 0;
    this.charAddress = 0;
    this.mapWidthTiles = 64;
    this.mapHeightTiles = 64;
    this.tileWidth = 8;
    this.tileHeight = 8;
    this.colorMode = 0;
    this.paletteBank = 0;
    this.mosaicX = 1;
    this.mosaicY = 1;
    this.lineScrollAddress = -1;
    this.lineScrollHorizontal = true;
    this.lineScrollVertical = false;
    this.windowEnabled = false;
    this.windowInvert = false;
    this.colorCalcEnabled = false;
    this.colorCalcRatio = 0.5;
    this.rotation = null;
    this.transparentZero = true;
    this.repeatX = true;
    this.repeatY = true;
  }
  configure(config) {
    for (const [key, value] of Object.entries(config)) {
      if (key in this) this[key] = value;
    }
    return this;
  }
  serialize() {
    return { ...this, rotation: this.rotation ? { ...this.rotation } : null };
  }
  deserialize(state) {
    Object.assign(this, state);
    this.rotation = state.rotation ? { ...state.rotation } : null;
  }
}
export class VDP2 {
  constructor(options = {}) {
    this.vram = options.vram ?? new Uint8Array(512 * 1024);
    this.cram = options.cram ?? new Uint8Array(4 * 1024);
    this.width = options.width ?? 320;
    this.height = options.height ?? 224;
    this.registers = new Uint16Array(256);
    this.layers = {
      nbg0: new Vdp2Layer("nbg0"),
      nbg1: new Vdp2Layer("nbg1"),
      nbg2: new Vdp2Layer("nbg2"),
      nbg3: new Vdp2Layer("nbg3"),
      rbg0: new Vdp2Layer("rbg0"),
    };
    this.layers.nbg0.priority = 3;
    this.layers.nbg1.priority = 2;
    this.layers.nbg2.priority = 1;
    this.layers.nbg3.priority = 0;
    this.layers.rbg0.priority = 4;
    this.spritePriority = 5;
    this.spriteEnabled = true;
    this.backColor = 0x0000;
    this.lineBackAddress = -1;
    this.windowRects = [
      { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1, enabled: false },
      { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1, enabled: false },
    ];
    this.colorCalcMode = 0;
    this.colorOffset = { r: 0, g: 0, b: 0 };
    this.displayEnabled = true;
    this.interlace = false;
    this.scanline = 0;
    this.frameCount = 0;
    this.vblank = false;
    this.hblank = false;
    this.output = new Uint32Array(this.width * this.height);
    this.priorityOutput = new Uint8Array(this.width * this.height);
    this.layerOutput = new Int16Array(this.width * this.height);
  }
  resize(width, height) {
    this.width = clamp(width | 0, 16, 704);
    this.height = clamp(height | 0, 16, 512);
    this.output = new Uint32Array(this.width * this.height);
    this.priorityOutput = new Uint8Array(this.width * this.height);
    this.layerOutput = new Int16Array(this.width * this.height);
  }
  layer(name) {
    const found = this.layers[name];
    if (!found) throw new RangeError(`unknown vdp2 layer ${name}`);
    return found;
  }
  setPalette(index, color) {
    const off = (index & 0x7ff) * 2;
    encodeU16BE(this.cram, off, color & 0x7fff);
  }
  getPalette(index) {
    const off = (index & 0x7ff) * 2;
    return decodeU16BE(this.cram, off) & 0x7fff;
  }
  setPaletteRgb(index, r, g, b) {
    const color = ((clamp(r, 0, 255) >> 3) << 10) | ((clamp(g, 0, 255) >> 3) << 5) | (clamp(b, 0, 255) >> 3);
    this.setPalette(index, color);
    return color;
  }
  loadPalette(startIndex, colors) {
    colors.forEach((color, i) => this.setPalette(startIndex + i, color));
    return colors.length;
  }
  vramRead16(address) {
    return decodeU16BE(this.vram, address & (this.vram.length - 2));
  }
  vramWrite16(address, value) {
    encodeU16BE(this.vram, address & (this.vram.length - 2), value & 0xffff);
  }
  writeTile(layerName, tileX, tileY, pattern) {
    const layer = this.layer(layerName);
    const mapIndex = tileY * layer.mapWidthTiles + tileX;
    const address = layer.mapAddress + mapIndex * 2;
    this.vramWrite16(address, pattern & 0xffff);
  }
  readTile(layerName, tileX, tileY) {
    const layer = this.layer(layerName);
    const wrappedX = ((tileX % layer.mapWidthTiles) + layer.mapWidthTiles) % layer.mapWidthTiles;
    const wrappedY = ((tileY % layer.mapHeightTiles) + layer.mapHeightTiles) % layer.mapHeightTiles;
    const address = layer.mapAddress + (wrappedY * layer.mapWidthTiles + wrappedX) * 2;
    return this.vramRead16(address);
  }
  writeCharPattern(address, pixels, colorMode = 0) {
    if (colorMode === 0) {
      for (let i = 0; i < pixels.length; i += 2) {
        const hi = pixels[i] & 15;
        const lo = (pixels[i + 1] ?? 0) & 15;
        this.vram[(address + i / 2) & (this.vram.length - 1)] = (hi << 4) | lo;
      }
      return Math.ceil(pixels.length / 2);
    }
    if (colorMode === 1) {
      for (let i = 0; i < pixels.length; i++) {
        this.vram[(address + i) & (this.vram.length - 1)] = pixels[i] & 0xff;
      }
      return pixels.length;
    }
    for (let i = 0; i < pixels.length; i++) {
      this.vramWrite16(address + i * 2, pixels[i] & 0x7fff);
    }
    return pixels.length * 2;
  }
  fetchPatternPixel(layer, pattern, localX, localY) {
    const charIndex = pattern & 0x03ff;
    const paletteBank = ((pattern >>> 12) & 7) * 16 + layer.paletteBank;
    const flipX = Boolean(pattern & 0x0400);
    const flipY = Boolean(pattern & 0x0800);
    const x = flipX ? layer.tileWidth - 1 - localX : localX;
    const y = flipY ? layer.tileHeight - 1 - localY : localY;
    const charSize = layer.colorMode === 0
      ? layer.tileWidth * layer.tileHeight / 2
      : layer.colorMode === 1
        ? layer.tileWidth * layer.tileHeight
        : layer.tileWidth * layer.tileHeight * 2;
    const base = layer.charAddress + charIndex * charSize;
    if (layer.colorMode === 0) {
      const byte = this.vram[(base + y * (layer.tileWidth / 2) + (x >> 1)) & (this.vram.length - 1)];
      const nibble = x & 1 ? byte & 15 : byte >>> 4;
      if (nibble === 0 && layer.transparentZero) return null;
      return this.getPalette(paletteBank + nibble);
    }
    if (layer.colorMode === 1) {
      const value = this.vram[(base + y * layer.tileWidth + x) & (this.vram.length - 1)];
      if (value === 0 && layer.transparentZero) return null;
      return this.getPalette(paletteBank + value);
    }
    const value = this.vramRead16(base + (y * layer.tileWidth + x) * 2);
    if (!(value & 0x8000) && layer.transparentZero) return null;
    return value & 0x7fff;
  }
  sampleLayer(layer, screenX, screenY) {
    if (!layer.enabled) return null;
    if (layer.windowEnabled && !this.insideWindow(screenX, screenY, layer.windowInvert)) return null;
    let worldX;
    let worldY;
    if (layer.rotation) {
      const r = layer.rotation;
      const dx = screenX - (r.centerX ?? 0);
      const dy = screenY - (r.centerY ?? 0);
      worldX = (r.originX ?? 0) + dx * (r.a ?? 1) + dy * (r.b ?? 0);
      worldY = (r.originY ?? 0) + dx * (r.c ?? 0) + dy * (r.d ?? 1);
      if (r.perspective) {
        const denom = 1 + dy * r.perspective;
        if (Math.abs(denom) < 1e-6) return null;
        worldX = (r.originX ?? 0) + (worldX - (r.originX ?? 0)) / denom;
        worldY = (r.originY ?? 0) + (worldY - (r.originY ?? 0)) / denom;
      }
    } else {
      let scrollX = layer.scrollX;
      let scrollY = layer.scrollY;
      if (layer.lineScrollAddress >= 0) {
        const entryAddress = layer.lineScrollAddress + screenY * 4;
        if (layer.lineScrollHorizontal) scrollX += this.vramRead16(entryAddress);
        if (layer.lineScrollVertical) scrollY += this.vramRead16(entryAddress + 2);
      }
      worldX = screenX + scrollX;
      worldY = screenY + scrollY;
    }
    if (layer.mosaicX > 1) worldX = Math.floor(worldX / layer.mosaicX) * layer.mosaicX;
    if (layer.mosaicY > 1) worldY = Math.floor(worldY / layer.mosaicY) * layer.mosaicY;
    const mapPixelWidth = layer.mapWidthTiles * layer.tileWidth;
    const mapPixelHeight = layer.mapHeightTiles * layer.tileHeight;
    if (!layer.repeatX && (worldX < 0 || worldX >= mapPixelWidth)) return null;
    if (!layer.repeatY && (worldY < 0 || worldY >= mapPixelHeight)) return null;
    const wrappedX = ((Math.floor(worldX) % mapPixelWidth) + mapPixelWidth) % mapPixelWidth;
    const wrappedY = ((Math.floor(worldY) % mapPixelHeight) + mapPixelHeight) % mapPixelHeight;
    const tileX = Math.floor(wrappedX / layer.tileWidth);
    const tileY = Math.floor(wrappedY / layer.tileHeight);
    const pattern = this.readTile(layer.name, tileX, tileY);
    if ((pattern & 0x8000) && layer.transparentZero && (pattern & 0x03ff) === 0) {
      return null;
    }
    return this.fetchPatternPixel(layer, pattern, wrappedX % layer.tileWidth, wrappedY % layer.tileHeight);
  }
  insideWindow(x, y, invert = false) {
    let inside = false;
    for (const rect of this.windowRects) {
      if (!rect.enabled) continue;
      if (x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1) inside = true;
    }
    return invert ? !inside : inside;
  }
  setWindow(index, x0, y0, x1, y1, enabled = true) {
    if (index < 0 || index > 1) throw new RangeError("window index");
    this.windowRects[index] = {
      x0: Math.min(x0, x1),
      y0: Math.min(y0, y1),
      x1: Math.max(x0, x1),
      y1: Math.max(y0, y1),
      enabled,
    };
  }
  backColorAt(y) {
    if (this.lineBackAddress >= 0) {
      return this.vramRead16(this.lineBackAddress + y * 2) & 0x7fff;
    }
    return this.backColor & 0x7fff;
  }
  applyColorOffset(color) {
    const c = unpackRgb555(color);
    const r = clamp(Math.round(c.r + this.colorOffset.r), 0, 255);
    const g = clamp(Math.round(c.g + this.colorOffset.g), 0, 255);
    const b = clamp(Math.round(c.b + this.colorOffset.b), 0, 255);
    return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  }
  render(spriteSource = null) {
    const layerNames = ["nbg0", "nbg1", "nbg2", "nbg3", "rbg0"];
    for (let y = 0; y < this.height; y++) {
      const back = this.backColorAt(y);
      for (let x = 0; x < this.width; x++) {
        const index = y * this.width + x;
        if (!this.displayEnabled) {
          this.output[index] = rgb555ToRgba(0);
          this.priorityOutput[index] = 0;
          this.layerOutput[index] = -1;
          continue;
        }
        let bestColor = back;
        let bestPriority = -1;
        let bestLayer = -1;
        let secondColor = back;
        let secondPriority = -1;
        const candidates = [];
        for (let li = 0; li < layerNames.length; li++) {
          const layer = this.layers[layerNames[li]];
          if (!layer.enabled || layer.priority === 0 && li < 4 && !layer.enabled) continue;
          const color = this.sampleLayer(layer, x, y);
          if (color === null) continue;
          candidates.push({ color, priority: layer.priority, layer: li, calc: layer.colorCalcEnabled, ratio: layer.colorCalcRatio });
        }
        if (spriteSource && this.spriteEnabled) {
          const spriteColor = spriteSource.getPixel ? spriteSource.getPixel(x, y, true) : spriteSource.framebuffer?.[index];
          const spritePriorityRaw = spriteSource.displayPriority ? spriteSource.displayPriority[index] : spriteSource.priorityBuffer?.[index];
          if (spritePriorityRaw > 0) {
            candidates.push({
              color: spriteColor & 0x7fff,
              priority: this.spritePriority + (spritePriorityRaw > 1 ? 0 : 0),
              layer: 5,
              calc: false,
              ratio: 0.5,
            });
          }
        }
        candidates.sort((a, b) => a.priority - b.priority || a.layer - b.layer);
        for (const candidate of candidates) {
          secondColor = bestColor;
          secondPriority = bestPriority;
          bestColor = candidate.color;
          bestPriority = candidate.priority;
          bestLayer = candidate.layer;
          if (candidate.calc && secondPriority >= 0) {
            bestColor = blendRgb555(secondColor, candidate.color, candidate.ratio) & 0x7fff;
          }
        }
        const finalColor = this.applyColorOffset(bestColor);
        this.output[index] = rgb555ToRgba(finalColor);
        this.priorityOutput[index] = Math.max(0, bestPriority);
        this.layerOutput[index] = bestLayer;
      }
    }
    this.frameCount++;
    return this.output;
  }
  renderScanline(y, spriteSource = null) {
    const savedHeight = this.height;
    const row = new Uint32Array(this.width);
    for (let x = 0; x < this.width; x++) {
      let bestColor = this.backColorAt(y);
      let bestPriority = -1;
      for (const name of Object.keys(this.layers)) {
        const layer = this.layers[name];
        const color = this.sampleLayer(layer, x, y);
        if (color === null) continue;
        if (layer.priority >= bestPriority) {
          bestColor = color;
          bestPriority = layer.priority;
        }
      }
      if (spriteSource && this.spriteEnabled) {
        const index = y * this.width + x;
        const priority = spriteSource.displayPriority?.[index] ?? 0;
        if (priority > 0 && this.spritePriority >= bestPriority) {
          bestColor = spriteSource.getPixel(x, y, true) & 0x7fff;
        }
      }
      row[x] = rgb555ToRgba(this.applyColorOffset(bestColor));
      if (y >= 0 && y < savedHeight) this.output[y * this.width + x] = row[x];
    }
    this.scanline = y;
    return row;
  }
  advanceScanline(totalLines = 263) {
    this.scanline++;
    this.hblank = true;
    if (this.scanline >= this.height && this.scanline < totalLines) this.vblank = true;
    if (this.scanline >= totalLines) {
      this.scanline = 0;
      this.vblank = false;
      this.frameCount++;
    }
    return { scanline: this.scanline, vblank: this.vblank, hblank: this.hblank };
  }
  readRegister(offset) {
    const index = (offset >>> 1) & 0xff;
    if (index === 0) return (this.displayEnabled ? 0x8000 : 0) | (this.interlace ? 0x0100 : 0);
    if (index === 1) return (this.vblank ? 8 : 0) | (this.hblank ? 4 : 0) | (this.scanline & 0x1ff) << 0;
    if (index === 2) return this.scanline;
    return this.registers[index];
  }
  writeRegister(offset, value) {
    const index = (offset >>> 1) & 0xff;
    this.registers[index] = value & 0xffff;
    if (index === 0) {
      this.displayEnabled = Boolean(value & 0x8000);
      this.interlace = Boolean(value & 0x0100);
      const widthCode = value & 3;
      const widths = [320, 352, 640, 704];
      if (widths[widthCode] !== this.width) this.resize(widths[widthCode], this.height);
    }
    if (index === 4) this.backColor = value & 0x7fff;
    if (index === 5) this.spritePriority = value & 7;
    if (index === 6) this.spriteEnabled = Boolean(value & 1);
    if (index >= 0x10 && index < 0x10 + 5 * 8) {
      this.writeLayerRegister(index - 0x10, value);
    }
    if (index === 0x40) this.colorOffset.r = ((value << 24) >> 24);
    if (index === 0x41) this.colorOffset.g = ((value << 24) >> 24);
    if (index === 0x42) this.colorOffset.b = ((value << 24) >> 24);
    if (index === 0x43) this.colorCalcMode = value & 3;
  }
  writeLayerRegister(relative, value) {
    const names = ["nbg0", "nbg1", "nbg2", "nbg3", "rbg0"];
    const layer = this.layers[names[Math.floor(relative / 8)]];
    const field = relative % 8;
    if (field === 0) layer.enabled = Boolean(value & 1);
    else if (field === 1) layer.priority = value & 7;
    else if (field === 2) layer.scrollX = value;
    else if (field === 3) layer.scrollY = value;
    else if (field === 4) layer.mapAddress = (value & 0x7f) * 0x2000;
    else if (field === 5) layer.charAddress = (value & 0x7f) * 0x2000;
    else if (field === 6) {
      layer.colorMode = value & 3;
      layer.paletteBank = ((value >>> 8) & 7) * 16;
      layer.mosaicX = ((value >>> 4) & 15) + 1;
      layer.mosaicY = ((value >>> 12) & 15) + 1;
    } else if (field === 7) {
      layer.colorCalcEnabled = Boolean(value & 1);
      layer.colorCalcRatio = ((value >>> 8) & 31) / 32;
      layer.windowEnabled = Boolean(value & 2);
      layer.windowInvert = Boolean(value & 4);
    }
  }
  setRotation(name, rotation) {
    const layer = this.layer(name);
    layer.rotation = {
      a: rotation.a ?? 1,
      b: rotation.b ?? 0,
      c: rotation.c ?? 0,
      d: rotation.d ?? 1,
      centerX: rotation.centerX ?? this.width / 2,
      centerY: rotation.centerY ?? this.height / 2,
      originX: rotation.originX ?? 0,
      originY: rotation.originY ?? 0,
      perspective: rotation.perspective ?? 0,
    };
    return layer.rotation;
  }
  rotateLayer(name, angle, scale = 1, centerX = this.width / 2, centerY = this.height / 2) {
    const cos = Math.cos(angle) / scale;
    const sin = Math.sin(angle) / scale;
    return this.setRotation(name, { a: cos, b: sin, c: -sin, d: cos, centerX, centerY });
  }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.output[y * this.width + x];
  }
  countColor(rgba) {
    let count = 0;
    for (let i = 0; i < this.output.length; i++) if (this.output[i] === rgba) count++;
    return count;
  }
  serialize() {
    const layers = {};
    for (const [name, layer] of Object.entries(this.layers)) layers[name] = layer.serialize();
    return {
      width: this.width,
      height: this.height,
      registers: [...this.registers],
      layers,
      spritePriority: this.spritePriority,
      spriteEnabled: this.spriteEnabled,
      backColor: this.backColor,
      lineBackAddress: this.lineBackAddress,
      windowRects: this.windowRects.map((rect) => ({ ...rect })),
      colorCalcMode: this.colorCalcMode,
      colorOffset: { ...this.colorOffset },
      displayEnabled: this.displayEnabled,
      interlace: this.interlace,
      scanline: this.scanline,
      frameCount: this.frameCount,
      vblank: this.vblank,
    };
  }
  deserialize(state) {
    if (state.width !== this.width || state.height !== this.height) this.resize(state.width, state.height);
    this.registers.set(state.registers ?? []);
    for (const [name, layerState] of Object.entries(state.layers ?? {})) {
      if (this.layers[name]) this.layers[name].deserialize(layerState);
    }
    this.spritePriority = state.spritePriority ?? 5;
    this.spriteEnabled = state.spriteEnabled !== false;
    this.backColor = state.backColor ?? 0;
    this.lineBackAddress = state.lineBackAddress ?? -1;
    this.windowRects = (state.windowRects ?? this.windowRects).map((rect) => ({ ...rect }));
    this.colorCalcMode = state.colorCalcMode ?? 0;
    this.colorOffset = { ...state.colorOffset };
    this.displayEnabled = state.displayEnabled !== false;
    this.interlace = Boolean(state.interlace);
    this.scanline = state.scanline ?? 0;
    this.frameCount = state.frameCount ?? 0;
    this.vblank = Boolean(state.vblank);
  }
}
