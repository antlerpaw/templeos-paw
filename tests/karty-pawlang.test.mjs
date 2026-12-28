import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('karty pawlang: zadna nie jest samym tytulem (#1428)', () => {
  for (const slug of ['paw-platformer','paw-chess','paw-garden','paw-roguelike']) {
    const m = html.match(new RegExp(`<a class="card" href="play/${slug}\\.html">([\\s\\S]*?)</a>`));
    assert.ok(m, slug + ': brak karty');
    assert.match(m[1], /<span class="ico">/, slug + ': brak ikony');
    assert.match(m[1], /<b>[^<]+<\/b>/, slug + ': brak tytulu');
    const desc = m[1].match(/<span>([^<]+)<\/span>/);
    assert.ok(desc && desc[1].length >= 60, slug + ': opis za krotki albo brak');
    assert.match(m[1], /pex i senis/, slug + ': brak pex i senis');
  }
});

test('karty pawlang: lore Sata Meadow Nap przy platformerze (#1431)', () => {
  assert.match(html, /Sata Meadow Nap/);
  assert.match(html, /odpoczynek, nie pułapka/);
});
