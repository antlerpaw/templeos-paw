// Canvas adapter: presents the indexed framebuffer onto a real (or
// mock) canvas, translates DOM pointer/keyboard/touch events into
// framebuffer coordinates through the letterbox transform, and runs
// the animation loop with injected clock/rAF so Node tests can step
// frames manually.

import { buildRgbaLut } from './palette.mjs';
import { destinationToSource, letterbox } from './geometry.mjs';

export class CanvasAdapter {
  constructor(options = {}) {
    this.framebuffer = options.framebuffer;
    this.input = options.input;
    this.canvas = options.canvas || null;
    this.context2d = null;
    this.offscreen = options.offscreen || null;
    this.offscreenContext = null;
    this.imageData = null;
    this.rgbaBuffer = new Uint8ClampedArray(
      this.framebuffer.width * this.framebuffer.height * 4,
    );
    this.lut = buildRgbaLut();
    this.box = letterbox(
      this.framebuffer.width, this.framebuffer.height,
      this.framebuffer.width, this.framebuffer.height,
    );
    this.devicePixelRatio = options.devicePixelRatio ?? 1;
    this.integerScaling = options.integerScaling !== false;
    this.running = false;
    this.rafId = null;
    this.requestFrame = options.requestFrame
      || ((cb) => setTimeout(() => cb(Date.now()), 16));
    this.cancelFrame = options.cancelFrame || ((id) => clearTimeout(id));
    this.onFrame = options.onFrame || null;
    this.onFirstGesture = options.onFirstGesture || null;
    this.gestureSeen = false;
    this.frameCount = 0;
    this.lastFrameAt = 0;
    this.fps = 0;
    this.boundHandlers = [];
    this.createImageData = options.createImageData || null;
  }

  attach(canvas) {
    this.canvas = canvas;
    this.context2d = canvas.getContext ? canvas.getContext('2d') : null;
    if (this.context2d) this.context2d.imageSmoothingEnabled = false;
    this.resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
    this.bindEvents(canvas);
    return this;
  }

  // Size the backing store to the CSS box * DPR and recompute the
  // letterbox. The framebuffer itself never changes size: 640x480
  // forever, exactly as the temple demands.
  resize(cssWidth, cssHeight) {
    const width = Math.max(1, Math.floor(cssWidth) || this.framebuffer.width);
    const height = Math.max(1, Math.floor(cssHeight) || this.framebuffer.height);
    this.cssWidth = width;
    this.cssHeight = height;
    if (this.canvas) {
      this.canvas.width = Math.floor(width * this.devicePixelRatio);
      this.canvas.height = Math.floor(height * this.devicePixelRatio);
    }
    this.box = letterbox(
      this.framebuffer.width, this.framebuffer.height,
      width, height,
      { integerOnly: this.integerScaling },
    );
    this.framebuffer.markAllDirty();
    return this.box;
  }

  clientToFramebuffer(clientX, clientY, rect = null) {
    const bounds = rect || (this.canvas && this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect()
      : { left: 0, top: 0, width: this.cssWidth, height: this.cssHeight });
    const localX = clientX - bounds.left;
    const localY = clientY - bounds.top;
    const scaleX = this.cssWidth / Math.max(1, bounds.width);
    const scaleY = this.cssHeight / Math.max(1, bounds.height);
    return destinationToSource(
      this.box,
      this.framebuffer.width,
      this.framebuffer.height,
      localX * scaleX,
      localY * scaleY,
    );
  }

  noteGesture() {
    if (!this.gestureSeen) {
      this.gestureSeen = true;
      if (this.onFirstGesture) this.onFirstGesture();
    }
  }

