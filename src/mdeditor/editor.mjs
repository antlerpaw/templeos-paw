import { Rope } from "./rope.mjs";
import { clamp, escapeRegExp, normalizeNewlines } from "./util.mjs";
export class Selection {
  constructor(anchor = 0, head = anchor) {
    this.anchor = Math.max(0, Math.floor(anchor) || 0);
    this.head = Math.max(0, Math.floor(head) || 0);
  }
  get start() {
    return Math.min(this.anchor, this.head);
  }
  get end() {
    return Math.max(this.anchor, this.head);
  }
  get isEmpty() {
    return this.anchor === this.head;
  }
  get length() {
    return this.end - this.start;
  }
  get direction() {
    if (this.head > this.anchor) return "forward";
    if (this.head < this.anchor) return "backward";
    return "none";
  }
  collapse(toStart = false) {
    const at = toStart ? this.start : this.end;
    return new Selection(at, at);
  }
  clone() {
    return new Selection(this.anchor, this.head);
  }
  equals(other) {
    return other instanceof Selection && other.anchor === this.anchor && other.head === this.head;
  }
  toJSON() {
    return { anchor: this.anchor, head: this.head, start: this.start, end: this.end };
  }
}
export class EditorBuffer {
  constructor(text = "", options = {}) {
    this.rope = new Rope(normalizeNewlines(String(text ?? "")));
    this.selection = new Selection(0, 0);
    this.undoStack = [];
    this.redoStack = [];
    this.historyLimit = options.historyLimit ?? 500;
    this.tabWidth = options.tabWidth ?? 2;
    this.listeners = new Map();
    this.bookmarks = new Map();
    this.nextBookmarkId = 1;
    this.savedText = this.rope.toString();
    this.transactionDepth = 0;
    this.transactionEdits = null;
    this.lastEditKind = null;
    this.lastEditTime = 0;
    this.coalesceMs = options.coalesceMs ?? 800;
  }
  get text() {
    return this.rope.toString();
  }
  get length() {
    return this.rope.length;
  }
  get lineCount() {
    return this.rope.lineCount;
  }
  get cursor() {
    return this.selection.head;
  }
  get isDirty() {
    return this.text !== this.savedText;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(listener);
    return () => this.off(event, listener);
  }
  off(event, listener) {
    const set = this.listeners.get(event);
    if (set) set.delete(listener);
  }
  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) listener(payload);
  }
  setText(text, options = {}) {
    const before = this.text;
    const after = normalizeNewlines(String(text ?? ""));
    if (before === after) return false;
    this.applyEdit(0, before.length, after, "setText", options);
    if (options.keepSelection !== true) this.selection = new Selection(0, 0);
    return true;
  }
  markSaved() {
    this.savedText = this.text;
    this.emit("save", { text: this.text });
  }
  applyEdit(start, end, insertText, kind = "edit", options = {}) {
    const from = clamp(Math.floor(start) || 0, 0, this.length);
    const to = clamp(Math.floor(end) || 0, from, this.length);
    const inserted = normalizeNewlines(String(insertText ?? ""));
    const removed = this.rope.slice(from, to);
    if (removed === inserted) return false;
    const selectionBefore = this.selection.clone();
    this.rope.replace(from, to, inserted);
    const delta = inserted.length - removed.length;
    const edit = { start: from, removed, inserted, kind, selectionBefore, time: Date.now() };
    if (this.transactionDepth > 0) {
      this.transactionEdits.push(edit);
    } else if (options.record !== false) {
      this.recordHistory(edit, options);
    }
    if (options.selectionAfter) this.selection = options.selectionAfter.clone();
    else if (options.moveCursor !== false) {
      const at = from + inserted.length;
      this.selection = new Selection(at, at);
    } else {
      this.selection = adjustSelection(this.selection, from, to, delta);
    }
    this.adjustBookmarks(from, to, delta);
    this.emit("change", { start: from, removed, inserted, kind, text: this.text });
    this.emit("selection", { selection: this.selection.clone() });
    return true;
  }
  recordHistory(edit, options = {}) {
    const now = Date.now();
    const last = this.undoStack[this.undoStack.length - 1];
    const coalescable = options.coalesce !== false && last && !Array.isArray(last);
    const sameKind = coalescable && last.kind === edit.kind;
    const contiguous = coalescable && last.start + last.inserted.length === edit.start && edit.removed === "";
    const recent = now - this.lastEditTime <= this.coalesceMs;
    const wordBoundary = /\s/.test(edit.inserted);
    if (sameKind && contiguous && recent && !wordBoundary && (edit.kind === "insert" || edit.kind === "type")) {
      last.inserted += edit.inserted;
    } else {
      this.undoStack.push(edit);
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    }
    this.redoStack = [];
    this.lastEditKind = edit.kind;
    this.lastEditTime = now;
  }
  beginTransaction() {
    if (this.transactionDepth === 0) this.transactionEdits = [];
    this.transactionDepth += 1;
  }
  endTransaction() {
    if (this.transactionDepth === 0) return;
    this.transactionDepth -= 1;
    if (this.transactionDepth > 0) return;
    const edits = this.transactionEdits ?? [];
    this.transactionEdits = null;
    if (edits.length === 0) return;
    this.undoStack.push(edits);
    if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    this.redoStack = [];
  }
  transact(fn) {
    this.beginTransaction();
    try {
      return fn(this);
    } finally {
      this.endTransaction();
    }
  }
  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    const edits = Array.isArray(entry) ? [...entry].reverse() : [entry];
    for (const edit of edits) {
      this.rope.replace(edit.start, edit.start + edit.inserted.length, edit.removed);
      this.adjustBookmarks(edit.start, edit.start + edit.inserted.length, edit.removed.length - edit.inserted.length);
    }
    const first = Array.isArray(entry) ? entry[0] : entry;
    if (first.selectionBefore) this.selection = first.selectionBefore.clone();
    this.redoStack.push(entry);
    this.lastEditKind = null;
    this.emit("change", { kind: "undo", text: this.text });
    this.emit("selection", { selection: this.selection.clone() });
    return true;
  }
  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    const edits = Array.isArray(entry) ? entry : [entry];
    let lastEdit = null;
    for (const edit of edits) {
      this.rope.replace(edit.start, edit.start + edit.removed.length, edit.inserted);
      this.adjustBookmarks(edit.start, edit.start + edit.removed.length, edit.inserted.length - edit.removed.length);
      lastEdit = edit;
    }
    if (lastEdit) {
      const at = lastEdit.start + lastEdit.inserted.length;
      this.selection = new Selection(at, at);
    }
    this.undoStack.push(entry);
    this.lastEditKind = null;
    this.emit("change", { kind: "redo", text: this.text });
    this.emit("selection", { selection: this.selection.clone() });
    return true;
  }
  clearHistory() {
    this.undoStack = [];
    this.redoStack = [];
  }
  insert(text, options = {}) {
    const { start, end } = this.selection;
    return this.applyEdit(start, end, text, options.kind ?? "insert", options);
  }
  type(text) {
    return this.insert(text, { kind: "type" });
  }
  replaceSelection(text) {
    return this.insert(text, { kind: "replaceSelection", coalesce: false });
  }
  deleteSelection() {
    if (this.selection.isEmpty) return false;
    return this.applyEdit(this.selection.start, this.selection.end, "", "delete", { coalesce: false });
  }
  backspace() {
    if (!this.selection.isEmpty) return this.deleteSelection();
    const at = this.selection.head;
    if (at === 0) return false;
    const removed = this.rope.slice(at - 1, at);
    const edit = { start: at - 1, removed, inserted: "", kind: "backspace", selectionBefore: this.selection.clone(), time: Date.now() };
    this.rope.delete(at - 1, at);
    const last = this.undoStack[this.undoStack.length - 1];
    if (last && !Array.isArray(last) && last.kind === "backspace" && last.start === at && Date.now() - this.lastEditTime <= this.coalesceMs) {
      last.start = at - 1;
      last.removed = removed + last.removed;
    } else {
      this.undoStack.push(edit);
    }
    this.redoStack = [];
    this.lastEditTime = Date.now();
    this.selection = new Selection(at - 1, at - 1);
    this.emit("change", { kind: "backspace", text: this.text });
    return true;
  }
  deleteForward() {
    if (!this.selection.isEmpty) return this.deleteSelection();
    const at = this.selection.head;
    if (at >= this.length) return false;
    return this.applyEdit(at, at + 1, "", "deleteForward", { selectionAfter: new Selection(at, at), coalesce: false });
  }
  deleteWordBackward() {
    if (!this.selection.isEmpty) return this.deleteSelection();
    const at = this.selection.head;
    const target = this.wordBoundaryBefore(at);
    if (target === at) return false;
    return this.applyEdit(target, at, "", "deleteWord", { coalesce: false });
  }
  deleteWordForward() {
    if (!this.selection.isEmpty) return this.deleteSelection();
    const at = this.selection.head;
    const target = this.wordBoundaryAfter(at);
    if (target === at) return false;
    return this.applyEdit(at, target, "", "deleteWord", { selectionAfter: new Selection(at, at), coalesce: false });
  }
  setCursor(offset, extend = false) {
    const at = clamp(Math.floor(offset) || 0, 0, this.length);
    if (extend) this.selection = new Selection(this.selection.anchor, at);
    else this.selection = new Selection(at, at);
    this.emit("selection", { selection: this.selection.clone() });
    return this.selection;
  }
  setSelection(anchor, head) {
    const a = clamp(Math.floor(anchor) || 0, 0, this.length);
    const h = clamp(Math.floor(head ?? anchor) || 0, 0, this.length);
    this.selection = new Selection(a, h);
    this.emit("selection", { selection: this.selection.clone() });
    return this.selection;
  }
  selectRange(start, end) {
    return this.setSelection(start, end);
  }
  selectAll() {
    return this.setSelection(0, this.length);
  }
  selectedText() {
    return this.rope.slice(this.selection.start, this.selection.end);
  }
  moveLeft(extend = false) {
    if (!extend && !this.selection.isEmpty) return this.setCursor(this.selection.start);
    return this.setCursor(this.selection.head - 1, extend);
  }
  moveRight(extend = false) {
    if (!extend && !this.selection.isEmpty) return this.setCursor(this.selection.end);
    return this.setCursor(this.selection.head + 1, extend);
  }
  moveUp(extend = false) {
    const pos = this.rope.offsetToPosition(this.selection.head);
    if (pos.line === 0) return this.setCursor(0, extend);
    const target = this.rope.positionToOffset(pos.line - 1, pos.column);
    return this.setCursor(target, extend);
  }
  moveDown(extend = false) {
    const pos = this.rope.offsetToPosition(this.selection.head);
    if (pos.line >= this.lineCount - 1) return this.setCursor(this.length, extend);
    const target = this.rope.positionToOffset(pos.line + 1, pos.column);
    return this.setCursor(target, extend);
  }
  moveHome(extend = false) {
    const pos = this.rope.offsetToPosition(this.selection.head);
    const line = this.rope.getLine(pos.line);
    const firstNonSpace = line.search(/\S/);
    const lineStart = this.rope.lineStartOffset(pos.line);
    let target = lineStart;
    if (firstNonSpace > 0 && pos.column !== firstNonSpace) target = lineStart + firstNonSpace;
    return this.setCursor(target, extend);
  }
  moveEnd(extend = false) {
    const pos = this.rope.offsetToPosition(this.selection.head);
    return this.setCursor(this.rope.lineEndOffset(pos.line), extend);
  }
  moveWordLeft(extend = false) {
    return this.setCursor(this.wordBoundaryBefore(this.selection.head), extend);
  }
  moveWordRight(extend = false) {
    return this.setCursor(this.wordBoundaryAfter(this.selection.head), extend);
  }
  wordBoundaryBefore(offset) {
    const text = this.text;
    let index = clamp(offset, 0, text.length);
    while (index > 0 && /\s/.test(text[index - 1])) index -= 1;
    if (index > 0 && /[\p{L}\p{N}_]/u.test(text[index - 1])) {
      while (index > 0 && /[\p{L}\p{N}_]/u.test(text[index - 1])) index -= 1;
    } else {
      while (index > 0 && !/\s/.test(text[index - 1]) && !/[\p{L}\p{N}_]/u.test(text[index - 1])) index -= 1;
    }
    return index;
  }
  wordBoundaryAfter(offset) {
    const text = this.text;
    let index = clamp(offset, 0, text.length);
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (index < text.length && /[\p{L}\p{N}_]/u.test(text[index])) {
      while (index < text.length && /[\p{L}\p{N}_]/u.test(text[index])) index += 1;
    } else {
      while (index < text.length && !/\s/.test(text[index]) && !/[\p{L}\p{N}_]/u.test(text[index])) index += 1;
    }
    return index;
  }
  selectWordAt(offset = this.selection.head) {
    const text = this.text;
    const at = clamp(offset, 0, text.length);
    let start = at;
    let end = at;
    while (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) start -= 1;
    while (end < text.length && /[\p{L}\p{N}_]/u.test(text[end])) end += 1;
    return this.setSelection(start, end);
  }
  selectLine(line) {
    const target = line ?? this.rope.offsetToPosition(this.selection.head).line;
    const start = this.rope.lineStartOffset(target);
    const end = this.rope.lineEndOffset(target);
    return this.setSelection(start, end);
  }
  getLine(line) {
    return this.rope.getLine(line);
  }
  currentLine() {
    return this.rope.offsetToPosition(this.selection.head).line;
  }
  cursorPosition() {
    return this.rope.offsetToPosition(this.selection.head);
  }
  offsetToPosition(offset) {
    return this.rope.offsetToPosition(offset);
  }
  positionToOffset(line, column) {
    return this.rope.positionToOffset(line, column);
  }
  goToLine(line, column = 0) {
    const target = this.rope.positionToOffset(line, column);
    return this.setCursor(target);
  }
  indentSelection() {
    const startLine = this.rope.offsetToPosition(this.selection.start).line;
    const endPos = this.rope.offsetToPosition(this.selection.end);
    let endLine = endPos.line;
    if (endPos.column === 0 && endLine > startLine) endLine -= 1;
    const prefix = " ".repeat(this.tabWidth);
    return this.transact(() => {
      for (let line = endLine; line >= startLine; line -= 1) {
        const at = this.rope.lineStartOffset(line);
        if (this.rope.getLine(line) === "") continue;
        this.applyEdit(at, at, prefix, "indent", { moveCursor: false });
      }
      const start = this.rope.lineStartOffset(startLine);
      const end = this.rope.lineEndOffset(endLine);
      this.selection = new Selection(start, end);
      return true;
    });
  }
  outdentSelection() {
    const startLine = this.rope.offsetToPosition(this.selection.start).line;
    const endLine = this.rope.offsetToPosition(this.selection.end).line;
    return this.transact(() => {
      let changed = false;
      for (let line = endLine; line >= startLine; line -= 1) {
        const text = this.rope.getLine(line);
        const match = /^(?: {1,4}|\t)/.exec(text);
        if (!match) continue;
        const remove = Math.min(match[0].length, this.tabWidth === 0 ? match[0].length : Math.max(1, Math.min(match[0].length, this.tabWidth)));
        const at = this.rope.lineStartOffset(line);
        this.applyEdit(at, at + remove, "", "outdent", { moveCursor: false });
        changed = true;
      }
      const start = this.rope.lineStartOffset(startLine);
      const end = this.rope.lineEndOffset(Math.min(endLine, this.lineCount - 1));
      this.selection = new Selection(start, end);
      return changed;
    });
  }
  duplicateLine() {
    const line = this.currentLine();
    const start = this.rope.lineStartOffset(line);
    const end = this.rope.lineEndOffset(line);
    const text = this.rope.slice(start, end);
    const column = this.cursorPosition().column;
    this.applyEdit(end, end, `\n${text}`, "duplicateLine", { coalesce: false });
    this.goToLine(line + 1, column);
    return true;
  }
  deleteLine() {
    const line = this.currentLine();
    const start = this.rope.lineStartOffset(line);
    let end = this.rope.lineEndOffset(line);
    if (end < this.length) end += 1;
    else if (start > 0) {
      this.applyEdit(start - 1, end, "", "deleteLine", { coalesce: false });
      return true;
    }
    this.applyEdit(start, end, "", "deleteLine", { coalesce: false });
    return true;
  }
  moveLineUp() {
    const line = this.currentLine();
    if (line === 0) return false;
    const column = this.cursorPosition().column;
    const current = this.rope.getLine(line);
    const previous = this.rope.getLine(line - 1);
    const start = this.rope.lineStartOffset(line - 1);
    const end = this.rope.lineEndOffset(line);
    this.applyEdit(start, end, `${current}\n${previous}`, "moveLine", { coalesce: false });
    this.goToLine(line - 1, column);
    return true;
  }
  moveLineDown() {
    const line = this.currentLine();
    if (line >= this.lineCount - 1) return false;
    const column = this.cursorPosition().column;
    const current = this.rope.getLine(line);
    const next = this.rope.getLine(line + 1);
    const start = this.rope.lineStartOffset(line);
    const end = this.rope.lineEndOffset(line + 1);
    this.applyEdit(start, end, `${next}\n${current}`, "moveLine", { coalesce: false });
    this.goToLine(line + 1, column);
    return true;
  }
  wrapSelection(before, after = before, placeholder = "") {
    const selected = this.selectedText() || placeholder;
    const start = this.selection.start;
    const replacement = `${before}${selected}${after}`;
    this.applyEdit(this.selection.start, this.selection.end, replacement, "wrap", { coalesce: false });
    const innerStart = start + before.length;
    this.selection = new Selection(innerStart, innerStart + selected.length);
    return true;
  }
  toggleWrap(marker) {
    const { start, end } = this.selection;
    const before = this.rope.slice(Math.max(0, start - marker.length), start);
    const after = this.rope.slice(end, end + marker.length);
    if (before === marker && after === marker) {
      const selected = this.selectedText();
      this.transact(() => {
        this.applyEdit(end, end + marker.length, "", "unwrap", { moveCursor: false });
        this.applyEdit(start - marker.length, start, "", "unwrap", { moveCursor: false });
      });
      this.selection = new Selection(start - marker.length, start - marker.length + selected.length);
      return false;
    }
    this.wrapSelection(marker, marker);
    return true;
  }
  toggleLinePrefix(prefix) {
    const startLine = this.rope.offsetToPosition(this.selection.start).line;
    const endLine = this.rope.offsetToPosition(this.selection.end).line;
    let allHave = true;
    for (let line = startLine; line <= endLine; line += 1) {
      if (!this.rope.getLine(line).startsWith(prefix)) allHave = false;
    }
    this.transact(() => {
      for (let line = endLine; line >= startLine; line -= 1) {
        const at = this.rope.lineStartOffset(line);
        if (allHave) this.applyEdit(at, at + prefix.length, "", "togglePrefix", { moveCursor: false });
        else this.applyEdit(at, at, prefix, "togglePrefix", { moveCursor: false });
      }
    });
    const start = this.rope.lineStartOffset(startLine);
    const end = this.rope.lineEndOffset(endLine);
    this.selection = new Selection(start, end);
    return !allHave;
  }
  insertNewline() {
    const pos = this.cursorPosition();
    const lineText = this.rope.getLine(pos.line);
    const indent = /^[ \t]*/.exec(lineText)[0];
    const beforeCursor = lineText.slice(0, pos.column);
    const listMatch = /^(\s*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(beforeCursor);
    if (listMatch) {
      const content = listMatch[4];
      if (content.trim() === "") {
        const lineStart = this.rope.lineStartOffset(pos.line);
        this.applyEdit(lineStart, this.selection.head, indent, "newline", { coalesce: false });
        return true;
      }
      let marker = listMatch[2];
      const ordered = /^(\d+)([.)])$/.exec(marker);
      if (ordered) marker = `${Number.parseInt(ordered[1], 10) + 1}${ordered[2]}`;
      const task = listMatch[3] ? "[ ] " : "";
      this.insert(`\n${listMatch[1]}${marker} ${task}`, { kind: "newline", coalesce: false });
      return true;
    }
    const quoteMatch = /^(\s*>\s?)/.exec(beforeCursor);
    if (quoteMatch) {
      this.insert(`\n${quoteMatch[1]}`, { kind: "newline", coalesce: false });
      return true;
    }
    this.insert(`\n${indent}`, { kind: "newline", coalesce: false });
    return true;
  }
  find(query, options = {}) {
    const results = this.findAll(query, options);
    if (results.length === 0) return null;
    const from = options.from ?? this.selection.end;
    const next = results.find((match) => match.start >= from) ?? (options.wrap === false ? null : results[0]);
    if (next && options.select !== false) this.setSelection(next.start, next.end);
    return next;
  }
  findPrevious(query, options = {}) {
    const results = this.findAll(query, options);
    if (results.length === 0) return null;
    const from = options.from ?? this.selection.start;
    const previous = [...results].reverse().find((match) => match.end <= from) ?? (options.wrap === false ? null : results[results.length - 1]);
    if (previous && options.select !== false) this.setSelection(previous.start, previous.end);
    return previous;
  }
  findAll(query, options = {}) {
    const pattern = buildSearchPattern(query, options);
    if (!pattern) return [];
    const text = this.text;
    const results = [];
    let match;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(text)) !== null) {
      results.push({
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        groups: match.slice(1),
        position: this.rope.offsetToPosition(match.index),
      });
      if (match[0] === "") pattern.lastIndex += 1;
      if (results.length >= (options.limit ?? 10000)) break;
    }
    return results;
  }
  countMatches(query, options = {}) {
    return this.findAll(query, options).length;
  }
  replaceNext(query, replacement, options = {}) {
    const match = this.find(query, { ...options, select: true });
    if (!match) return false;
    const text = expandReplacement(String(replacement ?? ""), match);
    this.applyEdit(match.start, match.end, text, "replace", { coalesce: false });
    return true;
  }
  replaceAll(query, replacement, options = {}) {
    const matches = this.findAll(query, options);
    if (matches.length === 0) return 0;
    this.transact(() => {
      for (let i = matches.length - 1; i >= 0; i -= 1) {
        const match = matches[i];
        const text = expandReplacement(String(replacement ?? ""), match);
        this.applyEdit(match.start, match.end, text, "replaceAll", { moveCursor: false });
      }
    });
    return matches.length;
  }
  addBookmark(offset = this.selection.head, label = "") {
    const id = this.nextBookmarkId;
    this.nextBookmarkId += 1;
    this.bookmarks.set(id, { id, offset: clamp(offset, 0, this.length), label });
    return id;
  }
  removeBookmark(id) {
    return this.bookmarks.delete(id);
  }
  listBookmarks() {
    return [...this.bookmarks.values()].sort((a, b) => a.offset - b.offset);
  }
  goToBookmark(id) {
    const bookmark = this.bookmarks.get(id);
    if (!bookmark) return false;
    this.setCursor(bookmark.offset);
    return true;
  }
  adjustBookmarks(start, end, delta) {
    for (const bookmark of this.bookmarks.values()) {
      if (bookmark.offset > end) bookmark.offset += delta;
      else if (bookmark.offset > start) bookmark.offset = start;
      bookmark.offset = clamp(bookmark.offset, 0, this.length);
    }
  }
  snapshot() {
    return {
      text: this.text,
      selection: this.selection.toJSON(),
      bookmarks: this.listBookmarks(),
      dirty: this.isDirty,
    };
  }
  restore(snapshot) {
    this.rope = new Rope(normalizeNewlines(String(snapshot.text ?? "")));
    this.selection = new Selection(snapshot.selection?.anchor ?? 0, snapshot.selection?.head ?? 0);
    this.bookmarks = new Map((snapshot.bookmarks ?? []).map((bookmark) => [bookmark.id, { ...bookmark }]));
    this.clearHistory();
    this.emit("change", { kind: "restore", text: this.text });
  }
}
function adjustSelection(selection, start, end, delta) {
  const adjust = (offset) => {
    if (offset <= start) return offset;
    if (offset >= end) return offset + delta;
    return start;
  };
  return new Selection(adjust(selection.anchor), adjust(selection.head));
}
export function buildSearchPattern(query, options = {}) {
  const source = query instanceof RegExp ? query.source : String(query ?? "");
  if (source === "") return null;
  let patternSource = options.regex || query instanceof RegExp ? source : escapeRegExp(source);
  if (options.wholeWord) patternSource = `\\b(?:${patternSource})\\b`;
  let flags = "g";
  if (options.caseSensitive !== true) flags += "i";
  if (options.multiline) flags += "m";
  if (options.dotAll) flags += "s";
  if (query instanceof RegExp) {
    if (query.flags.includes("m") && !flags.includes("m")) flags += "m";
    if (query.flags.includes("s") && !flags.includes("s")) flags += "s";
    if (query.flags.includes("u")) flags += "u";
  }
  try {
    return new RegExp(patternSource, flags);
  } catch {
    return null;
  }
}
export function expandReplacement(replacement, match) {
  return replacement.replace(/\$(\$|&|\d{1,2})/g, (whole, token) => {
    if (token === "$") return "$";
    if (token === "&") return match.text;
    const group = match.groups[Number.parseInt(token, 10) - 1];
    return group ?? "";
  });
}
