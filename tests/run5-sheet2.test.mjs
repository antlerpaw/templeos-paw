import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Workbook, parseFormula, astToFormula, evaluateAgainstGrid, functionCount,
  parseCSV, stringifyCSV, renderChart, chartSpecFromGrid, niceTicks,
  parseRange, formatRange, colToLetters, lettersToCol, pivotTable,
  descriptiveStats, histogram, renderSparkline, ValidationError,
} from "../src/sheet2/index.mjs";

function wb() {
  return new Workbook({ clock: () => 45658.5, random: () => 0.5 });
}
function val(book, addr, sheet = "Sheet1") {
  return book.getValue(sheet, addr);
}
function code(book, addr, sheet = "Sheet1") {
  return book.getValue(sheet, addr)?.code;
}

test("address conversion round-trips", () => {
  assert.equal(colToLetters(1), "A");
  assert.equal(colToLetters(27), "AA");
  assert.equal(colToLetters(16384), "XFD");
  assert.equal(lettersToCol("XFD"), 16384);
  assert.equal(formatRange(parseRange("B2:A1")), "A1:B2");
  assert.equal(formatRange(parseRange("$A:$B")), "$A:$B");
  assert.equal(formatRange(parseRange("'My Sheet'!A1:B2")), "'My Sheet'!A1:B2");
});

test("parser precedence: power, percent, concat, comparison", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", "=2+3*4^2");
  assert.equal(val(book, "A1"), 50);
  book.setCell("Sheet1", "A2", "=-2^2");
  assert.equal(val(book, "A2"), 4);
  book.setCell("Sheet1", "A3", "=2^3^2");
  assert.equal(val(book, "A3"), 512);
  book.setCell("Sheet1", "A4", "=50%+1");
  assert.equal(val(book, "A4"), 1.5);
  book.setCell("Sheet1", "A5", '="a"&1+2');
  assert.equal(val(book, "A5"), "a3");
  book.setCell("Sheet1", "A6", "=1+2=3");
  assert.equal(val(book, "A6"), true);
  book.setCell("Sheet1", "A7", '="say ""hi"""');
  assert.equal(val(book, "A7"), 'say "hi"');
  book.setCell("Sheet1", "A8", "=SUM({1,2;3,4})");
  assert.equal(val(book, "A8"), 10);
  assert.equal(astToFormula(parseFormula("=SUM(A1:B2)*2")), "SUM(A1:B2)*2");
  assert.throws(() => parseFormula("=SUM("), /Unexpected/);
});

test("at least 80 built-in functions registered", () => {
  assert.ok(functionCount() >= 80, `only ${functionCount()}`);
});

test("core aggregation and logic functions", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[10], [20], [30], ["x"], [null]]);
  book.setCell("Sheet1", "B1", "=SUM(A1:A5)");
  book.setCell("Sheet1", "B2", "=AVERAGE(A1:A3)");
  book.setCell("Sheet1", "B3", "=COUNT(A1:A5)");
  book.setCell("Sheet1", "B4", "=COUNTA(A1:A5)");
  book.setCell("Sheet1", "B5", "=COUNTBLANK(A1:A5)");
  book.setCell("Sheet1", "B6", "=MIN(A1:A3)+MAX(A1:A3)");
  book.setCell("Sheet1", "B7", '=IF(B1>50,"big","small")');
  book.setCell("Sheet1", "B8", "=IFERROR(1/0,-1)");
  book.setCell("Sheet1", "B9", "=AND(TRUE,1,NOT(FALSE))");
  book.setCell("Sheet1", "B10", "=MEDIAN(A1:A3)");
  assert.deepEqual(
    ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"].map((a) => val(book, a)),
    [60, 20, 3, 4, 1, 40, "big", -1, true, 20],
  );
});

test("lazy IF does not evaluate the untaken branch", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", "=IF(TRUE,1,1/0)");
  book.setCell("Sheet1", "A2", "=IF(FALSE,1/0,2)");
  assert.equal(val(book, "A1"), 1);
  assert.equal(val(book, "A2"), 2);
});

