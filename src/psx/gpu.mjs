// GPU: GP0/GP1 command processors, 1024x512 VRAM, textured/gouraud
// rasterisation with CLUTs, semi-transparency, masking and dithering.
const DITHER = [
  [-4, 0, -3, 1],
  [2, -2, 3, -1],
  [-3, 1, -4, 0],
  [3, -1, 2, -2],
];
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function s11(v) {
  v &= 0x7ff;
  return v >= 0x400 ? v - 0x800 : v;
}
function colourOf(word) {
  return [word & 0xff, (word >> 8) & 0xff, (word >> 16) & 0xff];
}
function vertexOf(word) {
  return [s11(word), s11(word >> 16)];
}
function uvOf(word) {
  return [word & 0xff, (word >> 8) & 0xff];
}
export class Gpu {
  constructor() {
    this.vram = new Uint16Array(1024 * 512);
    this.reset();
  }
  reset() {
    this.vram.fill(0);
    this.texPageX = 0;
    this.texPageY = 0;
    this.semiMode = 0;
    this.texDepth = 0;
    this.dither = false;
    this.drawToDisplay = false;
    this.textureDisable = false;
    this.drawAreaLeft = 0;
    this.drawAreaTop = 0;
    this.drawAreaRight = 1023;
    this.drawAreaBottom = 511;
    this.drawOffsetX = 0;
    this.drawOffsetY = 0;
    this.maskSet = false;
    this.maskCheck = false;
    this.displayX = 0;
    this.displayY = 0;
    this.displayWidth = 320;
    this.displayHeight = 240;
    this.displayDepth24 = false;
    this.interlace = false;
    this.displayDisabled = true;
    this.hRes = 320;
    this.vRes = 240;
    this.videoModePal = false;
    this.dmaDirection = 0;
    this.irqRequest = false;
    this.texWindowX = 0;
    this.texWindowY = 0;
    this.texWindowMaskX = 0;
    this.texWindowMaskY = 0;
    this.fifo = [];
    this.pending = null;
    this.vramTransfer = null;
    this.readBuffer = 0;
    this.onIrq = null;
    this.hRange = [0x200, 0xc00];
    this.vRange = [0x10, 0x100];
  }
  status() {
    let s = 0;
    s |= (this.texPageX & 15);
    s |= (this.texPageY & 1) << 4;
    s |= (this.semiMode & 3) << 5;
    s |= (this.texDepth & 3) << 7;
    if (this.dither) s |= 1 << 9;
    if (this.drawToDisplay) s |= 1 << 10;
    if (this.maskSet) s |= 1 << 11;
    if (this.maskCheck) s |= 1 << 12;
    if (this.interlace) s |= 1 << 13;
    if (this.textureDisable) s |= 1 << 15;
    s |= ((this.hRes === 368 ? 1 : this.hRes === 512 ? 2 : this.hRes === 640 ? 3 : 0) & 3) << 16;
    if (this.hRes === 384) s |= 1 << 16;
    if (this.vRes === 480) s |= 1 << 19;
    if (this.videoModePal) s |= 1 << 20;
    if (this.displayDepth24) s |= 1 << 21;
    if (this.interlace) s |= 1 << 22;
    if (this.displayDisabled) s |= 1 << 23;
    if (this.irqRequest) s |= 1 << 24;
    s |= 1 << 26;
    s |= 1 << 27;
    s |= 1 << 28;
    s |= (this.dmaDirection & 3) << 29;
    if (this.dmaDirection === 2) s |= 1 << 25;
    return s >>> 0;
  }
  read(offset, size) {
    if (offset === 0) return this.readGp0();
    if (offset === 4) return this.status();
    return 0;
  }
  write(offset, size, value) {
    if (offset === 0) this.writeGp0(value >>> 0);
    else if (offset === 4) this.writeGp1(value >>> 0);
  }
  readGp0() {
    if (this.vramTransfer && this.vramTransfer.mode === 'read') {
      const t = this.vramTransfer;
      const lo = this.vramPixel(t.x, t.y);
      this.advanceTransfer(t);
      const hi = this.vramPixel(t.x, t.y);
      this.advanceTransfer(t);
      if (t.remaining <= 0) this.vramTransfer = null;
      return (lo | (hi << 16)) >>> 0;
    }
    return this.readBuffer >>> 0;
  }
  advanceTransfer(t) {
    t.remaining--;
    t.x++;
    if (t.x >= t.x0 + t.w) {
      t.x = t.x0;
      t.y++;
    }
  }
  vramPixel(x, y) {
    return this.vram[((y & 511) * 1024) + (x & 1023)];
  }
  setVramPixel(x, y, v) {
    this.vram[((y & 511) * 1024) + (x & 1023)] = v & 0xffff;
  }
  writeGp1(word) {
    const cmd = word >>> 24;
    const arg = word & 0xffffff;
    switch (cmd) {
      case 0x00:
        this.reset();
        return;
      case 0x01:
        this.fifo = [];
        this.pending = null;
        this.vramTransfer = null;
        return;
      case 0x02:
        this.irqRequest = false;
        return;
      case 0x03:
        this.displayDisabled = (arg & 1) !== 0;
        return;
      case 0x04:
        this.dmaDirection = arg & 3;
        return;
      case 0x05:
        this.displayX = arg & 0x3ff;
        this.displayY = (arg >> 10) & 0x1ff;
        return;
      case 0x06:
        this.hRange = [arg & 0xfff, (arg >> 12) & 0xfff];
        this.hRes = this.horizontalResolution();
        return;
      case 0x07:
        this.vRange = [arg & 0x3ff, (arg >> 10) & 0x3ff];
        this.vRes = this.verticalResolution();
        return;
      case 0x08: {
        const h = arg & 3;
        this.hRes = [256, 320, 512, 640][h];
        if (arg & 0x40) this.hRes = 368;
        this.vRes = arg & 4 ? 480 : 240;
        this.videoModePal = (arg & 8) !== 0;
        this.displayDepth24 = (arg & 16) !== 0;
        this.interlace = (arg & 32) !== 0;
        this.displayWidth = this.hRes;
        this.displayHeight = this.vRes;
        return;
      }
      case 0x10: {
        const reg = arg & 15;
        if (reg === 2) this.readBuffer = (this.texWindowMaskX | (this.texWindowMaskY << 5) |
          (this.texWindowX << 10) | (this.texWindowY << 15)) >>> 0;
        else if (reg === 3) this.readBuffer = (this.drawAreaLeft | (this.drawAreaTop << 10)) >>> 0;
        else if (reg === 4) this.readBuffer = (this.drawAreaRight | (this.drawAreaBottom << 10)) >>> 0;
        else if (reg === 5) {
          this.readBuffer = ((this.drawOffsetX & 0x7ff) | ((this.drawOffsetY & 0x7ff) << 11)) >>> 0;
        } else if (reg === 7) this.readBuffer = 2;
        else if (reg === 8) this.readBuffer = 0;
        else this.readBuffer = 0;
        return;
      }
      default:
        return;
    }
  }
  horizontalResolution() {
    const span = this.hRange[1] - this.hRange[0];
    if (span <= 0) return 320;
    const candidates = [256, 320, 368, 384, 512, 640];
    let best = 320;
    let bestDiff = Infinity;
    for (const c of candidates) {
      const diff = Math.abs(span / 8 - c);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = c;
      }
    }
    return best;
  }
  verticalResolution() {
    const span = this.vRange[1] - this.vRange[0];
    return span > 260 ? 480 : 240;
  }
  commandLength(cmd) {
    if (cmd >= 0x20 && cmd <= 0x3f) {
      const quad = cmd & 8;
      const textured = cmd & 4;
      const gouraud = cmd & 0x10;
      const verts = quad ? 4 : 3;
      let len = 1;
      for (let i = 0; i < verts; i++) {
        if (i > 0 && gouraud) len += 1;
        len += 1;
        if (textured) len += 1;
      }
      return len;
    }
    if (cmd >= 0x40 && cmd <= 0x5f) {
      if (cmd & 8) return -1;
      return cmd & 0x10 ? 4 : 3;
    }
    if (cmd >= 0x60 && cmd <= 0x7f) {
      let len = 2;
      if (cmd & 4) len += 1;
      if ((cmd & 0x18) === 0) len += 1;
      return len;
    }
    switch (cmd) {
      case 0x02: return 3;
      case 0x80: return 4;
      case 0xa0: return 3;
      case 0xc0: return 3;
      default: return 1;
    }
  }
  writeGp0(word) {
    word = word >>> 0;
    if (this.vramTransfer && this.vramTransfer.mode === 'write') {
      const t = this.vramTransfer;
      this.setVramPixel(t.x, t.y, word & 0xffff);
      this.advanceTransfer(t);
      if (t.remaining > 0) {
        this.setVramPixel(t.x, t.y, (word >> 16) & 0xffff);
        this.advanceTransfer(t);
      }
      if (t.remaining <= 0) this.vramTransfer = null;
      return;
    }
    this.fifo.push(word);
    this.processFifo();
  }
  processFifo() {
    while (this.fifo.length > 0) {
      const cmd = this.fifo[0] >>> 24;
      if (cmd >= 0x40 && cmd <= 0x5f && cmd & 8) {
        const gouraud = cmd & 0x10;
        let end = -1;
        for (let i = 1; i < this.fifo.length; i++) {
          if ((this.fifo[i] & 0xf000f000) === 0x50005000) {
            end = i;
            break;
          }
        }
        if (end === -1) return;
        const words = this.fifo.splice(0, end);
        this.fifo.shift();
        this.drawPolyline(words, gouraud);
        continue;
      }
      const len = this.commandLength(cmd);
      if (this.fifo.length < len) return;
      const words = this.fifo.splice(0, len);
      this.executeGp0(words);
      if (this.vramTransfer && this.vramTransfer.mode === 'write') return;
    }
  }
  executeGp0(words) {
    const cmd = words[0] >>> 24;
    if (cmd === 0x00 || cmd === 0x01) return;
    if (cmd === 0x02) {
      this.fillRect(words);
      return;
    }
    if (cmd >= 0x20 && cmd <= 0x3f) {
      this.drawPolygon(words);
      return;
    }
    if (cmd >= 0x40 && cmd <= 0x5f) {
      this.drawLine(words);
      return;
    }
    if (cmd >= 0x60 && cmd <= 0x7f) {
      this.drawRect(words);
      return;
    }
    if (cmd === 0x80) {
      this.copyVram(words);
      return;
    }
    if (cmd === 0xa0) {
      this.startCpuToVram(words);
      return;
    }
    if (cmd === 0xc0) {
      this.startVramToCpu(words);
      return;
    }
    if (cmd === 0xe1) {
      const a = words[0];
      this.texPageX = a & 15;
      this.texPageY = (a >> 4) & 1;
      this.semiMode = (a >> 5) & 3;
      this.texDepth = (a >> 7) & 3;
      this.dither = (a & 0x200) !== 0;
      this.drawToDisplay = (a & 0x400) !== 0;
      this.textureDisable = (a & 0x800) !== 0;
      return;
    }
    if (cmd === 0xe2) {
      const a = words[0];
      this.texWindowMaskX = a & 31;
      this.texWindowMaskY = (a >> 5) & 31;
      this.texWindowX = (a >> 10) & 31;
      this.texWindowY = (a >> 15) & 31;
      return;
    }
    if (cmd === 0xe3) {
      this.drawAreaLeft = words[0] & 0x3ff;
      this.drawAreaTop = (words[0] >> 10) & 0x1ff;
      return;
    }
    if (cmd === 0xe4) {
      this.drawAreaRight = words[0] & 0x3ff;
      this.drawAreaBottom = (words[0] >> 10) & 0x1ff;
      return;
    }
    if (cmd === 0xe5) {
      this.drawOffsetX = s11(words[0]);
      this.drawOffsetY = s11(words[0] >> 11);
      return;
    }
    if (cmd === 0xe6) {
      this.maskSet = (words[0] & 1) !== 0;
      this.maskCheck = (words[0] & 2) !== 0;
      return;
    }
    if (cmd === 0x1f) {
      this.irqRequest = true;
      if (this.onIrq) this.onIrq();
    }
  }
  fillRect(words) {
    const c = colourOf(words[0]);
    const x = words[1] & 0x3f0;
    const y = (words[1] >> 16) & 0x1ff;
    const w = ((words[2] & 0x3ff) + 15) & ~15;
    const h = (words[2] >> 16) & 0x1ff;
    const pixel = this.pack555(c[0], c[1], c[2], false);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        this.setVramPixel(x + xx, y + yy, pixel);
      }
    }
  }
  pack555(r, g, b, mask) {
    const v = (clamp(r, 0, 255) >> 3) |
      ((clamp(g, 0, 255) >> 3) << 5) |
      ((clamp(b, 0, 255) >> 3) << 10) |
      (mask ? 0x8000 : 0);
    return v & 0xffff;
  }
  unpack555(v) {
    return [
      (v & 31) << 3,
      ((v >> 5) & 31) << 3,
      ((v >> 10) & 31) << 3,
      (v & 0x8000) !== 0,
    ];
  }
  blend(dst, src, mode) {
    const out = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      if (mode === 0) out[i] = (dst[i] + src[i]) >> 1;
      else if (mode === 1) out[i] = clamp(dst[i] + src[i], 0, 255);
      else if (mode === 2) out[i] = clamp(dst[i] - src[i], 0, 255);
      else out[i] = clamp(dst[i] + (src[i] >> 2), 0, 255);
    }
    return out;
  }
  plot(x, y, r, g, b, semi, texturedMask) {
    x += this.drawOffsetX;
    y += this.drawOffsetY;
    if (x < this.drawAreaLeft || x > this.drawAreaRight) return;
    if (y < this.drawAreaTop || y > this.drawAreaBottom) return;
    if (x < 0 || x > 1023 || y < 0 || y > 511) return;
    const old = this.vramPixel(x, y);
    if (this.maskCheck && (old & 0x8000)) return;
    let cr = r;
    let cg = g;
    let cb = b;
    if (semi) {
      const dst = this.unpack555(old);
      const blended = this.blend(dst, [r, g, b], this.semiMode);
      cr = blended[0];
      cg = blended[1];
      cb = blended[2];
    }
    if (this.dither) {
      const d = DITHER[y & 3][x & 3];
      cr = clamp(cr + d, 0, 255);
      cg = clamp(cg + d, 0, 255);
      cb = clamp(cb + d, 0, 255);
    }
    const mask = this.maskSet || texturedMask;
    this.setVramPixel(x, y, this.pack555(cr, cg, cb, mask));
  }
  sampleTexture(u, v, texPage, clut) {
    const pageX = (texPage & 15) * 64;
    const pageY = ((texPage >> 4) & 1) * 256;
    const depth = (texPage >> 7) & 3;
    u &= 0xff;
    v &= 0xff;
    u = (u & ~(this.texWindowMaskX * 8)) | ((this.texWindowX & this.texWindowMaskX) * 8);
    v = (v & ~(this.texWindowMaskY * 8)) | ((this.texWindowY & this.texWindowMaskY) * 8);
    let texel;
    if (depth === 0) {
      const word = this.vramPixel(pageX + (u >> 2), pageY + v);
      const index = (word >> ((u & 3) * 4)) & 15;
      texel = this.clutPixel(clut, index);
    } else if (depth === 1) {
      const word = this.vramPixel(pageX + (u >> 1), pageY + v);
      const index = (word >> ((u & 1) * 8)) & 0xff;
      texel = this.clutPixel(clut, index);
    } else {
      texel = this.vramPixel(pageX + u, pageY + v);
    }
    return texel;
  }
  clutPixel(clut, index) {
    const cx = (clut & 63) * 16;
    const cy = (clut >> 6) & 511;
    return this.vramPixel(cx + index, cy);
  }
  parsePolygon(words) {
    const cmd = words[0] >>> 24;
    const quad = (cmd & 8) !== 0;
    const textured = (cmd & 4) !== 0;
    const semi = (cmd & 2) !== 0;
    const rawTexture = (cmd & 1) !== 0;
    const gouraud = (cmd & 0x10) !== 0;
    const count = quad ? 4 : 3;
    const verts = [];
    let i = 0;
    let colour = colourOf(words[0]);
    let clut = 0;
    let texPage = (this.texPageX) | (this.texPageY << 4) |
      (this.semiMode << 5) | (this.texDepth << 7);
    i = 1;
    for (let n = 0; n < count; n++) {
      if (n > 0 && gouraud) {
        colour = colourOf(words[i]);
        i++;
      }
      const pos = vertexOf(words[i]);
      i++;
      let uv = [0, 0];
      if (textured) {
        uv = uvOf(words[i]);
        if (n === 0) clut = (words[i] >>> 16) & 0xffff;
        if (n === 1) texPage = (words[i] >>> 16) & 0xffff;
        i++;
      }
      verts.push({ x: pos[0], y: pos[1], u: uv[0], v: uv[1], r: colour[0], g: colour[1], b: colour[2] });
    }
    return { verts, quad, textured, semi, rawTexture, gouraud, clut, texPage };
  }
  drawPolygon(words) {
    const p = this.parsePolygon(words);
    const savedSemi = this.semiMode;
    if (p.textured) this.semiMode = (p.texPage >> 5) & 3;
    this.rasterTriangle(p.verts[0], p.verts[1], p.verts[2], p);
    if (p.quad) this.rasterTriangle(p.verts[1], p.verts[2], p.verts[3], p);
    this.semiMode = savedSemi;
  }
  rasterTriangle(a, b, c, prim) {
    const minX = Math.max(Math.min(a.x, b.x, c.x), -1024);
    const maxX = Math.min(Math.max(a.x, b.x, c.x), 1023);
    const minY = Math.max(Math.min(a.y, b.y, c.y), -1024);
    const maxY = Math.min(Math.max(a.y, b.y, c.y), 1023);
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (area === 0) return;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = ((b.x - x) * (c.y - y) - (b.y - y) * (c.x - x)) / area;
        const w1 = ((c.x - x) * (a.y - y) - (c.y - y) * (a.x - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        let r = a.r * w0 + b.r * w1 + c.r * w2;
        let g = a.g * w0 + b.g * w1 + c.g * w2;
        let bl = a.b * w0 + b.b * w1 + c.b * w2;
        let mask = false;
        let semi = prim.semi;
        if (prim.textured && !this.textureDisable) {
          const u = Math.round(a.u * w0 + b.u * w1 + c.u * w2);
          const v = Math.round(a.v * w0 + b.v * w1 + c.v * w2);
          const texel = this.sampleTexture(u, v, prim.texPage, prim.clut);
          if (texel === 0) continue;
          const tc = this.unpack555(texel);
          mask = tc[3];
          if (!mask) semi = false;
          if (prim.rawTexture) {
            r = tc[0];
            g = tc[1];
            bl = tc[2];
          } else {
            r = (tc[0] * r) / 128;
            g = (tc[1] * g) / 128;
            bl = (tc[2] * bl) / 128;
          }
        }
        this.plot(x, y, clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255),
          clamp(Math.round(bl), 0, 255), semi, mask);
      }
    }
  }
  drawLine(words) {
    const cmd = words[0] >>> 24;
    const semi = (cmd & 2) !== 0;
    const gouraud = (cmd & 0x10) !== 0;
    const c0 = colourOf(words[0]);
    const p0 = vertexOf(words[1]);
    let c1 = c0;
    let p1;
    if (gouraud) {
      c1 = colourOf(words[2]);
      p1 = vertexOf(words[3]);
    } else {
      p1 = vertexOf(words[2]);
    }
    this.rasterLine(p0, p1, c0, c1, semi);
  }
  drawPolyline(words, gouraud) {
    const cmd = words[0] >>> 24;
    const semi = (cmd & 2) !== 0;
    let colour = colourOf(words[0]);
    let prev = vertexOf(words[1]);
    let prevColour = colour;
    let i = 2;
    while (i < words.length) {
      if (gouraud) {
        colour = colourOf(words[i]);
        i++;
        if (i >= words.length) break;
      }
      const pos = vertexOf(words[i]);
      i++;
      this.rasterLine(prev, pos, prevColour, colour, semi);
      prev = pos;
      prevColour = colour;
    }
  }
  rasterLine(p0, p1, c0, c1, semi) {
    let x0 = p0[0];
    let y0 = p0[1];
    const x1 = p1[0];
    const y1 = p1[1];
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    const steps = Math.max(dx, -dy, 1);
    let step = 0;
    for (;;) {
      const t = steps === 0 ? 0 : step / steps;
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
      this.plot(x0, y0, r, g, b, semi, false);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
      step++;
      if (step > 4096) break;
    }
  }
  drawRect(words) {
    const cmd = words[0] >>> 24;
    const textured = (cmd & 4) !== 0;
    const semi = (cmd & 2) !== 0;
    const rawTexture = (cmd & 1) !== 0;
    const sizeCode = (cmd >> 3) & 3;
    const colour = colourOf(words[0]);
    const pos = vertexOf(words[1]);
    let i = 2;
    let uv = [0, 0];
    let clut = 0;
    if (textured) {
      uv = uvOf(words[i]);
      clut = (words[i] >>> 16) & 0xffff;
      i++;
    }
    let w = 1;
    let h = 1;
    if (sizeCode === 0) {
      w = words[i] & 0x3ff;
      h = (words[i] >> 16) & 0x1ff;
    } else if (sizeCode === 1) {
      w = 1;
      h = 1;
    } else if (sizeCode === 2) {
      w = 8;
      h = 8;
    } else {
      w = 16;
      h = 16;
    }
    const texPage = this.texPageX | (this.texPageY << 4) |
      (this.semiMode << 5) | (this.texDepth << 7);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = colour[0];
        let g = colour[1];
        let b = colour[2];
        let mask = false;
        let useSemi = semi;
        if (textured && !this.textureDisable) {
          const texel = this.sampleTexture(uv[0] + x, uv[1] + y, texPage, clut);
          if (texel === 0) continue;
          const tc = this.unpack555(texel);
          mask = tc[3];
          if (!mask) useSemi = false;
          if (rawTexture) {
            r = tc[0];
            g = tc[1];
            b = tc[2];
          } else {
            r = clamp((tc[0] * r) >> 7, 0, 255);
            g = clamp((tc[1] * g) >> 7, 0, 255);
            b = clamp((tc[2] * b) >> 7, 0, 255);
          }
        }
        this.plot(pos[0] + x, pos[1] + y, r, g, b, useSemi, mask);
      }
    }
  }
  copyVram(words) {
    const sx = words[1] & 0x3ff;
    const sy = (words[1] >> 16) & 0x1ff;
    const dx = words[2] & 0x3ff;
    const dy = (words[2] >> 16) & 0x1ff;
    const w = words[3] & 0x3ff;
    const h = (words[3] >> 16) & 0x1ff;
    const snapshot = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) snapshot.push(this.vramPixel(sx + x, sy + y));
    }
    let i = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = snapshot[i++];
        if (this.maskCheck && (this.vramPixel(dx + x, dy + y) & 0x8000)) continue;
        this.setVramPixel(dx + x, dy + y, v | (this.maskSet ? 0x8000 : 0));
      }
    }
  }
  startCpuToVram(words) {
    const x = words[1] & 0x3ff;
    const y = (words[1] >> 16) & 0x1ff;
    const w = words[2] & 0xffff;
    const h = (words[2] >> 16) & 0xffff;
    const width = w === 0 ? 1024 : w;
    const height = h === 0 ? 512 : h;
    this.vramTransfer = {
      mode: 'write', x0: x, y0: y, x, y, w: width, h: height,
      remaining: width * height,
    };
  }
  startVramToCpu(words) {
    const x = words[1] & 0x3ff;
    const y = (words[1] >> 16) & 0x1ff;
    const w = words[2] & 0xffff;
    const h = (words[2] >> 16) & 0xffff;
    const width = w === 0 ? 1024 : w;
    const height = h === 0 ? 512 : h;
    this.vramTransfer = {
      mode: 'read', x0: x, y0: y, x, y, w: width, h: height,
      remaining: width * height,
    };
  }
  displayPixels() {
    const w = this.displayWidth;
    const h = this.displayHeight;
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (this.displayDisabled) {
          out[o + 3] = 255;
          continue;
        }
        if (this.displayDepth24) {
          const base = ((this.displayY + y) & 511) * 1024 + this.displayX + Math.floor(x * 1.5);
          const lo = this.vram[base & (1024 * 512 - 1)];
          const hi = this.vram[(base + 1) & (1024 * 512 - 1)];
          const packed = x & 1 ? (lo >> 8) | ((hi & 0xff) << 8) | ((hi >> 8) << 16)
            : (lo & 0xff) | ((lo >> 8) << 8) | ((hi & 0xff) << 16);
          out[o] = packed & 0xff;
          out[o + 1] = (packed >> 8) & 0xff;
          out[o + 2] = (packed >> 16) & 0xff;
        } else {
          const v = this.vramPixel(this.displayX + x, this.displayY + y);
          const c = this.unpack555(v);
          out[o] = c[0] | (c[0] >> 5);
          out[o + 1] = c[1] | (c[1] >> 5);
          out[o + 2] = c[2] | (c[2] >> 5);
        }
        out[o + 3] = 255;
      }
    }
    return { width: w, height: h, data: out };
  }
  snapshot() {
    return {
      vram: new Uint16Array(this.vram),
      texPageX: this.texPageX,
      texPageY: this.texPageY,
      semiMode: this.semiMode,
      texDepth: this.texDepth,
      dither: this.dither,
      drawAreaLeft: this.drawAreaLeft,
      drawAreaTop: this.drawAreaTop,
      drawAreaRight: this.drawAreaRight,
      drawAreaBottom: this.drawAreaBottom,
      drawOffsetX: this.drawOffsetX,
      drawOffsetY: this.drawOffsetY,
      maskSet: this.maskSet,
      maskCheck: this.maskCheck,
      displayX: this.displayX,
      displayY: this.displayY,
      displayWidth: this.displayWidth,
      displayHeight: this.displayHeight,
      displayDepth24: this.displayDepth24,
      displayDisabled: this.displayDisabled,
      hRes: this.hRes,
      vRes: this.vRes,
      dmaDirection: this.dmaDirection,
    };
  }
  restore(s) {
    this.vram.set(s.vram);
    Object.assign(this, s);
    this.vram = new Uint16Array(s.vram);
    this.fifo = [];
    this.pending = null;
    this.vramTransfer = null;
  }
}
