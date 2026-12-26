import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Button, Checkbox, Color, Desktop, EventQueue, Framebuffer, Label, ListBox,
  Menu, MenuBar, Panel, ProgressBar, Rect, Slider, TextBox, Window,
  WindowManager, accessibilityTree, auditAccessibility, columnLayout,
  contrastRatio, createTheme, dockLayout, flexLayout, focusOrder,
  getTheme, gridLayout, keyDown, measureText, mouseDown, mouseMove, mouseUp,
  validateTheme, wrapText,
} from '../src/gui/index.mjs';

function makeDesktop() {
  const desktop = new Desktop({ theme: 'temple' });
  const win = desktop.createWindow({ title: 'Paw App', x: 80, y: 60, width: 360, height: 260 });
  return { desktop, win };
}

test('framebuffer is 640x480, 16 colors, Uint8Array', () => {
  const fb = new Framebuffer();
  assert.equal(fb.width, 640);
  assert.equal(fb.height, 480);
  assert.ok(fb.data instanceof Uint8Array);
  assert.equal(fb.data.length, 640 * 480);
  fb.setPixel(3, 4, Color.yellow);
  assert.equal(fb.getPixel(3, 4), 14);
  fb.setPixel(-1, 0, Color.red);
  assert.equal(fb.getPixel(-1, 0), -1);
  fb.setPixel(0, 0, 99); // wraps into palette
  assert.ok(fb.getPixel(0, 0) >= 0 && fb.getPixel(0, 0) < 16);
});

test('framebuffer primitives draw expected pixels', () => {
  const fb = new Framebuffer(64, 48, Color.black);
  fb.fillRect(10, 10, 20, 10, Color.red);
  assert.equal(fb.getPixel(15, 15), Color.red);
  assert.equal(fb.countColor(Color.red), 200);
  fb.line(0, 0, 63, 47, Color.white);
  assert.equal(fb.getPixel(0, 0), Color.white);
  assert.equal(fb.getPixel(63, 47), Color.white);
  fb.circle(32, 24, 8, Color.cyan);
  assert.ok(fb.countColor(Color.cyan) > 20);
  fb.fillCircle(50, 10, 4, Color.green);
  assert.equal(fb.getPixel(50, 10), Color.green);
  const before = fb.checksum();
  fb.setPixel(1, 1, Color.magenta);
  assert.notEqual(fb.checksum(), before);
  const ppm = fb.toPPM();
  assert.equal(new TextDecoder().decode(ppm.slice(0, 2)), 'P6');
});

test('text rendering lights pixels and wraps', () => {
  const fb = new Framebuffer(200, 40, Color.black);
  fb.drawText(2, 2, 'SATA ANDAGI', Color.yellow);
  assert.ok(fb.countColor(Color.yellow) > 50);
  assert.equal(measureText('ABC'), 17);
  assert.deepEqual(wrapText('one two three', 7), ['one two', 'three']);
  assert.ok(contrastRatio(Color.black, Color.white) > 15);
});

test('themes validate and custom theme inherits roles', () => {
  for (const name of ['temple', 'dark', 'light', 'contrast']) {
    assert.equal(validateTheme(getTheme(name)).ok, true, name);
  }
  const custom = createTheme('sata', { desktop: Color.yellow });
  assert.equal(custom.colors.desktop, Color.yellow);
  assert.equal(custom.colors.windowBg, getTheme('temple').colors.windowBg);
  assert.throws(() => getTheme('nope'), /unknown theme/);
});

test('event queue orders, coalesces moves, drops when full', () => {
  const queue = new EventQueue(3);
  queue.push(mouseMove(1, 1));
  queue.push(mouseMove(2, 2));
  queue.push(keyDown('a'));
  assert.equal(queue.coalesceMouseMoves(), 1);
  assert.equal(queue.poll().x, 2);
  assert.equal(queue.poll().key, 'a');
  const small = new EventQueue(1);
  assert.equal(small.push(keyDown('x')), true);
  assert.equal(small.push(keyDown('y')), false);
  assert.equal(small.stats().dropped, 1);
});