test("criteria functions with operators and wildcards", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [
    ["apple", 5], ["apricot", 15], ["banana", 25], ["avocado", 35],
  ]);
  book.setCell("Sheet1", "C1", '=COUNTIF(A1:A4,"a*")');
  book.setCell("Sheet1", "C2", '=SUMIF(B1:B4,">10")');
  book.setCell("Sheet1", "C3", '=SUMIFS(B1:B4,A1:A4,"a*",B1:B4,">10")');
  book.setCell("Sheet1", "C4", '=COUNTIFS(A1:A4,"a*",B1:B4,"<=15")');
  book.setCell("Sheet1", "C5", '=AVERAGEIF(B1:B4,">=15")');
  book.setCell("Sheet1", "C6", '=MAXIFS(B1:B4,A1:A4,"<>banana")');
  assert.deepEqual(["C1", "C2", "C3", "C4", "C5", "C6"].map((a) => val(book, a)),
    [3, 75, 50, 2, 25, 35]);
});

test("lookup functions: VLOOKUP INDEX MATCH XLOOKUP OFFSET INDIRECT", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [
    ["id", "name", "price"],
    [1, "pen", 2.5],
    [2, "book", 12],
    [3, "lamp", 30],
  ]);
  book.setCell("Sheet1", "E1", "=VLOOKUP(2,A2:C4,3,FALSE)");
  book.setCell("Sheet1", "E2", '=INDEX(B2:B4,MATCH("lamp",B2:B4,0))');
  book.setCell("Sheet1", "E3", '=XLOOKUP(9,A2:A4,B2:B4,"missing")');
  book.setCell("Sheet1", "E4", "=SUM(OFFSET(C1,1,0,3,1))");
  book.setCell("Sheet1", "E5", '=INDIRECT("C"&2)');
  book.setCell("Sheet1", "E6", "=HLOOKUP(\"price\",A1:C4,3,FALSE)");
  book.setCell("Sheet1", "E7", "=ROWS(A1:C4)+COLUMNS(A1:C4)");
  assert.deepEqual(["E1", "E2", "E3", "E4", "E5", "E6", "E7"].map((a) => val(book, a)),
    [12, "lamp", "missing", 44.5, 2.5, 12, 7]);
});

test("text functions", () => {
  const book = wb();
  const formulas = [
    '=LEFT("hello",2)', '=RIGHT("hello",2)', '=MID("hello",2,3)',
    '=LEN("hello")', '=UPPER("aBc")', '=PROPER("hello world")',
    '=TRIM("  a   b ")', '=SUBSTITUTE("aaa","a","b",2)',
    '=FIND("l","hello")', '=SEARCH("L","hello")',
    '=TEXTJOIN("-",TRUE,"a","","b")', '=REPT("ab",3)',
    '=TEXT(1234.5,"#,##0.00")', '=TEXT(0.25,"0%")',
    '=VALUE("42")', '=EXACT("a","A")',
  ];
  formulas.forEach((f, i) => book.setCell("Sheet1", `A${i + 1}`, f));
  assert.deepEqual(formulas.map((_, i) => val(book, `A${i + 1}`)), [
    "he", "lo", "ell", 5, "ABC", "Hello World", "a b", "aba",
    3, 3, "a-b", "ababab", "1,234.50", "25%", 42, false,
  ]);
});

