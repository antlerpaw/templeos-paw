import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (page) => readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');

test('city: building buttons are at least 44x44 for phone touch', () => {
  const html = read('city');
  assert.match(html, /\.buildings button\{[^}]*min-height:44px;min-width:44px/);
  assert.doesNotMatch(html, /\.buildings button\{[^}]*min-height:40px/);
});

test('farm: crop buttons are at least 44x44 for phone touch', () => {
  const html = read('farm');
  assert.match(html, /\.crops button\{[^}]*min-height:44px;min-width:44px/);
  assert.doesNotMatch(html, /\.crops button\{[^}]*min-height:40px/);
});

test('micro: pill and toolbar controls are at least 44px tall', () => {
  const html = read('micro');
  assert.match(html, /\.pills button\{[^}]*min-height:44px;min-width:44px/);
  assert.match(html, /\.toolbar button,\.toolbar select\{[^}]*min-height:44px;min-width:44px/);
});
