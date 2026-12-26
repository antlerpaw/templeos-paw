// TempleOS-paw browser runtime entry point. createBrowserOS wires
// the framebuffer, input, beeper, VFS, boot sequence, desktop shell
// and (optionally) a real canvas into one object with a tick loop.
// Everything is injectable, so the same assembly runs headless in
// Node tests and live in play/desktop.html.

import { Framebuffer, SCREEN_HEIGHT, SCREEN_WIDTH } from './framebuffer.mjs';
import { InputSystem, EVENT } from './input.mjs';
import { Beeper } from './audio.mjs';
import { VirtualFileSystem } from './vfs.mjs';
import { BootSequence, standardBootChecks } from './boot.mjs';
import { DesktopShell } from './shell.mjs';
import { CanvasAdapter } from './canvas-adapter.mjs';
import { COLOR } from './palette.mjs';

export * from './palette.mjs';
export * from './geometry.mjs';
export * from './font8x8.mjs';
export * from './framebuffer.mjs';
export * from './input.mjs';
export * from './audio.mjs';
export * from './vfs.mjs';
export * from './boot.mjs';
export * from './apps.mjs';
export * from './shell.mjs';
export * from './canvas-adapter.mjs';

export const OS_NAME = 'TempleOS-paw';
export const OS_VERSION = '3.0.0-browser';

export class BrowserOS {
  constructor(options = {}) {
    this.framebuffer = options.framebuffer
      || new Framebuffer(SCREEN_WIDTH, SCREEN_HEIGHT);
    this.input = options.input || new InputSystem({
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT,
      now: options.nowMs,
    });
    this.beeper = options.beeper || new Beeper({
      context: options.audioContext || null,
      volume: options.volume ?? 0.22,
    });
    this.vfs = options.vfs || new VirtualFileSystem({
      storage: options.storage,
      key: options.storageKey,
      quotaBytes: options.quotaBytes,
    });
    this.context = {
      vfs: this.vfs,
      beeper: this.beeper,
      input: this.input,
      framebuffer: this.framebuffer,
      os: this,
    };
    this.shell = options.shell || new DesktopShell(this.context, {
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT,
    });
    this.boot = options.boot || new BootSequence({
      durationMs: options.bootDurationMs ?? 2600,
      checks: standardBootChecks({
        framebuffer: this.framebuffer,
        vfs: this.vfs,
        beeper: this.beeper,
        input: this.input,
      }),
      onDone: () => this.onBootDone(),
    });
    this.adapter = null;
    this.state = options.skipBoot ? 'desktop' : 'boot';
    this.startedAt = null;
    this.lastTickAt = 0;
    this.tickCount = 0;
    this.autosaveIntervalMs = options.autosaveIntervalMs ?? 5000;
    this.lastAutosaveAt = 0;
    this.welcomed = false;
    if (this.state === 'desktop') this.onBootDone();
  }

  onBootDone() {
    this.state = 'desktop';
    if (!this.welcomed) {
      this.welcomed = true;
      if (this.shell.windows.length === 0) {
        this.shell.openApp('terminal');
      }
      const usage = this.vfs.usage();
      this.shell.toast(
        `Welcome. ${usage.files} files, ${usage.percentUsed}% of temple storage used.`,
      );
      this.beeper.uiSound('boot');
    }
  }

  attachCanvas(canvas, options = {}) {
    this.adapter = new CanvasAdapter({
      framebuffer: this.framebuffer,
      input: this.input,
      devicePixelRatio: options.devicePixelRatio
        ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
      requestFrame: options.requestFrame
        || (typeof requestAnimationFrame !== 'undefined'
          ? (cb) => requestAnimationFrame(cb)
          : undefined),
      cancelFrame: options.cancelFrame
        || (typeof cancelAnimationFrame !== 'undefined'
          ? (id) => cancelAnimationFrame(id)
          : undefined),
      onFrame: (now) => this.tick(now),
      onFirstGesture: () => this.unlockAudio(),
    });
    this.adapter.attach(canvas);
    if (options.keyboardTarget) this.adapter.bindKeyboard(options.keyboardTarget);
    if (options.resizeTarget && options.resizeTarget.addEventListener) {
      const onResize = () => {
        const width = canvas.clientWidth || SCREEN_WIDTH;
        const height = canvas.clientHeight || SCREEN_HEIGHT;
        this.adapter.resize(width, height);
      };
      options.resizeTarget.addEventListener('resize', onResize);
      onResize();
    }
    return this.adapter;
  }