test("date and time functions with injected clock", () => {
  const book = wb(); // clock serial 45658.5 = 2025-01-01 12:00
  book.setCell("Sheet1", "A1", "=DATE(2024,2,29)");
  book.setCell("Sheet1", "A2", "=YEAR(A1)");
  book.setCell("Sheet1", "A3", "=MONTH(EDATE(A1,1))");
  book.setCell("Sheet1", "A4", "=DAY(EOMONTH(A1,0))");
  book.setCell("Sheet1", "A5", '=TEXT(A1,"yyyy-mm-dd")');
  book.setCell("Sheet1", "A6", "=TODAY()");
  book.setCell("Sheet1", "A7", "=HOUR(NOW())");
  book.setCell("Sheet1", "A8", '=DATEDIF(DATE(2020,1,15),DATE(2022,3,20),"Y")');
  book.setCell("Sheet1", "A9", "=NETWORKDAYS(DATE(2025,1,6),DATE(2025,1,12))");
  book.setCell("Sheet1", "A10", "=WORKDAY(DATE(2025,1,3),1)"); // Fri -> Mon
  book.setCell("Sheet1", "A11", "=WEEKDAY(DATE(2025,1,6),2)"); // Monday
  assert.equal(val(book, "A2"), 2024);
  assert.equal(val(book, "A3"), 3);
  assert.equal(val(book, "A4"), 29);
  assert.equal(val(book, "A5"), "2024-02-29");
  assert.equal(val(book, "A6"), 45658);
  assert.equal(val(book, "A7"), 12);
  assert.equal(val(book, "A8"), 2);
  assert.equal(val(book, "A9"), 5);
  assert.equal(val(book, "A11"), 1);
  book.setCell("Sheet1", "A12", '=TEXT(A10,"yyyy-mm-dd")');
  assert.equal(val(book, "A12"), "2025-01-06");
});

test("math and stats functions", () => {
  const book = wb();
  const cases = [
    ["=ROUND(2.567,2)", 2.57], ["=ROUNDUP(2.1,0)", 3],
    ["=MOD(-3,2)", 1], ["=GCD(12,18)", 6], ["=LCM(4,6)", 12],
    ["=FACT(5)", 120], ["=COMBIN(5,2)", 10], ["=POWER(2,10)", 1024],
    ["=SQRT(144)", 12], ["=ABS(-7)", 7], ["=INT(-1.5)", -2],
    ["=SUMPRODUCT({1,2},{3,4})", 11], ["=LARGE({5,1,9},2)", 5],
    ["=PERCENTILE({1,2,3,4},0.5)", 2.5], ["=STDEVP({2,4,4,4,5,5,7,9})", 2],
    ["=RANDBETWEEN(1,10)", 6], ["=CEILING(4.2,1)", 5], ["=FLOOR(4.8,1)", 4],
  ];
  cases.forEach(([formula, expected], i) => {
    book.setCell("Sheet1", `A${i + 1}`, formula);
    assert.equal(val(book, `A${i + 1}`), expected, formula);
  });
});

test("errors propagate and are inspectable", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", "=1/0");
  book.setCell("Sheet1", "A2", "=A1+1");
  book.setCell("Sheet1", "A3", "=NOSUCHFN(1)");
  book.setCell("Sheet1", "A4", '=SQRT(-1)');
  book.setCell("Sheet1", "A5", "=ISERROR(A1)");
  book.setCell("Sheet1", "A6", "=NA()");
  book.setCell("Sheet1", "A7", "=IFNA(A6,\"none\")");
  assert.equal(code(book, "A1"), "#DIV/0!");
  assert.equal(code(book, "A2"), "#DIV/0!");
  assert.equal(code(book, "A3"), "#NAME?");
  assert.equal(code(book, "A4"), "#NUM!");
  assert.equal(val(book, "A5"), true);
  assert.equal(code(book, "A6"), "#N/A");
  assert.equal(val(book, "A7"), "none");
});

test("dependency graph: incremental recalc only touches dependents", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", 1);
  book.setCell("Sheet1", "B1", "=A1+1");
  book.setCell("Sheet1", "C1", "=B1+1");
  book.setCell("Sheet1", "D1", "=100+1"); // unrelated
  book.setCell("Sheet1", "A1", 5);
  assert.equal(val(book, "C1"), 7);
  assert.equal(book.lastRecalc.evaluated, 2);
  assert.deepEqual(book.dependentsOf("Sheet1", "A1"), ["Sheet1!B1"]);
  assert.deepEqual(book.precedentsOf("Sheet1", "C1"), ["Sheet1!B1"]);
});

test("cycle detection marks the cycle, then recovers", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", "=B1+1");
  book.setCell("Sheet1", "B1", "=A1+1");
  assert.equal(code(book, "A1"), "#CYCLE!");
  assert.equal(code(book, "B1"), "#CYCLE!");
  book.setCell("Sheet1", "B1", 10);
  assert.equal(val(book, "A1"), 11);
  book.setCell("Sheet1", "C1", "=C1+1");
  assert.equal(code(book, "C1"), "#CYCLE!");
});

