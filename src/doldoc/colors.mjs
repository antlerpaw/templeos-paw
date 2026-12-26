// TempleOS 16-colour palette and text-style value objects for DolDoc.
// Colour names follow the classic TempleOS / DolDoc spelling (LTGRAY, DK...),
// with a few friendly aliases accepted on input and normalised on output.

export const PALETTE = Object.freeze([
  Object.freeze({ name: 'BLACK',    index: 0,  hex: '#000000', rgb: [0, 0, 0] }),
  Object.freeze({ name: 'BLUE',     index: 1,  hex: '#0000aa', rgb: [0, 0, 170] }),
  Object.freeze({ name: 'GREEN',    index: 2,  hex: '#00aa00', rgb: [0, 170, 0] }),
  Object.freeze({ name: 'CYAN',     index: 3,  hex: '#00aaaa', rgb: [0, 170, 170] }),
  Object.freeze({ name: 'RED',      index: 4,  hex: '#aa0000', rgb: [170, 0, 0] }),
  Object.freeze({ name: 'PURPLE',   index: 5,  hex: '#aa00aa', rgb: [170, 0, 170] }),
  Object.freeze({ name: 'BROWN',    index: 6,  hex: '#aa5500', rgb: [170, 85, 0] }),
  Object.freeze({ name: 'LTGRAY',   index: 7,  hex: '#aaaaaa', rgb: [170, 170, 170] }),
  Object.freeze({ name: 'DKGRAY',   index: 8,  hex: '#555555', rgb: [85, 85, 85] }),
  Object.freeze({ name: 'LTBLUE',   index: 9,  hex: '#5555ff', rgb: [85, 85, 255] }),
  Object.freeze({ name: 'LTGREEN',  index: 10, hex: '#55ff55', rgb: [85, 255, 85] }),
  Object.freeze({ name: 'LTCYAN',   index: 11, hex: '#55ffff', rgb: [85, 255, 255] }),
  Object.freeze({ name: 'LTRED',    index: 12, hex: '#ff5555', rgb: [255, 85, 85] }),
  Object.freeze({ name: 'LTPURPLE', index: 13, hex: '#ff55ff', rgb: [255, 85, 255] }),
  Object.freeze({ name: 'YELLOW',   index: 14, hex: '#ffff55', rgb: [255, 255, 85] }),
  Object.freeze({ name: 'WHITE',    index: 15, hex: '#ffffff', rgb: [255, 255, 255] }),
]);

const ALIASES = Object.freeze({
  GREY: 'LTGRAY',
  GRAY: 'LTGRAY',
  LIGHTGRAY: 'LTGRAY',
  LIGHTGREY: 'LTGRAY',
  DARKGRAY: 'DKGRAY',
  DARKGREY: 'DKGRAY',
  MAGENTA: 'PURPLE',
  LTMAGENTA: 'LTPURPLE',
  LIGHTMAGENTA: 'LTPURPLE',
  LIGHTBLUE: 'LTBLUE',
  LIGHTGREEN: 'LTGREEN',
  LIGHTCYAN: 'LTCYAN',
  LIGHTRED: 'LTRED',
  LIGHTPURPLE: 'LTPURPLE',
  ORANGE: 'BROWN',
  PINK: 'LTPURPLE',
});

const BY_NAME = new Map(PALETTE.map((c) => [c.name, c]));

/** Normalise any accepted colour spelling to a canonical palette name, or null. */
export function parseColor(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 15) return null;
    return PALETTE[value].name;
  }
  const raw = String(value).trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (raw === '' || raw === 'DEFAULT' || raw === 'NONE' || raw === 'RESET') return null;
  if (/^\d+$/.test(raw)) return parseColor(Number(raw));
  if (BY_NAME.has(raw)) return raw;
  if (Object.hasOwn(ALIASES, raw)) return ALIASES[raw];
  return null;
}

export function isColorName(value) {
  return parseColor(value) !== null;
}

export function colorByName(name) {
  const canonical = parseColor(name);
  return canonical ? BY_NAME.get(canonical) : null;
}

export function colorByIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index >= PALETTE.length) return null;
  return PALETTE[index];
}

export function colorIndex(name) {
  const c = colorByName(name);
  return c ? c.index : -1;
}

export function colorHex(name, fallback = null) {
  const c = colorByName(name);
  return c ? c.hex : fallback;
}

