import test from "node:test";
import assert from "node:assert/strict";
import {
  Framebuffer,
  Palette,
  PaletteCycler,
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  drawLine,
  drawCircle,
  fillCircle,
  fillTriangle,
  fillPolygon,
  floodFill,
  drawGradientRect,
  Sprite,
  SpriteSheet,
  SpriteAnimation,
  makePawSprite,
  TileMap,
  Camera,
  Raycaster,
  createDemoMap,
  makeTexture,
  ParticleSystem,
  BitmapFont,
  glyphBitmap,
  orderedDither,
  ditherToTwoColors,
  floydSteinberg,
  boxBlur,
  edgeDetect,
  invert,
  GraphicsEngine,
} from "../src/graphics/index.mjs";

test("framebuffer is 640x480 indexed and clips pixels", () => {
  const fb = new Framebuffer();
  assert.equal(fb.width, SCREEN_WIDTH);
  assert.equal(fb.height, SCREEN_HEIGHT);
  assert.equal(fb.pixels.length, 640 * 480);
  assert.equal(fb.setPixel(10, 12, 14), true);
  assert.equal(fb.getPixel(10, 12), 14);
  assert.equal(fb.setPixel(-1, 0, 15), false);
  assert.equal(fb.setPixel(640, 0, 15), false);
  assert.throws(() => fb.setPixel(0, 0, 16), RangeError);
  fb.setClip(0, 0, 5, 5);
  assert.equal(fb.setPixel(9, 9, 15), false);
  fb.resetClip();
  assert.equal(fb.setPixel(9, 9, 15), true);
  assert.equal(fb.countColor(15), 1);
  assert.equal(fb.histogram().reduce((a, b) => a + b, 0), 640 * 480);
});

test("framebuffer copy, scroll, pack and RGBA round trip", () => {
  const fb = new Framebuffer(8, 4, 0);
  fb.setPixel(1, 1, 12);
  fb.setPixel(7, 3, 14);
  const copy = fb.copy();
  assert.equal(copy.equals(fb), true);
  copy.scroll(1, 0, 0);
  assert.equal(copy.getPixel(2, 1), 12);
  const packed = fb.pack4Bit();
  const unpacked = Framebuffer.unpack4Bit(packed, 8, 4);
  assert.equal(unpacked.equals(fb), true);
  const rgba = fb.toRGBA();
  assert.equal(rgba.length, 8 * 4 * 4);
  const fromRgba = Framebuffer.fromRGBA(rgba, 8, 4, fb.palette);
  assert.equal(fromRgba.getPixel(1, 1), 12);
  assert.ok(fb.toPPM().length > 8 * 4 * 3);
  assert.notEqual(fb.checksum(), copy.checksum());
});

test("palette cycling rotates only the requested range", () => {
  const palette = new Palette();
  const before = palette.toHexList();
  palette.cycle(9, 11, 1);
  assert.equal(palette.toHexList()[9], before[11]);
  assert.equal(palette.toHexList()[10], before[9]);
  assert.equal(palette.toHexList()[11], before[10]);
  assert.equal(palette.toHexList()[0], before[0]);
  assert.equal(palette.nearest([250, 250, 250]), 15);
  assert.equal(palette.nearest([0, 0, 0]), 0);
  const cycler = new PaletteCycler(palette, [{ start: 1, end: 3, speed: 10 }]);
  assert.equal(cycler.update(0.25), 2);
});

test("primitives draw line circle triangle polygon and flood fill", () => {
  const fb = new Framebuffer(64, 48, 0);
  drawLine(fb, 2, 2, 20, 2, 15);
  assert.equal(fb.getPixel(10, 2), 15);
  drawCircle(fb, 40, 14, 8, 11);
  assert.ok(fb.countColor(11) > 20);
  fillCircle(fb, 14, 30, 6, 12);
  assert.equal(fb.getPixel(14, 30), 12);
  fillTriangle(fb, 30, 26, 48, 26, 39, 42, 14);
  assert.equal(fb.getPixel(39, 34), 14);
  fillPolygon(fb, [[52, 28], [62, 28], [62, 42], [52, 42]], 10);
  assert.equal(fb.getPixel(57, 35), 10);
  const room = new Framebuffer(20, 20, 0);
  room.fillRect(2, 2, 16, 1, 15);
  room.fillRect(2, 17, 16, 1, 15);
  room.fillRect(2, 2, 1, 16, 15);
  room.fillRect(17, 2, 1, 16, 15);
  const filled = floodFill(room, 10, 10, 13);
  assert.ok(filled > 150);
  assert.equal(room.getPixel(10, 10), 13);
  assert.equal(room.getPixel(0, 0), 0);
  drawGradientRect(fb, 0, 44, 64, 4, [0, 8, 7, 15], "horizontal", true);
  assert.ok(fb.countColor(15) > 0);
});

