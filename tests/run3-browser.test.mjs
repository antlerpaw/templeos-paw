import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COLOR, Framebuffer, SCREEN_WIDTH, SCREEN_HEIGHT, spriteFromRows,
  rotateSprite90, scaleSprite, outlineSprite,
  nearestColor, quantizeHex, colorRamp, brighten, darken, bestTextOn,
  glyphBytes, glyphInkCount, textWidth, wrapText, ellipsize,
  normalizeForFont, renderTextToRows, fontCoverage, GLYPH,
  letterbox, destinationToSource, mergeRects, subtractRect,
  DirtyRegion, resizeHandleAt, applyResize,
  InputSystem, EventQueue, KeyboardState, TouchTracker, FocusRouter,
  EVENT, logicalKey, printableChar,
  Beeper, Envelope, createMockAudioContext, parseMml, mmlDurationSeconds,
  noteNameToMidi, midiToFrequency, renderTone, estimateFrequency,
  measurePeak, scaleNotes, chordNotes,
  VirtualFileSystem, createMemoryStorage, normalizePath, globMatch,
  migrateDocument, VfsError, checksumHex,
  BootSequence, BOOT_PHASE, standardBootChecks, TEMPLE_SPRITE,
  TerminalApp, NotepadApp, PaintApp, FilesApp, ClockApp,
  DesktopShell, DESKTOP_ICONS,
  CanvasAdapter, createMockCanvas,
  createBrowserOS,
} from '../src/browser/index.mjs';

function makeContext() {
  const vfs = new VirtualFileSystem({ storage: createMemoryStorage() });
  const beeper = new Beeper({ context: createMockAudioContext() });
  return { vfs, beeper };
}

// ---------- palette & font ----------

test('palette has 16 colours and nearest-colour quantisation works', () => {
  assert.equal(nearestColor(255, 85, 85), COLOR.LIGHT_RED);
  assert.equal(nearestColor(200, 10, 10), COLOR.RED);
  assert.equal(nearestColor(0, 0, 0), COLOR.BLACK);
  assert.equal(nearestColor(250, 250, 250), COLOR.WHITE);
  assert.equal(quantizeHex('#0000aa'), COLOR.BLUE);
  assert.equal(quantizeHex('not-a-color'), -1);
  assert.equal(brighten(COLOR.BLUE), COLOR.LIGHT_BLUE);
  assert.equal(darken(COLOR.YELLOW), COLOR.BROWN);
  assert.equal(bestTextOn(COLOR.WHITE), COLOR.BLACK);
  assert.equal(bestTextOn(COLOR.BLACK), COLOR.WHITE);
});

test('colour ramp starts and ends at the requested colours', () => {
  const ramp = colorRamp(COLOR.BLACK, COLOR.WHITE, 8);
  assert.equal(ramp.length, 8);
  assert.equal(ramp[0], COLOR.BLACK);
  assert.equal(ramp[7], COLOR.WHITE);
});

test('font glyphs are 8 bytes, printable, and distinct', () => {
  const coverage = fontCoverage();
  assert.equal(coverage.total, 112);
  assert.equal(coverage.blank, 1);
  assert.equal(glyphBytes(65).length, 8);
  assert.ok(glyphInkCount(65) > 8);
  assert.notDeepEqual([...glyphBytes(65)], [...glyphBytes(66)]);
  assert.ok(glyphInkCount(GLYPH.HEART) > 0);
  assert.equal(textWidth('abc'), 24);
  assert.equal(textWidth('abc', { scale: 2 }), 48);
});

test('text wrap, ellipsize and unicode normalisation', () => {
  assert.deepEqual(wrapText('one two three', 40), ['one', 'two', 'three']);
  assert.equal(ellipsize('hello world', 40), 'he...');
  assert.equal(normalizeForFont('a—b♥'), `a-b${String.fromCharCode(GLYPH.HEART)}`);
  const rows = renderTextToRows('I');
  assert.equal(rows.length, 8);
  assert.ok(rows.some((row) => row.includes('#')));
});

// ---------- geometry ----------

test('letterbox preserves 4:3 and maps points back', () => {
  const box = letterbox(640, 480, 1280, 800);
  assert.equal(box.scale, 1);
  assert.equal(box.width, 640);
  assert.equal(box.height, 480);
  assert.equal(box.x, 320);
  const point = destinationToSource(box, 640, 480, box.x + 10, box.y + 10);
  assert.deepEqual(point, { x: 10, y: 10 });
  assert.equal(destinationToSource(box, 640, 480, 5, 5), null);
  const big = letterbox(640, 480, 1920, 1080);
  assert.equal(big.scale, 2);
  assert.equal(big.width, 1280);
});

