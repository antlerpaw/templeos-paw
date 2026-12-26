import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TSDB,
  encodeGorillaFloats,
  decodeGorillaFloats,
  encodeDeltaOfDelta,
  decodeDeltaOfDelta,
  encodeRLE,
  decodeRLE,
  compressionStats,
  parseQuery,
  encodeChunkPoints,
  decodeChunkPoints,
  percentile,
  summarize,
  holtWinters,
  detectZScore,
  detectEWMA,
  WriteAheadLog,
} from '../src/db4/index.mjs';

test('gorilla float roundtrip exact', () => {
  const values = [1.5, 1.5, 1.75, -3.25, 100.125, 0, 1e10, 1e10 + 1];
  const enc = encodeGorillaFloats(values);
  assert.deepEqual(decodeGorillaFloats(enc.buffer, enc.count, enc.bitLength), values);
});
test('gorilla smooth data compresses well', () => {
  const values = [];
  const ts = [];
  for (let i = 0; i < 1000; i++) {
    values.push(Math.round((20 + Math.sin(i / 50) * 0.5) * 100) / 100);
    ts.push(i * 10000);
  }
  const stats = compressionStats(values, ts);
  assert.ok(stats.ratio > 3, `ratio ${stats.ratio}`);
  assert.ok(stats.bytesPerPoint < 5);
});
test('delta-of-delta roundtrip regular and irregular', () => {
  const regular = Array.from({ length: 100 }, (_, i) => i * 60000);
  assert.deepEqual(decodeDeltaOfDelta(encodeDeltaOfDelta(regular)), regular);
  const irregular = [0, 1000, 2500, 100000, 100001, 5000000];
  assert.deepEqual(decodeDeltaOfDelta(encodeDeltaOfDelta(irregular)), irregular);
});
test('RLE roundtrip constant runs', () => {
  const values = [5, 5, 5, 7, 7, 9];
  const enc = encodeRLE(values);
  assert.deepEqual(decodeRLE(enc.buffer, values.length), values);
  assert.equal(enc.runs, 3);
});
test('chunk encode/decode roundtrip + crc guard', () => {
  const points = Array.from({ length: 50 }, (_, i) => ({ ts: i * 1000, value: i * 0.5 }));
  const buf = encodeChunkPoints(points);
  assert.deepEqual(decodeChunkPoints(buf), points);
  const bad = Buffer.from(buf);
  bad[10] ^= 0xff;
  assert.throws(() => decodeChunkPoints(bad), /crc/);
});
test('write + raw select with tag filter', () => {
  const db = new TSDB();
  db.write({ metric: 'cpu', tags: { host: 'a' }, ts: 0, value: 10 });
  db.write({ metric: 'cpu', tags: { host: 'b' }, ts: 0, value: 99 });
  db.write({ metric: 'cpu', tags: { host: 'a' }, ts: 1000, value: 20 });
  const rows = db.query("SELECT value FROM cpu WHERE host='a' AND time >= 0 AND time < 2000");
  assert.equal(rows.length, 2);
  assert.equal(rows[1].values.value, 20);
});
test('query group by time bucket avg correct', () => {
  const db = new TSDB();
  for (let i = 0; i < 6; i++) {
    db.write({ metric: 'm', tags: { h: 'a' }, ts: i * 10000, value: i + 1 });
  }
  const rows = db.query('SELECT avg(value), max(value), count(value) FROM m WHERE time >= 0 AND time < 60000 GROUP BY time(30s)');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].values.avg_value, 2);
  assert.equal(rows[0].values.max_value, 3);
  assert.equal(rows[0].values.count_value, 3);
  assert.equal(rows[1].values.avg_value, 5);
});
test('group by tag splits series', () => {
  const db = new TSDB();
  db.write({ metric: 'm', tags: { h: 'a' }, ts: 0, value: 10 });
  db.write({ metric: 'm', tags: { h: 'b' }, ts: 0, value: 30 });
  const rows = db.query('SELECT avg(value) FROM m WHERE time >= 0 AND time < 60000 GROUP BY time(60s), h');
  assert.equal(rows.length, 2);
  const byHost = Object.fromEntries(rows.map((r) => [r.group.h, r.values.avg_value]));
  assert.deepEqual(byHost, { a: 10, b: 30 });
});
test('fill previous / linear / none', () => {
  const db = new TSDB();
  db.write({ metric: 'm', ts: 0, value: 0 });
  db.write({ metric: 'm', ts: 30000, value: 30 });
  const base = 'SELECT avg(value) FROM m WHERE time >= 0 AND time < 40000 GROUP BY time(10s)';
  const prev = db.query(`${base} FILL(previous)`);
  assert.deepEqual(prev.map((r) => r.values.avg_value), [0, 0, 0, 30]);
  const lin = db.query(`${base} FILL(linear)`);
  assert.deepEqual(lin.map((r) => r.values.avg_value), [0, 10, 20, 30]);
  const none = db.query(`${base} FILL(none)`);
  assert.equal(none.length, 2);
});
test('parser rejects garbage and parses percentile', () => {
  assert.throws(() => parseQuery('SELEC x'), /expected select/);
  const ast = parseQuery('SELECT percentile(value, 95) FROM m GROUP BY time(5m) FILL(linear)');
  assert.equal(ast.select[0].agg, 'percentile');
  assert.equal(ast.select[0].arg, 95);
  assert.equal(ast.groupBy.bucketMs, 300000);
  assert.equal(ast.fill, 'linear');
});
test('percentile and summarize', () => {
  const values = Array.from({ length: 101 }, (_, i) => i);
  assert.equal(percentile(values, 95), 95);
  const s = summarize(values);
  assert.equal(s.avg, 50);
  assert.equal(s.count, 101);
  assert.equal(s.p99, 99);
});
test('downsample rollup summary', () => {
  const db = new TSDB();
  for (let i = 0; i < 12; i++) db.write({ metric: 'm', ts: i * 10000, value: i });
  const roll = db.downsample('m', { bucketMs: 60000 });
  assert.equal(roll.length, 2);
  assert.equal(roll[0].avg, 2.5);
  assert.equal(roll[0].min, 0);
  assert.equal(roll[0].max, 5);
  assert.equal(roll[0].sum, 15);
  assert.equal(roll[0].count, 6);
});
test('WAL recovery restores points, corrupt tail tolerated', () => {
  const db = new TSDB();
  for (let i = 0; i < 10; i++) {
    db.write({ metric: 'm', tags: { h: 'a' }, ts: i * 1000, fields: { value: i, label: 'x' } });
  }
  const walBuf = db.wal.toBuffer();
  const db2 = new TSDB({ wal: false });
  const report = db2.recoverWal(Buffer.concat([walBuf, Buffer.from([1, 2, 3])]));
  assert.equal(report.applied, 10);
  assert.equal(report.corruptTailBytes, 3);
  assert.equal(db2.points('m').length, 10);
  assert.equal(db2.points('m')[9].value, 9);
});
test('WAL standalone replay sequences', () => {
  const wal = new WriteAheadLog();
  wal.append({ metric: 'm', ts: 0, value: 1 });
  wal.append({ metric: 'm', ts: 1, value: 2 });
  const seen = [];
  const report = wal.replay((p, seq) => seen.push([seq, p.fields.value]));
  assert.deepEqual(seen, [[1, 1], [2, 2]]);
  assert.equal(report.ok, true);
});
test('late point accepted in window, rejected beyond', () => {
  const db = new TSDB({ lateWindowMs: 60000 });
  db.write({ metric: 'm', ts: 100000, value: 1 });
  db.write({ metric: 'm', ts: 50000, value: 2 });
  assert.deepEqual(db.points('m').map((p) => p.ts), [50000, 100000]);
  assert.throws(() => db.write({ metric: 'm', ts: 0, value: 3 }), /late window/);
  assert.equal(db.stats().counters.lateRejected, 1);
});
test('out-of-order insert and duplicate overwrite', () => {
  const db = new TSDB();
  db.write({ metric: 'm', ts: 3000, value: 3 });
  db.write({ metric: 'm', ts: 1000, value: 1 });
  db.write({ metric: 'm', ts: 1000, value: 11 });
  assert.deepEqual(db.points('m').map((p) => p.value), [11, 3]);
  assert.equal(db.stats().counters.duplicates, 1);
});
test('cardinality guard', () => {
  const db = new TSDB({ maxSeries: 2 });
  db.write({ metric: 'm', tags: { h: 'a' }, ts: 0, value: 1 });
  db.write({ metric: 'm', tags: { h: 'b' }, ts: 0, value: 1 });
  assert.throws(() => db.write({ metric: 'm', tags: { h: 'c' }, ts: 0, value: 1 }), /cardinality/);
  db.write({ metric: 'm', tags: { h: 'a' }, ts: 1, value: 2 });
});
test('retention drops old and downsamples to rollup metric', () => {
  const db = new TSDB();
  const now = 10 * 86400000;
  for (let i = 0; i < 12; i++) {
    db.write({ metric: 'cpu', tags: { h: 'a' }, ts: i * 10000, value: i });
  }
  db.write({ metric: 'cpu', tags: { h: 'a' }, ts: now, value: 50 });
  db.addRetention({
    name: 'r1',
    metric: 'cpu',
    duration: '1d',
    downsample: { bucket: '1m', after: '1h' },
  });
  const report = db.applyRetention(now);
  assert.ok(report.droppedPoints >= 12);
  assert.ok(report.rollupPointsWritten >= 2);
  assert.equal(db.points('cpu').length, 1);
  assert.ok(db.points('cpu_rollup_60000ms', { field: 'avg' }).length >= 2);
});
test('snapshot export/import roundtrip', () => {
  const db = new TSDB();
  for (let i = 0; i < 20; i++) {
    db.write({ metric: 'm', tags: { h: i % 2 ? 'a' : 'b' }, ts: i * 1000, fields: { value: i * 1.5, note: 'n' } });
  }
  const snap = db.snapshot();
  const db2 = new TSDB({ wal: false });
  const info = db2.restore(snap);
  assert.equal(info.series, 2);
  assert.equal(db2.points('m').length, 20);
  assert.equal(db2.points('m', { where: { h: 'a' } }).length, 10);
  const bad = Buffer.from(snap);
  bad[20] ^= 1;
  assert.throws(() => db2.restore(bad), /crc/);
});
test('anomaly z-score and EWMA flag spike', () => {
  const points = Array.from({ length: 30 }, (_, i) => ({
    ts: i * 1000,
    value: 10 + (i % 3) * 0.1,
  }));
  points.push({ ts: 30000, value: 100 });
  const z = detectZScore(points, { threshold: 3 });
  assert.ok(z.some((a) => a.value === 100));
  const e = detectEWMA(points, { threshold: 3 });
  assert.ok(e.some((a) => a.value === 100));
});
test('forecast follows trend (Holt-Winters + db.forecast)', () => {
  const values = Array.from({ length: 28 }, (_, i) => 10 + i + (i % 7));
  const predicted = holtWinters(values, 7, { period: 7 });
  assert.equal(predicted.length, 7);
  assert.ok(predicted[6] > predicted[0]);
  assert.ok(predicted[0] > 35);
  const db = new TSDB();
  values.forEach((v, i) => db.write({ metric: 'm', ts: i * 86400000, value: v }));
  const fc = db.forecast('m', { steps: 3, period: 7 });
  assert.equal(fc.length, 3);
  assert.ok(fc[2].value > fc[0].value);
  assert.ok(fc[0].upper >= fc[0].value && fc[0].lower <= fc[0].value);
});
test('tag index regex / not-equal matchers', () => {
  const db = new TSDB();
  db.write({ metric: 'm', tags: { host: 'web-1', dc: 'eu' }, ts: 0, value: 1 });
  db.write({ metric: 'm', tags: { host: 'db-1', dc: 'eu' }, ts: 0, value: 2 });
  db.write({ metric: 'm', tags: { host: 'web-2', dc: 'us' }, ts: 0, value: 3 });
  assert.equal(db.series('m', [{ tag: 'host', op: '=~', value: '^web-' }]).length, 2);
  assert.equal(db.query("SELECT avg(value) FROM m WHERE dc!='eu' AND time >= 0 AND time < 1000 GROUP BY time(1s)")[0].values.avg_value, 3);
});
test('multi-field points and line protocol', () => {
  const db = new TSDB();
  db.writeLine('cpu,host=a usage=55.5,cores=4 1000');
  db.write({ metric: 'cpu', tags: { host: 'a' }, ts: 2000, fields: { usage: 60, cores: 4 } });
  assert.equal(db.points('cpu', { field: 'usage' })[0].value, 55.5);
  assert.equal(db.points('cpu', { field: 'cores' }).length, 2);
});
test('stats report compression and cardinality', () => {
  const db = new TSDB();
  for (let i = 0; i < 500; i++) {
    db.write({ metric: 'm', tags: { h: 'a' }, ts: i * 10000, value: 20 + Math.sin(i / 40) });
  }
  const stats = db.stats();
  assert.equal(stats.series, 1);
  assert.equal(stats.store.points, 500);
  assert.ok(stats.compression.ratio > 2, `ratio ${stats.compression.ratio}`);
  assert.equal(stats.cardinality.perMetric.m, 1);
});
test('compaction seals chunks across shards', () => {
  const db = new TSDB({ chunkWindowMs: 60000 });
  for (let i = 0; i < 10; i++) db.write({ metric: 'm', ts: i * 60000, value: i });
  const report = db.compact({ now: 10 * 60000 });
  assert.ok(report.compacted.sealedChunks >= 10);
  assert.equal(db.stats().store.shards, 10);
  assert.equal(db.points('m').length, 10);
});
