// sheet2 public API: spreadsheet engine + charts (TempleOS-paw run5).
export { Workbook, Sheet, ValidationError, detectSeries, seriesValueAt } from "./workbook.mjs";
export {
  parseAddress, formatAddress, parseRange, formatRange, colToLetters,
  lettersToCol, addressOf, rangeContains, rangesOverlap, intersectRanges,
  unionBounds, iterateRange, shiftAddress, shiftRange, isValidDefinedName,
  isValidSheetName, MAX_COL, MAX_ROW,
} from "./address.mjs";
export { tokenize } from "./lexer.mjs";
export {
  parseFormula, tryParseFormula, astToFormula, collectPrecedents,
  shiftAstRefs, walkAst,
} from "./parser.mjs";
export { evaluate, evaluateFormula, evaluateAgainstGrid, makeContext } from "./evaluator.mjs";
export {
  FUNCTION_REGISTRY, registerFunction, getFunction, listFunctions, functionCount,
} from "./functions.mjs";
export {
  CellError, RangeValue, FormulaError, ERR, isError, isRange,
  formatNumber, NUMBER_FORMATS, inferValue, criteriaMatch,
  serialFromParts, serialToParts, dateToSerial, parseDateString,
} from "./values.mjs";
export {
  parseCSV, parseCSVWithHeader, stringifyCSV, recordsToCSV, detectDelimiter,
} from "./csv.mjs";
export {
  sortGrid, computeSortOrder, filterGrid, pivotTable, pivotToGrid,
  evaluateConditionalFormats, validateValue, descriptiveStats, histogram,
  frequencyTable, movingAverage, linearRegression, correlationMatrix, goalSeek,
} from "./analysis.mjs";
export {
  renderChart, chartSpecFromGrid, renderSparkline, niceTicks,
  linearScale, logScale, CHART_PALETTE, CHART_TYPES, heatmapColor,
} from "./charts.mjs";
