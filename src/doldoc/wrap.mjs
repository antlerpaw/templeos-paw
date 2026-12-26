// Word wrap and alignment for styled spans.
//
// A "span" is { text, style, ...extra } — extra fields (link target, token
// kind) are carried through untouched so renderers keep their metadata.
// Wrapping never invents or drops visible characters except the single
// spaces consumed at line breaks, and long words are hard-split.

import { DEFAULT_STYLE, styleEquals } from './colors.mjs';

/** Terminal cell width of one code point (0, 1 or 2). */
export function charWidth(codePoint) {
  if (codePoint === 0) return 0;
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  if (codePoint >= 0x300 && codePoint <= 0x36f) return 0; // combining marks
  if (codePoint >= 0x200b && codePoint <= 0x200f) return 0; // zero-width
  if (codePoint === 0xfe0f) return 0; // variation selector
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) // Hangul Jamo
    || (codePoint >= 0x2e80 && codePoint <= 0xa4cf) // CJK radicals..Yi
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3) // Hangul syllables
    || (codePoint >= 0xf900 && codePoint <= 0xfaff) // CJK compat ideographs
    || (codePoint >= 0xfe30 && codePoint <= 0xfe4f) // CJK compat forms
    || (codePoint >= 0xff00 && codePoint <= 0xff60) // fullwidth forms
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
    || (codePoint >= 0x1f300 && codePoint <= 0x1f64f) // emoji
    || (codePoint >= 0x1f900 && codePoint <= 0x1f9ff)
    || (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) return 2;
  return 1;
}

export function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    if (ch === '\t') width += 4 - (width % 4);
    else width += charWidth(ch.codePointAt(0));
  }
  return width;
}

export function spansWidth(spans) {
  return spans.reduce((sum, span) => sum + displayWidth(span.text), 0);
}

export function spansText(spans) {
  return spans.map((span) => span.text).join('');
}

/** Split a span into word / space pieces, keeping style and metadata. */
export function splitSpanWords(span) {
  const pieces = [];
  const pattern = /(\s+|[^\s]+)/g;
  let match;
  while ((match = pattern.exec(span.text)) !== null) {
    pieces.push({ ...span, text: match[0], isSpace: /^\s+$/.test(match[0]) });
  }
  return pieces;
}

/** Hard-split one span into chunks of at most `width` cells. */
export function splitSpanToWidth(span, width) {
  const chunks = [];
  let current = '';
  let currentWidth = 0;
  for (const ch of span.text) {
    const w = charWidth(ch.codePointAt(0));
    if (currentWidth + w > width && current !== '') {
      chunks.push({ ...span, text: current });
      current = '';
      currentWidth = 0;
    }
    current += ch;
    currentWidth += w;
  }
  if (current !== '') chunks.push({ ...span, text: current });
  return chunks.length ? chunks : [{ ...span, text: '' }];
}

/** Merge adjacent spans with equal style and equal link target. */
export function mergeSpans(spans) {
  const out = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = out[out.length - 1];
    if (last && styleEquals(last.style ?? DEFAULT_STYLE, span.style ?? DEFAULT_STYLE)
      && last.target === span.target && last.kind === span.kind) {
      last.text += span.text;
    } else {
      out.push({ ...span });
    }
  }
  return out;
}

function trimLineEnd(line) {
  const out = line.map((span) => ({ ...span }));
  while (out.length) {
    const last = out[out.length - 1];
    const trimmed = last.text.replace(/[ ]+$/, '');
    if (trimmed === last.text) break;
    if (trimmed === '') out.pop();
    else {
      last.text = trimmed;
      break;
    }
  }
  return out;
}

/**
 * Wrap styled spans to `width` cells.
 * options: { width, indent, hangingIndent, breakLongWords = true }
 * Returns an array of lines; each line is an array of spans (no trailing
 * spaces, indent included as a leading plain span when non-zero).
 */
export function wrapSpans(spans, options = {}) {
  const width = Math.max(1, Math.trunc(options.width ?? 80));
  const indent = Math.max(0, Math.trunc(options.indent ?? 0));
  const hanging = Math.max(0, Math.trunc(options.hangingIndent ?? indent));
  const breakLong = options.breakLongWords !== false;

  const words = [];
  for (const span of spans) {
    if (span.text.includes('\n')) {
      const parts = span.text.split('\n');
      parts.forEach((part, idx) => {
        if (idx > 0) words.push({ text: '\n', isBreak: true, style: span.style });
        if (part) words.push(...splitSpanWords({ ...span, text: part }));
      });
    } else {
      words.push(...splitSpanWords(span));
    }
  }

  const lines = [];
  let line = [];
  let lineWidth = 0;
  let lineIndent = indent;
  const available = () => Math.max(1, width - lineIndent);

  const finishLine = () => {
    const trimmed = trimLineEnd(line);
    if (lineIndent > 0) {
      trimmed.unshift({ text: ' '.repeat(lineIndent), style: { ...DEFAULT_STYLE } });
    }
    lines.push(mergeSpans(trimmed));
    line = [];
    lineWidth = 0;
    lineIndent = hanging;
  };

  const placeWord = (word) => {
    const wordWidth = displayWidth(word.text);
    if (lineWidth > 0 && lineWidth + wordWidth > available()) finishLine();
    if (wordWidth > available() && breakLong) {
      const chunks = splitSpanToWidth(word, available());
      chunks.forEach((chunk, idx) => {
        if (idx > 0) finishLine();
        line.push(chunk);
        lineWidth = displayWidth(chunk.text);
      });
      return;
    }
    line.push(word);
    lineWidth += wordWidth;
  };

  for (const word of words) {
    if (word.isBreak) {
      finishLine();
      continue;
    }
    if (word.isSpace) {
      if (lineWidth === 0) continue; // no leading spaces on a fresh line
      const spaceWidth = Math.min(displayWidth(word.text.replace(/\t/g, '    ')), 8);
      if (lineWidth + spaceWidth > available()) {
        finishLine();
        continue;
      }
      line.push({ ...word, text: ' '.repeat(spaceWidth) });
      lineWidth += spaceWidth;
      continue;
    }
    placeWord(word);
  }
  if (line.length || lines.length === 0) finishLine();
  return lines;
}

