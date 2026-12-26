// Terminal renderer: lays a DolDoc AST out as styled rows, then paints a
// page of those rows into a fixed cell grid (80x30 by default, the classic
// TempleOS text mode). Cells carry colour/flags and link targets so a
// front-end can do mouse hit-testing and keyboard link navigation.

import {
  DEFAULT_STYLE, LINK_STYLE, headingStyle, makeStyle, mergeStyle, styleToAnsi, ANSI_RESET,
} from './colors.mjs';
import { highlightCode } from './highlight.mjs';
import { inlineText } from './parser.mjs';
import {
  alignSpans, charWidth, displayWidth, expandTabs, layoutParagraph,
  mergeSpans, spansText, spansWidth, truncateSpans, wrapSpans,
} from './wrap.mjs';

export const TERMINAL_WIDTH = 80;
export const TERMINAL_HEIGHT = 30;

/** Convert inline AST nodes to styled spans. */
export function inlineToSpans(children = [], baseStyle = null) {
  const spans = [];
  for (const child of children) {
    const own = child.style ?? DEFAULT_STYLE;
    const style = baseStyle ? mergeStyle(baseStyle, pickSetFlags(own)) : { ...own };
    switch (child.type) {
      case 'text':
        spans.push({ text: child.text, style });
        break;
      case 'code':
        spans.push({
          text: child.text,
          style: mergeStyle(style, { fg: 'LTGREEN', bg: 'DKGRAY' }),
          kind: 'code',
        });
        break;
      case 'link':
        spans.push({
          text: child.text,
          style: mergeStyle(style, LINK_STYLE),
          target: child.target,
          title: child.title ?? null,
          linkKind: child.kind ?? 'link',
        });
        break;
      case 'sprite':
        spans.push({
          text: `[${child.alt ?? child.name}]`,
          style: mergeStyle(style, { fg: 'YELLOW' }),
          sprite: child.name,
        });
        break;
      case 'anchor':
        spans.push({ text: '', style, anchor: child.name });
        break;
      case 'linebreak':
        spans.push({ text: '\n', style });
        break;
      case 'pagebreak':
        spans.push({ text: '\f', style });
        break;
      case 'unknown':
        spans.push({ text: child.raw, style: mergeStyle(style, { fg: 'DKGRAY' }) });
        break;
      default:
        if (child.children) spans.push(...inlineToSpans(child.children, baseStyle));
    }
  }
  return spans;
}

function pickSetFlags(style) {
  const patch = {};
  if (style.fg) patch.fg = style.fg;
  if (style.bg) patch.bg = style.bg;
  for (const key of ['bold', 'italic', 'underline', 'highlight', 'blink', 'reverse', 'strike']) {
    if (style[key]) patch[key] = true;
  }
  return patch;
}

function blankRow(kind = 'blank') {
  return { spans: [], kind };
}

function textRow(text, style, kind) {
  return { spans: [{ text, style: { ...style } }], kind };
}

/** Lay out every block into styled rows (unbounded height). */
export function layoutDocument(doc, options = {}) {
  const width = Math.max(10, Math.trunc(options.width ?? TERMINAL_WIDTH));
  const rows = [];
  doc.children.forEach((block, index) => {
    if (index > 0 && block.type !== 'pagebreak') rows.push(blankRow());
    rows.push(...layoutBlock(block, width, options));
  });
  return rows;
}

export function layoutBlock(block, width, options = {}) {
  switch (block.type) {
    case 'heading': return layoutHeading(block, width);
    case 'paragraph': {
      const spans = inlineToSpans(block.children);
      return layoutParagraph(spans, { width, align: block.align ?? 'left' })
        .map((spansLine) => ({ spans: spansLine, kind: 'paragraph', line: block.line }));
    }
    case 'list': return layoutList(block, width, 0, options);
    case 'table': return layoutTable(block, width);
    case 'code': return layoutCode(block, width);
    case 'quote': return layoutQuote(block, width, options);
    case 'hr':
      return [textRow('─'.repeat(width), makeStyle({ fg: 'DKGRAY' }), 'hr')];
    case 'pagebreak':
      return [{ spans: [], kind: 'pagebreak', pageBreak: true }];
    case 'sprite': return layoutSprite(block, width);
    case 'fold': return layoutFold(block, width, options);
    case 'definitionList': return layoutDefinitions(block, width);
    default:
      return [textRow(inlineText(block.children ?? []), DEFAULT_STYLE, 'raw')];
  }
}

