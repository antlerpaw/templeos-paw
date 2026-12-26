import test from 'node:test';
import assert from 'node:assert/strict';
import * as snes from '../src/snes/index.mjs';
import * as daw4 from '../src/daw4/index.mjs';
import * as cad4 from '../src/cad4/index.mjs';
import * as compiler6 from '../src/compiler6/index.mjs';
import * as net6 from '../src/net6/index.mjs';
import * as ml5 from '../src/ml5/index.mjs';
import * as db5 from '../src/db5/index.mjs';
import * as citybuilder from '../src/citybuilder/index.mjs';
const mods = { snes, daw4, cad4, compiler6, net6, ml5, db5, citybuilder };
test('run13 all modules import with public API', () => {
  for (const [name, mod] of Object.entries(mods)) {
    assert.ok(Object.keys(mod).length >= 5, name + ' exports ' + Object.keys(mod).length);
  }
});
test('run13 cross-module smoke', async () => {
  assert.equal(typeof compiler6.run, 'function');
  const out = await compiler6.runAndCapture('fun main() { println(1 + 2) }');
  assert.ok(JSON.stringify(out).includes('3'));
});
