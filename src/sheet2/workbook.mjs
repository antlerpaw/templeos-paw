// Workbook engine: multi-sheet cells, dependency graph with incremental
// recalculation and cycle detection, named ranges, array formulas and
// spilling, undo/redo, structural edits, sort/filter/pivot, conditional
// formatting, data validation, CSV and chart integration.
import {
  parseAddress, parseRange, formatAddress, formatRange, addressOf,
  cellKey, parseCellKey, isValidSheetName, isValidDefinedName,
  rangeContains, rangesOverlap, adjustRangeForInsertDelete, MAX_ROW, MAX_COL,
} from "./address.mjs";
import {
  parseFormula, astToFormula, collectPrecedents, shiftAstRefs,
  adjustAstForInsertDelete, renameSheetInAst, astUsesVolatile, cloneAst,
} from "./parser.mjs";
import { evaluate, makeContext } from "./evaluator.mjs";
import {
  ERR, CellError, RangeValue, isError, isRange, isEmpty, inferValue,
  formatNumber, generalFormatNumber, toText, dateToSerial, serialFromParts,
  FormulaError,
} from "./values.mjs";
import { parseCSV, stringifyCSV, typedRows } from "./csv.mjs";
import {
  computeSortOrder, rowMatchesCriteria, pivotTable, pivotToGrid,
  evaluateConditionalFormats as evaluateCfGrid, validateValue, goalSeek,
} from "./analysis.mjs";
import { renderChart, chartSpecFromGrid } from "./charts.mjs";

export class ValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "ValidationError";
    this.details = details;
  }
}

const RANGE_DEP_EXPANSION_LIMIT = 4096;
const MATERIALIZE_LIMIT = 250000;

export class Sheet {
  constructor(name) {
    this.name = name;
    this.cells = new Map(); // "col,row" -> cell record
    this.spill = new Map(); // "col,row" -> {anchorKey, value}
    this.spillBlocked = new Map(); // anchorKey -> target range
    this.merged = []; // range objects
    this.conditionalFormats = []; // {range, rule}
    this.validations = []; // {range, rule}
    this.charts = []; // {id, spec}
    this.columnWidths = new Map();
    this.rowHeights = new Map();
    this.hiddenRows = new Set();
    this.hiddenCols = new Set();
    this.freeze = null; // {col,row} first unfrozen cell
    this.autoFilter = null; // {range, criteria}
    this.tabColor = null;
  }
  key(col, row) {
    return `${col},${row}`;
  }
  getCellRecord(col, row) {
    return this.cells.get(this.key(col, row)) ?? null;
  }
  usedBounds() {
    let maxCol = 0;
    let maxRow = 0;
    let minCol = Infinity;
    let minRow = Infinity;
    const consider = (col, row) => {
      maxCol = Math.max(maxCol, col);
      maxRow = Math.max(maxRow, row);
      minCol = Math.min(minCol, col);
      minRow = Math.min(minRow, row);
    };
    for (const key of this.cells.keys()) {
      const [col, row] = key.split(",").map(Number);
      consider(col, row);
    }
    for (const key of this.spill.keys()) {
      const [col, row] = key.split(",").map(Number);
      consider(col, row);
    }
    if (maxCol === 0) return null;
    return { c1: minCol, r1: minRow, c2: maxCol, r2: maxRow };
  }
}

let chartSeq = 0;

export class Workbook {
  constructor({ clock = null, random = null, validationMode = "reject" } = {}) {
    this.sheets = new Map(); // lowerName -> Sheet (insertion ordered)
    this.activeSheet = null;
    this.namedRanges = new Map(); // lowerName -> {name, sheet, range, formulaAst, scope}
    this.clock = clock;
    this.random = random ?? Math.random;
    this.validationMode = validationMode;
    this.undoStack = [];
    this.redoStack = [];
    this.historyLimit = 100;
    this.listeners = new Map();
    this.dependents = new Map(); // cellKey -> Set<cellKey>
    this.precedentEdges = new Map(); // cellKey -> Set<cellKey> (direct refs)
    this.rangeDeps = []; // {dependent, sheet, c1,r1,c2,r2}
    this.volatileCells = new Set();
    this.lastRecalc = { evaluated: 0, dirty: 0, cycles: [] };
    this.lastValidationWarnings = [];
    this._mutateDepth = 0;
    this._pendingChanged = new Set();
    this._restoring = false;
    this.addSheet("Sheet1", { skipHistory: true });
    this.activeSheet = "Sheet1";
  }

