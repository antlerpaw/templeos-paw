import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rogue = readFileSync(new URL('../docs/paw-roguelike.md', import.meta.url), 'utf8');
const chess = readFileSync(new URL('../docs/paw-chess.md', import.meta.url), 'utf8');

test('lore roguelike: loch jako sen, pex i senis, sata pod schodami', () => {
  assert.match(rogue, /## Lore: loch, który śni/);
  assert.match(rogue, /pex i senis/);
  assert.match(rogue, /pex niesie mapę/);
  assert.match(rogue, /senis niesie\s+drzemkę/);
  assert.match(rogue, /Śmierć to przebudzenie/);
  assert.match(rogue, /sata andagi/);
});

test('lore chess: sen dwojga, pion sata, wieza-drzewo, cofnij', () => {
  assert.match(chess, /## Lore: szachy, które śnią we dwoje/);
  assert.match(chess, /pex i senis/);
  assert.match(chess, /pion sata/);
  assert.match(chess, /senis śpi na wieży/);
  assert.match(chess, /pex myśli trzy ruchy/);
  assert.match(chess, /Cofnij cofa sen\s+o dwa półruchy/);
});

test('lore bez zakazanych tresci', () => {
  for (const doc of [rogue, chess]) {
    const lore = doc.slice(doc.indexOf('## Lore:'));
    assert.ok(lore.split(/\s+/).length >= 120, 'lore minimum 120 slow');
    assert.doesNotMatch(lore, /jel/i);
    assert.doesNotMatch(lore, /@/);
  }
});
