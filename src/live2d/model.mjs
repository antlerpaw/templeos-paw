import { Vec2 } from "./math.mjs";
import { Mesh, ellipseMesh, gridMesh, meshFromOutline } from "./mesh.mjs";
import { ParameterDefinition, StandardParameters } from "./parameters.mjs";
import { HitArea } from "./hitarea.mjs";
export class ModelParseError extends Error {
  constructor(message, path = "") {
    super(path ? `${path}: ${message}` : message);
    this.name = "ModelParseError";
    this.path = path;
  }
}
function requireObject(value, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ModelParseError("expected an object", path);
  }
  return value;
}
function optionalArray(value, path) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ModelParseError("expected an array", path);
  return value;
}
function numberOr(value, fallback, path) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ModelParseError("expected a finite number", path);
  return value;
}
export function normalizeCanvas(raw = {}) {
  const canvas = raw.canvas || raw.Canvas || {};
  return {
    width: numberOr(canvas.width ?? canvas.Width, 2, "canvas.width"),
    height: numberOr(canvas.height ?? canvas.Height, 2, "canvas.height"),
    centerX: numberOr(canvas.centerX ?? canvas.CenterX, 0, "canvas.centerX"),
    centerY: numberOr(canvas.centerY ?? canvas.CenterY, 0, "canvas.centerY"),
    pixelsPerUnit: numberOr(canvas.pixelsPerUnit ?? canvas.PixelsPerUnit, 512, "canvas.pixelsPerUnit"),
  };
}
export function normalizeTextures(raw = {}) {
  const fileReferences = raw.FileReferences || raw.fileReferences || {};
  const textures = raw.textures || fileReferences.Textures || fileReferences.textures || [];
  return optionalArray(textures, "textures").map((texture, index) => {
    if (typeof texture === "string") return { index, path: texture, width: null, height: null };
    requireObject(texture, `textures[${index}]`);
    return {
      index,
      path: texture.path || texture.Path || "",
      width: texture.width ?? null,
      height: texture.height ?? null,
    };
  });
}
export function normalizeParameters(raw = {}) {
  const supplied = optionalArray(raw.parameters || raw.Parameters, "parameters");
  const result = [];
  const seen = new Set();
  supplied.forEach((item, index) => {
    requireObject(item, `parameters[${index}]`);
    const definition = new ParameterDefinition({
      id: item.id || item.Id,
      min: item.min ?? item.Minimum ?? item.minValue,
      max: item.max ?? item.Maximum ?? item.maxValue,
      default: item.default ?? item.Default ?? item.defaultValue,
      repeat: item.repeat ?? item.Repeat,
      group: item.group,
    });
    if (seen.has(definition.id)) throw new ModelParseError(`duplicate parameter ${definition.id}`, `parameters[${index}]`);
    seen.add(definition.id);
    result.push(definition);
  });
  if (raw.includeStandardParameters !== false && result.length === 0) {
    for (const item of StandardParameters) result.push(new ParameterDefinition(item));
  } else if (raw.includeStandardParameters === true) {
    for (const item of StandardParameters) {
      if (!seen.has(item.id)) result.push(new ParameterDefinition(item));
    }
  }
  return result;
}
export function normalizeParts(raw = {}) {
  return optionalArray(raw.parts || raw.Parts, "parts").map((part, index) => {
    requireObject(part, `parts[${index}]`);
    return {
      id: part.id || part.Id || `part_${index}`,
      opacity: numberOr(part.opacity, 1, `parts[${index}].opacity`),
      visible: part.visible !== false,
      parentId: part.parentId || part.parent || null,
    };
  });
}
export function normalizeDrawables(raw = {}) {
  const supplied = optionalArray(raw.drawables || raw.Drawables || raw.meshes, "drawables");
  return supplied.map((drawable, index) => {
    requireObject(drawable, `drawables[${index}]`);
    const id = drawable.id || drawable.Id || `drawable_${index}`;
    let mesh;
    if (drawable.mesh instanceof Mesh) {
      mesh = drawable.mesh;
    } else if (drawable.outline) {
      mesh = meshFromOutline(id, drawable.outline, null, drawable);
    } else if (drawable.ellipse) {
      const e = drawable.ellipse;
      mesh = ellipseMesh(id, e.center || [0, 0], e.radiusX ?? e.rx ?? 0.2, e.radiusY ?? e.ry ?? 0.2, e.segments ?? 24, drawable);
    } else if (drawable.grid) {
      const g = drawable.grid;
      mesh = gridMesh(id, g.bounds, g.cols ?? 4, g.rows ?? 4, drawable);
    } else {
      mesh = new Mesh({ ...drawable, id });
    }
    return {
      id,
      mesh,
      partId: drawable.partId || drawable.part || mesh.partId,
      parentDeformerId: drawable.parentDeformerId || drawable.deformerId || drawable.parent || mesh.parentDeformerId,
      opacity: numberOr(drawable.opacity, mesh.opacity, `drawables[${index}].opacity`),
      renderOrder: numberOr(drawable.renderOrder ?? drawable.drawOrder, mesh.renderOrder, `drawables[${index}].renderOrder`),
      textureIndex: drawable.textureIndex ?? drawable.texture ?? mesh.textureIndex,
      blendMode: drawable.blendMode || mesh.blendMode,
      color: drawable.color || mesh.color,
      masks: [...(drawable.masks || drawable.clipMasks || mesh.masks || [])],
      invertedMask: Boolean(drawable.invertedMask ?? mesh.invertedMask),
      visible: drawable.visible !== false && mesh.visible,
      opacityParameter: drawable.opacityParameter || null,
      blendShapes: drawable.blendShapes || [],
      skinWeights: drawable.skinWeights || null,
    };
  });
}
export function normalizeDeformers(raw = {}) {
  return optionalArray(raw.deformers || raw.Deformers, "deformers").map((deformer, index) => {
    requireObject(deformer, `deformers[${index}]`);
    if (!deformer.id && !deformer.Id) throw new ModelParseError("deformer requires id", `deformers[${index}]`);
    if (!["warp", "rotation"].includes(deformer.type)) {
      throw new ModelParseError(`unsupported deformer type ${deformer.type}`, `deformers[${index}].type`);
    }
    return { ...deformer, id: deformer.id || deformer.Id };
  });
}
export function normalizeGroups(raw = {}) {
  const groups = raw.groups || raw.Groups || [];
  const result = { eyeBlink: [], lipSync: [], all: [] };
  for (const group of optionalArray(groups, "groups")) {
    const name = group.name || group.Name || group.id || "";
    const ids = group.ids || group.Ids || group.parameters || [];
    result.all.push({ name, target: group.target || group.Target || "parameter", ids: [...ids] });
    if (/eye.*blink/i.test(name)) result.eyeBlink.push(...ids);
    if (/lip.*sync/i.test(name)) result.lipSync.push(...ids);
  }
  if (!result.eyeBlink.length) result.eyeBlink = ["ParamEyeLOpen", "ParamEyeROpen"];
  if (!result.lipSync.length) result.lipSync = ["ParamMouthOpenY"];
  return result;
}
export function normalizeHitAreas(raw = {}) {
  const fileReferences = raw.FileReferences || {};
  const supplied = raw.hitAreas || raw.HitAreas || fileReferences.HitAreas || [];
  return optionalArray(supplied, "hitAreas").map((area, index) => {
    requireObject(area, `hitAreas[${index}]`);
    return new HitArea({
      ...area,
      id: area.id || area.Id || area.Name || `hit_${index}`,
      name: area.name || area.Name || area.id || area.Id,
      drawableId: area.drawableId || area.drawable || area.Id,
      shape: area.shape || (area.drawableId || area.Id ? "drawable" : undefined),
    });
  });
}
export function normalizeMotionReferences(raw = {}) {
  const fileReferences = raw.FileReferences || raw.fileReferences || {};
  const motions = raw.motions || fileReferences.Motions || {};
  if (Array.isArray(motions)) {
    return motions.map((motion, index) => ({
      id: motion.id || motion.name || `motion_${index}`,
      group: motion.group || "idle",
      file: motion.file || motion.File || null,
      fadeIn: motion.fadeIn ?? motion.FadeInTime ?? 0.3,
      fadeOut: motion.fadeOut ?? motion.FadeOutTime ?? 0.3,
      data: motion.data || (motion.curves ? motion : null),
    }));
  }
  const result = [];
  for (const [group, entries] of Object.entries(motions)) {
    optionalArray(entries, `motions.${group}`).forEach((entry, index) => {
      result.push({
        id: entry.id || `${group}_${index}`,
        group,
        file: entry.File || entry.file || null,
        fadeIn: entry.FadeInTime ?? entry.fadeIn ?? 0.3,
        fadeOut: entry.FadeOutTime ?? entry.fadeOut ?? 0.3,
        data: entry.data || null,
      });
    });
  }
  return result;
}
export function normalizeExpressionReferences(raw = {}) {
  const fileReferences = raw.FileReferences || raw.fileReferences || {};
  const expressions = raw.expressions || fileReferences.Expressions || [];
  return optionalArray(expressions, "expressions").map((expression, index) => ({
    id: expression.id || expression.Name || expression.name || `expression_${index}`,
    file: expression.File || expression.file || null,
    data: expression.data || (expression.parameters ? expression : null),
  }));
}
export class Live2DModel {
  constructor(data) {
    this.version = data.version;
    this.name = data.name;
    this.canvas = data.canvas;
    this.textures = data.textures;
    this.parameters = data.parameters;
    this.parts = data.parts;
    this.drawables = data.drawables;
    this.deformers = data.deformers;
    this.physics = data.physics;
    this.groups = data.groups;
    this.hitAreas = data.hitAreas;
    this.motionReferences = data.motionReferences;
    this.expressionReferences = data.expressionReferences;
    this.layout = data.layout;
    this.raw = data.raw;
  }
  drawable(id) {
    return this.drawables.find((drawable) => drawable.id === id) || null;
  }
  part(id) {
    return this.parts.find((part) => part.id === id) || null;
  }
  parameter(id) {
    return this.parameters.find((parameter) => parameter.id === id) || null;
  }
  drawablesInPart(partId) {
    return this.drawables.filter((drawable) => drawable.partId === partId);
  }
  stats() {
    return {
      name: this.name,
      parameters: this.parameters.length,
      parts: this.parts.length,
      drawables: this.drawables.length,
      deformers: this.deformers.length,
      vertices: this.drawables.reduce((sum, d) => sum + d.mesh.vertexCount, 0),
      triangles: this.drawables.reduce((sum, d) => sum + d.mesh.triangleCount, 0),
      textures: this.textures.length,
      hitAreas: this.hitAreas.length,
      motions: this.motionReferences.length,
      expressions: this.expressionReferences.length,
    };
  }
  validateReferences() {
    const problems = [];
    const deformerIds = new Set(this.deformers.map((d) => d.id));
    const drawableIds = new Set(this.drawables.map((d) => d.id));
    const parameterIds = new Set(this.parameters.map((p) => p.id));
    for (const drawable of this.drawables) {
      if (drawable.parentDeformerId && !deformerIds.has(drawable.parentDeformerId)) {
        problems.push(`drawable ${drawable.id} references missing deformer ${drawable.parentDeformerId}`);
      }
      for (const mask of drawable.masks) {
        if (!drawableIds.has(mask)) problems.push(`drawable ${drawable.id} references missing mask ${mask}`);
      }
      if (drawable.opacityParameter && !parameterIds.has(drawable.opacityParameter)) {
        problems.push(`drawable ${drawable.id} references missing opacity parameter ${drawable.opacityParameter}`);
      }
    }
    for (const area of this.hitAreas) {
      if (area.drawableId && area.shape === "drawable" && !drawableIds.has(area.drawableId)) {
        problems.push(`hit area ${area.id} references missing drawable ${area.drawableId}`);
      }
    }
    return problems;
  }
  toJSON() {
    return {
      version: this.version,
      name: this.name,
      canvas: this.canvas,
      textures: this.textures,
      parameters: this.parameters.map((p) => p.toJSON()),
      parts: this.parts,
      drawables: this.drawables.map((d) => ({
        ...d.mesh.toJSON(),
        partId: d.partId,
        parentDeformerId: d.parentDeformerId,
        opacityParameter: d.opacityParameter,
      })),
      deformers: this.deformers,
      physics: this.physics,
      hitAreas: this.hitAreas.map((area) => area.toJSON()),
      layout: this.layout,
    };
  }
}
export function parseModel(input) {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (error) {
      throw new ModelParseError(`invalid JSON: ${error.message}`);
    }
  }
  requireObject(raw, "model");
  const model = new Live2DModel({
    version: raw.version ?? raw.Version ?? 3,
    name: raw.name || raw.Name || "unnamed",
    canvas: normalizeCanvas(raw),
    textures: normalizeTextures(raw),
    parameters: normalizeParameters(raw),
    parts: normalizeParts(raw),
    drawables: normalizeDrawables(raw),
    deformers: normalizeDeformers(raw),
    physics: raw.physics || raw.Physics || {},
    groups: normalizeGroups(raw),
    hitAreas: normalizeHitAreas(raw),
    motionReferences: normalizeMotionReferences(raw),
    expressionReferences: normalizeExpressionReferences(raw),
    layout: raw.layout || raw.Layout || {},
    raw,
  });
  const problems = model.validateReferences();
  if (problems.length && raw.strict !== false) {
    throw new ModelParseError(problems.join("; "));
  }
  return model;
}
export function parseModelSettings(json) {
  const raw = typeof json === "string" ? JSON.parse(json) : json;
  requireObject(raw, "modelSettings");
  const refs = raw.FileReferences || {};
  return {
    version: raw.Version ?? 3,
    moc: refs.Moc || null,
    textures: refs.Textures || [],
    physics: refs.Physics || null,
    pose: refs.Pose || null,
    expressions: (refs.Expressions || []).map((item) => ({ name: item.Name, file: item.File })),
    motions: Object.fromEntries(
      Object.entries(refs.Motions || {}).map(([group, entries]) => [
        group,
        entries.map((entry) => ({
          file: entry.File,
          fadeIn: entry.FadeInTime ?? 0.3,
          fadeOut: entry.FadeOutTime ?? 0.3,
          sound: entry.Sound || null,
        })),
      ]),
    ),
    groups: (raw.Groups || []).map((group) => ({
      target: group.Target,
      name: group.Name,
      ids: group.Ids || [],
    })),
    hitAreas: (raw.HitAreas || []).map((area) => ({ id: area.Id, name: area.Name })),
    layout: raw.Layout || {},
  };
}
function warpKeyforms(parameterId, keys, cols, rows, makeOffset) {
  return keys.map((key) => {
    const offsets = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        offsets.push(makeOffset(key, col / (cols - 1), row / (rows - 1)));
      }
    }
    return { parameterId, key, offsets };
  });
}
export function createSampleModel() {
  const headWarp = {
    id: "WarpHead",
    type: "warp",
    parentId: "RotationBody",
    cols: 3,
    rows: 3,
    bounds: { minX: -0.55, minY: 0.05, maxX: 0.55, maxY: 1.15 },
    keyforms: [
      ...warpKeyforms("ParamAngleX", [-30, 0, 30], 3, 3, (key, u, v) => [
        (key / 30) * 0.09 * (0.35 + v * 0.65),
        -Math.abs(key / 30) * 0.012 * v,
      ]),
      ...warpKeyforms("ParamAngleY", [-30, 0, 30], 3, 3, (key, u, v) => [
        0,
        (key / 30) * 0.07 * v - (key / 30) * 0.02 * (1 - v),
      ]),
    ],
  };
  const mouthWarp = {
    id: "WarpMouth",
    type: "warp",
    parentId: "WarpHead",
    cols: 3,
    rows: 2,
    bounds: { minX: -0.14, minY: 0.28, maxX: 0.14, maxY: 0.48 },
    keyforms: warpKeyforms("ParamMouthOpenY", [0, 1], 3, 2, (key, u, v) => [
      (u - 0.5) * key * 0.02,
      (v - 0.5) * key * 0.11,
    ]),
  };
  const eyeWarp = (id, centerX) => ({
    id,
    type: "warp",
    parentId: "WarpHead",
    cols: 2,
    rows: 2,
    bounds: { minX: centerX - 0.13, minY: 0.58, maxX: centerX + 0.13, maxY: 0.78 },
    keyforms: warpKeyforms(id === "WarpEyeL" ? "ParamEyeLOpen" : "ParamEyeROpen", [0, 1], 2, 2, (key, u, v) => [
      0,
      (key - 1) * (v - 0.42) * 0.13,
    ]),
  });
  const data = {
    name: "osaka-paw-sample",
    version: 3,
    canvas: { width: 2, height: 2.4, pixelsPerUnit: 512 },
    textures: [{ path: "textures/sample.png", width: 1024, height: 1024 }],
    includeStandardParameters: true,
    parameters: [
      { id: "ParamHairFront", min: -1, max: 1, default: 0, group: "hair" },
      { id: "ParamHairSide", min: -1, max: 1, default: 0, group: "hair" },
      { id: "ParamHairBack", min: -1, max: 1, default: 0, group: "hair" },
    ],
    parts: [
      { id: "PartBody", opacity: 1 },
      { id: "PartHead", opacity: 1 },
      { id: "PartHair", opacity: 1 },
    ],
    deformers: [
      {
        id: "RotationBody",
        type: "rotation",
        pivot: [0, -0.55],
        keyforms: [
          { parameterId: "ParamBodyAngleZ", key: -10, angle: -4 },
          { parameterId: "ParamBodyAngleZ", key: 0, angle: 0 },
          { parameterId: "ParamBodyAngleZ", key: 10, angle: 4 },
          { parameterId: "ParamAngleZ", key: -30, angle: -7 },
          { parameterId: "ParamAngleZ", key: 0, angle: 0 },
          { parameterId: "ParamAngleZ", key: 30, angle: 7 },
        ],
      },
      headWarp,
      mouthWarp,
      eyeWarp("WarpEyeL", -0.2),
      eyeWarp("WarpEyeR", 0.2),
      {
        id: "WarpHairFront",
        type: "warp",
        parentId: "WarpHead",
        cols: 3,
        rows: 3,
        bounds: { minX: -0.55, minY: 0.55, maxX: 0.55, maxY: 1.2 },
        keyforms: warpKeyforms("ParamHairFront", [-1, 0, 1], 3, 3, (key, u, v) => [
          key * 0.07 * (1 - v),
          -Math.abs(key) * 0.015 * (1 - v),
        ]),
      },
    ],
    drawables: [
      {
        id: "ArtBody",
        partId: "PartBody",
        parentDeformerId: "RotationBody",
        renderOrder: 10,
        color: "#7fb7d9",
        outline: [[-0.42, -0.95], [0.42, -0.95], [0.34, 0.12], [0.16, 0.28], [-0.16, 0.28], [-0.34, 0.12]],
      },
      {
        id: "ArtHairBack",
        partId: "PartHair",
        parentDeformerId: "WarpHead",
        renderOrder: 20,
        color: "#5b4a68",
        ellipse: { center: [0, 0.62], radiusX: 0.52, radiusY: 0.58, segments: 28 },
      },
      {
        id: "ArtFace",
        partId: "PartHead",
        parentDeformerId: "WarpHead",
        renderOrder: 30,
        color: "#ffe3cf",
        ellipse: { center: [0, 0.62], radiusX: 0.42, radiusY: 0.48, segments: 28 },
      },
      {
        id: "ArtEarL",
        partId: "PartHead",
        parentDeformerId: "WarpHead",
        renderOrder: 25,
        color: "#5b4a68",
        outline: [[-0.42, 0.92], [-0.3, 1.28], [-0.12, 1.0]],
      },
      {
        id: "ArtEarR",
        partId: "PartHead",
        parentDeformerId: "WarpHead",
        renderOrder: 25,
        color: "#5b4a68",
        outline: [[0.12, 1.0], [0.3, 1.28], [0.42, 0.92]],
      },
      {
        id: "ArtEyeL",
        partId: "PartHead",
        parentDeformerId: "WarpEyeL",
        renderOrder: 50,
        color: "#33283d",
        ellipse: { center: [-0.2, 0.68], radiusX: 0.07, radiusY: 0.09, segments: 18 },
      },
      {
        id: "ArtEyeR",
        partId: "PartHead",
        parentDeformerId: "WarpEyeR",
        renderOrder: 50,
        color: "#33283d",
        ellipse: { center: [0.2, 0.68], radiusX: 0.07, radiusY: 0.09, segments: 18 },
      },
      {
        id: "ArtMouth",
        partId: "PartHead",
        parentDeformerId: "WarpMouth",
        renderOrder: 55,
        color: "#c96f7d",
        ellipse: { center: [0, 0.38], radiusX: 0.075, radiusY: 0.035, segments: 18 },
      },
      {
        id: "ArtCheekL",
        partId: "PartHead",
        parentDeformerId: "WarpHead",
        renderOrder: 45,
        color: "#ffb7c5",
        opacity: 0.65,
        opacityParameter: "ParamCheek",
        ellipse: { center: [-0.28, 0.5], radiusX: 0.09, radiusY: 0.045, segments: 16 },
      },
      {
        id: "ArtCheekR",
        partId: "PartHead",
        parentDeformerId: "WarpHead",
        renderOrder: 45,
        color: "#ffb7c5",
        opacity: 0.65,
        opacityParameter: "ParamCheek",
        ellipse: { center: [0.28, 0.5], radiusX: 0.09, radiusY: 0.045, segments: 16 },
      },
      {
        id: "ArtHairFront",
        partId: "PartHair",
        parentDeformerId: "WarpHairFront",
        renderOrder: 60,
        color: "#6d587d",
        outline: [[-0.48, 0.78], [-0.4, 1.08], [0, 1.16], [0.4, 1.08], [0.48, 0.78], [0.3, 0.88], [0.12, 0.76], [-0.08, 0.9], [-0.28, 0.76]],
      },
    ],
    physics: {
      settings: [
        {
          id: "HairFrontPhysics",
          inputs: [{ parameterId: "ParamAngleX", type: "angle", weight: 1 }],
          outputs: [{ parameterId: "ParamHairFront", scale: 1, weight: 0.8 }],
          pendulum: { length: 0.45, damping: 0.18 },
        },
        {
          id: "HairBackPhysics",
          inputs: [{ parameterId: "ParamAngleZ", type: "angle", weight: 1 }],
          outputs: [{ parameterId: "ParamHairBack", scale: 0.8, weight: 0.7 }],
          pendulum: { length: 0.7, damping: 0.12 },
        },
      ],
      strands: [
        { id: "front", anchor: [0, 1.05], segments: 6, length: 0.42, direction: [0, -1], outputParameter: "ParamHairFront" },
        { id: "sideL", anchor: [-0.45, 0.9], segments: 7, length: 0.62, direction: [-0.08, -1], outputParameter: "ParamHairSide" },
        { id: "sideR", anchor: [0.45, 0.9], segments: 7, length: 0.62, direction: [0.08, -1], outputParameter: "ParamHairSide" },
      ],
    },
    hitAreas: [
      { id: "HitHead", name: "head", drawableId: "ArtFace", shape: "drawable", priority: 2 },
      { id: "HitBody", name: "body", drawableId: "ArtBody", shape: "drawable", priority: 1 },
    ],
    groups: [
      { name: "EyeBlink", ids: ["ParamEyeLOpen", "ParamEyeROpen"] },
      { name: "LipSync", ids: ["ParamMouthOpenY"] },
    ],
    motions: [
      { id: "idle", group: "idle" },
      { id: "tap", group: "tap" },
    ],
    expressions: [
      {
        id: "smile",
        data: {
          id: "smile",
          parameters: [
            { id: "ParamMouthForm", value: 0.9, blend: "add" },
            { id: "ParamEyeLSmile", value: 0.8, blend: "add" },
            { id: "ParamEyeRSmile", value: 0.8, blend: "add" },
            { id: "ParamCheek", value: 0.7, blend: "add" },
          ],
        },
      },
      {
        id: "surprised",
        data: {
          id: "surprised",
          parameters: [
            { id: "ParamMouthOpenY", value: 0.55, blend: "add" },
            { id: "ParamBrowLY", value: 0.8, blend: "add" },
            { id: "ParamBrowRY", value: 0.8, blend: "add" },
          ],
        },
      },
    ],
  };
  return parseModel(data);
}
export function modelBounds(model) {
  const points = [];
  for (const drawable of model.drawables) points.push(...drawable.mesh.positions);
  if (!points.length) return { minX: -1, minY: -1, maxX: 1, maxY: 1, width: 2, height: 2 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function drawableCenter(drawable) {
  return drawable.mesh.centroid();
}
export { Vec2 };
