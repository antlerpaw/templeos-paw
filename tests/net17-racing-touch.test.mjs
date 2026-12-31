import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (page) => readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');

test('net17: buttons, select and text input are at least 44px tall for phone touch', () => {
  const html = read('net17');
  assert.match(html, /button\{[^}]*min-height:44px;min-width:44px\}/);
  assert.match(html, /select,input\[type=text\]\{[^}]*min-height:44px\}/);
});

test('racing: toolbar select, buttons and checkbox label are at least 44px for phone touch', () => {
  const html = read('racing');
  assert.match(html, /select,button,label\.chk\{[^}]*min-height:44px;min-width:44px;/);
  assert.match(html, /label\.chk input\{width:24px;height:24px/);
});

test('racing: touch buttons are keyboard-focusable and space/enter holds them', () => {
  const html = read('racing');
  const tbtns = html.match(/<div class="tbtn[^"]*" data-k="[^"]+" role="button"[^>]*>/g) ?? [];
  assert.equal(tbtns.length, 6);
  for (const b of tbtns) assert.match(b, /tabindex="0"/);
  assert.match(html, /btn\.addEventListener\("keydown"/);
  assert.match(html, /pointers\.add\("kbd"\)/);
  assert.match(html, /btn\.addEventListener\("blur"/);
});

test('racing: viewport does not block pinch zoom on phone', () => {
  const html = read('racing');
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
});
