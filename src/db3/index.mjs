import * as algorithms from "./algorithms.mjs";
import { executeQuery, explainQuery } from "./cypher-exec.mjs";
import { parseQuery } from "./cypher-parser.mjs";
import * as io from "./io.mjs";
import { GraphStore } from "./store.mjs";
import * as traversal from "./traversal.mjs";
import { TransactionManager } from "./tx.mjs";
import { WriteAheadLog, compactWal, parseSnapshot, replayWal, restoreSnapshot, serializeSnapshot } from "./wal.mjs";
export * from "./errors.mjs";
export { IndexManager } from "./indexes.mjs";
export { ConstraintManager } from "./constraints.mjs";
export { GraphStore, nodeView, edgeView } from "./store.mjs";
export { WriteAheadLog, applyWalEntry, replayWal, serializeSnapshot, parseSnapshot, restoreSnapshot, compactWal } from "./wal.mjs";
export { TransactionManager } from "./tx.mjs";
export { tokenize, TokenStream, KEYWORDS } from "./cypher-lexer.mjs";
export { parseQuery, CypherParser, expressionToString, AGGREGATE_FUNCTIONS } from "./cypher-parser.mjs";
export { executeQuery, explainQuery, evalExpression, matchPattern, matchPatterns } from "./cypher-exec.mjs";
export {
  bfs,
  dfs,
  reachable,
  shortestPath,
  shortestPathBfs,
  dijkstra,
  aStar,
  bidirectionalBfs,
  variableLengthPaths,
  allSimplePaths,
  topologicalSort,
  hasCycle,
  kHopNeighbors,
  commonNeighbors,
} from "./traversal.mjs";
export {
  degreeCentrality,
  pageRank,
  labelPropagation,
  louvainLite,
  modularity,
  betweennessCentrality,
  closenessCentrality,
  triangleCount,
  clusteringCoefficient,
  weaklyConnectedComponents,
  stronglyConnectedComponents,
  kCore,
  jaccardSimilarity,
  adamicAdar,
} from "./algorithms.mjs";
export {
  exportJSON,
  importJSON,
  exportNodesCSV,
  exportEdgesCSV,
  importNodesCSV,
  importEdgesCSV,
  exportGraphML,
  importGraphML,
  exportDOT,
} from "./io.mjs";
export class GraphDB {
  constructor(options = {}) {
    this.store = new GraphStore(options);
    this.wal = new WriteAheadLog();
    this.tx = new TransactionManager(this.store, this.wal);
    this.walEnabled = options.wal !== false;
    this.unsubscribe = this.store.onEvent((event) => {
      if (this.walEnabled && event.op !== "restore") {
        this.wal.append(event.op, event.payload);
      }
    });
  }
  addNode(input) {
    return this.store.addNode(input);
  }
  getNode(id) {
    return this.store.getNode(id);
  }
  hasNode(id) {
    return this.store.hasNode(id);
  }
  updateNode(id, patch) {
    return this.store.updateNode(id, patch);
  }
  setNodeProp(id, key, value) {
    return this.store.setNodeProp(id, key, value);
  }
  deleteNode(id, options) {
    return this.store.deleteNode(id, options);
  }
  addEdge(input) {
    return this.store.addEdge(input);
  }
  getEdge(id) {
    return this.store.getEdge(id);
  }
  hasEdge(id) {
    return this.store.hasEdge(id);
  }
  updateEdge(id, patch) {
    return this.store.updateEdge(id, patch);
  }
  setEdgeProp(id, key, value) {
    return this.store.setEdgeProp(id, key, value);
  }
  deleteEdge(id) {
    return this.store.deleteEdge(id);
  }
  allNodes() {
    return this.store.allNodes();
  }
  allEdges() {
    return this.store.allEdges();
  }
  nodesByLabel(label) {
    return this.store.nodesByLabel(label);
  }
  edgesByType(type) {
    return this.store.edgesByType(type);
  }
  findNodes(filter) {
    return this.store.findNodes(filter);
  }
  findEdges(filter) {
    return this.store.findEdges(filter);
  }
  neighbors(id, options) {
    return this.store.neighbors(id, options);
  }
  degree(id, options) {
    return this.store.degree(id, options);
  }
  get nodeCount() {
    return this.store.nodeCount;
  }
  get edgeCount() {
    return this.store.edgeCount;
  }
  createIndex(label, prop) {
    return this.store.createPropIndex(label, prop);
  }
  createCompositeIndex(label, props) {
    return this.store.createCompositeIndex(label, props);
  }
  createFulltextIndex(name, label, props) {
    return this.store.createFulltextIndex(name, label, props);
  }
  dropIndex(kind, label, prop) {
    return this.store.indexes.dropIndex(kind, label, prop);
  }
  listIndexes() {
    return this.store.indexes.listIndexes();
  }
  searchFulltext(name, query, options) {
    return this.store.searchFulltext(name, query, options);
  }
  addUniqueConstraint(label, prop) {
    return this.store.constraints.addUnique(label, prop);
  }
  addRequiredConstraint(label, prop) {
    return this.store.constraints.addRequired(label, prop);
  }
  addTypeConstraint(label, prop, type) {
    return this.store.constraints.addType(label, prop, type);
  }
  addRangeConstraint(label, prop, min, max) {
    return this.store.constraints.addRange(label, prop, min, max);
  }
  listConstraints() {
    return this.store.constraints.list();
  }
  dropConstraint(id) {
    return this.store.constraints.drop(id);
  }
  query(source, params = {}) {
    return executeQuery(this.store, source, params);
  }
  explain(source, params = {}) {
    return explainQuery(this.store, source, params);
  }
  parse(source) {
    return parseQuery(source);
  }
  bfs(startId, options) {
    return traversal.bfs(this.store, startId, options);
  }
  dfs(startId, options) {
    return traversal.dfs(this.store, startId, options);
  }
  reachable(startId, options) {
    return traversal.reachable(this.store, startId, options);
  }
  shortestPath(fromId, toId, options) {
    return traversal.shortestPath(this.store, fromId, toId, options);
  }
  dijkstra(fromId, options) {
    return traversal.dijkstra(this.store, fromId, options);
  }
  aStar(fromId, toId, options) {
    return traversal.aStar(this.store, fromId, toId, options);
  }
  bidirectionalBfs(fromId, toId, options) {
    return traversal.bidirectionalBfs(this.store, fromId, toId, options);
  }
  variableLengthPaths(startId, options) {
    return traversal.variableLengthPaths(this.store, startId, options);
  }
  allSimplePaths(fromId, toId, options) {
    return traversal.allSimplePaths(this.store, fromId, toId, options);
  }
  topologicalSort(options) {
    return traversal.topologicalSort(this.store, options);
  }
  hasCycle(options) {
    return traversal.hasCycle(this.store, options);
  }
  pageRank(options) {
    return algorithms.pageRank(this.store, options);
  }
  labelPropagation(options) {
    return algorithms.labelPropagation(this.store, options);
  }
  louvain(options) {
    return algorithms.louvainLite(this.store, options);
  }
  betweenness(options) {
    return algorithms.betweennessCentrality(this.store, options);
  }
  closeness(options) {
    return algorithms.closenessCentrality(this.store, options);
  }
  degreeCentrality(options) {
    return algorithms.degreeCentrality(this.store, options);
  }
  triangleCount(options) {
    return algorithms.triangleCount(this.store, options);
  }
  clusteringCoefficient(options) {
    return algorithms.clusteringCoefficient(this.store, options);
  }
  weaklyConnectedComponents(options) {
    return algorithms.weaklyConnectedComponents(this.store, options);
  }
  stronglyConnectedComponents(options) {
    return algorithms.stronglyConnectedComponents(this.store, options);
  }
  kCore(k, options) {
    return algorithms.kCore(this.store, k, options);
  }
  begin(options) {
    return this.tx.begin(options);
  }
  commit() {
    return this.tx.commit();
  }
  rollback(reason) {
    return this.tx.rollback(reason);
  }
  savepoint(name) {
    return this.tx.savepoint(name);
  }
  rollbackToSavepoint(name) {
    return this.tx.rollbackToSavepoint(name);
  }
  transaction(fn, options) {
    return this.tx.run(fn, options);
  }
  snapshot() {
    return this.store.snapshot();
  }
  serializeSnapshot() {
    return serializeSnapshot(this.store);
  }
  restoreSnapshot(text) {
    const result = restoreSnapshot(this.store, text);
    this.wal.clear();
    return result;
  }
  parseSnapshot(text) {
    return parseSnapshot(text);
  }
  serializeWal() {
    return this.wal.serialize();
  }
  replayWal(text) {
    return replayWal(this.store, text);
  }
  compact() {
    return compactWal(this.store, this.wal);
  }
  exportJSON(options) {
    return io.exportJSON(this.store, options);
  }
  importJSON(input, options) {
    return io.importJSON(this.store, input, options);
  }
  exportNodesCSV() {
    return io.exportNodesCSV(this.store);
  }
  exportEdgesCSV() {
    return io.exportEdgesCSV(this.store);
  }
  importNodesCSV(text, options) {
    return io.importNodesCSV(this.store, text, options);
  }
  importEdgesCSV(text, options) {
    return io.importEdgesCSV(this.store, text, options);
  }
  exportGraphML() {
    return io.exportGraphML(this.store);
  }
  importGraphML(text, options) {
    return io.importGraphML(this.store, text, options);
  }
  exportDOT() {
    return io.exportDOT(this.store);
  }
  stats() {
    return {
      ...this.store.stats(),
      walEntries: this.wal.length,
      walLastSeq: this.wal.lastSeq(),
      transaction: this.tx.status(),
    };
  }
  clear() {
    this.store.clear();
  }
}
export function createGraphDB(options = {}) {
  return new GraphDB(options);
}
export default GraphDB;