test('button hit-testing, hover, press and keyboard activation', () => {
  let clicks = 0;
  const button = new Button('OK', { x: 10, y: 10, width: 80, height: 24, onClick: () => clicks++ });
  assert.equal(button.contains(20, 20), true);
  assert.equal(button.contains(200, 20), false);
  button.handleMouse(mouseMove(20, 20), { x: 20, y: 20 });
  assert.equal(button.hovered, true);
  button.handleMouse(mouseDown(20, 20), { x: 20, y: 20 });
  assert.equal(button.pressed, true);
  button.handleMouse(mouseUp(20, 20), { x: 20, y: 20 });
  assert.equal(clicks, 1);
  // press inside, release outside: no click
  button.handleMouse(mouseDown(20, 20), { x: 20, y: 20 });
  button.handleMouse(mouseUp(300, 20), { x: 300, y: 20 });
  assert.equal(clicks, 1);
  button.handleKey(keyDown('Enter'));
  assert.equal(clicks, 2);
  button.setEnabled(false);
  assert.equal(button.activate(), false);
  assert.match(button.describe(), /OK, button, disabled/);
});

test('checkbox and slider mouse + keyboard', () => {
  const check = new Checkbox('Cute', { x: 0, y: 0, width: 120, height: 20 });
  check.handleMouse(mouseDown(5, 5), { x: 5, y: 5 });
  assert.equal(check.checked, true);
  check.handleKey(keyDown(' '));
  assert.equal(check.checked, false);
  assert.match(check.describe(), /not checked/);

  const slider = new Slider({ x: 0, y: 30, width: 112, height: 20, min: 0, max: 100, step: 5, value: 0 });
  slider.handleMouse(mouseDown(56, 40), { x: 56, y: 40 });
  assert.equal(slider.value, 50);
  slider.handleMouse(mouseMove(106, 40), { x: 106, y: 40 });
  assert.equal(slider.value, 100);
  slider.handleMouse(mouseUp(106, 40), { x: 106, y: 40 });
  assert.equal(slider.dragging, false);
  slider.handleKey(keyDown('ArrowLeft'));
  assert.equal(slider.value, 95);
  slider.handleKey(keyDown('Home'));
  assert.equal(slider.value, 0);
  assert.equal(slider.accessibleState().value, 0);
});

test('textbox editing, selection, password, placeholder render', () => {
  const box = new TextBox({ x: 0, y: 0, width: 160, height: 22, placeholder: 'name' });
  for (const ch of 'osaka') box.handleKey(keyDown(ch));
  assert.equal(box.text, 'osaka');
  box.handleKey(keyDown('Backspace'));
  assert.equal(box.text, 'osak');
  box.handleKey(keyDown('ArrowLeft'));
  box.handleKey(keyDown('a'));
  assert.equal(box.text, 'osaak');
  box.handleKey(keyDown('a', { ctrlKey: true }));
  assert.equal(box.selection.text, 'osaak');
  box.handleKey(keyDown('x'));
  assert.equal(box.text, 'x');
  const secret = new TextBox({ password: true, text: 'sata' });
  assert.equal(secret.displayText(), '****');
  assert.equal(secret.accessibleState().value, '');
  const fb = new Framebuffer(200, 40, Color.black);
  box.draw(fb, { x: 0, y: 0 }, 'temple');
  assert.ok(fb.countColor(getTheme('temple').colors.inputBg) > 100);
});

test('listbox selection, scrolling, keyboard and typeahead', () => {
  const list = new ListBox({
    x: 0, y: 0, width: 160, height: 52,
    items: ['apple', 'banana', 'cherry', 'date', 'elder', 'fig', 'grape'],
  });
  assert.equal(list.visibleRows(), 4);
  list.handleKey(keyDown('ArrowDown'));
  assert.equal(list.selectedValue, 'banana');
  list.handleKey(keyDown('End'));
  assert.equal(list.selectedValue, 'grape');
  assert.ok(list.scrollOffset > 0);
  list.handleKey(keyDown('b'));
  assert.equal(list.selectedValue, 'banana');
  list.select(0);
  list.handleMouse(mouseDown(10, 16), { x: 10, y: 16 });
  assert.equal(list.selectedIndex, 1);
  assert.match(list.describe(), /banana, item 2 of 7/);
});

