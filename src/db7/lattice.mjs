import { nameKey } from "./schema.mjs";
import { cubeGroupingSets } from "./cube.mjs";
export function cuboidKey(dimensions) {
  return [...dimensions].map((d) => nameKey(d)).sort().join("|") || "(all)";
}
export function isSubset(a, b) {
  const setB = new Set(b.map(nameKey));
  return a.every((item) => setB.has(nameKey(item)));
}
export function isSuperset(a, b) {
  return isSubset(b, a);
}
export class Cuboid {
  constructor(dimensions, cardinalities = {}, factRows = 0) {
    this.dimensions = [...dimensions];
    this.key = cuboidKey(dimensions);
    this.cardinalities = cardinalities;
    this.factRows = factRows;
    this.estimatedRows = this.estimateRows();
    this.actualRows = null;
    this.materialized = false;
    this.rows = null;
    this.builtAtVersion = null;
  }
  estimateRows() {
    if (this.dimensions.length === 0) return 1;
    let product = 1;
    for (const dimension of this.dimensions) {
      const cardinality = this.cardinalities[dimension] ?? this.cardinalities[nameKey(dimension)] ?? 10;
      product *= Math.max(1, cardinality);
    }
    if (this.factRows > 0) return Math.min(product, this.factRows);
    return product;
  }
  size() {
    return this.actualRows ?? this.estimatedRows;
  }
  byteEstimate(bytesPerRow = 64) {
    return this.size() * bytesPerRow;
  }
  canAnswer(queryDimensions, filterDimensions = []) {
    return isSubset(queryDimensions, this.dimensions) && isSubset(filterDimensions, this.dimensions);
  }
  ancestors(allCuboids) {
    return allCuboids.filter((c) => c !== this && isSubset(this.dimensions, c.dimensions));
  }
  descendants(allCuboids) {
    return allCuboids.filter((c) => c !== this && isSubset(c.dimensions, this.dimensions));
  }
  parents(allCuboids) {
    return allCuboids.filter(
      (c) => c.dimensions.length === this.dimensions.length + 1 && isSubset(this.dimensions, c.dimensions),
    );
  }
  children(allCuboids) {
    return allCuboids.filter(
      (c) => c.dimensions.length === this.dimensions.length - 1 && isSubset(c.dimensions, this.dimensions),
    );
  }
  toJSON() {
    return {
      key: this.key,
      dimensions: this.dimensions,
      estimatedRows: this.estimatedRows,
      actualRows: this.actualRows,
      materialized: this.materialized,
    };
  }
}
export class AggregationLattice {
  constructor(dimensions, cardinalities = {}, factRows = 0) {
    this.dimensions = [...dimensions];
    this.cardinalities = cardinalities;
    this.factRows = factRows;
    this.cuboids = new Map();
    for (const set of cubeGroupingSets(dimensions)) {
      const cuboid = new Cuboid(set, cardinalities, factRows);
      this.cuboids.set(cuboid.key, cuboid);
    }
  }
  static fromCube(cube, levelRefs = null) {
    const levels = levelRefs
      ? levelRefs.map((ref) => cube.schema.resolveLevel(ref))
      : cube.finestLevels();
    const dimensions = levels.map((l) => l.qualifiedName());
    const cardinalities = {};
    for (const level of levels) {
      cardinalities[level.qualifiedName()] = Math.max(1, level.cardinality());
    }
    const lattice = new AggregationLattice(dimensions, cardinalities, cube.rows.length);
    lattice.cube = cube;
    return lattice;
  }
  cuboid(dimensions) {
    return this.cuboids.get(cuboidKey(dimensions)) || null;
  }
  all() {
    return [...this.cuboids.values()];
  }
  apex() {
    return this.cuboid([]);
  }
  base() {
    return this.cuboid(this.dimensions);
  }
  level(depth) {
    return this.all().filter((c) => c.dimensions.length === depth);
  }
  totalEstimatedRows() {
    return this.all().reduce((sum, c) => sum + c.estimatedRows, 0);
  }
  fullCubeBlowup() {
    const base = this.base();
    return base && base.estimatedRows > 0 ? this.totalEstimatedRows() / base.estimatedRows : 0;
  }
  materialized() {
    return this.all().filter((c) => c.materialized);
  }
  queryCost(queryDimensions, availableCuboids = null) {
    const pool = availableCuboids || this.materialized();
    const candidates = pool.filter((c) => c.canAnswer(queryDimensions));
    if (candidates.length === 0) {
      return { cost: this.factRows || this.base().estimatedRows, cuboid: this.base(), source: "fact-scan" };
    }
    candidates.sort((a, b) => a.size() - b.size());
    return { cost: candidates[0].size(), cuboid: candidates[0], source: "materialized" };
  }
  benefit(cuboid, workload, selected) {
    let total = 0;
    for (const query of workload) {
      const frequency = query.frequency || 1;
      const current = this.queryCost(query.dimensions, selected).cost;
      const withCuboid = this.queryCost(query.dimensions, [...selected, cuboid]).cost;
      total += frequency * Math.max(0, current - withCuboid);
    }
    return total;
  }
  selectViews(workload, budgetRows, options = {}) {
    const selected = [];
    const base = this.base();
    if (options.includeBase !== false) selected.push(base);
    let usedRows = selected.reduce((sum, c) => sum + c.size(), 0);
    const candidates = this.all().filter((c) => c !== base);
    const trace = [];
    while (true) {
      let best = null;
      let bestRatio = 0;
      let bestBenefit = 0;
      for (const candidate of candidates) {
        if (selected.includes(candidate)) continue;
        if (usedRows + candidate.size() > budgetRows && selected.length > 0) continue;
        const benefit = this.benefit(candidate, workload, selected);
        if (benefit <= 0) continue;
        const ratio = benefit / Math.max(1, candidate.size());
        if (ratio > bestRatio || (ratio === bestRatio && benefit > bestBenefit)) {
          best = candidate;
          bestRatio = ratio;
          bestBenefit = benefit;
        }
      }
      if (!best) break;
      selected.push(best);
      usedRows += best.size();
      trace.push({ cuboid: best.key, dimensions: best.dimensions, benefit: bestBenefit, ratio: bestRatio, size: best.size(), cumulativeRows: usedRows });
      if (options.maxViews && selected.length >= options.maxViews) break;
    }
    const totalCostBefore = workload.reduce(
      (sum, q) => sum + (q.frequency || 1) * (this.factRows || base.estimatedRows),
      0,
    );
    const totalCostAfter = workload.reduce(
      (sum, q) => sum + (q.frequency || 1) * this.queryCost(q.dimensions, selected).cost,
      0,
    );
    return {
      selected,
      trace,
      usedRows,
      budgetRows,
      totalCostBefore,
      totalCostAfter,
      speedup: totalCostAfter > 0 ? totalCostBefore / totalCostAfter : Infinity,
    };
  }
  greedyByBenefit(workload, maxViews) {
    const selected = [this.base()];
    const trace = [];
    while (selected.length < maxViews) {
      let best = null;
      let bestBenefit = 0;
      for (const candidate of this.all()) {
        if (selected.includes(candidate)) continue;
        const benefit = this.benefit(candidate, workload, selected);
        if (benefit > bestBenefit) {
          best = candidate;
          bestBenefit = benefit;
        }
      }
      if (!best || bestBenefit <= 0) break;
      selected.push(best);
      trace.push({ cuboid: best.key, benefit: bestBenefit });
    }
    return { selected, trace };
  }
  materialize(cube, cuboid, measures = null) {
    const rows = cube.query({ groupBy: cuboid.dimensions, measures, noCache: true });
    cuboid.rows = rows;
    cuboid.actualRows = rows.length;
    cuboid.materialized = true;
    cuboid.builtAtVersion = cube.version;
    return cuboid;
  }
  materializeSelected(cube, selected, measures = null) {
    for (const cuboid of selected) {
      this.materialize(cube, cuboid, measures);
    }
    return selected;
  }
  refreshStale(cube, measures = null) {
    const refreshed = [];
    for (const cuboid of this.materialized()) {
      if (cuboid.builtAtVersion !== cube.version) {
        this.materialize(cube, cuboid, measures);
        refreshed.push(cuboid.key);
      }
    }
    return refreshed;
  }
  answerFromCuboid(cuboid, queryDimensions, measures) {
    if (!cuboid.materialized || !cuboid.rows) {
      throw new Error(`cuboid ${cuboid.key} is not materialized`);
    }
    if (!cuboid.canAnswer(queryDimensions)) {
      throw new Error(`cuboid ${cuboid.key} cannot answer ${queryDimensions.join(",")}`);
    }
    const shortNames = queryDimensions.map((d) => d.split(".").at(-1));
    const groups = new Map();
    for (const row of cuboid.rows) {
      const key = shortNames.map((name) => String(row[name])).join("\u0001");
      if (!groups.has(key)) {
        const entry = {};
        shortNames.forEach((name) => {
          entry[name] = row[name];
        });
        for (const measure of measures || []) entry[measure] = 0;
        entry._count = 0;
        groups.set(key, entry);
      }
      const entry = groups.get(key);
      for (const measure of measures || []) {
        entry[measure] += row[measure] || 0;
      }
      entry._count += row._count || 0;
    }
    return [...groups.values()];
  }
  explainSelection(selection) {
    const lines = [];
    lines.push(`lattice: ${this.dimensions.length} dimensions, ${this.cuboids.size} cuboids`);
    lines.push(`full cube estimated rows: ${this.totalEstimatedRows()}, blowup x${this.fullCubeBlowup().toFixed(2)}`);
    lines.push(`selected ${selection.selected.length} views using ${selection.usedRows}/${selection.budgetRows} rows`);
    for (const step of selection.trace) {
      lines.push(`  + [${step.dimensions.join(", ") || "ALL"}] benefit=${Math.round(step.benefit)} size=${step.size} ratio=${step.ratio.toFixed(2)}`);
    }
    lines.push(`workload cost ${Math.round(selection.totalCostBefore)} -> ${Math.round(selection.totalCostAfter)} (x${selection.speedup.toFixed(2)})`);
    return lines.join("\n");
  }
  toJSON() {
    return {
      dimensions: this.dimensions,
      cardinalities: this.cardinalities,
      factRows: this.factRows,
      cuboids: this.all().map((c) => c.toJSON()),
    };
  }
}
export function icebergCube(cube, dimensions, measures, minCount) {
  const rows = cube.query({ groupBy: dimensions, measures });
  return rows.filter((row) => row._count >= minCount);
}
export function closedCube(cube, dimensions, measures) {
  const allSets = cubeGroupingSets(dimensions);
  const byKey = new Map();
  for (const set of allSets) {
    const rows = cube.query({ groupBy: set, measures });
    for (const row of rows) {
      const key = set.map((d) => `${d}=${row[d.split(".").at(-1)]}`).join("|");
      byKey.set(key, { set, row });
    }
  }
  const closed = [];
  for (const entry of byKey.values()) {
    let isClosed = true;
    for (const other of byKey.values()) {
      if (other === entry) continue;
      if (other.set.length > entry.set.length && isSubset(entry.set, other.set) && other.row._count === entry.row._count) {
        const matches = entry.set.every(
          (d) => String(other.row[d.split(".").at(-1)]) === String(entry.row[d.split(".").at(-1)]),
        );
        if (matches) {
          isClosed = false;
          break;
        }
      }
    }
    if (isClosed) closed.push(entry);
  }
  return closed;
}
export function shellFragments(dimensions, fragmentSize = 2) {
  const fragments = [];
  for (let i = 0; i < dimensions.length; i += fragmentSize) {
    fragments.push(dimensions.slice(i, i + fragmentSize));
  }
  return fragments;
}
export class MaterializedViewManager {
  constructor(cube) {
    this.cube = cube;
    this.views = new Map();
    this.queryLog = [];
  }
  define(name, spec) {
    const view = this.cube.addMaterializedView(name, spec);
    this.views.set(name, { name, spec, hits: 0, misses: 0 });
    return view;
  }
  drop(name) {
    this.views.delete(name);
    return this.cube.dropMaterializedView(name);
  }
  refresh(name = null) {
    if (name) {
      const view = this.cube.getMaterializedView(name);
      if (!view) throw new Error(`unknown view ${name}`);
      view.rows = this.cube.query({ ...view.spec, noCache: true });
      view.rowCount = view.rows.length;
      view.builtAtVersion = this.cube.version;
      view.refreshCount++;
      return view;
    }
    this.cube.refreshMaterializedViews("full");
    return [...this.cube.materializedViews.values()];
  }
  findViewFor(querySpec) {
    const groupBy = (querySpec.groupBy || []).map((g) => nameKey(g.split(".").at(-1)));
    let best = null;
    for (const [name, meta] of this.views) {
      const viewGroupBy = (meta.spec.groupBy || []).map((g) => nameKey(g.split(".").at(-1)));
      if (groupBy.every((g) => viewGroupBy.includes(g))) {
        const view = this.cube.getMaterializedView(name);
        if (!best || view.rowCount < best.rowCount) best = view;
      }
    }
    return best;
  }
  query(querySpec) {
    const view = this.findViewFor(querySpec);
    this.queryLog.push({ spec: querySpec, view: view ? view.name : null, at: new Date().toISOString() });
    if (view && (!querySpec.filters || Object.keys(querySpec.filters).length === 0)) {
      const meta = this.views.get(view.name);
      if (meta) meta.hits++;
      return { rows: structuredClone(view.rows), source: `view:${view.name}` };
    }
    return { rows: this.cube.query(querySpec), source: "cube" };
  }
  stats() {
    return {
      views: [...this.views.values()].map((meta) => ({
        ...meta,
        rowCount: this.cube.getMaterializedView(meta.name)?.rowCount ?? 0,
        builtAtVersion: this.cube.getMaterializedView(meta.name)?.builtAtVersion ?? null,
      })),
      queriesLogged: this.queryLog.length,
    };
  }
  recommendFromLog(budgetRows) {
    const workloadMap = new Map();
    for (const entry of this.queryLog) {
      const dimensions = entry.spec.groupBy || [];
      const key = cuboidKey(dimensions);
      if (!workloadMap.has(key)) workloadMap.set(key, { dimensions, frequency: 0 });
      workloadMap.get(key).frequency++;
    }
    const workload = [...workloadMap.values()];
    const lattice = AggregationLattice.fromCube(this.cube);
    return lattice.selectViews(workload, budgetRows);
  }
}
