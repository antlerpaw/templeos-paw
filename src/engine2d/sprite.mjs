import { Rect, Color, clamp, clamp01 } from "./math.mjs";
import { defineComponent } from "./ecs.mjs";
export const Sprite = defineComponent("Sprite", () => ({
  texture: null,
  frame: null,
  width: 0,
  height: 0,
  anchorX: 0.5,
  anchorY: 0.5,
  flipX: false,
  flipY: false,
  tint: new Color(255, 255, 255, 255),
  opacity: 1,
  visible: true,
  layer: 0,
  zIndex: 0,
  blend: "normal",
}), {
  serialize: (s) => ({
    texture: s.texture, frame: s.frame, width: s.width, height: s.height,
    anchorX: s.anchorX, anchorY: s.anchorY, flipX: s.flipX, flipY: s.flipY,
    tint: s.tint.toJSON(), opacity: s.opacity, visible: s.visible,
    layer: s.layer, zIndex: s.zIndex, blend: s.blend,
  }),
  deserialize: (raw) => {
    const s = Sprite.create({ ...raw, tint: Color.fromJSON(raw.tint) });
    return s;
  },
});
export class TextureAtlas {
  constructor(name, textureWidth, textureHeight) {
    this.name = name;
    this.textureWidth = textureWidth;
    this.textureHeight = textureHeight;
    this.frames = new Map();
  }
  addFrame(name, x, y, w, h, options = {}) {
    if (this.frames.has(name)) throw new Error(`duplicate atlas frame: ${name}`);
    const frame = {
      name,
      rect: new Rect(x, y, w, h),
      pivotX: options.pivotX ?? 0.5,
      pivotY: options.pivotY ?? 0.5,
      trimmed: options.trimmed ?? null,
      rotated: options.rotated ?? false,
    };
    this.frames.set(name, frame);
    return frame;
  }
  addGrid(prefix, cellW, cellH, cols, rows, options = {}) {
    const startX = options.startX ?? 0;
    const startY = options.startY ?? 0;
    const padding = options.padding ?? 0;
    const names = [];
    let index = options.startIndex ?? 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const name = `${prefix}${index}`;
        this.addFrame(
          name,
          startX + col * (cellW + padding),
          startY + row * (cellH + padding),
          cellW, cellH, options,
        );
        names.push(name);
        index += 1;
      }
    }
    return names;
  }
  getFrame(name) {
    const frame = this.frames.get(name);
    if (!frame) throw new Error(`unknown atlas frame: ${name}`);
    return frame;
  }
  hasFrame(name) { return this.frames.has(name); }
  frameNames() { return [...this.frames.keys()].sort(); }
  uvRect(name) {
    const r = this.getFrame(name).rect;
    return new Rect(
      r.x / this.textureWidth, r.y / this.textureHeight,
      r.w / this.textureWidth, r.h / this.textureHeight,
    );
  }
  validate() {
    const errors = [];
    for (const frame of this.frames.values()) {
      const r = frame.rect;
      if (r.x < 0 || r.y < 0 || r.right > this.textureWidth || r.bottom > this.textureHeight) {
        errors.push(`frame ${frame.name} outside texture`);
      }
      if (r.w <= 0 || r.h <= 0) errors.push(`frame ${frame.name} has empty size`);
    }
    return errors;
  }
  serialize() {
    return {
      name: this.name,
      textureWidth: this.textureWidth,
      textureHeight: this.textureHeight,
      frames: [...this.frames.values()].map((f) => ({
        name: f.name, x: f.rect.x, y: f.rect.y, w: f.rect.w, h: f.rect.h,
        pivotX: f.pivotX, pivotY: f.pivotY, rotated: f.rotated,
      })),
    };
  }
  static deserialize(data) {
    const atlas = new TextureAtlas(data.name, data.textureWidth, data.textureHeight);
    for (const f of data.frames) atlas.addFrame(f.name, f.x, f.y, f.w, f.h, f);
    return atlas;
  }
  static fromJsonHash(name, textureWidth, textureHeight, json) {
    const atlas = new TextureAtlas(name, textureWidth, textureHeight);
    const frames = json.frames ?? {};
    for (const [frameName, info] of Object.entries(frames)) {
      const r = info.frame ?? info;
      atlas.addFrame(frameName, r.x, r.y, r.w, r.h, {
        pivotX: info.pivot?.x ?? 0.5,
        pivotY: info.pivot?.y ?? 0.5,
        rotated: info.rotated ?? false,
      });
    }
    return atlas;
  }
}
export class AnimationClip {
  constructor(name, frames, options = {}) {
    if (!frames || frames.length === 0) throw new Error(`animation ${name} needs frames`);
    this.name = name;
    this.frames = frames.map((f) => (typeof f === "string" ? { frame: f, duration: null } : { ...f }));
    this.fps = options.fps ?? 12;
    this.loop = options.loop ?? true;
    this.pingPong = options.pingPong ?? false;
    this.events = options.events ?? [];
    for (const f of this.frames) {
      if (f.duration === null || f.duration === undefined) f.duration = 1 / this.fps;
      if (f.duration <= 0) throw new Error(`animation ${name} frame duration must be positive`);
    }
    this.duration = this.frames.reduce((sum, f) => sum + f.duration, 0);
  }
  frameAt(time) {
    let t = time;
    if (this.loop) {
      const cycle = this.pingPong ? this.duration * 2 : this.duration;
      t = ((t % cycle) + cycle) % cycle;
      if (this.pingPong && t > this.duration) t = cycle - t;
    } else {
      t = clamp(t, 0, this.duration);
      if (t === this.duration) return { index: this.frames.length - 1, frame: this.frames[this.frames.length - 1].frame, finished: true };
    }
    let acc = 0;
    for (let i = 0; i < this.frames.length; i++) {
      acc += this.frames[i].duration;
      if (t < acc) return { index: i, frame: this.frames[i].frame, finished: false };
    }
    const last = this.frames.length - 1;
    return { index: last, frame: this.frames[last].frame, finished: !this.loop };
  }
  eventsBetween(from, to) {
    const out = [];
    if (to < from) return out;
    const cycles = this.loop ? Math.floor(to / this.duration) - Math.floor(from / this.duration) + 1 : 1;
    for (let c = 0; c < Math.min(cycles, 8); c++) {
      const base = this.loop ? (Math.floor(from / this.duration) + c) * this.duration : 0;
      for (const ev of this.events) {
        const at = base + ev.time;
        if (at > from && at <= to) out.push({ ...ev, at });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }
  serialize() {
    return {
      name: this.name,
      fps: this.fps,
      loop: this.loop,
      pingPong: this.pingPong,
      frames: this.frames.map((f) => ({ ...f })),
      events: this.events.map((e) => ({ ...e })),
    };
  }
  static deserialize(data) {
    return new AnimationClip(data.name, data.frames, data);
  }
}
export const Animator = defineComponent("Animator", () => ({
  clips: {},
  current: null,
  time: 0,
  speed: 1,
  playing: true,
  finished: false,
  frameIndex: 0,
  queue: [],
  firedEvents: [],
}), {
  serialize: (a) => ({
    clips: Object.fromEntries(Object.entries(a.clips).map(([k, v]) => [k, v.serialize()])),
    current: a.current, time: a.time, speed: a.speed, playing: a.playing,
    finished: a.finished, frameIndex: a.frameIndex, queue: [...a.queue],
  }),
  deserialize: (raw) => {
    const a = Animator.create();
    a.clips = Object.fromEntries(Object.entries(raw.clips ?? {}).map(([k, v]) => [k, AnimationClip.deserialize(v)]));
    a.current = raw.current ?? null;
    a.time = raw.time ?? 0;
    a.speed = raw.speed ?? 1;
    a.playing = raw.playing ?? true;
    a.finished = raw.finished ?? false;
    a.frameIndex = raw.frameIndex ?? 0;
    a.queue = [...(raw.queue ?? [])];
    a.firedEvents = [];
    return a;
  },
});
export function animatorAddClip(animator, clip) {
  animator.clips[clip.name] = clip;
  if (animator.current === null) animator.current = clip.name;
  return clip;
}
export function animatorPlay(animator, name, options = {}) {
  if (!animator.clips[name]) throw new Error(`unknown animation clip: ${name}`);
  if (animator.current === name && !options.restart && animator.playing) return animator;
  animator.current = name;
  animator.time = options.startTime ?? 0;
  animator.playing = true;
  animator.finished = false;
  animator.frameIndex = 0;
  if (options.clearQueue) animator.queue = [];
  return animator;
}
export function animatorQueue(animator, name) {
  if (!animator.clips[name]) throw new Error(`unknown animation clip: ${name}`);
  animator.queue.push(name);
  return animator;
}
export function animatorStop(animator) {
  animator.playing = false;
  return animator;
}
export function animatorResume(animator) {
  animator.playing = true;
  return animator;
}
export function animatorUpdate(animator, sprite, dt) {
  const events = [];
  if (!animator.current) return events;
  const clip = animator.clips[animator.current];
  if (!clip) throw new Error(`animator current clip missing: ${animator.current}`);
  if (animator.playing && !animator.finished) {
    const from = animator.time;
    animator.time += dt * animator.speed;
    for (const ev of clip.eventsBetween(from, animator.time)) {
      events.push(ev);
      animator.firedEvents.push(ev);
    }
    if (!clip.loop && animator.time >= clip.duration) {
      animator.finished = true;
      events.push({ name: "finished", clip: clip.name, at: animator.time });
      if (animator.queue.length > 0) {
        const next = animator.queue.shift();
        animatorPlay(animator, next, { restart: true });
        return animatorUpdate(animator, sprite, 0).concat(events);
      }
    }
  }
  const sample = clip.frameAt(animator.time);
  animator.frameIndex = sample.index;
  if (sprite) sprite.frame = sample.frame;
  return events;
}
export function animationSystem(world, dt, context = {}) {
  const collected = [];
  world.query([Animator]).forEach((entity, animator) => {
    const sprite = world.get(entity, Sprite) ?? null;
    const events = animatorUpdate(animator, sprite, dt);
    for (const ev of events) collected.push({ entity, ...ev });
  });
  if (context.events) context.events.push(...collected);
  for (const ev of collected) world.events.emit("animation:event", ev);
  return collected;
}
export class NineSlice {
  constructor(frame, left, top, right, bottom) {
    this.frame = frame;
    this.left = left;
    this.top = top;
    this.right = right;
    this.bottom = bottom;
  }
  slices(targetW, targetH) {
    const src = this.frame.rect;
    const midSrcW = src.w - this.left - this.right;
    const midSrcH = src.h - this.top - this.bottom;
    const midDstW = Math.max(0, targetW - this.left - this.right);
    const midDstH = Math.max(0, targetH - this.top - this.bottom);
    const xs = [
      { src: src.x, srcW: this.left, dst: 0, dstW: this.left },
      { src: src.x + this.left, srcW: midSrcW, dst: this.left, dstW: midDstW },
      { src: src.right - this.right, srcW: this.right, dst: this.left + midDstW, dstW: this.right },
    ];
    const ys = [
      { src: src.y, srcH: this.top, dst: 0, dstH: this.top },
      { src: src.y + this.top, srcH: midSrcH, dst: this.top, dstH: midDstH },
      { src: src.bottom - this.bottom, srcH: this.bottom, dst: this.top + midDstH, dstH: this.bottom },
    ];
    const out = [];
    for (const y of ys) {
      for (const x of xs) {
        if (x.dstW === 0 || y.dstH === 0 || x.srcW <= 0 || y.srcH <= 0) continue;
        out.push({
          source: new Rect(x.src, y.src, x.srcW, y.srcH),
          dest: new Rect(x.dst, y.dst, x.dstW, y.dstH),
        });
      }
    }
    return out;
  }
}
export class RenderList {
  constructor() {
    this.items = [];
  }
  clear() { this.items = []; }
  push(item) {
    this.items.push({
      entity: item.entity ?? null,
      texture: item.texture ?? null,
      frame: item.frame ?? null,
      x: item.x ?? 0,
      y: item.y ?? 0,
      width: item.width ?? 0,
      height: item.height ?? 0,
      rotation: item.rotation ?? 0,
      scaleX: item.scaleX ?? 1,
      scaleY: item.scaleY ?? 1,
      anchorX: item.anchorX ?? 0.5,
      anchorY: item.anchorY ?? 0.5,
      flipX: item.flipX ?? false,
      flipY: item.flipY ?? false,
      opacity: clamp01(item.opacity ?? 1),
      tint: item.tint ?? null,
      layer: item.layer ?? 0,
      zIndex: item.zIndex ?? 0,
      blend: item.blend ?? "normal",
      sortY: item.sortY ?? item.y ?? 0,
    });
    return this;
  }
  sort(mode = "layerZ") {
    if (mode === "layerZ") {
      this.items.sort((a, b) => a.layer - b.layer || a.zIndex - b.zIndex || a.y - b.y);
    } else if (mode === "ySort") {
      this.items.sort((a, b) => a.layer - b.layer || a.sortY - b.sortY || a.zIndex - b.zIndex);
    } else if (mode === "texture") {
      this.items.sort((a, b) => a.layer - b.layer || String(a.texture).localeCompare(String(b.texture)) || a.zIndex - b.zIndex);
    } else {
      throw new Error(`unknown render sort mode: ${mode}`);
    }
    return this.items;
  }
  batches() {
    const out = [];
    for (const item of this.items) {
      const last = out[out.length - 1];
      if (last && last.texture === item.texture && last.blend === item.blend && last.layer === item.layer) {
        last.items.push(item);
      } else {
        out.push({ texture: item.texture, blend: item.blend, layer: item.layer, items: [item] });
      }
    }
    return out;
  }
  cull(viewRect) {
    const before = this.items.length;
    this.items = this.items.filter((item) => {
      const r = new Rect(
        item.x - item.width * item.anchorX * Math.abs(item.scaleX),
        item.y - item.height * item.anchorY * Math.abs(item.scaleY),
        item.width * Math.abs(item.scaleX),
        item.height * Math.abs(item.scaleY),
      );
      return r.intersects(viewRect);
    });
    return before - this.items.length;
  }
}
export function buildRenderList(world, TransformType, viewRect = null, sortMode = "layerZ") {
  const list = new RenderList();
  world.query([TransformType, Sprite]).forEach((entity, t, s) => {
    if (!s.visible || s.opacity <= 0) return;
    list.push({
      entity,
      texture: s.texture,
      frame: s.frame,
      x: t.worldX,
      y: t.worldY,
      width: s.width,
      height: s.height,
      rotation: t.worldRotation,
      scaleX: t.worldScaleX * (s.flipX ? -1 : 1),
      scaleY: t.worldScaleY * (s.flipY ? -1 : 1),
      anchorX: s.anchorX,
      anchorY: s.anchorY,
      flipX: s.flipX,
      flipY: s.flipY,
      opacity: s.opacity * (s.tint ? s.tint.a / 255 : 1),
      tint: s.tint,
      layer: s.layer,
      zIndex: s.zIndex,
      blend: s.blend,
      sortY: t.worldY,
    });
  });
  if (viewRect) list.cull(viewRect);
  list.sort(sortMode);
  return list;
}
export class Tween {
  constructor(options) {
    this.from = options.from;
    this.to = options.to;
    this.duration = options.duration;
    if (this.duration <= 0) throw new Error("tween duration must be positive");
    this.easing = options.easing ?? ((t) => t);
    this.delay = options.delay ?? 0;
    this.onUpdate = options.onUpdate ?? null;
    this.onComplete = options.onComplete ?? null;
    this.repeat = options.repeat ?? 0;
    this.yoyo = options.yoyo ?? false;
    this.elapsed = 0;
    this.done = false;
    this.cycle = 0;
    this.reversed = false;
  }
  value() {
    if (this.elapsed < this.delay) return this.from;
    const t = clamp01((this.elapsed - this.delay) / this.duration);
    const eased = this.easing(this.reversed ? 1 - t : t);
    if (typeof this.from === "number") return this.from + (this.to - this.from) * eased;
    if (this.from && typeof this.from.lerp === "function") return this.from.lerp(this.to, eased);
    throw new Error("tween value type not supported");
  }
  update(dt) {
    if (this.done) return false;
    this.elapsed += dt;
    if (this.onUpdate && this.elapsed >= this.delay) this.onUpdate(this.value(), this);
    if (this.elapsed - this.delay >= this.duration) {
      if (this.yoyo && !this.reversed) {
        this.reversed = true;
        this.elapsed = this.delay;
        return true;
      }
      if (this.cycle < this.repeat) {
        this.cycle += 1;
        this.reversed = false;
        this.elapsed = this.delay;
        return true;
      }
      this.done = true;
      if (this.onComplete) this.onComplete(this);
      return false;
    }
    return true;
  }
  reset() {
    this.elapsed = 0;
    this.done = false;
    this.cycle = 0;
    this.reversed = false;
  }
}
export class TweenManager {
  constructor() { this.tweens = new Set(); }
  add(tween) { this.tweens.add(tween); return tween; }
  create(options) { return this.add(new Tween(options)); }
  remove(tween) { return this.tweens.delete(tween); }
  clear() { this.tweens.clear(); }
  update(dt) {
    let finished = 0;
    for (const tween of [...this.tweens]) {
      if (!tween.update(dt)) {
        this.tweens.delete(tween);
        finished += 1;
      }
    }
    return finished;
  }
  get size() { return this.tweens.size; }
}
