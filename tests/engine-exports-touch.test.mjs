import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const engine = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');

test('export buttons are at least 44px tall for phone touch', () => {
  assert.match(engine, /\.exports button\{[^}]*min-height:44px/);
  assert.doesNotMatch(engine, /\.exports button\{[^}]*min-height:36px/);
});

test('back link is at least 44px tall for phone touch', () => {
  assert.match(engine, /a\.back\{[^}]*display:inline-flex[^}]*min-height:44px/);
});
