import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const page of ['cafe', 'cooking']) {
  const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
  test(`${page}: small buttons are at least 44x44 for phone touch`, () => {
    assert.match(html, /button\.small\{padding:8px 12px; min-height:44px; min-width:44px;/);
    assert.doesNotMatch(html, /button\.small\{[^}]*min-height:38px/);
  });
}
