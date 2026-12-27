import test from "node:test";
import assert from "node:assert/strict";
import {
  GraphDatabase,
  PropertyGraph,
  WriteAheadLog,
  allSimplePaths,
  betweennessCentrality,
  bidirectionalBfs,
  bfs,
  closenessCentrality,
  compareValues,
  createSnapshot,
  crc32,
  decodeSnapshot,
  degreeCentrality,
  dfs,
  dijkstra,
  encodeSnapshot,
  executeQuery,
  extractParameters,
  formatPlan,
  hasCycle,
  kCore,
  labelPropagation,
  louvain,
  modularity,
  pageRank,
  parseQuery,
  planQuery,
  recover,
  seedSocialGraph,
  stronglyConnectedComponents,
  suggestIndexes,
  tokenize,
  topologicalSort,
  triangles,
  weightedPath,
} from "../src/db14/index.mjs";
function social() {
  const db = new GraphDatabase();
  seedSocialGraph(db);
  return db;
}
test("property graph CRUD, labels and adjacency", () => {
  const graph = new PropertyGraph();
  const a = graph.createNode(["Person"], { name: "A" }, "a");
  graph.createNode(["Person", "Admin"], { name: "B" }, "b");
  const edge = graph.createEdge("a", "b", "KNOWS", { since: 2021 });
  assert.equal(a.id, "a");
  assert.equal(graph.nodeCount(), 2);
  assert.equal(graph.edgeCount(), 1);
  assert.deepEqual(graph.nodeIdsByLabel("Person").sort(), ["a", "b"]);
  assert.equal(graph.outDegree("a"), 1);
  assert.equal(graph.inDegree("b"), 1);
  assert.equal(graph.getEdge(edge.id).props.since, 2021);
  graph.setNodeProperty("a", "age", 30);
  assert.equal(graph.getNode("a").props.age, 30);
  graph.addLabels("a", ["Admin"]);
  assert.equal(graph.hasLabel("a", "Admin"), true);
  graph.removeLabels("a", ["Admin"]);
  assert.equal(graph.hasLabel("a", "Admin"), false);
  assert.equal(graph.validate().ok, true);
});
test("delete node requires detach when connected", () => {
  const graph = new PropertyGraph();
  graph.createNode([], {}, "a");
  graph.createNode([], {}, "b");
  graph.createEdge("a", "b", "LINK");
  assert.throws(() => graph.deleteNode("a"), /detach/);
  graph.deleteNode("a", { detach: true });
  assert.equal(graph.nodeCount(), 1);
  assert.equal(graph.edgeCount(), 0);
});
test("merge node and edge are idempotent", () => {
  const graph = new PropertyGraph();
  const first = graph.mergeNode(["Person"], { email: "a@example.com" });
  const second = graph.mergeNode(["Person"], { email: "a@example.com" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.node.id, second.node.id);
  graph.createNode(["Person"], { email: "b@example.com" }, "b");
  const e1 = graph.mergeEdge(first.node.id, "b", "KNOWS", { since: 2020 });
  const e2 = graph.mergeEdge(first.node.id, "b", "KNOWS", { since: 2020 });
  assert.equal(e1.created, true);
  assert.equal(e2.created, false);
  assert.equal(graph.edgeCount(), 1);
});
test("values compare across types", () => {
  assert.ok(compareValues(null, false) < 0);
  assert.ok(compareValues(2, 10) < 0);
  assert.ok(compareValues("b", "a") > 0);
  assert.equal(compareValues([1, 2], [1, 2]), 0);
});
test("property, composite and text indexes", () => {
  const db = social();
  db.createIndex("Person", "city");
  assert.equal(db.lookup("Person", "city", "Warsaw").length, 3);
  const composite = db.createCompositeIndex("Person", ["city", "name"]);
  assert.deepEqual(composite.lookup(["Warsaw", "Alice"]), ["alice"]);
  assert.equal(composite.lookupPrefix(["Warsaw"]).length, 3);
  const text = db.createTextIndex("Person", "name");
  assert.deepEqual(text.searchToken("alice"), ["alice"]);
  assert.deepEqual(text.searchSubstring("lic"), ["alice"]);
  const ranged = db.rangeLookup("Person", "age", 30, 40);
  assert.ok(ranged.length >= 2);
  db.createIndex("Person", "age");
  assert.deepEqual(
    db.rangeLookup("Person", "age", 30, 40).map((n) => n.id).sort(),
    ranged.map((n) => n.id).sort(),
  );
});
test("unique and required constraints are enforced", () => {
  const db = new GraphDatabase();
  db.createNode(["User"], { email: "a@example.com" }, "u1");
  db.addUniqueConstraint("User", "email");
  assert.throws(
    () => db.createNode(["User"], { email: "a@example.com" }, "u2"),
    /unique constraint/,
  );
  db.addRequiredConstraint("User", "email");
  assert.throws(() => db.createNode(["User"], { name: "NoMail" }), /required/);
  assert.equal(db.graph.nodeCount(), 1);
});
test("index stays fresh after updates and deletes", () => {
  const db = social();
  db.createIndex("Person", "city");
  db.setNodeProperty("alice", "city", "Lodz");
  assert.equal(db.lookup("Person", "city", "Warsaw").length, 2);
  assert.equal(db.lookup("Person", "city", "Lodz").length, 1);
  db.deleteNode("alice", { detach: true });
  assert.equal(db.lookup("Person", "city", "Lodz").length, 0);
  assert.equal(db.validate().ok, true);
});
test("lexer tokenizes params, strings and arrows", () => {
  const tokens = tokenize("MATCH (a:Person {name: $name})-[:KNOWS]->(b) RETURN b");
  assert.ok(tokens.some((t) => t.kind === "param" && t.value === "name"));
  assert.ok(tokens.some((t) => t.isSymbol("->")));
  assert.deepEqual(extractParameters("RETURN $x + $y + $x"), ["x", "y"]);
  assert.throws(() => tokenize("MATCH (a {name: 'oops})"), /unterminated/);
});
test("parser builds clause AST and rejects garbage", () => {
  const ast = parseQuery(
    "MATCH (a:Person)-[r:KNOWS*1..2]->(b) WHERE a.age > 20 RETURN b.name AS name ORDER BY name DESC LIMIT 5",
  );
  assert.equal(ast.clauses.length, 2);
  assert.equal(ast.clauses[0].kind, "match");
  assert.equal(ast.clauses[0].patterns[0].parts[1].maxHops, 2);
  assert.equal(ast.clauses[1].limit.value, 5);
  assert.throws(() => parseQuery("FROBNICATE (a)"), /unexpected/);
});
test("MATCH with WHERE, params and RETURN projection", () => {
  const db = social();
  const rows = db.queryRows(
    "MATCH (a:Person) WHERE a.city = $city AND a.age >= 30 RETURN a.name AS name, a.age AS age ORDER BY age DESC",
    { city: "Warsaw" },
  );
  assert.deepEqual(rows.map((r) => r.name), ["Carol", "Frank", "Alice"]);
});
test("MATCH relationship pattern and variable-length path", () => {
  const db = social();
  const direct = db.queryRows(
    "MATCH (a:Person {name: 'Alice'})-[:KNOWS]->(b:Person) RETURN b.name AS name ORDER BY name",
  );
  assert.deepEqual(direct.map((r) => r.name), ["Bob", "Carol", "Frank"]);
  const twoHops = db.queryRows(
    "MATCH (a:Person {name: 'Alice'})-[:KNOWS*2..2]->(b:Person) RETURN DISTINCT b.name AS name ORDER BY name",
  );
  assert.ok(twoHops.map((r) => r.name).includes("Dave"));
});
test("OPTIONAL MATCH yields nulls", () => {
  const db = new GraphDatabase();
  db.createNode(["Person"], { name: "Solo" }, "solo");
  const rows = db.queryRows(
    "MATCH (a:Person) OPTIONAL MATCH (a)-[:KNOWS]->(b) RETURN a.name AS name, b AS friend",
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].friend, null);
});
test("CREATE, SET, REMOVE and DELETE via query language", () => {
  const db = new GraphDatabase();
  const created = db.query(
    "CREATE (a:Person {name: 'A', age: 20})-[:KNOWS {since: 2024}]->(b:Person {name: 'B'}) RETURN a, b",
  );
  assert.equal(created.stats.nodesCreated, 2);
  assert.equal(created.stats.edgesCreated, 1);
  db.query("MATCH (a:Person {name: 'A'}) SET a.age = 21, a:Admin RETURN a");
  assert.equal(db.queryOne("MATCH (a:Admin) RETURN a.age AS age").age, 21);
  db.query("MATCH (a:Person {name: 'A'}) REMOVE a.age, a:Admin RETURN a");
  const row = db.queryOne("MATCH (a:Person {name: 'A'}) RETURN a.age AS age, labels(a) AS labels");
  assert.equal(row.age, null);
  assert.deepEqual(row.labels, ["Person"]);
  db.query("MATCH (a:Person) DETACH DELETE a");
  assert.equal(db.graph.nodeCount(), 0);
});
test("MERGE via query language does not duplicate", () => {
  const db = new GraphDatabase();
  db.query("MERGE (a:Person {email: 'x@example.com'}) RETURN a");
  db.query("MERGE (a:Person {email: 'x@example.com'}) RETURN a");
  assert.equal(db.graph.nodeCount(), 1);
});
test("aggregation with grouping", () => {
  const db = social();
  const rows = db.queryRows(
    "MATCH (a:Person) RETURN a.city AS city, count(*) AS people, avg(a.age) AS avgAge ORDER BY city",
  );
  const warsaw = rows.find((r) => r.city === "Warsaw");
  assert.equal(warsaw.people, 3);
  assert.ok(Math.abs(warsaw.avgAge - (31 + 35 + 33) / 3) < 1e-9);
  const total = db.queryOne("MATCH (a:Person) RETURN count(a) AS total, max(a.age) AS oldest");
  assert.equal(total.total, 6);
  assert.equal(total.oldest, 41);
});
test("expressions: CASE, IN, string ops, functions", () => {
  const db = social();
  const rows = db.queryRows(
    "MATCH (a:Person) WHERE a.city IN ['Warsaw', 'Krakow'] RETURN a.name AS name, CASE WHEN a.age >= 35 THEN 'senior' ELSE 'junior' END AS band, toUpper(a.city) AS city ORDER BY name",
  );
  assert.equal(rows.length, 4);
  assert.equal(rows.find((r) => r.name === "Carol").band, "senior");
  const filtered = db.queryRows(
    "MATCH (a:Person) WHERE a.name STARTS WITH 'A' OR a.name CONTAINS 'li' RETURN a.name AS name",
  );
  assert.deepEqual(filtered.map((r) => r.name), ["Alice"]);
});
test("WITH pipeline and UNWIND", () => {
  const db = social();
  const rows = db.queryRows(
    "MATCH (a:Person) WITH a.city AS city, count(*) AS people WHERE people > 1 RETURN city, people",
  );
  assert.deepEqual(rows, [{ city: "Warsaw", people: 3 }]);
  const unwound = db.queryRows("UNWIND [1, 2, 3] AS x RETURN x * 2 AS doubled ORDER BY doubled");
  assert.deepEqual(unwound.map((r) => r.doubled), [2, 4, 6]);
});
test("SKIP and LIMIT paginate", () => {
  const db = social();
  const page = db.queryRows(
    "MATCH (a:Person) RETURN a.name AS name ORDER BY name SKIP 2 LIMIT 2",
  );
  assert.deepEqual(page.map((r) => r.name), ["Carol", "Dave"]);
});
test("query planner picks index seek and warns on scans", () => {
  const db = social();
  db.createIndex("Person", "name");
  const plan = planQuery(db.graph, db.indexes, "MATCH (a:Person {name: 'Alice'}) RETURN a");
  assert.match(formatPlan(plan), /index-seek Person\.name/);
  const scanPlan = planQuery(db.graph, db.indexes, "MATCH (a) RETURN a");
  assert.ok(scanPlan.warnings.some((w) => w.includes("all-nodes scan")));
  const suggestions = suggestIndexes(db.graph, "MATCH (a:Person {city: 'Warsaw'}) RETURN a");
  assert.deepEqual(suggestions.map((s) => s.key), ["city"]);
});
test("BFS and DFS visit reachable nodes with depths", () => {
  const db = social();
  const result = bfs(db.graph, "alice");
  assert.equal(result.visited.get("alice").depth, 0);
  assert.equal(result.visited.get("bob").depth, 1);
  assert.ok(result.visited.size === 6);
  const depthFirst = dfs(db.graph, "alice", { maxDepth: 1 });
  assert.ok(depthFirst.order.every((entry) => entry.depth <= 1));
});
test("Dijkstra and weighted path respect weights", () => {
  const graph = new PropertyGraph();
  for (const id of ["a", "b", "c", "d"]) {
    graph.createNode([], {}, id);
  }
  graph.createEdge("a", "b", "ROAD", { weight: 1 });
  graph.createEdge("b", "d", "ROAD", { weight: 1 });
  graph.createEdge("a", "c", "ROAD", { weight: 5 });
  graph.createEdge("c", "d", "ROAD", { weight: 1 });
  graph.createEdge("a", "d", "ROAD", { weight: 10 });
  const { distances } = dijkstra(graph, "a");
  assert.equal(distances.get("d"), 2);
  const path = weightedPath(graph, "a", "d");
  assert.deepEqual(path.nodes, ["a", "b", "d"]);
  assert.equal(path.cost, 2);
});
test("bidirectional BFS and all simple paths", () => {
  const db = social();
  const path = bidirectionalBfs(db.graph, "alice", "dave");
  assert.equal(path.nodes[0], "alice");
  assert.equal(path.nodes[path.nodes.length - 1], "dave");
  assert.ok(path.length <= 3);
  const paths = allSimplePaths(db.graph, "alice", "carol", { maxDepth: 3, maxPaths: 20 });
  assert.ok(paths.length >= 2);
  assert.ok(paths.every((p) => p.nodes[p.nodes.length - 1] === "carol"));
});
test("topological sort, cycles and SCC", () => {
  const graph = new PropertyGraph();
  for (const id of ["a", "b", "c"]) {
    graph.createNode([], {}, id);
  }
  graph.createEdge("a", "b", "DEP");
  graph.createEdge("b", "c", "DEP");
  assert.deepEqual(topologicalSort(graph).order, ["a", "b", "c"]);
  assert.equal(hasCycle(graph), false);
  graph.createEdge("c", "a", "DEP");
  assert.equal(hasCycle(graph), true);
  assert.equal(topologicalSort(graph).cyclic, true);
  const scc = stronglyConnectedComponents(graph);
  assert.equal(scc.length, 1);
  assert.deepEqual(scc[0], ["a", "b", "c"]);
});
test("PageRank sums to one and ranks hubs higher", () => {
  const graph = new PropertyGraph();
  for (const id of ["hub", "a", "b", "c", "leaf"]) {
    graph.createNode([], {}, id);
  }
  graph.createEdge("a", "hub", "LINK");
  graph.createEdge("b", "hub", "LINK");
  graph.createEdge("c", "hub", "LINK");
  graph.createEdge("hub", "leaf", "LINK");
  const ranks = pageRank(graph);
  const total = [...ranks.values()].reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
  assert.ok(ranks.get("hub") > ranks.get("a"));
});
test("centrality metrics on a star graph", () => {
  const graph = new PropertyGraph();
  graph.createNode([], {}, "center");
  for (const id of ["a", "b", "c", "d"]) {
    graph.createNode([], {}, id);
    graph.createEdge("center", id, "LINK");
    graph.createEdge(id, "center", "LINK");
  }
  const degree = degreeCentrality(graph);
  assert.equal(degree.get("center").total, 8);
  const closeness = closenessCentrality(graph);
  assert.ok(closeness.get("center") > closeness.get("a"));
  const betweenness = betweennessCentrality(graph);
  assert.ok(betweenness.get("center") > betweenness.get("a"));
});
test("Louvain finds two communities in two cliques", () => {
  const graph = new PropertyGraph();
  const left = ["a1", "a2", "a3"];
  const right = ["b1", "b2", "b3"];
  for (const id of [...left, ...right]) {
    graph.createNode([], {}, id);
  }
  for (const group of [left, right]) {
    for (const from of group) {
      for (const to of group) {
        if (from !== to) {
          graph.createEdge(from, to, "LINK");
        }
      }
    }
  }
  graph.createEdge("a1", "b1", "LINK");
  graph.createEdge("b1", "a1", "LINK");
  const result = louvain(graph);
  assert.equal(result.count, 2);
  assert.ok(result.modularity > 0.3);
  const assignment = result.assignment;
  assert.equal(assignment.get("a2"), assignment.get("a3"));
  assert.notEqual(assignment.get("a2"), assignment.get("b2"));
  assert.ok(modularity(graph, assignment) > 0);
  const propagated = labelPropagation(graph);
  assert.ok(propagated.count >= 1);
});
test("triangles and k-core", () => {
  const db = social();
  const result = triangles(db.graph);
  assert.ok(result.total >= 1);
  const core = kCore(db.graph, 2);
  assert.ok(core.includes("alice"));
  assert.ok(core.length >= 3);
});
test("transaction commits atomically and rolls back", () => {
  const db = social();
  const before = db.graph.nodeCount();
  const { commit } = db.transaction((tx) => {
    tx.createNode(["Person"], { name: "Grace", age: 29, city: "Warsaw" }, "grace");
    tx.createEdge("grace", "alice", "KNOWS", {});
  });
  assert.equal(commit.state, "committed");
  assert.equal(db.graph.nodeCount(), before + 1);
  assert.ok(db.findNode("grace"));
  assert.throws(
    () =>
      db.transaction((tx) => {
        tx.createNode(["Person"], { name: "Heidi" }, "heidi");
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(db.findNode("heidi"), null);
});
test("transaction savepoints and conflict detection", () => {
  const db = social();
  const tx = db.beginTransaction();
  tx.createNode(["Person"], { name: "Ivan" }, "ivan");
  tx.savepoint("after-ivan");
  tx.createNode(["Person"], { name: "Judy" }, "judy");
  tx.rollbackToSavepoint("after-ivan");
  assert.ok(tx.findNode("ivan"));
  assert.equal(tx.findNode("judy"), null);
  tx.commit();
  assert.ok(db.findNode("ivan"));
  assert.equal(db.findNode("judy"), null);
  const stale = db.beginTransaction();
  db.createNode(["Person"], { name: "Karl" }, "karl");
  stale.createNode(["Person"], { name: "Lena" }, "lena");
  assert.throws(() => stale.commit(), /conflict/);
  assert.equal(db.findNode("lena"), null);
});
test("read-only transaction rejects writes", () => {
  const db = social();
  const tx = db.beginTransaction({ readOnly: true });
  assert.equal(tx.getNode("alice").props.name, "Alice");
  assert.throws(() => tx.createNode(["Person"], {}), /read-only/);
  tx.rollback();
});
test("WAL encode/decode, checksums and replay", () => {
  const db = social();
  const text = db.walText();
  const wal = WriteAheadLog.decode(text);
  assert.equal(wal.verify().ok, true);
  assert.ok(wal.size() > 0);
  const fresh = new PropertyGraph();
  const { recover: recoverFn } = { recover };
  const recovered = recoverFn(null, text);
  assert.equal(recovered.graph.nodeCount(), db.graph.nodeCount());
  assert.equal(recovered.graph.edgeCount(), db.graph.edgeCount());
  assert.equal(fresh.nodeCount(), 0);
  const corrupted = text.replace("Alice", "Alicf");
  assert.throws(() => WriteAheadLog.decode(corrupted), /checksum/);
  assert.equal(typeof crc32("hello"), "number");
});
test("snapshot round-trip and recovery with WAL tail", () => {
  const db = social();
  const snapshot = db.snapshot();
  const restored = GraphDatabase.recover(decodeSnapshot(encodeSnapshot(snapshot)));
  assert.equal(restored.graph.nodeCount(), 6);
  const checkpoint = db.checkpoint();
  db.createNode(["Person"], { name: "Mia", age: 24, city: "Lodz" }, "mia");
  const recovered = GraphDatabase.recover(checkpoint.snapshot, db.walText());
  assert.ok(recovered.findNode("mia"));
  assert.equal(recovered.graph.nodeCount(), 7);
  const tampered = { ...createSnapshot(db.graph), lsn: 999 };
  assert.throws(() => GraphDatabase.recover(tampered), /checksum/);
});
test("bulk load, export/import and stats", () => {
  const db = new GraphDatabase();
  const result = db.bulkLoad({
    nodes: [
      { id: "x", labels: ["Item"], props: { name: "X" } },
      { id: "y", labels: ["Item"], props: { name: "Y" } },
    ],
    edges: [{ from: "x", to: "y", type: "NEXT" }],
  });
  assert.deepEqual(result, { nodesCreated: 2, edgesCreated: 1 });
  const exported = db.exportJSON();
  const clone = new GraphDatabase();
  clone.importJSON(exported);
  assert.equal(clone.graph.nodeCount(), 2);
  const stats = db.stats();
  assert.equal(stats.graph.nodeCount, 2);
  assert.equal(db.validate().ok, true);
  assert.ok(db.summary().componentCount >= 1);
});
test("direct executor on bare graph", () => {
  const graph = new PropertyGraph();
  graph.createNode(["N"], { v: 1 }, "n1");
  graph.createNode(["N"], { v: 2 }, "n2");
  const { rows } = executeQuery(graph, "MATCH (n:N) RETURN sum(n.v) AS total");
  assert.equal(rows[0].total, 3);
});
test("subgraph and reverse preserve structure", () => {
  const db = social();
  const sub = db.graph.subgraph(["alice", "bob", "carol"]);
  assert.equal(sub.nodeCount(), 3);
  assert.ok(sub.edgeCount() >= 4);
  const reversed = db.graph.reverse();
  assert.equal(reversed.edgeCount(), db.graph.edgeCount());
  assert.equal(reversed.nodeCount(), db.graph.nodeCount());
});
