const INF = 1e20;
export function edt1d(input) {
  const length = input.length;
  const output = new Float64Array(length);
  const locations = new Int32Array(length);
  const boundaries = new Float64Array(length + 1);
  let envelopeSize = 0;
  locations[0] = 0;
  boundaries[0] = -INF;
  boundaries[1] = INF;
  for (let index = 1; index < length; index += 1) {
    let intersection = 0;
    while (true) {
      const previous = locations[envelopeSize];
      intersection =
        (input[index] + index * index - (input[previous] + previous * previous)) /
        (2 * index - 2 * previous);
      if (intersection > boundaries[envelopeSize]) {
        break;
      }
      envelopeSize -= 1;
    }
    envelopeSize += 1;
    locations[envelopeSize] = index;
    boundaries[envelopeSize] = intersection;
    boundaries[envelopeSize + 1] = INF;
  }
  let envelopeIndex = 0;
  for (let index = 0; index < length; index += 1) {
    while (boundaries[envelopeIndex + 1] < index) {
      envelopeIndex += 1;
    }
    const location = locations[envelopeIndex];
    const delta = index - location;
    output[index] = delta * delta + input[location];
  }
  return output;
}
export function distanceTransform(mask, width, height) {
  const grid = new Float64Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    grid[index] = mask[index] ? 0 : INF;
  }
  const column = new Float64Array(height);
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      column[y] = grid[y * width + x];
    }
    const transformed = edt1d(column);
    for (let y = 0; y < height; y += 1) {
      grid[y * width + x] = transformed[y];
    }
  }
  const row = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      row[x] = grid[y * width + x];
    }
    const transformed = edt1d(row);
    for (let x = 0; x < width; x += 1) {
      grid[y * width + x] = transformed[x];
    }
  }
  const result = new Float64Array(width * height);
  for (let index = 0; index < grid.length; index += 1) {
    result[index] = Math.sqrt(Math.min(grid[index], INF));
  }
  return result;
}
export function signedDistanceField(alpha, width, height, options = {}) {
  const threshold = options.threshold ?? 128;
  const insideMask = new Uint8Array(width * height);
  const outsideMask = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index += 1) {
    const inside = alpha[index] >= threshold;
    insideMask[index] = inside ? 1 : 0;
    outsideMask[index] = inside ? 0 : 1;
  }
  const distanceToInside = distanceTransform(insideMask, width, height);
  const distanceToOutside = distanceTransform(outsideMask, width, height);
  const result = new Float32Array(width * height);
  for (let index = 0; index < result.length; index += 1) {
    if (insideMask[index]) {
      result[index] = Math.max(0, distanceToOutside[index] - 0.5);
    } else {
      result[index] = -Math.max(0, distanceToInside[index] - 0.5);
    }
  }
  return result;
}
export function encodeSDF(alpha, width, height, options = {}) {
  const spread = options.spread ?? 8;
  const signed = signedDistanceField(alpha, width, height, options);
  const result = new Uint8Array(width * height);
  for (let index = 0; index < signed.length; index += 1) {
    const normalized = 0.5 + signed[index] / (2 * spread);
    const clamped = Math.max(0, Math.min(1, normalized));
    result[index] = Math.round(clamped * 255);
  }
  return result;
}
export function decodeSDFValue(byte, spread = 8) {
  return (byte / 255 - 0.5) * 2 * spread;
}
export function sdfToAlpha(sdf, width, height, options = {}) {
  const spread = options.spread ?? 8;
  const threshold = options.threshold ?? 0;
  const softness = options.softness ?? 1;
  const result = new Uint8Array(width * height);
  for (let index = 0; index < sdf.length; index += 1) {
    const distance = decodeSDFValue(sdf[index], spread) - threshold;
    let value;
    if (softness <= 0) {
      value = distance >= 0 ? 1 : 0;
    } else {
      value = Math.max(0, Math.min(1, 0.5 + distance / softness));
    }
    result[index] = Math.round(value * 255);
  }
  return result;
}
export function sampleBilinear(data, width, height, x, y) {
  const clampedX = Math.max(0, Math.min(width - 1, x));
  const clampedY = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fractionX = clampedX - x0;
  const fractionY = clampedY - y0;
  const top = data[y0 * width + x0] * (1 - fractionX) + data[y0 * width + x1] * fractionX;
  const bottom =
    data[y1 * width + x0] * (1 - fractionX) + data[y1 * width + x1] * fractionX;
  return top * (1 - fractionY) + bottom * fractionY;
}
export function renderSDFScaled(sdf, sourceWidth, sourceHeight, targetWidth, targetHeight, options = {}) {
  const spread = options.spread ?? 8;
  const scaleX = targetWidth / Math.max(1, sourceWidth);
  const scaleY = targetHeight / Math.max(1, sourceHeight);
  const scale = (scaleX + scaleY) / 2;
  const softness = options.softness ?? Math.max(0.35, 1 / Math.max(scale, 0.001));
  const result = new Uint8Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = ((x + 0.5) / targetWidth) * sourceWidth - 0.5;
      const sourceY = ((y + 0.5) / targetHeight) * sourceHeight - 0.5;
      const byte = sampleBilinear(sdf, sourceWidth, sourceHeight, sourceX, sourceY);
      const distance = decodeSDFValue(byte, spread) * scale;
      const value = Math.max(0, Math.min(1, 0.5 + distance / Math.max(softness, 0.001)));
      result[y * targetWidth + x] = Math.round(value * 255);
    }
  }
  return result;
}
export function padAlpha(alpha, width, height, padding) {
  const paddedWidth = width + padding * 2;
  const paddedHeight = height + padding * 2;
  const result = new Uint8Array(paddedWidth * paddedHeight);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      result[(y + padding) * paddedWidth + x + padding] = alpha[y * width + x];
    }
  }
  return { alpha: result, width: paddedWidth, height: paddedHeight, padding };
}
export function generateGlyphSDF(glyph, options = {}) {
  const spread = options.spread ?? 8;
  const padding = options.padding ?? spread;
  const padded = padAlpha(glyph.alpha, glyph.width, glyph.height, padding);
  const sdf = encodeSDF(padded.alpha, padded.width, padded.height, {
    spread,
    threshold: options.threshold,
  });
  return {
    sdf,
    width: padded.width,
    height: padded.height,
    padding,
    spread,
    left: (glyph.left || 0) - padding,
    top: (glyph.top || 0) - padding,
    advance: glyph.advance,
    glyphId: glyph.glyphId,
  };
}
export function outlineEffectAlpha(sdf, width, height, options = {}) {
  const spread = options.spread ?? 8;
  const outlineWidth = options.outlineWidth ?? 2;
  const result = new Uint8Array(width * height);
  for (let index = 0; index < sdf.length; index += 1) {
    const distance = decodeSDFValue(sdf[index], spread);
    const value =
      distance >= -outlineWidth && distance <= 0.5
        ? 255
        : distance > 0.5
          ? 0
          : Math.max(0, Math.round((1 + (distance + outlineWidth)) * 255));
    result[index] = Math.max(0, Math.min(255, value));
  }
  return result;
}
export function glowEffectAlpha(sdf, width, height, options = {}) {
  const spread = options.spread ?? 8;
  const radius = options.radius ?? spread;
  const result = new Uint8Array(width * height);
  for (let index = 0; index < sdf.length; index += 1) {
    const distance = decodeSDFValue(sdf[index], spread);
    let value;
    if (distance >= 0) {
      value = 255;
    } else {
      value = Math.max(0, 1 + distance / radius);
      value = value * value;
    }
    result[index] = Math.round(value * 255);
  }
  return result;
}
export function msdfApproximation(alpha, width, height, options = {}) {
  const spread = options.spread ?? 8;
  const base = encodeSDF(alpha, width, height, { spread });
  const result = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const left = x > 0 ? base[index - 1] : base[index];
      const right = x + 1 < width ? base[index + 1] : base[index];
      const up = y > 0 ? base[index - width] : base[index];
      const down = y + 1 < height ? base[index + width] : base[index];
      result[index * 3] = Math.round((base[index] + right - left) / 1);
      result[index * 3] = Math.max(0, Math.min(255, result[index * 3]));
      result[index * 3 + 1] = Math.max(
        0,
        Math.min(255, Math.round(base[index] + down - up)),
      );
      result[index * 3 + 2] = base[index];
    }
  }
  return result;
}