test("multi-sheet references and sheet management", () => {
  const book = wb();
  book.addSheet("Data Sheet");
  book.setCell("Data Sheet", "A1", 21);
  book.setCell("Sheet1", "A1", "='Data Sheet'!A1*2");
  assert.equal(val(book, "A1"), 42);
  book.renameSheet("Data Sheet", "Inputs");
  assert.equal(val(book, "A1"), 42);
  assert.match(book.getCell("Sheet1", "A1").formula, /Inputs/);
  book.setCell("Inputs", "A1", 100);
  assert.equal(val(book, "A1"), 200);
  book.removeSheet("Inputs");
  assert.equal(code(book, "A1"), "#REF!");
});

test("named ranges: workbook and sheet scope, formula names", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[1], [2], [3]]);
  book.defineName("Scores", "Sheet1!A1:A3");
  book.setCell("Sheet1", "B1", "=SUM(Scores)");
  assert.equal(val(book, "B1"), 6);
  book.defineName("TaxRate", "=0.23");
  book.setCell("Sheet1", "B2", "=100*TaxRate");
  assert.equal(val(book, "B2"), 23);
  book.setCell("Sheet1", "A1", 10);
  assert.equal(val(book, "B1"), 15);
  assert.throws(() => book.defineName("A1", "Sheet1!A1"), /Invalid/);
  book.deleteName("Scores");
  assert.equal(code(book, "B1"), "#NAME?");
});

test("absolute and relative refs shift on copy and fill", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[1, 10], [2, 20], [3, 30]]);
  book.setCell("Sheet1", "C1", "=A1*$B$1");
  book.copyRange("Sheet1", "C1", "Sheet1", "C2");
  assert.equal(book.getCell("Sheet1", "C2").formula, "=A2*$B$1");
  assert.equal(val(book, "C2"), 20);
  book.setCell("Sheet1", "D1", 1);
  book.autofill("Sheet1", "D1", "D1:D5");
  assert.deepEqual(book.getRangeValues("Sheet1", "D1:D5").flat(), [1, 2, 3, 4, 5]);
  book.setCell("Sheet1", "E1", "Item 1");
  book.autofill("Sheet1", "E1", "E1:E3");
  assert.deepEqual(book.getRangeValues("Sheet1", "E1:E3").flat(),
    ["Item 1", "Item 2", "Item 3"]);
  book.setCell("Sheet1", "F1", "Monday");
  book.autofill("Sheet1", "F1", "F1:F3");
  assert.deepEqual(book.getRangeValues("Sheet1", "F1:F3").flat(),
    ["Monday", "Tuesday", "Wednesday"]);
});

test("array formulas and spilling", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[1, 10], [2, 20], [3, 30]]);
  book.setCell("Sheet1", "D1", "=SUM(A1:A3*B1:B3)");
  assert.equal(val(book, "D1"), 140);
  book.setArrayFormula("Sheet1", "E1:E3", "=A1:A3*B1:B3");
  assert.deepEqual(book.getRangeValues("Sheet1", "E1:E3").flat(), [10, 40, 90]);
  book.setCell("Sheet1", "A1", 2);
  assert.deepEqual(book.getRangeValues("Sheet1", "E1:E3").flat(), [20, 40, 90]);
  book.setCell("Sheet1", "G2", "blocker");
  book.setCell("Sheet1", "G1", "=TRANSPOSE(A1:B1)");
  assert.equal(code(book, "G1"), "#SPILL!");
  book.clearCell("Sheet1", "G2");
  assert.deepEqual(book.getRangeValues("Sheet1", "G1:G2").flat(), [2, 10]);
});

test("undo and redo restore values and formulas", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", 1);
  book.setCell("Sheet1", "A2", "=A1*10");
  assert.equal(val(book, "A2"), 10);
  assert.equal(book.undo(), true);
  assert.equal(val(book, "A2"), null);
  assert.equal(book.undo(), true);
  assert.equal(val(book, "A1"), null);
  assert.equal(book.redo(), true);
  assert.equal(val(book, "A1"), 1);
  assert.equal(book.redo(), true);
  assert.equal(val(book, "A2"), 10);
  book.setCell("Sheet1", "A1", 2);
  assert.equal(book.canRedo(), false);
  assert.equal(val(book, "A2"), 20);
});

