import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {ORACLE, godWordPick, createGodWord} from '../play/templeos.mjs';

// The 18 sentences live in play/templeos.mjs as const ORACLE and must
// stay identical to pawlang/oracle.paw SENTENCES (parity test checks).
const src = readFileSync(new URL('../play/templeos.mjs', import.meta.url), 'utf8');
const block = src.match(/const ORACLE = \[([\s\S]*?)\];/)[1];
const parsed = [...block.matchAll(/"([^"]+)"/g)].map(m => m[1]);

test('oracle: 18 unique short sentences, source matches export', () => {
  assert.deepEqual(parsed, ORACLE);
  assert.equal(ORACLE.length, 18);
  assert.equal(new Set(ORACLE).size, 18);
  for (const s of ORACLE) assert.ok(s.length <= 60, s);
});
test('oracle: same seed+counter = same sentence', () => {
  for (let c = 0; c < 20; c++) assert.equal(godWordPick(20261226, c), godWordPick(20261226, c));
});
test('oracle: counter covers all sentences over 60 questions', () => {
  const seen = new Set(Array.from({length: 60}, (_, c) => godWordPick(20261226, c)));
  assert.equal(seen.size, 18);
});
test('oracle: seed that zeroes state never locks', () => {
  const zeroSeed = (0x9e3779b9 >>> 0);
  assert.ok(ORACLE.includes(godWordPick(zeroSeed, 0)));
});
test('oracle: createGodWord walks the counter like oracle.paw', () => {
  const godword = createGodWord(20261226);
  for (let c = 0; c < 18; c++) assert.equal(godword.next(), godWordPick(20261226, c));
  assert.equal(godword.counter, 18);
});
