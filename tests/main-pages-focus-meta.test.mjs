import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Main hand-written play pages (the ones that used to lack a description):
// keyboard users need a visible focus ring, phones a theme colour,
// and link previews a description.
const PAGES = [
  'bakery', 'cad15', 'cafe', 'city', 'compiler17', 'cooking', 'daw15',
  'db16', 'desktop', 'farm', 'fishing', 'games', 'garden', 'index',
  'ml16', 'paw-chess', 'paw-garden', 'paw-platformer', 'paw-roguelike',
  'pawlang', 'pet', 'platformer', 'racing', 'rhythm', 'roguelike',
  'school', 'towerdefense', 'train',
];

test('main play pages have description, theme-color and focus ring', () => {
  for (const page of PAGES) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /<meta name="description" content="[^"]+"/, `${page}: description`);
    assert.match(html, /<meta name="theme-color" content="#[0-9a-fA-F]{6}"/, `${page}: theme-color`);
    assert.match(html, /:focus-visible\{outline:3px solid/, `${page}: focus-visible`);
  }
});
