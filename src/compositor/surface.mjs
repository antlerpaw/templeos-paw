import { Rect, Region, clamp } from "./geometry.mjs";
import { Framebuffer } from "./framebuffer.mjs";
let nextBufferId = 1;
let nextSurfaceId = 1;
export class Buffer {
  constructor(width, height, options = {}) {
    this.id = nextBufferId++;
    this.width = width;
    this.height = height;
    this.format = options.format ?? "argb8888";
    this.framebuffer = options.framebuffer ?? new Framebuffer(width, height, {
      premultiplied: options.premultiplied ?? true,
    });
    this.released = false;
    this.releaseListeners = [];
    this.refCount = 1;
    this.createdAt = options.now ?? 0;
  }
  ref() {
    this.refCount++;
    return this;
  }
  unref() {
    this.refCount = Math.max(0, this.refCount - 1);
    if (this.refCount === 0) this.release();
    return this.refCount;
  }
  onRelease(listener) {
    this.releaseListeners.push(listener);
    return () => {
      this.releaseListeners = this.releaseListeners.filter((fn) => fn !== listener);
    };
  }
  release() {
    if (this.released) return false;
    this.released = true;
    for (const listener of [...this.releaseListeners]) listener(this);
    this.releaseListeners.length = 0;
    return true;
  }
  bounds() {
    return new Rect(0, 0, this.width, this.height);
  }
}
export const SurfaceRole = Object.freeze({
  NONE: "none",
  TOPLEVEL: "toplevel",
  POPUP: "popup",
  SUBSURFACE: "subsurface",
  LAYER: "layer",
  CURSOR: "cursor",
  DRAG_ICON: "drag-icon",
});
export const Transform = Object.freeze({
  NORMAL: "normal",
  ROTATE90: "rotate90",
  ROTATE180: "rotate180",
  ROTATE270: "rotate270",
  FLIPPED: "flipped",
  FLIPPED90: "flipped90",
  FLIPPED180: "flipped180",
  FLIPPED270: "flipped270",
});
export function transformSize(width, height, transform) {
  switch (transform) {
    case Transform.ROTATE90:
    case Transform.ROTATE270:
    case Transform.FLIPPED90:
    case Transform.FLIPPED270:
      return { width: height, height: width };
    default:
      return { width, height };
  }
}
export function transformPoint(x, y, width, height, transform) {
  switch (transform) {
    case Transform.ROTATE90: return { x: height - 1 - y, y: x };
    case Transform.ROTATE180: return { x: width - 1 - x, y: height - 1 - y };
    case Transform.ROTATE270: return { x: y, y: width - 1 - x };
    case Transform.FLIPPED: return { x: width - 1 - x, y };
    case Transform.FLIPPED90: return { x: y, y: x };
    case Transform.FLIPPED180: return { x, y: height - 1 - y };
    case Transform.FLIPPED270: return { x: height - 1 - y, y: width - 1 - x };
    default: return { x, y };
  }
}
export class Surface {
  constructor(options = {}) {
    this.id = options.id ?? nextSurfaceId++;
    this.role = options.role ?? SurfaceRole.NONE;
    this.buffer = null;
    this.pendingBuffer = null;
    this.hasPendingBuffer = false;
    this.damage = new Region();
    this.pendingDamage = new Region();
    this.opaqueRegion = null;
    this.pendingOpaqueRegion = undefined;
    this.inputRegion = null;
    this.pendingInputRegion = undefined;
    this.scale = options.scale ?? 1;
    this.pendingScale = undefined;
    this.transform = options.transform ?? Transform.NORMAL;
    this.pendingTransform = undefined;
    this.offsetX = 0;
    this.offsetY = 0;
    this.pendingOffset = null;
    this.children = [];
    this.parent = null;
    this.mapped = false;
    this.frameCallbacks = [];
    this.commitListeners = [];
    this.destroyed = false;
    this.title = options.title ?? "";
    this.appId = options.appId ?? "";
    this.opacity = clamp(options.opacity ?? 1, 0, 1);
    this.commitCount = 0;
    this.lastCommitAt = 0;
  }
  attach(buffer, offsetX = 0, offsetY = 0) {
    this.pendingBuffer = buffer;
    this.hasPendingBuffer = true;
    this.pendingOffset = { x: offsetX, y: offsetY };
    return this;
  }
  detach() {
    return this.attach(null, 0, 0);
  }
  damageRect(rect) {
    this.pendingDamage.add(Rect.from(rect));
    return this;
  }
  damageAll() {
    const size = this.pendingSize();
    if (size.width > 0 && size.height > 0) {
      this.pendingDamage.add(new Rect(0, 0, size.width, size.height));
    }
    return this;
  }
  setOpaqueRegion(region) {
    this.pendingOpaqueRegion = region ? region.clone() : null;
    return this;
  }
  setInputRegion(region) {
    this.pendingInputRegion = region ? region.clone() : null;
    return this;
  }
  setScale(scale) {
    if (!(scale > 0)) throw new RangeError("scale must be positive");
    this.pendingScale = scale;
    return this;
  }
  setTransform(transform) {
    if (!Object.values(Transform).includes(transform)) {
      throw new RangeError(`bad transform ${transform}`);
    }
    this.pendingTransform = transform;
    return this;
  }
  setOpacity(opacity) {
    this.opacity = clamp(opacity, 0, 1);
    return this;
  }
  pendingSize() {
    const buffer = this.hasPendingBuffer ? this.pendingBuffer : this.buffer;
    if (!buffer) return { width: 0, height: 0 };
    const scale = this.pendingScale ?? this.scale;
    const transform = this.pendingTransform ?? this.transform;
    const raw = transformSize(buffer.width, buffer.height, transform);
    return {
      width: Math.round(raw.width / scale),
      height: Math.round(raw.height / scale),
    };
  }
  size() {
    if (!this.buffer) return { width: 0, height: 0 };
    const raw = transformSize(this.buffer.width, this.buffer.height, this.transform);
    return {
      width: Math.round(raw.width / this.scale),
      height: Math.round(raw.height / this.scale),
    };
  }
  boundsAt(x, y) {
    const size = this.size();
    return new Rect(x, y, size.width, size.height);
  }
  commit(nowMs = 0) {
    if (this.destroyed) throw new Error("commit on destroyed surface");
    const oldBuffer = this.buffer;
    if (this.hasPendingBuffer) {
      this.buffer = this.pendingBuffer;
      this.pendingBuffer = null;
      this.hasPendingBuffer = false;
      if (oldBuffer && oldBuffer !== this.buffer) oldBuffer.release();
    }
    if (this.pendingOffset) {
      this.offsetX = this.pendingOffset.x;
      this.offsetY = this.pendingOffset.y;
      this.pendingOffset = null;
    }
    if (this.pendingScale !== undefined) {
      this.scale = this.pendingScale;
      this.pendingScale = undefined;
    }
    if (this.pendingTransform !== undefined) {
      this.transform = this.pendingTransform;
      this.pendingTransform = undefined;
    }
    if (this.pendingOpaqueRegion !== undefined) {
      this.opaqueRegion = this.pendingOpaqueRegion;
      this.pendingOpaqueRegion = undefined;
    }
    if (this.pendingInputRegion !== undefined) {
      this.inputRegion = this.pendingInputRegion;
      this.pendingInputRegion = undefined;
    }
    this.damage.addRegion(this.pendingDamage);
    this.pendingDamage.clear();
    this.mapped = this.buffer !== null;
    this.commitCount++;
    this.lastCommitAt = nowMs;
    for (const listener of [...this.commitListeners]) listener(this, nowMs);
    return this;
  }
  onCommit(listener) {
    this.commitListeners.push(listener);
    return () => {
      this.commitListeners = this.commitListeners.filter((fn) => fn !== listener);
    };
  }
  requestFrame(callback) {
    this.frameCallbacks.push(callback);
    return callback;
  }
  fireFrameCallbacks(timeMs) {
    const callbacks = this.frameCallbacks.splice(0);
    for (const callback of callbacks) callback(timeMs, this);
    return callbacks.length;
  }
  takeDamage() {
    const damage = this.damage.clone();
    this.damage.clear();
    return damage;
  }
  hasDamage() {
    return !this.damage.isEmpty() || !this.pendingDamage.isEmpty();
  }
  addChild(child, x = 0, y = 0) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    child.role = child.role === SurfaceRole.NONE ? SurfaceRole.SUBSURFACE : child.role;
    child.subX = x;
    child.subY = y;
    child.syncMode = child.syncMode ?? true;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    if (child.parent === this) child.parent = null;
    return index >= 0;
  }
  placeAbove(child, sibling) {
    this.removeFromListOnly(child);
    const index = sibling ? this.children.indexOf(sibling) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index + 1, 0, child);
    child.parent = this;
    return child;
  }
  placeBelow(child, sibling) {
    this.removeFromListOnly(child);
    const index = sibling ? this.children.indexOf(sibling) : -1;
    if (index < 0) this.children.unshift(child);
    else this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }
  removeFromListOnly(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
  }
  setSubsurfacePosition(x, y) {
    this.subX = x;
    this.subY = y;
    return this;
  }
  flatten(originX = 0, originY = 0, out = []) {
    const x = originX + (this.subX ?? 0);
    const y = originY + (this.subY ?? 0);
    out.push({ surface: this, x, y, bounds: this.boundsAt(x, y) });
    for (const child of this.children) child.flatten(x, y, out);
    return out;
  }
  totalBounds(originX = 0, originY = 0) {
    let bounds = null;
    for (const entry of this.flatten(originX, originY)) {
      if (entry.bounds.isEmpty()) continue;
      bounds = bounds ? bounds.union(entry.bounds) : entry.bounds.clone();
    }
    return bounds ?? new Rect(originX, originY, 0, 0);
  }
  hitTest(globalX, globalY, originX = 0, originY = 0) {
    const entries = this.flatten(originX, originY);
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      const surface = entry.surface;
      if (!surface.mapped) continue;
      const localX = globalX - entry.x;
      const localY = globalY - entry.y;
      if (surface.inputRegion) {
        if (!surface.inputRegion.containsPoint(localX, localY)) continue;
        return { surface, localX, localY, x: entry.x, y: entry.y };
      }
      if (entry.bounds.containsPoint(globalX, globalY)) {
        return { surface, localX, localY, x: entry.x, y: entry.y };
      }
    }
    return null;
  }
  isOpaqueAt(localX, localY) {
    if (!this.mapped) return false;
    if (this.opaqueRegion) return this.opaqueRegion.containsPoint(localX, localY);
    if (!this.buffer) return false;
    const bx = Math.floor(localX * this.scale);
    const by = Math.floor(localY * this.scale);
    if (bx < 0 || by < 0 || bx >= this.buffer.width || by >= this.buffer.height) return false;
    const i = this.buffer.framebuffer.index(bx, by);
    return this.buffer.framebuffer.data[i + 3] === 255;
  }
  renderInto(fb, x, y, options = {}) {
    if (!this.mapped || !this.buffer) return 0;
    let count = 0;
    const opacity = (options.opacity ?? 1) * this.opacity;
    const size = this.size();
    const scaleX = size.width / this.buffer.width;
    const scaleY = size.height / this.buffer.height;
    const transformed = this.transform !== Transform.NORMAL;
    if (!transformed) {
      count += fb.blit(this.buffer.framebuffer, x, y, null, {
        opacity,
        scaleX,
        scaleY,
        cornerRadius: options.cornerRadius ?? 0,
      });
    } else {
      const tmp = transformedFramebuffer(this.buffer.framebuffer, this.transform);
      count += fb.blit(tmp, x, y, null, {
        opacity,
        scaleX: size.width / tmp.width,
        scaleY: size.height / tmp.height,
        cornerRadius: options.cornerRadius ?? 0,
      });
    }
    if (options.includeChildren ?? true) {
      for (const child of this.children) {
        count += child.renderInto(fb, x + (child.subX ?? 0), y + (child.subY ?? 0), options);
      }
    }
    return count;
  }
  destroy() {
    if (this.destroyed) return false;
    this.destroyed = true;
    this.mapped = false;
    if (this.buffer) this.buffer.release();
    this.buffer = null;
    if (this.parent) this.parent.removeChild(this);
    for (const child of [...this.children]) child.destroy();
    this.children.length = 0;
    this.frameCallbacks.length = 0;
    this.commitListeners.length = 0;
    return true;
  }
}
export function transformedFramebuffer(src, transform) {
  if (transform === Transform.NORMAL) return src;
  if (transform === Transform.ROTATE90) return src.rotate90();
  if (transform === Transform.ROTATE180) return src.flipHorizontal().flipVertical();
  if (transform === Transform.ROTATE270) return src.rotate90().rotate90().rotate90();
  if (transform === Transform.FLIPPED) return src.flipHorizontal();
  if (transform === Transform.FLIPPED180) return src.flipVertical();
  if (transform === Transform.FLIPPED90) return src.flipHorizontal().rotate90();
  if (transform === Transform.FLIPPED270) return src.flipVertical().rotate90();
  return src;
}
export function makeSolidSurface(width, height, color, options = {}) {
  const surface = new Surface(options);
  const buffer = new Buffer(width, height);
  buffer.framebuffer.clear(color);
  surface.attach(buffer);
  surface.damageAll();
  surface.commit(options.now ?? 0);
  return surface;
}
export function makeCheckerSurface(width, height, cell, colorA, colorB) {
  const surface = new Surface();
  const buffer = new Buffer(width, height);
  const fb = buffer.framebuffer;
  for (let y = 0; y < height; y += cell) {
    for (let x = 0; x < width; x += cell) {
      const useA = ((x / cell + y / cell) % 2) === 0;
      fb.fillRect(
        new Rect(x, y, Math.min(cell, width - x), Math.min(cell, height - y)),
        useA ? colorA : colorB,
      );
    }
  }
  surface.attach(buffer);
  surface.damageAll();
  surface.commit();
  return surface;
}
