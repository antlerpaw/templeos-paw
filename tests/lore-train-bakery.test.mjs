import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const train = readFileSync(new URL('../docs/paw-train.md', import.meta.url), 'utf8');
const bakery = readFileSync(new URL('../docs/paw-bakery.md', import.meta.url), 'utf8');

test('lore train: pex maszynista, senis konduktor, kronika wagonu', () => {
  assert.match(train, /## Lore: pociąg, który wiezie smaki/);
  assert.match(train, /pex i senis/);
  assert.match(train, /pex niesie rozkład/);
  assert.match(train, /senis niesie drzemkę/);
  assert.match(train, /sata andagi/);
  assert.match(train, /świeżość nie rośnie sama/);
});

test('lore bakery: przepis i cierpliwość, monety całe, półka ręczna', () => {
  assert.match(bakery, /## Lore: piekarnia, która liczy do sztuki/);
  assert.match(bakery, /pex i senis/);
  assert.match(bakery, /pex niesie przepis/);
  assert.match(bakery, /senis niesie\s+cierpliwość/);
  assert.match(bakery, /monety\s+w piekarni są całe/);
  assert.match(bakery, /kurka Parasolka/);
});

test('lore train/bakery bez zakazanych tresci', () => {
  for (const doc of [train, bakery]) {
    const lore = doc.slice(doc.indexOf('## Lore:'));
    assert.ok(lore.split(/\s+/).length >= 120, 'lore minimum 120 slow');
    assert.doesNotMatch(lore, /jel/i);
    assert.doesNotMatch(lore, /@/);
  }
});