test('progress bar and menu activation', () => {
  const bar = new ProgressBar({ width: 120, height: 18, value: 25 });
  assert.equal(bar.percent, 25);
  bar.advance(25);
  assert.equal(bar.percent, 50);
  const fb = new Framebuffer(160, 40, Color.black);
  bar.draw(fb, { x: 0, y: 0 }, 'dark');
  assert.ok(fb.countColor(getTheme('dark').colors.progress) > 200);

  let chosen = '';
  const menu = new Menu([
    { label: 'Open', action: () => { chosen = 'open'; } },
    { separator: true, label: '' },
    { label: 'Quit', action: () => { chosen = 'quit'; } },
  ], { x: 0, y: 0 });
  menu.openMenu();
  menu.handleKey(keyDown('ArrowDown'));
  assert.equal(menu.items[menu.highlighted].label, 'Quit');
  menu.handleKey(keyDown('Enter'));
  assert.equal(chosen, 'quit');
  assert.equal(menu.open, false);
});

test('menubar opens menu and runs item', () => {
  let saved = false;
  const bar = new MenuBar([
    { label: 'File', items: [{ label: 'Save', action: () => { saved = true; } }] },
    { label: 'Edit', items: [{ label: 'Copy' }] },
  ], { x: 0, y: 0, width: 300, height: 18 });
  bar.handleMouse(mouseDown(8, 8), { x: 8, y: 8 });
  assert.equal(bar.activeIndex, 0);
  assert.equal(bar.openMenuWidget.open, true);
  bar.handleMouse(mouseDown(20, 26), { x: 20, y: 26 });
  assert.equal(saved, true);
  assert.equal(bar.activeIndex, -1);
});

test('flex layout distributes grow and aligns', () => {
  const a = new Button('A', { width: 50, height: 20 });
  const b = new Button('B', { width: 50, height: 20, flexGrow: 1 });
  const c = new Button('C', { width: 50, height: 20 });
  flexLayout(new Rect(0, 0, 310, 40), [a, b, c], { gap: 10, padding: 0 });
  assert.equal(a.x, 0);
  assert.equal(b.width, 190);
  assert.equal(c.x, 260);
  assert.equal(a.height, 40); // stretch
  const one = new Label('x', { width: 40, height: 10 });
  const two = new Label('y', { width: 40, height: 10 });
  columnLayout(new Rect(0, 0, 100, 100), [one, two], { gap: 5, align: 'center' });
  assert.equal(one.x, 30);
  assert.equal(two.y, 15);
});

test('grid and dock layout place children', () => {
  const cells = Array.from({ length: 4 }, (_, i) => new Label(String(i)));
  gridLayout(new Rect(0, 0, 204, 104), cells, { columns: 2, gap: 4 });
  assert.equal(cells[0].width, 100);
  assert.equal(cells[1].x, 104);
  assert.equal(cells[2].y, 54);
  const top = new Label('top');
  const center = new Label('center');
  const slots = dockLayout(new Rect(0, 0, 200, 120), {
    top: { child: top, size: 20 },
    center: { child: center },
  });
  assert.equal(top.height, 20);
  assert.equal(slots.center.y, 20);
  assert.equal(center.height, 100);
});

test('window z-order, focus, minimize, maximize, restore', () => {
  const wm = new WindowManager({ workArea: new Rect(0, 0, 640, 456) });
  const a = wm.createWindow({ title: 'A', x: 10, y: 10, width: 200, height: 150 });
  const b = wm.createWindow({ title: 'B', x: 50, y: 50, width: 200, height: 150 });
  assert.equal(wm.activeWindow, b);
  assert.equal(wm.windowAt(60, 60), b);
  wm.focusWindow(a);
  assert.equal(wm.activeWindow, a);
  assert.equal(wm.zOrder().at(-1), a);
  wm.minimizeWindow(a);
  assert.equal(a.visible, false);
  assert.equal(wm.activeWindow, b);
  wm.restoreWindow(a);
  assert.equal(a.visible, true);
  assert.equal(wm.activeWindow, a);
  wm.maximizeWindow(a);
  assert.equal(a.width, 640);
  assert.equal(a.height, 456);
  a.restore();
  assert.equal(a.width, 200);
  wm.cycleWindows(1);
  assert.notEqual(wm.activeWindow, a);
});

