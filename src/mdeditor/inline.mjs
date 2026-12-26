import {
  autolinkNode,
  breakNode,
  emphasisNode,
  footnoteReferenceNode,
  highlightNode,
  htmlNode,
  imageNode,
  inlineCodeNode,
  linkNode,
  mergeAdjacentText,
  softBreakNode,
  strikethroughNode,
  strongNode,
  subscriptNode,
  superscriptNode,
  textNode,
} from "./ast.mjs";
import { decodeEntities, normalizeLabel } from "./util.mjs";
const ESCAPABLE = new Set([..."!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"]);
export class InlineParser {
  constructor(context = {}) {
    this.references = context.references ?? new Map();
    this.footnoteIds = context.footnoteIds ?? new Set();
    this.options = context.options ?? {};
  }
  parse(input) {
    const source = String(input ?? "");
    const nodes = this.parseUntil(source, 0, null).nodes;
    return mergeAdjacentText(nodes);
  }
  parseUntil(source, start, stop) {
    const nodes = [];
    let buffer = "";
    let index = start;
    const flush = () => {
      if (buffer !== "") {
        nodes.push(textNode(decodeEntities(buffer)));
        buffer = "";
      }
    };
    while (index < source.length) {
      if (stop !== null && source.startsWith(stop, index)) {
        flush();
        return { nodes: mergeAdjacentText(nodes), next: index + stop.length, found: true };
      }
      const ch = source[index];
      if (ch === "\\" && index + 1 < source.length) {
        const next = source[index + 1];
        if (next === "\n") {
          flush();
          nodes.push(breakNode());
          index += 2;
          continue;
        }
        if (ESCAPABLE.has(next)) {
          buffer += next;
          index += 2;
          continue;
        }
      }
      if (ch === "\n") {
        const trailing = / {2,}$/.exec(buffer);
        if (trailing) {
          buffer = buffer.slice(0, buffer.length - trailing[0].length);
          flush();
          nodes.push(breakNode());
        } else {
          flush();
          nodes.push(softBreakNode());
        }
        index += 1;
        continue;
      }
      if (ch === "`") {
        const code = this.tryCodeSpan(source, index);
        if (code) {
          flush();
          nodes.push(code.node);
          index = code.next;
          continue;
        }
      }
      if (ch === "!" && source[index + 1] === "[") {
        const image = this.tryLinkOrImage(source, index, true);
        if (image) {
          flush();
          nodes.push(image.node);
          index = image.next;
          continue;
        }
      }
      if (ch === "[") {
        if (source[index + 1] === "^") {
          const foot = this.tryFootnote(source, index);
          if (foot) {
            flush();
            nodes.push(foot.node);
            index = foot.next;
            continue;
          }
        }
        const link = this.tryLinkOrImage(source, index, false);
        if (link) {
          flush();
          nodes.push(link.node);
          index = link.next;
          continue;
        }
      }
      if (ch === "<") {
        const auto = this.tryAutolink(source, index);
        if (auto) {
          flush();
          nodes.push(auto.node);
          index = auto.next;
          continue;
        }
        const html = this.tryInlineHtml(source, index);
        if (html) {
          flush();
          nodes.push(html.node);
          index = html.next;
          continue;
        }
      }
      if (ch === "~" && source[index + 1] === "~") {
        const struck = this.tryDelimited(source, index, "~~", strikethroughNode);
        if (struck) {
          flush();
          nodes.push(struck.node);
          index = struck.next;
          continue;
        }
      }
      if (ch === "=" && source[index + 1] === "=") {
        const marked = this.tryDelimited(source, index, "==", highlightNode);
        if (marked) {
          flush();
          nodes.push(marked.node);
          index = marked.next;
          continue;
        }
      }
      if (ch === "*" || ch === "_") {
        const emphasis = this.tryEmphasis(source, index, ch);
        if (emphasis) {
          flush();
          nodes.push(emphasis.node);
          index = emphasis.next;
          continue;
        }
      }
      if (ch === "~" && this.options.subscript !== false) {
        const sub = this.tryDelimited(source, index, "~", subscriptNode);
        if (sub && !/\s/.test(plainOf(sub.node))) {
          flush();
          nodes.push(sub.node);
          index = sub.next;
          continue;
        }
      }
      if (ch === "^" && this.options.superscript !== false) {
        const sup = this.tryDelimited(source, index, "^", superscriptNode);
        if (sup && !/\s/.test(plainOf(sup.node))) {
          flush();
          nodes.push(sup.node);
          index = sup.next;
          continue;
        }
      }
      if (ch === "h" || ch === "w") {
        const bare = this.tryBareUrl(source, index);
        if (bare && (index === 0 || /\s|\(/.test(source[index - 1]))) {
          flush();
          nodes.push(bare.node);
          index = bare.next;
          continue;
        }
      }
      buffer += ch;
      index += 1;
    }
    flush();
    return { nodes: mergeAdjacentText(nodes), next: index, found: false };
  }
  tryCodeSpan(source, start) {
    let ticks = 0;
    while (source[start + ticks] === "`") ticks += 1;
    const fence = "`".repeat(ticks);
    let search = start + ticks;
    while (search < source.length) {
      const found = source.indexOf(fence, search);
      if (found === -1) return null;
      const before = source[found - 1];
      const after = source[found + ticks];
      if (before === "`" || after === "`") {
        search = found + 1;
        continue;
      }
      let content = source.slice(start + ticks, found).replace(/\n/g, " ");
      if (content.length >= 2 && content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "") {
        content = content.slice(1, -1);
      }
      return { node: inlineCodeNode(content), next: found + ticks };
    }
    return null;
  }
  findClosingBracket(source, start) {
    let depth = 0;
    let index = start;
    while (index < source.length) {
      const ch = source[index];
      if (ch === "\\") {
        index += 2;
        continue;
      }
      if (ch === "`") {
        const code = this.tryCodeSpan(source, index);
        if (code) {
          index = code.next;
          continue;
        }
      }
      if (ch === "[") depth += 1;
      if (ch === "]") {
        depth -= 1;
        if (depth === 0) return index;
      }
      index += 1;
    }
    return -1;
  }
  tryFootnote(source, start) {
    const close = source.indexOf("]", start + 2);
    if (close === -1) return null;
    const identifier = source.slice(start + 2, close).trim();
    if (identifier === "") return null;
    if (/\s/.test(identifier)) return null;
    return { node: footnoteReferenceNode(identifier, identifier), next: close + 1 };
  }
  tryLinkOrImage(source, start, isImage) {
    const labelStart = isImage ? start + 2 : start + 1;
    const labelEnd = this.findClosingBracket(source, labelStart - 1);
    if (labelEnd === -1) return null;
    const label = source.slice(labelStart, labelEnd);
    let cursor = labelEnd + 1;
    let url = null;
    let title = null;
    if (source[cursor] === "(") {
      const destination = this.parseLinkDestination(source, cursor);
      if (!destination) return null;
      url = destination.url;
      title = destination.title;
      cursor = destination.next;
    } else if (source[cursor] === "[") {
      const refEnd = source.indexOf("]", cursor + 1);
      if (refEnd === -1) return null;
      const refLabel = source.slice(cursor + 1, refEnd);
      const key = normalizeLabel(refLabel === "" ? label : refLabel);
      const reference = this.references.get(key);
      if (!reference) return null;
      url = reference.url;
      title = reference.title;
      cursor = refEnd + 1;
    } else {
      const key = normalizeLabel(label);
      const reference = this.references.get(key);
      if (!reference) return null;
      url = reference.url;
      title = reference.title;
    }
    if (isImage) {
      const alt = stripInlineMarkup(label);
      return { node: imageNode(url, title, alt), next: cursor };
    }
    const children = this.parse(label);
    return { node: linkNode(url, title, children), next: cursor };
  }
  parseLinkDestination(source, start) {
    let index = start + 1;
    while (index < source.length && /\s/.test(source[index])) index += 1;
    let url = "";
    if (source[index] === "<") {
      const close = source.indexOf(">", index + 1);
      if (close === -1) return null;
      url = source.slice(index + 1, close);
      index = close + 1;
    } else {
      let depth = 0;
      const begin = index;
      while (index < source.length) {
        const ch = source[index];
        if (ch === "\\" && index + 1 < source.length) {
          index += 2;
          continue;
        }
        if (ch === "(") depth += 1;
        if (ch === ")") {
          if (depth === 0) break;
          depth -= 1;
        }
        if (/\s/.test(ch) && depth === 0) break;
        index += 1;
      }
      url = source.slice(begin, index).replace(/\\([()])/g, "$1");
    }
    while (index < source.length && /\s/.test(source[index])) index += 1;
    let title = null;
    const quote = source[index];
    if (quote === '"' || quote === "'" || quote === "(") {
      const closer = quote === "(" ? ")" : quote;
      const close = source.indexOf(closer, index + 1);
      if (close === -1) return null;
      title = decodeEntities(source.slice(index + 1, close));
      index = close + 1;
      while (index < source.length && /\s/.test(source[index])) index += 1;
    }
    if (source[index] !== ")") return null;
    return { url: decodeEntities(url), title, next: index + 1 };
  }
  tryAutolink(source, start) {
    const close = source.indexOf(">", start + 1);
    if (close === -1) return null;
    const inside = source.slice(start + 1, close);
    if (/\s/.test(inside)) return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*$/.test(inside)) {
      return { node: autolinkNode(inside, [textNode(inside)]), next: close + 1 };
    }
    if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(inside)) {
      return { node: autolinkNode(`mailto:${inside}`, [textNode(inside)]), next: close + 1 };
    }
    return null;
  }
  tryInlineHtml(source, start) {
    const rest = source.slice(start);
    const comment = /^<!--[\s\S]*?-->/.exec(rest);
    if (comment) return { node: htmlNode(comment[0]), next: start + comment[0].length };
    const tag = /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*?)?\/?>/.exec(rest);
    if (tag) return { node: htmlNode(tag[0]), next: start + tag[0].length };
    const declaration = /^<![a-zA-Z][^>]*>/.exec(rest);
    if (declaration) return { node: htmlNode(declaration[0]), next: start + declaration[0].length };
    return null;
  }
  tryBareUrl(source, start) {
    if (this.options.autolink === false) return null;
    const rest = source.slice(start);
    const match = /^(https?:\/\/[^\s<]+|www\.[^\s<]+\.[^\s<]+)/.exec(rest);
    if (!match) return null;
    let urlText = match[1];
    let trimmed = 0;
    while (/[.,;:!?]$/.test(urlText)) {
      urlText = urlText.slice(0, -1);
      trimmed += 1;
    }
    while (urlText.endsWith(")") && countChar(urlText, ")") > countChar(urlText, "(")) {
      urlText = urlText.slice(0, -1);
      trimmed += 1;
    }
    if (urlText === "") return null;
    const href = urlText.startsWith("www.") ? `https://${urlText}` : urlText;
    return { node: autolinkNode(href, [textNode(urlText)]), next: start + urlText.length };
  }
  tryDelimited(source, start, delimiter, factory) {
    const contentStart = start + delimiter.length;
    if (source[contentStart] === undefined) return null;
    if (/\s/.test(source[contentStart])) return null;
    let search = contentStart;
    while (search < source.length) {
      const found = source.indexOf(delimiter, search);
      if (found === -1) return null;
      if (found === contentStart) {
        search = found + delimiter.length;
        continue;
      }
      const before = source[found - 1];
      if (/\s/.test(before)) {
        search = found + delimiter.length;
        continue;
      }
      const inner = source.slice(contentStart, found);
      if (inner.includes("\n\n")) return null;
      const children = this.parse(inner);
      return { node: factory(children), next: found + delimiter.length };
    }
    return null;
  }
  tryEmphasis(source, start, marker) {
    let run = 0;
    while (source[start + run] === marker) run += 1;
    const before = start === 0 ? "\n" : source[start - 1];
    if (marker === "_" && /[\p{L}\p{N}]/u.test(before)) return null;
    if (run >= 3) {
      const triple = this.tryDelimited(source, start, marker.repeat(3), (children) => strongNode([emphasisNode(children)]));
      if (triple) return triple;
    }
    if (run >= 2) {
      const strong = this.tryDelimited(source, start, marker.repeat(2), strongNode);
      if (strong) {
        if (marker === "_" && /[\p{L}\p{N}]/u.test(source[strong.next] ?? "")) return null;
        return strong;
      }
    }
    const single = this.tryDelimited(source, start, marker, emphasisNode);
    if (!single) return null;
    if (marker === "_" && /[\p{L}\p{N}]/u.test(source[single.next] ?? "")) return null;
    return single;
  }
}
function countChar(text, ch) {
  let count = 0;
  for (const current of text) if (current === ch) count += 1;
  return count;
}
function plainOf(node) {
  if (!node || !Array.isArray(node.children)) return "";
  return node.children.map((child) => child.value ?? plainOf(child)).join("");
}
export function stripInlineMarkup(value) {
  const parser = new InlineParser();
  const nodes = parser.parse(String(value ?? ""));
  return nodes.map((node) => node.value ?? node.alt ?? plainOf(node)).join("");
}
export function parseInline(input, context = {}) {
  return new InlineParser(context).parse(input);
}
export function extractInlineLinks(input, context = {}) {
  const nodes = parseInline(input, context);
  const links = [];
  const visit = (list) => {
    for (const node of list) {
      if (node.type === "link" || node.type === "autolink") links.push(node.url);
      if (Array.isArray(node.children)) visit(node.children);
    }
  };
  visit(nodes);
  return links;
}
