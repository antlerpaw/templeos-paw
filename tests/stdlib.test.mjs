import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Heap, PriorityQueue, Deque, RingBuffer, Trie, LRUCache, TTLCache,
  UnionFind, BitSet, BloomFilter, Graph, BinarySearchTree, Counter,
  binarySearch, lowerBound, upperBound,
} from '../src/stdlib/collections.mjs';
import {
  graphemes, graphemeLength, reverseGraphemes, stringWidth, slugify,
  camelCase, snakeCase, levenshtein, damerauLevenshtein, jaroWinkler,
  kmpSearch, wrapText, template, escapeHtml, unescapeHtml, isPalindrome,
  longestCommonSubsequence, diffLines, formatBytes,
} from '../src/stdlib/strings.mjs';
import {
  Matrix, Vec2, Vec3, Complex, Fraction, fft, ifft, convolution, dft,
  mean, median, variance, stddev, correlation, linearRegression,
  gcd, lcm, modPow, modInverse, sieve, isPrime, primeFactors,
  SeededRandom, RunningStats, integrate, bisectRoot, polynomialEval,
  haversineKm, kMeans, binomial, fibonacci, inRange,
} from '../src/stdlib/math.mjs';
import {
  sha256Hex, sha1Hex, hmacSha256Hex, pbkdf2Sha256, hkdfSha256,
  bytesToHex, hexToBytes, bytesToBase64, base64ToBytes, utf8Decode,
  bytesToBase32, base32ToBytes, bytesToBase58, base58ToBytes,
  crc32, adler32, fnv1a32, chacha20, rc4, timingSafeEqual,
  hashPassword, verifyPassword, MerkleTree, uuidV4,
} from '../src/stdlib/crypto.mjs';
import {
  parseJson, stringifyJson, deepEqual, deepClone, jsonDiff, applyJsonPatch,
  getPath, setPath, flattenObject, unflattenObject, getJsonPointer, JsonParseError,
} from '../src/stdlib/json.mjs';
import {
  parseCsv, stringifyCsv, csvToObjects, objectsToCsv, detectDelimiter, inferCsvValue,
} from '../src/stdlib/csv.mjs';
import { PawRegex, compileRegex, RegexSyntaxError } from '../src/stdlib/regex.mjs';
import {
  CivilDate, Duration, isLeapYear, daysFromCivil, civilFromDays,
  timeZoneOffsetMinutes, zonedParts, epochFromZoned, formatZonedIso,
  parseIsoDateTime, easterSunday, businessDaysBetween, monthCalendar, ageOn,
} from '../src/stdlib/datetime.mjs';
import {
  LazySeq, compose, pipe, curry, memoize, quickSort, mergeSort, radixSort,
  nthElement, Result, Option, EventEmitter, mapConcurrent, range,
} from '../src/stdlib/functional.mjs';
import * as stdlib from '../src/stdlib/index.mjs';

describe('collections', () => {
  test('heap drains in sorted order and heapifies input', () => {
    const heap = Heap.min([5, 1, 9, 3, 3, -2]);
    assert.equal(heap.peek(), -2);
    assert.deepEqual(heap.drainSorted(), [-2, 1, 3, 3, 5, 9]);
    assert.equal(Heap.max([1, 7, 2]).pop(), 7);
  });
  test('priority queue is stable for equal priorities', () => {
    const pq = new PriorityQueue();
    pq.enqueue('low', 10).enqueue('first', 1).enqueue('second', 1);
    assert.deepEqual(pq.drain(), ['first', 'second', 'low']);
  });
  test('deque works from both ends and rotates', () => {
    const deque = new Deque([2, 3]);
    deque.pushFront(1).pushBack(4);
    assert.deepEqual(deque.toArray(), [1, 2, 3, 4]);
    assert.equal(deque.popFront(), 1);
    assert.equal(deque.popBack(), 4);
    deque.rotate(1);
    assert.deepEqual(deque.toArray(), [3, 2]);
  });
  test('ring buffer evicts oldest', () => {
    const ring = new RingBuffer(3);
    ring.push('a'); ring.push('b'); ring.push('c');
    assert.equal(ring.push('d'), 'a');
    assert.deepEqual(ring.toArray(), ['b', 'c', 'd']);
    assert.equal(ring.get(-1), 'd');
  });
  test('trie insert, prefix, delete', () => {
    const trie = new Trie();
    ['paw', 'paws', 'pawprint', 'cloud', 'sata'].forEach((w) => trie.insert(w));
    assert.equal(trie.size, 5);
    assert.ok(trie.has('paw'));
    assert.ok(!trie.has('pa'));
    assert.deepEqual(trie.wordsWithPrefix('paw'), ['paw', 'pawprint', 'paws']);
    assert.equal(trie.countWithPrefix('paw'), 3);
    assert.ok(trie.delete('paw'));
    assert.ok(!trie.has('paw'));
    assert.ok(trie.has('paws'));
  });
  test('LRU evicts least recently used and reports stats', () => {
    const evicted = [];
    const cache = new LRUCache(2, { onEvict: (k) => evicted.push(k) });
    cache.set('a', 1).set('b', 2);
    assert.equal(cache.get('a'), 1);
    cache.set('c', 3);
    assert.deepEqual(evicted, ['b']);
    assert.equal(cache.get('b'), undefined);
    assert.deepEqual(cache.stats, { hits: 1, misses: 1 });
    assert.equal(cache.getOrSet('d', () => 4), 4);
  });
  test('TTL cache expires with injected clock', () => {
    let now = 1000;
    const cache = new TTLCache(500, { now: () => now });
    cache.set('x', 42);
    assert.equal(cache.get('x'), 42);
    now = 1500;
    assert.equal(cache.get('x'), undefined);
    assert.equal(cache.size, 0);
  });
  test('union-find groups and path compression', () => {
    const uf = new UnionFind([1, 2, 3, 4]);
    assert.ok(uf.union(1, 2));
    assert.ok(uf.union(2, 3));
    assert.ok(!uf.union(1, 3));
    assert.ok(uf.connected(1, 3));
    assert.ok(!uf.connected(1, 4));
    assert.equal(uf.componentCount, 2);
    assert.equal(uf.componentSize(1), 3);
    assert.equal(uf.groups().length, 2);
  });
  test('bitset operations', () => {
    const a = BitSet.fromIndices(10, [1, 3, 5]);
    const b = BitSet.fromIndices(10, [3, 4]);
    assert.equal(a.count(), 3);
    assert.deepEqual(a.and(b).toArray(), [3]);
    assert.deepEqual(a.or(b).toArray(), [1, 3, 4, 5]);
    assert.deepEqual(a.xor(b).toArray(), [1, 4, 5]);
    assert.equal(a.not().count(), 7);
    assert.throws(() => a.set(10), RangeError);
  });
  test('bloom filter has no false negatives', () => {
    const bloom = new BloomFilter(1000, 0.01);
    for (let i = 0; i < 200; i++) bloom.add(`item-${i}`);
    for (let i = 0; i < 200; i++) assert.ok(bloom.mightContain(`item-${i}`));
    assert.ok(bloom.estimatedFalsePositiveRate() < 0.01);
  });
  test('AVL tree stays balanced, deletes, floors and ceils', () => {
    const tree = new BinarySearchTree();
    for (let i = 1; i <= 100; i++) tree.insert(i);
    assert.equal(tree.size, 100);
    assert.ok(tree.height <= 8, `height ${tree.height}`);
    assert.deepEqual(tree.range(10, 13), [10, 11, 12, 13]);
    assert.ok(tree.delete(50));
    assert.ok(!tree.has(50));
    assert.equal(tree.size, 99);
    assert.equal(tree.floor(50), 49);
    assert.equal(tree.ceil(50), 51);
    assert.equal(tree.min(), 1);
    assert.equal(tree.max(), 100);
  });
  test('counter and binary search helpers', () => {
    const counter = new Counter('sata andagi'.replace(' ', ''));
    assert.equal(counter.get('a'), 4);
    assert.equal(counter.mostCommon(1)[0].item, 'a');
    const sorted = [1, 3, 3, 7, 9];
    assert.equal(lowerBound(sorted, 3), 1);
    assert.equal(upperBound(sorted, 3), 3);
    assert.ok(binarySearch(sorted, 7) >= 0);
    assert.ok(binarySearch(sorted, 4) < 0);
  });
});

