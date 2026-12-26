import test from "node:test";
import assert from "node:assert/strict";
import {
  Affine,
  BlendShape,
  CanvasRenderer,
  DeformerTree,
  Easings,
  Expression,
  ExpressionManager,
  EyeBlinkController,
  BreathController,
  GazeController,
  HairStrand,
  HitTester,
  KeyformGrid2D,
  LipSyncController,
  Live2DRuntime,
  Mesh,
  ModelParseError,
  Motion,
  MotionCurve,
  MotionPlayer,
  ParameterStore,
  Pendulum,
  PhysicsSystem,
  RotationDeformer,
  SeededRandom,
  SkinWeights,
  Vec2,
  WarpDeformer,
  bilinearSample,
  bilinearWeights,
  buildDrawList,
  computeDistanceSkinWeights,
  countCommands,
  createSampleModel,
  createStandardParameterStore,
  cubicBezier1D,
  drawListToCommands,
  ellipseMesh,
  evaluateBezierSegment,
  gridMesh,
  meshFromOutline,
  modelToScreenPoint,
  parseCubismCurveSegments,
  parseModel,
  parseModelSettings,
  pointInPolygon,
  screenToModelPoint,
  smoothSkinWeights,
  subdivideMesh,
  textureTriangleTransform,
  triangulatePolygon,
  weldVertices,
} from "../src/live2d/index.mjs";
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const nearPoint = (p, x, y, eps = 1e-6) => {
  near(p.x, x, eps);
  near(p.y, y, eps);
};
test("vec2 and affine compose, invert, rotate around pivot", () => {
  nearPoint(new Vec2(1, 0).rotate(Math.PI / 2), 0, 1);
  nearPoint(new Vec2(2, 1).rotate(Math.PI, new Vec2(1, 1)), 0, 1);
  const m = Affine.fromTRS([3, 4], Math.PI / 2, [2, 1]);
  nearPoint(m.invert().apply(m.apply(new Vec2(0.5, -2))), 0.5, -2, 1e-9);
  near(Affine.rotation(0.3).determinant(), 1, 1e-12);
});
test("bezier evaluation solves x for y and easings are bounded at ends", () => {
  near(cubicBezier1D(0, 0, 1, 1, 0.5), 0.5);
  const y = evaluateBezierSegment(new Vec2(0, 0), new Vec2(0.2, 1), new Vec2(0.8, 1), new Vec2(1, 0), 0.5);
  assert.ok(y > 0.7);
  for (const fn of Object.values(Easings)) {
    near(fn(0), 0, 1e-9);
    near(fn(1), 1, 1e-9);
  }
});
test("ear clipping triangulates a concave polygon", () => {
  const pts = [[0, 0], [2, 0], [2, 2], [1, 1], [0, 2]].map((p) => Vec2.from(p));
  const indices = triangulatePolygon(pts);
  assert.equal(indices.length, 9);
  assert.equal(pointInPolygon(new Vec2(1, 0.4), pts), true);
  assert.equal(pointInPolygon(new Vec2(1, 1.7), pts), false);
});
test("seeded random is deterministic", () => {
  const a = new SeededRandom("osaka");
  const b = new SeededRandom("osaka");
  assert.deepEqual([a.next(), a.next(), a.int(1, 6)], [b.next(), b.next(), b.int(1, 6)]);
});
test("parameters clamp, normalize, repeat, blend and notify", () => {
  const store = new ParameterStore([
    { id: "ParamAngleX", min: -30, max: 30, default: 0 },
    { id: "ParamLoop", min: 0, max: 1, default: 0, repeat: true },
  ]);
  let seen = null;
  store.onChange("ParamAngleX", (event) => { seen = event.value; });
  store.set("ParamAngleX", 99);
  assert.equal(store.get("ParamAngleX"), 30);
  assert.equal(seen, 30);
  near(store.getNormalized("ParamAngleX"), 1);
  store.setNormalized("ParamAngleX", 0.25);
  near(store.get("ParamAngleX"), -15);
  store.set("ParamLoop", 1.25);
  near(store.get("ParamLoop"), 0.25);
  store.add("ParamAngleX", 5);
  near(store.get("ParamAngleX"), -10);
  store.applyBlend("ParamAngleX", 2, "multiply", 1);
  near(store.get("ParamAngleX"), -20);
  assert.throws(() => store.get("Nope"), /unknown parameter/);
});
test("standard parameters and snapshots round-trip", () => {
  const store = createStandardParameterStore();
  assert.ok(store.has("ParamEyeLOpen"));
  store.set("ParamMouthOpenY", 0.7);
  const snap = store.snapshot();
  store.reset();
  assert.equal(store.get("ParamMouthOpenY"), 0);
  store.restore(snap);
  near(store.get("ParamMouthOpenY"), 0.7);
  const restored = ParameterStore.fromJSON(store.toJSON());
  near(restored.get("ParamMouthOpenY"), 0.7);
});
test("warp deformer bilinear grid moves center by control offsets", () => {
  const warp = new WarpDeformer({ id: "w", cols: 3, rows: 3, bounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 } });
  nearPoint(warp.deformPoint(new Vec2(0.25, -0.5)), 0.25, -0.5);
  warp.setControlPoint(1, 1, new Vec2(0.4, 0.2));
  nearPoint(warp.deformPoint(new Vec2(0, 0)), 0.4, 0.2);
  const mid = warp.deformPoint(new Vec2(0.5, 0));
  assert.ok(mid.x > 0.5 && mid.x < 0.9);
  const weights = bilinearWeights(3, 3, 0.5, 0.5);
  near(weights.reduce((s, w) => s + w.weight, 0), 1);
  nearPoint(bilinearSample(warp.restGrid, 3, 3, 0, 1), -1, 1);
});
test("warp keyforms interpolate between parameter keys", () => {
  const store = createStandardParameterStore();
  const offsets = Array.from({ length: 9 }, () => [0.2, 0]);
  const zero = Array.from({ length: 9 }, () => [0, 0]);
  const warp = new WarpDeformer({
    id: "w", cols: 3, rows: 3, bounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 },
    keyforms: [
      { parameterId: "ParamAngleX", key: 0, offsets: zero },
      { parameterId: "ParamAngleX", key: 30, offsets },
    ],
  });
  store.set("ParamAngleX", 15);
  warp.applyKeyforms(store);
  nearPoint(warp.deformPoint(new Vec2(0, 0)), 0.1, 0);
  store.set("ParamAngleX", 30);
  warp.applyKeyforms(store);
  nearPoint(warp.deformPoint(new Vec2(0, 0)), 0.2, 0);
});
test("rotation deformer and tree chain parents before children", () => {
  const rot = new RotationDeformer({ id: "r", pivot: [1, 0], angle: 90 });
  nearPoint(rot.deformPoint(new Vec2(2, 0)), 1, 1, 1e-9);
  const tree = new DeformerTree([
    { id: "parent", type: "rotation", pivot: [0, 0], angle: 90 },
    { id: "child", type: "warp", parentId: "parent", cols: 2, rows: 2, bounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 } },
  ]);
  assert.deepEqual(tree.chainFor("child").map((d) => d.id), ["parent", "child"]);
  nearPoint(tree.deformPoint(new Vec2(1, 0), "child"), 0, 1, 1e-9);
  assert.throws(() => new DeformerTree([{ id: "x", type: "warp", parentId: "missing" }]), /missing parent/);
});
test("2d keyform grid bilinearly interpolates", () => {
  const grid = new KeyformGrid2D("ParamAngleX", [-30, 30], "ParamAngleY", [-30, 30], [0, 10, 20, 30]);
  near(grid.evaluate(0, 0), 15);
  near(grid.evaluate(30, 30), 30);
  near(grid.evaluate(-99, -99), 0);
});
test("mesh from outline, grid, ellipse, subdivide and weld", () => {
  const outline = meshFromOutline("m", [[0, 0], [1, 0], [1, 1], [0, 1]]);
  assert.equal(outline.triangleCount, 2);
  near(outline.area(), 1);
  assert.equal(outline.containsPoint(new Vec2(0.5, 0.5)), true);
  const grid = gridMesh("g", { minX: 0, minY: 0, maxX: 2, maxY: 1 }, 2, 1);
  assert.equal(grid.vertexCount, 6);
  assert.equal(grid.triangleCount, 4);
  const ellipse = ellipseMesh("e", [0, 0], 1, 0.5, 12);
  assert.equal(ellipse.triangleCount, 12);
  assert.ok(ellipse.area() > 1.2);
  const subdivided = subdivideMesh(outline);
  assert.equal(subdivided.triangleCount, 8);
  near(subdivided.area(), 1);
  const dup = new Mesh({
    id: "dup",
    positions: [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]],
    indices: [0, 1, 2, 3, 4, 5],
  });
  assert.equal(weldVertices(dup).vertexCount, 4);
  assert.throws(() => new Mesh({ id: "bad", positions: [[0, 0]], indices: [0, 1, 2] }), /out of range/);
});
test("skinning weights normalize and blend bone transforms", () => {
  const weights = new SkinWeights(1, [
    { vertex: 0, bone: 0, weight: 3 },
    { vertex: 0, bone: 1, weight: 1 },
  ]);
  near(weights.weightFor(0, 0), 0.75);
  const [p] = weights.apply([new Vec2(0, 0)], [Affine.translation(4, 0), Affine.translation(0, 4)]);
  nearPoint(p, 3, 1);
  const mesh = gridMesh("g", { minX: -1, minY: 0, maxX: 1, maxY: 0.1 }, 4, 1);
  const auto = computeDistanceSkinWeights(mesh.positions, [[-1, 0], [1, 0]]);
  assert.equal(auto.dominantBone(0), 0);
  const smoothed = smoothSkinWeights(auto, mesh, 1, 0.4);
  near(smoothed.influences[2].reduce((s, e) => s + e.weight, 0), 1);
});
test("blend shapes offset vertices by weight", () => {
  const shape = BlendShape.fromTarget("smile", [new Vec2(0, 0)], [[0.2, 0.4]]);
  nearPoint(shape.apply([new Vec2(0, 0)], 0.5)[0], 0.1, 0.2);
});
test("pendulum swings toward rest and loses energy with damping", () => {
  const pendulum = new Pendulum({ length: 0.5, damping: 0.4, angle: 40 });
  const startEnergy = pendulum.energy();
  for (let i = 0; i < 600; i += 1) pendulum.step(1 / 60);
  assert.ok(Math.abs(pendulum.outputDegrees()) < 5);
  assert.ok(pendulum.energy() < startEnergy);
  pendulum.impulse(2);
  pendulum.step(1 / 60);
  assert.ok(pendulum.outputDegrees() > 0);
});
test("hair strand verlet keeps segment lengths and reacts to wind", () => {
  const strand = new HairStrand({ id: "h", anchor: [0, 1], segments: 6, length: 0.6 });
  for (let i = 0; i < 120; i += 1) {
    strand.step(1 / 60, { gravity: new Vec2(0, 2.4), wind: new Vec2(1.4, 0), time: i / 60 });
  }
  for (const constraint of strand.constraints) assert.ok(constraint.error() < 0.02);
  assert.ok(strand.tip().x > 0.03);
  assert.ok(strand.outputValue() > 0);
});
test("physics system maps head angle to hair parameter", () => {
  const store = createStandardParameterStore();
  const physics = new PhysicsSystem({
    settings: [{
      id: "hair",
      inputs: [{ parameterId: "ParamAngleX", type: "angle" }],
      outputs: [{ parameterId: "ParamHairFront", scale: 1, weight: 1 }],
      pendulum: { length: 0.4, damping: 0.25 },
    }],
  });
  store.set("ParamAngleX", 30);
  for (let i = 0; i < 240; i += 1) physics.step(1 / 60, store);
  assert.ok(store.get("ParamHairFront") > 0.25);
});
test("motion curve linear, stepped, inverse stepped and bezier segments", () => {
  const linear = new MotionCurve("ParamAngleX", [{ time: 0, value: 0 }, { time: 2, value: 10 }]);
  near(linear.evaluate(1), 5);
  const stepped = new MotionCurve("P", [
    { time: 0, value: 1 },
    { time: 1, value: 9, segmentType: "stepped" },
  ]);
  near(stepped.evaluate(0.99), 1);
  near(stepped.evaluate(1), 9);
  const inverse = new MotionCurve("P", [
    { time: 0, value: 1 },
    { time: 1, value: 9, segmentType: "inverseStepped" },
  ]);
  near(inverse.evaluate(0.01), 9);
  const bezier = new MotionCurve("P", [
    { time: 0, value: 0 },
    { time: 1, value: 0, segmentType: "bezier", control1: [0.25, 1], control2: [0.75, 1] },
  ]);
  assert.ok(bezier.evaluate(0.5) > 0.6);
});
test("cubism motion segments and motion3 json parse", () => {
  const frames = parseCubismCurveSegments([0, 0, 0, 1, 10, 1, 1.25, 12, 1.75, 12, 2, 4, 2, 3, 7]);
  assert.equal(frames.length, 4);
  assert.equal(frames[2].segmentType, "bezier");
  const motion = Motion.fromCubismJson({
    Meta: { Duration: 2, Loop: true, Fps: 30 },
    Curves: [{ Target: "Parameter", Id: "ParamAngleX", Segments: [0, -5, 0, 2, 5] }],
  }, "idle");
  assert.equal(motion.loop, true);
  near(motion.evaluate(1).ParamAngleX, 0);
  near(motion.evaluate(3).ParamAngleX, 0);
});
test("motion player blends, fires events and finishes non-looping motions", () => {
  const store = createStandardParameterStore();
  const player = new MotionPlayer([{
    id: "tap", duration: 0.5, fadeIn: 0, fadeOut: 0,
    events: [{ time: 0.2, name: "peak" }],
    curves: [{ parameterId: "ParamAngleZ", keyframes: [{ time: 0, value: 0 }, { time: 0.5, value: 10 }] }],
  }]);
  const events = [];
  player.onEvent((event) => events.push(event.type + ":" + (event.name || event.motionId)));
  player.play("tap");
  player.update(0.25, store);
  near(store.get("ParamAngleZ"), 5);
  const finished = player.update(0.3, store);
  assert.deepEqual(finished, ["tap"]);
  assert.ok(events.includes("motionEvent:peak"));
  assert.equal(player.isPlaying(), false);
});
test("expressions crossfade additively", () => {
  const store = createStandardParameterStore();
  const manager = new ExpressionManager([
    { id: "smile", fadeIn: 0.5, parameters: [{ id: "ParamMouthForm", value: 1, blend: "add" }] },
    { id: "flat", fadeIn: 0.5, parameters: [{ id: "ParamMouthForm", value: -1, blend: "add" }] },
  ]);
  manager.set("smile");
  manager.update(0.25, store);
  near(store.get("ParamMouthForm"), 0.5);
  store.set("ParamMouthForm", 0);
  manager.set("flat");
  manager.update(0.25, store);
  near(store.get("ParamMouthForm"), 0);
  const parsed = Expression.fromCubismJson({
    FadeInTime: 0.2,
    Parameters: [{ Id: "ParamCheek", Value: 1, Blend: "Add" }],
  }, "blush");
  assert.equal(parsed.parameters[0].blend, "add");
});
test("eye blink closes and reopens deterministically", () => {
  const blink = new EyeBlinkController({ seed: 5, minInterval: 10, maxInterval: 10 });
  blink.forceBlink();
  let min = 1;
  for (let i = 0; i < 60; i += 1) min = Math.min(min, blink.update(1 / 60));
  assert.equal(min, 0);
  assert.equal(blink.blinkCount, 1);
  near(blink.openness, 1);
});
test("breath oscillates within 0..1", () => {
  const breath = new BreathController({ rate: 0.25 });
  const values = [];
  for (let i = 0; i < 480; i += 1) values.push(breath.update(1 / 60));
  assert.ok(Math.min(...values) >= 0 && Math.max(...values) <= 1);
  assert.ok(Math.max(...values) - Math.min(...values) > 0.5);
});
test("lip sync follows volume and viseme shape", () => {
  const lip = new LipSyncController();
  lip.setViseme("a");
  for (let i = 0; i < 60; i += 1) lip.update(1 / 60, 0.8);
  assert.ok(lip.open > 0.65);
  lip.blendVisemes({ u: 1 });
  for (let i = 0; i < 60; i += 1) lip.update(1 / 60, 0.8);
  assert.ok(lip.form < -0.4);
  for (let i = 0; i < 180; i += 1) lip.update(1 / 60, 0);
  assert.ok(lip.open < 0.05);
  const fromSamples = new LipSyncController();
  fromSamples.updateFromSamples(1 / 60, new Float32Array(128).fill(0.5));
  assert.ok(fromSamples.smoothedVolume > 0);
});
test("gaze smooths toward target and drives head parameters", () => {
  const store = createStandardParameterStore();
  const gaze = new GazeController({ saccade: false });
  gaze.lookAt(1, -0.5);
  for (let i = 0; i < 120; i += 1) gaze.update(1 / 60);
  near(gaze.x, 1, 0.01);
  gaze.applyTo(store);
  assert.ok(store.get("ParamAngleX") > 6);
  assert.ok(store.get("ParamEyeBallY") < -0.49);
});
test("hit areas prefer priority then smaller area, emit tap", () => {
  const tester = new HitTester([
    { id: "body", shape: "rect", x: -1, y: -1, width: 2, height: 2, priority: 1 },
    { id: "head", shape: "circle", center: [0, 0.5], radius: 0.4, priority: 2 },
  ]);
  assert.equal(tester.testFirst(new Vec2(0, 0.5)).id, "head");
  assert.equal(tester.testFirst(new Vec2(0.9, -0.9)).id, "body");
  const events = [];
  tester.onEvent((event) => events.push(event.type));
  tester.pointerMove(new Vec2(0, 0.5));
  tester.pointerDown(new Vec2(0, 0.5));
  tester.pointerUp(new Vec2(0, 0.5));
  assert.deepEqual(events, ["enter", "press", "tap"]);
  const screen = modelToScreenPoint(new Vec2(0.5, 0.5), { width: 800, height: 600 }, 200, new Vec2());
  nearPoint(screenToModelPoint(screen, { width: 800, height: 600 }, 200, new Vec2()), 0.5, 0.5);
});
test("model json parse validates references and reports stats", () => {
  const model = createSampleModel();
  const stats = model.stats();
  assert.equal(stats.name, "osaka-paw-sample");
  assert.ok(stats.drawables >= 10);
  assert.ok(stats.triangles > 100);
  assert.deepEqual(model.validateReferences(), []);
  assert.throws(() => parseModel("{nope"), ModelParseError);
  assert.throws(() => parseModel({
    drawables: [{ id: "a", outline: [[0, 0], [1, 0], [0, 1]], masks: ["missing"] }],
  }), /missing mask/);
  const roundTrip = parseModel(JSON.stringify(model.toJSON()));
  assert.equal(roundTrip.stats().drawables, stats.drawables);
});
test("cubism model3 settings parse", () => {
  const settings = parseModelSettings({
    Version: 3,
    FileReferences: {
      Moc: "model.moc3",
      Textures: ["tex.png"],
      Motions: { Idle: [{ File: "idle.motion3.json", FadeInTime: 0.5 }] },
      Expressions: [{ Name: "smile", File: "smile.exp3.json" }],
    },
    Groups: [{ Target: "Parameter", Name: "EyeBlink", Ids: ["ParamEyeLOpen"] }],
    HitAreas: [{ Id: "ArtFace", Name: "head" }],
  });
  assert.equal(settings.moc, "model.moc3");
  assert.equal(settings.motions.Idle[0].fadeIn, 0.5);
  assert.equal(settings.hitAreas[0].name, "head");
});
test("draw list sorts by render order and applies part opacity and masks", () => {
  const model = parseModel({
    parts: [{ id: "p", opacity: 0.5 }],
    drawables: [
      { id: "front", partId: "p", renderOrder: 20, opacity: 0.8, masks: ["back"], outline: [[0, 0], [1, 0], [0, 1]] },
      { id: "back", renderOrder: 10, outline: [[0, 0], [1, 0], [0, 1]] },
    ],
  });
  const transformed = model.drawables.map((d) => ({
    id: d.id, mesh: d.mesh, positions: d.mesh.positions, partId: d.partId,
    opacity: d.opacity, renderOrder: d.renderOrder, masks: d.masks, color: "#fff",
  }));
  const list = buildDrawList(model, transformed);
  assert.deepEqual(list.map((item) => item.drawableId), ["back", "front"]);
  near(list[1].opacity, 0.4);
  const commands = drawListToCommands(list, { textured: true });
  assert.equal(countCommands(commands).beginClip, 1);
  assert.ok(countCommands(commands).drawTexturedTriangle >= 2);
});
test("texture triangle transform maps uv corners to positions", () => {
  const positions = [new Vec2(10, 20), new Vec2(110, 20), new Vec2(10, 70)];
  const uvs = [new Vec2(0, 0), new Vec2(1, 0), new Vec2(0, 1)];
  const matrix = textureTriangleTransform(positions, uvs, 100, 50);
  nearPoint(matrix.apply(new Vec2(0, 0)), 10, 20);
  nearPoint(matrix.apply(new Vec2(100, 0)), 110, 20);
  nearPoint(matrix.apply(new Vec2(0, 50)), 10, 70);
});
test("canvas renderer executes commands against a ctx-like object", () => {
  const calls = [];
  const ctx = {
    canvas: { width: 400, height: 400 },
    save: () => calls.push("save"),
    restore: () => calls.push("restore"),
    clearRect: () => calls.push("clear"),
    beginPath: () => calls.push("begin"),
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => calls.push("fill"),
    clip: () => calls.push("clip"),
    transform: () => calls.push("transform"),
    fillRect: () => calls.push("bg"),
    strokeRect: () => calls.push("debug"),
  };
  const runtime = Live2DRuntime.sample();
  runtime.update(1 / 60);
  const commands = runtime.render(ctx, { width: 400, height: 400, background: "#111", debug: true });
  assert.ok(commands.length > 20);
  assert.ok(calls.includes("fill"));
  assert.ok(calls.includes("debug"));
  const renderer = new CanvasRenderer();
  assert.ok(renderer.render(ctx, runtime.model, runtime.transformed, { width: 100, height: 100 }).length > 0);
});
test("runtime update deforms face with angle, mouth with lip sync, eyes blink", () => {
  const runtime = Live2DRuntime.sample();
  runtime.stopMotion("idle");
  runtime.idle.swayAmount = 0;
  const before = runtime.transformedDrawable("ArtFace").positions[1].clone();
  runtime.setParameter("ParamAngleX", 30);
  runtime.update(1 / 60, { volume: 0, look: { x: 0, y: 0 } });
  const after = runtime.transformedDrawable("ArtFace").positions[1];
  assert.ok(after.x > before.x + 0.02);
  for (let i = 0; i < 90; i += 1) runtime.update(1 / 60, { volume: 0.9 });
  assert.ok(runtime.getParameter("ParamMouthOpenY") > 0.6);
  const mouth = runtime.transformedDrawable("ArtMouth");
  const ys = mouth.positions.map((p) => p.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 0.09);
  runtime.blink();
  let minEye = 1;
  for (let i = 0; i < 30; i += 1) {
    runtime.update(1 / 60, { volume: 0 });
    minEye = Math.min(minEye, runtime.getParameter("ParamEyeLOpen"));
  }
  assert.ok(minEye < 0.1);
});
test("runtime expressions, motions, hit test and state restore", () => {
  const runtime = Live2DRuntime.sample();
  runtime.setExpression("smile");
  for (let i = 0; i < 60; i += 1) runtime.update(1 / 60);
  assert.ok(runtime.getParameter("ParamMouthForm") > 0.5);
  assert.ok(runtime.getParameter("ParamCheek") > 0.3);
  assert.ok(runtime.transformedDrawable("ArtCheekL").opacity > 0.2);
  const hits = runtime.hitTestModelPoint(new Vec2(0, 0.62));
  assert.equal(hits[0].id, "HitHead");
  const screenHit = runtime.hitTestScreenPoint(runtime.modelPointToScreen(new Vec2(0, 0.62), { width: 800, height: 800 }), { width: 800, height: 800 });
  assert.equal(screenHit.hits[0].id, "HitHead");
  runtime.startMotion("tap", { priority: 3, restart: true });
  assert.ok(runtime.motions.isPlaying("tap"));
  const state = runtime.serializeState();
  const clone = Live2DRuntime.sample();
  clone.restoreState(state);
  assert.equal(clone.expressions.currentId(), "smile");
  const snapshot = runtime.snapshot();
  assert.equal(snapshot.model, "osaka-paw-sample");
  assert.ok(snapshot.drawables.length >= 10);
});
test("runtime render commands include transform and sorted drawables", () => {
  const runtime = Live2DRuntime.sample();
  runtime.update(1 / 60);
  const commands = runtime.renderCommands(640, 480, { background: "#000" });
  const counts = countCommands(commands);
  assert.equal(counts.clear, 1);
  assert.equal(counts.background, 1);
  assert.equal(counts.transform, 1);
  assert.ok(counts.drawMesh >= 8);
  const orders = runtime.drawList().map((item) => item.renderOrder);
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b));
});
test("long runtime simulation stays finite and bounded", () => {
  const runtime = Live2DRuntime.sample();
  runtime.setExpression("surprised");
  for (let i = 0; i < 1800; i += 1) {
    runtime.update(1 / 60, {
      volume: Math.abs(Math.sin(i * 0.11)) * 0.8,
      look: { x: Math.sin(i * 0.02), y: Math.cos(i * 0.017) * 0.6 },
      wind: { x: Math.sin(i * 0.05) * 0.7, y: 0 },
    });
  }
  for (const [id, value] of Object.entries(runtime.parameters.snapshot())) {
    assert.ok(Number.isFinite(value), id);
    const def = runtime.parameters.definition(id);
    assert.ok(value >= def.min - 1e-9 && value <= def.max + 1e-9, id);
  }
  for (const drawable of runtime.transformed) {
    for (const point of drawable.positions) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
  }
  assert.ok(runtime.idle.blink.blinkCount >= 2);
});
