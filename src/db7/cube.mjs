import { StarSchema, memberKey, nameKey, evaluateArithmetic } from "./schema.mjs";
import { MeasureStateSet, createState } from "./aggregators.mjs";
import { BitmapIndex, SparseCellStore, DenseCellStore, recommendStorage, intersectBitmaps } from "./storage.mjs";
export function normalizeFilters(filters) {
  if (!filters) return [];
  if (Array.isArray(filters)) {
    return filters.map((f) => {
      if (f && typeof f === "object" && ("level" in f || "column" in f || "dimension" in f)) {
        return {
          dimension: f.dimension || null,
          level: f.level || f.column || f.dimension,
          op: f.op || "=",
          value: f.value,
          values: f.values || null,
        };
      }
      throw new TypeError("filter objects need level/column");
    });
  }
  if (typeof filters === "object") {
    return Object.entries(filters).map(([level, value]) => {
      if (Array.isArray(value)) return { dimension: null, level, op: "in", value: null, values: value };
      if (value && typeof value === "object" && "op" in value) {
        return { dimension: null, level, op: value.op, value: value.value, values: value.values || null };
      }
      return { dimension: null, level, op: "=", value, values: null };
    });
  }
  throw new TypeError("filters must be object or array");
}
export function matchFilter(actual, filter) {
  const { op, value, values } = filter;
  switch (op) {
    case "=":
    case "==":
    case "eq":
      return memberKey(actual) === memberKey(value);
    case "!=":
    case "<>":
    case "ne":
      return memberKey(actual) !== memberKey(value);
    case ">":
      return actual > value;
    case ">=":
      return actual >= value;
    case "<":
      return actual < value;
    case "<=":
      return actual <= value;
    case "in":
      return (values || []).some((v) => memberKey(actual) === memberKey(v));
    case "not in":
    case "notin":
      return !(values || []).some((v) => memberKey(actual) === memberKey(v));
    case "between":
      return actual >= values[0] && actual <= values[1];
    case "like": {
      const pattern = String(value).replace(/%/g, ".*").replace(/_/g, ".");
      return new RegExp(`^${pattern}$`, "i").test(String(actual));
    }
    case "is null":
      return actual === null || actual === undefined;
    case "is not null":
      return actual !== null && actual !== undefined;
    default:
      throw new Error(`unsupported filter operator ${op}`);
  }
}
export function compareValues(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}
export function sortRows(rows, orderBy) {
  if (!orderBy || orderBy.length === 0) return rows;
  const specs = (Array.isArray(orderBy) ? orderBy : [orderBy]).map((spec) => {
    if (typeof spec === "string") {
      const desc = spec.startsWith("-");
      return { key: desc ? spec.slice(1) : spec, direction: desc ? -1 : 1 };
    }
    return { key: spec.key || spec.column || spec.measure, direction: spec.direction === "desc" || spec.desc ? -1 : 1 };
  });
  return [...rows].sort((a, b) => {
    for (const spec of specs) {
      const cmp = compareValues(a[spec.key], b[spec.key]);
      if (cmp !== 0) return cmp * spec.direction;
    }
    return 0;
  });
}
export class Cube {
  constructor(schema, options = {}) {
    this.schema = schema instanceof StarSchema ? schema : new StarSchema(schema);
    this.name = options.name || this.schema.name || "Cube";
    this.storageType = options.storage || "sparse";
    this.rows = [];
    this.bitmapIndexes = new Map();
    this.baseCells = null;
    this.baseLevels = [];
    this.version = 0;
    this.lastRefresh = null;
    this.incrementalLog = [];
    this.materializedViews = new Map();
    this.queryStats = { queries: 0, rowsScanned: 0, cellsScanned: 0, cacheHits: 0 };
    this.resultCache = new Map();
    this.cacheEnabled = options.cache !== false;
  }
  build(rows, options = {}) {
    const validation = this.schema.validateRows(rows);
    if (!validation.valid && options.strict) {
      throw new Error(`invalid fact rows: ${validation.errors.slice(0, 5).join("; ")}`);
    }
    this.schema.clearMembers();
    this.rows = rows.map((row) => ({ ...row }));
    for (const row of this.rows) this.schema.registerRow(row);
    this.buildBitmapIndexes();
    this.buildBaseCells(options);
    this.version++;
    this.lastRefresh = new Date().toISOString();
    this.resultCache.clear();
    return this;
  }
  buildBitmapIndexes() {
    this.bitmapIndexes.clear();
    for (const level of this.schema.allLevels()) {
      const index = new BitmapIndex(level.attribute);
      index.build(this.rows);
      this.bitmapIndexes.set(nameKey(level.attribute), index);
      this.bitmapIndexes.set(nameKey(level.qualifiedName()), index);
    }
    return this;
  }
  finestLevels() {
    const levels = [];
    for (const dimension of this.schema.dimensions.values()) {
      levels.push(dimension.levels().at(-1));
    }
    return levels;
  }
  buildBaseCells(options = {}) {
    this.baseLevels = this.finestLevels();
    const cardinalities = this.baseLevels.map((l) => Math.max(1, l.cardinality()));
    const recommendation = recommendStorage(cardinalities, this.rows.length);
    const chosen = options.storage || (this.storageType === "auto" ? recommendation.storage : this.storageType);
    this.storageType = chosen;
    this.storageRecommendation = recommendation;
    const measures = [...this.schema.measures.values()];
    if (chosen === "dense") {
      this.baseCells = new DenseCellStore(cardinalities);
      const encoders = this.baseLevels.map((level) => {
        const map = new Map();
        level.memberValues().forEach((value, i) => map.set(memberKey(value), i));
        return map;
      });
      this.baseEncoders = encoders;
      for (const row of this.rows) {
        const coords = this.baseLevels.map((level, i) => encoders[i].get(memberKey(row[level.attribute])) ?? 0);
        const cell = this.baseCells.getOrCreate(coords, () => new MeasureStateSet(measures));
        cell.addRow(row);
      }
    } else {
      this.baseCells = new SparseCellStore();
      for (const row of this.rows) {
        const parts = this.baseLevels.map((level) => row[level.attribute]);
        const cell = this.baseCells.getOrCreate(parts, () => new MeasureStateSet(measures));
        cell.addRow(row);
      }
    }
    return this;
  }
  cellCount() {
    return this.baseCells ? this.baseCells.size() : 0;
  }
  density() {
    if (!this.baseCells) return 0;
    if (this.baseCells instanceof DenseCellStore) return this.baseCells.density();
    return this.baseCells.density(this.baseLevels.map((l) => l.cardinality()));
  }
  stats() {
    return {
      name: this.name,
      rowCount: this.rows.length,
      cellCount: this.cellCount(),
      storage: this.storageType,
      density: this.density(),
      version: this.version,
      lastRefresh: this.lastRefresh,
      dimensions: this.schema.dimensionNames(),
      measures: this.schema.measureNames(),
      cardinalities: Object.fromEntries(this.schema.allLevels().map((l) => [l.qualifiedName(), l.cardinality()])),
      bitmapIndexes: [...new Set(this.bitmapIndexes.values())].map((i) => i.stats()),
      queryStats: { ...this.queryStats },
      materializedViews: [...this.materializedViews.keys()],
    };
  }
  resolveGroupLevels(groupBy = []) {
    return groupBy.map((ref) => this.schema.resolveLevel(ref));
  }
  resolveMeasures(measureRefs) {
    if (!measureRefs || measureRefs.length === 0) {
      return { measures: [...this.schema.measures.values()], calculated: [...this.schema.calculatedMembers.values()] };
    }
    const measures = [];
    const calculated = [];
    for (const ref of measureRefs) {
      const resolved = this.schema.resolveMeasure(ref);
      if (resolved.expression !== undefined && resolved.aggregation === undefined) {
        calculated.push(resolved);
      } else {
        measures.push(resolved);
      }
    }
    if (calculated.length > 0) {
      for (const measure of this.schema.measures.values()) {
        if (!measures.some((m) => m.name === measure.name)) measures.push(measure);
      }
    }
    return { measures, calculated };
  }
  filteredRowIndices(filters) {
    const normalized = normalizeFilters(filters);
    if (normalized.length === 0) return null;
    const bitmaps = [];
    const residual = [];
    for (const filter of normalized) {
      let level = null;
      try {
        level = this.schema.resolveLevel(filter.dimension ? `${filter.dimension}.${filter.level}` : filter.level);
      } catch {
        level = null;
      }
      const attribute = level ? level.attribute : filter.level;
      const index = this.bitmapIndexes.get(nameKey(attribute));
      if (index && (filter.op === "=" || filter.op === "==")) {
        bitmaps.push(index.get(filter.value));
      } else if (index && filter.op === "in") {
        bitmaps.push(index.select(filter.values || []));
      } else if (index && filter.op === "between") {
        bitmaps.push(index.range(filter.values[0], filter.values[1]));
      } else {
        residual.push({ ...filter, attribute });
      }
    }
    let indices;
    if (bitmaps.length > 0) {
      indices = intersectBitmaps(bitmaps).toArray();
    } else {
      indices = this.rows.map((_, i) => i);
    }
    if (residual.length > 0) {
      indices = indices.filter((i) => residual.every((f) => matchFilter(this.rows[i][f.attribute], f)));
    }
    return indices;
  }
  query(spec = {}) {
    const groupBy = spec.groupBy || spec.dimensions || [];
    const levels = this.resolveGroupLevels(groupBy);
    const { measures, calculated } = this.resolveMeasures(spec.measures);
    const cacheKey = this.cacheEnabled && !spec.noCache ? JSON.stringify(spec) + `@${this.version}` : null;
    if (cacheKey && this.resultCache.has(cacheKey)) {
      this.queryStats.cacheHits++;
      return structuredClone(this.resultCache.get(cacheKey));
    }
    this.queryStats.queries++;
    const indices = this.filteredRowIndices(spec.filters || spec.where || spec.slice);
    const groups = new Map();
    const scan = (row) => {
      const parts = levels.map((level) => row[level.attribute] ?? null);
      const key = parts.map(memberKey).join("\u0001");
      if (!groups.has(key)) {
        groups.set(key, { parts, state: new MeasureStateSet(measures) });
      }
      groups.get(key).state.addRow(row);
    };
    if (indices === null) {
      this.queryStats.rowsScanned += this.rows.length;
      for (const row of this.rows) scan(row);
    } else {
      this.queryStats.rowsScanned += indices.length;
      for (const index of indices) scan(this.rows[index]);
    }
    if (levels.length === 0 && groups.size === 0) {
      groups.set("", { parts: [], state: new MeasureStateSet(measures) });
    }
    let result = [];
    for (const group of groups.values()) {
      const row = {};
      levels.forEach((level, i) => {
        row[level.name] = group.parts[i];
        row[level.qualifiedName()] = group.parts[i];
      });
      const finalized = group.state.finalize();
      for (const measure of measures) row[measure.name] = finalized[measure.name];
      row._count = finalized._count;
      for (const calc of calculated) {
        row[calc.name] = evaluateArithmetic(calc.expression, row);
      }
      result.push(row);
    }
    if (spec.having) result = result.filter((row) => evaluateHaving(row, spec.having));
    if (spec.nonEmpty) {
      result = result.filter((row) => measures.some((m) => row[m.name] !== null && row[m.name] !== 0) || row._count > 0);
    }
    const orderBy = spec.orderBy || (levels.length ? levels.map((l) => l.name) : null);
    result = sortRows(result, orderBy);
    if (spec.offset) result = result.slice(spec.offset);
    if (spec.limit !== undefined && spec.limit !== null) result = result.slice(0, spec.limit);
    if (spec.includeQualified === false) {
      result = result.map((row) => {
        const clean = {};
        for (const [key, value] of Object.entries(row)) {
          if (!key.includes(".")) clean[key] = value;
        }
        return clean;
      });
    }
    if (cacheKey) this.resultCache.set(cacheKey, structuredClone(result));
    return result;
  }
  aggregate(spec = {}) {
    const rows = this.query({ ...spec, groupBy: [] });
    return rows[0] || {};
  }
  rollup(groupBy, measures, filters) {
    return this.query({ groupBy, measures, filters });
  }
  drilldown(currentGroupBy, addLevel, measures, filters) {
    const groupBy = [...currentGroupBy];
    if (!groupBy.some((g) => nameKey(g) === nameKey(addLevel))) groupBy.push(addLevel);
    return this.query({ groupBy, measures, filters });
  }
  drillDown(...args) {
    return this.drilldown(...args);
  }
  rollUpTo(dimensionName, levelName, measures, filters) {
    const dimension = this.schema.dimension(dimensionName);
    if (!dimension) throw new Error(`unknown dimension ${dimensionName}`);
    const level = dimension.level(levelName);
    if (!level) throw new Error(`unknown level ${levelName}`);
    return this.query({ groupBy: [level.qualifiedName()], measures, filters });
  }
  drillInto(dimensionName, fromLevel, memberValue, measures) {
    const dimension = this.schema.dimension(dimensionName);
    if (!dimension) throw new Error(`unknown dimension ${dimensionName}`);
    const hierarchy = dimension.defaultHierarchy;
    const child = hierarchy.childLevel(fromLevel);
    if (!child) throw new Error(`no finer level below ${fromLevel}`);
    return this.query({
      groupBy: [child.qualifiedName()],
      measures,
      filters: [{ dimension: dimensionName, level: fromLevel, op: "=", value: memberValue }],
    });
  }
  slice(dimensionOrLevel, value, groupBy = [], measures) {
    const filters = [{ level: dimensionOrLevel, op: "=", value }];
    return this.query({ groupBy, measures, filters });
  }
  dice(filters, groupBy = [], measures) {
    return this.query({ groupBy, measures, filters });
  }
  pivot(rowGroupBy, columnLevel, measureName, filters) {
    const measure = measureName || this.schema.measureNames()[0];
    const rows = this.query({ groupBy: [...rowGroupBy, columnLevel], measures: [measure], filters });
    const columnLevelObj = this.schema.resolveLevel(columnLevel);
    const rowLevels = this.resolveGroupLevels(rowGroupBy);
    const columns = [...new Set(rows.map((r) => r[columnLevelObj.name]))].sort(compareValues);
    const pivotMap = new Map();
    for (const row of rows) {
      const rowKey = rowLevels.map((l) => memberKey(row[l.name])).join("\u0001");
      if (!pivotMap.has(rowKey)) {
        const entry = {};
        for (const level of rowLevels) entry[level.name] = row[level.name];
        for (const column of columns) entry[String(column)] = null;
        pivotMap.set(rowKey, entry);
      }
      pivotMap.get(rowKey)[String(row[columnLevelObj.name])] = row[measure];
    }
    const pivotRows = sortRows([...pivotMap.values()], rowLevels.map((l) => l.name));
    const totals = {};
    for (const column of columns) {
      totals[String(column)] = pivotRows.reduce((sum, r) => sum + (r[String(column)] || 0), 0);
    }
    return { columns, rows: pivotRows, totals, measure, rowGroupBy, columnLevel: columnLevelObj.name };
  }
  crossJoin(levelA, levelB, measures, filters) {
    return this.query({ groupBy: [levelA, levelB], measures, filters, nonEmpty: true });
  }
  topN(n, measureName, groupBy, filters, direction = "desc") {
    const rows = this.query({ groupBy, measures: measureName ? [measureName] : undefined, filters });
    const key = measureName || this.schema.measureNames()[0];
    const sorted = sortRows(rows, [{ key, direction }]);
    return sorted.slice(0, n).map((row, i) => ({ ...row, _rank: i + 1 }));
  }
  bottomN(n, measureName, groupBy, filters) {
    return this.topN(n, measureName, groupBy, filters, "asc");
  }
  members(levelRef) {
    const level = this.schema.resolveLevel(levelRef);
    return level.memberValues();
  }
  children(dimensionName, levelName, value) {
    const dimension = this.schema.dimension(dimensionName);
    if (!dimension) throw new Error(`unknown dimension ${dimensionName}`);
    const hierarchy = dimension.defaultHierarchy;
    const child = hierarchy.childLevel(levelName);
    if (!child) return [];
    return child.children(value);
  }
  parent(dimensionName, levelName, value) {
    const dimension = this.schema.dimension(dimensionName);
    if (!dimension) throw new Error(`unknown dimension ${dimensionName}`);
    const level = dimension.level(levelName);
    return level ? level.parent(value) : null;
  }
  insert(rows) {
    const list = Array.isArray(rows) ? rows : [rows];
    const startIndex = this.rows.length;
    for (const row of list) {
      const copy = { ...row };
      this.rows.push(copy);
      this.schema.registerRow(copy);
    }
    this.buildBitmapIndexes();
    this.buildBaseCells();
    this.version++;
    this.lastRefresh = new Date().toISOString();
    this.resultCache.clear();
    const entry = { type: "insert", count: list.length, fromIndex: startIndex, at: this.lastRefresh, version: this.version };
    this.incrementalLog.push(entry);
    this.refreshMaterializedViews("incremental", list);
    return entry;
  }
  deleteWhere(predicate) {
    const before = this.rows.length;
    const removed = [];
    this.rows = this.rows.filter((row) => {
      if (predicate(row)) {
        removed.push(row);
        return false;
      }
      return true;
    });
    this.schema.clearMembers();
    for (const row of this.rows) this.schema.registerRow(row);
    this.buildBitmapIndexes();
    this.buildBaseCells();
    this.version++;
    this.lastRefresh = new Date().toISOString();
    this.resultCache.clear();
    const entry = { type: "delete", count: before - this.rows.length, at: this.lastRefresh, version: this.version };
    this.incrementalLog.push(entry);
    this.refreshMaterializedViews("full");
    return { ...entry, removed };
  }
  updateWhere(predicate, patch) {
    let count = 0;
    this.rows = this.rows.map((row) => {
      if (!predicate(row)) return row;
      count++;
      const updated = { ...row, ...(typeof patch === "function" ? patch(row) : patch) };
      return updated;
    });
    this.schema.clearMembers();
    for (const row of this.rows) this.schema.registerRow(row);
    this.buildBitmapIndexes();
    this.buildBaseCells();
    this.version++;
    this.lastRefresh = new Date().toISOString();
    this.resultCache.clear();
    const entry = { type: "update", count, at: this.lastRefresh, version: this.version };
    this.incrementalLog.push(entry);
    this.refreshMaterializedViews("full");
    return entry;
  }
  incrementalRefresh(newRows, options = {}) {
    if (options.watermarkColumn) {
      const watermark = options.watermark;
      const fresh = newRows.filter((row) => watermark === undefined || row[options.watermarkColumn] > watermark);
      const result = this.insert(fresh);
      const newWatermark = fresh.reduce(
        (max, row) => (max === null || row[options.watermarkColumn] > max ? row[options.watermarkColumn] : max),
        watermark ?? null,
      );
      return { ...result, watermark: newWatermark, skipped: newRows.length - fresh.length };
    }
    if (options.keyColumn) {
      const existing = new Set(this.rows.map((r) => memberKey(r[options.keyColumn])));
      const fresh = newRows.filter((row) => !existing.has(memberKey(row[options.keyColumn])));
      const result = this.insert(fresh);
      return { ...result, skipped: newRows.length - fresh.length };
    }
    return this.insert(newRows);
  }
  merge(otherCube) {
    return this.insert(otherCube.rows);
  }
  addMaterializedView(name, spec) {
    const rows = this.query({ ...spec, noCache: true });
    const view = {
      name,
      spec: structuredClone(spec),
      rows,
      rowCount: rows.length,
      builtAtVersion: this.version,
      builtAt: new Date().toISOString(),
      refreshCount: 0,
    };
    this.materializedViews.set(name, view);
    return view;
  }
  refreshMaterializedViews(mode = "full", _deltaRows = null) {
    for (const view of this.materializedViews.values()) {
      view.rows = this.query({ ...view.spec, noCache: true });
      view.rowCount = view.rows.length;
      view.builtAtVersion = this.version;
      view.builtAt = new Date().toISOString();
      view.refreshCount++;
      view.lastRefreshMode = mode;
    }
  }
  getMaterializedView(name) {
    return this.materializedViews.get(name) || null;
  }
  dropMaterializedView(name) {
    return this.materializedViews.delete(name);
  }
  windowQuery(spec = {}) {
    const rows = this.query(spec);
    return applyWindowFunctions(rows, spec.window || {});
  }
  runningTotal(groupBy, measureName, orderBy, filters, partitionBy = []) {
    const rows = this.query({ groupBy, measures: [measureName], filters, orderBy: orderBy || groupBy });
    return applyWindowFunctions(rows, {
      measure: measureName,
      partitionBy,
      orderBy: orderBy || groupBy,
      functions: ["runningTotal", "runningAvg", "rank", "percentOfTotal"],
    });
  }
  shareOfTotal(groupBy, measureName, filters) {
    const rows = this.query({ groupBy, measures: [measureName], filters });
    const total = rows.reduce((sum, r) => sum + (r[measureName] || 0), 0);
    return rows.map((row) => ({
      ...row,
      [`${measureName}_share`]: total === 0 ? null : row[measureName] / total,
      [`${measureName}_sharePct`]: total === 0 ? null : (row[measureName] / total) * 100,
    }));
  }
  periodOverPeriod(groupBy, measureName, periodLevel, filters) {
    const rows = this.query({ groupBy: [...groupBy, periodLevel], measures: [measureName], filters });
    const periodName = this.schema.resolveLevel(periodLevel).name;
    const sorted = sortRows(rows, [...groupBy.map((g) => this.schema.resolveLevel(g).name), periodName]);
    const previous = new Map();
    return sorted.map((row) => {
      const key = groupBy.map((g) => memberKey(row[this.schema.resolveLevel(g).name])).join("|");
      const prev = previous.get(key);
      const result = {
        ...row,
        [`${measureName}_prev`]: prev ?? null,
        [`${measureName}_delta`]: prev === undefined || prev === null ? null : row[measureName] - prev,
        [`${measureName}_growthPct`]:
          prev === undefined || prev === null || prev === 0 ? null : ((row[measureName] - prev) / Math.abs(prev)) * 100,
      };
      previous.set(key, row[measureName]);
      return result;
    });
  }
  toJSON() {
    return {
      name: this.name,
      schema: this.schema.toJSON(),
      rows: this.rows,
      version: this.version,
      storage: this.storageType,
    };
  }
  static fromJSON(json) {
    const schema = StarSchema.fromJSON(json.schema);
    const cube = new Cube(schema, { name: json.name, storage: json.storage });
    cube.build(json.rows || []);
    return cube;
  }
}
export function evaluateHaving(row, having) {
  if (typeof having === "function") return having(row);
  if (Array.isArray(having)) return having.every((h) => evaluateHaving(row, h));
  if (having && typeof having === "object") {
    const key = having.measure || having.column || having.key;
    return matchFilter(row[key], { op: having.op || ">", value: having.value, values: having.values });
  }
  if (typeof having === "string") {
    const match = having.match(/^\s*([A-Za-z_][\w.]*)\s*(>=|<=|<>|!=|=|>|<)\s*(-?[\d.]+)\s*$/);
    if (!match) throw new Error(`unsupported HAVING expression ${having}`);
    return matchFilter(row[match[1]], { op: match[2], value: Number(match[3]) });
  }
  return true;
}
export function applyWindowFunctions(rows, spec = {}) {
  const measure = spec.measure;
  const partitionBy = spec.partitionBy || [];
  const orderBy = spec.orderBy || [];
  const functions = spec.functions || ["runningTotal", "rank", "denseRank", "rowNumber", "lag", "lead", "percentOfTotal"];
  const sorted = orderBy.length ? sortRows(rows, orderBy) : [...rows];
  const partitions = new Map();
  sorted.forEach((row, index) => {
    const key = partitionBy.map((p) => memberKey(row[p])).join("\u0001");
    if (!partitions.has(key)) partitions.set(key, []);
    partitions.get(key).push({ row, index });
  });
  const output = sorted.map((row) => ({ ...row }));
  for (const entries of partitions.values()) {
    let running = 0;
    let runningCount = 0;
    const total = entries.reduce((sum, e) => sum + (e.row[measure] || 0), 0);
    const valuesDesc = [...entries].sort((a, b) => compareValues(b.row[measure], a.row[measure]));
    const rankOf = new Map();
    const denseRankOf = new Map();
    let dense = 0;
    let previousValue = Symbol("none");
    valuesDesc.forEach((entry, i) => {
      if (entry.row[measure] !== previousValue) {
        dense++;
        previousValue = entry.row[measure];
        rankOf.set(entry.index, i + 1);
      } else {
        rankOf.set(entry.index, rankOf.get(valuesDesc[i - 1].index));
      }
      denseRankOf.set(entry.index, dense);
    });
    entries.forEach((entry, position) => {
      const target = output[entry.index];
      const value = entry.row[measure] || 0;
      running += value;
      runningCount++;
      if (functions.includes("runningTotal")) target[`${measure}_runningTotal`] = running;
      if (functions.includes("runningAvg")) target[`${measure}_runningAvg`] = running / runningCount;
      if (functions.includes("runningCount")) target[`${measure}_runningCount`] = runningCount;
      if (functions.includes("percentOfTotal")) target[`${measure}_percentOfTotal`] = total === 0 ? null : (value / total) * 100;
      if (functions.includes("cumulativePercent")) target[`${measure}_cumulativePercent`] = total === 0 ? null : (running / total) * 100;
      if (functions.includes("rank")) target._rank = rankOf.get(entry.index);
      if (functions.includes("denseRank")) target._denseRank = denseRankOf.get(entry.index);
      if (functions.includes("rowNumber")) target._rowNumber = position + 1;
      if (functions.includes("lag")) target[`${measure}_lag`] = position > 0 ? entries[position - 1].row[measure] : null;
      if (functions.includes("lead")) target[`${measure}_lead`] = position < entries.length - 1 ? entries[position + 1].row[measure] : null;
      if (functions.includes("delta")) {
        target[`${measure}_delta`] = position > 0 ? value - (entries[position - 1].row[measure] || 0) : null;
      }
      if (functions.includes("movingAvg")) {
        const windowSize = spec.windowSize || 3;
        const slice = entries.slice(Math.max(0, position - windowSize + 1), position + 1);
        target[`${measure}_movingAvg`] = slice.reduce((s, e) => s + (e.row[measure] || 0), 0) / slice.length;
      }
    });
  }
  return output;
}
export function groupingSetsQuery(cube, groupingSets, measures, filters) {
  const allLevels = [...new Set(groupingSets.flat())];
  const levelObjects = allLevels.map((ref) => cube.schema.resolveLevel(ref));
  const output = [];
  for (const set of groupingSets) {
    const rows = cube.query({ groupBy: set, measures, filters });
    const setNames = new Set(set.map((ref) => cube.schema.resolveLevel(ref).name));
    for (const row of rows) {
      const entry = {};
      for (const level of levelObjects) {
        entry[level.name] = setNames.has(level.name) ? row[level.name] : null;
      }
      for (const measure of measures || cube.schema.measureNames()) {
        const name = cube.schema.resolveMeasure(measure).name;
        entry[name] = row[name];
      }
      entry._count = row._count;
      entry._grouping = levelObjects.map((l) => (setNames.has(l.name) ? 0 : 1));
      entry._groupingSet = [...set];
      output.push(entry);
    }
  }
  return output;
}
export function cubeGroupingSets(dimensions) {
  const sets = [];
  const n = dimensions.length;
  for (let mask = (1 << n) - 1; mask >= 0; mask--) {
    const set = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << (n - 1 - i))) set.push(dimensions[i]);
    }
    sets.push(set);
  }
  return sets;
}
export function rollupGroupingSets(dimensions) {
  const sets = [];
  for (let i = dimensions.length; i >= 0; i--) {
    sets.push(dimensions.slice(0, i));
  }
  return sets;
}
export function subtotalRows(cube, dimensions, measures, filters, mode = "rollup") {
  const sets = mode === "cube" ? cubeGroupingSets(dimensions) : rollupGroupingSets(dimensions);
  return groupingSetsQuery(cube, sets, measures, filters);
}
export function createCube(schemaSpec, rows, options) {
  const cube = new Cube(schemaSpec, options);
  if (rows) cube.build(rows, options);
  return cube;
}
export { createState };
