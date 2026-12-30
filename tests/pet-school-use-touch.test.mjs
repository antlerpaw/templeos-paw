import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const page of ['pet', 'school']) {
  const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
  test(`${page}: inventory use button is at least 44px tall for phone touch`, () => {
    assert.match(html, /data-use="\$\{id\}" style="min-height:44px;padding:8px 14px"/);
    assert.doesNotMatch(html, /data-use="\$\{id\}" style="min-height:32px/);
  });
}