  async unlockAudio() {
    if (!this.beeper.available
      && typeof window !== 'undefined'
      && (window.AudioContext || window.webkitAudioContext)) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      this.beeper.attachContext(new Ctor());
    }
    return this.beeper.unlock();
  }

  start(now = Date.now()) {
    this.startedAt = now;
    if (this.state === 'boot') this.boot.start(now);
    if (this.adapter) this.adapter.start();
    return this;
  }

  stop() {
    if (this.adapter) this.adapter.stop();
    this.flush();
  }

  flush() {
    if (this.vfs.dirty) {
      try {
        return this.vfs.save();
      } catch {
        return 0;
      }
    }
    return 0;
  }

  // One OS frame: poll input generators, dispatch queued events to
  // boot or shell, advance the boot machine, render, autosave.
  tick(now = Date.now()) {
    this.tickCount += 1;
    this.lastTickAt = now;
    if (this.startedAt === null) this.start(now);
    this.input.poll(now);
    this.dispatchInput(now);
    if (this.state === 'boot') {
      this.boot.tick(now);
    }
    this.render();
    if (now - this.lastAutosaveAt >= this.autosaveIntervalMs) {
      this.lastAutosaveAt = now;
      this.flush();
    }
    return this.state;
  }

  dispatchInput(now = Date.now()) {
    let handled = 0;
    this.input.queue.drain((event) => {
      if (this.state === 'boot') {
        if (event.type === EVENT.KEY_DOWN
          || event.type === EVENT.MOUSE_DOWN
          || event.type === EVENT.TAP) {
          this.boot.skip(now);
          handled += 1;
        }
        return;
      }
      if (this.shell.handleEvent(event)) handled += 1;
    });
    return handled;
  }

  render() {
    const fb = this.framebuffer;
    if (this.state === 'boot') {
      this.boot.render(fb);
    } else {
      this.shell.render(fb);
      const pointer = this.input.pointer;
      const kind = this.shell.cursorKindAt(pointer.x, pointer.y);
      this.shell.renderCursor(fb, pointer, { hand: kind === 'hand' });
    }
    return fb;
  }

  // Convenience for the HTML page and for tests that want to drive
  // the OS with high-level actions instead of raw events.
  openApp(appId, options) {
    if (this.state === 'boot') this.boot.skip(this.lastTickAt);
    return this.shell.openApp(appId, options);
  }

  typeText(text) {
    for (const ch of String(text)) {
      this.input.feedKeyDown({ key: ch, code: '' });
      this.input.feedKeyUp({ key: ch, code: '' });
    }
    this.tick(this.lastTickAt + 16);
  }

  pressKey(code, key) {
    this.input.feedKeyDown({ code, key: key ?? code });
    this.input.feedKeyUp({ code, key: key ?? code });
    this.tick(this.lastTickAt + 16);
  }

  click(x, y, options = {}) {
    const at = options.time ?? this.lastTickAt + 16;
    this.input.feedMouseMove(x, y, at);
    this.input.feedMouseDown(x, y, options.button ?? 0, at);
    this.tick(at);
    this.input.feedMouseUp(x, y, options.button ?? 0, at + 40);
    this.tick(at + 40);
  }

  status() {
    return {
      name: OS_NAME,
      version: OS_VERSION,
      state: this.state,
      ticks: this.tickCount,
      windows: this.shell.windows.map((win) => ({
        id: win.id,
        app: win.app.id,
        title: win.title,
        minimized: win.minimized,
        focused: win.focused,
      })),
      focusedApp: this.shell.focusedWindow
        ? this.shell.focusedWindow.app.id
        : null,
      storage: this.vfs.usage(),
      audioAvailable: this.beeper.available,
      bootProgress: this.boot.progress,
    };
  }
}

export function createBrowserOS(options = {}) {
  return new BrowserOS(options);
}

// Boot a full OS onto a canvas element. Used by play/desktop.html;
// returns the OS so the page can expose it for debugging.
export function bootOnCanvas(canvas, options = {}) {
  const os = createBrowserOS(options);
  os.attachCanvas(canvas, {
    keyboardTarget: options.keyboardTarget
      ?? (typeof window !== 'undefined' ? window : null),
    resizeTarget: options.resizeTarget
      ?? (typeof window !== 'undefined' ? window : null),
  });
  os.start();
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => os.flush());
  }
  return os;
}

