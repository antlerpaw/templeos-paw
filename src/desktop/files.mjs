import { Color, truncateText } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { basename, dirname, joinPath, normalizePath } from '../kernel/vfs.mjs';
import {
  DesktopApp, ScrollState, drawButton, drawScrollbar, drawStatusBar, formatBytes,
} from './app.mjs';

export const FILE_SORTS = Object.freeze(['name', 'size', 'type', 'modified']);

export function fileKind(entry) {
  if (entry.type === 'dir') return 'folder';
  if (entry.type === 'symlink') return 'link';
  const name = entry.name.toLowerCase();
  if (/\.(dd|doldoc|txt|md)$/.test(name)) return 'doc';
  if (/\.(paw|hc|c|js|mjs)$/.test(name)) return 'code';
  if (/\.(pawpaint|ppm|png|bmp)$/.test(name)) return 'image';
  if (/\.(song|tracker|wav|mp3)$/.test(name)) return 'music';
  if (/\.(json|snapshot|session)$/.test(name)) return 'data';
  return 'file';
}

export const KIND_COLORS = Object.freeze({
  folder: Color.yellow,
  link: Color.brightCyan,
  doc: Color.blue,
  code: Color.green,
  image: Color.brightMagenta,
  music: Color.magenta,
  data: Color.brown,
  file: Color.lightGray,
});

