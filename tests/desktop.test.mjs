import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GodWordOracle, PaintCanvas, SnakeGame, TempleDesktop, createDesktopOS,
  godWordSentence,
} from '../src/desktop/index.mjs';
import { keyDown, mouseDown, mouseMove, mouseUp } from '../src/gui/events.mjs';

function bootDesktop(options = {}) {
  return createDesktopOS({
    oracleSeed: 20261226,
    now: () => new Date(2026, 11, 26, 21, 0, 0),
    ...options,
  });
}

test('boot sequence reaches desktop with seeded home and default apps', () => {
  const desktop = bootDesktop();
  const info = desktop.describe();
  assert.equal(info.booted, true);
  assert.equal(info.bootStage, 'ready');
  assert.ok(info.bootLog.length >= 6);
  assert.deepEqual(info.apps, ['terminal', 'oracle']);
  assert.equal(desktop.kernel.booted, true);
  assert.ok(desktop.vfs.exists('/home/osaka/welcome.DD'));
  assert.ok(desktop.vfs.exists('/home/osaka/Documents/ideas.DD'));
  assert.ok(desktop.vfs.readText('/home/osaka/notes.txt').includes('sata andagi'));
  const fb = desktop.render();
  assert.equal(fb.width, 640);
  assert.equal(fb.height, 480);
  const colorsUsed = fb.histogram().filter((count) => count > 0).length;
  assert.ok(colorsUsed >= 8, `expected a colorful desktop, got ${colorsUsed} colors`);
});

test('window manager: open, focus, z-order, minimize, maximize, drag, close', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const files = desktop.openApp('files', { x: 90, y: 60 });
  const snake = desktop.openApp('snake', { x: 140, y: 90 });
  assert.equal(desktop.activeWindow, snake);
  assert.deepEqual(desktop.zOrder(), ['files', 'snake']);
  desktop.focusWindow(files);
  assert.equal(desktop.activeWindow, files);
  assert.deepEqual(desktop.zOrder(), ['snake', 'files']);
  const sameFiles = desktop.openApp('files');
  assert.equal(sameFiles, files, 'singleton app refocuses instead of duplicating');
  const secondTerminal = desktop.openApp('terminal', { forceNew: true });
  const thirdTerminal = desktop.openApp('terminal', { forceNew: true });
  assert.notEqual(secondTerminal, thirdTerminal);
  desktop.closeWindow(secondTerminal);
  desktop.closeWindow(thirdTerminal);

  desktop.minimizeWindow(files);
  assert.equal(files.isMinimized, true);
  assert.equal(desktop.activeWindow, snake);
  desktop.restoreWindow(files);
  assert.equal(files.visible, true);
  assert.equal(desktop.activeWindow, files);

  const beforeMax = { x: files.x, y: files.y, width: files.width, height: files.height };
  desktop.maximizeWindow(files);
  assert.equal(files.width, desktop.workArea.width);
  assert.equal(files.height, desktop.workArea.height);
  desktop.restoreWindow(files);
  assert.deepEqual(
    { x: files.x, y: files.y, width: files.width, height: files.height },
    beforeMax,
  );

  desktop.focusWindow(snake);
  desktop.dispatchMouse(mouseDown(snake.x + 40, snake.y + 8, { time: 1000 }));
  desktop.dispatchMouse(mouseMove(snake.x + 90, snake.y + 58, { time: 1010 }));
  desktop.dispatchMouse(mouseUp(snake.x + 90, snake.y + 58, { time: 1020 }));
  assert.equal(snake.x, 190);
  assert.equal(snake.y, 140);

  desktop.dispatchKey(keyDown('Tab', { altKey: true }));
  assert.notEqual(desktop.activeWindow, snake);

  const closeRect = snake.buttonRects().close;
  desktop.click(closeRect.x + 6, closeRect.y + 6);
  assert.equal(desktop.findWindow('snake'), null);
  assert.equal(snake.app.window, null, 'closed app is detached');
});