test('rect merge, subtract and dirty region', () => {
  const merged = mergeRects([
    { x: 0, y: 0, width: 10, height: 10 },
    { x: 5, y: 5, width: 10, height: 10 },
    { x: 100, y: 100, width: 5, height: 5 },
  ]);
  assert.equal(merged.length, 2);
  const pieces = subtractRect(
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 40, y: 40, width: 20, height: 20 },
  );
  assert.equal(pieces.length, 4);
  const dirty = new DirtyRegion({ x: 0, y: 0, width: 640, height: 480 });
  dirty.add({ x: 10, y: 10, width: 20, height: 20 });
  dirty.add({ x: -50, y: -50, width: 60, height: 60 });
  assert.ok(dirty.area > 0);
  const taken = dirty.take();
  assert.ok(taken.length >= 1);
  assert.equal(dirty.isEmpty, true);
});

test('resize handles and applyResize respect minimums', () => {
  const rect = { x: 100, y: 100, width: 200, height: 150 };
  assert.equal(resizeHandleAt(rect, 299, 249), 'se');
  assert.equal(resizeHandleAt(rect, 100, 100), 'nw');
  assert.equal(resizeHandleAt(rect, 200, 180), null);
  const shrunk = applyResize(rect, 'e', -500, 0, 80, 48);
  assert.equal(shrunk.width, 80);
  const grown = applyResize(rect, 'w', -20, 0, 80, 48);
  assert.equal(grown.x, 80);
  assert.equal(grown.width, 220);
});

// ---------- framebuffer ----------

test('framebuffer is 640x480 indexed and clips drawing', () => {
  const fb = new Framebuffer();
  assert.equal(fb.width, SCREEN_WIDTH);
  assert.equal(fb.height, SCREEN_HEIGHT);
  assert.equal(fb.pixels.length, 640 * 480);
  fb.clear(COLOR.BLUE);
  assert.equal(fb.getPixel(0, 0), COLOR.BLUE);
  assert.equal(fb.setPixel(-5, -5, COLOR.RED), false);
  fb.fillRect(-20, -20, 40, 40, COLOR.RED);
  assert.equal(fb.getPixel(0, 0), COLOR.RED);
  assert.equal(fb.getPixel(30, 30), COLOR.BLUE);
  assert.throws(() => fb.setPixel(1, 1, 99), RangeError);
});

test('framebuffer primitives: line, circle, triangle, flood fill', () => {
  const fb = new Framebuffer(100, 80);
  fb.clear(COLOR.BLACK);
  fb.line(0, 0, 99, 79, COLOR.WHITE);
  assert.equal(fb.getPixel(0, 0), COLOR.WHITE);
  assert.equal(fb.getPixel(99, 79), COLOR.WHITE);
  fb.fillCircle(50, 40, 10, COLOR.RED);
  assert.equal(fb.getPixel(50, 40), COLOR.RED);
  assert.ok(fb.countColor(COLOR.RED) > 200);
  fb.triangle(5, 70, 30, 70, 17, 50, COLOR.GREEN, true);
  assert.ok(fb.countColor(COLOR.GREEN) > 50);
  const filled = fb.floodFill(95, 5, COLOR.CYAN);
  assert.ok(filled > 0);
  assert.equal(fb.getPixel(95, 5), COLOR.CYAN);
});

test('framebuffer clip stack confines text and fills', () => {
  const fb = new Framebuffer(100, 60);
  fb.clear(COLOR.BLACK);
  fb.withClip({ x: 10, y: 10, width: 30, height: 20 }, () => {
    fb.fillRect(0, 0, 100, 60, COLOR.WHITE);
  });
  assert.equal(fb.getPixel(15, 15), COLOR.WHITE);
  assert.equal(fb.getPixel(5, 5), COLOR.BLACK);
  assert.equal(fb.getPixel(50, 15), COLOR.BLACK);
  fb.drawText('HELLO', 0, 40, COLOR.YELLOW);
  assert.ok(fb.countColor(COLOR.YELLOW) > 20);
});

test('sprites blit with transparency, flip, scale, rotate, outline', () => {
  const sprite = spriteFromRows(['F.F', '.F.', 'F.F'], {});
  const fb = new Framebuffer(20, 20);
  fb.clear(COLOR.BLUE);
  const plotted = fb.blitSprite(sprite, 2, 2);
  assert.equal(plotted, 5);
  assert.equal(fb.getPixel(2, 2), COLOR.WHITE);
  assert.equal(fb.getPixel(3, 2), COLOR.BLUE);
  const rotated = rotateSprite90(sprite);
  assert.equal(rotated.width, 3);
  const scaled = scaleSprite(sprite, 2);
  assert.equal(scaled.width, 6);
  const outlined = outlineSprite(sprite, COLOR.RED);
  assert.equal(outlined.width, 5);
  fb.blitSprite(sprite, 10, 10, { scale: 2, tint: COLOR.YELLOW });
  assert.equal(fb.getPixel(10, 10), COLOR.YELLOW);
});

