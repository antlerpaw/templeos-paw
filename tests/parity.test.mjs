import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {
  PALETTE, ORACLE, WIDTH, HEIGHT, DOLDOC_PAGES, createShellCore,
} from '../play/templeos.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('play/index.html');
const js = read('play/templeos.mjs');
const boot = read('pawlang/boot.paw');
const oraclePaw = read('pawlang/oracle.paw');
const doldocPaw = read('pawlang/doldoc.paw');

test('parity: framebuffer constants agree, honestly labeled specs', () => {
  assert.match(html, /width="640" height="480"/);
  assert.equal(WIDTH, 640);
  assert.equal(HEIGHT, 480);
  assert.match(boot, /const W = 640/);
  assert.match(boot, /const H = 480/);
  assert.match(boot, /gap:/); // PawLang pieces are specs, not a runtime
  const pal = js.match(/const PALETTE = \[([\s\S]*?)\];/)[1];
  assert.equal([...pal.matchAll(/#[0-9a-fA-F]{6}/g)].length, 16);
  assert.equal(PALETTE.length, 16);
  assert.equal(new Set(PALETTE).size, 16);
});

test('parity: oracle sentences identical in JS and PawLang spec', () => {
  const fromJs = [...js.match(/const ORACLE = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const paw = [...oraclePaw.match(/const SENTENCES = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.equal(paw.length, 18);
  assert.deepEqual(paw, fromJs);
  assert.deepEqual(paw, ORACLE);
});

test('parity: terminal commands from boot.paw exist and run in shell', async () => {
  const cmds = ['help','clear','echo','colors','oracle','godword','snake','sleep',
    'doldoc','holyc','ver','dir'];
  for (const cmd of cmds.slice(0, 8)) {
    assert.ok(boot.includes('"' + cmd + '"'), 'boot.paw ' + cmd);
  }
  for (const cmd of cmds) {
    assert.ok(js.includes("case '" + cmd + "':"), 'shell case ' + cmd);
  }
  // Actually run them through the shell core, not just grep.
  const out = [];
  const core = createShellCore({
    print: (t) => out.push(String(t)),
    clear: () => out.push('<clear>'),
    startSnake: () => out.push('<snake>'),
    showDoldoc: () => out.push('<doldoc>'),
    sleep: () => out.push('<sleep>'),
  });
  await core.handleLine('help');
  assert.ok(out.some(l => l.includes('godword')), 'help lists godword');
  out.length = 0;
  await core.handleLine('echo miau powoli');
  assert.deepEqual(out, ['miau powoli']);
  out.length = 0;
  await core.handleLine('oracle');
  assert.ok(out[0].startsWith('oracle: '), out[0]);
  assert.ok(ORACLE.includes(out[0].slice('oracle: '.length)), out[0]);
  out.length = 0;
  await core.handleLine('godword');
  assert.ok(out[0].startsWith('godword: '), out[0]);
  assert.ok(ORACLE.includes(out[0].slice('godword: '.length)), out[0]);
  out.length = 0;
  await core.handleLine('ver');
  assert.ok(out.some(l => l.includes('640x480')), 'ver framebuffer');
  assert.ok(out.some(l => l.includes('18')), 'ver oracle count');
  out.length = 0;
  await core.handleLine('dir pawlang/');
  assert.ok(out.length >= 4 && out.every(l => l.includes('pawlang/')), out.join('|'));
  out.length = 0;
  await core.handleLine('holyc');
  assert.ok(out.some(l => l.includes('PawLang')), 'holyc points to PawLang');
  out.length = 0;
  await core.handleLine('colors');
  assert.equal(out.length, 16);
  out.length = 0;
  await core.handleLine('clear');
  await core.handleLine('snake');
  await core.handleLine('doldoc');
  await core.handleLine('sleep');
  assert.deepEqual(out.filter(l => l.startsWith('<')),
    ['<clear>', '<snake>', '<doldoc>', '<sleep>']);
});

test('parity: doldoc palette size and menu entries', () => {
  const names = [...doldocPaw.match(/const PALETTE = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)];
  assert.equal(names.length, 16);
  assert.match(js, /doldoc: o świątyni/);
  assert.ok(DOLDOC_PAGES.flat().includes('doldoc: o świątyni'));
  assert.match(js, /function drawDoldoc/);
});

test('no em dashes in pilot or readme', () => {
  assert.ok(!html.includes('\u2014'));
  assert.ok(!js.includes('\u2014'));
  assert.ok(!read('README.md').includes('\u2014'));
});
