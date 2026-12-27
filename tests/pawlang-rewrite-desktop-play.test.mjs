// pawlang-rewrite-desktop-play.test.mjs — PLAY <mml> w Terminalu
// desktopu gra cale MML przez host beep(freq, ms), jak oryginal
// (src/browser/apps.mjs: play -> beeper.playMml, audio.mjs: parseMml).
// Wczesniej desktop beepal raz 880 Hz i pisal "host beep only".
//
//   node --test tests/pawlang-rewrite-desktop-play.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs";

const TEMPLE_DIR = new URL("../pawlang/templeos/", import.meta.url);
function loadModuleFromDisk(name) {
  const base = String(name).split("/").pop().replace(/\.paw$/, "");
  const path = new URL(`${base}.paw`, TEMPLE_DIR);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

// Desktop z Terminalem, fake host: timer.now() = epoch ms sterowany
// przez test, beep nagrywany z czasem. tick() dostaje elapsed jak
// z main/host, kolejka PLAY zyje na epoch (jak shell.paw).
function desktopTerminal() {
  let now = 1_000_000;
  let elapsed = 0;
  const beeps = [];
  const texts = [];
  const host = {
    handlers: { key: [], tick: [] },
    print() {},
    beep(freq, ms) { beeps.push({ at: now, freq, ms }); },
    gfx: {
      width: 640, height: 480,
      clear() {}, rect() {}, pixel() {}, line() {},
      text(x, y, s) { texts.push(String(s)); },
    },
    term: { print() {}, clear() {} },
    keys: { pressed: () => false, last: () => null },
    timer: { now: () => now },
    storage: { get: () => null, set() {}, remove() {} },
    loadModule: loadModuleFromDisk,
  };
  const interp = createInterpreter(host);
  const desktop = interp.eval(`import * as m from "templeos/desktop"\nm`).value;
  const desk = interp.callValue(desktop.create_desktop, []);
  interp.callValue(desk.open_app, ["terminal"]);
  beeps.length = 0; // beep otwarcia okna to nie PLAY
  return {
    beeps,
    texts,
    start: now,
    type(command) { interp.callValue(desk.type_text, [command + "\n"]); },
    advance(ms) {
      for (let done = 0; done < ms; done += 10) {
        now += 10;
        elapsed += 10;
        interp.callValue(desk.tick, [elapsed]);
      }
    },
    drawTexts() {
      texts.length = 0;
      interp.callValue(desk.draw, []);
      return texts;
    },
  };
}

const approx = (actual, expected, tol, what) =>
  assert.ok(Math.abs(actual - expected) <= tol,
    `${what}: ${actual} != ${expected} (+/-${tol})`);

test("desktop PLAY without args plays the default tune note by note", () => {
  const t = desktopTerminal();
  t.type("PLAY");
  // pierwsza nuta od razu, reszta czeka w kolejce na ticki
  assert.equal(t.beeps.length, 1);
  t.advance(2000);
  // apps.mjs: 'T140 O5 L8 C E G > C' -> C5 E5 G5 C6, osemki przy
  // T140 to 214.3 ms, trwanie x0.92 jak playMml w audio.mjs
  const freqs = [523.25, 659.26, 783.99, 1046.5];
  assert.equal(t.beeps.length, 4);
  t.beeps.forEach((beep, i) => {
    approx(beep.freq, freqs[i], 0.5, `freq[${i}]`);
    approx(beep.ms, 197.14, 1, `ms[${i}]`);
    approx(beep.at - t.start, i * 214.29, 15, `start[${i}]`);
  });
  assert.ok(t.drawTexts().includes("playing 4 notes (0.9s)"),
    t.texts.join("|"));
});

test("desktop PLAY <mml>: tempo/octave/length/rest/dot like parseMml", () => {
  const t = desktopTerminal();
  t.type("PLAY T120 O4 L8 C E G > C2 R4 < A.");
  t.advance(5000);
  // C4 E4 G4 (osemki 250 ms), C5 polowa (1000 ms), pauza cwierc
  // (500 ms ciszy), A4 z kropka (375 ms); trwanie nut x0.92
  const expected = [
    { at: 0, freq: 261.63, ms: 230 },
    { at: 250, freq: 329.63, ms: 230 },
    { at: 500, freq: 392.0, ms: 230 },
    { at: 750, freq: 523.25, ms: 920 },
    { at: 2250, freq: 440.0, ms: 345 },
  ];
  assert.equal(t.beeps.length, expected.length);
  expected.forEach((want, i) => {
    approx(t.beeps[i].at - t.start, want.at, 15, `start[${i}]`);
    approx(t.beeps[i].freq, want.freq, 0.5, `freq[${i}]`);
    approx(t.beeps[i].ms, want.ms, 1, `ms[${i}]`);
  });
  assert.ok(t.drawTexts().includes("playing 5 notes (2.6s)"),
    t.texts.join("|"));
});

test("desktop PLAY: lowercase, sharps/flats and P rest", () => {
  const t = desktopTerminal();
  t.type("play c#4 e-8 p8 g+");
  t.advance(3000);
  // domyslne T120 O4: C#4 cwierc, Eb4 osemka, pauza, G#4 cwierc
  assert.deepEqual(
    t.beeps.map((b) => Math.round(b.freq * 100) / 100),
    [277.18, 311.13, 415.3]);
  approx(t.beeps[2].at - t.start, 1000, 15, "G# start after P rest");
  assert.ok(t.drawTexts().includes("playing 3 notes (1.5s)"),
    t.texts.join("|"));
});

test("desktop PLAY: no notes and degenerate T0/L0 stay finite", () => {
  const t = desktopTerminal();
  t.type("PLAY 123");
  t.advance(500);
  assert.equal(t.beeps.length, 0);
  assert.ok(t.drawTexts().includes("playing 0 notes (0.0s)"),
    t.texts.join("|"));

  const u = desktopTerminal();
  u.type("PLAY T0 L0 C0");
  u.advance(2000);
  assert.equal(u.beeps.length, 1);
  assert.ok(Number.isFinite(u.beeps[0].freq));
  assert.ok(Number.isFinite(u.beeps[0].ms) && u.beeps[0].ms > 0);
});