test('start menu, desktop icons, dock and taskbar launch and toggle apps', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  desktop.click(20, 468);
  assert.equal(desktop.startMenuOpen, true);
  const snakeIndex = desktop.menu.items.findIndex((item) => item.appId === 'snake');
  const itemRect = desktop.menuItemRect(snakeIndex);
  desktop.click(itemRect.x + 30, itemRect.y + 10);
  assert.ok(desktop.findWindow('snake'));
  assert.equal(desktop.menu, null);

  const filesIcon = desktop.icons.find((icon) => icon.appId === 'files');
  desktop.doubleClickAt(filesIcon.x + 28, filesIcon.y + 20);
  assert.ok(desktop.findWindow('files'), 'double-clicking an icon opens the app');

  const terminalDock = desktop.dockRects().find((entry) => entry.appId === 'terminal');
  desktop.click(terminalDock.rect.x + 12, terminalDock.rect.y + 10);
  const terminal = desktop.findWindow('terminal');
  assert.ok(terminal);
  assert.equal(desktop.activeWindow, terminal);
  desktop.click(terminalDock.rect.x + 12, terminalDock.rect.y + 10);
  assert.equal(terminal.isMinimized, true, 'dock click on active app minimizes it');

  const filesButton = desktop.taskbarButtons()
    .find((entry) => entry.window.appId === 'files');
  desktop.click(filesButton.rect.x + 10, filesButton.rect.y + 8);
  assert.equal(desktop.findWindow('files').isMinimized, true,
    'taskbar click on the active window minimizes it');
  const filesButtonAgain = desktop.taskbarButtons()
    .find((entry) => entry.window.appId === 'files');
  desktop.click(filesButtonAgain.rect.x + 10, filesButtonAgain.rect.y + 8);
  assert.equal(desktop.activeApp.id, 'files');
});

test('keyboard and mouse events route to the active window only', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const terminal = desktop.openApp('terminal');
  const snake = desktop.openApp('snake');
  desktop.focusWindow(terminal);
  desktop.typeText('echo routed-to-terminal\n');
  assert.ok(terminal.app.lines.some((line) => line.text === 'routed-to-terminal'));
  const headBefore = { ...snake.app.game.head };
  desktop.focusWindow(snake);
  desktop.dispatchKey(keyDown('ArrowDown'));
  desktop.tick(400);
  assert.ok(snake.app.game.head.y > headBefore.y, 'snake turned down and moved');
  assert.equal(terminal.app.input, '', 'snake keys did not leak into the terminal');
});

test('terminal shell: files, redirect, oracle and PawLang', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const terminal = desktop.openApp('terminal').app;
  let result = terminal.execute('ls');
  assert.equal(result.ok, true);
  assert.ok(result.output.some((line) => line.includes('welcome.DD')));
  terminal.execute('mkdir notes-dir');
  terminal.execute('cd notes-dir');
  result = terminal.execute('pwd');
  assert.ok(result.output.includes('/home/osaka/notes-dir'));
  terminal.execute('echo hello temple > greeting.txt');
  assert.equal(desktop.vfs.readText('/home/osaka/notes-dir/greeting.txt'), 'hello temple\n');
  result = terminal.execute('cat greeting.txt');
  assert.ok(result.output.includes('hello temple'));
  terminal.execute('echo again >> greeting.txt');
  assert.ok(desktop.vfs.readText('/home/osaka/notes-dir/greeting.txt').includes('again'));
  result = terminal.execute('oracle should I eat andagi');
  assert.ok(result.output[0].startsWith('oracle: '));
  result = terminal.execute('paw print(20 + 22)');
  assert.equal(result.ok, true);
  assert.ok(terminal.lines.some((line) => line.text === '42'));
  result = terminal.execute('definitely-not-a-command');
  assert.equal(result.ok, false);
  terminal.setInput('ec');
  assert.equal(terminal.complete(), true);
  assert.equal(terminal.input, 'echo ');
  terminal.execute('cd ..');
  terminal.execute('rm -r notes-dir');
  assert.equal(desktop.vfs.exists('/home/osaka/notes-dir'), false);
});