test("insert and delete rows rewrite references", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[1], [2], [3]]);
  book.setCell("Sheet1", "B1", "=SUM(A1:A3)");
  book.insertRows("Sheet1", 2, 1);
  assert.equal(book.getCell("Sheet1", "B1").formula, "=SUM(A1:A4)");
  book.setCell("Sheet1", "A2", 10);
  assert.equal(val(book, "B1"), 16);
  book.deleteRows("Sheet1", 2, 1);
  assert.equal(val(book, "B1"), 6);
  book.setCell("Sheet1", "C1", "=A3");
  book.deleteRows("Sheet1", 3, 1);
  assert.equal(code(book, "C1"), "#REF!");
});

test("sort, auto-filter and pivot table", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [
    ["region", "product", "sales"],
    ["north", "pen", 30],
    ["south", "pen", 10],
    ["north", "book", 50],
    ["south", "book", 20],
  ]);
  const pivot = book.pivot("Sheet1", "A1:C5", {
    rows: ["region"], cols: ["product"],
    values: [{ col: "sales", agg: "sum" }],
  });
  assert.deepEqual(pivot.rows, [["north", 50, 30, 80], ["south", 20, 10, 30]]);
  assert.equal(pivot.totals[pivot.totals.length - 1], 110);
  book.sortRange("Sheet1", "A1:C5", [{ col: "C", descending: true }], { hasHeader: true });
  assert.deepEqual(book.getRangeValues("Sheet1", "C2:C5").flat(), [50, 30, 20, 10]);
  book.setAutoFilter("Sheet1", "A1:C5", [{ col: "A", operator: "=", value: "north" }]);
  assert.deepEqual(book.getVisibleRows("Sheet1"), [1, 2, 3]);
  book.clearAutoFilter("Sheet1");
  assert.deepEqual(book.getVisibleRows("Sheet1"), [1, 2, 3, 4, 5]);
  assert.deepEqual(
    book.filterRows("Sheet1", "A1:C5", [{ col: "C", operator: ">", value: 25 }]),
    [2, 3],
  );
});

test("pivotTable standalone with multiple row fields", () => {
  const result = pivotTable(
    [["a", "x", 1], ["a", "y", 2], ["b", "x", 4]],
    { rows: [0], values: [{ col: 2, agg: "average" }] },
  );
  assert.deepEqual(result.rows, [["a", 1.5], ["b", 4]]);
});

test("conditional formatting rules paint styles", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [[5], [15], [25], [15]]);
  book.addConditionalFormat("Sheet1", "A1:A4",
    { type: "cellIs", operator: ">", value: 20, style: { background: "#ff0000" } });
  book.addConditionalFormat("Sheet1", "A1:A4",
    { type: "duplicate", style: { bold: true } });
  book.addConditionalFormat("Sheet1", "A1:A4",
    { type: "formula", formula: "A1>=15", style: { color: "#00aa00" } });
  const painted = book.evaluateConditionalFormats("Sheet1");
  assert.equal(painted.get("A3").background, "#ff0000");
  assert.equal(painted.get("A2").bold, true);
  assert.equal(painted.get("A4").bold, true);
  assert.equal(painted.get("A1"), undefined);
  assert.equal(painted.get("A3").color, "#00aa00");
  book.addConditionalFormat("Sheet1", "A1:A4",
    { type: "colorScale", minColor: "#000000", maxColor: "#ffffff" });
  const scaled = book.evaluateConditionalFormats("Sheet1");
  assert.match(scaled.get("A1").background, /^#[0-9a-f]{6}$/);
  assert.equal(scaled.get("A3").background, "#ffffff");
});