describe('graph algorithms', () => {
  const build = () => {
    const g = new Graph();
    g.addEdge('A', 'B', 4).addEdge('A', 'C', 2).addEdge('C', 'B', 1)
      .addEdge('B', 'D', 5).addEdge('C', 'D', 8).addEdge('C', 'E', 10)
      .addEdge('D', 'E', 2).addEdge('D', 'F', 6).addEdge('E', 'F', 3);
    return g;
  };
  test('BFS and DFS visit reachable vertices', () => {
    const g = build();
    const { order, dist } = g.bfs('A');
    assert.equal(order[0], 'A');
    assert.equal(order.length, 6);
    assert.equal(dist.get('F'), 3);
    assert.equal(g.dfs('A').length, 6);
    assert.deepEqual(g.shortestPathUnweighted('A', 'B').path, ['A', 'B']);
  });
  test('Dijkstra finds known shortest path A-C-B-D-E-F = 13', () => {
    const g = build();
    const { path, distance } = g.shortestPath('A', 'F');
    assert.deepEqual(path, ['A', 'C', 'B', 'D', 'E', 'F']);
    assert.equal(distance, 13);
    assert.equal(g.dijkstra('A').dist.get('E'), 10);
  });
  test('A* agrees with Dijkstra', () => {
    const g = build();
    const positions = { A: 0, B: 3, C: 2, D: 7, E: 9, F: 11 };
    const result = g.aStar('A', 'F', (v, goal) => Math.abs(positions[goal] - positions[v]) / 2);
    assert.equal(result.distance, 13);
    assert.deepEqual(result.path, ['A', 'C', 'B', 'D', 'E', 'F']);
  });
  test('unreachable target, MST, components', () => {
    const g = build();
    g.addVertex('isolated');
    assert.equal(g.shortestPath('A', 'isolated').path, null);
    assert.equal(g.connectedComponents().length, 2);
    const mst = build().minimumSpanningTree();
    assert.equal(mst.totalWeight, 2 + 1 + 5 + 2 + 3);
    assert.equal(build().prim('A').totalWeight, mst.totalWeight);
  });
  test('directed topo sort, cycle detection, SCC, bellman-ford', () => {
    const dag = new Graph({ directed: true });
    dag.addEdge('compile', 'link').addEdge('parse', 'compile').addEdge('link', 'run');
    const order = dag.topologicalSort();
    assert.ok(order.indexOf('parse') < order.indexOf('compile'));
    assert.ok(order.indexOf('link') < order.indexOf('run'));
    assert.ok(!dag.hasCycle());
    dag.addEdge('run', 'parse');
    assert.equal(dag.topologicalSort(), null);
    assert.ok(dag.hasCycle());
    assert.equal(dag.stronglyConnectedComponents().length, 1);
    const neg = new Graph({ directed: true });
    neg.addEdge('s', 'a', 1).addEdge('a', 'b', -3).addEdge('s', 'b', 4);
    assert.equal(neg.bellmanFord('s').dist.get('b'), -2);
    assert.equal(neg.bellmanFord('s').negativeCycle, false);
    neg.addEdge('b', 'a', -1);
    assert.equal(neg.bellmanFord('s').negativeCycle, true);
  });
});