test('DolDoc editor edits, finds, saves and reports stats', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const editor = desktop.openApp('editor').app;
  assert.ok(editor.text.length > 0);
  editor.editor.setText('# Cloud Notes\n\nsata andagi and slow code\n');
  editor.insertText('one more line\n');
  assert.equal(editor.dirty, true);
  const stats = editor.documentStats();
  assert.equal(stats.headings.length, 1);
  assert.ok(stats.words >= 8);
  assert.equal(editor.findNext('andagi'), true);
  assert.equal(editor.editor.selectedText(), 'andagi');
  const saved = editor.save('/home/osaka/Documents/cloud.DD');
  assert.ok(saved.bytes > 0);
  assert.equal(editor.dirty, false);
  assert.ok(desktop.vfs.readText('/home/osaka/Documents/cloud.DD').includes('one more line'));
  const markdown = editor.saveAsMarkdown();
  assert.ok(desktop.vfs.exists(markdown.path));
});

test('file manager lists, creates, renames, copies, opens and deletes', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const files = desktop.openApp('files').app;
  assert.ok(files.entries.some((entry) => entry.name === 'welcome.DD'));
  const created = files.createFile('todo.txt', 'eat andagi\n');
  assert.equal(desktop.vfs.readText(created), 'eat andagi\n');
  files.createDirectory('projects');
  assert.ok(files.entries.some((entry) => entry.name === 'projects' && entry.type === 'dir'));
  files.selectByName('todo.txt');
  files.renameSelected('done.txt');
  assert.ok(desktop.vfs.exists('/home/osaka/done.txt'));
  files.copySelected(false);
  const pasted = files.paste();
  assert.ok(desktop.vfs.exists(pasted));
  files.selectByName('done.txt');
  const opened = files.openSelected();
  assert.equal(opened.kind, 'doc');
  assert.ok(desktop.findWindow('editor'), 'opening a document launches the editor');
  files.selectByName('projects');
  files.deleteSelected();
  assert.equal(desktop.vfs.exists('/home/osaka/projects'), false);
  files.navigate('/home/osaka/Documents');
  assert.equal(files.cwd, '/home/osaka/Documents');
  assert.equal(files.goBack(), true);
  assert.equal(files.cwd, '/home/osaka');
});

test('paint draws pixels with tools and palette, undo/redo, save/load', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const paintWindow = desktop.openApp('paint', { x: 80, y: 40 });
  const paint = paintWindow.app;
  const content = paintWindow.contentRect();
  const layout = paint.layout(content);
  const redSwatch = { x: layout.palette.x + 12 * 18 + 8, y: layout.palette.y + 8 };
  desktop.click(redSwatch.x, redSwatch.y);
  assert.equal(paint.color, 12);
  const cellPoint = (cx, cy) => ({
    x: layout.canvasRect.x + cx * layout.scale + 1,
    y: layout.canvasRect.y + cy * layout.scale + 1,
  });
  const start = cellPoint(10, 10);
  const end = cellPoint(30, 10);
  desktop.dispatchMouse(mouseDown(start.x, start.y, { time: 2000 }));
  desktop.dispatchMouse(mouseMove(end.x, end.y, { time: 2010 }));
  desktop.dispatchMouse(mouseUp(end.x, end.y, { time: 2020 }));
  assert.equal(paint.canvas.getPixel(10, 10), 12);
  assert.equal(paint.canvas.getPixel(20, 10), 12);
  assert.equal(paint.canvas.getPixel(30, 10), 12);

  paint.setTool('fill');
  paint.setColor(11);
  paint.beginStroke({ x: 100, y: 80 }, 0);
  assert.equal(paint.canvas.getPixel(100, 80), 11);
  assert.ok(paint.canvas.countColor(11) > 1000);
  assert.equal(paint.undo(), true);
  assert.equal(paint.canvas.getPixel(100, 80), 15);
  assert.equal(paint.redo(), true);
  assert.equal(paint.canvas.getPixel(100, 80), 11);

  const saved = paint.save('/home/osaka/Pictures/test.pawpaint');
  assert.ok(saved.bytes > 0);
  const fresh = new PaintCanvas();
  fresh.restore(JSON.parse(desktop.vfs.readText(saved.path)));
  assert.equal(fresh.getPixel(20, 10), 12);
  const ppm = paint.exportPPM('/home/osaka/Pictures/test.ppm');
  assert.ok(desktop.vfs.readText(ppm.path).startsWith('P3\n'));
});

