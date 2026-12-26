import { Color, truncateText } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import {
  TrackerPattern, TrackerSong, cellToString, demoTrackerSong, makeCell,
} from '../audio/tracker.mjs';
import { midiToFreq, midiToName } from '../audio/notes.mjs';
import { DesktopApp, ScrollState, drawButton, drawStatusBar } from './app.mjs';

export const PIANO_KEYS = Object.freeze({
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7,
  y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15,
});

export class TrackerApp extends DesktopApp {
  constructor(options = {}) {
    super('tracker', 'Tracker', {
      width: 480, height: 360, minWidth: 400, minHeight: 280,
      iconLabel: 'Tracker', iconColor: Color.brown,
    });
    this.song = options.song ?? demoTrackerSong(22050);
    this.patternIndex = 0;
    this.cursorRow = 0;
    this.cursorChannel = 0;
    this.octave = 4;
    this.instrument = 0;
    this.playing = false;
    this.playRow = 0;
    this.playAccumulatorMs = 0;
    this.muted = new Set();
    this.scroll = new ScrollState();
    this.path = options.path ?? '/home/osaka/cloud.song.json';
    this.dirty = false;
    this.lastRenderStats = null;
    this.setStatus('space plays, piano keys write notes');
  }
  get pattern() {
    return this.song.patterns[this.patternIndex] ?? this.song.patterns[0];
  }
  get bpm() {
    return this.song.bpm;
  }
  setBpm(bpm) {
    this.song.bpm = clamp(Math.floor(bpm), 40, 260);
    this.setStatus(`bpm ${this.song.bpm}`);
    return this.song.bpm;
  }
  rowDurationMs() {
    return this.song.rowDurationSeconds() * 1000;
  }
  currentCell() {
    return this.pattern.getCell(this.cursorRow, this.cursorChannel);
  }
  moveCursor(dRow, dChannel = 0) {
    this.cursorRow = clamp(this.cursorRow + dRow, 0, this.pattern.rows - 1);
    this.cursorChannel = clamp(this.cursorChannel + dChannel, 0, this.pattern.channels - 1);
    this.scroll.ensureVisible(this.cursorRow);
    const cell = this.currentCell();
    this.setStatus(`row ${this.cursorRow} ch ${this.cursorChannel} ${cellToString(cell)}`);
    return { row: this.cursorRow, channel: this.cursorChannel };
  }
  writeNote(midi, options = {}) {
    const note = clamp(Math.floor(midi), 0, 127);
    this.pattern.setCell(this.cursorRow, this.cursorChannel, {
      midi: note,
      instrument: options.instrument ?? this.instrument,
      volume: options.volume ?? 56,
    });
    this.dirty = true;
    this.setStatus(`${midiToName(note)} ${midiToFreq(note).toFixed(1)} Hz at row ${this.cursorRow}`);
    if (options.advance !== false) this.moveCursor(1, 0);
    return note;
  }
  writeNoteOff() {
    this.pattern.setCell(this.cursorRow, this.cursorChannel, { noteOff: true });
    this.dirty = true;
    this.moveCursor(1, 0);
    return true;
  }
  clearCell() {
    this.pattern.clearCell(this.cursorRow, this.cursorChannel);
    this.dirty = true;
    this.setStatus(`cleared row ${this.cursorRow} ch ${this.cursorChannel}`);
    return true;
  }
  transposeChannel(semitones, channel = this.cursorChannel) {
    this.pattern.transpose(semitones, channel);
    this.dirty = true;
    this.setStatus(`channel ${channel} transposed ${semitones > 0 ? '+' : ''}${semitones}`);
    return true;
  }
  toggleMute(channel = this.cursorChannel) {
    if (this.muted.has(channel)) this.muted.delete(channel);
    else this.muted.add(channel);
    this.setStatus(`channel ${channel} ${this.muted.has(channel) ? 'muted' : 'audible'}`);
    return this.muted.has(channel);
  }
  play() {
    this.playing = true;
    this.setStatus(`playing at ${this.song.bpm} bpm`);
    return true;
  }
  pause() {
    this.playing = false;
    this.setStatus(`paused at row ${this.playRow}`);
    return false;
  }
  togglePlay() {
    return this.playing ? this.pause() : this.play();
  }
  stop() {
    this.playing = false;
    this.playRow = 0;
    this.playAccumulatorMs = 0;
    this.setStatus('stopped');
    return true;
  }
  advancePlayhead(steps = 1) {
    for (let i = 0; i < steps; i++) {
      this.playRow++;
      if (this.playRow >= this.pattern.rows) {
        this.playRow = 0;
        const orderIndex = this.song.order.indexOf(this.patternIndex);
        const nextOrder = (orderIndex + 1) % Math.max(1, this.song.order.length);
        this.patternIndex = this.song.order[nextOrder] ?? 0;
      }
    }
    return this.playRow;
  }
  notesAtRow(row = this.playRow) {
    const notes = [];
    for (let channel = 0; channel < this.pattern.channels; channel++) {
      if (this.muted.has(channel)) continue;
      const cell = this.pattern.getCell(row, channel);
      if (cell.midi !== null && cell.midi !== undefined) {
        notes.push({
          channel,
          midi: cell.midi,
          name: midiToName(cell.midi),
          freq: midiToFreq(cell.midi),
          instrument: cell.instrument,
        });
      }
    }
    return notes;
  }
  renderAudio() {
    const samples = this.song.render({ tailSeconds: 0.05 });
    let peak = 0;
    let sumSquares = 0;
    for (const sample of samples) {
      peak = Math.max(peak, Math.abs(sample));
      sumSquares += sample * sample;
    }
    const rms = samples.length ? Math.sqrt(sumSquares / samples.length) : 0;
    this.lastRenderStats = {
      samples: samples.length,
      seconds: samples.length / this.song.sampleRate,
      peak,
      rms,
    };
    this.setStatus(`rendered ${this.lastRenderStats.seconds.toFixed(2)}s peak ${peak.toFixed(3)}`);
    return this.lastRenderStats;
  }
  addPattern(rows = 64) {
    const pattern = new TrackerPattern(rows, this.song.channels);
    const index = this.song.addPattern(pattern);
    this.song.setOrder([...this.song.order, index]);
    this.patternIndex = index;
    this.cursorRow = 0;
    this.dirty = true;
    this.setStatus(`pattern ${index} added`);
    return index;
  }
  serializeSong() {
    return {
      bpm: this.song.bpm,
      rowsPerBeat: this.song.rowsPerBeat,
      channels: this.song.channels,
      order: [...this.song.order],
      patterns: this.song.patterns.map((pattern) => ({
        rows: pattern.rows,
        channels: pattern.channels,
        cells: pattern.grid.map((row) => row.map((cell) => ({ ...cell }))),
      })),
    };
  }
  restoreSong(data) {
    if (!data) return false;
    const patterns = (data.patterns ?? []).map((saved) => {
      const pattern = new TrackerPattern(saved.rows ?? 64, saved.channels ?? 4);
      (saved.cells ?? []).forEach((row, rowIndex) => {
        row.forEach((cell, channel) => {
          if (rowIndex < pattern.rows && channel < pattern.channels) {
            pattern.grid[rowIndex][channel] = makeCell(cell);
          }
        });
      });
      return pattern;
    });
    if (!patterns.length) return false;
    this.song = new TrackerSong({
      sampleRate: 22050,
      bpm: data.bpm ?? 140,
      rowsPerBeat: data.rowsPerBeat ?? 4,
      channels: data.channels ?? 4,
      patterns,
      order: data.order ?? patterns.map((_, i) => i),
    });
    this.patternIndex = 0;
    this.cursorRow = 0;
    this.playRow = 0;
    return true;
  }
  save(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('tracker has no filesystem');
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    this.ctx.vfs.mkdirp(parent);
    const text = JSON.stringify(this.serializeSong(), null, 2);
    this.ctx.vfs.writeFile(path, text);
    this.path = path;
    this.dirty = false;
    this.setStatus(`saved ${path}`);
    return { path, bytes: text.length };
  }
  load(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('tracker has no filesystem');
    const data = JSON.parse(this.ctx.vfs.readText(path));
    if (!this.restoreSong(data)) throw new Error('song file has no patterns');
    this.path = path;
    this.dirty = false;
    this.setStatus(`loaded ${path}`);
    return true;
  }
  layout(rect) {
    const toolbar = new Rect(rect.x + 6, rect.y + 5, rect.width - 12, 24);
    const grid = new Rect(rect.x + 6, rect.y + 36, rect.width - 12, rect.height - 62);
    const rowHeight = 11;
    const visibleRows = Math.max(4, Math.floor((grid.height - 18) / rowHeight));
    const channelWidth = Math.floor((grid.width - 44) / Math.max(1, this.pattern.channels));
    return {
      toolbar,
      grid,
      rowHeight,
      visibleRows,
      channelWidth,
      playButton: new Rect(toolbar.x, toolbar.y, 64, 22),
      stopButton: new Rect(toolbar.x + 68, toolbar.y, 56, 22),
      bpmDownButton: new Rect(toolbar.x + 132, toolbar.y, 34, 22),
      bpmUpButton: new Rect(toolbar.x + 170, toolbar.y, 34, 22),
      saveButton: new Rect(toolbar.x + 212, toolbar.y, 58, 22),
      renderButton: new Rect(toolbar.x + 274, toolbar.y, 70, 22),
    };
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    const lower = event.key.toLowerCase();
    if (event.key === ' ') return this.togglePlay(), true;
    if (event.key === Key.ArrowDown) { this.moveCursor(1); return true; }
    if (event.key === Key.ArrowUp) { this.moveCursor(-1); return true; }
    if (event.key === Key.ArrowLeft) { this.moveCursor(0, -1); return true; }
    if (event.key === Key.ArrowRight) { this.moveCursor(0, 1); return true; }
    if (event.key === Key.PageDown) { this.moveCursor(16); return true; }
    if (event.key === Key.PageUp) { this.moveCursor(-16); return true; }
    if (event.key === Key.Home) { this.cursorRow = 0; return true; }
    if (event.key === Key.End) { this.cursorRow = this.pattern.rows - 1; return true; }
    if (event.key === Key.Delete || event.key === Key.Backspace) return this.clearCell();
    if (event.ctrlKey && lower === 's') {
      try { this.save(); } catch (error) { this.setStatus(error.message); }
      return true;
    }
    if (lower === 'z' && !event.ctrlKey) {
      this.octave = clamp(this.octave - 1, 1, 7);
      this.setStatus(`octave ${this.octave}`);
      return true;
    }
    if (lower === 'x' && !event.ctrlKey) {
      this.octave = clamp(this.octave + 1, 1, 7);
      this.setStatus(`octave ${this.octave}`);
      return true;
    }
    if (lower === 'm' && !event.ctrlKey) return this.toggleMute(), true;
    if (event.key === '-' || event.key === '_') { this.setBpm(this.song.bpm - 2); return true; }
    if (event.key === '=' || event.key === '+') { this.setBpm(this.song.bpm + 2); return true; }
    if (event.key >= '0' && event.key <= '7' && event.altKey) {
      this.instrument = Number(event.key);
      this.setStatus(`instrument ${this.instrument}`);
      return true;
    }
    if (lower in PIANO_KEYS && !event.ctrlKey && !event.altKey) {
      const midi = (this.octave + 1) * 12 + PIANO_KEYS[lower];
      this.writeNote(midi);
      return true;
    }
    if (lower === 'q') return this.writeNoteOff();
    return false;
  }
  handleMouse(event, local, rect) {
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (event.type === EventType.MouseWheel) {
      this.scroll.setMetrics(this.pattern.rows, layout.visibleRows);
      this.scroll.handleWheel(event.deltaY);
      return true;
    }
    if (event.type !== EventType.MouseDown) return false;
    if (layout.playButton.contains(point.x, point.y)) { this.togglePlay(); return true; }
    if (layout.stopButton.contains(point.x, point.y)) return this.stop();
    if (layout.bpmDownButton.contains(point.x, point.y)) { this.setBpm(this.song.bpm - 2); return true; }
    if (layout.bpmUpButton.contains(point.x, point.y)) { this.setBpm(this.song.bpm + 2); return true; }
    if (layout.saveButton.contains(point.x, point.y)) {
      try { this.save(); } catch (error) { this.setStatus(error.message); }
      return true;
    }
    if (layout.renderButton.contains(point.x, point.y)) {
      this.renderAudio();
      return true;
    }
    if (layout.grid.contains(point.x, point.y) && point.y >= layout.grid.y + 18) {
      const row = this.scroll.offset + Math.floor((point.y - layout.grid.y - 18) / layout.rowHeight);
      const channel = Math.floor((point.x - layout.grid.x - 40) / layout.channelWidth);
      if (row >= 0 && row < this.pattern.rows && channel >= 0 && channel < this.pattern.channels) {
        this.cursorRow = row;
        this.cursorChannel = channel;
        this.setStatus(`row ${row} ch ${channel} ${cellToString(this.currentCell())}`);
        return true;
      }
    }
    return false;
  }
  tick(dtMs) {
    if (!this.playing) return false;
    this.playAccumulatorMs += dtMs;
    let advanced = false;
    while (this.playAccumulatorMs >= this.rowDurationMs()) {
      this.playAccumulatorMs -= this.rowDurationMs();
      this.advancePlayhead(1);
      advanced = true;
    }
    if (advanced) {
      const notes = this.notesAtRow();
      if (notes.length) {
        this.setStatus(`row ${this.playRow}: ${notes.map((note) => note.name).join(' ')}`);
      }
    }
    return advanced;
  }
  draw(fb, rect, colors) {
    this.beginDraw();
    const layout = this.layout(rect);
    const focusRow = this.playing ? this.playRow : this.cursorRow;
    this.scroll.setMetrics(this.pattern.rows, layout.visibleRows);
    this.scroll.ensureVisible(focusRow);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    drawButton(fb, layout.playButton.x, layout.playButton.y, 64, 22,
      this.playing ? 'Pause' : 'Play', colors, { pressed: this.playing });
    drawButton(fb, layout.stopButton.x, layout.stopButton.y, 56, 22, 'Stop', colors);
    drawButton(fb, layout.bpmDownButton.x, layout.bpmDownButton.y, 34, 22, '-', colors);
    drawButton(fb, layout.bpmUpButton.x, layout.bpmUpButton.y, 34, 22, '+', colors);
    drawButton(fb, layout.saveButton.x, layout.saveButton.y, 58, 22, 'Save', colors);
    drawButton(fb, layout.renderButton.x, layout.renderButton.y, 70, 22, 'Render', colors);
    const info = `${this.song.bpm} BPM oct ${this.octave} ins ${this.instrument}`;
    const infoX = rect.right - info.length * 6 - 10;
    if (infoX > layout.renderButton.right + 4) {
      fb.drawText(infoX, layout.toolbar.y + 8, info, colors.windowText);
    }
    fb.fillRect(layout.grid.x, layout.grid.y, layout.grid.width, layout.grid.height, Color.black);
    fb.rect(layout.grid.x, layout.grid.y, layout.grid.width, layout.grid.height, colors.border);
    fb.drawText(layout.grid.x + 6, layout.grid.y + 6, 'ROW', Color.darkGray);
    for (let channel = 0; channel < this.pattern.channels; channel++) {
      const x = layout.grid.x + 40 + channel * layout.channelWidth;
      const label = `CH${channel}${this.muted.has(channel) ? ' (muted)' : ''}`;
      fb.drawText(x + 4, layout.grid.y + 6, truncateText(label, Math.floor(layout.channelWidth / 6)),
        this.muted.has(channel) ? Color.red : Color.brightCyan);
    }
    for (let visible = 0; visible < layout.visibleRows; visible++) {
      const row = this.scroll.offset + visible;
      if (row >= this.pattern.rows) break;
      const y = layout.grid.y + 18 + visible * layout.rowHeight;
      if (row % 4 === 0) fb.fillRect(layout.grid.x + 1, y, layout.grid.width - 2, layout.rowHeight, Color.blue);
      if (this.playing && row === this.playRow) {
        fb.fillRect(layout.grid.x + 1, y, layout.grid.width - 2, layout.rowHeight, Color.magenta);
      }
      fb.drawText(layout.grid.x + 6, y + 2, String(row).padStart(2, '0'),
        row % 4 === 0 ? Color.yellow : Color.darkGray);
      for (let channel = 0; channel < this.pattern.channels; channel++) {
        const x = layout.grid.x + 40 + channel * layout.channelWidth;
        const cell = this.pattern.getCell(row, channel);
        const isCursor = row === this.cursorRow && channel === this.cursorChannel;
        if (isCursor) {
          fb.fillRect(x + 1, y, layout.channelWidth - 2, layout.rowHeight, colors.selection);
        }
        const noteText = cellToString(cell);
        const instrumentText = cell.midi === null || cell.midi === undefined
          ? '..' : String(cell.instrument).padStart(2, '0');
        const text = `${noteText} ${instrumentText}`;
        fb.drawText(x + 4, y + 2, truncateText(text, Math.floor((layout.channelWidth - 6) / 6)),
          isCursor ? colors.selectionText : cell.midi === null ? Color.darkGray : Color.white);
      }
    }
    const right = this.lastRenderStats
      ? `peak ${this.lastRenderStats.peak.toFixed(2)}`
      : `${this.pattern.rows} rows`;
    drawStatusBar(fb, rect, `${this.path}${this.dirty ? ' *' : ''} - ${this.statusText()}`, colors, right);
  }
  serialize() {
    return {
      song: this.serializeSong(),
      patternIndex: this.patternIndex,
      cursorRow: this.cursorRow,
      cursorChannel: this.cursorChannel,
      octave: this.octave,
      instrument: this.instrument,
      muted: [...this.muted],
      path: this.path,
      dirty: this.dirty,
    };
  }
  restore(data) {
    if (!data) return this;
    this.restoreSong(data.song);
    this.patternIndex = clamp(Math.floor(data.patternIndex ?? 0), 0, this.song.patterns.length - 1);
    this.cursorRow = clamp(Math.floor(data.cursorRow ?? 0), 0, this.pattern.rows - 1);
    this.cursorChannel = clamp(Math.floor(data.cursorChannel ?? 0), 0, this.pattern.channels - 1);
    this.octave = clamp(Math.floor(data.octave ?? 4), 1, 7);
    this.instrument = clamp(Math.floor(data.instrument ?? 0), 0, 15);
    this.muted = new Set(Array.isArray(data.muted) ? data.muted : []);
    this.path = String(data.path ?? this.path);
    this.dirty = !!data.dirty;
    return this;
  }
}