function layoutHeading(block, width) {
  const style = headingStyle(block.level);
  const spans = inlineToSpans(block.children, style);
  const prefix = block.level <= 2 ? '' : `${'#'.repeat(block.level)} `;
  const withPrefix = prefix
    ? [{ text: prefix, style: { ...style } }, ...spans]
    : spans;
  const lines = wrapSpans(withPrefix, { width });
  const rows = lines.map((line) => {
    const padded = block.level === 1
      ? alignSpans(line, width, 'center', style)
      : alignSpans(line, Math.min(width, spansWidth(line)), 'left', style);
    return { spans: padded, kind: 'heading', level: block.level, line: block.line };
  });
  if (block.level === 2) {
    rows.push(textRow('─'.repeat(Math.min(width, Math.max(4, spansWidth(lines[0])))),
      makeStyle({ fg: 'CYAN' }), 'heading-rule'));
  }
  return rows;
}

function layoutList(list, width, depth, options) {
  const rows = [];
  const indent = depth * 2;
  list.items.forEach((item, index) => {
    const marker = list.ordered
      ? `${(list.start ?? 1) + index}.`
      : depth % 3 === 0 ? '•' : depth % 3 === 1 ? '◦' : '▪';
    const box = item.checked === null || item.checked === undefined
      ? '' : item.checked ? '[x] ' : '[ ] ';
    const markerText = `${' '.repeat(indent)}${marker} ${box}`;
    const ownInlines = item.children.filter((c) => c.type !== 'list');
    const spans = inlineToSpans(ownInlines);
    if (item.checked) {
      for (const span of spans) span.style = mergeStyle(span.style, { strike: true, fg: 'DKGRAY' });
    }
    const wrapped = wrapSpans(spans, {
      width,
      indent: displayWidth(markerText),
      hangingIndent: displayWidth(markerText),
    });
    wrapped.forEach((line, lineIndex) => {
      if (lineIndex === 0) {
        const rest = line.slice(1); // drop the indent span wrapSpans added
        rows.push({
          spans: mergeSpans([
            { text: markerText, style: makeStyle({ fg: 'YELLOW', bold: true }) },
            ...rest,
          ]),
          kind: 'list-item',
          depth,
        });
      } else {
        rows.push({ spans: line, kind: 'list-item', depth });
      }
    });
    for (const child of item.children.filter((c) => c.type === 'list')) {
      rows.push(...layoutList(child, width, depth + 1, options));
    }
  });
  return rows;
}

function columnWidths(header, rows, width) {
  const columns = header.length;
  const natural = header.map((cell, col) => {
    let max = displayWidth(inlineText(cell));
    for (const row of rows) max = Math.max(max, displayWidth(inlineText(row[col] ?? [])));
    return Math.max(3, max);
  });
  const borders = columns * 3 + 1; // "| " + " |" per column plus final |
  const available = Math.max(columns * 3, width - borders);
  const total = natural.reduce((a, b) => a + b, 0);
  if (total <= available) {
    // Distribute slack to the widest columns first.
    const widths = [...natural];
    let slack = available - total;
    const order = natural.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]);
    let cursor = 0;
    while (slack > 0) {
      widths[order[cursor % order.length][1]]++;
      slack--;
      cursor++;
    }
    return widths;
  }
  const widths = natural.map((w) => Math.max(3, Math.floor((w / total) * available)));
  let used = widths.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (used > available && guard++ < 10000) {
    const widest = widths.indexOf(Math.max(...widths));
    if (widths[widest] <= 3) break;
    widths[widest]--;
    used--;
  }
  while (used < available) {
    const narrowest = widths.indexOf(Math.min(...widths));
    widths[narrowest]++;
    used++;
  }
  return widths;
}

