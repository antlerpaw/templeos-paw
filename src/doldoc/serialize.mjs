// Export / import: DolDoc source (round-trippable), Markdown, plain text,
// JSON AST, full HTML document, and a small HTML importer for the subset
// of markup render-html.mjs emits (plus common hand-written equivalents).

import { DEFAULT_STYLE, makeStyle } from './colors.mjs';
import { escapeHtml, renderHtmlDocument } from './render-html.mjs';
import { documentText, inlineText, parseDolDoc } from './parser.mjs';

function escapeDolDocText(text) {
  return String(text).replace(/\$/g, '$$');
}

function quoteArg(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const FLAG_TO_COMMAND = [
  ['bold', 'BD'], ['italic', 'IT'], ['underline', 'UL'], ['highlight', 'HL'],
  ['strike', 'ST'], ['blink', 'BL'], ['reverse', 'RV'],
];

/** Emit $-commands that move from style `from` to style `to`. */
export function styleTransition(from, to) {
  const a = from ?? DEFAULT_STYLE;
  const b = to ?? DEFAULT_STYLE;
  const commands = [];
  if (a.fg !== b.fg) commands.push(b.fg ? `$FG,${b.fg}$` : '$FG$');
  if (a.bg !== b.bg) commands.push(b.bg ? `$BG,${b.bg}$` : '$BG$');
  for (const [key, cmd] of FLAG_TO_COMMAND) {
    if (a[key] !== b[key]) commands.push(`$${cmd},${b[key] ? 'ON' : 'OFF'}$`);
  }
  return commands.join('');
}

export function inlineToDolDoc(children = [], state = { style: { ...DEFAULT_STYLE } }) {
  let out = '';
  for (const child of children) {
    const style = child.style ?? DEFAULT_STYLE;
    if (child.type === 'text') {
      out += styleTransition(state.style, style);
      state.style = { ...style };
      out += escapeDolDocText(child.text);
    } else if (child.type === 'code') {
      out += `\`${child.text.replace(/`/g, '\\`')}\``;
    } else if (child.type === 'link') {
      const cmd = child.kind === 'button' ? 'BT' : child.kind === 'menu' ? 'MA' : 'LK';
      const title = child.title ? `,${quoteArg(child.title)}` : '';
      out += `$${cmd},${quoteArg(child.text)},${quoteArg(child.target)}${title}$`;
    } else if (child.type === 'sprite') {
      const alt = child.alt && child.alt !== child.name ? `,${quoteArg(child.alt)}` : '';
      out += `$SP,${quoteArg(child.name)}${alt}$`;
    } else if (child.type === 'anchor') {
      out += `$AN,${quoteArg(child.name)}$`;
    } else if (child.type === 'linebreak') {
      out += '$BR$';
    } else if (child.type === 'pagebreak') {
      out += '$PB$';
    } else if (child.type === 'unknown') {
      out += child.raw;
    } else if (child.children) {
      out += inlineToDolDoc(child.children, state);
    }
  }
  return out;
}

function listToDolDoc(list, depth) {
  const lines = [];
  list.items.forEach((item, index) => {
    const marker = list.ordered ? `${(list.start ?? 1) + index}.` : '-';
    const box = item.checked === null || item.checked === undefined
      ? '' : item.checked ? '[x] ' : '[ ] ';
    const own = item.children.filter((c) => c.type !== 'list');
    lines.push(`${'  '.repeat(depth)}${marker} ${box}${inlineToDolDoc(own)}`);
    for (const child of item.children.filter((c) => c.type === 'list')) {
      lines.push(listToDolDoc(child, depth + 1));
    }
  });
  return lines.join('\n');
}

function tableToDolDoc(block) {
  const row = (cells) => `| ${cells.map((c) => inlineToDolDoc(c).replace(/\|/g, '\\|')).join(' | ')} |`;
  const separator = `| ${block.header.map((_, col) => {
    const align = block.aligns?.[col] ?? 'left';
    return align === 'center' ? ':---:' : align === 'right' ? '---:' : '---';
  }).join(' | ')} |`;
  return [row(block.header), separator, ...block.rows.map(row)].join('\n');
}

