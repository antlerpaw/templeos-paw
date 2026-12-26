import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BPlusTree,
  Database,
  MvccStore,
  Pager,
  ReplicationCluster,
  WriteAheadLog,
  parseSql,
  recoverFromWal,
  scanWalBytes,
  tokenize,
} from "../src/database2/index.mjs";

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test("pager LRU eviction, dirty writeback, pinning, image roundtrip", () => {
  const pager = new Pager({ pageSize: 512, cacheCapacity: 3 });
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const page = pager.allocate();
    page.writePayload(new TextEncoder().encode(`page-${i}`));
    pager.markDirty(page);
    ids.push(page.id);
  }
  assert.ok(pager.snapshotStats().evictions > 0);
  assert.ok(pager.cacheHitRatio() >= 0);
  for (let i = 0; i < 10; i++) {
    const text = new TextDecoder().decode(pager.fetch(ids[i]).readPayload());
    assert.equal(text, `page-${i}`);
  }
  const pinned = pager.pin(ids[0]);
  assert.equal(pinned.pinCount, 1);
  assert.throws(() => pager.free(ids[0]), /pinned/);
  pager.unpin(ids[0]);
  const image = pager.exportImage();
  const restored = new Pager({ pageSize: 512, cacheCapacity: 4, image });
  assert.equal(
    new TextDecoder().decode(restored.fetch(ids[7]).readPayload()),
    "page-7",
  );
  assert.equal(restored.verify().ok, true);
  const corrupted = new Uint8Array(image);
  corrupted[100] ^= 0xff;
  assert.throws(
    () => new Pager({ pageSize: 512, image: corrupted }),
    /checksum/,
  );
  const overflowId = pager.writeOverflow(new Uint8Array(5000).fill(7));
  assert.equal(pager.readOverflow(overflowId).length, 5000);
  assert.ok(pager.freeOverflow(overflowId) > 1);
});

test("B+tree split/merge/borrow matches a Map under random operations", () => {
  const tree = new BPlusTree({ order: 6, pageSize: 1024, cacheCapacity: 16 });
  const model = new Map();
  const random = seededRandom(42);
  for (let step = 0; step < 3000; step++) {
    const key = Math.floor(random() * 400);
    if (random() < 0.62) {
      const value = { step, key };
      tree.insert(key, value);
      model.set(key, value);
    } else {
      assert.equal(tree.delete(key), model.delete(key));
    }
    if (step % 500 === 499) {
      assert.equal(tree.validate().ok, true, tree.validate().problems.join(";"));
      assert.equal(tree.size, model.size);
    }
  }
  const expected = [...model.entries()].sort((a, b) => a[0] - b[0]);
  assert.deepEqual(tree.entries(), expected);
  assert.equal(tree.validate().ok, true);
  assert.ok(tree.snapshotStats().splits > 0);
  assert.ok(tree.height() >= 2);
  const ranged = tree.entries({ start: 100, end: 150, endInclusive: false });
  assert.deepEqual(
    ranged,
    expected.filter(([key]) => key >= 100 && key < 150),
  );
  for (const [key] of [...expected]) {
    tree.delete(key);
  }
  assert.equal(tree.size, 0);
  assert.equal(tree.validate().ok, true);
  assert.ok(tree.snapshotStats().merges + tree.snapshotStats().borrows > 0);
});

test("B+tree string keys, bulk load, overflow values, range limits", () => {
  const tree = new BPlusTree({ order: 8, pageSize: 1024 });
  const entries = [];
  for (let i = 0; i < 200; i++) {
    entries.push([`k${String(i).padStart(4, "0")}`, i]);
  }
  tree.bulkLoad(entries);
  assert.equal(tree.size, 200);
  assert.equal(tree.get("k0123"), 123);
  assert.deepEqual(tree.keys({ start: "k0010", limit: 3 }), [
    "k0010",
    "k0011",
    "k0012",
  ]);
  assert.equal(tree.first()[0], "k0000");
  assert.equal(tree.last()[0], "k0199");
  tree.insert("big", "x".repeat(5000));
  assert.equal(tree.get("big").length, 5000);
  tree.delete("big");
  assert.equal(tree.get("big"), undefined);
  assert.equal(tree.validate().ok, true);
  assert.throws(() => tree.bulkLoad([[2, 1], [1, 1]]), /sorted/);
});

