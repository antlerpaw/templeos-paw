import { nameKey } from "./schema.mjs";
import { normalizeFilters } from "./cube.mjs";
import { AggregationLattice } from "./lattice.mjs";
export class QueryPlanner {
  constructor(cube, options = {}) {
    this.cube = cube;
    this.rowCost = options.rowCost ?? 1;
    this.cellCost = options.cellCost ?? 0.5;
    this.bitmapCost = options.bitmapCost ?? 0.1;
    this.hashCost = options.hashCost ?? 1.2;
    this.sortCost = options.sortCost ?? 2;
    this.lattice = options.lattice || null;
  }
  selectivity(filters) {
    const normalized = normalizeFilters(filters);
    let selectivity = 1;
    const details = [];
    for (const filter of normalized) {
      let level = null;
      try {
        level = this.cube.schema.resolveLevel(filter.dimension ? `${filter.dimension}.${filter.level}` : filter.level);
      } catch {
        level = null;
      }
      const cardinality = level ? Math.max(1, level.cardinality()) : 10;
      let estimate;
      switch (filter.op) {
        case "=":
        case "==":
          estimate = 1 / cardinality;
          break;
        case "in":
          estimate = Math.min(1, (filter.values || []).length / cardinality);
          break;
        case "!=":
        case "<>":
          estimate = 1 - 1 / cardinality;
          break;
        case ">":
        case "<":
          estimate = 0.33;
          break;
        case ">=":
        case "<=":
          estimate = 0.4;
          break;
        case "between":
          estimate = 0.25;
          break;
        case "like":
          estimate = 0.1;
          break;
        default:
          estimate = 0.5;
      }
      selectivity *= estimate;
      details.push({ level: filter.level, op: filter.op, cardinality, selectivity: estimate });
    }
    return { selectivity, details };
  }
  estimateGroups(groupBy, filteredRows) {
    const levels = (groupBy || []).map((ref) => {
      try {
        return this.cube.schema.resolveLevel(ref);
      } catch {
        return null;
      }
    });
    let product = 1;
    for (const level of levels) {
      product *= level ? Math.max(1, level.cardinality()) : 10;
    }
    return Math.max(1, Math.min(product, Math.max(1, filteredRows)));
  }
  plan(spec = {}) {
    const groupBy = spec.groupBy || [];
    const filters = spec.filters || spec.where;
    const { selectivity, details } = this.selectivity(filters);
    const factRows = this.cube.rows.length;
    const filteredRows = Math.max(0, Math.round(factRows * selectivity));
    const groups = this.estimateGroups(groupBy, filteredRows || 1);
    const normalized = normalizeFilters(filters);
    const bitmapUsable = normalized.filter((f) => ["=", "==", "in", "between"].includes(f.op));
    const strategies = [];
    strategies.push({
      name: "fact-scan-hash-aggregate",
      cost: factRows * this.rowCost + filteredRows * this.hashCost + groups * this.cellCost,
      rowsScanned: factRows,
      description: "full fact scan with hash grouping",
    });
    if (bitmapUsable.length > 0) {
      const bitmapWords = Math.ceil(factRows / 32);
      strategies.push({
        name: "bitmap-index-scan",
        cost: bitmapUsable.length * bitmapWords * this.bitmapCost + filteredRows * (this.rowCost + this.hashCost),
        rowsScanned: filteredRows,
        description: `bitmap AND over ${bitmapUsable.map((f) => f.level).join(", ")} then fetch ${filteredRows} rows`,
      });
    }
    const cellCount = this.cube.cellCount();
    if (cellCount > 0 && cellCount < factRows) {
      strategies.push({
        name: "molap-cell-scan",
        cost: cellCount * this.cellCost + groups * this.cellCost,
        rowsScanned: cellCount,
        description: `scan ${cellCount} pre-aggregated MOLAP cells (${this.cube.storageType})`,
      });
    }
    if (this.lattice) {
      const queryDims = groupBy.map((ref) => {
        try {
          return this.cube.schema.resolveLevel(ref).qualifiedName();
        } catch {
          return ref;
        }
      });
      const latticeCost = this.lattice.queryCost(queryDims);
      strategies.push({
        name: `cuboid:${latticeCost.cuboid.key}`,
        cost: latticeCost.cost * this.cellCost,
        rowsScanned: latticeCost.cost,
        description: `answer from ${latticeCost.source} cuboid [${latticeCost.cuboid.dimensions.join(", ") || "ALL"}]`,
      });
    }
    for (const [name, view] of this.cube.materializedViews) {
      const viewDims = (view.spec.groupBy || []).map((g) => nameKey(g.split(".").at(-1)));
      const queryDims = groupBy.map((g) => nameKey(g.split(".").at(-1)));
      if (queryDims.every((d) => viewDims.includes(d))) {
        strategies.push({
          name: `materialized-view:${name}`,
          cost: view.rowCount * this.cellCost,
          rowsScanned: view.rowCount,
          description: `rewrite to materialized view ${name}`,
        });
      }
    }
    if (spec.orderBy) {
      for (const strategy of strategies) {
        strategy.cost += groups * Math.log2(Math.max(2, groups)) * this.sortCost * 0.01;
      }
    }
    strategies.sort((a, b) => a.cost - b.cost);
    return {
      spec,
      factRows,
      selectivity,
      filterDetails: details,
      filteredRows,
      estimatedGroups: groups,
      strategies,
      chosen: strategies[0],
      speedupVsFactScan: strategies[0].cost > 0 ? strategies.at(-1).cost / strategies[0].cost : 1,
    };
  }
  explain(spec = {}) {
    const plan = this.plan(spec);
    const lines = [];
    lines.push(`Cube: ${this.cube.name} (${plan.factRows} fact rows, ${this.cube.cellCount()} cells, ${this.cube.storageType})`);
    lines.push(`GroupBy: [${(spec.groupBy || []).join(", ") || "grand total"}]`);
    lines.push(`Measures: [${(spec.measures || this.cube.schema.measureNames()).join(", ")}]`);
    if (plan.filterDetails.length > 0) {
      lines.push("Filters:");
      for (const detail of plan.filterDetails) {
        lines.push(`  ${detail.level} ${detail.op} cardinality=${detail.cardinality} selectivity=${detail.selectivity.toFixed(4)}`);
      }
    }
    lines.push(`Selectivity: ${plan.selectivity.toFixed(4)} -> ~${plan.filteredRows} rows, ~${plan.estimatedGroups} groups`);
    lines.push("Strategies (cheapest first):");
    for (const strategy of plan.strategies) {
      const marker = strategy === plan.chosen ? "*" : " ";
      lines.push(` ${marker} ${strategy.name} cost=${strategy.cost.toFixed(1)} scanned=${strategy.rowsScanned} — ${strategy.description}`);
    }
    lines.push(`Chosen: ${plan.chosen.name}`);
    return lines.join("\n");
  }
  explainAnalyze(spec = {}) {
    const plan = this.plan(spec);
    const start = performance.now();
    const rows = this.cube.query(spec);
    const elapsedMs = performance.now() - start;
    return {
      plan,
      actualRows: rows.length,
      elapsedMs,
      estimateError: plan.estimatedGroups > 0 ? rows.length / plan.estimatedGroups : null,
      rows,
      text: `${this.explain(spec)}\nActual: ${rows.length} rows in ${elapsedMs.toFixed(2)}ms`,
    };
  }
  recommendIndexes(workload) {
    const usage = new Map();
    for (const query of workload) {
      for (const filter of normalizeFilters(query.filters || query.where)) {
        const key = filter.level;
        usage.set(key, (usage.get(key) || 0) + (query.frequency || 1));
      }
      for (const dimension of query.groupBy || []) {
        usage.set(dimension, (usage.get(dimension) || 0) + 0.5 * (query.frequency || 1));
      }
    }
    return [...usage.entries()]
      .map(([column, score]) => {
        let cardinality = null;
        try {
          cardinality = this.cube.schema.resolveLevel(column).cardinality();
        } catch {
          cardinality = null;
        }
        return {
          column,
          score,
          cardinality,
          recommendation: cardinality !== null && cardinality <= 1000 ? "bitmap" : "btree-or-none",
        };
      })
      .sort((a, b) => b.score - a.score);
  }
  recommendMaterialization(workload, budgetRows) {
    const lattice = AggregationLattice.fromCube(this.cube);
    const normalizedWorkload = workload.map((query) => ({
      dimensions: (query.groupBy || query.dimensions || []).map((ref) => {
        try {
          return this.cube.schema.resolveLevel(ref).qualifiedName();
        } catch {
          return ref;
        }
      }),
      frequency: query.frequency || 1,
    }));
    const selection = lattice.selectViews(normalizedWorkload, budgetRows);
    return { lattice, selection, explanation: lattice.explainSelection(selection) };
  }
}
export function estimateQueryCost(cube, spec) {
  return new QueryPlanner(cube).plan(spec);
}
export function explainQuery(cube, spec) {
  return new QueryPlanner(cube).explain(spec);
}
function csvEscape(value, delimiter) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (text.includes(delimiter) || text.includes('"') || text.includes("\n")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}
export function toCSV(rows, options = {}) {
  const delimiter = options.delimiter || ",";
  if (!rows || rows.length === 0) return options.columns ? options.columns.join(delimiter) + "\n" : "";
  const columns = options.columns || Object.keys(rows[0]).filter((k) => options.includeInternal || !k.startsWith("_"));
  const lines = [];
  if (options.header !== false) lines.push(columns.map((c) => csvEscape(c, delimiter)).join(delimiter));
  for (const row of rows) {
    lines.push(columns.map((c) => csvEscape(row[c], delimiter)).join(delimiter));
  }
  return lines.join("\n") + "\n";
}
export function parseCSV(text, options = {}) {
  const delimiter = options.delimiter || ",";
  const records = [];
  let field = "";
  let record = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      record.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      field = "";
      if (record.length > 1 || record[0] !== "") records.push(record);
      record = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  if (records.length === 0) return [];
  const header = options.header === false ? records[0].map((_, i) => `col${i}`) : records[0];
  const dataRecords = options.header === false ? records : records.slice(1);
  return dataRecords.map((values) => {
    const row = {};
    header.forEach((column, i) => {
      row[column] = coerceCsvValue(values[i], options.inferTypes !== false);
    });
    return row;
  });
}
function coerceCsvValue(value, infer) {
  if (value === undefined || value === "") return null;
  if (!infer) return value;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d*\.\d+([eE][-+]?\d+)?$/.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}
