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

test('every labelled canvas carries role="img" so the label is announced', () => {
  // aria-label alone on a bare <canvas> is not reliably announced:
  // without a role the element can drop out of the accessibility
  // tree, so the spoken name never reaches a screen reader. The
  // engine shell already ships role="img"; hand-written pages now
  // match it (focusable boards keep tabindex + keyboard handlers).
  let canvases = 0;
  for (const file of readdirSync(new URL('../play/', import.meta.url))) {
    if (!file.endsWith('.html')) continue;
    const html = read(`play/${file}`);
    for (const match of html.matchAll(/<canvas\b(?:"[^"]*"|[^">])*>/gs)) {
      canvases += 1;
      assert.match(match[0], /role="img"/, `${file}: ${match[0]}`);
    }
  }
  assert.ok(canvases >= 30, `canvases scanned: ${canvases}`);
});

test('visible pages use the plain name Osaka, no penalty suffix', () => {
  const files = ['index.html', 'README.md', 'README.pl.md',
    ...readdirSync(new URL('../play/', import.meta.url))
      .filter((f) => f.endsWith('.html')).map((f) => `play/${f}`)];
  for (const file of files) {
    assert.doesNotMatch(read(file), /zdrajczyni DAO/, file);
  }
});
