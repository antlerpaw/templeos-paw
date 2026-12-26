export class TextScreen {
  constructor(columns = 80, rows = 25) {
    this.columns = columns;
    this.rows = rows;
    this.mode = 3;
    this.cursorRow = 0;
    this.cursorColumn = 0;
    this.cursorVisible = true;
    this.activePage = 0;
    this.chars = new Uint8Array(columns * rows);
    this.attrs = new Uint8Array(columns * rows);
    this.clear(0x07);
  }
  index(row, column) {
    return row * this.columns + column;
  }
  inBounds(row, column) {
    return row >= 0 && row < this.rows && column >= 0 && column < this.columns;
  }
  clear(attribute = 0x07) {
    this.chars.fill(0x20);
    this.attrs.fill(attribute & 0xff);
    this.cursorRow = 0;
    this.cursorColumn = 0;
  }
  setMode(mode) {
    this.mode = mode & 0x7f;
    const keep = (mode & 0x80) !== 0;
    if (!keep) {
      this.clear(0x07);
    }
    if (this.mode === 0 || this.mode === 1) {
      this.columns = 40;
    } else {
      this.columns = 80;
    }
    this.rows = 25;
    const needed = this.columns * this.rows;
    if (this.chars.length !== needed) {
      const oldChars = this.chars;
      const oldAttrs = this.attrs;
      this.chars = new Uint8Array(needed).fill(0x20);
      this.attrs = new Uint8Array(needed).fill(0x07);
      if (keep) {
        const copy = Math.min(needed, oldChars.length);
        this.chars.set(oldChars.subarray(0, copy));
        this.attrs.set(oldAttrs.subarray(0, copy));
      }
    }
  }
  setCursor(row, column) {
    this.cursorRow = Math.max(0, Math.min(this.rows - 1, row));
    this.cursorColumn = Math.max(0, Math.min(this.columns - 1, column));
  }
  getCursor() {
    return { row: this.cursorRow, column: this.cursorColumn };
  }
  writeCell(row, column, charCode, attribute) {
    if (!this.inBounds(row, column)) {
      return;
    }
    const at = this.index(row, column);
    this.chars[at] = charCode & 0xff;
    if (attribute !== undefined) {
      this.attrs[at] = attribute & 0xff;
    }
  }
  readCell(row, column) {
    if (!this.inBounds(row, column)) {
      return { charCode: 0x20, attribute: 0x07 };
    }
    const at = this.index(row, column);
    return { charCode: this.chars[at], attribute: this.attrs[at] };
  }
  scrollUp(lines, attribute = 0x07, top = 0, left = 0, bottom = null, right = null) {
    const lastRow = bottom === null ? this.rows - 1 : Math.min(bottom, this.rows - 1);
    const lastColumn = right === null ? this.columns - 1 : Math.min(right, this.columns - 1);
    const firstRow = Math.max(0, top);
    const firstColumn = Math.max(0, left);
    const count = lines === 0 ? lastRow - firstRow + 1 : lines;
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const sourceRow = row + count;
        if (sourceRow <= lastRow) {
          const cell = this.readCell(sourceRow, column);
          this.writeCell(row, column, cell.charCode, cell.attribute);
        } else {
          this.writeCell(row, column, 0x20, attribute);
        }
      }
    }
  }
  scrollDown(lines, attribute = 0x07, top = 0, left = 0, bottom = null, right = null) {
    const lastRow = bottom === null ? this.rows - 1 : Math.min(bottom, this.rows - 1);
    const lastColumn = right === null ? this.columns - 1 : Math.min(right, this.columns - 1);
    const firstRow = Math.max(0, top);
    const firstColumn = Math.max(0, left);
    const count = lines === 0 ? lastRow - firstRow + 1 : lines;
    for (let row = lastRow; row >= firstRow; row -= 1) {
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const sourceRow = row - count;
        if (sourceRow >= firstRow) {
          const cell = this.readCell(sourceRow, column);
          this.writeCell(row, column, cell.charCode, cell.attribute);
        } else {
          this.writeCell(row, column, 0x20, attribute);
        }
      }
    }
  }
  advanceCursor() {
    this.cursorColumn += 1;
    if (this.cursorColumn >= this.columns) {
      this.cursorColumn = 0;
      this.cursorRow += 1;
    }
    if (this.cursorRow >= this.rows) {
      this.scrollUp(1, 0x07);
      this.cursorRow = this.rows - 1;
    }
  }
  newline() {
    this.cursorColumn = 0;
    this.cursorRow += 1;
    if (this.cursorRow >= this.rows) {
      this.scrollUp(1, 0x07);
      this.cursorRow = this.rows - 1;
    }
  }
  teletype(charCode, attribute = 0x07) {
    const code = charCode & 0xff;
    if (code === 0x0d) {
      this.cursorColumn = 0;
      return;
    }
    if (code === 0x0a) {
      this.cursorRow += 1;
      if (this.cursorRow >= this.rows) {
        this.scrollUp(1, 0x07);
        this.cursorRow = this.rows - 1;
      }
      return;
    }
    if (code === 0x08) {
      if (this.cursorColumn > 0) {
        this.cursorColumn -= 1;
      } else if (this.cursorRow > 0) {
        this.cursorRow -= 1;
        this.cursorColumn = this.columns - 1;
      }
      return;
    }
    if (code === 0x07) {
      this.bellCount = (this.bellCount ?? 0) + 1;
      return;
    }
    if (code === 0x09) {
      const next = Math.min(this.columns - 1, (this.cursorColumn + 8) & ~7);
      while (this.cursorColumn < next) {
        this.writeCell(this.cursorRow, this.cursorColumn, 0x20, attribute);
        this.cursorColumn += 1;
      }
      return;
    }
    this.writeCell(this.cursorRow, this.cursorColumn, code, attribute);
    this.advanceCursor();
  }
  writeString(text, attribute = 0x07) {
    for (const character of text) {
      this.teletype(character.charCodeAt(0), attribute);
    }
  }
  writeCharRepeated(charCode, attribute, count, useAttribute = true) {
    let row = this.cursorRow;
    let column = this.cursorColumn;
    for (let index = 0; index < count; index += 1) {
      if (row >= this.rows) {
        break;
      }
      this.writeCell(row, column, charCode, useAttribute ? attribute : undefined);
      column += 1;
      if (column >= this.columns) {
        column = 0;
        row += 1;
      }
    }
  }
  line(row) {
    let text = "";
    for (let column = 0; column < this.columns; column += 1) {
      text += String.fromCharCode(this.readCell(row, column).charCode);
    }
    return text.replace(/\s+$/u, "");
  }
  lines() {
    const out = [];
    for (let row = 0; row < this.rows; row += 1) {
      out.push(this.line(row));
    }
    while (out.length > 0 && out[out.length - 1] === "") {
      out.pop();
    }
    return out;
  }
  text() {
    return this.lines().join("\n");
  }
  contains(needle) {
    return this.text().includes(needle);
  }
  snapshot() {
    return {
      mode: this.mode,
      columns: this.columns,
      rows: this.rows,
      cursor: this.getCursor(),
      text: this.text(),
    };
  }
}
const SCAN_CODES = {
  "\r": 0x1c, "\n": 0x1c, "\x1b": 0x01, "\x08": 0x0e, "\t": 0x0f,
  " ": 0x39, "0": 0x0b, "1": 0x02, "2": 0x03, "3": 0x04, "4": 0x05,
  "5": 0x06, "6": 0x07, "7": 0x08, "8": 0x09, "9": 0x0a,
  a: 0x1e, b: 0x30, c: 0x2e, d: 0x20, e: 0x12, f: 0x21, g: 0x22,
  h: 0x23, i: 0x17, j: 0x24, k: 0x25, l: 0x26, m: 0x32, n: 0x31,
  o: 0x18, p: 0x19, q: 0x10, r: 0x13, s: 0x1f, t: 0x14, u: 0x16,
  v: 0x2f, w: 0x11, x: 0x2d, y: 0x15, z: 0x2c,
};
export class Keyboard {
  constructor() {
    this.queue = [];
    this.shiftStatus = 0;
  }
  clear() {
    this.queue.length = 0;
  }
  pushKey(ascii, scanCode = null) {
    const code = ascii & 0xff;
    let scan = scanCode;
    if (scan === null) {
      const character = String.fromCharCode(code).toLowerCase();
      scan = SCAN_CODES[character] ?? 0;
    }
    this.queue.push({ ascii: code, scanCode: scan & 0xff });
  }
  pushString(text) {
    for (const character of text) {
      this.pushKey(character.charCodeAt(0));
    }
  }
  pushSpecial(scanCode) {
    this.queue.push({ ascii: 0, scanCode: scanCode & 0xff });
  }
  hasKey() {
    return this.queue.length > 0;
  }
  peek() {
    return this.queue.length > 0 ? { ...this.queue[0] } : null;
  }
  read() {
    if (this.queue.length === 0) {
      return null;
    }
    return this.queue.shift();
  }
  get length() {
    return this.queue.length;
  }
}
export class DiskImage {
  constructor(image = new Uint8Array(0), geometry = {}) {
    this.image = image instanceof Uint8Array ? image : Uint8Array.from(image);
    this.sectorsPerTrack = geometry.sectorsPerTrack ?? 18;
    this.heads = geometry.heads ?? 2;
    this.cylinders = geometry.cylinders ??
      Math.max(1, Math.ceil(this.image.length / (512 * this.sectorsPerTrack * this.heads)));
    this.driveNumber = geometry.driveNumber ?? 0x00;
    this.lastStatus = 0;
  }
  static floppy144() {
    return new DiskImage(new Uint8Array(80 * 2 * 18 * 512), {
      cylinders: 80, heads: 2, sectorsPerTrack: 18, driveNumber: 0,
    });
  }
  get sectorCount() {
    return Math.floor(this.image.length / 512);
  }
  chsToLba(cylinder, head, sector) {
    if (sector < 1 || sector > this.sectorsPerTrack) {
      return -1;
    }
    if (head < 0 || head >= this.heads) {
      return -1;
    }
    if (cylinder < 0 || cylinder >= this.cylinders) {
      return -1;
    }
    return ((cylinder * this.heads) + head) * this.sectorsPerTrack + (sector - 1);
  }
  lbaToChs(lba) {
    const sector = (lba % this.sectorsPerTrack) + 1;
    const track = Math.floor(lba / this.sectorsPerTrack);
    const head = track % this.heads;
    const cylinder = Math.floor(track / this.heads);
    return { cylinder, head, sector };
  }
  readSectors(cylinder, head, sector, count) {
    const lba = this.chsToLba(cylinder, head, sector);
    if (lba < 0 || count <= 0 || lba + count > this.sectorCount) {
      this.lastStatus = 0x04;
      return null;
    }
    this.lastStatus = 0;
    return this.image.slice(lba * 512, (lba + count) * 512);
  }
  writeSectors(cylinder, head, sector, bytes) {
    const count = Math.floor(bytes.length / 512);
    const lba = this.chsToLba(cylinder, head, sector);
    if (lba < 0 || count <= 0 || lba + count > this.sectorCount) {
      this.lastStatus = 0x04;
      return false;
    }
    this.image.set(bytes.subarray(0, count * 512), lba * 512);
    this.lastStatus = 0;
    return true;
  }
  readLba(lba, count) {
    if (lba < 0 || lba + count > this.sectorCount) {
      this.lastStatus = 0x04;
      return null;
    }
    this.lastStatus = 0;
    return this.image.slice(lba * 512, (lba + count) * 512);
  }
  writeLba(lba, bytes) {
    const count = Math.floor(bytes.length / 512);
    if (lba < 0 || lba + count > this.sectorCount) {
      this.lastStatus = 0x04;
      return false;
    }
    this.image.set(bytes.subarray(0, count * 512), lba * 512);
    this.lastStatus = 0;
    return true;
  }
  parameters() {
    return {
      cylinders: this.cylinders,
      heads: this.heads,
      sectorsPerTrack: this.sectorsPerTrack,
      driveNumber: this.driveNumber,
      sectorCount: this.sectorCount,
    };
  }
}
export class PortBus {
  constructor() {
    this.values = new Map();
    this.readHandlers = new Map();
    this.writeHandlers = new Map();
    this.log = [];
  }
  onRead(port, handler) {
    this.readHandlers.set(port & 0xffff, handler);
  }
  onWrite(port, handler) {
    this.writeHandlers.set(port & 0xffff, handler);
  }
  read(port, size) {
    const number = port & 0xffff;
    const handler = this.readHandlers.get(number);
    let value;
    if (handler) {
      value = handler(number, size);
    } else if (size === 16) {
      value = (this.values.get(number) ?? 0xff) |
        ((this.values.get((number + 1) & 0xffff) ?? 0xff) << 8);
    } else {
      value = this.values.get(number) ?? 0xff;
    }
    const masked = value & (size === 8 ? 0xff : 0xffff);
    this.log.push({ direction: "in", port: number, size, value: masked });
    return masked;
  }
  write(port, size, value) {
    const number = port & 0xffff;
    const masked = value & (size === 8 ? 0xff : 0xffff);
    const handler = this.writeHandlers.get(number);
    if (handler) {
      handler(number, size, masked);
    }
    this.values.set(number, masked & 0xff);
    if (size === 16) {
      this.values.set((number + 1) & 0xffff, (masked >> 8) & 0xff);
    }
    this.log.push({ direction: "out", port: number, size, value: masked });
  }
}
export class Timer {
  constructor() {
    this.ticks = 0;
    this.midnightFlag = false;
  }
  advance(count = 1) {
    this.ticks += count;
    if (this.ticks >= 0x1800b0) {
      this.ticks %= 0x1800b0;
      this.midnightFlag = true;
    }
  }
  setTicks(value) {
    this.ticks = value >>> 0;
    this.midnightFlag = false;
  }
  readAndClearMidnight() {
    const flag = this.midnightFlag;
    this.midnightFlag = false;
    return flag;
  }
  timeOfDay() {
    const totalSeconds = Math.floor(this.ticks / 18.2065);
    return {
      hours: Math.floor(totalSeconds / 3600) % 24,
      minutes: Math.floor(totalSeconds / 60) % 60,
      seconds: totalSeconds % 60,
    };
  }
}
