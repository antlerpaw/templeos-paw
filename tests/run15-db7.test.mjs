import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createOlapCube, StarSchema, HyperLogLog, BitmapIndex, BitSet,
  rleEncode, rleDecode, deltaEncode, deltaDecode, bitPack, bitUnpack,
  dictionaryCompress, dictionaryDecompress, varintEncode, varintDecode,
  SparseCellStore, DenseCellStore, recommendStorage,
  parseMdx, executeMdx, mdxToRows, parseSql, executeSql, sqlToGroupingSets,
  AggregationLattice, MaterializedViewManager, QueryPlanner,
  toCSV, parseCSV, toJSONExport, fromJSONExport, formatTable,
  cubeGroupingSets, rollupGroupingSets, aggregateValues, expandDateRow,
  QuantileSketch, chooseCompression, icebergCube,
} from "../src/db7/index.mjs";

function makeCube(options = {}) {
  const schema = {
    name: "SalesCube",
    factTable: "fact_sales",
    dimensions: [
      { name: "Time", levels: ["Year", "Quarter", "Month"] },
      { name: "Geography", levels: ["Region", "Country"] },
      { name: "Product", levels: ["Category", "Product"] },
    ],
    measures: [
      { name: "Sales", column: "Sales", aggregation: "sum" },
      { name: "Quantity", column: "Quantity", aggregation: "sum" },
      { name: "AvgPrice", column: "Price", aggregation: "avg" },
      { name: "MaxSale", column: "Sales", aggregation: "max" },
      { name: "MinSale", column: "Sales", aggregation: "min" },
      { name: "Orders", column: "*", aggregation: "count" },
      { name: "Customers", column: "Customer", aggregation: "distinct" },
      { name: "ApproxCustomers", column: "Customer", aggregation: "approxDistinct" },
    ],
    calculatedMembers: [{ name: "SalesPerUnit", expression: "[Measures].[Sales] / [Measures].[Quantity]" }],
  };
  const rows = [
    { Year: 2024, Quarter: "Q1", Month: "Jan", Region: "East", Country: "US", Category: "Food", Product: "Apple", Sales: 100, Quantity: 10, Price: 10, Customer: "c1" },
    { Year: 2024, Quarter: "Q1", Month: "Feb", Region: "East", Country: "US", Category: "Food", Product: "Apple", Sales: 50, Quantity: 5, Price: 10, Customer: "c2" },
    { Year: 2024, Quarter: "Q2", Month: "Apr", Region: "West", Country: "US", Category: "Tech", Product: "Phone", Sales: 1000, Quantity: 2, Price: 500, Customer: "c1" },
    { Year: 2025, Quarter: "Q1", Month: "Jan", Region: "East", Country: "CA", Category: "Food", Product: "Bread", Sales: 30, Quantity: 3, Price: 10, Customer: "c3" },
    { Year: 2025, Quarter: "Q1", Month: "Jan", Region: "West", Country: "US", Category: "Tech", Product: "Phone", Sales: 500, Quantity: 1, Price: 500, Customer: "c4" },
    { Year: 2025, Quarter: "Q2", Month: "May", Region: "East", Country: "US", Category: "Tech", Product: "Laptop", Sales: 2000, Quantity: 1, Price: 2000, Customer: "c2" },
  ];
  return createOlapCube(schema, rows, options);
}

test("star schema build + grand total", () => {
  const cube = makeCube();
  const total = cube.aggregate({ measures: ["Sales", "Orders"] });
  assert.equal(total.Sales, 3680);
  assert.equal(total.Orders, 6);
  assert.equal(cube.stats().rowCount, 6);
});

test("groupBy rollup to Year", () => {
  const cube = makeCube();
  const rows = cube.rollup(["Time.Year"], ["Sales"]);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.Year === 2024).Sales, 1150);
  assert.equal(rows.find((r) => r.Year === 2025).Sales, 2530);
});

test("drilldown Year->Quarter via drillInto", () => {
  const cube = makeCube();
  const rows = cube.drillInto("Time", "Year", 2024, ["Sales"]);
  assert.equal(rows.find((r) => r.Quarter === "Q1").Sales, 150);
  assert.equal(rows.find((r) => r.Quarter === "Q2").Sales, 1000);
});

