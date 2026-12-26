// 640x480, 16-colour indexed framebuffer: the single source of truth
// for what is on screen. Pixels are colour indices in a Uint8Array.
// All drawing primitives clip against a clip stack, record dirty
// rectangles for the canvas adapter, and never touch a real canvas,
// so the whole renderer is testable headless in Node.

import {
  COLOR, assertColorIndex, bayerThreshold, buildRgbaLut, colorRamp,
} from './palette.mjs';
import {
  DirtyRegion, clamp, intersectRects, rectContainsPoint,
} from './geometry.mjs';
import {
  GLYPH_HEIGHT, GLYPH_WIDTH, drawGlyph, ellipsize, normalizeForFont,
  textWidth, wrapText,
} from './font8x8.mjs';

export const SCREEN_WIDTH = 640;
export const SCREEN_HEIGHT = 480;
export const TRANSPARENT = -1;

export class Framebuffer {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
    this.width = Math.max(1, Math.trunc(width) || SCREEN_WIDTH);
    this.height = Math.max(1, Math.trunc(height) || SCREEN_HEIGHT);
    this.pixels = new Uint8Array(this.width * this.height);
    this.bounds = { x: 0, y: 0, width: this.width, height: this.height };
    this.dirty = new DirtyRegion(this.bounds);
    this.clipStack = [{ ...this.bounds }];
    this.dirty.markFull();
    this.frameNumber = 0;
  }

  get clip() {
    return this.clipStack[this.clipStack.length - 1];
  }

  pushClip(rect) {
    const hit = intersectRects(this.clip, rect);
    this.clipStack.push(hit || { x: 0, y: 0, width: 0, height: 0 });
    return this.clip;
  }

  popClip() {
    if (this.clipStack.length > 1) this.clipStack.pop();
    return this.clip;
  }

  withClip(rect, fn) {
    this.pushClip(rect);
    try {
      return fn(this);
    } finally {
      this.popClip();
    }
  }

  resetClip() {
    this.clipStack = [{ ...this.bounds }];
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  inClip(x, y) {
    return rectContainsPoint(this.clip, x, y);
  }

  getPixel(x, y) {
    if (!this.inBounds(x, y)) return -1;
    return this.pixels[this.index(x, y)];
  }

  setPixel(x, y, color) {
    const px = Math.trunc(x);
    const py = Math.trunc(y);
    if (!this.inClip(px, py)) return false;
    this.pixels[this.index(px, py)] = assertColorIndex(color);
    this.dirty.addPoint(px, py);
    return true;
  }

  // Fast path used by fills: caller guarantees the span is clipped.
  writeSpan(y, x0, x1, color) {
    const rowStart = y * this.width;
    this.pixels.fill(color, rowStart + x0, rowStart + x1);
    this.dirty.add({ x: x0, y, width: x1 - x0, height: 1 });
  }

  clear(color = COLOR.BLACK) {
    assertColorIndex(color);
    const clip = this.clip;
    if (clip.x === 0 && clip.y === 0
      && clip.width === this.width && clip.height === this.height) {
      this.pixels.fill(color);
      this.dirty.markFull();
      return;
    }
    this.fillRect(clip.x, clip.y, clip.width, clip.height, color);
  }

  fillRect(x, y, width, height, color) {
    assertColorIndex(color);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return null;
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      const start = row * this.width + hit.x;
      this.pixels.fill(color, start, start + hit.width);
    }
    this.dirty.add(hit);
    return hit;
  }

  strokeRect(x, y, width, height, color) {
    if (width <= 0 || height <= 0) return;
    this.hLine(x, y, width, color);
    this.hLine(x, y + height - 1, width, color);
    this.vLine(x, y, height, color);
    this.vLine(x + width - 1, y, height, color);
  }

  // TempleOS-style bevelled panel: light edge top/left, dark edge
  // bottom/right, optional face fill. `sunken` inverts the bevel.
  bevelRect(x, y, width, height, options = {}) {
    const face = options.face ?? COLOR.LIGHT_GRAY;
    const light = options.sunken ? COLOR.DARK_GRAY : COLOR.WHITE;
    const dark = options.sunken ? COLOR.WHITE : COLOR.DARK_GRAY;
    if (face !== TRANSPARENT) this.fillRect(x, y, width, height, face);
    this.hLine(x, y, width, light);
    this.vLine(x, y, height, light);
    this.hLine(x, y + height - 1, width, dark);
    this.vLine(x + width - 1, y, height, dark);
    if (options.double) {
      this.hLine(x + 1, y + 1, width - 2, light);
      this.vLine(x + 1, y + 1, height - 2, light);
      this.hLine(x + 1, y + height - 2, width - 2, dark);
      this.vLine(x + width - 2, y + 1, height - 2, dark);
    }
  }

  hLine(x, y, length, color) {
    assertColorIndex(color);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(length), height: 1,
    });
    if (!hit) return;
    this.writeSpan(hit.y, hit.x, hit.x + hit.width, color);
  }

  vLine(x, y, length, color) {
    assertColorIndex(color);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: 1, height: Math.trunc(length),
    });
    if (!hit) return;
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      this.pixels[row * this.width + hit.x] = color;
    }
    this.dirty.add(hit);
  }

  // Bresenham line, all octants, optional dash pattern in pixels.
  line(x0, y0, x1, y1, color, options = {}) {
    assertColorIndex(color);
    let ax = Math.trunc(x0);
    let ay = Math.trunc(y0);
    const bx = Math.trunc(x1);
    const by = Math.trunc(y1);
    const dx = Math.abs(bx - ax);
    const dy = -Math.abs(by - ay);
    const stepX = ax < bx ? 1 : -1;
    const stepY = ay < by ? 1 : -1;
    let error = dx + dy;
    const dash = Math.max(0, Math.trunc(options.dash) || 0);
    const gap = Math.max(0, Math.trunc(options.gap) || 0);
    let travelled = 0;
    let plotted = 0;
    for (;;) {
      const inDash = dash === 0 || (travelled % (dash + gap)) < dash;
      if (inDash && this.setPixel(ax, ay, color)) plotted += 1;
      if (ax === bx && ay === by) break;
      const twice = 2 * error;
      if (twice >= dy) {
        error += dy;
        ax += stepX;
      }
      if (twice <= dx) {
        error += dx;
        ay += stepY;
      }
      travelled += 1;
      if (travelled > 10000) break;
    }
    return plotted;
  }

  thickLine(x0, y0, x1, y1, color, thickness = 2) {
    const t = Math.max(1, Math.trunc(thickness) || 1);
    const half = Math.floor(t / 2);
    for (let oy = -half; oy < t - half; oy += 1) {
      for (let ox = -half; ox < t - half; ox += 1) {
        this.line(x0 + ox, y0 + oy, x1 + ox, y1 + oy, color);
      }
    }
  }

  circle(cx, cy, radius, color) {
    assertColorIndex(color);
    const r = Math.max(0, Math.trunc(radius));
    let x = r;
    let y = 0;
    let error = 1 - r;
    while (x >= y) {
      this.setPixel(cx + x, cy + y, color);
      this.setPixel(cx - x, cy + y, color);
      this.setPixel(cx + x, cy - y, color);
      this.setPixel(cx - x, cy - y, color);
      this.setPixel(cx + y, cy + x, color);
      this.setPixel(cx - y, cy + x, color);
      this.setPixel(cx + y, cy - x, color);
      this.setPixel(cx - y, cy - x, color);
      y += 1;
      if (error < 0) {
        error += 2 * y + 1;
      } else {
        x -= 1;
        error += 2 * (y - x) + 1;
      }
    }
  }

  fillCircle(cx, cy, radius, color) {
    assertColorIndex(color);
    const r = Math.max(0, Math.trunc(radius));
    for (let dy = -r; dy <= r; dy += 1) {
      const span = Math.floor(Math.sqrt(r * r - dy * dy));
      this.hLine(cx - span, cy + dy, span * 2 + 1, color);
    }
  }

  ellipse(cx, cy, radiusX, radiusY, color, filled = false) {
    assertColorIndex(color);
    const rx = Math.max(1, Math.trunc(radiusX));
    const ry = Math.max(1, Math.trunc(radiusY));
    for (let dy = -ry; dy <= ry; dy += 1) {
      const t = 1 - (dy * dy) / (ry * ry);
      const span = Math.floor(rx * Math.sqrt(Math.max(0, t)));
      if (filled) {
        this.hLine(cx - span, cy + dy, span * 2 + 1, color);
      } else {
        this.setPixel(cx - span, cy + dy, color);
        this.setPixel(cx + span, cy + dy, color);
      }
    }
  }

  triangle(x0, y0, x1, y1, x2, y2, color, filled = false) {
    assertColorIndex(color);
    if (!filled) {
      this.line(x0, y0, x1, y1, color);
      this.line(x1, y1, x2, y2, color);
      this.line(x2, y2, x0, y0, color);
      return;
    }
    const points = [[x0, y0], [x1, y1], [x2, y2]]
      .sort((a, b) => a[1] - b[1]);
    const [top, mid, bottom] = points;
    const edgeX = (a, b, y) => {
      if (b[1] === a[1]) return a[0];
      return a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    };
    for (let y = top[1]; y <= bottom[1]; y += 1) {
      const longEdge = edgeX(top, bottom, y);
      const shortEdge = y <= mid[1] ? edgeX(top, mid, y) : edgeX(mid, bottom, y);
      const left = Math.round(Math.min(longEdge, shortEdge));
      const right = Math.round(Math.max(longEdge, shortEdge));
      this.hLine(left, y, right - left + 1, color);
    }
  }

  polygon(points, color, filled = false) {
    assertColorIndex(color);
    if (!Array.isArray(points) || points.length < 2) return;
    if (!filled) {
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        this.line(a.x, a.y, b.x, b.y, color);
      }
      return;
    }
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y += 1) {
      const crossings = [];
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          crossings.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
        }
      }
      crossings.sort((p, q) => p - q);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const left = Math.round(crossings[i]);
        const right = Math.round(crossings[i + 1]);
        this.hLine(left, y, right - left + 1, color);
      }
    }
  }

  // Scanline flood fill with an explicit stack; 640x480 worst case is
  // bounded by the pixel count and cannot overflow the call stack.
  floodFill(startX, startY, color) {
    assertColorIndex(color);
    const sx = Math.trunc(startX);
    const sy = Math.trunc(startY);
    if (!this.inClip(sx, sy)) return 0;
    const target = this.getPixel(sx, sy);
    if (target === color) return 0;
    const clip = this.clip;
    const stack = [[sx, sy]];
    let filled = 0;
    let minX = sx;
    let maxX = sx;
    let minY = sy;
    let maxY = sy;
    while (stack.length > 0) {
      const [x, y] = stack.pop();
      let left = x;
      while (left >= clip.x && this.getPixel(left, y) === target) left -= 1;
      left += 1;
      let right = x;
      while (right < clip.x + clip.width && this.getPixel(right, y) === target) {
        right += 1;
      }
      right -= 1;
      if (right < left) continue;
      const rowStart = y * this.width;
      this.pixels.fill(color, rowStart + left, rowStart + right + 1);
      filled += right - left + 1;
      minX = Math.min(minX, left);
      maxX = Math.max(maxX, right);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      for (const nextY of [y - 1, y + 1]) {
        if (nextY < clip.y || nextY >= clip.y + clip.height) continue;
        let scan = left;
        while (scan <= right) {
          if (this.getPixel(scan, nextY) === target) {
            stack.push([scan, nextY]);
            while (scan <= right && this.getPixel(scan, nextY) === target) {
              scan += 1;
            }
          } else {
            scan += 1;
          }
        }
      }
    }
    this.dirty.add({
      x: minX, y: minY,
      width: maxX - minX + 1, height: maxY - minY + 1,
    });
    return filled;
  }

  ditherRect(x, y, width, height, colorA, colorB, density = 0.5, matrixSize = 4) {
    assertColorIndex(colorA);
    assertColorIndex(colorB);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return;
    const k = clamp(Number(density) || 0, 0, 1);
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      const rowStart = row * this.width;
      for (let col = hit.x; col < hit.x + hit.width; col += 1) {
        const on = bayerThreshold(col, row, matrixSize) < k;
        this.pixels[rowStart + col] = on ? colorB : colorA;
      }
    }
    this.dirty.add(hit);
  }

  gradientRect(x, y, width, height, fromColor, toColor, direction = 'vertical') {
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return;
    const steps = direction === 'horizontal' ? hit.width : hit.height;
    const ramp = colorRamp(fromColor, toColor, Math.min(64, Math.max(2, steps)));
    const pick = (t) => ramp[Math.min(ramp.length - 1, Math.floor(t * ramp.length))];
    if (direction === 'horizontal') {
      for (let col = 0; col < hit.width; col += 1) {
        this.vLine(hit.x + col, hit.y, hit.height, pick(col / Math.max(1, hit.width - 1)));
      }
    } else if (direction === 'diagonal') {
      for (let row = 0; row < hit.height; row += 1) {
        for (let col = 0; col < hit.width; col += 1) {
          const t = (row / hit.height + col / hit.width) / 2;
          this.pixels[(hit.y + row) * this.width + hit.x + col] = pick(t);
        }
      }
      this.dirty.add(hit);
    } else {
      for (let row = 0; row < hit.height; row += 1) {
        this.hLine(hit.x, hit.y + row, hit.width, pick(row / Math.max(1, hit.height - 1)));
      }
    }
  }

  patternRect(x, y, width, height, pattern, colorA, colorB) {
    assertColorIndex(colorA);
    assertColorIndex(colorB);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit || !Array.isArray(pattern) || pattern.length === 0) return;
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      const bits = pattern[row % pattern.length] || 0;
      const rowStart = row * this.width;
      for (let col = hit.x; col < hit.x + hit.width; col += 1) {
        const on = (bits & (0x80 >> (col % 8))) !== 0;
        this.pixels[rowStart + col] = on ? colorB : colorA;
      }
    }
    this.dirty.add(hit);
  }

  checkerRect(x, y, width, height, colorA, colorB, cell = 8) {
    const size = Math.max(1, Math.trunc(cell) || 8);
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return;
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      for (let col = hit.x; col < hit.x + hit.width; col += 1) {
        const parity = (Math.floor(col / size) + Math.floor(row / size)) % 2;
        this.pixels[row * this.width + col] = parity === 0 ? colorA : colorB;
      }
    }
    this.dirty.add(hit);
  }

  // ---- text -------------------------------------------------------

  drawChar(ch, x, y, color, options = {}) {
    assertColorIndex(color);
    const code = typeof ch === 'number' ? ch : String(ch).codePointAt(0);
    const background = options.background ?? TRANSPARENT;
    const scale = Math.max(1, Math.trunc(options.scale) || 1);
    if (background !== TRANSPARENT) {
      this.fillRect(x, y, GLYPH_WIDTH * scale, GLYPH_HEIGHT * scale, background);
    }
    return drawGlyph((px, py) => {
      if (this.inClip(px, py)) {
        this.pixels[py * this.width + px] = color;
      }
    }, code, Math.trunc(x), Math.trunc(y), options);
  }

  drawText(text, x, y, color, options = {}) {
    assertColorIndex(color);
    const scale = Math.max(1, Math.trunc(options.scale) || 1);
    const tracking = Math.trunc(options.tracking) || 0;
    const leading = Math.trunc(options.leading) || 2;
    const str = normalizeForFont(String(text ?? ''));
    let cursorX = Math.trunc(x);
    let cursorY = Math.trunc(y);
    let widest = 0;
    const startX = cursorX;
    for (const ch of str) {
      if (ch === '\n') {
        widest = Math.max(widest, cursorX - startX);
        cursorX = startX;
        cursorY += GLYPH_HEIGHT * scale + leading;
        continue;
      }
      this.drawChar(ch, cursorX, cursorY, color, options);
      cursorX += GLYPH_WIDTH * scale + tracking;
    }
    widest = Math.max(widest, cursorX - startX);
    const height = cursorY - Math.trunc(y) + GLYPH_HEIGHT * scale;
    this.dirty.add({ x: startX, y: Math.trunc(y), width: widest, height });
    return { width: widest, height, endX: cursorX, endY: cursorY };
  }

  drawTextBox(text, rect, color, options = {}) {
    const scale = Math.max(1, Math.trunc(options.scale) || 1);
    const leading = Math.trunc(options.leading) || 2;
    const lineHeight = GLYPH_HEIGHT * scale + leading;
    const lines = wrapText(normalizeForFont(String(text ?? '')), rect.width, options);
    const maxLines = Math.max(0, Math.floor(rect.height / lineHeight));
    const visible = lines.slice(0, maxLines);
    return this.withClip(rect, () => {
      visible.forEach((line, index) => {
        let lineX = rect.x;
        if (options.align === 'center') {
          lineX = rect.x + Math.floor((rect.width - textWidth(line, options)) / 2);
        } else if (options.align === 'right') {
          lineX = rect.x + rect.width - textWidth(line, options);
        }
        this.drawText(line, lineX, rect.y + index * lineHeight, color, options);
      });
      return {
        linesDrawn: visible.length,
        linesTotal: lines.length,
        truncated: lines.length > visible.length,
      };
    });
  }

  drawTextEllipsized(text, x, y, maxWidth, color, options = {}) {
    const fitted = ellipsize(normalizeForFont(String(text ?? '')), maxWidth, options);
    return this.drawText(fitted, x, y, color, options);
  }

  // Text with a one-pixel drop shadow, the way TempleOS window titles
  // and desktop icon labels stay readable over any wallpaper.
  drawTextShadow(text, x, y, color, shadowColor = COLOR.BLACK, options = {}) {
    this.drawText(text, x + 1, y + 1, shadowColor, options);
    return this.drawText(text, x, y, color, options);
  }

  // ---- sprites & blitting ----------------------------------------

  // Sprite format: { width, height, pixels: Uint8Array|number[],
  // transparent: index|-1 }. Pixels equal to `transparent` are skipped
  // unless the caller overrides with options.transparent.
  blitSprite(sprite, destX, destY, options = {}) {
    if (!sprite || !sprite.pixels) throw new TypeError('sprite needs pixels');
    const transparent = options.transparent ?? sprite.transparent ?? TRANSPARENT;
    const scale = Math.max(1, Math.trunc(options.scale) || 1);
    const flipX = options.flipX === true;
    const flipY = options.flipY === true;
    const tint = options.tint;
    let plotted = 0;
    for (let sy = 0; sy < sprite.height; sy += 1) {
      for (let sx = 0; sx < sprite.width; sx += 1) {
        const sourceX = flipX ? sprite.width - 1 - sx : sx;
        const sourceY = flipY ? sprite.height - 1 - sy : sy;
        const value = sprite.pixels[sourceY * sprite.width + sourceX];
        if (value === transparent) continue;
        const color = tint !== undefined && value !== COLOR.BLACK ? tint : value;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const px = Math.trunc(destX) + sx * scale + dx;
            const py = Math.trunc(destY) + sy * scale + dy;
            if (this.inClip(px, py)) {
              this.pixels[py * this.width + px] = color & 15;
              plotted += 1;
            }
          }
        }
      }
    }
    this.dirty.add({
      x: Math.trunc(destX), y: Math.trunc(destY),
      width: sprite.width * scale, height: sprite.height * scale,
    });
    return plotted;
  }

  captureRect(x, y, width, height) {
    const hit = intersectRects(this.bounds, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return { width: 0, height: 0, pixels: new Uint8Array(0), transparent: TRANSPARENT };
    const pixels = new Uint8Array(hit.width * hit.height);
    for (let row = 0; row < hit.height; row += 1) {
      const sourceStart = (hit.y + row) * this.width + hit.x;
      pixels.set(this.pixels.subarray(sourceStart, sourceStart + hit.width), row * hit.width);
    }
    return { width: hit.width, height: hit.height, pixels, transparent: TRANSPARENT, x: hit.x, y: hit.y };
  }

  blitRegion(source, srcRect, destX, destY) {
    const hit = intersectRects(
      { x: 0, y: 0, width: source.width, height: source.height },
      srcRect,
    );
    if (!hit) return 0;
    let copied = 0;
    for (let row = 0; row < hit.height; row += 1) {
      for (let col = 0; col < hit.width; col += 1) {
        const value = source.pixels[(hit.y + row) * source.width + hit.x + col];
        if (this.setPixel(destX + col, destY + row, value)) copied += 1;
      }
    }
    return copied;
  }

  scrollRect(rect, dx, dy, fillColor = COLOR.BLACK) {
    const hit = intersectRects(this.clip, rect);
    if (!hit) return;
    const snapshot = this.captureRect(hit.x, hit.y, hit.width, hit.height);
    this.fillRect(hit.x, hit.y, hit.width, hit.height, fillColor);
    this.withClip(hit, () => {
      this.blitSprite(snapshot, hit.x + dx, hit.y + dy, { transparent: TRANSPARENT });
    });
  }

  invertRect(x, y, width, height) {
    const hit = intersectRects(this.clip, {
      x: Math.trunc(x), y: Math.trunc(y),
      width: Math.trunc(width), height: Math.trunc(height),
    });
    if (!hit) return;
    for (let row = hit.y; row < hit.y + hit.height; row += 1) {
      const rowStart = row * this.width;
      for (let col = hit.x; col < hit.x + hit.width; col += 1) {
        this.pixels[rowStart + col] ^= 15;
      }
    }
    this.dirty.add(hit);
  }

  replaceColor(fromColor, toColor, rect = null) {
    assertColorIndex(fromColor, 'from');
    assertColorIndex(toColor, 'to');
    const area = rect ? intersectRects(this.bounds, rect) : this.bounds;
    if (!area) return 0;
    let changed = 0;
    for (let row = area.y; row < area.y + area.height; row += 1) {
      const rowStart = row * this.width;
      for (let col = area.x; col < area.x + area.width; col += 1) {
        if (this.pixels[rowStart + col] === fromColor) {
          this.pixels[rowStart + col] = toColor;
          changed += 1;
        }
      }
    }
    if (changed > 0) this.dirty.add(area);
    return changed;
  }

  countColor(color, rect = null) {
    assertColorIndex(color);
    const area = rect ? intersectRects(this.bounds, rect) : this.bounds;
    if (!area) return 0;
    let total = 0;
    for (let row = area.y; row < area.y + area.height; row += 1) {
      const rowStart = row * this.width;
      for (let col = area.x; col < area.x + area.width; col += 1) {
        if (this.pixels[rowStart + col] === color) total += 1;
      }
    }
    return total;
  }

  histogram() {
    const counts = new Array(16).fill(0);
    for (let i = 0; i < this.pixels.length; i += 1) {
      counts[this.pixels[i] & 15] += 1;
    }
    return counts;
  }

  checksum() {
    let hash = 0x811c9dc5;
    for (let i = 0; i < this.pixels.length; i += 1) {
      hash ^= this.pixels[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }

  // Run-length encoding of the whole frame: pairs of (run, colour)
  // with run capped at 255. Used for screenshots in the VFS and for
  // diffing frames in tests without storing 307200 raw bytes.
  encodeRle() {
    const out = [];
    let i = 0;
    while (i < this.pixels.length) {
      const value = this.pixels[i];
      let run = 1;
      while (i + run < this.pixels.length
        && this.pixels[i + run] === value && run < 255) {
        run += 1;
      }
      out.push(run, value);
      i += run;
    }
    return Uint8Array.from(out);
  }

  decodeRle(bytes) {
    let offset = 0;
    let written = 0;
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const run = bytes[i];
      const value = bytes[i + 1] & 15;
      for (let n = 0; n < run && offset < this.pixels.length; n += 1) {
        this.pixels[offset] = value;
        offset += 1;
        written += 1;
      }
    }
    this.dirty.markFull();
    return written;
  }

  // Convert a dirty rectangle (or the whole frame) into RGBA bytes
  // suitable for ImageData. `target` may be reused across frames.
  toRgba(rect = null, target = null, lut = null) {
    const area = rect ? intersectRects(this.bounds, rect) : this.bounds;
    if (!area) return { width: 0, height: 0, data: new Uint8ClampedArray(0) };
    const table = lut || buildRgbaLut();
    const needed = area.width * area.height * 4;
    const data = target && target.length >= needed
      ? target.subarray(0, needed)
      : new Uint8ClampedArray(needed);
    let out = 0;
    for (let row = area.y; row < area.y + area.height; row += 1) {
      const rowStart = row * this.width + area.x;
      for (let col = 0; col < area.width; col += 1) {
        const base = (this.pixels[rowStart + col] & 15) * 4;
        data[out] = table[base];
        data[out + 1] = table[base + 1];
        data[out + 2] = table[base + 2];
        data[out + 3] = table[base + 3];
        out += 4;
      }
    }
    return { width: area.width, height: area.height, data, x: area.x, y: area.y };
  }

  takeDirtyRects() {
    return this.dirty.take();
  }

  peekDirtyRects() {
    return this.dirty.peek();
  }

  markAllDirty() {
    this.dirty.markFull();
  }

  clone() {
    const copy = new Framebuffer(this.width, this.height);
    copy.pixels.set(this.pixels);
    copy.frameNumber = this.frameNumber;
    return copy;
  }

  copyFrom(other) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new RangeError('framebuffer size mismatch in copyFrom');
    }
    this.pixels.set(other.pixels);
    this.dirty.markFull();
  }

  diffCount(other) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new RangeError('framebuffer size mismatch in diffCount');
    }
    let different = 0;
    for (let i = 0; i < this.pixels.length; i += 1) {
      if (this.pixels[i] !== other.pixels[i]) different += 1;
    }
    return different;
  }

  // ASCII-art dump for debugging and golden tests: one character per
  // sampled pixel, brightness mapped onto a ramp.
  toAsciiArt(sampleX = 8, sampleY = 16) {
    const ramp = ' .:-=+*#%@';
    const lines = [];
    for (let y = 0; y < this.height; y += sampleY) {
      let line = '';
      for (let x = 0; x < this.width; x += sampleX) {
        const value = this.getPixel(x, y);
        const bright = value >= 8 ? 5 : 0;
        const level = Math.min(ramp.length - 1, bright + (value % 8));
        line += ramp[level];
      }
      lines.push(line);
    }
    return lines.join('\n');
  }
}