// TempleOS palette order (blue, green, cyan, red...) differs from ANSI
// order (red, green, yellow, blue...); map palette slot -> ANSI slot.
const ANSI_SLOT = Object.freeze([0, 4, 2, 6, 1, 5, 3, 7]);

/** ANSI SGR parameter for a foreground colour (bright colours use 9x). */
export function ansiFgCode(name) {
  const idx = colorIndex(name);
  if (idx < 0) return null;
  return (idx < 8 ? 30 : 90) + ANSI_SLOT[idx % 8];
}

export function ansiBgCode(name) {
  const idx = colorIndex(name);
  if (idx < 0) return null;
  return (idx < 8 ? 40 : 100) + ANSI_SLOT[idx % 8];
}

/** A text style. fg/bg are canonical colour names or null (= terminal default). */
export const DEFAULT_STYLE = Object.freeze({
  fg: null,
  bg: null,
  bold: false,
  italic: false,
  underline: false,
  highlight: false,
  blink: false,
  reverse: false,
  strike: false,
});

export function makeStyle(partial = {}) {
  const style = { ...DEFAULT_STYLE };
  if (partial.fg !== undefined) style.fg = parseColor(partial.fg);
  if (partial.bg !== undefined) style.bg = parseColor(partial.bg);
  for (const key of ['bold', 'italic', 'underline', 'highlight', 'blink', 'reverse', 'strike']) {
    if (partial[key] !== undefined) style[key] = Boolean(partial[key]);
  }
  return style;
}

/** Return a new style with `patch` applied; explicit null fg/bg clears the colour. */
export function mergeStyle(style, patch = {}) {
  const next = { ...(style ?? DEFAULT_STYLE) };
  if ('fg' in patch) next.fg = patch.fg === null ? null : parseColor(patch.fg);
  if ('bg' in patch) next.bg = patch.bg === null ? null : parseColor(patch.bg);
  for (const key of ['bold', 'italic', 'underline', 'highlight', 'blink', 'reverse', 'strike']) {
    if (key in patch) next[key] = Boolean(patch[key]);
  }
  return next;
}

export function styleEquals(a, b) {
  const x = a ?? DEFAULT_STYLE;
  const y = b ?? DEFAULT_STYLE;
  return x.fg === y.fg && x.bg === y.bg && x.bold === y.bold && x.italic === y.italic
    && x.underline === y.underline && x.highlight === y.highlight && x.blink === y.blink
    && x.reverse === y.reverse && x.strike === y.strike;
}

export function isDefaultStyle(style) {
  return styleEquals(style, DEFAULT_STYLE);
}

export function styleKey(style) {
  const s = style ?? DEFAULT_STYLE;
  const flags = [
    s.bold ? 'b' : '', s.italic ? 'i' : '', s.underline ? 'u' : '',
    s.highlight ? 'h' : '', s.blink ? 'k' : '', s.reverse ? 'r' : '', s.strike ? 's' : '',
  ].join('');
  return `${s.fg ?? '-'}|${s.bg ?? '-'}|${flags}`;
}

/** Effective colours after highlight/reverse are resolved for a renderer. */
export function resolveStyle(style, theme = {}) {
  const s = style ?? DEFAULT_STYLE;
  let fg = s.fg ?? theme.fg ?? 'LTGRAY';
  let bg = s.bg ?? theme.bg ?? 'BLACK';
  if (s.highlight) {
    fg = theme.highlightFg ?? 'BLACK';
    bg = theme.highlightBg ?? 'YELLOW';
  }
  if (s.reverse) {
    const tmp = fg;
    fg = bg;
    bg = tmp;
  }
  return { ...s, fg, bg };
}

/** SGR escape sequence that establishes `style` from a reset state. */
export function styleToAnsi(style) {
  const s = style ?? DEFAULT_STYLE;
  const codes = [0];
  if (s.bold) codes.push(1);
  if (s.italic) codes.push(3);
  if (s.underline) codes.push(4);
  if (s.blink) codes.push(5);
  if (s.reverse) codes.push(7);
  if (s.strike) codes.push(9);
  if (s.highlight) {
    codes.push(ansiFgCode('BLACK'), ansiBgCode('YELLOW'));
  } else {
    if (s.fg) codes.push(ansiFgCode(s.fg));
    if (s.bg) codes.push(ansiBgCode(s.bg));
  }
  return `\x1b[${codes.join(';')}m`;
}

