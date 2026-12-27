import test from 'node:test';
import assert from 'node:assert/strict';
import * as arcade from '../src/arcade/index.mjs';
import * as daw11 from '../src/daw11/index.mjs';
import * as cad11 from '../src/cad11/index.mjs';
import * as compiler13 from '../src/compiler13/index.mjs';
import * as net13 from '../src/net13/index.mjs';
import * as ml12 from '../src/ml12/index.mjs';
import * as db12 from '../src/db12/index.mjs';
import * as school from '../src/school/index.mjs';

const modules = { arcade, daw11, cad11, compiler13, net13, ml12, db12, school };

test('run20 e2e: all module indexes import with exports', () => {
  for (const [name, mod] of Object.entries(modules)) {
    assert.ok(Object.keys(mod).length > 0, `${name} exports nothing`);
  }
});

test('run20 e2e: cross-module smoke', () => {
  const forth = compiler13.createPawForth();
  const result = forth.run(': SQ DUP * ; 7 SQ');
  assert.equal(result.stack.at(-1), 49);
  assert.ok(net13.makeExampleZone());
  assert.ok(ml12.createDetector('iforest'));
  assert.ok(db12.createStreamEngine());
  assert.ok(school.SchoolSim || Object.keys(school).length > 5);
  assert.ok(daw11.createHarpStudio || daw11.HarpStudio);
  assert.ok(cad11.cad11 || cad11.VERSION);
  assert.ok(Object.keys(arcade).length > 5);
});
