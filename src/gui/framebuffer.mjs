import { Rect } from './geometry.mjs';

export const SCREEN_WIDTH = 640;
export const SCREEN_HEIGHT = 480;
export const PALETTE = Object.freeze([
  Object.freeze({ index: 0, name: 'black', rgb: [0, 0, 0] }),
  Object.freeze({ index: 1, name: 'blue', rgb: [0, 0, 170] }),
  Object.freeze({ index: 2, name: 'green', rgb: [0, 170, 0] }),
  Object.freeze({ index: 3, name: 'cyan', rgb: [0, 170, 170] }),
  Object.freeze({ index: 4, name: 'red', rgb: [170, 0, 0] }),
  Object.freeze({ index: 5, name: 'magenta', rgb: [170, 0, 170] }),
  Object.freeze({ index: 6, name: 'brown', rgb: [170, 85, 0] }),
  Object.freeze({ index: 7, name: 'lightGray', rgb: [170, 170, 170] }),
  Object.freeze({ index: 8, name: 'darkGray', rgb: [85, 85, 85] }),
  Object.freeze({ index: 9, name: 'brightBlue', rgb: [85, 85, 255] }),
  Object.freeze({ index: 10, name: 'brightGreen', rgb: [85, 255, 85] }),
  Object.freeze({ index: 11, name: 'brightCyan', rgb: [85, 255, 255] }),
  Object.freeze({ index: 12, name: 'brightRed', rgb: [255, 85, 85] }),
  Object.freeze({ index: 13, name: 'brightMagenta', rgb: [255, 85, 255] }),
  Object.freeze({ index: 14, name: 'yellow', rgb: [255, 255, 85] }),
  Object.freeze({ index: 15, name: 'white', rgb: [255, 255, 255] }),
]);
export const Color = Object.freeze(Object.fromEntries(PALETTE.map((c) => [c.name, c.index])));
export function normalizeColor(color) {
  if (typeof color === 'string') {
    const found = PALETTE.find((entry) => entry.name === color);
    if (found) return found.index;
    const numeric = Number(color);
    if (Number.isFinite(numeric)) return normalizeColor(numeric);
    return Color.black;
  }
  return ((Math.trunc(color) % 16) + 16) % 16;
}
export function paletteRgb(index) {
  return [...PALETTE[normalizeColor(index)].rgb];
}
export function colorLuminance(index) {
  const [r, g, b] = paletteRgb(index).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const la = colorLuminance(a);
  const lb = colorLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
// 5x7 glyphs, one string per row, '#' is a lit pixel. Lowercase maps to uppercase.
const GLYPHS = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '.#.#.', '..#..', '..#..', '..#..', '.#.#.', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#..##', '#.#.#', '##..#', '#...#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '..#..', '..#..', '..#..'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  ',': ['.....', '.....', '.....', '.....', '.##..', '.##..', '.#...'],
  ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  ';': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.#...'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  '\\': ['#....', '#....', '.#...', '..#..', '...#.', '....#', '....#'],
  '(': ['...#.', '..#..', '.#...', '.#...', '.#...', '..#..', '...#.'],
  ')': ['.#...', '..#..', '...#.', '...#.', '...#.', '..#..', '.#...'],
  '[': ['..###', '..#..', '..#..', '..#..', '..#..', '..#..', '..###'],
  ']': ['###..', '..#..', '..#..', '..#..', '..#..', '..#..', '###..'],
  '<': ['...#.', '..#..', '.#...', '#....', '.#...', '..#..', '...#.'],
  '>': ['.#...', '..#..', '...#.', '....#', '...#.', '..#..', '.#...'],
  '=': ['.....', '.....', '#####', '.....', '#####', '.....', '.....'],
  '*': ['.....', '#.#.#', '.###.', '#####', '.###.', '#.#.#', '.....'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
  '"': ['.#.#.', '.#.#.', '.#.#.', '.....', '.....', '.....', '.....'],
  '%': ['##..#', '##.#.', '....#', '...#.', '..#..', '.#...', '#..##'],
  '@': ['.###.', '#...#', '#.###', '#.#.#', '#.###', '#....', '.###.'],
  '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'],
  '&': ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'],
  '|': ['..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  '~': ['.....', '.....', '.##.#', '#..##', '.....', '.....', '.....'],
  '^': ['..#..', '.#.#.', '#...#', '.....', '.....', '.....', '.....'],
  $: ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
};
export const FONT_WIDTH = 5;
export const FONT_HEIGHT = 7;
export const FONT_ADVANCE = 6;
export function glyphFor(char) {
  const key = String(char ?? ' ').toUpperCase();
  return GLYPHS[key] ?? GLYPHS['?'];
}
export function measureText(text, scale = 1) {
  const value = String(text ?? '');
  if (!value.length) return 0;
  return value.length * FONT_ADVANCE * scale - scale;
}
export function wrapText(text, maxChars) {
  const limit = Math.max(1, Math.floor(maxChars));
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = '';
  for (const rawWord of words) {
    let word = rawWord;
    while (word.length > limit) {
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, limit));
      word = word.slice(limit);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= limit) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}
