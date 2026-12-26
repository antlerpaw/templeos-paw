import { Vec2, EPS, TAU, radToDeg, normalizeAngle, formatNumber } from "./geometry.mjs";
import { createLine, createText, createArc, makeId } from "./primitives.mjs";
export const DEFAULT_DIM_STYLE = {
  name: "Standard",
  textHeight: 2.5,
  arrowSize: 3,
  arrowType: "closedFilled",
  extensionOffset: 1.5,
  extensionExtension: 2,
  decimals: 2,
  unit: "mm",
  unitScale: 1,
  showUnit: false,
  angleDecimals: 1,
  textGap: 1,
  layer: "DIMENSIONS",
  color: 2,
  tolerancePlus: 0,
  toleranceMinus: 0,
  prefix: "",
  suffix: "",
  suppressTrailingZeros: true,
};
export function createDimStyle(overrides = {}) {
  return { ...DEFAULT_DIM_STYLE, ...overrides };
}
export function formatMeasurement(value, style = DEFAULT_DIM_STYLE) {
  const scaled = value * (style.unitScale ?? 1);
  let text = scaled.toFixed(style.decimals ?? 2);
  if (style.suppressTrailingZeros && text.includes(".")) {
    text = text.replace(/0+$/, "").replace(/\.$/, "");
  }
  if (text === "-0") text = "0";
  let result = `${style.prefix ?? ""}${text}${style.suffix ?? ""}`;
  if (style.showUnit) result += ` ${style.unit}`;
  if (style.tolerancePlus || style.toleranceMinus) {
    result += ` +${formatNumber(style.tolerancePlus, style.decimals)}/-${formatNumber(style.toleranceMinus, style.decimals)}`;
  }
  return result;
}
export function formatAngle(radians, style = DEFAULT_DIM_STYLE) {
  const degrees = radToDeg(Math.abs(radians));
  return `${degrees.toFixed(style.angleDecimals ?? 1)}°`;
}
export function formatArchitectural(mmValue) {
  const totalInches = mmValue / 25.4;
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches - feet * 12;
  const whole = Math.floor(inches);
  const fraction = inches - whole;
  const sixteenths = Math.round(fraction * 16);
  if (sixteenths === 0) return `${feet}'-${whole}"`;
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(sixteenths, 16);
  return `${feet}'-${whole} ${sixteenths / divisor}/${16 / divisor}"`;
}
export function arrowhead(tip, direction, style = DEFAULT_DIM_STYLE) {
  const dir = Vec2.from(direction).normalize();
  const perp = dir.perpendicular();
  const size = style.arrowSize;
  const baseCenter = Vec2.from(tip).sub(dir.scale(size));
  const halfWidth = size / 6;
  const left = baseCenter.add(perp.scale(halfWidth));
  const right = baseCenter.sub(perp.scale(halfWidth));
  if (style.arrowType === "tick") {
    const tickDir = dir.rotate(Math.PI / 4);
    return {
      type: "tick",
      points: [
        { x: tip.x - tickDir.x * size * 0.7, y: tip.y - tickDir.y * size * 0.7 },
        { x: tip.x + tickDir.x * size * 0.7, y: tip.y + tickDir.y * size * 0.7 },
      ],
    };
  }
  if (style.arrowType === "dot") {
    return { type: "dot", center: { x: tip.x, y: tip.y }, radius: size / 4 };
  }
  return {
    type: style.arrowType,
    points: [{ x: tip.x, y: tip.y }, { x: left.x, y: left.y }, { x: right.x, y: right.y }],
  };
}
function dimEntity(kind, fields, geometry, text, textPosition, style) {
  return {
    id: makeId("dim"),
    type: "dimension",
    kind,
    layer: style.layer,
    color: style.color,
    visible: true,
    geometry,
    text,
    textPosition,
    style: { ...style },
    ...fields,
  };
}
export function linearDimension(p1, p2, offsetDistance, style = DEFAULT_DIM_STYLE, orientation = "horizontal") {
  const a = Vec2.from(p1);
  const b = Vec2.from(p2);
  let dimA;
  let dimB;
  let value;
  if (orientation === "horizontal") {
    const y = Math.max(a.y, b.y) + offsetDistance;
    dimA = new Vec2(a.x, y);
    dimB = new Vec2(b.x, y);
    value = Math.abs(b.x - a.x);
  } else if (orientation === "vertical") {
    const x = Math.max(a.x, b.x) + offsetDistance;
    dimA = new Vec2(x, a.y);
    dimB = new Vec2(x, b.y);
    value = Math.abs(b.y - a.y);
  } else {
    throw new RangeError(`unknown linear orientation: ${orientation}`);
  }
  const dir = dimB.sub(dimA).normalize();
  const geometry = [
    createLine(a.add(dimA.sub(a).normalizedOrZero().scale(style.extensionOffset)), dimA.add(dir.perpendicular().scale(0)).add(dimA.sub(a).normalizedOrZero().scale(style.extensionExtension)), { layer: style.layer }),
    createLine(b.add(dimB.sub(b).normalizedOrZero().scale(style.extensionOffset)), dimB.add(dimB.sub(b).normalizedOrZero().scale(style.extensionExtension)), { layer: style.layer }),
    createLine(dimA, dimB, { layer: style.layer }),
  ];
  const arrows = [arrowhead(dimA, dir.neg(), style), arrowhead(dimB, dir, style)];
  const mid = dimA.midpoint(dimB);
  const textPos = mid.add(dir.perpendicular().scale(style.textGap + style.textHeight / 2));
  const text = formatMeasurement(value, style);
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer, align: "center" }));
  return dimEntity("linear", { p1, p2, value, orientation, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function alignedDimension(p1, p2, offsetDistance, style = DEFAULT_DIM_STYLE) {
  const a = Vec2.from(p1);
  const b = Vec2.from(p2);
  const dir = b.sub(a).normalize();
  const normal = dir.perpendicular();
  const dimA = a.add(normal.scale(offsetDistance));
  const dimB = b.add(normal.scale(offsetDistance));
  const value = a.distanceTo(b);
  const geometry = [
    createLine(a.add(normal.scale(style.extensionOffset * Math.sign(offsetDistance || 1))), dimA.add(normal.scale(style.extensionExtension * Math.sign(offsetDistance || 1))), { layer: style.layer }),
    createLine(b.add(normal.scale(style.extensionOffset * Math.sign(offsetDistance || 1))), dimB.add(normal.scale(style.extensionExtension * Math.sign(offsetDistance || 1))), { layer: style.layer }),
    createLine(dimA, dimB, { layer: style.layer }),
  ];
  const arrows = [arrowhead(dimA, dir.neg(), style), arrowhead(dimB, dir, style)];
  const mid = dimA.midpoint(dimB);
  const textPos = mid.add(normal.scale((style.textGap + style.textHeight / 2) * Math.sign(offsetDistance || 1)));
  const text = formatMeasurement(value, style);
  const rotation = normalizeAngle(dir.angle());
  const readableRotation = rotation > Math.PI / 2 && rotation < (3 * Math.PI) / 2 ? rotation + Math.PI : rotation;
  geometry.push(createText(textPos, text, { height: style.textHeight, rotation: readableRotation, layer: style.layer, align: "center" }));
  return dimEntity("aligned", { p1, p2, value, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function angularDimension(vertex, p1, p2, radius, style = DEFAULT_DIM_STYLE) {
  const v = Vec2.from(vertex);
  const a1 = Vec2.from(p1).sub(v).angle();
  const a2 = Vec2.from(p2).sub(v).angle();
  let sweep = normalizeAngle(a2 - a1);
  if (sweep > Math.PI) sweep = sweep - TAU;
  const value = Math.abs(sweep);
  const arcStart = v.add(Vec2.polar(radius, a1));
  const arcEnd = v.add(Vec2.polar(radius, a1 + sweep));
  const geometry = [
    createLine(v.add(Vec2.polar(style.extensionOffset, a1)), v.add(Vec2.polar(radius + style.extensionExtension, a1)), { layer: style.layer }),
    createLine(v.add(Vec2.polar(style.extensionOffset, a2)), v.add(Vec2.polar(radius + style.extensionExtension, a2)), { layer: style.layer }),
    createArc(v, radius, a1, a1 + sweep, { layer: style.layer, ccw: sweep >= 0 }),
  ];
  const tangentEnd = Vec2.polar(1, a1 + sweep + (sweep >= 0 ? Math.PI / 2 : -Math.PI / 2));
  const arrows = [arrowhead(arcEnd, tangentEnd, style)];
  const midAngle = a1 + sweep / 2;
  const textPos = v.add(Vec2.polar(radius + style.textGap + style.textHeight, midAngle));
  const text = formatAngle(value, style);
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer, align: "center" }));
  return dimEntity("angular", { vertex, p1, p2, value, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function radialDimension(center, radius, angle, style = DEFAULT_DIM_STYLE) {
  const c = Vec2.from(center);
  const onCircle = c.add(Vec2.polar(radius, angle));
  const shoulder = c.add(Vec2.polar(radius + style.arrowSize * 2, angle));
  const geometry = [createLine(c, onCircle, { layer: style.layer }), createLine(onCircle, shoulder, { layer: style.layer })];
  const arrows = [arrowhead(onCircle, Vec2.polar(1, angle), style)];
  const text = `R${formatMeasurement(radius, style)}`;
  const textPos = shoulder.add(new Vec2(style.textGap, style.textHeight / 2));
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer }));
  return dimEntity("radial", { center, value: radius, angle, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function diameterDimension(center, radius, angle, style = DEFAULT_DIM_STYLE) {
  const c = Vec2.from(center);
  const p1 = c.add(Vec2.polar(radius, angle));
  const p2 = c.add(Vec2.polar(radius, angle + Math.PI));
  const geometry = [createLine(p1, p2, { layer: style.layer })];
  const arrows = [
    arrowhead(p1, Vec2.polar(1, angle), style),
    arrowhead(p2, Vec2.polar(1, angle + Math.PI), style),
  ];
  const text = `⌀${formatMeasurement(radius * 2, style)}`;
  const textPos = c.add(Vec2.polar(radius + style.textGap + style.textHeight, angle));
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer, align: "center" }));
  return dimEntity("diameter", { center, value: radius * 2, angle, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function ordinateDimension(point, origin, axis, offset, style = DEFAULT_DIM_STYLE) {
  const p = Vec2.from(point);
  const o = Vec2.from(origin);
  const value = axis === "x" ? p.x - o.x : p.y - o.y;
  const leaderEnd = axis === "x" ? new Vec2(p.x, p.y + offset) : new Vec2(p.x + offset, p.y);
  const geometry = [createLine(p, leaderEnd, { layer: style.layer })];
  const text = formatMeasurement(value, style);
  const textPos = leaderEnd.add(new Vec2(style.textGap, 0));
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer, rotation: axis === "x" ? Math.PI / 2 : 0 }));
  return dimEntity("ordinate", { point, origin, axis, value, arrows: [] }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function leaderDimension(from, to, text, style = DEFAULT_DIM_STYLE) {
  const a = Vec2.from(from);
  const b = Vec2.from(to);
  const shoulderEnd = b.add(new Vec2(style.arrowSize * 2, 0));
  const geometry = [createLine(a, b, { layer: style.layer }), createLine(b, shoulderEnd, { layer: style.layer })];
  const arrows = [arrowhead(a, a.sub(b), style)];
  const textPos = shoulderEnd.add(new Vec2(style.textGap, -style.textHeight / 2));
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer }));
  return dimEntity("leader", { from, to, value: null, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function baselineDimensions(origin, points, offset, style = DEFAULT_DIM_STYLE, orientation = "horizontal") {
  return points.map((p, i) => linearDimension(origin, p, offset * (i + 1), style, orientation));
}
export function chainDimensions(points, offset, style = DEFAULT_DIM_STYLE, orientation = "horizontal") {
  const dims = [];
  for (let i = 0; i < points.length - 1; i++) {
    dims.push(linearDimension(points[i], points[i + 1], offset, style, orientation));
  }
  return dims;
}
export function arcLengthDimension(center, radius, startAngle, endAngle, offset, style = DEFAULT_DIM_STYLE) {
  const sweep = Math.abs(normalizeAngle(endAngle - startAngle));
  const value = radius * sweep;
  const dimRadius = radius + offset;
  const geometry = [createArc(center, dimRadius, startAngle, endAngle, { layer: style.layer })];
  const c = Vec2.from(center);
  const endPoint = c.add(Vec2.polar(dimRadius, endAngle));
  const arrows = [arrowhead(endPoint, Vec2.polar(1, endAngle + Math.PI / 2), style)];
  const midAngle = startAngle + sweep / 2;
  const textPos = c.add(Vec2.polar(dimRadius + style.textGap + style.textHeight, midAngle));
  const text = `⌒${formatMeasurement(value, style)}`;
  geometry.push(createText(textPos, text, { height: style.textHeight, layer: style.layer, align: "center" }));
  return dimEntity("arcLength", { center, value, arrows }, geometry, text, { x: textPos.x, y: textPos.y }, style);
}
export function dimensionValue(dim) {
  return dim.value;
}
export function regenerateDimension(dim, style = dim.style) {
  switch (dim.kind) {
    case "linear":
      return { ...linearDimension(dim.p1, dim.p2, 10, style, dim.orientation), id: dim.id };
    case "aligned":
      return { ...alignedDimension(dim.p1, dim.p2, 10, style), id: dim.id };
    case "angular":
      return { ...angularDimension(dim.vertex, dim.p1, dim.p2, 15, style), id: dim.id };
    case "radial":
      return { ...radialDimension(dim.center, dim.value, dim.angle, style), id: dim.id };
    case "diameter":
      return { ...diameterDimension(dim.center, dim.value / 2, dim.angle, style), id: dim.id };
    default:
      return dim;
  }
}
export function checkDimensionFits(dim, style = dim.style) {
  const textWidth = dim.text.length * style.textHeight * 0.6;
  if (dim.kind === "linear" || dim.kind === "aligned") {
    return { fits: dim.value >= textWidth + style.arrowSize * 2, textWidth, available: dim.value };
  }
  return { fits: true, textWidth, available: Infinity };
}
export { EPS };
