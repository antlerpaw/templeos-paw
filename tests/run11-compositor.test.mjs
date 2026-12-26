import test from "node:test";
import assert from "node:assert/strict";
import {
  Rect, Region, Color, Gradient, TEMPLE_PALETTE, nearestPaletteIndex,
  Framebuffer, drawText, measureText, boxBlur, gaussianBlur, ShadowCache,
  frostedGlass, Easing, cubicBezier, Spring, Tween, Animator, KeyframeTrack,
  Buffer, Surface, makeSolidSurface, Window, WindowState, SnapZone, HitZone,
  detectSnapZone, Seat, PointerButton, KeyBinding, GestureRecognizer,
  FrameScheduler, Compositor, Clipboard, TaskbarModel, DockModel,
  createDemoScene,
} from "../src/compositor/index.mjs";

function makeComp(options = {}) {
  return new Compositor({ width: 1024, height: 768, animations: false, ...options });
}

test("geometry rect intersection union subtract", () => {
  const a = new Rect(0, 0, 100, 80);
  const b = new Rect(50, 40, 100, 80);
  assert.deepEqual(a.intersection(b).toJSON(), { x: 50, y: 40, width: 50, height: 40 });
  assert.deepEqual(a.union(b).toJSON(), { x: 0, y: 0, width: 150, height: 120 });
  const pieces = a.subtract(new Rect(25, 25, 50, 30));
  assert.equal(pieces.reduce((sum, r) => sum + r.area(), 0), a.area() - 1500);
  assert.ok(a.containsPoint(99, 79));
  assert.ok(!a.containsPoint(100, 79));
});

test("region coalesces and subtracts without double counting", () => {
  const region = new Region();
  region.add(new Rect(0, 0, 50, 50));
  region.add(new Rect(25, 0, 50, 50));
  assert.equal(region.area(), 75 * 50);
  region.subtract(new Rect(0, 0, 25, 50));
  assert.equal(region.area(), 50 * 50);
  assert.ok(region.containsPoint(60, 10));
  assert.ok(!region.containsPoint(10, 10));
});

test("color parse hsl premultiply and over blending", () => {
  assert.equal(Color.parse("#ff8000").g, 128);
  assert.equal(Color.parse("rgb(10,20,30)").b, 30);
  const red = Color.fromHSL(0, 1, 0.5);
  assert.deepEqual([red.r, red.g, red.b], [255, 0, 0]);
  const half = new Color(255, 0, 0, 128).premultiplied();
  assert.equal(half.r, 128);
  assert.equal(half.unpremultiplied().r, 255);
  const over = new Color(255, 255, 255, 128).over(new Color(0, 0, 0, 255));
  assert.ok(Math.abs(over.r - 128) <= 1);
  assert.equal(over.a, 255);
});

test("gradient sampling and temple palette nearest", () => {
  const gradient = new Gradient([
    { at: 0, color: new Color(0, 0, 0) },
    { at: 1, color: new Color(255, 255, 255) },
  ]);
  assert.equal(gradient.sample(0.5).r, 128);
  assert.equal(nearestPaletteIndex(new Color(250, 250, 250)), 15);
  assert.equal(nearestPaletteIndex(new Color(5, 5, 5)), 0);
  assert.equal(TEMPLE_PALETTE.length, 16);
});

test("framebuffer fill blend pixel counters and clip", () => {
  const fb = new Framebuffer(40, 30);
  fb.clear(new Color(0, 0, 0, 255));
  fb.resetCounters();
  fb.blendRect(new Rect(5, 5, 10, 10), new Color(255, 255, 255, 128));
  const pixel = fb.getPixel(7, 7);
  assert.ok(Math.abs(pixel.r - 128) <= 1);
  assert.equal(fb.counters().blended, 100);
  fb.pushClip(new Rect(0, 0, 8, 8));
  assert.equal(fb.fillRect(new Rect(0, 0, 40, 30), new Color(255, 0, 0)), 64);
  fb.popClip();
  assert.equal(fb.getPixel(20, 20).r, 0);
});