test('dirty rects, RGBA conversion, RLE round-trip, checksum', () => {
  const fb = new Framebuffer(64, 48);
  fb.clear(COLOR.BLACK);
  fb.takeDirtyRects();
  fb.fillRect(4, 4, 10, 8, COLOR.RED);
  const dirty = fb.takeDirtyRects();
  assert.equal(dirty.length, 1);
  assert.deepEqual(dirty[0], { x: 4, y: 4, width: 10, height: 8 });
  const rgba = fb.toRgba({ x: 4, y: 4, width: 2, height: 1 });
  assert.equal(rgba.data.length, 8);
  assert.equal(rgba.data[0], 170);
  assert.equal(rgba.data[3], 255);
  const encoded = fb.encodeRle();
  const copy = new Framebuffer(64, 48);
  copy.decodeRle(encoded);
  assert.equal(fb.diffCount(copy), 0);
  assert.equal(fb.checksum(), copy.checksum());
});

test('dither, gradient, checker and pattern fills', () => {
  const fb = new Framebuffer(64, 64);
  fb.ditherRect(0, 0, 32, 32, COLOR.BLACK, COLOR.WHITE, 0.5, 4);
  const whites = fb.countColor(COLOR.WHITE);
  assert.ok(whites > 300 && whites < 700, `dither whites=${whites}`);
  fb.gradientRect(32, 0, 32, 32, COLOR.BLACK, COLOR.WHITE, 'vertical');
  assert.equal(fb.getPixel(40, 0), COLOR.BLACK);
  assert.equal(fb.getPixel(40, 31), COLOR.WHITE);
  fb.checkerRect(0, 32, 32, 32, COLOR.RED, COLOR.BLUE, 8);
  assert.equal(fb.getPixel(0, 32), COLOR.RED);
  assert.equal(fb.getPixel(8, 32), COLOR.BLUE);
  fb.patternRect(32, 32, 16, 16, [0b10101010], COLOR.BLACK, COLOR.YELLOW);
  assert.equal(fb.getPixel(32, 32), COLOR.YELLOW);
  assert.equal(fb.getPixel(33, 32), COLOR.BLACK);
});

test('text box wraps and reports truncation', () => {
  const fb = new Framebuffer(120, 60);
  fb.clear(COLOR.BLACK);
  const result = fb.drawTextBox(
    'the quick brown fox jumps over the lazy dog again and again',
    { x: 0, y: 0, width: 80, height: 30 },
    COLOR.WHITE,
  );
  assert.ok(result.linesTotal > result.linesDrawn);
  assert.equal(result.truncated, true);
});

// ---------- input ----------

test('keymap, printable chars and modifiers', () => {
  assert.equal(logicalKey({ code: 'ArrowUp', key: 'ArrowUp' }), 'up');
  assert.equal(logicalKey({ code: 'KeyA', key: 'a' }), 'a');
  assert.equal(printableChar({ code: 'KeyA', key: 'a' }, { shift: true }), 'A');
  assert.equal(printableChar({ code: 'Digit1', key: '1' }, { shift: true }), '!');
  assert.equal(printableChar({ code: 'KeyC', key: 'c' }, { ctrl: true }), null);
  const kb = new KeyboardState();
  kb.keyDown('shift', 0);
  kb.keyDown('a', 10);
  assert.equal(kb.modifiers.shift, true);
  assert.equal(kb.chordMatches('shift+a'), true);
  kb.keyUp('a');
  kb.keyUp('shift');
  assert.equal(kb.modifiers.shift, false);
});

test('key repeat fires after delay at interval', () => {
  const kb = new KeyboardState({ repeatDelayMs: 400, repeatIntervalMs: 40 });
  kb.keyDown('x', 0);
  assert.deepEqual(kb.dueRepeats(399), []);
  assert.deepEqual(kb.dueRepeats(400), ['x']);
  assert.deepEqual(kb.dueRepeats(420), []);
  assert.deepEqual(kb.dueRepeats(440), ['x']);
});

