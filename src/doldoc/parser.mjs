// DolDoc parser: TempleOS-style $-commands plus a small Markdown-flavoured
// surface syntax, producing a plain-object AST shared by every renderer.
//
// Block nodes: heading, paragraph, list, table, code, quote, hr, sprite,
//              pagebreak, fold, definitionList, raw
// Inline nodes: text, link, sprite, code, anchor, linebreak, unknown
// Every text/link/code inline carries a `style` (see colors.mjs). Colour and
// flag state set by $-commands persists across blocks until reset, as in
// TempleOS; headings and code blocks use their own styles regardless.

import {
  DEFAULT_STYLE, makeStyle, mergeStyle, parseColor, styleEquals,
} from './colors.mjs';

let nextId = 1;
function node(type, props = {}) {
  return { type, id: nextId++, ...props };
}

/** Split a $-command body on commas that are not inside double quotes. */
export function splitArgs(body) {
  const args = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      current += body[i + 1];
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  args.push(current.trim());
  return args;
}

function parseBoolArg(value, fallback = true) {
  if (value === undefined || value === '') return fallback;
  const v = String(value).trim().toUpperCase();
  if (['ON', 'TRUE', 'YES', '1', '+'].includes(v)) return true;
  if (['OFF', 'FALSE', 'NO', '0', '-'].includes(v)) return false;
  return fallback;
}

const FLAG_COMMANDS = Object.freeze({
  HL: 'highlight',
  UL: 'underline',
  IT: 'italic',
  BD: 'bold',
  B: 'bold',
  ST: 'strike',
  BL: 'blink',
  RV: 'reverse',
});

const ALIGN_COMMANDS = Object.freeze({
  CE: 'center',
  CENTER: 'center',
  RJ: 'right',
  RIGHT: 'right',
  LF: 'left',
  LEFT: 'left',
  JU: 'justify',
  JUSTIFY: 'justify',
});

/**
 * Parse inline markup in `text`.
 * ctx: { style, warnings, line } — style is the incoming style state; the
 * returned object carries the outgoing state so colour flows across lines.
 */