  bindEvents(target) {
    if (!target || typeof target.addEventListener !== 'function') return 0;
    const on = (type, handler, options) => {
      target.addEventListener(type, handler, options);
      this.boundHandlers.push({ target, type, handler });
    };
    on('pointermove', (event) => {
      const point = this.clientToFramebuffer(event.clientX, event.clientY);
      if (point) this.input.feedMouseMove(point.x, point.y);
      else this.input.pointer.inside = false;
    });
    on('pointerdown', (event) => {
      this.noteGesture();
      if (target.setPointerCapture && event.pointerId !== undefined) {
        try { target.setPointerCapture(event.pointerId); } catch { /* noop */ }
      }
      const point = this.clientToFramebuffer(event.clientX, event.clientY);
      if (point) this.input.feedMouseDown(point.x, point.y, event.button || 0);
      if (event.preventDefault) event.preventDefault();
    });
    on('pointerup', (event) => {
      const point = this.clientToFramebuffer(event.clientX, event.clientY);
      const fallback = { x: this.input.pointer.x, y: this.input.pointer.y };
      const at = point || fallback;
      this.input.feedMouseUp(at.x, at.y, event.button || 0);
    });
    on('pointerleave', () => {
      this.input.pointer.inside = false;
    });
    on('wheel', (event) => {
      const point = this.clientToFramebuffer(event.clientX, event.clientY);
      if (point) this.input.feedWheel(point.x, point.y, event.deltaY);
      if (event.preventDefault) event.preventDefault();
    }, { passive: false });
    on('contextmenu', (event) => {
      if (event.preventDefault) event.preventDefault();
    });
    on('touchstart', (event) => {
      this.noteGesture();
      for (const touch of event.changedTouches || []) {
        const point = this.clientToFramebuffer(touch.clientX, touch.clientY);
        if (point) this.input.feedTouchStart(touch.identifier, point.x, point.y);
      }
      if (event.preventDefault) event.preventDefault();
    }, { passive: false });
    on('touchmove', (event) => {
      for (const touch of event.changedTouches || []) {
        const point = this.clientToFramebuffer(touch.clientX, touch.clientY);
        if (point) this.input.feedTouchMove(touch.identifier, point.x, point.y);
      }
      if (event.preventDefault) event.preventDefault();
    }, { passive: false });
    on('touchend', (event) => {
      for (const touch of event.changedTouches || []) {
        const point = this.clientToFramebuffer(touch.clientX, touch.clientY);
        const at = point || { x: this.input.pointer.x, y: this.input.pointer.y };
        this.input.feedTouchEnd(touch.identifier, at.x, at.y);
      }
      if (event.preventDefault) event.preventDefault();
    }, { passive: false });
    on('touchcancel', (event) => {
      for (const touch of event.changedTouches || []) {
        this.input.touch.cancel(touch.identifier);
      }
    });
    return this.boundHandlers.length;
  }

  bindKeyboard(target) {
    if (!target || typeof target.addEventListener !== 'function') return 0;
    const down = (event) => {
      this.noteGesture();
      this.input.feedKeyDown({
        code: event.code, key: event.key, repeat: event.repeat,
      });
      const swallow = ['Tab', 'Space', 'ArrowUp', 'ArrowDown',
        'ArrowLeft', 'ArrowRight', 'Backspace'];
      if (swallow.includes(event.code) && event.preventDefault) {
        event.preventDefault();
      }
    };
    const up = (event) => {
      this.input.feedKeyUp({ code: event.code, key: event.key });
    };
    const blur = () => this.input.blur();
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    target.addEventListener('blur', blur);
    this.boundHandlers.push(
      { target, type: 'keydown', handler: down },
      { target, type: 'keyup', handler: up },
      { target, type: 'blur', handler: blur },
    );
    return 3;
  }

  unbindAll() {
    for (const { target, type, handler } of this.boundHandlers) {
      if (target.removeEventListener) target.removeEventListener(type, handler);
    }
    const count = this.boundHandlers.length;
    this.boundHandlers = [];
    return count;
  }

