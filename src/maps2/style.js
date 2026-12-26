// style.js — MapLibre/Mapbox-style style document handling for offline
// tiles: validation, expression + legacy-filter evaluation, paint/layout
// resolution at a zoom, color helpers and style diffing. No dependencies.

export const LAYER_TYPES = Object.freeze([
  'background', 'fill', 'line', 'symbol', 'circle', 'raster',
  'fill-extrusion', 'heatmap', 'hillshade',
]);

export const PAINT_DEFAULTS = Object.freeze({
  background: { 'background-color': '#000000', 'background-opacity': 1 },
  fill: {
    'fill-color': '#000000', 'fill-opacity': 1, 'fill-outline-color': null,
    'fill-antialias': true,
  },
  line: {
    'line-color': '#000000', 'line-width': 1, 'line-opacity': 1,
    'line-dasharray': null, 'line-gap-width': 0, 'line-blur': 0,
  },
  symbol: {
    'text-color': '#000000', 'text-opacity': 1, 'text-halo-color': null,
    'text-halo-width': 0, 'icon-opacity': 1,
  },
  circle: {
    'circle-radius': 5, 'circle-color': '#000000', 'circle-opacity': 1,
    'circle-stroke-width': 0, 'circle-stroke-color': '#000000',
  },
  raster: { 'raster-opacity': 1, 'raster-saturation': 0 },
});

export const LAYOUT_DEFAULTS = Object.freeze({
  symbol: {
    'text-size': 16, 'text-field': '', 'text-anchor': 'center',
    'text-allow-overlap': false, 'icon-allow-overlap': false,
    'symbol-placement': 'point', 'text-max-width': 10,
  },
  line: { 'line-cap': 'butt', 'line-join': 'miter' },
  fill: {},
  background: {},
  circle: {},
  raster: {},
});

export function createStyle({ name = 'offline', sources = {}, layers = [], glyphs, sprite } = {}) {
  const style = { version: 8, name, sources, layers };
  if (glyphs) style.glyphs = glyphs;
  if (sprite) style.sprite = sprite;
  return style;
}

export function validateStyle(style) {
  const errors = [];
  const warnings = [];
  if (!style || typeof style !== 'object') {
    return { valid: false, errors: ['style must be an object'], warnings };
  }
  if (style.version !== 8) errors.push(`version must be 8, got ${style.version}`);
  if (!style.sources || typeof style.sources !== 'object') {
    errors.push('sources must be an object');
  }
  if (!Array.isArray(style.layers)) {
    errors.push('layers must be an array');
    return { valid: false, errors, warnings };
  }
  const ids = new Set();
  style.layers.forEach((layer, i) => {
    const at = `layers[${i}]${layer.id ? ` (${layer.id})` : ''}`;
    if (!layer.id) errors.push(`${at}: missing id`);
    else if (ids.has(layer.id)) errors.push(`${at}: duplicate layer id`);
    ids.add(layer.id);
    if (!LAYER_TYPES.includes(layer.type)) {
      errors.push(`${at}: unknown type ${layer.type}`);
    }
    if (layer.type !== 'background') {
      if (!layer.source) errors.push(`${at}: missing source`);
      else if (style.sources && !(layer.source in style.sources)) {
        errors.push(`${at}: source "${layer.source}" not defined`);
      }
      const source = style.sources?.[layer.source];
      if (source?.type === 'vector' && !layer['source-layer']) {
        warnings.push(`${at}: vector source without source-layer`);
      }
    }
    if (layer.minzoom !== undefined
      && (layer.minzoom < 0 || layer.minzoom > 24)) {
      errors.push(`${at}: minzoom out of range`);
    }
    if (layer.maxzoom !== undefined
      && (layer.maxzoom < 0 || layer.maxzoom > 24)) {
      errors.push(`${at}: maxzoom out of range`);
    }
    if (layer.minzoom !== undefined && layer.maxzoom !== undefined
      && layer.minzoom > layer.maxzoom) {
      errors.push(`${at}: minzoom greater than maxzoom`);
    }
    if (layer.filter !== undefined && !Array.isArray(layer.filter)) {
      errors.push(`${at}: filter must be an array`);
    }
    for (const section of ['paint', 'layout']) {
      if (layer[section] !== undefined
        && (typeof layer[section] !== 'object' || Array.isArray(layer[section]))) {
        errors.push(`${at}: ${section} must be an object`);
      }
    }
  });
  const usedSources = new Set(style.layers.map((l) => l.source).filter(Boolean));
  for (const name of Object.keys(style.sources ?? {})) {
    if (!usedSources.has(name)) warnings.push(`source "${name}" is unused`);
  }
  return { valid: errors.length === 0, errors, warnings };
}