export function parseInline(text, ctx = {}) {
  const warnings = ctx.warnings ?? [];
  const lineNo = ctx.line ?? 1;
  let style = { ...(ctx.style ?? DEFAULT_STYLE) };
  let align = null;
  const out = [];

  const pushText = (value) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last && last.type === 'text' && styleEquals(last.style, style)) {
      last.text += value;
    } else {
      out.push(node('text', { text: value, style: { ...style } }));
    }
  };
  const pushNode = (n) => out.push(n);
  const warn = (code, message, col) => warnings.push({ code, message, line: lineNo, col });

  const applyCommand = (body, col) => {
    // A body may chain sub-commands with '+', e.g. $FG,RED+BG,BLUE+BD$.
    // '+' inside quotes must not split, so scan respecting quotes.
    const parts = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === '"') inQuotes = !inQuotes;
      if (ch === '+' && !inQuotes && /^[A-Za-z]/.test(body.slice(i + 1))) {
        parts.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    parts.push(current);
    for (const part of parts) applySingle(part.trim(), col);
  };

  const applySingle = (body, col) => {
    if (!body) return;
    const args = splitArgs(body);
    const cmd = args[0].toUpperCase().replace(/[\s_-]/g, '');
    const rest = args.slice(1);

    if (cmd === 'FG' || cmd === 'BG') {
      const key = cmd.toLowerCase();
      if (rest.length === 0 || rest[0] === '') {
        style = mergeStyle(style, { [key]: null });
      } else {
        const color = parseColor(rest[0]);
        if (color === null) warn('bad-color', `Unknown colour "${rest[0]}" in $${cmd}$`, col);
        else style = mergeStyle(style, { [key]: color });
      }
      return;
    }
    if (cmd === 'RESET' || cmd === 'DEFAULT' || cmd === 'CLR') {
      style = { ...DEFAULT_STYLE };
      return;
    }
    if (Object.hasOwn(FLAG_COMMANDS, cmd)) {
      const key = FLAG_COMMANDS[cmd];
      const value = rest.length ? parseBoolArg(rest[0], !style[key]) : !style[key];
      style = mergeStyle(style, { [key]: value });
      return;
    }
    if (Object.hasOwn(ALIGN_COMMANDS, cmd)) {
      align = ALIGN_COMMANDS[cmd];
      return;
    }
    if (cmd === 'LK' || cmd === 'LINK' || cmd === 'MA' || cmd === 'BT' || cmd === 'BUTTON') {
      const label = rest[0] ?? '';
      const target = rest[1] ?? label;
      if (!label) warn('bad-link', `$${cmd}$ without a label`, col);
      pushNode(node('link', {
        text: label,
        target,
        title: rest[2] ?? null,
        kind: cmd === 'MA' ? 'menu' : (cmd === 'BT' || cmd === 'BUTTON') ? 'button' : 'link',
        style: { ...style },
      }));
      return;
    }
    if (cmd === 'SP' || cmd === 'SPRITE' || cmd === 'IM' || cmd === 'IMAGE' || cmd === 'IMG') {
      const name = rest[0] ?? '';
      if (!name) warn('bad-sprite', `$${cmd}$ without a name`, col);
      pushNode(node('sprite', {
        name,
        alt: rest[1] && Number.isNaN(Number(rest[1])) ? rest[1] : name,
        width: numericArg(rest, 1) ?? numericArg(rest, 2) ?? 16,
        height: numericArg(rest, 2) ?? numericArg(rest, 3) ?? 16,
        style: { ...style },
      }));
      return;
    }
    if (cmd === 'AN' || cmd === 'ANCHOR' || cmd === 'ID') {
      pushNode(node('anchor', { name: rest[0] ?? '', style: { ...style } }));
      return;
    }
    if (cmd === 'TX' || cmd === 'TEXT') {
      pushText(rest.join(','));
      return;
    }
    if (cmd === 'BR' || cmd === 'NL' || cmd === 'CR') {
      pushNode(node('linebreak', { style: { ...style } }));
      return;
    }
    if (cmd === 'PB' || cmd === 'PAGEBREAK') {
      pushNode(node('pagebreak', { style: { ...style } }));
      return;
    }
    if (cmd === 'TAB') {
      const count = Math.min(16, Math.max(1, Number(rest[0]) || 4));
      pushText(' '.repeat(count));
      return;
    }
    if (/^H[1-6]$/.test(cmd)) {
      // Inline heading command: embolden the rest of the run.
      style = mergeStyle(style, { bold: true });
      return;
    }
    warn('unknown-command', `Unknown DolDoc command $${body}$`, col);
    pushNode(node('unknown', { raw: `$${body}$`, command: cmd, style: { ...style } }));
  };

  const numericArg = (args, i) => {
    if (args[i] === undefined) return null;
    const n = Number(args[i]);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
  };

  let i = 0;
  let buffer = '';
  const flush = () => {
    pushText(buffer);
    buffer = '';
  };

  while (i < text.length) {
    const ch = text[i];
    const rest = text.slice(i);

    if (ch === '\\' && i + 1 < text.length && '$*`[]()\\~_<>#|'.includes(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '$' && text[i + 1] === '$') {
      buffer += '$';
      i += 2;
      continue;
    }
    if (ch === '$') {
      const end = findCommandEnd(text, i);
      if (end === -1) {
        warn('unterminated-command', 'Unterminated $-command', i + 1);
        buffer += ch;
        i++;
        continue;
      }
      flush();
      applyCommand(text.slice(i + 1, end), i + 1);
      i = end + 1;
      continue;
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        flush();
        pushNode(node('code', { text: text.slice(i + 1, end), style: { ...style } }));
        i = end + 1;
        continue;
      }
    }
    const image = rest.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/);
    if (image) {
      flush();
      pushNode(node('sprite', {
        name: image[2], alt: image[1] || image[2], width: 16, height: 16,
        title: image[3] ?? null, style: { ...style },
      }));
      i += image[0].length;
      continue;
    }
    const link = rest.match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/);
    if (link) {
      flush();
      pushNode(node('link', {
        text: link[1], target: link[2], title: link[3] ?? null,
        kind: 'link', style: { ...style },
      }));
      i += link[0].length;
      continue;
    }
    const autolink = rest.match(/^<((?:https?|ftp|mailto):[^>\s]+)>/);
    if (autolink) {
      flush();
      pushNode(node('link', {
        text: autolink[1], target: autolink[1], title: null,
        kind: 'link', style: { ...style },
      }));
      i += autolink[0].length;
      continue;
    }
    const strong = rest.match(/^(\*\*|__)(.+?)\1/);
    if (strong) {
      flush();
      const inner = parseInline(strong[2], {
        style: mergeStyle(style, { bold: true }), warnings, line: lineNo,
      });
      out.push(...inner.children);
      i += strong[0].length;
      continue;
    }
    const strike = rest.match(/^~~(.+?)~~/);
    if (strike) {
      flush();
      const inner = parseInline(strike[1], {
        style: mergeStyle(style, { strike: true }), warnings, line: lineNo,
      });
      out.push(...inner.children);
      i += strike[0].length;
      continue;
    }
    const emphasis = rest.match(/^(\*|_)([^*_]+?)\1/);
    if (emphasis && !/\s/.test(emphasis[2][0])) {
      flush();
      const inner = parseInline(emphasis[2], {
        style: mergeStyle(style, { italic: true }), warnings, line: lineNo,
      });
      out.push(...inner.children);
      i += emphasis[0].length;
      continue;
    }
    buffer += ch;
    i++;
  }
  flush();
  return { children: out, style, align };
}

