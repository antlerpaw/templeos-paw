// Text editor core: gap-buffer storage, cursor/selection, undo/redo with
// transaction coalescing, word/line movement, and search integration.
// Headless by design — a terminal or canvas front-end reads `view()` and
// feeds key names into `handleKey()`.

import { GapBuffer, Rope } from './rope.mjs';
import { findAll, findNext, findPrevious, replaceAll } from './search.mjs';

const WORD_CHAR = /[\p{L}\p{N}_]/u;

export class TextEditor {
  constructor(text = '', options = {}) {
    this.buffer = new GapBuffer(String(text).replace(/\r\n?/g, '\n'));
    this.cursor = 0;
    this.anchor = null; // selection anchor offset, null = no selection
    this.goalCol = null; // remembered column for vertical movement
    this.tabWidth = options.tabWidth ?? 4;
    this.useTabs = options.useTabs ?? false;
    this.undoStack = [];
    this.redoStack = [];
    this.undoLimit = options.undoLimit ?? 500;
    this.clipboard = options.clipboard ?? '';
    this.dirty = false;
    this.savedLength = this.buffer.length;
    this._transaction = null;
    this._lastEditKind = null;
    this.listeners = new Set();
  }

  // ---- document access -------------------------------------------------
  get text() {
    return this.buffer.toString();
  }

  get length() {
    return this.buffer.length;
  }

  get lineCount() {
    return this.buffer.lineCount;
  }

  lines() {
    return this.buffer.lines();
  }

  lineAt(line) {
    return this.buffer.lineAt(line);
  }

  get cursorLine() {
    return this.buffer.positionAt(this.cursor).line;
  }

  get cursorCol() {
    return this.buffer.positionAt(this.cursor).col;
  }

  position() {
    return this.buffer.positionAt(this.cursor);
  }

  setText(text, { keepHistory = false } = {}) {
    this.buffer = new GapBuffer(String(text).replace(/\r\n?/g, '\n'));
    this.cursor = Math.min(this.cursor, this.length);
    this.anchor = null;
    if (!keepHistory) {
      this.undoStack = [];
      this.redoStack = [];
    }
    this.dirty = false;
    this.savedLength = this.length;
    this.emit('load');
  }

  markSaved() {
    this.dirty = false;
    this.savedLength = this.length;
    this.emit('save');
  }