test("slice and dice", () => {
  const cube = makeCube();
  const sliced = cube.slice("Region", "East", ["Category"], ["Sales"]);
  assert.equal(sliced.find((r) => r.Category === "Food").Sales, 180);
  const diced = cube.dice({ Region: "East", Year: 2025 }, ["Category"], ["Sales"]);
  assert.equal(diced.reduce((s, r) => s + r.Sales, 0), 2030);
});

test("pivot rows x columns with totals", () => {
  const cube = makeCube();
  const pivot = cube.pivot(["Year"], "Region", "Sales");
  assert.deepEqual(pivot.columns, ["East", "West"]);
  assert.equal(pivot.rows.find((r) => r.Year === 2024).East, 150);
  assert.equal(pivot.totals.West, 1500);
});

test("aggregations avg/min/max/distinct", () => {
  const cube = makeCube();
  const total = cube.aggregate();
  assert.equal(total.MaxSale, 2000);
  assert.equal(total.MinSale, 30);
  assert.equal(total.Customers, 4);
  assert.ok(Math.abs(total.AvgPrice - (10 + 10 + 500 + 10 + 500 + 2000) / 6) < 1e-9);
});

test("HLL approx distinct close + merge", () => {
  const hll = new HyperLogLog(12);
  for (let i = 0; i < 10000; i++) hll.add(`user-${i}`);
  assert.ok(Math.abs(hll.count() - 10000) / 10000 < 0.05, `estimate ${hll.count()}`);
  const a = new HyperLogLog(10); a.addAll(["a", "b", "c"]);
  const b = new HyperLogLog(10); b.addAll(["c", "d"]);
  a.merge(b);
  assert.ok(Math.abs(a.count() - 4) <= 1);
  const cube = makeCube();
  assert.ok(Math.abs(cube.aggregate().ApproxCustomers - 4) <= 1);
});

test("calculated member", () => {
  const cube = makeCube();
  const row = cube.aggregate({ measures: ["SalesPerUnit"] });
  assert.ok(Math.abs(row.SalesPerUnit - 3680 / 22) < 1e-9);
});

test("hierarchy ancestors/descendants/children", () => {
  const cube = makeCube();
  assert.deepEqual(cube.children("Time", "Year", 2024).sort(), ["Q1", "Q2"]);
  assert.equal(cube.parent("Geography", "Country", "CA"), "East");
  const hier = cube.schema.dimension("Time").defaultHierarchy;
  assert.ok(hier.isAncestor("Year", 2024, "Month", "Jan") || hier.isAncestor("Year", 2025, "Month", "Jan"));
  assert.ok(hier.descendantsOf("Year", 2024, "Quarter").includes("Q1"));
});

test("bitmap index select/range/intersect", () => {
  const cube = makeCube();
  const idx = new BitmapIndex("Region").build(cube.rows);
  assert.equal(idx.cardinality("East"), 4);
  assert.deepEqual(idx.select(["West"]).toArray(), [2, 4]);
  const years = new BitmapIndex("Year").build(cube.rows);
  assert.equal(idx.get("East").and(years.get(2025)).cardinality(), 2);
  assert.equal(years.range(2025, 2025).cardinality(), 3);
  const bs = BitSet.fromArray([1, 3, 5], 8);
  assert.equal(bs.not(8).cardinality(), 5);
});

test("sparse and dense MOLAP storage", () => {
  const sparse = makeCube({ storage: "sparse" });
  assert.ok(sparse.baseCells instanceof SparseCellStore);
  assert.ok(sparse.cellCount() > 0 && sparse.density() > 0);
  const dense = makeCube({ storage: "dense" });
  assert.ok(dense.baseCells instanceof DenseCellStore);
  assert.equal(dense.aggregate({ measures: ["Sales"] }).Sales, 3680);
  assert.equal(recommendStorage([1000, 1000, 1000], 10).storage, "sparse");
  assert.equal(recommendStorage([2, 2], 4).storage, "dense");
});