/** Index of the closing '$' of a command starting at `start`, respecting quotes. */
export function findCommandEnd(text, start) {
  let inQuotes = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === '$' && !inQuotes) {
      return i;
    } else if (ch === '\n') {
      return -1;
    }
  }
  return -1;
}

const RE = {
  blank: /^\s*$/,
  fence: /^(\s*)(```+|~~~+)\s*([A-Za-z0-9_+.-]*)\s*$/,
  heading: /^(#{1,6})\s+(.*?)\s*#*\s*$/,
  dolHeading: /^\$(H[1-6]|TITLE)\$(.*)$/i,
  hr: /^\s{0,3}([-*_=])(\s*\1){2,}\s*$/,
  quote: /^\s{0,3}>\s?(.*)$/,
  listItem: /^(\s*)([-*+•]|\d{1,4}[.)])\s+(.*)$/,
  checkbox: /^\[( |x|X)\]\s+(.*)$/,
  tableRow: /^\s*\|.*\|\s*$/,
  tableSep: /^\s*\|?[\s:|-]+\|?\s*$/,
  pagebreak: /^\s*\$(PB|PAGEBREAK)\$\s*$/i,
  foldStart: /^\s*\$(TR|FOLD)(?:,([^$]*))?\$\s*$/i,
  foldEnd: /^\s*\$\/(TR|FOLD)\$\s*$|^\s*\$(TRE|FOLDE)\$\s*$/i,
  codeStart: /^\s*\$CODE(?:,([^$]*))?\$\s*$/i,
  codeEnd: /^\s*\$\/CODE\$\s*$/i,
  comment: /^\s*<!--.*-->\s*$/,
  indented: /^(?: {4}|\t)(.*)$/,
  defItem: /^:\s+(.*)$/,
};

function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c.trim()));
}

export function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '`') {
      inCode = !inCode;
      current += ch;
    } else if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function tableAlignments(separatorLine, count) {
  const cells = splitTableRow(separatorLine);
  const aligns = [];
  for (let i = 0; i < count; i++) {
    const cell = (cells[i] ?? '').trim();
    if (cell.startsWith(':') && cell.endsWith(':')) aligns.push('center');
    else if (cell.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

class BlockParser {
  constructor(lines, warnings, startLine = 1) {
    this.lines = lines;
    this.warnings = warnings;
    this.startLine = startLine;
    this.pos = 0;
    this.style = { ...DEFAULT_STYLE };
  }

  lineNo(offset = 0) {
    return this.startLine + this.pos + offset;
  }

  peek(offset = 0) {
    return this.lines[this.pos + offset];
  }

  inline(text, line = this.lineNo()) {
    const result = parseInline(text, { style: this.style, warnings: this.warnings, line });
    this.style = result.style;
    return result;
  }

  parse() {
    const children = [];
    while (this.pos < this.lines.length) {
      const line = this.peek();
      if (RE.blank.test(line) || RE.comment.test(line)) {
        this.pos++;
        continue;
      }
      const block = this.parseBlock();
      if (block) children.push(block);
    }
    return children;
  }

  parseBlock() {
    const line = this.peek();
    if (RE.fence.test(line)) return this.parseFence();
    if (RE.codeStart.test(line)) return this.parseDolCode();
    if (RE.foldStart.test(line)) return this.parseFold();
    if (RE.pagebreak.test(line)) {
      this.pos++;
      return node('pagebreak', { line: this.lineNo(-1) });
    }
    const dolHeading = line.match(RE.dolHeading);
    if (dolHeading) {
      this.pos++;
      const level = dolHeading[1].toUpperCase() === 'TITLE' ? 1 : Number(dolHeading[1][1]);
      return this.makeHeading(level, dolHeading[2].trim());
    }
    const heading = line.match(RE.heading);
    if (heading) {
      this.pos++;
      return this.makeHeading(heading[1].length, heading[2]);
    }
    if (RE.hr.test(line)) {
      this.pos++;
      return node('hr', { line: this.lineNo(-1) });
    }
    if (this.isTableStart()) return this.parseTable();
    if (RE.quote.test(line)) return this.parseQuote();
    if (RE.listItem.test(line)) return this.parseList();
    if (RE.indented.test(line)) return this.parseIndentedCode();
    const spriteOnly = line.trim().match(/^\$(SP|SPRITE|IM|IMAGE|IMG),/i)
      || line.trim().match(/^!\[[^\]]*\]\([^)]+\)$/);
    if (spriteOnly && findCommandEnd(line.trim(), 0) === line.trim().length - 1 || /^!\[[^\]]*\]\([^)]+\)$/.test(line.trim())) {
      this.pos++;
      const { children } = this.inline(line.trim());
      const sprite = children.find((c) => c.type === 'sprite');
      if (sprite && children.length === 1) {
        return node('sprite', { ...sprite, line: this.lineNo(-1) });
      }
    }
    if (this.isDefinitionStart()) return this.parseDefinitionList();
    return this.parseParagraph();
  }

  makeHeading(level, text) {
    const saved = this.style;
    this.style = { ...DEFAULT_STYLE };
    const { children } = this.inline(text);
    this.style = saved;
    return node('heading', { level, children, line: this.lineNo(-1) });
  }

  parseFence() {
    const [, , marker, lang] = this.peek().match(RE.fence);
    const startLine = this.lineNo();
    this.pos++;
    const body = [];
    const close = new RegExp(`^\\s*${marker[0] === '`' ? '```+' : '~~~+'}\\s*$`);
    while (this.pos < this.lines.length && !close.test(this.peek())) {
      body.push(this.peek());
      this.pos++;
    }
    if (this.pos >= this.lines.length) {
      this.warnings.push({ code: 'unclosed-fence', message: 'Unclosed code fence', line: startLine, col: 1 });
    } else {
      this.pos++;
    }
    return node('code', { lang: lang || 'text', text: body.join('\n'), line: startLine });
  }

  parseDolCode() {
    const match = this.peek().match(RE.codeStart);
    const startLine = this.lineNo();
    const args = match[1] ? splitArgs(match[1]) : [];
    this.pos++;
    const body = [];
    while (this.pos < this.lines.length && !RE.codeEnd.test(this.peek())) {
      body.push(this.peek());
      this.pos++;
    }
    if (this.pos >= this.lines.length) {
      this.warnings.push({ code: 'unclosed-code', message: 'Unclosed $CODE$ block', line: startLine, col: 1 });
    } else {
      this.pos++;
    }
    return node('code', { lang: args[0] || 'pawlang', text: body.join('\n'), line: startLine });
  }

  parseIndentedCode() {
    const startLine = this.lineNo();
    const body = [];
    while (this.pos < this.lines.length) {
      const match = this.peek().match(RE.indented);
      if (match) {
        body.push(match[1]);
        this.pos++;
      } else if (RE.blank.test(this.peek()) && RE.indented.test(this.peek(1) ?? '')) {
        body.push('');
        this.pos++;
      } else {
        break;
      }
    }
    return node('code', { lang: 'text', text: body.join('\n'), line: startLine });
  }

  parseFold() {
    const match = this.peek().match(RE.foldStart);
    const startLine = this.lineNo();
    const args = match[2] ? splitArgs(match[2]) : [];
    const title = args[0] || 'Details';
    const expanded = parseBoolArg(args[1], false);
    this.pos++;
    const inner = [];
    let depth = 1;
    while (this.pos < this.lines.length) {
      const line = this.peek();
      if (RE.foldStart.test(line)) depth++;
      if (RE.foldEnd.test(line)) {
        depth--;
        if (depth === 0) {
          this.pos++;
          break;
        }
      }
      inner.push(line);
      this.pos++;
    }
    if (depth !== 0) {
      this.warnings.push({ code: 'unclosed-fold', message: 'Unclosed fold', line: startLine, col: 1 });
    }
    const sub = new BlockParser(inner, this.warnings, startLine + 1);
    sub.style = this.style;
    const children = sub.parse();
    this.style = sub.style;
    return node('fold', { title, expanded, children, line: startLine });
  }

  isTableStart() {
    const line = this.peek();
    const next = this.peek(1);
    if (!line || !next || !line.includes('|')) return false;
    return isTableSeparator(next) && splitTableRow(line).length === splitTableRow(next).length;
  }

  parseTable() {
    const startLine = this.lineNo();
    const headerCells = splitTableRow(this.peek());
    const aligns = tableAlignments(this.peek(1), headerCells.length);
    this.pos += 2;
    const saved = this.style;
    const parseCells = (cells) => cells.map((cell) => {
      this.style = { ...DEFAULT_STYLE };
      return this.inline(cell).children;
    });
    const header = parseCells(headerCells);
    const rows = [];
    while (this.pos < this.lines.length && this.peek().includes('|') && !RE.blank.test(this.peek())) {
      let cells = splitTableRow(this.peek());
      if (cells.length < headerCells.length) {
        cells = cells.concat(Array(headerCells.length - cells.length).fill(''));
      } else if (cells.length > headerCells.length) {
        this.warnings.push({
          code: 'table-width', message: 'Table row has too many cells', line: this.lineNo(), col: 1,
        });
        cells = cells.slice(0, headerCells.length);
      }
      rows.push(parseCells(cells));
      this.pos++;
    }
    this.style = saved;
    return node('table', { header, rows, aligns, line: startLine });
  }

  parseQuote() {
    const startLine = this.lineNo();
    const inner = [];
    while (this.pos < this.lines.length) {
      const match = this.peek().match(RE.quote);
      if (match) {
        inner.push(match[1]);
        this.pos++;
      } else if (!RE.blank.test(this.peek()) && inner.length && !this.startsBlock(this.peek())) {
        inner.push(this.peek());
        this.pos++;
      } else {
        break;
      }
    }
    const sub = new BlockParser(inner, this.warnings, startLine);
    sub.style = this.style;
    const children = sub.parse();
    this.style = sub.style;
    return node('quote', { children, line: startLine });
  }

  startsBlock(line) {
    return RE.fence.test(line) || RE.heading.test(line) || RE.hr.test(line)
      || RE.listItem.test(line) || RE.quote.test(line) || RE.pagebreak.test(line)
      || RE.foldStart.test(line) || RE.dolHeading.test(line);
  }

  parseList() {
    const startLine = this.lineNo();
    const first = this.peek().match(RE.listItem);
    const baseIndent = first[1].replace(/\t/g, '  ').length;
    const ordered = /^\d/.test(first[2]);
    const start = ordered ? Number.parseInt(first[2], 10) : null;
    const items = [];

    while (this.pos < this.lines.length) {
      const line = this.peek();
      if (RE.blank.test(line)) {
        // A blank line ends the list unless another item of this list follows.
        let look = this.pos + 1;
        while (look < this.lines.length && RE.blank.test(this.lines[look])) look++;
        const next = this.lines[look]?.match(RE.listItem);
        if (next && next[1].replace(/\t/g, '  ').length >= baseIndent) {
          this.pos = look;
          continue;
        }
        break;
      }
      const match = line.match(RE.listItem);
      if (!match) break;
      const indent = match[1].replace(/\t/g, '  ').length;
      if (indent < baseIndent) break;
      if (indent > baseIndent) {
        // Nested list belongs to the previous item.
        const nested = this.parseList();
        const parent = items[items.length - 1];
        if (parent) parent.children.push(nested);
        else items.push(node('listItem', { children: [nested], checked: null }));
        continue;
      }
      if (/^\d/.test(match[2]) !== ordered) break;
      this.pos++;
      let text = match[3];
      let checked = null;
      const box = text.match(RE.checkbox);
      if (box) {
        checked = box[1].toLowerCase() === 'x';
        text = box[2];
      }
      // Continuation lines indented past the marker belong to this item.
      const continuation = [];
      while (this.pos < this.lines.length) {
        const nextLine = this.peek();
        if (RE.blank.test(nextLine)) break;
        const nextItem = nextLine.match(RE.listItem);
        const nextIndent = nextLine.match(/^\s*/)[0].replace(/\t/g, '  ').length;
        if (nextItem && nextIndent <= baseIndent) break;
        if (nextItem && nextIndent > baseIndent) break;
        if (nextIndent > baseIndent) {
          continuation.push(nextLine.trim());
          this.pos++;
        } else {
          break;
        }
      }
      const fullText = [text, ...continuation].join(' ');
      const { children } = this.inline(fullText);
      items.push(node('listItem', { children, checked, line: this.lineNo(-1) }));
    }
    return node('list', { ordered, start, items, line: startLine });
  }

  isDefinitionStart() {
    const line = this.peek();
    const next = this.peek(1);
    return Boolean(line && next && !RE.blank.test(line) && RE.defItem.test(next)
      && !this.startsBlock(line));
  }

  parseDefinitionList() {
    const startLine = this.lineNo();
    const items = [];
    while (this.pos < this.lines.length && this.isDefinitionStart()) {
      const term = this.inline(this.peek().trim()).children;
      this.pos++;
      const definitions = [];
      while (this.pos < this.lines.length && RE.defItem.test(this.peek())) {
        const text = this.peek().match(RE.defItem)[1];
        definitions.push(this.inline(text).children);
        this.pos++;
      }
      items.push(node('definition', { term, definitions }));
      while (this.pos < this.lines.length && RE.blank.test(this.peek())) this.pos++;
    }
    return node('definitionList', { items, line: startLine });
  }

  parseParagraph() {
    const startLine = this.lineNo();
    const collected = [];
    // Setext heading: one text line underlined by === or ---.
    const next = this.peek(1);
    if (next && /^\s*=+\s*$/.test(next)) {
      const text = this.peek().trim();
      this.pos += 2;
      return this.makeHeading(1, text);
    }
    if (next && /^\s*-{2,}\s*$/.test(next) && !RE.listItem.test(this.peek())) {
      const text = this.peek().trim();
      this.pos += 2;
      return this.makeHeading(2, text);
    }
    while (this.pos < this.lines.length) {
      const line = this.peek();
      if (RE.blank.test(line) || RE.comment.test(line)) break;
      if (collected.length && (this.startsBlock(line) || this.isTableStart())) break;
      if (collected.length && RE.foldEnd.test(line)) break;
      collected.push(line);
      this.pos++;
    }
    const children = [];
    let align = null;
    collected.forEach((rawLine, idx) => {
      const hardBreak = / {2,}$/.test(rawLine);
      const result = this.inline(rawLine.trim());
      if (result.align) align = result.align;
      if (idx > 0 && children.length) {
        const prev = collected[idx - 1];
        if (/ {2,}$/.test(prev)) {
          children.push(node('linebreak', { style: { ...this.style } }));
        } else {
          children.push(node('text', { text: ' ', style: { ...this.style } }));
        }
      }
      children.push(...result.children);
      void hardBreak;
    });
    // A paragraph that is only a pagebreak command becomes a block pagebreak.
    if (children.length === 1 && children[0].type === 'pagebreak') {
      return node('pagebreak', { line: startLine });
    }
    return node('paragraph', { children: mergeInline(children), align, line: startLine });
  }
}

