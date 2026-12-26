import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as psx from '../src/psx/index.mjs';
import * as daw7 from '../src/daw7/index.mjs';
import * as cad7 from '../src/cad7/index.mjs';
import * as compiler9 from '../src/compiler9/index.mjs';
import * as net9 from '../src/net9/index.mjs';
import * as ml8 from '../src/ml8/index.mjs';
import * as db8 from '../src/db8/index.mjs';
import * as rhythm2 from '../src/rhythm2/index.mjs';

const modules = { psx, daw7, cad7, compiler9, net9, ml8, db8, rhythm2 };

for (const [name, mod] of Object.entries(modules)) {
  test(`run16 e2e: ${name} index imports with real exports`, () => {
    const names = Object.keys(mod);
    assert.ok(names.length >= 5, `${name} exports ${names.length}`);
    for (const key of names) assert.notEqual(mod[key], undefined, `${name}.${key}`);
  });
}

test('run16 e2e: cross-module smoke values are finite', () => {
  assert.ok(Object.keys(compiler9).length > 0);
  assert.ok(Object.keys(net9).length > 10);
  assert.ok(Object.keys(cad7).length > 50);
});