test("compression roundtrips", () => {
  assert.deepEqual(rleDecode(rleEncode(["a", "a", "b", "b", "b"])), ["a", "a", "b", "b", "b"]);
  assert.deepEqual(deltaDecode(deltaEncode([10, 12, 15, 15])), [10, 12, 15, 15]);
  assert.deepEqual(bitUnpack(bitPack([0, 1, 5, 7, 3], 3), 5, 3), [0, 1, 5, 7, 3]);
  assert.deepEqual(varintDecode(varintEncode([0, -1, 300, -3000]), 4), [0, -1, 300, -3000]);
  const dict = dictionaryCompress(["x", "y", "x", "x", "z"]);
  assert.deepEqual(dictionaryDecompress(dict), ["x", "y", "x", "x", "z"]);
  assert.ok(chooseCompression(["a", "a", "a", "a"]).best);
});

test("MDX basic columns/rows/slicer", () => {
  const cube = makeCube();
  const result = executeMdx(cube, `
    SELECT {[Measures].[Sales]} ON COLUMNS,
           {[Time].[Year].Members} ON ROWS
    FROM [SalesCube]
    WHERE ([Geography].[Region].[East])`);
  assert.equal(result.rows.length, 2);
  assert.equal(result.cells[0][0], 150);
  assert.equal(result.cells[1][0], 2030);
});

test("MDX crossjoin + non empty + calculated", () => {
  const cube = makeCube();
  const result = cube.mdx(`
    WITH MEMBER [Measures].[Double] AS [Measures].[Sales] * 2
    SELECT {[Measures].[Double]} ON COLUMNS,
           NON EMPTY CROSSJOIN({[Time].[Year].Members}, {[Geography].[Region].Members}) ON ROWS
    FROM [SalesCube]`);
  assert.ok(result.rows.length >= 3);
  assert.ok(result.cells.flat().includes(300));
  const flat = mdxToRows(result);
  assert.ok(flat.length === result.rows.length);
});

test("MDX TOPCOUNT and ORDER", () => {
  const cube = makeCube();
  const top = cube.mdx(`
    SELECT {[Measures].[Sales]} ON COLUMNS,
           TOPCOUNT({[Product].[Product].Members}, 2, [Measures].[Sales]) ON ROWS
    FROM [SalesCube]`);
  assert.equal(top.rows.length, 2);
  assert.equal(top.rows[0].tuple[0], "Laptop");
  const ast = parseMdx("SELECT {[Measures].[Sales]} ON COLUMNS FROM [SalesCube]");
  assert.equal(ast.cube, "SalesCube");
});

test("SQL GROUP BY + HAVING + ORDER + LIMIT", () => {
  const cube = makeCube();
  const rows = executeSql(cube, `
    SELECT Region, SUM(Sales) AS total, COUNT(*) AS n
    FROM fact_sales WHERE Year >= 2024
    GROUP BY Region HAVING SUM(Sales) > 1000
    ORDER BY total DESC LIMIT 1`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].Region, "East");
  assert.equal(rows[0].total, 2180);
});

test("SQL GROUP BY CUBE with GROUPING()", () => {
  const cube = makeCube();
  const rows = cube.sql(`
    SELECT Year, Region, SUM(Sales) AS total, GROUPING(Year) AS g_year, GROUPING(Region) AS g_region
    FROM fact_sales GROUP BY CUBE(Year, Region) ORDER BY total DESC`);
  assert.equal(rows.length, 2 * 2 + 2 + 2 + 1);
  const grand = rows.find((r) => r.g_year === 1 && r.g_region === 1);
  assert.equal(grand.total, 3680);
  assert.equal(grand.Year, null);
});

test("SQL ROLLUP and GROUPING SETS", () => {
  const cube = makeCube();
  const rollup = cube.sql(`SELECT Year, Quarter, SUM(Sales) AS total FROM fact_sales GROUP BY ROLLUP(Year, Quarter)`);
  assert.ok(rollup.some((r) => r.Year === null && r.total === 3680));
  assert.ok(rollup.some((r) => r.Year === 2024 && r.Quarter === null && r.total === 1150));
  const sets = cube.sql(`SELECT Region, Category, SUM(Sales) AS total FROM fact_sales GROUP BY GROUPING SETS ((Region), (Category), ())`);
  assert.ok(sets.some((r) => r.Region === null && r.Category === null && r.total === 3680));
  assert.deepEqual(sqlToGroupingSets("SELECT Year FROM f GROUP BY ROLLUP(Year, Quarter)"), [["Year", "Quarter"], ["Year"], []]);
  assert.equal(parseSql("SELECT COUNT(DISTINCT Customer) AS c FROM f").select[0].aggregation, "distinct");
});