test('window drag by title bar moves, clamps to work area', () => {
  const { desktop, win } = makeDesktop();
  desktop.enqueueMouseDown(win.x + 40, win.y + 8);
  desktop.enqueueMouseMove(win.x + 90, win.y + 48);
  desktop.enqueueMouseUp(win.x + 90, win.y + 48);
  desktop.pump();
  assert.equal(win.x, 130);
  assert.equal(win.y, 100);
  // drag far off-screen: title stays reachable
  desktop.enqueueMouseDown(win.x + 40, win.y + 8);
  desktop.enqueueMouseMove(5000, 5000);
  desktop.enqueueMouseUp(5000, 5000);
  desktop.pump();
  assert.ok(win.y <= desktop.workArea.bottom - 18);
  assert.ok(win.x <= desktop.workArea.right - 48);
});

test('window resize from corner and edge respects minimum', () => {
  const { desktop, win } = makeDesktop();
  const cornerX = win.x + win.width - 2;
  const cornerY = win.y + win.height - 2;
  assert.equal(win.hitTest(cornerX, cornerY).zone, 'resize-se');
  desktop.enqueueMouseDown(cornerX, cornerY);
  desktop.enqueueMouseMove(cornerX + 60, cornerY + 40);
  desktop.enqueueMouseUp(cornerX + 60, cornerY + 40);
  desktop.pump();
  assert.equal(win.width, 420);
  assert.equal(win.height, 300);
  desktop.enqueueMouseDown(win.x + win.width - 2, win.y + 100);
  desktop.enqueueMouseMove(win.x - 500, win.y + 100);
  desktop.enqueueMouseUp(win.x - 500, win.y + 100);
  desktop.pump();
  assert.equal(win.width, win.minWidth);
});

test('title buttons close/minimize/maximize via mouse', () => {
  const { desktop, win } = makeDesktop();
  const buttons = win.buttonRects();
  desktop.enqueueClick(buttons.minimize.centerX, buttons.minimize.centerY);
  desktop.pump();
  assert.equal(win.isMinimized, true);
  // taskbar click restores
  const taskButton = desktop.taskbarButtons()[0];
  desktop.enqueueClick(taskButton.rect.centerX, taskButton.rect.centerY);
  desktop.pump();
  assert.equal(win.isMinimized, false);
  const max = win.buttonRects().maximize;
  desktop.enqueueClick(max.centerX, max.centerY);
  desktop.pump();
  assert.equal(win.isMaximized, true);
  const close = win.buttonRects().close;
  desktop.enqueueClick(close.centerX, close.centerY);
  desktop.pump();
  assert.equal(desktop.windowManager.count, 0);
});

test('desktop event loop: click button inside window', () => {
  const { desktop, win } = makeDesktop();
  let clicks = 0;
  const button = win.addWidget(new Button('Sata', {
    x: 20, y: 20, width: 100, height: 26, onClick: () => clicks++,
  }));
  const content = win.contentRect();
  desktop.enqueueClick(content.x + 30, content.y + 30);
  desktop.pump();
  assert.equal(clicks, 1);
  assert.equal(win.focusedWidget, button);
});

test('keyboard: Tab cycles focus, typing goes to textbox, Alt+Tab windows', () => {
  const { desktop, win } = makeDesktop();
  const box = win.addWidget(new TextBox({ x: 10, y: 10, width: 160, height: 22, label: 'Name' }));
  const button = win.addWidget(new Button('Go', { x: 10, y: 44, width: 80, height: 24 }));
  const other = desktop.createWindow({ title: 'Other', x: 200, y: 120, width: 220, height: 160 });
  desktop.windowManager.focusWindow(win);
  win.focusWidget(box);
  desktop.enqueueText('sata');
  desktop.pump();
  assert.equal(box.text, 'sata');
  desktop.enqueueKey('Tab');
  desktop.pump();
  assert.equal(win.focusedWidget, button);
  desktop.enqueueKey('Tab', { shiftKey: true });
  desktop.pump();
  assert.equal(win.focusedWidget, box);
  desktop.enqueueKey('Tab', { altKey: true });
  desktop.pump();
  assert.equal(desktop.activeWindow, other);
});