  toRope() {
    return Rope.fromText(this.text);
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(kind) {
    for (const listener of this.listeners) listener({ kind, editor: this });
  }

  // ---- selection -------------------------------------------------------
  get hasSelection() {
    return this.anchor !== null && this.anchor !== this.cursor;
  }

  selectionRange() {
    if (!this.hasSelection) return { start: this.cursor, end: this.cursor };
    return {
      start: Math.min(this.anchor, this.cursor),
      end: Math.max(this.anchor, this.cursor),
    };
  }

  selectedText() {
    const { start, end } = this.selectionRange();
    return this.buffer.slice(start, end);
  }

  select(start, end) {
    this.anchor = clamp(start, this.length);
    this.cursor = clamp(end, this.length);
    this.goalCol = null;
    this.emit('selection');
  }

  selectAll() {
    this.select(0, this.length);
  }

  clearSelection() {
    this.anchor = null;
  }

  // ---- history ---------------------------------------------------------
  beginTransaction(label = 'edit') {
    if (this._transaction) {
      this._transaction.depth++;
      return;
    }
    this._transaction = {
      label, depth: 1, ops: [], cursorBefore: this.cursor, anchorBefore: this.anchor,
    };
  }

  endTransaction() {
    if (!this._transaction) return;
    this._transaction.depth--;
    if (this._transaction.depth > 0) return;
    const tx = this._transaction;
    this._transaction = null;
    if (!tx.ops.length) return;
    this.undoStack.push({
      label: tx.label,
      ops: tx.ops,
      cursorBefore: tx.cursorBefore,
      anchorBefore: tx.anchorBefore,
      cursorAfter: this.cursor,
      anchorAfter: this.anchor,
    });
    if (this.undoStack.length > this.undoLimit) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    this.emit('edit');
  }

  /** Run fn as one undoable unit. */
  transact(label, fn) {
    this.beginTransaction(label);
    try {
      return fn();
    } finally {
      this.endTransaction();
    }
  }

  recordOp(op) {
    if (this._transaction) {
      this._transaction.ops.push(op);
    } else {
      this.beginTransaction(op.kind);
      this._transaction.ops.push(op);
      this.endTransaction();
    }
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    for (let i = entry.ops.length - 1; i >= 0; i--) {
      const op = entry.ops[i];
      if (op.inserted) this.buffer.delete(op.at, op.at + op.inserted.length);
      if (op.removed) this.buffer.insert(op.at, op.removed);
    }
    this.cursor = clamp(entry.cursorBefore, this.length);
    this.anchor = entry.anchorBefore;
    this.redoStack.push(entry);
    this.dirty = true;
    this._lastEditKind = null;
    this.emit('undo');
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    for (const op of entry.ops) {
      if (op.removed) this.buffer.delete(op.at, op.at + op.removed.length);
      if (op.inserted) this.buffer.insert(op.at, op.inserted);
    }
    this.cursor = clamp(entry.cursorAfter, this.length);
    this.anchor = entry.anchorAfter;
    this.undoStack.push(entry);
    this.dirty = true;
    this._lastEditKind = null;
    this.emit('redo');
    return true;
  }

  // ---- primitive edits ---------------------------------------------------
  /** Replace [start,end) with text, recording history. Returns inserted text. */
  replaceRange(start, end, text, label = 'replace') {
    const from = clamp(start, this.length);
    const to = clamp(end, this.length);
    const removed = this.buffer.slice(from, to);
    const inserted = String(text);
    if (!removed && !inserted) return '';
    this.recordOp({ kind: label, at: from, removed, inserted });
    if (removed) this.buffer.delete(from, to);
    if (inserted) this.buffer.insert(from, inserted);
    this.dirty = true;
    return inserted;
  }

  insert(text) {
    const value = String(text).replace(/\r\n?/g, '\n');
    // Coalesce runs of typed characters into one undo step.
    const coalesce = value.length === 1 && value !== '\n'
      && this._lastEditKind === 'type' && !this.hasSelection;
    const run = () => {
      const { start, end } = this.selectionRange();
      this.replaceRange(start, end, value, 'type');
      this.cursor = start + value.length;
      this.anchor = null;
    };
    if (coalesce && this.undoStack.length) {
      const entry = this.undoStack[this.undoStack.length - 1];
      const { start, end } = this.selectionRange();
      const removed = this.buffer.slice(start, end);
      entry.ops.push({ kind: 'type', at: start, removed, inserted: value });
      if (removed) this.buffer.delete(start, end);
      this.buffer.insert(start, value);
      this.cursor = start + value.length;
      this.anchor = null;
      entry.cursorAfter = this.cursor;
      this.redoStack = [];
      this.dirty = true;
      this.emit('edit');
    } else {
      this.transact('type', run);
    }
    this._lastEditKind = value === '\n' ? null : 'type';
    this.goalCol = null;
  }

  insertNewline() {
    // Auto-indent: keep the current line's leading whitespace.
    const line = this.lineAt(this.cursorLine) ?? '';
    const indent = line.match(/^\s*/)[0];
    const before = this.buffer.charAt(this.cursor - 1);
    const after = this.buffer.charAt(this.cursor);
    const extra = before === '{' ? this.indentUnit() : '';
    this.transact('newline', () => {
      const { start, end } = this.selectionRange();
      const insert = `\n${indent}${extra}${extra && after === '}' ? `\n${indent}` : ''}`;
      this.replaceRange(start, end, insert, 'newline');
      this.cursor = start + 1 + indent.length + extra.length;
      this.anchor = null;
    });
    this._lastEditKind = null;
    this.goalCol = null;
  }

  indentUnit() {
    return this.useTabs ? '\t' : ' '.repeat(this.tabWidth);
  }

  backspace() {
    this.transact('backspace', () => {
      if (this.hasSelection) {
        const { start, end } = this.selectionRange();
        this.replaceRange(start, end, '', 'backspace');
        this.cursor = start;
      } else if (this.cursor > 0) {
        const lineStart = this.buffer.offsetOfLine(this.cursorLine);
        const before = this.buffer.slice(lineStart, this.cursor);
        // Backspace over a whole indent unit when only spaces precede.
        let count = 1;
        if (!this.useTabs && /^ +$/.test(before) && before.length > 1) {
          count = ((before.length - 1) % this.tabWidth) + 1;
        }
        this.replaceRange(this.cursor - count, this.cursor, '', 'backspace');
        this.cursor -= count;
      }
      this.anchor = null;
    });
    this._lastEditKind = null;
    this.goalCol = null;
  }

  deleteForward() {
    this.transact('delete', () => {
      if (this.hasSelection) {
        const { start, end } = this.selectionRange();
        this.replaceRange(start, end, '', 'delete');
        this.cursor = start;
      } else if (this.cursor < this.length) {
        this.replaceRange(this.cursor, this.cursor + 1, '', 'delete');
      }
      this.anchor = null;
    });
    this._lastEditKind = null;
    this.goalCol = null;
  }

  deleteWordBackward() {
    const target = this.wordBoundaryBefore(this.cursor);
    this.transact('delete-word', () => {
      this.replaceRange(target, this.cursor, '', 'delete-word');
      this.cursor = target;
      this.anchor = null;
    });
    this._lastEditKind = null;
  }

  deleteWordForward() {
    const target = this.wordBoundaryAfter(this.cursor);
    this.transact('delete-word', () => {
      this.replaceRange(this.cursor, target, '', 'delete-word');
      this.anchor = null;
    });
    this._lastEditKind = null;
  }

  deleteLine() {
    const line = this.cursorLine;
    const start = this.buffer.offsetOfLine(line);
    const nextStart = this.buffer.offsetOfLine(line + 1);
    const end = nextStart === -1 ? this.length : nextStart;
    const from = end === this.length && start > 0 ? start - 1 : start;
    this.transact('delete-line', () => {
      this.replaceRange(from, end, '', 'delete-line');
      this.cursor = clamp(from, this.length);
      this.anchor = null;
    });
    this._lastEditKind = null;
  }

  duplicateLine() {
    const line = this.cursorLine;
    const text = this.lineAt(line) ?? '';
    const end = this.buffer.offsetAt(line, text.length);
    this.transact('duplicate-line', () => {
      this.replaceRange(end, end, `\n${text}`, 'duplicate-line');
      this.cursor = this.buffer.offsetAt(line + 1, this.cursorCol);
      this.anchor = null;
    });
  }

  moveLine(delta) {
    const line = this.cursorLine;
    const target = line + delta;
    if (target < 0 || target >= this.lineCount) return false;
    const lines = this.lines();
    const [moved] = lines.splice(line, 1);
    lines.splice(target, 0, moved);
    const col = this.cursorCol;
    this.transact('move-line', () => {
      this.replaceRange(0, this.length, lines.join('\n'), 'move-line');
      this.cursor = this.buffer.offsetAt(target, col);
      this.anchor = null;
    });
    return true;
  }

  indentSelection(outdent = false) {
    const { start, end } = this.selectionRange();
    const firstLine = this.buffer.positionAt(start).line;
    const lastLine = this.buffer.positionAt(Math.max(start, end - 1)).line;
    const unit = this.indentUnit();
    this.transact(outdent ? 'outdent' : 'indent', () => {
      for (let line = lastLine; line >= firstLine; line--) {
        const lineStart = this.buffer.offsetOfLine(line);
        const text = this.lineAt(line) ?? '';
        if (outdent) {
          const remove = text.startsWith('\t') ? 1
            : Math.min(this.tabWidth, text.match(/^ */)[0].length);
          if (remove) this.replaceRange(lineStart, lineStart + remove, '', 'outdent');
        } else if (text !== '') {
          this.replaceRange(lineStart, lineStart, unit, 'indent');
        }
      }
      const newStart = this.buffer.offsetOfLine(firstLine);
      const newEnd = this.buffer.offsetAt(lastLine, (this.lineAt(lastLine) ?? '').length);
      this.anchor = newStart;
      this.cursor = newEnd;
    });
  }

  toggleComment(marker = '//') {
    const { start, end } = this.selectionRange();
    const firstLine = this.buffer.positionAt(start).line;
    const lastLine = this.buffer.positionAt(Math.max(start, end - 1)).line;
    const lines = [];
    for (let line = firstLine; line <= lastLine; line++) lines.push(this.lineAt(line) ?? '');
    const allCommented = lines.filter((l) => l.trim()).every((l) => l.trimStart().startsWith(marker));
    this.transact('comment', () => {
      for (let line = lastLine; line >= firstLine; line--) {
        const text = this.lineAt(line) ?? '';
        if (!text.trim()) continue;
        const lineStart = this.buffer.offsetOfLine(line);
        if (allCommented) {
          const idx = text.indexOf(marker);
          const after = text[idx + marker.length] === ' ' ? marker.length + 1 : marker.length;
          this.replaceRange(lineStart + idx, lineStart + idx + after, '', 'comment');
        } else {
          const indent = text.match(/^\s*/)[0].length;
          this.replaceRange(lineStart + indent, lineStart + indent, `${marker} `, 'comment');
        }
      }
    });
    return !allCommented;
  }

  // ---- clipboard ---------------------------------------------------------
  copy() {
    if (this.hasSelection) this.clipboard = this.selectedText();
    else this.clipboard = `${this.lineAt(this.cursorLine) ?? ''}\n`;
    return this.clipboard;
  }

  cut() {
    const copied = this.copy();
    this.transact('cut', () => {
      if (this.hasSelection) {
        const { start, end } = this.selectionRange();
        this.replaceRange(start, end, '', 'cut');
        this.cursor = start;
      } else {
        this.deleteLine();
      }
      this.anchor = null;
    });
    return copied;
  }

  paste(text = this.clipboard) {
    if (!text) return;
    this.transact('paste', () => {
      const { start, end } = this.selectionRange();
      this.replaceRange(start, end, String(text), 'paste');
      this.cursor = start + String(text).length;
      this.anchor = null;
    });
    this._lastEditKind = null;
  }

  // ---- movement ----------------------------------------------------------
  moveTo(offset, { extend = false } = {}) {
    const target = clamp(offset, this.length);
    if (extend) {
      if (this.anchor === null) this.anchor = this.cursor;
    } else {
      this.anchor = null;
    }
    this.cursor = target;
    this.goalCol = null;
    this._lastEditKind = null;
    this.emit('cursor');
  }

  moveLeft(extend = false) {
    if (!extend && this.hasSelection) {
      this.moveTo(this.selectionRange().start);
      return;
    }
    this.moveTo(this.cursor - 1, { extend });
  }

  moveRight(extend = false) {
    if (!extend && this.hasSelection) {
      this.moveTo(this.selectionRange().end);
      return;
    }
    this.moveTo(this.cursor + 1, { extend });
  }

  moveUp(extend = false) {
    this.moveVertical(-1, extend);
  }

  moveDown(extend = false) {
    this.moveVertical(1, extend);
  }

  moveVertical(delta, extend = false) {
    const { line, col } = this.position();
    if (this.goalCol === null) this.goalCol = col;
    const targetLine = clamp(line + delta, this.lineCount - 1);
    const target = this.buffer.offsetAt(targetLine, this.goalCol);
    const goal = this.goalCol;
    this.moveTo(target, { extend });
    this.goalCol = goal;
  }

  moveHome(extend = false) {
    const line = this.cursorLine;
    const text = this.lineAt(line) ?? '';
    const firstNonSpace = text.search(/\S/);
    const col = this.cursorCol;
    const targetCol = firstNonSpace > 0 && col !== firstNonSpace ? firstNonSpace : 0;
    this.moveTo(this.buffer.offsetAt(line, targetCol), { extend });
  }

  moveEnd(extend = false) {
    const line = this.cursorLine;
    this.moveTo(this.buffer.offsetAt(line, (this.lineAt(line) ?? '').length), { extend });
  }

  moveDocumentStart(extend = false) {
    this.moveTo(0, { extend });
  }

  moveDocumentEnd(extend = false) {
    this.moveTo(this.length, { extend });
  }

  movePage(deltaPages, pageSize = 29, extend = false) {
    this.moveVertical(deltaPages * Math.max(1, pageSize), extend);
  }

  wordBoundaryBefore(offset) {
    let i = clamp(offset, this.length);
    const text = this.text;
    while (i > 0 && /\s/.test(text[i - 1])) i--;
    if (i > 0 && WORD_CHAR.test(text[i - 1])) {
      while (i > 0 && WORD_CHAR.test(text[i - 1])) i--;
    } else {
      while (i > 0 && !WORD_CHAR.test(text[i - 1]) && !/\s/.test(text[i - 1])) i--;
    }
    return i;
  }

  wordBoundaryAfter(offset) {
    let i = clamp(offset, this.length);
    const text = this.text;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i < text.length && WORD_CHAR.test(text[i])) {
      while (i < text.length && WORD_CHAR.test(text[i])) i++;
    } else {
      while (i < text.length && !WORD_CHAR.test(text[i]) && !/\s/.test(text[i])) i++;
    }
    return i;
  }

