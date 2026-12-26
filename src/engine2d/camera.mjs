import { Vec2, Rect, Mat3, clamp, lerp, SeededRng } from "./math.mjs";
export class Camera {
  constructor(options = {}) {
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.zoom = options.zoom ?? 1;
    this.rotation = options.rotation ?? 0;
    this.viewportWidth = options.viewportWidth ?? 800;
    this.viewportHeight = options.viewportHeight ?? 600;
    this.bounds = options.bounds ?? null;
    this.deadzone = options.deadzone ?? null;
    this.lookAhead = options.lookAhead ?? new Vec2(0, 0);
    this.smoothing = options.smoothing ?? 0;
    this.minZoom = options.minZoom ?? 0.1;
    this.maxZoom = options.maxZoom ?? 8;
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.shakeMagnitude = 0;
    this.shakeOffset = new Vec2(0, 0);
    this.rng = options.rng ?? new SeededRng(12345);
    this.followTarget = null;
    this.followOffset = new Vec2(0, 0);
  }
  setViewport(w, h) {
    this.viewportWidth = w;
    this.viewportHeight = h;
  }
  setZoom(zoom, anchorScreen = null) {
    const clamped = clamp(zoom, this.minZoom, this.maxZoom);
    if (anchorScreen) {
      const before = this.screenToWorld(anchorScreen);
      this.zoom = clamped;
      const after = this.screenToWorld(anchorScreen);
      this.x += before.x - after.x;
      this.y += before.y - after.y;
    } else {
      this.zoom = clamped;
    }
    this.clampToBounds();
    return this.zoom;
  }
  zoomBy(factor, anchorScreen = null) {
    return this.setZoom(this.zoom * factor, anchorScreen);
  }
  pan(dx, dy) {
    this.x += dx;
    this.y += dy;
    this.clampToBounds();
  }
  centerOn(point) {
    this.x = point.x;
    this.y = point.y;
    this.clampToBounds();
  }
  viewWidth() { return this.viewportWidth / this.zoom; }
  viewHeight() { return this.viewportHeight / this.zoom; }
  viewRect() {
    const w = this.viewWidth();
    const h = this.viewHeight();
    return new Rect(this.x - w / 2, this.y - h / 2, w, h);
  }
  clampToBounds() {
    if (!this.bounds) return;
    const w = this.viewWidth();
    const h = this.viewHeight();
    if (this.bounds.w <= w) {
      this.x = this.bounds.centerX;
    } else {
      this.x = clamp(this.x, this.bounds.x + w / 2, this.bounds.right - w / 2);
    }
    if (this.bounds.h <= h) {
      this.y = this.bounds.centerY;
    } else {
      this.y = clamp(this.y, this.bounds.y + h / 2, this.bounds.bottom - h / 2);
    }
  }
  worldToScreen(point) {
    const dx = point.x - this.x - this.shakeOffset.x;
    const dy = point.y - this.y - this.shakeOffset.y;
    const cos = Math.cos(-this.rotation);
    const sin = Math.sin(-this.rotation);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return new Vec2(
      rx * this.zoom + this.viewportWidth / 2,
      ry * this.zoom + this.viewportHeight / 2,
    );
  }
  screenToWorld(point) {
    const sx = (point.x - this.viewportWidth / 2) / this.zoom;
    const sy = (point.y - this.viewportHeight / 2) / this.zoom;
    const cos = Math.cos(this.rotation);
    const sin = Math.sin(this.rotation);
    const rx = sx * cos - sy * sin;
    const ry = sx * sin + sy * cos;
    return new Vec2(rx + this.x + this.shakeOffset.x, ry + this.y + this.shakeOffset.y);
  }
  viewMatrix() {
    const translateToCenter = Mat3.translation(this.viewportWidth / 2, this.viewportHeight / 2);
    const scale = Mat3.scaling(this.zoom, this.zoom);
    const rotate = Mat3.rotation(-this.rotation);
    const translateWorld = Mat3.translation(-this.x - this.shakeOffset.x, -this.y - this.shakeOffset.y);
    return translateToCenter.multiply(scale).multiply(rotate).multiply(translateWorld);
  }
  isVisible(rect, margin = 0) {
    return this.viewRect().expand(margin).intersects(rect);
  }
  follow(point, velocity = null, dt = 0) {
    let targetX = point.x + this.followOffset.x;
    let targetY = point.y + this.followOffset.y;
    if (velocity) {
      targetX += velocity.x * this.lookAhead.x;
      targetY += velocity.y * this.lookAhead.y;
    }
    if (this.deadzone) {
      const dz = this.deadzone;
      const dx = targetX - this.x;
      const dy = targetY - this.y;
      if (Math.abs(dx) <= dz.w / 2) targetX = this.x;
      else targetX = this.x + dx - Math.sign(dx) * (dz.w / 2);
      if (Math.abs(dy) <= dz.h / 2) targetY = this.y;
      else targetY = this.y + dy - Math.sign(dy) * (dz.h / 2);
    }
    if (this.smoothing > 0 && dt > 0) {
      const t = 1 - Math.exp(-this.smoothing * dt);
      this.x = lerp(this.x, targetX, t);
      this.y = lerp(this.y, targetY, t);
    } else {
      this.x = targetX;
      this.y = targetY;
    }
    this.clampToBounds();
  }
  shake(magnitude, duration) {
    this.shakeMagnitude = Math.max(this.shakeMagnitude, magnitude);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }
  update(dt) {
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const falloff = this.shakeDuration > 0 ? clamp(this.shakeTime / this.shakeDuration, 0, 1) : 0;
      const mag = this.shakeMagnitude * falloff * falloff;
      this.shakeOffset = new Vec2(this.rng.range(-mag, mag), this.rng.range(-mag, mag));
      if (this.shakeTime <= 0) {
        this.shakeOffset = new Vec2(0, 0);
        this.shakeMagnitude = 0;
        this.shakeDuration = 0;
      }
    }
    if (this.followTarget) {
      const target = typeof this.followTarget === "function" ? this.followTarget() : this.followTarget;
      if (target) this.follow(new Vec2(target.x, target.y), target.velocity ?? null, dt);
    }
  }
  fitRect(rect, padding = 0) {
    const w = rect.w + padding * 2;
    const h = rect.h + padding * 2;
    const zoomX = this.viewportWidth / w;
    const zoomY = this.viewportHeight / h;
    this.zoom = clamp(Math.min(zoomX, zoomY), this.minZoom, this.maxZoom);
    this.x = rect.centerX;
    this.y = rect.centerY;
    this.clampToBounds();
    return this.zoom;
  }
  parallaxOffset(factor) {
    return new Vec2(this.x * (1 - factor), this.y * (1 - factor));
  }
  serialize() {
    return {
      x: this.x, y: this.y, zoom: this.zoom, rotation: this.rotation,
      viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
      bounds: this.bounds ? this.bounds.toJSON() : null,
      smoothing: this.smoothing, minZoom: this.minZoom, maxZoom: this.maxZoom,
    };
  }
  static deserialize(data) {
    const cam = new Camera({
      ...data,
      bounds: data.bounds ? Rect.fromJSON(data.bounds) : null,
    });
    return cam;
  }
}
export class CameraTransition {
  constructor(camera, from, to, duration, easing = (t) => t) {
    this.camera = camera;
    this.from = { ...from };
    this.to = { ...to };
    this.duration = duration;
    this.easing = easing;
    this.elapsed = 0;
    this.done = false;
  }
  static to(camera, target, duration, easing) {
    return new CameraTransition(
      camera,
      { x: camera.x, y: camera.y, zoom: camera.zoom, rotation: camera.rotation },
      {
        x: target.x ?? camera.x,
        y: target.y ?? camera.y,
        zoom: target.zoom ?? camera.zoom,
        rotation: target.rotation ?? camera.rotation,
      },
      duration,
      easing,
    );
  }
  update(dt) {
    if (this.done) return false;
    this.elapsed += dt;
    const raw = clamp(this.elapsed / this.duration, 0, 1);
    const t = this.easing(raw);
    this.camera.x = lerp(this.from.x, this.to.x, t);
    this.camera.y = lerp(this.from.y, this.to.y, t);
    this.camera.zoom = lerp(this.from.zoom, this.to.zoom, t);
    this.camera.rotation = lerp(this.from.rotation, this.to.rotation, t);
    this.camera.clampToBounds();
    if (raw >= 1) {
      this.done = true;
      return false;
    }
    return true;
  }
}
export class SplitScreen {
  constructor(cameras, layout = "vertical") {
    this.cameras = cameras;
    this.layout = layout;
  }
  viewports(totalWidth, totalHeight) {
    const n = this.cameras.length;
    const out = [];
    if (this.layout === "vertical") {
      const w = totalWidth / n;
      for (let i = 0; i < n; i++) out.push(new Rect(i * w, 0, w, totalHeight));
    } else if (this.layout === "horizontal") {
      const h = totalHeight / n;
      for (let i = 0; i < n; i++) out.push(new Rect(0, i * h, totalWidth, h));
    } else if (this.layout === "grid") {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const w = totalWidth / cols;
      const h = totalHeight / rows;
      for (let i = 0; i < n; i++) {
        out.push(new Rect((i % cols) * w, Math.floor(i / cols) * h, w, h));
      }
    } else {
      throw new Error(`unknown split layout: ${this.layout}`);
    }
    for (let i = 0; i < n; i++) this.cameras[i].setViewport(out[i].w, out[i].h);
    return out;
  }
}
export function minimapTransform(worldBounds, minimapRect) {
  const scaleX = minimapRect.w / worldBounds.w;
  const scaleY = minimapRect.h / worldBounds.h;
  const scale = Math.min(scaleX, scaleY);
  const offsetX = minimapRect.x + (minimapRect.w - worldBounds.w * scale) / 2;
  const offsetY = minimapRect.y + (minimapRect.h - worldBounds.h * scale) / 2;
  return {
    scale,
    worldToMinimap: (p) => new Vec2(
      offsetX + (p.x - worldBounds.x) * scale,
      offsetY + (p.y - worldBounds.y) * scale,
    ),
    minimapToWorld: (p) => new Vec2(
      worldBounds.x + (p.x - offsetX) / scale,
      worldBounds.y + (p.y - offsetY) / scale,
    ),
    rectToMinimap: (r) => new Rect(
      offsetX + (r.x - worldBounds.x) * scale,
      offsetY + (r.y - worldBounds.y) * scale,
      r.w * scale,
      r.h * scale,
    ),
  };
}
