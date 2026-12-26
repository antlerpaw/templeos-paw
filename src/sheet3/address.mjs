import { ERR } from './values.mjs';
export const MAX_ROW = 1048576;
export const MAX_COL = 16384;
export function colToLetters(col) {
  if (!Number.isInteger(col) || col < 1 || col > MAX_COL) return null;
  let s = '';
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export function lettersToCol(letters) {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return null;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n >= 1 && n <= MAX_COL ? n : null;
}
export function formatAddress(row, col, { absRow = false, absCol = false } = {}) {
  const letters = colToLetters(col);
  if (!letters || row < 1 || row > MAX_ROW) return '#REF!';
  return (absCol ? '$' : '') + letters + (absRow ? '$' : '') + row;
}
export function quoteSheetName(name) {
  if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name)) return name;
  return "'" + String(name).replace(/'/g, "''") + "'";
}
export function parseSheetPrefix(text) {
  const bang = findSheetBang(text);
  if (bang < 0) return { sheet: null, rest: text };
  let sheet = text.slice(0, bang);
  const rest = text.slice(bang + 1);
  if (sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).replace(/''/g, "'");
  return { sheet, rest };
}
function findSheetBang(text) {
  if (text.startsWith("'")) {
    for (let i = 1; i < text.length; i++) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { i++; continue; }
        if (text[i + 1] === '!') return i + 1;
        return -1;
      }
    }
    return -1;
  }
  const idx = text.indexOf('!');
  return idx;
}
export function parseAddress(text) {
  if (typeof text !== 'string') return null;
  const { sheet, rest } = parseSheetPrefix(text.trim());
  const m = rest.match(/^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/);
  if (!m) return null;
  const col = lettersToCol(m[2]);
  const row = Number(m[4]);
  if (!col || row < 1 || row > MAX_ROW) return null;
  return { sheet, row, col, absCol: m[1] === '$', absRow: m[3] === '$' };
}
export function isAddressText(text) { return parseAddress(text) !== null; }
export function cellKey(sheet, row, col) { return `${sheet}\u0000${row}\u0000${col}`; }
export function parseCellKey(key) {
  const parts = key.split('\u0000');
  return { sheet: parts[0], row: Number(parts[1]), col: Number(parts[2]) };
}
export class CellRange {
  constructor(sheet, startRow, startCol, endRow, endCol, opts = {}) {
    this.sheet = sheet || null;
    this.startRow = Math.min(startRow, endRow);
    this.endRow = Math.max(startRow, endRow);
    this.startCol = Math.min(startCol, endCol);
    this.endCol = Math.max(startCol, endCol);
    this.absStartRow = !!opts.absStartRow;
    this.absStartCol = !!opts.absStartCol;
    this.absEndRow = !!opts.absEndRow;
    this.absEndCol = !!opts.absEndCol;
    this.wholeColumns = !!opts.wholeColumns;
    this.wholeRows = !!opts.wholeRows;
  }
  get rows() { return this.endRow - this.startRow + 1; }
  get cols() { return this.endCol - this.startCol + 1; }
  get size() { return this.rows * this.cols; }
  contains(row, col, sheet = undefined) {
    if (sheet !== undefined && this.sheet && sheet !== this.sheet) return false;
    return row >= this.startRow && row <= this.endRow && col >= this.startCol && col <= this.endCol;
  }
  containsRange(other) {
    return this.contains(other.startRow, other.startCol) && this.contains(other.endRow, other.endCol);
  }
  intersects(other) {
    if (this.sheet && other.sheet && this.sheet !== other.sheet) return false;
    return this.startRow <= other.endRow && other.startRow <= this.endRow
      && this.startCol <= other.endCol && other.startCol <= this.endCol;
  }
  intersection(other) {
    if (!this.intersects(other)) return null;
    return new CellRange(this.sheet || other.sheet,
      Math.max(this.startRow, other.startRow), Math.max(this.startCol, other.startCol),
      Math.min(this.endRow, other.endRow), Math.min(this.endCol, other.endCol));
  }
  boundingUnion(other) {
    return new CellRange(this.sheet || other.sheet,
      Math.min(this.startRow, other.startRow), Math.min(this.startCol, other.startCol),
      Math.max(this.endRow, other.endRow), Math.max(this.endCol, other.endCol));
  }
  offset(dRow, dCol) {
    const r1 = this.startRow + dRow;
    const r2 = this.endRow + dRow;
    const c1 = this.startCol + dCol;
    const c2 = this.endCol + dCol;
    if (r1 < 1 || c1 < 1 || r2 > MAX_ROW || c2 > MAX_COL) return null;
    return new CellRange(this.sheet, r1, c1, r2, c2, this);
  }
  resize(rows, cols) {
    if (rows < 1 || cols < 1) return null;
    return new CellRange(this.sheet, this.startRow, this.startCol,
      this.startRow + rows - 1, this.startCol + cols - 1, this);
  }
  *cells() {
    for (let r = this.startRow; r <= this.endRow; r++) {
      for (let c = this.startCol; c <= this.endCol; c++) yield { row: r, col: c, sheet: this.sheet };
    }
  }
  addresses() {
    const out = [];
    for (const cell of this.cells()) out.push(formatAddress(cell.row, cell.col));
    return out;
  }
  equals(other) {
    return !!other && this.sheet === other.sheet && this.startRow === other.startRow
      && this.endRow === other.endRow && this.startCol === other.startCol && this.endCol === other.endCol;
  }
  clone() { return new CellRange(this.sheet, this.startRow, this.startCol, this.endRow, this.endCol, this); }
  withSheet(sheet) { const r = this.clone(); r.sheet = sheet; return r; }
  toString() {
    const prefix = this.sheet ? quoteSheetName(this.sheet) + '!' : '';
    if (this.wholeColumns) {
      return prefix + (this.absStartCol ? '$' : '') + colToLetters(this.startCol)
        + ':' + (this.absEndCol ? '$' : '') + colToLetters(this.endCol);
    }
    if (this.wholeRows) {
      return prefix + (this.absStartRow ? '$' : '') + this.startRow
        + ':' + (this.absEndRow ? '$' : '') + this.endRow;
    }
    const a = formatAddress(this.startRow, this.startCol, { absRow: this.absStartRow, absCol: this.absStartCol });
    if (this.rows === 1 && this.cols === 1) return prefix + a;
    const b = formatAddress(this.endRow, this.endCol, { absRow: this.absEndRow, absCol: this.absEndCol });
    return prefix + a + ':' + b;
  }
}
export function parseRange(text, defaultSheet = null) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const { sheet, rest } = parseSheetPrefix(trimmed);
  const useSheet = sheet || defaultSheet;
  const parts = splitRangeParts(rest);
  if (!parts) return null;
  if (parts.length === 1) {
    const a = parseAddress(parts[0]);
    if (!a) return null;
    return new CellRange(useSheet, a.row, a.col, a.row, a.col,
      { absStartRow: a.absRow, absStartCol: a.absCol, absEndRow: a.absRow, absEndCol: a.absCol });
  }
  const [left, right] = parts;
  const la = parseAddress(left);
  const ra = parseAddress(right);
  if (la && ra) {
    return new CellRange(useSheet, la.row, la.col, ra.row, ra.col, {
      absStartRow: la.absRow, absStartCol: la.absCol, absEndRow: ra.absRow, absEndCol: ra.absCol,
    });
  }
  const lc = left.match(/^(\$?)([A-Za-z]{1,3})$/);
  const rc = right.match(/^(\$?)([A-Za-z]{1,3})$/);
  if (lc && rc) {
    const c1 = lettersToCol(lc[2]);
    const c2 = lettersToCol(rc[2]);
    if (!c1 || !c2) return null;
    return new CellRange(useSheet, 1, c1, MAX_ROW, c2, {
      wholeColumns: true, absStartCol: lc[1] === '$', absEndCol: rc[1] === '$',
    });
  }
  const lr = left.match(/^(\$?)(\d+)$/);
  const rr = right.match(/^(\$?)(\d+)$/);
  if (lr && rr) {
    const r1 = Number(lr[2]);
    const r2 = Number(rr[2]);
    if (r1 < 1 || r2 < 1 || r1 > MAX_ROW || r2 > MAX_ROW) return null;
    return new CellRange(useSheet, r1, 1, r2, MAX_COL, {
      wholeRows: true, absStartRow: lr[1] === '$', absEndRow: rr[1] === '$',
    });
  }
  return null;
}
function splitRangeParts(rest) {
  const idx = rest.indexOf(':');
  if (idx < 0) return [rest];
  const left = rest.slice(0, idx);
  let right = rest.slice(idx + 1);
  const second = parseSheetPrefix(right);
  if (second.sheet) right = second.rest;
  if (!left || !right || right.includes(':')) return null;
  return [left, right];
}
export function rangeFromCoords(sheet, r1, c1, r2, c2) {
  return new CellRange(sheet, r1, c1, r2, c2);
}
export function translateRef(ref, dRow, dCol) {
  const row = ref.absRow ? ref.row : ref.row + dRow;
  const col = ref.absCol ? ref.col : ref.col + dCol;
  if (row < 1 || col < 1 || row > MAX_ROW || col > MAX_COL) return null;
  return { ...ref, row, col };
}
export function shiftForInsert(value, at, count) {
  return value >= at ? value + count : value;
}
export function shiftForDelete(value, at, count) {
  if (value < at) return value;
  if (value < at + count) return null;
  return value - count;
}
export function addressFromRowCol(row, col, style = 'A1') {
  if (style === 'R1C1') return `R${row}C${col}`;
  return formatAddress(row, col);
}
export function parseR1C1(text, baseRow = 1, baseCol = 1) {
  const m = String(text).match(/^R(\d+|\[(-?\d+)\])?C(\d+|\[(-?\d+)\])?$/i);
  if (!m) return null;
  let row = baseRow;
  let col = baseCol;
  let absRow = false;
  let absCol = false;
  if (m[1] && m[2] === undefined) { row = Number(m[1]); absRow = true; }
  else if (m[2] !== undefined) row = baseRow + Number(m[2]);
  if (m[3] && m[4] === undefined) { col = Number(m[3]); absCol = true; }
  else if (m[4] !== undefined) col = baseCol + Number(m[4]);
  if (row < 1 || col < 1) return null;
  return { row, col, absRow, absCol, sheet: null };
}
export function toR1C1(ref, baseRow = 1, baseCol = 1) {
  const r = ref.absRow ? `R${ref.row}` : `R[${ref.row - baseRow}]`;
  const c = ref.absCol ? `C${ref.col}` : `C[${ref.col - baseCol}]`;
  return r + c;
}
export function compareAddresses(a, b) {
  if (a.row !== b.row) return a.row - b.row;
  return a.col - b.col;
}
export function boundingRange(addresses, sheet = null) {
  if (!addresses.length) return null;
  let r1 = Infinity;
  let c1 = Infinity;
  let r2 = -Infinity;
  let c2 = -Infinity;
  for (const a of addresses) {
    r1 = Math.min(r1, a.row);
    c1 = Math.min(c1, a.col);
    r2 = Math.max(r2, a.row);
    c2 = Math.max(c2, a.col);
  }
  return new CellRange(sheet, r1, c1, r2, c2);
}
export function ensureRange(input, defaultSheet = null) {
  if (input instanceof CellRange) return input;
  if (typeof input === 'string') {
    const r = parseRange(input, defaultSheet);
    if (r) return r;
  }
  if (input && typeof input === 'object' && input.row && input.col) {
    return new CellRange(input.sheet || defaultSheet, input.row, input.col, input.row, input.col);
  }
  return ERR.ref(`Invalid range: ${input}`);
}
export function isValidSheetName(name) {
  if (typeof name !== 'string' || !name.trim()) return false;
  if (name.length > 31) return false;
  if (/[\\/?*[\]:]/.test(name)) return false;
  if (/^'.*'$/.test(name)) return false;
  return true;
}