test('event queue drops moves before keys when full', () => {
  const queue = new EventQueue(16);
  for (let i = 0; i < 16; i += 1) queue.push({ type: EVENT.MOUSE_MOVE, x: i });
  queue.push({ type: EVENT.KEY_DOWN, key: 'a' });
  assert.equal(queue.size, 16);
  assert.equal(queue.dropped, 1);
  assert.equal(queue.items[queue.items.length - 1].key, 'a');
  queue.push({ type: EVENT.MOUSE_MOVE, x: 99 });
  queue.push({ type: EVENT.MOUSE_MOVE, x: 100 });
  assert.ok(queue.coalesceMoves() >= 1);
});

test('touch gestures: tap, double tap, swipe, long press, pinch', () => {
  const touch = new TouchTracker();
  touch.start(1, 100, 100, 0);
  let events = touch.end(1, 102, 101, 120);
  assert.ok(events.some((e) => e.type === EVENT.TAP));
  touch.start(1, 100, 100, 200);
  events = touch.end(1, 101, 100, 300);
  assert.ok(events.some((e) => e.type === EVENT.DOUBLE_TAP));

  const swipe = new TouchTracker();
  swipe.start(1, 50, 200, 0);
  events = swipe.end(1, 220, 205, 250);
  const gesture = events.find((e) => e.type === EVENT.SWIPE);
  assert.equal(gesture.direction, 'right');

  const press = new TouchTracker();
  press.start(1, 10, 10, 0);
  assert.deepEqual(press.poll(400), []);
  assert.equal(press.poll(600)[0].type, EVENT.LONG_PRESS);
  assert.deepEqual(press.poll(700), []);

  const pinch = new TouchTracker();
  pinch.start(1, 100, 100, 0);
  pinch.start(2, 200, 100, 10);
  events = pinch.move(2, 300, 100, 50);
  const pinchEvent = events.find((e) => e.type === EVENT.PINCH);
  assert.ok(pinchEvent.scale > 1.9);
});

test('focus router routes pointer to top window and keys to focus', () => {
  const router = new FocusRouter();
  const seen = [];
  router.register('a', () => ({ x: 0, y: 0, width: 100, height: 100 }),
    (e) => seen.push(`a:${e.type}`));
  router.register('b', () => ({ x: 50, y: 50, width: 100, height: 100 }),
    (e) => seen.push(`b:${e.type}`));
  assert.equal(router.routePointer({ type: EVENT.MOUSE_DOWN, x: 75, y: 75 }), 'b');
  assert.equal(router.focusedId, 'b');
  assert.equal(router.routeKeyboard({ type: EVENT.KEY_DOWN, key: 'x' }), 'b');
  router.setCapture('a');
  assert.equal(router.routePointer({ type: EVENT.MOUSE_MOVE, x: 500, y: 500 }), 'a');
  assert.equal(router.routePointer({ type: EVENT.MOUSE_UP, x: 500, y: 500 }), 'a');
  assert.equal(router.captureId, null);
  assert.equal(router.cycleFocus(1), 'a');
  assert.ok(seen.length >= 5);
});

test('input system normalises DOM-ish events end to end', () => {
  const input = new InputSystem({ now: () => 1000 });
  input.feedKeyDown({ code: 'KeyH', key: 'h' });
  input.feedMouseDown(10, 20, 0);
  input.feedMouseUp(11, 21, 0, 1100);
  const types = [];
  input.queue.drain((e) => types.push(e.type));
  assert.deepEqual(types, ['keydown', 'text', 'mousedown', 'mouseup']);
  assert.equal(input.pointer.x, 11);
});

// ---------- audio ----------

test('note math, scales and chords', () => {
  assert.equal(noteNameToMidi('A4'), 69);
  assert.equal(noteNameToMidi('C4'), 60);
  assert.ok(Math.abs(midiToFrequency(69) - 440) < 0.001);
  assert.deepEqual(scaleNotes(60, 'major'), [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.deepEqual(chordNotes(60, 'minor'), [60, 63, 67]);
});

test('envelope shape and offline tone rendering', () => {
  const env = new Envelope({ attack: 0.01, decay: 0.05, sustain: 0.5, release: 0.05 });
  assert.equal(env.valueAt(0, 0.3), 0);
  assert.ok(env.valueAt(0.01, 0.3) > 0.99);
  assert.ok(Math.abs(env.valueAt(0.15, 0.3) - 0.5) < 0.01);
  assert.equal(env.valueAt(0.3, 0.3), 0);
  const samples = renderTone({ frequency: 440, duration: 0.2, volume: 0.5 });
  assert.ok(measurePeak(samples) <= 0.5);
  const estimated = estimateFrequency(samples, 44100);
  assert.ok(Math.abs(estimated - 440) < 25, `estimated ${estimated}`);
});

test('MML parser handles tempo, octave, rests, dots, accidentals', () => {
  const parsed = parseMml('T120 O4 L8 C E G > C2 R4 < F#4.');
  assert.equal(parsed.tempo, 120);
  const notes = parsed.notes.filter((n) => !n.rest);
  assert.equal(notes.length, 5);
  assert.equal(notes[0].name, 'C4');
  assert.equal(notes[3].name, 'C5');
  assert.equal(notes[4].name, 'F#4');
  assert.ok(mmlDurationSeconds('T60 L4 C C C C') === 4);
});

test('beeper schedules on mock context and records history', () => {
  const context = createMockAudioContext();
  const beeper = new Beeper({ context });
  beeper.beep({ frequency: 880, duration: 0.1 });
  const starts = context.scheduled.filter((s) => s.kind === 'start');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].frequency, 880);
  const played = beeper.playMml('T240 O5 L8 C E G');
  assert.equal(played.notes, 3);
  beeper.setMuted(true);
  const before = context.scheduled.filter((s) => s.kind === 'start').length;
  beeper.beep();
  assert.equal(context.scheduled.filter((s) => s.kind === 'start').length, before);
  assert.ok(beeper.history.length >= 5);
  const rendered = beeper.renderMml('T240 O4 L4 C');
  assert.ok(measurePeak(rendered) > 0.1);
});

