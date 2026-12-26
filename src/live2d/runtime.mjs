import { Affine, Vec2, clamp, clamp01 } from "./math.mjs";
import { ParameterStore } from "./parameters.mjs";
import { DeformerTree } from "./deformers.mjs";
import { PhysicsSystem } from "./physics.mjs";
import { ExpressionManager, MotionPlayer, createIdleMotion, createTapMotion } from "./motion.mjs";
import { IdleAnimator } from "./idle.mjs";
import { HitTester, modelToScreenPoint, screenToModelPoint } from "./hitarea.mjs";
import { CanvasRenderer, buildDrawList, drawListToCommands, modelViewTransform } from "./renderer.mjs";
import { Live2DModel, createSampleModel, modelBounds, parseModel } from "./model.mjs";
import { BlendShape, SkinWeights, applyBlendShapes } from "./mesh.mjs";
export class Live2DRuntime {
  constructor(modelInput = null, options = {}) {
    this.options = options;
    this.model = null;
    this.parameters = null;
    this.deformers = null;
    this.physics = null;
    this.motions = new MotionPlayer();
    this.expressions = new ExpressionManager();
    this.idle = new IdleAnimator(options.idle || {});
    this.hitTester = new HitTester();
    this.renderer = new CanvasRenderer(options.renderer || {});
    this.time = 0;
    this.frame = 0;
    this.scale = options.scale ?? 1;
    this.offset = Vec2.from(options.offset || [0, 0]);
    this.opacity = options.opacity ?? 1;
    this.transformed = [];
    this.lastInput = {};
    this.baseSnapshot = {};
    if (modelInput) this.loadModel(modelInput, options);
  }
  loadModel(modelInput, options = {}) {
    this.model = modelInput instanceof Live2DModel ? modelInput : parseModel(modelInput);
    this.parameters = new ParameterStore(this.model.parameters);
    this.baseSnapshot = this.parameters.snapshot();
    this.deformers = new DeformerTree(this.model.deformers);
    this.physics = new PhysicsSystem(this.model.physics || {});
    this.hitTester = new HitTester(this.model.hitAreas);
    this.motions = new MotionPlayer();
    this.expressions = new ExpressionManager();
    for (const reference of this.model.motionReferences) {
      if (reference.data) this.motions.register({ ...reference.data, id: reference.id, group: reference.group });
    }
    if (!this.motions.has("idle")) this.motions.register(createIdleMotion("idle"));
    if (!this.motions.has("tap")) this.motions.register(createTapMotion("tap"));
    for (const reference of this.model.expressionReferences) {
      if (reference.data) this.expressions.register({ ...reference.data, id: reference.id });
    }
    if (options.autoIdle !== false) this.motions.play("idle", { priority: 0 });
    this.updateDeformedDrawables();
    return this;
  }
  static sample(options = {}) {
    return new Live2DRuntime(createSampleModel(), options);
  }
  requireModel() {
    if (!this.model) throw new Error("no model loaded");
    return this.model;
  }
  setParameter(id, value) {
    this.parameters.set(id, value, { source: "user" });
    this.baseSnapshot[id] = this.parameters.get(id);
    return this;
  }
  getParameter(id) {
    return this.parameters.get(id);
  }
  addParameter(id, delta) {
    return this.setParameter(id, this.parameters.get(id) + delta);
  }
  resetParameters() {
    this.parameters.reset();
    this.baseSnapshot = this.parameters.snapshot();
    return this;
  }
  startMotion(id, options = {}) {
    return this.motions.play(id, options);
  }
  stopMotion(id = null) {
    return this.motions.stop(id);
  }
  setExpression(id) {
    return this.expressions.set(id);
  }
  clearExpression() {
    return this.expressions.clear();
  }
  setWind(x, y = 0) {
    this.physics.setWind(x, y);
    return this;
  }
  lookAt(x, y) {
    this.idle.gaze.lookAt(x, y);
    return this;
  }
  blink(double = false) {
    this.idle.blink.forceBlink(double);
    return this;
  }
  setViseme(viseme, weight = 1) {
    this.idle.lipSync.setViseme(viseme, weight);
    return this;
  }
  update(dt, input = {}) {
    this.requireModel();
    const step = clamp(dt, 0, 0.1);
    this.time += step;
    this.frame += 1;
    this.lastInput = input;
    this.parameters.restore(this.baseSnapshot, { source: "frameBase" });
    if (input.parameters) {
      for (const [id, value] of Object.entries(input.parameters)) {
        if (this.parameters.has(id)) this.parameters.set(id, value, { source: "input" });
      }
    }
    this.motions.update(step, this.parameters);
    this.expressions.update(step, this.parameters);
    this.idle.update(step, input);
    this.idle.applyTo(this.parameters, input.idleOptions || {});
    if (input.wind) this.physics.setWind(input.wind.x ?? input.wind[0] ?? 0, input.wind.y ?? input.wind[1] ?? 0);
    this.physics.step(step, this.parameters);
    this.updateDeformedDrawables();
    this.parameters.clearDirty();
    return this.snapshot();
  }
  updateDeformedDrawables() {
    this.requireModel();
    this.deformers.update(this.parameters);
    this.transformed = this.model.drawables.map((drawable) => {
      let positions = drawable.mesh.positions.map((point) => point.clone());
      if (drawable.blendShapes?.length) {
        const shapes = drawable.blendShapes.map((raw) => ({
          shape: new BlendShape(raw.id, raw.offsets, raw.parameterId),
          weight: raw.parameterId && this.parameters.has(raw.parameterId)
            ? clamp01(Math.abs(this.parameters.get(raw.parameterId)))
            : raw.weight ?? 0,
        }));
        positions = applyBlendShapes(positions, shapes);
      }
      if (drawable.skinWeights && drawable.boneMatrices) {
        const weights = new SkinWeights(positions.length, drawable.skinWeights);
        positions = weights.apply(positions, drawable.boneMatrices);
      }
      positions = this.deformers.deformPoints(positions, drawable.parentDeformerId);
      let opacity = drawable.opacity * this.opacity;
      if (drawable.opacityParameter && this.parameters.has(drawable.opacityParameter)) {
        const definition = this.parameters.definition(drawable.opacityParameter);
        opacity *= definition.normalize(this.parameters.get(drawable.opacityParameter)) * 1.6;
        opacity = clamp01(opacity);
        if (this.parameters.get(drawable.opacityParameter) > 0) opacity = Math.max(opacity, drawable.opacity * 0.35);
      }
      return {
        id: drawable.id,
        mesh: drawable.mesh,
        positions,
        partId: drawable.partId,
        opacity,
        renderOrder: drawable.renderOrder,
        textureIndex: drawable.textureIndex,
        blendMode: drawable.blendMode,
        color: drawable.color,
        masks: drawable.masks,
        invertedMask: drawable.invertedMask,
        visible: drawable.visible,
      };
    });
    return this.transformed;
  }
  transformedDrawable(id) {
    return this.transformed.find((drawable) => drawable.id === id) || null;
  }
  drawablePositionsById() {
    const result = {};
    for (const drawable of this.transformed) result[drawable.id] = drawable.positions;
    return result;
  }
  drawList(options = {}) {
    return buildDrawList(this.model, this.transformed, options);
  }
  renderCommands(width = 800, height = 800, options = {}) {
    const bounds = modelBounds(this.model);
    const transform = options.transform || modelViewTransform(
      width,
      height,
      Math.max(bounds.width, this.model.canvas.width),
      Math.max(bounds.height, this.model.canvas.height),
      this.scale,
      this.offset,
    );
    return drawListToCommands(this.drawList(options), {
      width,
      height,
      background: options.background,
      transform,
      textured: Boolean(options.textured),
      debug: Boolean(options.debug),
    });
  }
  render(ctx, options = {}) {
    const width = options.width || ctx.canvas?.width || 800;
    const height = options.height || ctx.canvas?.height || 800;
    const bounds = modelBounds(this.model);
    const transform = options.transform || modelViewTransform(
      width,
      height,
      Math.max(bounds.width, this.model.canvas.width),
      Math.max(bounds.height, this.model.canvas.height),
      this.scale,
      this.offset,
    );
    return this.renderer.render(ctx, this.model, this.transformed, {
      ...options,
      width,
      height,
      transform,
    });
  }
  viewTransform(width, height) {
    const bounds = modelBounds(this.model);
    return modelViewTransform(
      width,
      height,
      Math.max(bounds.width, this.model.canvas.width),
      Math.max(bounds.height, this.model.canvas.height),
      this.scale,
      this.offset,
    );
  }
  hitTestModelPoint(point) {
    return this.hitTester.test(Vec2.from(point), this.drawablePositionsById());
  }
  hitTestScreenPoint(point, canvasSize) {
    const bounds = modelBounds(this.model);
    const fitScale = Math.min(
      canvasSize.width / Math.max(bounds.width, this.model.canvas.width),
      canvasSize.height / Math.max(bounds.height, this.model.canvas.height),
    ) * this.scale;
    const modelPoint = screenToModelPoint(point, canvasSize, fitScale, this.offset);
    return { modelPoint, hits: this.hitTestModelPoint(modelPoint) };
  }
  modelPointToScreen(point, canvasSize) {
    const bounds = modelBounds(this.model);
    const fitScale = Math.min(
      canvasSize.width / Math.max(bounds.width, this.model.canvas.width),
      canvasSize.height / Math.max(bounds.height, this.model.canvas.height),
    ) * this.scale;
    return modelToScreenPoint(point, canvasSize, fitScale, this.offset);
  }
  pointerMove(point, canvasSize) {
    const { modelPoint } = this.hitTestScreenPoint(point, canvasSize);
    return this.hitTester.pointerMove(modelPoint, this.drawablePositionsById());
  }
  pointerDown(point, canvasSize) {
    const { modelPoint } = this.hitTestScreenPoint(point, canvasSize);
    return this.hitTester.pointerDown(modelPoint, this.drawablePositionsById());
  }
  pointerUp(point, canvasSize, options = {}) {
    const { modelPoint } = this.hitTestScreenPoint(point, canvasSize);
    const hit = this.hitTester.pointerUp(modelPoint, this.drawablePositionsById());
    if (hit && options.tapMotion !== false) this.startMotion("tap", { priority: 3, restart: true });
    return hit;
  }
  resize(scale, offset = null) {
    this.scale = scale;
    if (offset) this.offset = Vec2.from(offset);
    return this;
  }
  snapshot() {
    return {
      time: this.time,
      frame: this.frame,
      model: this.model?.name || null,
      parameters: this.parameters?.snapshot() || {},
      activeMotions: this.motions.activeIds(),
      expression: this.expressions.currentId(),
      idle: this.idle.snapshot(),
      physics: this.physics?.snapshot() || null,
      drawables: this.transformed.map((drawable) => ({
        id: drawable.id,
        opacity: drawable.opacity,
        renderOrder: drawable.renderOrder,
        vertices: drawable.positions.length,
      })),
    };
  }
  serializeState() {
    return {
      time: this.time,
      frame: this.frame,
      scale: this.scale,
      offset: this.offset.toArray(),
      baseSnapshot: { ...this.baseSnapshot },
      expression: this.expressions.currentId(),
      activeMotions: this.motions.activeIds(),
    };
  }
  restoreState(state) {
    if (!state) return this;
    this.time = state.time || 0;
    this.frame = state.frame || 0;
    this.scale = state.scale ?? this.scale;
    this.offset = Vec2.from(state.offset || [0, 0]);
    this.baseSnapshot = { ...this.parameters.snapshot(), ...(state.baseSnapshot || {}) };
    if (state.expression) this.expressions.set(state.expression);
    this.update(0);
    return this;
  }
  stats() {
    return {
      ...this.model.stats(),
      time: this.time,
      frame: this.frame,
      activeMotions: this.motions.activeIds(),
      expression: this.expressions.currentId(),
    };
  }
}
export function createRuntime(modelInput, options = {}) {
  return new Live2DRuntime(modelInput, options);
}
export { Affine };