test("WAL append, checkpoint, torn write and corrupt tail recovery", () => {
  const wal = new WriteAheadLog();
  wal.appendBegin(1);
  wal.appendMutation(1, { op: "put", key: "a", value: 1 });
  wal.appendCommit(1);
  wal.appendBegin(2);
  wal.appendMutation(2, { op: "put", key: "b", value: 2 });
  const applied = [];
  const result = recoverFromWal(wal.bytes, (record) => applied.push(record));
  assert.equal(result.applied, 1);
  assert.equal(result.skippedUncommitted, 1);
  assert.equal(applied[0].payload.key, "a");
  const torn = wal.simulateTornWrite(10);
  const scanned = scanWalBytes(torn);
  assert.equal(scanned.tailStatus, "torn");
  assert.equal(scanned.records.length, 5);
  const corrupt = new Uint8Array(wal.bytes);
  corrupt[corrupt.length - 6] ^= 0xff;
  assert.equal(scanWalBytes(corrupt).tailStatus, "corrupt");
  const image = wal.exportBytes();
  const restored = new WriteAheadLog({ bytes: image });
  assert.equal(restored.records.length, 5);
  const checkpoint = restored.checkpoint(3);
  assert.equal(checkpoint.removed, 3);
  assert.equal(restored.records.length, 2);
});

test("MVCC snapshot isolation, conflicts, savepoints, vacuum", () => {
  const store = new MvccStore();
  const setup = store.begin();
  setup.put("x", 1);
  setup.put("y", 1);
  setup.commit();
  const reader = store.begin();
  const writer = store.begin();
  writer.put("x", 2);
  writer.commit();
  assert.equal(reader.get("x"), 1);
  reader.abort();
  const fresh = store.begin();
  assert.equal(fresh.get("x"), 2);
  fresh.abort();
  const first = store.begin();
  const second = store.begin();
  first.put("y", 10);
  assert.throws(() => second.put("y", 20), /conflict/);
  first.commit();
  second.abort();
  const tx = store.begin();
  tx.put("z", 1);
  tx.savepoint("s1");
  tx.put("z", 2);
  tx.rollbackToSavepoint("s1");
  assert.equal(tx.get("z"), 1);
  tx.commit();
  for (let i = 0; i < 5; i++) {
    const churn = store.begin();
    churn.put("x", 100 + i);
    churn.commit();
  }
  const vacuum = store.vacuum();
  assert.ok(vacuum.collected > 0);
  assert.equal(store.snapshotStats().conflicts >= 1, true);
});

test("SQL tokenizer and parser shapes", () => {
  const tokens = tokenize("SELECT a FROM t WHERE b >= 3 AND c LIKE 'x%'");
  assert.equal(tokens[0].value, "SELECT");
  const statement = parseSql(
    "SELECT dept, COUNT(*) AS n FROM emp WHERE salary > ? GROUP BY dept HAVING COUNT(*) > 1 ORDER BY n DESC LIMIT 5 OFFSET 2",
    [100],
  );
  assert.equal(statement.kind, "select");
  assert.equal(statement.groupBy.length, 1);
  assert.equal(statement.limit, 5);
  assert.equal(statement.offset, 2);
  assert.throws(() => parseSql("SELECT FROM"), /expected/);
  assert.throws(() => parseSql("SELECT * FROM t WHERE x = ?"), /parameters/);
});

