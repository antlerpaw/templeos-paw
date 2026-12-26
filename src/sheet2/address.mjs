// A1 addressing: columns, rows, absolute/relative refs, ranges, sheet
// qualifiers, shifting for copy/fill and structural edits.
import { FormulaError } from "./values.mjs";

export const MAX_COL = 16384; // XFD
export const MAX_ROW = 1048576;

export function colToLetters(col) {
  if (!Number.isInteger(col) || col < 1 || col > MAX_COL) {
    throw new FormulaError(`Column out of range: ${col}`);
  }
  let out = "";
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function lettersToCol(letters) {
  const upper = String(letters).toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(upper)) throw new FormulaError(`Bad column: ${letters}`);
  let col = 0;
  for (const ch of upper) col = col * 26 + (ch.charCodeAt(0) - 64);
  if (col > MAX_COL) throw new FormulaError(`Column out of range: ${letters}`);
  return col;
}

const CELL_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/;
const COL_RE = /^(\$?)([A-Za-z]{1,3})$/;
const ROW_RE = /^(\$?)(\d{1,7})$/;

export function isCellRefText(text) {
  const m = CELL_RE.exec(text);
  if (!m) return false;
  try {
    lettersToCol(m[2]);
  } catch {
    return false;
  }
  const row = Number(m[4]);
  return row >= 1 && row <= MAX_ROW;
}

// Split "Sheet1!A1" / "'My Sheet'!A1" / "A1" into {sheet, rest}.
export function splitSheetPrefix(text) {
  const s = String(text).trim();
  if (s.startsWith("'")) {
    let i = 1;
    let name = "";
    while (i < s.length) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") {
          name += "'";
          i += 2;
          continue;
        }
        break;
      }
      name += s[i++];
    }
    if (s[i] === "'" && s[i + 1] === "!") {
      return { sheet: name, rest: s.slice(i + 2) };
    }
    return { sheet: null, rest: s };
  }
  const bang = s.indexOf("!");
  if (bang > 0) {
    const candidate = s.slice(0, bang);
    if (/^[A-Za-z0-9_][A-Za-z0-9_ .]*$/.test(candidate)) {
      return { sheet: candidate.trim(), rest: s.slice(bang + 1) };
    }
  }
  return { sheet: null, rest: s };
}

export function quoteSheetName(name) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !isCellRefText(name)) return name;
  return "'" + String(name).replace(/'/g, "''") + "'";
}

export function parseAddress(text) {
  const { sheet, rest } = splitSheetPrefix(text);
  const m = CELL_RE.exec(rest.trim());
  if (!m) throw new FormulaError(`Bad cell address: ${text}`);
  const col = lettersToCol(m[2]);
  const row = Number(m[4]);
  if (row < 1 || row > MAX_ROW) throw new FormulaError(`Row out of range: ${text}`);
  return { sheet, col, row, colAbs: m[1] === "$", rowAbs: m[3] === "$" };
}

export function tryParseAddress(text) {
  try {
    return parseAddress(text);
  } catch {
    return null;
  }
}

export function formatAddress(addr, { sheet = null } = {}) {
  const colPart = (addr.colAbs ? "$" : "") + colToLetters(addr.col);
  const rowPart = (addr.rowAbs ? "$" : "") + String(addr.row);
  const prefix = sheet ? quoteSheetName(sheet) + "!" : "";
  return prefix + colPart + rowPart;
}

export function addressOf(col, row) {
  return colToLetters(col) + String(row);
}

export function cellKey(sheet, col, row) {
  return `${sheet}\u0000${col},${row}`;
}

export function parseCellKey(key) {
  const sep = key.indexOf("\u0000");
  const [col, row] = key.slice(sep + 1).split(",").map(Number);
  return { sheet: key.slice(0, sep), col, row };
}

// Parse one range endpoint: cell, whole column ("B") or whole row ("3").
function parseEndpoint(text) {
  const s = text.trim();
  let m = CELL_RE.exec(s);
  if (m) {
    return {
      kind: "cell",
      col: lettersToCol(m[2]),
      row: Number(m[4]),
      colAbs: m[1] === "$",
      rowAbs: m[3] === "$",
    };
  }
  m = COL_RE.exec(s);
  if (m) return { kind: "col", col: lettersToCol(m[2]), colAbs: m[1] === "$", rowAbs: false };
  m = ROW_RE.exec(s);
  if (m) return { kind: "row", row: Number(m[2]), colAbs: false, rowAbs: m[1] === "$" };
  throw new FormulaError(`Bad range endpoint: ${text}`);
}