// ---------- VFS ----------

test('path normalisation and glob matching', () => {
  assert.equal(normalizePath('a/./b/../c', '/Home'), '/Home/a/c');
  assert.equal(normalizePath('/x//y/'), '/x/y');
  assert.equal(normalizePath('..', '/Home/Doc'), '/Home');
  assert.equal(globMatch('*.TXT', 'notes.txt'), true);
  assert.equal(globMatch('?.txt', 'ab.txt'), false);
});

test('VFS CRUD, listing, search and tree', () => {
  const vfs = new VirtualFileSystem({ storage: createMemoryStorage() });
  assert.equal(vfs.isDirectory('/Home'), true);
  vfs.mkdir('/Home/Projects/Paw', { recursive: true });
  vfs.writeFile('/Home/Projects/Paw/main.txt', 'hello temple\nsecond line');
  assert.equal(vfs.readFile('/Home/Projects/Paw/main.txt'), 'hello temple\nsecond line');
  vfs.appendFile('/Home/Projects/Paw/main.txt', '\nthird');
  assert.ok(vfs.readFile('/Home/Projects/Paw/main.txt').endsWith('third'));
  const entries = vfs.list('/Home');
  assert.ok(entries.some((e) => e.name === 'Projects' && e.type === 'dir'));
  assert.equal(vfs.find('*.txt').length >= 3, true);
  assert.equal(vfs.grep('temple')[0].line, 1);
  assert.ok(vfs.tree('/Home').includes('Projects/'));
  vfs.rename('/Home/Projects/Paw/main.txt', '/Home/Projects/Paw/renamed.txt');
  assert.equal(vfs.exists('/Home/Projects/Paw/renamed.txt'), true);
  vfs.copy('/Home/Projects/Paw/renamed.txt', '/Tmp/copy.txt');
  assert.equal(vfs.readFile('/Tmp/copy.txt'), vfs.readFile('/Home/Projects/Paw/renamed.txt'));
  assert.throws(() => vfs.remove('/Home/Projects'), (e) => e instanceof VfsError);
  vfs.remove('/Home/Projects', { recursive: true });
  assert.equal(vfs.exists('/Home/Projects'), false);
});

test('VFS persists through storage with checksum and reloads', () => {
  const storage = createMemoryStorage();
  const first = new VirtualFileSystem({ storage });
  first.writeFile('/Home/Saved.TXT', 'persist me');
  first.chdir('/Doc');
  first.save();
  const second = new VirtualFileSystem({ storage });
  assert.equal(second.readFile('/Home/Saved.TXT'), 'persist me');
  assert.equal(second.cwd, '/Doc');
  const usage = second.usage();
  assert.ok(usage.documentBytes > 0);
  assert.ok(usage.freeBytes > 0);
});

test('VFS detects corruption, keeps forensic copy, boots fresh', () => {
  const storage = createMemoryStorage();
  const vfs = new VirtualFileSystem({ storage });
  vfs.writeFile('/Home/X.TXT', 'data');
  const raw = storage.getItem('templeos-paw.vfs');
  storage.setItem('templeos-paw.vfs', raw.replace('data', 'dXta'));
  const reloaded = new VirtualFileSystem({ storage });
  assert.equal(reloaded.isDirectory('/Home'), true);
  assert.ok(storage.getItem('templeos-paw.vfs.corrupt'));
});

