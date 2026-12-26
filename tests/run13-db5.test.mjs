import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Database, Table, RowTable, ColumnChunk, Segment, Batch, SelectionVector,
  encodeDictionary, decodeDictionary, encodeRle, decodeRle, encodeDelta, decodeDelta,
  encodeDeltaOfDelta, decodeDeltaOfDelta, encodeBitpack, decodeBitpack, chooseEncoding,
  encodedByteSize, bitpack, bitunpack, encodeVarints, decodeVarints, zigzagEncode, zigzagDecode,
  compressLZ, decompressLZ, frameCompress, frameDecompress, crc32, textToBytes,
  parseSql, tokenize, hashAggregate, hashJoin, sortMergeJoin, nestedLoopJoin,
  filterBatch, projectBatch, sortBatch, limitBatch, distinctBatch, evalVectorFast,
  Histogram, HyperLogLog, columnStats, benchmarkCompare, Wal, aggregateValues,
} from '../src/db5/index.mjs';
import { col, bin, lit } from '../src/db5/expr.mjs';

function seedDb(n = 1000, segmentSize = 128) {
  const db = new Database('test');
  db.createTable('sales', [
    { name: 'id', type: 'int' },
    { name: 'region', type: 'string' },
    { name: 'product', type: 'string' },
    { name: 'amount', type: 'float' },
    { name: 'qty', type: 'int' },
    { name: 'active', type: 'bool' },
  ], { segmentSize });
  const regions = ['eu', 'us', 'apac', 'latam'];
  const products = ['sata-andagi', 'cloud', 'paw', 'temple'];
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      id: i,
      region: regions[i % 4],
      product: products[(i * 7) % 4],
      amount: (i % 100) * 1.5,
      qty: i % 10,
      active: i % 3 !== 0,
    });
  }
  db.insertBatch('sales', rows, { flush: true });
  return { db, rows };
}

test('encodings roundtrip: dictionary/rle/delta/delta2/bitpack/varint/zigzag', () => {
  const strings = ['a', 'b', 'a', 'c', 'a', 'b', 'b'];
  assert.deepEqual(decodeDictionary(encodeDictionary(strings)), strings);
  const runs = [1, 1, 1, 2, 2, 3, 3, 3, 3];
  assert.deepEqual(decodeRle(encodeRle(runs)), runs);
  const seq = [10, 12, 15, 14, 100, 99];
  assert.deepEqual(decodeDelta(encodeDelta(seq)), seq);
  const arithmetic = Array.from({ length: 50 }, (_, i) => 1000 + i * 7);
  assert.deepEqual(decodeDeltaOfDelta(encodeDeltaOfDelta(arithmetic)), arithmetic);
  assert.ok(encodedByteSize(encodeDeltaOfDelta(arithmetic)) < arithmetic.length * 2);
  const small = [5, 6, 7, 5, 9, 12, 5];
  assert.deepEqual(decodeBitpack(encodeBitpack(small)), small);
  assert.deepEqual(Array.from(bitunpack(bitpack([0, 1, 2, 3, 7, 0], 3), 3, 6)), [0, 1, 2, 3, 7, 0]);
  assert.deepEqual(decodeVarints(encodeVarints([0, 1, 127, 128, 300, 100000]), 6), [0, 1, 127, 128, 300, 100000]);
  for (const n of [-1000, -1, 0, 1, 999]) assert.equal(zigzagDecode(zigzagEncode(n)), n);
});

test('chooseEncoding picks compact encoding for repetitive data', () => {
  const repeated = new Array(1000).fill('eu');
  const enc = chooseEncoding(repeated, 'string');
  assert.ok(['rle', 'dictionary'].includes(enc.encoding));
  assert.ok(encodedByteSize(enc) < 100);
  const bools = Array.from({ length: 800 }, (_, i) => i % 2 === 0);
  assert.ok(encodedByteSize(chooseEncoding(bools, 'bool')) <= 200);
  const ints = Array.from({ length: 1000 }, (_, i) => i);
  assert.ok(encodedByteSize(chooseEncoding(ints, 'int')) < 2000);
});