/** Merge neighbouring text inlines that share a style. */
export function mergeInline(children) {
  const out = [];
  for (const child of children) {
    const last = out[out.length - 1];
    if (child.type === 'text' && last?.type === 'text' && styleEquals(last.style, child.style)) {
      last.text += child.text;
    } else if (child.type !== 'text' || child.text !== '') {
      out.push(child);
    }
  }
  return out;
}

/** Parse a DolDoc source string into a document AST. */
export function parseDolDoc(source, options = {}) {
  nextId = 1;
  const warnings = [];
  const text = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const lines = text.split('\n');
  const parser = new BlockParser(lines, warnings, 1);
  const children = parser.parse();
  const firstHeading = children.find((b) => b.type === 'heading');
  return {
    type: 'document',
    id: 0,
    children,
    warnings,
    meta: {
      title: options.title ?? (firstHeading ? inlineText(firstHeading.children) : null),
      sourceLines: lines.length,
      format: 'doldoc',
      version: 1,
    },
  };
}

export function inlineText(children = []) {
  let out = '';
  for (const child of children) {
    if (child.type === 'text' || child.type === 'code' || child.type === 'link') out += child.text;
    else if (child.type === 'sprite') out += child.alt ?? child.name;
    else if (child.type === 'linebreak') out += '\n';
    else if (child.children) out += inlineText(child.children);
  }
  return out;
}