export function blockToDolDoc(block) {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level)} ${inlineToDolDoc(block.children)}`;
    case 'paragraph': {
      const align = block.align && block.align !== 'left'
        ? `$${{ center: 'CE', right: 'RJ', justify: 'JU' }[block.align]}$` : '';
      const body = inlineToDolDoc(block.children);
      return align + body + (body.endsWith('$') ? '' : '$RESET$');
    }
    case 'list':
      return listToDolDoc(block, 0);
    case 'table':
      return tableToDolDoc(block);
    case 'code':
      return `\`\`\`${block.lang ?? ''}\n${block.text}\n\`\`\``;
    case 'quote':
      return block.children.map(blockToDolDoc).join('\n\n')
        .split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
    case 'hr':
      return '---';
    case 'pagebreak':
      return '$PB$';
    case 'sprite':
      return inlineToDolDoc([{ ...block, type: 'sprite' }]);
    case 'fold': {
      const inner = block.children.map(blockToDolDoc).join('\n\n');
      const expanded = block.expanded ? ',ON' : '';
      return `$TR,${quoteArg(block.title)}${expanded}$\n${inner}\n$/TR$`;
    }
    case 'definitionList':
      return block.items.map((item) => [
        inlineToDolDoc(item.term),
        ...item.definitions.map((d) => `: ${inlineToDolDoc(d)}`),
      ].join('\n')).join('\n\n');
    default:
      return inlineText(block.children ?? []);
  }
}

/** Serialise back to DolDoc source; parseDolDoc(toDolDoc(doc)) round-trips. */
export function toDolDoc(doc) {
  return `${doc.children.map(blockToDolDoc).join('\n\n')}\n`;
}

// ---- Markdown -----------------------------------------------------------

export function inlineToMarkdown(children = []) {
  return children.map((child) => {
    switch (child.type) {
      case 'text': {
        let text = child.text.replace(/([\\`*_[\]])/g, '\\$1');
        if (child.style?.bold && child.style?.italic) text = `***${text}***`;
        else if (child.style?.bold) text = `**${text}**`;
        else if (child.style?.italic) text = `*${text}*`;
        if (child.style?.strike) text = `~~${text}~~`;
        return text;
      }
      case 'code':
        return `\`${child.text}\``;
      case 'link': {
        const title = child.title ? ` "${child.title}"` : '';
        return `[${child.text}](${child.target}${title})`;
      }
      case 'sprite':
        return `![${child.alt ?? child.name}](${child.name})`;
      case 'anchor':
        return `<a id="${escapeHtml(child.name)}"></a>`;
      case 'linebreak':
        return '  \n';
      case 'pagebreak':
        return '\n\n---\n';
      default:
        return child.children ? inlineToMarkdown(child.children) : '';
    }
  }).join('');
}

function listToMarkdown(list, depth) {
  const lines = [];
  list.items.forEach((item, index) => {
    const marker = list.ordered ? `${(list.start ?? 1) + index}.` : '-';
    const box = item.checked === null || item.checked === undefined
      ? '' : item.checked ? '[x] ' : '[ ] ';
    const own = item.children.filter((c) => c.type !== 'list');
    lines.push(`${'  '.repeat(depth)}${marker} ${box}${inlineToMarkdown(own)}`);
    for (const child of item.children.filter((c) => c.type === 'list')) {
      lines.push(listToMarkdown(child, depth + 1));
    }
  });
  return lines.join('\n');
}

export function blockToMarkdown(block) {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level)} ${inlineToMarkdown(block.children)}`;
    case 'paragraph':
      return inlineToMarkdown(block.children);
    case 'list':
      return listToMarkdown(block, 0);
    case 'table': {
      const row = (cells) => `| ${cells.map((c) => inlineToMarkdown(c).replace(/\|/g, '\\|')).join(' | ')} |`;
      const separator = `| ${block.header.map((_, col) => {
        const align = block.aligns?.[col] ?? 'left';
        return align === 'center' ? ':---:' : align === 'right' ? '---:' : '---';
      }).join(' | ')} |`;
      return [row(block.header), separator, ...block.rows.map(row)].join('\n');
    }
    case 'code':
      return `\`\`\`${block.lang ?? ''}\n${block.text}\n\`\`\``;
    case 'quote':
      return block.children.map(blockToMarkdown).join('\n\n')
        .split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
    case 'hr':
      return '---';
    case 'pagebreak':
      return '---';
    case 'sprite':
      return `![${block.alt ?? block.name}](${block.name})`;
    case 'fold':
      return `<details${block.expanded ? ' open' : ''}>\n<summary>${escapeHtml(block.title)}</summary>\n\n`
        + `${block.children.map(blockToMarkdown).join('\n\n')}\n\n</details>`;
    case 'definitionList':
      return block.items.map((item) => [
        inlineToMarkdown(item.term),
        ...item.definitions.map((d) => `: ${inlineToMarkdown(d)}`),
      ].join('\n')).join('\n\n');
    default:
      return inlineText(block.children ?? []);
  }
}

export function toMarkdown(doc) {
  return `${doc.children.map(blockToMarkdown).join('\n\n')}\n`;
}

export function toPlainText(doc) {
  return `${documentText(doc)}\n`;
}

// ---- JSON ---------------------------------------------------------------

const BLOCK_TYPES = new Set([
  'heading', 'paragraph', 'list', 'table', 'code', 'quote', 'hr', 'sprite',
  'pagebreak', 'fold', 'definitionList',
]);
const INLINE_TYPES = new Set([
  'text', 'link', 'sprite', 'code', 'anchor', 'linebreak', 'pagebreak', 'unknown',
]);

function stripIds(value) {
  if (Array.isArray(value)) return value.map(stripIds);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'id' || key === 'warnings') continue;
      out[key] = stripIds(entry);
    }
    return out;
  }
  return value;
}