test("sprite blit honors transparency flip scale and rotation", () => {
  const sprite = Sprite.fromRows([
    ".cc.",
    "c..c",
    "cccc",
  ], { ".": 0, c: 12 }, 0);
  const fb = new Framebuffer(32, 24, 1);
  sprite.blit(fb, 4, 4);
  assert.equal(fb.getPixel(4, 4), 1);
  assert.equal(fb.getPixel(5, 4), 12);
  assert.equal(fb.getPixel(5, 5), 1);
  const flipped = new Framebuffer(32, 24, 1);
  const arrow = Sprite.fromRows(["c...", "cc..", "ccc."], { ".": 0, c: 14 }, 0);
  arrow.blit(flipped, 2, 2, { flipX: true });
  assert.equal(flipped.getPixel(5, 2), 14);
  assert.equal(flipped.getPixel(2, 2), 1);
  const scaled = new Framebuffer(32, 24, 0);
  sprite.blit(scaled, 0, 0, { scale: 3 });
  assert.equal(scaled.getPixel(4, 1), 12);
  assert.equal(scaled.getPixel(1, 1), 0);
  const rotated = new Framebuffer(32, 24, 0);
  const drawn = arrow.blit(rotated, 8, 8, { rotation: Math.PI / 2, scale: 2 });
  assert.ok(drawn > 5);
  assert.ok(rotated.countColor(14) > 5);
});

test("sprite format encodes and decodes RLE with name", () => {
  const paw = makePawSprite();
  paw.name = "sata-andagi-paw";
  const bytes = paw.encode();
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), "PAWSPR01");
  const decoded = Sprite.decode(bytes);
  assert.equal(decoded.name, "sata-andagi-paw");
  assert.equal(decoded.width, paw.width);
  assert.deepEqual([...decoded.pixels], [...paw.pixels]);
  assert.throws(() => Sprite.decode(new Uint8Array([1, 2, 3])), RangeError);
  const sheetSprite = Sprite.fromRows(["ccdd", "ccdd", "eebb", "eebb"], { c: 12, d: 11, e: 14, b: 9 }, 0);
  const sheet = new SpriteSheet(sheetSprite, 2, 2);
  assert.equal(sheet.frameCount, 4);
  assert.equal(sheet.frame(1).getPixel(0, 0), 11);
  const animation = new SpriteAnimation(sheet.allFrames(), 0.1, "pingpong");
  animation.update(0.25);
  assert.equal(animation.frameIndex, 2);
  assert.equal(spriteCollisionWorks(), true);
  function spriteCollisionWorks() {
    const a = Sprite.filled(4, 4, 12);
    const b = Sprite.filled(4, 4, 11);
    return a.collidesWith(b, 0, 0, 3, 3) && !a.collidesWith(b, 0, 0, 10, 10);
  }
});

test("tilemap camera parallax render and AABB collision", () => {
  const map = TileMap.fromRows([
    "##########",
    "#........#",
    "#..##....#",
    "#........#",
    "##########",
  ], { "#": 1, ".": 0 }, 16);
  map.markSolid([1]);
  map.addLayer(0.5);
  map.setTile(2, 1, 2, 1);
  assert.equal(map.isSolidAtPixel(8, 8), true);
  assert.equal(map.isSolidAtPixel(24, 24), false);
  assert.equal(map.rectCollides(40, 40, 12, 12), true);
  const moved = map.moveEntity({ x: 24, y: 24, width: 12, height: 12 }, 40, 0);
  assert.equal(moved.hitX, true);
  assert.ok(moved.x < 48);
  const path = map.findPath(1, 1, 8, 3);
  assert.ok(path.length > 5);
  assert.equal(map.hasLineOfSight(24, 24, 136, 24), true);
  const camera = new Camera(0, 0, 160, 80);
  camera.setBounds(map.pixelWidth, map.pixelHeight);
  camera.centerOn(80, 40);
  assert.equal(camera.x, 0);
  const fb = new Framebuffer(160, 80, 0);
  const drawn = map.renderColored(fb, camera, (tile) => (tile === 1 ? 7 : tile === 2 ? 13 : null));
  assert.ok(drawn > 10);
  assert.equal(fb.getPixel(8, 8), 7);
  camera.clearBounds();
  camera.setPosition(40, 0);
  const parallaxScreen = camera.worldToScreen(100, 40, 0.5);
  const normalScreen = camera.worldToScreen(100, 40, 1);
  assert.ok(parallaxScreen.x > normalScreen.x);
});