// Build a sprite from string rows. Each character maps through
// `legend` (char -> colour index); '.' and ' ' are transparent by
// default. This is how icons and the mouse cursor are authored.
export function spriteFromRows(rows, legend = {}) {
  const height = rows.length;
  const width = Math.max(...rows.map((row) => row.length));
  const pixels = new Uint8Array(width * height);
  const transparent = legend.transparent ?? TRANSPARENT;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ch = rows[y][x] ?? '.';
      if (ch === '.' || ch === ' ') {
        pixels[y * width + x] = transparent === TRANSPARENT ? 0 : transparent;
        if (transparent === TRANSPARENT) {
          pixels[y * width + x] = 16;
        }
      } else if (Object.prototype.hasOwnProperty.call(legend, ch)) {
        pixels[y * width + x] = legend[ch] & 15;
      } else {
        const digit = parseInt(ch, 16);
        pixels[y * width + x] = Number.isNaN(digit) ? 15 : digit;
      }
    }
  }
  return {
    width,
    height,
    pixels,
    transparent: transparent === TRANSPARENT ? 16 : transparent,
  };
}

export function rotateSprite90(sprite) {
  const pixels = new Uint8Array(sprite.width * sprite.height);
  for (let y = 0; y < sprite.height; y += 1) {
    for (let x = 0; x < sprite.width; x += 1) {
      const value = sprite.pixels[y * sprite.width + x];
      const nx = sprite.height - 1 - y;
      const ny = x;
      pixels[ny * sprite.height + nx] = value;
    }
  }
  return {
    width: sprite.height,
    height: sprite.width,
    pixels,
    transparent: sprite.transparent,
  };
}