export function toJSON(doc, { pretty = true } = {}) {
  const payload = {
    format: 'doldoc-ast',
    version: 1,
    meta: doc.meta ?? {},
    children: stripIds(doc.children),
  };
  return pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload);
}

function reviveInline(node, path) {
  if (!node || typeof node !== 'object' || !INLINE_TYPES.has(node.type)) {
    throw new TypeError(`Invalid inline node at ${path}: ${JSON.stringify(node?.type)}`);
  }
  const revived = { ...node, style: makeStyle(node.style ?? {}) };
  if ((node.type === 'text' || node.type === 'code' || node.type === 'link')
    && typeof node.text !== 'string') {
    throw new TypeError(`Inline ${node.type} at ${path} needs a text string`);
  }
  if (node.type === 'link' && typeof node.target !== 'string') {
    throw new TypeError(`Link at ${path} needs a target string`);
  }
  return revived;
}

function reviveInlines(list, path) {
  if (!Array.isArray(list)) throw new TypeError(`Expected inline array at ${path}`);
  return list.map((node, i) => reviveInline(node, `${path}[${i}]`));
}

function reviveBlock(block, path) {
  if (!block || typeof block !== 'object' || !BLOCK_TYPES.has(block.type)) {
    throw new TypeError(`Invalid block at ${path}: ${JSON.stringify(block?.type)}`);
  }
  const revived = { ...block };
  switch (block.type) {
    case 'heading':
      revived.level = Math.min(6, Math.max(1, Math.trunc(block.level) || 1));
      revived.children = reviveInlines(block.children ?? [], `${path}.children`);
      break;
    case 'paragraph':
      revived.children = reviveInlines(block.children ?? [], `${path}.children`);
      break;
    case 'list':
      if (!Array.isArray(block.items)) throw new TypeError(`List at ${path} needs items`);
      revived.items = block.items.map((item, i) => ({
        type: 'listItem',
        checked: item.checked ?? null,
        children: (item.children ?? []).map((child, j) => (child.type === 'list'
          ? reviveBlock(child, `${path}.items[${i}].children[${j}]`)
          : reviveInline(child, `${path}.items[${i}].children[${j}]`))),
      }));
      break;
    case 'table':
      revived.header = (block.header ?? []).map((cell, i) => reviveInlines(cell, `${path}.header[${i}]`));
      revived.rows = (block.rows ?? []).map((row, r) => row.map(
        (cell, c) => reviveInlines(cell, `${path}.rows[${r}][${c}]`),
      ));
      revived.aligns = block.aligns ?? revived.header.map(() => 'left');
      break;
    case 'code':
      revived.text = String(block.text ?? '');
      revived.lang = String(block.lang ?? 'text');
      break;
    case 'quote':
    case 'fold':
      revived.children = (block.children ?? []).map(
        (child, i) => reviveBlock(child, `${path}.children[${i}]`),
      );
      if (block.type === 'fold') {
        revived.title = String(block.title ?? 'Details');
        revived.expanded = Boolean(block.expanded);
      }
      break;
    case 'definitionList':
      revived.items = (block.items ?? []).map((item, i) => ({
        type: 'definition',
        term: reviveInlines(item.term ?? [], `${path}.items[${i}].term`),
        definitions: (item.definitions ?? []).map(
          (d, j) => reviveInlines(d, `${path}.items[${i}].definitions[${j}]`),
        ),
      }));
      break;
    default:
      break;
  }
  return revived;
}