/** Plain-text convenience wrapper around wrapSpans. */
export function wrapText(text, width = 80, options = {}) {
  const spans = [{ text: String(text), style: { ...DEFAULT_STYLE } }];
  return wrapSpans(spans, { ...options, width }).map(spansText);
}

/** Pad/truncate a span line to exactly `width` cells for alignment. */
export function alignSpans(spans, width, align = 'left', padStyle = DEFAULT_STYLE) {
  const contentWidth = spansWidth(spans);
  if (contentWidth >= width) {
    if (contentWidth === width) return spans;
    return truncateSpans(spans, width);
  }
  const slack = width - contentWidth;
  const pad = (n) => (n > 0 ? [{ text: ' '.repeat(n), style: { ...padStyle } }] : []);
  if (align === 'right') return [...pad(slack), ...spans];
  if (align === 'center') {
    const left = Math.floor(slack / 2);
    return [...pad(left), ...spans, ...pad(slack - left)];
  }
  return [...spans, ...pad(slack)];
}

/** Justify: spread slack over the gaps between words (last line excluded by caller). */
export function justifySpans(spans, width) {
  const gaps = [];
  spans.forEach((span, idx) => {
    if (/^ +$/.test(span.text) && idx > 0 && idx < spans.length - 1) gaps.push(idx);
  });
  const slack = width - spansWidth(spans);
  if (!gaps.length || slack <= 0) return alignSpans(spans, width, 'left');
  const out = spans.map((span) => ({ ...span }));
  let remaining = slack;
  gaps.forEach((gapIdx, n) => {
    const extra = Math.floor(remaining / (gaps.length - n));
    out[gapIdx] = { ...out[gapIdx], text: out[gapIdx].text + ' '.repeat(extra) };
    remaining -= extra;
  });
  return out;
}

export function truncateSpans(spans, width, ellipsis = '…') {
  if (spansWidth(spans) <= width) return spans;
  const budget = Math.max(0, width - displayWidth(ellipsis));
  const out = [];
  let used = 0;
  for (const span of spans) {
    const w = displayWidth(span.text);
    if (used + w <= budget) {
      out.push({ ...span });
      used += w;
    } else {
      const [head] = splitSpanToWidth(span, Math.max(0, budget - used));
      if (head.text) out.push(head);
      break;
    }
  }
  if (ellipsis) {
    const style = out.length ? out[out.length - 1].style : { ...DEFAULT_STYLE };
    out.push({ text: ellipsis, style: { ...style } });
  }
  return mergeSpans(out);
}

export function truncateText(text, width, ellipsis = '…') {
  const spans = truncateSpans([{ text: String(text), style: { ...DEFAULT_STYLE } }], width, ellipsis);
  return spansText(spans);
}

export function padText(text, width, align = 'left') {
  const spans = alignSpans([{ text: String(text), style: { ...DEFAULT_STYLE } }], width, align);
  return spansText(spans);
}

/** Expand tabs to spaces with the given tab stop. */
export function expandTabs(text, tabWidth = 4) {
  let out = '';
  let col = 0;
  for (const ch of String(text)) {
    if (ch === '\t') {
      const n = tabWidth - (col % tabWidth);
      out += ' '.repeat(n);
      col += n;
    } else if (ch === '\n') {
      out += ch;
      col = 0;
    } else {
      out += ch;
      col += charWidth(ch.codePointAt(0));
    }
  }
  return out;
}

/** Wrap then align every line; justify leaves the final line left-aligned. */
export function layoutParagraph(spans, options = {}) {
  const width = Math.max(1, Math.trunc(options.width ?? 80));
  const align = options.align ?? 'left';
  const lines = wrapSpans(spans, options);
  return lines.map((line, idx) => {
    if (align === 'justify') {
      return idx === lines.length - 1
        ? alignSpans(line, width, 'left')
        : justifySpans(line, width);
    }
    return alignSpans(line, width, align);
  });
}