test("framebuffer blit scaling rounded rect line circle text", () => {
  const src = new Framebuffer(4, 4);
  src.clear(new Color(0, 200, 0, 255));
  const fb = new Framebuffer(80, 60);
  fb.clear(new Color(0, 0, 0, 255));
  assert.equal(fb.blit(src, 10, 10, null, { scaleX: 4 }), 256);
  assert.equal(fb.getPixel(12, 12).g, 200);
  fb.fillRoundedRect(new Rect(40, 10, 30, 24), 8, new Color(255, 0, 0, 255));
  assert.equal(fb.getPixel(55, 22).r, 255);
  assert.equal(fb.getPixel(40, 10).r, 0);
  fb.drawLine(0, 55, 79, 55, new Color(255, 255, 0), 1);
  assert.equal(fb.getPixel(40, 55).g, 255);
  assert.ok(measureText("HELLO", 1).width > 20);
  assert.ok(drawText(fb, 2, 36, "OS2", new Color(255, 255, 255), 1) > 20);
});

test("framebuffer PPM roundtrip and region crop", () => {
  const fb = new Framebuffer(6, 4);
  fb.clear(new Color(12, 34, 56, 255));
  fb.setPixel(2, 1, new Color(200, 100, 50, 255));
  const ppm = fb.toPPM();
  assert.equal(new TextDecoder().decode(ppm.subarray(0, 2)), "P6");
  const back = Framebuffer.fromPPM(ppm);
  assert.equal(back.width, 6);
  assert.equal(back.getPixel(2, 1).r, 200);
  assert.equal(fb.crop(new Rect(1, 1, 3, 2)).width, 3);
  assert.ok(fb.toPPMAscii().startsWith("P3"));
});

test("box and gaussian blur spread an edge, shadow cache hits", () => {
  const fb = new Framebuffer(31, 31);
  fb.clear(new Color(0, 0, 0, 255));
  fb.fillRect(new Rect(15, 0, 16, 31), new Color(255, 255, 255, 255));
  const blurred = boxBlur(fb, 3, 2);
  const edge = blurred.getPixel(14, 15).r;
  assert.ok(edge > 10 && edge < 245);
  const gauss = gaussianBlur(fb, 2);
  assert.ok(gauss.getPixel(14, 15).r > 0);
  const cache = new ShadowCache(4);
  const first = cache.get(100, 80, { radius: 12 });
  const second = cache.get(100, 80, { radius: 12 });
  assert.equal(first, second);
  assert.equal(cache.stats().hits, 1);
  assert.ok(first.width > 100);
});

test("frosted glass blurs backdrop and tints", () => {
  const fb = new Framebuffer(80, 60);
  fb.clear(new Color(0, 0, 200, 255));
  fb.fillRect(new Rect(40, 0, 40, 60), new Color(200, 0, 0, 255));
  const before = fb.getPixel(39, 30).r;
  assert.ok(frostedGlass(fb, new Rect(10, 10, 60, 40), { radius: 5 }) > 0);
  assert.notEqual(fb.getPixel(39, 30).r, before);
});

test("easing endpoints bezier keyframes tween", () => {
  for (const name of ["linear", "easeOutCubic", "easeInOutQuad", "smoothstep"]) {
    assert.equal(Easing[name](0), 0);
    assert.ok(Math.abs(Easing[name](1) - 1) < 1e-9);
  }
  const bezier = cubicBezier(0.25, 0.1, 0.25, 1);
  assert.ok(bezier(0.5) > 0.5 && bezier(0.5) < 0.95);
  const track = new KeyframeTrack([
    { at: 0, value: 0 }, { at: 0.5, value: 100 }, { at: 1, value: 40 },
  ]);
  assert.equal(track.sample(0.25), 50);
  let seen = 0;
  const tween = new Tween({ from: 0, to: 10, durationMs: 100, onUpdate: (v) => { seen = v; } });
  tween.start();
  tween.step(100);
  assert.equal(seen, 10);
  assert.ok(tween.finished);
});