test('VFS migrates v1 flat saves and enforces quota', () => {
  const migrated = migrateDocument({
    version: 1,
    files: { '/Home/Old.TXT': 'from the past' },
  });
  assert.equal(migrated.version, 3);
  assert.equal(migrated.root.children.Home.children['Old.TXT'].content, 'from the past');
  const storage = createMemoryStorage();
  storage.setItem('templeos-paw.vfs', JSON.stringify({
    version: 1, files: { '/Home/Old.TXT': 'from the past' },
  }));
  const vfs = new VirtualFileSystem({ storage });
  assert.equal(vfs.readFile('/Home/Old.TXT'), 'from the past');
  const tiny = new VirtualFileSystem({
    storage: createMemoryStorage(), quotaBytes: 200, load: false,
  });
  assert.throws(() => tiny.save(), (e) => e.code === 'quota');
  assert.equal(checksumHex('temple'), checksumHex('temple'));
});

test('VFS transaction rolls back on error', () => {
  const vfs = new VirtualFileSystem({ storage: createMemoryStorage() });
  assert.throws(() => vfs.transaction(() => {
    vfs.writeFile('/Home/Temp.TXT', 'gone soon');
    throw new Error('boom');
  }));
  assert.equal(vfs.exists('/Home/Temp.TXT'), false);
  vfs.transaction(() => vfs.writeFile('/Home/Kept.TXT', 'kept'));
  assert.equal(vfs.readFile('/Home/Kept.TXT'), 'kept');
});

// ---------- boot ----------

test('boot sequence phases, progress, skip and checks', () => {
  const fb = new Framebuffer();
  const { vfs, beeper } = makeContext();
  const input = new InputSystem();
  let doneCount = 0;
  const boot = new BootSequence({
    durationMs: 1000,
    checks: standardBootChecks({ framebuffer: fb, vfs, beeper, input }),
    onDone: () => { doneCount += 1; },
  });
  boot.start(0);
  assert.equal(boot.tick(50).phase, BOOT_PHASE.POWER_ON);
  assert.equal(boot.tick(300).phase, BOOT_PHASE.POST);
  assert.ok(boot.checkResults.every((c) => c.ok));
  assert.ok(boot.visibleMessages().length > 0);
  assert.equal(boot.tick(600).phase, BOOT_PHASE.LOGO);
  boot.render(fb);
  assert.ok(fb.countColor(COLOR.YELLOW) > 100, 'temple logo drawn');
  assert.equal(boot.tick(1000).phase, BOOT_PHASE.DONE);
  assert.equal(doneCount, 1);

  const skipped = new BootSequence({ durationMs: 5000 });
  skipped.start(0);
  skipped.tick(100);
  assert.equal(skipped.skip(150).phase, BOOT_PHASE.SKIPPED);
  assert.ok(TEMPLE_SPRITE.width > 30);
});

// ---------- apps ----------

test('terminal executes commands against the VFS', () => {
  const context = makeContext();
  const term = new TerminalApp(context);
  assert.ok(term.execute('ls /Home').includes('Welcome.TXT'));
  assert.equal(term.execute('pwd'), '/Home');
  term.execute('echo hello temple > /Home/Greet.TXT');
  assert.equal(context.vfs.readFile('/Home/Greet.TXT'), 'hello temple\n');
  assert.ok(term.execute('cat /Home/Greet.TXT').includes('hello'));
  assert.ok(term.execute('help').includes('LS'));
  assert.ok(term.execute('nonsense').includes('unknown'));
  term.input = 'ec';
  term.complete();
  assert.equal(term.input, 'echo ');
  const fb = new Framebuffer();
  term.render(fb, { x: 0, y: 0, width: 400, height: 260 });
  assert.ok(fb.countColor(COLOR.LIGHT_GREEN) > 50);
});

test('notepad editing, cursor movement and save', () => {
  const context = makeContext();
  const pad = new NotepadApp(context, { path: '/Home/Test.TXT' });
  pad.text = '';
  pad.cursor = 0;
  for (const ch of 'hi') pad.handleText(ch);
  pad.handleKey({ type: 'keydown', key: 'enter' });
  for (const ch of 'paw') pad.handleText(ch);
  assert.equal(pad.text, 'hi\npaw');
  pad.handleKey({ type: 'keydown', key: 'up' });
  assert.equal(pad.cursorLineColumn().line, 0);
  pad.handleKey({ type: 'keydown', key: 's', modifiers: { ctrl: true } });
  assert.equal(context.vfs.readFile('/Home/Test.TXT'), 'hi\npaw');
  assert.equal(pad.dirty, false);
});