  // ---------- events ----------
  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.off(event, handler);
  }
  off(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }
  emit(event, payload) {
    for (const handler of this.listeners.get(event) ?? []) {
      try { handler(payload); } catch { /* listener errors do not break edits */ }
    }
  }

  nowSerial() {
    if (this.clock) {
      const value = this.clock();
      if (typeof value === "number") return value;
      if (value instanceof Date) return dateToSerial(value);
    }
    const now = new Date();
    return serialFromParts(
      now.getFullYear(), now.getMonth() + 1, now.getDate(),
      now.getHours(), now.getMinutes(), now.getSeconds(),
    );
  }

  // ---------- sheet management ----------
  sheetNames() {
    return [...this.sheets.values()].map((s) => s.name);
  }
  getSheet(name = this.activeSheet) {
    const sheet = this.sheets.get(String(name).toLowerCase());
    if (!sheet) throw new Error(`No such sheet: ${name}`);
    return sheet;
  }
  hasSheet(name) {
    return this.sheets.has(String(name).toLowerCase());
  }
  addSheet(name, { skipHistory = false } = {}) {
    if (!isValidSheetName(name)) throw new Error(`Invalid sheet name: ${name}`);
    if (this.hasSheet(name)) throw new Error(`Sheet already exists: ${name}`);
    const create = () => {
      const sheet = new Sheet(String(name).trim());
      this.sheets.set(sheet.name.toLowerCase(), sheet);
      if (!this.activeSheet) this.activeSheet = sheet.name;
      this.emit("sheetAdded", { sheet: sheet.name });
      return sheet;
    };
    return skipHistory ? create() : this._mutate(`Add sheet ${name}`, create);
  }
  removeSheet(name) {
    const sheet = this.getSheet(name);
    if (this.sheets.size === 1) throw new Error("Cannot remove the last sheet");
    return this._mutate(`Remove sheet ${sheet.name}`, () => {
      this.sheets.delete(sheet.name.toLowerCase());
      if (this.activeSheet === sheet.name) {
        this.activeSheet = this.sheetNames()[0];
      }
      // Formulas pointing at the removed sheet become #REF!.
      for (const other of this.sheets.values()) {
        for (const [key, cell] of other.cells) {
          if (cell.ast) {
            cell.ast = replaceSheetRefsWithRefError(cell.ast, sheet.name, other.name);
            cell.raw = "=" + astToFormula(cell.ast);
            this._pendingChanged.add(cellKey(other.name, ...key.split(",").map(Number)));
          }
        }
      }
      for (const [key, def] of this.namedRanges) {
        if (def.sheet && def.sheet.toLowerCase() === sheet.name.toLowerCase()) {
          this.namedRanges.delete(key);
        }
      }
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
      this.emit("sheetRemoved", { sheet: sheet.name });
    });
  }
  renameSheet(oldName, newName) {
    const sheet = this.getSheet(oldName);
    if (!isValidSheetName(newName)) throw new Error(`Invalid sheet name: ${newName}`);
    if (this.hasSheet(newName) && newName.toLowerCase() !== sheet.name.toLowerCase()) {
      throw new Error(`Sheet already exists: ${newName}`);
    }
    return this._mutate(`Rename sheet ${sheet.name}`, () => {
      const previous = sheet.name;
      sheet.name = String(newName).trim();
      // Re-key the map in place so sheet order is preserved.
      const entries = [...this.sheets.entries()];
      this.sheets.clear();
      for (const [key, value] of entries) {
        const newKey = value === sheet ? sheet.name.toLowerCase() : key;
        this.sheets.set(newKey, value);
      }
      if (this.activeSheet === previous) this.activeSheet = sheet.name;
      for (const other of this.sheets.values()) {
        for (const cell of other.cells.values()) {
          if (cell.ast) {
            cell.ast = renameSheetInAst(cell.ast, previous, sheet.name);
            cell.raw = "=" + astToFormula(cell.ast);
          }
        }
      }
      for (const def of this.namedRanges.values()) {
        if (def.sheet && def.sheet.toLowerCase() === previous.toLowerCase()) {
          def.sheet = sheet.name;
        }
        if (def.scope && def.scope.toLowerCase() === previous.toLowerCase()) {
          def.scope = sheet.name;
        }
      }
      this._rebuildAllDeps();
      this.emit("sheetRenamed", { from: previous, to: sheet.name });
      return sheet;
    });
  }
  setActiveSheet(name) {
    this.activeSheet = this.getSheet(name).name;
    return this.activeSheet;
  }
  duplicateSheet(name, newName = null) {
    const source = this.getSheet(name);
    let targetName = newName;
    if (!targetName) {
      let n = 2;
      targetName = `${source.name} (${n})`;
      while (this.hasSheet(targetName)) targetName = `${source.name} (${++n})`;
    }
    return this._mutate(`Duplicate sheet ${source.name}`, () => {
      const copy = new Sheet(targetName);
      for (const [key, cell] of source.cells) {
        copy.cells.set(key, cloneCell(cell));
      }
      copy.merged = source.merged.map((r) => ({ ...r }));
      copy.conditionalFormats = structuredCloneSafe(source.conditionalFormats);
      copy.validations = structuredCloneSafe(source.validations);
      copy.columnWidths = new Map(source.columnWidths);
      copy.rowHeights = new Map(source.rowHeights);
      copy.hiddenRows = new Set(source.hiddenRows);
      copy.hiddenCols = new Set(source.hiddenCols);
      copy.freeze = source.freeze ? { ...source.freeze } : null;
      copy.tabColor = source.tabColor;
      this.sheets.set(targetName.toLowerCase(), copy);
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
      return copy;
    });
  }

  // ---------- mutation / history plumbing ----------
  _mutate(label, fn) {
    if (this._mutateDepth > 0 || this._restoring) return fn();
    const before = this._serializeState();
    this._mutateDepth++;
    this._pendingChanged = new Set();
    let result;
    try {
      result = fn();
    } catch (err) {
      this._mutateDepth--;
      this._restoreState(before);
      throw err;
    }
    this._mutateDepth--;
    const changed = [...this._pendingChanged];
    if (changed.includes("__all__")) this.recalcAll();
    else if (changed.length > 0) this.recalc(changed);
    const after = this._serializeState();
    if (after !== before) {
      this.undoStack.push({ label, before, after });
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
      this.redoStack = [];
    }
    return result;
  }
  beginTransaction(label = "Transaction") {
    // Transactions are snapshot based: collect the pre-state now and let
    // commitTransaction push one history entry.
    if (this._transaction) throw new Error("Transaction already open");
    this._transaction = { label, before: this._serializeState() };
  }
  commitTransaction() {
    if (!this._transaction) throw new Error("No open transaction");
    const { label, before } = this._transaction;
    this._transaction = null;
    this.recalcAll();
    const after = this._serializeState();
    if (after !== before) {
      this.undoStack.push({ label, before, after });
      this.redoStack = [];
    }
  }
  rollbackTransaction() {
    if (!this._transaction) throw new Error("No open transaction");
    const { before } = this._transaction;
    this._transaction = null;
    this._restoreState(before);
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack.push(entry);
    this._restoreState(entry.before);
    this.emit("undo", { label: entry.label });
    return true;
  }
  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push(entry);
    this._restoreState(entry.after);
    this.emit("redo", { label: entry.label });
    return true;
  }
  historyLabels() {
    return this.undoStack.map((e) => e.label);
  }

  // ---------- cell access ----------
  _resolveSheetAndAddress(sheetName, address) {
    let sheet = sheetName;
    let addrText = address;
    if (address === undefined) {
      addrText = sheetName;
      sheet = this.activeSheet;
    }
    const parsed = parseAddress(addrText);
    if (parsed.sheet) sheet = parsed.sheet;
    return { sheet: this.getSheet(sheet), col: parsed.col, row: parsed.row };
  }
  _resolveSheetAndRange(sheetName, rangeText) {
    let sheet = sheetName;
    let text = rangeText;
    if (rangeText === undefined) {
      text = sheetName;
      sheet = this.activeSheet;
    }
    const range = parseRange(text);
    if (range.sheet) sheet = range.sheet;
    return { sheet: this.getSheet(sheet), range };
  }

  getValue(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._valueAt(sheet, col, row);
  }
  _valueAt(sheet, col, row) {
    const cell = sheet.getCellRecord(col, row);
    if (cell && cell.raw !== null && cell.raw !== undefined) return cell.value ?? null;
    const spilled = sheet.spill.get(sheet.key(col, row));
    if (spilled) return spilled.value;
    if (cell) return cell.value ?? null;
    return null;
  }
  getCell(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    const cell = sheet.getCellRecord(col, row);
    const spilled = sheet.spill.get(sheet.key(col, row));
    const merge = sheet.merged.find((r) => rangeContains(r, col, row));
    return {
      sheet: sheet.name,
      address: addressOf(col, row),
      col,
      row,
      value: this._valueAt(sheet, col, row),
      raw: cell?.raw ?? null,
      formula: cell?.ast ? "=" + astToFormula(cell.ast) : null,
      style: cell?.style ? { ...cell.style } : {},
      format: cell?.format ?? null,
      comment: cell?.comment ?? null,
      spilled: Boolean(spilled && (!cell || cell.raw === null)),
      spillAnchor: spilled ? addressOf(...parseCellKey(spilled.anchorKey).col !== undefined
        ? [parseCellKey(spilled.anchorKey).col, parseCellKey(spilled.anchorKey).row] : []) : null,
      arrayFormula: Boolean(cell?.arrayRange),
      merged: Boolean(merge),
      mergeRange: merge ? formatRange(merge) : null,
    };
  }
  getDisplayValue(sheetName, address) {
    const info = this.getCell(sheetName, address);
    const value = info.value;
    if (isError(value)) return value.code;
    if (value === null || value === undefined) return "";
    if (typeof value === "number" && info.format) {
      const formatted = formatNumber(value, info.format);
      return isError(formatted) ? formatted.code : formatted;
    }
    const text = toText(value);
    return isError(text) ? text.code : text;
  }
  getRangeValues(sheetName, rangeText, { formulas = false } = {}) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    const grid = [];
    for (let row = range.r1; row <= range.r2; row++) {
      const line = [];
      for (let col = range.c1; col <= range.c2; col++) {
        if (formulas) {
          const cell = sheet.getCellRecord(col, row);
          line.push(cell?.ast ? "=" + astToFormula(cell.ast) : cell?.raw ?? null);
        } else {
          line.push(this._valueAt(sheet, col, row));
        }
      }
      grid.push(line);
    }
    return grid;
  }

  setCell(sheetName, address, input, opts = {}) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._mutate(`Set ${sheet.name}!${addressOf(col, row)}`, () =>
      this._setCellInternal(sheet, col, row, input, opts));
  }

  _setCellInternal(sheet, col, row, input, opts = {}) {
    const key = sheet.key(col, row);
    const merge = sheet.merged.find((r) => rangeContains(r, col, row));
    if (merge && (merge.c1 !== col || merge.r1 !== row)) {
      throw new Error(`Cell ${addressOf(col, row)} is inside merged range ${formatRange(merge)}`);
    }
    const existing = sheet.getCellRecord(col, row);
    const cell = existing ?? {
      raw: null, value: null, ast: null, style: {}, format: null,
      comment: null, arrayRange: null,
    };
    // Clearing an array-formula anchor clears its whole spill footprint.
    const previousSpillAnchor = sheet.spill.get(key)?.anchorKey;
    let raw = null;
    let ast = null;
    let value = null;
    let inferredFormat = null;
    if (input === null || input === undefined || input === "") {
      raw = null;
      value = null;
    } else if (typeof input === "number" || typeof input === "boolean") {
      raw = input;
      value = input;
    } else if (input instanceof Date) {
      value = dateToSerial(input);
      raw = value;
      inferredFormat = "yyyy-mm-dd hh:nn:ss";
    } else if (isError(input)) {
      raw = input.code;
      value = input;
    } else if (typeof input === "string") {
      if (input.startsWith("=") && input.length > 1 && !opts.asText) {
        ast = parseFormula(input); // throws FormulaError on bad syntax
        raw = "=" + astToFormula(ast);
        value = null; // filled by recalc
      } else if (input.startsWith("'") && !opts.asText) {
        raw = input.slice(1);
        value = raw;
      } else if (opts.asText || opts.infer === false) {
        raw = input;
        value = input;
      } else {
        const inferred = inferValue(input);
        raw = inferred.kind === "text" ? input : inferred.value;
        value = inferred.value;
        inferredFormat = inferred.format;
      }
    } else {
      throw new Error(`Unsupported cell input type: ${typeof input}`);
    }

    if (!ast && raw !== null && !opts.force && this.validationMode !== "off") {
      const check = this._checkValidation(sheet, col, row, value);
      if (!check.valid) {
        if (this.validationMode === "reject") {
          throw new ValidationError(
            check.errorMessage ?? "Value failed data validation",
            { sheet: sheet.name, address: addressOf(col, row), ...check },
          );
        }
        this.lastValidationWarnings = [check];
      }
    }

    cell.raw = raw;
    cell.ast = ast;
    cell.value = value;
    if (opts.format !== undefined) cell.format = opts.format;
    else if (inferredFormat && !cell.format) cell.format = inferredFormat;
    if (opts.style) cell.style = { ...cell.style, ...opts.style };
    if (opts.comment !== undefined) cell.comment = opts.comment;
    if (!opts.keepArrayRange) cell.arrayRange = null;
    if (raw === null && !cell.format && !cell.comment &&
        Object.keys(cell.style).length === 0) {
      sheet.cells.delete(key);
    } else {
      sheet.cells.set(key, cell);
    }
    this._rebuildCellDeps(sheet, col, row);
    const fullKey = cellKey(sheet.name, col, row);
    this._pendingChanged.add(fullKey);
    if (previousSpillAnchor && previousSpillAnchor !== fullKey) {
      this._pendingChanged.add(previousSpillAnchor);
    }
    for (const anchor of this._spillAnchorsAffected(sheet, col, row)) {
      if (anchor !== fullKey) this._pendingChanged.add(anchor);
    }
    // If this cell was spilled into by another anchor, that anchor must
    // re-evaluate (it may now be blocked -> #SPILL!).
    this.emit("cellChanged", { sheet: sheet.name, address: addressOf(col, row), value });
    return this.getCell(sheet.name, addressOf(col, row));
  }

  _spillAnchorsAffected(sheet, col, row) {
    const anchors = [];
    const spilled = sheet.spill.get(sheet.key(col, row));
    if (spilled) anchors.push(spilled.anchorKey);
    for (const [anchorKey, target] of sheet.spillBlocked) {
      if (rangeContains(target, col, row)) anchors.push(anchorKey);
    }
    return anchors;
  }
  setRangeValues(sheetName, address, grid, opts = {}) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._mutate(`Set range at ${sheet.name}!${addressOf(col, row)}`, () => {
      grid.forEach((line, r) => {
        line.forEach((value, c) => {
          this._setCellInternal(sheet, col + c, row + r, value, opts);
        });
      });
    });
  }

  clearCell(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._mutate(`Clear ${sheet.name}!${addressOf(col, row)}`, () => {
      sheet.cells.delete(sheet.key(col, row));
      this._rebuildCellDeps(sheet, col, row);
      this._pendingChanged.add(cellKey(sheet.name, col, row));
      for (const anchor of this._spillAnchorsAffected(sheet, col, row)) {
        this._pendingChanged.add(anchor);
      }
    });
  }
  clearRange(sheetName, rangeText, { keepStyles = false } = {}) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate(`Clear ${sheet.name}!${formatRange(range)}`, () => {
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          const key = sheet.key(col, row);
          const cell = sheet.cells.get(key);
          if (!cell) continue;
          if (keepStyles) {
            cell.raw = null;
            cell.ast = null;
            cell.value = null;
            cell.arrayRange = null;
          } else {
            sheet.cells.delete(key);
          }
          this._rebuildCellDeps(sheet, col, row);
          this._pendingChanged.add(cellKey(sheet.name, col, row));
        }
      }
    });
  }

  setArrayFormula(sheetName, rangeText, formula) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate(`Array formula ${sheet.name}!${formatRange(range)}`, () => {
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          if (col === range.c1 && row === range.r1) continue;
          const existing = sheet.getCellRecord(col, row);
          if (existing && existing.raw !== null) {
            throw new Error(`Array formula target ${addressOf(col, row)} is not empty`);
          }
        }
      }
      this._setCellInternal(sheet, range.c1, range.r1, formula, { keepArrayRange: true });
      const anchor = sheet.getCellRecord(range.c1, range.r1);
      anchor.arrayRange = { ...range };
      this._pendingChanged.add(cellKey(sheet.name, range.c1, range.r1));
      return this.getCell(sheet.name, addressOf(range.c1, range.r1));
    });
  }

  // ---------- dependency graph ----------
  _rebuildAllDeps() {
    this.dependents = new Map();
    this.precedentEdges = new Map();
    this.rangeDeps = [];
    this.volatileCells = new Set();
    for (const sheet of this.sheets.values()) {
      for (const key of sheet.cells.keys()) {
        const [col, row] = key.split(",").map(Number);
        this._rebuildCellDeps(sheet, col, row, true);
      }
    }
  }
  _rebuildCellDeps(sheet, col, row, rebuilding = false) {
    const fullKey = cellKey(sheet.name, col, row);
    if (!rebuilding) {
      for (const precedent of this.precedentEdges.get(fullKey) ?? []) {
        this.dependents.get(precedent)?.delete(fullKey);
      }
      this.rangeDeps = this.rangeDeps.filter((d) => d.dependent !== fullKey);
      this.volatileCells.delete(fullKey);
    }
    const direct = new Set();
    const cell = sheet.getCellRecord(col, row);
    if (cell?.ast) {
      if (astUsesVolatile(cell.ast)) this.volatileCells.add(fullKey);
      const { refs, ranges, names } = collectPrecedents(cell.ast);
      for (const ref of refs) {
        const targetSheet = ref.sheet ?? sheet.name;
        if (this.hasSheet(targetSheet)) {
          direct.add(cellKey(this.getSheet(targetSheet).name, ref.col, ref.row));
        }
      }
      const addRangeDep = (targetSheetName, range) => {
        if (!this.hasSheet(targetSheetName)) return;
        const canonical = this.getSheet(targetSheetName).name;
        const size = (range.c2 - range.c1 + 1) * (range.r2 - range.r1 + 1);
        if (size <= RANGE_DEP_EXPANSION_LIMIT) {
          for (let r = range.r1; r <= range.r2; r++) {
            for (let c = range.c1; c <= range.c2; c++) {
              direct.add(cellKey(canonical, c, r));
            }
          }
        } else {
          this.rangeDeps.push({
            dependent: fullKey, sheet: canonical,
            c1: range.c1, r1: range.r1, c2: range.c2, r2: range.r2,
          });
        }
      };
      for (const rangeNode of ranges) {
        addRangeDep(rangeNode.sheet ?? sheet.name, rangeNode.range);
      }
      for (const nameNode of names) {
        const def = this._findNameDef(nameNode.name, nameNode.sheet ?? sheet.name);
        if (def?.range) addRangeDep(def.sheet, def.range);
        else if (def?.formulaAst) {
          const inner = collectPrecedents(def.formulaAst);
          for (const ref of inner.refs) {
            direct.add(cellKey(ref.sheet ?? def.scope ?? sheet.name, ref.col, ref.row));
          }
          for (const rangeNode of inner.ranges) {
            addRangeDep(rangeNode.sheet ?? def.scope ?? sheet.name, rangeNode.range);
          }
        }
      }
    }
    this.precedentEdges.set(fullKey, direct);
    for (const precedent of direct) {
      if (!this.dependents.has(precedent)) this.dependents.set(precedent, new Set());
      this.dependents.get(precedent).add(fullKey);
    }
  }
  _dependentsOf(fullKey) {
    const out = new Set(this.dependents.get(fullKey) ?? []);
    const { sheet, col, row } = parseCellKey(fullKey);
    for (const dep of this.rangeDeps) {
      if (dep.sheet === sheet && col >= dep.c1 && col <= dep.c2 &&
          row >= dep.r1 && row <= dep.r2) {
        out.add(dep.dependent);
      }
    }
    return out;
  }
  precedentsOf(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    const fullKey = cellKey(sheet.name, col, row);
    return [...(this.precedentEdges.get(fullKey) ?? [])].map((key) => {
      const p = parseCellKey(key);
      return `${p.sheet}!${addressOf(p.col, p.row)}`;
    });
  }
  dependentsOf(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return [...this._dependentsOf(cellKey(sheet.name, col, row))].map((key) => {
      const p = parseCellKey(key);
      return `${p.sheet}!${addressOf(p.col, p.row)}`;
    });
  }

  // Incremental recalculation: dirty closure from changed cells, then
  // topological evaluation; cells in a dependency cycle get #CYCLE!.
  recalc(changedKeys) {
    let pending = new Set(changedKeys.filter((k) => k !== "__all__"));
    let totalEvaluated = 0;
    const allCycles = [];
    for (let pass = 0; pass < 12 && pending.size > 0; pass++) {
      const dirty = new Set();
      const queue = [...pending];
      if (pass === 0) {
        for (const volatileKey of this.volatileCells) queue.push(volatileKey);
      }
      while (queue.length > 0) {
        const key = queue.pop();
        if (dirty.has(key)) continue;
        dirty.add(key);
        for (const dependent of this._dependentsOf(key)) {
          if (!dirty.has(dependent)) queue.push(dependent);
        }
      }
      const formulaKeys = [...dirty].filter((key) => {
        const { sheet, col, row } = parseCellKey(key);
        return this.hasSheet(sheet) && this.getSheet(sheet).getCellRecord(col, row)?.ast;
      });
      const { order, cycles } = topoSort(formulaKeys, (key) =>
        this._formulaPrecedents(key, dirty));
      for (const cycleKey of cycles) {
        const { sheet, col, row } = parseCellKey(cycleKey);
        const cell = this.getSheet(sheet).getCellRecord(col, row);
        if (cell) cell.value = ERR.cycle();
        allCycles.push(cycleKey);
      }
      const spillChanged = new Set();
      for (const key of order) {
        const changedSpill = this._evaluateCell(key);
        totalEvaluated++;
        for (const spillKey of changedSpill) spillChanged.add(spillKey);
      }
      // Dependents of freshly spilled cells may not have been dirty yet.
      pending = new Set([...spillChanged].filter((key) =>
        [...this._dependentsOf(key)].some((d) => !dirty.has(d))));
      this.lastRecalc = {
        evaluated: totalEvaluated,
        dirty: dirty.size,
        cycles: allCycles.map((key) => {
          const p = parseCellKey(key);
          return `${p.sheet}!${addressOf(p.col, p.row)}`;
        }),
      };
    }
    this.emit("recalc", this.lastRecalc);
    return this.lastRecalc;
  }
  recalcAll() {
    const all = [];
    for (const sheet of this.sheets.values()) {
      for (const key of sheet.cells.keys()) {
        const [col, row] = key.split(",").map(Number);
        all.push(cellKey(sheet.name, col, row));
      }
    }
    return this.recalc(all);
  }
  _formulaPrecedents(fullKey, dirtySet) {
    const out = new Set();
    for (const precedent of this.precedentEdges.get(fullKey) ?? []) {
      if (dirtySet.has(precedent)) out.add(precedent);
    }
    // Range precedents: any dirty formula cell inside a depended range.
    for (const dep of this.rangeDeps) {
      if (dep.dependent !== fullKey) continue;
      for (const candidate of dirtySet) {
        const p = parseCellKey(candidate);
        if (p.sheet === dep.sheet && p.col >= dep.c1 && p.col <= dep.c2 &&
            p.row >= dep.r1 && p.row <= dep.r2) {
          out.add(candidate);
        }
      }
    }
    out.delete(fullKey);
    // Self-reference is a cycle of length one; keep it visible.
    const selfDirect = this.precedentEdges.get(fullKey)?.has(fullKey);
    if (selfDirect) out.add(fullKey);
    return out;
  }

  _contextFor(sheet, col, row) {
    return makeContext({
      sheet: sheet.name,
      cell: { col, row },
      nowSerial: () => this.nowSerial(),
      random: this.random,
      resolveCell: (sheetName, c, r) => {
        if (!this.hasSheet(sheetName)) return ERR.ref();
        return this._valueAt(this.getSheet(sheetName), c, r);
      },
      resolveRange: (sheetName, c1, r1, c2, r2) => this._materializeRange(sheetName, c1, r1, c2, r2),
      resolveName: (name, scopeSheet) => this._resolveNameValue(name, scopeSheet),
    });
  }
  _materializeRange(sheetName, c1, r1, c2, r2) {
    if (!this.hasSheet(sheetName)) {
      return new RangeValue([[ERR.ref()]], { sheet: sheetName, c1, r1 });
    }
    const sheet = this.getSheet(sheetName);
    let endCol = c2;
    let endRow = r2;
    if ((endCol - c1 + 1) * (endRow - r1 + 1) > MATERIALIZE_LIMIT) {
      // Whole-column/row ranges clamp to the used extent of the sheet.
      const bounds = sheet.usedBounds();
      if (!bounds) {
        return new RangeValue([[null]], { sheet: sheet.name, c1, r1 });
      }
      endCol = Math.min(endCol, Math.max(bounds.c2, c1));
      endRow = Math.min(endRow, Math.max(bounds.r2, r1));
    }
    const values = [];
    for (let row = r1; row <= endRow; row++) {
      const line = [];
      for (let col = c1; col <= endCol; col++) line.push(this._valueAt(sheet, col, row));
      values.push(line);
    }
    return new RangeValue(values, { sheet: sheet.name, c1, r1 });
  }

  _evaluateCell(fullKey) {
    const { sheet: sheetName, col, row } = parseCellKey(fullKey);
    const sheet = this.getSheet(sheetName);
    const cell = sheet.getCellRecord(col, row);
    if (!cell?.ast) return [];
    const ctx = this._contextFor(sheet, col, row);
    let result;
    try {
      result = evaluate(cell.ast, ctx);
    } catch (err) {
      result = err instanceof FormulaError ? ERR.value() : ERR.calc();
    }
    return this._applyResult(sheet, col, row, cell, result, fullKey);
  }

  // Store an evaluated result, spilling arrays into neighbouring cells.
  // Returns keys of spill cells whose value changed.
  _applyResult(sheet, col, row, cell, result, fullKey) {
    const changedSpill = [];
    const clearOwnSpill = () => {
      for (const [key, entry] of [...sheet.spill.entries()]) {
        if (entry.anchorKey === fullKey) {
          sheet.spill.delete(key);
          const [c, r] = key.split(",").map(Number);
          changedSpill.push(cellKey(sheet.name, c, r));
        }
      }
    };
    if (!isRange(result) || (result.rows === 1 && result.cols === 1 && !cell.arrayRange)) {
      clearOwnSpill();
      sheet.spillBlocked.delete(fullKey);
      cell.value = isRange(result) ? result.get(0, 0) : result;
      return changedSpill;
    }
    const target = cell.arrayRange ?? {
      c1: col, r1: row, c2: col + result.cols - 1, r2: row + result.rows - 1,
    };
    // Blocked spill: a target holds its own content or another spill.
    for (let r = target.r1; r <= target.r2; r++) {
      for (let c = target.c1; c <= target.c2; c++) {
        if (c === col && r === row) continue;
        const occupant = sheet.getCellRecord(c, r);
        const otherSpill = sheet.spill.get(sheet.key(c, r));
        if ((occupant && occupant.raw !== null) ||
            (otherSpill && otherSpill.anchorKey !== fullKey)) {
          clearOwnSpill();
          sheet.spillBlocked.set(fullKey, { ...target });
          cell.value = ERR.spill();
          return changedSpill;
        }
      }
    }
    clearOwnSpill();
    sheet.spillBlocked.delete(fullKey);
    for (let r = target.r1; r <= target.r2; r++) {
      for (let c = target.c1; c <= target.c2; c++) {
        const value = result.get(r - target.r1, c - target.c1);
        if (c === col && r === row) {
          cell.value = value;
        } else {
          sheet.spill.set(sheet.key(c, r), { anchorKey: fullKey, value });
          changedSpill.push(cellKey(sheet.name, c, r));
        }
      }
    }
    return changedSpill;
  }

  // ---------- named ranges ----------
  defineName(name, refText, { scope = null } = {}) {
    if (!isValidDefinedName(name)) throw new Error(`Invalid defined name: ${name}`);
    return this._mutate(`Define name ${name}`, () => {
      const key = (scope ? `${scope.toLowerCase()}!` : "") + name.toLowerCase();
      let def;
      if (String(refText).startsWith("=")) {
        def = {
          name, scope, sheet: scope,
          formulaAst: parseFormula(refText), refText: String(refText),
        };
      } else {
        const range = parseRange(refText);
        const sheetName = range.sheet ?? scope ?? this.activeSheet;
        if (!this.hasSheet(sheetName)) throw new Error(`No such sheet: ${sheetName}`);
        def = {
          name, scope,
          sheet: this.getSheet(sheetName).name,
          range: { ...range, sheet: this.getSheet(sheetName).name },
          refText: formatRange(range, { sheet: this.getSheet(sheetName).name }),
        };
      }
      this.namedRanges.set(key, def);
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
      return { name: def.name, ref: def.refText, scope: def.scope };
    });
  }
  deleteName(name, { scope = null } = {}) {
    return this._mutate(`Delete name ${name}`, () => {
      const key = (scope ? `${scope.toLowerCase()}!` : "") + name.toLowerCase();
      const existed = this.namedRanges.delete(key);
      if (existed) {
        this._rebuildAllDeps();
        this._pendingChanged.add("__all__");
      }
      return existed;
    });
  }
  listNames() {
    return [...this.namedRanges.values()].map((def) => ({
      name: def.name, ref: def.refText, scope: def.scope,
    }));
  }
  _findNameDef(name, scopeSheet = null) {
    if (scopeSheet) {
      const scoped = this.namedRanges.get(`${scopeSheet.toLowerCase()}!${name.toLowerCase()}`);
      if (scoped) return scoped;
    }
    return this.namedRanges.get(name.toLowerCase()) ?? null;
  }
  _resolveNameValue(name, scopeSheet) {
    const def = this._findNameDef(name, scopeSheet);
    if (!def) return ERR.name();
    if (def.formulaAst) {
      const sheet = this.getSheet(def.scope ?? scopeSheet ?? this.activeSheet);
      return evaluate(def.formulaAst, this._contextFor(sheet, 1, 1));
    }
    const r = def.range;
    if (r.c1 === r.c2 && r.r1 === r.r2) {
      return this._valueAt(this.getSheet(def.sheet), r.c1, r.r1);
    }
    return this._materializeRange(def.sheet, r.c1, r.r1, r.c2, r.r2);
  }
  getNameValue(name, scopeSheet = null) {
    return this._resolveNameValue(name, scopeSheet ?? this.activeSheet);
  }

  // ---------- copy / fill ----------
  copyRange(srcSheetName, srcRangeText, dstSheetName, dstAddress, opts = {}) {
    const src = this._resolveSheetAndRange(srcSheetName, srcRangeText);
    const dst = this._resolveSheetAndAddress(dstSheetName, dstAddress);
    return this._mutate("Copy range", () => {
      const height = src.range.r2 - src.range.r1 + 1;
      const width = src.range.c2 - src.range.c1 + 1;
      const snapshot = [];
      for (let r = 0; r < height; r++) {
        const line = [];
        for (let c = 0; c < width; c++) {
          const cell = src.sheet.getCellRecord(src.range.c1 + c, src.range.r1 + r);
          line.push(cell ? cloneCell(cell) : null);
        }
        snapshot.push(line);
      }
      const outH = opts.transpose ? width : height;
      const outW = opts.transpose ? height : width;
      for (let r = 0; r < outH; r++) {
        for (let c = 0; c < outW; c++) {
          const sourceCell = opts.transpose ? snapshot[c][r] : snapshot[r][c];
          const targetCol = dst.col + c;
          const targetRow = dst.row + r;
          if (!sourceCell || sourceCell.raw === null) {
            if (!opts.skipBlanks) {
              this._setCellInternal(dst.sheet, targetCol, targetRow, null);
            }
            continue;
          }
          if (opts.valuesOnly || !sourceCell.ast) {
            this._setCellInternal(dst.sheet, targetCol, targetRow,
              sourceCell.value, { format: sourceCell.format, style: sourceCell.style });
          } else {
            const srcCol = src.range.c1 + (opts.transpose ? r : c);
            const srcRow = src.range.r1 + (opts.transpose ? c : r);
            const shifted = shiftAstRefs(
              sourceCell.ast, targetCol - srcCol, targetRow - srcRow,
              { fromSheet: src.sheet.name },
            );
            this._setCellInternal(dst.sheet, targetCol, targetRow,
              "=" + astToFormula(shifted),
              { format: sourceCell.format, style: sourceCell.style });
          }
        }
      }
    });
  }

  // Autofill: extend a source block into a destination block, detecting
  // arithmetic/date/text series and shifting formulas.
  autofill(sheetName, srcRangeText, dstRangeText) {
    const { sheet, range: src } = this._resolveSheetAndRange(sheetName, srcRangeText);
    const dst = parseRange(dstRangeText);
    return this._mutate("Autofill", () => {
      const vertical = dst.r2 - dst.r1 >= dst.c2 - dst.c1;
      const srcH = src.r2 - src.r1 + 1;
      const srcW = src.c2 - src.c1 + 1;
      if (vertical) {
        for (let c = 0; c < srcW; c++) {
          const column = [];
          for (let r = 0; r < srcH; r++) {
            column.push(sheet.getCellRecord(src.c1 + c, src.r1 + r));
          }
          const series = detectSeries(column.map((cell) => cell?.value ?? null));
          for (let row = dst.r1; row <= dst.r2; row++) {
            if (row >= src.r1 && row <= src.r2) continue;
            const stepIndex = row - src.r1;
            this._fillOne(sheet, src.c1 + c, row, column, series, stepIndex, 0, row - src.r1);
          }
        }
      } else {
        for (let r = 0; r < srcH; r++) {
          const line = [];
          for (let c = 0; c < srcW; c++) {
            line.push(sheet.getCellRecord(src.c1 + c, src.r1 + r));
          }
          const series = detectSeries(line.map((cell) => cell?.value ?? null));
          for (let col = dst.c1; col <= dst.c2; col++) {
            if (col >= src.c1 && col <= src.c2) continue;
            const stepIndex = col - src.c1;
            this._fillOne(sheet, col, src.r1 + r, line, series, stepIndex, col - src.c1, 0);
          }
        }
      }
    });
  }
  _fillOne(sheet, col, row, sourceCells, series, stepIndex, dCol, dRow) {
    const template = sourceCells[((stepIndex % sourceCells.length) + sourceCells.length) % sourceCells.length];
    if (template?.ast) {
      const shifted = shiftAstRefs(template.ast, dCol, dRow, { fromSheet: sheet.name });
      this._setCellInternal(sheet, col, row, "=" + astToFormula(shifted),
        { format: template.format, style: template.style });
      return;
    }
    if (series) {
      const value = seriesValueAt(series, stepIndex);
      this._setCellInternal(sheet, col, row, value,
        { format: template?.format ?? series.format ?? null, style: template?.style });
      return;
    }
    this._setCellInternal(sheet, col, row, template?.value ?? null,
      { format: template?.format ?? null, style: template?.style });
  }
  fillDown(sheetName, rangeText) {
    const { range } = this._resolveSheetAndRange(sheetName, rangeText);
    const src = formatRange({ ...range, r2: range.r1 });
    return this.autofill(sheetName, src, rangeText);
  }
  fillRight(sheetName, rangeText) {
    const { range } = this._resolveSheetAndRange(sheetName, rangeText);
    const src = formatRange({ ...range, c2: range.c1 });
    return this.autofill(sheetName, src, rangeText);
  }

  // ---------- structural edits ----------
  insertRows(sheetName, atRow, count = 1) {
    return this._insertDelete(sheetName, "row", atRow, count);
  }
  deleteRows(sheetName, atRow, count = 1) {
    return this._insertDelete(sheetName, "row", atRow, -count);
  }
  insertCols(sheetName, atCol, count = 1) {
    const col = typeof atCol === "string" ? parseAddress(atCol + "1").col : atCol;
    return this._insertDelete(sheetName, "col", col, count);
  }
  deleteCols(sheetName, atCol, count = 1) {
    const col = typeof atCol === "string" ? parseAddress(atCol + "1").col : atCol;
    return this._insertDelete(sheetName, "col", col, -count);
  }
  _insertDelete(sheetName, axis, index, delta) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    const label = delta > 0
      ? `Insert ${axis}s at ${index}` : `Delete ${axis}s at ${index}`;
    return this._mutate(label, () => {
      const moveCoordinate = (value) => {
        if (delta > 0) return value >= index ? value + delta : value;
        if (value < index) return value;
        if (value >= index - delta) return value + delta;
        return null;
      };
      const newCells = new Map();
      for (const [key, cell] of sheet.cells) {
        const [col, row] = key.split(",").map(Number);
        const moved = moveCoordinate(axis === "row" ? row : col);
        if (moved === null) continue;
        const newCol = axis === "col" ? moved : col;
        const newRow = axis === "row" ? moved : row;
        if (cell.arrayRange) {
          cell.arrayRange = adjustRangeForInsertDelete(cell.arrayRange, axis, index, delta);
        }
        newCells.set(sheet.key(newCol, newRow), cell);
      }
      sheet.cells = newCells;
      sheet.spill.clear();
      sheet.spillBlocked.clear();
      const shiftSet = (set) => {
        const out = new Set();
        for (const value of set) {
          const moved = moveCoordinate(value);
          if (moved !== null) out.add(moved);
        }
        return out;
      };
      const shiftMap = (map) => {
        const out = new Map();
        for (const [key, value] of map) {
          const moved = moveCoordinate(key);
          if (moved !== null) out.set(moved, value);
        }
        return out;
      };
      if (axis === "row") {
        sheet.hiddenRows = shiftSet(sheet.hiddenRows);
        sheet.rowHeights = shiftMap(sheet.rowHeights);
      } else {
        sheet.hiddenCols = shiftSet(sheet.hiddenCols);
        sheet.columnWidths = shiftMap(sheet.columnWidths);
      }
      sheet.merged = sheet.merged
        .map((r) => adjustRangeForInsertDelete(r, axis, index, delta))
        .filter(Boolean);
      for (const entry of [...sheet.conditionalFormats, ...sheet.validations]) {
        entry.range = adjustRangeForInsertDelete(entry.range, axis, index, delta);
      }
      sheet.conditionalFormats = sheet.conditionalFormats.filter((e) => e.range);
      sheet.validations = sheet.validations.filter((e) => e.range);
      if (sheet.autoFilter) {
        sheet.autoFilter.range =
          adjustRangeForInsertDelete(sheet.autoFilter.range, axis, index, delta);
        if (!sheet.autoFilter.range) sheet.autoFilter = null;
      }
      if (sheet.freeze) {
        const value = axis === "row" ? sheet.freeze.row : sheet.freeze.col;
        const moved = moveCoordinate(value);
        if (moved !== null) {
          if (axis === "row") sheet.freeze.row = moved;
          else sheet.freeze.col = moved;
        }
      }
      // Rewrite every formula in the workbook that points at this sheet.
      for (const other of this.sheets.values()) {
        for (const cell of other.cells.values()) {
          if (cell.ast) {
            cell.ast = adjustAstForInsertDelete(
              cell.ast, sheet.name, axis, index, delta, other.name);
            cell.raw = "=" + astToFormula(cell.ast);
          }
        }
      }
      for (const [key, def] of this.namedRanges) {
        if (def.range && def.sheet === sheet.name) {
          const adjusted = adjustRangeForInsertDelete(def.range, axis, index, delta);
          if (!adjusted) this.namedRanges.delete(key);
          else {
            def.range = adjusted;
            def.refText = formatRange(adjusted, { sheet: def.sheet });
          }
        }
      }
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
    });
  }

  // ---------- merge / style / dimensions ----------
  mergeCells(sheetName, rangeText) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Merge cells", () => {
      for (const existing of sheet.merged) {
        if (rangesOverlap(existing, range)) {
          throw new Error(`Range overlaps existing merge ${formatRange(existing)}`);
        }
      }
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          if (col === range.c1 && row === range.r1) continue;
          const cell = sheet.getCellRecord(col, row);
          if (cell && cell.raw !== null) {
            this._setCellInternal(sheet, col, row, null);
          }
        }
      }
      sheet.merged.push({ ...range });
      this._pendingChanged.add(cellKey(sheet.name, range.c1, range.r1));
    });
  }
  unmergeCells(sheetName, rangeText) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Unmerge cells", () => {
      sheet.merged = sheet.merged.filter((r) => !rangesOverlap(r, range));
    });
  }
  setStyle(sheetName, rangeText, style) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Set style", () => {
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          const key = sheet.key(col, row);
          let cell = sheet.cells.get(key);
          if (!cell) {
            cell = { raw: null, value: null, ast: null, style: {}, format: null, comment: null, arrayRange: null };
            sheet.cells.set(key, cell);
          }
          cell.style = { ...cell.style, ...style };
        }
      }
    });
  }
  setNumberFormat(sheetName, rangeText, format) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Set number format", () => {
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          const key = sheet.key(col, row);
          let cell = sheet.cells.get(key);
          if (!cell) {
            cell = { raw: null, value: null, ast: null, style: {}, format: null, comment: null, arrayRange: null };
            sheet.cells.set(key, cell);
          }
          cell.format = format;
        }
      }
    });
  }
  setComment(sheetName, address, comment) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._mutate("Set comment", () => {
      const key = sheet.key(col, row);
      let cell = sheet.cells.get(key);
      if (!cell) {
        cell = { raw: null, value: null, ast: null, style: {}, format: null, comment: null, arrayRange: null };
        sheet.cells.set(key, cell);
      }
      cell.comment = comment;
    });
  }
  freezePanes(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    return this._mutate("Freeze panes", () => {
      sheet.freeze = col === 1 && row === 1 ? null : { col, row };
    });
  }
  setColumnWidth(sheetName, col, width) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    const colNum = typeof col === "string" ? parseAddress(col + "1").col : col;
    return this._mutate("Set column width", () => sheet.columnWidths.set(colNum, width));
  }
  setRowHeight(sheetName, row, height) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    return this._mutate("Set row height", () => sheet.rowHeights.set(row, height));
  }
  hideRows(sheetName, rows, hidden = true) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    return this._mutate(hidden ? "Hide rows" : "Show rows", () => {
      for (const row of [].concat(rows)) {
        if (hidden) sheet.hiddenRows.add(row);
        else sheet.hiddenRows.delete(row);
      }
    });
  }
  hideCols(sheetName, cols, hidden = true) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    return this._mutate(hidden ? "Hide columns" : "Show columns", () => {
      for (const col of [].concat(cols)) {
        const colNum = typeof col === "string" ? parseAddress(col + "1").col : col;
        if (hidden) sheet.hiddenCols.add(colNum);
        else sheet.hiddenCols.delete(colNum);
      }
    });
  }
  usedRange(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    const bounds = sheet.usedBounds();
    return bounds ? formatRange({ ...bounds, sheet: sheet.name }) : null;
  }
  cellCount(sheetName = this.activeSheet) {
    return this.getSheet(sheetName).cells.size;
  }

  // ---------- sort / filter / pivot ----------
  sortRange(sheetName, rangeText, keys, { hasHeader = false } = {}) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Sort range", () => {
      const firstDataRow = hasHeader ? range.r1 + 1 : range.r1;
      const width = range.c2 - range.c1 + 1;
      const grid = [];
      const records = [];
      for (let row = firstDataRow; row <= range.r2; row++) {
        const values = [];
        const cells = [];
        for (let col = range.c1; col <= range.c2; col++) {
          values.push(this._valueAt(sheet, col, row));
          const cell = sheet.getCellRecord(col, row);
          cells.push(cell ? cloneCell(cell) : null);
        }
        grid.push(values);
        records.push(cells);
      }
      const normalizedKeys = keys.map((key) => {
        let colIndex;
        if (typeof key.col === "string") colIndex = parseAddress(key.col + "1").col - range.c1;
        else if (key.col >= range.c1) colIndex = key.col - range.c1;
        else colIndex = key.col;
        return { col: colIndex, descending: key.descending ?? false, caseSensitive: key.caseSensitive };
      });
      const order = computeSortOrder(grid, normalizedKeys);
      order.forEach((sourceIndex, targetIndex) => {
        const targetRow = firstDataRow + targetIndex;
        const sourceRow = firstDataRow + sourceIndex;
        for (let c = 0; c < width; c++) {
          const col = range.c1 + c;
          const record = records[sourceIndex][c];
          const key = sheet.key(col, targetRow);
          if (!record) {
            sheet.cells.delete(key);
          } else {
            if (record.ast && sourceRow !== targetRow) {
              record.ast = shiftAstRefs(record.ast, 0, targetRow - sourceRow,
                { fromSheet: sheet.name });
              record.raw = "=" + astToFormula(record.ast);
            }
            sheet.cells.set(key, record);
          }
          this._pendingChanged.add(cellKey(sheet.name, col, targetRow));
        }
      });
      sheet.spill.clear();
      sheet.spillBlocked.clear();
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
      return order;
    });
  }

  setAutoFilter(sheetName, rangeText, criteria = []) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Set auto filter", () => {
      const normalized = criteria.map((criterion) => {
        let colIndex;
        if (typeof criterion.col === "string") {
          colIndex = parseAddress(criterion.col + "1").col - range.c1;
        } else if (criterion.col >= range.c1) colIndex = criterion.col - range.c1;
        else colIndex = criterion.col;
        return { ...criterion, col: colIndex };
      });
      sheet.autoFilter = { range: { ...range }, criteria: normalized };
      this._applyAutoFilter(sheet);
      return this.getVisibleRows(sheet.name);
    });
  }
  _applyAutoFilter(sheet) {
    if (!sheet.autoFilter) return;
    const { range, criteria } = sheet.autoFilter;
    for (let row = range.r1 + 1; row <= range.r2; row++) {
      const values = [];
      for (let col = range.c1; col <= range.c2; col++) {
        values.push(this._valueAt(sheet, col, row));
      }
      if (rowMatchesCriteria(values, criteria)) sheet.hiddenRows.delete(row);
      else sheet.hiddenRows.add(row);
    }
  }
  clearAutoFilter(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    return this._mutate("Clear auto filter", () => {
      if (sheet.autoFilter) {
        for (let row = sheet.autoFilter.range.r1 + 1; row <= sheet.autoFilter.range.r2; row++) {
          sheet.hiddenRows.delete(row);
        }
        sheet.autoFilter = null;
      }
    });
  }
  getVisibleRows(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    const bounds = sheet.usedBounds();
    if (!bounds) return [];
    const rows = [];
    for (let row = bounds.r1; row <= bounds.r2; row++) {
      if (!sheet.hiddenRows.has(row)) rows.push(row);
    }
    return rows;
  }
  filterRows(sheetName, rangeText, criteria, { hasHeader = true } = {}) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    const normalized = criteria.map((criterion) => {
      let colIndex;
      if (typeof criterion.col === "string") {
        colIndex = parseAddress(criterion.col + "1").col - range.c1;
      } else if (criterion.col >= range.c1) colIndex = criterion.col - range.c1;
      else colIndex = criterion.col;
      return { ...criterion, col: colIndex };
    });
    const matches = [];
    const firstRow = hasHeader ? range.r1 + 1 : range.r1;
    for (let row = firstRow; row <= range.r2; row++) {
      const values = [];
      for (let col = range.c1; col <= range.c2; col++) {
        values.push(this._valueAt(sheet, col, row));
      }
      if (rowMatchesCriteria(values, normalized)) matches.push(row);
    }
    return matches;
  }

  pivot(sheetName, rangeText, options = {}) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    const grid = this.getRangeValues(sheet.name, formatRange(range));
    const hasHeader = options.hasHeader !== false;
    const headers = hasHeader ? grid[0].map((v) => String(v ?? "")) : null;
    const data = hasHeader ? grid.slice(1) : grid;
    const resolveCol = (ref) => {
      if (typeof ref === "number") return ref;
      const byHeader = headers ? headers.indexOf(ref) : -1;
      if (byHeader >= 0) return byHeader;
      return parseAddress(ref + "1").col - range.c1;
    };
    const result = pivotTable(data, {
      rows: (options.rows ?? []).map(resolveCol),
      cols: (options.cols ?? []).map(resolveCol),
      values: (options.values ?? [{ col: 0, agg: "count" }]).map((spec) => ({
        col: resolveCol(spec.col),
        agg: spec.agg ?? "sum",
        label: spec.label ?? `${spec.agg ?? "sum"} of ${headers?.[resolveCol(spec.col)] ?? spec.col}`,
      })),
      filters: (options.filters ?? []).map((f) => ({ ...f, col: resolveCol(f.col) })),
      grandTotals: options.grandTotals !== false,
    });
    // Replace generic row header names with real field names.
    if (headers) {
      (options.rows ?? []).forEach((ref, i) => {
        result.headers[i] = typeof ref === "string" ? ref : headers[resolveCol(ref)];
      });
    }
    return result;
  }
  writePivot(sheetName, targetAddress, pivotResult) {
    const grid = pivotToGrid(pivotResult);
    this.setRangeValues(sheetName, targetAddress, grid, { infer: false });
    return grid;
  }

  // ---------- conditional formatting ----------
  addConditionalFormat(sheetName, rangeText, rule) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Add conditional format", () => {
      const entry = { range: { ...range }, rule: { ...rule } };
      sheet.conditionalFormats.push(entry);
      return entry;
    });
  }
  removeConditionalFormats(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    return this._mutate("Clear conditional formats", () => {
      const count = sheet.conditionalFormats.length;
      sheet.conditionalFormats = [];
      return count;
    });
  }
  listConditionalFormats(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    return sheet.conditionalFormats.map((entry) => ({
      range: formatRange(entry.range), rule: { ...entry.rule },
    }));
  }
  // Returns Map<"A1", style> for every cell a rule paints.
  evaluateConditionalFormats(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    const result = new Map();
    for (const entry of sheet.conditionalFormats) {
      const { range, rule } = entry;
      const grid = [];
      for (let row = range.r1; row <= range.r2; row++) {
        const line = [];
        for (let col = range.c1; col <= range.c2; col++) {
          line.push(this._valueAt(sheet, col, row));
        }
        grid.push(line);
      }
      const evaluateFormulaCell = rule.type === "formula"
        ? (formula, r, c) => {
            const ast = parseFormula(formula.startsWith("=") ? formula : "=" + formula);
            const shifted = shiftAstRefs(ast, c, r, { fromSheet: sheet.name });
            const value = evaluate(shifted,
              this._contextFor(sheet, range.c1 + c, range.r1 + r));
            return isRange(value) ? value.get(0, 0) : value;
          }
        : null;
      const painted = evaluateCfGrid(grid, [rule], evaluateFormulaCell);
      for (const [key, style] of painted) {
        const [r, c] = key.split(",").map(Number);
        const address = addressOf(range.c1 + c, range.r1 + r);
        result.set(address, { ...(result.get(address) ?? {}), ...style });
      }
    }
    return result;
  }

  // ---------- data validation ----------
  addValidation(sheetName, rangeText, rule) {
    const { sheet, range } = this._resolveSheetAndRange(sheetName, rangeText);
    return this._mutate("Add data validation", () => {
      const entry = { range: { ...range }, rule: { ...rule } };
      sheet.validations.push(entry);
      return entry;
    });
  }
  listValidations(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    return sheet.validations.map((entry) => ({
      range: formatRange(entry.range), rule: { ...entry.rule },
    }));
  }
  removeValidations(sheetName = this.activeSheet) {
    const sheet = this.getSheet(sheetName);
    return this._mutate("Clear data validation", () => {
      const count = sheet.validations.length;
      sheet.validations = [];
      return count;
    });
  }
  _checkValidation(sheet, col, row, value) {
    for (const entry of sheet.validations) {
      if (!rangeContains(entry.range, col, row)) continue;
      const evaluateCustom = entry.rule.type === "custom"
        ? (formula) => {
            const ast = parseFormula(formula.startsWith("=") ? formula : "=" + formula);
            const shifted = shiftAstRefs(
              ast, col - entry.range.c1, row - entry.range.r1, { fromSheet: sheet.name });
            const outcome = evaluate(shifted, this._contextFor(sheet, col, row));
            return isRange(outcome) ? outcome.get(0, 0) : outcome;
          }
        : null;
      const result = validateValue(value, entry.rule, evaluateCustom);
      if (!result.valid) return result;
    }
    return { valid: true, errors: [] };
  }
  validateCell(sheetName, address, value = undefined) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    const candidate = value === undefined ? this._valueAt(sheet, col, row) : value;
    return this._checkValidation(sheet, col, row, candidate);
  }
  validationPrompt(sheetName, address) {
    const { sheet, col, row } = this._resolveSheetAndAddress(sheetName, address);
    for (const entry of sheet.validations) {
      if (rangeContains(entry.range, col, row) && entry.rule.prompt) {
        return { title: entry.rule.promptTitle ?? "", prompt: entry.rule.prompt };
      }
    }
    return null;
  }

  // ---------- CSV ----------
  importCSV(sheetName, text, { at = "A1", delimiter = null, keepFormulas = true, clearFirst = false } = {}) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    const { col, row } = parseAddress(at);
    const rows = parseCSV(text, { delimiter });
    const typed = typedRows(rows, { keepFormulas });
    return this._mutate("Import CSV", () => {
      if (clearFirst) {
        sheet.cells.clear();
        sheet.spill.clear();
      sheet.spillBlocked.clear();
      }
      typed.forEach((line, r) => {
        line.forEach((entry, c) => {
          if (entry.kind === "empty") return;
          this._setCellInternal(sheet, col + c, row + r, entry.value,
            { infer: entry.kind !== "text", format: entry.format ?? undefined, force: true });
        });
      });
      this._rebuildAllDeps();
      this._pendingChanged.add("__all__");
      return { rows: rows.length, cols: Math.max(0, ...rows.map((r) => r.length)) };
    });
  }
  exportCSV(sheetName, { range = null, formulas = false, delimiter = "," } = {}) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    let bounds;
    if (range) {
      const parsed = parseRange(range);
      bounds = parsed;
    } else {
      bounds = sheet.usedBounds() ?? { c1: 1, r1: 1, c2: 1, r2: 1 };
    }
    const grid = [];
    for (let row = bounds.r1; row <= bounds.r2; row++) {
      const line = [];
      for (let col = bounds.c1; col <= bounds.c2; col++) {
        if (formulas) {
          const cell = sheet.getCellRecord(col, row);
          line.push(cell?.ast ? "=" + astToFormula(cell.ast) : cell?.raw ?? null);
        } else {
          line.push(this._valueAt(sheet, col, row));
        }
      }
      grid.push(line);
    }
    return stringifyCSV(grid, { delimiter });
  }

  // ---------- charts ----------
  addChart(sheetName, spec) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    return this._mutate("Add chart", () => {
      const chart = { id: `chart-${++chartSeq}`, spec: structuredCloneSafe(spec) };
      sheet.charts.push(chart);
      return chart;
    });
  }
  listCharts(sheetName = this.activeSheet) {
    return this.getSheet(sheetName).charts.map((c) => ({ id: c.id, spec: c.spec }));
  }
  removeChart(sheetName, chartId) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    return this._mutate("Remove chart", () => {
      const before = sheet.charts.length;
      sheet.charts = sheet.charts.filter((c) => c.id !== chartId);
      return sheet.charts.length !== before;
    });
  }
  renderChart(sheetName, chartIdOrIndex = 0) {
    const sheet = this.getSheet(sheetName ?? this.activeSheet);
    const chart = typeof chartIdOrIndex === "number"
      ? sheet.charts[chartIdOrIndex]
      : sheet.charts.find((c) => c.id === chartIdOrIndex);
    if (!chart) throw new Error(`No such chart: ${chartIdOrIndex}`);
    return this.renderChartSpec(sheet.name, chart.spec);
  }
  renderChartSpec(sheetName, spec) {
    let resolved = { ...spec };
    if (spec.dataRange) {
      const { sheet, range } = this._resolveSheetAndRange(sheetName, spec.dataRange);
      const grid = this.getRangeValues(sheet.name, formatRange(range));
      const { dataRange, ...rest } = spec;
      resolved = chartSpecFromGrid(grid, rest);
    }
    return renderChart(resolved);
  }

  // ---------- find / replace / goal seek ----------
  findAll(text, { formulas = false, caseSensitive = false } = {}) {
    const needle = caseSensitive ? String(text) : String(text).toLowerCase();
    const hits = [];
    for (const sheet of this.sheets.values()) {
      for (const [key, cell] of sheet.cells) {
        const [col, row] = key.split(",").map(Number);
        const haystack = formulas && cell.ast
          ? "=" + astToFormula(cell.ast)
          : String(this._valueAt(sheet, col, row) ?? "");
        const hay = caseSensitive ? haystack : haystack.toLowerCase();
        if (hay.includes(needle)) {
          hits.push({ sheet: sheet.name, address: addressOf(col, row), value: this._valueAt(sheet, col, row) });
        }
      }
    }
    return hits;
  }
  replaceAll(find, replacement, { inFormulas = false } = {}) {
    return this._mutate("Replace all", () => {
      let count = 0;
      for (const sheet of this.sheets.values()) {
        for (const [key, cell] of [...sheet.cells.entries()]) {
          const [col, row] = key.split(",").map(Number);
          if (cell.ast && inFormulas) {
            const formula = "=" + astToFormula(cell.ast);
            if (formula.includes(find)) {
              this._setCellInternal(sheet, col, row, formula.split(find).join(replacement));
              count++;
            }
          } else if (typeof cell.raw === "string" && !cell.ast && cell.raw.includes(find)) {
            this._setCellInternal(sheet, col, row, cell.raw.split(find).join(replacement),
              { asText: true });
            count++;
          }
        }
      }
      return count;
    });
  }
  goalSeek(sheetName, targetAddress, desiredValue, inputAddress, opts = {}) {
    const target = this._resolveSheetAndAddress(sheetName, targetAddress);
    const input = this._resolveSheetAndAddress(sheetName, inputAddress);
    const original = this._valueAt(input.sheet, input.col, input.row);
    const guess = typeof original === "number" ? original : 0;
    return this._mutate("Goal seek", () => {
      const fn = (x) => {
        this._setCellInternal(input.sheet, input.col, input.row, x, { force: true });
        this.recalc([cellKey(input.sheet.name, input.col, input.row)]);
        const value = this._valueAt(target.sheet, target.col, target.row);
        return typeof value === "number" ? value : NaN;
      };
      const outcome = goalSeek(fn, desiredValue, guess, opts);
      // Leave the sheet at the solution (or restore on failure).
      if (outcome.converged) {
        this._setCellInternal(input.sheet, input.col, input.row, outcome.value, { force: true });
      } else {
        this._setCellInternal(input.sheet, input.col, input.row, original, { force: true });
      }
      this._pendingChanged.add(cellKey(input.sheet.name, input.col, input.row));
      return outcome;
    });
  }

  // ---------- serialization ----------
  _serializeState() {
    return JSON.stringify(this.toJSON());
  }
  _restoreState(serialized) {
    const data = JSON.parse(serialized);
    this._restoring = true;
    try {
      this._loadJSON(data);
    } finally {
      this._restoring = false;
    }
    this._rebuildAllDeps();
    this.recalcAll();
  }
  toJSON() {
    return {
      version: 2,
      activeSheet: this.activeSheet,
      sheets: [...this.sheets.values()].map((sheet) => ({
        name: sheet.name,
        tabColor: sheet.tabColor,
        freeze: sheet.freeze,
        columnWidths: [...sheet.columnWidths.entries()],
        rowHeights: [...sheet.rowHeights.entries()],
        hiddenRows: [...sheet.hiddenRows],
        hiddenCols: [...sheet.hiddenCols],
        merged: sheet.merged.map((r) => formatRange(r)),
        conditionalFormats: sheet.conditionalFormats.map((e) => ({
          range: formatRange(e.range), rule: e.rule,
        })),
        validations: sheet.validations.map((e) => ({
          range: formatRange(e.range), rule: e.rule,
        })),
        autoFilter: sheet.autoFilter
          ? { range: formatRange(sheet.autoFilter.range), criteria: sheet.autoFilter.criteria }
          : null,
        charts: sheet.charts,
        cells: [...sheet.cells.entries()].map(([key, cell]) => {
          const [col, row] = key.split(",").map(Number);
          return {
            address: addressOf(col, row),
            raw: cell.ast ? "=" + astToFormula(cell.ast) : cell.raw,
            style: cell.style,
            format: cell.format,
            comment: cell.comment,
            arrayRange: cell.arrayRange ? formatRange(cell.arrayRange) : null,
          };
        }),
      })),
      namedRanges: [...this.namedRanges.values()].map((def) => ({
        name: def.name, ref: def.refText, scope: def.scope,
      })),
    };
  }
  _loadJSON(data) {
    this.sheets.clear();
    this.namedRanges.clear();
    for (const sheetData of data.sheets) {
      const sheet = new Sheet(sheetData.name);
      sheet.tabColor = sheetData.tabColor ?? null;
      sheet.freeze = sheetData.freeze ?? null;
      sheet.columnWidths = new Map(sheetData.columnWidths ?? []);
      sheet.rowHeights = new Map(sheetData.rowHeights ?? []);
      sheet.hiddenRows = new Set(sheetData.hiddenRows ?? []);
      sheet.hiddenCols = new Set(sheetData.hiddenCols ?? []);
      sheet.merged = (sheetData.merged ?? []).map((text) => parseRange(text));
      sheet.conditionalFormats = (sheetData.conditionalFormats ?? []).map((e) => ({
        range: parseRange(e.range), rule: e.rule,
      }));
      sheet.validations = (sheetData.validations ?? []).map((e) => ({
        range: parseRange(e.range), rule: e.rule,
      }));
      sheet.autoFilter = sheetData.autoFilter
        ? { range: parseRange(sheetData.autoFilter.range), criteria: sheetData.autoFilter.criteria }
        : null;
      sheet.charts = sheetData.charts ?? [];
      this.sheets.set(sheet.name.toLowerCase(), sheet);
      for (const cellData of sheetData.cells ?? []) {
        const { col, row } = parseAddress(cellData.address);
        const cell = {
          raw: null, value: null, ast: null,
          style: cellData.style ?? {}, format: cellData.format ?? null,
          comment: cellData.comment ?? null,
          arrayRange: cellData.arrayRange ? parseRange(cellData.arrayRange) : null,
        };
        if (typeof cellData.raw === "string" && cellData.raw.startsWith("=")) {
          cell.ast = parseFormula(cellData.raw);
          cell.raw = cellData.raw;
        } else {
          cell.raw = cellData.raw ?? null;
          cell.value = cellData.raw ?? null;
        }
        sheet.cells.set(sheet.key(col, row), cell);
      }
    }
    this.activeSheet = data.activeSheet ?? this.sheetNames()[0];
    for (const nameData of data.namedRanges ?? []) {
      const key = (nameData.scope ? `${nameData.scope.toLowerCase()}!` : "") +
        nameData.name.toLowerCase();
      if (String(nameData.ref).startsWith("=")) {
        this.namedRanges.set(key, {
          name: nameData.name, scope: nameData.scope, sheet: nameData.scope,
          formulaAst: parseFormula(nameData.ref), refText: nameData.ref,
        });
      } else {
        const range = parseRange(nameData.ref);
        this.namedRanges.set(key, {
          name: nameData.name, scope: nameData.scope,
          sheet: range.sheet ?? nameData.scope ?? this.activeSheet,
          range, refText: nameData.ref,
        });
      }
    }
  }
  static fromJSON(data, opts = {}) {
    const workbook = new Workbook(opts);
    workbook._loadJSON(typeof data === "string" ? JSON.parse(data) : data);
    workbook.undoStack = [];
    workbook.redoStack = [];
    workbook._rebuildAllDeps();
    workbook.recalcAll();
    return workbook;
  }
}