test("spring settles and animator drives tweens", () => {
  const spring = new Spring({ value: 0, target: 100, stiffness: 170, damping: 26 });
  for (let i = 0; i < 240 && !spring.isAtRest(); i++) spring.step(1 / 60);
  assert.ok(spring.isAtRest());
  assert.equal(spring.value, 100);
  const animator = new Animator();
  let value = 0;
  animator.tween({ from: 0, to: 5, durationMs: 50, onUpdate: (v) => { value = v; } });
  animator.stepUntilIdle(1000, 16);
  assert.equal(value, 5);
  assert.ok(!animator.hasActive());
});

test("surface attach commit damage and buffer release", () => {
  const surface = new Surface();
  const first = new Buffer(20, 10);
  first.framebuffer.clear(new Color(255, 0, 0));
  surface.attach(first);
  surface.damageRect(new Rect(0, 0, 5, 5));
  surface.commit(10);
  assert.ok(surface.mapped);
  assert.equal(surface.takeDamage().area(), 25);
  const second = new Buffer(30, 12);
  surface.attach(second);
  surface.commit(20);
  assert.ok(first.released);
  assert.deepEqual(surface.size(), { width: 30, height: 12 });
});

test("surface subsurface flatten hit test and input region", () => {
  const parent = makeSolidSurface(100, 80, new Color(0, 0, 255));
  const child = makeSolidSurface(30, 20, new Color(255, 0, 0));
  parent.addChild(child, 10, 12);
  assert.equal(parent.flatten(0, 0).length, 2);
  const hit = parent.hitTest(15, 15, 0, 0);
  assert.equal(hit.surface, child);
  child.setInputRegion(new Region([new Rect(0, 0, 5, 5)]));
  child.commit();
  assert.equal(parent.hitTest(25, 25, 0, 0).surface, parent);
});

test("window decorations hit zones buttons titlebar client resize", () => {
  const win = new Window({ x: 100, y: 100, width: 400, height: 300, title: "T" });
  const buttons = win.buttonRects();
  assert.equal(win.hitTest(buttons.close.centerX, buttons.close.centerY), HitZone.CLOSE);
  assert.equal(win.hitTest(buttons.minimize.centerX, buttons.minimize.centerY), HitZone.MINIMIZE);
  assert.equal(win.hitTest(150, 115), HitZone.TITLEBAR);
  assert.equal(win.hitTest(200, 220), HitZone.CLIENT);
  assert.equal(win.hitTest(498, 398), HitZone.RESIZE_SE);
  assert.equal(win.hitTest(20, 20), HitZone.NONE);
  assert.equal(win.cursorForZone(HitZone.RESIZE_SE), "nwse-resize");
});

test("window minimize maximize fullscreen snap restore", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "A", x: 100, y: 80, width: 400, height: 300 });
  comp.maximizeWindow(win);
  assert.equal(win.state, WindowState.MAXIMIZED);
  assert.equal(win.width, comp.workArea().width);
  comp.restoreWindow(win);
  assert.equal(win.width, 400);
  comp.snapWindow(win, SnapZone.LEFT);
  assert.equal(win.width, Math.floor(comp.workArea().width / 2));
  comp.restoreWindow(win);
  comp.minimizeWindow(win);
  assert.ok(win.isMinimized());
  assert.equal(comp.visibleWindows().length, 0);
  comp.restoreWindow(win);
  assert.ok(!win.isMinimized());
  comp.fullscreenWindow(win);
  assert.equal(win.height, comp.height);
  comp.restoreWindow(win);
  assert.equal(detectSnapZone({ x: 2, y: 300 }, comp.workArea()), SnapZone.LEFT);
});

test("stacking focus raise focusNext directional", () => {
  const comp = makeComp();
  const a = comp.createWindow({ title: "A", x: 50, y: 50, width: 300, height: 220 });
  const b = comp.createWindow({ title: "B", x: 450, y: 50, width: 300, height: 220 });
  assert.equal(comp.focusedWindow(), b);
  comp.focusWindow(a);
  assert.equal(comp.stackingOrder().at(-1), a);
  assert.equal(comp.focusNext(1), b);
  comp.focusWindow(a);
  assert.equal(comp.focusByDirection("right"), b);
  assert.ok(comp.focusHistory.length >= 2);
});