test('compression LZ + frame + crc roundtrip and corruption detection', () => {
  const data = textToBytes('sata andagi cloud '.repeat(200));
  const compressed = compressLZ(data);
  assert.ok(compressed.length < data.length / 4);
  assert.deepEqual(decompressLZ(compressed, data.length), data);
  const framed = frameCompress(data);
  assert.deepEqual(frameDecompress(framed), data);
  const corrupted = Uint8Array.from(framed);
  corrupted[corrupted.length - 1] ^= 0xff;
  assert.throws(() => frameDecompress(corrupted));
  assert.notEqual(crc32(textToBytes('a')), crc32(textToBytes('b')));
  assert.deepEqual(decompressLZ(compressLZ(new Uint8Array(0))), new Uint8Array(0));
});

test('column chunk: nulls, zone map, encoded filter, materialize, serialize', () => {
  const chunk = new ColumnChunk('region', 'string', ['eu', null, 'us', 'eu', 'eu', null]);
  assert.equal(chunk.length, 6);
  assert.equal(chunk.stats.nullCount, 2);
  assert.equal(chunk.stats.min, 'eu');
  assert.deepEqual(chunk.toArray(), ['eu', null, 'us', 'eu', 'eu', null]);
  assert.deepEqual(Array.from(chunk.filterIndices('=', 'eu')), [0, 3, 4]);
  assert.deepEqual(Array.from(chunk.filterIndices('IS NULL', null)), [1, 5]);
  assert.equal(chunk.canMatch('=', 'apac'), false);
  assert.deepEqual(chunk.materialize([3, 0]), ['eu', 'eu']);
  const restored = ColumnChunk.fromJSON(JSON.parse(JSON.stringify(chunk.toJSON())));
  assert.deepEqual(restored.toArray(), chunk.toArray());
  assert.equal(restored.encoding, chunk.encoding);
  const report = chunk.bestEncodingReport();
  assert.ok(report[0].bytes <= report[report.length - 1].bytes);
});