  moveWordLeft(extend = false) {
    this.moveTo(this.wordBoundaryBefore(this.cursor), { extend });
  }

  moveWordRight(extend = false) {
    this.moveTo(this.wordBoundaryAfter(this.cursor), { extend });
  }

  wordAt(offset = this.cursor) {
    const text = this.text;
    let start = clamp(offset, this.length);
    let end = start;
    while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
    while (end < text.length && WORD_CHAR.test(text[end])) end++;
    return { start, end, text: text.slice(start, end) };
  }

  selectWord(offset = this.cursor) {
    const word = this.wordAt(offset);
    this.select(word.start, word.end);
    return word;
  }

  selectLine(line = this.cursorLine) {
    const start = this.buffer.offsetOfLine(line);
    const end = this.buffer.offsetAt(line, (this.lineAt(line) ?? '').length);
    this.select(start, end);
  }

  goToLine(line, col = 0) {
    const target = clamp(line, this.lineCount - 1);
    this.moveTo(this.buffer.offsetAt(target, col));
  }

  // ---- search --------------------------------------------------------------
  find(query, options = {}) {
    return findAll(this.text, query, options);
  }

  findAndSelect(query, options = {}) {
    const from = options.backward ? this.selectionRange().start : this.selectionRange().end;
    const match = options.backward
      ? findPrevious(this.text, query, from, options)
      : findNext(this.text, query, from, options);
    if (!match) return null;
    this.select(match.start, match.end);
    return match;
  }