test("workspaces switch move sticky remembered focus", () => {
  const comp = makeComp();
  const a = comp.createWindow({ title: "A", x: 50, y: 50 });
  const b = comp.createWindow({ title: "B", x: 120, y: 90 });
  comp.moveWindowToWorkspace(b, 2);
  assert.equal(comp.visibleWindows().length, 1);
  comp.switchWorkspace(2);
  assert.equal(comp.visibleWindows()[0], b);
  assert.equal(comp.focusedWindow(), b);
  comp.switchWorkspace(0);
  assert.equal(comp.focusedWindow(), a);
  a.sticky = true;
  comp.switchWorkspace(1);
  assert.ok(comp.visibleWindows().includes(a));
});

test("tiling master-stack grid columns spiral cascade", () => {
  const comp = makeComp();
  const wins = [0, 1, 2, 3].map((i) => comp.createWindow({ title: `W${i}`, x: 40 + i * 20, y: 40 }));
  const rects = comp.tileWindows("master-stack");
  assert.equal(rects.length, 4);
  assert.ok(rects[0].width > rects[1].width);
  assert.equal(comp.tileWindows("grid").length, 4);
  assert.equal(comp.tileWindows("columns", { columns: 2 }).length, 4);
  assert.equal(comp.tileWindows("spiral").length, 4);
  assert.equal(comp.tileWindows("cascade").length, 4);
  for (const win of wins) assert.ok(win.width >= win.minWidth);
});

test("pointer drag moves window and resize grab resizes", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Drag", x: 100, y: 100, width: 400, height: 300 });
  comp.pointerMotion(150, 115, 0);
  comp.pointerButton(PointerButton.LEFT, true, 10);
  assert.ok(comp.seat.pointerGrab);
  comp.pointerMotion(210, 175, 20);
  comp.pointerButton(PointerButton.LEFT, false, 30);
  assert.equal(win.x, 160);
  assert.equal(win.y, 160);
  comp.pointerMotion(win.x + win.width - 2, win.y + win.height - 2, 40);
  comp.pointerButton(PointerButton.LEFT, true, 50);
  comp.pointerMotion(win.x + win.width + 48, win.y + win.height + 38, 60);
  comp.pointerButton(PointerButton.LEFT, false, 70);
  assert.equal(win.width, 450);
  assert.equal(win.height, 340);
});

test("pointer click close minimize maximize buttons", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Buttons", x: 100, y: 100, width: 400, height: 300 });
  const min = win.buttonRects().minimize;
  comp.pointerMotion(min.centerX, min.centerY, 0);
  comp.pointerButton(PointerButton.LEFT, true, 10);
  comp.pointerButton(PointerButton.LEFT, false, 20);
  assert.ok(win.isMinimized());
  comp.restoreWindow(win);
  const max = win.buttonRects().maximize;
  comp.pointerMotion(max.centerX, max.centerY, 30);
  comp.pointerButton(PointerButton.LEFT, true, 40);
  comp.pointerButton(PointerButton.LEFT, false, 50);
  assert.ok(win.isMaximized());
  comp.restoreWindow(win);
  const close = win.buttonRects().close;
  comp.pointerMotion(close.centerX, close.centerY, 60);
  comp.pointerButton(PointerButton.LEFT, true, 70);
  comp.pointerButton(PointerButton.LEFT, false, 80);
  assert.equal(comp.windows.length, 0);
});

test("seat grabs double click modifiers keybinding gesture", () => {
  const seat = new Seat();
  seat.pointerMotion(10, 10, 0);
  seat.pointerButton(PointerButton.LEFT, true, 10);
  seat.pointerButton(PointerButton.LEFT, false, 20);
  const second = seat.pointerButton(PointerButton.LEFT, true, 120);
  assert.equal(second.clickCount, 2);
  seat.keyEvent("Super_L", true, 130);
  const event = seat.keyEvent("Left", true, 140);
  assert.ok(new KeyBinding("super+Left", () => {}).matches(event));
  const gestures = new GestureRecognizer();
  gestures.touchDown(1, 0, 100, 0);
  const swipe = gestures.touchUp(1, 120, 105, 200);
  assert.equal(swipe.direction, "right");
});

