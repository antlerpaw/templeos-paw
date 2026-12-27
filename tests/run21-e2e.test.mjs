import test from 'node:test';
import assert from 'node:assert/strict';
import * as handheld2 from '../src/handheld2/index.mjs';
import * as daw12 from '../src/daw12/index.mjs';
import * as cad12 from '../src/cad12/index.mjs';
import * as compiler14 from '../src/compiler14/index.mjs';
import * as net14 from '../src/net14/index.mjs';
import * as ml13 from '../src/ml13/index.mjs';
import * as db13 from '../src/db13/index.mjs';
import * as train from '../src/train/index.mjs';

test('run21 e2e: all modules import with exports', () => {
  for (const mod of [handheld2, daw12, cad12, compiler14, net14, ml13, db13, train]) {
    assert.ok(Object.keys(mod).length > 0);
  }
});

test('run21 e2e: cross-module PawProlog query', () => {
  const p = compiler14.createPawProlog();
  p.consult('parent(osaka, cloud). parent(cloud, sata). grandparent(X, Z) :- parent(X, Y), parent(Y, Z).');
  const sols = p.queryAll('grandparent(osaka, Who)');
  assert.equal(sols.length, 1);
});