test('segment: zone maps, delete, compact, split, merge, serialize', () => {
  const schema = [{ name: 'id', type: 'int' }, { name: 'v', type: 'string' }];
  const seg = Segment.fromRows(schema, [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']]);
  assert.equal(seg.zoneMap().id.max, 4);
  assert.equal(seg.canMatchPredicate('id', '>', 100), false);
  seg.deleteIndices([1]);
  assert.equal(seg.liveCount(), 3);
  assert.deepEqual(seg.allRows().map((r) => r.id), [1, 3, 4]);
  const compacted = seg.compact();
  assert.equal(compacted.length, 3);
  assert.equal(compacted.deletedCount, 0);
  assert.equal(compacted.split(2).length, 2);
  const merged = Segment.merge(schema, compacted.split(2));
  assert.deepEqual(merged.allRows().map((r) => r.id), [1, 3, 4]);
  const restored = Segment.fromJSON(JSON.parse(JSON.stringify(seg.toJSON())));
  assert.equal(restored.liveCount(), 3);
});

test('table insert/scan/delete/update/vacuum/addColumn', () => {
  const table = new Table('t', [{ name: 'id', type: 'int' }, { name: 'name', type: 'string' }], { segmentSize: 3 });
  table.insertBatch([{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3, name: 'c' }, { id: 4, name: 'd' }]);
  table.flush();
  assert.equal(table.rowCount(), 4);
  assert.equal(table.segments.length, 2);
  assert.equal(table.deleteWhere((r) => r.id === 2), 1);
  assert.equal(table.rowCount(), 3);
  assert.equal(table.updateWhere((r) => r.id === 3, { name: 'cc' }), 1);
  assert.equal(table.allRows().find((r) => r.id === 3).name, 'cc');
  table.addColumn('score', 'int', 7);
  assert.ok(table.allRows().every((r) => r.score === 7));
  const vac = table.vacuum();
  assert.equal(vac.rows, 3);
  assert.throws(() => table.insert({ id: 'x', name: 'y' }), /expected int/);
});

test('vectorized batch operators: filter/project/sort/limit/distinct/selection', () => {
  const batch = Batch.fromRows([
    { id: 1, region: 'eu', amount: 10 },
    { id: 2, region: 'us', amount: 30 },
    { id: 3, region: 'eu', amount: 20 },
    { id: 4, region: 'eu', amount: 20 },
  ]);
  const filtered = filterBatch(batch, bin('=', col('region'), lit('eu')));
  assert.equal(filtered.length, 3);
  assert.deepEqual(filtered.valuesOf('id'), [1, 3, 4]);
  const projected = projectBatch(filtered, [{ alias: 'double', expr: bin('*', col('amount'), lit(2)) }]);
  assert.deepEqual(projected.valuesOf('double'), [20, 40, 40]);
  const sorted = sortBatch(batch, [{ expr: col('amount'), descending: true }]);
  assert.deepEqual(sorted.valuesOf('id'), [2, 3, 4, 1]);
  assert.deepEqual(limitBatch(sorted, 2, 1).valuesOf('id'), [3, 4]);
  const distinct = distinctBatch(projectBatch(batch, [{ alias: 'region', expr: col('region') }]));
  assert.deepEqual(distinct.valuesOf('region').sort(), ['eu', 'us']);
  const sel = new SelectionVector([3, 1]);
  assert.equal(sel.get(0), 3);
  assert.deepEqual(evalVectorFast(bin('+', col('amount'), lit(1)), batch), [11, 31, 21, 21]);
});

test('hash aggregate: group by, avg/min/max/distinct/median/stddev, empty group', () => {
  const { db } = seedDb(400);
  const result = db.query('SELECT region, COUNT(*) AS n, SUM(qty) AS total, AVG(qty) AS avg_qty, MIN(qty) AS mn, MAX(qty) AS mx FROM sales GROUP BY region ORDER BY region');
  assert.equal(result.rows.length, 4);
  assert.ok(result.rows.every((r) => r.n === 100));
  assert.ok(result.rows.every((r) => r.mn >= 0 && r.mx <= 9));
  const global = db.query('SELECT COUNT(*) AS n, COUNT(DISTINCT region) AS regions, SUM(qty) AS total FROM sales');
  assert.equal(global.rows[0].n, 400);
  assert.equal(global.rows[0].regions, 4);
  const empty = db.query('SELECT COUNT(*) AS n, SUM(qty) AS total FROM sales WHERE id > 100000');
  assert.deepEqual(empty.rows, [{ n: 0, total: null }]);
  assert.equal(aggregateValues([1, 2, 3, 4], 'median'), 2.5);
  assert.ok(Math.abs(aggregateValues([2, 4, 4, 4, 5, 5, 7, 9], 'stddev') - 2) < 1e-9);
  const having = db.query('SELECT region, COUNT(*) AS n FROM sales GROUP BY region HAVING COUNT(*) > 50 ORDER BY region');
  assert.equal(having.rows.length, 4);
  const havingNone = db.query('SELECT region, COUNT(*) AS n FROM sales GROUP BY region HAVING COUNT(*) > 500');
  assert.equal(havingNone.rows.length, 0);
});

test('SQL parser: tokenize, expressions, case/in/between/like/is null/cast', () => {
  const tokens = tokenize("SELECT a FROM t WHERE b >= 3 AND c LIKE 'x%' -- comment\n");
  assert.ok(tokens.some((t) => t.value === 'LIKE'));
  const stmt = parseSql("SELECT CASE WHEN qty > 5 THEN 'big' ELSE 'small' END AS size FROM sales WHERE region IN ('eu','us') AND qty BETWEEN 1 AND 5 AND product LIKE 'sata%'");
  assert.equal(stmt.kind, 'select');
  const { db } = seedDb(100);
  const rows = db.query("SELECT id, CASE WHEN qty > 5 THEN 'big' ELSE 'small' END AS size FROM sales WHERE region IN ('eu', 'us') AND qty BETWEEN 6 AND 9 ORDER BY id LIMIT 5").rows;
  assert.ok(rows.every((r) => r.size === 'big'));
  assert.equal(db.query("SELECT COUNT(*) AS n FROM sales WHERE product LIKE 'sata%'").rows[0].n, 25);
  assert.equal(db.query('SELECT CAST(qty AS float) AS q FROM sales ORDER BY id LIMIT 1').rows[0].q, 0);
  assert.throws(() => parseSql('SELECT FROM WHERE'));
  assert.throws(() => parseSql('SELEC 1'));
});

test('SQL DDL/DML via Database.query: create/insert/update/delete/drop', () => {
  const db = new Database();
  db.query('CREATE TABLE paw (id int NOT NULL, name varchar(32), score float)');
  db.query("INSERT INTO paw VALUES (1, 'osaka', 9.5), (2, 'cwel', 8.0), (3, 'pedal', 7.25)");
  assert.equal(db.query('SELECT COUNT(*) AS n FROM paw').rows[0].n, 3);
  db.query("UPDATE paw SET score = score + 1 WHERE name = 'osaka'");
  assert.equal(db.query("SELECT score FROM paw WHERE name = 'osaka'").rows[0].score, 10.5);
  db.query('DELETE FROM paw WHERE id = 3');
  assert.equal(db.query('SELECT COUNT(*) AS n FROM paw').rows[0].n, 2);
  db.query('CREATE TABLE paw_copy (id int, name string, score float)');
  db.query('INSERT INTO paw_copy SELECT id, name, score FROM paw');
  assert.equal(db.query('SELECT COUNT(*) AS n FROM paw_copy').rows[0].n, 2);
  db.query('DROP TABLE paw_copy');
  assert.equal(db.hasTable('paw_copy'), false);
});

test('joins: hash inner/left/right/full/semi/anti, sort-merge, nested loop, SQL join', () => {
  const left = Batch.fromRows([{ id: 1, v: 'a' }, { id: 2, v: 'b' }, { id: 3, v: 'c' }]);
  const right = Batch.fromRows([{ id: 2, w: 'x' }, { id: 3, w: 'y' }, { id: 4, w: 'z' }]);
  assert.equal(hashJoin(left, right, ['id'], ['id'], 'inner').length, 2);
  assert.equal(hashJoin(left, right, ['id'], ['id'], 'left').length, 3);
  assert.equal(hashJoin(left, right, ['id'], ['id'], 'right').length, 3);
  assert.equal(hashJoin(left, right, ['id'], ['id'], 'full').length, 4);
  assert.deepEqual(hashJoin(left, right, ['id'], ['id'], 'semi').valuesOf('id'), [2, 3]);
  assert.deepEqual(hashJoin(left, right, ['id'], ['id'], 'anti').valuesOf('id'), [1]);
  assert.equal(sortMergeJoin(left, right, 'id', 'id', 'inner').length, 2);
  assert.equal(nestedLoopJoin(left, right, (row, l, r) => l.id < r.id).length, 6);
  const db = new Database();
  db.createTable('users', [{ name: 'id', type: 'int' }, { name: 'name', type: 'string' }]);
  db.createTable('orders', [{ name: 'id', type: 'int' }, { name: 'user_id', type: 'int' }, { name: 'total', type: 'float' }]);
  db.insertBatch('users', [{ id: 1, name: 'osaka' }, { id: 2, name: 'cwel' }, { id: 3, name: 'debil' }], { flush: true });
  db.insertBatch('orders', [{ id: 10, user_id: 1, total: 5 }, { id: 11, user_id: 1, total: 7 }, { id: 12, user_id: 2, total: 3 }], { flush: true });
  const joined = db.query('SELECT u.name AS name, SUM(o.total) AS spent FROM users u JOIN orders o ON u.id = o.user_id GROUP BY u.name ORDER BY name');
  assert.deepEqual(joined.rows, [{ name: 'cwel', spent: 3 }, { name: 'osaka', spent: 12 }]);
  const leftJoin = db.query('SELECT u.name AS name, o.total AS total FROM users u LEFT JOIN orders o ON u.id = o.user_id ORDER BY name');
  assert.equal(leftJoin.rows.length, 4);
  assert.ok(leftJoin.rows.some((r) => r.name === 'debil' && r.total === null));
});

test('late materialization + zone pruning stats', () => {
  const { db } = seedDb(2000, 100);
  const result = db.query("SELECT id, amount FROM sales WHERE id >= 1950 AND region = 'eu' ORDER BY id");
  assert.ok(result.stats.scan.segmentsPruned > 0, JSON.stringify(result.stats.scan));
  assert.ok(result.stats.scan.valuesMaterialized < 2000 * 2);
  assert.ok(result.explain.some((line) => line.includes('late-materialized')));
  assert.ok(db.explain('SELECT id FROM sales WHERE id > 10').some((l) => l.includes('pushdown')));
  const cost = db.cost('SELECT id FROM sales WHERE id > 10');
  assert.ok(cost.selectivity > 0 && cost.selectivity < 1);
});

test('ORDER BY / LIMIT / OFFSET / DISTINCT / star / aliases', () => {
  const { db } = seedDb(100);
  assert.deepEqual(db.query('SELECT DISTINCT region FROM sales ORDER BY region').rows.map((r) => r.region), ['apac', 'eu', 'latam', 'us']);
  const page = db.query('SELECT id FROM sales ORDER BY id DESC LIMIT 3 OFFSET 2').rows.map((r) => r.id);
  assert.deepEqual(page, [97, 96, 95]);
  const star = db.query('SELECT * FROM sales ORDER BY id LIMIT 1').rows[0];
  assert.deepEqual(Object.keys(star).sort(), ['active', 'amount', 'id', 'product', 'qty', 'region']);
  const expr = db.query('SELECT id + 1 AS next_id, upper(region) AS R FROM sales ORDER BY id LIMIT 2').rows;
  assert.deepEqual(expr, [{ next_id: 1, R: 'EU' }, { next_id: 2, R: 'US' }]);
});

test('WAL + snapshot + checkpoint + replay recovery', () => {
  const { db } = seedDb(200, 64);
  const snapshot = db.snapshot();
  assert.ok(snapshot.compressedBytes > 0);
  assert.ok(snapshot.compressedBytes < snapshot.jsonBytes);
  const restored = new Database('restored');
  restored.restore(snapshot.base64);
  assert.equal(restored.query('SELECT COUNT(*) AS n FROM sales').rows[0].n, 200);
  assert.deepEqual(
    restored.query('SELECT region, SUM(qty) AS t FROM sales GROUP BY region ORDER BY region').rows,
    db.query('SELECT region, SUM(qty) AS t FROM sales GROUP BY region ORDER BY region').rows,
  );
  const walBytes = db.wal.serialize();
  const wal = Wal.deserialize(walBytes);
  assert.ok(wal.entries.length >= 2);
  const replayed = new Database('replayed');
  const applied = replayed.replay(wal);
  assert.ok(applied >= 2);
  assert.equal(replayed.query('SELECT COUNT(*) AS n FROM sales').rows[0].n, 200);
  const checkpoint = db.checkpoint();
  assert.ok(checkpoint.walEntriesTruncated > 0);
  assert.equal(db.wal.entries.length, 0);
});

test('statistics: histogram selectivity, HLL distinct, column stats', () => {
  const values = Array.from({ length: 1000 }, (_, i) => i);
  const hist = Histogram.equiDepth(values, 10);
  assert.ok(Math.abs(hist.estimateLessThan(500) - 0.5) < 0.05);
  assert.ok(hist.estimateEqual(42) > 0);
  const hll = new HyperLogLog(12);
  for (let i = 0; i < 5000; i++) hll.add(`key-${i % 1000}`);
  assert.ok(Math.abs(hll.estimate() - 1000) < 150, `hll=${hll.estimate()}`);
  const stats = columnStats([1, 2, null, 4]);
  assert.equal(stats.nullCount, 1);
  assert.equal(stats.mean, 7 / 3);
  assert.equal(stats.distinct, 3);
});

test('benchmark vs row store: same result, columnar smaller, timings reported', () => {
  const n = 30000;
  const { db, rows } = seedDb(n, 4096);
  const schema = db.getTable('sales').schema;
  const rowTable = new RowTable('sales', schema);
  rowTable.insertBatch(rows);
  const sql = "SELECT region, COUNT(*) AS n, SUM(amount) AS total FROM sales WHERE qty >= 5 GROUP BY region ORDER BY region";
  const bench = benchmarkCompare(
    () => db.query(sql).rows,
    () => rowTable.aggregateWhere(bin('>=', col('qty'), lit(5)), 'region', 'amount', 'sum')
      .map((r) => ({ region: r.region, n: r.count, total: r.value }))
      .sort((a, b) => a.region.localeCompare(b.region)),
    3,
  );
  assert.deepEqual(bench.columnar.result, bench.row.result);
  const columnarBytes = db.getTable('sales').byteSize();
  const rowBytes = rowTable.byteSize();
  console.log(`[db5 bench] n=${n} columnar best=${bench.columnar.bestMs.toFixed(2)}ms avg=${bench.columnar.avgMs.toFixed(2)}ms row best=${bench.row.bestMs.toFixed(2)}ms avg=${bench.row.avgMs.toFixed(2)}ms speedupBest=${bench.speedupBest.toFixed(2)}x columnarBytes=${columnarBytes} rowBytes=${rowBytes} ratio=${(columnarBytes / rowBytes).toFixed(3)}`);
  assert.ok(columnarBytes < rowBytes, `columnar ${columnarBytes} !< row ${rowBytes}`);
  assert.ok(bench.columnar.bestMs > 0 && bench.row.bestMs > 0);
  const scanBench = benchmarkCompare(
    () => db.query("SELECT COUNT(*) AS n FROM sales WHERE region = 'eu' AND qty > 8").rows[0].n,
    () => rowTable.scanWhere(bin('AND', bin('=', col('region'), lit('eu')), bin('>', col('qty'), lit(8)))).length,
    3,
  );
  assert.equal(scanBench.columnar.result, scanBench.row.result);
  console.log(`[db5 bench scan] columnar=${scanBench.columnar.bestMs.toFixed(2)}ms row=${scanBench.row.bestMs.toFixed(2)}ms speedup=${scanBench.speedupBest.toFixed(2)}x`);
});

test('null handling in queries and aggregates', () => {
  const db = new Database();
  db.createTable('t', [{ name: 'id', type: 'int' }, { name: 'v', type: 'int' }]);
  db.insertBatch('t', [{ id: 1, v: 10 }, { id: 2, v: null }, { id: 3, v: 30 }], { flush: true });
  assert.equal(db.query('SELECT COUNT(*) AS n, COUNT(v) AS nv, SUM(v) AS s FROM t').rows[0].nv, 2);
  assert.deepEqual(db.query('SELECT id FROM t WHERE v IS NULL').rows, [{ id: 2 }]);
  assert.deepEqual(db.query('SELECT id, coalesce(v, -1) AS v FROM t ORDER BY id').rows.map((r) => r.v), [10, -1, 30]);
  assert.equal(db.query('SELECT COUNT(*) AS n FROM t WHERE v > 5').rows[0].n, 2);
});
