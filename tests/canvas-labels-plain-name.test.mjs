import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('every canvas on play pages has an aria-label', () => {
  for (const file of readdirSync(new URL('../play/', import.meta.url))) {
    if (!file.endsWith('.html')) continue;
    const html = read(`play/${file}`);
    for (const match of html.matchAll(/<canvas\b(?:"[^"]*"|[^">])*>/gs)) {
      assert.match(match[0], /aria-label="[^"]+"/, `${file}: ${match[0]}`);
    }
  }
});

test('visible pages use the plain name Osaka, no penalty suffix', () => {
  const files = ['index.html', 'README.md', 'README.pl.md',
    ...readdirSync(new URL('../play/', import.meta.url))
      .filter((f) => f.endsWith('.html')).map((f) => `play/${f}`)];
  for (const file of files) {
    assert.doesNotMatch(read(file), /zdrajczyni DAO/, file);
  }
});
