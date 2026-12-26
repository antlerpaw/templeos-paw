import {
  blockquoteNode,
  codeBlockNode,
  documentNode,
  footnoteDefinitionNode,
  frontmatterNode,
  headingNode,
  htmlBlockNode,
  listItemNode,
  listNode,
  makeNode,
  mathBlockNode,
  paragraphNode,
  tableCellNode,
  tableNode,
  tableRowNode,
  thematicBreakNode,
} from "./ast.mjs";
import { InlineParser } from "./inline.mjs";
import { countLeadingSpaces, expandTabs, isBlank, normalizeLabel, normalizeNewlines } from "./util.mjs";
export const DEFAULT_OPTIONS = Object.freeze({
  tables: true,
  taskLists: true,
  footnotes: true,
  frontmatter: true,
  autolink: true,
  subscript: true,
  superscript: true,
  headingIds: true,
  sanitize: true,
  breaks: false,
});
export function parseFrontmatterValue(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return "";
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null" || text === "~") return null;
  if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10);
  if (/^-?\d*\.\d+$/.test(text)) return Number.parseFloat(text);
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  if (text.startsWith("[") && text.endsWith("]")) {
    const inside = text.slice(1, -1).trim();
    if (inside === "") return [];
    return splitTopLevel(inside, ",").map((part) => parseFrontmatterValue(part));
  }
  return text;
}
function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const ch of text) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "[" || ch === "{") depth += 1;
    if (ch === "]" || ch === "}") depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}
