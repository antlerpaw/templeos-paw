import { parseMarkdown } from "./block.mjs";
import { EditorBuffer } from "./editor.mjs";
import { renderHtml, renderText } from "./render.mjs";
import { buildOutline, documentStats, lintMarkdown, outlineToHtml, outlineToMarkdown, readability, wordCount } from "./analysis.mjs";
import { exportHtmlDocument, exportText, formatMarkdown, serializeMarkdown } from "./export.mjs";
export * from "./util.mjs";
export * from "./ast.mjs";
export * from "./inline.mjs";
export * from "./block.mjs";
export * from "./highlight.mjs";
export * from "./render.mjs";
export * from "./rope.mjs";
export * from "./editor.mjs";
export * from "./analysis.mjs";
export * from "./export.mjs";
export class MarkdownEditor {
  constructor(source = "", options = {}) {
    this.options = { ...options };
    this.buffer = new EditorBuffer(source, options);
    this.cachedSource = null;
    this.cachedDoc = null;
  }
  get source() {
    return this.buffer.text;
  }
  set source(value) {
    this.buffer.setText(value);
  }
  get selection() {
    return this.buffer.selection;
  }
  document() {
    const source = this.buffer.text;
    if (this.cachedDoc !== null && this.cachedSource === source) return this.cachedDoc;
    this.cachedDoc = parseMarkdown(source, this.options);
    this.cachedSource = source;
    return this.cachedDoc;
  }
  html(options = {}) {
    return renderHtml(this.document(), { ...this.options, ...options });
  }
  text(options = {}) {
    return renderText(this.document(), options);
  }
  outline(options = {}) {
    return buildOutline(this.document(), options);
  }
  tocMarkdown(options = {}) {
    return outlineToMarkdown(this.outline(options), options);
  }
  tocHtml(options = {}) {
    return outlineToHtml(this.outline(options), options);
  }
  stats() {
    return documentStats(this.document());
  }
  words() {
    return wordCount(this.document());
  }
  readability() {
    return readability(this.document());
  }
  lint(options = {}) {
    return lintMarkdown(this.source, { ...this.options, ...options });
  }
  exportHtml(options = {}) {
    return exportHtmlDocument(this.document(), { ...this.options, ...options });
  }
  exportText(options = {}) {
    return exportText(this.document(), options);
  }
  format() {
    const formatted = formatMarkdown(this.source, this.options);
    this.buffer.setText(formatted, { keepSelection: true });
    return formatted;
  }
  insert(text) {
    return this.buffer.insert(text);
  }
  insertHeading(depth = 1) {
    const line = this.buffer.currentLine();
    const text = this.buffer.getLine(line);
    const stripped = text.replace(/^#{1,6}\s+/, "");
    const start = this.buffer.positionToOffset(line, 0);
    const end = start + text.length;
    this.buffer.applyEdit(start, end, `${"#".repeat(depth)} ${stripped}`, "heading", { coalesce: false });
    return true;
  }
  toggleBold() {
    return this.buffer.toggleWrap("**");
  }
  toggleItalic() {
    return this.buffer.toggleWrap("*");
  }
  toggleCode() {
    return this.buffer.toggleWrap("`");
  }
  toggleStrikethrough() {
    return this.buffer.toggleWrap("~~");
  }
  insertLink(url = "https://example.com", label = "") {
    const selected = this.buffer.selectedText() || label || "link text";
    const start = this.buffer.selection.start;
    this.buffer.replaceSelection(`[${selected}](${url})`);
    this.buffer.setSelection(start + 1, start + 1 + selected.length);
    return true;
  }
  insertImage(url = "image.png", alt = "") {
    const selected = this.buffer.selectedText() || alt;
    this.buffer.replaceSelection(`![${selected}](${url})`);
    return true;
  }
  insertCodeBlock(lang = "", code = "") {
    const selected = this.buffer.selectedText() || code;
    this.buffer.replaceSelection(`\`\`\`${lang}\n${selected}\n\`\`\`\n`);
    return true;
  }
  insertTable(columns = 2, rows = 1) {
    const header = Array.from({ length: columns }, (_, i) => `Column ${i + 1}`);
    const separator = Array.from({ length: columns }, () => "---");
    const lines = [];
    lines.push(`| ${header.join(" | ")} |`);
    lines.push(`| ${separator.join(" | ")} |`);
    for (let row = 0; row < rows; row += 1) {
      const cells = Array.from({ length: columns }, () => "cell");
      lines.push(`| ${cells.join(" | ")} |`);
    }
    this.buffer.insert(lines.join("\n") + "\n", { kind: "table", coalesce: false });
    return true;
  }
  insertTaskList(items = ["task"]) {
    const lines = items.map((item) => `- [ ] ${item}`);
    this.buffer.insert(lines.join("\n") + "\n", { kind: "taskList", coalesce: false });
    return true;
  }
  toggleTask() {
    const line = this.buffer.currentLine();
    const text = this.buffer.getLine(line);
    const match = /^(\s*[-+*]\s+)\[([ xX])\]/.exec(text);
    if (!match) return false;
    const start = this.buffer.positionToOffset(line, match[1].length + 1);
    const next = match[2].toLowerCase() === "x" ? " " : "x";
    const cursor = this.buffer.cursor;
    this.buffer.applyEdit(start, start + 1, next, "toggleTask", { coalesce: false, selectionAfter: this.buffer.selection.clone() });
    this.buffer.setCursor(cursor);
    return true;
  }
  undo() {
    return this.buffer.undo();
  }
  redo() {
    return this.buffer.redo();
  }
  find(query, options = {}) {
    return this.buffer.find(query, options);
  }
  replaceAll(query, replacement, options = {}) {
    return this.buffer.replaceAll(query, replacement, options);
  }
  toMarkdown() {
    return serializeMarkdown(this.document());
  }
}
export function createEditor(source = "", options = {}) {
  return new MarkdownEditor(source, options);
}
export function markdownToHtml(source, options = {}) {
  return renderHtml(parseMarkdown(String(source ?? ""), options), options);
}
export function markdownToText(source, options = {}) {
  return renderText(parseMarkdown(String(source ?? ""), options), options);
}