test('paint stamps, fills, undoes and saves', () => {
  const context = makeContext();
  const paint = new PaintApp(context);
  const rect = { x: 0, y: 0, width: 384, height: 320 };
  paint.handlePointer({ type: 'mousedown', x: 10, y: 5 }, rect);
  assert.equal(paint.color, 0);
  paint.color = COLOR.RED;
  paint.handlePointer({ type: 'mousedown', x: 100, y: 120 }, rect);
  paint.handlePointer({ type: 'mousemove', x: 140, y: 140 }, rect);
  paint.handlePointer({ type: 'mouseup', x: 140, y: 140 }, rect);
  assert.ok([...paint.pixels].some((p) => p === COLOR.RED));
  paint.tool = 'fill';
  paint.color = COLOR.BLUE;
  paint.handlePointer({ type: 'mousedown', x: 380, y: 310 }, rect);
  assert.ok([...paint.pixels].filter((p) => p === COLOR.BLUE).length > 1000);
  assert.equal(paint.undo(), true);
  const path = paint.saveToVfs();
  assert.ok(context.vfs.readFile(path).includes('f'));
});

test('files app navigation and clock rendering', () => {
  const context = makeContext();
  const files = new FilesApp(context);
  assert.ok(files.entries().length >= 2);
  files.handleKey({ type: 'keydown', key: 'down' });
  assert.equal(files.selected, 1);
  files.path = '/';
  files.selected = 0;
  const result = files.openSelected();
  assert.equal(result.kind, 'dir');
  const clock = new ClockApp(context);
  const fb = new Framebuffer();
  clock.render(fb, { x: 0, y: 0, width: 300, height: 300 }, new Date(2026, 11, 26, 22, 4, 15));
  assert.ok(fb.countColor(COLOR.YELLOW) > 20);
});

// ---------- shell ----------

test('shell opens, focuses, drags, resizes, minimises windows', () => {
  const shell = new DesktopShell(makeContext());
  const term = shell.openApp('terminal');
  const pad = shell.openApp('notepad');
  assert.equal(shell.focusedWindow.app.id, 'notepad');
  shell.focusWindow(term.id);
  assert.equal(shell.focusedWindow.app.id, 'terminal');
  assert.equal(shell.windows[shell.windows.length - 1].id, term.id);

  const startX = term.x;
  shell.handleEvent({ type: EVENT.MOUSE_DOWN, x: term.x + 40, y: term.y + 8, button: 0 });
  shell.handleEvent({ type: EVENT.MOUSE_MOVE, x: term.x + 90, y: term.y + 40 });
  shell.handleEvent({ type: EVENT.MOUSE_UP, x: term.x + 90, y: term.y + 40 });
  assert.ok(term.x > startX);

  const startWidth = term.width;
  shell.handleEvent({
    type: EVENT.MOUSE_DOWN,
    x: term.x + term.width - 1, y: term.y + term.height - 1, button: 0,
  });
  shell.handleEvent({
    type: EVENT.MOUSE_MOVE,
    x: term.x + term.width + 40, y: term.y + term.height + 20,
  });
  shell.handleEvent({ type: EVENT.MOUSE_UP, x: 0, y: 0 });
  assert.ok(term.width > startWidth);

  shell.toggleMaximize(pad.id);
  assert.equal(pad.width, 640);
  shell.toggleMaximize(pad.id);
  assert.ok(pad.width < 640);
  shell.minimizeWindow(pad.id);
  assert.equal(pad.minimized, true);
  shell.cycleWindows(1);
  assert.equal(shell.closeWindow(pad.id), true);
  assert.equal(shell.windows.length, 1);
});

test('shell desktop icons need double click, taskbar and start menu work', () => {
  const shell = new DesktopShell(makeContext());
  const icon = shell.iconRects()[0];
  const cx = icon.rect.x + 20;
  const cy = icon.rect.y + 20;
  shell.handleEvent({ type: EVENT.MOUSE_DOWN, x: cx, y: cy, button: 0, time: 1000 });
  assert.equal(shell.windows.length, 0);
  assert.equal(shell.selectedIcon, 'terminal');
  shell.handleEvent({ type: EVENT.MOUSE_DOWN, x: cx, y: cy, button: 0, time: 1200 });
  assert.equal(shell.windows.length, 1);

  shell.handleEvent({ type: EVENT.MOUSE_DOWN, x: 20, y: 470, button: 0 });
  assert.equal(shell.startMenuOpen, true);
  const menu = shell.startMenuRect();
  shell.handleEvent({
    type: EVENT.MOUSE_DOWN, x: menu.x + 60, y: menu.y + 36 + 30 * 2 + 10, button: 0,
  });
  assert.equal(shell.startMenuOpen, false);
  assert.ok(shell.windows.some((w) => w.app.id === DESKTOP_ICONS[2].id));
  assert.ok(shell.taskbarButtons().length >= 2);
  assert.match(shell.clockText(new Date(2026, 0, 2, 3, 4, 5)), /03:04:05/);
});