test("keyboard routing super snap and workspace keys", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Keys", x: 200, y: 120, width: 400, height: 300 });
  comp.keyEvent("Super_L", true, 0);
  const event = comp.keyEvent("Left", true, 10);
  assert.equal(event.handledByBinding, "super+Left");
  assert.equal(win.snapZone, SnapZone.LEFT);
  comp.keyEvent("Left", false, 20);
  comp.keyEvent("2", true, 30);
  assert.equal(comp.activeWorkspaceId, 1);
  comp.keyEvent("Super_L", false, 40);
});

test("vsync scheduler waits, renders, counts dropped", () => {
  const scheduler = new FrameScheduler({ refreshHz: 60 });
  scheduler.requestFrame();
  assert.equal(scheduler.tick(8).rendered, false);
  assert.equal(scheduler.tick(17).rendered, true);
  scheduler.requestFrame();
  const late = scheduler.tick(17 + 100);
  assert.equal(late.rendered, true);
  assert.ok(scheduler.stats().droppedFrames >= 1);
  assert.equal(scheduler.runFrames(5), 5);
});

test("clipboard mime offers history primary selection", () => {
  const clipboard = new Clipboard();
  clipboard.setText("hello paw");
  clipboard.setText("second");
  assert.equal(clipboard.getText(), "second");
  assert.deepEqual(clipboard.history, ["second", "hello paw"]);
  assert.ok(clipboard.pasteFromHistory(1));
  assert.equal(clipboard.getText(), "hello paw");
  clipboard.set(new Uint8Array([1, 2]), { mime: "image/png" });
  assert.ok(clipboard.has("image/png"));
  const comp = makeComp();
  comp.setClipboardText("from compositor");
  comp.setPrimarySelection("selected");
  assert.equal(comp.getClipboardText(), "from compositor");
  assert.equal(comp.primarySelection.getText(), "selected");
});

test("taskbar and dock models layout hit magnification", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Term", appId: "terminal", x: 60, y: 60 });
  const taskbar = new TaskbarModel({ pinnedApps: ["terminal", "editor"] });
  const layout = taskbar.layout(comp.outputRect(), comp.windows, win.id, 4, 0);
  assert.ok(layout.entries.some((entry) => entry.kind === "workspace"));
  assert.ok(layout.entries.some((entry) => entry.kind === "clock"));
  const firstWindow = layout.entries.find((entry) => entry.windowId === win.id);
  const hit = taskbar.hitTest(
    firstWindow.rect.centerX, firstWindow.rect.centerY,
    comp.outputRect(), comp.windows, win.id, 4, 0,
  );
  assert.equal(hit.windowId, win.id);
  const dock = new DockModel({ apps: [{ appId: "a", title: "A" }, { appId: "b", title: "B" }] });
  const plain = dock.layout(comp.outputRect(), null, []);
  const magnified = dock.layout(
    comp.outputRect(),
    { x: plain.entries[0].rect.centerX, y: plain.entries[0].rect.centerY },
    [],
  );
  assert.ok(magnified.entries[0].scale > 1.4);
});

test("render dirty rect optimization pixel counter", () => {
  const comp = makeComp();
  comp.createWindow({ title: "Dirty", x: 100, y: 100, width: 360, height: 260 });
  const full = comp.render(0, { force: true });
  assert.equal(full.damageArea, full.fullArea);
  const idle = comp.render(16);
  assert.equal(idle.damageArea, 0);
  assert.equal(idle.pixelsTouched, 0);
  comp.invalidate(new Rect(200, 200, 20, 20));
  const partial = comp.render(32);
  assert.ok(partial.damageArea < partial.fullArea * 0.05);
  assert.ok(partial.savedPercent > 95);
  assert.ok(partial.pixelsTouched > 0);
  assert.ok(partial.pixelsTouched < full.pixelsTouched);
});

test("surface damage triggers partial repaint", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Damage", x: 100, y: 100, width: 360, height: 260 });
  comp.render(0, { force: true });
  comp.render(16);
  win.surface.buffer.framebuffer.fillRect(new Rect(10, 10, 30, 20), new Color(255, 0, 0));
  win.surface.damageRect(new Rect(10, 10, 30, 20));
  win.surface.commit(32);
  const stats = comp.render(32);
  assert.ok(stats.damageArea > 0);
  assert.ok(stats.damageArea < stats.fullArea * 0.2);
  const client = win.clientRect();
  assert.equal(comp.framebuffer.getPixel(client.x + 15, client.y + 15).r, 255);
});

