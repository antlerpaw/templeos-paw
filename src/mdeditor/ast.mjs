export const NODE_TYPES = Object.freeze([
  "document",
  "frontmatter",
  "heading",
  "paragraph",
  "text",
  "emphasis",
  "strong",
  "strikethrough",
  "highlight",
  "subscript",
  "superscript",
  "inlineCode",
  "link",
  "image",
  "autolink",
  "break",
  "softBreak",
  "html",
  "htmlBlock",
  "blockquote",
  "list",
  "listItem",
  "codeBlock",
  "mathBlock",
  "thematicBreak",
  "table",
  "tableRow",
  "tableCell",
  "footnoteDefinition",
  "footnoteReference",
  "definitionList",
  "definitionTerm",
  "definitionDescription",
]);
const TYPE_SET = new Set(NODE_TYPES);
export function isNode(value) {
  if (value === null) return false;
  if (typeof value !== "object") return false;
  if (typeof value.type !== "string") return false;
  return TYPE_SET.has(value.type);
}
export function position(line = 1, column = 1, offset = 0) {
  return {
    start: { line, column, offset },
    end: { line, column, offset },
  };
}
export function makeNode(type, props = {}, children = undefined) {
  if (!TYPE_SET.has(type)) throw new TypeError(`unknown node type: ${type}`);
  const node = { type, ...props };
  if (children !== undefined) node.children = children;
  return node;
}
export function documentNode(children, meta = {}) {
  return makeNode("document", { ...meta }, children);
}
export function headingNode(depth, children, raw = "") {
  const level = Math.min(6, Math.max(1, Math.floor(depth) || 1));
  return makeNode("heading", { depth: level, raw }, children);
}
export function paragraphNode(children) {
  return makeNode("paragraph", {}, children);
}
export function textNode(value) {
  return makeNode("text", { value: String(value ?? "") });
}
export function emphasisNode(children) {
  return makeNode("emphasis", {}, children);
}
export function strongNode(children) {
  return makeNode("strong", {}, children);
}
export function strikethroughNode(children) {
  return makeNode("strikethrough", {}, children);
}
export function highlightNode(children) {
  return makeNode("highlight", {}, children);
}
export function subscriptNode(children) {
  return makeNode("subscript", {}, children);
}
export function superscriptNode(children) {
  return makeNode("superscript", {}, children);
}
export function inlineCodeNode(value) {
  return makeNode("inlineCode", { value: String(value ?? "") });
}
export function linkNode(url, title, children) {
  return makeNode("link", { url: String(url ?? ""), title: title ?? null }, children);
}
export function imageNode(url, title, alt) {
  return makeNode("image", { url: String(url ?? ""), title: title ?? null, alt: String(alt ?? "") }, []);
}
export function autolinkNode(url, children) {
  return makeNode("autolink", { url: String(url ?? "") }, children);
}
export function breakNode() {
  return makeNode("break", {});
}
export function softBreakNode() {
  return makeNode("softBreak", {});
}
export function htmlNode(value) {
  return makeNode("html", { value: String(value ?? "") });
}
export function htmlBlockNode(value) {
  return makeNode("htmlBlock", { value: String(value ?? "") });
}
export function blockquoteNode(children) {
  return makeNode("blockquote", {}, children);
}
export function listNode(ordered, start, spread, children) {
  return makeNode("list", { ordered: Boolean(ordered), start: start ?? null, spread: Boolean(spread) }, children);
}
export function listItemNode(checked, spread, children) {
  return makeNode("listItem", { checked: checked ?? null, spread: Boolean(spread) }, children);
}
export function codeBlockNode(lang, meta, value, fenced = true) {
  return makeNode("codeBlock", {
    lang: lang ? String(lang) : null,
    meta: meta ? String(meta) : null,
    value: String(value ?? ""),
    fenced: Boolean(fenced),
  });
}
export function mathBlockNode(value) {
  return makeNode("mathBlock", { value: String(value ?? "") });
}
export function thematicBreakNode() {
  return makeNode("thematicBreak", {});
}
export function tableNode(align, children) {
  return makeNode("table", { align: [...align] }, children);
}
export function tableRowNode(children, header = false) {
  return makeNode("tableRow", { header: Boolean(header) }, children);
}
export function tableCellNode(children, align = null, header = false) {
  return makeNode("tableCell", { align, header: Boolean(header) }, children);
}
export function footnoteDefinitionNode(identifier, label, children) {
  return makeNode("footnoteDefinition", { identifier: String(identifier), label: String(label ?? identifier) }, children);
}
export function footnoteReferenceNode(identifier, label) {
  return makeNode("footnoteReference", { identifier: String(identifier), label: String(label ?? identifier) });
}
export function frontmatterNode(value, data) {
  return makeNode("frontmatter", { value: String(value ?? ""), data: data ?? {} });
}
export function walk(node, visitor, parent = null, index = -1) {
  if (!isNode(node)) return;
  const result = visitor(node, parent, index);
  if (result === false) return;
  const children = Array.isArray(node.children) ? node.children : [];
  for (let i = 0; i < children.length; i += 1) {
    walk(children[i], visitor, node, i);
  }
}
export function walkWithAncestors(node, visitor, ancestors = []) {
  if (!isNode(node)) return;
  const result = visitor(node, ancestors);
  if (result === false) return;
  const children = Array.isArray(node.children) ? node.children : [];
  const next = [...ancestors, node];
  for (const child of children) walkWithAncestors(child, visitor, next);
}
export function findAll(node, predicate) {
  const found = [];
  walk(node, (current, parent, index) => {
    if (predicate(current, parent, index)) found.push(current);
  });
  return found;
}
export function findFirst(node, predicate) {
  let found = null;
  walk(node, (current, parent, index) => {
    if (found !== null) return false;
    if (predicate(current, parent, index)) {
      found = current;
      return false;
    }
    return undefined;
  });
  return found;
}
export function findByType(node, type) {
  return findAll(node, (current) => current.type === type);
}
export function countByType(node) {
  const counts = {};
  walk(node, (current) => {
    counts[current.type] = (counts[current.type] ?? 0) + 1;
  });
  return counts;
}
export function plainText(node) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map((child) => plainText(child)).join("");
  if (!isNode(node)) return "";
  switch (node.type) {
    case "text":
      return node.value ?? "";
    case "inlineCode":
      return node.value ?? "";
    case "codeBlock":
      return node.value ?? "";
    case "mathBlock":
      return node.value ?? "";
    case "break":
      return "\n";
    case "softBreak":
      return "\n";
    case "image":
      return node.alt ?? "";
    case "thematicBreak":
      return "";
    case "html":
      return "";
    case "htmlBlock":
      return "";
    case "frontmatter":
      return "";
    case "footnoteReference":
      return "";
    case "tableCell":
      return (node.children ?? []).map((child) => plainText(child)).join("");
    case "tableRow":
      return (node.children ?? []).map((child) => plainText(child)).join("\t");
    case "table":
      return (node.children ?? []).map((child) => plainText(child)).join("\n");
    case "list":
      return (node.children ?? []).map((child) => plainText(child)).join("\n");
    case "listItem":
      return (node.children ?? []).map((child) => plainText(child)).join("\n");
    case "document":
      return (node.children ?? []).map((child) => plainText(child)).filter((part) => part !== "").join("\n\n");
    case "blockquote":
      return (node.children ?? []).map((child) => plainText(child)).filter((part) => part !== "").join("\n\n");
    default:
      return (node.children ?? []).map((child) => plainText(child)).join("");
  }
}
export function cloneNode(node) {
  if (!isNode(node)) return node;
  const copy = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "children") continue;
    if (Array.isArray(value)) copy[key] = [...value];
    else if (value !== null && typeof value === "object") copy[key] = structuredCloneSafe(value);
    else copy[key] = value;
  }
  if (Array.isArray(node.children)) copy.children = node.children.map((child) => cloneNode(child));
  return copy;
}
function structuredCloneSafe(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return { ...value };
  }
}
export function mapNode(node, transform) {
  if (!isNode(node)) return node;
  const copy = cloneNode(node);
  if (Array.isArray(copy.children)) copy.children = copy.children.map((child) => mapNode(child, transform));
  const replaced = transform(copy);
  return replaced === undefined ? copy : replaced;
}
export function filterChildren(node, predicate) {
  const copy = cloneNode(node);
  const prune = (current) => {
    if (!Array.isArray(current.children)) return;
    current.children = current.children.filter((child) => predicate(child, current));
    for (const child of current.children) prune(child);
  };
  prune(copy);
  return copy;
}
export function validateNode(node, path = "$", errors = []) {
  if (!isNode(node)) {
    errors.push(`${path}: not a valid node`);
    return errors;
  }
  if (node.type === "heading") {
    if (!Number.isInteger(node.depth) || node.depth < 1 || node.depth > 6) errors.push(`${path}: heading depth out of range`);
  }
  if (node.type === "text" && typeof node.value !== "string") errors.push(`${path}: text value must be string`);
  if (node.type === "link" && typeof node.url !== "string") errors.push(`${path}: link url must be string`);
  if (node.type === "image" && typeof node.alt !== "string") errors.push(`${path}: image alt must be string`);
  if (node.type === "codeBlock" && typeof node.value !== "string") errors.push(`${path}: code value must be string`);
  if (node.type === "table") {
    if (!Array.isArray(node.align)) errors.push(`${path}: table align must be array`);
    for (const row of node.children ?? []) {
      if (row.type !== "tableRow") errors.push(`${path}: table child must be tableRow`);
      if (Array.isArray(node.align) && (row.children ?? []).length !== node.align.length) {
        errors.push(`${path}: table row width mismatch`);
      }
    }
  }
  if (node.type === "list") {
    for (const item of node.children ?? []) {
      if (item.type !== "listItem") errors.push(`${path}: list child must be listItem`);
    }
  }
  const children = Array.isArray(node.children) ? node.children : [];
  children.forEach((child, index) => validateNode(child, `${path}.children[${index}]`, errors));
  return errors;
}
export function isValidDocument(node) {
  return validateNode(node).length === 0;
}
export function headingsOf(node) {
  return findByType(node, "heading");
}
export function linksOf(node) {
  const links = findByType(node, "link");
  const autolinks = findByType(node, "autolink");
  return [...links, ...autolinks];
}
export function imagesOf(node) {
  return findByType(node, "image");
}
export function codeBlocksOf(node) {
  return findByType(node, "codeBlock");
}
export function maxDepth(node, depth = 0) {
  if (!isNode(node)) return depth;
  const children = Array.isArray(node.children) ? node.children : [];
  if (children.length === 0) return depth;
  let best = depth;
  for (const child of children) best = Math.max(best, maxDepth(child, depth + 1));
  return best;
}
export function nodeCount(node) {
  let count = 0;
  walk(node, () => {
    count += 1;
  });
  return count;
}
export function mergeAdjacentText(children) {
  const out = [];
  for (const child of children ?? []) {
    const last = out[out.length - 1];
    if (last && last.type === "text" && child.type === "text") last.value += child.value;
    else if (child.type === "text" && child.value === "") continue;
    else out.push(child);
  }
  return out;
}
export function stripPositions(node) {
  const copy = cloneNode(node);
  walk(copy, (current) => {
    delete current.position;
  });
  return copy;
}
export function toJson(node, pretty = true) {
  return pretty ? JSON.stringify(node, null, 2) : JSON.stringify(node);
}
export function fromJson(value) {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  const errors = validateNode(parsed);
  if (errors.length > 0) throw new TypeError(`invalid AST: ${errors.join("; ")}`);
  return parsed;
}
