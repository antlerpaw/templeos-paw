import { SeededRandom, ValueNoise1D, clamp, clamp01, damp, lerp } from "./math.mjs";
export class EyeBlinkController {
  constructor(options = {}) {
    this.random = new SeededRandom(options.seed ?? 1234);
    this.minInterval = options.minInterval ?? 1.8;
    this.maxInterval = options.maxInterval ?? 5.2;
    this.closeDuration = options.closeDuration ?? 0.07;
    this.closedDuration = options.closedDuration ?? 0.05;
    this.openDuration = options.openDuration ?? 0.14;
    this.doubleBlinkChance = options.doubleBlinkChance ?? 0.16;
    this.state = "open";
    this.timer = this.nextInterval();
    this.phaseTime = 0;
    this.openness = 1;
    this.blinkCount = 0;
    this.pendingDouble = false;
    this.enabled = options.enabled !== false;
  }
  nextInterval() {
    return this.random.range(this.minInterval, this.maxInterval);
  }
  forceBlink(double = false) {
    this.state = "closing";
    this.phaseTime = 0;
    this.pendingDouble = double;
    return this;
  }
  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      this.state = "open";
      this.openness = 1;
    }
    return this;
  }
  update(dt) {
    if (!this.enabled) return 1;
    this.phaseTime += dt;
    if (this.state === "open") {
      this.openness = 1;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = "closing";
        this.phaseTime = 0;
        this.pendingDouble = this.random.next() < this.doubleBlinkChance;
      }
    } else if (this.state === "closing") {
      const t = clamp01(this.phaseTime / this.closeDuration);
      this.openness = 1 - t * t;
      if (t >= 1) {
        this.state = "closed";
        this.phaseTime = 0;
        this.openness = 0;
      }
    } else if (this.state === "closed") {
      this.openness = 0;
      if (this.phaseTime >= this.closedDuration) {
        this.state = "opening";
        this.phaseTime = 0;
      }
    } else if (this.state === "opening") {
      const t = clamp01(this.phaseTime / this.openDuration);
      this.openness = 1 - (1 - t) * (1 - t);
      if (t >= 1) {
        this.openness = 1;
        this.blinkCount += 1;
        if (this.pendingDouble) {
          this.pendingDouble = false;
          this.state = "closing";
          this.phaseTime = 0;
        } else {
          this.state = "open";
          this.phaseTime = 0;
          this.timer = this.nextInterval();
        }
      }
    }
    return this.openness;
  }
  applyTo(store, weight = 1) {
    const value = lerp(1, this.openness, weight);
    if (store.has("ParamEyeLOpen")) store.multiply("ParamEyeLOpen", value, { source: "blink" });
    if (store.has("ParamEyeROpen")) store.multiply("ParamEyeROpen", value, { source: "blink" });
    return value;
  }
}
export class BreathController {
  constructor(options = {}) {
    this.rate = options.rate ?? 0.22;
    this.phase = options.phase ?? 0;
    this.amplitude = options.amplitude ?? 1;
    this.noise = new ValueNoise1D(options.seed ?? 41);
    this.value = 0;
    this.time = 0;
  }
  update(dt) {
    this.time += dt;
    const cycle = this.time * this.rate * Math.PI * 2 + this.phase;
    const main = Math.sin(cycle);
    const harmonic = Math.sin(cycle * 2.37 + 1.1) * 0.16;
    const drift = this.noise.fbm(this.time * 0.11, 2) * 0.1;
    this.value = clamp01(0.5 + (main + harmonic + drift) * 0.42 * this.amplitude);
    return this.value;
  }
  chestOffset() {
    return (this.value - 0.5) * 0.018;
  }
  shoulderAngle() {
    return (this.value - 0.5) * 1.6;
  }
  applyTo(store, weight = 1) {
    if (store.has("ParamBreath")) store.set("ParamBreath", this.value, { weight, source: "breath" });
    if (store.has("ParamBodyAngleY")) store.add("ParamBodyAngleY", this.shoulderAngle() * weight, { source: "breath" });
    return this.value;
  }
}
export const VisemeShapes = Object.freeze({
  silence: { open: 0, form: 0 },
  a: { open: 1, form: 0.15 },
  i: { open: 0.32, form: 1 },
  u: { open: 0.38, form: -1 },
  e: { open: 0.58, form: 0.72 },
  o: { open: 0.78, form: -0.72 },
  m: { open: 0.04, form: 0.1 },
  f: { open: 0.18, form: 0.45 },
});
export class LipSyncController {
  constructor(options = {}) {
    this.attack = options.attack ?? 22;
    this.release = options.release ?? 10;
    this.gain = options.gain ?? 1.35;
    this.noiseFloor = options.noiseFloor ?? 0.025;
    this.smoothedVolume = 0;
    this.open = 0;
    this.form = 0;
    this.viseme = "silence";
    this.visemeWeights = { silence: 1 };
    this.enabled = options.enabled !== false;
  }
  setViseme(viseme, weight = 1) {
    if (!VisemeShapes[viseme]) return this;
    this.viseme = viseme;
    this.visemeWeights = { [viseme]: clamp01(weight), silence: 1 - clamp01(weight) };
    return this;
  }
  blendVisemes(weights) {
    const total = Object.values(weights).reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
    this.visemeWeights = {};
    for (const [name, value] of Object.entries(weights)) {
      if (VisemeShapes[name]) this.visemeWeights[name] = Math.max(0, value) / total;
    }
    const dominant = Object.entries(this.visemeWeights).sort((a, b) => b[1] - a[1])[0];
    this.viseme = dominant ? dominant[0] : "silence";
    return this;
  }
  shapeFromWeights() {
    let open = 0;
    let form = 0;
    for (const [name, weight] of Object.entries(this.visemeWeights)) {
      const shape = VisemeShapes[name] || VisemeShapes.silence;
      open += shape.open * weight;
      form += shape.form * weight;
    }
    return { open, form };
  }
  update(dt, volume = 0) {
    if (!this.enabled) {
      this.open = damp(this.open, 0, 12, dt);
      this.form = damp(this.form, 0, 12, dt);
      return { open: this.open, form: this.form };
    }
    const gated = Math.max(0, clamp01(volume) - this.noiseFloor) / Math.max(1e-9, 1 - this.noiseFloor);
    const lambda = gated > this.smoothedVolume ? this.attack : this.release;
    this.smoothedVolume = damp(this.smoothedVolume, gated, lambda, dt);
    const shape = this.shapeFromWeights();
    const hasViseme = this.viseme !== "silence";
    const targetOpen = clamp01(this.smoothedVolume * this.gain * (hasViseme ? Math.max(0.25, shape.open) : 1));
    const targetForm = hasViseme ? shape.form * clamp01(this.smoothedVolume * 2) : Math.sin(this.smoothedVolume * 9) * 0.18 * this.smoothedVolume;
    this.open = damp(this.open, targetOpen, 28, dt);
    this.form = damp(this.form, targetForm, 18, dt);
    return { open: this.open, form: this.form, volume: this.smoothedVolume };
  }
  updateFromSamples(dt, samples) {
    if (!samples?.length) return this.update(dt, 0);
    let sumSquares = 0;
    for (const sample of samples) sumSquares += sample * sample;
    const rms = Math.sqrt(sumSquares / samples.length);
    return this.update(dt, clamp01(rms * 2.4));
  }
  applyTo(store, weight = 1) {
    if (store.has("ParamMouthOpenY")) store.set("ParamMouthOpenY", this.open, { weight, source: "lipsync" });
    if (store.has("ParamMouthForm")) store.add("ParamMouthForm", this.form * weight, { source: "lipsync" });
    return this;
  }
}
export class GazeController {
  constructor(options = {}) {
    this.x = 0;
    this.y = 0;
    this.targetX = 0;
    this.targetY = 0;
    this.smoothing = options.smoothing ?? 9;
    this.random = new SeededRandom(options.seed ?? 99);
    this.saccadeTimer = this.random.range(0.8, 2.4);
    this.saccadeEnabled = options.saccade !== false;
    this.maxX = options.maxX ?? 1;
    this.maxY = options.maxY ?? 1;
  }
  lookAt(x, y) {
    this.targetX = clamp(x, -this.maxX, this.maxX);
    this.targetY = clamp(y, -this.maxY, this.maxY);
    return this;
  }
  lookAtPoint(point, center, radius = 1) {
    const dx = (point.x - center.x) / Math.max(1e-9, radius);
    const dy = (point.y - center.y) / Math.max(1e-9, radius);
    return this.lookAt(dx, -dy);
  }
  center() {
    return this.lookAt(0, 0);
  }
  update(dt) {
    this.saccadeTimer -= dt;
    if (this.saccadeEnabled && this.saccadeTimer <= 0) {
      this.saccadeTimer = this.random.range(0.7, 2.8);
      this.targetX = clamp(this.targetX + this.random.range(-0.16, 0.16), -this.maxX, this.maxX);
      this.targetY = clamp(this.targetY + this.random.range(-0.1, 0.1), -this.maxY, this.maxY);
    }
    this.x = damp(this.x, this.targetX, this.smoothing, dt);
    this.y = damp(this.y, this.targetY, this.smoothing, dt);
    return { x: this.x, y: this.y };
  }
  applyTo(store, weight = 1) {
    if (store.has("ParamEyeBallX")) store.set("ParamEyeBallX", this.x, { weight, source: "gaze" });
    if (store.has("ParamEyeBallY")) store.set("ParamEyeBallY", this.y, { weight, source: "gaze" });
    if (store.has("ParamAngleX")) store.add("ParamAngleX", this.x * 7 * weight, { source: "gaze" });
    if (store.has("ParamAngleY")) store.add("ParamAngleY", this.y * 5 * weight, { source: "gaze" });
    return this;
  }
}
export class IdleAnimator {
  constructor(options = {}) {
    this.blink = new EyeBlinkController(options.blink);
    this.breath = new BreathController(options.breath);
    this.lipSync = new LipSyncController(options.lipSync);
    this.gaze = new GazeController(options.gaze);
    this.noiseX = new ValueNoise1D(options.seed ?? 17);
    this.noiseY = new ValueNoise1D((options.seed ?? 17) + 101);
    this.noiseZ = new ValueNoise1D((options.seed ?? 17) + 202);
    this.time = 0;
    this.swayAmount = options.swayAmount ?? 1;
    this.enabled = options.enabled !== false;
  }
  update(dt, input = {}) {
    this.time += dt;
    this.blink.update(dt);
    this.breath.update(dt);
    this.lipSync.update(dt, input.volume ?? 0);
    if (input.look) this.gaze.lookAt(input.look.x, input.look.y);
    this.gaze.update(dt);
    return this;
  }
  headSway() {
    return {
      x: this.noiseX.fbm(this.time * 0.16, 3) * 3.4 * this.swayAmount,
      y: this.noiseY.fbm(this.time * 0.13 + 40, 3) * 2.1 * this.swayAmount,
      z: this.noiseZ.fbm(this.time * 0.11 + 80, 3) * 1.7 * this.swayAmount,
    };
  }
  applyTo(store, options = {}) {
    if (!this.enabled) return this;
    const sway = this.headSway();
    const swayWeight = options.swayWeight ?? 0.55;
    if (store.has("ParamAngleX")) store.add("ParamAngleX", sway.x * swayWeight, { source: "idle" });
    if (store.has("ParamAngleY")) store.add("ParamAngleY", sway.y * swayWeight, { source: "idle" });
    if (store.has("ParamAngleZ")) store.add("ParamAngleZ", sway.z * swayWeight, { source: "idle" });
    this.breath.applyTo(store, options.breathWeight ?? 1);
    this.gaze.applyTo(store, options.gazeWeight ?? 1);
    this.blink.applyTo(store, options.blinkWeight ?? 1);
    if (options.lipSync !== false) this.lipSync.applyTo(store, options.lipSyncWeight ?? 1);
    return this;
  }
  snapshot() {
    return {
      time: this.time,
      blinkOpenness: this.blink.openness,
      blinkCount: this.blink.blinkCount,
      breath: this.breath.value,
      mouthOpen: this.lipSync.open,
      mouthForm: this.lipSync.form,
      gaze: { x: this.gaze.x, y: this.gaze.y },
      sway: this.headSway(),
    };
  }
}
export function volumeFromAnalyser(analyser, buffer = null) {
  if (!analyser) return 0;
  const data = buffer || new Uint8Array(analyser.fftSize || 2048);
  if (typeof analyser.getByteTimeDomainData === "function") {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const value of data) {
      const centered = (value - 128) / 128;
      sum += centered * centered;
    }
    return clamp01(Math.sqrt(sum / data.length) * 2.6);
  }
  return 0;
}
