import { PdfDict, name } from './objects.mjs';
// Glyph widths (units per 1000em) for printable ASCII 32..126, from the
// published AFM metrics of the PDF standard 14 fonts (Helvetica/Times).
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333,
  389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
  278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];
const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333,
  389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778,
  722, 278, 556, 722, 611, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556,
  333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];
const TIMES_WIDTHS = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333,
  500, 564, 250, 333, 250, 278, 500, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 278, 278, 564, 564,
  564, 444, 921, 722, 667, 667, 722, 611, 556, 722,
  722, 333, 389, 722, 611, 889, 722, 722, 556, 722,
  667, 556, 611, 722, 722, 944, 722, 722, 611, 333,
  278, 333, 469, 500, 333, 444, 500, 444, 500, 444,
  333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
  500, 500, 333, 389, 278, 500, 500, 722, 500, 500,
  444, 480, 200, 480, 541,
];
const TIMES_BOLD_WIDTHS = [
  250, 333, 555, 500, 500, 1000, 833, 278, 333, 333,
  500, 570, 250, 333, 250, 278, 500, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 333, 333, 570, 570,
  570, 500, 930, 722, 667, 722, 722, 667, 611, 778,
  778, 389, 500, 778, 667, 944, 722, 778, 611, 778,
  722, 556, 667, 722, 722, 1000, 722, 722, 667, 333,
  278, 333, 581, 500, 333, 556, 556, 444, 556, 444,
  333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
  556, 556, 444, 389, 333, 556, 500, 722, 500, 500,
  444, 394, 220, 394, 520,
];
const COURIER_WIDTHS = new Array(95).fill(600);
function widthsTable(base, fallback) {
  return { base, fallback };
}
export const STANDARD_FONTS = Object.freeze({
  Helvetica: {
    baseFont: 'Helvetica', family: 'sans', bold: false, italic: false,
    widths: widthsTable(HELVETICA_WIDTHS, 556), ascender: 718, descender: -207,
    capHeight: 718, xHeight: 523, bbox: [-166, -225, 1000, 931],
  },
  'Helvetica-Bold': {
    baseFont: 'Helvetica-Bold', family: 'sans', bold: true, italic: false,
    widths: widthsTable(HELVETICA_BOLD_WIDTHS, 611), ascender: 718, descender: -207,
    capHeight: 718, xHeight: 532, bbox: [-166, -225, 1000, 962],
  },
  'Helvetica-Oblique': {
    baseFont: 'Helvetica-Oblique', family: 'sans', bold: false, italic: true,
    widths: widthsTable(HELVETICA_WIDTHS, 556), ascender: 718, descender: -207,
    capHeight: 718, xHeight: 523, bbox: [-166, -225, 1000, 931],
  },
  'Helvetica-BoldOblique': {
    baseFont: 'Helvetica-BoldOblique', family: 'sans', bold: true, italic: true,
    widths: widthsTable(HELVETICA_BOLD_WIDTHS, 611), ascender: 718, descender: -207,
    capHeight: 718, xHeight: 532, bbox: [-166, -225, 1000, 962],
  },
  'Times-Roman': {
    baseFont: 'Times-Roman', family: 'serif', bold: false, italic: false,
    widths: widthsTable(TIMES_WIDTHS, 500), ascender: 683, descender: -217,
    capHeight: 662, xHeight: 450, bbox: [-168, -218, 1000, 898],
  },
  'Times-Bold': {
    baseFont: 'Times-Bold', family: 'serif', bold: true, italic: false,
    widths: widthsTable(TIMES_BOLD_WIDTHS, 556), ascender: 676, descender: -205,
    capHeight: 676, xHeight: 461, bbox: [-168, -218, 1000, 935],
  },
  'Times-Italic': {
    baseFont: 'Times-Italic', family: 'serif', bold: false, italic: true,
    widths: widthsTable(TIMES_WIDTHS, 500), ascender: 683, descender: -217,
    capHeight: 662, xHeight: 450, bbox: [-168, -218, 1000, 898],
  },
  'Times-BoldItalic': {
    baseFont: 'Times-BoldItalic', family: 'serif', bold: true, italic: true,
    widths: widthsTable(TIMES_BOLD_WIDTHS, 556), ascender: 676, descender: -205,
    capHeight: 676, xHeight: 461, bbox: [-168, -218, 1000, 935],
  },
  Courier: {
    baseFont: 'Courier', family: 'mono', bold: false, italic: false,
    widths: widthsTable(COURIER_WIDTHS, 600), ascender: 629, descender: -157,
    capHeight: 562, xHeight: 426, bbox: [-23, -250, 715, 805],
  },
  'Courier-Bold': {
    baseFont: 'Courier-Bold', family: 'mono', bold: true, italic: false,
    widths: widthsTable(COURIER_WIDTHS, 600), ascender: 629, descender: -157,
    capHeight: 562, xHeight: 426, bbox: [-23, -250, 715, 805],
  },
  'Courier-Oblique': {
    baseFont: 'Courier-Oblique', family: 'mono', bold: false, italic: true,
    widths: widthsTable(COURIER_WIDTHS, 600), ascender: 629, descender: -157,
    capHeight: 562, xHeight: 426, bbox: [-23, -250, 715, 805],
  },
  'Courier-BoldOblique': {
    baseFont: 'Courier-BoldOblique', family: 'mono', bold: true, italic: true,
    widths: widthsTable(COURIER_WIDTHS, 600), ascender: 629, descender: -157,
    capHeight: 562, xHeight: 426, bbox: [-23, -250, 715, 805],
  },
  Symbol: {
    baseFont: 'Symbol', family: 'symbol', bold: false, italic: false,
    widths: widthsTable(HELVETICA_WIDTHS, 631), ascender: 1010, descender: -293,
    capHeight: 673, xHeight: 431, bbox: [-180, -293, 1090, 1010],
  },
  ZapfDingbats: {
    baseFont: 'ZapfDingbats', family: 'dingbats', bold: false, italic: false,
    widths: widthsTable(HELVETICA_WIDTHS, 820), ascender: 820, descender: -143,
    capHeight: 820, xHeight: 0, bbox: [-1, -143, 981, 820],
  },
});
const ALIASES = {
  helvetica: 'Helvetica', arial: 'Helvetica', sans: 'Helvetica',
  'helvetica-bold': 'Helvetica-Bold', times: 'Times-Roman',
  'times-roman': 'Times-Roman', serif: 'Times-Roman', courier: 'Courier',
  mono: 'Courier', monospace: 'Courier', symbol: 'Symbol',
};
export function resolveFontName(input) {
  if (!input) return 'Helvetica';
  if (STANDARD_FONTS[input]) return input;
  const lower = String(input).toLowerCase().replace(/\s+/g, '-');
  if (ALIASES[lower]) return ALIASES[lower];
  for (const key of Object.keys(STANDARD_FONTS)) {
    if (key.toLowerCase() === lower) return key;
  }
  throw new RangeError(`unknown standard font: ${input}`);
}
export function getFont(input) { return STANDARD_FONTS[resolveFontName(input)]; }
export function isStandardFont(input) {
  try { resolveFontName(input); return true; } catch { return false; }
}
export function glyphWidth(ch, fontName) {
  const font = getFont(fontName);
  const cp = typeof ch === 'number' ? ch : String(ch).codePointAt(0);
  if (cp >= 32 && cp <= 126) return font.widths.base[cp - 32];
  if (cp === 9) return font.widths.base[0] * 4;
  if (cp === 160) return font.widths.base[0];
  if (cp >= 192 && cp <= 255) {
    const approx = 'AAAAAAACEEEEIIIIDNOOOOOxOUUUUYThsaaaaaaaceeeeiiiidnooooo/ouuuuythy';
    const idx = cp - 192;
    if (idx < approx.length) return glyphWidth(approx[idx], fontName);
  }
  return font.widths.fallback;
}
export function measureText(text, fontName = 'Helvetica', size = 12, options = {}) {
  const charSpace = options.charSpace || 0;
  const wordSpace = options.wordSpace || 0;
  const hScale = (options.horizontalScale ?? 100) / 100;
  let units = 0;
  let spaces = 0;
  for (const ch of String(text)) {
    units += glyphWidth(ch, fontName);
    if (ch === ' ') spaces++;
  }
  const glyphs = [...String(text)].length;
  return ((units / 1000) * size + charSpace * glyphs + wordSpace * spaces) * hScale;
}
export function textHeight(fontName, size, leading) {
  if (leading) return leading;
  const f = getFont(fontName);
  return ((f.ascender - f.descender) / 1000) * size;
}
export function ascender(fontName, size) { return (getFont(fontName).ascender / 1000) * size; }
export function descender(fontName, size) { return (getFont(fontName).descender / 1000) * size; }
export function fitFontSize(text, fontName, maxWidth, startSize = 72, minSize = 4) {
  let size = startSize;
  while (size > minSize && measureText(text, fontName, size) > maxWidth) size -= 0.5;
  return size;
}
export function truncateToWidth(text, fontName, size, maxWidth, ellipsis = '...') {
  const s = String(text);
  if (measureText(s, fontName, size) <= maxWidth) return s;
  const ellW = measureText(ellipsis, fontName, size);
  let out = '';
  for (const ch of s) {
    if (measureText(out + ch, fontName, size) + ellW > maxWidth) break;
    out += ch;
  }
  return out.trimEnd() + ellipsis;
}
function splitLongWord(word, fontName, size, maxWidth) {
  const chunks = [];
  let current = '';
  for (const ch of word) {
    if (current && measureText(current + ch, fontName, size) > maxWidth) {
      chunks.push(current);
      current = ch;
    } else current += ch;
  }
  if (current) chunks.push(current);
  return chunks;
}
export function wrapText(text, fontName = 'Helvetica', size = 12, maxWidth = 400, options = {}) {
  const lines = [];
  const paragraphs = String(text).split(/\r?\n/);
  for (const para of paragraphs) {
    if (para.trim() === '') { lines.push(''); continue; }
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (let word of words) {
      if (measureText(word, fontName, size) > maxWidth) {
        if (line) { lines.push(line); line = ''; }
        const chunks = splitLongWord(word, fontName, size, maxWidth);
        for (let i = 0; i < chunks.length - 1; i++) lines.push(chunks[i]);
        word = chunks[chunks.length - 1];
      }
      const candidate = line ? line + ' ' + word : word;
      if (measureText(candidate, fontName, size) <= maxWidth || !line) line = candidate;
      else { lines.push(line); line = word; }
    }
    if (line || options.keepEmpty) lines.push(line);
  }
  return lines;
}
export function wrapTextWithWidths(text, fontName, size, maxWidth) {
  return wrapText(text, fontName, size, maxWidth).map((line) => ({
    text: line,
    width: measureText(line, fontName, size),
  }));
}
export function justifyLine(line, fontName, size, maxWidth) {
  const words = String(line).split(/\s+/).filter(Boolean);
  if (words.length < 2) return { text: line, wordSpace: 0 };
  const natural = measureText(line, fontName, size);
  const extra = maxWidth - natural;
  return { text: line, wordSpace: extra > 0 ? extra / (words.length - 1) : 0 };
}
export function alignOffset(line, fontName, size, maxWidth, align = 'left') {
  const w = measureText(line, fontName, size);
  if (align === 'center') return Math.max(0, (maxWidth - w) / 2);
  if (align === 'right') return Math.max(0, maxWidth - w);
  return 0;
}
export function fontDict(fontName) {
  const resolved = resolveFontName(fontName);
  const symbolic = resolved === 'Symbol' || resolved === 'ZapfDingbats';
  const d = new PdfDict({
    Type: name('Font'),
    Subtype: name('Type1'),
    BaseFont: name(resolved),
  });
  if (!symbolic) d.set('Encoding', name('WinAnsiEncoding'));
  return d;
}
export function fontDescriptorDict(fontName) {
  const f = getFont(fontName);
  let flags = 32;
  if (f.family === 'mono') flags |= 1;
  if (f.family === 'serif') flags |= 2;
  if (f.italic) flags |= 64;
  if (f.family === 'symbol' || f.family === 'dingbats') flags = 4;
  return new PdfDict({
    Type: name('FontDescriptor'),
    FontName: name(f.baseFont),
    Flags: flags,
    FontBBox: [...f.bbox],
    ItalicAngle: f.italic ? -12 : 0,
    Ascent: f.ascender,
    Descent: f.descender,
    CapHeight: f.capHeight,
    StemV: f.bold ? 120 : 80,
  });
}
export class FontRegistry {
  constructor() {
    this.byBase = new Map();
    this.counter = 0;
  }
  register(fontName) {
    const resolved = resolveFontName(fontName);
    if (this.byBase.has(resolved)) return this.byBase.get(resolved);
    this.counter++;
    const resourceName = 'F' + this.counter;
    const entry = { resourceName, baseFont: resolved };
    this.byBase.set(resolved, entry);
    return entry;
  }
  resourceNameFor(fontName) { return this.register(fontName).resourceName; }
  entries() { return [...this.byBase.values()]; }
  get size() { return this.byBase.size; }
}