// Ranges normalize so c1<=c2 and r1<=r2; whole-column/row ranges expand to
// the full sheet extent but keep flags so they print back compactly.
export function parseRange(text) {
  const { sheet, rest } = splitSheetPrefix(text);
  const parts = rest.split(":");
  if (parts.length === 1) {
    const ep = parseEndpoint(parts[0]);
    if (ep.kind !== "cell") throw new FormulaError(`Bad range: ${text}`);
    return {
      sheet, c1: ep.col, r1: ep.row, c2: ep.col, r2: ep.row,
      c1Abs: ep.colAbs, r1Abs: ep.rowAbs, c2Abs: ep.colAbs, r2Abs: ep.rowAbs,
      wholeCol: false, wholeRow: false,
    };
  }
  if (parts.length !== 2) throw new FormulaError(`Bad range: ${text}`);
  // Second endpoint may repeat the sheet qualifier (Sheet1!A1:Sheet1!B2).
  const second = splitSheetPrefix(parts[1]);
  const a = parseEndpoint(parts[0]);
  const b = parseEndpoint(second.rest);
  if (a.kind === "col" && b.kind === "col") {
    return {
      sheet, c1: Math.min(a.col, b.col), c2: Math.max(a.col, b.col),
      r1: 1, r2: MAX_ROW, c1Abs: a.colAbs, c2Abs: b.colAbs,
      r1Abs: false, r2Abs: false, wholeCol: true, wholeRow: false,
    };
  }
  if (a.kind === "row" && b.kind === "row") {
    return {
      sheet, r1: Math.min(a.row, b.row), r2: Math.max(a.row, b.row),
      c1: 1, c2: MAX_COL, r1Abs: a.rowAbs, r2Abs: b.rowAbs,
      c1Abs: false, c2Abs: false, wholeCol: false, wholeRow: true,
    };
  }
  if (a.kind !== "cell" || b.kind !== "cell") {
    throw new FormulaError(`Mixed range endpoints: ${text}`);
  }
  const flipCols = a.col > b.col;
  const flipRows = a.row > b.row;
  return {
    sheet,
    c1: Math.min(a.col, b.col),
    c2: Math.max(a.col, b.col),
    r1: Math.min(a.row, b.row),
    r2: Math.max(a.row, b.row),
    c1Abs: flipCols ? b.colAbs : a.colAbs,
    c2Abs: flipCols ? a.colAbs : b.colAbs,
    r1Abs: flipRows ? b.rowAbs : a.rowAbs,
    r2Abs: flipRows ? a.rowAbs : b.rowAbs,
    wholeCol: false,
    wholeRow: false,
  };
}

export function tryParseRange(text) {
  try {
    return parseRange(text);
  } catch {
    return null;
  }
}

export function formatRange(range, { sheet = range.sheet } = {}) {
  const prefix = sheet ? quoteSheetName(sheet) + "!" : "";
  if (range.wholeCol) {
    const a = (range.c1Abs ? "$" : "") + colToLetters(range.c1);
    const b = (range.c2Abs ? "$" : "") + colToLetters(range.c2);
    return prefix + a + ":" + b;
  }
  if (range.wholeRow) {
    const a = (range.r1Abs ? "$" : "") + String(range.r1);
    const b = (range.r2Abs ? "$" : "") + String(range.r2);
    return prefix + a + ":" + b;
  }
  const start = formatAddress({ col: range.c1, row: range.r1, colAbs: range.c1Abs, rowAbs: range.r1Abs });
  if (range.c1 === range.c2 && range.r1 === range.r2) return prefix + start;
  const end = formatAddress({ col: range.c2, row: range.r2, colAbs: range.c2Abs, rowAbs: range.r2Abs });
  return prefix + start + ":" + end;
}

export function rangeWidth(range) {
  return range.c2 - range.c1 + 1;
}

export function rangeHeight(range) {
  return range.r2 - range.r1 + 1;
}

export function rangeSize(range) {
  return rangeWidth(range) * rangeHeight(range);
}

export function rangeContains(range, col, row) {
  return col >= range.c1 && col <= range.c2 && row >= range.r1 && row <= range.r2;
}

export function rangesOverlap(a, b) {
  return a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;
}

export function intersectRanges(a, b) {
  const c1 = Math.max(a.c1, b.c1);
  const c2 = Math.min(a.c2, b.c2);
  const r1 = Math.max(a.r1, b.r1);
  const r2 = Math.min(a.r2, b.r2);
  if (c1 > c2 || r1 > r2) return null;
  return {
    sheet: a.sheet ?? b.sheet, c1, r1, c2, r2,
    c1Abs: false, r1Abs: false, c2Abs: false, r2Abs: false,
    wholeCol: false, wholeRow: false,
  };
}

