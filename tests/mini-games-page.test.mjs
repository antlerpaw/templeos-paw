import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../play/games.html', import.meta.url), 'utf8');

test('mini-gierki have directional controls and clear rhythm instructions', () => {
  assert.match(page, /id="down" aria-label="dół"/);
  assert.match(page, /bind\("down","down"\)/);
  assert.match(page, /◀ ▶ wybierz tor.*Enter/);
  assert.match(page, /Dotknięcie toru też uderza nutę/);
});

test('snake displays game over and can restart with a fresh score', () => {
  assert.match(page, /if\(S\.dead\).*Koniec gry!/s);
  assert.match(page, /if\(k==="act"&&S\.dead\)start\(game,true\)/);
});

test('game layout reserves space for bakery counters and train sprites', () => {
  assert.match(page, /roundRect\(104,54,272,34,16\)/);
  assert.match(page, /złapane 🍩 x"\+S\.caught,16,34/);
  assert.match(page, /i\.lane!==S\.lane\|\|i\.x>112/);
  assert.match(page, /Wybierz tor i uderz nutę przy kółku/);
  assert.match(page, /Łap 🌸, omijaj 🌧️/);
  assert.match(page, /zamówienie gościa:/);
  assert.match(page, /txt\("zamówienie:"/);
});

test('pause, sound, saved score and lore are available', () => {
  assert.match(page, /id="pause"/);
  assert.match(page, /id="sound" aria-pressed="false"/);
  assert.match(page, /e\.key===" ".*e\.key\.toLowerCase\(\)==="p"/);
  assert.match(page, /if\(!paused\)update\(\)/);
  assert.match(page, /localStorage\.getItem\(scoreKey\(g\)\)/);
  assert.match(page, /localStorage\.setItem\(scoreKey\(game\),String\(score\)\)/);
  assert.match(page, /pex i senis/);
});

test('active tab label stays readable on pink', () => {
  assert.match(page, /\.tabs button\.on\{background:#ff8fbf;color:#4a2c3a\}/);
});
