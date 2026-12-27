import { IndexManager } from "./indexes.mjs";
import { PropertyGraph } from "./property-graph.mjs";
import { QueryExecutor, explainQuery } from "./query-executor.mjs";
import { TransactionManager } from "./transactions.mjs";
import {
  WriteAheadLog,
  compactWal,
  createSnapshot,
  decodeSnapshot,
  encodeSnapshot,
  recover,
  replayWal,
} from "./wal-snapshot.mjs";
import * as algorithms from "./algorithms.mjs";
import * as traversal from "./traversal.mjs";
export class GraphDatabase {
  constructor(options = {}) {
    this.graph = options.graph ?? new PropertyGraph();
    this.indexes = new IndexManager(this.graph);
    this.wal = options.wal ?? new WriteAheadLog();
    this.name = options.name ?? "db14";
    this.transactions = new TransactionManager(this.graph, {
      wal: this.wal,
      afterCommit: () => {
        this.indexes.rebuildAll();
      },
      beforeCommit: (tx) => {
        for (const node of tx.graph.allNodes()) {
          this.indexes.checkNodeConstraints(node, node.id);
        }
      },
    });
    this.queryCount = 0;
    this.writeCount = 0;
  }
  logMutation(event) {
    this.writeCount += 1;
    switch (event.kind) {
      case "node-created":
        this.indexes.onNodeUpsert(event.node);
        this.wal.append("node-created", { node: event.node });
        break;
      case "node-upsert":
        this.indexes.onNodeUpsert(event.node);
        this.wal.append("node-upsert", { node: event.node });
        break;
      case "node-deleted":
        this.indexes.onNodeDelete(event.node.id);
        this.wal.append("node-deleted", { node: event.node });
        break;
      case "edge-created":
        this.indexes.onEdgeUpsert(event.edge);
        this.wal.append("edge-created", { edge: event.edge });
        break;
      case "edge-upsert":
        this.indexes.onEdgeUpsert(event.edge);
        this.wal.append("edge-upsert", { edge: event.edge });
        break;
      case "edge-deleted":
        this.indexes.onEdgeDelete(event.edge.id);
        this.wal.append("edge-deleted", { edge: event.edge });
        break;
      default:
        break;
    }
  }
  createNode(labels = [], props = {}, id = null) {
    const candidate = { id: id ?? "__candidate__", labels, props };
    this.indexes.checkNodeConstraints(candidate, candidate.id);
    const node = this.graph.createNode(labels, props, id);
    try {
      this.indexes.checkNodeConstraints(node, node.id);
    } catch (error) {
      this.graph.deleteNode(node.id, { detach: true });
      throw error;
    }
    this.logMutation({ kind: "node-created", node });
    return node;
  }
  getNode(id) {
    return this.graph.getNode(id);
  }
  findNode(id) {
    return this.graph.findNode(id);
  }
  hasNode(id) {
    return this.graph.hasNode(id);
  }
  updateNode(id, props, mode = "merge") {
    const before = this.graph.getNode(id);
    const candidateProps = mode === "replace" ? props : { ...before.props, ...props };
    this.indexes.checkNodeConstraints(
      { id, labels: before.labels, props: candidateProps },
      id,
    );
    const node = this.graph.setNodeProperties(id, props, mode);
    this.logMutation({ kind: "node-upsert", node });
    return node;
  }
  setNodeProperty(id, key, value) {
    const before = this.graph.getNode(id);
    const candidateProps = { ...before.props, [key]: value };
    if (value === null) {
      delete candidateProps[key];
    }
    this.indexes.checkNodeConstraints(
      { id, labels: before.labels, props: candidateProps },
      id,
    );
    const node = this.graph.setNodeProperty(id, key, value);
    this.logMutation({ kind: "node-upsert", node });
    return node;
  }
  addLabels(id, labels) {
    const node = this.graph.addLabels(id, labels);
    this.logMutation({ kind: "node-upsert", node });
    return node;
  }
  removeLabels(id, labels) {
    const node = this.graph.removeLabels(id, labels);
    this.logMutation({ kind: "node-upsert", node });
    return node;
  }
  deleteNode(id, options = {}) {
    const incident = this.graph.incidentEdges(id);
    const node = this.graph.deleteNode(id, options);
    for (const edge of incident) {
      if (!this.graph.hasEdge(edge.id)) {
        this.logMutation({ kind: "edge-deleted", edge });
      }
    }
    this.logMutation({ kind: "node-deleted", node });
    return node;
  }
  createEdge(from, to, type, props = {}, id = null) {
    const edge = this.graph.createEdge(from, to, type, props, id);
    this.logMutation({ kind: "edge-created", edge });
    return edge;
  }
  getEdge(id) {
    return this.graph.getEdge(id);
  }
  findEdge(id) {
    return this.graph.findEdge(id);
  }
  setEdgeProperty(id, key, value) {
    const edge = this.graph.setEdgeProperty(id, key, value);
    this.logMutation({ kind: "edge-upsert", edge });
    return edge;
  }
  updateEdge(id, props, mode = "merge") {
    const edge = this.graph.setEdgeProperties(id, props, mode);
    this.logMutation({ kind: "edge-upsert", edge });
    return edge;
  }
  deleteEdge(id) {
    const edge = this.graph.deleteEdge(id);
    this.logMutation({ kind: "edge-deleted", edge });
    return edge;
  }
  mergeNode(labels, matchProps, createProps = {}) {
    const result = this.graph.mergeNode(labels, matchProps, createProps);
    if (result.created) {
      this.logMutation({ kind: "node-created", node: result.node });
    }
    return result;
  }
  mergeEdge(from, to, type, matchProps = {}, createProps = {}) {
    const result = this.graph.mergeEdge(from, to, type, matchProps, createProps);
    if (result.created) {
      this.logMutation({ kind: "edge-created", edge: result.edge });
    }
    return result;
  }
  createIndex(label, key) {
    return this.indexes.createPropertyIndex(label, key);
  }
  createCompositeIndex(label, keys) {
    return this.indexes.createCompositeIndex(label, keys);
  }
  createTextIndex(label, key) {
    return this.indexes.createTextIndex(label, key);
  }
  createEdgeIndex(type, key) {
    return this.indexes.createEdgeIndex(type, key);
  }
  addUniqueConstraint(label, key) {
    return this.indexes.addUniqueConstraint(label, key);
  }
  addRequiredConstraint(label, key) {
    return this.indexes.addRequiredConstraint(label, key);
  }
  lookup(label, key, value) {
    return this.indexes.lookupNodes(label, key, value);
  }
  rangeLookup(label, key, min, max, options = {}) {
    return this.indexes.rangeNodes(label, key, min, max, options);
  }
  textSearch(label, key, query) {
    const index = this.indexes.createTextIndex(label, key);
    return index
      .searchAllTokens(query)
      .map((id) => this.graph.findNode(id))
      .filter(Boolean);
  }
  query(source, params = {}) {
    this.queryCount += 1;
    const executor = new QueryExecutor(this.graph, {
      indexes: this.indexes,
      onMutation: (event) => this.logMutation(event),
    });
    const result = executor.execute(source, params);
    this.indexes.rebuildAll();
    return result;
  }
  queryRows(source, params = {}) {
    return this.query(source, params).rows;
  }
  queryOne(source, params = {}) {
    const rows = this.queryRows(source, params);
    return rows.length > 0 ? rows[0] : null;
  }
  explain(source) {
    return explainQuery(source);
  }
  beginTransaction(options = {}) {
    return this.transactions.begin(options);
  }
  transaction(fn, options = {}) {
    return this.transactions.run(fn, options);
  }
  async transactionAsync(fn, options = {}) {
    return this.transactions.runAsync(fn, options);
  }
  bfs(startId, options = {}) {
    return traversal.bfs(this.graph, startId, options);
  }
  dfs(startId, options = {}) {
    return traversal.dfs(this.graph, startId, options);
  }
  shortestPath(fromId, toId, options = {}) {
    if (options.weighted) {
      return traversal.weightedPath(this.graph, fromId, toId, options);
    }
    return traversal.bidirectionalBfs(this.graph, fromId, toId, options);
  }
  allPaths(fromId, toId, options = {}) {
    return traversal.allSimplePaths(this.graph, fromId, toId, options);
  }
  pageRank(options = {}) {
    return algorithms.pageRank(this.graph, options);
  }
  louvain(options = {}) {
    return algorithms.louvain(this.graph, options);
  }
  communities(options = {}) {
    return algorithms.labelPropagation(this.graph, options);
  }
  centrality(metric, options = {}) {
    return algorithms.rankNodes(this.graph, metric, options);
  }
  snapshot() {
    return createSnapshot(this.graph, {
      lsn: this.wal.lastLsn(),
      indexes: this.indexes.toJSON(),
      meta: { name: this.name },
    });
  }
  snapshotText() {
    return encodeSnapshot(this.snapshot());
  }
  walText() {
    return this.wal.encodeWithHeader();
  }
  checkpoint() {
    const result = compactWal(this.graph, this.wal, {
      indexes: this.indexes.toJSON(),
      meta: { name: this.name },
    });
    return result;
  }
  restore(snapshot, walText = null) {
    const recovered = recover(snapshot, walText);
    this.graph.replaceWith(recovered.graph);
    this.wal = recovered.wal;
    this.transactions.wal = this.wal;
    if (recovered.indexes) {
      this.indexes.loadJSON(recovered.indexes);
    }
    this.indexes.rebuildAll();
    return recovered.replay;
  }
  static recover(snapshot, walText = null, options = {}) {
    const db = new GraphDatabase(options);
    db.restore(snapshot, walText);
    return db;
  }
  static fromSnapshotText(text, walText = null, options = {}) {
    return GraphDatabase.recover(decodeSnapshot(text), walText, options);
  }
  replay(wal) {
    const result = replayWal(this.graph, wal);
    this.indexes.rebuildAll();
    return result;
  }
  bulkLoad(data) {
    const nodes = data.nodes ?? [];
    const edges = data.edges ?? [];
    const idMap = new Map();
    let nodesCreated = 0;
    let edgesCreated = 0;
    for (const node of nodes) {
      const created = this.createNode(node.labels ?? [], node.props ?? {}, node.id ?? null);
      if (node.id) {
        idMap.set(String(node.id), created.id);
      }
      if (node.key) {
        idMap.set(String(node.key), created.id);
      }
      nodesCreated += 1;
    }
    for (const edge of edges) {
      const from = idMap.get(String(edge.from)) ?? edge.from;
      const to = idMap.get(String(edge.to)) ?? edge.to;
      this.createEdge(from, to, edge.type, edge.props ?? {}, edge.id ?? null);
      edgesCreated += 1;
    }
    return { nodesCreated, edgesCreated };
  }
  exportJSON() {
    return {
      name: this.name,
      graph: this.graph.toJSON(),
      indexes: this.indexes.toJSON(),
      wal: this.wal.stats(),
    };
  }
  importJSON(data) {
    this.graph.replaceWith(PropertyGraph.fromJSON(data.graph));
    if (data.indexes) {
      this.indexes.loadJSON(data.indexes);
    }
    this.indexes.rebuildAll();
    return this.stats();
  }
  validate() {
    const graphCheck = this.graph.validate();
    const indexCheck = this.indexes.verify();
    const walCheck = this.wal.verify();
    return {
      ok: graphCheck.ok && indexCheck.ok && walCheck.ok,
      graph: graphCheck,
      indexes: indexCheck,
      wal: walCheck,
    };
  }
  stats() {
    return {
      name: this.name,
      graph: this.graph.stats(),
      indexes: this.indexes.stats(),
      wal: this.wal.stats(),
      transactions: this.transactions.stats(),
      queryCount: this.queryCount,
      writeCount: this.writeCount,
    };
  }
  summary() {
    return algorithms.graphSummary(this.graph);
  }
  clear() {
    const result = this.graph.clear();
    this.indexes.rebuildAll();
    this.wal.append("clear", result);
    return result;
  }
}
export function createGraphDatabase(options = {}) {
  return new GraphDatabase(options);
}
export function seedSocialGraph(db) {
  const people = [
    ["alice", "Alice", 31, "Warsaw"],
    ["bob", "Bob", 28, "Krakow"],
    ["carol", "Carol", 35, "Warsaw"],
    ["dave", "Dave", 41, "Gdansk"],
    ["erin", "Erin", 26, "Poznan"],
    ["frank", "Frank", 33, "Warsaw"],
  ];
  for (const [id, name, age, city] of people) {
    db.createNode(["Person"], { name, age, city }, id);
  }
  const friendships = [
    ["alice", "bob"],
    ["bob", "carol"],
    ["alice", "carol"],
    ["carol", "dave"],
    ["dave", "erin"],
    ["erin", "frank"],
    ["frank", "alice"],
    ["bob", "erin"],
  ];
  for (const [from, to] of friendships) {
    db.createEdge(from, to, "KNOWS", { since: 2020 });
    db.createEdge(to, from, "KNOWS", { since: 2020 });
  }
  return db;
}