function layoutTable(block, width) {
  const widths = columnWidths(block.header, block.rows, width);
  const borderStyle = makeStyle({ fg: 'DKGRAY' });
  const rule = (left, mid, right) => textRow(
    left + widths.map((w) => '─'.repeat(w + 2)).join(mid) + right,
    borderStyle,
    'table-rule',
  );
  const renderRow = (cells, isHeader) => {
    const wrappedCells = cells.map((cell, col) => {
      const spans = inlineToSpans(cell, isHeader ? makeStyle({ bold: true, fg: 'WHITE' }) : null);
      return wrapSpans(spans, { width: widths[col] });
    });
    const height = Math.max(...wrappedCells.map((c) => c.length));
    const rows = [];
    for (let r = 0; r < height; r++) {
      const spans = [{ text: '│ ', style: { ...borderStyle } }];
      wrappedCells.forEach((cellLines, col) => {
        const line = cellLines[r] ?? [];
        spans.push(...alignSpans(line, widths[col], block.aligns[col] ?? 'left'));
        spans.push({ text: ' │ ', style: { ...borderStyle } });
      });
      // Trim the trailing space of the final border segment.
      const last = spans[spans.length - 1];
      spans[spans.length - 1] = { ...last, text: ' │' };
      rows.push({ spans: mergeSpans(spans), kind: isHeader ? 'table-header' : 'table-row' });
    }
    return rows;
  };
  const rows = [rule('┌', '┬', '┐'), ...renderRow(block.header, true), rule('├', '┼', '┤')];
  block.rows.forEach((row, idx) => {
    rows.push(...renderRow(row, false));
    if (idx < block.rows.length - 1 && block.rowRules) rows.push(rule('├', '┼', '┤'));
  });
  rows.push(rule('└', '┴', '┘'));
  return rows;
}

function layoutCode(block, width) {
  const rows = [];
  const gutterStyle = makeStyle({ fg: 'DKGRAY', bg: 'BLACK' });
  const label = block.lang && block.lang !== 'text' ? ` ${block.lang} ` : '';
  if (label) {
    rows.push(textRow(`┌─${label}${'─'.repeat(Math.max(0, width - label.length - 2))}`,
      gutterStyle, 'code-label'));
  }
  const sourceLines = expandTabs(block.text).split('\n');
  const highlighted = highlightCode(expandTabs(block.text), block.lang);
  // Re-split highlighted spans per line to keep token colours.
  const perLine = [[]];
  for (const span of highlighted) {
    const parts = span.text.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) perLine.push([]);
      if (part) perLine[perLine.length - 1].push({ ...span, text: part });
    });
  }
  sourceLines.forEach((_, idx) => {
    const spans = (perLine[idx] ?? []).map((span) => ({
      ...span,
      style: mergeStyle(span.style, { bg: 'BLACK' }),
    }));
    const number = String(idx + 1).padStart(3, ' ');
    const prefix = [{ text: `${number} │ `, style: { ...gutterStyle } }];
    const available = Math.max(1, width - displayWidth(`${number} │ `));
    const wrapped = wrapSpans(spans, {
      width: available, hangingIndent: 0, breakLongWords: true,
    });
    // wrapSpans collapses leading spaces of code; restore by hard-splitting
    // when the line is indented, which is the common case in code.
    const rawWidth = spansWidth(spans);
    if (rawWidth <= available) {
      rows.push({ spans: mergeSpans([...prefix, ...spans]), kind: 'code', line: block.line });
    } else {
      wrapped.forEach((line, lineIndex) => {
        const p = lineIndex === 0 ? prefix : [{ text: '    │ ', style: { ...gutterStyle } }];
        rows.push({ spans: mergeSpans([...p, ...line]), kind: 'code', line: block.line });
      });
    }
  });
  return rows;
}

function layoutQuote(block, width, options) {
  const innerWidth = Math.max(10, width - 2);
  const innerRows = [];
  block.children.forEach((child, index) => {
    if (index > 0) innerRows.push(blankRow());
    innerRows.push(...layoutBlock(child, innerWidth, options));
  });
  const barStyle = makeStyle({ fg: 'CYAN', bold: true });
  return innerRows.map((row) => ({
    ...row,
    kind: row.kind === 'blank' ? 'blank' : 'quote',
    spans: mergeSpans([
      { text: '│ ', style: { ...barStyle } },
      ...row.spans.map((span) => ({
        ...span,
        style: span.style?.fg ? span.style : mergeStyle(span.style, { fg: 'CYAN', italic: true }),
      })),
    ]),
  }));
}