// ---------- helpers ----------
function cloneCell(cell) {
  return {
    raw: cell.raw,
    value: cell.value,
    ast: cell.ast ? cloneAst(cell.ast) : null,
    style: { ...(cell.style ?? {}) },
    format: cell.format ?? null,
    comment: cell.comment ?? null,
    arrayRange: cell.arrayRange ? { ...cell.arrayRange } : null,
  };
}

function structuredCloneSafe(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function replaceSheetRefsWithRefError(ast, removedSheet, ownSheet) {
  const transform = (node) => {
    if ((node.t === "ref" || node.t === "range") &&
        (node.sheet ?? ownSheet).toLowerCase() === removedSheet.toLowerCase() &&
        node.sheet) {
      return { t: "error", code: "#REF!" };
    }
    if (node.t === "bin") return { ...node, left: transform(node.left), right: transform(node.right) };
    if (node.t === "un" || node.t === "pct" || node.t === "paren") {
      return { ...node, arg: transform(node.arg) };
    }
    if (node.t === "call") return { ...node, args: node.args.map(transform) };
    if (node.t === "array") return { ...node, rows: node.rows.map((row) => row.map(transform)) };
    return node;
  };
  return transform(cloneAst(ast));
}

// Topological order with cycle reporting (iterative DFS, three colours).
function topoSort(keys, precedentsOf) {
  const keySet = new Set(keys);
  const state = new Map(); // 0 unvisited, 1 in stack, 2 done
  const order = [];
  const cycles = new Set();
  for (const root of keys) {
    if (state.get(root) === 2) continue;
    const stack = [{ key: root, iterator: null }];
    const path = [];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.iterator === null) {
        if (state.get(frame.key) === 2) { stack.pop(); continue; }
        state.set(frame.key, 1);
        path.push(frame.key);
        frame.iterator = [...precedentsOf(frame.key)]
          .filter((p) => keySet.has(p))[Symbol.iterator]();
      }
      const next = frame.iterator.next();
      if (next.done) {
        stack.pop();
        path.pop();
        state.set(frame.key, 2);
        if (!cycles.has(frame.key)) order.push(frame.key);
        continue;
      }
      const precedent = next.value;
      const precedentState = state.get(precedent) ?? 0;
      if (precedentState === 1) {
        // Everything on the path from the precedent up forms a cycle.
        const start = path.indexOf(precedent);
        for (let i = start; i < path.length; i++) cycles.add(path[i]);
      } else if (precedentState === 0) {
        stack.push({ key: precedent, iterator: null });
      }
    }
  }
  return { order, cycles: [...cycles] };
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