  replaceSelectionOrNext(query, replacement, options = {}) {
    const { start, end } = this.selectionRange();
    const selected = this.selectedText();
    const matchesSelected = selected !== ''
      && findAll(selected, query, options).some((m) => m.start === 0 && m.end === selected.length);
    if (!matchesSelected) return this.findAndSelect(query, options) ? 0 : -1;
    let inserted = String(replacement);
    if (options.regex) {
      const [match] = findAll(selected, query, options);
      inserted = inserted.replace(/\$(\$|&|\d)/g, (whole, token) => {
        if (token === '$') return '$';
        if (token === '&') return match.text;
        return match.groups[Number(token) - 1] ?? '';
      });
    }
    this.transact('replace', () => {
      this.replaceRange(start, end, inserted, 'replace');
      this.cursor = start + inserted.length;
      this.anchor = null;
    });
    this.findAndSelect(query, options);
    return 1;
  }

  replaceAllInDocument(query, replacement, options = {}) {
    const result = replaceAll(this.text, query, replacement, options);
    if (!result.count) return 0;
    const cursor = this.cursor;
    this.transact('replace-all', () => {
      this.replaceRange(0, this.length, result.text, 'replace-all');
      this.cursor = clamp(cursor, this.length);
      this.anchor = null;
    });
    return result.count;
  }