function layoutSprite(block, width) {
  const name = block.alt ?? block.name;
  const boxWidth = Math.min(width, Math.max(12, Math.min(40, (block.width ?? 16) + 4)));
  const boxHeight = Math.max(3, Math.min(10, Math.ceil((block.height ?? 16) / 8) + 2));
  const style = makeStyle({ fg: 'YELLOW' });
  const label = ` ${name} `;
  const top = `┌${label}${'─'.repeat(Math.max(0, boxWidth - label.length - 2))}┐`;
  const rows = [textRow(top.slice(0, boxWidth), style, 'sprite')];
  for (let r = 0; r < boxHeight - 2; r++) {
    const middle = r === Math.floor((boxHeight - 2) / 2) ? '  ✿ sprite ✿' : '';
    const inner = middle.padEnd(boxWidth - 2, ' ').slice(0, boxWidth - 2);
    rows.push(textRow(`│${inner}│`, style, 'sprite'));
  }
  rows.push(textRow(`└${'─'.repeat(boxWidth - 2)}┘`, style, 'sprite'));
  return rows;
}

function layoutFold(block, width, options) {
  const expanded = block.expanded || options.expandFolds;
  const marker = expanded ? '▾' : '▸';
  const rows = [textRow(`${marker} ${block.title}`,
    makeStyle({ fg: 'LTCYAN', bold: true }), 'fold-title')];
  if (expanded) {
    block.children.forEach((child, index) => {
      if (index > 0) rows.push(blankRow());
      for (const row of layoutBlock(child, Math.max(10, width - 2), options)) {
        rows.push({
          ...row,
          spans: mergeSpans([{ text: '  ', style: { ...DEFAULT_STYLE } }, ...row.spans]),
        });
      }
    });
  }
  return rows;
}

function layoutDefinitions(block, width) {
  const rows = [];
  block.items.forEach((item, index) => {
    if (index > 0) rows.push(blankRow());
    const termSpans = inlineToSpans(item.term, makeStyle({ bold: true, fg: 'WHITE' }));
    for (const line of wrapSpans(termSpans, { width })) {
      rows.push({ spans: line, kind: 'definition-term' });
    }
    for (const definition of item.definitions) {
      const spans = inlineToSpans(definition);
      for (const line of wrapSpans(spans, { width, indent: 4, hangingIndent: 4 })) {
        rows.push({ spans: line, kind: 'definition' });
      }
    }
  });
  return rows;
}

/** Split laid-out rows into pages of `height`, honouring page breaks. */
export function paginateRows(rows, height = TERMINAL_HEIGHT) {
  const pages = [[]];
  for (const row of rows) {
    if (row.pageBreak) {
      pages.push([]);
      continue;
    }
    if (pages[pages.length - 1].length >= height) pages.push([]);
    pages[pages.length - 1].push(row);
  }
  return pages.filter((page, idx) => page.length > 0 || idx === 0);
}

export class TerminalScreen {
  constructor(width = TERMINAL_WIDTH, height = TERMINAL_HEIGHT) {
    this.width = width;
    this.height = height;
    this.cells = Array.from({ length: height }, () => Array.from(
      { length: width },
      () => ({ ch: ' ', style: { ...DEFAULT_STYLE }, target: null }),
    ));
    this.links = [];
  }

  setCell(row, col, ch, style, target = null) {
    if (row < 0 || row >= this.height || col < 0 || col >= this.width) return;
    this.cells[row][col] = { ch, style: { ...style }, target };
  }

  writeSpans(row, spans, startCol = 0) {
    let col = startCol;
    for (const span of spans) {
      const spanStart = col;
      for (const ch of span.text) {
        if (ch === '\n' || ch === '\f') continue;
        const w = charWidth(ch.codePointAt(0));
        if (col >= this.width) break;
        if (w === 0) {
          // Combining mark: attach to the previous cell.
          if (col > startCol) this.cells[row][col - 1].ch += ch;
          continue;
        }
        this.setCell(row, col, ch, span.style ?? DEFAULT_STYLE, span.target ?? null);
        if (w === 2 && col + 1 < this.width) {
          this.setCell(row, col + 1, '', span.style ?? DEFAULT_STYLE, span.target ?? null);
        }
        col += w;
      }
      if (span.target && col > spanStart) {
        this.links.push({
          target: span.target,
          title: span.title ?? null,
          text: span.text,
          row,
          col: spanStart,
          width: col - spanStart,
        });
      }
    }
    return col;
  }