export function toJSONExport(rows, options = {}) {
  const clean = rows.map((row) => {
    if (options.includeInternal) return row;
    const out = {};
    for (const [key, value] of Object.entries(row)) {
      if (!key.startsWith("_")) out[key] = value;
    }
    return out;
  });
  return JSON.stringify(clean, null, options.indent ?? 2);
}
export function fromJSONExport(text) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new TypeError("JSON export must be array of rows");
  return parsed;
}
export function toTSV(rows, options = {}) {
  return toCSV(rows, { ...options, delimiter: "\t" });
}
export function formatTable(rows, options = {}) {
  if (!rows || rows.length === 0) return "(no rows)";
  const columns = options.columns || Object.keys(rows[0]).filter((k) => options.includeInternal || !k.startsWith("_"));
  const widths = columns.map((column) => {
    let width = String(column).length;
    for (const row of rows) {
      width = Math.max(width, String(row[column] ?? "").length);
    }
    return Math.min(width, options.maxWidth || 32);
  });
  const formatCell = (value, width, isNumber) => {
    const text = value === null || value === undefined ? "" : String(value);
    const clipped = text.length > width ? text.slice(0, width - 1) + "…" : text;
    return isNumber ? clipped.padStart(width) : clipped.padEnd(width);
  };
  const separator = widths.map((w) => "-".repeat(w)).join("-+-");
  const lines = [];
  lines.push(columns.map((c, i) => formatCell(c, widths[i], false)).join(" | "));
  lines.push(separator);
  for (const row of rows) {
    lines.push(columns.map((c, i) => formatCell(row[c], widths[i], typeof row[c] === "number")).join(" | "));
  }
  lines.push(`(${rows.length} rows)`);
  return lines.join("\n");
}
export function formatMeasure(value, format) {
  if (value === null || value === undefined) return "";
  if (!format) return String(value);
  if (format === "currency") {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  }
  if (format === "percent") return `${(value * 100).toFixed(1)}%`;
  if (format === "percentValue") return `${value.toFixed(1)}%`;
  const decimalsMatch = format.match(/^0\.(0+)$/);
  if (decimalsMatch) return Number(value).toFixed(decimalsMatch[1].length);
  if (format === "#,##0") return new Intl.NumberFormat("en-US").format(Math.round(value));
  if (format === "#,##0.00") {
    return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  }
  return String(value);
}
export function pivotToCSV(pivot, options = {}) {
  const rowKeys = pivot.rows.length ? Object.keys(pivot.rows[0]).filter((k) => !pivot.columns.map(String).includes(k)) : [];
  const columns = [...rowKeys, ...pivot.columns.map(String)];
  return toCSV(pivot.rows, { ...options, columns });
}
export class Exporter {
  constructor(cube) {
    this.cube = cube;
  }
  queryToCSV(spec, options) {
    return toCSV(this.cube.query(spec), options);
  }
  queryToJSON(spec, options) {
    return toJSONExport(this.cube.query(spec), options);
  }
  queryToTable(spec, options) {
    return formatTable(this.cube.query(spec), options);
  }
  cubeToJSON() {
    return JSON.stringify(this.cube.toJSON(), null, 2);
  }
  factsToCSV(options) {
    return toCSV(this.cube.rows, { ...options, includeInternal: true });
  }
}
