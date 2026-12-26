export const BITMAP_WIDTH = 5;
export const BITMAP_HEIGHT = 7;
export const BITMAP_ADVANCE = 6;
export const BITMAP_GLYPHS = {
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "\"": ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
  "+": ["00000", "00100", "00100", "01110", "00100", "00100", "00000"],
  ",": ["00000", "00000", "00000", "00000", "00100", "00100", "01000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "00000", "00100"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["01110", "10001", "00001", "00110", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ":": ["00000", "00100", "00100", "00000", "00100", "00100", "00000"],
  ";": ["00000", "00100", "00100", "00000", "00100", "00100", "01000"],
  "<": ["00010", "00100", "01000", "10000", "01000", "00100", "00010"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  ">": ["01000", "00100", "00010", "00001", "00010", "00100", "01000"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "@": ["01110", "10001", "10111", "10101", "10110", "10000", "01110"],
  "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  "D": ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
  "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  "J": ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  "W": ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  "X": ["10001", "01010", "00100", "00100", "00100", "01010", "10001"],
  "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "[": ["01110", "01000", "01000", "01000", "01000", "01000", "01110"],
  "\\": ["10000", "01000", "01000", "00100", "00010", "00010", "00001"],
  "]": ["01110", "00010", "00010", "00010", "00010", "00010", "01110"],
  "^": ["00100", "01010", "10001", "00000", "00000", "00000", "00000"],
  "_": ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "`": ["00100", "00100", "00010", "00000", "00000", "00000", "00000"],
  "a": ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
  "b": ["10000", "10000", "11110", "10001", "10001", "10001", "11110"],
  "c": ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
  "d": ["00001", "00001", "01111", "10001", "10001", "10001", "01111"],
  "e": ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  "f": ["00110", "01001", "01000", "11110", "01000", "01000", "01000"],
  "g": ["00000", "01111", "10001", "10001", "01111", "00001", "01110"],
  "h": ["10000", "10000", "11110", "10001", "10001", "10001", "10001"],
  "i": ["00100", "00000", "01100", "00100", "00100", "00100", "01110"],
  "j": ["00010", "00000", "00110", "00010", "00010", "10010", "01100"],
  "k": ["10000", "10000", "10010", "10100", "11000", "10100", "10010"],
  "l": ["01100", "00100", "00100", "00100", "00100", "00100", "01110"],
  "m": ["00000", "00000", "11010", "10101", "10101", "10101", "10101"],
  "n": ["00000", "00000", "11110", "10001", "10001", "10001", "10001"],
  "o": ["00000", "00000", "01110", "10001", "10001", "10001", "01110"],
  "p": ["00000", "00000", "11110", "10001", "11110", "10000", "10000"],
  "q": ["00000", "00000", "01111", "10001", "01111", "00001", "00001"],
  "r": ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
  "s": ["00000", "00000", "01111", "10000", "01110", "00001", "11110"],
  "t": ["01000", "01000", "11100", "01000", "01000", "01001", "00110"],
  "u": ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  "v": ["00000", "00000", "10001", "10001", "10001", "01010", "00100"],
  "w": ["00000", "00000", "10001", "10101", "10101", "10101", "01010"],
  "x": ["00000", "00000", "10001", "01010", "00100", "01010", "10001"],
  "y": ["00000", "00000", "10001", "10001", "01111", "00001", "01110"],
  "z": ["00000", "00000", "11111", "00010", "00100", "01000", "11111"],
  "{": ["00010", "00100", "00100", "01100", "00100", "00100", "00010"],
  "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
  "}": ["01000", "00100", "00100", "00110", "00100", "00100", "01000"],
  "~": ["00000", "00000", "01001", "10110", "00000", "00000", "00000"],
  "�": ["11111", "10001", "00010", "00100", "00100", "00000", "00100"],
  "é": ["00100", "01000", "01110", "10001", "11111", "10000", "01110"],
  "ñ": ["01010", "00000", "11110", "10001", "10001", "10001", "10001"],
  "ü": ["01010", "00000", "10001", "10001", "10001", "10011", "01101"],
  "→": ["00000", "00100", "00010", "11111", "00010", "00100", "00000"],
  "★": ["00100", "00100", "11111", "01110", "10101", "10001", "00000"],
  "●": ["00000", "01110", "11111", "11111", "11111", "01110", "00000"],
};
export function bitmapGlyphRows(character) {
  if (Object.prototype.hasOwnProperty.call(BITMAP_GLYPHS, character)) {
    return BITMAP_GLYPHS[character];
  }
  const codePoint = character.codePointAt(0);
  if (codePoint >= 0x41 && codePoint <= 0x5a) {
    return BITMAP_GLYPHS[character];
  }
  if (codePoint >= 0xc0 && codePoint <= 0xff) {
    const base = character.normalize("NFD").charAt(0);
    if (BITMAP_GLYPHS[base]) {
      return BITMAP_GLYPHS[base];
    }
  }
  if (codePoint >= 0x391 && codePoint <= 0x3c9) {
    return BITMAP_GLYPHS["?"];
  }
  return BITMAP_GLYPHS["\ufffd"];
}
export function hasBitmapGlyph(character) {
  return Object.prototype.hasOwnProperty.call(BITMAP_GLYPHS, character);
}
export function bitmapCodePoints() {
  return Object.keys(BITMAP_GLYPHS).map((character) => character.codePointAt(0));
}
export class BitmapFont {
  constructor(options = {}) {
    this.width = BITMAP_WIDTH;
    this.height = BITMAP_HEIGHT;
    this.advanceUnits = BITMAP_ADVANCE;
    this.unitsPerEm = options.unitsPerEm ?? 8;
    this.name = options.name || "TempleBitmap5x7";
    this.ascender = 7;
    this.descender = 0;
    this.lineHeightUnits = 9;
  }
  has(character) {
    return hasBitmapGlyph(character);
  }
  rows(character) {
    return bitmapGlyphRows(character);
  }
  scaleForSize(size) {
    return Math.max(1, Math.round(size / this.unitsPerEm));
  }
  advanceForSize(size) {
    return this.advanceUnits * this.scaleForSize(size);
  }
  measure(text, size = 8) {
    const scale = this.scaleForSize(size);
    let width = 0;
    let lineWidth = 0;
    let lines = 1;
    for (const character of text) {
      if (character === "\n") {
        width = Math.max(width, lineWidth);
        lineWidth = 0;
        lines += 1;
        continue;
      }
      if (character === "\t") {
        lineWidth += this.advanceUnits * scale * 4;
        continue;
      }
      lineWidth += this.advanceUnits * scale;
    }
    width = Math.max(width, lineWidth);
    if (width > 0) {
      width -= scale;
    }
    return {
      width,
      height: lines * this.lineHeightUnits * scale,
      lines,
      scale,
      lineHeight: this.lineHeightUnits * scale,
    };
  }
  glyphAlpha(character, size = 8) {
    const scale = this.scaleForSize(size);
    const rows = this.rows(character);
    const width = this.width * scale;
    const height = this.height * scale;
    const alpha = new Uint8Array(width * height);
    for (let row = 0; row < this.height; row += 1) {
      for (let column = 0; column < this.width; column += 1) {
        if (rows[row][column] !== "1") {
          continue;
        }
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            alpha[(row * scale + dy) * width + column * scale + dx] = 255;
          }
        }
      }
    }
    return {
      alpha,
      width,
      height,
      left: 0,
      top: -height,
      advance: this.advanceUnits * scale,
      scale,
      character,
      glyphId: character.codePointAt(0),
    };
  }
  glyphAlphaSmooth(character, size = 16) {
    const exactScale = size / this.unitsPerEm;
    const width = Math.max(1, Math.round(this.width * exactScale));
    const height = Math.max(1, Math.round(this.height * exactScale));
    const rows = this.rows(character);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let coverage = 0;
        const samples = 4;
        for (let sampleY = 0; sampleY < samples; sampleY += 1) {
          for (let sampleX = 0; sampleX < samples; sampleX += 1) {
            const sourceX = Math.floor(
              (((x + (sampleX + 0.5) / samples) / width) * this.width),
            );
            const sourceY = Math.floor(
              (((y + (sampleY + 0.5) / samples) / height) * this.height),
            );
            const clampedX = Math.max(0, Math.min(this.width - 1, sourceX));
            const clampedY = Math.max(0, Math.min(this.height - 1, sourceY));
            if (rows[clampedY][clampedX] === "1") {
              coverage += 1 / (samples * samples);
            }
          }
        }
        alpha[y * width + x] = Math.round(coverage * 255);
      }
    }
    return {
      alpha,
      width,
      height,
      left: 0,
      top: -height,
      advance: this.advanceUnits * exactScale,
      scale: exactScale,
      character,
      glyphId: character.codePointAt(0),
    };
  }
  outline(character) {
    const rows = this.rows(character);
    const contours = [];
    for (let row = 0; row < this.height; row += 1) {
      let column = 0;
      while (column < this.width) {
        if (rows[row][column] !== "1") {
          column += 1;
          continue;
        }
        const start = column;
        while (column < this.width && rows[row][column] === "1") {
          column += 1;
        }
        const top = this.height - row;
        const bottom = top - 1;
        contours.push([
          { x: start, y: bottom, onCurve: true },
          { x: column, y: bottom, onCurve: true },
          { x: column, y: top, onCurve: true },
          { x: start, y: top, onCurve: true },
        ]);
      }
    }
    return {
      contours,
      bbox: { minX: 0, minY: 0, maxX: this.width, maxY: this.height },
      glyphId: character.codePointAt(0),
      composite: false,
    };
  }
  drawInto(buffer, text, x, y, options = {}) {
    const size = options.size ?? 8;
    const color = options.color || [255, 255, 255, 255];
    const scale = this.scaleForSize(size);
    let cursorX = x;
    let cursorY = y;
    const startX = x;
    for (const character of text) {
      if (character === "\n") {
        cursorX = startX;
        cursorY += this.lineHeightUnits * scale;
        continue;
      }
      if (character === "\t") {
        cursorX += this.advanceUnits * scale * 4;
        continue;
      }
      const glyph = options.smooth
        ? this.glyphAlphaSmooth(character, size)
        : this.glyphAlpha(character, size);
      if (typeof buffer.drawAlpha === "function") {
        buffer.drawAlpha(
          glyph.alpha,
          glyph.width,
          glyph.height,
          Math.round(cursorX),
          Math.round(cursorY),
          color,
          options.blend,
        );
      }
      cursorX += glyph.advance;
    }
    return { x: cursorX, y: cursorY, width: cursorX - startX };
  }
}
export const embeddedBitmapFont = new BitmapFont();
export function createBitmapFallback(options = {}) {
  return new BitmapFont(options);
}
