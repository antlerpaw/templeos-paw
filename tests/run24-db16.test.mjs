import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Db16, RespParser, RespValue, decodeResp, encodeResp, keySlot, hashTag,
  CountMinSketch, S4Lru, LruList, TinyLfuAdmission, HyperLogLog, geohashEncode,
  geohashDecode, globMatch, crc16,
} from '../src/db16/index.mjs';

function fresh(options = {}) {
  let now = 1700000000000;
  const db = new Db16({ clock: () => now, ...options });
  return { db, advance: (ms) => { now += ms; }, now: () => now };
}
const simple = (value) => value?.value;

test('string commands, options, incr, range', () => {
  const { db } = fresh();
  assert.equal(simple(db.execute('SET', ['k', 'hello'])), 'OK');
  assert.equal(db.execute('GET', ['k']), 'hello');
  assert.equal(db.execute('SET', ['k', 'x', 'NX']), null);
  assert.equal(db.execute('SET', ['k', 'world', 'XX', 'GET']), 'hello');
  assert.equal(db.execute('APPEND', ['k', '!']), 6);
  assert.equal(db.execute('STRLEN', ['k']), 6);
  assert.equal(db.execute('GETRANGE', ['k', '0', '4']), 'world');
  assert.equal(db.execute('SETRANGE', ['k', '5', '??']), 7);
  assert.equal(db.execute('GET', ['k']), 'world??');
  db.execute('MSET', ['a', '1', 'b', '2']);
  assert.deepEqual(db.execute('MGET', ['a', 'missing', 'b']), ['1', null, '2']);
  assert.equal(db.execute('INCR', ['counter']), 1);
  assert.equal(db.execute('INCRBY', ['counter', '41']), 42);
  assert.equal(db.execute('DECRBY', ['counter', '2']), 40);
  assert.equal(db.execute('INCRBYFLOAT', ['pi', '3.14']), '3.14');
  assert.equal(db.execute('GETDEL', ['a']), '1');
  assert.equal(db.execute('EXISTS', ['a', 'b', 'b']), 2);
  assert.throws(() => db.execute('INCR', ['k']), /not an integer/);
});

test('TTL lazy + active expiry, expire flags', () => {
  const { db, advance } = fresh();
  db.execute('SET', ['temp', 'v', 'PX', '1000']);
  assert.equal(db.execute('PTTL', ['temp']), 1000);
  assert.equal(db.execute('TTL', ['missing']), -2);
  db.execute('SET', ['perm', 'v']);
  assert.equal(db.execute('TTL', ['perm']), -1);
  assert.equal(db.execute('EXPIRE', ['perm', '10', 'NX']), 1);
  assert.equal(db.execute('EXPIRE', ['perm', '20', 'NX']), 0);
  assert.equal(db.execute('PERSIST', ['perm']), 1);
  advance(1001);
  assert.equal(db.execute('GET', ['temp']), null);
  db.execute('SET', ['temp2', 'v', 'PX', '10']);
  advance(20);
  const result = db.tick();
  assert.ok(result.expired >= 1);
  assert.equal(db.execute('EXISTS', ['temp2']), 0);
  db.execute('SET', ['keep', 'v', 'PX', '5000']);
  db.execute('SET', ['keep', 'v2', 'KEEPTTL']);
  assert.equal(db.execute('PTTL', ['keep']), 5000);
});

test('hash commands and scan', () => {
  const { db } = fresh();
  assert.equal(db.execute('HSET', ['h', 'a', '1', 'b', '2']), 2);
  assert.equal(db.execute('HSET', ['h', 'a', '10']), 0);
  assert.equal(db.execute('HGET', ['h', 'a']), '10');
  assert.deepEqual(db.execute('HMGET', ['h', 'a', 'zz']), ['10', null]);
  assert.equal(db.execute('HINCRBY', ['h', 'a', '5']), 15);
  assert.equal(db.execute('HLEN', ['h']), 2);
  assert.deepEqual([...db.execute('HGETALL', ['h']).entries()].sort(), [['a', '15'], ['b', '2']]);
  const [cursor, flat] = db.execute('HSCAN', ['h', '0', 'COUNT', '10']);
  assert.equal(cursor, '0');
  assert.ok(flat.includes('a'));
  assert.equal(db.execute('HDEL', ['h', 'a', 'b']), 2);
  assert.equal(db.execute('EXISTS', ['h']), 0);
});