// ------------------------------------------------------------------- colors

const NAMED_COLORS = {
  black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0],
  green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0],
  orange: [255, 165, 0], purple: [128, 0, 128], gray: [128, 128, 128],
  grey: [128, 128, 128], pink: [255, 192, 203], brown: [165, 42, 42],
  cyan: [0, 255, 255], magenta: [255, 0, 255], transparent: [0, 0, 0, 0],
};

export function parseColor(input) {
  if (Array.isArray(input)) {
    const [r, g, b, a = 1] = input;
    return { r, g, b, a };
  }
  if (typeof input !== 'string') throw new TypeError(`parseColor: ${input}`);
  const text = input.trim().toLowerCase();
  if (text in NAMED_COLORS) {
    const [r, g, b, a = 1] = NAMED_COLORS[text];
    return { r, g, b, a };
  }
  let m = /^#([0-9a-f]{3,8})$/.exec(text);
  if (m) {
    const hex = m[1];
    if (hex.length === 3 || hex.length === 4) {
      const [r, g, b, a] = [...hex].map((c) => parseInt(c + c, 16));
      return { r, g, b, a: hex.length === 4 ? a / 255 : 1 };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    throw new TypeError(`parseColor: bad hex ${input}`);
  }
  m = /^rgba?\(([^)]+)\)$/.exec(text);
  if (m) {
    const parts = m[1].split(',').map((p) => Number(p.trim()));
    if (parts.length < 3 || parts.some(Number.isNaN)) {
      throw new TypeError(`parseColor: bad rgb ${input}`);
    }
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }
  m = /^hsla?\(([^)]+)\)$/.exec(text);
  if (m) {
    const parts = m[1].split(',').map((p) => parseFloat(p));
    return { ...hslToRgb(parts[0], parts[1] / 100, parts[2] / 100), a: parts[3] ?? 1 };
  }
  throw new TypeError(`parseColor: unsupported color ${input}`);
}

export function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(channel(hue + 1 / 3) * 255),
    g: Math.round(channel(hue) * 255),
    b: Math.round(channel(hue - 1 / 3) * 255),
  };
}

