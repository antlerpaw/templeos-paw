export function point(x, y, onCurve = true) {
  return { x, y, onCurve };
}
export function clonePoint(input) {
  return { x: input.x, y: input.y, onCurve: input.onCurve !== false };
}
export function addPoint(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, onCurve: a.onCurve !== false };
}
export function subtractPoint(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}
export function scalePoint(input, scaleX, scaleY = scaleX) {
  return {
    x: input.x * scaleX,
    y: input.y * scaleY,
    onCurve: input.onCurve !== false,
  };
}
export function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    onCurve: true,
  };
}
export function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function lerpPoint(a, b, t) {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    onCurve: true,
  };
}
export function quadraticPoint(p0, p1, p2, t) {
  const inverse = 1 - t;
  const a = inverse * inverse;
  const b = 2 * inverse * t;
  const c = t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x,
    y: a * p0.y + b * p1.y + c * p2.y,
    onCurve: true,
  };
}
export function quadraticDerivative(p0, p1, p2, t) {
  return {
    x: 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
    y: 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
  };
}
export function quadraticExtrema(p0, p1, p2) {
  const result = [];
  const denominatorX = p0.x - 2 * p1.x + p2.x;
  const denominatorY = p0.y - 2 * p1.y + p2.y;
  if (Math.abs(denominatorX) > 1e-12) {
    const t = (p0.x - p1.x) / denominatorX;
    if (t > 0 && t < 1) {
      result.push(t);
    }
  }
  if (Math.abs(denominatorY) > 1e-12) {
    const t = (p0.y - p1.y) / denominatorY;
    if (t > 0 && t < 1) {
      result.push(t);
    }
  }
  result.sort((a, b) => a - b);
  return result;
}
export function cubicPoint(p0, p1, p2, p3, t) {
  const inverse = 1 - t;
  const a = inverse * inverse * inverse;
  const b = 3 * inverse * inverse * t;
  const c = 3 * inverse * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    onCurve: true,
  };
}
export function cubicDerivative(p0, p1, p2, p3, t) {
  const inverse = 1 - t;
  return {
    x:
      3 * inverse * inverse * (p1.x - p0.x) +
      6 * inverse * t * (p2.x - p1.x) +
      3 * t * t * (p3.x - p2.x),
    y:
      3 * inverse * inverse * (p1.y - p0.y) +
      6 * inverse * t * (p2.y - p1.y) +
      3 * t * t * (p3.y - p2.y),
  };
}
export function splitQuadratic(p0, p1, p2, t = 0.5) {
  const q0 = lerpPoint(p0, p1, t);
  const q1 = lerpPoint(p1, p2, t);
  const middle = lerpPoint(q0, q1, t);
  return [
    [clonePoint(p0), q0, middle],
    [middle, q1, clonePoint(p2)],
  ];
}
export function splitCubic(p0, p1, p2, p3, t = 0.5) {
  const a = lerpPoint(p0, p1, t);
  const b = lerpPoint(p1, p2, t);
  const c = lerpPoint(p2, p3, t);
  const d = lerpPoint(a, b, t);
  const e = lerpPoint(b, c, t);
  const middle = lerpPoint(d, e, t);
  return [
    [clonePoint(p0), a, d, middle],
    [middle, e, c, clonePoint(p3)],
  ];
}
export function distancePointToLine(input, lineStart, lineEnd) {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return distance(input, lineStart);
  }
  const cross = Math.abs(
    dy * input.x - dx * input.y + lineEnd.x * lineStart.y - lineEnd.y * lineStart.x,
  );
  return cross / Math.sqrt(lengthSquared);
}
export function distancePointToSegment(input, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return distance(input, start);
  }
  let t = ((input.x - start.x) * dx + (input.y - start.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const projection = {
    x: start.x + t * dx,
    y: start.y + t * dy,
  };
  return distance(input, projection);
}
function flattenQuadraticRecursive(p0, p1, p2, tolerance, depth, output) {
  const flatness = distancePointToLine(p1, p0, p2);
  const chord = distance(p0, p2);
  if (depth <= 0 || flatness <= tolerance || chord <= tolerance) {
    output.push(clonePoint(p2));
    return;
  }
  const halves = splitQuadratic(p0, p1, p2, 0.5);
  flattenQuadraticRecursive(
    halves[0][0],
    halves[0][1],
    halves[0][2],
    tolerance,
    depth - 1,
    output,
  );
  flattenQuadraticRecursive(
    halves[1][0],
    halves[1][1],
    halves[1][2],
    tolerance,
    depth - 1,
    output,
  );
}
export function flattenQuadratic(p0, p1, p2, tolerance = 0.25, maxDepth = 12) {
  const safeTolerance = Math.max(1e-6, tolerance);
  const output = [clonePoint(p0)];
  flattenQuadraticRecursive(p0, p1, p2, safeTolerance, maxDepth, output);
  return output;
}
function flattenCubicRecursive(p0, p1, p2, p3, tolerance, depth, output) {
  const flatness = Math.max(
    distancePointToLine(p1, p0, p3),
    distancePointToLine(p2, p0, p3),
  );
  if (depth <= 0 || flatness <= tolerance) {
    output.push(clonePoint(p3));
    return;
  }
  const halves = splitCubic(p0, p1, p2, p3, 0.5);
  flattenCubicRecursive(
    halves[0][0],
    halves[0][1],
    halves[0][2],
    halves[0][3],
    tolerance,
    depth - 1,
    output,
  );
  flattenCubicRecursive(
    halves[1][0],
    halves[1][1],
    halves[1][2],
    halves[1][3],
    tolerance,
    depth - 1,
    output,
  );
}
export function flattenCubic(p0, p1, p2, p3, tolerance = 0.25, maxDepth = 12) {
  const output = [clonePoint(p0)];
  flattenCubicRecursive(
    p0,
    p1,
    p2,
    p3,
    Math.max(1e-6, tolerance),
    maxDepth,
    output,
  );
  return output;
}
export function quadraticToCubic(p0, p1, p2) {
  return [
    clonePoint(p0),
    {
      x: p0.x + (2 / 3) * (p1.x - p0.x),
      y: p0.y + (2 / 3) * (p1.y - p0.y),
      onCurve: false,
    },
    {
      x: p2.x + (2 / 3) * (p1.x - p2.x),
      y: p2.y + (2 / 3) * (p1.y - p2.y),
      onCurve: false,
    },
    clonePoint(p2),
  ];
}
export function expandImpliedPoints(contour) {
  if (!Array.isArray(contour) || contour.length === 0) {
    return [];
  }
  const expanded = [];
  for (let index = 0; index < contour.length; index += 1) {
    const current = contour[index];
    const next = contour[(index + 1) % contour.length];
    expanded.push(clonePoint(current));
    if (current.onCurve === false && next.onCurve === false) {
      expanded.push(midpoint(current, next));
    }
  }
  return expanded;
}
export function contourStartPoint(expanded) {
  if (expanded.length === 0) {
    return null;
  }
  if (expanded[0].onCurve !== false) {
    return { start: clonePoint(expanded[0]), startIndex: 0 };
  }
  const last = expanded[expanded.length - 1];
  if (last.onCurve !== false) {
    return { start: clonePoint(last), startIndex: expanded.length - 1 };
  }
  return { start: midpoint(last, expanded[0]), startIndex: -1 };
}
export function contourToSegments(contour) {
  const expanded = expandImpliedPoints(contour);
  if (expanded.length === 0) {
    return [];
  }
  const startInfo = contourStartPoint(expanded);
  const segments = [];
  let current = startInfo.start;
  let index = startInfo.startIndex + 1;
  let visited = 0;
  while (visited < expanded.length) {
    const next = expanded[((index % expanded.length) + expanded.length) % expanded.length];
    if (next.onCurve !== false) {
      if (distance(current, next) > 1e-12 || visited === expanded.length - 1) {
        segments.push({ type: "line", from: clonePoint(current), to: clonePoint(next) });
      }
      current = clonePoint(next);
      index += 1;
      visited += 1;
    } else {
      const followingIndex = index + 1;
      const following =
        expanded[
          ((followingIndex % expanded.length) + expanded.length) % expanded.length
        ];
      const end = following.onCurve !== false ? following : midpoint(next, following);
      segments.push({
        type: "quadratic",
        from: clonePoint(current),
        control: clonePoint(next),
        to: clonePoint(end),
      });
      current = clonePoint(end);
      if (following.onCurve !== false) {
        index += 2;
        visited += 2;
      } else {
        index += 1;
        visited += 1;
      }
    }
  }
  return segments;
}
export function flattenContour(contour, tolerance = 0.25) {
  const segments = contourToSegments(contour);
  const output = [];
  for (const segment of segments) {
    if (segment.type === "line") {
      if (output.length === 0) {
        output.push(clonePoint(segment.from));
      }
      output.push(clonePoint(segment.to));
    } else {
      const flattened = flattenQuadratic(
        segment.from,
        segment.control,
        segment.to,
        tolerance,
      );
      for (let index = 0; index < flattened.length; index += 1) {
        if (index === 0 && output.length > 0) {
          continue;
        }
        output.push(flattened[index]);
      }
    }
  }
  if (output.length > 1) {
    const first = output[0];
    const last = output[output.length - 1];
    if (distance(first, last) < 1e-9) {
      output.pop();
    }
  }
  return output;
}
export function flattenOutline(outline, tolerance = 0.25) {
  const contours = outline && outline.contours ? outline.contours : outline;
  if (!Array.isArray(contours)) {
    return [];
  }
  const result = [];
  for (const contour of contours) {
    const polygon = flattenContour(contour, tolerance);
    if (polygon.length >= 2) {
      result.push(polygon);
    }
  }
  return result;
}
export function polygonSignedArea(polygon) {
  let sum = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    sum += current.x * next.y - next.x * current.y;
  }
  return sum / 2;
}
export function polygonArea(polygon) {
  return Math.abs(polygonSignedArea(polygon));
}
export function polygonBounds(polygons) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let seen = false;
  const visit = (input) => {
    seen = true;
    minX = Math.min(minX, input.x);
    minY = Math.min(minY, input.y);
    maxX = Math.max(maxX, input.x);
    maxY = Math.max(maxY, input.y);
  };
  for (const polygon of polygons) {
    if (Array.isArray(polygon)) {
      for (const item of polygon) {
        visit(item);
      }
    } else if (polygon && typeof polygon.x === "number") {
      visit(polygon);
    }
  }
  if (!seen) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}
