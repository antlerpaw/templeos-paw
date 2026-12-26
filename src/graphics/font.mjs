import { checkColorIndex } from "./framebuffer.mjs";
export const FONT_WIDTH = 8;
export const FONT_HEIGHT = 8;
export const GLYPH_STROKES = Object.freeze({
  A: [[[0, 7], [3, 0], [6, 7]], [[1, 5], [5, 5]]],
  B: [[[0, 0], [0, 7]], [[0, 0], [4, 0], [6, 2], [4, 4], [0, 4]], [[4, 4], [6, 5], [5, 7], [0, 7]]],
  C: [[[6, 1], [4, 0], [1, 1], [0, 3], [0, 5], [1, 7], [4, 7], [6, 6]]],
  D: [[[0, 0], [0, 7]], [[0, 0], [4, 0], [6, 2], [6, 5], [4, 7], [0, 7]]],
  E: [[[6, 0], [0, 0], [0, 7], [6, 7]], [[0, 4], [4, 4]]],
  F: [[[6, 0], [0, 0], [0, 7]], [[0, 4], [4, 4]]],
  G: [[[6, 1], [4, 0], [1, 1], [0, 3], [0, 5], [1, 7], [5, 7], [6, 6], [6, 4], [3, 4]]],
  H: [[[0, 0], [0, 7]], [[6, 0], [6, 7]], [[0, 4], [6, 4]]],
  I: [[[1, 0], [5, 0]], [[3, 0], [3, 7]], [[1, 7], [5, 7]]],
  J: [[[6, 0], [6, 5], [5, 7], [2, 7], [0, 6]]],
  K: [[[0, 0], [0, 7]], [[6, 0], [0, 4], [6, 7]]],
  L: [[[0, 0], [0, 7], [6, 7]]],
  M: [[[0, 7], [0, 0], [3, 4], [6, 0], [6, 7]]],
  N: [[[0, 7], [0, 0], [6, 7], [6, 0]]],
  O: [[[1, 0], [5, 0], [6, 2], [6, 5], [5, 7], [1, 7], [0, 5], [0, 2], [1, 0]]],
  P: [[[0, 7], [0, 0], [5, 0], [6, 2], [5, 4], [0, 4]]],
  Q: [[[1, 0], [5, 0], [6, 2], [6, 5], [5, 7], [1, 7], [0, 5], [0, 2], [1, 0]], [[4, 5], [6, 7]]],
  R: [[[0, 7], [0, 0], [5, 0], [6, 2], [5, 4], [0, 4]], [[3, 4], [6, 7]]],
  S: [[[6, 1], [4, 0], [1, 1], [0, 3], [2, 4], [5, 4], [6, 6], [4, 7], [1, 7], [0, 6]]],
  T: [[[0, 0], [6, 0]], [[3, 0], [3, 7]]],
  U: [[[0, 0], [0, 5], [1, 7], [5, 7], [6, 5], [6, 0]]],
  V: [[[0, 0], [3, 7], [6, 0]]],
  W: [[[0, 0], [1, 7], [3, 3], [5, 7], [6, 0]]],
  X: [[[0, 0], [6, 7]], [[6, 0], [0, 7]]],
  Y: [[[0, 0], [3, 3], [6, 0]], [[3, 3], [3, 7]]],
  Z: [[[0, 0], [6, 0], [0, 7], [6, 7]]],
  0: [[[1, 0], [5, 0], [6, 2], [6, 5], [5, 7], [1, 7], [0, 5], [0, 2], [1, 0]], [[1, 6], [5, 1]]],
  1: [[[2, 1], [4, 0], [4, 7]], [[1, 7], [6, 7]]],
  2: [[[0, 1], [2, 0], [5, 0], [6, 2], [0, 7], [6, 7]]],
  3: [[[0, 1], [3, 0], [6, 1], [4, 4], [1, 4]], [[4, 4], [6, 5], [5, 7], [1, 7], [0, 6]]],
  4: [[[4, 7], [4, 0], [0, 5], [6, 5]]],
  5: [[[6, 0], [0, 0], [0, 3], [4, 3], [6, 5], [5, 7], [1, 7], [0, 6]]],
  6: [[[5, 0], [2, 1], [0, 4], [0, 6], [2, 7], [5, 7], [6, 5], [4, 3], [0, 4]]],
  7: [[[0, 0], [6, 0], [3, 7]]],
  8: [[[1, 0], [5, 0], [6, 2], [3, 4], [0, 2], [1, 0]], [[3, 4], [6, 5], [5, 7], [1, 7], [0, 5], [3, 4]]],
  9: [[[1, 7], [4, 6], [6, 3], [6, 1], [4, 0], [1, 0], [0, 2], [2, 4], [6, 3]]],
  " ": [],
  ".": [[[3, 7], [3, 7]]],
  ",": [[[3, 6], [2, 7]]],
  "!": [[[3, 0], [3, 5]], [[3, 7], [3, 7]]],
  "?": [[[0, 1], [2, 0], [5, 0], [6, 2], [3, 4], [3, 5]], [[3, 7], [3, 7]]],
  ":": [[[3, 2], [3, 2]], [[3, 6], [3, 6]]],
  ";": [[[3, 2], [3, 2]], [[3, 5], [2, 7]]],
  "'": [[[3, 0], [3, 2]]],
  '"': [[[1, 0], [1, 2]], [[5, 0], [5, 2]]],
  "-": [[[1, 4], [5, 4]]],
  _: [[[0, 7], [6, 7]]],
  "+": [[[3, 1], [3, 6]], [[0, 4], [6, 4]]],
  "=": [[[1, 2], [5, 2]], [[1, 5], [5, 5]]],
  "/": [[[0, 7], [6, 0]]],
  "\\": [[[0, 0], [6, 7]]],
  "(": [[[5, 0], [2, 2], [2, 5], [5, 7]]],
  ")": [[[1, 0], [4, 2], [4, 5], [1, 7]]],
  "[": [[[5, 0], [1, 0], [1, 7], [5, 7]]],
  "]": [[[1, 0], [5, 0], [5, 7], [1, 7]]],
  "{": [[[5, 0], [2, 1], [2, 3], [0, 4], [2, 5], [2, 6], [5, 7]]],
  "}": [[[1, 0], [4, 1], [4, 3], [6, 4], [4, 5], [4, 6], [1, 7]]],
  "<": [[[6, 1], [0, 4], [6, 7]]],
  ">": [[[0, 1], [6, 4], [0, 7]]],
  "*": [[[3, 0], [3, 7]], [[0, 2], [6, 6]], [[6, 2], [0, 6]]],
  "#": [[[2, 0], [1, 7]], [[5, 0], [4, 7]], [[0, 2], [6, 2]], [[0, 5], [6, 5]]],
  "%": [[[0, 7], [6, 0]], [[0, 1], [1, 0], [2, 1], [1, 2], [0, 1]], [[4, 6], [5, 5], [6, 6], [5, 7], [4, 6]]],
  "@": [[[6, 6], [4, 7], [1, 6], [0, 3], [2, 0], [5, 0], [6, 2], [6, 5], [4, 5], [3, 3], [5, 2]]],
  "&": [[[6, 7], [1, 2], [2, 0], [4, 1], [0, 5], [1, 7], [4, 6], [6, 4]]],
  $: [[[6, 1], [4, 0], [1, 1], [0, 3], [5, 4], [6, 6], [4, 7], [0, 6]], [[3, 0], [3, 7]]],
  "|": [[[3, 0], [3, 7]]],
  "~": [[[0, 4], [2, 2], [4, 5], [6, 3]]],
  "^": [[[1, 4], [3, 1], [5, 4]]],
  "`": [[[3, 0], [2, 2]]],
});
function plotStroke(bitmap, x0, y0, x1, y1) {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const sx = ax < bx ? 1 : -1;
  const dy = -Math.abs(by - ay);
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if (ax >= 0 && ax < FONT_WIDTH && ay >= 0 && ay < FONT_HEIGHT) {
      bitmap[ay] |= 1 << (7 - ax);
    }
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
}
const glyphCache = new Map();
export function glyphBitmap(char) {
  const key = String(char).slice(0, 1) || " ";
  if (glyphCache.has(key)) return [...glyphCache.get(key)];
  const bitmap = new Array(FONT_HEIGHT).fill(0);
  const isLower = key >= "a" && key <= "z";
  const lookup = isLower ? key.toUpperCase() : key;
  const strokes = GLYPH_STROKES[lookup] || GLYPH_STROKES["?"];
  const source = new Array(FONT_HEIGHT).fill(0);
  for (const polyline of strokes) {
    if (polyline.length === 1) plotStroke(source, polyline[0][0], polyline[0][1], polyline[0][0], polyline[0][1]);
    for (let i = 0; i < polyline.length - 1; i++) {
      plotStroke(source, polyline[i][0], polyline[i][1], polyline[i + 1][0], polyline[i + 1][1]);
    }
  }
  if (isLower) {
    for (let y = 0; y < 6; y++) {
      const sourceY = Math.floor((y / 6) * FONT_HEIGHT);
      bitmap[y + 2] = source[sourceY];
    }
  } else {
    for (let y = 0; y < FONT_HEIGHT; y++) bitmap[y] = source[y];
  }
  glyphCache.set(key, bitmap);
  return [...bitmap];
}
export function glyphPixel(char, x, y) {
  if (x < 0 || x >= FONT_WIDTH || y < 0 || y >= FONT_HEIGHT) return false;
  return (glyphBitmap(char)[y] & (1 << (7 - x))) !== 0;
}
export function supportedCharacters() {
  return Object.keys(GLYPH_STROKES).join("");
}
export class BitmapFont {
  constructor(options = {}) {
    this.charWidth = options.charWidth ?? FONT_WIDTH;
    this.charHeight = options.charHeight ?? FONT_HEIGHT;
    this.spacing = options.spacing ?? 0;
    this.lineSpacing = options.lineSpacing ?? 2;
  }
  measureChar(scale = 1) {
    return (this.charWidth + this.spacing) * scale;
  }
  measureText(text, scale = 1) {
    const lines = String(text).split("\n");
    let width = 0;
    for (const line of lines) {
      const lineWidth = line.length === 0 ? 0 : line.length * this.measureChar(scale) - this.spacing * scale;
      width = Math.max(width, lineWidth);
    }
    const height = lines.length * this.charHeight * scale
      + Math.max(0, lines.length - 1) * this.lineSpacing * scale;
    return { width, height, lines: lines.length };
  }
  wrapText(text, maxWidth, scale = 1) {
    const maxChars = Math.max(1, Math.floor((maxWidth + this.spacing * scale) / this.measureChar(scale)));
    const result = [];
    for (const paragraph of String(text).split("\n")) {
      if (paragraph.length === 0) {
        result.push("");
        continue;
      }
      const words = paragraph.split(/\s+/);
      let line = "";
      for (const word of words) {
        if (word.length > maxChars) {
          if (line) result.push(line);
          for (let i = 0; i < word.length; i += maxChars) result.push(word.slice(i, i + maxChars));
          line = "";
          continue;
        }
        const candidate = line ? `${line} ${word}` : word;
        if (candidate.length > maxChars) {
          result.push(line);
          line = word;
        } else line = candidate;
      }
      if (line || words.length === 0) result.push(line);
    }
    return result;
  }
  drawChar(fb, char, x, y, options = {}) {
    const color = checkColorIndex(options.color ?? 15);
    const scale = Math.max(1, Math.floor(options.scale ?? 1));
    const background = options.background ?? null;
    const bold = options.bold ?? false;
    const italic = options.italic ?? false;
    const bitmap = glyphBitmap(char);
    let drawn = 0;
    if (background !== null) {
      drawn += fb.fillRect(x, y, this.charWidth * scale, this.charHeight * scale, checkColorIndex(background));
    }
    for (let row = 0; row < FONT_HEIGHT; row++) {
      const shear = italic ? Math.round((FONT_HEIGHT - 1 - row) * scale * 0.18) : 0;
      for (let col = 0; col < FONT_WIDTH; col++) {
        if ((bitmap[row] & (1 << (7 - col))) === 0) continue;
        drawn += fb.fillRect(x + col * scale + shear, y + row * scale, scale, scale, color);
        if (bold) drawn += fb.fillRect(x + col * scale + shear + Math.max(1, scale - 1), y + row * scale, scale, scale, color);
      }
    }
    return drawn;
  }
  drawText(fb, text, x, y, options = {}) {
    const scale = Math.max(1, Math.floor(options.scale ?? 1));
    const align = options.align ?? "left";
    const maxWidth = options.maxWidth ?? null;
    const lines = maxWidth ? this.wrapText(text, maxWidth, scale) : String(text).split("\n");
    const lineHeight = (this.charHeight + this.lineSpacing) * scale;
    let drawn = 0;
    lines.forEach((line, lineIndex) => {
      const lineWidth = this.measureText(line, scale).width;
      let startX = x;
      if (align === "center") startX = x - lineWidth / 2;
      else if (align === "right") startX = x - lineWidth;
      const startY = y + lineIndex * lineHeight;
      if (options.shadow !== undefined && options.shadow !== null) {
        const offset = options.shadowOffset ?? scale;
        [...line].forEach((char, i) => {
          drawn += this.drawChar(fb, char, startX + i * this.measureChar(scale) + offset, startY + offset, {
            ...options,
            color: options.shadow,
            background: null,
          });
        });
      }
      if (options.outline !== undefined && options.outline !== null) {
        for (const [ox, oy] of [[-scale, 0], [scale, 0], [0, -scale], [0, scale]]) {
          [...line].forEach((char, i) => {
            drawn += this.drawChar(fb, char, startX + i * this.measureChar(scale) + ox, startY + oy, {
              ...options,
              color: options.outline,
              background: null,
            });
          });
        }
      }
      [...line].forEach((char, i) => {
        drawn += this.drawChar(fb, char, startX + i * this.measureChar(scale), startY, options);
      });
    });
    return drawn;
  }
  drawTextBox(fb, text, x, y, width, height, options = {}) {
    const scale = Math.max(1, Math.floor(options.scale ?? 1));
    const padding = options.padding ?? 4;
    if (options.background !== undefined && options.background !== null) {
      fb.fillRect(x, y, width, height, checkColorIndex(options.background));
    }
    if (options.border !== undefined && options.border !== null) {
      const border = checkColorIndex(options.border);
      fb.hLine(x, y, width, border);
      fb.hLine(x, y + height - 1, width, border);
      fb.vLine(x, y, height, border);
      fb.vLine(x + width - 1, y, height, border);
    }
    const lines = this.wrapText(text, width - padding * 2, scale);
    const lineHeight = (this.charHeight + this.lineSpacing) * scale;
    const maxLines = Math.max(0, Math.floor((height - padding * 2 + this.lineSpacing * scale) / lineHeight));
    const visible = lines.slice(0, maxLines);
    return this.drawText(fb, visible.join("\n"), x + padding, y + padding, { ...options, background: null });
  }
  drawTypewriter(fb, text, x, y, charactersShown, options = {}) {
    const visible = String(text).slice(0, Math.max(0, Math.floor(charactersShown)));
    return this.drawText(fb, visible, x, y, options);
  }
  drawMarquee(fb, text, x, y, width, offset, options = {}) {
    const scale = Math.max(1, Math.floor(options.scale ?? 1));
    const textWidth = this.measureText(text, scale).width;
    const cycle = textWidth + width;
    const shift = cycle === 0 ? 0 : ((offset % cycle) + cycle) % cycle;
    return fb.withClip(x, y, width, this.charHeight * scale, () => {
      return this.drawText(fb, text, x + width - shift, y, options);
    });
  }
  drawCentered(fb, text, centerX, centerY, options = {}) {
    const scale = Math.max(1, Math.floor(options.scale ?? 1));
    const size = this.measureText(text, scale);
    return this.drawText(fb, text, centerX - size.width / 2, centerY - size.height / 2, options);
  }
}
export const defaultFont = new BitmapFont();
export function drawText(fb, text, x, y, options = {}) {
  return defaultFont.drawText(fb, text, x, y, options);
}
export function measureText(text, scale = 1) {
  return defaultFont.measureText(text, scale);
}
