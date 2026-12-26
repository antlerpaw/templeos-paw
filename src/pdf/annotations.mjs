import { PdfDict, PdfString, name, dict } from './objects.mjs';
import { rectToArray, normalizeRect } from './geometry.mjs';
import { colorArray } from './colors.mjs';
export function baseAnnotation(subtype, rect, options = {}) {
  const d = new PdfDict({
    Type: name('Annot'),
    Subtype: name(subtype),
    Rect: rectToArray(rect),
  });
  if (options.contents) d.set('Contents', new PdfString(options.contents));
  if (options.title) d.set('T', new PdfString(options.title));
  if (options.color) d.set('C', colorArray(options.color));
  if (options.border) d.set('Border', options.border);
  if (options.flags !== undefined) d.set('F', options.flags);
  if (options.opacity !== undefined) d.set('CA', options.opacity);
  if (options.pageRef) d.set('P', options.pageRef);
  return d;
}
export function linkAnnotation(rect, target, options = {}) {
  const d = baseAnnotation('Link', rect, options);
  if (options.border === undefined) d.set('Border', [0, 0, 0]);
  if (typeof target === 'string') {
    d.set('A', dict({
      S: name('URI'),
      URI: new PdfString(target),
    }));
  } else if (target && target.pageRef) {
    const fit = target.fit || 'XYZ';
    const dest = [target.pageRef, name(fit)];
    if (fit === 'XYZ') dest.push(target.x ?? null, target.y ?? null, target.zoom ?? null);
    else if (fit === 'FitH' || fit === 'FitV') dest.push(target.top ?? null);
    else if (fit === 'FitR') dest.push(...rectToArray(target.rect));
    d.set('Dest', dest);
  } else if (Array.isArray(target)) {
    d.set('Dest', target);
  } else {
    throw new TypeError('link target must be URL string or {pageRef}');
  }
  if (options.highlightMode) d.set('H', name(options.highlightMode));
  if (options.quadPoints) d.set('QuadPoints', options.quadPoints);
  return d;
}
export function textAnnotation(rect, contents, options = {}) {
  const d = baseAnnotation('Text', rect, { ...options, contents });
  d.set('Open', Boolean(options.open));
  if (options.icon) d.set('Name', name(options.icon));
  if (options.state) d.set('State', new PdfString(options.state));
  return d;
}
export function quadPointsForRect(rect) {
  const r = normalizeRect(rect);
  const x1 = r.x;
  const y1 = r.y;
  const x2 = r.x + r.width;
  const y2 = r.y + r.height;
  return [x1, y2, x2, y2, x1, y1, x2, y1];
}
export function markupAnnotation(subtype, rect, options = {}) {
  const d = baseAnnotation(subtype, rect, options);
  d.set('QuadPoints', options.quadPoints || quadPointsForRect(rect));
  return d;
}
export function highlightAnnotation(rect, options = {}) {
  return markupAnnotation('Highlight', rect, { color: '#ffff00', ...options });
}
export function underlineAnnotation(rect, options = {}) {
  return markupAnnotation('Underline', rect, options);
}
export function strikeOutAnnotation(rect, options = {}) {
  return markupAnnotation('StrikeOut', rect, options);
}
export function squigglyAnnotation(rect, options = {}) {
  return markupAnnotation('Squiggly', rect, options);
}
export function squareAnnotation(rect, options = {}) {
  const d = baseAnnotation('Square', rect, options);
  if (options.interiorColor) d.set('IC', colorArray(options.interiorColor));
  d.set('BS', dict({ W: options.lineWidth ?? 1, S: name(options.borderStyle || 'S') }));
  return d;
}
export function circleAnnotation(rect, options = {}) {
  const d = baseAnnotation('Circle', rect, options);
  if (options.interiorColor) d.set('IC', colorArray(options.interiorColor));
  d.set('BS', dict({ W: options.lineWidth ?? 1, S: name('S') }));
  return d;
}
export function lineAnnotation(x1, y1, x2, y2, options = {}) {
  const rect = {
    x: Math.min(x1, x2), y: Math.min(y1, y2),
    width: Math.abs(x2 - x1) || 1, height: Math.abs(y2 - y1) || 1,
  };
  const d = baseAnnotation('Line', rect, options);
  d.set('L', [x1, y1, x2, y2]);
  if (options.interiorColor) d.set('IC', colorArray(options.interiorColor));
  d.set('LE', [name(options.startStyle || 'None'), name(options.endStyle || 'None')]);
  return d;
}
export function freeTextAnnotation(rect, contents, options = {}) {
  const d = baseAnnotation('FreeText', rect, { ...options, contents });
  const font = options.font || 'Helvetica';
  const size = options.fontSize || 12;
  const color = options.textColor ? colorArray(options.textColor) : [0, 0, 0];
  d.set('DA', new PdfString(
    `/${options.fontResource || 'F1'} ${size} Tf ${color.join(' ')} rg`));
  d.set('Q', options.align === 'center' ? 1 : options.align === 'right' ? 2 : 0);
  d.set('FontName', name(font));
  return d;
}
export function stampAnnotation(rect, options = {}) {
  const d = baseAnnotation('Stamp', rect, options);
  d.set('Name', name(options.stampName || 'Approved'));
  return d;
}
export function caretAnnotation(rect, options = {}) {
  const d = baseAnnotation('Caret', rect, options);
  d.set('Sy', name(options.symbol || 'P'));
  return d;
}
export function inkAnnotation(strokes, options = {}) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const inkList = strokes.map((stroke) => {
    const flat = [];
    for (const p of stroke) {
      flat.push(p.x, p.y);
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return flat;
  });
  const rect = { x: minX, y: minY, width: maxX - minX || 1, height: maxY - minY || 1 };
  const d = baseAnnotation('Ink', rect, options);
  d.set('InkList', inkList);
  d.set('BS', dict({ W: options.lineWidth ?? 1, S: name('S') }));
  return d;
}
export function describeAnnotation(annotDict, resolve) {
  const get = (k) => {
    let v = annotDict.get(k);
    if (resolve && v && v.type === 'ref') v = resolve(v);
    return v;
  };
  const subtype = get('Subtype');
  const rectArr = get('Rect');
  const contents = get('Contents');
  const action = get('A');
  const out = {
    subtype: subtype ? subtype.value : undefined,
    rect: Array.isArray(rectArr) ? normalizeRect(rectArr) : undefined,
    contents: contents && contents.value !== undefined ? contents.value : undefined,
  };
  if (action && action.get) {
    const uri = action.get('URI');
    const s = action.get('S');
    out.action = s ? s.value : undefined;
    if (uri) out.uri = uri.value;
  }
  const dest = get('Dest');
  if (dest) out.dest = dest;
  const quad = get('QuadPoints');
  if (quad) out.quadPoints = quad;
  const title = get('T');
  if (title) out.title = title.value;
  return out;
}
export const ANNOTATION_FLAGS = Object.freeze({
  invisible: 1, hidden: 2, print: 4, noZoom: 8, noRotate: 16,
  noView: 32, readOnly: 64, locked: 128, toggleNoView: 256,
});
export function annotationFlags(names) {
  let flags = 0;
  for (const n of names) {
    if (!(n in ANNOTATION_FLAGS)) throw new RangeError(`unknown annot flag ${n}`);
    flags |= ANNOTATION_FLAGS[n];
  }
  return flags;
}