  writeRow(row, layoutRow) {
    if (row < 0 || row >= this.height) return;
    this.writeSpans(row, layoutRow.spans ?? []);
  }

  linkAt(row, col) {
    return this.links.find((l) => l.row === row && col >= l.col && col < l.col + l.width) ?? null;
  }

  toLines() {
    return this.cells.map((row) => row.map((cell) => cell.ch).join('').replace(/\s+$/, ''));
  }

  toString() {
    return this.toLines().join('\n');
  }

  toAnsi() {
    return this.cells.map((row) => {
      let out = '';
      let lastKey = null;
      for (const cell of row) {
        const key = `${cell.style.fg}|${cell.style.bg}|${cell.style.bold}|${cell.style.underline}|${cell.style.highlight}`;
        if (key !== lastKey) {
          out += styleToAnsi(cell.style);
          lastKey = key;
        }
        out += cell.ch;
      }
      return out.replace(/\s+(\x1b\[[0-9;]*m)?$/, '') + ANSI_RESET;
    }).join('\n');
  }
}

/**
 * Render one page (80x30 by default).
 * options: { width, height, page, scroll, expandFolds, cursor: {row,col} }
 */
export function renderTerminal(doc, options = {}) {
  const width = Math.max(10, Math.trunc(options.width ?? TERMINAL_WIDTH));
  const height = Math.max(1, Math.trunc(options.height ?? TERMINAL_HEIGHT));
  const rows = layoutDocument(doc, { width, expandFolds: options.expandFolds });
  const pages = paginateRows(rows, height);
  let page = Math.trunc(options.page ?? 0);
  let pageRows;
  if (options.scroll !== undefined) {
    const flat = rows.filter((r) => !r.pageBreak);
    const top = Math.max(0, Math.min(Math.trunc(options.scroll), Math.max(0, flat.length - height)));
    pageRows = flat.slice(top, top + height);
    page = Math.floor(top / height);
  } else {
    page = Math.max(0, Math.min(page, pages.length - 1));
    pageRows = pages[page];
  }
  const screen = new TerminalScreen(width, height);
  pageRows.forEach((row, idx) => screen.writeRow(idx, row));
  if (options.cursor) {
    const { row, col } = options.cursor;
    if (screen.cells[row]?.[col]) {
      const cell = screen.cells[row][col];
      cell.style = mergeStyle(cell.style, { reverse: true });
    }
  }
  return {
    screen,
    cells: screen.cells,
    lines: screen.toLines(),
    text: screen.toString(),
    ansi: screen.toAnsi(),
    links: screen.links,
    page,
    pages: pages.length,
    totalRows: rows.filter((r) => !r.pageBreak).length,
    rows: pageRows,
    width,
    height,
  };
}

/** Whole document as ANSI text (no pagination). */
export function renderAnsi(doc, options = {}) {
  const width = Math.max(10, Math.trunc(options.width ?? TERMINAL_WIDTH));
  const rows = layoutDocument(doc, { width, expandFolds: options.expandFolds });
  return rows.map((row) => {
    if (row.pageBreak) return '\f';
    let out = '';
    let lastKey = null;
    for (const span of truncateSpans(row.spans, width, '')) {
      const key = `${span.style?.fg}|${span.style?.bg}|${span.style?.bold}|${span.style?.underline}`;
      if (key !== lastKey) {
        out += styleToAnsi(span.style ?? DEFAULT_STYLE);
        lastKey = key;
      }
      out += span.text;
    }
    return out + ANSI_RESET;
  }).join('\n');
}

/** Whole document as plain text rows at the given width. */
export function renderPlain(doc, options = {}) {
  const width = Math.max(10, Math.trunc(options.width ?? TERMINAL_WIDTH));
  const rows = layoutDocument(doc, { width, expandFolds: options.expandFolds });
  return rows.map((row) => (row.pageBreak ? '\f' : spansText(row.spans).replace(/\s+$/, ''))).join('\n');
}