export function colorToCss({ r, g, b, a = 1 }) {
  const clampByte = (v) => Math.round(Math.min(255, Math.max(0, v)));
  if (a >= 1) {
    const hex = [r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0'));
    return `#${hex.join('')}`;
  }
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${a})`;
}

export function interpolateColor(a, b, t) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const mix = (x, y) => x + (y - x) * t;
  return colorToCss({
    r: mix(ca.r, cb.r), g: mix(ca.g, cb.g),
    b: mix(ca.b, cb.b), a: mix(ca.a, cb.a),
  });
}

export function isColorLike(value) {
  if (typeof value !== 'string') return false;
  try {
    parseColor(value);
    return true;
  } catch {
    return false;
  }
}

// -------------------------------------------------------------- interpolation

export function interpolationFactor(type, base, input, lower, upper) {
  if (upper === lower) return 0;
  if (type === 'exponential') {
    if (base === 1) return (input - lower) / (upper - lower);
    return (base ** (input - lower) - 1) / (base ** (upper - lower) - 1);
  }
  // linear (cubic-bezier is approximated as linear for offline preview)
  return (input - lower) / (upper - lower);
}

export function interpolateValue(lower, upper, t) {
  if (typeof lower === 'number' && typeof upper === 'number') {
    return lower + (upper - lower) * t;
  }
  if (isColorLike(lower) && isColorLike(upper)) {
    return interpolateColor(lower, upper, t);
  }
  if (Array.isArray(lower) && Array.isArray(upper)
    && lower.length === upper.length
    && lower.every((v) => typeof v === 'number')) {
    return lower.map((v, i) => v + (upper[i] - v) * t);
  }
  return t < 1 ? lower : upper;
}

/** Evaluate a legacy {stops, base} function or a plain value. */
export function evaluateStops(spec, input) {
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.stops)) return spec;
  const stops = [...spec.stops].sort((a, b) => a[0] - b[0]);
  if (!stops.length) return undefined;
  if (input <= stops[0][0]) return stops[0][1];
  if (input >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
  for (let i = 1; i < stops.length; i++) {
    if (input <= stops[i][0]) {
      const [x0, y0] = stops[i - 1];
      const [x1, y1] = stops[i];
      if (spec.type === 'interval') return y0;
      const t = interpolationFactor(
        spec.base && spec.base !== 1 ? 'exponential' : 'linear',
        spec.base ?? 1, input, x0, x1,
      );
      return interpolateValue(y0, y1, t);
    }
  }
  return stops[stops.length - 1][1];
}

// --------------------------------------------------------------- expressions

function truthy(value) {
  return Boolean(value);
}

function compare(op, a, b) {
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    default: throw new TypeError(`compare: ${op}`);
  }
}

/**
 * Evaluate a MapLibre-style expression.
 * ctx: { properties, zoom, featureType, id, vars }
 */
export function evaluateExpression(expr, ctx = {}) {
  const properties = ctx.properties ?? {};
  if (!Array.isArray(expr)) {
    if (expr && typeof expr === 'object' && Array.isArray(expr.stops)) {
      return evaluateStops(expr, ctx.zoom ?? 0);
    }
    return expr;
  }
  const [op, ...args] = expr;
  const ev = (e, innerCtx = ctx) => evaluateExpression(e, innerCtx);
  switch (op) {
    case 'literal': return args[0];
    case 'get': {
      const obj = args.length > 1 ? ev(args[1]) : properties;
      return obj?.[args[0]];
    }
    case 'has': {
      const obj = args.length > 1 ? ev(args[1]) : properties;
      return obj != null && args[0] in obj;
    }
    case 'zoom': return ctx.zoom ?? 0;
    case 'geometry-type': return ctx.featureType ?? null;
    case 'id': return ctx.id ?? null;
    case 'properties': return properties;
    case '==': case '!=': case '<': case '<=': case '>': case '>=':
      return compare(op, ev(args[0]), ev(args[1]));
    case 'all': return args.every((a) => truthy(ev(a)));
    case 'any': return args.some((a) => truthy(ev(a)));
    case '!': return !truthy(ev(args[0]));
    case 'in': {
      const needle = ev(args[0]);
      const haystack = ev(args[1]);
      if (typeof haystack === 'string') return haystack.includes(String(needle));
      if (Array.isArray(haystack)) return haystack.includes(needle);
      return false;
    }
    case 'index-of': {
      const needle = ev(args[0]);
      const haystack = ev(args[1]);
      if (typeof haystack === 'string') return haystack.indexOf(String(needle));
      if (Array.isArray(haystack)) return haystack.indexOf(needle);
      return -1;
    }
    case 'match': {
      const input = ev(args[0]);
      for (let i = 1; i + 1 < args.length; i += 2) {
        const labels = Array.isArray(args[i]) ? args[i] : [args[i]];
        if (labels.includes(input)) return ev(args[i + 1]);
      }
      return ev(args[args.length - 1]);
    }
    case 'case': {
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (truthy(ev(args[i]))) return ev(args[i + 1]);
      }
      return ev(args[args.length - 1]);
    }
    case 'step': {
      const input = ev(args[0]);
      let output = ev(args[1]);
      for (let i = 2; i + 1 < args.length; i += 2) {
        if (input >= args[i]) output = ev(args[i + 1]);
        else break;
      }
      return output;
    }
    case 'interpolate': {
      const [kind, base] = Array.isArray(args[0]) ? args[0] : ['linear'];
      const input = ev(args[1]);
      const stops = [];
      for (let i = 2; i + 1 < args.length; i += 2) {
        stops.push([args[i], ev(args[i + 1])]);
      }
      if (!stops.length) return undefined;
      if (input <= stops[0][0]) return stops[0][1];
      if (input >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
      for (let i = 1; i < stops.length; i++) {
        if (input <= stops[i][0]) {
          const t = interpolationFactor(kind, base ?? 1, input, stops[i - 1][0], stops[i][0]);
          return interpolateValue(stops[i - 1][1], stops[i][1], t);
        }
      }
      return stops[stops.length - 1][1];
    }
    case 'coalesce': {
      for (const arg of args) {
        const value = ev(arg);
        if (value !== null && value !== undefined) return value;
      }
      return null;
    }
    case 'concat': return args.map((a) => String(ev(a) ?? '')).join('');
    case 'to-string': {
      const value = ev(args[0]);
      return value === null || value === undefined ? '' : String(value);
    }
    case 'to-number': {
      for (const arg of args) {
        const value = Number(ev(arg));
        if (!Number.isNaN(value)) return value;
      }
      throw new TypeError('to-number: no convertible argument');
    }
    case 'to-boolean': return truthy(ev(args[0]));
    case 'downcase': return String(ev(args[0])).toLowerCase();
    case 'upcase': return String(ev(args[0])).toUpperCase();
    case 'length': {
      const value = ev(args[0]);
      return value?.length ?? 0;
    }
    case 'at': {
      const value = ev(args[1]);
      return Array.isArray(value) ? value[args[0]] : undefined;
    }
    case '+': return args.reduce((s, a) => s + Number(ev(a)), 0);
    case '-':
      return args.length === 1
        ? -Number(ev(args[0]))
        : Number(ev(args[0])) - Number(ev(args[1]));
    case '*': return args.reduce((s, a) => s * Number(ev(a)), 1);
    case '/': return Number(ev(args[0])) / Number(ev(args[1]));
    case '%': return Number(ev(args[0])) % Number(ev(args[1]));
    case '^': return Number(ev(args[0])) ** Number(ev(args[1]));
    case 'min': return Math.min(...args.map((a) => Number(ev(a))));
    case 'max': return Math.max(...args.map((a) => Number(ev(a))));
    case 'abs': return Math.abs(Number(ev(args[0])));
    case 'floor': return Math.floor(Number(ev(args[0])));
    case 'ceil': return Math.ceil(Number(ev(args[0])));
    case 'round': return Math.round(Number(ev(args[0])));
    case 'sqrt': return Math.sqrt(Number(ev(args[0])));
    case 'ln': return Math.log(Number(ev(args[0])));
    case 'log10': return Math.log10(Number(ev(args[0])));
    case 'let': {
      const vars = { ...(ctx.vars ?? {}) };
      for (let i = 0; i + 1 < args.length - 1; i += 2) {
        vars[args[i]] = evaluateExpression(args[i + 1], { ...ctx, vars });
      }
      return evaluateExpression(args[args.length - 1], { ...ctx, vars });
    }
    case 'var': return ctx.vars?.[args[0]];
    case 'typeof': {
      const value = ev(args[0]);
      if (value === null) return 'null';
      if (Array.isArray(value)) return 'array';
      return typeof value;
    }
    case 'format': {
      // Offline preview: concatenate the text parts, ignore styling opts.
      let out = '';
      for (let i = 0; i < args.length; i += 2) out += String(ev(args[i]) ?? '');
      return out;
    }
    default:
      throw new TypeError(`evaluateExpression: unsupported operator "${op}"`);
  }
}

export function isExpression(value) {
  return Array.isArray(value) && typeof value[0] === 'string';
}

// ------------------------------------------------------------------- filters

const LEGACY_OPS = new Set([
  '==', '!=', '<', '<=', '>', '>=', 'in', '!in', 'has', '!has',
  'all', 'any', 'none',
]);

function legacyValue(key, ctx) {
  if (key === '$type') return ctx.featureType;
  if (key === '$id') return ctx.id;
  return ctx.properties?.[key];
}

/** Evaluate a legacy filter or a boolean expression. */
export function evaluateFilter(filter, ctx = {}) {
  if (filter === undefined || filter === null) return true;
  if (!Array.isArray(filter) || !filter.length) return true;
  const [op, ...args] = filter;
  // Expression-style filters use get/has/zoom as operands; legacy filters
  // name the property directly. Distinguish by the second element.
  const isLegacy = LEGACY_OPS.has(op)
    && (args.length === 0
      || typeof args[0] === 'string'
      || ['all', 'any', 'none'].includes(op));
  if (!isLegacy) return truthy(evaluateExpression(filter, ctx));
  switch (op) {
    case 'all': return args.every((f) => evaluateFilter(f, ctx));
    case 'any': return args.some((f) => evaluateFilter(f, ctx));
    case 'none': return !args.some((f) => evaluateFilter(f, ctx));
    case 'has': return legacyValue(args[0], ctx) !== undefined;
    case '!has': return legacyValue(args[0], ctx) === undefined;
    case 'in': return args.slice(1).includes(legacyValue(args[0], ctx));
    case '!in': return !args.slice(1).includes(legacyValue(args[0], ctx));
    default: return compare(op, legacyValue(args[0], ctx), args[1]);
  }
}

// ------------------------------------------------------------ layer resolving

export function layerVisibleAtZoom(layer, zoom) {
  if (layer.layout?.visibility === 'none') return false;
  if (layer.minzoom !== undefined && zoom < layer.minzoom) return false;
  if (layer.maxzoom !== undefined && zoom >= layer.maxzoom) return false;
  return true;
}

export function layersAtZoom(style, zoom) {
  return (style.layers ?? []).filter((layer) => layerVisibleAtZoom(layer, zoom));
}

function resolveSection(section, defaults, ctx) {
  const out = { ...defaults };
  for (const [key, value] of Object.entries(section ?? {})) {
    if (isExpression(value)) out[key] = evaluateExpression(value, ctx);
    else if (value && typeof value === 'object' && Array.isArray(value.stops)) {
      // Legacy zoom function, possibly keyed by property.
      const input = value.property
        ? Number(ctx.properties?.[value.property] ?? 0)
        : ctx.zoom ?? 0;
      out[key] = evaluateStops(value, input);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Resolve a layer's paint/layout to concrete values for one feature. */
export function resolveLayer(layer, ctx = {}) {
  const zoom = ctx.zoom ?? 0;
  return {
    id: layer.id,
    type: layer.type,
    source: layer.source,
    sourceLayer: layer['source-layer'],
    visible: layerVisibleAtZoom(layer, zoom),
    paint: resolveSection(layer.paint, PAINT_DEFAULTS[layer.type] ?? {}, ctx),
    layout: resolveSection(layer.layout, LAYOUT_DEFAULTS[layer.type] ?? {}, ctx),
  };
}

export function resolveStyle(style, ctx = {}) {
  return layersAtZoom(style, ctx.zoom ?? 0).map((layer) => resolveLayer(layer, ctx));
}

/** Layers that would draw a feature with these properties at this zoom. */
export function matchingLayers(style, ctx = {}) {
  return layersAtZoom(style, ctx.zoom ?? 0).filter(
    (layer) => evaluateFilter(layer.filter, ctx),
  );
}

// --------------------------------------------------------------------- diff

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diffStyles(before, after) {
  const beforeById = new Map((before.layers ?? []).map((l) => [l.id, l]));
  const afterById = new Map((after.layers ?? []).map((l) => [l.id, l]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, layer] of afterById) {
    if (!beforeById.has(id)) added.push(id);
    else if (!deepEqual(beforeById.get(id), layer)) {
      const old = beforeById.get(id);
      const fields = [...new Set([...Object.keys(old), ...Object.keys(layer)])]
        .filter((key) => !deepEqual(old[key], layer[key]));
      changed.push({ id, fields });
    }
  }
  for (const id of beforeById.keys()) {
    if (!afterById.has(id)) removed.push(id);
  }
  const orderChanged = !deepEqual(
    (before.layers ?? []).map((l) => l.id).filter((id) => afterById.has(id)),
    (after.layers ?? []).map((l) => l.id).filter((id) => beforeById.has(id)),
  );
  const sourcesChanged = !deepEqual(before.sources ?? {}, after.sources ?? {});
  return { added, removed, changed, orderChanged, sourcesChanged };
}

/** Move a layer before another (or to the end when beforeId is null). */
export function moveLayer(style, layerId, beforeId = null) {
  const layers = [...(style.layers ?? [])];
  const index = layers.findIndex((l) => l.id === layerId);
  if (index === -1) throw new RangeError(`moveLayer: no layer ${layerId}`);
  const [layer] = layers.splice(index, 1);
  if (beforeId === null) layers.push(layer);
  else {
    const target = layers.findIndex((l) => l.id === beforeId);
    if (target === -1) throw new RangeError(`moveLayer: no layer ${beforeId}`);
    layers.splice(target, 0, layer);
  }
  return { ...style, layers };
}

export function setLayerVisibility(style, layerId, visible) {
  return {
    ...style,
    layers: (style.layers ?? []).map((layer) => (layer.id === layerId
      ? {
        ...layer,
        layout: { ...(layer.layout ?? {}), visibility: visible ? 'visible' : 'none' },
      }
      : layer)),
  };
}

/** Which source-layers an offline pack must contain for this style. */
export function requiredSourceLayers(style) {
  const required = new Map();
  for (const layer of style.layers ?? []) {
    if (!layer.source || !layer['source-layer']) continue;
    if (!required.has(layer.source)) required.set(layer.source, new Set());
    required.get(layer.source).add(layer['source-layer']);
  }
  return Object.fromEntries(
    [...required.entries()].map(([k, v]) => [k, [...v].sort()]),
  );
}

/** Zoom range a style actually draws in, for pack planning. */
export function styleZoomRange(style) {
  let min = Infinity;
  let max = -Infinity;
  for (const layer of style.layers ?? []) {
    min = Math.min(min, layer.minzoom ?? 0);
    max = Math.max(max, layer.maxzoom ?? 24);
  }
  if (!Number.isFinite(min)) return { minZoom: 0, maxZoom: 0 };
  return { minZoom: min, maxZoom: Math.min(max, 24) };
}
