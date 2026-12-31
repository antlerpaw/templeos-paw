import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every play page must stay reachable and every internal link must land
// somewhere real: a page nobody can find, or a card pointing at a file
// that was renamed away, is invisible work. Label/aria references must
// also point at ids that exist in the same static markup.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const playPages = readdirSync(join(ROOT, 'play'))
  .filter((name) => name.endsWith('.html'))
  .sort();
const rootPages = ['index.html', 'sz.html', '404.html'];
const allPages = [...rootPages, ...playPages.map((name) => `play/${name}`)];

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

test('internal links point at files that exist', () => {
  const broken = [];
  for (const page of allPages) {
    const html = read(page);
    for (const [, href] of html.matchAll(/href="([^"#]+)"/g)) {
      if (/^(https?:|mailto:|data:|javascript:)/.test(href)) continue;
      const target = href.split(/[?#]/)[0];
      if (!target) continue;
      const resolved = normalize(join(dirname(page), decodeURIComponent(target)));
      if (!existsSync(join(ROOT, resolved))) broken.push(`${page} -> ${href}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('no play page is orphaned from every other page', () => {
  const mentioned = new Set();
  const sources = [...allPages, 'play/_engine.mjs'];
  for (const source of sources) {
    if (!existsSync(join(ROOT, source))) continue;
    for (const [, name] of read(source).matchAll(/([A-Za-z0-9_-]+\.html)/g)) {
      mentioned.add(name);
    }
  }
  const orphans = playPages.filter((name) => !mentioned.has(name));
  assert.deepEqual(orphans, []);
});

test('label and aria references point at existing ids', () => {
  const dangling = [];
  for (const page of allPages) {
    const markup = read(page).split('<script')[0];
    const ids = new Set([...markup.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const attr of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
      const pattern = new RegExp(`${attr}="([^"]+)"`, 'g');
      for (const [, value] of markup.matchAll(pattern)) {
        for (const token of value.split(/\s+/)) {
          if (token && !ids.has(token)) dangling.push(`${page}: ${attr}="${token}"`);
        }
      }
    }
  }
  assert.deepEqual(dangling, []);
});
