import test from 'node:test';
import assert from 'node:assert/strict';
import { bootTempleOS } from '../play/templeos.mjs';

class Element {
  constructor() { this.handlers = {}; this.style = {}; this.attributes = {}; this.value = ' '; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute(name, value) { this.attributes[name] = value; }
  blur() {}
  getContext() { return new Proxy({}, { get: (_, key) => key === 'createImageData' ? () => ({ data: new Uint8ClampedArray(640 * 480 * 4) }) : () => {} }); }
  fire(type, event = {}) { this.handlers[type]?.({ preventDefault() {}, ...event }); }
}

test('Snake pauses and resumes using keyboard and button, and resets on exit', async (t) => {
  const saved = Object.fromEntries(['document', 'window', 'requestAnimationFrame', 'setInterval', 'clearInterval'].map(k => [k, globalThis[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  const canvas = new Element(), input = new Element(), button = new Element(), win = new Element();
  const timers = new Map(); let next = 0; let frame;
  globalThis.document = {
    createElement: () => new Element(), getElementById: () => input,
    querySelector: (selector) => selector === '[data-snake-pause]' ? button : null,
    querySelectorAll: () => [],
  };
  globalThis.window = win;
  globalThis.requestAnimationFrame = (fn) => { frame = fn; };
  globalThis.setInterval = (fn, ms) => { const id = ++next; timers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => timers.delete(id);
  const app = bootTempleOS(canvas);
  assert.equal(button.disabled, true);
  await app.submit('snake');
  const tick = () => [...timers.values()].find(x => x.ms === 150).fn();
  assert.equal(button.disabled, false);
  const initial = app.getSnakeState();
  win.fire('keydown', { key: ' ', target: canvas });
  assert.equal(button.textContent, 'wznow');
  assert.equal(button.attributes['aria-pressed'], 'true');
  tick(); tick();
  assert.deepEqual(app.getSnakeState(), initial);
  app.setDir('up');
  win.fire('keydown', { key: ' ', repeat: true, target: canvas });
  assert.equal(button.attributes['aria-pressed'], 'true');
  frame(100);
  button.fire('click');
  assert.equal(button.textContent, 'pauza');
  tick();
  assert.notDeepEqual(app.getSnakeState().snake, initial.snake);
  button.fire('click');
  app.pressKey('Escape');
  assert.equal(button.disabled, true);
  assert.equal(button.attributes['aria-pressed'], 'false');
  await app.submit('snake');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'pauza');
  app.pressKey('p');
  assert.equal(button.attributes['aria-pressed'], 'true');
  app.pressKey('P');
  assert.equal(button.attributes['aria-pressed'], 'false');
});
