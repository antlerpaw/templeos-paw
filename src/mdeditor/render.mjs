import { plainText } from "./ast.mjs";
import { highlightCode, normalizeLanguage } from "./highlight.mjs";
import { Slugger, escapeAttribute, escapeHtml, sanitizeUrl } from "./util.mjs";
export const ALLOWED_HTML_TAGS = new Set([
  "a", "abbr", "b", "blockquote", "br", "caption", "cite", "code", "dd",
  "del", "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd",
  "li", "mark", "ol", "p", "pre", "q", "s", "samp", "small", "span",
  "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th",
  "thead", "tr", "u", "ul", "var",
]);
const VOID_TAGS = new Set(["br", "hr", "img"]);
const DANGEROUS_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "form", "input",
  "button", "textarea", "select", "option", "link", "meta", "base",
  "title", "noscript", "template", "svg", "math", "video", "audio",
  "source", "track", "canvas", "frame", "frameset",
]);
const ALLOWED_ATTRS = {
  a: new Set(["href", "title"]),
  img: new Set(["src", "alt", "title", "width", "height"]),
  td: new Set(["align", "colspan", "rowspan"]),
  th: new Set(["align", "colspan", "rowspan", "scope"]),
  ol: new Set(["start", "type"]),
  li: new Set(["value"]),
  code: new Set(["class"]),
  pre: new Set(["class"]),
  span: new Set(["class"]),
  div: new Set(["class", "id"]),
  p: new Set(["class", "id"]),
  blockquote: new Set(["cite", "class"]),
  details: new Set(["open"]),
  abbr: new Set(["title"]),
  time: new Set(["datetime"]),
};
const GLOBAL_ATTRS = new Set(["class", "id", "title", "lang", "dir"]);
export function sanitizeHtml(html) {
  const source = String(html ?? "");
  let out = "";
  let index = 0;
  let skipTag = null;
  let skipDepth = 0;
  while (index < source.length) {
    const lt = source.indexOf("<", index);
    if (lt === -1) {
      if (!skipTag) out += escapeHtml(source.slice(index));
      break;
    }
    if (lt > index && !skipTag) out += escapeHtml(source.slice(index, lt));
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      index = end === -1 ? source.length : end + 3;
      continue;
    }
    const tagEnd = findTagEnd(source, lt);
    if (tagEnd === -1) {
      if (!skipTag) out += escapeHtml(source.slice(lt));
      break;
    }
    const rawTag = source.slice(lt, tagEnd + 1);
    const parsed = parseTag(rawTag);
    index = tagEnd + 1;
    if (!parsed) {
      if (!skipTag) out += escapeHtml(rawTag);
      continue;
    }
    const name = parsed.name.toLowerCase();
    if (skipTag) {
      if (name === skipTag && !parsed.closing && !parsed.selfClosing) skipDepth += 1;
      if (name === skipTag && parsed.closing) {
        skipDepth -= 1;
        if (skipDepth === 0) skipTag = null;
      }
      continue;
    }
    if (DANGEROUS_TAGS.has(name)) {
      if (!parsed.closing && !parsed.selfClosing && !VOID_TAGS.has(name)) {
        skipTag = name;
        skipDepth = 1;
      }
      continue;
    }
    if (!ALLOWED_HTML_TAGS.has(name)) continue;
    if (parsed.closing) {
      if (!VOID_TAGS.has(name)) out += `</${name}>`;
      continue;
    }
    const attrs = sanitizeAttributes(name, parsed.attrs);
    const attrText = attrs.map(([key, value]) => (value === "" ? ` ${key}` : ` ${key}="${escapeAttribute(value)}"`)).join("");
    if (VOID_TAGS.has(name) || parsed.selfClosing) out += `<${name}${attrText}>`;
    else out += `<${name}${attrText}>`;
  }
  return out;
}
function findTagEnd(source, start) {
  let quote = null;
  for (let i = start + 1; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") return i;
  }
  return -1;
}
export function parseTag(raw) {
  const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>$/.exec(raw);
  if (!match) return null;
  const attrSource = match[3] ?? "";
  const attrs = [];
  const attrPattern = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let attrMatch;
  while ((attrMatch = attrPattern.exec(attrSource)) !== null) {
    attrs.push([attrMatch[1].toLowerCase(), attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ""]);
  }
  return { closing: match[1] === "/", name: match[2], attrs, selfClosing: match[4] === "/" };
}
export function sanitizeAttributes(tagName, attrs) {
  const allowed = ALLOWED_ATTRS[tagName] ?? new Set();
  const out = [];
  const seen = new Set();
  for (const [name, value] of attrs) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (name.startsWith("on")) continue;
    if (name === "style") continue;
    if (!allowed.has(name) && !GLOBAL_ATTRS.has(name)) continue;
    if (name === "href" || name === "cite") {
      const safe = sanitizeUrl(value);
      if (safe === "") continue;
      out.push([name, safe]);
      continue;
    }
    if (name === "src") {
      const safe = sanitizeUrl(value, { allowDataImage: true });
      if (safe === "") continue;
      out.push([name, safe]);
      continue;
    }
    if (name === "class") {
      const cleaned = value.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
      if (cleaned !== "") out.push([name, cleaned]);
      continue;
    }
    if (name === "id") {
      const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, "");
      if (cleaned !== "") out.push([name, cleaned]);
      continue;
    }
    if (["width", "height", "colspan", "rowspan", "start", "value"].includes(name)) {
      if (/^\d{1,5}$/.test(value)) out.push([name, value]);
      continue;
    }
    if (name === "align") {
      if (["left", "center", "right"].includes(value)) out.push([name, value]);
      continue;
    }
    out.push([name, value]);
  }
  return out;
}
export class HtmlRenderer {
  constructor(options = {}) {
    this.options = {
      headingIds: true,
      sanitize: true,
      highlight: true,
      footnoteBackrefs: true,
      taskListClass: "task-list-item",
      ...options,
    };
    this.slugger = new Slugger();
    this.footnoteOrder = [];
    this.footnoteDefs = new Map();
    this.footnoteRefCounts = new Map();
  }
  render(doc) {
    this.slugger.reset();
    this.footnoteOrder = [];
    this.footnoteDefs = new Map();
    this.footnoteRefCounts = new Map();
    const children = doc && doc.type === "document" ? doc.children ?? [] : [doc];
    for (const child of children) {
      if (child.type === "footnoteDefinition") this.footnoteDefs.set(child.identifier, child);
    }
    const parts = [];
    for (const child of children) {
      if (child.type === "footnoteDefinition") continue;
      if (child.type === "frontmatter") continue;
      const html = this.renderBlock(child);
      if (html !== "") parts.push(html);
    }
    const footnotes = this.renderFootnotes();
    if (footnotes !== "") parts.push(footnotes);
    return parts.join("\n");
  }
  renderFootnotes() {
    const used = this.footnoteOrder.filter((id) => this.footnoteDefs.has(id));
    if (used.length === 0) return "";
    const items = used.map((id, index) => {
      const def = this.footnoteDefs.get(id);
      const inner = (def.children ?? []).map((child) => this.renderBlock(child)).join("\n");
      const backref = this.options.footnoteBackrefs
        ? ` <a href="#fnref-${escapeAttribute(id)}" class="footnote-backref" aria-label="Back to reference ${index + 1}">\u21a9</a>`
        : "";
      const withBackref = inner.endsWith("</p>")
        ? inner.slice(0, -4) + backref + "</p>"
        : inner + backref;
      return `<li id="fn-${escapeAttribute(id)}">${withBackref}</li>`;
    });
    return `<section class="footnotes">\n<hr>\n<ol>\n${items.join("\n")}\n</ol>\n</section>`;
  }
  renderChildren(node) {
    return (node.children ?? []).map((child) => this.renderInline(child)).join("");
  }
  renderBlocks(children) {
    return (children ?? []).map((child) => this.renderBlock(child)).filter((part) => part !== "").join("\n");
  }
  renderBlock(node) {
    if (!node) return "";
    switch (node.type) {
      case "heading":
        return this.renderHeading(node);
      case "paragraph":
        return `<p>${this.renderChildren(node)}</p>`;
      case "blockquote":
        return `<blockquote>\n${this.renderBlocks(node.children)}\n</blockquote>`;
      case "list":
        return this.renderList(node);
      case "codeBlock":
        return this.renderCodeBlock(node);
      case "mathBlock":
        return `<div class="math math-display">\\[\n${escapeHtml(node.value)}\n\\]</div>`;
      case "thematicBreak":
        return "<hr>";
      case "table":
        return this.renderTable(node);
      case "htmlBlock":
        return this.options.sanitize ? sanitizeHtml(node.value) : node.value;
      case "definitionList":
        return this.renderDefinitionList(node);
      case "footnoteDefinition":
        return "";
      case "frontmatter":
        return "";
      default:
        return `<p>${this.renderInline(node)}</p>`;
    }
  }
  renderHeading(node) {
    const depth = Math.min(6, Math.max(1, node.depth || 1));
    const inner = this.renderChildren(node);
    if (!this.options.headingIds) return `<h${depth}>${inner}</h${depth}>`;
    const id = this.slugger.slug(plainText(node));
    return `<h${depth} id="${escapeAttribute(id)}">${inner}</h${depth}>`;
  }
  renderList(node) {
    const tag = node.ordered ? "ol" : "ul";
    const startAttr = node.ordered && node.start !== null && node.start !== 1 ? ` start="${node.start}"` : "";
    const hasTask = (node.children ?? []).some((item) => item.checked !== null && item.checked !== undefined);
    const classAttr = hasTask ? ' class="contains-task-list"' : "";
    const items = (node.children ?? []).map((item) => this.renderListItem(item, node.spread)).join("\n");
    return `<${tag}${startAttr}${classAttr}>\n${items}\n</${tag}>`;
  }
  renderListItem(node, listSpread) {
    const spread = listSpread || node.spread;
    const checkbox = node.checked === null || node.checked === undefined
      ? ""
      : `<input type="checkbox" disabled${node.checked ? " checked" : ""}> `;
    const classAttr = node.checked === null || node.checked === undefined ? "" : ` class="${this.options.taskListClass}"`;
    const children = node.children ?? [];
    if (!spread && children.length > 0 && children[0].type === "paragraph") {
      const first = checkbox + this.renderChildren(children[0]);
      const rest = children.slice(1).map((child) => this.renderBlock(child)).join("\n");
      if (rest === "") return `<li${classAttr}>${first}</li>`;
      return `<li${classAttr}>${first}\n${rest}</li>`;
    }
    const inner = children.map((child) => this.renderBlock(child)).join("\n");
    if (checkbox === "") return `<li${classAttr}>${inner}</li>`;
    if (inner.startsWith("<p>")) return `<li${classAttr}>${checkbox}${inner.slice(3)}`;
    return `<li${classAttr}>${checkbox}${inner}</li>`;
  }
  renderCodeBlock(node) {
    const lang = normalizeLanguage(node.lang);
    const classAttr = lang ? ` class="language-${escapeAttribute(lang)}"` : "";
    const body = this.options.highlight && lang ? highlightCode(node.value, lang) : escapeHtml(node.value);
    const trailing = node.value.endsWith("\n") || node.value === "" ? "" : "\n";
    return `<pre><code${classAttr}>${body}${trailing}</code></pre>`;
  }
  renderTable(node) {
    const rows = node.children ?? [];
    if (rows.length === 0) return "<table></table>";
    const head = rows.filter((row) => row.header);
    const body = rows.filter((row) => !row.header);
    const parts = ["<table>"];
    if (head.length > 0) {
      parts.push("<thead>");
      for (const row of head) parts.push(this.renderTableRow(row));
      parts.push("</thead>");
    }
    if (body.length > 0) {
      parts.push("<tbody>");
      for (const row of body) parts.push(this.renderTableRow(row));
      parts.push("</tbody>");
    }
    parts.push("</table>");
    return parts.join("\n");
  }
  renderTableRow(row) {
    const cells = (row.children ?? []).map((cell) => {
      const tag = cell.header || row.header ? "th" : "td";
      const align = cell.align ? ` align="${cell.align}"` : "";
      return `<${tag}${align}>${this.renderChildren(cell)}</${tag}>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  }
  renderDefinitionList(node) {
    const parts = ["<dl>"];
    for (const child of node.children ?? []) {
      if (child.type === "definitionTerm") parts.push(`<dt>${this.renderChildren(child)}</dt>`);
      else if (child.type === "definitionDescription") {
        const inner = (child.children ?? []).map((grand) => {
          if (grand.type === "paragraph") return this.renderChildren(grand);
          return this.renderBlock(grand);
        }).join("\n");
        parts.push(`<dd>${inner}</dd>`);
      }
    }
    parts.push("</dl>");
    return parts.join("\n");
  }
  renderInline(node) {
    if (!node) return "";
    switch (node.type) {
      case "text":
        return escapeHtml(node.value);
      case "emphasis":
        return `<em>${this.renderChildren(node)}</em>`;
      case "strong":
        return `<strong>${this.renderChildren(node)}</strong>`;
      case "strikethrough":
        return `<del>${this.renderChildren(node)}</del>`;
      case "highlight":
        return `<mark>${this.renderChildren(node)}</mark>`;
      case "subscript":
        return `<sub>${this.renderChildren(node)}</sub>`;
      case "superscript":
        return `<sup>${this.renderChildren(node)}</sup>`;
      case "inlineCode":
        return `<code>${escapeHtml(node.value)}</code>`;
      case "link":
        return this.renderLink(node);
      case "autolink":
        return this.renderLink(node);
      case "image":
        return this.renderImage(node);
      case "break":
        return "<br>\n";
      case "softBreak":
        return this.options.breaks ? "<br>\n" : "\n";
      case "html":
        return this.options.sanitize ? sanitizeHtml(node.value) : node.value;
      case "footnoteReference":
        return this.renderFootnoteReference(node);
      default:
        if (Array.isArray(node.children)) return this.renderChildren(node);
        return escapeHtml(node.value ?? "");
    }
  }
  renderLink(node) {
    const href = sanitizeUrl(node.url);
    const inner = this.renderChildren(node);
    if (href === "") return inner;
    const title = node.title ? ` title="${escapeAttribute(node.title)}"` : "";
    const external = /^https?:\/\//i.test(href) && this.options.externalLinksNewTab;
    const extra = external ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${escapeAttribute(href)}"${title}${extra}>${inner}</a>`;
  }
  renderImage(node) {
    const src = sanitizeUrl(node.url, { allowDataImage: true });
    const alt = escapeAttribute(node.alt ?? "");
    if (src === "") return alt;
    const title = node.title ? ` title="${escapeAttribute(node.title)}"` : "";
    const loading = this.options.lazyImages ? ' loading="lazy"' : "";
    return `<img src="${escapeAttribute(src)}" alt="${alt}"${title}${loading}>`;
  }
  renderFootnoteReference(node) {
    const id = node.identifier;
    if (!this.footnoteDefs.has(id)) return escapeHtml(`[^${id}]`);
    if (!this.footnoteOrder.includes(id)) this.footnoteOrder.push(id);
    const number = this.footnoteOrder.indexOf(id) + 1;
    const count = (this.footnoteRefCounts.get(id) ?? 0) + 1;
    this.footnoteRefCounts.set(id, count);
    const refId = count === 1 ? `fnref-${id}` : `fnref-${id}-${count}`;
    return `<sup><a href="#fn-${escapeAttribute(id)}" id="${escapeAttribute(refId)}" class="footnote-ref">${number}</a></sup>`;
  }
}
export function renderHtml(doc, options = {}) {
  return new HtmlRenderer(options).render(doc);
}
export class TextRenderer {
  constructor(options = {}) {
    this.options = { linkStyle: "inline", ...options };
    this.footnoteDefs = new Map();
    this.footnoteOrder = [];
  }
  render(doc) {
    const children = doc && doc.type === "document" ? doc.children ?? [] : [doc];
    this.footnoteDefs = new Map();
    this.footnoteOrder = [];
    for (const child of children) {
      if (child.type === "footnoteDefinition") this.footnoteDefs.set(child.identifier, child);
    }
    const parts = [];
    for (const child of children) {
      if (child.type === "footnoteDefinition" || child.type === "frontmatter") continue;
      const text = this.renderBlock(child);
      if (text !== "") parts.push(text);
    }
    if (this.footnoteOrder.length > 0) {
      const notes = this.footnoteOrder.map((id, index) => {
        const def = this.footnoteDefs.get(id);
        const inner = def ? (def.children ?? []).map((child) => this.renderBlock(child)).join(" ") : "";
        return `[${index + 1}] ${inner}`;
      });
      parts.push(notes.join("\n"));
    }
    return parts.join("\n\n");
  }
  renderChildren(node) {
    return (node.children ?? []).map((child) => this.renderInline(child)).join("");
  }
  renderBlock(node) {
    switch (node.type) {
      case "heading":
        return this.renderChildren(node);
      case "paragraph":
        return this.renderChildren(node);
      case "blockquote": {
        const inner = (node.children ?? []).map((child) => this.renderBlock(child)).join("\n\n");
        return inner.split("\n").map((line) => (line === "" ? "" : `  ${line}`)).join("\n");
      }
      case "list":
        return this.renderList(node, 0);
      case "codeBlock":
        return node.value.split("\n").map((line) => `    ${line}`).join("\n");
      case "mathBlock":
        return node.value;
      case "thematicBreak":
        return "---";
      case "table":
        return this.renderTable(node);
      case "htmlBlock":
        return "";
      case "definitionList":
        return (node.children ?? []).map((child) => {
          if (child.type === "definitionTerm") return this.renderChildren(child);
          return `  ${(child.children ?? []).map((grand) => this.renderBlock(grand)).join(" ")}`;
        }).join("\n");
      default:
        return this.renderInline(node);
    }
  }
  renderList(node, depth) {
    const indent = "  ".repeat(depth);
    const lines = [];
    let counter = node.start ?? 1;
    for (const item of node.children ?? []) {
      const marker = node.ordered ? `${counter}.` : "-";
      counter += 1;
      const task = item.checked === null || item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ";
      const blocks = item.children ?? [];
      if (blocks.length === 0) {
        lines.push(`${indent}${marker} ${task}`.trimEnd());
        continue;
      }
      const first = blocks[0].type === "paragraph" ? this.renderChildren(blocks[0]) : this.renderBlock(blocks[0]);
      lines.push(`${indent}${marker} ${task}${first}`);
      for (const block of blocks.slice(1)) {
        if (block.type === "list") lines.push(this.renderList(block, depth + 1));
        else {
          const text = this.renderBlock(block);
          for (const line of text.split("\n")) lines.push(`${indent}  ${line}`);
        }
      }
    }
    return lines.join("\n");
  }
  renderTable(node) {
    const rows = (node.children ?? []).map((row) => (row.children ?? []).map((cell) => this.renderChildren(cell)));
    if (rows.length === 0) return "";
    const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => (row[col] ?? "").length), 3));
    const formatRow = (row) => row.map((cell, col) => cell.padEnd(widths[col])).join(" | ");
    const separator = widths.map((width) => "-".repeat(width)).join("-+-");
    const lines = [formatRow(rows[0]), separator];
    for (const row of rows.slice(1)) lines.push(formatRow(row));
    return lines.join("\n");
  }
  renderInline(node) {
    switch (node.type) {
      case "text":
        return node.value;
      case "inlineCode":
        return node.value;
      case "break":
        return "\n";
      case "softBreak":
        return "\n";
      case "link": {
        const label = this.renderChildren(node);
        if (this.options.linkStyle === "none") return label;
        if (label === node.url) return label;
        return `${label} (${node.url})`;
      }
      case "autolink":
        return this.renderChildren(node);
      case "image":
        return node.alt ? `[Image: ${node.alt}]` : "[Image]";
      case "footnoteReference": {
        if (!this.footnoteOrder.includes(node.identifier)) this.footnoteOrder.push(node.identifier);
        return `[${this.footnoteOrder.indexOf(node.identifier) + 1}]`;
      }
      case "html":
        return "";
      default:
        return this.renderChildren(node);
    }
  }
}
export function renderText(doc, options = {}) {
  return new TextRenderer(options).render(doc);
}
