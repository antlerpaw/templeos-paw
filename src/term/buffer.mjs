import {
  blankCell,
  charWidth,
  cloneAttrs,
  cloneCell,
  defaultAttrs,
  deserializeCell,
  serializeCell,
} from "./attrs.mjs";
export function makeLine(cols, attrs = null) {
  const cells = [];
  for (let i = 0; i < cols; i++) cells.push(blankCell(attrs));
  return { cells, wrapped: false };
}
export function cloneLine(line, cols = null) {
  const width = cols ?? line.cells.length;
  const cells = [];
  for (let i = 0; i < width; i++) {
    cells.push(line.cells[i] ? cloneCell(line.cells[i]) : blankCell());
  }
  return { cells, wrapped: Boolean(line.wrapped) };
}
export function lineText(line, trimRight = true) {
  let out = "";
  for (const cell of line.cells) {
    if (cell.width === 0) continue;
    out += cell.ch;
  }
  return trimRight ? out.replace(/ +$/u, "") : out;
}
export function lineTrimmedLength(line) {
  let last = -1;
  for (let i = 0; i < line.cells.length; i++) {
    const cell = line.cells[i];
    if (cell.width > 0 && cell.ch !== " ") last = i;
  }
  return last + 1;
}
export class ScreenBuffer {
  constructor(cols = 80, rows = 24, options = {}) {
    this.cols = Math.max(1, Math.floor(cols) || 80);
    this.rows = Math.max(1, Math.floor(rows) || 24);
    this.scrollbackLimit = Math.max(0, Math.floor(options.scrollback ?? 10000));
    this.lines = [];
    for (let i = 0; i < this.rows; i++) this.lines.push(makeLine(this.cols));
    this.scrollback = [];
    this.cursorX = 0;
    this.cursorY = 0;
    this.pendingWrap = false;
    this.scrollTop = 0;
    this.scrollBottom = this.rows - 1;
    this.marginLeft = 0;
    this.marginRight = this.cols - 1;
    this.tabStops = new Set();
    this.resetTabStops(options.tabWidth ?? 8);
    this.dirtyRows = new Set();
    this.markAllDirty();
    this.lastPrinted = null;
  }
  resetTabStops(tabWidth = 8) {
    this.tabWidth = Math.max(1, Math.floor(tabWidth) || 8);
    this.tabStops.clear();
    for (let x = this.tabWidth; x < this.cols; x += this.tabWidth) {
      this.tabStops.add(x);
    }
  }
  markDirty(y) {
    if (y >= 0 && y < this.rows) this.dirtyRows.add(y);
  }
  markAllDirty() {
    for (let y = 0; y < this.rows; y++) this.dirtyRows.add(y);
  }
  clearDirty() {
    this.dirtyRows.clear();
    for (const line of this.lines) {
      for (const cell of line.cells) cell.dirty = false;
    }
  }
  getDirtyRows() {
    return [...this.dirtyRows].sort((a, b) => a - b);
  }
  clampX(x) {
    return Math.max(0, Math.min(this.cols - 1, Math.floor(x) || 0));
  }
  clampY(y) {
    return Math.max(0, Math.min(this.rows - 1, Math.floor(y) || 0));
  }
  getLine(y) {
    return this.lines[this.clampY(y)];
  }
  getCell(x, y) {
    const line = this.lines[y];
    if (!line) return null;
    return line.cells[x] ?? null;
  }
  setCell(x, y, cell) {
    if (x < 0 || x >= this.cols || y < 0 || y >= this.rows) return false;
    this.lines[y].cells[x] = cell;
    cell.dirty = true;
    this.markDirty(y);
    return true;
  }
  absoluteLineCount() {
    return this.scrollback.length + this.rows;
  }
  lineAtAbsolute(index) {
    if (index < 0) return null;
    if (index < this.scrollback.length) return this.scrollback[index];
    const y = index - this.scrollback.length;
    if (y >= this.rows) return null;
    return this.lines[y];
  }
  textAtAbsolute(index, trimRight = true) {
    const line = this.lineAtAbsolute(index);
    return line ? lineText(line, trimRight) : null;
  }
  viewportToAbsolute(y) {
    return this.scrollback.length + y;
  }
  absoluteToViewport(index) {
    return index - this.scrollback.length;
  }
  moveCursor(x, y) {
    this.cursorX = this.clampX(x);
    this.cursorY = this.clampY(y);
    this.pendingWrap = false;
  }
  moveCursorRelative(dx, dy) {
    this.moveCursor(this.cursorX + dx, this.cursorY + dy);
  }
  setScrollRegion(top, bottom) {
    const t = Math.max(0, Math.min(this.rows - 1, Math.floor(top) || 0));
    const b = Math.max(0, Math.min(this.rows - 1, Math.floor(bottom) || 0));
    if (b <= t) {
      this.scrollTop = 0;
      this.scrollBottom = this.rows - 1;
      return false;
    }
    this.scrollTop = t;
    this.scrollBottom = b;
    return true;
  }
  resetScrollRegion() {
    this.scrollTop = 0;
    this.scrollBottom = this.rows - 1;
  }
  setMargins(left, right) {
    const l = Math.max(0, Math.min(this.cols - 1, Math.floor(left) || 0));
    const r = Math.max(0, Math.min(this.cols - 1, Math.floor(right) || 0));
    if (r <= l) {
      this.marginLeft = 0;
      this.marginRight = this.cols - 1;
      return false;
    }
    this.marginLeft = l;
    this.marginRight = r;
    return true;
  }
  resetMargins() {
    this.marginLeft = 0;
    this.marginRight = this.cols - 1;
  }
  inScrollRegion(y = this.cursorY) {
    return y >= this.scrollTop && y <= this.scrollBottom;
  }
  pushScrollback(line) {
    if (this.scrollbackLimit === 0) return;
    this.scrollback.push(cloneLine(line, this.cols));
    while (this.scrollback.length > this.scrollbackLimit) {
      this.scrollback.shift();
    }
  }
  clearScrollback() {
    this.scrollback.length = 0;
  }
  scrollUp(count = 1, top = this.scrollTop, bottom = this.scrollBottom, attrs = null) {
    const n = Math.max(0, Math.min(Math.floor(count) || 0, bottom - top + 1));
    if (n === 0) return 0;
    const fullScreen = top === 0 && bottom === this.rows - 1;
    for (let i = 0; i < n; i++) {
      const removed = this.lines.splice(top, 1)[0];
      if (fullScreen) this.pushScrollback(removed);
      this.lines.splice(bottom, 0, makeLine(this.cols, attrs));
    }
    for (let y = top; y <= bottom; y++) this.markDirty(y);
    return n;
  }
  scrollDown(count = 1, top = this.scrollTop, bottom = this.scrollBottom, attrs = null) {
    const n = Math.max(0, Math.min(Math.floor(count) || 0, bottom - top + 1));
    if (n === 0) return 0;
    for (let i = 0; i < n; i++) {
      this.lines.splice(bottom, 1);
      this.lines.splice(top, 0, makeLine(this.cols, attrs));
    }
    for (let y = top; y <= bottom; y++) this.markDirty(y);
    return n;
  }
  insertLines(count = 1, attrs = null) {
    if (!this.inScrollRegion()) return 0;
    return this.scrollDown(count, this.cursorY, this.scrollBottom, attrs);
  }
  deleteLines(count = 1, attrs = null) {
    if (!this.inScrollRegion()) return 0;
    const top = this.cursorY;
    const bottom = this.scrollBottom;
    const n = Math.max(0, Math.min(Math.floor(count) || 0, bottom - top + 1));
    for (let i = 0; i < n; i++) {
      this.lines.splice(top, 1);
      this.lines.splice(bottom, 0, makeLine(this.cols, attrs));
    }
    for (let y = top; y <= bottom; y++) this.markDirty(y);
    return n;
  }
  index(attrs = null) {
    this.pendingWrap = false;
    if (this.cursorY === this.scrollBottom) {
      this.scrollUp(1, this.scrollTop, this.scrollBottom, attrs);
    } else if (this.cursorY < this.rows - 1) {
      this.cursorY += 1;
    }
  }
  reverseIndex(attrs = null) {
    this.pendingWrap = false;
    if (this.cursorY === this.scrollTop) {
      this.scrollDown(1, this.scrollTop, this.scrollBottom, attrs);
    } else if (this.cursorY > 0) {
      this.cursorY -= 1;
    }
  }
  newline(attrs = null, moveToMargin = true) {
    if (moveToMargin) this.cursorX = this.marginLeft;
    this.index(attrs);
  }
  carriageReturn() {
    this.cursorX = this.marginLeft;
    this.pendingWrap = false;
  }
  backspace() {
    this.pendingWrap = false;
    if (this.cursorX > this.marginLeft) this.cursorX -= 1;
    else if (this.cursorX > 0) this.cursorX -= 1;
  }
  tab(count = 1) {
    this.pendingWrap = false;
    const n = Math.max(1, Math.floor(count) || 1);
    for (let i = 0; i < n; i++) {
      let next = this.marginRight;
      for (let x = this.cursorX + 1; x <= this.marginRight; x++) {
        if (this.tabStops.has(x)) {
          next = x;
          break;
        }
      }
      this.cursorX = next;
    }
  }
  backTab(count = 1) {
    this.pendingWrap = false;
    const n = Math.max(1, Math.floor(count) || 1);
    for (let i = 0; i < n; i++) {
      let prev = this.marginLeft;
      for (let x = this.cursorX - 1; x >= this.marginLeft; x--) {
        if (this.tabStops.has(x)) {
          prev = x;
          break;
        }
      }
      this.cursorX = prev;
    }
  }
  setTabStop(x = this.cursorX) {
    this.tabStops.add(this.clampX(x));
  }
  clearTabStop(x = this.cursorX) {
    this.tabStops.delete(this.clampX(x));
  }
  clearAllTabStops() {
    this.tabStops.clear();
  }
  eraseCells(x0, x1, y, attrs = null, respectProtected = false) {
    const line = this.lines[y];
    if (!line) return;
    const start = Math.max(0, Math.min(this.cols - 1, x0));
    const end = Math.max(0, Math.min(this.cols - 1, x1));
    for (let x = start; x <= end; x++) {
      if (respectProtected && line.cells[x].attrs.protected) continue;
      line.cells[x] = blankCell(attrs);
    }
    this.markDirty(y);
  }
  eraseLine(mode = 0, attrs = null, y = this.cursorY) {
    if (mode === 0) this.eraseCells(this.cursorX, this.marginRight, y, attrs);
    else if (mode === 1) this.eraseCells(this.marginLeft, this.cursorX, y, attrs);
    else if (mode === 2) {
      this.eraseCells(0, this.cols - 1, y, attrs);
      this.lines[y].wrapped = false;
    }
  }
  eraseDisplay(mode = 0, attrs = null) {
    if (mode === 0) {
      this.eraseLine(0, attrs);
      for (let y = this.cursorY + 1; y < this.rows; y++) {
        this.lines[y] = makeLine(this.cols, attrs);
        this.markDirty(y);
      }
    } else if (mode === 1) {
      for (let y = 0; y < this.cursorY; y++) {
        this.lines[y] = makeLine(this.cols, attrs);
        this.markDirty(y);
      }
      this.eraseLine(1, attrs);
    } else if (mode === 2) {
      for (let y = 0; y < this.rows; y++) {
        this.lines[y] = makeLine(this.cols, attrs);
        this.markDirty(y);
      }
    } else if (mode === 3) {
      for (let y = 0; y < this.rows; y++) {
        this.lines[y] = makeLine(this.cols, attrs);
        this.markDirty(y);
      }
      this.clearScrollback();
    }
  }
  eraseChars(count = 1, attrs = null) {
    const n = Math.max(1, Math.floor(count) || 1);
    this.eraseCells(this.cursorX, Math.min(this.marginRight, this.cursorX + n - 1), this.cursorY, attrs);
  }
  insertChars(count = 1, attrs = null) {
    const n = Math.max(1, Math.floor(count) || 1);
    const line = this.lines[this.cursorY];
    const right = this.marginRight;
    for (let x = right; x >= this.cursorX; x--) {
      const source = x - n;
      line.cells[x] = source >= this.cursorX ? cloneCell(line.cells[source]) : blankCell(attrs);
      line.cells[x].dirty = true;
    }
    this.fixWideCells(this.cursorY);
    this.markDirty(this.cursorY);
  }
  deleteChars(count = 1, attrs = null) {
    const n = Math.max(1, Math.floor(count) || 1);
    const line = this.lines[this.cursorY];
    const right = this.marginRight;
    for (let x = this.cursorX; x <= right; x++) {
      const source = x + n;
      line.cells[x] = source <= right ? cloneCell(line.cells[source]) : blankCell(attrs);
      line.cells[x].dirty = true;
    }
    this.fixWideCells(this.cursorY);
    this.markDirty(this.cursorY);
  }
  fixWideCells(y) {
    const line = this.lines[y];
    if (!line) return;
    for (let x = 0; x < this.cols; x++) {
      const cell = line.cells[x];
      if (cell.width === 2) {
        if (x + 1 >= this.cols || line.cells[x + 1].width !== 0) {
          line.cells[x] = blankCell(cell.attrs);
        }
      }
      if (cell.width === 0 && cell.ch === "") {
        const prev = x > 0 ? line.cells[x - 1] : null;
        if (!prev || prev.width !== 2) line.cells[x] = blankCell(cell.attrs);
      }
    }
  }
  clearWideAt(x, y, attrs = null) {
    const line = this.lines[y];
    const cell = line.cells[x];
    if (cell.width === 2 && x + 1 < this.cols) {
      line.cells[x + 1] = blankCell(attrs ?? cell.attrs);
    }
    if (cell.width === 0 && x > 0 && line.cells[x - 1].width === 2) {
      line.cells[x - 1] = blankCell(attrs ?? line.cells[x - 1].attrs);
    }
  }
  putChar(ch, attrs, options = {}) {
    const autowrap = options.autowrap !== false;
    const insertMode = Boolean(options.insertMode);
    const width = charWidth(ch);
    if (width === 0) {
      this.appendCombining(ch);
      return 0;
    }
    if (this.pendingWrap && autowrap) {
      this.lines[this.cursorY].wrapped = true;
      this.cursorX = this.marginLeft;
      this.index(options.eraseAttrs ?? null);
      this.pendingWrap = false;
    }
    if (width === 2 && this.cursorX === this.marginRight) {
      if (autowrap) {
        this.eraseCells(this.cursorX, this.cursorX, this.cursorY, options.eraseAttrs ?? null);
        this.lines[this.cursorY].wrapped = true;
        this.cursorX = this.marginLeft;
        this.index(options.eraseAttrs ?? null);
      } else {
        return 0;
      }
    }
    if (insertMode) this.insertChars(width, options.eraseAttrs ?? null);
    const x = this.cursorX;
    const y = this.cursorY;
    this.clearWideAt(x, y, attrs);
    if (width === 2 && x + 1 < this.cols) this.clearWideAt(x + 1, y, attrs);
    this.lines[y].cells[x] = { ch, width, attrs: cloneAttrs(attrs), dirty: true };
    if (width === 2 && x + 1 < this.cols) {
      this.lines[y].cells[x + 1] = { ch: "", width: 0, attrs: cloneAttrs(attrs), dirty: true };
    }
    this.markDirty(y);
    this.lastPrinted = { ch, x, y };
    if (x + width > this.marginRight) {
      this.cursorX = this.marginRight;
      this.pendingWrap = autowrap;
    } else {
      this.cursorX = x + width;
      this.pendingWrap = false;
    }
    return width;
  }
  appendCombining(ch) {
    let x = this.pendingWrap ? this.marginRight : this.cursorX - 1;
    const y = this.cursorY;
    if (x < 0) x = 0;
    const line = this.lines[y];
    while (x > 0 && line.cells[x].width === 0 && line.cells[x].ch === "") x -= 1;
    const cell = line.cells[x];
    if (cell && cell.ch !== " ") {
      cell.ch += ch;
      cell.dirty = true;
      this.markDirty(y);
    }
  }
  repeatLastChar(count = 1, attrs, options = {}) {
    if (!this.lastPrinted) return 0;
    const n = Math.max(1, Math.min(65535, Math.floor(count) || 1));
    for (let i = 0; i < n; i++) this.putChar(this.lastPrinted.ch, attrs, options);
    return n;
  }
  fillRect(x0, y0, x1, y1, ch = " ", attrs = null) {
    const left = Math.max(0, Math.min(x0, x1));
    const right = Math.min(this.cols - 1, Math.max(x0, x1));
    const top = Math.max(0, Math.min(y0, y1));
    const bottom = Math.min(this.rows - 1, Math.max(y0, y1));
    const width = Math.max(1, charWidth(ch));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        this.lines[y].cells[x] = { ch, width, attrs: cloneAttrs(attrs), dirty: true };
      }
      this.markDirty(y);
    }
  }
  eraseRect(x0, y0, x1, y1, attrs = null) {
    this.fillRect(x0, y0, x1, y1, " ", attrs);
  }
  copyRect(srcX0, srcY0, srcX1, srcY1, dstX, dstY) {
    const width = Math.abs(srcX1 - srcX0) + 1;
    const height = Math.abs(srcY1 - srcY0) + 1;
    const snapshot = [];
    for (let row = 0; row < height; row++) {
      const cells = [];
      for (let col = 0; col < width; col++) {
        const cell = this.getCell(srcX0 + col, srcY0 + row);
        cells.push(cell ? cloneCell(cell) : blankCell());
      }
      snapshot.push(cells);
    }
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        this.setCell(dstX + col, dstY + row, snapshot[row][col]);
      }
    }
  }
  applyAttrsToRect(x0, y0, x1, y1, mutator) {
    const left = Math.max(0, Math.min(x0, x1));
    const right = Math.min(this.cols - 1, Math.max(x0, x1));
    const top = Math.max(0, Math.min(y0, y1));
    const bottom = Math.min(this.rows - 1, Math.max(y0, y1));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const cell = this.lines[y].cells[x];
        mutator(cell.attrs, cell, x, y);
        cell.dirty = true;
      }
      this.markDirty(y);
    }
  }
  toString(trimRight = true) {
    return this.lines.map((line) => lineText(line, trimRight)).join("\n");
  }
  scrollbackToString(trimRight = true) {
    return this.scrollback.map((line) => lineText(line, trimRight)).join("\n");
  }
  allText(trimRight = true) {
    const parts = [];
    for (const line of this.scrollback) parts.push(lineText(line, trimRight));
    for (const line of this.lines) parts.push(lineText(line, trimRight));
    return parts.join("\n");
  }
  logicalLines() {
    const all = [...this.scrollback, ...this.lines];
    const logical = [];
    let current = null;
    for (let i = 0; i < all.length; i++) {
      const line = all[i];
      if (!current) current = { cells: [], startIndex: i };
      const len = line.wrapped ? line.cells.length : lineTrimmedLength(line);
      for (let x = 0; x < len; x++) current.cells.push(cloneCell(line.cells[x]));
      if (!line.wrapped) {
        logical.push(current);
        current = null;
      }
    }
    if (current) logical.push(current);
    return logical;
  }
  resize(newCols, newRows, options = {}) {
    const cols = Math.max(1, Math.floor(newCols) || this.cols);
    const rows = Math.max(1, Math.floor(newRows) || this.rows);
    if (cols === this.cols && rows === this.rows) return false;
    const reflow = options.reflow !== false && this.scrollbackLimit > 0;
    if (reflow && cols !== this.cols) this.resizeWithReflow(cols, rows);
    else this.resizePlain(cols, rows);
    this.resetTabStops(this.tabWidth);
    this.markAllDirty();
    return true;
  }
  resizePlain(cols, rows) {
    const oldRows = this.rows;
    const newLines = [];
    for (let y = 0; y < rows; y++) {
      if (y < oldRows) newLines.push(cloneLine(this.lines[y], cols));
      else if (this.scrollback.length > 0 && y >= oldRows) {
        newLines.push(makeLine(cols));
      } else newLines.push(makeLine(cols));
    }
    if (rows < oldRows) {
      const removed = this.lines.slice(rows);
      for (const line of removed) {
        if (lineTrimmedLength(line) > 0) this.pushScrollback(line);
      }
    }
    this.cols = cols;
    this.rows = rows;
    this.lines = newLines;
    this.scrollback = this.scrollback.map((line) => cloneLine(line, cols));
    this.cursorX = this.clampX(this.cursorX);
    this.cursorY = this.clampY(this.cursorY);
    this.scrollTop = Math.min(this.scrollTop, rows - 1);
    this.scrollBottom = Math.min(this.scrollBottom, rows - 1);
    if (this.scrollBottom <= this.scrollTop) this.resetScrollRegion();
    this.marginLeft = Math.min(this.marginLeft, cols - 1);
    this.marginRight = Math.min(this.marginRight, cols - 1);
    if (this.marginRight <= this.marginLeft) this.resetMargins();
    else if (this.marginRight === cols - 1) this.marginRight = cols - 1;
    this.pendingWrap = false;
  }
  resizeWithReflow(cols, rows) {
    const cursorAbsolute = this.scrollback.length + this.cursorY;
    const logical = [];
    const all = [...this.scrollback, ...this.lines];
    let current = null;
    let cursorLogical = -1;
    let cursorOffset = this.cursorX;
    for (let i = 0; i < all.length; i++) {
      const line = all[i];
      if (!current) {
        current = { cells: [] };
        logical.push(current);
      }
      if (i === cursorAbsolute) {
        cursorLogical = logical.length - 1;
        cursorOffset = current.cells.length + this.cursorX;
      }
      const len = line.wrapped ? line.cells.length : lineTrimmedLength(line);
      for (let x = 0; x < len; x++) {
        const cell = line.cells[x];
        if (cell.width === 0 && cell.ch === "") continue;
        current.cells.push(cloneCell(cell));
      }
      if (!line.wrapped) current = null;
    }
    while (logical.length > 0) {
      const last = logical[logical.length - 1];
      const empty = last.cells.every((c) => c.ch === " ");
      if (!empty || logical.length <= rows) break;
      if (logical.length - 1 === cursorLogical) break;
      logical.pop();
    }
    const rewrapped = [];
    let newCursorAbsolute = 0;
    let newCursorX = 0;
    for (let li = 0; li < logical.length; li++) {
      const cells = logical[li].cells;
      const startRow = rewrapped.length;
      if (cells.length === 0) {
        rewrapped.push(makeLine(cols));
        if (li === cursorLogical) {
          newCursorAbsolute = startRow;
          newCursorX = Math.min(cursorOffset, cols - 1);
        }
        continue;
      }
      let x = 0;
      let line = makeLine(cols);
      let placedCursor = false;
      for (let ci = 0; ci < cells.length; ci++) {
        const cell = cells[ci];
        const w = Math.max(1, cell.width);
        if (li === cursorLogical && ci === cursorOffset && !placedCursor) {
          newCursorAbsolute = rewrapped.length;
          newCursorX = Math.min(x, cols - 1);
          placedCursor = true;
        }
        if (x + w > cols) {
          line.wrapped = true;
          rewrapped.push(line);
          line = makeLine(cols);
          x = 0;
          if (li === cursorLogical && ci === cursorOffset) {
            newCursorAbsolute = rewrapped.length;
            newCursorX = 0;
          }
        }
        line.cells[x] = cloneCell(cell);
        if (w === 2 && x + 1 < cols) {
          line.cells[x + 1] = { ch: "", width: 0, attrs: cloneAttrs(cell.attrs), dirty: true };
        }
        x += w;
        if (x >= cols && ci + 1 < cells.length) {
          line.wrapped = true;
          rewrapped.push(line);
          line = makeLine(cols);
          x = 0;
        }
      }
      if (li === cursorLogical && !placedCursor) {
        newCursorAbsolute = rewrapped.length;
        newCursorX = Math.min(Math.max(0, cursorOffset - (rewrapped.length - startRow) * cols), cols - 1);
        if (x < cols) newCursorX = Math.min(x, cols - 1);
      }
      rewrapped.push(line);
    }
    const total = rewrapped.length;
    let viewportStart = Math.max(0, total - rows);
    if (newCursorAbsolute < viewportStart) viewportStart = newCursorAbsolute;
    if (newCursorAbsolute >= viewportStart + rows) {
      viewportStart = newCursorAbsolute - rows + 1;
    }
    const newScrollback = rewrapped.slice(0, viewportStart);
    const newLines = rewrapped.slice(viewportStart, viewportStart + rows);
    while (newLines.length < rows) newLines.push(makeLine(cols));
    this.cols = cols;
    this.rows = rows;
    this.scrollback = newScrollback.slice(-Math.max(0, this.scrollbackLimit));
    this.lines = newLines;
    this.cursorY = Math.max(0, Math.min(rows - 1, newCursorAbsolute - viewportStart));
    this.cursorX = Math.max(0, Math.min(cols - 1, newCursorX));
    this.resetScrollRegion();
    this.resetMargins();
    this.pendingWrap = false;
  }
  search(query, options = {}) {
    const results = [];
    if (query === null || query === undefined || String(query).length === 0) return results;
    let pattern = null;
    if (options.regex) {
      const flags = options.caseSensitive ? "g" : "gi";
      try {
        pattern = query instanceof RegExp ? new RegExp(query.source, flags) : new RegExp(String(query), flags);
      } catch {
        return results;
      }
    }
    const needle = options.caseSensitive ? String(query) : String(query).toLowerCase();
    const total = this.absoluteLineCount();
    const start = Math.max(0, options.fromAbsolute ?? 0);
    const end = Math.min(total, options.toAbsolute ?? total);
    for (let index = start; index < end; index++) {
      const text = this.textAtAbsolute(index, false) ?? "";
      if (pattern) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(text)) !== null) {
          results.push({
            row: index,
            col: match.index,
            length: match[0].length,
            text: match[0],
            line: text.replace(/ +$/u, ""),
          });
          if (match[0].length === 0) pattern.lastIndex += 1;
          if (options.limit && results.length >= options.limit) return results;
        }
      } else {
        const haystack = options.caseSensitive ? text : text.toLowerCase();
        let pos = 0;
        for (;;) {
          const found = haystack.indexOf(needle, pos);
          if (found < 0) break;
          if (!options.wholeWord || isWholeWord(text, found, needle.length)) {
            results.push({
              row: index,
              col: found,
              length: needle.length,
              text: text.slice(found, found + needle.length),
              line: text.replace(/ +$/u, ""),
            });
            if (options.limit && results.length >= options.limit) return results;
          }
          pos = found + Math.max(1, needle.length);
        }
      }
    }
    return results;
  }
  serialize() {
    return {
      cols: this.cols,
      rows: this.rows,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      pendingWrap: this.pendingWrap,
      scrollTop: this.scrollTop,
      scrollBottom: this.scrollBottom,
      marginLeft: this.marginLeft,
      marginRight: this.marginRight,
      scrollbackLimit: this.scrollbackLimit,
      tabWidth: this.tabWidth,
      tabStops: [...this.tabStops],
      lines: this.lines.map(serializeLine),
      scrollback: this.scrollback.map(serializeLine),
    };
  }
  static deserialize(data) {
    const buffer = new ScreenBuffer(data?.cols ?? 80, data?.rows ?? 24, {
      scrollback: data?.scrollbackLimit ?? 10000,
      tabWidth: data?.tabWidth ?? 8,
    });
    if (!data) return buffer;
    buffer.cursorX = buffer.clampX(data.cursorX ?? 0);
    buffer.cursorY = buffer.clampY(data.cursorY ?? 0);
    buffer.pendingWrap = Boolean(data.pendingWrap);
    buffer.scrollTop = data.scrollTop ?? 0;
    buffer.scrollBottom = data.scrollBottom ?? buffer.rows - 1;
    buffer.marginLeft = data.marginLeft ?? 0;
    buffer.marginRight = data.marginRight ?? buffer.cols - 1;
    if (Array.isArray(data.tabStops)) buffer.tabStops = new Set(data.tabStops);
    if (Array.isArray(data.lines)) {
      buffer.lines = data.lines.slice(0, buffer.rows).map((l) => deserializeLine(l, buffer.cols));
      while (buffer.lines.length < buffer.rows) buffer.lines.push(makeLine(buffer.cols));
    }
    if (Array.isArray(data.scrollback)) {
      buffer.scrollback = data.scrollback.map((l) => deserializeLine(l, buffer.cols));
    }
    buffer.markAllDirty();
    return buffer;
  }
  reset(attrs = null) {
    this.lines = [];
    for (let i = 0; i < this.rows; i++) this.lines.push(makeLine(this.cols, attrs));
    this.scrollback = [];
    this.cursorX = 0;
    this.cursorY = 0;
    this.pendingWrap = false;
    this.resetScrollRegion();
    this.resetMargins();
    this.resetTabStops(this.tabWidth);
    this.lastPrinted = null;
    this.markAllDirty();
  }
}
function isWholeWord(text, index, length) {
  const before = index > 0 ? text[index - 1] : " ";
  const after = index + length < text.length ? text[index + length] : " ";
  const word = /[A-Za-z0-9_]/u;
  return !word.test(before) && !word.test(after);
}
export function serializeLine(line) {
  const len = line.wrapped ? line.cells.length : lineTrimmedLength(line);
  return {
    wrapped: Boolean(line.wrapped),
    cells: line.cells.slice(0, len).map(serializeCell),
  };
}
export function deserializeLine(data, cols) {
  const line = makeLine(cols);
  if (!data) return line;
  line.wrapped = Boolean(data.wrapped);
  const cells = Array.isArray(data.cells) ? data.cells : [];
  for (let i = 0; i < Math.min(cols, cells.length); i++) {
    line.cells[i] = deserializeCell(cells[i]);
  }
  return line;
}
export function createBuffer(cols, rows, options) {
  return new ScreenBuffer(cols, rows, options);
}
export { defaultAttrs };