test("temple 640x480 16-color dither mode and screenshot PPM", () => {
  const comp = makeComp({ width: 800, height: 600 });
  comp.createWindow({ title: "Temple", x: 80, y: 70, width: 420, height: 300 });
  comp.setTempleMode(true);
  const stats = comp.render(0, { force: true });
  assert.equal(stats.outputWidth, 640);
  assert.equal(stats.outputHeight, 480);
  const paletteKeys = new Set(TEMPLE_PALETTE.map((c) => `${c.r},${c.g},${c.b}`));
  for (let y = 0; y < 480; y += 37) {
    for (let x = 0; x < 640; x += 41) {
      const pixel = comp.outputFramebuffer.getPixel(x, y);
      assert.ok(paletteKeys.has(`${pixel.r},${pixel.g},${pixel.b}`));
    }
  }
  const ppm = comp.screenshotPPM();
  const header = new TextDecoder().decode(ppm.subarray(0, 15));
  assert.ok(header.startsWith("P6\n640 480\n255\n"));
  assert.equal(ppm.length, 15 + 640 * 480 * 3);
});

test("screenshot region, layer popup hit, overview", () => {
  const comp = makeComp();
  comp.createWindow({ title: "Base", x: 80, y: 80, width: 320, height: 240 });
  const popupSurface = makeSolidSurface(120, 70, new Color(255, 220, 120));
  comp.addPopup(popupSurface, 500, 200);
  assert.equal(comp.hitTest(540, 230).kind, "popup");
  assert.equal(comp.dismissPopups(), 1);
  const layer = makeSolidSurface(60, 60, new Color(120, 255, 160));
  comp.addLayerSurface(layer, 900, 80, "top");
  assert.equal(comp.hitTest(920, 100).kind, "layer");
  comp.toggleOverview();
  assert.equal(comp.overviewRects().length, 1);
  const ppm = comp.screenshotRegionPPM(new Rect(0, 0, 100, 50));
  assert.ok(new TextDecoder().decode(ppm.subarray(0, 13)).startsWith("P6\n100 50"));
});

test("open close animations and spring geometry finish", () => {
  const comp = new Compositor({ width: 900, height: 650, animations: true });
  const win = comp.createWindow({ title: "Anim", x: 80, y: 80, width: 340, height: 240 });
  assert.ok(comp.animator.hasActive());
  comp.finishAnimations();
  assert.equal(win.renderOpacity, 1);
  comp.animateGeometry(win, new Rect(220, 160, 420, 300));
  comp.finishAnimations();
  assert.equal(win.x, 220);
  assert.equal(win.width, 420);
  comp.closeWindow(win);
  comp.finishAnimations();
  assert.equal(comp.windows.length, 0);
});

test("demo scene renders windows taskbar dock", () => {
  const comp = createDemoScene({ width: 1000, height: 700 });
  assert.equal(comp.windows.length, 2);
  assert.ok(comp.dock);
  const stats = comp.render(16, { force: true });
  assert.equal(stats.windowsVisible, 2);
  assert.ok(stats.pixelsTouched > 1000);
  assert.ok(comp.screenshotPPM().length > 1000);
  assert.equal(comp.stats().windows, 2);
});

test("partial dirty repaint matches full repaint after move", () => {
  const comp = makeComp();
  const win = comp.createWindow({ title: "Move", x: 120, y: 110, width: 380, height: 270 });
  comp.createWindow({ title: "Under", x: 300, y: 220, width: 380, height: 270 });
  comp.focusWindow(win);
  comp.render(0, { force: true });
  const oldFrame = win.frameRect();
  win.moveTo(190, 170);
  comp.invalidate(oldFrame);
  comp.invalidateWindow(win);
  const partial = comp.render(16);
  assert.ok(partial.damageArea < partial.fullArea);
  const partialPixels = comp.framebuffer.clone();
  comp.render(32, { force: true });
  assert.equal(partialPixels.diffCount(comp.framebuffer), 0);
});
