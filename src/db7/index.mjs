export * from "./schema.mjs";
export * from "./aggregators.mjs";
export * from "./storage.mjs";
export * from "./cube.mjs";
export * from "./mdx.mjs";
export * from "./sql.mjs";
export * from "./lattice.mjs";
export * from "./planner.mjs";
import { Cube } from "./cube.mjs";
import { StarSchema } from "./schema.mjs";
import { executeMdx } from "./mdx.mjs";
import { executeSql } from "./sql.mjs";
import { QueryPlanner } from "./planner.mjs";
export function createOlapCube(schemaSpec, rows, options = {}) {
  const schema = schemaSpec instanceof StarSchema ? schemaSpec : new StarSchema(schemaSpec);
  const cube = new Cube(schema, options);
  if (rows) cube.build(rows, options);
  cube.mdx = (text) => executeMdx(cube, text);
  cube.sql = (text) => executeSql(cube, text);
  cube.planner = new QueryPlanner(cube);
  cube.explain = (spec) => cube.planner.explain(spec);
  return cube;
}
export const DB7_VERSION = "run15-db7-1.0.0";
export const DB7_FEATURES = [
  "star-schema",
  "hierarchies",
  "molap-sparse",
  "molap-dense",
  "bitmap-indexes",
  "hyperloglog",
  "rollup-drilldown-slice-dice-pivot",
  "mdx-subset",
  "sql-grouping-sets-cube-rollup",
  "preaggregation-lattice",
  "materialized-views",
  "incremental-refresh",
  "window-functions",
  "top-n",
  "compression",
  "csv-json-export",
  "cost-planner",
];
