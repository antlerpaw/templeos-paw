import {
  ERR, isError, RangeValue, scalarValue, inferLiteral, compareValues, matchesCriteria,
  valueToJSON, valueFromJSON, cloneValue,
} from './values.mjs';
import {
  parseAddress, parseRange, formatAddress, CellRange, cellKey, parseCellKey,
  quoteSheetName, isValidSheetName, MAX_ROW, MAX_COL, colToLetters,
} from './address.mjs';
import { parseFormula, tryParseFormula, collectRefs, isVolatileAst } from './parser.mjs';
import { evaluateAst } from './evaluator.mjs';
import { rewriteRefs } from './tokenizer.mjs';
import { formatValue } from './format.mjs';
import { parseDelimited, stringifyDelimited } from './csv.mjs';
import {
  makeConditionalRule, evaluateConditionalRules, mergeStyles,
  makeValidationRule, validateValue, resolveList,
} from './rules.mjs';
import { pivotTable } from './pivot.mjs';
import { chartFromGrid, renderChartSVG } from './charts.mjs';
export class ValidationError extends Error {
  constructor(result) {
    super(result.error || 'Validation failed');
    this.name = 'ValidationError';
    this.result = result;
  }
}
export class Selection {
  constructor() {
    this.ranges = [new CellRange(null, 1, 1, 1, 1)];
    this.active = { row: 1, col: 1 };
    this.anchor = { row: 1, col: 1 };
  }
  select(input) {
    const range = typeof input === 'string' ? parseRange(input) : input;
    if (!range) return this;
    this.ranges = [range.clone()];
    this.active = { row: range.startRow, col: range.startCol };
    this.anchor = { ...this.active };
    return this;
  }
  addRange(input) {
    const range = typeof input === 'string' ? parseRange(input) : input;
    if (range) this.ranges.push(range.clone());
    return this;
  }
  extendTo(row, col) {
    this.ranges = [new CellRange(null,
      Math.min(this.anchor.row, row), Math.min(this.anchor.col, col),
      Math.max(this.anchor.row, row), Math.max(this.anchor.col, col))];
    this.active = { row, col };
    return this;
  }
  move(dRow, dCol, extend = false) {
    const row = Math.max(1, Math.min(MAX_ROW, this.active.row + dRow));
    const col = Math.max(1, Math.min(MAX_COL, this.active.col + dCol));
    if (extend) return this.extendTo(row, col);
    this.active = { row, col };
    this.anchor = { row, col };
    this.ranges = [new CellRange(null, row, col, row, col)];
    return this;
  }
  selectAll(usedRange) {
    if (usedRange) this.select(usedRange);
    return this;
  }
  contains(row, col) {
    return this.ranges.some((r) => r.contains(row, col));
  }
  get primary() { return this.ranges[0]; }
  get activeAddress() { return formatAddress(this.active.row, this.active.col); }
  cellCount() {
    return this.ranges.reduce((sum, r) => sum + r.size, 0);
  }
  toString() {
    return this.ranges.map((r) => r.toString()).join(',');
  }
}
function emptyCell(row, col) {
  return {
    row, col, raw: null, value: null, formula: false, ast: null,
    format: 'General', style: {}, comment: null, spillFrom: null, spillSize: null,
  };
}
export class Sheet {
  constructor(name = 'Sheet1', workbook = null) {
    this.name = name;
    this.workbook = workbook || new Workbook({ empty: true });
    if (!workbook) this.workbook._adoptSheet(this);
    this.cells = new Map();
    this.colWidths = new Map();
    this.rowHeights = new Map();
    this.hiddenRows = new Set();
    this.hiddenCols = new Set();
    this.freeze = { rows: 0, cols: 0 };
    this.selection = new Selection();
    this.merged = [];
    this.conditionalRules = [];
    this.validations = [];
    this.autoFilter = null;
    this.charts = [];
    this.tabColor = null;
    this.visible = true;
    this._maxRow = 0;
    this._maxCol = 0;
    this._extentDirty = false;
  }
  key(row, col) { return `${row},${col}`; }
  cellAt(row, col, create = false) {
    const k = this.key(row, col);
    let cell = this.cells.get(k);
    if (!cell && create) {
      cell = emptyCell(row, col);
      this.cells.set(k, cell);
      if (row > this._maxRow) this._maxRow = row;
      if (col > this._maxCol) this._maxCol = col;
    }
    return cell || null;
  }
  resolveAddress(input) {
    if (typeof input === 'string') {
      const addr = parseAddress(input);
      if (!addr) throw new Error(`Invalid address ${input}`);
      return addr;
    }
    if (input && input.row && input.col) return input;
    throw new Error(`Invalid address ${input}`);
  }
  resolveRange(input) {
    if (input instanceof CellRange) return input.withSheet(input.sheet || this.name);
    const range = parseRange(String(input), this.name);
    if (!range) throw new Error(`Invalid range ${input}`);
    return range;
  }
  setCell(address, raw, opts = {}) {
    const addr = this.resolveAddress(address);
    return this.workbook._setCell(this, addr.row, addr.col, raw, opts);
  }
  getCell(address) {
    const addr = this.resolveAddress(address);
    return this.cellAt(addr.row, addr.col);
  }
  getValue(address) {
    const cell = this.getCell(address);
    return cell ? cell.value : null;
  }
  getRaw(address) {
    const cell = this.getCell(address);
    return cell ? cell.raw : null;
  }
  getFormula(address) {
    const cell = this.getCell(address);
    return cell && cell.formula ? cell.raw : null;
  }
  getDisplayValue(address) {
    const cell = this.getCell(address);
    if (!cell) return '';
    return formatValue(cell.value, cell.format);
  }
  setCells(grid, startAddress = 'A1', opts = {}) {
    const start = this.resolveAddress(startAddress);
    this.workbook.transaction(() => {
      grid.forEach((row, r) => {
        (Array.isArray(row) ? row : [row]).forEach((value, c) => {
          this.workbook._setCell(this, start.row + r, start.col + c, value, opts);
        });
      });
    }, 'setCells');
    return this;
  }
  getRangeValues(rangeInput) {
    const range = this.resolveRange(rangeInput);
    const sheet = range.sheet && range.sheet !== this.name
      ? this.workbook.getSheet(range.sheet) : this;
    if (!sheet) return [[ERR.ref()]];
    const clamped = sheet.clampRange(range);
    const out = [];
    for (let r = clamped.startRow; r <= clamped.endRow; r++) {
      const row = [];
      for (let c = clamped.startCol; c <= clamped.endCol; c++) {
        const cell = sheet.cellAt(r, c);
        row.push(cell ? cell.value : null);
      }
      out.push(row);
    }
    return out;
  }
  getRangeRaw(rangeInput) {
    const range = this.resolveRange(rangeInput);
    const out = [];
    for (let r = range.startRow; r <= range.endRow; r++) {
      const row = [];
      for (let c = range.startCol; c <= range.endCol; c++) {
        const cell = this.cellAt(r, c);
        row.push(cell ? cell.raw : null);
      }
      out.push(row);
    }
    return out;
  }
  clampRange(range) {
    let { startRow, startCol, endRow, endCol } = range;
    if (endRow - startRow > 200000 || range.wholeRows) {
      endRow = Math.min(endRow, Math.max(startRow, this.maxRow()));
    }
    if (endCol - startCol > 2000 || range.wholeColumns) {
      endCol = Math.min(endCol, Math.max(startCol, this.maxCol()));
    }
    if ((endRow - startRow + 1) * (endCol - startCol + 1) > 500000) {
      endRow = Math.min(endRow, startRow + Math.floor(500000 / (endCol - startCol + 1)) - 1);
    }
    return new CellRange(range.sheet || this.name, startRow, startCol, endRow, endCol, range);
  }
  maxRow() {
    if (this._extentDirty) this._recomputeExtent();
    return this._maxRow;
  }
  maxCol() {
    if (this._extentDirty) this._recomputeExtent();
    return this._maxCol;
  }
  _recomputeExtent() {
    this._maxRow = 0;
    this._maxCol = 0;
    for (const cell of this.cells.values()) {
      if (cell.raw !== null || cell.spillFrom) {
        this._maxRow = Math.max(this._maxRow, cell.row);
        this._maxCol = Math.max(this._maxCol, cell.col);
      }
    }
    this._extentDirty = false;
  }
  usedRange() {
    if (!this.maxRow()) return null;
    return new CellRange(this.name, 1, 1, this.maxRow(), this.maxCol());
  }
  clearCell(address) {
    const addr = this.resolveAddress(address);
    this.workbook._setCell(this, addr.row, addr.col, null);
    return this;
  }
  clearRange(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.workbook.transaction(() => {
      for (const { row, col } of range.cells()) {
        if (this.cellAt(row, col)) this.workbook._setCell(this, row, col, null);
      }
    }, 'clearRange');
    return this;
  }
  setFormat(rangeInput, format) {
    const range = this.resolveRange(rangeInput);
    this.workbook._checkpoint('format');
    for (const { row, col } of range.cells()) this.cellAt(row, col, true).format = format;
    return this;
  }
  setStyle(rangeInput, style) {
    const range = this.resolveRange(rangeInput);
    this.workbook._checkpoint('style');
    for (const { row, col } of range.cells()) {
      Object.assign(this.cellAt(row, col, true).style, style);
    }
    return this;
  }
  setComment(address, comment) {
    const addr = this.resolveAddress(address);
    this.workbook._checkpoint('comment');
    this.cellAt(addr.row, addr.col, true).comment = comment;
    return this;
  }
  setColumnWidth(col, width) {
    const index = typeof col === 'string' ? parseRange(`${col}:${col}`).startCol : col;
    this.colWidths.set(index, width);
    return this;
  }
  setRowHeight(row, height) {
    this.rowHeights.set(row, height);
    return this;
  }
  hideRows(rows, hidden = true) {
    for (const row of [].concat(rows)) {
      if (hidden) this.hiddenRows.add(row);
      else this.hiddenRows.delete(row);
    }
    return this;
  }
  hideCols(cols, hidden = true) {
    for (const col of [].concat(cols)) {
      const index = typeof col === 'string' ? parseRange(`${col}:${col}`).startCol : col;
      if (hidden) this.hiddenCols.add(index);
      else this.hiddenCols.delete(index);
    }
    return this;
  }
  merge(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.workbook._checkpoint('merge');
    this.merged = this.merged.filter((m) => !m.intersects(range));
    this.merged.push(range);
    this.workbook.transaction(() => {
      for (const { row, col } of range.cells()) {
        if (row === range.startRow && col === range.startCol) continue;
        const cell = this.cellAt(row, col);
        if (cell && cell.raw !== null) this.workbook._setCell(this, row, col, null);
      }
    }, 'merge-clear');
    return range;
  }
  unmerge(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.workbook._checkpoint('unmerge');
    this.merged = this.merged.filter((m) => !m.intersects(range));
    return this;
  }
  mergedRangeAt(row, col) {
    return this.merged.find((m) => m.contains(row, col)) || null;
  }
  freezePanes(rows, cols) {
    this.freeze = { rows: Math.max(0, rows), cols: Math.max(0, cols) };
    return this;
  }
  freezeAt(address) {
    const addr = this.resolveAddress(address);
    return this.freezePanes(addr.row - 1, addr.col - 1);
  }
  unfreeze() { return this.freezePanes(0, 0); }
  getViewport(scrollRow = 1, scrollCol = 1, viewRows = 20, viewCols = 10) {
    const rows = [];
    for (let r = 1; r <= this.freeze.rows && rows.length < viewRows; r++) {
      if (!this.hiddenRows.has(r)) rows.push(r);
    }
    let r = Math.max(scrollRow, this.freeze.rows + 1);
    while (rows.length < viewRows && r <= MAX_ROW) {
      if (!this.hiddenRows.has(r)) rows.push(r);
      r++;
    }
    const cols = [];
    for (let c = 1; c <= this.freeze.cols && cols.length < viewCols; c++) {
      if (!this.hiddenCols.has(c)) cols.push(c);
    }
    let c = Math.max(scrollCol, this.freeze.cols + 1);
    while (cols.length < viewCols && c <= MAX_COL) {
      if (!this.hiddenCols.has(c)) cols.push(c);
      c++;
    }
    return { rows, cols, freeze: { ...this.freeze } };
  }
  insertRows(at, count = 1) { return this.workbook._insertDelete(this, 'row', at, count, 'insert'); }
  deleteRows(at, count = 1) { return this.workbook._insertDelete(this, 'row', at, count, 'delete'); }
  insertCols(at, count = 1) { return this.workbook._insertDelete(this, 'col', at, count, 'insert'); }
  deleteCols(at, count = 1) { return this.workbook._insertDelete(this, 'col', at, count, 'delete'); }
  copyRange(sourceInput, destAddress, opts = {}) {
    const source = this.resolveRange(sourceInput);
    const destSheet = opts.destSheet ? this.workbook.getSheet(opts.destSheet) : this;
    const dest = destSheet.resolveAddress(destAddress);
    const dRow = dest.row - source.startRow;
    const dCol = dest.col - source.startCol;
    const snapshot = [];
    for (const { row, col } of source.cells()) {
      const cell = this.cellAt(row, col);
      snapshot.push({ row, col, cell: cell ? { ...cell, style: { ...cell.style } } : null });
    }
    this.workbook.transaction(() => {
      for (const entry of snapshot) {
        const targetRow = entry.row + dRow;
        const targetCol = entry.col + dCol;
        if (!entry.cell || entry.cell.raw === null) {
          if (opts.clearDest !== false) this.workbook._setCell(destSheet, targetRow, targetCol, null);
          continue;
        }
        let raw = entry.cell.raw;
        if (opts.valuesOnly) raw = entry.cell.value;
        else if (entry.cell.formula) raw = translateFormula(raw, dRow, dCol);
        this.workbook._setCell(destSheet, targetRow, targetCol, raw);
        const target = destSheet.cellAt(targetRow, targetCol, true);
        target.format = entry.cell.format;
        target.style = { ...entry.cell.style };
      }
    }, 'copyRange');
    return new CellRange(destSheet.name, dest.row, dest.col,
      dest.row + source.rows - 1, dest.col + source.cols - 1);
  }
  moveRange(sourceInput, destAddress) {
    const source = this.resolveRange(sourceInput);
    const dest = this.resolveAddress(destAddress);
    const dRow = dest.row - source.startRow;
    const dCol = dest.col - source.startCol;
    this.workbook.transaction(() => {
      this.copyRange(source, destAddress, { clearDest: true });
      for (const { row, col } of source.cells()) {
        const inDest = row >= dest.row && row < dest.row + source.rows
          && col >= dest.col && col < dest.col + source.cols;
        if (!inDest) this.workbook._setCell(this, row, col, null);
      }
      this.workbook._rewriteAllFormulas((tok, formulaSheet) => {
        if (formulaSheet !== this.name && !tok.sheet) return null;
        if (tok.sheet && tok.sheet !== this.name) return null;
        const addr = parseAddress(tok.refText);
        if (!addr || !source.contains(addr.row, addr.col)) return null;
        const prefix = tok.sheet ? quoteSheetName(tok.sheet) + '!' : '';
        return prefix + formatAddress(addr.row + dRow, addr.col + dCol,
          { absRow: addr.absRow, absCol: addr.absCol });
      });
    }, 'moveRange');
    return this;
  }
  fillDown(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.workbook.transaction(() => {
      for (let r = range.startRow + 1; r <= range.endRow; r++) {
        this.copyRange(new CellRange(this.name, range.startRow, range.startCol, range.startRow, range.endCol),
          formatAddress(r, range.startCol));
      }
    }, 'fillDown');
    return this;
  }
  fillRight(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.workbook.transaction(() => {
      for (let c = range.startCol + 1; c <= range.endCol; c++) {
        this.copyRange(new CellRange(this.name, range.startRow, range.startCol, range.endRow, range.startCol),
          formatAddress(range.startRow, c));
      }
    }, 'fillRight');
    return this;
  }
  sortRange(rangeInput, opts = {}) {
    const range = this.resolveRange(rangeInput);
    const hasHeader = !!opts.hasHeader;
    const keys = (opts.keys || [{ offset: 0, order: 'asc' }]).map((k) => {
      let offset = 0;
      if (typeof k.offset === 'number') offset = k.offset;
      else if (typeof k.col === 'string') offset = parseRange(`${k.col}:${k.col}`).startCol - range.startCol;
      else if (typeof k.col === 'number') offset = k.col - range.startCol;
      return { offset, order: k.order === 'desc' || k.order === -1 ? -1 : 1 };
    });
    const firstDataRow = range.startRow + (hasHeader ? 1 : 0);
    const rowsData = [];
    for (let r = firstDataRow; r <= range.endRow; r++) {
      const cells = [];
      const values = [];
      for (let c = range.startCol; c <= range.endCol; c++) {
        const cell = this.cellAt(r, c);
        cells.push(cell ? { raw: cell.raw, format: cell.format, style: { ...cell.style } } : null);
        values.push(cell ? cell.value : null);
      }
      rowsData.push({ fromRow: r, cells, values });
    }
    rowsData.sort((a, b) => {
      for (const key of keys) {
        const av = a.values[key.offset];
        const bv = b.values[key.offset];
        const aBlank = av === null || av === undefined || av === '';
        const bBlank = bv === null || bv === undefined || bv === '';
        if (aBlank && bBlank) continue;
        if (aBlank) return 1;
        if (bBlank) return -1;
        const cmp = compareValues(av, bv);
        if (!isError(cmp) && cmp !== 0) return cmp * key.order;
      }
      return a.fromRow - b.fromRow;
    });
    this.workbook.transaction(() => {
      rowsData.forEach((rowData, i) => {
        const targetRow = firstDataRow + i;
        const dRow = targetRow - rowData.fromRow;
        rowData.cells.forEach((cellData, cOffset) => {
          const col = range.startCol + cOffset;
          if (!cellData || cellData.raw === null) {
            this.workbook._setCell(this, targetRow, col, null);
            return;
          }
          const raw = typeof cellData.raw === 'string' && cellData.raw.startsWith('=')
            ? translateFormula(cellData.raw, dRow, 0) : cellData.raw;
          this.workbook._setCell(this, targetRow, col, raw);
          const target = this.cellAt(targetRow, col, true);
          target.format = cellData.format;
          target.style = { ...cellData.style };
        });
      });
    }, 'sort');
    this.sortState = { range, keys, hasHeader };
    return this;
  }
  setAutoFilter(rangeInput) {
    const range = this.resolveRange(rangeInput);
    this.autoFilter = { range, criteria: new Map() };
    return this;
  }
  applyFilter(colOffset, criteria) {
    if (!this.autoFilter) throw new Error('No auto filter set');
    if (criteria === null || criteria === undefined) this.autoFilter.criteria.delete(colOffset);
    else this.autoFilter.criteria.set(colOffset, criteria);
    this._refreshFilterVisibility();
    return this.visibleRows();
  }
  clearFilter() {
    if (this.autoFilter) {
      for (let r = this.autoFilter.range.startRow + 1; r <= this.autoFilter.range.endRow; r++) {
        this.hiddenRows.delete(r);
      }
      this.autoFilter = null;
    }
    return this;
  }
  _refreshFilterVisibility() {
    const { range, criteria } = this.autoFilter;
    for (let r = range.startRow + 1; r <= range.endRow; r++) {
      let visible = true;
      for (const [offset, crit] of criteria) {
        const cell = this.cellAt(r, range.startCol + offset);
        const value = cell ? cell.value : null;
        const hit = Array.isArray(crit)
          ? crit.some((option) => String(option) === String(value))
          : matchesCriteria(value, crit);
        if (!hit) { visible = false; break; }
      }
      if (visible) this.hiddenRows.delete(r);
      else this.hiddenRows.add(r);
    }
  }
  visibleRows(rangeInput = null) {
    const range = rangeInput ? this.resolveRange(rangeInput)
      : this.autoFilter ? this.autoFilter.range : this.usedRange();
    if (!range) return [];
    const out = [];
    for (let r = range.startRow; r <= range.endRow; r++) {
      if (!this.hiddenRows.has(r)) out.push(r);
    }
    return out;
  }
  uniqueValues(colOffset, rangeInput = null) {
    const range = rangeInput ? this.resolveRange(rangeInput)
      : this.autoFilter ? this.autoFilter.range : this.usedRange();
    if (!range) return [];
    const seen = new Map();
    for (let r = range.startRow + 1; r <= range.endRow; r++) {
      const cell = this.cellAt(r, range.startCol + colOffset);
      const value = cell ? cell.value : null;
      seen.set(String(value), value);
    }
    return [...seen.values()];
  }
  removeDuplicates(rangeInput, opts = {}) {
    const range = this.resolveRange(rangeInput);
    const hasHeader = opts.hasHeader !== false;
    const cols = opts.cols || null;
    const firstRow = range.startRow + (hasHeader ? 1 : 0);
    const seen = new Set();
    const kept = [];
    for (let r = firstRow; r <= range.endRow; r++) {
      const values = [];
      for (let c = range.startCol; c <= range.endCol; c++) {
        const cell = this.cellAt(r, c);
        values.push(cell ? cell.value : null);
      }
      const keyValues = cols ? cols.map((offset) => values[offset]) : values;
      const key = JSON.stringify(keyValues.map((v) => (isError(v) ? v.code : v)));
      if (!seen.has(key)) {
        seen.add(key);
        kept.push(values);
      }
    }
    const removed = (range.endRow - firstRow + 1) - kept.length;
    this.workbook.transaction(() => {
      kept.forEach((values, i) => {
        values.forEach((value, cOffset) => {
          this.workbook._setCell(this, firstRow + i, range.startCol + cOffset, value);
        });
      });
      for (let r = firstRow + kept.length; r <= range.endRow; r++) {
        for (let c = range.startCol; c <= range.endCol; c++) {
          this.workbook._setCell(this, r, c, null);
        }
      }
    }, 'removeDuplicates');
    return removed;
  }
  addConditionalRule(spec) {
    this.workbook._checkpoint('conditional');
    const rule = makeConditionalRule(spec);
    rule.range = rule.range.withSheet(this.name);
    this.conditionalRules.push(rule);
    return rule;
  }
  removeConditionalRule(id) {
    this.workbook._checkpoint('conditional');
    this.conditionalRules = this.conditionalRules.filter((r) => r.id !== id);
    return this;
  }
  clearConditionalRules() {
    this.workbook._checkpoint('conditional');
    this.conditionalRules = [];
    return this;
  }
  getConditionalStyles() {
    return evaluateConditionalRules(
      this.conditionalRules,
      (row, col) => {
        const cell = this.cellAt(row, col);
        return cell ? cell.value : null;
      },
      (row, col, rule) => {
        const dRow = row - rule.range.startRow;
        const dCol = col - rule.range.startCol;
        const formula = translateFormula(
          rule.formula.startsWith('=') ? rule.formula : '=' + rule.formula, dRow, dCol);
        const parsed = parseFormula(formula);
        const ctx = this.workbook._makeContext(this, row, col);
        ctx._cfAst = parsed;
        return new Proxy(ctx, {
          get(target, prop) {
            if (prop === '__ast') return parsed;
            return target[prop];
          },
        });
      },
    );
  }
  getEffectiveStyle(address) {
    const addr = this.resolveAddress(address);
    const cell = this.cellAt(addr.row, addr.col);
    const applied = this.getConditionalStyles().get(`${addr.row},${addr.col}`) || [];
    return mergeStyles(cell ? cell.style : {}, applied);
  }
  addValidation(spec) {
    this.workbook._checkpoint('validation');
    const rule = makeValidationRule(spec);
    rule.range = rule.range.withSheet(this.name);
    this.validations.push(rule);
    return rule;
  }
  removeValidation(id) {
    this.workbook._checkpoint('validation');
    this.validations = this.validations.filter((r) => r.id !== id);
    return this;
  }
  validationFor(row, col) {
    return this.validations.find((rule) => rule.range.contains(row, col)) || null;
  }
  validateCell(address, value) {
    const addr = this.resolveAddress(address);
    const rule = this.validationFor(addr.row, addr.col);
    if (!rule) return { ok: true, error: null };
    return validateValue(rule, value, this.workbook._validationContext(this, addr.row, addr.col));
  }
  validationOptions(address) {
    const addr = this.resolveAddress(address);
    const rule = this.validationFor(addr.row, addr.col);
    if (!rule) return [];
    return resolveList(rule, this.workbook._validationContext(this, addr.row, addr.col));
  }
  addChart(chart) {
    this.charts.push(chart);
    return chart;
  }
  createChart(rangeInput, spec = {}) {
    const grid = this.getRangeValues(rangeInput);
    const chart = chartFromGrid(grid, spec);
    this.addChart(chart);
    return { chart, svg: renderChartSVG(chart) };
  }
  toGrid(opts = {}) {
    const range = opts.range ? this.resolveRange(opts.range) : this.usedRange();
    if (!range) return [];
    return opts.raw ? this.getRangeRaw(range) : this.getRangeValues(range);
  }
}
export function translateFormula(formula, dRow, dCol) {
  return rewriteRefs(formula, (tok) => {
    const addr = parseAddress(tok.refText);
    if (!addr) {
      const range = parseRange(tok.refText);
      if (range && (range.wholeColumns || range.wholeRows)) {
        const shifted = range.offset(range.wholeRows ? dRow : 0, range.wholeColumns ? dCol : 0);
        if (!shifted) return '#REF!';
        const prefix = tok.sheet ? quoteSheetName(tok.sheet) + '!' : '';
        return prefix + shifted.withSheet(null).toString();
      }
      return null;
    }
    const row = addr.absRow ? addr.row : addr.row + dRow;
    const col = addr.absCol ? addr.col : addr.col + dCol;
    if (row < 1 || col < 1 || row > MAX_ROW || col > MAX_COL) return '#REF!';
    const prefix = tok.sheet ? quoteSheetName(tok.sheet) + '!' : '';
    return prefix + formatAddress(row, col, { absRow: addr.absRow, absCol: addr.absCol });
  });
}
export class Workbook {
  constructor(opts = {}) {
    this.sheets = new Map();
    this.sheetOrder = [];
    this.names = new Map();
    this.activeSheetName = null;
    this.enforceValidation = opts.enforceValidation !== false;
    this.now = opts.now || null;
    this._deps = new Map();
    this._dependents = new Map();
    this._rangeDeps = [];
    this._volatile = new Set();
    this._undoStack = [];
    this._redoStack = [];
    this._transactionDepth = 0;
    this._batchDepth = 0;
    this._restoring = false;
    this._pendingDirty = new Set();
    this._lastCycles = [];
    this._blockedSpills = new Set();
    if (!opts.empty) this.addSheet(opts.sheetName || 'Sheet1');
  }
  _adoptSheet(sheet) {
    sheet.workbook = this;
    this.sheets.set(sheet.name, sheet);
    this.sheetOrder.push(sheet.name);
    this.activeSheetName = sheet.name;
  }
  addSheet(name) {
    let sheetName = name;
    if (!sheetName) {
      let i = this.sheetOrder.length + 1;
      while (this.sheets.has(`Sheet${i}`)) i++;
      sheetName = `Sheet${i}`;
    }
    if (!isValidSheetName(sheetName)) throw new Error(`Invalid sheet name ${sheetName}`);
    if (this.sheets.has(sheetName)) throw new Error(`Sheet ${sheetName} already exists`);
    const sheet = new Sheet(sheetName, this);
    this.sheets.set(sheetName, sheet);
    this.sheetOrder.push(sheetName);
    if (!this.activeSheetName) this.activeSheetName = sheetName;
    return sheet;
  }
  getSheet(name) {
    if (name === undefined || name === null) return this.activeSheet;
    return this.sheets.get(name) || null;
  }
  get activeSheet() { return this.sheets.get(this.activeSheetName) || null; }
  setActiveSheet(name) {
    if (!this.sheets.has(name)) throw new Error(`No sheet ${name}`);
    this.activeSheetName = name;
    return this.activeSheet;
  }
  sheetNames() { return this.sheetOrder.slice(); }
  removeSheet(name) {
    if (!this.sheets.has(name)) throw new Error(`No sheet ${name}`);
    if (this.sheetOrder.length === 1) throw new Error('Workbook must keep at least one sheet');
    this._checkpoint('removeSheet');
    this.sheets.delete(name);
    this.sheetOrder = this.sheetOrder.filter((n) => n !== name);
    if (this.activeSheetName === name) this.activeSheetName = this.sheetOrder[0];
    for (const [key, def] of this.names) {
      if (def.scope === name) this.names.delete(key);
    }
    this._rebuildAllDeps();
    this.recalcAll();
    return this;
  }
  renameSheet(oldName, newName) {
    const sheet = this.sheets.get(oldName);
    if (!sheet) throw new Error(`No sheet ${oldName}`);
    if (!isValidSheetName(newName)) throw new Error(`Invalid sheet name ${newName}`);
    if (this.sheets.has(newName)) throw new Error(`Sheet ${newName} already exists`);
    this._checkpoint('renameSheet');
    this.sheets.delete(oldName);
    sheet.name = newName;
    this.sheets.set(newName, sheet);
    this.sheetOrder = this.sheetOrder.map((n) => (n === oldName ? newName : n));
    if (this.activeSheetName === oldName) this.activeSheetName = newName;
    for (const def of this.names.values()) {
      if (def.scope === oldName) def.scope = newName;
      if (def.range && def.range.sheet === oldName) def.range = def.range.withSheet(newName);
    }
    this._rewriteAllFormulas((tok) => {
      if (tok.sheet !== oldName) return null;
      return quoteSheetName(newName) + '!' + tok.refText;
    });
    this._rebuildAllDeps();
    this.recalcAll();
    return sheet;
  }
  moveSheet(name, toIndex) {
    const from = this.sheetOrder.indexOf(name);
    if (from < 0) throw new Error(`No sheet ${name}`);
    this.sheetOrder.splice(from, 1);
    const target = Math.max(0, Math.min(this.sheetOrder.length, toIndex));
    this.sheetOrder.splice(target, 0, name);
    return this;
  }
  defineName(name, refOrValue, opts = {}) {
    if (!/^[A-Za-z_\\][A-Za-z0-9_.]*$/.test(name)) throw new Error(`Invalid name ${name}`);
    if (parseAddress(name)) throw new Error(`Name ${name} looks like a cell reference`);
    this._checkpoint('defineName');
    const scope = opts.scope || null;
    let range = null;
    let constant = undefined;
    let formula = null;
    if (typeof refOrValue === 'string' && refOrValue.startsWith('=')) {
      formula = refOrValue;
      range = parseRange(refOrValue.slice(1), opts.sheet || this.activeSheetName);
    } else if (typeof refOrValue === 'string' && parseRange(refOrValue, opts.sheet || this.activeSheetName)) {
      range = parseRange(refOrValue, opts.sheet || this.activeSheetName);
    } else if (refOrValue instanceof CellRange) {
      range = refOrValue;
    } else {
      constant = refOrValue;
    }
    const def = { name, scope, range, constant, formula };
    this.names.set(nameKey(name, scope), def);
    this._rebuildAllDeps();
    this.recalcAll();
    return def;
  }
  deleteName(name, scope = null) {
    this._checkpoint('deleteName');
    const removed = this.names.delete(nameKey(name, scope));
    if (removed) {
      this._rebuildAllDeps();
      this.recalcAll();
    }
    return removed;
  }
  getNameDef(name, scopeSheet = null) {
    return this.names.get(nameKey(name, scopeSheet)) || this.names.get(nameKey(name, null)) || null;
  }
  listNames() {
    return [...this.names.values()].map((def) => ({
      name: def.name,
      scope: def.scope,
      ref: def.range ? def.range.toString() : def.formula || def.constant,
    }));
  }
  _checkpoint(label = 'edit') {
    if (this._restoring || this._transactionDepth > 0) return;
    this._undoStack.push({ label, snapshot: this._snapshot() });
    if (this._undoStack.length > 100) this._undoStack.shift();
    this._redoStack = [];
  }
  transaction(fn, label = 'transaction') {
    if (this._transactionDepth === 0) this._checkpoint(label);
    this._transactionDepth++;
    this._batchDepth++;
    try {
      const result = fn();
      return result;
    } finally {
      this._transactionDepth--;
      this._batchDepth--;
      if (this._batchDepth === 0) this._flushPending();
    }
  }
  batch(fn) {
    this._batchDepth++;
    try {
      return fn();
    } finally {
      this._batchDepth--;
      if (this._batchDepth === 0) this._flushPending();
    }
  }
  _flushPending() {
    if (!this._pendingDirty.size) return;
    const dirty = this._pendingDirty;
    this._pendingDirty = new Set();
    this._recalcFrom(dirty);
  }
  canUndo() { return this._undoStack.length > 0; }
  canRedo() { return this._redoStack.length > 0; }
  undoLabels() { return this._undoStack.map((entry) => entry.label); }
  undo() {
    const entry = this._undoStack.pop();
    if (!entry) return false;
    this._redoStack.push({ label: entry.label, snapshot: this._snapshot() });
    this._restore(entry.snapshot);
    return true;
  }
  redo() {
    const entry = this._redoStack.pop();
    if (!entry) return false;
    this._undoStack.push({ label: entry.label, snapshot: this._snapshot() });
    this._restore(entry.snapshot);
    return true;
  }
  _snapshot() {
    return JSON.stringify(this.toJSON());
  }
  _restore(snapshot) {
    this._restoring = true;
    try {
      this._loadJSON(JSON.parse(snapshot));
    } finally {
      this._restoring = false;
    }
    this._rebuildAllDeps();
    this.recalcAll();
  }
  toJSON() {
    return {
      version: 1,
      activeSheet: this.activeSheetName,
      enforceValidation: this.enforceValidation,
      names: [...this.names.values()].map((def) => ({
        name: def.name,
        scope: def.scope,
        range: def.range ? def.range.toString() : null,
        constant: def.constant === undefined ? undefined : valueToJSON(def.constant),
        formula: def.formula,
      })),
      sheets: this.sheetOrder.map((name) => {
        const sheet = this.sheets.get(name);
        return {
          name,
          tabColor: sheet.tabColor,
          visible: sheet.visible,
          freeze: sheet.freeze,
          colWidths: [...sheet.colWidths.entries()],
          rowHeights: [...sheet.rowHeights.entries()],
          hiddenRows: [...sheet.hiddenRows],
          hiddenCols: [...sheet.hiddenCols],
          merged: sheet.merged.map((r) => r.toString()),
          selection: sheet.selection.toString(),
          conditionalRules: sheet.conditionalRules.map(serializeRule),
          validations: sheet.validations.map(serializeRule),
          cells: [...sheet.cells.values()]
            .filter((cell) => cell.raw !== null || cell.format !== 'General'
              || Object.keys(cell.style).length || cell.comment)
            .map((cell) => ({
              row: cell.row,
              col: cell.col,
              raw: valueToJSON(cell.raw),
              format: cell.format,
              style: cell.style,
              comment: cell.comment,
            })),
        };
      }),
    };
  }
  static fromJSON(json) {
    const wb = new Workbook({ empty: true });
    wb._loadJSON(typeof json === 'string' ? JSON.parse(json) : json);
    wb._rebuildAllDeps();
    wb.recalcAll();
    return wb;
  }
  _loadJSON(data) {
    const previousSheets = this.sheets;
    this.sheets = new Map();
    this.sheetOrder = [];
    this.names = new Map();
    this.enforceValidation = data.enforceValidation !== false;
    for (const sheetData of data.sheets || []) {
      const sheet = previousSheets.get(sheetData.name) || new Sheet(sheetData.name, this);
      sheet.workbook = this;
      sheet.cells = new Map();
      sheet.charts = [];
      sheet.autoFilter = null;
      sheet.selection = new Selection();
      sheet.tabColor = sheetData.tabColor || null;
      sheet.visible = sheetData.visible !== false;
      sheet.freeze = sheetData.freeze || { rows: 0, cols: 0 };
      sheet.colWidths = new Map(sheetData.colWidths || []);
      sheet.rowHeights = new Map(sheetData.rowHeights || []);
      sheet.hiddenRows = new Set(sheetData.hiddenRows || []);
      sheet.hiddenCols = new Set(sheetData.hiddenCols || []);
      sheet.merged = (sheetData.merged || []).map((r) => parseRange(r, sheet.name)).filter(Boolean);
      if (sheetData.selection) sheet.selection.select(sheetData.selection.split(',')[0]);
      sheet.conditionalRules = (sheetData.conditionalRules || []).map(deserializeConditional);
      sheet.validations = (sheetData.validations || []).map(deserializeValidation);
      for (const cellData of sheetData.cells || []) {
        const cell = sheet.cellAt(cellData.row, cellData.col, true);
        cell.raw = valueFromJSON(cellData.raw);
        cell.format = cellData.format || 'General';
        cell.style = cellData.style || {};
        cell.comment = cellData.comment || null;
        this._prepareCell(sheet, cell);
      }
      sheet._extentDirty = true;
      this.sheets.set(sheet.name, sheet);
      this.sheetOrder.push(sheet.name);
    }
    this.activeSheetName = data.activeSheet && this.sheets.has(data.activeSheet)
      ? data.activeSheet : this.sheetOrder[0] || null;
    for (const def of data.names || []) {
      this.names.set(nameKey(def.name, def.scope), {
        name: def.name,
        scope: def.scope || null,
        range: def.range ? parseRange(def.range) : null,
        constant: def.constant === undefined ? undefined : valueFromJSON(def.constant),
        formula: def.formula || null,
      });
    }
  }
  _prepareCell(sheet, cell) {
    cell.spillFrom = null;
    cell.spillSize = null;
    if (typeof cell.raw === 'string' && cell.raw.startsWith('=')) {
      cell.formula = true;
      const { ast, error } = tryParseFormula(cell.raw);
      cell.ast = ast;
      cell.parseError = error;
      cell.value = error || null;
    } else {
      cell.formula = false;
      cell.ast = null;
      cell.parseError = null;
      cell.value = typeof cell.raw === 'string' && cell.raw.startsWith("'")
        ? cell.raw.slice(1) : inferLiteral(cell.raw);
    }
    void sheet;
  }
  _setCell(sheet, row, col, raw, opts = {}) {
    if (row < 1 || col < 1 || row > MAX_ROW || col > MAX_COL) {
      throw new Error(`Cell out of bounds ${row},${col}`);
    }
    const existing = sheet.cellAt(row, col);
    const spillOrigin = existing && existing.spillFrom ? { ...existing.spillFrom } : null;
    if (this.enforceValidation && !opts.skipValidation && raw !== null && raw !== undefined
      && !(typeof raw === 'string' && raw.startsWith('='))) {
      const rule = sheet.validationFor(row, col);
      if (rule) {
        const result = validateValue(rule, inferLiteral(raw),
          this._validationContext(sheet, row, col));
        if (!result.ok && result.errorStyle === 'stop') throw new ValidationError(result);
        if (!result.ok && opts.onValidationWarning) opts.onValidationWarning(result);
      }
    }
    this._checkpoint(opts.label || 'setCell');
    const cell = sheet.cellAt(row, col, true);
    const format = cell.format;
    const style = cell.style;
    this._clearSpill(sheet, cell);
    cell.raw = raw === undefined ? null : raw;
    cell.format = opts.format || format;
    cell.style = style;
    this._prepareCell(sheet, cell);
    if (cell.raw === null && cell.format === 'General' && !Object.keys(cell.style).length && !cell.comment) {
      sheet.cells.delete(sheet.key(row, col));
      sheet._extentDirty = true;
    }
    const key = cellKey(sheet.name, row, col);
    this._rebuildDepsFor(key);
    const dirty = new Set([key]);
    if (spillOrigin) dirty.add(cellKey(sheet.name, spillOrigin.row, spillOrigin.col));
    for (const blockedKey of this._blockedSpills) {
      if (blockedKey === key) continue;
      const parsed = parseCellKey(blockedKey);
      if (parsed.sheet !== sheet.name) continue;
      const origin = sheet.cellAt(parsed.row, parsed.col);
      if (origin && origin.blockedSpillSize
        && row >= parsed.row && row < parsed.row + origin.blockedSpillSize.rows
        && col >= parsed.col && col < parsed.col + origin.blockedSpillSize.cols) {
        dirty.add(blockedKey);
      }
    }
    if (this._batchDepth > 0) {
      for (const k of dirty) this._pendingDirty.add(k);
      for (const k of this._dependentsClosure(dirty)) this._pendingDirty.add(k);
    } else {
      this._recalcFrom(dirty);
    }
    const after = sheet.cellAt(row, col);
    return after ? after.value : null;
  }
  _clearSpill(sheet, originCell) {
    if (!originCell.spillSize) return;
    const { rows, cols } = originCell.spillSize;
    for (let r = originCell.row; r < originCell.row + rows; r++) {
      for (let c = originCell.col; c < originCell.col + cols; c++) {
        if (r === originCell.row && c === originCell.col) continue;
        const cell = sheet.cellAt(r, c);
        if (cell && cell.spillFrom
          && cell.spillFrom.row === originCell.row && cell.spillFrom.col === originCell.col) {
          sheet.cells.delete(sheet.key(r, c));
        }
      }
    }
    originCell.spillSize = null;
    sheet._extentDirty = true;
  }
  _validationContext(sheet, row, col) {
    return {
      getRangeValues: (range) => {
        const target = range.sheet ? this.getSheet(range.sheet) : sheet;
        return target ? target.getRangeValues(range) : [];
      },
      evaluateFormula: (formula, value) => {
        const text = formula.startsWith('=') ? formula : '=' + formula;
        const ast = parseFormula(text);
        const ctx = this._makeContext(sheet, row, col);
        ctx.vars = new Map([['value', value]]);
        const result = evaluateAst(ast, ctx);
        return scalarValue(result, ctx);
      },
    };
  }
  _makeContext(sheet, row, col) {
    const wb = this;
    const ctx = {
      sheet: sheet.name,
      row,
      col,
      vars: new Map(),
      now: wb.now ? () => wb.now : undefined,
      getCell(sheetName, r, c) {
        const target = wb.getSheet(sheetName);
        if (!target) return ERR.ref(`No sheet ${sheetName}`);
        const cell = target.cellAt(r, c);
        return cell ? cell.value : null;
      },
      getRange(sheetName, r1, c1, r2, c2) {
        const target = wb.getSheet(sheetName);
        if (!target) return ERR.ref(`No sheet ${sheetName}`);
        const range = target.clampRange(new CellRange(sheetName, r1, c1, r2, c2));
        const values = [];
        for (let r = range.startRow; r <= range.endRow; r++) {
          const rowValues = [];
          for (let c = range.startCol; c <= range.endCol; c++) {
            const cell = target.cellAt(r, c);
            rowValues.push(cell ? cell.value : null);
          }
          values.push(rowValues);
        }
        return new RangeValue(values, sheetName, range.startRow, range.startCol);
      },
      getName(name, scopeSheet) {
        const def = wb.getNameDef(name, scopeSheet);
        if (!def) return undefined;
        if (def.range) {
          const r = def.range;
          return ctx.getRange(r.sheet || scopeSheet, r.startRow, r.startCol, r.endRow, r.endCol);
        }
        if (def.formula) {
          const ast = parseFormula(def.formula);
          return evaluateAst(ast, ctx);
        }
        return def.constant;
      },
      getSpillRange(sheetName, r, c) {
        const target = wb.getSheet(sheetName);
        if (!target) return null;
        const cell = target.cellAt(r, c);
        if (!cell) return null;
        const origin = cell.spillFrom
          ? target.cellAt(cell.spillFrom.row, cell.spillFrom.col) : cell;
        if (!origin || !origin.spillSize) return null;
        return ctx.getRange(sheetName, origin.row, origin.col,
          origin.row + origin.spillSize.rows - 1, origin.col + origin.spillSize.cols - 1);
      },
      isFormula(sheetName, r, c) {
        const target = wb.getSheet(sheetName);
        const cell = target && target.cellAt(r, c);
        return !!(cell && cell.formula);
      },
      formulaText(sheetName, r, c) {
        const target = wb.getSheet(sheetName);
        const cell = target && target.cellAt(r, c);
        return cell && cell.formula ? cell.raw : null;
      },
    };
    return ctx;
  }
  _rebuildAllDeps() {
    this._deps = new Map();
    this._dependents = new Map();
    this._rangeDeps = [];
    this._volatile = new Set();
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.values()) {
        if (cell.formula) this._rebuildDepsFor(cellKey(sheet.name, cell.row, cell.col), true);
      }
    }
  }
  _rebuildDepsFor(key, rebuildingAll = false) {
    const old = this._deps.get(key);
    if (old) {
      for (const precedent of old) {
        const set = this._dependents.get(precedent);
        if (set) set.delete(key);
      }
    }
    this._rangeDeps = this._rangeDeps.filter((entry) => entry.owner !== key);
    this._volatile.delete(key);
    const { sheet: sheetName, row, col } = parseCellKey(key);
    const sheet = this.getSheet(sheetName);
    const cell = sheet && sheet.cellAt(row, col);
    const precedents = new Set();
    if (cell && cell.formula && cell.ast) {
      if (isVolatileAst(cell.ast)) this._volatile.add(key);
      const { refs, ranges, names } = collectRefs(cell.ast, sheetName);
      for (const ref of refs) precedents.add(this._precedentKey(ref.sheet, ref.row, ref.col));
      for (const range of ranges) this._addRangeDep(key, range, precedents);
      for (const name of names) {
        const def = this.getNameDef(name, sheetName);
        if (def && def.range) {
          const r = def.range.withSheet(def.range.sheet || sheetName);
          if (r.rows === 1 && r.cols === 1) {
            precedents.add(this._precedentKey(r.sheet, r.startRow, r.startCol));
          } else {
            this._addRangeDep(key, r, precedents);
          }
        }
      }
    }
    this._deps.set(key, precedents);
    for (const precedent of precedents) {
      if (!this._dependents.has(precedent)) this._dependents.set(precedent, new Set());
      this._dependents.get(precedent).add(key);
    }
    void rebuildingAll;
  }
  _precedentKey(sheetName, row, col) {
    const sheet = this.getSheet(sheetName);
    const cell = sheet && sheet.cellAt(row, col);
    if (cell && cell.spillFrom) return cellKey(sheetName, cell.spillFrom.row, cell.spillFrom.col);
    return cellKey(sheetName, row, col);
  }
  _addRangeDep(ownerKey, range, precedents) {
    const sheet = this.getSheet(range.sheet);
    const clamped = sheet ? sheet.clampRange(range) : range;
    if (clamped.size <= 2000) {
      for (const { row, col } of clamped.cells()) {
        precedents.add(this._precedentKey(range.sheet, row, col));
      }
    } else {
      this._rangeDeps.push({ owner: ownerKey, range: clamped });
    }
  }
  _dependentsClosure(startKeys) {
    const dirty = new Set(startKeys);
    const queue = [...startKeys];
    while (queue.length) {
      const key = queue.shift();
      const direct = this._dependents.get(key);
      if (direct) {
        for (const dependent of direct) {
          if (!dirty.has(dependent)) { dirty.add(dependent); queue.push(dependent); }
        }
      }
      const { sheet, row, col } = parseCellKey(key);
      for (const entry of this._rangeDeps) {
        if (entry.range.sheet === sheet && entry.range.contains(row, col)
          && !dirty.has(entry.owner)) {
          dirty.add(entry.owner);
          queue.push(entry.owner);
        }
      }
    }
    return dirty;
  }
  _recalcFrom(startKeys) {
    let dirty = this._dependentsClosure(startKeys);
    for (let pass = 0; pass < 12; pass++) {
      const changedSpillCells = this._evaluateDirty(dirty);
      if (!changedSpillCells.size) break;
      const next = this._dependentsClosure(changedSpillCells);
      for (const key of dirty) next.delete(key);
      if (!next.size) break;
      dirty = next;
    }
  }
  recalcAll() {
    const all = new Set();
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.values()) {
        if (cell.formula) all.add(cellKey(sheet.name, cell.row, cell.col));
      }
    }
    this._evaluateDirty(all);
    return this;
  }
  recalc() {
    const start = new Set(this._volatile);
    if (start.size) this._recalcFrom(start);
    return this;
  }
  _evaluateDirty(dirty) {
    const changedSpillCells = new Set();
    const state = new Map();
    const stack = [];
    const cycles = [];
    const inCycle = new Set();
    const visit = (key) => {
      const mark = state.get(key);
      if (mark === 'done') return;
      if (mark === 'visiting') {
        const idx = stack.indexOf(key);
        const cycle = stack.slice(idx);
        cycles.push(cycle);
        for (const member of cycle) inCycle.add(member);
        return;
      }
      state.set(key, 'visiting');
      stack.push(key);
      const precedents = this._deps.get(key) || new Set();
      for (const precedent of precedents) {
        if (dirty.has(precedent) && precedent !== key) visit(precedent);
        else if (precedent === key) {
          cycles.push([key]);
          inCycle.add(key);
        }
      }
      for (const entry of this._rangeDeps) {
        if (entry.owner !== key) continue;
        for (const other of dirty) {
          if (other === key) continue;
          const parsed = parseCellKey(other);
          if (entry.range.sheet === parsed.sheet && entry.range.contains(parsed.row, parsed.col)) {
            visit(other);
          }
        }
      }
      stack.pop();
      state.set(key, 'done');
      const { sheet: sheetName, row, col } = parseCellKey(key);
      const sheet = this.getSheet(sheetName);
      const cell = sheet && sheet.cellAt(row, col);
      if (!cell) return;
      if (inCycle.has(key)) {
        this._clearSpill(sheet, cell);
        cell.value = ERR.circ();
        return;
      }
      if (cell.formula) this._evaluateCell(sheet, cell, changedSpillCells);
    };
    for (const key of dirty) visit(key);
    this._lastCycles = cycles;
    return changedSpillCells;
  }
  _evaluateCell(sheet, cell, changedSpillCells) {
    if (cell.parseError) {
      cell.value = cell.parseError;
      return;
    }
    const ctx = this._makeContext(sheet, cell.row, cell.col);
    let result;
    try {
      result = evaluateAst(cell.ast, ctx);
    } catch (e) {
      result = isError(e) ? e : ERR.value(e.message);
    }
    const grid = resultToGrid(result);
    if (!grid || (grid.length === 1 && grid[0].length === 1)) {
      this._clearSpill(sheet, cell);
      cell.value = grid ? grid[0][0] : scalarValue(result, ctx);
      return;
    }
    const rows = grid.length;
    const cols = Math.max(...grid.map((r) => r.length));
    let blocked = false;
    for (let r = 0; r < rows && !blocked; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0) continue;
        const target = sheet.cellAt(cell.row + r, cell.col + c);
        if (target && target.raw !== null
          && !(target.spillFrom && target.spillFrom.row === cell.row && target.spillFrom.col === cell.col)) {
          blocked = true;
          break;
        }
      }
    }
    this._clearSpill(sheet, cell);
    if (blocked) {
      cell.value = ERR.spill();
      cell.blockedSpillSize = { rows, cols };
      this._blockedSpills.add(cellKey(sheet.name, cell.row, cell.col));
      return;
    }
    cell.blockedSpillSize = null;
    this._blockedSpills.delete(cellKey(sheet.name, cell.row, cell.col));
    cell.spillSize = { rows, cols };
    cell.value = grid[0][0];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0) continue;
        const target = sheet.cellAt(cell.row + r, cell.col + c, true);
        const oldValue = target.value;
        target.raw = null;
        target.formula = false;
        target.ast = null;
        target.spillFrom = { row: cell.row, col: cell.col };
        target.value = grid[r][c] === undefined ? null : grid[r][c];
        if (!Object.is(oldValue, target.value)) {
          changedSpillCells.add(cellKey(sheet.name, target.row, target.col));
        }
      }
    }
    sheet._extentDirty = true;
  }
  getPrecedents(sheetName, address) {
    const sheet = this.getSheet(sheetName);
    const addr = sheet.resolveAddress(address);
    const key = cellKey(sheet.name, addr.row, addr.col);
    return [...(this._deps.get(key) || [])].map((k) => {
      const parsed = parseCellKey(k);
      return `${quoteSheetName(parsed.sheet)}!${formatAddress(parsed.row, parsed.col)}`;
    });
  }
  getDependents(sheetName, address) {
    const sheet = this.getSheet(sheetName);
    const addr = sheet.resolveAddress(address);
    const key = cellKey(sheet.name, addr.row, addr.col);
    const out = new Set(this._dependents.get(key) || []);
    for (const entry of this._rangeDeps) {
      if (entry.range.sheet === sheet.name && entry.range.contains(addr.row, addr.col)) {
        out.add(entry.owner);
      }
    }
    return [...out].map((k) => {
      const parsed = parseCellKey(k);
      return `${quoteSheetName(parsed.sheet)}!${formatAddress(parsed.row, parsed.col)}`;
    });
  }
  findCycles() {
    return this._lastCycles.map((cycle) => cycle.map((key) => {
      const parsed = parseCellKey(key);
      return `${quoteSheetName(parsed.sheet)}!${formatAddress(parsed.row, parsed.col)}`;
    }));
  }
  dependencyGraph() {
    const nodes = [];
    const edges = [];
    for (const [key, precedents] of this._deps) {
      if (!precedents.size) continue;
      const parsed = parseCellKey(key);
      const label = `${quoteSheetName(parsed.sheet)}!${formatAddress(parsed.row, parsed.col)}`;
      nodes.push(label);
      for (const precedent of precedents) {
        const p = parseCellKey(precedent);
        edges.push({
          from: `${quoteSheetName(p.sheet)}!${formatAddress(p.row, p.col)}`,
          to: label,
        });
      }
    }
    return { nodes, edges, rangeDeps: this._rangeDeps.length, volatile: [...this._volatile] };
  }
  _rewriteAllFormulas(transform) {
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.values()) {
        if (!cell.formula) continue;
        const next = rewriteRefs(cell.raw, (tok) => transform(tok, sheet.name));
        if (next !== cell.raw) {
          cell.raw = next;
          this._prepareCell(sheet, cell);
        }
      }
    }
  }
  _insertDelete(sheet, axis, at, count, mode) {
    this._checkpoint(`${mode}-${axis}`);
    const shift = mode === 'insert' ? count : -count;
    const newCells = new Map();
    for (const cell of sheet.cells.values()) {
      const pos = axis === 'row' ? cell.row : cell.col;
      let nextPos = pos;
      if (mode === 'insert') {
        if (pos >= at) nextPos = pos + count;
      } else {
        if (pos >= at && pos < at + count) continue;
        if (pos >= at + count) nextPos = pos - count;
      }
      const moved = { ...cell, style: { ...cell.style }, spillFrom: null, spillSize: null };
      if (axis === 'row') moved.row = nextPos;
      else moved.col = nextPos;
      newCells.set(sheet.key(moved.row, moved.col), moved);
    }
    sheet.cells = newCells;
    sheet._extentDirty = true;
    const adjustRange = (range) => shiftRange(range, axis, at, count, mode);
    sheet.merged = sheet.merged.map(adjustRange).filter(Boolean);
    for (const rule of sheet.conditionalRules) rule.range = adjustRange(rule.range) || rule.range;
    for (const rule of sheet.validations) rule.range = adjustRange(rule.range) || rule.range;
    if (sheet.autoFilter) sheet.autoFilter.range = adjustRange(sheet.autoFilter.range);
    for (const def of this.names.values()) {
      if (def.range && def.range.sheet === sheet.name) {
        def.range = adjustRange(def.range) || def.range;
      }
    }
    this._rewriteAllFormulas((tok, formulaSheet) => {
      const targetSheet = tok.sheet || formulaSheet;
      if (targetSheet !== sheet.name) return null;
      return shiftRefToken(tok, axis, at, count, mode, shift);
    });
    for (const s of this.sheets.values()) {
      for (const cell of s.cells.values()) {
        if (cell.formula) this._prepareCell(s, cell);
      }
    }
    this._rebuildAllDeps();
    this.recalcAll();
    return sheet;
  }
  importDelimited(text, opts = {}) {
    const sheet = opts.sheet ? (this.getSheet(opts.sheet) || this.addSheet(opts.sheet)) : this.activeSheet;
    const rows = parseDelimited(text, opts);
    const start = sheet.resolveAddress(opts.startCell || 'A1');
    this.transaction(() => {
      if (opts.clear) {
        const used = sheet.usedRange();
        if (used) sheet.clearRange(used);
      }
      rows.forEach((row, r) => {
        row.forEach((value, c) => {
          this._setCell(sheet, start.row + r, start.col + c, value, { skipValidation: true });
        });
      });
    }, 'import');
    return {
      sheet: sheet.name,
      rows: rows.length,
      cols: Math.max(0, ...rows.map((r) => r.length)),
    };
  }
  importCSV(text, opts = {}) {
    return this.importDelimited(text, { delimiter: ',', ...opts });
  }
  importTSV(text, opts = {}) {
    return this.importDelimited(text, { delimiter: '\t', ...opts });
  }
  exportDelimited(opts = {}) {
    const sheet = opts.sheet ? this.getSheet(opts.sheet) : this.activeSheet;
    if (!sheet) throw new Error('No sheet to export');
    const range = opts.range ? sheet.resolveRange(opts.range) : sheet.usedRange();
    if (!range) return '';
    const grid = opts.formulas ? sheet.getRangeRaw(range) : sheet.getRangeValues(range);
    const display = opts.display
      ? grid.map((row, r) => row.map((value, c) => {
        const cell = sheet.cellAt(range.startRow + r, range.startCol + c);
        return cell ? formatValue(cell.value, cell.format) : value;
      }))
      : grid;
    return stringifyDelimited(display, opts);
  }
  exportCSV(opts = {}) { return this.exportDelimited({ delimiter: ',', ...opts }); }
  exportTSV(opts = {}) { return this.exportDelimited({ delimiter: '\t', ...opts }); }
  createPivot(source, spec = {}, opts = {}) {
    const sourceSheet = opts.sourceSheet ? this.getSheet(opts.sourceSheet) : this.activeSheet;
    const grid = sourceSheet.getRangeValues(source);
    const pivot = pivotTable(grid, spec);
    if (opts.targetSheet || opts.targetCell) {
      const targetSheet = opts.targetSheet
        ? (this.getSheet(opts.targetSheet) || this.addSheet(opts.targetSheet))
        : sourceSheet;
      targetSheet.setCells([pivot.headers, ...pivot.rows], opts.targetCell || 'A1');
    }
    return pivot;
  }
  findAll(text, opts = {}) {
    const needle = String(text).toLowerCase();
    const results = [];
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.values()) {
        const haystack = opts.formulas && cell.formula
          ? String(cell.raw)
          : formatValue(cell.value, cell.format);
        if (haystack.toLowerCase().includes(needle)) {
          results.push({
            sheet: sheet.name,
            address: formatAddress(cell.row, cell.col),
            value: cloneValue(cell.value),
            raw: cell.raw,
          });
        }
      }
    }
    return results;
  }
  replaceAll(find, replacement, opts = {}) {
    let count = 0;
    this.transaction(() => {
      for (const sheet of this.sheets.values()) {
        for (const cell of [...sheet.cells.values()]) {
          if (typeof cell.raw !== 'string') continue;
          if (cell.formula && !opts.formulas) continue;
          if (!cell.raw.includes(find)) continue;
          count++;
          this._setCell(sheet, cell.row, cell.col, cell.raw.split(find).join(replacement));
        }
      }
    }, 'replaceAll');
    return count;
  }
}
function nameKey(name, scope) {
  return `${scope || ''}\u0000${String(name).toUpperCase()}`;
}
function resultToGrid(result) {
  if (result instanceof RangeValue) {
    return (result.rows > 1 || result.cols > 1) ? result.values : null;
  }
  if (Array.isArray(result)) {
    if (!result.length) return [[null]];
    if (Array.isArray(result[0])) return result;
    return [result.slice()];
  }
  return null;
}
function serializeRule(rule) {
  const { range, ...rest } = rule;
  return { ...rest, range: range.toString() };
}
function deserializeConditional(data) {
  return makeConditionalRule({ ...data, range: parseRange(data.range) });
}
function deserializeValidation(data) {
  return makeValidationRule({ ...data, range: parseRange(data.range) });
}
function shiftRange(range, axis, at, count, mode) {
  let { startRow, startCol, endRow, endCol } = range;
  const shiftPos = (pos, isStart) => {
    if (mode === 'insert') return pos >= at ? pos + count : pos;
    if (pos < at) return pos;
    if (pos < at + count) return isStart ? at : at - 1;
    return pos - count;
  };
  if (axis === 'row') {
    startRow = shiftPos(startRow, true);
    endRow = shiftPos(endRow, false);
  } else {
    startCol = shiftPos(startCol, true);
    endCol = shiftPos(endCol, false);
  }
  if (endRow < startRow || endCol < startCol) return null;
  return new CellRange(range.sheet, startRow, startCol, endRow, endCol, range);
}
function shiftRefToken(tok, axis, at, count, mode) {
  const prefix = tok.sheet ? quoteSheetName(tok.sheet) + '!' : '';
  const range = parseRange(tok.refText);
  if (range && (range.wholeColumns || range.wholeRows)) {
    const shifted = shiftRange(range.withSheet(null), axis, at, count, mode);
    return shifted ? prefix + shifted.toString() : '#REF!';
  }
  const addr = parseAddress(tok.refText);
  if (!addr) return null;
  let { row, col } = addr;
  const pos = axis === 'row' ? row : col;
  if (mode === 'insert') {
    if (pos >= at) {
      if (axis === 'row') row += count;
      else col += count;
    }
  } else {
    if (pos >= at && pos < at + count) return '#REF!';
    if (pos >= at + count) {
      if (axis === 'row') row -= count;
      else col -= count;
    }
  }
  return prefix + formatAddress(row, col, { absRow: addr.absRow, absCol: addr.absCol });
}