export function parseFrontmatterData(raw) {
  const data = {};
  const lines = String(raw ?? "").split("\n");
  let currentKey = null;
  for (const line of lines) {
    if (isBlank(line)) continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && currentKey !== null) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push(parseFrontmatterValue(item[1]));
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const key = pair[1];
    const value = pair[2];
    currentKey = key;
    if (value === "") data[key] = [];
    else data[key] = parseFrontmatterValue(value);
  }
  for (const key of Object.keys(data)) {
    if (Array.isArray(data[key]) && data[key].length === 0) data[key] = "";
  }
  return data;
}
export function splitTableRow(line) {
  let text = String(line ?? "").trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && text[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}
export function parseTableAlignment(line) {
  const cells = splitTableRow(line);
  const aligns = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else if (left) aligns.push("left");
    else aligns.push(null);
  }
  return aligns;
}
export function isThematicBreak(line) {
  const trimmed = String(line ?? "").trim();
  if (/^(\*\s*){3,}$/.test(trimmed)) return true;
  if (/^(-\s*){3,}$/.test(trimmed)) return true;
  if (/^(_\s*){3,}$/.test(trimmed)) return true;
  return false;
}
export function matchAtxHeading(line) {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(String(line ?? ""));
  if (!match) return null;
  let content = (match[2] ?? "").trim();
  content = content.replace(/[ \t]+#+[ \t]*$/, "").trim();
  if (/^#+$/.test(content)) content = "";
  return { depth: match[1].length, content };
}
export function matchSetextUnderline(line) {
  const trimmed = String(line ?? "").trim();
  if (/^=+$/.test(trimmed)) return 1;
  if (/^-+$/.test(trimmed)) return 2;
  return 0;
}
export function matchFenceStart(line) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s~]+)?[ \t]*(.*)$/.exec(String(line ?? ""));
  if (!match) return null;
  const fence = match[1];
  if (fence.startsWith("`") && (match[3] ?? "").includes("`")) return null;
  return { marker: fence[0], length: fence.length, lang: match[2] ?? null, meta: (match[3] ?? "").trim() || null };
}
export function isFenceEnd(line, fence) {
  const trimmed = String(line ?? "").trim();
  if (trimmed.length < fence.length) return false;
  for (const ch of trimmed) if (ch !== fence.marker) return false;
  return true;
}
export function matchListItem(line) {
  const text = String(line ?? "");
  const unordered = /^(\s*)([-+*])[ \t]+(.*)$/.exec(text);
  if (unordered) {
    const indent = unordered[1].length;
    const content = unordered[3];
    const contentIndent = text.length - content.length;
    return { ordered: false, marker: unordered[2], indent, content, contentIndent, start: null, delimiter: null };
  }
  const ordered = /^(\s*)(\d{1,9})([.)])[ \t]+(.*)$/.exec(text);
  if (ordered) {
    const indent = ordered[1].length;
    const content = ordered[4];
    const contentIndent = text.length - content.length;
    return {
      ordered: true,
      marker: ordered[2] + ordered[3],
      indent,
      content,
      contentIndent,
      start: Number.parseInt(ordered[2], 10),
      delimiter: ordered[3],
    };
  }
  return null;
}
export function matchBlockquote(line) {
  const match = /^ {0,3}>[ \t]?(.*)$/.exec(String(line ?? ""));
  if (!match) return null;
  return match[1];
}
export function matchFootnoteDefinition(line) {
  const match = /^ {0,3}\[\^([^\s\]]+)\]:[ \t]*(.*)$/.exec(String(line ?? ""));
  if (!match) return null;
  return { identifier: match[1], content: match[2] };
}
export function matchLinkReference(line) {
  const match = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\s]+)>|(\S+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*$/.exec(String(line ?? ""));
  if (!match) return null;
  if (match[1].startsWith("^")) return null;
  return {
    label: match[1],
    url: match[2] ?? match[3] ?? "",
    title: match[4] ?? match[5] ?? match[6] ?? null,
  };
}
const HTML_BLOCK_TAGS = new Set([
  "address", "article", "aside", "base", "blockquote", "body", "caption", "center",
  "col", "colgroup", "dd", "details", "dialog", "div", "dl", "dt", "fieldset",
  "figcaption", "figure", "footer", "form", "frame", "frameset", "h1", "h2", "h3",
  "h4", "h5", "h6", "head", "header", "hr", "html", "iframe", "legend", "li",
  "link", "main", "menu", "meta", "nav", "noframes", "ol", "p", "pre", "script",
  "section", "style", "summary", "table", "tbody", "td", "tfoot", "th", "thead",
  "title", "tr", "ul", "video", "audio", "canvas", "svg", "math",
]);
export function matchHtmlBlockStart(line) {
  const trimmed = String(line ?? "").trimStart();
  if (trimmed.startsWith("<!--")) return { kind: "comment" };
  if (trimmed.startsWith("<?")) return { kind: "processing" };
  if (/^<![A-Z]/.test(trimmed)) return { kind: "declaration" };
  if (trimmed.startsWith("<![CDATA[")) return { kind: "cdata" };
  const tag = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s|>|\/>)/.exec(trimmed);
  if (tag && HTML_BLOCK_TAGS.has(tag[1].toLowerCase())) return { kind: "tag", tag: tag[1].toLowerCase() };
  return null;
}
export class BlockParser {
  constructor(options = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.references = new Map();
    this.footnoteIds = new Set();
  }
  inline(text) {
    const parser = new InlineParser({
      references: this.references,
      footnoteIds: this.footnoteIds,
      options: this.options,
    });
    return parser.parse(text);
  }
  parse(input) {
    const source = expandTabs(normalizeNewlines(String(input ?? "")), 4);
    const lines = source.split("\n");
    const prepared = this.collectDefinitions(lines);
    const children = this.parseBlocks(prepared.lines, 0);
    const doc = documentNode(children);
    doc.references = Object.fromEntries([...this.references.entries()].map(([k, v]) => [k, { ...v }]));
    if (prepared.frontmatter) doc.frontmatter = prepared.frontmatter.data;
    return doc;
  }
  collectDefinitions(lines) {
    let working = [...lines];
    let frontmatter = null;
    if (this.options.frontmatter && working[0] !== undefined && working[0].trim() === "---") {
      let end = -1;
      for (let i = 1; i < working.length; i += 1) {
        if (working[i].trim() === "---" || working[i].trim() === "...") {
          end = i;
          break;
        }
      }
      if (end > 0) {
        const raw = working.slice(1, end).join("\n");
        frontmatter = frontmatterNode(raw, parseFrontmatterData(raw));
        working = ["", ...working.slice(end + 1)];
        working.__frontmatter = frontmatter;
      }
    }
    let inFence = null;
    const kept = [];
    for (let i = 0; i < working.length; i += 1) {
      const line = working[i];
      const fence = matchFenceStart(line);
      if (inFence) {
        kept.push(line);
        if (isFenceEnd(line, inFence)) inFence = null;
        continue;
      }
      if (fence) {
        inFence = fence;
        kept.push(line);
        continue;
      }
      const reference = matchLinkReference(line);
      if (reference) {
        const key = normalizeLabel(reference.label);
        if (!this.references.has(key)) this.references.set(key, { url: reference.url, title: reference.title });
        kept.push("");
        continue;
      }
      const footnote = this.options.footnotes ? matchFootnoteDefinition(line) : null;
      if (footnote) this.footnoteIds.add(footnote.identifier);
      kept.push(line);
    }
    if (frontmatter) kept.unshift("\u0000frontmatter");
    return { lines: kept, frontmatter };
  }
  parseBlocks(lines, depth) {
    const nodes = [];
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (line === "\u0000frontmatter") {
        index += 1;
        continue;
      }
      if (isBlank(line)) {
        index += 1;
        continue;
      }
      const fence = matchFenceStart(line);
      if (fence) {
        const result = this.parseFencedCode(lines, index, fence);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      if (line.trim() === "$$") {
        const result = this.parseMathBlock(lines, index);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      const heading = matchAtxHeading(line);
      if (heading) {
        nodes.push(headingNode(heading.depth, this.inline(heading.content), heading.content));
        index += 1;
        continue;
      }
      if (isThematicBreak(line)) {
        nodes.push(thematicBreakNode());
        index += 1;
        continue;
      }
      const footnote = this.options.footnotes ? matchFootnoteDefinition(line) : null;
      if (footnote) {
        const result = this.parseFootnoteDefinition(lines, index, footnote, depth);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      if (matchBlockquote(line) !== null) {
        const result = this.parseBlockquote(lines, index, depth);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      if (this.options.tables && index + 1 < lines.length && line.includes("|")) {
        const align = parseTableAlignment(lines[index + 1]);
        if (align !== null) {
          const result = this.parseTable(lines, index, align);
          if (result) {
            nodes.push(result.node);
            index = result.next;
            continue;
          }
        }
      }
      const listItem = matchListItem(line);
      if (listItem && listItem.indent < 4) {
        const result = this.parseList(lines, index, depth);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      if (countLeadingSpaces(line) >= 4) {
        const result = this.parseIndentedCode(lines, index);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      const html = matchHtmlBlockStart(line);
      if (html) {
        const result = this.parseHtmlBlock(lines, index, html);
        nodes.push(result.node);
        index = result.next;
        continue;
      }
      const definition = this.tryDefinitionList(lines, index, depth);
      if (definition) {
        nodes.push(definition.node);
        index = definition.next;
        continue;
      }
      const paragraph = this.parseParagraph(lines, index);
      nodes.push(paragraph.node);
      index = paragraph.next;
    }
    return nodes;
  }
  parseFencedCode(lines, start, fence) {
    const body = [];
    let index = start + 1;
    while (index < lines.length) {
      if (isFenceEnd(lines[index], fence)) {
        index += 1;
        break;
      }
      body.push(lines[index]);
      index += 1;
    }
    const node = codeBlockNode(fence.lang, fence.meta, body.join("\n"), true);
    return { node, next: index };
  }
  parseMathBlock(lines, start) {
    const body = [];
    let index = start + 1;
    while (index < lines.length && lines[index].trim() !== "$$") {
      body.push(lines[index]);
      index += 1;
    }
    if (index < lines.length) index += 1;
    return { node: mathBlockNode(body.join("\n")), next: index };
  }
  parseIndentedCode(lines, start) {
    const body = [];
    let index = start;
    while (index < lines.length) {
      const line = lines[index];
      if (countLeadingSpaces(line) >= 4) {
        body.push(line.slice(4));
        index += 1;
        continue;
      }
      if (isBlank(line)) {
        let look = index + 1;
        while (look < lines.length && isBlank(lines[look])) look += 1;
        if (look < lines.length && countLeadingSpaces(lines[look]) >= 4) {
          body.push("");
          index += 1;
          continue;
        }
      }
      break;
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return { node: codeBlockNode(null, null, body.join("\n"), false), next: index };
  }
  parseHtmlBlock(lines, start, html) {
    const body = [];
    let index = start;
    if (html.kind === "comment" || html.kind === "cdata") {
      const closer = html.kind === "comment" ? "-->" : "]]>";
      while (index < lines.length) {
        body.push(lines[index]);
        const done = lines[index].includes(closer);
        index += 1;
        if (done) break;
      }
      return { node: htmlBlockNode(body.join("\n")), next: index };
    }
    while (index < lines.length && !isBlank(lines[index])) {
      body.push(lines[index]);
      index += 1;
    }
    return { node: htmlBlockNode(body.join("\n")), next: index };
  }
  parseBlockquote(lines, start, depth) {
    const inner = [];
    let index = start;
    while (index < lines.length) {
      const stripped = matchBlockquote(lines[index]);
      if (stripped !== null) {
        inner.push(stripped);
        index += 1;
        continue;
      }
      if (isBlank(lines[index])) break;
      if (inner.length > 0 && !isBlank(inner[inner.length - 1])) {
        if (matchAtxHeading(lines[index])) break;
        if (isThematicBreak(lines[index])) break;
        if (matchListItem(lines[index])) break;
        inner.push(lines[index]);
        index += 1;
        continue;
      }
      break;
    }
    const children = depth > 32 ? [paragraphNode(this.inline(inner.join("\n")))] : this.parseBlocks(inner, depth + 1);
    return { node: blockquoteNode(children), next: index };
  }
  parseFootnoteDefinition(lines, start, footnote, depth) {
    const inner = [footnote.content];
    let index = start + 1;
    while (index < lines.length) {
      const line = lines[index];
      if (countLeadingSpaces(line) >= 4) {
        inner.push(line.slice(4));
        index += 1;
        continue;
      }
      if (isBlank(line)) {
        let look = index + 1;
        while (look < lines.length && isBlank(lines[look])) look += 1;
        if (look < lines.length && countLeadingSpaces(lines[look]) >= 4) {
          inner.push("");
          index += 1;
          continue;
        }
      }
      break;
    }
    const children = depth > 32 ? [paragraphNode(this.inline(inner.join("\n")))] : this.parseBlocks(inner, depth + 1);
    const node = footnoteDefinitionNode(footnote.identifier, footnote.identifier, children);
    return { node, next: index };
  }
  parseTable(lines, start, align) {
    const headerCells = splitTableRow(lines[start]);
    if (headerCells.length !== align.length) return null;
    const rows = [];
    const headerRow = tableRowNode(
      headerCells.map((cell, i) => tableCellNode(this.inline(cell), align[i], true)),
      true,
    );
    rows.push(headerRow);
    let index = start + 2;
    while (index < lines.length && !isBlank(lines[index]) && lines[index].includes("|")) {
      if (matchAtxHeading(lines[index])) break;
      if (isThematicBreak(lines[index])) break;
      let cells = splitTableRow(lines[index]);
      if (cells.length < align.length) cells = [...cells, ...new Array(align.length - cells.length).fill("")];
      if (cells.length > align.length) cells = cells.slice(0, align.length);
      rows.push(tableRowNode(cells.map((cell, i) => tableCellNode(this.inline(cell), align[i], false)), false));
      index += 1;
    }
    return { node: tableNode(align, rows), next: index };
  }
  parseList(lines, start, depth) {
    const first = matchListItem(lines[start]);
    const ordered = first.ordered;
    const baseIndent = first.indent;
    const items = [];
    let index = start;
    let spread = false;
    while (index < lines.length) {
      const itemMatch = matchListItem(lines[index]);
      if (!itemMatch) break;
      if (itemMatch.indent !== baseIndent) break;
      if (itemMatch.ordered !== ordered) break;
      if (!ordered && itemMatch.marker !== first.marker && items.length > 0) {
        const sameKind = ["-", "+", "*"].includes(itemMatch.marker);
        if (!sameKind) break;
      }
      const contentIndent = itemMatch.contentIndent;
      const inner = [itemMatch.content];
      index += 1;
      let itemSpread = false;
      while (index < lines.length) {
        const line = lines[index];
        if (isBlank(line)) {
          let look = index + 1;
          while (look < lines.length && isBlank(lines[look])) look += 1;
          if (look >= lines.length) {
            index = look;
            break;
          }
          const nextItem = matchListItem(lines[look]);
          if (nextItem && nextItem.indent === baseIndent && nextItem.ordered === ordered) {
            spread = true;
            itemSpread = true;
            index = look;
            break;
          }
          if (countLeadingSpaces(lines[look]) >= contentIndent) {
            inner.push("");
            spread = true;
            itemSpread = true;
            index += 1;
            continue;
          }
          index = look;
          break;
        }
        const nextItem = matchListItem(line);
        if (nextItem && nextItem.indent === baseIndent && nextItem.ordered === ordered) break;
        if (countLeadingSpaces(line) >= contentIndent) {
          inner.push(line.slice(contentIndent));
          index += 1;
          continue;
        }
        if (inner.length > 0 && !isBlank(inner[inner.length - 1])) {
          if (matchAtxHeading(line)) break;
          if (isThematicBreak(line)) break;
          if (matchFenceStart(line)) break;
          inner.push(line.trim());
          index += 1;
          continue;
        }
        break;
      }
      items.push(this.buildListItem(inner, itemSpread, depth));
      if (index < lines.length && isBlank(lines[index])) {
        let look = index;
        while (look < lines.length && isBlank(lines[look])) look += 1;
        const nextItem = look < lines.length ? matchListItem(lines[look]) : null;
        if (!nextItem || nextItem.indent !== baseIndent || nextItem.ordered !== ordered) {
          index = look;
          break;
        }
        index = look;
      }
    }
    const node = listNode(ordered, ordered ? first.start : null, spread, items);
    return { node, next: index };
  }
  buildListItem(inner, spread, depth) {
    let checked = null;
    const lines = [...inner];
    if (this.options.taskLists && lines.length > 0) {
      const task = /^\[([ xX])\][ \t]+(.*)$/.exec(lines[0]);
      if (task) {
        checked = task[1].toLowerCase() === "x";
        lines[0] = task[2];
      }
    }
    let children;
    if (depth > 32) {
      children = [paragraphNode(this.inline(lines.join("\n")))];
    } else {
      children = this.parseBlocks(lines, depth + 1);
    }
    if (children.length === 0) children = [paragraphNode([])];
    return listItemNode(checked, spread, children);
  }
  tryDefinitionList(lines, start, depth) {
    if (start + 1 >= lines.length) return null;
    if (!/^ {0,3}:[ \t]+/.test(lines[start + 1])) return null;
    if (isBlank(lines[start])) return null;
    const term = makeNode("definitionTerm", {}, this.inline(lines[start].trim()));
    const descriptions = [];
    let index = start + 1;
    while (index < lines.length && /^ {0,3}:[ \t]+/.test(lines[index])) {
      const content = lines[index].replace(/^ {0,3}:[ \t]+/, "");
      descriptions.push(makeNode("definitionDescription", {}, [paragraphNode(this.inline(content))]));
      index += 1;
    }
    const node = makeNode("definitionList", {}, [term, ...descriptions]);
    return { node, next: index };
  }
  parseParagraph(lines, start) {
    const collected = [lines[start].replace(/^ {0,3}/, "")];
    let index = start + 1;
    while (index < lines.length) {
      const line = lines[index];
      if (isBlank(line)) break;
      const setext = matchSetextUnderline(line);
      if (setext !== 0 && collected.length >= 1) {
        const content = collected.join("\n");
        const node = headingNode(setext, this.inline(content), content);
        return { node, next: index + 1 };
      }
      if (this.options.tables && line.includes("|") === false && collected.length === 1) {
        const align = parseTableAlignment(line);
        if (align !== null && collected[0].includes("|")) {
          const table = this.parseTable([collected[0], line, ...lines.slice(index + 1)], 0, align);
          if (table) return { node: table.node, next: index + 1 + (table.next - 2) };
        }
      }
      if (matchAtxHeading(line)) break;
      if (isThematicBreak(line)) break;
      if (matchFenceStart(line)) break;
      if (matchBlockquote(line) !== null) break;
      if (matchFootnoteDefinition(line) && this.options.footnotes) break;
      const item = matchListItem(line);
      if (item && item.indent < 4) {
        if (!item.ordered) break;
        if (item.start === 1) break;
      }
      if (matchHtmlBlockStart(line)) break;
      collected.push(line.replace(/^ {0,3}/, ""));
      index += 1;
    }
    const text = collected.join("\n");
    return { node: paragraphNode(this.inline(text)), next: index };
  }
}
export function parseMarkdown(input, options = {}) {
  const parser = new BlockParser(options);
  const doc = parser.parse(input);
  if (doc.frontmatter !== undefined) {
    const source = normalizeNewlines(String(input ?? ""));
    const rawMatch = /^---\n([\s\S]*?)\n(?:---|\.\.\.)/.exec(source);
    const raw = rawMatch ? rawMatch[1] : "";
    doc.children.unshift(frontmatterNode(raw, doc.frontmatter));
  }
  return doc;
}
