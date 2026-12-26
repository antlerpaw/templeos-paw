import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('play/index.html');
const boot = read('pawlang/boot.paw');
const oraclePaw = read('pawlang/oracle.paw');
const doldocPaw = read('pawlang/doldoc.paw');

test('parity: framebuffer constants agree, honestly labeled specs', () => {
  assert.match(html, /width="640" height="480"/);
  assert.match(boot, /const W = 640/);
  assert.match(boot, /const H = 480/);
  assert.match(boot, /gap:/); // PawLang pieces are specs, not a runtime
  const pal = html.match(/const PAL = \[([\s\S]*?)\];/)[1];
  assert.equal([...pal.matchAll(/#[0-9a-f]{6}/g)].length, 16);
});

test('parity: oracle sentences identical in JS pilot and PawLang spec', () => {
  const js = [...html.match(/const ORACLE = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const paw = [...oraclePaw.match(/const SENTENCES = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(paw, js);
});

test('parity: terminal commands from boot.paw exist in pilot', () => {
  for (const cmd of ['help','clear','echo','colors','oracle','godword','snake','sleep']) {
    assert.ok(boot.includes('"' + cmd + '"'), 'boot.paw ' + cmd);
    assert.ok(html.includes('cmd === "' + cmd + '"'), 'pilot ' + cmd);
  }
  for (const cmd of ['doldoc','holyc','ver','dir']) {
    assert.ok(html.includes('cmd === "' + cmd + '"'), 'cwel core ' + cmd);
  }
});

test('parity: doldoc palette size and menu entries', () => {
  const names = [...doldocPaw.match(/const PALETTE = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)];
  assert.equal(names.length, 16);
  assert.match(html, /doldoc: o świątyni/);
  assert.match(html, /function drawDoldoc/);
});

test('no em dashes in pilot or readme', () => {
  assert.ok(!html.includes('\u2014'));
  assert.ok(!read('README.md').includes('\u2014'));
});
