export function kerningKey(leftGlyph, rightGlyph) {
  return `${leftGlyph},${rightGlyph}`;
}
export class Kerning {
  constructor(kernPairs = new Map(), gposPairs = new Map()) {
    this.kernPairs = kernPairs instanceof Map ? kernPairs : new Map(kernPairs);
    this.gposPairs = gposPairs instanceof Map ? gposPairs : new Map(gposPairs);
    this.classPairs = new Map();
    this.leftClasses = new Map();
    this.rightClasses = new Map();
  }
  get(leftGlyph, rightGlyph) {
    const key = kerningKey(leftGlyph, rightGlyph);
    if (this.gposPairs.has(key)) {
      return this.gposPairs.get(key);
    }
    if (this.kernPairs.has(key)) {
      return this.kernPairs.get(key);
    }
    const leftClass = this.leftClasses.get(leftGlyph);
    const rightClass = this.rightClasses.get(rightGlyph);
    if (leftClass !== undefined && rightClass !== undefined) {
      const classKey = kerningKey(leftClass, rightClass);
      if (this.classPairs.has(classKey)) {
        return this.classPairs.get(classKey);
      }
    }
    return 0;
  }
  has(leftGlyph, rightGlyph) {
    return this.get(leftGlyph, rightGlyph) !== 0;
  }
  set(leftGlyph, rightGlyph, value, source = "manual") {
    const key = kerningKey(leftGlyph, rightGlyph);
    if (source === "gpos") {
      this.gposPairs.set(key, value);
    } else {
      this.kernPairs.set(key, value);
    }
    return this;
  }
  delete(leftGlyph, rightGlyph) {
    const key = kerningKey(leftGlyph, rightGlyph);
    const removedKern = this.kernPairs.delete(key);
    const removedGpos = this.gposPairs.delete(key);
    return removedKern || removedGpos;
  }
  setClass(leftClass, rightClass, value) {
    this.classPairs.set(kerningKey(leftClass, rightClass), value);
    return this;
  }
  assignLeftClass(glyph, className) {
    this.leftClasses.set(glyph, className);
    return this;
  }
  assignRightClass(glyph, className) {
    this.rightClasses.set(glyph, className);
    return this;
  }
  get size() {
    const keys = new Set([...this.kernPairs.keys(), ...this.gposPairs.keys()]);
    return keys.size;
  }
  entries() {
    const merged = new Map(this.kernPairs);
    for (const entry of this.gposPairs.entries()) {
      merged.set(entry[0], entry[1]);
    }
    const result = [];
    for (const entry of merged.entries()) {
      const parts = entry[0].split(",");
      result.push({
        left: Number(parts[0]),
        right: Number(parts[1]),
        value: entry[1],
      });
    }
    result.sort((a, b) => a.left - b.left || a.right - b.right);
    return result;
  }
  pairsForLeft(leftGlyph) {
    return this.entries().filter((entry) => entry.left === leftGlyph);
  }
  pairsForRight(rightGlyph) {
    return this.entries().filter((entry) => entry.right === rightGlyph);
  }
  maxMagnitude() {
    let maximum = 0;
    for (const entry of this.entries()) {
      maximum = Math.max(maximum, Math.abs(entry.value));
    }
    return maximum;
  }
  scaled(scale) {
    const result = new Kerning();
    for (const entry of this.kernPairs.entries()) {
      result.kernPairs.set(entry[0], entry[1] * scale);
    }
    for (const entry of this.gposPairs.entries()) {
      result.gposPairs.set(entry[0], entry[1] * scale);
    }
    return result;
  }
  merge(other, overwrite = true) {
    for (const entry of other.entries()) {
      const key = kerningKey(entry.left, entry.right);
      if (overwrite || !this.kernPairs.has(key)) {
        this.kernPairs.set(key, entry.value);
      }
    }
    return this;
  }
  toJSON() {
    return {
      kern: [...this.kernPairs.entries()],
      gpos: [...this.gposPairs.entries()],
    };
  }
  static fromJSON(data) {
    return new Kerning(new Map(data.kern || []), new Map(data.gpos || []));
  }
}
const OPTICAL_LEFT = new Set([..."AVWYTFLP".split("")].map((char) => char.codePointAt(0)));
const OPTICAL_RIGHT = new Set([..."AVWYToae".split("")].map((char) => char.codePointAt(0)));
export function opticalKerningFallback(leftCodePoint, rightCodePoint, unitsPerEm = 1000) {
  const left = String.fromCodePoint(leftCodePoint);
  const right = String.fromCodePoint(rightCodePoint);
  const pair = left + right;
  const table = {
    AV: -0.08,
    VA: -0.08,
    AW: -0.06,
    WA: -0.06,
    AY: -0.07,
    YA: -0.07,
    Ta: -0.06,
    Te: -0.05,
    To: -0.06,
    LY: -0.06,
    Ly: -0.05,
    PA: -0.05,
    Fa: -0.04,
    Fe: -0.04,
    Fo: -0.04,
    r: 0,
    "r.": -0.05,
    "r,": -0.05,
    "F.": -0.06,
    "P.": -0.06,
    "T.": -0.06,
    "Y.": -0.07,
    "V.": -0.06,
    "W.": -0.05,
    "A.": -0.04,
  };
  if (Object.prototype.hasOwnProperty.call(table, pair)) {
    return Math.round(table[pair] * unitsPerEm);
  }
  if (OPTICAL_LEFT.has(leftCodePoint) && OPTICAL_RIGHT.has(rightCodePoint)) {
    return Math.round(-0.025 * unitsPerEm);
  }
  if (left === " " || right === " ") {
    return 0;
  }
  return 0;
}
export function applyKerningToAdvances(glyphs, kerning, scale = 1) {
  const result = glyphs.map((glyph) => ({ ...glyph }));
  for (let index = 0; index + 1 < result.length; index += 1) {
    const value = kerning.get(result[index].glyphId, result[index + 1].glyphId);
    result[index].kernAfter = value * scale;
    result[index].advance += value * scale;
  }
  if (result.length > 0) {
    result[result.length - 1].kernAfter = 0;
  }
  return result;
}
export function kerningBetweenText(font, leftChar, rightChar) {
  const leftGlyph = font.glyphIdForCodePoint(leftChar.codePointAt(0));
  const rightGlyph = font.glyphIdForCodePoint(rightChar.codePointAt(0));
  return font.kerning(leftGlyph, rightGlyph);
}
export function trackingAdvance(advance, tracking, fontSize) {
  return advance + tracking * fontSize;
}
export function distributeTracking(glyphs, trackingPixels) {
  return glyphs.map((glyph, index) => ({
    ...glyph,
    advance: glyph.advance + (index + 1 < glyphs.length ? trackingPixels : 0),
    trackingAfter: index + 1 < glyphs.length ? trackingPixels : 0,
  }));
}
