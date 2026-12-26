import { Rect, Region, clamp } from "./geometry.mjs";
import {
  Color, TEMPLE_PALETTE, blendPremultipliedPixel, blendStraightPixel,
  ditheredPaletteIndex, nearestPaletteIndex,
} from "./color.mjs";
let nextFramebufferId = 1;
export class Framebuffer {
  constructor(width, height, options = {}) {
    if (!Number.isInteger(width) || width <= 0) throw new RangeError("width must be positive int");
    if (!Number.isInteger(height) || height <= 0) throw new RangeError("height must be positive int");
    this.id = nextFramebufferId++;
    this.width = width;
    this.height = height;
    this.stride = width * 4;
    this.data = options.data ?? new Uint8ClampedArray(width * height * 4);
    if (this.data.length < width * height * 4) throw new RangeError("data too small");
    this.premultiplied = options.premultiplied ?? true;
    this.damage = new Region();
    this._damageBounds = null;
    this.pixelsWritten = 0;
    this.pixelsBlended = 0;
    this.pixelsRead = 0;
    this.clipStack = [];
    this.clip = new Rect(0, 0, width, height);
    this.opacity = 1;
    if (options.clear) this.clear(options.clear);
  }
  bounds() {
    return new Rect(0, 0, this.width, this.height);
  }
  byteLength() {
    return this.width * this.height * 4;
  }
  index(x, y) {
    return (y * this.width + x) * 4;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  resetCounters() {
    this.pixelsWritten = 0;
    this.pixelsBlended = 0;
    this.pixelsRead = 0;
    return this;
  }
  counters() {
    return {
      written: this.pixelsWritten,
      blended: this.pixelsBlended,
      read: this.pixelsRead,
      total: this.pixelsWritten + this.pixelsBlended,
    };
  }
  pushClip(rect) {
    this.clipStack.push(this.clip.clone());
    this.clip = this.clip.intersection(Rect.from(rect));
    return this.clip.clone();
  }
  popClip() {
    if (this.clipStack.length === 0) throw new Error("clip stack underflow");
    this.clip = this.clipStack.pop();
    return this.clip.clone();
  }
  setClip(rect) {
    this.clip = this.bounds().intersection(Rect.from(rect));
    return this;
  }
  resetClip() {
    this.clip = this.bounds();
    this.clipStack.length = 0;
    return this;
  }
  markDamage(rect) {
    const hit = this.bounds().intersection(Rect.from(rect).floored());
    if (hit.isEmpty()) return this;
    if (this._damageBounds && this._damageBounds.containsRect(hit)) return this;
    this.damage.add(hit);
    this._damageBounds = this._damageBounds ? this._damageBounds.union(hit) : hit.clone();
    return this;
  }
  takeDamage() {
    const damage = this.damage.clone();
    this.damage.clear();
    this._damageBounds = null;
    return damage;
  }
  clear(color = new Color(0, 0, 0, 255)) {
    const c = Color.from(color);
    const p = this.premultiplied ? c.premultiplied() : c;
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = p.r;
      this.data[i + 1] = p.g;
      this.data[i + 2] = p.b;
      this.data[i + 3] = p.a;
    }
    this.pixelsWritten += this.width * this.height;
    this.markDamage(this.bounds());
    return this;
  }
  getPixel(x, y) {
    if (!this.inBounds(x, y)) return new Color(0, 0, 0, 0);
    const i = this.index(x, y);
    this.pixelsRead++;
    const raw = new Color(this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]);
    return this.premultiplied ? raw.unpremultiplied() : raw;
  }
  getRawPixel(x, y) {
    if (!this.inBounds(x, y)) return [0, 0, 0, 0];
    const i = this.index(x, y);
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  setPixel(x, y, color) {
    if (!this.inBounds(x, y) || !this.clip.containsPoint(x, y)) return false;
    const c = Color.from(color);
    const p = this.premultiplied ? c.premultiplied() : c;
    const i = this.index(x, y);
    this.data[i] = p.r;
    this.data[i + 1] = p.g;
    this.data[i + 2] = p.b;
    this.data[i + 3] = p.a;
    this.pixelsWritten++;
    this.markDamage(new Rect(x, y, 1, 1));
    return true;
  }
  blendPixel(x, y, color, opacity = 1) {
    if (!this.inBounds(x, y) || !this.clip.containsPoint(x, y)) return false;
    const c = Color.from(color);
    const i = this.index(x, y);
    const wrote = blendStraightPixel(this.data, i, c.r, c.g, c.b, c.a, opacity * this.opacity);
    if (wrote) {
      this.pixelsBlended++;
      this.markDamage(new Rect(x, y, 1, 1));
    }
    return wrote === 1;
  }
  fillRect(rect, color) {
    const area = Rect.from(rect).floored().intersection(this.clip).intersection(this.bounds());
    if (area.isEmpty()) return 0;
    const c = Color.from(color);
    const p = this.premultiplied ? c.premultiplied() : c;
    for (let y = area.y; y < area.bottom; y++) {
      let i = this.index(area.x, y);
      for (let x = area.x; x < area.right; x++) {
        this.data[i] = p.r;
        this.data[i + 1] = p.g;
        this.data[i + 2] = p.b;
        this.data[i + 3] = p.a;
        i += 4;
      }
    }
    const count = area.area();
    this.pixelsWritten += count;
    this.markDamage(area);
    return count;
  }
  blendRect(rect, color, opacity = 1) {
    const area = Rect.from(rect).floored().intersection(this.clip).intersection(this.bounds());
    if (area.isEmpty()) return 0;
    const c = Color.from(color);
    const alpha = Math.round(c.a * clamp(opacity, 0, 1) * this.opacity);
    if (alpha === 0) return 0;
    const pr = Math.round((c.r * alpha) / 255);
    const pg = Math.round((c.g * alpha) / 255);
    const pb = Math.round((c.b * alpha) / 255);
    let count = 0;
    for (let y = area.y; y < area.bottom; y++) {
      let i = this.index(area.x, y);
      for (let x = area.x; x < area.right; x++) {
        count += blendPremultipliedPixel(this.data, i, pr, pg, pb, alpha);
        i += 4;
      }
    }
    this.pixelsBlended += count;
    this.markDamage(area);
    return count;
  }
  strokeRect(rect, color, thickness = 1) {
    const r = Rect.from(rect);
    const t = Math.max(1, Math.round(thickness));
    let count = 0;
    count += this.blendRect(new Rect(r.x, r.y, r.width, t), color);
    count += this.blendRect(new Rect(r.x, r.bottom - t, r.width, t), color);
    count += this.blendRect(new Rect(r.x, r.y + t, t, r.height - 2 * t), color);
    count += this.blendRect(new Rect(r.right - t, r.y + t, t, r.height - 2 * t), color);
    return count;
  }
  drawLine(x0, y0, x1, y1, color, thickness = 1) {
    let ax = Math.round(x0);
    let ay = Math.round(y0);
    const bx = Math.round(x1);
    const by = Math.round(y1);
    const dx = Math.abs(bx - ax);
    const sx = ax < bx ? 1 : -1;
    const dy = -Math.abs(by - ay);
    const sy = ay < by ? 1 : -1;
    let err = dx + dy;
    let count = 0;
    const t = Math.max(1, Math.round(thickness));
    const half = Math.floor(t / 2);
    for (;;) {
      count += this.blendRect(new Rect(ax - half, ay - half, t, t), color);
      if (ax === bx && ay === by) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; ax += sx; }
      if (e2 <= dx) { err += dx; ay += sy; }
    }
    return count;
  }
  drawCircle(cx, cy, radius, color, filled = true) {
    const r = Math.max(0, radius);
    const area = new Rect(cx - r, cy - r, r * 2 + 1, r * 2 + 1)
      .floored().intersection(this.clip).intersection(this.bounds());
    let count = 0;
    for (let y = area.y; y < area.bottom; y++) {
      for (let x = area.x; x < area.right; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        const inside = filled ? dist <= r : Math.abs(dist - r) < 0.75;
        if (inside && this.blendPixel(x, y, color)) count++;
      }
    }
    return count;
  }
  fillRoundedRect(rect, radius, color, opacity = 1) {
    const r = Rect.from(rect).floored();
    const rad = clamp(radius, 0, Math.min(r.width, r.height) / 2);
    if (rad === 0) return this.blendRect(r, color, opacity);
    let count = 0;
    count += this.blendRect(new Rect(r.x + rad, r.y, r.width - 2 * rad, r.height), color, opacity);
    count += this.blendRect(new Rect(r.x, r.y + rad, rad, r.height - 2 * rad), color, opacity);
    count += this.blendRect(
      new Rect(r.right - rad, r.y + rad, rad, r.height - 2 * rad), color, opacity,
    );
    const corners = [
      [r.x + rad, r.y + rad, -1, -1],
      [r.right - rad - 1, r.y + rad, 1, -1],
      [r.x + rad, r.bottom - rad - 1, -1, 1],
      [r.right - rad - 1, r.bottom - rad - 1, 1, 1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      for (let y = 0; y < rad; y++) {
        for (let x = 0; x < rad; x++) {
          const px = sx < 0 ? r.x + x : r.right - rad + x;
          const py = sy < 0 ? r.y + y : r.bottom - rad + y;
          const dist = Math.hypot(px - cx, py - cy);
          const coverage = clamp(rad - dist + 0.5, 0, 1);
          if (coverage > 0 && this.blendPixel(px, py, color, opacity * coverage)) count++;
        }
      }
    }
    return count;
  }
  strokeRoundedRect(rect, radius, color, thickness = 1) {
    const outer = Rect.from(rect);
    const inner = outer.inset(thickness);
    let count = 0;
    const area = outer.floored().intersection(this.clip).intersection(this.bounds());
    for (let y = area.y; y < area.bottom; y++) {
      for (let x = area.x; x < area.right; x++) {
        const inOuter = pointInRounded(x, y, outer, radius);
        const inInner = pointInRounded(x, y, inner, Math.max(0, radius - thickness));
        if (inOuter && !inInner && this.blendPixel(x, y, color)) count++;
      }
    }
    return count;
  }
  fillGradient(rect, gradient, direction = "vertical", referenceRect = null) {
    const ref = referenceRect ? Rect.from(referenceRect).floored() : Rect.from(rect).floored();
    const area = Rect.from(rect).floored().intersection(this.clip).intersection(this.bounds());
    if (area.isEmpty()) return 0;
    let count = 0;
    if (direction === "vertical") {
      for (let y = area.y; y < area.bottom; y++) {
        const t = ref.height <= 1 ? 0 : (y - ref.y) / (ref.height - 1);
        count += this.blendRect(new Rect(area.x, y, area.width, 1), gradient.sample(t));
      }
      return count;
    }
    if (direction === "horizontal") {
      for (let x = area.x; x < area.right; x++) {
        const t = ref.width <= 1 ? 0 : (x - ref.x) / (ref.width - 1);
        count += this.blendRect(new Rect(x, area.y, 1, area.height), gradient.sample(t));
      }
      return count;
    }
    for (let y = area.y; y < area.bottom; y++) {
      for (let x = area.x; x < area.right; x++) {
        let t = 0;
        if (direction === "diagonal") {
          t = ((x - ref.x) + (y - ref.y)) / Math.max(1, ref.width + ref.height - 2);
        } else if (direction === "radial") {
          const maxDist = Math.hypot(ref.width / 2, ref.height / 2);
          t = Math.hypot(x - ref.centerX, y - ref.centerY) / Math.max(1, maxDist);
        } else throw new RangeError(`bad gradient direction ${direction}`);
        if (this.blendPixel(x, y, gradient.sample(t))) count++;
      }
    }
    return count;
  }
  blit(src, dstX, dstY, srcRect = null, options = {}) {
    const sr = srcRect
      ? Rect.from(srcRect).floored().intersection(src.bounds())
      : src.bounds();
    if (sr.isEmpty()) return 0;
    const opacity = clamp(options.opacity ?? 1, 0, 1) * this.opacity;
    const blend = options.blend ?? true;
    const scaleX = options.scaleX ?? 1;
    const scaleY = options.scaleY ?? scaleX;
    const dstW = Math.max(0, Math.round(sr.width * scaleX));
    const dstH = Math.max(0, Math.round(sr.height * scaleY));
    const dstRect = new Rect(dstX, dstY, dstW, dstH).floored()
      .intersection(this.clip).intersection(this.bounds());
    if (dstRect.isEmpty() || opacity === 0) return 0;
    const cornerRadius = options.cornerRadius ?? 0;
    let count = 0;
    for (let y = dstRect.y; y < dstRect.bottom; y++) {
      const sy = sr.y + Math.floor(((y - dstY) / Math.max(1, dstH)) * sr.height);
      if (sy < 0 || sy >= src.height) continue;
      for (let x = dstRect.x; x < dstRect.right; x++) {
        const sx = sr.x + Math.floor(((x - dstX) / Math.max(1, dstW)) * sr.width);
        if (sx < 0 || sx >= src.width) continue;
        let coverage = 1;
        if (cornerRadius > 0) {
          coverage = roundedCoverage(x, y, new Rect(dstX, dstY, dstW, dstH), cornerRadius);
          if (coverage <= 0) continue;
        }
        const si = src.index(sx, sy);
        const di = this.index(x, y);
        const rawA = src.data[si + 3];
        if (rawA === 0) continue;
        if (!blend && opacity === 1 && coverage === 1) {
          this.data[di] = src.data[si];
          this.data[di + 1] = src.data[si + 1];
          this.data[di + 2] = src.data[si + 2];
          this.data[di + 3] = rawA;
          count++;
          continue;
        }
        let pr;
        let pg;
        let pb;
        let pa;
        if (src.premultiplied) {
          pr = src.data[si];
          pg = src.data[si + 1];
          pb = src.data[si + 2];
          pa = rawA;
        } else {
          pa = rawA;
          pr = Math.round((src.data[si] * pa) / 255);
          pg = Math.round((src.data[si + 1] * pa) / 255);
          pb = Math.round((src.data[si + 2] * pa) / 255);
        }
        const factor = opacity * coverage;
        if (factor !== 1) {
          pr = Math.round(pr * factor);
          pg = Math.round(pg * factor);
          pb = Math.round(pb * factor);
          pa = Math.round(pa * factor);
        }
        count += blendPremultipliedPixel(this.data, di, pr, pg, pb, pa);
      }
    }
    if (blend) this.pixelsBlended += count;
    else this.pixelsWritten += count;
    this.pixelsRead += count;
    this.markDamage(dstRect);
    return count;
  }
  blitRegion(src, dstX, dstY, region, options = {}) {
    let count = 0;
    for (const rect of region.rects) {
      const shifted = rect.translate(-dstX, -dstY);
      count += this.blit(src, dstX + shifted.x, dstY + shifted.y, shifted, options);
    }
    return count;
  }
  copyRectTo(srcRect, dst, dstX, dstY) {
    const sr = Rect.from(srcRect).floored().intersection(this.bounds());
    let count = 0;
    for (let y = 0; y < sr.height; y++) {
      for (let x = 0; x < sr.width; x++) {
        const tx = dstX + x;
        const ty = dstY + y;
        if (!dst.inBounds(tx, ty)) continue;
        const si = this.index(sr.x + x, sr.y + y);
        const di = dst.index(tx, ty);
        dst.data[di] = this.data[si];
        dst.data[di + 1] = this.data[si + 1];
        dst.data[di + 2] = this.data[si + 2];
        dst.data[di + 3] = this.data[si + 3];
        count++;
      }
    }
    dst.pixelsWritten += count;
    dst.markDamage(new Rect(dstX, dstY, sr.width, sr.height));
    return count;
  }
  clone() {
    const copy = new Framebuffer(this.width, this.height, { premultiplied: this.premultiplied });
    copy.data.set(this.data);
    return copy;
  }
  crop(rect) {
    const r = Rect.from(rect).floored().intersection(this.bounds());
    const out = new Framebuffer(Math.max(1, r.width), Math.max(1, r.height), {
      premultiplied: this.premultiplied,
    });
    this.copyRectTo(r, out, 0, 0);
    return out;
  }
  resizeNearest(width, height) {
    const out = new Framebuffer(width, height, { premultiplied: this.premultiplied });
    out.blit(this, 0, 0, null, { blend: false, scaleX: width / this.width, scaleY: height / this.height });
    return out;
  }
  resizeBilinear(width, height) {
    const out = new Framebuffer(width, height, { premultiplied: this.premultiplied });
    for (let y = 0; y < height; y++) {
      const srcY = ((y + 0.5) / height) * this.height - 0.5;
      const y0 = clamp(Math.floor(srcY), 0, this.height - 1);
      const y1 = clamp(y0 + 1, 0, this.height - 1);
      const fy = clamp(srcY - y0, 0, 1);
      for (let x = 0; x < width; x++) {
        const srcX = ((x + 0.5) / width) * this.width - 0.5;
        const x0 = clamp(Math.floor(srcX), 0, this.width - 1);
        const x1 = clamp(x0 + 1, 0, this.width - 1);
        const fx = clamp(srcX - x0, 0, 1);
        const di = out.index(x, y);
        for (let channel = 0; channel < 4; channel++) {
          const p00 = this.data[this.index(x0, y0) + channel];
          const p10 = this.data[this.index(x1, y0) + channel];
          const p01 = this.data[this.index(x0, y1) + channel];
          const p11 = this.data[this.index(x1, y1) + channel];
          const top = p00 + (p10 - p00) * fx;
          const bottom = p01 + (p11 - p01) * fx;
          out.data[di + channel] = top + (bottom - top) * fy;
        }
      }
    }
    out.pixelsWritten += width * height;
    out.markDamage(out.bounds());
    return out;
  }
  flipHorizontal() {
    const out = new Framebuffer(this.width, this.height, { premultiplied: this.premultiplied });
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const si = this.index(x, y);
        const di = out.index(this.width - 1 - x, y);
        out.data.set(this.data.subarray(si, si + 4), di);
      }
    }
    return out;
  }
  flipVertical() {
    const out = new Framebuffer(this.width, this.height, { premultiplied: this.premultiplied });
    for (let y = 0; y < this.height; y++) {
      const si = this.index(0, y);
      const di = out.index(0, this.height - 1 - y);
      out.data.set(this.data.subarray(si, si + this.stride), di);
    }
    return out;
  }
  rotate90() {
    const out = new Framebuffer(this.height, this.width, { premultiplied: this.premultiplied });
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const si = this.index(x, y);
        const di = out.index(this.height - 1 - y, x);
        out.data.set(this.data.subarray(si, si + 4), di);
      }
    }
    return out;
  }
  applyOpacity(opacity) {
    const f = clamp(opacity, 0, 1);
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = Math.round(this.data[i] * f);
      this.data[i + 1] = Math.round(this.data[i + 1] * f);
      this.data[i + 2] = Math.round(this.data[i + 2] * f);
      this.data[i + 3] = Math.round(this.data[i + 3] * f);
    }
    this.markDamage(this.bounds());
    return this;
  }
  checksum() {
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < this.data.length; i++) {
      hash ^= this.data[i];
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash >>> 0;
  }
  equals(other) {
    if (this.width !== other.width || this.height !== other.height) return false;
    for (let i = 0; i < this.data.length; i++) {
      if (this.data[i] !== other.data[i]) return false;
    }
    return true;
  }
  diffCount(other) {
    if (this.width !== other.width || this.height !== other.height) return Infinity;
    let diff = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i] !== other.data[i]
        || this.data[i + 1] !== other.data[i + 1]
        || this.data[i + 2] !== other.data[i + 2]
        || this.data[i + 3] !== other.data[i + 3]) diff++;
    }
    return diff;
  }
  toPPM() {
    const header = new TextEncoder().encode(`P6\n${this.width} ${this.height}\n255\n`);
    const body = new Uint8Array(this.width * this.height * 3);
    let out = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      const a = this.data[i + 3];
      if (this.premultiplied && a > 0 && a < 255) {
        body[out++] = Math.min(255, Math.round((this.data[i] * 255) / a));
        body[out++] = Math.min(255, Math.round((this.data[i + 1] * 255) / a));
        body[out++] = Math.min(255, Math.round((this.data[i + 2] * 255) / a));
      } else {
        body[out++] = this.data[i];
        body[out++] = this.data[i + 1];
        body[out++] = this.data[i + 2];
      }
    }
    const ppm = new Uint8Array(header.length + body.length);
    ppm.set(header, 0);
    ppm.set(body, header.length);
    return ppm;
  }
  toPPMAscii() {
    const lines = ["P3", `${this.width} ${this.height}`, "255"];
    for (let y = 0; y < this.height; y++) {
      const row = [];
      for (let x = 0; x < this.width; x++) {
        const c = this.getPixel(x, y);
        row.push(`${c.r} ${c.g} ${c.b}`);
      }
      lines.push(row.join(" "));
    }
    return lines.join("\n") + "\n";
  }
  static fromPPM(bytes) {
    const textHead = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
    const match = textHead.match(/^P6\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s/);
    if (!match) throw new RangeError("not a P6 PPM");
    const width = Number(match[1]);
    const height = Number(match[2]);
    const max = Number(match[3]);
    if (max !== 255) throw new RangeError("only maxval 255 supported");
    const offset = match[0].length;
    const fb = new Framebuffer(width, height);
    let src = offset;
    for (let i = 0; i < fb.data.length; i += 4) {
      fb.data[i] = bytes[src++] ?? 0;
      fb.data[i + 1] = bytes[src++] ?? 0;
      fb.data[i + 2] = bytes[src++] ?? 0;
      fb.data[i + 3] = 255;
    }
    return fb;
  }
  quantizeToPalette(palette = TEMPLE_PALETTE, dither = true, spread = 48) {
    const out = new Framebuffer(this.width, this.height);
    const indices = new Uint8Array(this.width * this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const color = this.getPixel(x, y);
        const idx = dither
          ? ditheredPaletteIndex(color, x, y, palette, spread)
          : nearestPaletteIndex(color, palette);
        indices[y * this.width + x] = idx;
        const mapped = palette[idx];
        const i = out.index(x, y);
        out.data[i] = mapped.r;
        out.data[i + 1] = mapped.g;
        out.data[i + 2] = mapped.b;
        out.data[i + 3] = 255;
      }
    }
    out.paletteIndices = indices;
    out.pixelsWritten += this.width * this.height;
    return out;
  }
}
export function pointInRounded(x, y, rect, radius) {
  const r = Rect.from(rect);
  if (!r.containsPoint(x, y)) return false;
  const rad = clamp(radius, 0, Math.min(r.width, r.height) / 2);
  if (rad === 0) return true;
  const cx = clamp(x, r.x + rad, r.right - rad - 1);
  const cy = clamp(y, r.y + rad, r.bottom - rad - 1);
  return Math.hypot(x - cx, y - cy) <= rad;
}
export function roundedCoverage(x, y, rect, radius) {
  const r = Rect.from(rect);
  const rad = clamp(radius, 0, Math.min(r.width, r.height) / 2);
  if (rad === 0) return r.containsPoint(x, y) ? 1 : 0;
  const cx = clamp(x, r.x + rad, r.right - rad - 1);
  const cy = clamp(y, r.y + rad, r.bottom - rad - 1);
  const dist = Math.hypot(x - cx, y - cy);
  return clamp(rad - dist + 0.5, 0, 1);
}
export const FONT_5X7 = Object.freeze({
  " ": [0, 0, 0, 0, 0],
  A: [0x7e, 0x11, 0x11, 0x11, 0x7e],
  B: [0x7f, 0x49, 0x49, 0x49, 0x36],
  C: [0x3e, 0x41, 0x41, 0x41, 0x22],
  D: [0x7f, 0x41, 0x41, 0x22, 0x1c],
  E: [0x7f, 0x49, 0x49, 0x49, 0x41],
  F: [0x7f, 0x09, 0x09, 0x09, 0x01],
  G: [0x3e, 0x41, 0x49, 0x49, 0x7a],
  H: [0x7f, 0x08, 0x08, 0x08, 0x7f],
  I: [0x00, 0x41, 0x7f, 0x41, 0x00],
  J: [0x20, 0x40, 0x41, 0x3f, 0x01],
  K: [0x7f, 0x08, 0x14, 0x22, 0x41],
  L: [0x7f, 0x40, 0x40, 0x40, 0x40],
  M: [0x7f, 0x02, 0x0c, 0x02, 0x7f],
  N: [0x7f, 0x04, 0x08, 0x10, 0x7f],
  O: [0x3e, 0x41, 0x41, 0x41, 0x3e],
  P: [0x7f, 0x09, 0x09, 0x09, 0x06],
  Q: [0x3e, 0x41, 0x51, 0x21, 0x5e],
  R: [0x7f, 0x09, 0x19, 0x29, 0x46],
  S: [0x26, 0x49, 0x49, 0x49, 0x32],
  T: [0x01, 0x01, 0x7f, 0x01, 0x01],
  U: [0x3f, 0x40, 0x40, 0x40, 0x3f],
  V: [0x1f, 0x20, 0x40, 0x20, 0x1f],
  W: [0x3f, 0x40, 0x38, 0x40, 0x3f],
  X: [0x63, 0x14, 0x08, 0x14, 0x63],
  Y: [0x07, 0x08, 0x70, 0x08, 0x07],
  Z: [0x61, 0x51, 0x49, 0x45, 0x43],
  0: [0x3e, 0x51, 0x49, 0x45, 0x3e],
  1: [0x00, 0x42, 0x7f, 0x40, 0x00],
  2: [0x42, 0x61, 0x51, 0x49, 0x46],
  3: [0x21, 0x41, 0x45, 0x4b, 0x31],
  4: [0x18, 0x14, 0x12, 0x7f, 0x10],
  5: [0x27, 0x45, 0x45, 0x45, 0x39],
  6: [0x3c, 0x4a, 0x49, 0x49, 0x30],
  7: [0x01, 0x71, 0x09, 0x05, 0x03],
  8: [0x36, 0x49, 0x49, 0x49, 0x36],
  9: [0x06, 0x49, 0x49, 0x29, 0x1e],
  "-": [0x08, 0x08, 0x08, 0x08, 0x08],
  _: [0x40, 0x40, 0x40, 0x40, 0x40],
  ".": [0x00, 0x60, 0x60, 0x00, 0x00],
  ":": [0x00, 0x36, 0x36, 0x00, 0x00],
  "/": [0x20, 0x10, 0x08, 0x04, 0x02],
  "(": [0x00, 0x1c, 0x22, 0x41, 0x00],
  ")": [0x00, 0x41, 0x22, 0x1c, 0x00],
  "[": [0x00, 0x7f, 0x41, 0x41, 0x00],
  "]": [0x00, 0x41, 0x41, 0x7f, 0x00],
  "+": [0x08, 0x08, 0x3e, 0x08, 0x08],
  "=": [0x14, 0x14, 0x14, 0x14, 0x14],
  "!": [0x00, 0x00, 0x5f, 0x00, 0x00],
  "?": [0x02, 0x01, 0x51, 0x09, 0x06],
  "*": [0x14, 0x08, 0x3e, 0x08, 0x14],
  "#": [0x14, 0x7f, 0x14, 0x7f, 0x14],
  "%": [0x23, 0x13, 0x08, 0x64, 0x62],
  "@": [0x3e, 0x41, 0x5d, 0x55, 0x1e],
  "<": [0x08, 0x14, 0x22, 0x41, 0x00],
  ">": [0x00, 0x41, 0x22, 0x14, 0x08],
  "|": [0x00, 0x00, 0x7f, 0x00, 0x00],
  "'": [0x00, 0x05, 0x03, 0x00, 0x00],
  ",": [0x00, 0x50, 0x30, 0x00, 0x00],
  ";": [0x00, 0x56, 0x36, 0x00, 0x00],
  "&": [0x36, 0x49, 0x55, 0x22, 0x50],
  $: [0x24, 0x2a, 0x7f, 0x2a, 0x12],
  '"': [0x00, 0x07, 0x00, 0x07, 0x00],
  "\\": [0x02, 0x04, 0x08, 0x10, 0x20],
  "^": [0x04, 0x02, 0x01, 0x02, 0x04],
  "~": [0x08, 0x04, 0x08, 0x10, 0x08],
  "`": [0x00, 0x03, 0x05, 0x00, 0x00],
  "{": [0x00, 0x08, 0x36, 0x41, 0x00],
  "}": [0x00, 0x41, 0x36, 0x08, 0x00],
});
export function measureText(text, scale = 1) {
  const s = String(text);
  if (s.length === 0) return { width: 0, height: 7 * scale };
  return { width: (s.length * 6 - 1) * scale, height: 7 * scale };
}
export function drawText(fb, x, y, text, color, scale = 1) {
  let cursorX = Math.round(x);
  let count = 0;
  const s = Math.max(1, Math.round(scale));
  for (const rawChar of String(text)) {
    if (rawChar === "\n") {
      cursorX = Math.round(x);
      y += 9 * s;
      continue;
    }
    const glyph = FONT_5X7[rawChar.toUpperCase()] ?? FONT_5X7["?"];
    for (let col = 0; col < 5; col++) {
      const bits = glyph[col];
      for (let row = 0; row < 7; row++) {
        if ((bits >> row) & 1) {
          count += fb.blendRect(
            new Rect(cursorX + col * s, Math.round(y) + row * s, s, s),
            color,
          );
        }
      }
    }
    cursorX += 6 * s;
  }
  return count;
}
export function truncateText(text, maxWidth, scale = 1) {
  const s = String(text);
  if (measureText(s, scale).width <= maxWidth) return s;
  const ellipsis = "...";
  let end = s.length;
  while (end > 0 && measureText(s.slice(0, end) + ellipsis, scale).width > maxWidth) end--;
  return s.slice(0, end) + ellipsis;
}