describe('strings / unicode', () => {
  test('grapheme clusters: combining marks, flags, ZWJ family, skin tone', () => {
    assert.equal(graphemeLength('e\u0301'), 1);
    assert.equal(graphemeLength('🇵🇱🇯🇵'), 2);
    assert.equal(graphemeLength('👨‍👩‍👧‍👦'), 1);
    assert.equal(graphemeLength('👍🏽a'), 2);
    assert.deepEqual(graphemes('a🇵🇱b'), ['a', '🇵🇱', 'b']);
    assert.equal(reverseGraphemes('a🇵🇱b'), 'b🇵🇱a');
  });
  test('display width counts CJK as wide', () => {
    assert.equal(stringWidth('abc'), 3);
    assert.equal(stringWidth('あいう'), 6);
    assert.equal(stringWidth('e\u0301'), 1);
  });
  test('slugify and case conversions', () => {
    assert.equal(slugify('Zażółć gęślą jaźń!'), 'zazolc-gesla-jazn');
    assert.equal(camelCase('sata-andagi cloud'), 'sataAndagiCloud');
    assert.equal(snakeCase('sataAndagiCloud'), 'sata_andagi_cloud');
  });
  test('edit distances and similarity', () => {
    assert.equal(levenshtein('kitten', 'sitting'), 3);
    assert.equal(damerauLevenshtein('ca', 'abc'), 2);
    assert.ok(jaroWinkler('martha', 'marhta') > 0.95);
    assert.equal(longestCommonSubsequence('abcde', 'ace'), 'ace');
  });
  test('search, wrap, template, html, palindrome, diff', () => {
    assert.deepEqual(kmpSearch('ababab', 'abab'), [0, 2]);
    assert.deepEqual(wrapText('the quick brown fox', 9), ['the quick', 'brown fox']);
    assert.equal(template('hi {{user.name}}', { user: { name: 'paw' } }), 'hi paw');
    assert.equal(unescapeHtml(escapeHtml('<a href="x">&</a>')), '<a href="x">&</a>');
    assert.ok(isPalindrome('A man, a plan, a canal: Panama'));
    const ops = diffLines('a\nb\nc', 'a\nx\nc');
    assert.deepEqual(ops.map((o) => o.type), ['equal', 'delete', 'insert', 'equal']);
    assert.equal(formatBytes(1536, { binary: true }), '1.50 KiB');
  });
});

