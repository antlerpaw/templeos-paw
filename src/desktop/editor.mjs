import { Color, truncateText } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { TextEditor } from '../doldoc/editor.mjs';
import { documentText, outline, parseDolDoc, wordCount } from '../doldoc/parser.mjs';
import { toMarkdown, toPlainText } from '../doldoc/serialize.mjs';
import {
  DesktopApp, ScrollState, drawButton, drawScrollbar, drawStatusBar, editorKeyName,
} from './app.mjs';

export const DEFAULT_DOLDOC = [
  '$FG,BLUE$Welcome to DolDoc$FG$',
  '',
  'This page lives in the VFS and opens in a window.',
  'Type slowly. The temple is not in a hurry.',
  '',
  '$FG,MAGENTA$Sata andagi notes$FG$',
  '- warm, round, a little sweet',
  '- best after a successful boot',
  '- oracle approved (probably)',
  '',
].join('\n');

export class EditorApp extends DesktopApp {
  constructor(options = {}) {
    super('editor', 'DolDoc Editor', {
      width: 460, height: 340, minWidth: 340, minHeight: 240,
      iconLabel: 'DolDoc', iconColor: Color.blue, singleton: false,
    });
    this.path = options.path ?? '/home/osaka/welcome.DD';
    this.editor = new TextEditor(options.text ?? DEFAULT_DOLDOC, { tabWidth: 2 });
    this.scroll = new ScrollState();
    this.showOutline = false;
    this.findQuery = '';
    this.findMode = false;
    this.lastSavedText = this.editor.text;
    this.blinkMs = 0;
    this.setStatus('ctrl+s saves, ctrl+f finds');
  }
  get text() {
    return this.editor.text;
  }
  get dirty() {
    return this.editor.dirty;
  }
  onAttach(ctx) {
    if (ctx?.vfs && ctx.vfs.exists(this.path) && this.editor.text === DEFAULT_DOLDOC) {
      try {
        this.load(this.path);
      } catch (error) {
        this.setStatus(`could not open ${this.path}: ${error.message}`);
      }
    }
  }
  titleForPath() {
    const name = this.path.split('/').filter(Boolean).pop() ?? 'untitled.DD';
    return `${name}${this.dirty ? ' *' : ''} - DolDoc`;
  }
  syncTitle() {
    this.title = this.titleForPath();
    if (this.window) this.window.title = this.title;
    return this.title;
  }
  load(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('editor has no filesystem');
    const text = this.ctx.vfs.readText(path);
    this.path = path;
    this.editor.setText(text);
    this.editor.markSaved();
    this.lastSavedText = text;
    this.scroll.scrollTo(0);
    this.syncTitle();
    this.setStatus(`opened ${path} (${text.length} chars)`);
    return text;
  }
  save(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('editor has no filesystem');
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    this.ctx.vfs.mkdirp(parent);
    this.ctx.vfs.writeFile(path, this.editor.text);
    this.path = path;
    this.editor.markSaved();
    this.lastSavedText = this.editor.text;
    this.syncTitle();
    this.setStatus(`saved ${path}`);
    return { path, bytes: this.editor.text.length };
  }
  saveAsMarkdown(path) {
    if (!this.ctx?.vfs) throw new Error('editor has no filesystem');
    const doc = parseDolDoc(this.editor.text);
    const markdown = toMarkdown(doc);
    const target = path ?? this.path.replace(/\.[^.]+$/, '.md');
    this.ctx.vfs.writeFile(target, markdown);
    this.setStatus(`exported markdown to ${target}`);
    return { path: target, bytes: markdown.length };
  }
  plainText() {
    return toPlainText(parseDolDoc(this.editor.text));
  }
  documentStats() {
    const doc = parseDolDoc(this.editor.text);
    return {
      chars: this.editor.length,
      lines: this.editor.lineCount,
      words: wordCount(doc),
      headings: outline(doc),
      plainChars: documentText(doc).length,
      cursor: this.editor.position(),
      dirty: this.dirty,
    };
  }
  insertText(text) {
    this.editor.insert(String(text));
    this.syncTitle();
    return this.editor.text;
  }
  findNext(query = this.findQuery) {
    this.findQuery = String(query ?? '');
    if (!this.findQuery) return false;
    const found = this.editor.findAndSelect(this.findQuery);
    if (!found) {
      this.editor.moveTo(0);
      const wrapped = this.editor.findAndSelect(this.findQuery);
      this.setStatus(wrapped ? `found "${this.findQuery}" (wrapped)` : `not found: ${this.findQuery}`);
      return wrapped;
    }
    this.setStatus(`found "${this.findQuery}"`);
    return true;
  }
  replaceAll(query, replacement) {
    const count = this.editor.replaceAllInDocument(String(query), String(replacement));
    this.syncTitle();
    this.setStatus(`replaced ${count} occurrence(s)`);
    return count;
  }
  layout(rect) {
    const toolbar = new Rect(rect.x + 6, rect.y + 5, rect.width - 12, 22);
    const outlineWidth = this.showOutline ? 118 : 0;
    const textArea = new Rect(
      rect.x + 6 + outlineWidth,
      rect.y + 32,
      rect.width - 12 - outlineWidth,
      rect.height - 52,
    );
    const gutterWidth = 30;
    const visibleLines = Math.max(1, Math.floor((textArea.height - 8) / 10));
    const visibleCols = Math.max(8, Math.floor((textArea.width - gutterWidth - 16) / 6));
    return {
      toolbar,
      textArea,
      gutterWidth,
      visibleLines,
      visibleCols,
      outlineRect: new Rect(rect.x + 6, rect.y + 32, outlineWidth, rect.height - 52),
      saveButton: new Rect(toolbar.x, toolbar.y, 58, 20),
      findButton: new Rect(toolbar.x + 62, toolbar.y, 58, 20),
      outlineButton: new Rect(toolbar.x + 124, toolbar.y, 76, 20),
      exportButton: new Rect(toolbar.x + 204, toolbar.y, 76, 20),
    };
  }
  ensureCursorVisible(layout) {
    this.scroll.setMetrics(this.editor.lineCount, layout.visibleLines);
    this.scroll.ensureVisible(this.editor.cursorLine);
  }
  offsetAtPoint(point, layout) {
    const row = Math.floor((point.y - layout.textArea.y - 4) / 10);
    const line = clamp(this.scroll.offset + row, 0, this.editor.lineCount - 1);
    const col = clamp(
      Math.floor((point.x - layout.textArea.x - layout.gutterWidth - 4) / 6),
      0,
      this.editor.lineAt(line).length,
    );
    let offset = 0;
    for (let i = 0; i < line; i++) offset += this.editor.lineAt(i).length + 1;
    return offset + col;
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    const lower = event.key.toLowerCase();
    if (this.findMode) {
      if (event.key === Key.Enter) {
        this.findNext(this.findQuery);
        this.findMode = false;
        return true;
      }
      if (event.key === Key.Escape) {
        this.findMode = false;
        this.setStatus('find cancelled');
        return true;
      }
      if (event.key === Key.Backspace) {
        this.findQuery = this.findQuery.slice(0, -1);
        return true;
      }
      if (event.key.length === 1 && !event.ctrlKey) {
        this.findQuery += event.key;
        this.setStatus(`find: ${this.findQuery}`);
        return true;
      }
      return true;
    }
    if (event.ctrlKey && lower === 's') {
      try {
        this.save();
      } catch (error) {
        this.setStatus(error.message);
      }
      return true;
    }
    if (event.ctrlKey && lower === 'f') {
      this.findMode = true;
      this.setStatus(`find: ${this.findQuery}`);
      return true;
    }
    if (event.ctrlKey && lower === 'o') {
      this.showOutline = !this.showOutline;
      return true;
    }
    if (event.key === Key.PageUp || event.key === Key.PageDown) {
      const handled = this.editor.handleKey(editorKeyName(event));
      this.syncTitle();
      return handled;
    }
    const handled = this.editor.handleKey(editorKeyName(event));
    if (handled) this.syncTitle();
    return handled;
  }
  handleMouse(event, local, rect) {
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (event.type === EventType.MouseWheel) {
      this.scroll.setMetrics(this.editor.lineCount, layout.visibleLines);
      this.scroll.handleWheel(event.deltaY);
      return true;
    }
    if (event.type !== EventType.MouseDown) return false;
    if (layout.saveButton.contains(point.x, point.y)) {
      try { this.save(); } catch (error) { this.setStatus(error.message); }
      return true;
    }
    if (layout.findButton.contains(point.x, point.y)) {
      this.findMode = true;
      this.setStatus(`find: ${this.findQuery}`);
      return true;
    }
    if (layout.outlineButton.contains(point.x, point.y)) {
      this.showOutline = !this.showOutline;
      return true;
    }
    if (layout.exportButton.contains(point.x, point.y)) {
      try { this.saveAsMarkdown(); } catch (error) { this.setStatus(error.message); }
      return true;
    }
    if (this.showOutline && layout.outlineRect.contains(point.x, point.y)) {
      const headings = this.documentStats().headings;
      const row = Math.floor((point.y - layout.outlineRect.y - 18) / 11);
      const heading = headings[row];
      if (heading) {
        this.editor.goToLine(Math.max(0, (heading.line ?? 1) - 1), 0);
        this.setStatus(`jumped to ${heading.text ?? 'heading'}`);
      }
      return true;
    }
    if (layout.textArea.contains(point.x, point.y)) {
      const offset = this.offsetAtPoint(point, layout);
      this.editor.moveTo(offset, { extend: event.shiftKey });
      return true;
    }
    return false;
  }
  tick(dtMs) {
    this.blinkMs += dtMs;
    return true;
  }
  lineColor(line) {
    if (/^\$FG,/.test(line) || /^#/.test(line)) return Color.blue;
    if (/^\s*[-*]/.test(line)) return Color.magenta;
    if (/^\s*\/\//.test(line)) return Color.darkGray;
    return null;
  }
  draw(fb, rect, colors, active) {
    this.beginDraw();
    const layout = this.layout(rect);
    this.ensureCursorVisible(layout);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    drawButton(fb, layout.saveButton.x, layout.saveButton.y, 58, 20, 'Save', colors);
    drawButton(fb, layout.findButton.x, layout.findButton.y, 58, 20, 'Find', colors,
      { pressed: this.findMode });
    drawButton(fb, layout.outlineButton.x, layout.outlineButton.y, 76, 20, 'Outline', colors,
      { pressed: this.showOutline });
    drawButton(fb, layout.exportButton.x, layout.exportButton.y, 76, 20, 'To .md', colors);
    const stats = this.documentStats();
    const statsText = `${stats.lines} lines ${stats.words} words`;
    const statsX = rect.right - statsText.length * 6 - 10;
    if (statsX > layout.exportButton.right + 4) {
      fb.drawText(statsX, layout.toolbar.y + 7, statsText, colors.placeholder);
    }
    if (this.showOutline) {
      fb.fillRect(layout.outlineRect.x, layout.outlineRect.y, layout.outlineRect.width,
        layout.outlineRect.height, colors.menuBg);
      fb.rect(layout.outlineRect.x, layout.outlineRect.y, layout.outlineRect.width,
        layout.outlineRect.height, colors.border);
      fb.drawText(layout.outlineRect.x + 6, layout.outlineRect.y + 6, 'OUTLINE', colors.menuText);
      stats.headings.slice(0, layout.visibleLines).forEach((heading, index) => {
        const label = truncateText(heading.text ?? '', 17);
        fb.drawText(layout.outlineRect.x + 6 + (heading.level ?? 1) * 4,
          layout.outlineRect.y + 20 + index * 11, label, colors.menuText);
      });
      if (!stats.headings.length) {
        fb.drawText(layout.outlineRect.x + 6, layout.outlineRect.y + 20, '(no headings)', colors.placeholder);
      }
    }
    fb.fillRect(layout.textArea.x, layout.textArea.y, layout.textArea.width,
      layout.textArea.height, colors.inputBg);
    fb.bevel(layout.textArea.x, layout.textArea.y, layout.textArea.width,
      layout.textArea.height, colors.borderLight, colors.borderDark, false);
    fb.fillRect(layout.textArea.x + 1, layout.textArea.y + 1, layout.gutterWidth,
      layout.textArea.height - 2, colors.taskbar);
    const lines = this.editor.lines();
    const selection = this.editor.selectionRange();
    let lineStartOffset = 0;
    const offsets = lines.map((line) => {
      const start = lineStartOffset;
      lineStartOffset += line.length + 1;
      return start;
    });
    for (let row = 0; row < layout.visibleLines; row++) {
      const lineIndex = this.scroll.offset + row;
      if (lineIndex >= lines.length) break;
      const y = layout.textArea.y + 4 + row * 10;
      const number = String(lineIndex + 1).padStart(3, ' ');
      fb.drawText(layout.textArea.x + 4, y, number,
        lineIndex === this.editor.cursorLine ? colors.focus : colors.placeholder);
      const raw = lines[lineIndex].replace(/\t/g, '  ');
      const shown = raw.slice(0, layout.visibleCols);
      const start = offsets[lineIndex];
      const end = start + lines[lineIndex].length;
      if (selection.end > selection.start && selection.start < end && selection.end > start) {
        const selStartCol = clamp(selection.start - start, 0, shown.length);
        const selEndCol = clamp(selection.end - start, selStartCol, shown.length);
        fb.fillRect(
          layout.textArea.x + layout.gutterWidth + 4 + selStartCol * 6,
          y - 1,
          Math.max(6, (selEndCol - selStartCol) * 6),
          9,
          colors.selection,
        );
      }
      fb.drawText(layout.textArea.x + layout.gutterWidth + 4, y, shown,
        this.lineColor(raw) ?? colors.inputText);
    }
    if (active && Math.floor(this.blinkMs / 500) % 2 === 0) {
      const cursorRow = this.editor.cursorLine - this.scroll.offset;
      if (cursorRow >= 0 && cursorRow < layout.visibleLines) {
        const cursorX = layout.textArea.x + layout.gutterWidth + 4 +
          Math.min(this.editor.cursorCol, layout.visibleCols) * 6;
        const cursorY = layout.textArea.y + 3 + cursorRow * 10;
        fb.vline(cursorX, cursorY, 9, colors.focus);
      }
    }
    drawScrollbar(fb, layout.textArea.right - 9, layout.textArea.y + 1,
      layout.textArea.height - 2, this.editor.lineCount, layout.visibleLines,
      this.scroll.offset, colors);
    const status = this.findMode
      ? `find: ${this.findQuery}_ (enter searches)`
      : `${this.path} - ${this.statusText()}`;
    drawStatusBar(fb, rect, status, colors, this.editor.statusLine());
  }
  serialize() {
    return {
      path: this.path,
      text: this.editor.text,
      cursor: this.editor.cursor,
      dirty: this.dirty,
      showOutline: this.showOutline,
      findQuery: this.findQuery,
      scrollOffset: this.scroll.offset,
    };
  }
  restore(data) {
    if (!data) return this;
    this.path = String(data.path ?? this.path);
    if (typeof data.text === 'string') this.editor.setText(data.text);
    if (Number.isFinite(data.cursor)) this.editor.moveTo(clamp(data.cursor, 0, this.editor.length));
    if (data.dirty) this.editor.dirty = true;
    else this.editor.markSaved();
    this.showOutline = !!data.showOutline;
    this.findQuery = String(data.findQuery ?? '');
    this.scroll.scrollTo(data.scrollOffset ?? 0);
    this.syncTitle();
    return this;
  }
}
