import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (page) => readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');

for (const page of ['city', 'daw15', 'bakery', 'tracker-rhythm']) {
  test(`${page}: range sliders are at least 44px tall for phone touch`, () => {
    const html = read(page);
    assert.match(html, /input\[type=range\]\{[^}]*min-height:44px/);
    assert.doesNotMatch(html, /input\[type=range\]\{[^}]*min-height:32px/);
  });
}
