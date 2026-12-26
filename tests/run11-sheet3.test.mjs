import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Workbook, parseFormula, evaluateWithData, functionNames, formatValue,
  parseCSV, stringifyCSV, parseTSV, pivotTable, renderChartSVG, chartFromGrid,
  colToLetters, lettersToCol, parseRange, isError,
} from '../src/sheet3/index.mjs';
function approx(actual, expected, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} !~= ${expected}`);
}
function sheetWith(grid) {
  const wb = new Workbook();
  wb.activeSheet.setCells(grid, 'A1');
  return [wb, wb.activeSheet];
}
test('address conversion and ranges', () => {
  assert.equal(colToLetters(1), 'A');
  assert.equal(colToLetters(27), 'AA');
  assert.equal(colToLetters(16384), 'XFD');
  assert.equal(lettersToCol('AA'), 27);
  const range = parseRange('B2:D5');
  assert.equal(range.rows, 4);
  assert.equal(range.cols, 3);
  assert.ok(range.contains(3, 3));
  assert.equal(parseRange("'My Sheet'!A1:B2").sheet, 'My Sheet');
  assert.equal(parseRange('A:A').wholeColumns, true);
});
test('parser precedence, percent, concat, comparison', () => {
  assert.equal(evaluateWithData('=1+2*3^2'), 19);
  assert.equal(evaluateWithData('=(1+2)*3'), 9);
  assert.equal(evaluateWithData('=50%+1'), 1.5);
  assert.equal(evaluateWithData('="a"&1&TRUE'), 'a1TRUE');
  assert.equal(evaluateWithData('=2>1'), true);
  assert.equal(evaluateWithData('=-2^2'), 4);
  assert.equal(evaluateWithData('=1<>2'), true);
  const ast = parseFormula('=SUM(A1:B2,3)');
  assert.equal(ast.kind, 'call');
  assert.equal(ast.name, 'SUM');
});
test('at least 150 functions registered', () => {
  const names = functionNames();
  assert.ok(names.length >= 150, `only ${names.length}`);
  for (const name of ['SUM', 'VLOOKUP', 'XLOOKUP', 'PMT', 'TEXTJOIN', 'NETWORKDAYS', 'IF', 'SUMIFS']) {
    assert.ok(names.includes(name), name);
  }
});
test('math functions', () => {
  assert.equal(evaluateWithData('=SUM(1,2,3)'), 6);
  assert.equal(evaluateWithData('=ROUND(2.5,0)'), 3);
  assert.equal(evaluateWithData('=ROUND(-2.5,0)'), -3);
  assert.equal(evaluateWithData('=MOD(-3,2)'), 1);
  assert.equal(evaluateWithData('=GCD(12,18)'), 6);
  assert.equal(evaluateWithData('=LCM(4,6)'), 12);
  assert.equal(evaluateWithData('=COMBIN(5,2)'), 10);
  assert.equal(evaluateWithData('=CEILING(4.1,1)'), 5);
  assert.equal(evaluateWithData('=FLOOR(4.9,1)'), 4);
  assert.equal(evaluateWithData('=ROMAN(2024)'), 'MMXXIV');
  approx(evaluateWithData('=SQRT(2)'), Math.SQRT2);
  assert.equal(evaluateWithData('=SUMPRODUCT({1,2,3},{4,5,6})'), 32);
  assert.deepEqual(evaluateWithData('=MMULT({1,2;3,4},{1,0;0,1})'), [[1, 2], [3, 4]]);
});
test('statistical functions and criteria', () => {
  const [wb, s] = sheetWith([[10, 'a'], [20, 'b'], [30, 'a'], [40, 'b']]);
  s.setCell('C1', '=AVERAGE(A1:A4)');
  s.setCell('C2', '=MEDIAN(A1:A4)');
  s.setCell('C3', '=COUNTIF(B1:B4,"a")');
  s.setCell('C4', '=SUMIF(B1:B4,"a",A1:A4)');
  s.setCell('C5', '=SUMIFS(A1:A4,B1:B4,"b",A1:A4,">25")');
  s.setCell('C6', '=MAXIFS(A1:A4,B1:B4,"a")');
  s.setCell('C7', '=COUNTIF(A1:A4,">=20")');
  s.setCell('C8', '=LARGE(A1:A4,2)');
  assert.equal(s.getValue('C1'), 25);
  assert.equal(s.getValue('C2'), 25);
  assert.equal(s.getValue('C3'), 2);
  assert.equal(s.getValue('C4'), 40);
  assert.equal(s.getValue('C5'), 40);
  assert.equal(s.getValue('C6'), 30);
  assert.equal(s.getValue('C7'), 3);
  assert.equal(s.getValue('C8'), 30);
  approx(evaluateWithData('=STDEV.P({2,4,4,4,5,5,7,9})'), 2);
  approx(evaluateWithData('=PERCENTILE.INC({1,2,3,4},0.75)'), 3.25);
  assert.equal(evaluateWithData('=MODE({1,2,2,3})'), 2);
  void wb;
});
test('text functions', () => {
  assert.equal(evaluateWithData('=UPPER("abc")'), 'ABC');
  assert.equal(evaluateWithData('=LEFT("hello",2)'), 'he');
  assert.equal(evaluateWithData('=MID("hello",2,3)'), 'ell');
  assert.equal(evaluateWithData('=TEXTJOIN("-",TRUE,"a","","b")'), 'a-b');
  assert.equal(evaluateWithData('=SUBSTITUTE("aaa","a","b",2)'), 'aba');
  assert.equal(evaluateWithData('=SEARCH("l*o","hello")'), 3);
  assert.equal(evaluateWithData('=PROPER("hello world")'), 'Hello World');
  assert.equal(evaluateWithData('=VALUE("12.5")'), 12.5);
  assert.equal(evaluateWithData('=TEXT(0.5,"0%")'), '50%');
  assert.equal(evaluateWithData('=TEXTBEFORE("a-b-c","-")'), 'a');
  assert.equal(evaluateWithData('=TEXTAFTER("a-b-c","-",2)'), 'c');
});
test('date and time functions', () => {
  assert.equal(evaluateWithData('=YEAR(DATE(2024,2,29))'), 2024);
  assert.equal(evaluateWithData('=MONTH(EDATE(DATE(2024,1,31),1))'), 2);
  assert.equal(evaluateWithData('=DAY(EOMONTH(DATE(2024,2,1),0))'), 29);
  assert.equal(evaluateWithData('=NETWORKDAYS(DATE(2024,1,1),DATE(2024,1,7))'), 5);
  assert.equal(evaluateWithData('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"Y")'), 4);
  assert.equal(evaluateWithData('=WEEKDAY(DATE(2024,1,1),2)'), 1);
  approx(evaluateWithData('=TIME(12,0,0)'), 0.5);
  assert.equal(evaluateWithData('=HOUR(TIME(13,30,0))'), 13);
  const wb = new Workbook({ now: new Date(2026, 11, 26, 10, 30, 0) });
  wb.activeSheet.setCell('A1', '=TODAY()');
  wb.activeSheet.setCell('A2', '=YEAR(A1)');
  assert.equal(wb.activeSheet.getValue('A2'), 2026);
});
test('financial functions', () => {
  approx(evaluateWithData('=PMT(0.05/12,360,-200000)'), 1073.64, 0.01);
  approx(evaluateWithData('=FV(0.1,2,-100)'), 210, 1e-9);
  approx(evaluateWithData('=PV(0.1,2,0,-121)'), 100, 1e-9);
  approx(evaluateWithData('=NPV(0.1,110,121)'), 200, 1e-9);
  approx(evaluateWithData('=IRR({-1000,600,600})'), 0.13066, 1e-4);
  approx(evaluateWithData('=EFFECT(0.12,12)'), 0.126825, 1e-6);
  assert.equal(evaluateWithData('=SLN(10000,1000,9)'), 1000);
  const [, finSheet] = sheetWith([[100, '=DATE(2024,1,1)'], [110, '=DATE(2025,1,1)']]);
  finSheet.setCell('C1', '=XNPV(0.1,A1:A2,B1:B2)');
  approx(finSheet.getValue('C1'), 199.86, 0.5);
});
test('logical, lazy IF and error handling', () => {
  assert.equal(evaluateWithData('=IF(TRUE,1,1/0)'), 1);
  assert.equal(evaluateWithData('=IFERROR(1/0,"oops")'), 'oops');
  assert.equal(evaluateWithData('=IFS(FALSE,1,TRUE,2)'), 2);
  assert.equal(evaluateWithData('=SWITCH(2,1,"a",2,"b","c")'), 'b');
  assert.equal(evaluateWithData('=CHOOSE(2,"a","b")'), 'b');
  assert.equal(evaluateWithData('=AND(TRUE,1)'), true);
  assert.equal(evaluateWithData('=XOR(TRUE,TRUE,TRUE)'), true);
  assert.equal(evaluateWithData('=ISERROR(1/0)'), true);
  assert.equal(evaluateWithData('=LET(x,3,y,4,x*y)'), 12);
  const err = evaluateWithData('=1/0');
  assert.ok(isError(err));
  assert.equal(err.code, '#DIV/0!');
  assert.equal(evaluateWithData('=NOSUCHFN(1)').code, '#NAME?');
});
test('lookup and dynamic array functions', () => {
  const data = { A1: 1, B1: 'a', A2: 2, B2: 'b', A3: 3, B3: 'c' };
  assert.equal(evaluateWithData('=VLOOKUP(2,A1:B3,2,FALSE)', data), 'b');
  assert.equal(evaluateWithData('=XLOOKUP(9,A1:A3,B1:B3,"none")', data), 'none');
  assert.equal(evaluateWithData('=INDEX(B1:B3,MATCH(3,A1:A3,0))', data), 'c');
  assert.equal(evaluateWithData('=XMATCH("b",B1:B3)', data), 2);
  assert.deepEqual(evaluateWithData('=SEQUENCE(2,2,10,5)'), [[10, 15], [20, 25]]);
  assert.deepEqual(evaluateWithData('=SORT({3;1;2})'), [[1], [2], [3]]);
  assert.deepEqual(evaluateWithData('=UNIQUE({1;1;2})'), [[1], [2]]);
  assert.deepEqual(evaluateWithData('=FILTER({1;2;3},{TRUE;FALSE;TRUE})'), [[1], [3]]);
  assert.deepEqual(evaluateWithData('=TRANSPOSE({1,2;3,4})'), [[1, 3], [2, 4]]);
});
test('dependency graph incremental recalc and cycle detection', () => {
  const [wb, s] = sheetWith([[1], ['=A1+1'], ['=A2+1'], [99]]);
  assert.equal(s.getValue('A3'), 3);
  assert.deepEqual(wb.getDependents('Sheet1', 'A1'), ['Sheet1!A2']);
  assert.deepEqual(wb.getPrecedents('Sheet1', 'A3'), ['Sheet1!A2']);
  s.setCell('A1', 10);
  assert.equal(s.getValue('A3'), 12);
  assert.equal(s.getValue('A4'), 99);
  s.setCell('B1', '=B2+1');
  s.setCell('B2', '=B1+1');
  assert.equal(s.getValue('B1').code, '#CIRC!');
  assert.equal(s.getValue('B2').code, '#CIRC!');
  assert.ok(wb.findCycles().length >= 1);
  s.setCell('B2', 5);
  assert.equal(s.getValue('B1'), 6);
});
test('multi-sheet, cross references and rename', () => {
  const wb = new Workbook();
  const data = wb.addSheet('Data Sheet');
  data.setCell('A1', 7);
  const main = wb.activeSheet;
  main.setCell('A1', "='Data Sheet'!A1*6");
  assert.equal(main.getValue('A1'), 42);
  wb.renameSheet('Data Sheet', 'Inputs');
  assert.equal(main.getFormula('A1'), '=Inputs!A1*6');
  data.setCell('A1', 8);
  assert.equal(main.getValue('A1'), 48);
  assert.deepEqual(wb.sheetNames(), ['Sheet1', 'Inputs']);
});
test('named ranges global and scoped', () => {
  const [wb, s] = sheetWith([[1, 2], [3, 4]]);
  wb.defineName('Total', 'Sheet1!A1:B2');
  wb.defineName('TaxRate', 0.23);
  s.setCell('C1', '=SUM(Total)');
  s.setCell('C2', '=100*TaxRate');
  assert.equal(s.getValue('C1'), 10);
  assert.equal(s.getValue('C2'), 23);
  s.setCell('A1', 10);
  assert.equal(s.getValue('C1'), 19);
  assert.ok(wb.listNames().some((n) => n.name === 'Total'));
});
test('array formulas spill, blocked spill and spill ref', () => {
  const [wb, s] = sheetWith([[1], [2], [3]]);
  s.setCell('B1', '=A1:A3*10');
  assert.equal(s.getValue('B1'), 10);
  assert.equal(s.getValue('B3'), 30);
  assert.deepEqual(s.getCell('B1').spillSize, { rows: 3, cols: 1 });
  s.setCell('C1', '=SUM(B1#)');
  assert.equal(s.getValue('C1'), 60);
  s.setCell('A1', 5);
  assert.equal(s.getValue('C1'), 100);
  const wb2 = new Workbook();
  const s2 = wb2.activeSheet;
  s2.setCell('B2', 'blocker');
  s2.setCell('A1', '=SEQUENCE(2,2)');
  assert.equal(s2.getValue('A1').code, '#SPILL!');
  s2.clearCell('B2');
  assert.equal(s2.getValue('A1'), 1);
  assert.equal(s2.getValue('B2'), 4);
  void wb;
});
test('undo and redo including transactions', () => {
  const [wb, s] = sheetWith([[1]]);
  s.setCell('A1', 2);
  wb.transaction(() => {
    s.setCell('B1', 10);
    s.setCell('B2', 20);
  }, 'bulk');
  assert.equal(s.getValue('B2'), 20);
  assert.equal(wb.undo(), true);
  assert.equal(s.getValue('B1'), null);
  assert.equal(s.getValue('A1'), 2);
  assert.equal(wb.undo(), true);
  assert.equal(s.getValue('A1'), 1);
  assert.equal(wb.redo(), true);
  assert.equal(s.getValue('A1'), 2);
  assert.ok(wb.canRedo());
});
test('CSV and TSV import/export with quoting and formulas', () => {
  const rows = parseCSV('a,b\r\n"hello, world","say ""hi"""\r\n1,TRUE');
  assert.deepEqual(rows, [['a', 'b'], ['hello, world', 'say "hi"'], [1, true]]);
  const wb = new Workbook();
  const info = wb.importCSV('name,amount\napple,3\npear,4\ntotal,=SUM(B2:B3)');
  assert.equal(info.rows, 4);
  assert.equal(wb.activeSheet.getValue('B4'), 7);
  const exported = wb.exportCSV();
  assert.ok(exported.includes('apple,3'));
  assert.ok(exported.includes('total,7'));
  assert.ok(wb.exportCSV({ formulas: true }).includes('=SUM(B2:B3)'));
  assert.deepEqual(parseTSV('a\tb\n1\t2'), [['a', 'b'], [1, 2]]);
  assert.equal(stringifyCSV([['x,y', 1]]), '"x,y",1\r\n');
});
test('sort and filter', () => {
  const [, s] = sheetWith([
    ['name', 'score'],
    ['pear', 30],
    ['apple', 10],
    ['plum', 20],
  ]);
  s.sortRange('A1:B4', { hasHeader: true, keys: [{ offset: 1, order: 'asc' }] });
  assert.deepEqual(s.getRangeValues('A2:B4'), [['apple', 10], ['plum', 20], ['pear', 30]]);
  s.setAutoFilter('A1:B4');
  const visible = s.applyFilter(1, '>=20');
  assert.deepEqual(visible, [1, 3, 4]);
  assert.ok(s.hiddenRows.has(2));
  s.clearFilter();
  assert.equal(s.hiddenRows.size, 0);
});
test('freeze panes and selection model', () => {
  const [, s] = sheetWith([[1, 2], [3, 4]]);
  s.freezeAt('B2');
  assert.deepEqual(s.freeze, { rows: 1, cols: 1 });
  const view = s.getViewport(5, 5, 3, 3);
  assert.deepEqual(view.rows, [1, 5, 6]);
  assert.deepEqual(view.cols, [1, 5, 6]);
  s.selection.select('B2');
  s.selection.move(1, 0, true);
  assert.equal(s.selection.toString(), 'B2:B3');
  assert.equal(s.selection.activeAddress, 'B3');
  assert.ok(s.selection.contains(3, 2));
});
test('number, currency, percent and date formatting', () => {
  assert.equal(formatValue(1234.5, '#,##0.00'), '1,234.50');
  assert.equal(formatValue(0.1234, '0.0%'), '12.3%');
  assert.equal(formatValue(1234.5, '"$"#,##0.00'), '$1,234.50');
  assert.equal(formatValue(-5, '#,##0;[Red](#,##0)'), '(5)');
  assert.equal(formatValue(0, '#,##0;-#,##0;"zero"'), 'zero');
  const [, s] = sheetWith([['=DATE(2024,2,29)']]);
  s.setFormat('A1', 'yyyy-mm-dd');
  assert.equal(s.getDisplayValue('A1'), '2024-02-29');
  s.setFormat('A1', 'mmm d, yyyy');
  assert.equal(s.getDisplayValue('A1'), 'Feb 29, 2024');
  assert.equal(formatValue(1.5, '# ?/?'), '1 1/2');
  assert.equal(formatValue(12345, '0.00E+00'), '1.23E+04');
});
test('conditional formatting rules', () => {
  const [, s] = sheetWith([[5], [15], [25]]);
  s.addConditionalRule({
    range: 'A1:A3', type: 'cellIs', operator: 'greaterThan', value: 10,
    style: { backgroundColor: '#ffcccc', bold: true },
  });
  s.addConditionalRule({ range: 'A1:A3', type: 'colorScale' });
  s.addConditionalRule({
    range: 'A1:A3', type: 'formula', formula: '=$A1>20', style: { color: '#ff0000' },
  });
  const applied = s.getConditionalStyles();
  assert.ok(applied.get('2,1').some((a) => a.style.bold));
  assert.ok(applied.get('3,1').some((a) => a.style.color === '#ff0000'));
  assert.ok(!applied.get('1,1').some((a) => a.style.bold));
  assert.equal(s.getEffectiveStyle('A2').backgroundColor, '#ffcccc');
});
test('data validation list, whole number and custom', () => {
  const [, s] = sheetWith([['red'], [null], [null]]);
  s.addValidation({ range: 'A1:A1', type: 'list', list: ['red', 'green', 'blue'] });
  assert.deepEqual(s.validationOptions('A1'), ['red', 'green', 'blue']);
  assert.equal(s.validateCell('A1', 'green').ok, true);
  assert.equal(s.validateCell('A1', 'purple').ok, false);
  assert.throws(() => s.setCell('A1', 'purple'), /Choose one of/);
  s.addValidation({ range: 'B1:B1', type: 'whole', operator: 'between', min: 1, max: 10 });
  assert.equal(s.validateCell('B1', 5).ok, true);
  assert.equal(s.validateCell('B1', 50).ok, false);
  assert.throws(() => s.setCell('B1', 50));
  s.setCell('B1', 7);
  assert.equal(s.getValue('B1'), 7);
});
test('pivot table with row and column fields', () => {
  const data = [
    ['region', 'product', 'sales'],
    ['north', 'apple', 10],
    ['north', 'pear', 5],
    ['south', 'apple', 7],
    ['south', 'pear', 3],
    ['north', 'apple', 2],
  ];
  const pivot = pivotTable(data, {
    rows: ['region'],
    cols: ['product'],
    values: [{ field: 'sales', agg: 'sum' }],
    rowGrandTotals: true,
  });
  assert.deepEqual(pivot.rowKeys, [['north'], ['south']]);
  const north = pivot.rows[0];
  assert.equal(north[0], 'north');
  assert.ok(north.includes(12));
  assert.ok(north.includes(17));
  const grand = pivot.rows[pivot.rows.length - 1];
  assert.equal(grand[0], 'Grand Total');
  assert.ok(grand.includes(27));
  const wb = new Workbook();
  wb.activeSheet.setCells(data, 'A1');
  const created = wb.createPivot('A1:C6', {
    rows: ['region'], values: [{ field: 'sales', agg: 'average' }],
  }, { targetSheet: 'Pivot', targetCell: 'A1' });
  assert.equal(created.rows[0][0], 'north');
  assert.equal(wb.getSheet('Pivot').getValue('A2'), 'north');
});
test('charts data and SVG rendering', () => {
  const chart = chartFromGrid([
    ['month', 'sales', 'costs'],
    ['Jan', 10, 4],
    ['Feb', 20, 9],
    ['Mar', 15, 6],
  ], { type: 'bar', title: 'Quarter <sales>' });
  assert.deepEqual(chart.categories, ['Jan', 'Feb', 'Mar']);
  assert.equal(chart.series.length, 2);
  const svg = renderChartSVG(chart);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('<rect'));
  assert.ok(svg.includes('Quarter &lt;sales&gt;'));
  assert.ok(svg.includes('Jan'));
  const line = renderChartSVG({ ...chart, type: 'line' });
  assert.ok(line.includes('<path'));
  assert.ok(line.includes('<circle'));
  const pie = renderChartSVG({
    type: 'pie', title: 'Share', categories: ['A', 'B'],
    series: [{ name: 's', values: [75, 25] }],
  });
  assert.ok(pie.includes('75.0%'));
  const [, s] = sheetWith([['x', 'y'], ['a', 3], ['b', 5]]);
  const made = s.createChart('A1:B3', { type: 'column', title: 'T' });
  assert.ok(made.svg.includes('<svg'));
});
test('insert and delete rows update formulas', () => {
  const [, s] = sheetWith([[1], [2], ['=SUM(A1:A2)']]);
  s.insertRows(2, 1);
  assert.equal(s.getFormula('A4'), '=SUM(A1:A3)');
  assert.equal(s.getValue('A4'), 3);
  s.setCell('A2', 10);
  assert.equal(s.getValue('A4'), 13);
  s.deleteRows(2, 1);
  assert.equal(s.getValue('A3'), 3);
  const [, s2] = sheetWith([[5, '=A1*2']]);
  s2.deleteCols(1, 1);
  assert.equal(s2.getValue('A1').code, '#REF!');
});
test('copy translates relative refs, whole column and indirect', () => {
  const [, s] = sheetWith([[1, 10], [2, 20], [3, 30]]);
  s.setCell('C1', '=A1+B1');
  s.copyRange('C1', 'C2');
  assert.equal(s.getFormula('C2'), '=A2+B2');
  assert.equal(s.getValue('C2'), 22);
  s.setCell('D1', '=SUM(A:A)');
  assert.equal(s.getValue('D1'), 6);
  s.setCell('D2', '=INDIRECT("A2")');
  assert.equal(s.getValue('D2'), 2);
  s.setCell('D3', '=SUM(OFFSET(A1,0,1,3,1))');
  assert.equal(s.getValue('D3'), 60);
  s.setCell('A1', 100);
  assert.equal(s.getValue('D1'), 105);
});
test('JSON roundtrip preserves formulas, formats and names', () => {
  const [wb, s] = sheetWith([[2, '=A1*3']]);
  s.setFormat('B1', '0.00');
  wb.defineName('Double', 'Sheet1!A1');
  const restored = Workbook.fromJSON(JSON.parse(JSON.stringify(wb.toJSON())));
  assert.equal(restored.activeSheet.getValue('B1'), 6);
  assert.equal(restored.activeSheet.getDisplayValue('B1'), '6.00');
  restored.activeSheet.setCell('C1', '=Double+1');
  assert.equal(restored.activeSheet.getValue('C1'), 3);
});
test('merge, find/replace and remove duplicates', () => {
  const [wb, s] = sheetWith([
    ['id', 'tag'],
    [1, 'x'],
    [1, 'x'],
    [2, 'y'],
  ]);
  assert.equal(s.removeDuplicates('A1:B4'), 1);
  assert.deepEqual(s.getRangeValues('A1:B3'), [['id', 'tag'], [1, 'x'], [2, 'y']]);
  assert.equal(wb.findAll('x').length, 1);
  assert.equal(wb.replaceAll('x', 'z'), 1);
  assert.equal(s.getValue('B2'), 'z');
  s.merge('A5:B5');
  s.setCell('A5', 'merged');
  assert.ok(s.mergedRangeAt(5, 2));
  assert.equal(s.getValue('A5'), 'merged');
});