export function fromJSON(json) {
  const payload = typeof json === 'string' ? JSON.parse(json) : json;
  if (!payload || payload.format !== 'doldoc-ast' || !Array.isArray(payload.children)) {
    throw new TypeError('Not a doldoc-ast JSON payload');
  }
  return {
    type: 'document',
    id: 0,
    children: payload.children.map((block, i) => reviveBlock(block, `children[${i}]`)),
    warnings: [],
    meta: { ...(payload.meta ?? {}), format: 'doldoc', version: payload.version ?? 1 },
  };
}

// ---- HTML import ----------------------------------------------------------

const ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»',
});

export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body) => {
    if (body.startsWith('#x')) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(Number(body.slice(1)));
    return ENTITIES[body] ?? whole;
  });
}

function parseAttributes(source) {
  const attrs = {};
  const pattern = /([a-zA-Z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

/** Tokenize HTML into {tag, attrs, closing} and {text} tokens. */
export function tokenizeHtml(html) {
  const tokens = [];
  const pattern = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*\/?>|[^<]+/g;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const raw = match[0];
    if (raw.startsWith('<!--') || /^<!DOCTYPE/i.test(raw)) continue;
    if (match[1]) {
      tokens.push({
        tag: match[1].toLowerCase(),
        attrs: parseAttributes(match[2] ?? ''),
        closing: raw.startsWith('</'),
        selfClosing: raw.endsWith('/>'),
      });
    } else {
      tokens.push({ text: decodeEntities(raw) });
    }
  }
  return tokens;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);

/** Build a tiny DOM-ish tree: {tag, attrs, children} with text leaves. */
export function parseHtmlTree(html) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  for (const token of tokenizeHtml(html)) {
    const top = stack[stack.length - 1];
    if (token.text !== undefined) {
      top.children.push({ tag: '#text', text: token.text, children: [] });
    } else if (token.closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === token.tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const element = { tag: token.tag, attrs: token.attrs, children: [] };
      top.children.push(element);
      if (!token.selfClosing && !VOID_TAGS.has(token.tag)) stack.push(element);
    }
  }
  return root;
}

function htmlText(element) {
  if (element.tag === '#text') return element.text;
  return element.children.map(htmlText).join('');
}

function htmlInlines(element, style = {}) {
  const out = [];
  for (const child of element.children) {
    if (child.tag === '#text') {
      const text = child.text.replace(/\s+/g, ' ');
      if (text) out.push({ type: 'text', text, style: makeStyle(style) });
    } else if (child.tag === 'strong' || child.tag === 'b') {
      out.push(...htmlInlines(child, { ...style, bold: true }));
    } else if (child.tag === 'em' || child.tag === 'i') {
      out.push(...htmlInlines(child, { ...style, italic: true }));
    } else if (child.tag === 'u') {
      out.push(...htmlInlines(child, { ...style, underline: true }));
    } else if (child.tag === 's' || child.tag === 'del' || child.tag === 'strike') {
      out.push(...htmlInlines(child, { ...style, strike: true }));
    } else if (child.tag === 'code') {
      out.push({ type: 'code', text: htmlText(child), style: makeStyle(style) });
    } else if (child.tag === 'a') {
      if (child.attrs.id && !htmlText(child).trim()) {
        out.push({ type: 'anchor', name: child.attrs.id, style: makeStyle(style) });
      } else {
        out.push({
          type: 'link',
          text: htmlText(child).replace(/\s+/g, ' ').trim(),
          target: child.attrs.href ?? '#',
          title: child.attrs.title ?? null,
          kind: 'link',
          style: makeStyle(style),
        });
      }
    } else if (child.tag === 'img') {
      out.push({
        type: 'sprite',
        name: child.attrs.src ?? '',
        alt: child.attrs.alt ?? child.attrs.src ?? '',
        width: Number(child.attrs.width) || 16,
        height: Number(child.attrs.height) || 16,
        style: makeStyle(style),
      });
    } else if (child.tag === 'br') {
      out.push({ type: 'linebreak', style: makeStyle(style) });
    } else if (child.tag === 'span') {
      out.push(...htmlInlines(child, styleFromClasses(child.attrs.class, style)));
    } else {
      out.push(...htmlInlines(child, style));
    }
  }
  return out;
}

function styleFromClasses(classAttr, base = {}) {
  const style = { ...base };
  for (const cls of String(classAttr ?? '').split(/\s+/)) {
    if (cls.startsWith('fg-')) style.fg = cls.slice(3).toUpperCase();
    else if (cls.startsWith('bg-')) style.bg = cls.slice(3).toUpperCase();
    else if (['bold', 'italic', 'underline', 'highlight', 'blink', 'strike'].includes(cls)) {
      style[cls] = true;
    }
  }
  return style;
}

function htmlBlocks(element) {
  const blocks = [];
  for (const child of element.children) {
    if (child.tag === '#text') {
      if (child.text.trim()) {
        blocks.push({
          type: 'paragraph',
          children: [{ type: 'text', text: child.text.trim(), style: makeStyle() }],
          align: null,
        });
      }
      continue;
    }
    const heading = child.tag.match(/^h([1-6])$/);
    if (heading) {
      blocks.push({ type: 'heading', level: Number(heading[1]), children: htmlInlines(child) });
    } else if (child.tag === 'p') {
      blocks.push({ type: 'paragraph', children: htmlInlines(child), align: null });
    } else if (child.tag === 'ul' || child.tag === 'ol') {
      blocks.push(htmlList(child));
    } else if (child.tag === 'table') {
      blocks.push(htmlTable(child));
    } else if (child.tag === 'pre') {
      const code = child.children.find((c) => c.tag === 'code');
      const langClass = code?.attrs.class?.match(/language-([\w-]+)/);
      blocks.push({
        type: 'code',
        lang: langClass ? langClass[1] : 'text',
        text: htmlText(child).replace(/\n$/, ''),
      });
    } else if (child.tag === 'blockquote') {
      blocks.push({ type: 'quote', children: htmlBlocks(child) });
    } else if (child.tag === 'hr') {
      const isPage = (child.attrs.class ?? '').includes('pagebreak');
      blocks.push({ type: isPage ? 'pagebreak' : 'hr' });
    } else if (child.tag === 'details') {
      const summary = child.children.find((c) => c.tag === 'summary');
      const rest = { ...child, children: child.children.filter((c) => c !== summary) };
      blocks.push({
        type: 'fold',
        title: summary ? htmlText(summary).trim() : 'Details',
        expanded: 'open' in child.attrs,
        children: htmlBlocks(rest),
      });
    } else if (child.tag === 'figure') {
      const img = findDescendant(child, 'img');
      if (img) {
        blocks.push({
          type: 'sprite',
          name: img.attrs.src ?? '',
          alt: img.attrs.alt ?? '',
          width: Number(img.attrs.width) || 16,
          height: Number(img.attrs.height) || 16,
        });
      }
    } else if (child.tag === 'dl') {
      blocks.push(htmlDefinitionList(child));
    } else if (['html', 'body', 'article', 'main', 'section', 'div'].includes(child.tag)) {
      if ((child.attrs.class ?? '').includes('doldoc-code')) {
        const pre = findDescendant(child, 'pre');
        if (pre) blocks.push(...htmlBlocks({ children: [pre] }));
      } else {
        blocks.push(...htmlBlocks(child));
      }
    }
    // head/style/script/title and friends are ignored on import.
  }
  return blocks;
}

function findDescendant(element, tag) {
  for (const child of element.children) {
    if (child.tag === tag) return child;
    const found = findDescendant(child, tag);
    if (found) return found;
  }
  return null;
}

function htmlList(element) {
  const items = element.children.filter((c) => c.tag === 'li').map((li) => {
    const nested = li.children.filter((c) => c.tag === 'ul' || c.tag === 'ol');
    const own = { ...li, children: li.children.filter((c) => c.tag !== 'ul' && c.tag !== 'ol') };
    const checkbox = findDescendant(li, 'input');
    return {
      type: 'listItem',
      checked: checkbox ? 'checked' in checkbox.attrs : null,
      children: [
        ...htmlInlines(own).filter((n) => !(n.type === 'text' && !n.text.trim() && nested.length)),
        ...nested.map(htmlList),
      ],
    };
  });
  return {
    type: 'list',
    ordered: element.tag === 'ol',
    start: element.tag === 'ol' ? Number(element.attrs.start) || 1 : null,
    items,
  };
}

function htmlTable(element) {
  const rows = [];
  const collect = (el) => {
    for (const child of el.children) {
      if (child.tag === 'tr') rows.push(child);
      else collect(child);
    }
  };
  collect(element);
  const cellInlines = (tr) => tr.children
    .filter((c) => c.tag === 'th' || c.tag === 'td')
    .map((cell) => htmlInlines(cell));
  const [first, ...rest] = rows;
  return {
    type: 'table',
    header: first ? cellInlines(first) : [],
    rows: rest.map(cellInlines),
    aligns: first ? cellInlines(first).map(() => 'left') : [],
  };
}

function htmlDefinitionList(element) {
  const items = [];
  let current = null;
  for (const child of element.children) {
    if (child.tag === 'dt') {
      current = { type: 'definition', term: htmlInlines(child), definitions: [] };
      items.push(current);
    } else if (child.tag === 'dd' && current) {
      current.definitions.push(htmlInlines(child));
    }
  }
  return { type: 'definitionList', items };
}

/** Import the HTML subset produced by renderHtmlDocument (and similar). */
export function fromHtml(html) {
  const tree = parseHtmlTree(String(html));
  const titleElement = findDescendant(tree, 'title');
  const children = htmlBlocks(tree);
  return {
    type: 'document',
    id: 0,
    children,
    warnings: [],
    meta: {
      title: titleElement ? htmlText(titleElement).trim() : null,
      format: 'doldoc',
      version: 1,
      importedFrom: 'html',
    },
  };
}

export function fromMarkdown(markdown) {
  return parseDolDoc(markdown);
}

export const EXPORT_FORMATS = Object.freeze({
  doldoc: { extension: '.DD', mime: 'text/x-doldoc', render: (doc) => toDolDoc(doc) },
  markdown: { extension: '.md', mime: 'text/markdown', render: (doc) => toMarkdown(doc) },
  text: { extension: '.txt', mime: 'text/plain', render: (doc) => toPlainText(doc) },
  html: { extension: '.html', mime: 'text/html', render: (doc, opts) => renderHtmlDocument(doc, opts) },
  json: { extension: '.json', mime: 'application/json', render: (doc) => toJSON(doc) },
});

export function exportDocument(doc, format = 'doldoc', options = {}) {
  const entry = EXPORT_FORMATS[String(format).toLowerCase()];
  if (!entry) {
    throw new RangeError(`Unknown export format "${format}"; use ${Object.keys(EXPORT_FORMATS).join(', ')}`);
  }
  return {
    format: String(format).toLowerCase(),
    extension: entry.extension,
    mime: entry.mime,
    content: entry.render(doc, options),
  };
}

/** Guess the format from a filename and import accordingly. */
export function importDocument(content, filename = '') {
  const lower = String(filename).toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return fromHtml(content);
  if (lower.endsWith('.json')) return fromJSON(content);
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return fromMarkdown(content);
  const trimmed = String(content).trimStart();
  if (trimmed.startsWith('<!DOCTYPE html') || trimmed.startsWith('<html')) return fromHtml(content);
  if (trimmed.startsWith('{') && trimmed.includes('doldoc-ast')) return fromJSON(content);
  return parseDolDoc(content);
}