test("raycaster DDA finds wall distance tile and side", () => {
  const raycaster = Raycaster.fromRows([
    "11111",
    "10001",
    "10021",
    "10001",
    "11111",
  ], { "0": 0, "1": 1, "2": 2 });
  const east = raycaster.castRay(1.5, 2.5, 0);
  assert.equal(east.hit, true);
  assert.equal(east.tile, 2);
  assert.equal(east.side, 0);
  assert.ok(Math.abs(east.distance - 1.5) < 0.0001);
  const north = raycaster.castRay(1.5, 2.5, -Math.PI / 2);
  assert.equal(north.side, 1);
  assert.ok(Math.abs(north.distance - 1.5) < 0.0001);
  const fan = raycaster.castFan(1.5, 2.5, 0, Math.PI / 3, 9);
  assert.equal(fan.length, 9);
  assert.ok(fan.every((ray) => ray.hit));
});

test("raycaster renders textured walls floor sprites and minimap", () => {
  const raycaster = createDemoMap();
  const fb = new Framebuffer(320, 200, 0);
  const paw = makePawSprite();
  const depth = raycaster.render(fb, { x: 2.5, y: 2.5, angle: 0 }, {
    floorTexture: "checker",
    ceilingTexture: "stars",
    sprites: [{ x: 5.5, y: 2.5, sprite: paw, scale: 0.7 }],
  });
  assert.equal(depth.length, 320);
  assert.ok(depth[160] > 0 && depth[160] < 20);
  const colors = new Set(fb.pixels);
  assert.ok(colors.size >= 6);
  assert.ok(fb.countColor(0) < fb.pixels.length);
  const texture = makeTexture("brick", 64);
  assert.equal(texture.pixels.length, 4096);
  assert.ok(new Set(texture.pixels).size >= 3);
  assert.equal(makeTexture("paw", 64).sample(32, 40), 13);
  const moved = raycaster.moveWithCollision({ x: 1.5, y: 1.5 }, -2, 0, 0.2);
  assert.equal(moved.hitX, true);
  assert.equal(moved.x, 1.5);
  const mini = new Framebuffer(160, 140, 0);
  assert.ok(raycaster.renderMinimap(mini, 0, 0, 8, { x: 2.5, y: 2.5, angle: 0 }) > 0);
});

test("particle system is deterministic and updates physics", () => {
  const a = new ParticleSystem(200, 42);
  const b = new ParticleSystem(200, 42);
  a.explosion(100, 100, 50);
  b.explosion(100, 100, 50);
  assert.equal(a.aliveCount, 50);
  a.update(0.016);
  b.update(0.016);
  const firstA = a.pool.find((p) => p.alive);
  const firstB = b.pool.find((p) => p.alive);
  assert.equal(firstA.x, firstB.x);
  assert.equal(firstA.y, firstB.y);
  const falling = new ParticleSystem(10, 7);
  falling.setGravity(0, 100);
  const particle = falling.spawn({ x: 10, y: 10, vx: 0, vy: 0, life: 2, floorY: 30, bounce: 0.5 });
  for (let i = 0; i < 40; i++) falling.update(0.016);
  assert.ok(particle.y <= 30);
  assert.ok(particle.vy < 80);
  const fb = new Framebuffer(200, 200, 0);
  a.render(fb);
  assert.ok(fb.histogram().slice(1).reduce((sum, n) => sum + n, 0) > 0);
  const emitterSystem = new ParticleSystem(300, 99);
  emitterSystem.addEmitter({ x: 20, y: 20, rate: 60, colors: [14, 12], life: 1 });
  emitterSystem.update(0.05);
  assert.ok(emitterSystem.aliveCount >= 3);
  assert.ok(emitterSystem.stats().totalSpawned >= 3);
});