test("data validation rejects, warns and prompts", () => {
  const book = wb();
  book.addValidation("Sheet1", "A1:A5",
    { type: "whole", operator: "between", min: 1, max: 10, prompt: "1..10" });
  book.setCell("Sheet1", "A1", 5);
  assert.throws(() => book.setCell("Sheet1", "A2", 50), ValidationError);
  assert.equal(val(book, "A2"), null);
  assert.equal(book.validateCell("Sheet1", "A3", 99).valid, false);
  assert.equal(book.validationPrompt("Sheet1", "A3").prompt, "1..10");
  book.addValidation("Sheet1", "B1:B5", { type: "list", values: ["yes", "no"] });
  book.setCell("Sheet1", "B1", "yes");
  assert.throws(() => book.setCell("Sheet1", "B2", "maybe"), ValidationError);
  const warnBook = new Workbook({ validationMode: "warn" });
  warnBook.addValidation("Sheet1", "A1", { type: "decimal", operator: "greaterThan", min: 0 });
  warnBook.setCell("Sheet1", "A1", -3);
  assert.equal(warnBook.getValue("Sheet1", "A1"), -3);
  assert.equal(warnBook.lastValidationWarnings.length, 1);
});

test("CSV import/export round-trip with quoting and formulas", () => {
  const book = wb();
  const csv = 'name,note,amount\r\n"Smith, Ann","said ""hi""",10\r\nBob,plain,20\r\n';
  const info = book.importCSV("Sheet1", csv);
  assert.deepEqual(info, { rows: 3, cols: 3 });
  assert.equal(val(book, "A2"), "Smith, Ann");
  assert.equal(val(book, "B2"), 'said "hi"');
  book.setCell("Sheet1", "C4", "=SUM(C2:C3)");
  const exported = book.exportCSV("Sheet1");
  assert.match(exported, /"Smith, Ann"/);
  assert.match(exported, /30/);
  const parsed = parseCSV(exported);
  assert.equal(parsed[1][0], "Smith, Ann");
  assert.equal(stringifyCSV([["a,b", 'q"q']]), '"a,b","q""q"\r\n');
  const semi = wb();
  semi.importCSV("Sheet1", "a;b\n1;2");
  assert.equal(semi.getValue("Sheet1", "B2"), 2);
});

test("charts render SVG for every type", () => {
  const bar = renderChart({
    type: "bar", title: "Sales <2025>", categories: ["Q1", "Q2"],
    series: [{ name: "North", values: [10, 20] }, { name: "South", values: [5, 15] }],
    yAxisTitle: "PLN", dataLabels: true,
  });
  assert.match(bar, /^<svg/);
  assert.match(bar, /Sales &lt;2025&gt;/);
  assert.match(bar, /North/);
  assert.ok((bar.match(/<rect/g) ?? []).length >= 4);
  const line = renderChart({
    type: "line", categories: ["a", "b", "c"], smooth: true,
    series: [{ name: "s", values: [1, null, 3] }],
  });
  assert.match(line, /<path/);
  const area = renderChart({
    type: "area", stacked: true, categories: ["a", "b"],
    series: [{ name: "x", values: [1, 2] }, { name: "y", values: [2, 1] }],
  });
  assert.match(area, /fill-opacity/);
  const pie = renderChart({
    type: "pie", categories: ["a", "b", "c"],
    series: [{ name: "share", values: [50, 30, 20] }],
  });
  assert.match(pie, /50\.0%/);
  const doughnut = renderChart({
    type: "doughnut", categories: ["a", "b"], centerLabel: "100",
    series: [{ values: [75, 25] }],
  });
  assert.match(doughnut, />100</);
  const scatter = renderChart({
    type: "scatter", trendline: true, xAxisTitle: "x",
    series: [{ name: "pts", x: [1, 2, 3, 4], values: [2, 4, 6, 8] }],
  });
  assert.match(scatter, /R²=1\.000/);
  assert.ok((scatter.match(/<circle/g) ?? []).length >= 4);
  assert.deepEqual(niceTicks(0, 97, 6), [0, 20, 40, 60, 80, 100]);
  assert.match(renderSparkline([1, 3, 2, 5]), /<svg/);
});