test('snake game logic: movement, food, anti-reverse, death, pause', () => {
  const game = new SnakeGame({ seed: 42, cols: 12, rows: 10 });
  const start = { ...game.head };
  game.step();
  assert.equal(game.head.x, start.x + 1);
  assert.equal(game.setDirection('left'), false, 'cannot reverse into itself');
  game.food = { x: game.head.x + 1, y: game.head.y };
  const lengthBefore = game.length;
  game.step();
  assert.equal(game.eaten, 1);
  assert.equal(game.length, lengthBefore + 1);
  assert.ok(game.score > 0);
  game.togglePause();
  const pausedHead = { ...game.head };
  game.step();
  assert.deepEqual(game.head, pausedHead);
  game.togglePause();
  game.setDirection('up');
  for (let i = 0; i < 20 && game.alive; i++) game.step();
  assert.equal(game.alive, false);
  assert.equal(game.deathCause, 'wall');
  game.reset(42);
  assert.equal(game.alive, true);
  assert.equal(game.score, 0);
});

test('snake keeps queued turns in order when input arrives faster than ticks', () => {
  const game = new SnakeGame({ seed: 42, cols: 12, rows: 10 });
  game.food = { x: 0, y: 0 };
  assert.equal(game.setDirection('up'), true);
  assert.equal(game.setDirection('left'), true);
  assert.equal(game.setDirection('up'), true);
  assert.equal(game.setDirection('right'), false);
  for (const direction of ['up', 'left', 'up']) {
    game.step();
    assert.equal(game.direction, direction);
    assert.equal(game.alive, true);
  }
  assert.equal(game.setDirection('right'), true, 'queue accepts turns again after ticks');
  game.step();
  assert.equal(game.direction, 'right');
  assert.equal(game.alive, true);
});

test('snake app moves in its window when the desktop ticks', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const snake = desktop.openApp('snake').app;
  const before = { ...snake.game.head };
  desktop.tick(1000);
  assert.ok(snake.game.steps >= 4);
  assert.ok(snake.game.head.x > before.x);
  desktop.dispatchKey(keyDown(' '));
  assert.equal(snake.game.paused, true);
});

test('oracle is deterministic, answers questions and keeps favorites', () => {
  assert.equal(godWordSentence(20261226, 3), godWordSentence(20261226, 3));
  const oracle = new GodWordOracle(20261226);
  const first = oracle.ask('should the snake rest?');
  assert.ok(first.length > 20);
  assert.ok(first.endsWith('.'));
  assert.equal(oracle.history.length, 1);
  assert.equal(oracle.toggleFavorite(first), true);
  assert.equal(oracle.isFavorite(first), true);
  const desktop = bootDesktop({ defaultApps: [] });
  const app = desktop.openApp('oracle').app;
  const sentence = app.ask('lunch?');
  assert.ok(sentence.length > 20);
  const before = app.oracle.counter;
  desktop.dispatchKey(keyDown(' '));
  assert.equal(app.oracle.counter, before + 1);
});

