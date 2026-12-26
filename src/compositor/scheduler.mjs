import { clamp } from "./geometry.mjs";
export class FrameScheduler {
  constructor(options = {}) {
    this.refreshHz = options.refreshHz ?? 60;
    this.frameIntervalMs = 1000 / this.refreshHz;
    this.nowMs = options.startMs ?? 0;
    this.lastFrameMs = null;
    this.nextFrameMs = this.nowMs + this.frameIntervalMs;
    this.pending = false;
    this.frameNumber = 0;
    this.callbacks = [];
    this.frameListeners = [];
    this.droppedFrames = 0;
    this.renderedFrames = 0;
    this.totalRenderMs = 0;
    this.maxRenderMs = 0;
    this.history = [];
    this.maxHistory = options.maxHistory ?? 240;
    this.vsyncEnabled = options.vsync ?? true;
    this.damagePending = false;
    this.animationPending = false;
  }
  setRefreshRate(hz) {
    if (!(hz > 0) || hz > 1000) throw new RangeError("bad refresh rate");
    this.refreshHz = hz;
    this.frameIntervalMs = 1000 / hz;
    this.nextFrameMs = this.nowMs + this.frameIntervalMs;
    return this;
  }
  requestFrame(callback = null) {
    this.pending = true;
    if (callback) this.callbacks.push(callback);
    return this.frameNumber + 1;
  }
  requestDamage() {
    this.damagePending = true;
    return this.requestFrame();
  }
  requestAnimation() {
    this.animationPending = true;
    return this.requestFrame();
  }
  onFrame(listener) {
    this.frameListeners.push(listener);
    return () => {
      this.frameListeners = this.frameListeners.filter((fn) => fn !== listener);
    };
  }
  timeUntilNextFrame(nowMs = this.nowMs) {
    if (!this.pending) return Infinity;
    if (!this.vsyncEnabled) return 0;
    return Math.max(0, this.nextFrameMs - nowMs);
  }
  shouldRender(nowMs) {
    if (!this.pending) return false;
    if (!this.vsyncEnabled) return true;
    return nowMs + 0.001 >= this.nextFrameMs;
  }
  tick(nowMs, renderFn = null) {
    this.nowMs = nowMs;
    if (!this.shouldRender(nowMs)) {
      return { rendered: false, frameNumber: this.frameNumber, waitMs: this.timeUntilNextFrame(nowMs) };
    }
    const scheduledFor = this.vsyncEnabled ? this.nextFrameMs : nowMs;
    const lateness = Math.max(0, nowMs - scheduledFor);
    if (this.vsyncEnabled && lateness > this.frameIntervalMs) {
      const missed = Math.floor(lateness / this.frameIntervalMs);
      this.droppedFrames += missed;
    }
    this.pending = false;
    this.damagePending = false;
    this.animationPending = false;
    this.frameNumber++;
    this.lastFrameMs = nowMs;
    if (this.vsyncEnabled) {
      this.nextFrameMs = scheduledFor + this.frameIntervalMs;
      while (this.nextFrameMs <= nowMs) this.nextFrameMs += this.frameIntervalMs;
    } else {
      this.nextFrameMs = nowMs + this.frameIntervalMs;
    }
    const callbacks = this.callbacks.splice(0);
    const started = nowMs;
    let result = null;
    if (renderFn) result = renderFn(nowMs, this.frameNumber);
    for (const callback of callbacks) callback(nowMs, this.frameNumber);
    for (const listener of [...this.frameListeners]) listener(nowMs, this.frameNumber, result);
    const renderMs = Math.max(0, (result?.renderMs ?? 0));
    this.totalRenderMs += renderMs;
    this.maxRenderMs = Math.max(this.maxRenderMs, renderMs);
    this.renderedFrames++;
    this.history.push({
      frame: this.frameNumber,
      timeMs: started,
      scheduledFor,
      latenessMs: lateness,
      renderMs,
    });
    while (this.history.length > this.maxHistory) this.history.shift();
    return {
      rendered: true,
      frameNumber: this.frameNumber,
      timeMs: nowMs,
      scheduledFor,
      latenessMs: lateness,
      result,
    };
  }
  advance(durationMs, renderFn = null, stepMs = null) {
    const step = stepMs ?? this.frameIntervalMs;
    const end = this.nowMs + durationMs;
    let rendered = 0;
    while (this.nowMs < end) {
      const next = Math.min(end, this.nowMs + step);
      const outcome = this.tick(next, renderFn);
      if (outcome.rendered) rendered++;
      if (!this.pending && next >= end) break;
      if (!this.pending) this.nowMs = next;
    }
    return rendered;
  }
  runFrames(count, renderFn = null) {
    let rendered = 0;
    let guard = 0;
    while (rendered < count && guard++ < count * 4 + 10) {
      if (!this.pending) this.requestFrame();
      const when = this.vsyncEnabled ? this.nextFrameMs : this.nowMs + this.frameIntervalMs;
      const outcome = this.tick(when, renderFn);
      if (outcome.rendered) rendered++;
    }
    return rendered;
  }
  averageFrameMs() {
    if (this.history.length < 2) return this.frameIntervalMs;
    const first = this.history[0].timeMs;
    const last = this.history[this.history.length - 1].timeMs;
    return (last - first) / (this.history.length - 1);
  }
  measuredFps() {
    const avg = this.averageFrameMs();
    return avg > 0 ? 1000 / avg : 0;
  }
  stats() {
    return {
      refreshHz: this.refreshHz,
      frameIntervalMs: this.frameIntervalMs,
      frameNumber: this.frameNumber,
      renderedFrames: this.renderedFrames,
      droppedFrames: this.droppedFrames,
      pending: this.pending,
      averageFrameMs: this.averageFrameMs(),
      measuredFps: this.measuredFps(),
      maxRenderMs: this.maxRenderMs,
      averageRenderMs: this.renderedFrames ? this.totalRenderMs / this.renderedFrames : 0,
    };
  }
  reset(startMs = 0) {
    this.nowMs = startMs;
    this.lastFrameMs = null;
    this.nextFrameMs = startMs + this.frameIntervalMs;
    this.pending = false;
    this.frameNumber = 0;
    this.callbacks.length = 0;
    this.droppedFrames = 0;
    this.renderedFrames = 0;
    this.totalRenderMs = 0;
    this.maxRenderMs = 0;
    this.history.length = 0;
    this.damagePending = false;
    this.animationPending = false;
    return this;
  }
}
export class IdleTracker {
  constructor(timeoutMs = 300000) {
    this.timeoutMs = timeoutMs;
    this.lastActivityMs = 0;
    this.idle = false;
    this.listeners = [];
  }
  onChange(listener) {
    this.listeners.push(listener);
    return listener;
  }
  activity(nowMs) {
    this.lastActivityMs = nowMs;
    if (this.idle) {
      this.idle = false;
      for (const listener of this.listeners) listener(false, nowMs);
    }
    return false;
  }
  check(nowMs) {
    const shouldIdle = nowMs - this.lastActivityMs >= this.timeoutMs;
    if (shouldIdle && !this.idle) {
      this.idle = true;
      for (const listener of this.listeners) listener(true, nowMs);
    }
    return this.idle;
  }
  idleForMs(nowMs) {
    return Math.max(0, nowMs - this.lastActivityMs);
  }
}
export class PresentationClock {
  constructor(refreshHz = 60) {
    this.refreshHz = refreshHz;
    this.intervalNs = Math.round(1e9 / refreshHz);
    this.sequence = 0;
  }
  nextPresentation(afterMs) {
    const intervalMs = 1000 / this.refreshHz;
    const index = Math.floor(afterMs / intervalMs) + 1;
    this.sequence++;
    return {
      sequence: this.sequence,
      timeMs: index * intervalMs,
      refreshHz: this.refreshHz,
      flags: ["vsync", "hw-clock"],
    };
  }
  feedback(submittedMs, presentedMs) {
    const intervalMs = 1000 / this.refreshHz;
    const latencyMs = Math.max(0, presentedMs - submittedMs);
    return {
      latencyMs,
      framesLate: Math.max(0, Math.round(latencyMs / intervalMs) - 1),
      onTime: latencyMs <= intervalMs + 0.5,
    };
  }
}
export function estimateRefreshFromTimestamps(timestamps) {
  if (timestamps.length < 3) return null;
  const deltas = [];
  for (let i = 1; i < timestamps.length; i++) {
    const delta = timestamps[i] - timestamps[i - 1];
    if (delta > 1 && delta < 100) deltas.push(delta);
  }
  if (deltas.length === 0) return null;
  deltas.sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)];
  return clamp(1000 / median, 10, 500);
}