test("SQL distinct count + where IN/BETWEEN", () => {
  const cube = makeCube();
  const rows = cube.sql(`SELECT COUNT(DISTINCT Customer) AS c FROM fact_sales WHERE Region IN ('East') AND Year BETWEEN 2024 AND 2025`);
  assert.equal(rows[0].c, 3);
});

test("grouping sets helpers", () => {
  assert.equal(cubeGroupingSets(["A", "B", "C"]).length, 8);
  assert.deepEqual(rollupGroupingSets(["A", "B"]), [["A", "B"], ["A"], []]);
  const cube = makeCube();
  const rows = cube.query({ groupBy: ["Year"], measures: ["Sales"], having: { measure: "Sales", op: ">", value: 2000 } });
  assert.equal(rows.length, 1);
});

test("lattice selection + materialize + answer", () => {
  const cube = makeCube();
  const lattice = AggregationLattice.fromCube(cube, ["Time.Year", "Geography.Region", "Product.Category"]);
  assert.equal(lattice.all().length, 8);
  const workload = [
    { dimensions: ["Time.Year"], frequency: 10 },
    { dimensions: ["Geography.Region"], frequency: 5 },
    { dimensions: ["Time.Year", "Geography.Region"], frequency: 3 },
  ];
  const selection = lattice.selectViews(workload, 100);
  assert.ok(selection.selected.length >= 2);
  assert.ok(selection.totalCostAfter <= selection.totalCostBefore);
  assert.ok(lattice.explainSelection(selection).includes("cuboids"));
  const yearCuboid = lattice.cuboid(["Time.Year"]);
  lattice.materialize(cube, yearCuboid, ["Sales"]);
  assert.equal(yearCuboid.actualRows, 2);
  const answered = lattice.answerFromCuboid(yearCuboid, ["Time.Year"], ["Sales"]);
  assert.equal(answered.reduce((s, r) => s + r.Sales, 0), 3680);
});

test("materialized views + manager + incremental refresh", () => {
  const cube = makeCube();
  const manager = new MaterializedViewManager(cube);
  manager.define("byYear", { groupBy: ["Year"], measures: ["Sales"] });
  assert.equal(cube.getMaterializedView("byYear").rowCount, 2);
  const before = cube.version;
  const result = cube.incrementalRefresh(
    [{ Year: 2026, Quarter: "Q1", Month: "Jan", Region: "East", Country: "US", Category: "Food", Product: "Apple", Sales: 70, Quantity: 7, Price: 10, Customer: "c9" }],
    { watermarkColumn: "Year", watermark: 2025 },
  );
  assert.equal(result.count, 1);
  assert.equal(result.watermark, 2026);
  assert.ok(cube.version > before);
  assert.equal(cube.getMaterializedView("byYear").rowCount, 3);
  assert.equal(cube.aggregate({ measures: ["Sales"] }).Sales, 3750);
  const viaManager = manager.query({ groupBy: ["Year"], measures: ["Sales"] });
  assert.ok(viaManager.source.startsWith("view:") || viaManager.source === "cube");
});

test("insert/delete/update incremental", () => {
  const cube = makeCube();
  cube.insert([{ Year: 2025, Quarter: "Q3", Month: "Jul", Region: "West", Country: "US", Category: "Food", Product: "Apple", Sales: 20, Quantity: 2, Price: 10, Customer: "c1" }]);
  assert.equal(cube.aggregate({ measures: ["Sales"] }).Sales, 3700);
  cube.updateWhere((r) => r.Product === "Bread", { Sales: 40 });
  assert.equal(cube.aggregate({ measures: ["Sales"] }).Sales, 3710);
  const deleted = cube.deleteWhere((r) => r.Product === "Bread");
  assert.equal(deleted.count, 1);
  assert.equal(cube.aggregate({ measures: ["Sales"] }).Sales, 3670);
});

