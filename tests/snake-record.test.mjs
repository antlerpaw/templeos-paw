import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnakeRecord } from '../play/snake-record.mjs';
import { bootTempleOS, FallbackSnake } from '../play/templeos.mjs';

function storage(initial = null) {
  let value = initial;
  return { getItem: () => value, setItem: (_key, next) => { value = next; } };
}

test('record persists only higher valid scores and ignores corrupt data', () => {
  const saved = storage('4');
  const record = createSnakeRecord(() => saved);
  assert.equal(record.value, 4);
  for (const score of [3, -1, 1.5, NaN, Infinity]) record.update(score);
  assert.equal(record.value, 4);
  assert.equal(record.update(8), 8);
  assert.equal(createSnakeRecord(() => saved).value, 8);
  for (const bad of ['-1', '1.5', '1e4', ' 4', '9007199254740992']) {
    assert.equal(createSnakeRecord(() => storage(bad)).value, 0);
  }
});

test('record remains usable when storage access or writes fail', () => {
  const record = createSnakeRecord(() => { throw new Error('blocked'); });
  assert.equal(record.update(5), 5);
  assert.equal(record.update(2), 5);
  const readOnly = createSnakeRecord(() => ({ getItem: () => '3', setItem: () => { throw new Error('full'); } }));
  assert.equal(readOnly.update(6), 6);
});

test('playing updates and displays the record, including after a new session', async (t) => {
  const keys = ['document', 'window', 'requestAnimationFrame', 'setInterval', 'clearInterval', 'fetch'];
  const savedGlobals = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  const originalStep = FallbackSnake.prototype.step;
  const originalInstantiate = WebAssembly.instantiate;
  t.after(() => {
    FallbackSnake.prototype.step = originalStep;
    WebAssembly.instantiate = originalInstantiate;
    for (const [key, value] of Object.entries(savedGlobals)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const drawn = [];
  class Element {
    constructor() { this.style = {}; this.value = ' '; }
    addEventListener() {}
    setAttribute() {}
    blur() {}
    getContext() { return new Proxy({}, { get: (_, key) => key === 'fillText' ? value => drawn.push(value) : key === 'createImageData' ? () => ({ data: new Uint8ClampedArray(640 * 480 * 4) }) : () => {} }); }
  }
  const saved = storage();
  const input = new Element();
  globalThis.document = { createElement: () => new Element(), getElementById: () => input, querySelector: () => null, querySelectorAll: () => [] };
  globalThis.window = { localStorage: saved, addEventListener() {} };
  globalThis.fetch = async () => { throw new Error('offline'); };
  WebAssembly.instantiate = async () => { throw new Error('unavailable'); };
  let frame, tick;
  globalThis.requestAnimationFrame = fn => { frame = fn; };
  globalThis.setInterval = (fn, ms) => { if (ms === 150) tick = fn; return 1; };
  globalThis.clearInterval = () => {};
  FallbackSnake.prototype.step = function () { this.score = 7; return this.state(); };
  const app = bootTempleOS(new Element());
  await app.submit('snake');
  tick();
  frame(100);
  assert.ok(drawn.some(text => text.includes('rekord: 7')));
  assert.equal(createSnakeRecord(() => saved).value, 7);
  app.pressKey('Escape');
  const next = bootTempleOS(new Element());
  await next.submit('snake');
  drawn.length = 0;
  frame(100);
  assert.ok(drawn.some(text => text.includes('rekord: 7')));
});