// Recognise fill series: arithmetic numbers, dates with a step, text with a
// trailing number, weekday and month names.
export function detectSeries(values) {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (present.length === 0) return null;
  if (present.every((v) => typeof v === "number")) {
    if (present.length === 1) {
      return { kind: "arithmetic", start: present[0], step: 1 };
    }
    const step = present[1] - present[0];
    const consistent = present.every((v, i) => i === 0 || Math.abs(v - present[i - 1] - step) < 1e-9);
    if (consistent) return { kind: "arithmetic", start: present[0], step };
    return null;
  }
  if (present.every((v) => typeof v === "string")) {
    const weekdayIndex = present.map((v) =>
      WEEKDAYS.findIndex((d) => d.toLowerCase() === v.toLowerCase() ||
        d.slice(0, 3).toLowerCase() === v.toLowerCase()));
    if (weekdayIndex.every((i) => i >= 0)) {
      const abbreviated = present[0].length === 3;
      return { kind: "weekday", start: weekdayIndex[0], abbreviated };
    }
    const monthIndex = present.map((v) =>
      MONTHS.findIndex((m) => m.toLowerCase() === v.toLowerCase() ||
        m.slice(0, 3).toLowerCase() === v.toLowerCase()));
    if (monthIndex.every((i) => i >= 0)) {
      return { kind: "month", start: monthIndex[0], abbreviated: present[0].length === 3 };
    }
    const numbered = present.map((v) => /^(.*?)(\d+)$/.exec(v));
    if (numbered.every(Boolean) &&
        numbered.every((m) => m[1] === numbered[0][1])) {
      const numbers = numbered.map((m) => Number(m[2]));
      const step = numbers.length > 1 ? numbers[1] - numbers[0] : 1;
      return {
        kind: "textNumber", prefix: numbered[0][1],
        start: numbers[0], step, width: numbered[0][2].length,
      };
    }
  }
  return null;
}

export function seriesValueAt(series, index) {
  switch (series.kind) {
    case "arithmetic":
      return series.start + series.step * index;
    case "weekday": {
      const name = WEEKDAYS[(series.start + index) % 7];
      return series.abbreviated ? name.slice(0, 3) : name;
    }
    case "month": {
      const name = MONTHS[(series.start + index) % 12];
      return series.abbreviated ? name.slice(0, 3) : name;
    }
    case "textNumber": {
      const n = series.start + series.step * index;
      return series.prefix + String(n).padStart(series.width, "0");
    }
    default:
      return null;
  }
}

export { ERR, CellError, FormulaError, generalFormatNumber, MAX_ROW, MAX_COL, isEmpty };