test('accessibility: focus order, tree, audit, descriptions', () => {
  const win = new Window({ title: 'Form', width: 320, height: 220 });
  const second = win.addWidget(new Button('Second', { tabIndex: 2 }));
  const first = win.addWidget(new Button('First', { tabIndex: 1 }));
  const check = win.addWidget(new Checkbox('Cute', { checked: true }));
  win.addWidget(new Label('hello'));
  const order = focusOrder(win.widgets);
  assert.deepEqual(order, [first, second, check]);
  const tree = accessibilityTree(win);
  assert.equal(tree.role, 'window');
  assert.equal(tree.children.length, 4);
  assert.match(tree.description, /focusable/);
  assert.match(check.describe(), /checked/);
  const audit = auditAccessibility(win, 'temple');
  assert.equal(audit.ok, true);
  const bad = new Window({ title: '' });
  bad.addWidget(new Button('', {}));
  assert.equal(auditAccessibility(bad).ok, false);
});

test('panel contains children and forwards clicks', () => {
  const panel = new Panel({ x: 10, y: 10, width: 200, height: 120, title: 'Group' });
  let clicks = 0;
  const inner = panel.add(new Button('In', {
    x: 10, y: 30, width: 70, height: 22, onClick: () => clicks++,
  }));
  assert.equal(panel.hitChild(20, 45), inner);
  panel.handleMouse(mouseDown(20, 45), { x: 20, y: 45 });
  panel.handleMouse(mouseUp(20, 45), { x: 20, y: 45 });
  assert.equal(clicks, 1);
});

test('render: desktop pixels for bg, window, taskbar, cursor', () => {
  const { desktop, win } = makeDesktop();
  win.addWidget(new Button('OK', { x: 16, y: 16, width: 90, height: 26 }));
  win.addWidget(new ProgressBar({ x: 16, y: 56, width: 180, height: 18, value: 60 }));
  desktop.mouse.x = 500;
  desktop.mouse.y = 400;
  const fb = desktop.render();
  const colors = getTheme('temple').colors;
  assert.equal(fb.getPixel(2, 2), colors.desktop);
  assert.equal(fb.getPixel(win.x + 220, win.y + 8), colors.titleActive);
  assert.equal(fb.getPixel(10, desktop.height - 10), colors.button); // start button
  assert.ok(fb.countColor(colors.progress) > 500);
  assert.ok(fb.countColor(colors.windowBg) > 1000);
  // cursor outline pixel at its origin
  assert.equal(fb.getPixel(500, 400), colors.cursorOutline);
  const checksum1 = fb.checksum();
  desktop.setTheme('dark');
  desktop.render();
  assert.notEqual(fb.checksum(), checksum1);
  assert.equal(desktop.frame().processed, 0);
  assert.ok(desktop.frameCount >= 3);
});

test('overlapping windows: top window occludes lower in render and hit', () => {
  const desktop = new Desktop();
  const lower = desktop.createWindow({ title: 'Lower', x: 40, y: 40, width: 240, height: 180 });
  const upper = desktop.createWindow({ title: 'Upper', x: 100, y: 90, width: 240, height: 180 });
  const fb = desktop.render();
  const colors = getTheme('temple').colors;
  assert.equal(desktop.hitTest(150, 120).window, upper);
  assert.equal(fb.getPixel(200, upper.y + 8), colors.titleActive);
  assert.equal(fb.getPixel(220, lower.y + 8), colors.titleInactive);
  desktop.windowManager.focusWindow(lower);
  assert.equal(desktop.hitTest(150, 120).window, lower);
});

test('tile and cascade arrange windows inside work area', () => {
  const wm = new WindowManager({ workArea: new Rect(0, 0, 640, 456) });
  for (let i = 0; i < 4; i++) wm.createWindow({ title: `W${i}` });
  wm.tileWindows();
  for (const win of wm.windows) {
    assert.ok(win.x >= 0 && win.y >= 0);
    assert.ok(win.x + win.width <= 640);
    assert.ok(win.y + win.height <= 456);
  }
  wm.cascadeWindows();
  assert.ok(wm.windows[1].x > wm.windows[0].x);
});
