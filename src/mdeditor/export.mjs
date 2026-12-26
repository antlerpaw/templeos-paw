import { plainText } from "./ast.mjs";
import { parseMarkdown } from "./block.mjs";
import { buildOutline, outlineToHtml } from "./analysis.mjs";
import { renderHtml, renderText } from "./render.mjs";
import { escapeAttribute, escapeHtml, wrapText } from "./util.mjs";
export const EXPORT_THEMES = Object.freeze({
  light: {
    background: "#ffffff",
    foreground: "#1a1a2e",
    muted: "#666680",
    accent: "#6c5ce7",
    codeBackground: "#f4f4f8",
    border: "#e2e2ea",
    link: "#4834d4",
  },
  dark: {
    background: "#16161e",
    foreground: "#e6e6f0",
    muted: "#9a9ab0",
    accent: "#a29bfe",
    codeBackground: "#1f1f2b",
    border: "#2e2e3e",
    link: "#a29bfe",
  },
  sepia: {
    background: "#f7f0e1",
    foreground: "#433422",
    muted: "#8a7355",
    accent: "#b5651d",
    codeBackground: "#efe4cc",
    border: "#ddcdaa",
    link: "#9c4a12",
  },
  print: {
    background: "#ffffff",
    foreground: "#000000",
    muted: "#444444",
    accent: "#000000",
    codeBackground: "#f0f0f0",
    border: "#cccccc",
    link: "#000000",
  },
});
export function themeCss(themeName = "light") {
  const theme = EXPORT_THEMES[themeName] ?? EXPORT_THEMES.light;
  const lines = [];
  lines.push(":root {");
  lines.push(`  --md-bg: ${theme.background};`);
  lines.push(`  --md-fg: ${theme.foreground};`);
  lines.push(`  --md-muted: ${theme.muted};`);
  lines.push(`  --md-accent: ${theme.accent};`);
  lines.push(`  --md-code-bg: ${theme.codeBackground};`);
  lines.push(`  --md-border: ${theme.border};`);
  lines.push(`  --md-link: ${theme.link};`);
  lines.push("}");
  lines.push("body {");
  lines.push("  background: var(--md-bg);");
  lines.push("  color: var(--md-fg);");
  lines.push("  font-family: Georgia, 'Times New Roman', serif;");
  lines.push("  line-height: 1.65;");
  lines.push("  margin: 0 auto;");
  lines.push("  max-width: 760px;");
  lines.push("  padding: 2rem 1.25rem 4rem;");
  lines.push("}");
  lines.push("h1, h2, h3, h4, h5, h6 {");
  lines.push("  font-family: -apple-system, 'Segoe UI', sans-serif;");
  lines.push("  line-height: 1.25;");
  lines.push("  margin: 1.6em 0 0.6em;");
  lines.push("}");
  lines.push("h1 { font-size: 2rem; }");
  lines.push("h2 { font-size: 1.55rem; border-bottom: 1px solid var(--md-border); padding-bottom: 0.3em; }");
  lines.push("h3 { font-size: 1.25rem; }");
  lines.push("a { color: var(--md-link); }");
  lines.push("code {");
  lines.push("  background: var(--md-code-bg);");
  lines.push("  border-radius: 4px;");
  lines.push("  font-family: 'SF Mono', Consolas, monospace;");
  lines.push("  font-size: 0.88em;");
  lines.push("  padding: 0.15em 0.35em;");
  lines.push("}");
  lines.push("pre {");
  lines.push("  background: var(--md-code-bg);");
  lines.push("  border: 1px solid var(--md-border);");
  lines.push("  border-radius: 8px;");
  lines.push("  overflow-x: auto;");
  lines.push("  padding: 1rem;");
  lines.push("}");
  lines.push("pre code { background: none; padding: 0; }");
  lines.push("blockquote {");
  lines.push("  border-left: 4px solid var(--md-accent);");
  lines.push("  color: var(--md-muted);");
  lines.push("  margin: 1em 0;");
  lines.push("  padding: 0.2em 1em;");
  lines.push("}");
  lines.push("table { border-collapse: collapse; margin: 1em 0; width: 100%; }");
  lines.push("th, td { border: 1px solid var(--md-border); padding: 0.5em 0.75em; text-align: left; }");
  lines.push("th { background: var(--md-code-bg); }");
  lines.push("img { max-width: 100%; height: auto; }");
  lines.push("hr { border: none; border-top: 1px solid var(--md-border); margin: 2em 0; }");
  lines.push(".contains-task-list { list-style: none; padding-left: 0.5em; }");
  lines.push(".footnotes { color: var(--md-muted); font-size: 0.9em; }");
  lines.push(".toc { background: var(--md-code-bg); border-radius: 8px; padding: 1rem 1.5rem; }");
  lines.push(".tok-keyword { color: #d6336c; font-weight: 600; }");
  lines.push(".tok-string { color: #2b8a3e; }");
  lines.push(".tok-number { color: #e8590c; }");
  lines.push(".tok-comment { color: var(--md-muted); font-style: italic; }");
  lines.push(".tok-function { color: #1971c2; }");
  lines.push(".tok-type { color: #7048e8; }");
  lines.push(".tok-property { color: #0c8599; }");
  lines.push(".tok-operator { color: #c2255c; }");
  lines.push(".tok-tag { color: #d6336c; }");
  lines.push(".tok-attribute { color: #e8590c; }");
  lines.push(".tok-decorator { color: #7048e8; }");
  lines.push(".tok-variable { color: #0c8599; }");
  lines.push("@media print { body { max-width: none; padding: 0; } .toc { display: none; } }");
  return lines.join("\n");
}
export function exportHtmlDocument(input, options = {}) {
  const doc = typeof input === "string" ? parseMarkdown(input, options) : input;
  const frontmatter = doc.frontmatter ?? {};
  const title = options.title ?? frontmatter.title ?? firstHeadingText(doc) ?? "Document";
  const lang = options.lang ?? frontmatter.lang ?? "en";
  const description = options.description ?? frontmatter.description ?? "";
  const author = options.author ?? frontmatter.author ?? "";
  const body = renderHtml(doc, options);
  const toc = options.toc ? outlineToHtml(buildOutline(doc), { title: options.tocTitle ?? "Contents" }) : "";
  const parts = [];
  parts.push("<!DOCTYPE html>");
  parts.push(`<html lang="${escapeAttribute(lang)}">`);
  parts.push("<head>");
  parts.push('<meta charset="utf-8">');
  parts.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  parts.push(`<title>${escapeHtml(title)}</title>`);
  if (description) parts.push(`<meta name="description" content="${escapeAttribute(description)}">`);
  if (author) parts.push(`<meta name="author" content="${escapeAttribute(author)}">`);
  parts.push("<style>");
  parts.push(themeCss(options.theme ?? "light"));
  if (options.extraCss) parts.push(String(options.extraCss));
  parts.push("</style>");
  parts.push("</head>");
  parts.push("<body>");
  parts.push("<main>");
  if (toc) parts.push(toc);
  parts.push(body);
  parts.push("</main>");
  if (options.footer) parts.push(`<footer>${escapeHtml(options.footer)}</footer>`);
  parts.push("</body>");
  parts.push("</html>");
  return parts.join("\n") + "\n";
}
function firstHeadingText(doc) {
  for (const child of doc.children ?? []) {
    if (child.type === "heading") return plainText(child).trim() || null;
  }
  return null;
}
export function exportText(input, options = {}) {
  const doc = typeof input === "string" ? parseMarkdown(input, options) : input;
  const text = renderText(doc, options);
  if (options.width) return wrapText(text, options.width) + "\n";
  return text + "\n";
}
export function exportJson(input, options = {}) {
  const doc = typeof input === "string" ? parseMarkdown(input, options) : input;
  return JSON.stringify(doc, null, options.indent ?? 2) + "\n";
}
export function serializeInline(nodes) {
  return (nodes ?? []).map((node) => serializeInlineNode(node)).join("");
}
function serializeInlineNode(node) {
  switch (node.type) {
    case "text":
      return escapeMarkdownText(node.value);
    case "emphasis":
      return `*${serializeInline(node.children)}*`;
    case "strong":
      return `**${serializeInline(node.children)}**`;
    case "strikethrough":
      return `~~${serializeInline(node.children)}~~`;
    case "highlight":
      return `==${serializeInline(node.children)}==`;
    case "subscript":
      return `~${serializeInline(node.children)}~`;
    case "superscript":
      return `^${serializeInline(node.children)}^`;
    case "inlineCode": {
      const ticks = node.value.includes("`") ? "``" : "`";
      const pad = node.value.startsWith("`") || node.value.endsWith("`") ? " " : "";
      return `${ticks}${pad}${node.value}${pad}${ticks}`;
    }
    case "link": {
      const label = serializeInline(node.children);
      const title = node.title ? ` "${node.title.replaceAll('"', '\\"')}"` : "";
      return `[${label}](${node.url}${title})`;
    }
    case "autolink":
      return `<${node.url.replace(/^mailto:/, "")}>`;
    case "image": {
      const title = node.title ? ` "${node.title.replaceAll('"', '\\"')}"` : "";
      return `![${escapeMarkdownText(node.alt)}](${node.url}${title})`;
    }
    case "break":
      return "  \n";
    case "softBreak":
      return "\n";
    case "html":
      return node.value;
    case "footnoteReference":
      return `[^${node.identifier}]`;
    default:
      return serializeInline(node.children ?? []);
  }
}
export function escapeMarkdownText(value) {
  return String(value ?? "").replace(/([\\`*_{}[\]()#+\-.!|~<>])/g, "\\$1");
}
export function serializeBlock(node, depth = 0) {
  switch (node.type) {
    case "frontmatter":
      return `---\n${node.value}\n---`;
    case "heading":
      return `${"#".repeat(node.depth)} ${serializeInline(node.children)}`;
    case "paragraph":
      return serializeInline(node.children);
    case "blockquote": {
      const inner = (node.children ?? []).map((child) => serializeBlock(child, depth)).join("\n\n");
      return inner.split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n");
    }
    case "list":
      return serializeList(node, depth);
    case "codeBlock": {
      const fence = node.value.includes("```") ? "~~~~" : "```";
      const info = [node.lang, node.meta].filter(Boolean).join(" ");
      return `${fence}${info}\n${node.value}\n${fence}`;
    }
    case "mathBlock":
      return `$$\n${node.value}\n$$`;
    case "thematicBreak":
      return "---";
    case "table":
      return serializeTable(node);
    case "htmlBlock":
      return node.value;
    case "footnoteDefinition": {
      const inner = (node.children ?? []).map((child) => serializeBlock(child, depth)).join("\n\n");
      const lines = inner.split("\n");
      const first = `[^${node.identifier}]: ${lines[0] ?? ""}`;
      const rest = lines.slice(1).map((line) => (line === "" ? "" : `    ${line}`));
      return [first, ...rest].join("\n");
    }
    case "definitionList":
      return (node.children ?? []).map((child) => {
        if (child.type === "definitionTerm") return serializeInline(child.children);
        const inner = (child.children ?? []).map((grand) => serializeBlock(grand, depth)).join(" ");
        return `: ${inner}`;
      }).join("\n");
    default:
      return serializeInline(node.children ?? []);
  }
}
function serializeList(node, depth) {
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
    const first = blocks[0];
    if (first.type === "paragraph") lines.push(`${indent}${marker} ${task}${serializeInline(first.children)}`);
    else lines.push(`${indent}${marker} ${task}${serializeBlock(first, depth + 1)}`);
    for (const block of blocks.slice(1)) {
      if (block.type === "list") lines.push(serializeList(block, depth + 1));
      else {
        const text = serializeBlock(block, depth + 1);
        for (const line of text.split("\n")) lines.push(`${indent}  ${line}`);
      }
    }
    if (node.spread) lines.push("");
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}
function serializeTable(node) {
  const rows = node.children ?? [];
  if (rows.length === 0) return "";
  const formatRow = (row) => {
    const cells = (row.children ?? []).map((cell) => serializeInline(cell.children).replaceAll("|", "\\|"));
    return `| ${cells.join(" | ")} |`;
  };
  const alignRow = `| ${(node.align ?? []).map((align) => {
    if (align === "left") return ":---";
    if (align === "right") return "---:";
    if (align === "center") return ":---:";
    return "---";
  }).join(" | ")} |`;
  const lines = [formatRow(rows[0]), alignRow];
  for (const row of rows.slice(1)) lines.push(formatRow(row));
  return lines.join("\n");
}
export function serializeMarkdown(doc) {
  const children = doc && doc.type === "document" ? doc.children ?? [] : [doc];
  const parts = children.map((child) => serializeBlock(child)).filter((part) => part !== "");
  return parts.join("\n\n") + "\n";
}
export function formatMarkdown(source, options = {}) {
  const doc = parseMarkdown(String(source ?? ""), options);
  return serializeMarkdown(doc);
}
