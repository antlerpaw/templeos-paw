import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const BASE = 'https://antlerpaw.github.io/templeos-paw/';

test('sitemap lists the home page and every play page exactly once', () => {
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length, 'duplicate sitemap urls');
  assert.ok(locs.includes(BASE), 'home page missing from sitemap');
  const play = readdirSync(new URL('../play/', import.meta.url))
    .filter((f) => f.endsWith('.html'));
  for (const file of play) {
    assert.ok(locs.includes(`${BASE}play/${file}`), `play/${file} missing from sitemap`);
  }
  for (const loc of locs) {
    assert.ok(loc.startsWith(BASE), `foreign sitemap url: ${loc}`);
    const rel = loc.slice(BASE.length) || 'index.html';
    assert.ok(existsSync(new URL(`../${rel}`, import.meta.url)), `sitemap url has no file: ${loc}`);
  }
});

test('robots.txt allows crawling and points at the sitemap', () => {
  const robots = read('robots.txt');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.ok(robots.includes(`Sitemap: ${BASE}sitemap.xml`));
});

test('404 page links only to pages that exist', () => {
  const hrefs = [...read('404.html').matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 3, '404 page should offer a way back');
  for (const href of hrefs) {
    assert.ok(href.startsWith(BASE), `404 link leaves the site: ${href}`);
    const rel = href.slice(BASE.length) || 'index.html';
    const target = rel.endsWith('/') ? `${rel}index.html` : rel;
    assert.ok(existsSync(new URL(`../${target}`, import.meta.url)), `404 link has no file: ${href}`);
  }
});