export function blockText(block) {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return inlineText(block.children);
    case 'code':
      return block.text;
    case 'hr':
      return '---';
    case 'pagebreak':
      return '\f';
    case 'sprite':
      return `[sprite: ${block.alt ?? block.name}]`;
    case 'quote':
    case 'fold':
      return block.children.map(blockText).join('\n\n');
    case 'list':
      return block.items.map((item, i) => {
        const marker = block.ordered ? `${(block.start ?? 1) + i}.` : '-';
        const box = item.checked === null || item.checked === undefined
          ? '' : item.checked ? '[x] ' : '[ ] ';
        const nested = item.children.filter((c) => c.type === 'list').map(blockText);
        const own = inlineText(item.children.filter((c) => c.type !== 'list'));
        return [`${marker} ${box}${own}`, ...nested.map((n) => n.split('\n').map((l) => `  ${l}`).join('\n'))].join('\n');
      }).join('\n');
    case 'table': {
      const row = (cells) => cells.map((c) => inlineText(c)).join(' | ');
      return [row(block.header), ...block.rows.map(row)].join('\n');
    }
    case 'definitionList':
      return block.items.map((item) => [
        inlineText(item.term),
        ...item.definitions.map((d) => `: ${inlineText(d)}`),
      ].join('\n')).join('\n');
    default:
      return block.children ? block.children.map(blockText).join('\n\n') : '';
  }
}