  // ---- view / keys ---------------------------------------------------------
  /** Lines visible in a viewport of `height`, scrolled to keep the cursor in view. */
  view(height = 30, scrollTop = null) {
    const lines = this.lines();
    const cursorLine = this.cursorLine;
    let top = scrollTop ?? 0;
    if (cursorLine < top) top = cursorLine;
    if (cursorLine >= top + height) top = cursorLine - height + 1;
    top = Math.max(0, Math.min(top, Math.max(0, lines.length - height)));
    const { start, end } = this.selectionRange();
    return {
      top,
      height,
      cursorLine,
      cursorCol: this.cursorCol,
      selection: { start, end },
      rows: lines.slice(top, top + height).map((text, i) => ({
        line: top + i,
        text,
        isCursorLine: top + i === cursorLine,
      })),
    };
  }

  statusLine() {
    const { line, col } = this.position();
    const sel = this.hasSelection ? ` sel ${this.selectedText().length}` : '';
    return `Ln ${line + 1}, Col ${col + 1}${sel}${this.dirty ? ' *' : ''}  ${this.lineCount} lines`;
  }

  /** Feed a key name like 'ArrowLeft', 'ctrl+z', 'shift+ArrowDown', or a char. */
  handleKey(key) {
    const parts = String(key).split('+');
    const name = parts[parts.length - 1];
    const ctrl = parts.some((p) => ['ctrl', 'control', 'cmd', 'meta'].includes(p.toLowerCase()));
    const shift = parts.some((p) => p.toLowerCase() === 'shift');
    const alt = parts.some((p) => p.toLowerCase() === 'alt');

    if (ctrl) {
      switch (name.toLowerCase()) {
        case 'z': return shift ? this.redo() : this.undo();
        case 'y': return this.redo();
        case 'a': this.selectAll(); return true;
        case 'c': this.copy(); return true;
        case 'x': this.cut(); return true;
        case 'v': this.paste(); return true;
        case 'arrowleft': this.moveWordLeft(shift); return true;
        case 'arrowright': this.moveWordRight(shift); return true;
        case 'home': this.moveDocumentStart(shift); return true;
        case 'end': this.moveDocumentEnd(shift); return true;
        case 'backspace': this.deleteWordBackward(); return true;
        case 'delete': this.deleteWordForward(); return true;
        case 'd': this.duplicateLine(); return true;
        case 'k': this.deleteLine(); return true;
        case '/': this.toggleComment(); return true;
        default: return false;
      }
    }
    if (alt && name === 'ArrowUp') return this.moveLine(-1);
    if (alt && name === 'ArrowDown') return this.moveLine(1);

    switch (name) {
      case 'ArrowLeft': this.moveLeft(shift); return true;
      case 'ArrowRight': this.moveRight(shift); return true;
      case 'ArrowUp': this.moveUp(shift); return true;
      case 'ArrowDown': this.moveDown(shift); return true;
      case 'Home': this.moveHome(shift); return true;
      case 'End': this.moveEnd(shift); return true;
      case 'PageUp': this.movePage(-1, 29, shift); return true;
      case 'PageDown': this.movePage(1, 29, shift); return true;
      case 'Backspace': this.backspace(); return true;
      case 'Delete': this.deleteForward(); return true;
      case 'Enter': this.insertNewline(); return true;
      case 'Tab':
        if (this.hasSelection || shift) this.indentSelection(shift);
        else this.insert(this.indentUnit());
        return true;
      case 'Escape': this.clearSelection(); return true;
      default:
        if (name.length === 1) {
          this.insert(name);
          return true;
        }
        return false;
    }
  }
}

function clamp(value, max) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.trunc(value)));
}

export function createEditor(text = '', options = {}) {
  return new TextEditor(text, options);
}