test("chart from sheet range through workbook", () => {
  const book = wb();
  book.setRangeValues("Sheet1", "A1", [
    ["month", "sales"], ["Jan", 10], ["Feb", 30],
  ]);
  const chart = book.addChart("Sheet1",
    { type: "column", title: "Monthly", dataRange: "A1:B3" });
  const svg = book.renderChart("Sheet1", chart.id);
  assert.match(svg, /Monthly/);
  assert.match(svg, /Jan/);
  const spec = chartSpecFromGrid([["", "s"], ["a", 1]], { type: "bar" });
  assert.equal(spec.series[0].name, "s");
  assert.deepEqual(spec.categories, ["a"]);
});

test("merge, style, format, freeze and display values", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", 0.25);
  book.setNumberFormat("Sheet1", "A1", "0.0%");
  assert.equal(book.getDisplayValue("Sheet1", "A1"), "25.0%");
  book.setStyle("Sheet1", "A1:B2", { bold: true, background: "#ffeecc" });
  assert.equal(book.getCell("Sheet1", "B2").style.bold, true);
  book.mergeCells("Sheet1", "A3:C3");
  book.setCell("Sheet1", "A3", "title");
  assert.throws(() => book.setCell("Sheet1", "B3", "x"), /merged/);
  book.freezePanes("Sheet1", "B2");
  assert.deepEqual(book.getSheet("Sheet1").freeze, { col: 2, row: 2 });
  book.setCell("Sheet1", "D1", "2025-01-15");
  assert.equal(book.getDisplayValue("Sheet1", "D1"), "2025-01-15");
  book.setCell("Sheet1", "D2", "50%");
  assert.equal(val(book, "D2"), 0.5);
});

test("serialization round-trip preserves formulas and names", () => {
  const book = wb();
  book.addSheet("Two");
  book.setRangeValues("Sheet1", "A1", [[2], [3]]);
  book.defineName("Nums", "Sheet1!A1:A2");
  book.setCell("Two", "A1", "=SUM(Nums)*2");
  book.addValidation("Sheet1", "B1:B2", { type: "list", values: ["a"] });
  const restored = Workbook.fromJSON(JSON.stringify(book.toJSON()),
    { clock: () => 45658.5 });
  assert.equal(restored.getValue("Two", "A1"), 10);
  assert.equal(restored.listNames().length, 1);
  assert.equal(restored.listValidations("Sheet1").length, 1);
  restored.setCell("Sheet1", "A1", 10);
  assert.equal(restored.getValue("Two", "A1"), 26);
});

test("goal seek, find/replace, whole-column sums", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", 1);
  book.setCell("Sheet1", "B1", "=A1*A1+2*A1");
  const outcome = book.goalSeek("Sheet1", "B1", 35, "A1");
  assert.equal(outcome.converged, true);
  assert.ok(Math.abs(val(book, "A1") - 5) < 1e-6);
  book.setRangeValues("Sheet1", "D1", [[1], [2], [3]]);
  book.setCell("Sheet1", "E1", "=SUM(D:D)");
  assert.equal(val(book, "E1"), 6);
  book.setCell("Sheet1", "F1", "hello world");
  assert.equal(book.findAll("WORLD").length, 1);
  assert.equal(book.replaceAll("world", "sheet"), 1);
  assert.equal(val(book, "F1"), "hello sheet");
});

test("standalone evaluator and analysis helpers", () => {
  assert.equal(evaluateAgainstGrid("=SUM(A1:B2)", [[1, 2], [3, 4]]), 10);
  const stats = descriptiveStats([1, 2, 3, 4]);
  assert.equal(stats.mean, 2.5);
  assert.equal(stats.median, 2.5);
  const hist = histogram([1, 2, 3, 4, 5], 5);
  assert.deepEqual(hist.counts, [1, 1, 1, 1, 1]);
});

test("transactions commit as one undo step", () => {
  const book = wb();
  book.setCell("Sheet1", "A1", 0);
  book.beginTransaction("batch");
  book.setCell("Sheet1", "A1", 1);
  book.setCell("Sheet1", "A2", "=A1+1");
  book.commitTransaction();
  assert.equal(val(book, "A2"), 2);
  book.undo();
  assert.equal(val(book, "A1"), 0);
  assert.equal(val(book, "A2"), null);
});