describe('math', () => {
  test('inRange includes endpoints and accepts reversed and infinite bounds', () => {
    assert.equal(inRange(2, 1, 3), true);
    assert.equal(inRange(1, 3, 1), true);
    assert.equal(inRange(3, 1, 3), true);
    assert.equal(inRange(4, 3, 1), false);
    assert.equal(inRange(2, 2, 2), true);
    assert.equal(inRange(1, 2, 2), false);
    assert.equal(inRange(Infinity, -Infinity, Infinity), true);
    assert.equal(inRange(-Infinity, Infinity, -Infinity), true);
    assert.equal(inRange(Infinity, -Infinity, 10), false);
    assert.equal(inRange(Infinity, Infinity, Infinity), true);
    assert.equal(stdlib.math.inRange(0, 1, -1), true);
  });
  test('inRange rejects NaN and non-numbers without coercion', () => {
    assert.equal(inRange(NaN, 0, 1), false);
    assert.equal(inRange(0, NaN, 1), false);
    assert.equal(inRange(0, 1, NaN), false);
    assert.equal(inRange('0', 0, 1), false);
    assert.equal(inRange(0, null, 1), false);
    assert.equal(inRange(0, 0, undefined), false);
  });
  test('matrix multiply, determinant, inverse, solve', () => {
    const a = new Matrix([[1, 2], [3, 4]]);
    const b = new Matrix([[5, 6], [7, 8]]);
    assert.deepEqual(a.mul(b).toArray(), [[19, 22], [43, 50]]);
    assert.equal(a.determinant(), -2);
    assert.ok(a.mul(a.inverse()).equals(Matrix.identity(2), 1e-9));
    assert.deepEqual(a.solve([5, 11]).map((v) => Math.round(v)), [1, 2]);
    assert.deepEqual(a.transpose().toArray(), [[1, 3], [2, 4]]);
  });
  test('vectors and complex numbers', () => {
    assert.equal(new Vec2(3, 4).length(), 5);
    assert.equal(new Vec2(1, 0).dot(new Vec2(0, 1)), 0);
    assert.deepEqual(new Vec3(1, 0, 0).cross(new Vec3(0, 1, 0)).toArray(), [0, 0, 1]);
    const z = new Complex(1, 2).mul(new Complex(3, -1));
    assert.deepEqual([z.re, z.im], [5, 5]);
    assert.ok(new Complex(0, 1).pow(2).equals(new Complex(-1, 0)));
  });
  test('fractions reduce and compute', () => {
    assert.equal(new Fraction(6, 8).toString(), '3/4');
    assert.equal(new Fraction(1, 3).add(new Fraction(1, 6)).toString(), '1/2');
    assert.equal(Fraction.from(0.125).toString(), '1/8');
    assert.equal(Fraction.from('22/7').toNumber().toFixed(3), '3.143');
  });
  test('statistics', () => {
    const data = [2, 4, 4, 4, 5, 5, 7, 9];
    assert.equal(mean(data), 5);
    assert.equal(median(data), 4.5);
    assert.equal(variance(data), 4);
    assert.equal(stddev(data), 2);
    assert.ok(Math.abs(correlation([1, 2, 3], [2, 4, 6]) - 1) < 1e-12);
    const reg = linearRegression([1, 2, 3, 4], [3, 5, 7, 9]);
    assert.equal(reg.slope, 2);
    assert.equal(reg.intercept, 1);
    assert.equal(reg.r2, 1);
    const running = new RunningStats().pushAll(data);
    assert.equal(running.mean, 5);
    assert.equal(running.variance, 4);
  });
  test('FFT of delta and cosine, roundtrip, DFT agreement, convolution', () => {
    const delta = fft([1, 0, 0, 0]);
    delta.forEach((v) => assert.ok(v.equals(new Complex(1, 0), 1e-12)));
    const cosine = fft([1, 0, -1, 0]);
    assert.ok(Math.abs(cosine[1].re - 2) < 1e-12);
    assert.ok(Math.abs(cosine[3].re - 2) < 1e-12);
    const signal = [1, 2, 3, 4, 5, 6, 7, 8];
    ifft(fft(signal)).forEach((v, i) => assert.ok(Math.abs(v.re - signal[i]) < 1e-9));
    const viaDft = dft([1, 2, 3, 4]);
    fft([1, 2, 3, 4]).forEach((v, i) => assert.ok(v.equals(viaDft[i], 1e-9)));
    assert.deepEqual(convolution([1, 2, 3], [1, 1]).map(Math.round), [1, 3, 5, 3]);
    assert.throws(() => fft([1, 2, 3]), RangeError);
  });
  test('number theory and combinatorics', () => {
    assert.equal(gcd(48, 36), 12);
    assert.equal(lcm(4, 6), 12);
    assert.equal(modPow(2, 10, 1000), 24);
    assert.equal(modInverse(3, 11), 4);
    assert.deepEqual(sieve(20), [2, 3, 5, 7, 11, 13, 17, 19]);
    assert.ok(isPrime(104729));
    assert.ok(!isPrime(104730));
    assert.deepEqual(primeFactors(360), [
      { prime: 2, exponent: 3 }, { prime: 3, exponent: 2 }, { prime: 5, exponent: 1 },
    ]);
    assert.equal(binomial(10, 3), 120);
    assert.equal(fibonacci(50), 12586269025n);
  });
  test('calculus, polynomials, geo, kmeans, seeded rng determinism', () => {
    assert.ok(Math.abs(integrate((x) => x * x, 0, 1) - 1 / 3) < 1e-9);
    assert.ok(Math.abs(bisectRoot((x) => x * x - 2, 0, 2) - Math.SQRT2) < 1e-10);
    assert.equal(polynomialEval([1, 2, 3], 2), 17);
    const tokyoWarsaw = haversineKm(52.2297, 21.0122, 35.6762, 139.6503);
    assert.ok(tokyoWarsaw > 8500 && tokyoWarsaw < 8700, String(tokyoWarsaw));
    const { centroids } = kMeans([[0, 0], [0, 1], [10, 10], [10, 11]], 2, { seed: 7 });
    assert.equal(centroids.length, 2);
    const a = new SeededRandom('paw');
    const b = new SeededRandom('paw');
    assert.deepEqual([a.next(), a.next(), a.int(1, 6)], [b.next(), b.next(), b.int(1, 6)]);
    assert.deepEqual(new SeededRandom(1).shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
  });
});

describe('crypto (known vectors)', () => {
  test('SHA-256 FIPS vectors', () => {
    assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(
      sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    assert.equal(
      sha256Hex('a'.repeat(1000000)),
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });
  test('SHA-1 vector', () => {
    assert.equal(sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  });
  test('HMAC-SHA256 RFC 4231 case 1 and classic vector', () => {
    assert.equal(
      hmacSha256Hex(new Uint8Array(20).fill(0x0b), 'Hi There'),
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    );
    assert.equal(
      hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog'),
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    );
  });
  test('PBKDF2-HMAC-SHA256 vectors', () => {
    assert.equal(bytesToHex(pbkdf2Sha256('password', 'salt', 1, 32)),
      '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
    assert.equal(bytesToHex(pbkdf2Sha256('password', 'salt', 2, 32)),
      'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43');
    assert.equal(bytesToHex(pbkdf2Sha256('password', 'salt', 4096, 32)),
      'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a');
  });
  test('HKDF RFC 5869 test case 1', () => {
    const okm = hkdfSha256(
      new Uint8Array(22).fill(0x0b),
      hexToBytes('000102030405060708090a0b0c'),
      hexToBytes('f0f1f2f3f4f5f6f7f8f9'),
      42,
    );
    assert.equal(bytesToHex(okm),
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
  });
  test('encodings roundtrip with known values', () => {
    assert.equal(bytesToBase64('hello'), 'aGVsbG8=');
    assert.equal(utf8Decode(base64ToBytes('aGVsbG8=')), 'hello');
    assert.equal(bytesToBase64(new Uint8Array([251, 255]), { urlSafe: true, padding: false }), '-_8');
    assert.equal(bytesToBase32('foobar'), 'MZXW6YTBOI======');
    assert.equal(utf8Decode(base32ToBytes('MZXW6YTBOI======')), 'foobar');
    assert.equal(bytesToBase58(new TextEncoder().encode('hello world')), 'StV1DL6CwTryKyV');
    assert.equal(utf8Decode(base58ToBytes('StV1DL6CwTryKyV')), 'hello world');
    assert.deepEqual([...base58ToBytes('111')], [0, 0, 0]);
    assert.equal(bytesToBase58(new Uint8Array([0, 0, 1])), '112');
  });
  test('checksums known values', () => {
    assert.equal(crc32('123456789'), 0xcbf43926);
    assert.equal(adler32('Wikipedia'), 0x11e60398);
    assert.equal(fnv1a32(''), 0x811c9dc5);
    assert.equal(fnv1a32('a'), 0xe40c292c);
  });
  test('ChaCha20 zero keystream and roundtrip, RC4 vector', () => {
    const keystream = chacha20(new Uint8Array(32), new Uint8Array(12), 0, new Uint8Array(32));
    assert.equal(bytesToHex(keystream),
      '76b8e0ada0f13d90405d6ae55386bd28bdd219b8a08ded1aa836efcc8b770dc7');
    const key = hexToBytes('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
    const nonce = hexToBytes('000000090000004a00000000');
    const cipher = chacha20(key, nonce, 1, 'paw paw paw');
    assert.equal(utf8Decode(chacha20(key, nonce, 1, cipher)), 'paw paw paw');
    assert.equal(bytesToHex(rc4('Key', 'Plaintext')), 'bbf316e8d940af0ad3');
  });
  test('password hashing, timing-safe equal, merkle proof, uuid shape', () => {
    const encoded = hashPassword('sata-andagi', { iterations: 100, salt: hexToBytes('00112233445566778899aabbccddeeff') });
    assert.ok(verifyPassword('sata-andagi', encoded));
    assert.ok(!verifyPassword('wrong', encoded));
    assert.ok(timingSafeEqual('abc', 'abc'));
    assert.ok(!timingSafeEqual('abc', 'abd'));
    assert.ok(!timingSafeEqual('abc', 'abcd'));
    const tree = new MerkleTree(['a', 'b', 'c', 'd', 'e']);
    assert.ok(MerkleTree.verify('c', tree.proof(2), tree.root));
    assert.ok(!MerkleTree.verify('x', tree.proof(2), tree.root));
    assert.match(uuidV4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('json', () => {
  test('parser handles full grammar incl. surrogate pairs and escapes', () => {
    const value = parseJson('{"a":[1,-2.5e3,true,false,null,"x\\n\\uD83D\\uDE00"],"b":{}}');
    assert.deepEqual(value.a.slice(0, 5), [1, -2500, true, false, null]);
    assert.equal(value.a[5], 'x\n😀');
    assert.equal(parseJson('  "hi"  '), 'hi');
    assert.equal(parseJson('-0'), -0);
  });
  test('parser rejects invalid input with position info', () => {
    for (const bad of ['{', '[1,]', '{"a":}', '01', '"unterminated', 'tru', '{"a":1} extra', "'single'"]) {
      assert.throws(() => parseJson(bad), JsonParseError, bad);
    }
    try {
      parseJson('{\n  "a": bad\n}');
      assert.fail('should throw');
    } catch (error) {
      assert.equal(error.line, 2);
    }
  });
  test('__proto__ key does not pollute prototypes', () => {
    const value = parseJson('{"__proto__":{"polluted":true}}');
    assert.equal({}.polluted, undefined);
    assert.equal(value.__proto__.polluted, true);
  });
  test('stringify matches JSON.stringify incl. pretty, replacer, cycles', () => {
    const value = { b: [1, 'two', null, undefined, NaN], a: { nested: true }, skip: undefined, fn: () => 1 };
    assert.equal(stringifyJson(value), JSON.stringify(value));
    assert.equal(stringifyJson(value, { indent: 2 }), JSON.stringify(value, null, 2));
    assert.equal(stringifyJson({ a: 1, b: 2 }, { sortKeys: true }), '{"a":1,"b":2}');
    assert.equal(stringifyJson({ a: 1, b: 2 }, { replacer: ['a'] }), '{"a":1}');
    const cyclic = {};
    cyclic.self = cyclic;
    assert.throws(() => stringifyJson(cyclic), TypeError);
    assert.equal(stringifyJson(parseJson(stringifyJson(value))), stringifyJson(value));
  });
  test('reviver, deep equal/clone, paths, flatten', () => {
    const revived = parseJson('{"n":2}', { reviver: (k, v) => (k === 'n' ? v * 10 : v) });
    assert.equal(revived.n, 20);
    const original = { a: { b: [1, { c: 2 }] } };
    const clone = deepClone(original);
    assert.ok(deepEqual(original, clone));
    clone.a.b[1].c = 99;
    assert.equal(original.a.b[1].c, 2);
    assert.equal(getPath(original, 'a.b[1].c'), 2);
    assert.equal(getPath(original, 'a.zzz', 'fallback'), 'fallback');
    const built = setPath({}, 'x.y[0].z', 7);
    assert.deepEqual(built, { x: { y: [{ z: 7 }] } });
    const prototype = Object.getPrototypeOf({});
    const protectedTarget = {};
    assert.throws(() => setPath(protectedTarget, ['__proto__', 'polluted'], true), /unsafe path segment/);
    assert.throws(() => setPath(protectedTarget, 'safe.constructor.prototype.polluted', true), /unsafe path segment/);
    assert.throws(() => setPath(null, 'a', 1), /target must be an object/);
    assert.equal(Object.getPrototypeOf(protectedTarget), prototype);
    assert.equal(Object.prototype.polluted, undefined);
    const hostile = JSON.parse('{"safe": {"ok": 1}, "__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}}');
    const merged = stdlib.mergeDeep({}, hostile);
    assert.deepEqual(merged, { safe: { ok: 1 } });
    assert.equal(Object.prototype.polluted, undefined);
    assert.deepEqual(unflattenObject(flattenObject(original)), original);
  });
  test('diff + patch roundtrip', () => {
    const before = { name: 'paw', tags: ['a', 'b'], nested: { x: 1, gone: true } };
    const after = { name: 'cloud', tags: ['a', 'c', 'd'], nested: { x: 2 }, extra: [1] };
    const ops = jsonDiff(before, after);
    assert.deepEqual(applyJsonPatch(before, ops), after);
    assert.deepEqual(jsonDiff(before, before), []);
  });
  test('JSON Pointer reads roots, escaped keys, arrays, and defaults', () => {
    const document = { 'a/b': [{ '~key': 0 }, undefined] };
    assert.equal(getJsonPointer(document, ''), document);
    assert.equal(getJsonPointer(document, '/a~1b/0/~0key'), 0);
    assert.equal(getJsonPointer(document, '/a~1b/1'), undefined);
    assert.equal(getJsonPointer(document, '/missing', 'fallback'), 'fallback');
    assert.equal(getJsonPointer(document, '/a~1b/3', 'fallback'), 'fallback');
    assert.throws(() => getJsonPointer(document, 'a/b'), SyntaxError);
    assert.throws(() => getJsonPointer(document, '/bad~2escape'), SyntaxError);
    assert.throws(() => getJsonPointer({ list: [1] }, '/list/01'), RangeError);
  });
  test('JSON Patch supports test, copy, move, root, and escaped keys', () => {
    const source = { 'a/b': [1, 2], '~key': 'ok' };
    const result = applyJsonPatch(source, [
      { op: 'test', path: '/~0key', value: 'ok' },
      { op: 'copy', from: '/a~1b/0', path: '/a~1b/-' },
      { op: 'move', from: '/a~1b/1', path: '/~0key' },
      { op: 'replace', path: '', value: { final: true } },
    ]);
    assert.deepEqual(result, { final: true });
    assert.deepEqual(source, { 'a/b': [1, 2], '~key': 'ok' });
    assert.deepEqual(applyJsonPatch({ slot: null }, [{ op: 'copy', from: '', path: '/slot' }]), { slot: { slot: null } });
  });
  test('JSON Patch rejects malformed pointers, missing paths, and invalid array indexes', () => {
    assert.throws(() => applyJsonPatch({}, [{ op: 'add', path: 'x', value: 1 }]), SyntaxError);
    assert.throws(() => applyJsonPatch({}, [{ op: 'add', path: '/bad~2escape', value: 1 }]), SyntaxError);
    assert.throws(() => applyJsonPatch({ a: [1] }, [{ op: 'remove', path: '/a/1' }]), RangeError);
    assert.throws(() => applyJsonPatch({ a: [1] }, [{ op: 'add', path: '/a/01', value: 2 }]), RangeError);
    assert.throws(() => applyJsonPatch({ a: 1 }, [{ op: 'replace', path: '/missing', value: 2 }]), /does not exist/);
    assert.throws(() => applyJsonPatch({ a: 1 }, [{ op: 'test', path: '/a', value: 2 }]), /test failed/);
    assert.throws(() => applyJsonPatch({ a: {} }, [{ op: 'move', from: '/a', path: '/a/child' }]), /own child/);
    const safe = applyJsonPatch({}, [{ op: 'add', path: '/__proto__', value: { polluted: true } }]);
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(Object.getPrototypeOf(safe), Object.prototype);
  });
});

describe('csv', () => {
  test('RFC4180 quoting, embedded commas/newlines/quotes, CRLF', () => {
    const text = 'name,note,count\r\n"sata, andagi","say ""hi""\nthen eat",3\r\nplain,,0\r\n';
    const rows = parseCsv(text);
    assert.deepEqual(rows, [
      ['name', 'note', 'count'],
      ['sata, andagi', 'say "hi"\nthen eat', '3'],
      ['plain', '', '0'],
    ]);
    assert.deepEqual(parseCsv(stringifyCsv(rows)), rows);
  });
  test('objects, type inference, delimiter detection', () => {
    const objects = csvToObjects('name;age;admin\nosaka;16;true\npaw;3;false', { delimiter: ';', inferTypes: true });
    assert.deepEqual(objects, [
      { name: 'osaka', age: 16, admin: true },
      { name: 'paw', age: 3, admin: false },
    ]);
    assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
    assert.equal(detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
    assert.equal(inferCsvValue('3.5'), 3.5);
    assert.equal(inferCsvValue(''), null);
    const roundtrip = csvToObjects(objectsToCsv([{ a: 1, b: 'x,y' }, { a: 2, b: 'z' }]));
    assert.deepEqual(roundtrip, [{ a: '1', b: 'x,y' }, { a: '2', b: 'z' }]);
    assert.throws(() => parseCsv('"unterminated'), SyntaxError);
  });
});

describe('regex engine (Thompson NFA / Pike VM)', () => {
  test('literals, search position, anchors', () => {
    assert.equal(compileRegex('paw').exec('a paw b').index, 2);
    assert.ok(compileRegex('^paw$').test('paw'));
    assert.ok(!compileRegex('^paw$').test('xpaw'));
    assert.equal(compileRegex('paw').exec('nope'), null);
  });
  test('greedy vs lazy quantifiers and bounded repeats', () => {
    assert.equal(compileRegex('<.+>').exec('<a><b>').match, '<a><b>');
    assert.equal(compileRegex('<.+?>').exec('<a><b>').match, '<a>');
    assert.equal(compileRegex('a{2,4}').exec('aaaaaa').match, 'aaaa');
    assert.equal(compileRegex('a{2,4}?').exec('aaaaaa').match, 'aa');
    assert.equal(compileRegex('ab?c').exec('ac').match, 'ac');
    assert.equal(compileRegex('(ab)+').exec('xababa').match, 'abab');
  });
  test('alternation is leftmost-first like Perl, not longest', () => {
    assert.equal(compileRegex('a|ab').exec('ab').match, 'a');
    assert.equal(compileRegex('ab|a').exec('ab').match, 'ab');
    assert.equal(compileRegex('(cat|dog)s?').exec('hotdogs').groups[0], 'dog');
  });
  test('capture groups, named groups, non-capturing', () => {
    const result = compileRegex('(?<year>\\d{4})-(?:0[1-9]|1[0-2])-(\\d{2})').exec('date 2026-12-26 ok');
    assert.equal(result.match, '2026-12-26');
    assert.equal(result.named.year, '2026');
    assert.deepEqual(result.groups, ['2026', '26']);
    assert.equal(compileRegex('(a)(b)?').exec('a').groups[1], undefined);
  });
  test('character classes, escapes, negations, POSIX', () => {
    assert.equal(compileRegex('[a-cx-z]+').exec('9abcxyz9').match, 'abcxyz');
    assert.equal(compileRegex('[^0-9]+').exec('123abc456').match, 'abc');
    assert.equal(compileRegex('\\d+\\.\\d+').exec('pi=3.14').match, '3.14');
    assert.equal(compileRegex('\\w+@\\w+\\.\\w+').exec('mail paw@example.com!').match, 'paw@example.com');
    assert.equal(compileRegex('[[:alpha:]]+').exec('123abc').match, 'abc');
    assert.equal(compileRegex('[]a]+').exec(']a]b').match, ']a]');
    assert.equal(compileRegex('[\\d-]+').exec('x12-34y').match, '12-34');
  });
  test('flags i, m, s, x and word boundaries', () => {
    assert.ok(compileRegex('paw', 'i').test('PAW'));
    assert.equal(compileRegex('^b', 'm').exec('a\nb').index, 2);
    assert.ok(compileRegex('a.b', 's').test('a\nb'));
    assert.ok(!compileRegex('a.b').test('a\nb'));
    assert.ok(compileRegex('\\bpaw\\b').test('a paw!'));
    assert.ok(!compileRegex('\\bpaw\\b').test('paws'));
    assert.ok(compileRegex('a b # comment\n c', 'x').test('abc'));
  });
  test('matchAll, replace with $1 and function, split with groups', () => {
    assert.deepEqual(compileRegex('\\d+').matchAll('a1 b22 c333').map((m) => m.match), ['1', '22', '333']);
    assert.equal(compileRegex('(\\w+)@(\\w+)', 'g').replace('paw@example', '$2/$1'), 'example/paw');
    assert.equal(
      compileRegex('\\d+', 'g').replace('a1b22', (m) => String(Number(m) * 2)),
      'a2b44',
    );
    assert.deepEqual(compileRegex('\\s*,\\s*').split('a, b ,c'), ['a', 'b', 'c']);
    assert.deepEqual(compileRegex('(,)').split('a,b'), ['a', ',', 'b']);
  });
  test('no catastrophic backtracking on nested quantifiers', () => {
    const evil = compileRegex('^(a+)+$');
    const start = Date.now();
    assert.equal(evil.exec(`${'a'.repeat(40)}!`), null);
    assert.ok(Date.now() - start < 1000);
    assert.equal(compileRegex('(a*)*$').exec('aaa').match, 'aaa');
    assert.equal(compileRegex('(a|aa)+$').exec('a'.repeat(30)).match.length, 30);
  });
  test('syntax errors are reported, unsupported constructs rejected', () => {
    assert.throws(() => new PawRegex('(unclosed'), RegexSyntaxError);
    assert.throws(() => new PawRegex('[unclosed'), RegexSyntaxError);
    assert.throws(() => new PawRegex('*nothing'), RegexSyntaxError);
    assert.throws(() => new PawRegex('a{3,2}'), RegexSyntaxError);
    assert.throws(() => new PawRegex('(a)\\1'), RegexSyntaxError);
    assert.throws(() => new PawRegex('(?=look)a'), RegexSyntaxError);
  });
  test('agrees with native RegExp on a corpus of cases', () => {
    const cases = [
      ['\\d{2,4}', 'a12345b'], ['(ab|a|b)+', 'abba'], ['[aeiou]+', 'bcdfaeiou'],
      ['^\\s*(\\S+)', '   hello world'], ['x?y*z+', 'yyz'], ['colou?r', 'color'],
      ['(foo|foobar|bar)+', 'foobarfoo'], ['a.c', 'abc'], ['\\b\\w{3}\\b', 'a cat is here'],
    ];
    for (const [pattern, text] of cases) {
      const mine = compileRegex(pattern).exec(text);
      const native = new RegExp(pattern).exec(text);
      assert.equal(mine?.match, native?.[0], pattern);
      assert.equal(mine?.index, native?.index, pattern);
      assert.deepEqual(mine?.groups, native?.slice(1), pattern);
    }
  });
});

describe('datetime', () => {
  test('civil date conversion roundtrips and known weekdays', () => {
    assert.equal(daysFromCivil(1970, 1, 1), 0);
    assert.deepEqual(civilFromDays(0), { year: 1970, month: 1, day: 1 });
    for (const [y, m, d] of [[2026, 12, 26], [2000, 2, 29], [1900, 3, 1], [1582, 10, 15]]) {
      assert.deepEqual(civilFromDays(daysFromCivil(y, m, d)), { year: y, month: m, day: d });
    }
    assert.equal(new CivilDate(2026, 12, 26).weekday, 6);
    assert.equal(new CivilDate(1970, 1, 1).weekday, 4);
    assert.ok(isLeapYear(2000));
    assert.ok(!isLeapYear(1900));
    assert.ok(isLeapYear(2024));
  });
  test('date arithmetic with month clamping and ISO week', () => {
    assert.equal(new CivilDate(2026, 1, 31).addMonths(1).toString(), '2026-02-28');
    assert.equal(new CivilDate(2024, 1, 31).addMonths(1).toString(), '2024-02-29');
    assert.equal(new CivilDate(2026, 12, 26).addDays(7).toString(), '2027-01-02');
    assert.equal(new CivilDate(2027, 1, 2).diffDays(new CivilDate(2026, 12, 26)), 7);
    assert.deepEqual(new CivilDate(2026, 12, 26).isoWeek(), { weekYear: 2026, week: 52 });
    assert.deepEqual(new CivilDate(2021, 1, 1).isoWeek(), { weekYear: 2020, week: 53 });
    assert.equal(new CivilDate(2026, 12, 26).format('dddd, MMMM D, YYYY'), 'Saturday, December 26, 2026');
    assert.equal(ageOn(new CivilDate(2000, 6, 15), new CivilDate(2026, 6, 14)), 25);
    assert.equal(ageOn(new CivilDate(2000, 6, 15), new CivilDate(2026, 6, 15)), 26);
  });
  test('business days, month calendar, easter', () => {
    const friday = new CivilDate(2026, 12, 25);
    assert.equal(friday.addBusinessDays(1).toString(), '2026-12-28');
    assert.equal(businessDaysBetween(new CivilDate(2026, 12, 21), new CivilDate(2026, 12, 28)), 5);
    const calendar = monthCalendar(2026, 12);
    assert.ok(calendar.flat().some((cell) => cell.date.toString() === '2026-12-26' && cell.inMonth));
    assert.equal(easterSunday(2026).toString(), '2026-04-05');
    assert.equal(easterSunday(2025).toString(), '2025-04-20');
  });
  test('duration parse and format', () => {
    assert.equal(Duration.parse('PT1H30M').minutes, 90);
    assert.equal(Duration.parse('1d 2h').hours, 26);
    assert.equal(Duration.from({ days: 1, hours: 2, minutes: 3 }).toIsoString(), 'P1DT2H3M');
    assert.equal(new Duration(90061000).toString(), '1d 1h 1m 1s');
  });
  test('simplified time zones with DST (Warsaw, New York, Tokyo)', () => {
    const winter = Date.UTC(2026, 0, 15, 12, 0);
    const summer = Date.UTC(2026, 6, 15, 12, 0);
    assert.equal(timeZoneOffsetMinutes('Europe/Warsaw', winter), 60);
    assert.equal(timeZoneOffsetMinutes('Europe/Warsaw', summer), 120);
    assert.equal(timeZoneOffsetMinutes('America/New_York', winter), -300);
    assert.equal(timeZoneOffsetMinutes('America/New_York', summer), -240);
    assert.equal(timeZoneOffsetMinutes('Asia/Tokyo', summer), 540);
    assert.equal(formatZonedIso(summer, 'Europe/Warsaw'), '2026-07-15T14:00:00+02:00');
    const parts = zonedParts(summer, 'America/New_York');
    assert.equal(parts.hour, 8);
    assert.equal(epochFromZoned({ year: 2026, month: 7, day: 15, hour: 14 }, 'Europe/Warsaw'), summer);
    assert.equal(epochFromZoned({ year: 2026, month: 1, day: 15, hour: 13 }, 'Europe/Warsaw'), winter);
    assert.throws(() => timeZoneOffsetMinutes('Mars/Olympus', summer), RangeError);
  });
  test('ISO date-time parsing with offsets', () => {
    const parsed = parseIsoDateTime('2026-12-26T21:40:00+01:00');
    assert.equal(parsed.epochMs, Date.UTC(2026, 11, 26, 20, 40, 0));
    assert.equal(parsed.offsetMinutes, 60);
    assert.equal(parseIsoDateTime('1970-01-01T00:00:00Z').epochMs, 0);
    assert.throws(() => parseIsoDateTime('26/12/2026'), SyntaxError);
  });
});

describe('functional', () => {
  test('compose, pipe, curry, memoize', () => {
    const add1 = (x) => x + 1;
    const double = (x) => x * 2;
    assert.equal(compose(double, add1)(3), 8);
    assert.equal(pipe(add1, double)(3), 8);
    assert.equal(curry((a, b, c) => a + b + c)(1)(2)(3), 6);
    let calls = 0;
    const memoized = memoize((x) => { calls++; return x * x; });
    assert.equal(memoized(4), 16);
    assert.equal(memoized(4), 16);
    assert.equal(calls, 1);
  });
  test('lazy sequences over infinite ranges', () => {
    const result = LazySeq.range(0, Infinity)
      .filter((x) => x % 2 === 0)
      .map((x) => x * x)
      .take(4)
      .toArray();
    assert.deepEqual(result, [0, 4, 16, 36]);
    assert.deepEqual(LazySeq.from(range(10)).chunk(3).toArray(), [[0, 1, 2], [3, 4, 5], [6, 7, 8], [9]]);
    assert.deepEqual(LazySeq.from([1, 2, 3, 4]).window(2).toArray(), [[1, 2], [2, 3], [3, 4]]);
  });
  test('sorting algorithms and nth element', () => {
    const data = [5, 2, 9, 1, 7, 2, 8];
    const expected = [1, 2, 2, 5, 7, 8, 9];
    assert.deepEqual(quickSort(data), expected);
    assert.deepEqual(mergeSort(data), expected);
    assert.deepEqual(radixSort([170, 45, 75, 90, 802, 24, 2, 66]), [2, 24, 45, 66, 75, 90, 170, 802]);
    assert.equal(nthElement(data, 3), 5);
  });
  test('Result, Option, EventEmitter', () => {
    assert.equal(Result.ok(2).map((x) => x * 3).unwrap(), 6);
    assert.equal(Result.err(new Error('x')).unwrapOr(9), 9);
    assert.ok(Result.try(() => { throw new Error('boom'); }).isErr);
    assert.equal(Option.from(null).unwrapOr('none'), 'none');
    assert.equal(Option.some(5).filter((x) => x > 10).isNone, true);
    const emitter = new EventEmitter();
    const seen = [];
    emitter.once('paw', (v) => seen.push(v));
    emitter.emit('paw', 1);
    emitter.emit('paw', 2);
    assert.deepEqual(seen, [1]);
  });
  test('mapConcurrent preserves order and respects limit', async () => {
    let active = 0;
    let maxActive = 0;
    const results = await mapConcurrent([1, 2, 3, 4, 5], 2, async (x) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return x * 10;
    });
    assert.deepEqual(results, [10, 20, 30, 40, 50]);
    assert.ok(maxActive <= 2);
  });
  test('index re-exports namespaces and headline symbols', () => {
    assert.equal(typeof stdlib.collections.Graph, 'function');
    assert.equal(typeof stdlib.crypto.sha256Hex, 'function');
    assert.equal(typeof stdlib.regex.PawRegex, 'function');
    assert.equal(stdlib.sha256Hex('abc'), sha256Hex('abc'));
    assert.ok(new stdlib.Graph() instanceof Graph);
  });
});