export class FilesApp extends DesktopApp {
  constructor(options = {}) {
    super('files', 'Files', {
      width: 460, height: 340, minWidth: 360, minHeight: 250,
      iconLabel: 'Files', iconColor: Color.yellow,
    });
    this.cwd = normalizePath(options.path ?? '/home/osaka');
    this.entries = [];
    this.selectedIndex = 0;
    this.sortBy = 'name';
    this.sortAscending = true;
    this.showHidden = false;
    this.scroll = new ScrollState();
    this.history = [this.cwd];
    this.historyIndex = 0;
    this.clipboard = null;
    this.renameMode = false;
    this.renameText = '';
    this.createMode = null;
    this.createText = '';
    this.lastClick = { path: null, time: 0 };
    this.setStatus('enter opens, ctrl+n new file');
  }
  get selected() {
    return this.entries[this.selectedIndex] ?? null;
  }
  onAttach() {
    this.refresh();
  }
  requireVfs() {
    if (!this.ctx?.vfs) throw new Error('files has no filesystem');
    return this.ctx.vfs;
  }
  refresh() {
    const vfs = this.requireVfs();
    if (!vfs.exists(this.cwd) || !vfs.isDirectory(this.cwd)) this.cwd = '/';
    const names = vfs.readdir(this.cwd);
    const entries = [];
    for (const name of names) {
      if (!this.showHidden && name.startsWith('.')) continue;
      const path = joinPath(this.cwd, name);
      try {
        const stat = vfs.lstat(path);
        entries.push({
          name,
          path,
          type: stat.type,
          size: stat.size,
          mode: stat.mode,
          modifiedAt: stat.modifiedAt,
          target: stat.target ?? null,
          kind: fileKind({ name, type: stat.type }),
        });
      } catch {
        entries.push({
          name, path, type: 'file', size: 0, mode: 0, modifiedAt: 0,
          target: null, kind: 'file',
        });
      }
    }
    entries.sort((a, b) => this.compareEntries(a, b));
    this.entries = entries;
    this.selectedIndex = clamp(this.selectedIndex, 0, Math.max(0, entries.length - 1));
    this.setStatus(`${this.cwd} - ${entries.length} item(s)`);
    return entries;
  }
  compareEntries(a, b) {
    const dirRank = (entry) => (entry.type === 'dir' ? 0 : 1);
    if (dirRank(a) !== dirRank(b)) return dirRank(a) - dirRank(b);
    let result = 0;
    if (this.sortBy === 'size') result = a.size - b.size;
    else if (this.sortBy === 'type') result = a.kind.localeCompare(b.kind);
    else if (this.sortBy === 'modified') result = a.modifiedAt - b.modifiedAt;
    if (result === 0) result = a.name.localeCompare(b.name);
    return this.sortAscending ? result : -result;
  }
  setSort(sortBy) {
    if (!FILE_SORTS.includes(sortBy)) return false;
    if (this.sortBy === sortBy) this.sortAscending = !this.sortAscending;
    else {
      this.sortBy = sortBy;
      this.sortAscending = true;
    }
    this.refresh();
    return true;
  }
  navigate(path, pushHistory = true) {
    const vfs = this.requireVfs();
    const target = normalizePath(path, this.cwd);
    if (!vfs.exists(target)) throw new Error(`no such path: ${target}`);
    if (!vfs.isDirectory(target)) return this.openPath(target);
    this.cwd = target;
    this.selectedIndex = 0;
    this.scroll.scrollTo(0);
    if (pushHistory) {
      this.history = this.history.slice(0, this.historyIndex + 1);
      if (this.history[this.history.length - 1] !== target) this.history.push(target);
      this.historyIndex = this.history.length - 1;
    }
    this.refresh();
    return target;
  }
  goUp() {
    if (this.cwd === '/') return false;
    this.navigate(dirname(this.cwd));
    return true;
  }
  goBack() {
    if (this.historyIndex <= 0) return false;
    this.historyIndex--;
    this.cwd = this.history[this.historyIndex];
    this.selectedIndex = 0;
    this.refresh();
    return true;
  }
  goForward() {
    if (this.historyIndex >= this.history.length - 1) return false;
    this.historyIndex++;
    this.cwd = this.history[this.historyIndex];
    this.selectedIndex = 0;
    this.refresh();
    return true;
  }
  breadcrumbs() {
    if (this.cwd === '/') return [{ name: '/', path: '/' }];
    const parts = this.cwd.split('/').filter(Boolean);
    const crumbs = [{ name: '/', path: '/' }];
    let current = '';
    for (const part of parts) {
      current += `/${part}`;
      crumbs.push({ name: part, path: current });
    }
    return crumbs;
  }
  select(index) {
    if (!this.entries.length) return null;
    this.selectedIndex = clamp(Math.floor(index), 0, this.entries.length - 1);
    this.scroll.ensureVisible(this.selectedIndex);
    return this.selected;
  }
  selectByName(name) {
    const index = this.entries.findIndex((entry) => entry.name === name);
    return index >= 0 ? this.select(index) : null;
  }
  moveSelection(delta) {
    return this.select(this.selectedIndex + delta);
  }
  openSelected() {
    const entry = this.selected;
    if (!entry) return null;
    return this.openPath(entry.path);
  }
  openPath(path) {
    const vfs = this.requireVfs();
    const target = normalizePath(path, this.cwd);
    const stat = vfs.stat(target);
    if (stat.type === 'dir') return { kind: 'dir', path: this.navigate(target) };
    const kind = fileKind({ name: basename(target), type: stat.type });
    if (this.ctx?.openFile) {
      const opened = this.ctx.openFile(target, kind);
      this.setStatus(`opened ${target}`);
      return { kind, path: target, opened };
    }
    this.setStatus(`no app registered for ${target}`);
    return { kind, path: target, opened: null };
  }
  createFile(name, content = '') {
    const vfs = this.requireVfs();
    const clean = String(name ?? '').trim();
    if (!clean || clean.includes('/')) throw new Error('file name must not contain /');
    const path = joinPath(this.cwd, clean);
    if (vfs.lexists(path)) throw new Error(`already exists: ${path}`);
    vfs.writeFile(path, content);
    this.refresh();
    this.selectByName(clean);
    this.setStatus(`created ${path}`);
    return path;
  }
  createDirectory(name) {
    const vfs = this.requireVfs();
    const clean = String(name ?? '').trim();
    if (!clean || clean.includes('/')) throw new Error('folder name must not contain /');
    const path = joinPath(this.cwd, clean);
    if (vfs.lexists(path)) throw new Error(`already exists: ${path}`);
    vfs.mkdir(path);
    this.refresh();
    this.selectByName(clean);
    this.setStatus(`created folder ${path}`);
    return path;
  }
  uniqueName(base) {
    const vfs = this.requireVfs();
    if (!vfs.lexists(joinPath(this.cwd, base))) return base;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    for (let i = 2; i < 1000; i++) {
      const candidate = `${stem} ${i}${ext}`;
      if (!vfs.lexists(joinPath(this.cwd, candidate))) return candidate;
    }
    throw new Error('could not find a free name');
  }
  deleteSelected() {
    const entry = this.selected;
    if (!entry) return false;
    return this.deletePath(entry.path);
  }
  deletePath(path) {
    const vfs = this.requireVfs();
    const target = normalizePath(path, this.cwd);
    if (target === '/' || target === '/home' || target === '/home/osaka') {
      throw new Error(`refusing to delete ${target}`);
    }
    const stat = vfs.lstat(target);
    if (stat.type === 'dir') vfs.rmRecursive(target);
    else vfs.unlink(target);
    this.refresh();
    this.setStatus(`deleted ${target}`);
    return true;
  }
  renameSelected(newName) {
    const entry = this.selected;
    if (!entry) return false;
    const clean = String(newName ?? '').trim();
    if (!clean || clean.includes('/')) throw new Error('name must not contain /');
    const target = joinPath(this.cwd, clean);
    this.requireVfs().rename(entry.path, target);
    this.refresh();
    this.selectByName(clean);
    this.setStatus(`renamed to ${target}`);
    return target;
  }
  copySelected(cut = false) {
    const entry = this.selected;
    if (!entry) return false;
    this.clipboard = { path: entry.path, name: entry.name, cut: !!cut };
    this.setStatus(`${cut ? 'cut' : 'copied'} ${entry.name}`);
    return true;
  }
  paste() {
    if (!this.clipboard) return false;
    const vfs = this.requireVfs();
    const source = this.clipboard.path;
    if (!vfs.lexists(source)) {
      this.clipboard = null;
      throw new Error('clipboard source is gone');
    }
    const name = dirname(source) === this.cwd && !this.clipboard.cut
      ? this.uniqueName(`${basename(source)} copy`)
      : this.uniqueName(basename(source));
    const target = joinPath(this.cwd, name);
    if (this.clipboard.cut) {
      vfs.rename(source, target);
      this.clipboard = null;
    } else if (vfs.lstat(source).type === 'dir') {
      this.copyTree(source, target);
    } else {
      vfs.copyFile(source, target);
    }
    this.refresh();
    this.selectByName(name);
    this.setStatus(`pasted ${target}`);
    return target;
  }
  copyTree(source, target) {
    const vfs = this.requireVfs();
    vfs.mkdir(target);
    for (const name of vfs.readdir(source)) {
      const from = joinPath(source, name);
      const to = joinPath(target, name);
      if (vfs.lstat(from).type === 'dir') this.copyTree(from, to);
      else vfs.copyFile(from, to);
    }
    return target;
  }
  duplicateSelected() {
    if (!this.copySelected(false)) return false;
    return this.paste();
  }
  diskUsage() {
    const vfs = this.requireVfs();
    const df = typeof vfs.df === 'function' ? vfs.df() : null;
    const du = typeof vfs.du === 'function' ? vfs.du(this.cwd) : null;
    return { df, du };
  }
  layout(rect) {
    const toolbar = new Rect(rect.x + 6, rect.y + 5, rect.width - 12, 22);
    const list = new Rect(rect.x + 6, rect.y + 54, rect.width - 12, rect.height - 78);
    const rowHeight = 16;
    const visibleRows = Math.max(1, Math.floor((list.height - 20) / rowHeight));
    return {
      toolbar,
      list,
      rowHeight,
      visibleRows,
      backButton: new Rect(toolbar.x, toolbar.y, 34, 20),
      forwardButton: new Rect(toolbar.x + 38, toolbar.y, 34, 20),
      upButton: new Rect(toolbar.x + 76, toolbar.y, 40, 20),
      newButton: new Rect(toolbar.x + 120, toolbar.y, 62, 20),
      folderButton: new Rect(toolbar.x + 186, toolbar.y, 72, 20),
      deleteButton: new Rect(toolbar.x + 262, toolbar.y, 62, 20),
      pathBar: new Rect(rect.x + 6, rect.y + 30, rect.width - 12, 18),
    };
  }
  beginCreate(kind) {
    this.createMode = kind;
    this.createText = kind === 'dir' ? 'new-folder' : 'untitled.txt';
    this.setStatus(kind === 'dir' ? 'folder name, enter creates' : 'file name, enter creates');
    return true;
  }
  commitCreate() {
    try {
      if (this.createMode === 'dir') this.createDirectory(this.createText);
      else this.createFile(this.createText, '');
    } catch (error) {
      this.setStatus(error.message);
      return false;
    }
    this.createMode = null;
    this.createText = '';
    return true;
  }
  beginRename() {
    if (!this.selected) return false;
    this.renameMode = true;
    this.renameText = this.selected.name;
    this.setStatus('rename, enter confirms');
    return true;
  }
  commitRename() {
    try {
      this.renameSelected(this.renameText);
    } catch (error) {
      this.setStatus(error.message);
      return false;
    }
    this.renameMode = false;
    return true;
  }
  handleTextModeKey(event, field) {
    if (event.key === Key.Enter) return field === 'rename' ? this.commitRename() : this.commitCreate();
    if (event.key === Key.Escape) {
      this.renameMode = false;
      this.createMode = null;
      this.setStatus('cancelled');
      return true;
    }
    if (event.key === Key.Backspace) {
      if (field === 'rename') this.renameText = this.renameText.slice(0, -1);
      else this.createText = this.createText.slice(0, -1);
      return true;
    }
    if (event.key.length === 1 && !event.ctrlKey && event.key !== '/') {
      if (field === 'rename') this.renameText += event.key;
      else this.createText += event.key;
      return true;
    }
    return true;
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    if (this.renameMode) return this.handleTextModeKey(event, 'rename');
    if (this.createMode) return this.handleTextModeKey(event, 'create');
    const lower = event.key.toLowerCase();
    try {
      if (event.key === Key.ArrowDown) { this.moveSelection(1); return true; }
      if (event.key === Key.ArrowUp) { this.moveSelection(-1); return true; }
      if (event.key === Key.PageDown) { this.moveSelection(8); return true; }
      if (event.key === Key.PageUp) { this.moveSelection(-8); return true; }
      if (event.key === Key.Home) { this.select(0); return true; }
      if (event.key === Key.End) { this.select(this.entries.length - 1); return true; }
      if (event.key === Key.Enter) { this.openSelected(); return true; }
      if (event.key === Key.Backspace || (event.altKey && event.key === Key.ArrowLeft)) {
        return event.key === Key.Backspace ? this.goUp() : this.goBack();
      }
      if (event.altKey && event.key === Key.ArrowRight) return this.goForward();
      if (event.key === Key.Delete) { this.deleteSelected(); return true; }
      if (event.key === 'F2') return this.beginRename();
      if (event.key === 'F5') { this.refresh(); return true; }
      if (event.ctrlKey && lower === 'n') return this.beginCreate('file');
      if (event.ctrlKey && event.shiftKey && lower === 'n') return this.beginCreate('dir');
      if (event.ctrlKey && lower === 'c') return this.copySelected(false);
      if (event.ctrlKey && lower === 'x') return this.copySelected(true);
      if (event.ctrlKey && lower === 'v') { this.paste(); return true; }
      if (event.ctrlKey && lower === 'd') { this.duplicateSelected(); return true; }
      if (event.ctrlKey && lower === 'h') {
        this.showHidden = !this.showHidden;
        this.refresh();
        return true;
      }
      if (event.key.length === 1 && !event.ctrlKey) {
        const index = this.entries.findIndex((entry) =>
          entry.name.toLowerCase().startsWith(lower) && this.entries.indexOf(entry) > this.selectedIndex);
        const wrapped = index >= 0 ? index : this.entries.findIndex((entry) =>
          entry.name.toLowerCase().startsWith(lower));
        if (wrapped >= 0) this.select(wrapped);
        return true;
      }
    } catch (error) {
      this.setStatus(error.message);
      return true;
    }
    return false;
  }
  handleMouse(event, local, rect) {
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (event.type === EventType.MouseWheel) {
      this.scroll.setMetrics(this.entries.length, layout.visibleRows);
      this.scroll.handleWheel(event.deltaY);
      return true;
    }
    if (event.type !== EventType.MouseDown) return false;
    try {
      if (layout.backButton.contains(point.x, point.y)) return this.goBack();
      if (layout.forwardButton.contains(point.x, point.y)) return this.goForward();
      if (layout.upButton.contains(point.x, point.y)) return this.goUp();
      if (layout.newButton.contains(point.x, point.y)) return this.beginCreate('file');
      if (layout.folderButton.contains(point.x, point.y)) return this.beginCreate('dir');
      if (layout.deleteButton.contains(point.x, point.y)) return this.deleteSelected();
      if (layout.pathBar.contains(point.x, point.y)) {
        let x = layout.pathBar.x + 6;
        for (const crumb of this.breadcrumbs()) {
          const width = crumb.name.length * 6 + 12;
          if (point.x >= x && point.x < x + width) {
            this.navigate(crumb.path);
            return true;
          }
          x += width;
        }
        return true;
      }
      if (layout.list.contains(point.x, point.y)) {
        const headerY = layout.list.y + 18;
        if (point.y < headerY) {
          const columns = [
            { sort: 'name', x: layout.list.x, width: layout.list.width - 150 },
            { sort: 'size', x: layout.list.right - 150, width: 62 },
            { sort: 'type', x: layout.list.right - 88, width: 80 },
          ];
          for (const column of columns) {
            if (point.x >= column.x && point.x < column.x + column.width) return this.setSort(column.sort);
          }
          return true;
        }
        const row = Math.floor((point.y - headerY) / layout.rowHeight);
        const index = this.scroll.offset + row;
        if (index >= 0 && index < this.entries.length) {
          const entry = this.select(index);
          const now = event.time ?? Date.now();
          if (this.lastClick.path === entry.path && now - this.lastClick.time < 450) {
            this.lastClick = { path: null, time: 0 };
            this.openSelected();
          } else {
            this.lastClick = { path: entry.path, time: now };
          }
          return true;
        }
      }
    } catch (error) {
      this.setStatus(error.message);
      return true;
    }
    return false;
  }
  drawEntryIcon(fb, x, y, entry) {
    const color = KIND_COLORS[entry.kind] ?? Color.lightGray;
    if (entry.type === 'dir') {
      fb.fillRect(x, y + 3, 14, 9, color);
      fb.fillRect(x + 1, y + 1, 6, 3, color);
      fb.rect(x, y + 3, 14, 9, Color.black);
      return;
    }
    fb.fillRect(x + 2, y, 10, 13, Color.white);
    fb.rect(x + 2, y, 10, 13, Color.black);
    fb.fillRect(x + 4, y + 8, 6, 3, color);
    if (entry.type === 'symlink') fb.setPixel(x + 12, y + 12, Color.brightCyan);
  }
  draw(fb, rect, colors) {
    this.beginDraw();
    const layout = this.layout(rect);
    this.scroll.setMetrics(this.entries.length, layout.visibleRows);
    this.scroll.ensureVisible(this.selectedIndex);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    drawButton(fb, layout.backButton.x, layout.backButton.y, 34, 20, '<', colors,
      { disabled: this.historyIndex <= 0 });
    drawButton(fb, layout.forwardButton.x, layout.forwardButton.y, 34, 20, '>', colors,
      { disabled: this.historyIndex >= this.history.length - 1 });
    drawButton(fb, layout.upButton.x, layout.upButton.y, 40, 20, 'Up', colors,
      { disabled: this.cwd === '/' });
    drawButton(fb, layout.newButton.x, layout.newButton.y, 62, 20, 'New', colors);
    drawButton(fb, layout.folderButton.x, layout.folderButton.y, 72, 20, 'Folder', colors);
    drawButton(fb, layout.deleteButton.x, layout.deleteButton.y, 62, 20, 'Delete', colors,
      { disabled: !this.selected });
    fb.fillRect(layout.pathBar.x, layout.pathBar.y, layout.pathBar.width,
      layout.pathBar.height, colors.inputBg);
    fb.bevel(layout.pathBar.x, layout.pathBar.y, layout.pathBar.width,
      layout.pathBar.height, colors.borderLight, colors.borderDark, false);
    let crumbX = layout.pathBar.x + 6;
    for (const crumb of this.breadcrumbs()) {
      fb.drawText(crumbX, layout.pathBar.y + 6, crumb.name, colors.link);
      crumbX += crumb.name.length * 6 + 6;
      fb.drawText(crumbX, layout.pathBar.y + 6, '>', colors.placeholder);
      crumbX += 6;
      if (crumbX > layout.pathBar.right - 30) break;
    }
    fb.fillRect(layout.list.x, layout.list.y, layout.list.width, layout.list.height, colors.inputBg);
    fb.bevel(layout.list.x, layout.list.y, layout.list.width, layout.list.height,
      colors.borderLight, colors.borderDark, false);
    fb.fillRect(layout.list.x + 1, layout.list.y + 1, layout.list.width - 2, 17, colors.taskbar);
    const sortMark = this.sortAscending ? '^' : 'v';
    fb.drawText(layout.list.x + 22, layout.list.y + 6,
      `Name${this.sortBy === 'name' ? sortMark : ''}`, colors.taskbarText);
    fb.drawText(layout.list.right - 146, layout.list.y + 6,
      `Size${this.sortBy === 'size' ? sortMark : ''}`, colors.taskbarText);
    fb.drawText(layout.list.right - 84, layout.list.y + 6,
      `Kind${this.sortBy === 'type' ? sortMark : ''}`, colors.taskbarText);
    const visible = this.entries.slice(this.scroll.offset, this.scroll.offset + layout.visibleRows);
    visible.forEach((entry, row) => {
      const index = this.scroll.offset + row;
      const y = layout.list.y + 18 + row * layout.rowHeight;
      const selected = index === this.selectedIndex;
      if (selected) {
        fb.fillRect(layout.list.x + 1, y, layout.list.width - 10, layout.rowHeight, colors.selection);
      }
      this.drawEntryIcon(fb, layout.list.x + 4, y + 1, entry);
      const renaming = selected && this.renameMode;
      const label = renaming ? `${this.renameText}_` : entry.name;
      const nameChars = Math.max(8, Math.floor((layout.list.width - 176) / 6));
      fb.drawText(layout.list.x + 22, y + 5, truncateText(label, nameChars),
        selected ? colors.selectionText : colors.inputText);
      fb.drawText(layout.list.right - 146, y + 5,
        entry.type === 'dir' ? '-' : formatBytes(entry.size),
        selected ? colors.selectionText : colors.placeholder);
      fb.drawText(layout.list.right - 84, y + 5, entry.kind,
        selected ? colors.selectionText : colors.placeholder);
    });
    if (!this.entries.length) {
      fb.drawText(layout.list.x + 22, layout.list.y + 28, '(empty folder, very zen)', colors.placeholder);
    }
    if (this.createMode) {
      const box = new Rect(rect.x + 60, rect.y + 90, rect.width - 120, 54);
      fb.fillRect(box.x, box.y, box.width, box.height, colors.menuBg);
      fb.bevel(box.x, box.y, box.width, box.height, colors.borderLight, colors.borderDark, true);
      fb.drawText(box.x + 10, box.y + 8,
        this.createMode === 'dir' ? 'New folder name:' : 'New file name:', colors.menuText);
      fb.fillRect(box.x + 10, box.y + 24, box.width - 20, 18, colors.inputBg);
      fb.drawText(box.x + 14, box.y + 30, `${this.createText}_`, colors.inputText);
    }
    drawScrollbar(fb, layout.list.right - 9, layout.list.y + 18,
      layout.list.height - 20, this.entries.length, layout.visibleRows,
      this.scroll.offset, colors);
    const selected = this.selected;
    const right = selected ? `${selected.kind} ${formatBytes(selected.size)}` : '';
    drawStatusBar(fb, rect, this.statusText(), colors, right);
  }
  serialize() {
    return {
      cwd: this.cwd,
      selectedName: this.selected?.name ?? null,
      sortBy: this.sortBy,
      sortAscending: this.sortAscending,
      showHidden: this.showHidden,
      history: [...this.history],
      historyIndex: this.historyIndex,
      clipboard: this.clipboard,
    };
  }
  restore(data) {
    if (!data) return this;
    this.cwd = normalizePath(data.cwd ?? this.cwd);
    this.sortBy = FILE_SORTS.includes(data.sortBy) ? data.sortBy : 'name';
    this.sortAscending = data.sortAscending !== false;
    this.showHidden = !!data.showHidden;
    if (Array.isArray(data.history) && data.history.length) {
      this.history = data.history.map((path) => normalizePath(path));
      this.historyIndex = clamp(Math.floor(data.historyIndex ?? 0), 0, this.history.length - 1);
    }
    this.clipboard = data.clipboard ?? null;
    if (this.ctx?.vfs) {
      this.refresh();
      if (data.selectedName) this.selectByName(data.selectedName);
    }
    return this;
  }
}
