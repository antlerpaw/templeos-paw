import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const html = readFileSync(new URL('../play/db16.html', import.meta.url), 'utf8');

test('db16 UI: FLUSHDB/FLUSHALL z konsoli tez pyta o confirm (#1666)', () => {
  assert.match(html, /name === 'FLUSHDB' \|\| name === 'FLUSHALL'\) && !confirmed/);
  assert.match(html, /anulowane — nic nie usunięto/);
  assert.match(html, /run\('FLUSHDB', \{ confirmed: true \}\)/);
});

test('db16 UI: hit ratio przy 0/0 to kreska, nie 100% (#1666)', () => {
  assert.match(html, /keyspaceHits \+ s\.keyspaceMisses\) === 0 \? '—'/);
});

test('db16 UI: odmiana klucz/klucze/kluczy i statystyki przed przykladami (#1666)', () => {
  assert.match(html, /const klucze =/);
  assert.ok(html.indexOf('statystyki silnika') < html.indexOf('przykłady — stuknij'));
  assert.match(html, /cache-skarbów.*pex i senis/);
});