test('tracker edits notes, plays, renders audio stats and saves', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  const tracker = desktop.openApp('tracker').app;
  tracker.cursorRow = 0;
  tracker.cursorChannel = 0;
  tracker.writeNote(72);
  assert.equal(tracker.pattern.getCell(0, 0).midi, 72);
  tracker.handleKey(keyDown('a'));
  assert.equal(tracker.pattern.getCell(1, 0).midi, 60);
  tracker.setBpm(120);
  tracker.play();
  desktop.tick(600);
  assert.ok(tracker.playRow > 0, 'playhead advanced');
  tracker.pause();
  const stats = tracker.renderAudio();
  assert.ok(stats.samples > 0);
  assert.ok(stats.peak > 0);
  const saved = tracker.save('/home/osaka/Music/test.song.json');
  assert.ok(desktop.vfs.exists(saved.path));
  tracker.writeNote(65);
  tracker.load(saved.path);
  assert.equal(tracker.pattern.getCell(0, 0).midi, 72);
});

test('session save and restore brings back windows, positions and app state', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  desktop.setTheme('dark');
  desktop.setWallpaper('stars');
  const snake = desktop.openApp('snake', { x: 120, y: 70 });
  snake.app.game.step();
  snake.app.game.step();
  const paint = desktop.openApp('paint', { x: 180, y: 90 });
  paint.app.setColor(13);
  paint.app.drawAt(7, 9);
  desktop.focusWindow(snake);
  const saved = desktop.saveSession();
  assert.equal(saved.windows, 2);
  assert.ok(desktop.vfs.exists(saved.path));

  const restored = new TempleDesktop({
    kernel: desktop.kernel,
    defaultApps: [],
    oracleSeed: 1,
    now: () => new Date(2026, 11, 26, 22, 0, 0),
  });
  restored.boot();
  assert.equal(restored.windows.length, 0);
  const result = restored.restoreSession();
  assert.equal(result.windows, 2);
  assert.equal(restored.themeName(), 'dark');
  assert.equal(restored.wallpaperName(), 'stars');
  const restoredSnake = restored.findWindow('snake');
  assert.equal(restoredSnake.x, 120);
  assert.equal(restoredSnake.y, 70);
  assert.equal(restoredSnake.app.game.steps, 2);
  const restoredPaint = restored.findWindow('paint');
  assert.equal(restoredPaint.app.canvas.getPixel(7, 9), 13);
  assert.equal(restored.activeApp.id, 'snake');
  const fb = restored.render();
  assert.ok(fb.histogram().filter((count) => count > 0).length >= 6);
});

test('all apps render non-empty content into the 640x480 framebuffer', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  for (const appId of desktop.appIds()) {
    desktop.openApp(appId, { forceNew: true });
    const fb = desktop.render();
    assert.equal(fb.width, 640);
    assert.equal(fb.height, 480);
    assert.ok(fb.checksum() !== 0);
  }
  assert.equal(desktop.windows.length, 7);
  desktop.tileWindows();
  const fb = desktop.render();
  assert.ok(fb.histogram().filter((count) => count > 0).length >= 10);
});

test('theme and wallpaper switching validate names; shutdown and reboot work', () => {
  const desktop = bootDesktop({ defaultApps: [] });
  assert.equal(desktop.setTheme('dark'), true);
  assert.equal(desktop.themeName(), 'dark');
  assert.equal(desktop.setTheme('not-a-theme'), false);
  assert.equal(desktop.setWallpaper('temple'), true);
  assert.equal(desktop.setWallpaper('lava'), false);
  desktop.openApp('terminal');
  const down = desktop.shutdown();
  assert.equal(down.shutdown, true);
  assert.equal(desktop.booted, false);
  assert.ok(desktop.vfs.exists(desktop.sessionPath), 'shutdown saved the session');
  desktop.boot();
  assert.equal(desktop.booted, true);
  assert.ok(desktop.windows.length >= 0);
});
