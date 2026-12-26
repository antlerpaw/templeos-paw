export const UNDERLINE_NONE = 0;
export const UNDERLINE_SINGLE = 1;
export const UNDERLINE_DOUBLE = 2;
export const UNDERLINE_CURLY = 3;
export const UNDERLINE_DOTTED = 4;
export const UNDERLINE_DASHED = 5;
export const UNDERLINE_STYLE_NAMES = Object.freeze([
  "none",
  "single",
  "double",
  "curly",
  "dotted",
  "dashed",
]);
export const ANSI_COLOR_NAMES = Object.freeze([
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
]);
const BASE16_RGB = Object.freeze([
  [0, 0, 0],
  [205, 0, 0],
  [0, 205, 0],
  [205, 205, 0],
  [0, 0, 238],
  [205, 0, 205],
  [0, 205, 205],
  [229, 229, 229],
  [127, 127, 127],
  [255, 0, 0],
  [0, 255, 0],
  [255, 255, 0],
  [92, 92, 255],
  [255, 0, 255],
  [0, 255, 255],
  [255, 255, 255],
]);
const CUBE_STEPS = Object.freeze([0, 95, 135, 175, 215, 255]);
export function clampByte(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 255) return 255;
  return Math.round(n);
}
export function clampIndex256(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 255) return 255;
  return Math.floor(n);
}
export function indexedColor(index) {
  return { type: "indexed", index: clampIndex256(index) };
}
export function rgbColor(r, g, b) {
  return { type: "rgb", r: clampByte(r), g: clampByte(g), b: clampByte(b) };
}
export function isColor(value) {
  if (value === null || value === undefined) return false;
  if (value.type === "indexed") return Number.isInteger(value.index);
  if (value.type === "rgb") {
    return [value.r, value.g, value.b].every((v) => Number.isInteger(v));
  }
  return false;
}
export function cloneColor(color) {
  if (!color) return null;
  if (color.type === "indexed") return indexedColor(color.index);
  return rgbColor(color.r, color.g, color.b);
}
export function colorsEqual(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (a.type !== b.type) return false;
  if (a.type === "indexed") return a.index === b.index;
  return a.r === b.r && a.g === b.g && a.b === b.b;
}
export function indexedToRgb(index) {
  const i = clampIndex256(index);
  if (i < 16) {
    const [r, g, b] = BASE16_RGB[i];
    return { r, g, b };
  }
  if (i < 232) {
    const n = i - 16;
    const r = CUBE_STEPS[Math.floor(n / 36)];
    const g = CUBE_STEPS[Math.floor((n % 36) / 6)];
    const b = CUBE_STEPS[n % 6];
    return { r, g, b };
  }
  const v = 8 + (i - 232) * 10;
  return { r: v, g: v, b: v };
}
function nearestCubeStep(value) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < CUBE_STEPS.length; i++) {
    const d = Math.abs(CUBE_STEPS[i] - value);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}
export function rgbToIndexed(r, g, b) {
  const rr = clampByte(r);
  const gg = clampByte(g);
  const bb = clampByte(b);
  if (rr === gg && gg === bb) {
    if (rr < 8) return 16;
    if (rr > 248) return 231;
    return 232 + Math.round(((rr - 8) / 247) * 23);
  }
  const ri = nearestCubeStep(rr);
  const gi = nearestCubeStep(gg);
  const bi = nearestCubeStep(bb);
  return 16 + 36 * ri + 6 * gi + bi;
}
export function colorToRgb(color, fallback = null) {
  if (!color) return fallback;
  if (color.type === "rgb") return { r: color.r, g: color.g, b: color.b };
  return indexedToRgb(color.index);
}
export function colorToCss(color) {
  if (!color) return null;
  const { r, g, b } = colorToRgb(color);
  return `rgb(${r},${g},${b})`;
}
export function colorToHex(color) {
  if (!color) return null;
  const { r, g, b } = colorToRgb(color);
  const part = (v) => clampByte(v).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}