export function outlineBounds(outline) {
  const contours = outline && outline.contours ? outline.contours : outline;
  if (!Array.isArray(contours)) {
    return polygonBounds([]);
  }
  return polygonBounds(contours);
}
export function pointInPolygon(input, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index];
    const prior = polygon[previous];
    const crosses =
      current.y > input.y !== prior.y > input.y &&
      input.x <
        ((prior.x - current.x) * (input.y - current.y)) / (prior.y - current.y) +
          current.x;
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}
export function windingNumber(input, polygon) {
  let winding = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    if (current.y <= input.y) {
      if (next.y > input.y) {
        const cross =
          (next.x - current.x) * (input.y - current.y) -
          (input.x - current.x) * (next.y - current.y);
        if (cross > 0) {
          winding += 1;
        }
      }
    } else if (next.y <= input.y) {
      const cross =
        (next.x - current.x) * (input.y - current.y) -
        (input.x - current.x) * (next.y - current.y);
      if (cross < 0) {
        winding -= 1;
      }
    }
  }
  return winding;
}
export function transformPoint(input, matrix) {
  return {
    x: matrix.a * input.x + matrix.c * input.y + (matrix.e || 0),
    y: matrix.b * input.x + matrix.d * input.y + (matrix.f || 0),
    onCurve: input.onCurve !== false,
  };
}
export function transformContour(contour, matrix) {
  return contour.map((item) => transformPoint(item, matrix));
}
export function transformOutline(outline, matrix) {
  const contours = outline && outline.contours ? outline.contours : outline;
  const transformed = contours.map((contour) => transformContour(contour, matrix));
  if (outline && outline.contours) {
    return { ...outline, contours: transformed, bbox: polygonBounds(transformed) };
  }
  return transformed;
}
export function scaleOutline(outline, scaleX, scaleY = scaleX, offsetX = 0, offsetY = 0) {
  return transformOutline(outline, {
    a: scaleX,
    b: 0,
    c: 0,
    d: scaleY,
    e: offsetX,
    f: offsetY,
  });
}
export function simplifyPolygon(polygon, tolerance = 0.1) {
  if (polygon.length <= 2) {
    return polygon.map(clonePoint);
  }
  const keep = new Array(polygon.length).fill(false);
  keep[0] = true;
  keep[polygon.length - 1] = true;
  const stack = [[0, polygon.length - 1]];
  while (stack.length > 0) {
    const range = stack.pop();
    const start = range[0];
    const end = range[1];
    let farthest = -1;
    let farthestDistance = tolerance;
    for (let index = start + 1; index < end; index += 1) {
      const currentDistance = distancePointToSegment(
        polygon[index],
        polygon[start],
        polygon[end],
      );
      if (currentDistance > farthestDistance) {
        farthestDistance = currentDistance;
        farthest = index;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = true;
      stack.push([start, farthest]);
      stack.push([farthest, end]);
    }
  }
  const result = [];
  for (let index = 0; index < polygon.length; index += 1) {
    if (keep[index]) {
      result.push(clonePoint(polygon[index]));
    }
  }
  return result;
}
export function chaikinSmooth(polygon, iterations = 1, closed = true) {
  let current = polygon.map(clonePoint);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = [];
    const count = closed ? current.length : current.length - 1;
    if (!closed && current.length > 0) {
      next.push(clonePoint(current[0]));
    }
    for (let index = 0; index < count; index += 1) {
      const a = current[index];
      const b = current[(index + 1) % current.length];
      next.push({
        x: a.x * 0.75 + b.x * 0.25,
        y: a.y * 0.75 + b.y * 0.25,
        onCurve: true,
      });
      next.push({
        x: a.x * 0.25 + b.x * 0.75,
        y: a.y * 0.25 + b.y * 0.75,
        onCurve: true,
      });
    }
    if (!closed && current.length > 0) {
      next.push(clonePoint(current[current.length - 1]));
    }
    current = next;
  }
  return current;
}
