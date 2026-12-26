import assert from "node:assert/strict";
import test from "node:test";
import { GraphDB, createGraphDB } from "../src/db3/index.mjs";
function social() {
  const db = createGraphDB({ name: "social" });
  db.createIndex("Person", "name");
  db.query("CREATE (a:Person {name: 'Ada', age: 36, city: 'Krakow'}), (b:Person {name: 'Ben', age: 41, city: 'Krakow'}), (c:Person {name: 'Cid', age: 29, city: 'Gdansk'}), (d:Person {name: 'Dee', age: 33, city: 'Gdansk'})");
  db.query("MATCH (a:Person {name: 'Ada'}), (b:Person {name: 'Ben'}) CREATE (a)-[:KNOWS {since: 2020, weight: 2}]->(b)");
  db.query("MATCH (b:Person {name: 'Ben'}), (c:Person {name: 'Cid'}) CREATE (b)-[:KNOWS {since: 2021, weight: 1}]->(c)");
  db.query("MATCH (c:Person {name: 'Cid'}), (d:Person {name: 'Dee'}) CREATE (c)-[:KNOWS {since: 2022, weight: 5}]->(d)");
  db.query("MATCH (a:Person {name: 'Ada'}), (d:Person {name: 'Dee'}) CREATE (a)-[:KNOWS {since: 2023, weight: 10}]->(d)");
  return db;
}
function idByName(db, name) {
  return db.findNodes({ label: "Person", prop: "name", value: name })[0].id;
}
test("property graph CRUD labels props degree", () => {
  const db = new GraphDB();
  const a = db.addNode({ labels: ["Person", "Admin"], props: { name: "Ada", tags: ["x"] } });
  const b = db.addNode({ id: "bob", labels: "Person", props: { name: "Bob" } });
  const e = db.addEdge({ type: "KNOWS", from: a.id, to: b.id, props: { since: 2020 } });
  assert.equal(db.nodeCount, 2);
  assert.equal(db.edgeCount, 1);
  assert.deepEqual(db.getNode(a.id).labels.sort(), ["Admin", "Person"]);
  assert.equal(db.degree(a.id), 1);
  assert.equal(db.neighbors(a.id)[0].node.id, "bob");
  db.setNodeProp("bob", "age", 40);
  assert.equal(db.getNode("bob").props.age, 40);
  db.deleteEdge(e.id);
  assert.equal(db.edgeCount, 0);
  assert.throws(() => db.addNode({ id: "bob" }), /already exists/);
  assert.throws(() => db.addEdge({ type: "X", from: "bob", to: "ghost" }), /not found/);
});
test("delete node requires detach when incident edges", () => {
  const db = social();
  const ada = idByName(db, "Ada");
  assert.throws(() => db.deleteNode(ada), /detach/);
  db.deleteNode(ada, { detach: true });
  assert.equal(db.nodeCount, 3);
  assert.equal(db.edgeCount, 2);
});
test("label, property, composite indexes and range lookup", () => {
  const db = social();
  db.createCompositeIndex("Person", ["city", "age"]);
  assert.equal(db.nodesByLabel("Person").length, 4);
  assert.equal(db.findNodes({ label: "Person", prop: "name", value: "Ben" }).length, 1);
  assert.equal(db.findNodes({ label: "Person", props: { city: "Krakow", age: 36 } })[0].props.name, "Ada");
  const range = db.store.indexes.lookupPropRange("Person", "name", { gte: "Ben", lt: "Dee" });
  assert.equal(range.length, 2);
  const kinds = db.listIndexes().map((i) => i.kind);
  assert.ok(kinds.includes("composite") && kinds.includes("label") && kinds.includes("property"));
});
test("fulltext-lite index ranks and AND operator", () => {
  const db = new GraphDB();
  db.createFulltextIndex("docs", "Doc", ["title", "body"]);
  db.addNode({ labels: ["Doc"], props: { title: "Graph databases", body: "nodes edges graph graph" } });
  db.addNode({ labels: ["Doc"], props: { title: "Cooking", body: "graph paper for recipes" } });
  db.addNode({ labels: ["Doc"], props: { title: "Trees", body: "forest walks" } });
  const hits = db.searchFulltext("docs", "graph");
  assert.equal(hits.length, 2);
  assert.equal(hits[0].node.props.title, "Graph databases");
  assert.equal(db.searchFulltext("docs", "graph databases", { operator: "AND" }).length, 1);
  const first = hits[0].node.id;
  db.updateNode(first, { props: { title: "Rocks", body: "stones" } });
  assert.equal(db.searchFulltext("docs", "graph").length, 1);
});
test("constraints unique required type range", () => {
  const db = new GraphDB();
  db.addUniqueConstraint("Person", "email");
  db.addRequiredConstraint("Person", "name");
  db.addTypeConstraint("Person", "age", "number");
  db.addRangeConstraint("Person", "age", 0, 150);
  db.addNode({ labels: ["Person"], props: { name: "Ada", email: "a@x.io", age: 36 } });
  assert.throws(() => db.addNode({ labels: ["Person"], props: { name: "Ben", email: "a@x.io" } }), /unique/);
  assert.throws(() => db.addNode({ labels: ["Person"], props: { email: "b@x.io" } }), /requires/);
  assert.throws(() => db.addNode({ labels: ["Person"], props: { name: "Cid", age: "old" } }), /must be number/);
  assert.throws(() => db.addNode({ labels: ["Person"], props: { name: "Dee", age: 999 } }), /above max/);
  assert.equal(db.listConstraints().length, 4);
});
test("cypher MATCH WHERE RETURN ORDER LIMIT params", () => {
  const db = social();
  const result = db.query(
    "MATCH (p:Person) WHERE p.age >= $min AND p.city = 'Krakow' RETURN p.name AS name, p.age AS age ORDER BY age DESC LIMIT 1",
    { min: 30 },
  );
  assert.deepEqual(result.columns, ["name", "age"]);
  assert.deepEqual(result.rows, [{ name: "Ben", age: 41 }]);
  const contains = db.query("MATCH (p:Person) WHERE p.name CONTAINS 'e' RETURN p.name AS name ORDER BY name");
  assert.deepEqual(contains.rows.map((r) => r.name), ["Ben", "Dee"]);
});
test("cypher relationship match, undirected, types alternation", () => {
  const db = social();
  const out = db.query("MATCH (a:Person {name: 'Ada'})-[:KNOWS]->(b) RETURN b.name AS name ORDER BY name");
  assert.deepEqual(out.rows.map((r) => r.name), ["Ben", "Dee"]);
  const any = db.query("MATCH (a:Person {name: 'Cid'})-[:KNOWS|LIKES]-(b) RETURN b.name AS name ORDER BY name");
  assert.deepEqual(any.rows.map((r) => r.name), ["Ben", "Dee"]);
  const incoming = db.query("MATCH (a:Person {name: 'Dee'})<-[:KNOWS]-(b) RETURN b.name AS name ORDER BY name");
  assert.deepEqual(incoming.rows.map((r) => r.name), ["Ada", "Cid"]);
});
test("cypher variable length paths and path variable", () => {
  const db = social();
  const result = db.query("MATCH p = (a:Person {name: 'Ada'})-[:KNOWS*1..3]->(b:Person {name: 'Dee'}) RETURN length(p) AS len ORDER BY len");
  assert.deepEqual(result.rows.map((r) => r.len), [1, 3]);
  const rels = db.query("MATCH (a:Person {name: 'Ada'})-[r:KNOWS*2]->(b) RETURN b.name AS name, size(r) AS hops");
  assert.deepEqual(rels.rows, [{ name: "Cid", hops: 2 }]);
});
test("cypher aggregations grouping distinct", () => {
  const db = social();
  const grouped = db.query("MATCH (p:Person) RETURN p.city AS city, count(*) AS n, avg(p.age) AS avgAge ORDER BY city");
  assert.equal(grouped.rows.length, 2);
  assert.equal(grouped.rows[0].city, "Gdansk");
  assert.equal(grouped.rows[0].n, 2);
  assert.equal(grouped.rows[1].avgAge, 38.5);
  const total = db.query("MATCH (p:Person) RETURN count(p) AS n, sum(p.age) AS total, collect(p.name) AS names");
  assert.equal(total.rows[0].n, 4);
  assert.equal(total.rows[0].total, 139);
  assert.equal(total.rows[0].names.length, 4);
  const distinct = db.query("MATCH (p:Person) RETURN DISTINCT p.city AS city ORDER BY city");
  assert.deepEqual(distinct.rows.map((r) => r.city), ["Gdansk", "Krakow"]);
});
test("cypher CREATE MERGE SET REMOVE DELETE", () => {
  const db = social();
  const created = db.query("CREATE (x:Person {name: 'Eve', age: 22}) RETURN x.name AS name");
  assert.equal(created.rows[0].name, "Eve");
  assert.equal(created.stats.nodesCreated, 1);
  db.query("MERGE (p:Person {name: 'Eve'}) ON MATCH SET p.seen = true ON CREATE SET p.seen = false");
  assert.equal(db.query("MATCH (p:Person {name: 'Eve'}) RETURN p.seen AS seen").rows[0].seen, true);
  assert.equal(db.nodesByLabel("Person").length, 5);
  db.query("MERGE (p:Person {name: 'Fay'}) ON CREATE SET p.age = 28");
  assert.equal(db.query("MATCH (p:Person {name: 'Fay'}) RETURN p.age AS age").rows[0].age, 28);
  db.query("MATCH (p:Person {name: 'Fay'}) SET p:Vip, p.age = 29 REMOVE p.age");
  const fay = db.findNodes({ label: "Vip" })[0];
  assert.equal(fay.props.name, "Fay");
  assert.equal(fay.props.age, undefined);
  const deleted = db.query("MATCH (p:Person {name: 'Fay'}) DELETE p");
  assert.equal(deleted.stats.nodesDeleted, 1);
});
test("cypher OPTIONAL MATCH WITH UNWIND CASE expressions", () => {
  const db = social();
  db.addNode({ labels: ["Person"], props: { name: "Solo", age: 50, city: "Poznan" } });
  const optional = db.query("MATCH (p:Person {name: 'Solo'}) OPTIONAL MATCH (p)-[:KNOWS]->(q) RETURN p.name AS name, q.name AS friend");
  assert.deepEqual(optional.rows, [{ name: "Solo", friend: null }]);
  const withRows = db.query("MATCH (p:Person) WITH p.city AS city, count(*) AS n WHERE n >= 2 RETURN city, n ORDER BY city");
  assert.deepEqual(withRows.rows.map((r) => r.city), ["Gdansk", "Krakow"]);
  const unwound = db.query("UNWIND [1, 2, 3] AS x RETURN sum(x) AS total");
  assert.equal(unwound.rows[0].total, 6);
  const cased = db.query("MATCH (p:Person {name: 'Ada'}) RETURN CASE WHEN p.age > 30 THEN 'adult' ELSE 'young' END AS band, coalesce(p.nick, 'none') AS nick");
  assert.deepEqual(cased.rows[0], { band: "adult", nick: "none" });
});
test("cypher syntax errors and explain planner index seek", () => {
  const db = social();
  assert.throws(() => db.query("MATCH (p:Person RETURN p"), /expected/);
  assert.throws(() => db.query("RETURN $missing"), /missing parameter/);
  const plan = db.explain("MATCH (p:Person {name: 'Ada'})-[:KNOWS]->(q) WHERE q.age > 1 RETURN q");
  assert.equal(plan.steps[0].access, "NodeIndexSeek(Person.name)");
  assert.equal(plan.steps[0].estimatedRows, 1);
  assert.ok(plan.steps.some((s) => s.operator === "Filter"));
});
test("traversals BFS DFS reachable k-hop", () => {
  const db = social();
  const ada = idByName(db, "Ada");
  const bfs = db.bfs(ada, { direction: "out" });
  assert.equal(bfs.order[0].id, ada);
  assert.equal(bfs.order.length, 4);
  assert.equal(bfs.visited.get(idByName(db, "Cid")).depth, 2);
  const dfs = db.dfs(ada, { direction: "out" });
  assert.equal(dfs.order.length, 4);
  assert.equal(db.reachable(ada, { direction: "out", maxDepth: 1 }).size, 3);
});
test("Dijkstra A* bidirectional shortest paths", () => {
  const db = social();
  const ada = idByName(db, "Ada");
  const dee = idByName(db, "Dee");
  const weighted = db.shortestPath(ada, dee, { weightProp: "weight" });
  assert.equal(weighted.cost, 8);
  assert.equal(weighted.nodes.length, 4);
  const unweighted = db.shortestPath(ada, dee);
  assert.equal(unweighted.length, 1);
  const bi = db.bidirectionalBfs(ada, dee, { direction: "out" });
  assert.equal(bi.length, 1);
  const astar = db.aStar(ada, dee, { weightProp: "weight", heuristic: () => 0 });
  assert.equal(astar.cost, 8);
  const all = db.dijkstra(ada, { weightProp: "weight" });
  assert.equal(all.dist.get(idByName(db, "Cid")), 3);
  assert.equal(db.shortestPath(dee, ada), null);
});
test("variable length, all simple paths, topo sort, cycle", () => {
  const db = social();
  const ada = idByName(db, "Ada");
  const dee = idByName(db, "Dee");
  const paths = db.variableLengthPaths(ada, { minDepth: 1, maxDepth: 3, to: dee });
  assert.equal(paths.length, 2);
  assert.equal(db.allSimplePaths(ada, dee).length, 2);
  assert.equal(db.hasCycle(), false);
  const topo = db.topologicalSort();
  assert.equal(topo.cyclic, false);
  assert.ok(topo.order.indexOf(ada) < topo.order.indexOf(dee));
  db.addEdge({ type: "KNOWS", from: dee, to: ada });
  assert.equal(db.hasCycle(), true);
  assert.equal(db.topologicalSort().cyclic, true);
});
test("PageRank sums to one and ranks sink highly", () => {
  const db = social();
  const ranks = db.pageRank();
  const total = ranks.reduce((sum, r) => sum + r.score, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
  assert.equal(ranks[0].id, idByName(db, "Dee"));
});
test("community detection label propagation and Louvain-lite", () => {
  const db = new GraphDB();
  for (const id of ["a", "b", "c", "x", "y", "z"]) db.addNode({ id });
  for (const [from, to] of [["a", "b"], ["b", "c"], ["c", "a"], ["x", "y"], ["y", "z"], ["z", "x"], ["c", "x"]]) {
    db.addEdge({ type: "LINK", from, to });
    db.addEdge({ type: "LINK", from: to, to: from });
  }
  const louvain = db.louvain();
  assert.equal(louvain.count, 2);
  assert.ok(louvain.modularity > 0.3);
  const lp = db.labelPropagation();
  assert.ok(lp.count >= 1 && lp.count <= 3);
  assert.equal(lp.labels.get("a") !== undefined, true);
});
test("betweenness closeness triangles clustering components kcore", () => {
  const db = new GraphDB();
  for (const id of ["a", "b", "c", "d", "iso"]) db.addNode({ id });
  for (const [from, to] of [["a", "b"], ["b", "c"], ["c", "a"], ["c", "d"]]) {
    db.addEdge({ type: "E", from, to });
  }
  assert.equal(db.triangleCount().total, 1);
  assert.ok(db.clusteringCoefficient().average > 0);
  assert.equal(db.weaklyConnectedComponents().length, 2);
  assert.equal(db.stronglyConnectedComponents().length, 3);
  assert.deepEqual(db.kCore(2).sort(), ["a", "b", "c"]);
  const between = db.betweenness();
  assert.equal(between[0].id, "c");
  const closeness = db.closeness();
  assert.ok(closeness[0].score >= closeness[closeness.length - 1].score);
  assert.ok(db.degreeCentrality().length === 5);
});
test("transactions commit rollback savepoint atomic fn", () => {
  const db = social();
  db.begin();
  db.addNode({ labels: ["Person"], props: { name: "Temp" } });
  db.rollback();
  assert.equal(db.findNodes({ label: "Person", prop: "name", value: "Temp" }).length, 0);
  db.transaction(() => {
    db.addNode({ labels: ["Person"], props: { name: "Kept" } });
  });
  assert.equal(db.findNodes({ label: "Person", prop: "name", value: "Kept" }).length, 1);
  assert.throws(() => db.transaction(() => {
    db.addNode({ labels: ["Person"], props: { name: "Lost" } });
    throw new Error("boom");
  }), /boom/);
  assert.equal(db.findNodes({ label: "Person", prop: "name", value: "Lost" }).length, 0);
  db.begin();
  db.addNode({ id: "sp1" });
  db.savepoint("s1");
  db.addNode({ id: "sp2" });
  db.rollbackToSavepoint("s1");
  assert.equal(db.hasNode("sp2"), false);
  assert.equal(db.hasNode("sp1"), true);
  db.commit();
  assert.throws(() => db.commit(), /no active/);
});
test("WAL serialize replay checksum tamper detection", () => {
  const db = social();
  db.query("CREATE (p:Person {name: 'Eve', age: 22})");
  const text = db.serializeWal();
  const restored = new GraphDB();
  const result = restored.replayWal(text);
  assert.ok(result.applied > 5);
  assert.equal(restored.nodeCount, db.nodeCount);
  assert.equal(restored.edgeCount, db.edgeCount);
  assert.equal(restored.findNodes({ label: "Person", prop: "name", value: "Eve" }).length, 1);
  const tampered = text.replace("Eve", "Mallory");
  assert.throws(() => new GraphDB().replayWal(tampered), /checksum/);
});
test("snapshot serialize restore and WAL compaction", () => {
  const db = social();
  const snap = db.serializeSnapshot();
  const restored = new GraphDB();
  restored.restoreSnapshot(snap);
  assert.equal(restored.nodeCount, 4);
  assert.equal(restored.listIndexes().some((i) => i.kind === "property"), true);
  const compacted = db.compact();
  assert.ok(compacted.removedEntries > 0);
  assert.equal(db.wal.length, 0);
  assert.throws(() => restored.restoreSnapshot(snap.replace("Ada", "Eve")), /checksum/);
});
test("JSON export import roundtrip", () => {
  const db = social();
  const json = db.exportJSON();
  const restored = new GraphDB();
  const result = restored.importJSON(json);
  assert.deepEqual(result, { nodesCreated: 4, edgesCreated: 4, skipped: 0 });
  assert.equal(restored.query("MATCH (p:Person) RETURN count(*) AS n").rows[0].n, 4);
});
test("CSV export import roundtrip with quoting and types", () => {
  const db = new GraphDB();
  db.addNode({ id: "a", labels: ["Person"], props: { name: "Ada, A.", age: 36, vip: true } });
  db.addNode({ id: "b", labels: ["Person"], props: { name: "Ben", age: 41, vip: false } });
  db.addEdge({ id: "e1", type: "KNOWS", from: "a", to: "b", props: { weight: 2.5 } });
  const nodesCsv = db.exportNodesCSV();
  const edgesCsv = db.exportEdgesCSV();
  const restored = new GraphDB();
  restored.importNodesCSV(nodesCsv);
  restored.importEdgesCSV(edgesCsv);
  assert.equal(restored.getNode("a").props.name, "Ada, A.");
  assert.equal(restored.getNode("a").props.age, 36);
  assert.equal(restored.getNode("a").props.vip, true);
  assert.equal(restored.getEdge("e1").props.weight, 2.5);
});
test("GraphML export import roundtrip and DOT", () => {
  const db = social();
  const graphml = db.exportGraphML();
  assert.ok(graphml.includes("<graphml"));
  const restored = new GraphDB();
  const result = restored.importGraphML(graphml);
  assert.deepEqual(result, { nodesCreated: 4, edgesCreated: 4 });
  assert.equal(restored.nodesByLabel("Person").length, 4);
  assert.equal(restored.edgesByType("KNOWS").length, 4);
  assert.equal(restored.findNodes({ label: "Person", props: { name: "Ada" } })[0].props.age, 36);
  assert.ok(db.exportDOT().includes("digraph"));
});
test("stats and empty graph algorithms", () => {
  const db = new GraphDB();
  assert.deepEqual(db.pageRank(), []);
  assert.equal(db.stats().nodes, 0);
  const populated = social();
  const stats = populated.stats();
  assert.equal(stats.nodes, 4);
  assert.equal(stats.labels.Person, 4);
  assert.equal(stats.edgeTypes.KNOWS, 4);
  assert.ok(stats.walEntries > 0);
});
