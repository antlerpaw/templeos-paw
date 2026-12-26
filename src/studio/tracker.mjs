import { clamp, seededRandom } from '../audio/util.mjs';
import { midiToName, parseNoteName } from '../audio/notes.mjs';
import {
  TRACKER_EFFECTS, TrackerPattern, cellToString, emptyCell, makeCell,
} from '../audio/tracker.mjs';
export const EFFECT_NAMES = Object.fromEntries(
  Object.entries(TRACKER_EFFECTS).map(([name, code]) => [code, name]),
);
export function effectName(code) {
  return EFFECT_NAMES[code] ?? `fx${code}`;
}
export function effectCode(name) {
  if (typeof name === 'number') return name;
  const code = TRACKER_EFFECTS[name];
  if (code === undefined) throw new RangeError(`unknown tracker effect ${name}`);
  return code;
}
export function packEffectParam(high, low) {
  return ((clamp(Math.round(high), 0, 15) << 4) | clamp(Math.round(low), 0, 15)) & 0xff;
}
export function unpackEffectParam(param) {
  return { high: (param >> 4) & 0x0f, low: param & 0x0f };
}
export function normalizeCellInput(opts = {}) {
  const cell = makeCell(opts);
  if (cell.midi !== null && cell.midi !== undefined) {
    cell.midi = clamp(Math.round(cell.midi), 0, 127);
  }
  cell.instrument = clamp(Math.round(cell.instrument ?? 0), 0, 63);
  if (cell.volume !== null && cell.volume !== undefined) {
    cell.volume = clamp(Math.round(cell.volume), 0, 64);
  }
  cell.effect = clamp(Math.round(cell.effect ?? 0), 0, 255);
  cell.effectParam = clamp(Math.round(cell.effectParam ?? 0), 0, 255);
  cell.noteOff = Boolean(cell.noteOff);
  if (cell.noteOff) cell.midi = null;
  return cell;
}
export function cellIsEmpty(cell) {
  return !cell.noteOff
    && (cell.midi === null || cell.midi === undefined)
    && !cell.effect
    && (cell.volume === null || cell.volume === undefined);
}
export function describeCell(cell) {
  const parts = [];
  if (cell.noteOff) parts.push('note-off');
  else if (cell.midi !== null && cell.midi !== undefined) {
    parts.push(midiToName(cell.midi));
    parts.push(`inst ${cell.instrument}`);
  } else parts.push('empty');
  if (cell.volume !== null && cell.volume !== undefined) {
    parts.push(`vol ${cell.volume}`);
  }
  if (cell.effect) {
    parts.push(`${effectName(cell.effect)} ${cell.effectParam.toString(16).padStart(2, '0')}`);
  }
  return parts.join(' ');
}
export class TrackerEditor {
  constructor(pattern = new TrackerPattern(64, 4), opts = {}) {
    this.pattern = pattern;
    this.cursorRow = clamp(opts.cursorRow ?? 0, 0, pattern.rows - 1);
    this.cursorChannel = clamp(opts.cursorChannel ?? 0, 0, pattern.channels - 1);
    this.editStep = Math.max(0, Math.round(opts.editStep ?? 1));
    this.currentInstrument = clamp(opts.currentInstrument ?? 0, 0, 63);
    this.currentOctave = clamp(opts.currentOctave ?? 4, 0, 8);
    this.selection = null;
    this.clipboard = null;
    this.followPlayhead = Boolean(opts.followPlayhead ?? true);
  }
  get rows() {
    return this.pattern.rows;
  }
  get channels() {
    return this.pattern.channels;
  }
  moveCursor(rowDelta, channelDelta = 0, wrap = false) {
    let row = this.cursorRow + rowDelta;
    let channel = this.cursorChannel + channelDelta;
    if (wrap) {
      row = ((row % this.rows) + this.rows) % this.rows;
      channel = ((channel % this.channels) + this.channels) % this.channels;
    } else {
      row = clamp(row, 0, this.rows - 1);
      channel = clamp(channel, 0, this.channels - 1);
    }
    this.cursorRow = row;
    this.cursorChannel = channel;
    return { row: this.cursorRow, channel: this.cursorChannel };
  }
  setCursor(row, channel) {
    this.pattern.assertPosition(row, channel);
    this.cursorRow = row;
    this.cursorChannel = channel;
    return this;
  }
  cursorCell() {
    return this.pattern.getCell(this.cursorRow, this.cursorChannel);
  }
  advanceAfterEdit() {
    if (this.editStep > 0) this.moveCursor(this.editStep, 0, true);
  }
  enterNote(midiOrName, opts = {}) {
    const midi = typeof midiOrName === 'string'
      ? parseNoteName(midiOrName)
      : midiOrName;
    const cell = normalizeCellInput({
      midi,
      instrument: opts.instrument ?? this.currentInstrument,
      volume: opts.volume ?? null,
      effect: opts.effect ? effectCode(opts.effect) : 0,
      effectParam: opts.effectParam ?? 0,
    });
    this.pattern.setCell(this.cursorRow, this.cursorChannel, cell);
    const placed = { row: this.cursorRow, channel: this.cursorChannel, cell };
    this.advanceAfterEdit();
    return placed;
  }
  enterNoteInOctave(noteLetter, accidental = '') {
    const name = `${noteLetter.toUpperCase()}${accidental}${this.currentOctave}`;
    return this.enterNote(name);
  }
  enterNoteOff() {
    this.pattern.setCell(this.cursorRow, this.cursorChannel, { noteOff: true });
    const placed = { row: this.cursorRow, channel: this.cursorChannel };
    this.advanceAfterEdit();
    return placed;
  }
  clearCursorCell(advance = true) {
    this.pattern.clearCell(this.cursorRow, this.cursorChannel);
    if (advance) this.advanceAfterEdit();
    return this;
  }
  setCell(row, channel, opts) {
    const cell = normalizeCellInput(opts);
    this.pattern.setCell(row, channel, cell);
    return this.pattern.getCell(row, channel);
  }
  getCell(row, channel) {
    return this.pattern.getCell(row, channel);
  }
  clearCell(row, channel) {
    this.pattern.clearCell(row, channel);
    return this;
  }
  setVolume(row, channel, volume) {
    const cell = { ...this.pattern.getCell(row, channel) };
    cell.volume = volume === null ? null : clamp(Math.round(volume), 0, 64);
    this.pattern.setCell(row, channel, cell);
    return cell;
  }
  setInstrument(row, channel, instrument) {
    const cell = { ...this.pattern.getCell(row, channel) };
    cell.instrument = clamp(Math.round(instrument), 0, 63);
    this.pattern.setCell(row, channel, cell);
    return cell;
  }
  setEffect(row, channel, effect, param = 0) {
    const cell = { ...this.pattern.getCell(row, channel) };
    cell.effect = effectCode(effect);
    cell.effectParam = clamp(Math.round(param), 0, 255);
    this.pattern.setCell(row, channel, cell);
    return cell;
  }
  clearEffect(row, channel) {
    return this.setEffect(row, channel, 0, 0);
  }
  nudgeEffectParam(row, channel, delta) {
    const cell = { ...this.pattern.getCell(row, channel) };
    cell.effectParam = clamp(cell.effectParam + delta, 0, 255);
    this.pattern.setCell(row, channel, cell);
    return cell.effectParam;
  }
  selectBlock(rowFrom, rowTo, channelFrom, channelTo) {
    const selection = {
      rowFrom: clamp(Math.min(rowFrom, rowTo), 0, this.rows - 1),
      rowTo: clamp(Math.max(rowFrom, rowTo), 0, this.rows - 1),
      channelFrom: clamp(Math.min(channelFrom, channelTo), 0, this.channels - 1),
      channelTo: clamp(Math.max(channelFrom, channelTo), 0, this.channels - 1),
    };
    this.selection = selection;
    return selection;
  }
  selectChannel(channel) {
    return this.selectBlock(0, this.rows - 1, channel, channel);
  }
  selectAll() {
    return this.selectBlock(0, this.rows - 1, 0, this.channels - 1);
  }
  clearSelection() {
    this.selection = null;
    return this;
  }
  selectionOrCursor() {
    return this.selection ?? {
      rowFrom: this.cursorRow,
      rowTo: this.cursorRow,
      channelFrom: this.cursorChannel,
      channelTo: this.cursorChannel,
    };
  }
  forEachSelected(fn) {
    const sel = this.selectionOrCursor();
    let count = 0;
    for (let row = sel.rowFrom; row <= sel.rowTo; row++) {
      for (let channel = sel.channelFrom; channel <= sel.channelTo; channel++) {
        const cell = this.pattern.grid[row][channel];
        const replacement = fn(cell, row, channel);
        if (replacement !== undefined) {
          this.pattern.grid[row][channel] = normalizeCellInput(replacement);
        }
        count += 1;
      }
    }
    return count;
  }
  copyBlock(selection = null) {
    const sel = selection ?? this.selectionOrCursor();
    const cells = [];
    for (let row = sel.rowFrom; row <= sel.rowTo; row++) {
      const rowCells = [];
      for (let channel = sel.channelFrom; channel <= sel.channelTo; channel++) {
        rowCells.push({ ...this.pattern.grid[row][channel] });
      }
      cells.push(rowCells);
    }
    this.clipboard = {
      rows: cells.length,
      channels: cells[0]?.length ?? 0,
      cells,
    };
    return this.clipboard;
  }
  pasteBlock(row, channel, mode = 'overwrite') {
    if (!this.clipboard) throw new RangeError('tracker clipboard is empty');
    if (!['overwrite', 'merge', 'under'].includes(mode)) {
      throw new RangeError(`unknown paste mode ${mode}`);
    }
    let pasted = 0;
    for (let r = 0; r < this.clipboard.rows; r++) {
      for (let c = 0; c < this.clipboard.channels; c++) {
        const targetRow = row + r;
        const targetChannel = channel + c;
        if (targetRow >= this.rows || targetChannel >= this.channels) continue;
        const incoming = this.clipboard.cells[r][c];
        const existing = this.pattern.grid[targetRow][targetChannel];
        if (mode === 'overwrite') {
          this.pattern.grid[targetRow][targetChannel] = { ...incoming };
          pasted += 1;
        } else if (mode === 'merge') {
          if (!cellIsEmpty(incoming)) {
            this.pattern.grid[targetRow][targetChannel] = { ...incoming };
            pasted += 1;
          }
        } else if (cellIsEmpty(existing) && !cellIsEmpty(incoming)) {
          this.pattern.grid[targetRow][targetChannel] = { ...incoming };
          pasted += 1;
        }
      }
    }
    return pasted;
  }
  cutBlock() {
    const clipboard = this.copyBlock();
    this.forEachSelected(() => emptyCell());
    return clipboard;
  }
  deleteBlock() {
    return this.forEachSelected(() => emptyCell());
  }
  transposeSelection(semitones) {
    let changed = 0;
    this.forEachSelected((cell) => {
      if (cell.midi === null || cell.midi === undefined) return undefined;
      changed += 1;
      return { ...cell, midi: clamp(cell.midi + semitones, 0, 127) };
    });
    return changed;
  }
  transposeChannel(channel, semitones) {
    const previous = this.selection;
    this.selectChannel(channel);
    const changed = this.transposeSelection(semitones);
    this.selection = previous;
    return changed;
  }
  transposePattern(semitones) {
    const previous = this.selection;
    this.selectAll();
    const changed = this.transposeSelection(semitones);
    this.selection = previous;
    return changed;
  }
  shiftBlock(rowDelta, channelDelta = 0) {
    const sel = this.selectionOrCursor();
    this.copyBlock(sel);
    const clipboard = this.clipboard;
    this.deleteBlock();
    const pasted = this.pasteBlock(
      clamp(sel.rowFrom + rowDelta, 0, this.rows - 1),
      clamp(sel.channelFrom + channelDelta, 0, this.channels - 1),
      'overwrite',
    );
    this.clipboard = clipboard;
    return pasted;
  }
  interpolateVolume(rowFrom, rowTo, channel, fromVolume, toVolume) {
    if (rowTo < rowFrom) throw new RangeError('rowTo must be >= rowFrom');
    const span = Math.max(1, rowTo - rowFrom);
    for (let row = rowFrom; row <= rowTo; row++) {
      const t = (row - rowFrom) / span;
      const volume = Math.round(fromVolume + (toVolume - fromVolume) * t);
      const cell = { ...this.pattern.getCell(row, channel) };
      cell.volume = clamp(volume, 0, 64);
      this.pattern.setCell(row, channel, cell);
    }
    return rowTo - rowFrom + 1;
  }
  interpolateEffectParam(rowFrom, rowTo, channel, effect, fromParam, toParam) {
    const span = Math.max(1, rowTo - rowFrom);
    for (let row = rowFrom; row <= rowTo; row++) {
      const t = (row - rowFrom) / span;
      this.setEffect(row, channel, effect, Math.round(fromParam + (toParam - fromParam) * t));
    }
    return rowTo - rowFrom + 1;
  }
  fillNoteSequence(channel, notes, startRow = 0, stepRows = 4, opts = {}) {
    let placed = 0;
    notes.forEach((note, index) => {
      const row = startRow + index * stepRows;
      if (row >= this.rows || note === null) return;
      this.setCell(row, channel, {
        midi: typeof note === 'number' ? note : undefined,
        name: typeof note === 'string' ? note : undefined,
        instrument: opts.instrument ?? this.currentInstrument,
        volume: opts.volume ?? null,
      });
      placed += 1;
    });
    return placed;
  }
  fillEveryNth(channel, every, cellOpts, startRow = 0) {
    let placed = 0;
    for (let row = startRow; row < this.rows; row += every) {
      this.setCell(row, channel, cellOpts);
      placed += 1;
    }
    return placed;
  }
  echoChannel(sourceChannel, targetChannel, delayRows, decay = 0.6) {
    let placed = 0;
    for (let row = 0; row < this.rows; row++) {
      const source = this.pattern.grid[row][sourceChannel];
      const targetRow = row + delayRows;
      if (targetRow >= this.rows) continue;
      if (source.midi === null || source.midi === undefined) continue;
      const baseVolume = source.volume ?? 48;
      this.setCell(targetRow, targetChannel, {
        ...source,
        volume: clamp(Math.round(baseVolume * decay), 0, 64),
      });
      placed += 1;
    }
    return placed;
  }
  applyArpeggio(channel, high, low, rows = null) {
    const param = packEffectParam(high, low);
    let changed = 0;
    for (let row = 0; row < this.rows; row++) {
      if (rows && !rows.includes(row)) continue;
      const cell = this.pattern.grid[row][channel];
      if (cell.midi === null || cell.midi === undefined) continue;
      this.setEffect(row, channel, 'arpeggio', param);
      changed += 1;
    }
    return changed;
  }
  applyVolumeSlide(channel, up, down) {
    const param = packEffectParam(up, down);
    let changed = 0;
    for (let row = 0; row < this.rows; row++) {
      const cell = this.pattern.grid[row][channel];
      if (cellIsEmpty(cell)) continue;
      this.setEffect(row, channel, 'volumeSlide', param);
      changed += 1;
    }
    return changed;
  }
  humanizeVolumes(channel, spread = 6, seed = 3) {
    const rand = seededRandom(seed);
    let changed = 0;
    for (let row = 0; row < this.rows; row++) {
      const cell = { ...this.pattern.grid[row][channel] };
      if (cell.midi === null || cell.midi === undefined) continue;
      const base = cell.volume ?? 52;
      cell.volume = clamp(Math.round(base + (rand() * 2 - 1) * spread), 0, 64);
      this.pattern.setCell(row, channel, cell);
      changed += 1;
    }
    return changed;
  }
  randomizeSelectionVelocity(minVolume = 32, maxVolume = 64, seed = 9) {
    const rand = seededRandom(seed);
    let changed = 0;
    this.forEachSelected((cell) => {
      if (cell.midi === null || cell.midi === undefined) return undefined;
      changed += 1;
      return {
        ...cell,
        volume: Math.round(minVolume + rand() * (maxVolume - minVolume)),
      };
    });
    return changed;
  }
  expandPattern(factor = 2) {
    if (!Number.isInteger(factor) || factor < 1) {
      throw new RangeError('expand factor must be a positive integer');
    }
    const next = new TrackerPattern(this.rows * factor, this.channels);
    for (let row = 0; row < this.rows; row++) {
      for (let channel = 0; channel < this.channels; channel++) {
        next.grid[row * factor][channel] = { ...this.pattern.grid[row][channel] };
      }
    }
    this.pattern = next;
    return this.pattern;
  }
  shrinkPattern(factor = 2) {
    if (!Number.isInteger(factor) || factor < 1) {
      throw new RangeError('shrink factor must be a positive integer');
    }
    const nextRows = Math.max(1, Math.floor(this.rows / factor));
    const next = new TrackerPattern(nextRows, this.channels);
    for (let row = 0; row < nextRows; row++) {
      for (let channel = 0; channel < this.channels; channel++) {
        next.grid[row][channel] = { ...this.pattern.grid[row * factor][channel] };
      }
    }
    this.pattern = next;
    this.cursorRow = clamp(this.cursorRow, 0, nextRows - 1);
    return this.pattern;
  }
  resizePattern(rows, channels = this.channels) {
    const next = new TrackerPattern(rows, channels);
    const copyRows = Math.min(rows, this.rows);
    const copyChannels = Math.min(channels, this.channels);
    for (let row = 0; row < copyRows; row++) {
      for (let channel = 0; channel < copyChannels; channel++) {
        next.grid[row][channel] = { ...this.pattern.grid[row][channel] };
      }
    }
    this.pattern = next;
    this.cursorRow = clamp(this.cursorRow, 0, rows - 1);
    this.cursorChannel = clamp(this.cursorChannel, 0, channels - 1);
    this.selection = null;
    return this.pattern;
  }
  noteCount(channel = null) {
    let count = 0;
    for (let row = 0; row < this.rows; row++) {
      for (let ch = 0; ch < this.channels; ch++) {
        if (channel !== null && ch !== channel) continue;
        const cell = this.pattern.grid[row][ch];
        if (cell.midi !== null && cell.midi !== undefined) count += 1;
      }
    }
    return count;
  }
  channelDensity(channel) {
    return this.noteCount(channel) / this.rows;
  }
  pitchRange(channel = null) {
    let low = Infinity;
    let high = -Infinity;
    for (let row = 0; row < this.rows; row++) {
      for (let ch = 0; ch < this.channels; ch++) {
        if (channel !== null && ch !== channel) continue;
        const midi = this.pattern.grid[row][ch].midi;
        if (midi === null || midi === undefined) continue;
        low = Math.min(low, midi);
        high = Math.max(high, midi);
      }
    }
    if (low === Infinity) return null;
    return { low, high, lowName: midiToName(low), highName: midiToName(high) };
  }
  toNotes(rowsPerBeat = 4, channel = null) {
    const notes = [];
    for (let row = 0; row < this.rows; row++) {
      for (let ch = 0; ch < this.channels; ch++) {
        if (channel !== null && ch !== channel) continue;
        const cell = this.pattern.grid[row][ch];
        if (cell.midi === null || cell.midi === undefined) continue;
        let endRow = this.rows;
        for (let scan = row + 1; scan < this.rows; scan++) {
          const next = this.pattern.grid[scan][ch];
          if (next.noteOff || (next.midi !== null && next.midi !== undefined)) {
            endRow = scan;
            break;
          }
        }
        notes.push({
          midi: cell.midi,
          startBeat: row / rowsPerBeat,
          durationBeats: Math.max(1, endRow - row) / rowsPerBeat,
          velocity: cell.volume === null || cell.volume === undefined
            ? 100
            : clamp(Math.round(cell.volume / 64 * 127), 1, 127),
          channel: ch,
          instrument: cell.instrument,
          effect: cell.effect,
          effectParam: cell.effectParam,
        });
      }
    }
    notes.sort((a, b) => a.startBeat - b.startBeat || a.channel - b.channel);
    return notes;
  }
  static fromNotes(notes, rows = 64, channels = 4, rowsPerBeat = 4) {
    const editor = new TrackerEditor(new TrackerPattern(rows, channels));
    for (const note of notes) {
      const row = Math.round(note.startBeat * rowsPerBeat);
      const channel = clamp(note.channel ?? 0, 0, channels - 1);
      if (row < 0 || row >= rows) continue;
      editor.setCell(row, channel, {
        midi: note.midi,
        instrument: note.instrument ?? 0,
        volume: clamp(Math.round((note.velocity ?? 100) / 127 * 64), 0, 64),
      });
      const endRow = Math.round((note.startBeat + note.durationBeats) * rowsPerBeat);
      if (endRow > row && endRow < rows) {
        const existing = editor.getCell(endRow, channel);
        if (cellIsEmpty(existing)) {
          editor.setCell(endRow, channel, { noteOff: true });
        }
      }
    }
    return editor;
  }
  toTextWithCursor() {
    const lines = [];
    for (let row = 0; row < this.rows; row++) {
      const cells = [];
      for (let channel = 0; channel < this.channels; channel++) {
        const cell = this.pattern.grid[row][channel];
        const vol = cell.volume === null || cell.volume === undefined
          ? '..'
          : String(cell.volume).padStart(2, '0');
        const fx = cell.effect
          ? `${cell.effect.toString(16)}${cell.effectParam.toString(16).padStart(2, '0')}`
          : '...';
        let text = `${cellToString(cell)} ${cell.instrument} ${vol} ${fx}`;
        if (row === this.cursorRow && channel === this.cursorChannel) {
          text = `[${text}]`;
        }
        cells.push(text);
      }
      lines.push(`${String(row).padStart(2, '0')} | ${cells.join(' | ')}`);
    }
    return lines.join('\n');
  }
  toJSON() {
    return {
      rows: this.rows,
      channels: this.channels,
      grid: this.pattern.grid.map((row) => row.map((cell) => ({ ...cell }))),
    };
  }
  static fromJSON(data) {
    const pattern = new TrackerPattern(data.rows, data.channels);
    for (let row = 0; row < data.rows; row++) {
      for (let channel = 0; channel < data.channels; channel++) {
        pattern.grid[row][channel] = normalizeCellInput(data.grid[row][channel]);
      }
    }
    return new TrackerEditor(pattern);
  }
  clone() {
    return new TrackerEditor(this.pattern.clone(), {
      cursorRow: this.cursorRow,
      cursorChannel: this.cursorChannel,
      editStep: this.editStep,
      currentInstrument: this.currentInstrument,
      currentOctave: this.currentOctave,
    });
  }
}
export class PatternOrder {
  constructor(patternCount = 0, order = []) {
    this.patternCount = patternCount;
    this.order = order.slice();
    this.validate();
  }
  validate() {
    for (const index of this.order) {
      if (!Number.isInteger(index) || index < 0 || index >= this.patternCount) {
        throw new RangeError(`bad pattern index ${index}`);
      }
    }
    return true;
  }
  append(patternIndex) {
    this.order.push(patternIndex);
    this.validate();
    return this.order.length;
  }
  insert(position, patternIndex) {
    const at = clamp(Math.round(position), 0, this.order.length);
    this.order.splice(at, 0, patternIndex);
    this.validate();
    return at;
  }
  remove(position) {
    if (position < 0 || position >= this.order.length) {
      throw new RangeError(`bad order position ${position}`);
    }
    return this.order.splice(position, 1)[0];
  }
  move(fromPosition, toPosition) {
    const value = this.remove(fromPosition);
    const target = clamp(Math.round(toPosition), 0, this.order.length);
    this.order.splice(target, 0, value);
    return this.order.slice();
  }
  duplicate(position) {
    if (position < 0 || position >= this.order.length) {
      throw new RangeError(`bad order position ${position}`);
    }
    this.order.splice(position + 1, 0, this.order[position]);
    return this.order.slice();
  }
  repeat(times) {
    if (!Number.isInteger(times) || times < 1) {
      throw new RangeError('repeat times must be a positive integer');
    }
    const original = this.order.slice();
    for (let i = 1; i < times; i++) this.order.push(...original);
    return this.order.slice();
  }
  totalRows(patterns) {
    let rows = 0;
    for (const index of this.order) rows += patterns[index].rows;
    return rows;
  }
  patternAtRow(row, patterns) {
    let cursor = 0;
    for (let position = 0; position < this.order.length; position++) {
      const pattern = patterns[this.order[position]];
      if (row < cursor + pattern.rows) {
        return { position, patternIndex: this.order[position], rowInPattern: row - cursor };
      }
      cursor += pattern.rows;
    }
    return null;
  }
  toJSON() {
    return { patternCount: this.patternCount, order: this.order.slice() };
  }
  static fromJSON(data) {
    return new PatternOrder(data.patternCount, data.order);
  }
}
