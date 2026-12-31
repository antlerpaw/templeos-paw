import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createInterpreter } from '../src/pawlang/index.mjs';

const hostSource = readFileSync(new URL('../play/pawlang-host.mjs', import.meta.url), 'utf8');
const html = readFileSync(new URL('../play/pawlang.html', import.meta.url), 'utf8');
const patchSource = hostSource.slice(hostSource.indexOf('export function patchTerminalSource'), hostSource.indexOf('// ------------------------------------------------- moduły .paw (fetch)')).replace('export function', 'function');
const patch = runInNewContext(`${patchSource}\npatchTerminalSource`);
const readModule = name => readFileSync(new URL(`../pawlang/templeos/${name.split('/').pop()}.paw`, import.meta.url), 'utf8');

function setup(store = {}) {
  const calls = [];
  const host = {
    handlers: { key: [], tick: [] },
    loadModule(name) { const source = readModule(name); return name === 'templeos/shell' ? patch(source) : source; },
    globals: {
      terminal_load: () => ({ input: store.input || '', history: [...(store.history || [])] }),
      terminal_save: (input, history) => { store.input = input; store.history = [...history]; },
      paw_eval: code => { try { const r = interp.eval(code); return { value: r.value, output: r.output, error: null }; } catch (e) { return { value: null, output: [], error: e.message }; } },
    },
    gfx: { width: 640, height: 480, clear: (...a) => calls.push(['clear', ...a]), rect: (...a) => calls.push(['rect', ...a]), text: (...a) => calls.push(['text', ...a]), line() {}, pixel() {} },
    timer: { now: () => 1000 }, term: { print() {}, clear() {} }, print() {}, beep() {},
  };
  const interp = createInterpreter(host);
  const main = interp.eval('import * as m from "templeos/main"\nm').value;
  const os = interp.callValue(main.create_templeos, []);
  const call = (fn, ...args) => interp.callValue(fn, args);
  call(os.start);
  return { os, call, calls, store };
}

test('boot skip renders complete terminal within screen', () => {
  const { os, call, calls } = setup();
  call(os.key, 'x'); call(os.draw);
  assert.equal(call(os.mode), 'shell');
  assert.ok(calls.some(c => c[0] === 'clear'));
  assert.ok(calls.some(c => c[0] === 'text' && String(c[3]).includes('paw>')));
  assert.ok(calls.filter(c => c[0] === 'text' && c[2] >= 58).every(c => c[2] <= 461));
  assert.match(hostSource, /wasBoot[\s\S]*termLines\.length = 0;[\s\S]*templeos\.draw/);
});

test('long input wraps, cursor stays in bounds and draft survives history navigation', () => {
  const { os, call, calls } = setup(); call(os.key, 'Enter');
  for (const c of 'echo żółć') call(os.key, c);
  call(os.key, 'Enter');
  const draft = 'ą'.repeat(160);
  for (const c of draft) call(os.key, c);
  call(os.key, 'ArrowUp'); assert.equal(call(os.shell.input), 'echo żółć');
  call(os.key, 'ArrowDown'); assert.equal(call(os.shell.input), draft);
  calls.length = 0; call(os.draw);
  const text = calls.filter(c => c[0] === 'text' && String(c[3]).includes('ą'));
  assert.ok(text.length >= 3);
  assert.ok(text.every(c => c[1] + String(c[3]).length * 9 <= 640 && c[2] <= 461));
  call(os.key, 'Backspace'); assert.equal(call(os.shell.input), draft.slice(0, -1));
});

test('input and history restore without executing commands', () => {
  const store = {}; const first = setup(store); first.call(first.os.key, 'Enter');
  for (const c of 'echo kot') first.call(first.os.key, c);
  first.call(first.os.key, 'Enter');
  for (const c of 'zażółć') first.call(first.os.key, c);
  const second = setup(store); second.call(second.os.key, 'Enter');
  assert.equal(second.call(second.os.shell.input), 'zażółć');
  second.call(second.os.key, 'ArrowUp'); assert.equal(second.call(second.os.shell.input), 'echo kot');
  second.call(second.os.key, 'ArrowDown'); assert.equal(second.call(second.os.shell.input), 'zażółć');
  assert.ok(!second.call(second.os.shell.lines).some(x => x.text === 'kot'));
});

test('keyboard controls remain visible and terminal improves text contrast', () => {
  assert.doesNotMatch(html, /keyboard-open[^{}]*display:\s*none/);
  assert.match(html, /\.controls \{ order: -1; \}/);
  // niskie okno: kontrolki mieszczą się bez przewijania, cele dotyku >= 44px
  assert.match(html, /@media \(max-height: 1150px\) \{[\s\S]*\.dpad \{ grid-template-columns: repeat\(3, 44px\)/);
  assert.match(html, /@media \(max-height: 1150px\) \{[\s\S]*\.pad \{ display: grid;/);
  assert.match(html, /@media \(max-height: 1150px\) \{[\s\S]*button \{ min-height: 44px; min-width: 44px;/);
  assert.match(hostSource, /kbdInput\.value = terminalInput\(\)/);
  const patched = patch(readModule('templeos/shell'));
  assert.match(patched, /gfx\.rect\(8, 5, 125, 21, 1\)/);
  assert.match(patched, /"\.\.\.help\? snake\? sata\?", 7/);
});

test('help, echo and PawLang REPL still work', () => {
  const { os, call } = setup(); call(os.key, 'Enter');
  const submit = line => { for (const c of line) call(os.key, c); call(os.key, 'Enter'); };
  submit('help');
  assert.ok(call(os.shell.lines).some(line => line.text.includes('komendy TempleOS')));
  submit('echo zażółć');
  assert.ok(call(os.shell.lines).some(line => line.text === 'zażółć'));
  submit('paw'); submit('2 + 3');
  assert.ok(call(os.shell.lines).some(line => line.text === '=> 5'));
});


test('Escape exits REPL and clears the saved draft; Ctrl+L clears output', () => {
  const { os, call, store } = setup(); call(os.key, 'Enter');
  for (const c of 'paw') call(os.key, c); call(os.key, 'Enter');
  assert.equal(call(os.shell.mode), 'paw');
  for (const c of 'tekst') call(os.key, c);
  call(os.key, 'Escape');
  assert.equal(call(os.shell.mode), 'shell');
  assert.equal(call(os.shell.input), ''); assert.equal(store.input, '');
  call(os.key, 'ctrl+l'); assert.equal(call(os.shell.lines).length, 0);
  assert.match(hostSource, /event\.ctrlKey[\s\S]*sendKey\("ctrl\+l", true\)/);
});

test('restored history explains that variables do not survive reload', () => {
  const { os, call } = setup({ history: ['let x = 1'] });
  assert.ok(call(os.shell.lines).some(line => line.text.includes('Zmienne PawLang')));
  assert.match(hostSource, /niezdefiniowana zmienna/);
  assert.match(hostSource, /templeos\.shell\.mode/);
});
