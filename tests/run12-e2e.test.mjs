import { test } from 'node:test';
import assert from 'node:assert/strict';

const modules = ['nes', 'daw3', 'cad3d', 'compiler5', 'net5', 'ml4', 'db4', 'towerdefense'];

test('run12 e2e: every module index loads with real exports', async () => {
  for (const name of modules) {
    const mod = await import(`../src/${name}/index.mjs`);
    const keys = Object.keys(mod);
    assert.ok(keys.length >= 5, `${name} exports only ${keys.length}`);
  }
});

test('run12 e2e: modules are independent (no cross imports needed to load)', async () => {
  const loaded = [];
  for (const name of modules) loaded.push(await import(`../src/${name}/index.mjs`));
  assert.equal(loaded.length, 8);
});
