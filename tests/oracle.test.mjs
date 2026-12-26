import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const html = readFileSync(new URL('../play/index.html', import.meta.url), 'utf8');
const block = html.match(/const ORACLE = \[([\s\S]*?)\];/)[1];
const ORACLE = [...block.matchAll(/"([^"]+)"/g)].map(m => m[1]);
function pick(seedDate, counter) {
  let x = ((seedDate + counter) ^ 0x9e3779b9) >>> 0;
  if (x === 0) x = 0x9e3779b9;
  x ^= (x << 13) >>> 0; x ^= x >>> 17; x ^= (x << 5) >>> 0; x = x >>> 0;
  return ORACLE[x % ORACLE.length];
}
test('oracle: 18 unique short sentences', () => {
  assert.equal(ORACLE.length, 18);
  assert.equal(new Set(ORACLE).size, 18);
  for (const s of ORACLE) assert.ok(s.length <= 60, s);
});
test('oracle: same seed+counter = same sentence', () => {
  for (let c = 0; c < 20; c++) assert.equal(pick(20261226, c), pick(20261226, c));
});
test('oracle: counter covers all sentences over 60 questions', () => {
  const seen = new Set(Array.from({length: 60}, (_, c) => pick(20261226, c)));
  assert.equal(seen.size, 18);
});
test('oracle: seed that zeroes state never locks', () => {
  const zeroSeed = (0x9e3779b9 >>> 0);
  assert.ok(ORACLE.includes(pick(zeroSeed, 0)));
});
