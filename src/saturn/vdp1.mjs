import { blendRgb555, clamp, decodeU16BE, encodeU16BE, scaleRgb555, s16 } from "./util.mjs";
export const VDP1_CMD = Object.freeze({
  normalSprite: 0,
  scaledSprite: 1,
  distortedSprite: 2,
  polygon: 3,
  polyline: 4,
  line: 5,
  userClip: 6,
  systemClip: 7,
  localCoord: 8,
  end: 0x8000,
});
export const VDP1_PMODE = Object.freeze({
  colorBank4: 0,
  lut4: 1,
  colorBank8: 2,
  colorBank16: 3,
  rgb16: 4,
  colorBank64: 5,
  colorBank128: 6,
  colorBank256: 7,
});
export class VDP1 {
  constructor(options = {}) {
    this.vram = options.vram ?? new Uint8Array(512 * 1024);
    this.width = options.width ?? 320;
    this.height = options.height ?? 224;
    this.framebuffer = new Uint16Array(this.width * this.height);
    this.priorityBuffer = new Uint8Array(this.width * this.height);
    this.depthBuffer = new Float32Array(this.width * this.height);
    this.registers = new Uint16Array(16);
    this.systemClip = { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1 };
    this.userClip = { ...this.systemClip };
    this.localX = 0;
    this.localY = 0;
    this.eraseColor = 0;
    this.eraseRect = { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1 };
    this.doubleBuffer = true;
    this.displayFramebuffer = new Uint16Array(this.width * this.height);
    this.displayPriority = new Uint8Array(this.width * this.height);
    this.drawCount = 0;
    this.spriteCount = 0;
    this.polygonCount = 0;
    this.lineCount = 0;
    this.pixelsWritten = 0;
    this.frameCount = 0;
    this.drawing = false;
    this.plotTrigger = 1;
    this.paletteProvider = options.paletteProvider ?? null;
    this.onDrawEnd = null;
  }
  resize(width, height) {
    this.width = clamp(width | 0, 16, 704);
    this.height = clamp(height | 0, 16, 512);
    this.framebuffer = new Uint16Array(this.width * this.height);
    this.priorityBuffer = new Uint8Array(this.width * this.height);
    this.depthBuffer = new Float32Array(this.width * this.height);
    this.displayFramebuffer = new Uint16Array(this.width * this.height);
    this.displayPriority = new Uint8Array(this.width * this.height);
    this.systemClip = { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1 };
    this.userClip = { ...this.systemClip };
    this.eraseRect = { ...this.systemClip };
  }
  readRegister(offset) {
    const index = (offset >>> 1) & 15;
    if (index === 2) return this.drawing ? 1 : 0;
    if (index === 3) return this.frameCount & 0xffff;
    return this.registers[index];
  }
  writeRegister(offset, value) {
    const index = (offset >>> 1) & 15;
    this.registers[index] = value & 0xffff;
    if (index === 0) {
      this.doubleBuffer = Boolean(value & 1);
      const widthCode = (value >>> 8) & 3;
      const widths = [320, 352, 640, 704];
      if (widths[widthCode] !== this.width) this.resize(widths[widthCode], this.height);
    }
    if (index === 1) {
      if (value & 1) this.drawCommandList(0);
      if (value & 2) this.eraseFramebuffer();
      if (value & 4) this.swapBuffers();
      this.plotTrigger = (value >>> 8) & 3;
    }
    if (index === 4) this.eraseColor = value & 0x7fff;
    if (index === 5) this.eraseRect.x0 = value & 0x3ff;
    if (index === 6) this.eraseRect.y0 = value & 0x1ff;
    if (index === 7) this.eraseRect.x1 = value & 0x3ff;
    if (index === 8) this.eraseRect.y1 = value & 0x1ff;
  }
  vramRead16(address) {
    const off = address & (this.vram.length - 1) & ~1;
    return decodeU16BE(this.vram, off);
  }
  vramWrite16(address, value) {
    const off = address & (this.vram.length - 1) & ~1;
    encodeU16BE(this.vram, off, value & 0xffff);
  }
  clear(color = this.eraseColor) {
    this.framebuffer.fill(color & 0x7fff);
    this.priorityBuffer.fill(0);
    this.depthBuffer.fill(Infinity);
    this.pixelsWritten = 0;
  }
  eraseFramebuffer() {
    for (let y = this.eraseRect.y0; y <= this.eraseRect.y1; y++) {
      for (let x = this.eraseRect.x0; x <= this.eraseRect.x1; x++) {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
        const index = y * this.width + x;
        this.framebuffer[index] = this.eraseColor & 0x7fff;
        this.priorityBuffer[index] = 0;
        this.depthBuffer[index] = Infinity;
      }
    }
  }
  swapBuffers() {
    this.displayFramebuffer.set(this.framebuffer);
    this.displayPriority.set(this.priorityBuffer);
    this.frameCount++;
    if (this.doubleBuffer) this.clear(this.eraseColor);
  }
  setSystemClip(x0, y0, x1, y1) {
    this.systemClip = {
      x0: clamp(Math.min(x0, x1), 0, this.width - 1),
      y0: clamp(Math.min(y0, y1), 0, this.height - 1),
      x1: clamp(Math.max(x0, x1), 0, this.width - 1),
      y1: clamp(Math.max(y0, y1), 0, this.height - 1),
    };
  }
  setUserClip(x0, y0, x1, y1) {
    this.userClip = {
      x0: clamp(Math.min(x0, x1), 0, this.width - 1),
      y0: clamp(Math.min(y0, y1), 0, this.height - 1),
      x1: clamp(Math.max(x0, x1), 0, this.width - 1),
      y1: clamp(Math.max(y0, y1), 0, this.height - 1),
    };
  }
  setLocalCoordinate(x, y) {
    this.localX = x | 0;
    this.localY = y | 0;
  }
  insideClip(x, y, useUserClip = true) {
    if (x < this.systemClip.x0 || x > this.systemClip.x1) return false;
    if (y < this.systemClip.y0 || y > this.systemClip.y1) return false;
    if (useUserClip) {
      if (x < this.userClip.x0 || x > this.userClip.x1) return false;
      if (y < this.userClip.y0 || y > this.userClip.y1) return false;
    }
    return true;
  }
  plot(x, y, color, options = {}) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (!this.insideClip(px, py, options.userClip !== false)) return false;
    if (options.mesh && ((px + py) & 1)) return false;
    const index = py * this.width + px;
    const depth = options.depth ?? 0;
    if (options.depthTest && depth > this.depthBuffer[index]) return false;
    let finalColor = color & 0x7fff;
    if (typeof options.gouraud === "number") {
      finalColor = scaleRgb555(finalColor, clamp(options.gouraud, 0, 2));
      finalColor &= 0x7fff;
    }
    if (options.halfTransparent && this.priorityBuffer[index] > 0) {
      finalColor = blendRgb555(this.framebuffer[index], finalColor, 0.5) & 0x7fff;
    } else if (options.alpha !== undefined && options.alpha < 1 && this.priorityBuffer[index] > 0) {
      finalColor = blendRgb555(this.framebuffer[index], finalColor, options.alpha) & 0x7fff;
    }
    if (options.additive && this.priorityBuffer[index] > 0) {
      const dst = this.framebuffer[index];
      const r = Math.min(31, ((dst >>> 10) & 31) + ((finalColor >>> 10) & 31));
      const g = Math.min(31, ((dst >>> 5) & 31) + ((finalColor >>> 5) & 31));
      const b = Math.min(31, (dst & 31) + (finalColor & 31));
      finalColor = (r << 10) | (g << 5) | b;
    }
    this.framebuffer[index] = finalColor;
    this.priorityBuffer[index] = options.priority ?? 1;
    this.depthBuffer[index] = depth;
    this.pixelsWritten++;
    return true;
  }
  paletteColor(index, colorBank = 0) {
    if (this.paletteProvider) return this.paletteProvider((colorBank + index) & 0xfff) & 0x7fff;
    const shade = clamp(index * 2, 0, 31);
    return (shade << 10) | (shade << 5) | shade;
  }
  fetchTexel(charAddress, u, v, charWidth, charHeight, pmode, colorBank) {
    if (u < 0 || v < 0 || u >= charWidth || v >= charHeight) return null;
    const base = charAddress & (this.vram.length - 1);
    if (pmode === VDP1_PMODE.rgb16) {
      const offset = base + (v * charWidth + u) * 2;
      const value = decodeU16BE(this.vram, offset & (this.vram.length - 2));
      if (!(value & 0x8000)) return null;
      return value & 0x7fff;
    }
    if (pmode === VDP1_PMODE.colorBank4 || pmode === VDP1_PMODE.lut4) {
      const byteIndex = base + v * Math.ceil(charWidth / 2) + (u >> 1);
      const byte = this.vram[byteIndex & (this.vram.length - 1)];
      const nibble = u & 1 ? byte & 15 : byte >>> 4;
      if (nibble === 0) return null;
      if (pmode === VDP1_PMODE.lut4) {
        const lutAddress = (colorBank * 8) & (this.vram.length - 1);
        const entry = decodeU16BE(this.vram, (lutAddress + nibble * 2) & (this.vram.length - 2));
        if (!(entry & 0x8000)) return null;
        return entry & 0x7fff;
      }
      return this.paletteColor(nibble, colorBank);
    }
    const byteIndex = base + v * charWidth + u;
    const value = this.vram[byteIndex & (this.vram.length - 1)];
    if (value === 0) return null;
    const masked = pmode === VDP1_PMODE.colorBank8 ? value & 0x0f : value;
    return this.paletteColor(masked, colorBank);
  }
  drawSprite(options) {
    const {
      x = 0, y = 0, width = 8, height = 8, charAddress = 0,
      charWidth = width, charHeight = height, pmode = 0, colorBank = 0,
      flipX = false, flipY = false, priority = 1, halfTransparent = false,
      mesh = false, gouraud = null, rotation = 0, scaleX = 1, scaleY = 1,
      depth = 0, depthTest = false, alpha = undefined, userClip = true,
    } = options;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const outWidth = Math.max(1, Math.round(width * Math.abs(scaleX)));
    const outHeight = Math.max(1, Math.round(height * Math.abs(scaleY)));
    const bound = Math.ceil(Math.hypot(outWidth, outHeight));
    let drawn = 0;
    for (let dy = -bound; dy < bound; dy++) {
      for (let dx = -bound; dx < bound; dx++) {
        let localX = dx;
        let localY = dy;
        if (rotation !== 0) {
          localX = dx * cos + dy * sin;
          localY = -dx * sin + dy * cos;
        }
        const uNorm = localX / Math.max(1, outWidth);
        const vNorm = localY / Math.max(1, outHeight);
        if (uNorm < 0 || uNorm >= 1 || vNorm < 0 || vNorm >= 1) continue;
        let u = Math.floor(uNorm * charWidth);
        let v = Math.floor(vNorm * charHeight);
        if (flipX) u = charWidth - 1 - u;
        if (flipY) v = charHeight - 1 - v;
        const color = this.fetchTexel(charAddress, u, v, charWidth, charHeight, pmode, colorBank);
        if (color === null) continue;
        let shade = undefined;
        if (gouraud) {
          const top = gouraud[0] + (gouraud[1] - gouraud[0]) * uNorm;
          const bottom = gouraud[3] + (gouraud[2] - gouraud[3]) * uNorm;
          shade = top + (bottom - top) * vNorm;
        }
        const ok = this.plot(this.localX + x + dx, this.localY + y + dy, color, {
          priority, halfTransparent, mesh, gouraud: shade, depth, depthTest, alpha, userClip,
        });
        if (ok) drawn++;
      }
    }
    this.spriteCount++;
    return drawn;
  }
  drawScaledSprite(options) {
    const x1 = options.x ?? 0;
    const y1 = options.y ?? 0;
    const x2 = options.x2 ?? x1 + (options.width ?? 8);
    const y2 = options.y2 ?? y1 + (options.height ?? 8);
    return this.drawSprite({
      ...options,
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.max(1, Math.abs(x2 - x1)),
      height: Math.max(1, Math.abs(y2 - y1)),
      flipX: Boolean(options.flipX) !== (x2 < x1),
      flipY: Boolean(options.flipY) !== (y2 < y1),
    });
  }
  drawDistortedSprite(points, options = {}) {
    if (points.length !== 4) throw new RangeError("distorted sprite needs 4 points");
    const charWidth = options.charWidth ?? 8;
    const charHeight = options.charHeight ?? 8;
    const minX = Math.floor(Math.min(...points.map((p) => p.x)));
    const maxX = Math.ceil(Math.max(...points.map((p) => p.x)));
    const minY = Math.floor(Math.min(...points.map((p) => p.y)));
    const maxY = Math.ceil(Math.max(...points.map((p) => p.y)));
    let drawn = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const uv = this.inverseBilinear(x, y, points);
        if (!uv) continue;
        let u = Math.floor(uv.u * charWidth);
        let v = Math.floor(uv.v * charHeight);
        if (options.flipX) u = charWidth - 1 - u;
        if (options.flipY) v = charHeight - 1 - v;
        const color = this.fetchTexel(options.charAddress ?? 0, u, v, charWidth, charHeight, options.pmode ?? 0, options.colorBank ?? 0);
        if (color === null) continue;
        let shade = undefined;
        if (options.gouraud) {
          const top = options.gouraud[0] + (options.gouraud[1] - options.gouraud[0]) * uv.u;
          const bottom = options.gouraud[3] + (options.gouraud[2] - options.gouraud[3]) * uv.u;
          shade = top + (bottom - top) * uv.v;
        }
        if (this.plot(this.localX + x, this.localY + y, color, { ...options, gouraud: shade })) drawn++;
      }
    }
    this.spriteCount++;
    return drawn;
  }
  inverseBilinear(px, py, points) {
    const [a, b, c, d] = points;
    let u = 0.5;
    let v = 0.5;
    for (let iteration = 0; iteration < 12; iteration++) {
      const topX = a.x + (b.x - a.x) * u;
      const topY = a.y + (b.y - a.y) * u;
      const bottomX = d.x + (c.x - d.x) * u;
      const bottomY = d.y + (c.y - d.y) * u;
      const x = topX + (bottomX - topX) * v;
      const y = topY + (bottomY - topY) * v;
      const dxdu = (b.x - a.x) * (1 - v) + (c.x - d.x) * v;
      const dydu = (b.y - a.y) * (1 - v) + (c.y - d.y) * v;
      const dxdv = bottomX - topX;
      const dydv = bottomY - topY;
      const det = dxdu * dydv - dxdv * dydu;
      if (Math.abs(det) < 1e-9) return null;
      const ex = px - x;
      const ey = py - y;
      const du = (ex * dydv - dxdv * ey) / det;
      const dv = (dxdu * ey - ex * dydu) / det;
      u += du;
      v += dv;
      if (Math.abs(du) < 1e-6 && Math.abs(dv) < 1e-6) break;
    }
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
    return { u, v };
  }
  drawPolygon(points, options = {}) {
    if (points.length < 3) return 0;
    let drawn = 0;
    for (let i = 1; i + 1 < points.length; i++) {
      drawn += this.drawTriangle(points[0], points[i], points[i + 1], options);
    }
    this.polygonCount++;
    return drawn;
  }
  drawTriangle(a, b, c, options = {}) {
    const minX = Math.floor(Math.min(a.x, b.x, c.x));
    const maxX = Math.ceil(Math.max(a.x, b.x, c.x));
    const minY = Math.floor(Math.min(a.y, b.y, c.y));
    const maxY = Math.ceil(Math.max(a.y, b.y, c.y));
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (area === 0) return 0;
    const colorA = a.color ?? options.color ?? 0x7fff;
    const colorB = b.color ?? options.color ?? 0x7fff;
    const colorC = c.color ?? options.color ?? 0x7fff;
    let drawn = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = ((b.x - x) * (c.y - y) - (b.y - y) * (c.x - x)) / area;
        const w1 = ((c.x - x) * (a.y - y) - (c.y - y) * (a.x - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
        const depth = (a.z ?? 0) * w0 + (b.z ?? 0) * w1 + (c.z ?? 0) * w2;
        let color = options.color ?? 0x7fff;
        if (options.gouraud || a.color !== undefined) {
          const r = ((colorA >>> 10) & 31) * w0 + ((colorB >>> 10) & 31) * w1 + ((colorC >>> 10) & 31) * w2;
          const g = ((colorA >>> 5) & 31) * w0 + ((colorB >>> 5) & 31) * w1 + ((colorC >>> 5) & 31) * w2;
          const bl = (colorA & 31) * w0 + (colorB & 31) * w1 + (colorC & 31) * w2;
          color = (clamp(Math.round(r), 0, 31) << 10) | (clamp(Math.round(g), 0, 31) << 5) | clamp(Math.round(bl), 0, 31);
        }
        let texColor = null;
        if (options.texture) {
          const u = Math.floor(((a.u ?? 0) * w0 + (b.u ?? 0) * w1 + (c.u ?? 0) * w2));
          const v = Math.floor(((a.v ?? 0) * w0 + (b.v ?? 0) * w1 + (c.v ?? 0) * w2));
          texColor = this.fetchTexel(options.charAddress ?? 0, u, v, options.charWidth ?? 8, options.charHeight ?? 8, options.pmode ?? 0, options.colorBank ?? 0);
          if (texColor === null && !options.textureFallback) continue;
          if (texColor !== null) color = texColor;
        }
        if (this.plot(this.localX + x, this.localY + y, color, { ...options, depth })) drawn++;
      }
    }
    return drawn;
  }
  drawLine(x0, y0, x1, y1, options = {}) {
    let ax = Math.round(x0);
    let ay = Math.round(y0);
    const bx = Math.round(x1);
    const by = Math.round(y1);
    const dx = Math.abs(bx - ax);
    const sx = ax < bx ? 1 : -1;
    const dy = -Math.abs(by - ay);
    const sy = ay < by ? 1 : -1;
    let error = dx + dy;
    let drawn = 0;
    const total = Math.max(dx, -dy, 1);
    let stepIndex = 0;
    for (;;) {
      let color = options.color ?? 0x7fff;
      if (options.colorEnd !== undefined) {
        const t = stepIndex / total;
        const r = ((color >>> 10) & 31) + (((options.colorEnd >>> 10) & 31) - ((color >>> 10) & 31)) * t;
        const g = ((color >>> 5) & 31) + (((options.colorEnd >>> 5) & 31) - ((color >>> 5) & 31)) * t;
        const b = (color & 31) + ((options.colorEnd & 31) - (color & 31)) * t;
        color = (clamp(Math.round(r), 0, 31) << 10) | (clamp(Math.round(g), 0, 31) << 5) | clamp(Math.round(b), 0, 31);
      }
      if (this.plot(this.localX + ax, this.localY + ay, color, options)) drawn++;
      if (ax === bx && ay === by) break;
      const e2 = 2 * error;
      if (e2 >= dy) {
        error += dy;
        ax += sx;
      }
      if (e2 <= dx) {
        error += dx;
        ay += sy;
      }
      stepIndex++;
      if (stepIndex > 10000) break;
    }
    this.lineCount++;
    return drawn;
  }
  drawPolyline(points, options = {}) {
    let drawn = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      drawn += this.drawLine(points[i].x, points[i].y, points[i + 1].x, points[i + 1].y, options);
    }
    if (options.close && points.length > 2) {
      drawn += this.drawLine(points[points.length - 1].x, points[points.length - 1].y, points[0].x, points[0].y, options);
    }
    return drawn;
  }
  drawRect(x, y, width, height, options = {}) {
    if (options.filled === false) {
      return this.drawPolyline([
        { x, y },
        { x: x + width - 1, y },
        { x: x + width - 1, y: y + height - 1 },
        { x, y: y + height - 1 },
      ], { ...options, close: true });
    }
    let drawn = 0;
    for (let yy = y; yy < y + height; yy++) {
      for (let xx = x; xx < x + width; xx++) {
        if (this.plot(this.localX + xx, this.localY + yy, options.color ?? 0x7fff, options)) drawn++;
      }
    }
    this.polygonCount++;
    return drawn;
  }
  readCommand(address) {
    const words = [];
    for (let i = 0; i < 16; i++) words.push(this.vramRead16(address + i * 2));
    return {
      address,
      command: words[0],
      type: words[0] & 0x000f,
      end: Boolean(words[0] & 0x8000),
      skip: Boolean(words[0] & 0x4000),
      jumpMode: (words[0] >>> 12) & 3,
      link: words[1],
      pmode: words[2],
      color: words[3],
      xa: s16(words[4]),
      ya: s16(words[5]),
      xb: s16(words[6]),
      yb: s16(words[7]),
      xc: s16(words[8]),
      yc: s16(words[9]),
      xd: s16(words[10]),
      yd: s16(words[11]),
      gouraudAddress: words[12],
      charAddress: ((words[2] >>> 0) & 0) + (words[13] << 3),
      charSize: words[14],
      words,
    };
  }
  writeCommand(address, command) {
    const words = new Uint16Array(16);
    words[0] = (command.end ? 0x8000 : 0) | (command.skip ? 0x4000 : 0) | ((command.jumpMode ?? 0) << 12) | (command.type ?? 0);
    words[1] = command.link ?? 0;
    words[2] = command.pmode ?? 0;
    words[3] = command.color ?? 0;
    words[4] = command.xa ?? 0;
    words[5] = command.ya ?? 0;
    words[6] = command.xb ?? 0;
    words[7] = command.yb ?? 0;
    words[8] = command.xc ?? 0;
    words[9] = command.yc ?? 0;
    words[10] = command.xd ?? 0;
    words[11] = command.yd ?? 0;
    words[12] = command.gouraudAddress ?? 0;
    words[13] = (command.charAddress ?? 0) >>> 3;
    words[14] = command.charSize ?? 0x0101;
    words[15] = command.reserved ?? 0;
    for (let i = 0; i < 16; i++) this.vramWrite16(address + i * 2, words[i]);
    return address + 32;
  }
  readGouraud(address) {
    if (!address) return null;
    const values = [];
    for (let i = 0; i < 4; i++) {
      const word = this.vramRead16(address + i * 2);
      values.push(clamp(((word >>> 10) & 31) / 16, 0, 2));
    }
    return values;
  }
  executeCommand(command) {
    const pmodeWord = command.pmode;
    const pmode = (pmodeWord >>> 3) & 7;
    const colorBank = command.color & 0x0fff;
    const halfTransparent = Boolean(pmodeWord & 0x0080);
    const mesh = Boolean(pmodeWord & 0x0100);
    const userClip = !(pmodeWord & 0x0400);
    const priority = ((pmodeWord >>> 12) & 7) || 1;
    const charWidth = (((command.charSize >>> 8) & 0x3f) + 1) * 8;
    const charHeight = (command.charSize & 0xff) || 8;
    const flipX = Boolean(command.command & 0x0010);
    const flipY = Boolean(command.command & 0x0020);
    const gouraud = this.readGouraud(command.gouraudAddress);
    const common = { pmode, colorBank, halfTransparent, mesh, userClip, priority, gouraud };
    switch (command.type) {
      case VDP1_CMD.normalSprite:
        return this.drawSprite({
          ...common, x: command.xa, y: command.ya, width: charWidth, height: charHeight,
          charWidth, charHeight, charAddress: command.charAddress, flipX, flipY,
        });
      case VDP1_CMD.scaledSprite:
        return this.drawScaledSprite({
          ...common, x: command.xa, y: command.ya, x2: command.xc, y2: command.yc,
          charWidth, charHeight, charAddress: command.charAddress, flipX, flipY,
        });
      case VDP1_CMD.distortedSprite:
        return this.drawDistortedSprite([
          { x: command.xa, y: command.ya },
          { x: command.xb, y: command.yb },
          { x: command.xc, y: command.yc },
          { x: command.xd, y: command.yd },
        ], { ...common, charWidth, charHeight, charAddress: command.charAddress, flipX, flipY });
      case VDP1_CMD.polygon:
        return this.drawPolygon([
          { x: command.xa, y: command.ya },
          { x: command.xb, y: command.yb },
          { x: command.xc, y: command.yc },
          { x: command.xd, y: command.yd },
        ], { ...common, color: command.color & 0x7fff, gouraud: Boolean(gouraud) });
      case VDP1_CMD.polyline:
        return this.drawPolyline([
          { x: command.xa, y: command.ya },
          { x: command.xb, y: command.yb },
          { x: command.xc, y: command.yc },
          { x: command.xd, y: command.yd },
        ], { ...common, color: command.color & 0x7fff, close: true });
      case VDP1_CMD.line:
        return this.drawLine(command.xa, command.ya, command.xb, command.yb, {
          ...common, color: command.color & 0x7fff,
        });
      case VDP1_CMD.userClip:
        this.setUserClip(command.xa, command.ya, command.xc, command.yc);
        return 0;
      case VDP1_CMD.systemClip:
        this.setSystemClip(command.xa, command.ya, command.xc, command.yc);
        return 0;
      case VDP1_CMD.localCoord:
        this.setLocalCoordinate(command.xa, command.ya);
        return 0;
      default:
        return 0;
    }
  }
  drawCommandList(startAddress = 0, maxCommands = 4096) {
    this.drawing = true;
    this.drawCount = 0;
    let address = startAddress & (this.vram.length - 1);
    const visited = new Set();
    try {
      for (let i = 0; i < maxCommands; i++) {
        if (visited.has(address)) break;
        visited.add(address);
        const command = this.readCommand(address);
        if (command.end) break;
        if (!command.skip) this.executeCommand(command);
        this.drawCount++;
        if (command.jumpMode === 0) address = (address + 32) & (this.vram.length - 1);
        else if (command.jumpMode === 1) address = (command.link * 8) & (this.vram.length - 1);
        else if (command.jumpMode === 2) address = (address + 32) & (this.vram.length - 1);
        else break;
      }
    } finally {
      this.drawing = false;
    }
    if (this.onDrawEnd) this.onDrawEnd(this);
    return this.drawCount;
  }
  getPixel(x, y, display = false) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return (display ? this.displayFramebuffer : this.framebuffer)[y * this.width + x];
  }
  countNonZero(display = false) {
    const buffer = display ? this.displayFramebuffer : this.framebuffer;
    let count = 0;
    for (let i = 0; i < buffer.length; i++) if (buffer[i] !== 0) count++;
    return count;
  }
  serialize() {
    return {
      width: this.width,
      height: this.height,
      registers: [...this.registers],
      systemClip: { ...this.systemClip },
      userClip: { ...this.userClip },
      localX: this.localX,
      localY: this.localY,
      eraseColor: this.eraseColor,
      eraseRect: { ...this.eraseRect },
      doubleBuffer: this.doubleBuffer,
      frameCount: this.frameCount,
      drawCount: this.drawCount,
      spriteCount: this.spriteCount,
      polygonCount: this.polygonCount,
      lineCount: this.lineCount,
      framebuffer: [...this.framebuffer],
      priorityBuffer: [...this.priorityBuffer],
      displayFramebuffer: [...this.displayFramebuffer],
      displayPriority: [...this.displayPriority],
    };
  }
  deserialize(state) {
    if (state.width !== this.width || state.height !== this.height) this.resize(state.width, state.height);
    this.registers.set(state.registers ?? []);
    this.systemClip = { ...state.systemClip };
    this.userClip = { ...state.userClip };
    this.localX = state.localX ?? 0;
    this.localY = state.localY ?? 0;
    this.eraseColor = state.eraseColor ?? 0;
    this.eraseRect = { ...state.eraseRect };
    this.doubleBuffer = Boolean(state.doubleBuffer);
    this.frameCount = state.frameCount ?? 0;
    this.drawCount = state.drawCount ?? 0;
    this.spriteCount = state.spriteCount ?? 0;
    this.polygonCount = state.polygonCount ?? 0;
    this.lineCount = state.lineCount ?? 0;
    this.framebuffer.set(state.framebuffer ?? []);
    this.priorityBuffer.set(state.priorityBuffer ?? []);
    this.displayFramebuffer.set(state.displayFramebuffer ?? []);
    this.displayPriority.set(state.displayPriority ?? []);
    this.depthBuffer.fill(Infinity);
  }
}