function sampleDatabase() {
  const db = new Database({ treeOrder: 8, pageSize: 2048, cacheCapacity: 32 });
  db.execute(
    "CREATE TABLE dept (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)",
  );
  db.execute(
    `CREATE TABLE emp (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      dept_id INTEGER REFERENCES dept(id),
      salary REAL DEFAULT 1000,
      active BOOLEAN DEFAULT TRUE,
      CHECK (salary >= 0)
    )`,
  );
  db.execute("INSERT INTO dept VALUES (1, 'eng'), (2, 'ops'), (3, 'empty')");
  db.execute(
    "INSERT INTO emp (name, dept_id, salary) VALUES ('ada', 1, 300), ('bob', 1, 200), ('cy', 2, 150), ('dee', NULL, 50)",
  );
  db.execute("CREATE INDEX emp_dept_idx ON emp (dept_id)");
  db.execute("CREATE INDEX emp_salary_idx ON emp (salary)");
  return db;
}

test("SQL CRUD, constraints, expressions, parameters", () => {
  const db = sampleDatabase();
  assert.equal(db.query("SELECT COUNT(*) AS n FROM emp")[0].n, 4);
  assert.deepEqual(
    db.query("SELECT name FROM emp WHERE salary >= ? ORDER BY salary DESC", [200]).map((r) => r.name),
    ["ada", "bob"],
  );
  assert.deepEqual(
    db.query("SELECT name FROM emp WHERE name LIKE 'a%' OR salary BETWEEN 100 AND 160 ORDER BY name").map((r) => r.name),
    ["ada", "cy"],
  );
  assert.equal(db.query("SELECT upper(name) AS u, salary * 2 AS d FROM emp WHERE id = 1")[0].u, "ADA");
  assert.equal(db.query("SELECT name FROM emp WHERE dept_id IS NULL")[0].name, "dee");
  assert.equal(db.query("SELECT name FROM emp WHERE id IN (2, 3) ORDER BY id").length, 2);
  const updated = db.execute("UPDATE emp SET salary = salary + 10 WHERE dept_id = 1");
  assert.equal(updated.changes, 2);
  assert.equal(db.query("SELECT salary FROM emp WHERE id = 1")[0].salary, 310);
  assert.equal(db.execute("DELETE FROM emp WHERE name = 'dee'").changes, 1);
  assert.throws(() => db.execute("INSERT INTO dept VALUES (1, 'x')"), /PRIMARY KEY/);
  assert.throws(() => db.execute("INSERT INTO dept VALUES (9, 'eng')"), /UNIQUE/);
  assert.throws(() => db.execute("INSERT INTO emp (name, dept_id) VALUES ('x', 99)"), /FOREIGN KEY/);
  assert.throws(() => db.execute("INSERT INTO emp (name, salary) VALUES ('x', -1)"), /CHECK/);
  assert.throws(() => db.execute("INSERT INTO emp (name) VALUES (123)"), /type mismatch/);
  assert.throws(() => db.execute("INSERT INTO emp (name) VALUES (NULL)"), /NOT NULL/);
  assert.equal(db.verify().ok, true, db.verify().problems.join(";"));
});

test("SQL joins, group by, aggregates, distinct, limit", () => {
  const db = sampleDatabase();
  const joined = db.query(
    "SELECT emp.name AS name, dept.name AS dept FROM emp JOIN dept ON emp.dept_id = dept.id ORDER BY emp.id",
  );
  assert.deepEqual(joined.map((row) => row.dept), ["eng", "eng", "ops"]);
  const left = db.query(
    "SELECT dept.name AS dept, COUNT(emp.id) AS n FROM dept LEFT JOIN emp ON emp.dept_id = dept.id GROUP BY dept.name ORDER BY dept.name",
  );
  assert.deepEqual(left, [
    { dept: "empty", n: 0 },
    { dept: "eng", n: 2 },
    { dept: "ops", n: 1 },
  ]);
  const grouped = db.query(
    "SELECT dept_id, COUNT(*) AS n, SUM(salary) AS total, AVG(salary) AS mean, MIN(salary) AS lo, MAX(salary) AS hi FROM emp WHERE dept_id IS NOT NULL GROUP BY dept_id ORDER BY dept_id",
  );
  assert.deepEqual(grouped[0], { dept_id: 1, n: 2, total: 500, mean: 250, lo: 200, hi: 300 });
  const having = db.query(
    "SELECT dept_id, COUNT(*) AS n FROM emp GROUP BY dept_id HAVING COUNT(*) > 1",
  );
  assert.equal(having.length, 1);
  assert.deepEqual(
    db.query("SELECT DISTINCT dept_id FROM emp ORDER BY dept_id LIMIT 2").map((r) => r.dept_id),
    [null, 1],
  );
});