export function truncateText(text, maxChars) {
  const value = String(text ?? '');
  const limit = Math.max(0, Math.floor(maxChars));
  if (value.length <= limit) return value;
  if (limit <= 3) return value.slice(0, limit);
  return `${value.slice(0, limit - 3)}...`;
}
export class Framebuffer {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT, fill = Color.black) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.data = new Uint8Array(this.width * this.height);
    this.clipRect = new Rect(0, 0, this.width, this.height);
    this.clear(fill);
  }
  get size() { return this.data.length; }
  index(x, y) { return y * this.width + x; }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  clear(color = Color.black) {
    this.data.fill(normalizeColor(color));
    return this;
  }
  setClip(rect) {
    if (!rect) {
      this.clipRect = new Rect(0, 0, this.width, this.height);
    } else {
      this.clipRect = Rect.from(rect).intersection(new Rect(0, 0, this.width, this.height));
    }
    return this.clipRect.clone();
  }
  withClip(rect, fn) {
    const previous = this.clipRect.clone();
    const wanted = Rect.from(rect).intersection(previous);
    this.clipRect = wanted;
    try { return fn(this); } finally { this.clipRect = previous; }
  }
  setPixel(x, y, color) {
    x = Math.floor(x); y = Math.floor(y);
    if (!this.inBounds(x, y) || !this.clipRect.contains(x, y)) return false;
    this.data[this.index(x, y)] = normalizeColor(color);
    return true;
  }
  getPixel(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (!this.inBounds(x, y)) return -1;
    return this.data[this.index(x, y)];
  }
  hline(x, y, length, color) {
    const start = Math.floor(x);
    const end = start + Math.floor(length);
    for (let px = Math.min(start, end); px < Math.max(start, end); px++) {
      this.setPixel(px, y, color);
    }
    return this;
  }
  vline(x, y, length, color) {
    const start = Math.floor(y);
    const end = start + Math.floor(length);
    for (let py = Math.min(start, end); py < Math.max(start, end); py++) {
      this.setPixel(x, py, color);
    }
    return this;
  }
  line(x0, y0, x1, y1, color) {
    x0 = Math.floor(x0); y0 = Math.floor(y0);
    x1 = Math.floor(x1); y1 = Math.floor(y1);
    const dx = Math.abs(x1 - x0);
    const sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0);
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.setPixel(x0, y0, color);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return this;
  }
  rect(x, y, width, height, color) {
    if (width <= 0 || height <= 0) return this;
    this.hline(x, y, width, color);
    this.hline(x, y + height - 1, width, color);
    this.vline(x, y, height, color);
    this.vline(x + width - 1, y, height, color);
    return this;
  }
  fillRect(x, y, width, height, color) {
    const rect = new Rect(Math.floor(x), Math.floor(y), Math.floor(width), Math.floor(height))
      .intersection(this.clipRect)
      .intersection(new Rect(0, 0, this.width, this.height));
    const value = normalizeColor(color);
    for (let py = rect.y; py < rect.bottom; py++) {
      const start = this.index(rect.x, py);
      this.data.fill(value, start, start + rect.width);
    }
    return this;
  }
  bevel(x, y, width, height, light, dark, raised = true) {
    const topLeft = raised ? light : dark;
    const bottomRight = raised ? dark : light;
    this.hline(x, y, width, topLeft);
    this.vline(x, y, height, topLeft);
    this.hline(x, y + height - 1, width, bottomRight);
    this.vline(x + width - 1, y, height, bottomRight);
    return this;
  }
  checker(x, y, width, height, a, b, cell = 8) {
    for (let py = y; py < y + height; py++) {
      for (let px = x; px < x + width; px++) {
        const odd = (Math.floor((px - x) / cell) + Math.floor((py - y) / cell)) % 2;
        this.setPixel(px, py, odd ? b : a);
      }
    }
    return this;
  }
  ditherRect(x, y, width, height, a, b) {
    for (let py = y; py < y + height; py++) {
      for (let px = x; px < x + width; px++) {
        this.setPixel(px, py, (px + py) % 2 ? b : a);
      }
    }
    return this;
  }
  circle(cx, cy, radius, color) {
    let x = Math.floor(radius);
    let y = 0;
    let err = 1 - x;
    while (x >= y) {
      const points = [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]];
      for (const [dx, dy] of points) this.setPixel(cx + dx, cy + dy, color);
      y++;
      if (err < 0) err += 2 * y + 1;
      else { x--; err += 2 * (y - x) + 1; }
    }
    return this;
  }
  fillCircle(cx, cy, radius, color) {
    const r = Math.floor(radius);
    for (let y = -r; y <= r; y++) {
      const span = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)));
      this.hline(cx - span, cy + y, span * 2 + 1, color);
    }
    return this;
  }
  triangle(x0, y0, x1, y1, x2, y2, color) {
    this.line(x0, y0, x1, y1, color);
    this.line(x1, y1, x2, y2, color);
    this.line(x2, y2, x0, y0, color);
    return this;
  }
  blit(source, dx = 0, dy = 0, sourceRect = null) {
    const rect = sourceRect
      ? Rect.from(sourceRect).intersection(new Rect(0, 0, source.width, source.height))
      : new Rect(0, 0, source.width, source.height);
    for (let y = 0; y < rect.height; y++) {
      for (let x = 0; x < rect.width; x++) {
        this.setPixel(dx + x, dy + y, source.getPixel(rect.x + x, rect.y + y));
      }
    }
    return this;
  }
  extract(rect) {
    const r = Rect.from(rect).intersection(new Rect(0, 0, this.width, this.height));
    const out = new Framebuffer(Math.max(1, r.width), Math.max(1, r.height));
    out.blit(this, 0, 0, r);
    return out;
  }
  drawChar(x, y, char, color, scale = 1, background = null) {
    const glyph = glyphFor(char);
    const step = Math.max(1, Math.floor(scale));
    for (let row = 0; row < FONT_HEIGHT; row++) {
      for (let col = 0; col < FONT_WIDTH; col++) {
        const lit = glyph[row][col] === '#';
        if (!lit && background == null) continue;
        this.fillRect(x + col * step, y + row * step, step, step, lit ? color : background);
      }
    }
    return FONT_ADVANCE * step;
  }
  drawText(x, y, text, color = Color.white, options = {}) {
    const scale = options.scale ?? 1;
    const maxWidth = options.maxWidth ?? Infinity;
    let value = String(text ?? '');
    if (Number.isFinite(maxWidth)) {
      const maxChars = Math.floor((maxWidth + scale) / (FONT_ADVANCE * scale));
      value = truncateText(value, Math.max(0, maxChars));
    }
    let cursor = x;
    for (const char of value) {
      if (char === '\n') break;
      cursor += this.drawChar(cursor, y, char, color, scale, options.background ?? null);
    }
    return cursor - x;
  }
  drawTextWrapped(x, y, text, color, maxWidth, options = {}) {
    const scale = options.scale ?? 1;
    const maxChars = Math.max(1, Math.floor(maxWidth / (FONT_ADVANCE * scale)));
    const lines = wrapText(text, maxChars);
    const lineHeight = (FONT_HEIGHT + 2) * scale;
    lines.forEach((line, index) => {
      this.drawText(x, y + index * lineHeight, line, color, { scale });
    });
    return lines.length * lineHeight;
  }
  countColor(color) {
    const wanted = normalizeColor(color);
    let count = 0;
    for (const value of this.data) if (value === wanted) count++;
    return count;
  }
  histogram() {
    const counts = new Array(16).fill(0);
    for (const value of this.data) counts[value & 15]++;
    return counts;
  }
  checksum() {
    let hash = 2166136261 >>> 0;
    for (const value of this.data) {
      hash ^= value;
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash >>> 0;
  }
  equals(other) {
    if (!other || other.width !== this.width || other.height !== this.height) return false;
    for (let i = 0; i < this.data.length; i++) {
      if (this.data[i] !== other.data[i]) return false;
    }
    return true;
  }
  clone() {
    const copy = new Framebuffer(this.width, this.height);
    copy.data.set(this.data);
    return copy;
  }
  toPPM() {
    const header = new TextEncoder().encode(`P6\n${this.width} ${this.height}\n255\n`);
    const body = new Uint8Array(this.width * this.height * 3);
    for (let i = 0; i < this.data.length; i++) {
      const [r, g, b] = PALETTE[this.data[i] & 15].rgb;
      body[i * 3] = r; body[i * 3 + 1] = g; body[i * 3 + 2] = b;
    }
    const out = new Uint8Array(header.length + body.length);
    out.set(header, 0);
    out.set(body, header.length);
    return out;
  }
  scroll(dx, dy, fill = Color.black) {
    const source = this.clone();
    this.clear(fill);
    this.blit(source, dx, dy);
    return this;
  }
  invertRect(x, y, width, height) {
    const rect = new Rect(x, y, width, height)
      .intersection(new Rect(0, 0, this.width, this.height));
    for (let py = rect.y; py < rect.bottom; py++) {
      for (let px = rect.x; px < rect.right; px++) {
        const i = this.index(px, py);
        this.data[i] = 15 - (this.data[i] & 15);
      }
    }
    return this;
  }
}
export function createFramebuffer(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
  return new Framebuffer(width, height);
}