test("window running total / rank / lag / share", () => {
  const cube = makeCube();
  const rows = cube.runningTotal(["Year"], "Sales", ["Year"]);
  assert.equal(rows[0].Sales_runningTotal, 1150);
  assert.equal(rows[1].Sales_runningTotal, 3680);
  assert.equal(rows[1]._rank, 1);
  assert.ok(Math.abs(rows[0].Sales_percentOfTotal + rows[1].Sales_percentOfTotal - 100) < 1e-9);
  const share = cube.shareOfTotal(["Region"], "Sales");
  assert.ok(Math.abs(share.reduce((s, r) => s + r.Sales_share, 0) - 1) < 1e-9);
  const pop = cube.periodOverPeriod([], "Sales", "Year");
  assert.equal(pop[1].Sales_delta, 2530 - 1150);
});

test("topN / bottomN", () => {
  const cube = makeCube();
  const top = cube.topN(2, "Sales", ["Product"]);
  assert.equal(top[0].Product, "Laptop");
  assert.equal(top[0]._rank, 1);
  assert.equal(cube.bottomN(1, "Sales", ["Product"])[0].Product, "Bread");
});

test("planner cost + explain", () => {
  const cube = makeCube();
  const planner = new QueryPlanner(cube);
  const plan = planner.plan({ groupBy: ["Year"], measures: ["Sales"], filters: { Region: "East" } });
  assert.ok(plan.chosen.cost > 0);
  assert.ok(plan.selectivity < 1);
  assert.ok(planner.explain({ groupBy: ["Year"], filters: { Region: "East" } }).includes("Chosen:"));
  const analyzed = planner.explainAnalyze({ groupBy: ["Year"], measures: ["Sales"] });
  assert.equal(analyzed.actualRows, 2);
  assert.ok(planner.recommendIndexes([{ groupBy: ["Year"], filters: { Region: "East" }, frequency: 5 }]).length > 0);
});

test("export CSV/JSON roundtrip + table", () => {
  const cube = makeCube();
  const rows = cube.query({ groupBy: ["Year"], measures: ["Sales"] });
  const csv = toCSV(rows, { columns: ["Year", "Sales"] });
  assert.ok(csv.startsWith("Year,Sales"));
  const parsed = parseCSV(csv);
  assert.equal(parsed[0].Sales, 1150);
  const json = toJSONExport(rows);
  assert.equal(fromJSONExport(json).length, 2);
  assert.ok(formatTable(rows, { columns: ["Year", "Sales"] }).includes("1150"));
  const quoted = parseCSV('name,note\n"a,b","say ""hi"""\n');
  assert.equal(quoted[0].name, "a,b");
});

test("schema validation, snowflake plan, date expansion, quantile", () => {
  const schema = new StarSchema({ name: "X", dimensions: [{ name: "Time", levels: ["Year"] }], measures: [{ name: "Sales", column: "Sales" }] });
  assert.equal(schema.validateRows([{ Year: 2024, Sales: "oops" }]).valid, false);
  const cube = makeCube();
  assert.ok(cube.schema.snowflakeJoinPlan().length >= 6);
  const expanded = expandDateRow({ Date: "2024-02-15" });
  assert.equal(expanded.Year, 2024);
  assert.equal(expanded.Quarter, "Q1");
  const sketch = new QuantileSketch(50);
  for (let i = 1; i <= 100; i++) sketch.add(i);
  assert.ok(Math.abs(sketch.median() - 50) <= 3);
  assert.equal(aggregateValues([1, 2, 3, 4], "avg"), 2.5);
  assert.ok(icebergCube(cube, ["Region"], ["Sales"], 3).length >= 1);
});

test("cube JSON serialization roundtrip", () => {
  const cube = makeCube();
  const { Cube } = cube.constructor ? { Cube: cube.constructor } : {};
  const restored = Cube.fromJSON(JSON.parse(JSON.stringify(cube.toJSON())));
  assert.equal(restored.aggregate({ measures: ["Sales"] }).Sales, 3680);
});