export function parseHexColor(text) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  let m = /^#?([0-9a-fA-F]{6})$/.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return rgbColor((n >> 16) & 255, (n >> 8) & 255, n & 255);
  }
  m = /^#?([0-9a-fA-F]{3})$/.exec(s);
  if (m) {
    const [r, g, b] = [...m[1]].map((c) => parseInt(c + c, 16));
    return rgbColor(r, g, b);
  }
  m = /^rgb:([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})$/.exec(s);
  if (m) {
    const scale = (hex) => {
      const max = (1 << (hex.length * 4)) - 1;
      return Math.round((parseInt(hex, 16) / max) * 255);
    };
    return rgbColor(scale(m[1]), scale(m[2]), scale(m[3]));
  }
  const named = ANSI_COLOR_NAMES.indexOf(s);
  if (named >= 0) return indexedColor(named);
  return null;
}
export function formatOscColor(color) {
  if (!color) return null;
  const { r, g, b } = colorToRgb(color);
  const part = (v) => clampByte(v).toString(16).padStart(2, "0");
  return `rgb:${part(r)}/${part(g)}/${part(b)}`;
}
export function defaultAttrs() {
  return {
    fg: null,
    bg: null,
    underlineColor: null,
    bold: false,
    dim: false,
    italic: false,
    underline: UNDERLINE_NONE,
    blink: false,
    rapidBlink: false,
    reverse: false,
    invisible: false,
    strikethrough: false,
    fraktur: false,
    doubleUnderline: false,
    framed: false,
    encircled: false,
    overlined: false,
    superscript: false,
    subscript: false,
    protected: false,
    hyperlink: null,
  };
}
export function cloneAttrs(attrs) {
  const base = defaultAttrs();
  if (!attrs) return base;
  for (const key of Object.keys(base)) {
    if (key === "fg" || key === "bg" || key === "underlineColor") {
      base[key] = cloneColor(attrs[key]);
    } else if (key === "hyperlink") {
      base[key] = attrs[key] ? { ...attrs[key] } : null;
    } else if (attrs[key] !== undefined) {
      base[key] = attrs[key];
    }
  }
  return base;
}
export function attrsEqual(a, b) {
  const x = a ?? defaultAttrs();
  const y = b ?? defaultAttrs();
  if (!colorsEqual(x.fg, y.fg)) return false;
  if (!colorsEqual(x.bg, y.bg)) return false;
  if (!colorsEqual(x.underlineColor, y.underlineColor)) return false;
  const flags = [
    "bold",
    "dim",
    "italic",
    "underline",
    "blink",
    "rapidBlink",
    "reverse",
    "invisible",
    "strikethrough",
    "fraktur",
    "framed",
    "encircled",
    "overlined",
    "superscript",
    "subscript",
    "protected",
  ];
  for (const flag of flags) {
    if ((x[flag] ?? false) !== (y[flag] ?? false)) return false;
  }
  const hx = x.hyperlink ? `${x.hyperlink.id ?? ""}\0${x.hyperlink.uri ?? ""}` : "";
  const hy = y.hyperlink ? `${y.hyperlink.id ?? ""}\0${y.hyperlink.uri ?? ""}` : "";
  return hx === hy;
}
export function isDefaultAttrs(attrs) {
  return attrsEqual(attrs, defaultAttrs());
}
function flattenParams(params) {
  const out = [];
  for (const p of params ?? []) {
    if (Array.isArray(p)) {
      for (const sub of p) out.push(sub);
    } else {
      out.push(p);
    }
  }
  return out;
}
export function parseExtendedColor(params, start) {
  const flat = params;
  const mode = flat[start + 1];
  if (mode === 5) {
    const index = flat[start + 2];
    if (index === null || index === undefined) return { color: null, consumed: 2 };
    return { color: indexedColor(index), consumed: 3 };
  }
  if (mode === 2) {
    let offset = start + 2;
    const maybeColorspace = flat[offset];
    const remaining = flat.length - offset;
    if (remaining >= 4 && (maybeColorspace === null || maybeColorspace === 0)) {
      offset += 1;
    }
    const r = flat[offset];
    const g = flat[offset + 1];
    const b = flat[offset + 2];
    if (r === undefined || g === undefined || b === undefined) {
      return { color: null, consumed: flat.length - start };
    }
    return {
      color: rgbColor(r ?? 0, g ?? 0, b ?? 0),
      consumed: offset + 3 - start,
    };
  }
  return { color: null, consumed: 1 };
}
export function applySgr(attrs, params) {
  const target = attrs ?? defaultAttrs();
  let list = params && params.length > 0 ? params : [0];
  if (list.length === 1 && list[0] === null) list = [0];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (Array.isArray(raw)) {
      i += applyColonSgr(target, raw);
      continue;
    }
    const code = raw === null || raw === undefined ? 0 : raw;
    switch (code) {
      case 0:
        Object.assign(target, defaultAttrs());
        break;
      case 1:
        target.bold = true;
        target.dim = false;
        break;
      case 2:
        target.dim = true;
        target.bold = false;
        break;
      case 3:
        target.italic = true;
        break;
      case 4:
        target.underline = UNDERLINE_SINGLE;
        break;
      case 5:
        target.blink = true;
        target.rapidBlink = false;
        break;
      case 6:
        target.blink = true;
        target.rapidBlink = true;
        break;
      case 7:
        target.reverse = true;
        break;
      case 8:
        target.invisible = true;
        break;
      case 9:
        target.strikethrough = true;
        break;
      case 20:
        target.fraktur = true;
        break;
      case 21:
        target.underline = UNDERLINE_DOUBLE;
        target.bold = false;
        break;
      case 22:
        target.bold = false;
        target.dim = false;
        break;
      case 23:
        target.italic = false;
        target.fraktur = false;
        break;
      case 24:
        target.underline = UNDERLINE_NONE;
        break;
      case 25:
        target.blink = false;
        target.rapidBlink = false;
        break;
      case 27:
        target.reverse = false;
        break;
      case 28:
        target.invisible = false;
        break;
      case 29:
        target.strikethrough = false;
        break;
      case 38: {
        const parsed = parseExtendedColor(list, i);
        if (parsed.color) target.fg = parsed.color;
        i += parsed.consumed - 1;
        break;
      }
      case 39:
        target.fg = null;
        break;
      case 48: {
        const parsed = parseExtendedColor(list, i);
        if (parsed.color) target.bg = parsed.color;
        i += parsed.consumed - 1;
        break;
      }
      case 49:
        target.bg = null;
        break;
      case 51:
        target.framed = true;
        break;
      case 52:
        target.encircled = true;
        break;
      case 53:
        target.overlined = true;
        break;
      case 54:
        target.framed = false;
        target.encircled = false;
        break;
      case 55:
        target.overlined = false;
        break;
      case 58: {
        const parsed = parseExtendedColor(list, i);
        if (parsed.color) target.underlineColor = parsed.color;
        i += parsed.consumed - 1;
        break;
      }
      case 59:
        target.underlineColor = null;
        break;
      case 73:
        target.superscript = true;
        target.subscript = false;
        break;
      case 74:
        target.subscript = true;
        target.superscript = false;
        break;
      case 75:
        target.superscript = false;
        target.subscript = false;
        break;
      default:
        if (code >= 30 && code <= 37) target.fg = indexedColor(code - 30);
        else if (code >= 40 && code <= 47) target.bg = indexedColor(code - 40);
        else if (code >= 90 && code <= 97) target.fg = indexedColor(code - 90 + 8);
        else if (code >= 100 && code <= 107) target.bg = indexedColor(code - 100 + 8);
        break;
    }
  }
  return target;
}
function applyColonSgr(target, group) {
  if (!group || group.length === 0) return 0;
  const head = group[0];
  if (head === 4) {
    const style = group[1] ?? UNDERLINE_SINGLE;
    target.underline = Math.max(0, Math.min(5, style));
    return 0;
  }
  if (head === 38 || head === 48 || head === 58) {
    const parsed = parseExtendedColor(group, 0);
    if (parsed.color) {
      if (head === 38) target.fg = parsed.color;
      else if (head === 48) target.bg = parsed.color;
      else target.underlineColor = parsed.color;
    }
    return 0;
  }
  applySgr(target, flattenParams([group]));
  return 0;
}
export function attrsToSgrParams(attrs) {
  const a = attrs ?? defaultAttrs();
  if (isDefaultAttrs(a)) return [0];
  const params = [0];
  if (a.bold) params.push(1);
  if (a.dim) params.push(2);
  if (a.italic) params.push(3);
  if (a.underline === UNDERLINE_SINGLE) params.push(4);
  else if (a.underline === UNDERLINE_DOUBLE) params.push(21);
  else if (a.underline > UNDERLINE_NONE) params.push(`4:${a.underline}`);
  if (a.blink) params.push(a.rapidBlink ? 6 : 5);
  if (a.reverse) params.push(7);
  if (a.invisible) params.push(8);
  if (a.strikethrough) params.push(9);
  if (a.fraktur) params.push(20);
  if (a.framed) params.push(51);
  if (a.encircled) params.push(52);
  if (a.overlined) params.push(53);
  if (a.superscript) params.push(73);
  if (a.subscript) params.push(74);
  pushColorParams(params, a.fg, 38, 30, 90);
  pushColorParams(params, a.bg, 48, 40, 100);
  if (a.underlineColor) pushColorParams(params, a.underlineColor, 58, null, null);
  return params;
}
function pushColorParams(params, color, extended, base, brightBase) {
  if (!color) return;
  if (color.type === "rgb") {
    params.push(extended, 2, color.r, color.g, color.b);
    return;
  }
  const idx = color.index;
  if (base !== null && idx < 8) params.push(base + idx);
  else if (brightBase !== null && idx >= 8 && idx < 16) params.push(brightBase + idx - 8);
  else params.push(extended, 5, idx);
}
export function attrsToSgrSequence(attrs) {
  return `\x1b[${attrsToSgrParams(attrs).join(";")}m`;
}
export function blankCell(attrs = null) {
  return { ch: " ", width: 1, attrs: cloneAttrs(attrs), dirty: true };
}
export function makeCell(ch, width, attrs) {
  return { ch, width, attrs: cloneAttrs(attrs), dirty: true };
}
export function cloneCell(cell) {
  if (!cell) return blankCell();
  return {
    ch: cell.ch,
    width: cell.width,
    attrs: cloneAttrs(cell.attrs),
    dirty: cell.dirty ?? false,
  };
}
export function cellsEqual(a, b) {
  if (!a || !b) return a === b;
  return a.ch === b.ch && a.width === b.width && attrsEqual(a.attrs, b.attrs);
}
export function cellIsBlank(cell) {
  return !cell || (cell.ch === " " && cell.width === 1 && isDefaultAttrs(cell.attrs));
}
export function serializeAttrs(attrs) {
  const a = cloneAttrs(attrs);
  return {
    ...a,
    fg: cloneColor(a.fg),
    bg: cloneColor(a.bg),
    underlineColor: cloneColor(a.underlineColor),
  };
}
export function deserializeAttrs(data) {
  if (!data || typeof data !== "object") return defaultAttrs();
  const a = defaultAttrs();
  for (const key of Object.keys(a)) {
    if (data[key] !== undefined) a[key] = data[key];
  }
  a.fg = isColor(data.fg) ? cloneColor(data.fg) : null;
  a.bg = isColor(data.bg) ? cloneColor(data.bg) : null;
  a.underlineColor = isColor(data.underlineColor) ? cloneColor(data.underlineColor) : null;
  return a;
}
export function serializeCell(cell) {
  return { ch: cell.ch, width: cell.width, attrs: serializeAttrs(cell.attrs) };
}
export function deserializeCell(data) {
  if (!data || typeof data !== "object") return blankCell();
  return {
    ch: typeof data.ch === "string" && data.ch.length > 0 ? data.ch : " ",
    width: [0, 1, 2].includes(data.width) ? data.width : 1,
    attrs: deserializeAttrs(data.attrs),
    dirty: true,
  };
}
const WIDE_RANGES = Object.freeze([
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x16fe0, 0x16fe4],
  [0x17000, 0x187f7],
  [0x18800, 0x18cd5],
  [0x1b000, 0x1b152],
  [0x1b164, 0x1b167],
  [0x1b170, 0x1b2fb],
  [0x1f004, 0x1f004],
  [0x1f0cf, 0x1f0cf],
  [0x1f18e, 0x1f18e],
  [0x1f191, 0x1f19a],
  [0x1f200, 0x1f320],
  [0x1f32d, 0x1f335],
  [0x1f337, 0x1f37c],
  [0x1f37e, 0x1f393],
  [0x1f3a0, 0x1f3ca],
  [0x1f3cf, 0x1f3d3],
  [0x1f3e0, 0x1f3f0],
  [0x1f3f4, 0x1f3f4],
  [0x1f3f8, 0x1f43e],
  [0x1f440, 0x1f440],
  [0x1f442, 0x1f4fc],
  [0x1f4ff, 0x1f53d],
  [0x1f54b, 0x1f54e],
  [0x1f550, 0x1f567],
  [0x1f57a, 0x1f595],
  [0x1f5a4, 0x1f64f],
  [0x1f680, 0x1f6c5],
  [0x1f6cc, 0x1f6cc],
  [0x1f6d0, 0x1f6d2],
  [0x1f6d5, 0x1f6d7],
  [0x1f6dc, 0x1f6df],
  [0x1f6eb, 0x1f6ec],
  [0x1f6f4, 0x1f6fc],
  [0x1f7e0, 0x1f7eb],
  [0x1f7f0, 0x1f7f0],
  [0x1f90c, 0x1f93a],
  [0x1f93c, 0x1f945],
  [0x1f947, 0x1f9ff],
  [0x1fa70, 0x1fa74],
  [0x1fa78, 0x1fa7c],
  [0x1fa80, 0x1fa86],
  [0x1fa90, 0x1faac],
  [0x1fab0, 0x1faba],
  [0x1fac0, 0x1fac5],
  [0x1fad0, 0x1fad9],
  [0x1fae0, 0x1fae7],
  [0x1faf0, 0x1faf6],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
]);
const ZERO_WIDTH_RANGES = Object.freeze([
  [0x0300, 0x036f],
  [0x0483, 0x0489],
  [0x0591, 0x05bd],
  [0x05bf, 0x05bf],
  [0x05c1, 0x05c2],
  [0x05c4, 0x05c7],
  [0x0610, 0x061a],
  [0x064b, 0x065f],
  [0x0670, 0x0670],
  [0x06d6, 0x06dc],
  [0x06df, 0x06e4],
  [0x06e7, 0x06e8],
  [0x06ea, 0x06ed],
  [0x0711, 0x0711],
  [0x0730, 0x074a],
  [0x07a6, 0x07b0],
  [0x07eb, 0x07f3],
  [0x0816, 0x0819],
  [0x081b, 0x0823],
  [0x0825, 0x0827],
  [0x0829, 0x082d],
  [0x0859, 0x085b],
  [0x08d3, 0x0902],
  [0x093a, 0x093c],
  [0x0941, 0x0948],
  [0x094d, 0x094d],
  [0x0951, 0x0957],
  [0x0962, 0x0963],
  [0x0981, 0x0981],
  [0x09bc, 0x09bc],
  [0x09c1, 0x09c4],
  [0x09cd, 0x09cd],
  [0x09e2, 0x09e3],
  [0x0a01, 0x0a02],
  [0x0a3c, 0x0a3c],
  [0x0a41, 0x0a42],
  [0x0a47, 0x0a48],
  [0x0a4b, 0x0a4d],
  [0x0a51, 0x0a51],
  [0x0a70, 0x0a71],
  [0x0a75, 0x0a75],
  [0x0a81, 0x0a82],
  [0x0abc, 0x0abc],
  [0x0ac1, 0x0ac5],
  [0x0ac7, 0x0ac8],
  [0x0acd, 0x0acd],
  [0x0ae2, 0x0ae3],
  [0x0b01, 0x0b01],
  [0x0b3c, 0x0b3c],
  [0x0b3f, 0x0b3f],
  [0x0b41, 0x0b44],
  [0x0b4d, 0x0b4d],
  [0x0b56, 0x0b56],
  [0x0b62, 0x0b63],
  [0x0b82, 0x0b82],
  [0x0bc0, 0x0bc0],
  [0x0bcd, 0x0bcd],
  [0x0c3e, 0x0c40],
  [0x0c46, 0x0c48],
  [0x0c4a, 0x0c4d],
  [0x0c55, 0x0c56],
  [0x0c62, 0x0c63],
  [0x0c81, 0x0c81],
  [0x0cbc, 0x0cbc],
  [0x0cbf, 0x0cbf],
  [0x0cc6, 0x0cc6],
  [0x0ccc, 0x0ccd],
  [0x0ce2, 0x0ce3],
  [0x0d41, 0x0d44],
  [0x0d4d, 0x0d4d],
  [0x0d62, 0x0d63],
  [0x0dca, 0x0dca],
  [0x0dd2, 0x0dd4],
  [0x0dd6, 0x0dd6],
  [0x0e31, 0x0e31],
  [0x0e34, 0x0e3a],
  [0x0e47, 0x0e4e],
  [0x0eb1, 0x0eb1],
  [0x0eb4, 0x0eb9],
  [0x0ebb, 0x0ebc],
  [0x0ec8, 0x0ecd],
  [0x0f18, 0x0f19],
  [0x0f35, 0x0f35],
  [0x0f37, 0x0f37],
  [0x0f39, 0x0f39],
  [0x0f71, 0x0f7e],
  [0x0f80, 0x0f84],
  [0x0f86, 0x0f87],
  [0x0f8d, 0x0f97],
  [0x0f99, 0x0fbc],
  [0x0fbe, 0x0fc5],
  [0x0fc7, 0x0fcc],
  [0x0fce, 0x0fcf],
  [0x0fd3, 0x0fd4],
  [0x0fd9, 0x0fda],
  [0x0fe0, 0x0fe0],
  [0x0fe2, 0x0fe2],
  [0x0fe4, 0x0fe4],
  [0x0fe7, 0x0fe7],
  [0x0fe9, 0x0fea],
  [0x0fed, 0x0fee],
  [0x0ff0, 0x0ff0],
  [0x0ff2, 0x0ff4],
  [0x0ff7, 0x0ff8],
  [0x0ffb, 0x0ffb],
  [0x101fd, 0x101fd],
  [0x102e0, 0x102e0],
  [0x10376, 0x1037a],
  [0x10a01, 0x10a03],
  [0x10a05, 0x10a06],
  [0x10a0c, 0x10a0f],
  [0x10a38, 0x10a3a],
  [0x10a3f, 0x10a3f],
  [0x10ae5, 0x10ae6],
  [0x11001, 0x11001],
  [0x11038, 0x11046],
  [0x11070, 0x11070],
  [0x11073, 0x11073],
  [0x1107f, 0x11081],
  [0x110b3, 0x110b6],
  [0x110b9, 0x110ba],
  [0x11100, 0x11102],
  [0x11127, 0x1112b],
  [0x1112d, 0x11134],
  [0x11173, 0x11173],
  [0x11180, 0x11181],
  [0x111b6, 0x111be],
  [0x111ca, 0x111cc],
  [0x1122f, 0x11231],
  [0x11234, 0x11234],
  [0x11236, 0x11237],
  [0x112df, 0x112df],
  [0x112e3, 0x112ea],
  [0x11300, 0x11301],
  [0x1133c, 0x1133c],
  [0x11340, 0x11340],
  [0x11366, 0x1136c],
  [0x11370, 0x11374],
  [0x11438, 0x1143f],
  [0x11442, 0x11444],
  [0x11446, 0x11446],
  [0x114b3, 0x114b8],
  [0x114ba, 0x114ba],
  [0x114bf, 0x114c0],
  [0x114c2, 0x114c3],
  [0x115b2, 0x115b5],
  [0x115bc, 0x115bd],
  [0x115bf, 0x115c0],
  [0x115dc, 0x115dd],
  [0x11633, 0x1163a],
  [0x1163d, 0x1163d],
  [0x1163f, 0x11640],
  [0x116ab, 0x116ab],
  [0x116ad, 0x116ad],
  [0x116b0, 0x116b5],
  [0x116b7, 0x116b7],
  [0x1171d, 0x1171f],
  [0x11722, 0x11725],
  [0x11727, 0x1172b],
  [0x11c30, 0x11c36],
  [0x11c38, 0x11c3d],
  [0x11c3f, 0x11c3f],
  [0x11c92, 0x11ca7],
  [0x11caa, 0x11cb0],
  [0x11cb2, 0x11cb3],
  [0x11cb5, 0x11cb6],
  [0x16af0, 0x16af4],
  [0x16b30, 0x16b36],
  [0x16f4f, 0x16f4f],
  [0x16f8f, 0x16f92],
  [0x16fe4, 0x16fe4],
  [0x1bc9d, 0x1bc9e],
  [0x1bca0, 0x1bca3],
  [0x1d167, 0x1d169],
  [0x1d173, 0x1d182],
  [0x1d185, 0x1d18b],
  [0x1d1aa, 0x1d1ad],
  [0x1d242, 0x1d244],
  [0x1da00, 0x1da36],
  [0x1da3b, 0x1da6c],
  [0x1da75, 0x1da75],
  [0x1da84, 0x1da84],
  [0x1da9b, 0x1da9f],
  [0x1daa1, 0x1daaf],
  [0x1e000, 0x1e006],
  [0x1e008, 0x1e018],
  [0x1e01b, 0x1e021],
  [0x1e023, 0x1e024],
  [0x1e026, 0x1e02a],
  [0x1e8d0, 0x1e8d6],
  [0x1e944, 0x1e94a],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0x20d0, 0x20f0],
  [0x2cef, 0x2cf1],
  [0x2d7f, 0x2d7f],
  [0x2de0, 0x2dff],
  [0x302a, 0x302d],
  [0x3099, 0x309a],
  [0xa66f, 0xa672],
  [0xa674, 0xa67d],
  [0xa69e, 0xa69f],
  [0xa6f0, 0xa6f1],
  [0xa802, 0xa802],
  [0xa806, 0xa806],
  [0xa80b, 0xa80b],
  [0xa825, 0xa826],
  [0xa8c4, 0xa8c4],
  [0xa8e0, 0xa8f1],
  [0xa926, 0xa92d],
  [0xa947, 0xa951],
  [0xa980, 0xa982],
  [0xa9b3, 0xa9b3],
  [0xa9b6, 0xa9b9],
  [0xa9bc, 0xa9bc],
  [0xa9e5, 0xa9e5],
  [0xaa29, 0xaa2e],
  [0xaa31, 0xaa32],
  [0xaa35, 0xaa36],
  [0xaa43, 0xaa43],
  [0xaa4c, 0xaa4c],
  [0xaa7c, 0xaa7c],
  [0xaab0, 0xaab0],
  [0xaab2, 0xaab4],
  [0xaab7, 0xaab8],
  [0xaabe, 0xaabf],
  [0xaac1, 0xaac1],
  [0xaaec, 0xaaed],
  [0xaaf6, 0xaaf6],
  [0xabe5, 0xabe5],
  [0xabe8, 0xabe8],
  [0xabed, 0xabed],
  [0xfb1e, 0xfb1e],
  [0xfe00, 0xfe0f],
  [0xfe20, 0xfe2f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
  [0x101fd, 0x101fd],
  [0xe0100, 0xe01ef],
]);
function inRanges(code, ranges) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = ranges[mid];
    if (code < start) hi = mid - 1;
    else if (code > end) lo = mid + 1;
    else return true;
  }
  return false;
}
export function charWidth(ch) {
  if (!ch) return 0;
  const code = ch.codePointAt(0);
  if (code === 0) return 0;
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
  if (code === 0x00ad) return 1;
  if (inRanges(code, ZERO_WIDTH_RANGES)) return 0;
  if (inRanges(code, WIDE_RANGES)) return 2;
  return 1;
}
export function stringWidth(text) {
  let width = 0;
  for (const ch of String(text ?? "")) width += charWidth(ch);
  return width;
}
export function truncateToWidth(text, maxWidth) {
  let width = 0;
  let out = "";
  for (const ch of String(text ?? "")) {
    const w = charWidth(ch);
    if (width + w > maxWidth) break;
    width += w;
    out += ch;
  }
  return out;
}
export function padToWidth(text, width, padChar = " ") {
  const current = stringWidth(text);
  if (current >= width) return truncateToWidth(text, width);
  return String(text) + padChar.repeat(width - current);
}
export const DEC_SPECIAL_GRAPHICS = Object.freeze({
  "`": "◆",
  a: "▒",
  b: "␉",
  c: "␌",
  d: "␍",
  e: "␊",
  f: "°",
  g: "±",
  h: "␤",
  i: "␋",
  j: "┘",
  k: "┐",
  l: "┌",
  m: "└",
  n: "┼",
  o: "⎺",
  p: "⎻",
  q: "─",
  r: "⎼",
  s: "⎽",
  t: "├",
  u: "┤",
  v: "┴",
  w: "┬",
  x: "│",
  y: "≤",
  z: "≥",
  "{": "π",
  "|": "≠",
  "}": "£",
  "~": "·",
  _: " ",
});
export function translateCharsetChar(ch, charset) {
  if (charset === "0") return DEC_SPECIAL_GRAPHICS[ch] ?? ch;
  if (charset === "A" && ch === "#") return "£";
  return ch;
}
