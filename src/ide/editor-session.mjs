import { TextEditor } from "../doldoc/editor.mjs";
import { highlightLines, highlightToAnsi, highlightToHtml } from "../doldoc/highlight.mjs";
import { normalizePath, languageOf } from "./project.mjs";
import { wordAt } from "./symbols.mjs";
const BRACKET_PAIRS = { "(": ")", "[": "]", "{": "}" };
const BRACKET_CLOSERS = { ")": "(", "]": "[", "}": "{" };
export class EditorTab {
  constructor(path, content = "", options = {}) {
    this.path = normalizePath(path);
    this.editor = new TextEditor(String(content ?? ""), {
      tabWidth: options.tabWidth ?? 2,
      useTabs: options.useTabs ?? false,
    });
    this.pinned = options.pinned ?? false;
    this.preview = options.preview ?? false;
    this.scrollTop = 0;
    this.foldedLines = new Set();
    this.lastActivatedAt = options.now ?? 0;
    this.viewState = { cursor: 0, anchor: null, scrollTop: 0 };
  }
  get language() {
    return languageOf(this.path);
  }
  get text() {
    return this.editor.text;
  }
  get dirty() {
    return this.editor.dirty;
  }
  get lineCount() {
    return this.editor.lineCount;
  }
  captureViewState() {
    this.viewState = {
      cursor: this.editor.cursor,
      anchor: this.editor.anchor,
      scrollTop: this.scrollTop,
      foldedLines: [...this.foldedLines],
    };
    return this.viewState;
  }
  restoreViewState(state = this.viewState) {
    this.editor.cursor = Math.min(state.cursor ?? 0, this.editor.length);
    this.editor.anchor = state.anchor ?? null;
    this.scrollTop = state.scrollTop ?? 0;
    this.foldedLines = new Set(state.foldedLines ?? []);
  }
  setText(text, options = {}) {
    const cursor = this.editor.cursor;
    this.editor.setText(String(text ?? ""), { keepHistory: options.keepHistory ?? false });
    if (options.keepCursor) this.editor.cursor = Math.min(cursor, this.editor.length);
    if (options.markSaved) this.editor.markSaved();
  }
  markSaved() {
    this.editor.markSaved();
  }
  summary(active = false) {
    return {
      path: this.path,
      name: this.path.split("/").pop(),
      language: this.language,
      dirty: this.dirty,
      pinned: this.pinned,
      preview: this.preview,
      active,
      lineCount: this.lineCount,
      cursorLine: this.editor.cursorLine + 1,
      cursorColumn: this.editor.cursorCol + 1,
    };
  }
}
export class EditorSession {
  constructor(project, options = {}) {
    this.project = project;
    this.tabs = new Map();
    this.tabOrder = [];
    this.activePath = null;
    this.options = options;
    this.listeners = new Set();
    this.closedStack = [];
    this.diagnostics = options.diagnostics ?? null;
    this.breakpoints = options.breakpoints ?? null;
    this.coverage = null;
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(kind, detail = {}) {
    const event = { kind, ...detail };
    for (const listener of [...this.listeners]) listener(event);
    return event;
  }
  open(path, options = {}) {
    const normalized = normalizePath(path);
    const file = this.project.getFile(normalized);
    let tab = this.tabs.get(normalized);
    if (!tab) {
      if (options.preview) this.closePreviewTabs();
      tab = new EditorTab(normalized, file.content, {
        tabWidth: this.project.config.tabWidth,
        useTabs: this.project.config.useTabs,
        preview: options.preview ?? false,
        pinned: options.pinned ?? false,
      });
      tab.editor.markSaved();
      this.tabs.set(normalized, tab);
      const insertAt = options.afterActive && this.activePath
        ? this.tabOrder.indexOf(this.activePath) + 1
        : this.tabOrder.length;
      this.tabOrder.splice(insertAt, 0, normalized);
      this.emit("tab-opened", { path: normalized });
    } else if (options.preview === false) {
      tab.preview = false;
    }
    this.activate(normalized);
    if (options.line) this.goToLine(options.line, options.column ?? 1);
    this.project.touchRecent(normalized);
    return tab;
  }
  closePreviewTabs() {
    for (const path of [...this.tabOrder]) {
      const tab = this.tabs.get(path);
      if (tab?.preview && !tab.dirty && path !== this.activePath) this.close(path, { force: true });
    }
  }
  activate(path) {
    const normalized = normalizePath(path);
    if (!this.tabs.has(normalized)) throw new Error(`tab is not open: ${path}`);
    if (this.activePath && this.tabs.has(this.activePath)) this.tabs.get(this.activePath).captureViewState();
    this.activePath = normalized;
    const tab = this.tabs.get(normalized);
    tab.lastActivatedAt = Date.now();
    this.emit("tab-activated", { path: normalized });
    return tab;
  }
  activeTab() {
    return this.activePath ? this.tabs.get(this.activePath) ?? null : null;
  }
  activeEditor() {
    return this.activeTab()?.editor ?? null;
  }
  tab(path) {
    return this.tabs.get(normalizePath(path)) ?? null;
  }
  isOpen(path) {
    return this.tabs.has(normalizePath(path));
  }
  close(path = this.activePath, options = {}) {
    if (!path) return false;
    const normalized = normalizePath(path);
    const tab = this.tabs.get(normalized);
    if (!tab) return false;
    if (tab.dirty && !options.force) throw new Error(`tab has unsaved changes: ${normalized}`);
    tab.captureViewState();
    this.closedStack.push({ path: normalized, viewState: tab.viewState });
    if (this.closedStack.length > 20) this.closedStack.shift();
    const index = this.tabOrder.indexOf(normalized);
    this.tabs.delete(normalized);
    this.tabOrder = this.tabOrder.filter((p) => p !== normalized);
    if (this.activePath === normalized) {
      const next = this.tabOrder[Math.min(index, this.tabOrder.length - 1)] ?? null;
      this.activePath = null;
      if (next) this.activate(next);
    }
    this.emit("tab-closed", { path: normalized });
    return true;
  }
  reopenClosed() {
    const closed = this.closedStack.pop();
    if (!closed || !this.project.hasFile(closed.path)) return null;
    const tab = this.open(closed.path);
    tab.restoreViewState(closed.viewState);
    return tab;
  }
  closeOthers(path = this.activePath, options = {}) {
    const keep = normalizePath(path);
    let closed = 0;
    for (const candidate of [...this.tabOrder]) {
      if (candidate === keep) continue;
      const tab = this.tabs.get(candidate);
      if (tab.pinned && !options.includePinned) continue;
      if (this.close(candidate, options)) closed++;
    }
    return closed;
  }
  closeSaved() {
    let closed = 0;
    for (const candidate of [...this.tabOrder]) {
      if (!this.tabs.get(candidate).dirty && candidate !== this.activePath) {
        if (this.close(candidate, { force: true })) closed++;
      }
    }
    return closed;
  }
  moveTab(path, toIndex) {
    const normalized = normalizePath(path);
    const from = this.tabOrder.indexOf(normalized);
    if (from === -1) throw new Error(`tab is not open: ${path}`);
    const target = Math.max(0, Math.min(this.tabOrder.length - 1, toIndex));
    this.tabOrder.splice(from, 1);
    this.tabOrder.splice(target, 0, normalized);
    return [...this.tabOrder];
  }
  cycleTab(delta = 1) {
    if (this.tabOrder.length === 0) return null;
    const index = this.tabOrder.indexOf(this.activePath);
    const next = this.tabOrder[(index + delta + this.tabOrder.length) % this.tabOrder.length];
    return this.activate(next);
  }
  setPinned(path, pinned = true) {
    const tab = this.tab(path);
    if (!tab) throw new Error(`tab is not open: ${path}`);
    tab.pinned = pinned;
    if (pinned) tab.preview = false;
    return tab;
  }
  syncTabToProject(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) return null;
    return this.project.writeFile(tab.path, tab.text);
  }
  syncAllToProject() {
    return this.tabOrder.map((path) => this.syncTabToProject(path));
  }
  save(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) throw new Error("no tab to save");
    this.syncTabToProject(tab.path);
    const saved = this.project.saveFile(tab.path);
    tab.markSaved();
    this.emit("tab-saved", { path: tab.path });
    return saved;
  }
  saveAll() {
    return this.tabOrder.filter((path) => this.tabs.get(path).dirty).map((path) => this.save(path));
  }
  reloadFromProject(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) return null;
    tab.setText(this.project.readFile(tab.path), { keepCursor: true });
    tab.markSaved();
    return tab;
  }
  renamePath(oldPath, newPath) {
    const from = normalizePath(oldPath);
    const to = normalizePath(newPath);
    const tab = this.tabs.get(from);
    if (!tab) return false;
    this.tabs.delete(from);
    tab.path = to;
    this.tabs.set(to, tab);
    this.tabOrder = this.tabOrder.map((p) => (p === from ? to : p));
    if (this.activePath === from) this.activePath = to;
    return true;
  }
  handleKey(key) {
    const editor = this.activeEditor();
    if (!editor) return false;
    const handled = editor.handleKey(key);
    if (handled) {
      this.syncTabToProject();
      this.emit("edited", { path: this.activePath });
    }
    return handled;
  }
  insertText(text) {
    const editor = this.activeEditor();
    if (!editor) throw new Error("no active editor");
    editor.insert(String(text));
    this.syncTabToProject();
    this.emit("edited", { path: this.activePath });
    return editor.text;
  }
  goToLine(line, column = 1) {
    const editor = this.activeEditor();
    if (!editor) throw new Error("no active editor");
    editor.goToLine(Math.max(0, line - 1), Math.max(0, column - 1));
    this.ensureCursorVisible();
    return this.cursorPosition();
  }
  cursorPosition() {
    const tab = this.activeTab();
    if (!tab) return null;
    return {
      path: tab.path,
      line: tab.editor.cursorLine + 1,
      column: tab.editor.cursorCol + 1,
      offset: tab.editor.cursor,
      selection: tab.editor.selectionRange(),
      selectedText: tab.editor.selectedText(),
    };
  }
  ensureCursorVisible(height = 30) {
    const tab = this.activeTab();
    if (!tab) return 0;
    const cursorLine = tab.editor.cursorLine;
    if (cursorLine < tab.scrollTop) tab.scrollTop = cursorLine;
    if (cursorLine >= tab.scrollTop + height) tab.scrollTop = cursorLine - height + 1;
    tab.scrollTop = Math.max(0, tab.scrollTop);
    return tab.scrollTop;
  }
  scrollBy(delta, height = 30) {
    const tab = this.activeTab();
    if (!tab) return 0;
    const maxTop = Math.max(0, tab.lineCount - height);
    tab.scrollTop = Math.max(0, Math.min(maxTop, tab.scrollTop + delta));
    return tab.scrollTop;
  }
  gutterForLine(path, line) {
    const diagnostics = this.diagnostics ? this.diagnostics.forLine(path, line) : [];
    const breakpoint = this.breakpoints ? this.breakpoints.get(path, line) : null;
    const coverageHits = this.coverage?.hits?.[line] ?? null;
    const executable = this.coverage ? (this.coverage.executable ?? []).includes(line) : false;
    return {
      line,
      breakpoint: breakpoint ? { enabled: breakpoint.enabled, condition: breakpoint.condition ?? null } : null,
      diagnostics: diagnostics.map((d) => ({ severity: d.severity, message: d.message, code: d.code })),
      worstSeverity: diagnostics.length
        ? [...diagnostics].sort((a, b) => a.severity.localeCompare(b.severity))[0].severity
        : null,
      coverage: executable ? { hits: coverageHits ?? 0, covered: (coverageHits ?? 0) > 0 } : null,
    };
  }
  view(options = {}) {
    const tab = this.activeTab();
    if (!tab) return null;
    const height = options.height ?? 30;
    if (options.scrollTop !== undefined) tab.scrollTop = options.scrollTop;
    this.ensureCursorVisible(height);
    const raw = tab.editor.view(height, tab.scrollTop);
    tab.scrollTop = raw.top;
    const highlighted = tab.language === "pawlang" ? highlightLines(tab.text) : null;
    const rows = raw.rows.map((row) => {
      const line = row.line + 1;
      return {
        line,
        number: String(line).padStart(String(tab.lineCount).length, " "),
        text: row.text,
        spans: highlighted ? highlighted[row.line] ?? [] : [{ text: row.text, kind: "plain" }],
        isCursorLine: row.isCursorLine,
        folded: tab.foldedLines.has(line),
        gutter: this.gutterForLine(tab.path, line),
      };
    });
    return {
      path: tab.path,
      language: tab.language,
      top: raw.top + 1,
      height,
      totalLines: tab.lineCount,
      cursorLine: raw.cursorLine + 1,
      cursorColumn: raw.cursorCol + 1,
      selection: raw.selection,
      dirty: tab.dirty,
      rows,
      status: tab.editor.statusLine(),
    };
  }
  highlightedHtml(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) return "";
    return highlightToHtml(tab.text);
  }
  highlightedAnsi(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) return "";
    return highlightToAnsi(tab.text);
  }
  wordAtCursor() {
    const tab = this.activeTab();
    if (!tab) return null;
    return wordAt(tab.text, tab.editor.cursorLine + 1, tab.editor.cursorCol + 1);
  }
  bracketMatchAtCursor() {
    const tab = this.activeTab();
    if (!tab) return null;
    const text = tab.text;
    let index = tab.editor.cursor;
    if (!BRACKET_PAIRS[text[index]] && !BRACKET_CLOSERS[text[index]]) index--;
    const ch = text[index];
    if (BRACKET_PAIRS[ch]) {
      const closer = BRACKET_PAIRS[ch];
      let depth = 0;
      for (let i = index; i < text.length; i++) {
        if (text[i] === ch) depth++;
        if (text[i] === closer) {
          depth--;
          if (depth === 0) return { open: index, close: i, pair: ch + closer };
        }
      }
      return { open: index, close: -1, pair: ch + closer, unmatched: true };
    }
    if (BRACKET_CLOSERS[ch]) {
      const opener = BRACKET_CLOSERS[ch];
      let depth = 0;
      for (let i = index; i >= 0; i--) {
        if (text[i] === ch) depth++;
        if (text[i] === opener) {
          depth--;
          if (depth === 0) return { open: i, close: index, pair: opener + ch };
        }
      }
      return { open: -1, close: index, pair: opener + ch, unmatched: true };
    }
    return null;
  }
  toggleFold(line) {
    const tab = this.activeTab();
    if (!tab) return false;
    if (tab.foldedLines.has(line)) tab.foldedLines.delete(line);
    else tab.foldedLines.add(line);
    return tab.foldedLines.has(line);
  }
  foldableLines(path = this.activePath) {
    const tab = this.tab(path);
    if (!tab) return [];
    const result = [];
    tab.editor.lines().forEach((text, index) => {
      if (/\{\s*$/.test(text) || /\bfn\b.*\{/.test(text)) result.push(index + 1);
    });
    return result;
  }
  tabsSummary() {
    return this.tabOrder.map((path) => this.tabs.get(path).summary(path === this.activePath));
  }
  dirtyTabs() {
    return this.tabsSummary().filter((tab) => tab.dirty);
  }
  state() {
    return {
      activePath: this.activePath,
      tabs: this.tabsSummary(),
      cursor: this.cursorPosition(),
    };
  }
}
export function createEditorSession(project, options) {
  return new EditorSession(project, options);
}
