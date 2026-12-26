export const CHAR_WIDTHS = {
  " ": 0.28, "!": 0.33, '"': 0.36, "#": 0.56, "$": 0.56, "%": 0.89,
  "&": 0.67, "'": 0.22, "(": 0.33, ")": 0.33, "*": 0.39, "+": 0.56,
  ",": 0.28, "-": 0.33, ".": 0.28, "/": 0.28, "0": 0.56, "1": 0.56,
  "2": 0.56, "3": 0.56, "4": 0.56, "5": 0.56, "6": 0.56, "7": 0.56,
  "8": 0.56, "9": 0.56, ":": 0.28, ";": 0.28, "<": 0.56, "=": 0.56,
  ">": 0.56, "?": 0.56, "@": 1.02, A: 0.67, B: 0.67, C: 0.72, D: 0.72,
  E: 0.67, F: 0.61, G: 0.78, H: 0.72, I: 0.28, J: 0.5, K: 0.67,
  L: 0.56, M: 0.83, N: 0.72, O: 0.78, P: 0.67, Q: 0.78, R: 0.72,
  S: 0.67, T: 0.61, U: 0.72, V: 0.67, W: 0.94, X: 0.67, Y: 0.67,
  Z: 0.61, "[": 0.28, "\\": 0.28, "]": 0.28, "^": 0.47, _: 0.56,
  "`": 0.33, a: 0.56, b: 0.56, c: 0.5, d: 0.56, e: 0.56, f: 0.28,
  g: 0.56, h: 0.56, i: 0.22, j: 0.22, k: 0.5, l: 0.22, m: 0.83,
  n: 0.56, o: 0.56, p: 0.56, q: 0.56, r: 0.33, s: 0.5, t: 0.28,
  u: 0.56, v: 0.5, w: 0.72, x: 0.5, y: 0.5, z: 0.5, "{": 0.33,
  "|": 0.26, "}": 0.33, "~": 0.54, "\t": 1.12, "\u00A0": 0.28,
  "ą": 0.56, "ć": 0.5, "ę": 0.56, "ł": 0.22, "ń": 0.56, "ó": 0.56,
  "ś": 0.5, "ź": 0.5, "ż": 0.5, "Ą": 0.67, "Ć": 0.72, "Ę": 0.67,
  "Ł": 0.56, "Ń": 0.72, "Ó": 0.78, "Ś": 0.67, "Ź": 0.61, "Ż": 0.61,
  "—": 1, "–": 0.5, "…": 0.83, "“": 0.36, "”": 0.36, "‘": 0.22,
  "’": 0.22, "«": 0.56, "»": 0.56, "•": 0.35, "·": 0.28,
};
export function isWideCodePoint(cp) {
  return (cp >= 0x1100 && cp <= 0x115F) ||
    (cp >= 0x2E80 && cp <= 0xA4CF) ||
    (cp >= 0xAC00 && cp <= 0xD7A3) ||
    (cp >= 0xF900 && cp <= 0xFAFF) ||
    (cp >= 0xFE30 && cp <= 0xFE6F) ||
    (cp >= 0xFF00 && cp <= 0xFF60) ||
    (cp >= 0x1F300 && cp <= 0x1FAFF) ||
    (cp >= 0x20000 && cp <= 0x3FFFD);
}
export function isCombiningMark(cp) {
  return (cp >= 0x0300 && cp <= 0x036F) ||
    (cp >= 0x1AB0 && cp <= 0x1AFF) ||
    (cp >= 0x1DC0 && cp <= 0x1DFF) ||
    (cp >= 0x20D0 && cp <= 0x20FF) ||
    (cp >= 0xFE20 && cp <= 0xFE2F);
}
export class FontMetrics {
  constructor(options = {}) {
    this.family = options.family || "serif";
    this.size = options.size || 16;
    this.weight = options.weight || 400;
    this.style = options.style || "normal";
    this.monospace = /mono|courier|consolas|menlo/i.test(this.family);
    this.sans = /sans|arial|helvetica|verdana|system/i.test(this.family);
  }
  static fromStyle(style) {
    if (!style) return new FontMetrics();
    return new FontMetrics({
      family: style.getPropertyValue("font-family"),
      size: style.fontSizePx || 16,
      weight: parseInt(style.getPropertyValue("font-weight")) || 400,
      style: style.getPropertyValue("font-style"),
    });
  }
  get ascent() {
    return this.size * 0.8;
  }
  get descent() {
    return this.size * 0.2;
  }
  get lineGap() {
    return this.size * 0.2;
  }
  get xHeight() {
    return this.size * 0.5;
  }
  get capHeight() {
    return this.size * 0.7;
  }
  charAdvance(ch) {
    const cp = ch.codePointAt(0);
    if (isCombiningMark(cp)) return 0;
    if (this.monospace) return this.size * 0.6;
    if (isWideCodePoint(cp)) return this.size;
    let factor = CHAR_WIDTHS[ch];
    if (factor === undefined) {
      if (cp >= 0x0400 && cp <= 0x04FF) factor = 0.58;
      else if (cp >= 0x0370 && cp <= 0x03FF) factor = 0.57;
      else if (cp >= 0x0590 && cp <= 0x05FF) factor = 0.55;
      else if (cp >= 0x0600 && cp <= 0x06FF) factor = 0.55;
      else factor = 0.56;
    }
    if (this.sans) factor *= 1.02;
    if (this.weight >= 700) factor *= 1.04;
    else if (this.weight >= 600) factor *= 1.02;
    return factor * this.size;
  }
  measure(text, letterSpacing = 0, wordSpacing = 0) {
    const str = String(text);
    let width = 0;
    for (const ch of str) {
      width += this.charAdvance(ch) + letterSpacing;
      if (ch === " ") width += wordSpacing;
    }
    if (str.length && letterSpacing) width -= letterSpacing;
    return width;
  }
  measureRange(text, start, end, letterSpacing = 0) {
    return this.measure(String(text).slice(start, end), letterSpacing);
  }
}
export function applyTextTransform(text, transform) {
  const s = String(text);
  if (transform === "uppercase") return s.toUpperCase();
  if (transform === "lowercase") return s.toLowerCase();
  if (transform === "capitalize") {
    return s.replace(/(^|\s)(\S)/g, (_, pre, ch) => pre + ch.toUpperCase());
  }
  return s;
}
export function collapseWhitespace(text, whiteSpace) {
  const s = String(text);
  if (whiteSpace === "pre" || whiteSpace === "pre-wrap" ||
      whiteSpace === "break-spaces") return s;
  if (whiteSpace === "pre-line") {
    return s.replace(/[ \t\f]+/g, " ").replace(/ \n/g, "\n")
      .replace(/\n /g, "\n");
  }
  return s.replace(/[ \t\n\r\f]+/g, " ");
}
export function segmentWords(text) {
  const segments = [];
  const re = /(\s+)|([^\s\-]+-?)|(-)/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match[0] === "") break;
    segments.push({ text: match[0], isSpace: Boolean(match[1]),
      index: match.index });
  }
  return segments;
}
export class TextRun {
  constructor(text, style, node) {
    this.text = text;
    this.style = style;
    this.node = node;
    this.metrics = FontMetrics.fromStyle(style);
    this.letterSpacing = 0;
    this.wordSpacing = 0;
    if (style) {
      const ls = style.getPropertyValue("letter-spacing");
      const ws = style.getPropertyValue("word-spacing");
      if (ls && ls !== "normal") {
        this.letterSpacing = style.length("letter-spacing") || 0;
      }
      if (ws && ws !== "normal") {
        this.wordSpacing = style.length("word-spacing") || 0;
      }
    }
  }
  get width() {
    return this.metrics.measure(this.text, this.letterSpacing,
      this.wordSpacing);
  }
  get fontSize() {
    return this.metrics.size;
  }
  get ascent() {
    return this.metrics.ascent;
  }
  get descent() {
    return this.metrics.descent;
  }
  slice(start, end) {
    const run = new TextRun(this.text.slice(start, end), this.style, this.node);
    run.letterSpacing = this.letterSpacing;
    run.wordSpacing = this.wordSpacing;
    return run;
  }
}
export function lineHeightOf(style, metrics) {
  if (!style) return metrics.size * 1.2;
  const raw = style.getPropertyValue("line-height").trim().toLowerCase();
  if (!raw || raw === "normal") return metrics.size * 1.2;
  if (/^[0-9.]+$/.test(raw)) return parseFloat(raw) * metrics.size;
  const length = style.length("line-height", { percentBase: metrics.size });
  return length === null ? metrics.size * 1.2 : length;
}
export class LineBox {
  constructor() {
    this.fragments = [];
    this.width = 0;
    this.ascent = 0;
    this.descent = 0;
    this.height = 0;
    this.x = 0;
    this.y = 0;
    this.baseline = 0;
  }
  add(fragment) {
    this.fragments.push(fragment);
    this.width += fragment.width;
  }
  finalize(minHeight = 0) {
    let ascent = 0;
    let descent = 0;
    let height = minHeight;
    for (const frag of this.fragments) {
      if (frag.kind === "text") {
        ascent = Math.max(ascent, frag.run.ascent);
        descent = Math.max(descent, frag.run.descent);
        height = Math.max(height, frag.lineHeight);
      } else if (frag.kind === "atomic") {
        ascent = Math.max(ascent, frag.height * 0.8);
        descent = Math.max(descent, frag.height * 0.2);
        height = Math.max(height, frag.height);
      } else if (frag.kind === "break") {
        height = Math.max(height, frag.lineHeight || 0);
      }
    }
    this.ascent = ascent;
    this.descent = descent;
    this.height = Math.max(height, ascent + descent);
    this.baseline = this.height - descent;
    if (this.fragments.length && ascent === 0 && descent === 0) {
      this.baseline = this.height * 0.8;
    }
    return this;
  }
}
export function breakTextIntoLines(runs, availableWidth, options = {}) {
  const whiteSpace = options.whiteSpace || "normal";
  const noWrap = whiteSpace === "nowrap" || whiteSpace === "pre";
  const breakWord = options.overflowWrap === "break-word" ||
    options.wordBreak === "break-all" || options.wordBreak === "break-word";
  const lines = [];
  let line = new LineBox();
  const pushLine = (force = false) => {
    trimLineEnd(line);
    line.finalize(options.minLineHeight || 0);
    if (line.fragments.length || force) lines.push(line);
    line = new LineBox();
  };
  const fits = (extra) => noWrap || availableWidth === Infinity ||
    line.width + extra <= availableWidth + 0.001;
  for (const item of runs) {
    if (item.kind === "break") {
      line.add(item);
      pushLine(true);
      continue;
    }
    if (item.kind === "atomic") {
      if (!fits(item.width) && line.fragments.length) pushLine();
      line.add(item);
      continue;
    }
    const run = item.run;
    let text = run.text;
    if (whiteSpace !== "pre" && whiteSpace !== "pre-wrap" &&
        whiteSpace !== "break-spaces") {
      text = collapseWhitespace(text, whiteSpace);
      if (line.fragments.length === 0) text = text.replace(/^ /, "");
    }
    const transformed = applyTextTransform(text,
      run.style?.getPropertyValue("text-transform") || "none");
    const workRun = transformed === run.text ? run :
      Object.assign(run.slice(0, run.text.length), { text: transformed });
    const parts = whiteSpace === "pre" || whiteSpace === "pre-wrap" ||
        whiteSpace === "pre-line" || whiteSpace === "break-spaces" ?
      splitPreservingNewlines(workRun) : segmentRun(workRun);
    for (const part of parts) {
      if (part.text === "\n") {
        line.add({ kind: "break", width: 0,
          lineHeight: lineHeightOf(run.style, run.metrics), run });
        pushLine(true);
        continue;
      }
      const partWidth = run.metrics.measure(part.text,
        run.letterSpacing, run.wordSpacing);
      const isSpace = /^\s+$/.test(part.text);
      if (isSpace && line.fragments.length === 0 &&
          whiteSpace !== "pre" && whiteSpace !== "break-spaces") {
        continue;
      }
      if (fits(partWidth)) {
        line.add(textFragment(part.text, run));
        continue;
      }
      if (isSpace) {
        pushLine();
        continue;
      }
      if (line.fragments.length && !breakWord) {
        pushLine();
        if (fits(partWidth) || partWidth <= availableWidth) {
          line.add(textFragment(part.text, run));
          continue;
        }
      }
      if (partWidth > availableWidth && availableWidth !== Infinity &&
          (breakWord || line.fragments.length === 0)) {
        let rest = part.text;
        while (rest.length) {
          const room = Math.max(0, availableWidth - line.width);
          const take = fitPrefix(rest, run, room);
          if (take === 0) {
            if (line.fragments.length) {
              pushLine();
              continue;
            }
            line.add(textFragment(rest[0], run));
            rest = rest.slice(1);
            pushLine();
            continue;
          }
          line.add(textFragment(rest.slice(0, take), run));
          rest = rest.slice(take);
          if (rest.length) pushLine();
        }
        continue;
      }
      line.add(textFragment(part.text, run));
    }
  }
  if (line.fragments.length) pushLine();
  return lines;
}
function textFragment(text, run) {
  const fragRun = run.slice(0, run.text.length);
  fragRun.text = text;
  return { kind: "text", text, run: fragRun,
    width: run.metrics.measure(text, run.letterSpacing, run.wordSpacing),
    lineHeight: lineHeightOf(run.style, run.metrics) };
}
function segmentRun(run) {
  return segmentWords(run.text);
}
function splitPreservingNewlines(run) {
  const parts = [];
  const chunks = run.text.split("\n");
  chunks.forEach((chunk, idx) => {
    if (idx > 0) parts.push({ text: "\n", isSpace: false });
    for (const seg of segmentWords(chunk)) parts.push(seg);
  });
  return parts;
}
function trimLineEnd(line) {
  while (line.fragments.length) {
    const last = line.fragments.at(-1);
    if (last.kind !== "text") break;
    if (/^\s+$/.test(last.text) && !last.text.includes("\u00A0")) {
      line.width -= last.width;
      line.fragments.pop();
      continue;
    }
    const trimmed = last.text.replace(/[ \t]+$/, "");
    if (trimmed !== last.text) {
      const oldWidth = last.width;
      last.text = trimmed;
      last.run.text = trimmed;
      last.width = last.run.width;
      line.width += last.width - oldWidth;
    }
    break;
  }
}
export function fitPrefix(text, run, room) {
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const width = run.metrics.measure(text.slice(0, mid),
      run.letterSpacing, run.wordSpacing);
    if (width <= room) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
export function measureRuns(runs) {
  let total = 0;
  let maxWord = 0;
  for (const item of runs) {
    if (item.kind === "atomic") {
      total += item.width;
      maxWord = Math.max(maxWord, item.width);
    } else if (item.kind === "text") {
      const text = collapseWhitespace(item.run.text,
        item.run.style?.getPropertyValue("white-space") || "normal");
      total += item.run.metrics.measure(text, item.run.letterSpacing,
        item.run.wordSpacing);
      for (const seg of segmentWords(text)) {
        if (!seg.isSpace) {
          maxWord = Math.max(maxWord, item.run.metrics
            .measure(seg.text, item.run.letterSpacing, item.run.wordSpacing));
        }
      }
    }
  }
  return { maxContent: total, minContent: maxWord };
}
export function truncateWithEllipsis(text, run, maxWidth) {
  if (run.metrics.measure(text, run.letterSpacing) <= maxWidth) return text;
  const ellipsis = "…";
  const ellipsisWidth = run.metrics.measure(ellipsis);
  const room = maxWidth - ellipsisWidth;
  if (room <= 0) return ellipsis;
  const take = fitPrefix(text, run, room);
  return text.slice(0, take).replace(/\s+$/, "") + ellipsis;
}
export function justifyLine(line, availableWidth) {
  const spaces = line.fragments.filter((f) => f.kind === "text" &&
    /\s/.test(f.text));
  const extra = availableWidth - line.width;
  if (extra <= 0 || !spaces.length) return 0;
  const per = extra / spaces.reduce((sum, f) =>
    sum + (f.text.match(/\s/g) || []).length, 0);
  return per;
}
export function listMarker(type, index) {
  if (type === "none") return "";
  if (type === "disc") return "•";
  if (type === "circle") return "◦";
  if (type === "square") return "▪";
  if (type === "decimal") return `${index}.`;
  if (type === "decimal-leading-zero") {
    return `${String(index).padStart(2, "0")}.`;
  }
  if (type === "lower-alpha" || type === "lower-latin") {
    return `${toAlpha(index).toLowerCase()}.`;
  }
  if (type === "upper-alpha" || type === "upper-latin") {
    return `${toAlpha(index)}.`;
  }
  if (type === "lower-roman") return `${toRoman(index).toLowerCase()}.`;
  if (type === "upper-roman") return `${toRoman(index)}.`;
  return "•";
}
export function toAlpha(n) {
  let value = Math.max(1, n);
  let out = "";
  while (value > 0) {
    value--;
    out = String.fromCharCode(65 + (value % 26)) + out;
    value = Math.floor(value / 26);
  }
  return out;
}
export function toRoman(n) {
  const table = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"],
    [5, "V"], [4, "IV"], [1, "I"]];
  let value = Math.max(1, Math.min(3999, n));
  let out = "";
  for (const [num, glyph] of table) {
    while (value >= num) {
      out += glyph;
      value -= num;
    }
  }
  return out;
}