export function scaleSprite(sprite, factor) {
  const scale = Math.max(1, Math.trunc(factor) || 1);
  const width = sprite.width * scale;
  const height = sprite.height * scale;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = Math.floor(x / scale);
      const sy = Math.floor(y / scale);
      pixels[y * width + x] = sprite.pixels[sy * sprite.width + sx];
    }
  }
  return { width, height, pixels, transparent: sprite.transparent };
}

export function outlineSprite(sprite, color) {
  assertColorIndex(color);
  const width = sprite.width + 2;
  const height = sprite.height + 2;
  const pixels = new Uint8Array(width * height).fill(sprite.transparent);
  const isSolid = (x, y) => x >= 0 && y >= 0
    && x < sprite.width && y < sprite.height
    && sprite.pixels[y * sprite.width + x] !== sprite.transparent;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = x - 1;
      const sy = y - 1;
      if (isSolid(sx, sy)) {
        pixels[y * width + x] = sprite.pixels[sy * sprite.width + sx];
      } else if (isSolid(sx - 1, sy) || isSolid(sx + 1, sy)
        || isSolid(sx, sy - 1) || isSolid(sx, sy + 1)) {
        pixels[y * width + x] = color;
      }
    }
  }
  return { width, height, pixels, transparent: sprite.transparent };
}