export function documentText(doc) {
  return doc.children.map(blockText).join('\n\n');
}

/** Depth-first walk over every node (blocks and inlines). Return false to prune. */
export function walk(nodeOrDoc, visitor, parent = null) {
  const visit = (current, par) => {
    if (!current || typeof current !== 'object') return;
    if (visitor(current, par) === false) return;
    if (Array.isArray(current.children)) {
      for (const child of current.children) visit(child, current);
    }
    if (current.type === 'list') {
      for (const item of current.items) visit(item, current);
    }
    if (current.type === 'table') {
      for (const cell of current.header) cell.forEach((c) => visit(c, current));
      for (const row of current.rows) row.forEach((cell) => cell.forEach((c) => visit(c, current)));
    }
    if (current.type === 'definitionList') {
      for (const item of current.items) {
        item.term.forEach((c) => visit(c, current));
        item.definitions.forEach((d) => d.forEach((c) => visit(c, current)));
      }
    }
  };
  visit(nodeOrDoc, parent);
}

export function findLinks(doc) {
  const links = [];
  walk(doc, (n) => {
    if (n.type === 'link') links.push(n);
  });
  return links;
}

export function findAnchors(doc) {
  const anchors = [];
  walk(doc, (n) => {
    if (n.type === 'anchor') anchors.push(n);
  });
  return anchors;
}

export function findSprites(doc) {
  const sprites = [];
  walk(doc, (n) => {
    if (n.type === 'sprite') sprites.push(n);
  });
  return sprites;
}

/** Heading outline: [{level, text, line, anchor}] with generated anchors. */
export function outline(doc) {
  const seen = new Map();
  const result = [];
  walk(doc, (n) => {
    if (n.type !== 'heading') return;
    const text = inlineText(n.children);
    let anchor = slugify(text);
    const count = seen.get(anchor) ?? 0;
    seen.set(anchor, count + 1);
    if (count > 0) anchor = `${anchor}-${count}`;
    result.push({ level: n.level, text, line: n.line ?? null, anchor });
  });
  return result;
}

export function slugify(text) {
  const slug = String(text).toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

export function wordCount(doc) {
  const text = documentText(doc);
  const words = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return words ? words.length : 0;
}

export function readingTimeMinutes(doc, wordsPerMinute = 200) {
  return Math.max(1, Math.ceil(wordCount(doc) / Math.max(1, wordsPerMinute)));
}

export { makeStyle };