export const ANSI_RESET = '\x1b[0m';

/** Inline CSS declarations for a style (empty string for the default style). */
export function styleToCss(style) {
  const s = style ?? DEFAULT_STYLE;
  const decls = [];
  if (s.highlight) {
    decls.push(`color:${colorHex('BLACK')}`);
    decls.push(`background-color:${colorHex('YELLOW')}`);
  } else {
    if (s.fg) decls.push(`color:${colorHex(s.fg)}`);
    if (s.bg) decls.push(`background-color:${colorHex(s.bg)}`);
  }
  if (s.bold) decls.push('font-weight:bold');
  if (s.italic) decls.push('font-style:italic');
  const decorations = [];
  if (s.underline) decorations.push('underline');
  if (s.strike) decorations.push('line-through');
  if (decorations.length) decls.push(`text-decoration:${decorations.join(' ')}`);
  if (s.blink) decls.push('animation:doldoc-blink 1s step-start infinite');
  return decls.join(';');
}

/** CSS class suffixes describing a style, e.g. ['fg-red', 'bold']. */
export function styleClasses(style) {
  const s = style ?? DEFAULT_STYLE;
  const classes = [];
  if (s.fg) classes.push(`fg-${s.fg.toLowerCase()}`);
  if (s.bg) classes.push(`bg-${s.bg.toLowerCase()}`);
  if (s.bold) classes.push('bold');
  if (s.italic) classes.push('italic');
  if (s.underline) classes.push('underline');
  if (s.highlight) classes.push('highlight');
  if (s.blink) classes.push('blink');
  if (s.reverse) classes.push('reverse');
  if (s.strike) classes.push('strike');
  return classes;
}

/** Stylesheet fragment covering every palette colour and flag class. */
export function paletteCss(prefix = '.doldoc') {
  const lines = [];
  for (const c of PALETTE) {
    lines.push(`${prefix} .fg-${c.name.toLowerCase()}{color:${c.hex}}`);
    lines.push(`${prefix} .bg-${c.name.toLowerCase()}{background-color:${c.hex}}`);
  }
  lines.push(`${prefix} .bold{font-weight:bold}`);
  lines.push(`${prefix} .italic{font-style:italic}`);
  lines.push(`${prefix} .underline{text-decoration:underline}`);
  lines.push(`${prefix} .strike{text-decoration:line-through}`);
  lines.push(`${prefix} .highlight{color:#000;background-color:${colorHex('YELLOW')}}`);
  lines.push(`${prefix} .reverse{filter:invert(1)}`);
  lines.push('@keyframes doldoc-blink{50%{opacity:0}}');
  lines.push(`${prefix} .blink{animation:doldoc-blink 1s step-start infinite}`);
  return lines.join('\n');
}

/** Perceived luminance 0..1, used to pick a readable foreground on a background. */
export function luminance(name) {
  const c = colorByName(name);
  if (!c) return 0;
  const [r, g, b] = c.rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastForeground(bgName) {
  return luminance(bgName) > 0.35 ? 'BLACK' : 'WHITE';
}

/** Heading styles by level (1..6), shared by terminal and HTML renderers. */
export const HEADING_STYLES = Object.freeze([
  null,
  Object.freeze({ fg: 'YELLOW', bg: 'BLUE', bold: true }),
  Object.freeze({ fg: 'LTCYAN', bg: null, bold: true }),
  Object.freeze({ fg: 'LTGREEN', bg: null, bold: true }),
  Object.freeze({ fg: 'WHITE', bg: null, bold: true }),
  Object.freeze({ fg: 'LTGRAY', bg: null, bold: true, italic: true }),
  Object.freeze({ fg: 'DKGRAY', bg: null, bold: true, italic: true }),
]);

export function headingStyle(level) {
  const clamped = Math.min(6, Math.max(1, Math.trunc(level) || 1));
  return makeStyle(HEADING_STYLES[clamped]);
}

export const LINK_STYLE = Object.freeze({ fg: 'LTBLUE', bg: null, underline: true });
export const CODE_STYLE = Object.freeze({ fg: 'LTGREEN', bg: 'DKGRAY' });
export const QUOTE_STYLE = Object.freeze({ fg: 'CYAN', bg: null, italic: true });
