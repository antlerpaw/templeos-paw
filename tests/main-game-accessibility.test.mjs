import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const game = readFileSync(new URL('../play/paw-platformer.html', import.meta.url), 'utf8');

function cssOf(html) {
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
}

function rules(css, selector) {
  return [...css.matchAll(new RegExp(`${selector}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
}

test('home and paw-platformer declare a mobile viewport and narrow portrait layouts', () => {
  for (const [name, html] of [['home', root], ['paw-platformer', game]]) {
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1(?:, viewport-fit=cover)?">/, `${name}: viewport`);
    const css = cssOf(html);
    assert.match(css, /@media\s*\(max-width:\s*560px\)/, `${name}: narrow-screen layout`);
    assert.match(css, /overflow-x:\s*(?:hidden|clip)/, `${name}: no horizontal overflow`);
  }
  assert.match(rules(cssOf(root), '\\.grid'), /minmax\(0,\s*1fr\)/, 'home cards shrink to viewport');
  assert.match(rules(cssOf(game), 'canvas#screen'), /width:\s*min\(100%/, 'game canvas fits its column');
});

test('keyboard focus remains visible and reduced motion disables decorative motion', () => {
  for (const [name, html] of [['home', root], ['paw-platformer', game]]) {
    const css = cssOf(html);
    assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*3px solid/i, `${name}: focus ring`);
    assert.match(css, /prefers-reduced-motion:\s*reduce/i, `${name}: reduced motion`);
    assert.match(css, /animation:\s*none(?:!important)?/i, `${name}: animations stop`);
    assert.match(html, /class="skip" href="#main"/, `${name}: skip link`);
  }
});

test('home touch links and platformer controls meet 44px minimum targets', () => {
  const homeCss = cssOf(root);
  assert.match(rules(homeCss, '\\.play'), /min-height:\s*44px/, 'home play chips');
  assert.match(rules(homeCss, '\\.mini a'), /min-height:\s*96px/, 'home mini links');
  const gameCss = cssOf(game);
  assert.match(rules(gameCss, 'button'), /min-height:\s*50px/, 'platformer controls');
  assert.match(rules(gameCss, 'button'), /min-width:\s*50px/, 'platformer controls width');
});

test('platformer icon controls have spoken labels and visible text uses dark contrast colors', () => {
  for (const id of ['left', 'right', 'up', 'down', 'jump', 'dash']) {
    const button = game.match(new RegExp(`<button\\b[^>]*data-hold="${id}"[^>]*>`))?.[0];
    assert.ok(button, `${id}: button exists`);
    assert.match(button, /aria-label="[^"]+"/, `${id}: accessible name`);
  }
  assert.match(game, /id="pause"[^>]*aria-label="pauza"/);
  assert.match(game, /id="restart"[^>]*aria-label="zacznij poziom od nowa"/);
  assert.match(cssOf(root), /\.play\{[^}]*background:#b51e63;color:#fff/);
  assert.match(cssOf(game), /\.tagline\s*\{[^}]*color:\s*#71364f/);
  assert.match(cssOf(root), /h1 \.paw\{color:#b51e63\}/);
});