test("particle presets spawn bounded counts", () => {
  const system = new ParticleSystem(1000, 123);
  assert.equal(system.sparks(10, 10, 20), 20);
  assert.equal(system.smoke(10, 10, 10), 10);
  assert.equal(system.fire(10, 10, 12), 12);
  assert.equal(system.fountain(10, 10, 15), 15);
  assert.equal(system.rain(0, 0, 100, 25), 25);
  assert.equal(system.snow(0, 0, 100, 18), 18);
  assert.equal(system.confetti(50, 50, 30), 30);
  assert.equal(system.aliveCount, 130);
  system.clear();
  assert.equal(system.aliveCount, 0);
});

test("8x8 font renders text measures wraps and shadows", () => {
  const font = new BitmapFont();
  assert.equal(glyphBitmap("A").length, 8);
  assert.ok(glyphBitmap("A").some((row) => row !== 0));
  assert.deepEqual(font.measureText("PAW"), { width: 24, height: 8, lines: 1 });
  assert.deepEqual(font.wrapText("sata andagi cloud", 64), ["sata", "andagi", "cloud"]);
  const fb = new Framebuffer(160, 64, 0);
  const drawn = font.drawText(fb, "OSAKA 123", 4, 4, { color: 15, shadow: 8, scale: 2 });
  assert.ok(drawn > 100);
  assert.ok(fb.countColor(15) > 50);
  assert.ok(fb.countColor(8) > 10);
  const box = new Framebuffer(160, 64, 0);
  font.drawTextBox(box, "temple paw graphics engine", 2, 2, 120, 44, {
    color: 14,
    background: 1,
    border: 15,
  });
  assert.equal(box.getPixel(2, 2), 15);
  assert.ok(box.countColor(14) > 20);
});

test("filters dither blur edge detect and invert pixels", () => {
  const fb = new Framebuffer(48, 32, 7);
  fb.fillRect(8, 8, 32, 16, 15);
  const edges = edgeDetect(fb, { threshold: 80, edgeColor: 12, background: 0 });
  assert.ok(edges > 20);
  assert.ok(fb.countColor(12) > 20);
  const gradient = new Framebuffer(64, 32, 0);
  drawGradientRect(gradient, 0, 0, 64, 32, [0, 8, 7, 15], "horizontal", false);
  ditherToTwoColors(gradient, 0, 15, { matrixSize: 4 });
  assert.ok(gradient.countColor(0) > 0);
  assert.ok(gradient.countColor(15) > 0);
  assert.equal(new Set(gradient.pixels).size, 2);
  const ordered = new Framebuffer(32, 32, 7);
  orderedDither(ordered, { strength: 240 });
  assert.ok(new Set(ordered.pixels).size >= 2);
  const floyd = new Framebuffer(32, 32, 7);
  floydSteinberg(floyd, { allowed: [0, 15] });
  assert.ok(floyd.countColor(0) > 0);
  assert.ok(floyd.countColor(15) > 0);
  const blur = new Framebuffer(32, 32, 0);
  blur.fillRect(14, 14, 4, 4, 15);
  boxBlur(blur, 1);
  assert.ok(blur.countColor(0) < 32 * 32);
  assert.ok(new Set(blur.pixels).size >= 2);
  const inverted = new Framebuffer(4, 4, 0);
  invert(inverted);
  assert.equal(inverted.getPixel(0, 0), 15);
});

test("graphics engine integrates palette cycle particles and text", () => {
  const engine = new GraphicsEngine(160, 100);
  engine.clear(1);
  engine.addPaletteCycle(9, 13, 20);
  engine.particles.explosion(80, 50, 40);
  engine.update(0.05);
  engine.renderParticles();
  engine.text("PAW", 8, 8, { color: 15, scale: 2 });
  const presented = engine.present();
  assert.equal(presented.frame, 1);
  assert.ok(presented.checksum > 0);
  assert.equal(engine.toRGBA().length, 160 * 100 * 4);
});
