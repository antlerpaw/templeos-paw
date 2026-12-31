import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (page) => readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');

test('rhythm: ui buttons, selects and stage cards are at least 44px tall for phone touch', () => {
  const html = read('rhythm');
  assert.match(html, /button\.ui,select\.ui\{[^}]*min-height:44px;min-width:44px/);
  assert.match(html, /\.stage\{[^}]*min-height:44px/);
});

test('platformer: toolbar select and buttons are at least 44x44 for phone touch', () => {
  const html = read('platformer');
  assert.match(html, /select,button\{[^}]*min-height:44px;min-width:44px/);
});

test('desktop: header buttons are at least 44x44 for phone touch', () => {
  const html = read('desktop');
  assert.match(html, /header button \{[^}]*min-height: 44px; min-width: 44px;/);
});

test('platformer: touch buttons are keyboard-focusable and space/enter holds them', () => {
  const html = read('platformer');
  const tbtns = html.match(/<div class="tbtn[^"]*" data-k="[^"]+" role="button"[^>]*>/g) ?? [];
  assert.equal(tbtns.length, 6);
  for (const b of tbtns) assert.match(b, /tabindex="0"/);
  assert.match(html, /btn\.addEventListener\("keydown"/);
  assert.match(html, /pointers\.add\("kbd"\)/);
  assert.match(html, /btn\.addEventListener\("blur"/);
});

test('platformer: viewport does not block pinch zoom on phone', () => {
  const html = read('platformer');
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
});