test("planner chooses pk and secondary index, analyze feeds estimates", () => {
  const db = sampleDatabase();
  for (let i = 0; i < 200; i++) {
    db.execute("INSERT INTO emp (name, dept_id, salary) VALUES (?, ?, ?)", [
      `e${i}`,
      (i % 2) + 1,
      i,
    ]);
  }
  const analysis = db.analyze();
  assert.equal(analysis.emp.rows, 204);
  const pkPlan = db.execute("EXPLAIN SELECT * FROM emp WHERE id = 5").plan;
  assert.equal(pkPlan.chosen.access, "pk-lookup");
  const indexPlan = db.execute("EXPLAIN SELECT * FROM emp WHERE salary = 42").plan;
  assert.equal(indexPlan.chosen.access, "index-lookup");
  assert.equal(db.query("SELECT name FROM emp WHERE salary = 42")[0].name, "e42");
  assert.ok(db.snapshotStats().indexScans >= 1);
  const range = db.query("SELECT COUNT(*) AS n FROM emp WHERE salary >= 190");
  assert.equal(range[0].n, 12);
});

test("SQL transactions rollback and commit, concurrent tx conflict", () => {
  const db = sampleDatabase();
  db.execute("BEGIN");
  db.execute("INSERT INTO dept VALUES (9, 'temp')");
  assert.equal(db.query("SELECT COUNT(*) AS n FROM dept")[0].n, 4);
  db.execute("ROLLBACK");
  assert.equal(db.query("SELECT COUNT(*) AS n FROM dept")[0].n, 3);
  db.execute("BEGIN");
  db.execute("UPDATE emp SET salary = 999 WHERE id = 1");
  db.execute("COMMIT");
  assert.equal(db.query("SELECT salary FROM emp WHERE id = 1")[0].salary, 999);
  const txA = db.beginTransaction();
  const txB = db.beginTransaction();
  txA.put("dept", { id: 20, name: "a-dept" });
  txA.commit();
  assert.equal(txB.get("dept", 20), undefined);
  txB.put("dept", { id: 20, name: "b-dept" });
  assert.throws(() => txB.commit(), /conflict/);
  assert.equal(db.query("SELECT name FROM dept WHERE id = 20")[0].name, "a-dept");
  const value = db.transaction((tx) => {
    tx.put("dept", { id: 21, name: "tx-dept" });
    return tx.scan("dept").length;
  });
  assert.ok(value >= 5);
});

test("backup/restore, WAL crash recovery, vacuum compaction", () => {
  const db = sampleDatabase();
  for (let i = 0; i < 100; i++) {
    db.execute("INSERT INTO emp (name, dept_id, salary) VALUES (?, 1, ?)", [`v${i}`, i]);
  }
  const backup = db.backup();
  const restored = Database.restore(backup);
  assert.equal(restored.query("SELECT COUNT(*) AS n FROM emp")[0].n, 104);
  assert.equal(restored.verify().ok, true);
  assert.throws(() => Database.restore(new Uint8Array(backup).map((b, i) => (i === 50 ? b ^ 1 : b))), /checksum/);
  const walBytes = db.exportWal();
  const { database: recovered, result } = Database.recover(
    new WriteAheadLog({ bytes: walBytes }).bytes,
    { treeOrder: 8, pageSize: 2048 },
  );
  assert.ok(result.applied > 100);
  assert.equal(recovered.query("SELECT COUNT(*) AS n FROM emp")[0].n, 104);
  db.execute("DELETE FROM emp WHERE salary < 90 AND dept_id = 1");
  const vacuum = db.vacuum();
  assert.ok(vacuum.pagesAfter <= vacuum.pagesBefore);
  assert.equal(db.verify().ok, true, db.verify().problems.join(";"));
  assert.equal(db.query("SELECT COUNT(*) AS n FROM emp WHERE dept_id = 1")[0].n, 12);
  const checkpoint = db.checkpoint();
  assert.ok(checkpoint.checkpointLsn > 0);
});