test('shell renders wallpaper, windows, taskbar, toasts, cursor', () => {
  const shell = new DesktopShell(makeContext());
  shell.openApp('clock');
  shell.toast('hello temple');
  const fb = new Framebuffer();
  shell.render(fb);
  shell.renderCursor(fb, { x: 100, y: 100, inside: true });
  const histogram = fb.histogram();
  const usedColours = histogram.filter((count) => count > 0).length;
  assert.ok(usedColours >= 8, `colours used: ${usedColours}`);
  assert.equal(shell.cursorKindAt(20, 20), 'hand');
});

test('shell keyboard: alt-tab, escape, text routing', () => {
  const shell = new DesktopShell(makeContext());
  shell.openApp('terminal');
  shell.openApp('notepad');
  shell.handleEvent({
    type: EVENT.KEY_DOWN, key: 'tab', modifiers: { alt: true },
  });
  assert.equal(shell.focusedWindow.app.id, 'terminal');
  shell.handleEvent({ type: EVENT.TEXT, text: 'x' });
  assert.equal(shell.focusedWindow.app.input, 'x');
  shell.handleEvent({ type: EVENT.KEY_DOWN, key: 'escape', modifiers: {} });
  assert.equal(shell.windows.find((w) => w.app.id === 'terminal').minimized, true);
  assert.equal(shell.focusedWindow.app.id, 'notepad');
});

// ---------- canvas adapter & full OS ----------

test('canvas adapter letterboxes, maps input, presents dirty rects', () => {
  const fb = new Framebuffer();
  const input = new InputSystem();
  const canvas = createMockCanvas(1280, 960);
  const adapter = new CanvasAdapter({ framebuffer: fb, input });
  adapter.attach(canvas);
  assert.equal(adapter.box.scale, 2);
  const point = adapter.clientToFramebuffer(adapter.box.x + 20, adapter.box.y + 20);
  assert.deepEqual(point, { x: 10, y: 10 });
  canvas.dispatch('pointerdown', {
    clientX: adapter.box.x + 40, clientY: adapter.box.y + 40,
    button: 0, preventDefault() {},
  });
  const event = input.queue.shift();
  assert.equal(event.type, EVENT.MOUSE_DOWN);
  assert.equal(event.x, 20);
  fb.clear(COLOR.CYAN);
  const presented = adapter.present();
  assert.equal(presented.presented, true);
  assert.ok(canvas.calls.some((c) => c.kind === 'putImageData' || c.kind === 'drawImage'));
  adapter.unbindAll();
  assert.equal(canvas.listenerCount('pointerdown'), 0);
});

test('full OS boots to desktop, opens apps, types, persists', () => {
  const storage = createMemoryStorage();
  const os = createBrowserOS({
    storage,
    audioContext: createMockAudioContext(),
    bootDurationMs: 500,
  });
  os.start(0);
  assert.equal(os.tick(100), 'boot');
  assert.equal(os.tick(600), 'desktop');
  assert.equal(os.status().focusedApp, 'terminal');
  os.typeText('echo hi');
  os.pressKey('Enter', 'Enter');
  const term = os.shell.focusedWindow.app;
  assert.ok(term.lines.some((line) => line === 'hi'));
  os.openApp('notepad');
  assert.equal(os.status().focusedApp, 'notepad');
  os.vfs.writeFile('/Home/Persist.TXT', 'across boots');
  os.flush();
  const rebooted = createBrowserOS({ storage, skipBoot: true });
  assert.equal(rebooted.vfs.readFile('/Home/Persist.TXT'), 'across boots');
  const fb = os.render();
  assert.ok(fb.histogram().filter((c) => c > 0).length >= 8);
});

test('OS boot can be skipped by input and click opens desktop icon', () => {
  const os = createBrowserOS({
    storage: createMemoryStorage(),
    bootDurationMs: 10000,
  });
  os.start(0);
  os.tick(16);
  os.input.feedKeyDown({ code: 'Space', key: ' ' });
  os.tick(32);
  assert.equal(os.state, 'desktop');
  const icon = os.shell.iconRects()[4];
  const cx = icon.rect.x + 20;
  const cy = icon.rect.y + 20;
  os.click(cx, cy, { time: 1000 });
  os.click(cx, cy, { time: 1200 });
  assert.ok(os.shell.windows.some((w) => w.app.id === 'clock'));
});
