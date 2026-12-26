export * from "./palette.mjs";
export * from "./framebuffer.mjs";
export * from "./primitives.mjs";
export * from "./sprite.mjs";
export * from "./tilemap.mjs";
export * from "./raycaster.mjs";
export * from "./particles.mjs";
export * from "./font.mjs";
export * from "./filters.mjs";
import { Framebuffer, SCREEN_WIDTH, SCREEN_HEIGHT } from "./framebuffer.mjs";
import { Palette, PaletteCycler } from "./palette.mjs";
import { ParticleSystem } from "./particles.mjs";
import { BitmapFont } from "./font.mjs";
import { Camera } from "./tilemap.mjs";
export class GraphicsEngine {
  constructor(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
    this.screen = new Framebuffer(width, height);
    this.palette = new Palette();
    this.screen.palette = this.palette;
    this.particles = new ParticleSystem(3000);
    this.font = new BitmapFont();
    this.camera = new Camera(0, 0, width, height);
    this.cycler = new PaletteCycler(this.palette);
    this.time = 0;
    this.frame = 0;
  }
  get width() {
    return this.screen.width;
  }
  get height() {
    return this.screen.height;
  }
  clear(color = 0) {
    this.screen.clear(color);
    return this.screen;
  }
  setPalette(palette) {
    this.palette = palette;
    this.screen.palette = palette;
    this.cycler.palette = palette;
    return this;
  }
  addPaletteCycle(start, end, speed = 4, direction = 1) {
    return this.cycler.addRange({ start, end, speed, direction });
  }
  update(dt) {
    this.time += dt;
    this.cycler.update(dt);
    this.particles.update(dt);
    this.camera.update(dt);
    return this;
  }
  renderParticles() {
    return this.particles.render(this.screen);
  }
  text(value, x, y, options = {}) {
    return this.font.drawText(this.screen, value, x, y, options);
  }
  present() {
    this.frame++;
    return {
      frame: this.frame,
      time: this.time,
      dirty: this.screen.takeDirty(),
      checksum: this.screen.checksum(),
      pixels: this.screen.pixels,
      palette: this.palette,
    };
  }
  toRGBA() {
    return this.screen.toRGBA(this.palette);
  }
}
export function createGraphicsEngine(width = SCREEN_WIDTH, height = SCREEN_HEIGHT) {
  return new GraphicsEngine(width, height);
}