test("replication log shipping, catch-up, failover, convergence", () => {
  const cluster = new ReplicationCluster(["n1", "n2", "n3"], {
    batchSize: 4,
    databaseOptions: { treeOrder: 8, pageSize: 2048 },
  });
  cluster.executeOnLeader("CREATE TABLE kv (id INTEGER PRIMARY KEY, v TEXT)");
  for (let i = 0; i < 20; i++) {
    cluster.executeOnLeader("INSERT INTO kv VALUES (?, ?)", [i, `v${i}`]);
  }
  const shipped = cluster.replicateAll();
  assert.ok(shipped.n2.applied > 0);
  assert.equal(cluster.verifyConvergence().converged, true);
  assert.throws(() => cluster.node("n2").execute("INSERT INTO kv VALUES (99, 'x')"), /leader/);
  cluster.executeOnLeader("BEGIN");
  cluster.executeOnLeader("INSERT INTO kv VALUES (100, 'rolled')");
  cluster.executeOnLeader("ROLLBACK");
  cluster.executeOnLeader("INSERT INTO kv VALUES (101, 'kept')");
  cluster.replicateAll();
  assert.equal(cluster.node("n3").query("SELECT COUNT(*) AS n FROM kv WHERE id = 100")[0].n, 0);
  assert.equal(cluster.node("n3").query("SELECT COUNT(*) AS n FROM kv WHERE id = 101")[0].n, 1);
  const failover = cluster.failover("n1");
  assert.ok(["n2", "n3"].includes(failover.newLeader));
  cluster.executeOnLeader("INSERT INTO kv VALUES (200, 'after-failover')");
  cluster.replicateAll();
  assert.equal(cluster.verifyConvergence().converged, true);
  const stats = cluster.snapshotStats();
  assert.equal(stats.failovers, 1);
  assert.ok(stats.recordsShipped > 0);
});

test("replication snapshot catch-up for a fresh follower", () => {
  const cluster = new ReplicationCluster(["a", "b"], {
    databaseOptions: { treeOrder: 8, pageSize: 2048 },
  });
  cluster.executeOnLeader("CREATE TABLE t (id INTEGER PRIMARY KEY, v INTEGER)");
  for (let i = 0; i < 30; i++) {
    cluster.executeOnLeader("INSERT INTO t VALUES (?, ?)", [i, i * 2]);
  }
  cluster.catchUpWithSnapshot("b");
  assert.equal(cluster.node("b").query("SELECT SUM(v) AS s FROM t")[0].s, 870);
  cluster.executeOnLeader("INSERT INTO t VALUES (100, 5)");
  cluster.replicateTo("b");
  assert.equal(cluster.verifyConvergence().converged, true);
});

test("composite keys, drop, stats and describe", () => {
  const db = new Database({ treeOrder: 6, pageSize: 2048 });
  db.execute(
    "CREATE TABLE pair (a INTEGER, b TEXT, val INTEGER, PRIMARY KEY (a, b))",
  );
  db.execute("INSERT INTO pair VALUES (1, 'x', 10), (1, 'y', 20), (2, 'x', 30)");
  assert.equal(db.query("SELECT val FROM pair WHERE a = 1 AND b = 'y'")[0].val, 20);
  assert.throws(() => db.execute("INSERT INTO pair VALUES (1, 'x', 99)"), /PRIMARY KEY/);
  const description = db.describeTable("pair");
  assert.deepEqual(description.primaryKey, ["a", "b"]);
  assert.equal(db.snapshotStats().totalRows, 3);
  db.execute("CREATE INDEX pair_val_idx ON pair (val)");
  db.execute("DROP INDEX pair_val_idx");
  db.execute("DROP TABLE pair");
  assert.deepEqual(db.listTables(), []);
  db.execute("DROP TABLE IF EXISTS pair");
});