test('list commands, move, pos, trim', () => {
  const { db } = fresh();
  assert.equal(db.execute('RPUSH', ['l', 'a', 'b', 'c', 'b']), 4);
  assert.equal(db.execute('LPUSH', ['l', 'z']), 5);
  assert.deepEqual(db.execute('LRANGE', ['l', '0', '-1']), ['z', 'a', 'b', 'c', 'b']);
  assert.equal(db.execute('LINDEX', ['l', '-1']), 'b');
  assert.equal(db.execute('LPOP', ['l']), 'z');
  assert.deepEqual(db.execute('RPOP', ['l', '2']), ['b', 'c']);
  assert.deepEqual(db.execute('LRANGE', ['l', '0', '-1']), ['a', 'b']);
  assert.equal(db.execute('LPOS', ['l', 'b']), 1);
  assert.equal(db.execute('LINSERT', ['l', 'BEFORE', 'b', 'x']), 3);
  assert.equal(db.execute('LMOVE', ['l', 'l2', 'LEFT', 'RIGHT']), 'a');
  assert.deepEqual(db.execute('LRANGE', ['l2', '0', '-1']), ['a']);
  assert.deepEqual(db.execute('BLPOP', ['l', '0']), ['l', 'x']);
  assert.equal(db.execute('BLPOP', ['empty', '0']), null);
  db.execute('RPUSH', ['l', 'b', 'b']);
  assert.equal(db.execute('LREM', ['l', '-1', 'b']), 1);
  db.execute('LTRIM', ['l', '0', '0']);
  assert.deepEqual(db.execute('LRANGE', ['l', '0', '-1']), ['b']);
});

