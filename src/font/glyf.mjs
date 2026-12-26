import { BinaryReader } from "./bytes.mjs";
import { polygonBounds } from "./bezier.mjs";

export const GLYPH_FLAGS = {
  ON_CURVE: 0x01,
  X_SHORT: 0x02,
  Y_SHORT: 0x04,
  REPEAT: 0x08,
  X_SAME_OR_POSITIVE: 0x10,
  Y_SAME_OR_POSITIVE: 0x20,
  OVERLAP_SIMPLE: 0x40,
};
export const COMPONENT_FLAGS = {
  ARG_1_AND_2_ARE_WORDS: 0x0001,
  ARGS_ARE_XY_VALUES: 0x0002,
  ROUND_XY_TO_GRID: 0x0004,
  WE_HAVE_A_SCALE: 0x0008,
  MORE_COMPONENTS: 0x0020,
  WE_HAVE_AN_X_AND_Y_SCALE: 0x0040,
  WE_HAVE_A_TWO_BY_TWO: 0x0080,
  WE_HAVE_INSTRUCTIONS: 0x0100,
  USE_MY_METRICS: 0x0200,
  OVERLAP_COMPONENT: 0x0400,
  SCALED_COMPONENT_OFFSET: 0x0800,
  UNSCALED_COMPONENT_OFFSET: 0x1000,
};
export function emptyGlyph(glyphId) {
  return {
    glyphId,
    numberOfContours: 0,
    contours: [],
    components: [],
    composite: false,
    instructions: new Uint8Array(0),
    bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    xMin: 0,
    yMin: 0,
    xMax: 0,
    yMax: 0,
    phantomPoints: [],
    overlap: false,
  };
}
function readSimpleGlyph(reader, glyphId, numberOfContours, bbox) {
  const endPoints = [];
  for (let index = 0; index < numberOfContours; index += 1) {
    endPoints.push(reader.u16());
  }
  const instructionLength = reader.u16();
  const instructions = reader.bytes(instructionLength);
  const pointCount =
    numberOfContours === 0 ? 0 : endPoints[numberOfContours - 1] + 1;
  const flags = [];
  while (flags.length < pointCount) {
    const flag = reader.u8();
    flags.push(flag);
    if (flag & GLYPH_FLAGS.REPEAT) {
      const repeatCount = reader.u8();
      for (let index = 0; index < repeatCount; index += 1) {
        flags.push(flag);
      }
    }
  }
  flags.length = pointCount;
  const xs = [];
  let x = 0;
  for (let index = 0; index < pointCount; index += 1) {
    const flag = flags[index];
    if (flag & GLYPH_FLAGS.X_SHORT) {
      const delta = reader.u8();
      x += flag & GLYPH_FLAGS.X_SAME_OR_POSITIVE ? delta : -delta;
    } else if (!(flag & GLYPH_FLAGS.X_SAME_OR_POSITIVE)) {
      x += reader.i16();
    }
    xs.push(x);
  }
  const ys = [];
  let y = 0;
  for (let index = 0; index < pointCount; index += 1) {
    const flag = flags[index];
    if (flag & GLYPH_FLAGS.Y_SHORT) {
      const delta = reader.u8();
      y += flag & GLYPH_FLAGS.Y_SAME_OR_POSITIVE ? delta : -delta;
    } else if (!(flag & GLYPH_FLAGS.Y_SAME_OR_POSITIVE)) {
      y += reader.i16();
    }
    ys.push(y);
  }
  const contours = [];
  let start = 0;
  for (let contourIndex = 0; contourIndex < numberOfContours; contourIndex += 1) {
    const end = endPoints[contourIndex];
    const contour = [];
    for (let index = start; index <= end; index += 1) {
      contour.push({
        x: xs[index],
        y: ys[index],
        onCurve: (flags[index] & GLYPH_FLAGS.ON_CURVE) !== 0,
      });
    }
    contours.push(contour);
    start = end + 1;
  }
  const overlap = flags.some((flag) => (flag & GLYPH_FLAGS.OVERLAP_SIMPLE) !== 0);
  return {
    glyphId,
    numberOfContours,
    contours,
    components: [],
    composite: false,
    instructions,
    endPoints,
    flags,
    bbox: {
      minX: bbox.xMin,
      minY: bbox.yMin,
      maxX: bbox.xMax,
      maxY: bbox.yMax,
      width: bbox.xMax - bbox.xMin,
      height: bbox.yMax - bbox.yMin,
    },
    xMin: bbox.xMin,
    yMin: bbox.yMin,
    xMax: bbox.xMax,
    yMax: bbox.yMax,
    overlap,
    phantomPoints: [],
  };
}
function transformComponentPoint(input, component) {
  let x = component.matrix.a * input.x + component.matrix.c * input.y;
  let y = component.matrix.b * input.x + component.matrix.d * input.y;
  if (component.argsAreXY) {
    let offsetX = component.arg1;
    let offsetY = component.arg2;
    if (component.scaledOffset) {
      const scaled = {
        x: component.matrix.a * offsetX + component.matrix.c * offsetY,
        y: component.matrix.b * offsetX + component.matrix.d * offsetY,
      };
      offsetX = scaled.x;
      offsetY = scaled.y;
    }
    if (component.roundXY) {
      offsetX = Math.round(offsetX);
      offsetY = Math.round(offsetY);
    }
    x += offsetX;
    y += offsetY;
  }
  return { x, y, onCurve: input.onCurve !== false };
}
function applyAnchorMatching(contours, component, accumulatedPoints) {
  if (component.argsAreXY) {
    return contours;
  }
  const flat = [];
  for (const contour of contours) {
    for (const item of contour) {
      flat.push(item);
    }
  }
  const anchor = accumulatedPoints[component.arg1];
  const matching = flat[component.arg2];
  if (!anchor || !matching) {
    return contours;
  }
  const dx = anchor.x - matching.x;
  const dy = anchor.y - matching.y;
  return contours.map((contour) =>
    contour.map((item) => ({
      x: item.x + dx,
      y: item.y + dy,
      onCurve: item.onCurve !== false,
    })),
  );
}
function readCompositeGlyph(reader, glyphId, bbox, context, depth, visited) {
  const components = [];
  const contours = [];
  let instructions = new Uint8Array(0);
  let more = true;
  let overlap = false;
  while (more) {
    const flags = reader.u16();
    const componentGlyphId = reader.u16();
    let arg1;
    let arg2;
    if (flags & COMPONENT_FLAGS.ARG_1_AND_2_ARE_WORDS) {
      if (flags & COMPONENT_FLAGS.ARGS_ARE_XY_VALUES) {
        arg1 = reader.i16();
        arg2 = reader.i16();
      } else {
        arg1 = reader.u16();
        arg2 = reader.u16();
      }
    } else if (flags & COMPONENT_FLAGS.ARGS_ARE_XY_VALUES) {
      arg1 = reader.i8();
      arg2 = reader.i8();
    } else {
      arg1 = reader.u8();
      arg2 = reader.u8();
    }
    const matrix = { a: 1, b: 0, c: 0, d: 1 };
    if (flags & COMPONENT_FLAGS.WE_HAVE_A_SCALE) {
      const scale = reader.f2dot14();
      matrix.a = scale;
      matrix.d = scale;
    } else if (flags & COMPONENT_FLAGS.WE_HAVE_AN_X_AND_Y_SCALE) {
      matrix.a = reader.f2dot14();
      matrix.d = reader.f2dot14();
    } else if (flags & COMPONENT_FLAGS.WE_HAVE_A_TWO_BY_TWO) {
      matrix.a = reader.f2dot14();
      matrix.b = reader.f2dot14();
      matrix.c = reader.f2dot14();
      matrix.d = reader.f2dot14();
    }
    const component = {
      flags,
      glyphId: componentGlyphId,
      arg1,
      arg2,
      argsAreXY: (flags & COMPONENT_FLAGS.ARGS_ARE_XY_VALUES) !== 0,
      roundXY: (flags & COMPONENT_FLAGS.ROUND_XY_TO_GRID) !== 0,
      useMyMetrics: (flags & COMPONENT_FLAGS.USE_MY_METRICS) !== 0,
      overlap: (flags & COMPONENT_FLAGS.OVERLAP_COMPONENT) !== 0,
      scaledOffset: (flags & COMPONENT_FLAGS.SCALED_COMPONENT_OFFSET) !== 0,
      unscaledOffset: (flags & COMPONENT_FLAGS.UNSCALED_COMPONENT_OFFSET) !== 0,
      matrix,
    };
    components.push(component);
    overlap = overlap || component.overlap;
    more = (flags & COMPONENT_FLAGS.MORE_COMPONENTS) !== 0;
    const child = parseGlyphOutline(
      context.data,
      context.glyfOffset,
      context.loca,
      componentGlyphId,
      depth + 1,
      visited,
    );
    let transformed = child.contours.map((contour) =>
      contour.map((item) => transformComponentPoint(item, component)),
    );
    const accumulated = [];
    for (const contour of contours) {
      for (const item of contour) {
        accumulated.push(item);
      }
    }
    transformed = applyAnchorMatching(transformed, component, accumulated);
    for (const contour of transformed) {
      contours.push(contour);
    }
    if (flags & COMPONENT_FLAGS.WE_HAVE_INSTRUCTIONS) {
      const instructionLength = reader.u16();
      instructions = reader.bytes(instructionLength);
    }
  }
  const computedBounds = contours.length > 0 ? polygonBounds(contours) : null;
  return {
    glyphId,
    numberOfContours: -1,
    contours,
    components,
    composite: true,
    instructions,
    bbox: {
      minX: bbox.xMin,
      minY: bbox.yMin,
      maxX: bbox.xMax,
      maxY: bbox.yMax,
      width: bbox.xMax - bbox.xMin,
      height: bbox.yMax - bbox.yMin,
    },
    computedBounds,
    xMin: bbox.xMin,
    yMin: bbox.yMin,
    xMax: bbox.xMax,
    yMax: bbox.yMax,
    overlap,
    phantomPoints: [],
  };
}
export function parseGlyphOutline(
  data,
  glyfOffset,
  loca,
  glyphId,
  depth = 0,
  visited = new Set(),
) {
  if (!Number.isInteger(glyphId) || glyphId < 0 || glyphId + 1 >= loca.length) {
    return emptyGlyph(glyphId);
  }
  if (depth > 16) {
    throw new RangeError("composite glyph nesting too deep");
  }
  if (visited.has(glyphId)) {
    throw new RangeError(`composite glyph cycle at glyph ${glyphId}`);
  }
  const start = loca[glyphId];
  const end = loca[glyphId + 1];
  if (start === end) {
    return emptyGlyph(glyphId);
  }
  const reader = new BinaryReader(data, glyfOffset + start, end - start);
  const numberOfContours = reader.i16();
  const bbox = {
    xMin: reader.i16(),
    yMin: reader.i16(),
    xMax: reader.i16(),
    yMax: reader.i16(),
  };
  if (numberOfContours >= 0) {
    return readSimpleGlyph(reader, glyphId, numberOfContours, bbox);
  }
  const nextVisited = new Set(visited);
  nextVisited.add(glyphId);
  return readCompositeGlyph(
    reader,
    glyphId,
    bbox,
    { data, glyfOffset, loca },
    depth,
    nextVisited,
  );
}
export function glyphPointCount(outline) {
  let count = 0;
  for (const contour of outline.contours || []) {
    count += contour.length;
  }
  return count;
}
export function glyphContourCount(outline) {
  return outline && outline.contours ? outline.contours.length : 0;
}
export function reverseContour(contour) {
  return contour.slice().reverse().map((item) => ({
    x: item.x,
    y: item.y,
    onCurve: item.onCurve !== false,
  }));
}
export function ensureContourOrientation(outline, outerClockwise = true) {
  const contours = (outline.contours || []).map((contour, index) => {
    let area = 0;
    for (let pointIndex = 0; pointIndex < contour.length; pointIndex += 1) {
      const current = contour[pointIndex];
      const next = contour[(pointIndex + 1) % contour.length];
      area += current.x * next.y - next.x * current.y;
    }
    const isClockwise = area < 0;
    const wantClockwise = index === 0 ? outerClockwise : !outerClockwise;
    if (isClockwise !== wantClockwise && contour.length > 2) {
      return reverseContour(contour);
    }
    return contour.map((item) => ({
      x: item.x,
      y: item.y,
      onCurve: item.onCurve !== false,
    }));
  });
  return { ...outline, contours };
}
export function addPhantomPoints(outline, advanceWidth, leftSideBearing) {
  const bbox = outline.bbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const phantomPoints = [
    { x: bbox.minX - leftSideBearing, y: 0, onCurve: true },
    { x: bbox.minX - leftSideBearing + advanceWidth, y: 0, onCurve: true },
    { x: 0, y: bbox.maxY, onCurve: true },
    { x: 0, y: bbox.minY, onCurve: true },
  ];
  return { ...outline, phantomPoints };
}
export function translateOutline(outline, dx, dy) {
  const contours = (outline.contours || []).map((contour) =>
    contour.map((item) => ({
      x: item.x + dx,
      y: item.y + dy,
      onCurve: item.onCurve !== false,
    })),
  );
  return { ...outline, contours, bbox: polygonBounds(contours) };
}
