import { PdfName, PdfString, PdfHexString, decodeWinAnsi } from './objects.mjs';
import { Lexer, parseValue } from './parser.mjs';
import { measureText } from './fonts.mjs';
export function tokenizeContent(content) {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'latin1');
  const lexer = new Lexer(buffer);
  const tokens = [];
  for (;;) {
    lexer.skipWsAndComments();
    if (lexer.eof()) break;
    const b = lexer.peekByte();
    if (b === 0x2f || b === 0x28 || b === 0x3c || b === 0x5b) {
      tokens.push({ kind: 'value', value: parseValue(lexer) });
      continue;
    }
    const token = lexer.readToken();
    if (token === null) break;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token)) {
      tokens.push({ kind: 'value', value: parseFloat(token) });
    } else if (token === 'true' || token === 'false') {
      tokens.push({ kind: 'value', value: token === 'true' });
    } else {
      tokens.push({ kind: 'operator', value: token });
    }
  }
  return tokens;
}
function stringText(value) {
  if (value instanceof PdfString || value instanceof PdfHexString) return value.value;
  if (typeof value === 'string') return value;
  return '';
}
export class TextExtractor {
  constructor(options = {}) {
    this.options = options;
    this.runs = [];
    this.resetState();
  }
  resetState() {
    this.inText = false;
    this.fontResource = null;
    this.fontSize = 12;
    this.fontBase = optionsFont(this.options);
    this.x = 0;
    this.y = 0;
    this.lineX = 0;
    this.lineY = 0;
    this.leading = 0;
    this.charSpace = 0;
    this.wordSpace = 0;
    this.hScale = 100;
    this.rise = 0;
    this.ctm = [1, 0, 0, 1, 0, 0];
    this.ctmStack = [];
  }
  process(content) {
    const tokens = tokenizeContent(content);
    const stack = [];
    for (const token of tokens) {
      if (token.kind === 'value') { stack.push(token.value); continue; }
      const op = token.value;
      this.handleOperator(op, stack);
      stack.length = 0;
    }
    return this.runs;
  }
  handleOperator(op, args) {
    switch (op) {
      case 'BT':
        this.inText = true;
        this.x = 0; this.y = 0; this.lineX = 0; this.lineY = 0;
        break;
      case 'ET': this.inText = false; break;
      case 'Tf':
        this.fontResource = args[0] instanceof PdfName ? args[0].value : String(args[0]);
        this.fontSize = args[1] || 12;
        if (this.options.fontMap && this.options.fontMap[this.fontResource]) {
          this.fontBase = this.options.fontMap[this.fontResource];
        }
        break;
      case 'Td':
        this.lineX += args[0] || 0;
        this.lineY += args[1] || 0;
        this.x = this.lineX; this.y = this.lineY;
        break;
      case 'TD':
        this.leading = -(args[1] || 0);
        this.lineX += args[0] || 0;
        this.lineY += args[1] || 0;
        this.x = this.lineX; this.y = this.lineY;
        break;
      case 'Tm':
        this.x = args[4] || 0; this.y = args[5] || 0;
        this.lineX = this.x; this.lineY = this.y;
        this.textMatrix = [...args];
        break;
      case 'T*':
        this.lineY -= this.leading || this.fontSize * 1.2;
        this.x = this.lineX; this.y = this.lineY;
        break;
      case 'TL': this.leading = args[0] || 0; break;
      case 'Tc': this.charSpace = args[0] || 0; break;
      case 'Tw': this.wordSpace = args[0] || 0; break;
      case 'Tz': this.hScale = args[0] || 100; break;
      case 'Ts': this.rise = args[0] || 0; break;
      case 'Tj': this.emit(stringText(args[0])); break;
      case "'":
        this.lineY -= this.leading || this.fontSize * 1.2;
        this.x = this.lineX; this.y = this.lineY;
        this.emit(stringText(args[0]));
        break;
      case '"':
        this.wordSpace = args[0] || 0;
        this.charSpace = args[1] || 0;
        this.lineY -= this.leading || this.fontSize * 1.2;
        this.x = this.lineX; this.y = this.lineY;
        this.emit(stringText(args[2]));
        break;
      case 'TJ': this.emitAdjusted(args[0]); break;
      case 'q': this.ctmStack.push([...this.ctm]); break;
      case 'Q': this.ctm = this.ctmStack.pop() || [1, 0, 0, 1, 0, 0]; break;
      case 'cm': this.ctm = multiplyMatrix(args, this.ctm); break;
      default: break;
    }
  }
  emit(text) {
    if (!text) return;
    const width = measureText(text, safeFont(this.fontBase), this.fontSize, {
      charSpace: this.charSpace, wordSpace: this.wordSpace,
      horizontalScale: this.hScale,
    });
    this.runs.push({
      text, x: this.x, y: this.y + this.rise,
      fontSize: this.fontSize, font: this.fontBase,
      fontResource: this.fontResource, width,
    });
    this.x += width;
  }
  emitAdjusted(parts) {
    if (!Array.isArray(parts)) return;
    let text = '';
    let adjustment = 0;
    for (const part of parts) {
      if (typeof part === 'number') {
        adjustment += (-part / 1000) * this.fontSize;
        if (part < -250 && text && !text.endsWith(' ')) text += ' ';
      } else {
        text += stringText(part);
      }
    }
    const startX = this.x;
    this.emit(text);
    this.x += adjustment;
    const run = this.runs[this.runs.length - 1];
    if (run) run.x = startX;
  }
  lines() { return groupRunsIntoLines(this.runs, this.options); }
  text() {
    return this.lines().map((line) => line.text).join('\n');
  }
}
function optionsFont(options) { return options.font || 'Helvetica'; }
function safeFont(font) {
  const known = ['Helvetica', 'Times-Roman', 'Courier', 'Symbol'];
  return known.some((k) => String(font).startsWith(k.split('-')[0])) ? font : 'Helvetica';
}
function multiplyMatrix(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}
export function groupRunsIntoLines(runs, options = {}) {
  const tolerance = options.lineTolerance ?? 2;
  const sorted = [...runs].sort((a, b) => {
    if (Math.abs(b.y - a.y) > tolerance) return b.y - a.y;
    return a.x - b.x;
  });
  const lines = [];
  for (const run of sorted) {
    let line = lines.find((l) => Math.abs(l.y - run.y) <= tolerance);
    if (!line) {
      line = { y: run.y, runs: [], text: '' };
      lines.push(line);
    }
    line.runs.push(run);
  }
  lines.sort((a, b) => b.y - a.y);
  for (const line of lines) {
    line.runs.sort((a, b) => a.x - b.x);
    let text = '';
    let prev = null;
    for (const run of line.runs) {
      if (prev) {
        const gap = run.x - (prev.x + prev.width);
        const threshold = Math.max(1, run.fontSize * 0.25);
        if (gap > threshold && text && !text.endsWith(' ') && !run.text.startsWith(' ')) {
          text += ' ';
        }
      }
      text += run.text;
      prev = run;
    }
    line.text = text;
    line.x = line.runs.length ? line.runs[0].x : 0;
  }
  return lines;
}
export function extractTextFromContent(content, options = {}) {
  const extractor = new TextExtractor(options);
  extractor.process(content);
  return extractor.text();
}
export function extractRunsFromContent(content, options = {}) {
  const extractor = new TextExtractor(options);
  extractor.process(content);
  return extractor.runs;
}
export function fontMapForPage(parser, page) {
  const map = {};
  const resources = parser.resolve(page.resources);
  if (!resources || !resources.get) return map;
  const fonts = parser.resolve(resources.get('Font'));
  if (!fonts || !fonts.entries) return map;
  for (const [resName, ref] of fonts.entries()) {
    const fontDict = parser.resolve(ref);
    if (fontDict && fontDict.get) {
      const base = fontDict.get('BaseFont');
      if (base) map[resName] = base.value;
    }
  }
  return map;
}
export function extractPageText(parser, page) {
  const content = parser.pageContent(page);
  return extractTextFromContent(content, { fontMap: fontMapForPage(parser, page) });
}
export function extractAllText(parser) {
  return parser.pages.map((page) => extractPageText(parser, page));
}
export function extractDocumentText(parser, separator = '\n\f\n') {
  return extractAllText(parser).join(separator);
}
export function searchText(parser, query, options = {}) {
  const needle = options.caseSensitive ? query : query.toLowerCase();
  const hits = [];
  parser.pages.forEach((page, pageIndex) => {
    const content = parser.pageContent(page);
    const runs = extractRunsFromContent(content, { fontMap: fontMapForPage(parser, page) });
    for (const run of runs) {
      const hay = options.caseSensitive ? run.text : run.text.toLowerCase();
      let idx = hay.indexOf(needle);
      while (idx !== -1) {
        hits.push({
          page: pageIndex, x: run.x, y: run.y,
          fontSize: run.fontSize, text: run.text, index: idx,
        });
        idx = hay.indexOf(needle, idx + Math.max(1, needle.length));
      }
    }
  });
  return hits;
}
export function decodePdfDocString(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return decodeWinAnsi(bytes);
}