  makeImageData(width, height) {
    if (this.createImageData) return this.createImageData(width, height);
    if (typeof ImageData !== 'undefined') return new ImageData(width, height);
    return {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    };
  }

  // Present dirty rectangles. With a real canvas we paint the full
  // frame into an offscreen 640x480 canvas via putImageData, then
  // drawImage it scaled into the letterbox; dirty rects still matter
  // because putImageData is limited to the union of what changed.
  present() {
    const dirty = this.framebuffer.takeDirtyRects();
    if (!this.context2d) {
      return { presented: false, dirtyRects: dirty, reason: 'no-context' };
    }
    const ctx = this.context2d;
    const dpr = this.devicePixelRatio;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.offscreen) {
      if (typeof document !== 'undefined' && document.createElement) {
        this.offscreen = document.createElement('canvas');
        this.offscreen.width = this.framebuffer.width;
        this.offscreen.height = this.framebuffer.height;
        this.offscreenContext = this.offscreen.getContext('2d');
      }
    }
    if (this.offscreenContext) {
      for (const rect of dirty) {
        const rgba = this.framebuffer.toRgba(rect, null, this.lut);
        const image = this.makeImageData(rgba.width, rgba.height);
        image.data.set(rgba.data);
        this.offscreenContext.putImageData(image, rect.x, rect.y);
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        this.offscreen,
        0, 0, this.framebuffer.width, this.framebuffer.height,
        this.box.x * dpr, this.box.y * dpr,
        this.box.width * dpr, this.box.height * dpr,
      );
    } else {
      // Fallback for mock contexts: one scaled ImageData blit.
      const rgba = this.framebuffer.toRgba(null, this.rgbaBuffer, this.lut);
      const image = this.makeImageData(rgba.width, rgba.height);
      image.data.set(rgba.data);
      ctx.putImageData(image, this.box.x * dpr, this.box.y * dpr);
    }
    this.framebuffer.frameNumber += 1;
    return { presented: true, dirtyRects: dirty };
  }

  start() {
    if (this.running) return false;
    this.running = true;
    const step = (now) => {
      if (!this.running) return;
      this.frame(now);
      this.rafId = this.requestFrame(step);
    };
    this.rafId = this.requestFrame(step);
    return true;
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) this.cancelFrame(this.rafId);
    this.rafId = null;
  }

  frame(now = Date.now()) {
    if (this.lastFrameAt > 0 && now > this.lastFrameAt) {
      const instant = 1000 / (now - this.lastFrameAt);
      this.fps = this.fps === 0 ? instant : this.fps * 0.9 + instant * 0.1;
    }
    this.lastFrameAt = now;
    this.frameCount += 1;
    if (this.onFrame) this.onFrame(now, this);
    return this.present();
  }

  stats() {
    return {
      frames: this.frameCount,
      fps: Math.round(this.fps * 10) / 10,
      box: { ...this.box },
      cssWidth: this.cssWidth,
      cssHeight: this.cssHeight,
    };
  }
}

// A recording mock canvas for headless tests: captures draw calls so
// present() can be verified without a browser.
export function createMockCanvas(width = 640, height = 480) {
  const calls = [];
  const context = {
    imageSmoothingEnabled: true,
    fillStyle: '#000',
    calls,
    fillRect(x, y, w, h) {
      calls.push({ kind: 'fillRect', x, y, width: w, height: h, style: this.fillStyle });
    },
    putImageData(image, x, y) {
      calls.push({
        kind: 'putImageData', x, y,
        width: image.width, height: image.height,
        bytes: image.data.length,
      });
    },
    drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh) {
      calls.push({
        kind: 'drawImage', sx, sy, sw, sh, dx, dy, dw, dh,
        sourceWidth: source ? source.width : 0,
      });
    },
  };
  const listeners = new Map();
  return {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    calls,
    getContext(kind) {
      return kind === '2d' ? context : null;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event) {
      for (const handler of listeners.get(type) || []) handler(event);
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

