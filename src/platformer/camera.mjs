import { clamp, damp, lerp } from "./math.mjs";
import { SeededRng, cloudDensityAt } from "./rng.mjs";
export const THEMES = Object.freeze({
  "sata-sky": {
    skyTop: "#aee7ff", skyBottom: "#fff3d6", sun: "#ffd166",
    farCloud: "#ffffff", nearCloud: "#ffe9f3", ground: "#f4b860",
    groundTop: "#fff0c9", accent: "#ff8fb3", hill: "#b8e6c9",
  },
  "cloud-picnic": {
    skyTop: "#bde0fe", skyBottom: "#fefae0", sun: "#ffcf56",
    farCloud: "#ffffff", nearCloud: "#e0fbfc", ground: "#90c695",
    groundTop: "#d8f3dc", accent: "#ffafcc", hill: "#95d5b2",
  },
  "bakery-wind": {
    skyTop: "#ffd6a5", skyBottom: "#fff1e6", sun: "#ff9e5e",
    farCloud: "#fff7ed", nearCloud: "#ffe5d9", ground: "#c98a5a",
    groundTop: "#f4d8b2", accent: "#e76f51", hill: "#e9c46a",
  },
  "sorbet-dusk": {
    skyTop: "#cdb4db", skyBottom: "#ffc8dd", sun: "#ffafcc",
    farCloud: "#f1e6ff", nearCloud: "#ffe5ec", ground: "#7f6aa8",
    groundTop: "#b8a9d9", accent: "#ff8fab", hill: "#9d8bc4",
  },
  "mochi-garden": {
    skyTop: "#caffbf", skyBottom: "#fdffb6", sun: "#ffe66d",
    farCloud: "#ffffff", nearCloud: "#eaffea", ground: "#6abf7b",
    groundTop: "#c8f7c5", accent: "#ff8fb3", hill: "#95d5b2",
  },
  "storm-tea": {
    skyTop: "#6c7a9c", skyBottom: "#b8c7e0", sun: "#e8ecf5",
    farCloud: "#aab6cc", nearCloud: "#d5dcee", ground: "#5a6480",
    groundTop: "#8d99b8", accent: "#ffd166", hill: "#7785a3",
  },
  "night-snack": {
    skyTop: "#2b2d5c", skyBottom: "#6a5a9c", sun: "#f4f1de",
    farCloud: "#4a4e7a", nearCloud: "#6a6ea8", ground: "#3d4066",
    groundTop: "#5a5e8a", accent: "#ffe27a", hill: "#4a4e7a",
  },
});
export function themeFor(name) {
  return THEMES[name] ?? THEMES["sata-sky"];
}
export class Camera {
  constructor(options = {}) {
    this.viewWidth = options.viewWidth ?? 480;
    this.viewHeight = options.viewHeight ?? 270;
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.lookaheadX = options.lookaheadX ?? 54;
    this.lookaheadY = options.lookaheadY ?? 22;
    this.smoothing = options.smoothing ?? 5.2;
    this.deadZoneWidth = options.deadZoneWidth ?? 34;
    this.deadZoneHeight = options.deadZoneHeight ?? 26;
    this.shakeMagnitude = 0;
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.shakeSeed = 12345;
    this.offsetX = 0;
    this.offsetY = 0;
    this.bounds = null;
    this.targetX = this.x;
    this.targetY = this.y;
  }
  setBounds(pixelWidth, pixelHeight) {
    this.bounds = { width: pixelWidth, height: pixelHeight };
    this.clampToBounds();
  }
  clampToBounds() {
    if (!this.bounds) {
      return;
    }
    const maxX = Math.max(0, this.bounds.width - this.viewWidth);
    const maxY = Math.max(0, this.bounds.height - this.viewHeight);
    this.x = clamp(this.x, 0, maxX);
    this.y = clamp(this.y, 0, maxY);
    this.targetX = clamp(this.targetX, 0, maxX);
    this.targetY = clamp(this.targetY, 0, maxY);
  }
  snapTo(centerX, centerY) {
    this.x = centerX - this.viewWidth / 2;
    this.y = centerY - this.viewHeight / 2;
    this.targetX = this.x;
    this.targetY = this.y;
    this.clampToBounds();
  }
  addShake(magnitude, duration = 0.32) {
    this.shakeMagnitude = Math.max(this.shakeMagnitude, magnitude);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }
  update(dt, target, velocity = { x: 0, y: 0 }) {
    const lookX = clamp(velocity.x * 0.32, -this.lookaheadX, this.lookaheadX);
    const lookY = clamp(velocity.y * 0.14, -this.lookaheadY, this.lookaheadY * 1.5);
    const desiredCenterX = target.x + lookX;
    const desiredCenterY = target.y + lookY;
    const currentCenterX = this.x + this.viewWidth / 2;
    const currentCenterY = this.y + this.viewHeight / 2;
    let goalX = this.x;
    let goalY = this.y;
    if (Math.abs(desiredCenterX - currentCenterX) > this.deadZoneWidth / 2) {
      goalX = desiredCenterX - this.viewWidth / 2;
    }
    if (Math.abs(desiredCenterY - currentCenterY) > this.deadZoneHeight / 2) {
      goalY = desiredCenterY - this.viewHeight / 2;
    }
    this.targetX = goalX;
    this.targetY = goalY;
    this.x = damp(this.x, goalX, this.smoothing, dt);
    this.y = damp(this.y, goalY, this.smoothing * 0.92, dt);
    this.clampToBounds();
    this.updateShake(dt);
    return { x: this.x, y: this.y };
  }
  updateShake(dt) {
    if (this.shakeTime <= 0) {
      this.offsetX = 0;
      this.offsetY = 0;
      this.shakeMagnitude = 0;
      return;
    }
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    const ratio = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
    const strength = this.shakeMagnitude * ratio * ratio;
    this.shakeSeed = (Math.imul(this.shakeSeed, 1103515245) + 12345) & 0x7fffffff;
    const randX = (this.shakeSeed % 1000) / 500 - 1;
    this.shakeSeed = (Math.imul(this.shakeSeed, 1103515245) + 12345) & 0x7fffffff;
    const randY = (this.shakeSeed % 1000) / 500 - 1;
    this.offsetX = randX * strength;
    this.offsetY = randY * strength;
    if (this.shakeTime === 0) {
      this.shakeMagnitude = 0;
      this.shakeDuration = 0;
    }
  }
  get renderX() {
    return this.x + this.offsetX;
  }
  get renderY() {
    return this.y + this.offsetY;
  }
  worldToScreen(x, y) {
    return { x: x - this.renderX, y: y - this.renderY };
  }
  screenToWorld(x, y) {
    return { x: x + this.renderX, y: y + this.renderY };
  }
  visibleRect(margin = 32) {
    return {
      x: this.renderX - margin,
      y: this.renderY - margin,
      w: this.viewWidth + margin * 2,
      h: this.viewHeight + margin * 2,
    };
  }
  isVisible(rect, margin = 24) {
    const view = this.visibleRect(margin);
    return rect.x + rect.w > view.x && rect.x < view.x + view.w &&
      rect.y + rect.h > view.y && rect.y < view.y + view.h;
  }
  snapshot() {
    return { x: this.x, y: this.y, viewWidth: this.viewWidth, viewHeight: this.viewHeight };
  }
  restore(snapshot) {
    this.x = snapshot.x ?? 0;
    this.y = snapshot.y ?? 0;
    this.targetX = this.x;
    this.targetY = this.y;
    this.clampToBounds();
    return this;
  }
}
export class ParallaxLayer {
  constructor(options) {
    this.name = options.name;
    this.factorX = options.factorX;
    this.factorY = options.factorY ?? options.factorX * 0.6;
    this.color = options.color;
    this.items = options.items ?? [];
    this.repeatWidth = options.repeatWidth ?? 960;
    this.baseY = options.baseY ?? 0;
  }
  offsetFor(camera) {
    return {
      x: -camera.renderX * this.factorX,
      y: -camera.renderY * this.factorY,
    };
  }
  visibleItems(camera) {
    const offset = this.offsetFor(camera);
    const visible = [];
    for (const item of this.items) {
      for (let repeat = -1; repeat <= 1; repeat += 1) {
        const screenX = item.x + repeat * this.repeatWidth + offset.x % this.repeatWidth;
        const screenY = item.y + this.baseY + offset.y;
        if (screenX + item.w < -40 || screenX > camera.viewWidth + 40) {
          continue;
        }
        visible.push({ ...item, screenX, screenY, layer: this.name, color: item.color ?? this.color });
      }
    }
    return visible;
  }
}
export function buildParallax(themeName = "sata-sky", seed = 7, levelWidth = 960) {
  const theme = themeFor(themeName);
  const rng = new SeededRng(`${themeName}:${seed}`);
  const repeatWidth = Math.max(640, Math.min(1280, levelWidth));
  const stars = [];
  for (let index = 0; index < 70; index += 1) {
    stars.push({
      kind: "star",
      x: rng.range(0, repeatWidth),
      y: rng.range(4, 150),
      w: rng.range(2, 4),
      h: rng.range(2, 4),
      twinkle: rng.range(0, Math.PI * 2),
    });
  }
  const farClouds = [];
  for (let index = 0; index < 16; index += 1) {
    const x = rng.range(0, repeatWidth);
    const y = rng.range(18, 130);
    farClouds.push({
      kind: "cloud",
      x,
      y,
      w: rng.range(70, 150),
      h: rng.range(20, 36),
      density: cloudDensityAt(x, y, rng.int(1, 9999)),
    });
  }
  const hills = [];
  for (let index = 0; index < 9; index += 1) {
    hills.push({
      kind: "hill",
      x: (repeatWidth / 9) * index + rng.range(-24, 24),
      y: rng.range(168, 205),
      w: rng.range(150, 260),
      h: rng.range(52, 96),
    });
  }
  const nearClouds = [];
  for (let index = 0; index < 12; index += 1) {
    nearClouds.push({
      kind: "cloud",
      x: rng.range(0, repeatWidth),
      y: rng.range(28, 190),
      w: rng.range(48, 104),
      h: rng.range(16, 28),
      density: rng.range(0.35, 1),
    });
  }
  const floatingSata = [];
  for (let index = 0; index < 10; index += 1) {
    floatingSata.push({
      kind: "sataSilhouette",
      x: rng.range(0, repeatWidth),
      y: rng.range(36, 170),
      w: rng.range(14, 26),
      h: rng.range(14, 26),
      rotation: rng.range(-0.5, 0.5),
    });
  }
  return [
    new ParallaxLayer({ name: "stars", factorX: 0.05, factorY: 0.02, color: "#ffffff", items: stars, repeatWidth }),
    new ParallaxLayer({ name: "farClouds", factorX: 0.16, factorY: 0.08, color: theme.farCloud, items: farClouds, repeatWidth }),
    new ParallaxLayer({ name: "hills", factorX: 0.34, factorY: 0.16, color: theme.hill, items: hills, repeatWidth }),
    new ParallaxLayer({ name: "floatingSata", factorX: 0.46, factorY: 0.22, color: theme.accent, items: floatingSata, repeatWidth }),
    new ParallaxLayer({ name: "nearClouds", factorX: 0.62, factorY: 0.3, color: theme.nearCloud, items: nearClouds, repeatWidth }),
  ];
}
export function parallaxDrawList(layers, camera, time = 0) {
  const commands = [];
  for (const layer of layers) {
    for (const item of layer.visibleItems(camera)) {
      const bob = item.kind === "sataSilhouette" ? Math.sin(time * 1.4 + item.x * 0.02) * 3 : 0;
      const alpha = item.kind === "star"
        ? 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(time * 2.2 + (item.twinkle ?? 0)))
        : item.kind === "cloud"
          ? 0.45 + 0.45 * (item.density ?? 0.7)
          : 0.85;
      commands.push({
        type: item.kind,
        layer: layer.name,
        x: item.screenX,
        y: item.screenY + bob,
        w: item.w,
        h: item.h,
        color: item.color,
        alpha,
        rotation: item.rotation ?? 0,
      });
    }
  }
  return commands;
}
export function skyGradientStops(themeName, timeOfDay = 0.5) {
  const theme = themeFor(themeName);
  const warm = clamp(1 - Math.abs(timeOfDay - 0.5) * 2, 0, 1);
  return [
    { offset: 0, color: theme.skyTop },
    { offset: lerp(0.45, 0.7, warm), color: theme.skyBottom },
    { offset: 1, color: theme.nearCloud },
  ];
}