test('set algebra and random members', () => {
  const { db } = fresh();
  assert.equal(db.execute('SADD', ['s1', 'a', 'b', 'c']), 3);
  assert.equal(db.execute('SADD', ['s2', 'b', 'c', 'd']), 3);
  assert.deepEqual([...db.execute('SUNION', ['s1', 's2'])].sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual([...db.execute('SINTER', ['s1', 's2'])].sort(), ['b', 'c']);
  assert.deepEqual([...db.execute('SDIFF', ['s1', 's2'])], ['a']);
  assert.equal(db.execute('SUNIONSTORE', ['s3', 's1', 's2']), 4);
  assert.equal(db.execute('SCARD', ['s3']), 4);
  assert.deepEqual(db.execute('SMISMEMBER', ['s1', 'a', 'zz']), [1, 0]);
  assert.equal(db.execute('SINTERCARD', ['2', 's1', 's2']), 2);
  const popped = db.execute('SPOP', ['s3', '2']);
  assert.equal(popped.length, 2);
  assert.equal(db.execute('SCARD', ['s3']), 2);
});

test('zset ranges, scores, algebra, pop', () => {
  const { db } = fresh();
  assert.equal(db.execute('ZADD', ['z', '1', 'a', '2', 'b', '3', 'c']), 3);
  assert.equal(db.execute('ZADD', ['z', 'GT', '0', 'a']), 0);
  assert.equal(db.execute('ZADD', ['z', 'CH', '10', 'a']), 1);
  assert.deepEqual(db.execute('ZRANGE', ['z', '0', '-1', 'WITHSCORES']), ['b', '2', 'c', '3', 'a', '10']);
  assert.deepEqual(db.execute('ZRANGE', ['z', '2', '3', 'BYSCORE']), ['b', 'c']);
  assert.deepEqual(db.execute('ZREVRANGEBYSCORE', ['z', '+inf', '-inf']), ['a', 'c', 'b']);
  assert.equal(db.execute('ZRANK', ['z', 'c']), 1);
  assert.equal(db.execute('ZREVRANK', ['z', 'c']), 1);
  assert.equal(db.execute('ZCOUNT', ['z', '(2', '10']), 2);
  assert.equal(db.execute('ZINCRBY', ['z', '1.5', 'b']), '3.5');
  db.execute('ZADD', ['z2', '1', 'b', '1', 'd']);
  assert.deepEqual(db.execute('ZUNION', ['2', 'z', 'z2']), ['d', 'c', 'b', 'a']);
  assert.equal(db.execute('ZINTERSTORE', ['z3', '2', 'z', 'z2']), 1);
  assert.equal(db.execute('ZSCORE', ['z3', 'b']), '4.5');
  assert.deepEqual(db.execute('ZPOPMIN', ['z']), ['c', '3']);
  assert.deepEqual(db.execute('ZRANGEBYLEX', ['z', '-', '+']), ['a', 'b']);
});

test('stream add/range/groups/ack/claim/trim', () => {
  const { db, advance } = fresh();
  const id1 = db.execute('XADD', ['st', '*', 'f', 'v1']);
  advance(1);
  const id2 = db.execute('XADD', ['st', '*', 'f', 'v2']);
  assert.notEqual(id1, id2);
  assert.equal(db.execute('XLEN', ['st']), 2);
  const range = db.execute('XRANGE', ['st', '-', '+']);
  assert.equal(range.length, 2);
  assert.deepEqual(range[0][1], ['f', 'v1']);
  assert.equal(simple(db.execute('XGROUP', ['CREATE', 'st', 'g1', '0'])), 'OK');
  const read = db.execute('XREADGROUP', ['GROUP', 'g1', 'c1', 'COUNT', '10', 'STREAMS', 'st', '>']);
  assert.equal(read[0][1].length, 2);
  const pending = db.execute('XPENDING', ['st', 'g1']);
  assert.equal(pending[0], 2);
  assert.equal(db.execute('XACK', ['st', 'g1', id1]), 1);
  advance(10000);
  const claimed = db.execute('XAUTOCLAIM', ['st', 'g1', 'c2', '1000', '0-0']);
  assert.equal(claimed[1].length, 1);
  assert.equal(db.execute('XACK', ['st', 'g1', id2]), 1);
  const info = db.execute('XINFO', ['STREAM', 'st']);
  assert.ok(info.includes('length'));
  assert.equal(db.execute('XTRIM', ['st', 'MAXLEN', '1']), 1);
  assert.equal(db.execute('XLEN', ['st']), 1);
  assert.equal(db.execute('XDEL', ['st', id2]), 1);
  const xread = db.execute('XREAD', ['STREAMS', 'st', '0']);
  assert.equal(xread, null);
});

test('HLL estimate, merge, geo search/dist/hash', () => {
  const { db } = fresh();
  for (let i = 0; i < 1000; i += 1) db.execute('PFADD', ['hll', `user-${i}`]);
  const estimate = db.execute('PFCOUNT', ['hll']);
  assert.ok(estimate > 900 && estimate < 1100, `estimate ${estimate}`);
  db.execute('PFADD', ['hll2', 'user-1001', 'user-1002']);
  assert.equal(simple(db.execute('PFMERGE', ['hll3', 'hll', 'hll2'])), 'OK');
  assert.ok(db.execute('PFCOUNT', ['hll3']) >= estimate);
  const direct = new HyperLogLog();
  direct.add('x');
  assert.equal(direct.estimate(), 1);
  assert.equal(db.execute('GEOADD', ['geo', '21.0122', '52.2297', 'Warsaw', '19.945', '50.0647', 'Krakow']), 2);
  const pos = db.execute('GEOPOS', ['geo', 'Warsaw', 'missing']);
  assert.equal(pos[0][0], '21.0122');
  assert.equal(pos[1], null);
  const distKm = Number(db.execute('GEODIST', ['geo', 'Warsaw', 'Krakow', 'km']));
  assert.ok(distKm > 240 && distKm < 270, `dist ${distKm}`);
  const near = db.execute('GEOSEARCH', ['geo', 'FROMLONLAT', '21', '52.2', 'BYRADIUS', '50', 'km', 'ASC', 'WITHDIST']);
  assert.equal(near[0][0], 'Warsaw');
  assert.equal(db.execute('GEOHASH', ['geo', 'Warsaw'])[0].length, 11);
  const encoded = geohashEncode(21.0122, 52.2297);
  const decoded = geohashDecode(encoded);
  assert.ok(Math.abs(decoded.longitude - 21.0122) < 0.001);
});

test('generic keys, scan, rename, copy, sort, object', () => {
  const { db } = fresh();
  db.execute('MSET', ['user:1', 'a', 'user:2', 'b', 'other', 'c']);
  assert.deepEqual(db.execute('KEYS', ['user:*']).sort(), ['user:1', 'user:2']);
  let cursor = '0';
  const seen = [];
  do {
    const [next, keys] = db.execute('SCAN', [cursor, 'MATCH', 'user:*', 'COUNT', '1']);
    cursor = next;
    seen.push(...keys);
  } while (cursor !== '0');
  assert.deepEqual([...new Set(seen)].sort(), ['user:1', 'user:2']);
  assert.equal(simple(db.execute('TYPE', ['user:1'])), 'string');
  assert.equal(db.execute('COPY', ['user:1', 'user:3']), 1);
  assert.equal(db.execute('COPY', ['user:1', 'user:3']), 0);
  assert.equal(simple(db.execute('RENAME', ['user:3', 'user:4'])), 'OK');
  assert.equal(db.execute('GET', ['user:4']), 'a');
  assert.equal(db.execute('OBJECT', ['ENCODING', 'user:4']), 'embstr');
  assert.ok(db.execute('MEMORY', ['USAGE', 'user:4']) > 0);
  db.execute('RPUSH', ['nums', '3', '1', '2']);
  assert.deepEqual(db.execute('SORT', ['nums']), ['1', '2', '3']);
  assert.equal(db.execute('SORT', ['nums', 'DESC', 'STORE', 'sorted']), 3);
  assert.deepEqual(db.execute('LRANGE', ['sorted', '0', '-1']), ['3', '2', '1']);
  assert.equal(globMatch('h?llo', 'hello'), true);
  assert.equal(globMatch('[a-c]at', 'bat'), true);
  assert.equal(globMatch('[^a]at', 'bat'), true);
});

test('pub/sub channels, patterns, keyspace notifications', () => {
  const { db } = fresh({ keyspaceNotifications: 'KEA' });
  const sessionA = db.createSession({ name: 'a' });
  const sessionB = db.createSession({ name: 'b' });
  db.execute('SUBSCRIBE', ['news'], sessionA);
  db.execute('PSUBSCRIBE', ['news.*'], sessionB);
  assert.equal(db.execute('PUBLISH', ['news', 'hello']), 1);
  assert.equal(db.execute('PUBLISH', ['news.tech', 'hi']), 1);
  assert.deepEqual(sessionA.pubsubClient.drain(), [['message', 'news', 'hello']]);
  assert.deepEqual(sessionB.pubsubClient.drain(), [['pmessage', 'news.*', 'news.tech', 'hi']]);
  assert.deepEqual(db.execute('PUBSUB', ['CHANNELS']), ['news']);
  assert.deepEqual(db.execute('PUBSUB', ['NUMSUB', 'news']), ['news', 1]);
  assert.equal(db.execute('PUBSUB', ['NUMPAT']), 1);
  db.execute('SUBSCRIBE', ['__keyevent@0__:set'], sessionA);
  db.execute('SET', ['watched', '1']);
  const events = sessionA.pubsubClient.drain();
  assert.ok(events.some((event) => event[2] === 'watched'));
  db.execute('UNSUBSCRIBE', [], sessionA);
  assert.equal(db.execute('PUBLISH', ['news', 'again']), 0);
});

test('MULTI/EXEC, DISCARD, WATCH abort', () => {
  const { db } = fresh();
  const session = db.createSession({ name: 'tx' });
  db.execute('SET', ['balance', '100']);
  db.execute('WATCH', ['balance'], session);
  db.execute('SET', ['balance', '50']);
  db.execute('MULTI', [], session);
  assert.equal(simple(db.execute('INCRBY', ['balance', '10'], session)), 'QUEUED');
  assert.equal(db.execute('EXEC', [], session), null);
  assert.equal(db.execute('GET', ['balance']), '50');
  db.execute('MULTI', [], session);
  db.execute('SET', ['x', '1'], session);
  db.execute('INCR', ['x'], session);
  const results = db.execute('EXEC', [], session);
  assert.equal(simple(results[0]), 'OK');
  assert.equal(results[1], 2);
  db.execute('MULTI', [], session);
  db.execute('SET', ['x', '99'], session);
  db.execute('DISCARD', [], session);
  assert.equal(db.execute('GET', ['x']), '2');
  db.execute('MULTI', [], session);
  assert.throws(() => db.execute('NOSUCHCMD', [], session), /unknown command/);
  assert.throws(() => db.execute('EXEC', [], session), /EXECABORT/);
});

test('scripting lite: redis.call, loops, if, EVALSHA', () => {
  const { db } = fresh();
  const script = `
    local current = redis.call('GET', KEYS[1])
    if current == false or current == nil then
      redis.call('SET', KEYS[1], ARGV[1])
      return ARGV[1]
    else
      return current
    end
  `;
  assert.equal(db.execute('EVAL', [script, '1', 'lock', 'token1']), 'token1');
  assert.equal(db.execute('EVAL', [script, '1', 'lock', 'token2']), 'token1');
  const sum = db.execute('EVAL', [`
    local total = 0
    for i = 1, 10 do total = total + i end
    return total
  `, '0']);
  assert.equal(sum, 55);
  const sha = db.execute('SCRIPT', ['LOAD', 'return redis.call("INCR", KEYS[1])']);
  assert.equal(db.execute('EVALSHA', [sha, '1', 'script-counter']), 1);
  assert.deepEqual(db.execute('SCRIPT', ['EXISTS', sha, 'deadbeef']), [1, 0]);
  const tableResult = db.execute('EVAL', ["return {1, 2, 'three'}", '0']);
  assert.deepEqual(tableResult, [1, 2, 'three']);
  assert.throws(() => db.execute('EVALSHA', ['deadbeef', '0']), /NOSCRIPT/);
});

test('RDB snapshot roundtrip, DUMP/RESTORE, AOF replay', () => {
  const { db } = fresh();
  db.execute('SET', ['s', 'value', 'PX', '60000']);
  db.execute('HSET', ['h', 'f', 'v']);
  db.execute('RPUSH', ['l', 'a', 'b']);
  db.execute('ZADD', ['z', '1.5', 'm']);
  db.execute('XADD', ['st', '1000-0', 'f', 'v']);
  db.execute('PFADD', ['hll', 'a', 'b', 'c']);
  db.execute('GEOADD', ['geo', '21', '52', 'Warsaw']);
  const encoded = db.snapshotEncoded();
  const { db: restored } = fresh();
  assert.equal(restored.restoreSnapshot(encoded), 7);
  assert.equal(restored.execute('GET', ['s']), 'value');
  assert.ok(restored.execute('PTTL', ['s']) > 0);
  assert.deepEqual(restored.execute('LRANGE', ['l', '0', '-1']), ['a', 'b']);
  assert.equal(restored.execute('ZSCORE', ['z', 'm']), '1.5');
  assert.equal(restored.execute('XLEN', ['st']), 1);
  assert.equal(restored.execute('PFCOUNT', ['hll']), 3);
  assert.throws(() => restored.restoreSnapshot(encoded.replace('value', 'tampered')), /checksum/);
  const dump = db.execute('DUMP', ['h']);
  assert.equal(simple(restored.execute('RESTORE', ['h2', '0', dump])), 'OK');
  assert.equal(restored.execute('HGET', ['h2', 'f']), 'v');
  const aof = db.aofText();
  const { db: replayed } = fresh();
  const applied = replayed.replayAof(aof);
  assert.ok(applied >= 7);
  assert.equal(replayed.execute('GET', ['s']), 'value');
  assert.deepEqual(replayed.execute('LRANGE', ['l', '0', '-1']), ['a', 'b']);
  const rewrite = db.persistence.rewriteAof();
  assert.ok(rewrite.keys >= 7);
});

test('RESP2/RESP3 codec, inline, incremental parser, executeResp', () => {
  assert.equal(encodeResp(RespValue.simple('OK')), '+OK\r\n');
  assert.equal(encodeResp(null), '$-1\r\n');
  assert.equal(encodeResp(null, 3), '_\r\n');
  assert.equal(encodeResp(true, 3), '#t\r\n');
  assert.equal(encodeResp(3.5, 3), ',3.5\r\n');
  assert.equal(encodeResp(new Map([['a', 1]]), 3), '%1\r\n$1\r\na\r\n:1\r\n');
  assert.equal(decodeResp('$5\r\nhello\r\n').value, 'hello');
  assert.equal(decodeResp('*2\r\n$3\r\nGET\r\n$1\r\nk\r\n').unwrap()[0], 'GET');
  assert.equal(decodeResp('%1\r\n$1\r\na\r\n:1\r\n').unwrap().a, 1);
  assert.equal(decodeResp('~2\r\n$1\r\na\r\n$1\r\nb\r\n').unwrap().length, 2);
  assert.equal(decodeResp('>2\r\n$7\r\nmessage\r\n$2\r\nhi\r\n').type, 'push');
  const parser = new RespParser();
  assert.deepEqual(parser.feed('*2\r\n$3\r\nGET\r\n'), []);
  const values = parser.feed('$1\r\nk\r\n');
  assert.equal(values.length, 1);
  const { db } = fresh();
  const session = db.createSession({ name: 'resp' });
  assert.equal(db.executeResp('*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n', session), '+OK\r\n');
  assert.equal(db.executeResp('*2\r\n$3\r\nGET\r\n$1\r\nk\r\n', session), '$1\r\nv\r\n');
  assert.equal(db.executeResp('PING\r\n', session), '+PONG\r\n');
  const hello = db.executeResp('*2\r\n$5\r\nHELLO\r\n$1\r\n3\r\n', session);
  assert.ok(hello.startsWith('%'));
  assert.equal(db.executeResp('*2\r\n$3\r\nGET\r\n$1\r\nk\r\n', session), '$1\r\nv\r\n');
});

test('eviction LRU/LFU/TinyLFU/S4LRU structures and maxmemory', () => {
  const lru = new LruList();
  lru.add('a'); lru.add('b'); lru.add('c');
  lru.touch('a');
  assert.equal(lru.evictOldest(), 'b');
  const sketch = new CountMinSketch({ width: 1024, depth: 4 });
  for (let i = 0; i < 10; i += 1) sketch.increment('hot');
  sketch.increment('cold');
  assert.ok(sketch.estimate('hot') > sketch.estimate('cold'));
  const admission = new TinyLfuAdmission({ sketch });
  assert.equal(admission.admit('hot', 'cold'), true);
  const s4 = new S4Lru({ capacityPerLevel: 2 });
  s4.access('a'); s4.access('b'); s4.access('a'); s4.access('a');
  assert.ok(s4.levelOf('a') > 0);
  assert.ok(s4.stats().promotions >= 2);
  const { db } = fresh({ maxMemory: 3000, evictionPolicy: 'allkeys-lru', evictionSampleSize: 10 });
  for (let i = 0; i < 40; i += 1) {
    db.execute('SET', [`key:${i}`, 'x'.repeat(100)]);
  }
  const stats = db.stats();
  assert.ok(stats.evictedKeys > 0, `evicted ${stats.evictedKeys}`);
  assert.ok(db.execute('DBSIZE', []) < 40);
  const { db: noEvict } = fresh({ maxMemory: 1500, evictionPolicy: 'noeviction' });
  assert.throws(() => {
    for (let i = 0; i < 30; i += 1) noEvict.execute('SET', [`k${i}`, 'y'.repeat(100)]);
  }, /OOM/);
});

test('cluster slots, hash tags, MOVED/CROSSSLOT, reshard plan', () => {
  assert.equal(hashTag('user:{42}:name'), '42');
  assert.equal(keySlot('{42}:a'), keySlot('{42}:b'));
  assert.ok(crc16('123456789') === 0x31c3);
  const { db } = fresh({ clusterEnabled: true });
  assert.equal(db.execute('CLUSTER', ['KEYSLOT', 'foo']), keySlot('foo'));
  assert.match(db.execute('CLUSTER', ['INFO']), /cluster_state:ok/);
  assert.equal(db.execute('CLUSTER', ['SLOTS'])[0][0], 0);
  db.execute('MSET', ['{u}:a', '1', '{u}:b', '2']);
  assert.deepEqual(db.execute('MGET', ['{u}:a', '{u}:b']), ['1', '2']);
  assert.throws(() => db.execute('MGET', ['aaa', 'bbb']), /CROSSSLOT/);
  const { ClusterNode } = db.cluster.constructor === Object ? {} : {};
  void ClusterNode;
  const other = new (Object.getPrototypeOf(db.cluster.self()).constructor)({
    id: 'other-node', host: '127.0.0.1', port: 6380,
  });
  db.cluster.addNode(other);
  const plan = db.cluster.planReshard('other-node', 100);
  assert.equal(plan.length, 100);
  db.cluster.executeReshardPlan(plan);
  const movedSlot = plan[0].slot;
  assert.equal(db.cluster.ownerOfSlot(movedSlot).id, 'other-node');
  assert.equal(db.cluster.slotsAssigned(), 16384);
});

test('replication backlog, PSYNC partial/full, replica apply, WAIT', () => {
  const { db: primary } = fresh();
  primary.execute('SET', ['a', '1']);
  primary.execute('INCR', ['counter']);
  const offsetAfterTwo = primary.replication.offset;
  primary.execute('SET', ['b', '2']);
  const partial = primary.replication.psync(primary.replication.replicationId, offsetAfterTwo);
  assert.equal(partial.kind, 'CONTINUE');
  assert.ok(partial.payload.includes('SET'));
  const full = primary.replication.psync('?', -1);
  assert.equal(full.kind, 'FULLRESYNC');
  const { db: replica } = fresh();
  replica.execute('REPLICAOF', ['127.0.0.1', '6379']);
  assert.throws(() => replica.execute('SET', ['x', '1']), /READONLY/);
  replica.inReplicationApply = true;
  const applied = replica.replication.applyReplicaPayload(partial.payload, (dbIndex, name, args) => {
    const session = replica.createSession({ name: 'repl' });
    session.db = dbIndex;
    replica.dispatch(name, args, session);
    replica.closeSession(session);
  });
  replica.inReplicationApply = false;
  assert.equal(applied, 1);
  assert.equal(replica.execute('GET', ['b']), '2');
  primary.replication.addReplica('r1', { host: '127.0.0.1', port: 6380 });
  primary.replication.ackReplica('r1', primary.replication.offset);
  assert.equal(primary.execute('WAIT', ['1', '0']), 1);
  assert.match(primary.execute('INFO', ['replication']), /master_repl_offset/);
});

test('metrics hit ratio, INFO, CONFIG, slowlog, command stats', () => {
  const { db } = fresh();
  db.execute('SET', ['k', 'v']);
  db.execute('GET', ['k']);
  db.execute('GET', ['missing']);
  const stats = db.stats();
  assert.ok(stats.keyspaceHits >= 1);
  assert.ok(stats.keyspaceMisses >= 1);
  assert.ok(stats.hitRatio > 0 && stats.hitRatio < 1);
  const info = db.execute('INFO', []);
  assert.match(info, /keyspace_hits:/);
  assert.match(info, /used_memory:/);
  assert.match(db.execute('INFO', ['commandstats']), /cmdstat_get:calls=/);
  assert.equal(db.execute('CONFIG', ['GET', 'maxmemory*']).get('maxmemory-policy'), 'noeviction');
  assert.equal(simple(db.execute('CONFIG', ['SET', 'maxmemory-policy', 'allkeys-lfu'])), 'OK');
  assert.equal(db.execute('CONFIG', ['GET', 'maxmemory-policy']).get('maxmemory-policy'), 'allkeys-lfu');
  assert.equal(simple(db.execute('CONFIG', ['SET', 'maxmemory', '1mb'])), 'OK');
  assert.equal(db.store.eviction.maxMemory, 1024 * 1024);
  db.execute('CONFIG', ['SET', 'slowlog-log-slower-than', '0']);
  db.execute('PING', []);
  assert.ok(db.execute('SLOWLOG', ['LEN']) >= 1);
  assert.ok(Array.isArray(db.execute('SLOWLOG', ['GET', '1'])));
  assert.ok(db.execute('COMMAND', ['COUNT']) > 80);
});

test('wrong type, arity, unknown command errors', () => {
  const { db } = fresh();
  db.execute('SET', ['s', 'v']);
  assert.throws(() => db.execute('HSET', ['s', 'f', 'v']), /WRONGTYPE/);
  assert.throws(() => db.execute('GET', []), /wrong number of arguments/);
  assert.throws(() => db.execute('WHATEVER', []), /unknown command/);
  assert.throws(() => db.execute('SET', ['k', 'v', 'BOGUS']), /syntax error/);
  const safe = db.executeSafe('WHATEVER', []);
  assert.equal(safe.type, 'error');
});
