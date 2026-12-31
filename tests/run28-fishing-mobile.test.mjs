// Regresja #1491 (playtest osaki):
// tofu przy „nowa gra”, brak polskich znaków silnika, różowy komunikat
// szerszy niż kolumna, ucięty podtytuł, słaby kontrast, zakładki pod foldem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as F from '../src/fishing/index.mjs';

const page = readFileSync(new URL('../play/fishing.html', import.meta.url), 'utf8');

test('fishing page: zero emoji tofu in UI chrome', () => {
  assert.doesNotMatch(page, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  assert.match(page, /id="resetBtn"[^>]*>nowa gra</);
});

test('fishing page: msg wraps in column, sub not cut, contrast dark pink', () => {
  assert.match(page, /#msg\{[^}]*color:#a4133c[^}]*width:min\(96vw,860px\)[^}]*overflow-wrap:anywhere/);
  assert.match(page, /\.sub\{[^}]*max-width:min\(96vw,860px\)[^}]*overflow-wrap:break-word/);
  assert.match(page, /button\.big\{[^}]*background:#c2255c[^}]*color:#fff/);
});

test('fishing page: tabs sticky above fold, touch targets 48px', () => {
  assert.match(page, /\.tabs\{position:sticky;top:0/);
  assert.match(page, /\.tabs button\{min-height:48px\}/);
});

test('fishing engine: Polish diacritics in visible strings (pex i senis)', () => {
  const s = F.createGame({ seed: 'pl' });
  assert.match(F.describeTackle(s), /wędka/);
  assert.match(F.stateSummary(s).environment, /dzień 1/);
  assert.doesNotMatch(F.renderHud(s), /\b(wedka|przyneta|splawik|napiecie)\b/);
});

test('fishing page: repeated row buttons name their row (aria-label)', () => {
  assert.match(page, /function smallButton\(label, disabled, onClick, ariaLabel\)/);
  assert.match(page, /if \(ariaLabel\) b\.setAttribute\("aria-label", ariaLabel\)/);
  for (const named of [
    /`sprzedaj: \$\{fish\.name\}`/, /`wypuść: \$\{fish\.name\}`/,
    /`kup: \$\{item\.name\}`/, /`załóż: \$\{item\.name\}`/,
    /`idź tam: \$\{lake\.name\}`/, /`przyjmij quest: \$\{q\.title\}`/,
    /`porozmawiaj: \$\{npc\.name\}`/,
  ]) assert.match(page, named);
});
