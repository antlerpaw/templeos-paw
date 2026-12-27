import test from 'node:test';
import assert from 'node:assert/strict';
import * as n64 from '../src/n64/index.mjs';
import * as daw8 from '../src/daw8/index.mjs';
import * as cad8 from '../src/cad8/index.mjs';
import * as compiler10 from '../src/compiler10/index.mjs';
import * as net10 from '../src/net10/index.mjs';
import * as ml9 from '../src/ml9/index.mjs';
import * as db9 from '../src/db9/index.mjs';
import * as fishing from '../src/fishing/index.mjs';
const modules = { n64, daw8, cad8, compiler10, net10, ml9, db9, fishing };
test('run17 e2e: all module indexes import with real exports', () => {
  for (const [name, mod] of Object.entries(modules)) {
    assert.ok(Object.keys(mod).length >= 10, name + ' exports');
  }
});
test('run17 e2e: cross-module smoke', () => {
  const ruby = compiler10.runPawRuby('[1,2,3].map { |x| x * x }.sum');
  assert.equal(ruby.ok, true);
  assert.equal(String(ruby.value), '14');
  const db = db9.createDatabase ? db9.createDatabase('e2e') : new db9.Database('e2e');
  const col = db.collection('fish');
  col.insertOne({ name: 'sata', weight: 3 });
  col.insertOne({ name: 'cloud', weight: 5 });
  const found = col.findArray ? col.findArray({ weight: { $gte: 4 } }) : col.find({ weight: { $gte: 4 } }).toArray();
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'cloud');
  assert.ok(Array.isArray(fishing.LAKES) && fishing.LAKES.length >= 5);
  assert.ok(Array.isArray(fishing.BAITS) && fishing.BAITS.length >= 5);
  assert.ok(Object.keys(daw8.CHOIR_PRESETS).length >= 5);
  assert.ok(cad8.MATERIALS && Object.keys(cad8.MATERIALS).length >= 20);
  assert.equal(typeof n64.createSystem, 'function');
  assert.equal(typeof net10.parse, 'function');
  assert.equal(typeof ml9.RecommenderSystem, 'function');
});