export function unionBounds(a, b) {
  return {
    sheet: a.sheet ?? b.sheet,
    c1: Math.min(a.c1, b.c1), r1: Math.min(a.r1, b.r1),
    c2: Math.max(a.c2, b.c2), r2: Math.max(a.r2, b.r2),
    c1Abs: false, r1Abs: false, c2Abs: false, r2Abs: false,
    wholeCol: false, wholeRow: false,
  };
}

export function* iterateRange(range, maxCells = 1_000_000) {
  let count = 0;
  for (let row = range.r1; row <= range.r2; row++) {
    for (let col = range.c1; col <= range.c2; col++) {
      if (++count > maxCells) {
        throw new FormulaError(`Range too large to iterate: ${formatRange(range)}`);
      }
      yield { col, row };
    }
  }
}

export function rangeAddresses(range) {
  const out = [];
  for (const { col, row } of iterateRange(range)) out.push(addressOf(col, row));
  return out;
}

// Shift a reference by a copy/fill delta; absolute parts stay put.
// Returns null when the result falls off the sheet (#REF!).
export function shiftAddress(addr, dCol, dRow) {
  const col = addr.colAbs ? addr.col : addr.col + dCol;
  const row = addr.rowAbs ? addr.row : addr.row + dRow;
  if (col < 1 || col > MAX_COL || row < 1 || row > MAX_ROW) return null;
  return { ...addr, col, row };
}

export function shiftRange(range, dCol, dRow) {
  const start = shiftAddress(
    { col: range.c1, row: range.r1, colAbs: range.c1Abs, rowAbs: range.r1Abs }, dCol, dRow,
  );
  const end = shiftAddress(
    { col: range.c2, row: range.r2, colAbs: range.c2Abs, rowAbs: range.r2Abs }, dCol, dRow,
  );
  if (!start || !end) return null;
  return {
    ...range,
    c1: Math.min(start.col, end.col), c2: Math.max(start.col, end.col),
    r1: Math.min(start.row, end.row), r2: Math.max(start.row, end.row),
  };
}

// Adjust one coordinate for insert/delete of rows or columns.
// delta > 0 inserts `delta` lines at `index`; delta < 0 deletes.
// `isRangeEnd` makes an endpoint on the insertion line grow the range.
export function adjustCoordinate(value, index, delta, isRangeEnd = false) {
  if (delta > 0) {
    if (value > index || (value === index && !isRangeEnd)) return value + delta;
    if (value === index && isRangeEnd) return value + delta;
    return value;
  }
  const count = -delta;
  if (value < index) return value;
  if (value >= index + count) return value - count;
  return null; // inside the deleted band
}

export function adjustAddressForInsertDelete(addr, axis, index, delta) {
  const value = axis === "row" ? addr.row : addr.col;
  const adjusted = adjustCoordinate(value, index, delta, false);
  if (adjusted === null) return null;
  return axis === "row" ? { ...addr, row: adjusted } : { ...addr, col: adjusted };
}

export function adjustRangeForInsertDelete(range, axis, index, delta) {
  if (axis === "row" && range.wholeCol) return { ...range };
  if (axis === "col" && range.wholeRow) return { ...range };
  const startKey = axis === "row" ? "r1" : "c1";
  const endKey = axis === "row" ? "r2" : "c2";
  let start = adjustCoordinate(range[startKey], index, delta, false);
  let end = adjustCoordinate(range[endKey], index, delta, true);
  if (delta < 0) {
    // A range partially deleted shrinks to the surviving part.
    if (start === null && end === null) return null;
    if (start === null) start = index;
    if (end === null) end = index - 1;
    if (end < start) return null;
  }
  if (start === null || end === null) return null;
  return { ...range, [startKey]: start, [endKey]: end };
}

const NAME_RE = /^[A-Za-z_\\][A-Za-z0-9_.\\]*$/;

export function isValidDefinedName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 255) return false;
  if (!NAME_RE.test(name)) return false;
  if (isCellRefText(name)) return false;
  const upper = name.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE" || upper === "R" || upper === "C") return false;
  // Reject things that look like whole-column/row ranges such as A1:B2 pieces.
  if (/^[A-Za-z]{1,3}$/.test(name) && lettersToCol(name) <= MAX_COL && name.length <= 2) {
    // Single/double letter names collide with column refs in ranges; Excel
    // still allows some, but we keep them out for unambiguous parsing.
    return false;
  }
  return true;
}

export function normalizeSheetName(name) {
  return String(name).trim();
}

export function isValidSheetName(name) {
  const s = normalizeSheetName(name);
  if (s.length === 0 || s.length > 31) return false;
  return !/[\[\]:*?/\\]/.test(s);
}
