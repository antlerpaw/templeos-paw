import { Color, contrastRatio, normalizeColor } from './framebuffer.mjs';

export const THEME_ROLES = Object.freeze([
  'desktop', 'desktopAccent', 'windowBg', 'windowText', 'titleActive',
  'titleActiveText', 'titleInactive', 'titleInactiveText', 'border',
  'borderLight', 'borderDark', 'button', 'buttonText', 'buttonHover',
  'buttonPressed', 'buttonDisabled', 'inputBg', 'inputText', 'placeholder',
  'selection', 'selectionText', 'focus', 'disabled', 'progress',
  'progressBg', 'menuBg', 'menuText', 'menuHover', 'menuHoverText',
  'scrollTrack', 'scrollThumb', 'taskbar', 'taskbarText', 'cursor',
  'cursorOutline', 'error', 'success', 'warning', 'link',
]);
function defineTheme(name, label, roles) {
  const normalized = {};
  for (const role of THEME_ROLES) {
    if (!(role in roles)) throw new Error(`theme ${name} is missing role ${role}`);
    normalized[role] = normalizeColor(roles[role]);
  }
  return Object.freeze({ name, label, colors: Object.freeze(normalized) });
}
export const TEMPLE_THEME = defineTheme('temple', 'Temple Cyan', {
  desktop: Color.cyan, desktopAccent: Color.brightCyan,
  windowBg: Color.white, windowText: Color.black,
  titleActive: Color.blue, titleActiveText: Color.white,
  titleInactive: Color.darkGray, titleInactiveText: Color.lightGray,
  border: Color.black, borderLight: Color.white, borderDark: Color.darkGray,
  button: Color.lightGray, buttonText: Color.black,
  buttonHover: Color.brightCyan, buttonPressed: Color.cyan,
  buttonDisabled: Color.lightGray, inputBg: Color.white,
  inputText: Color.black, placeholder: Color.darkGray,
  selection: Color.blue, selectionText: Color.white,
  focus: Color.brightMagenta, disabled: Color.darkGray,
  progress: Color.green, progressBg: Color.lightGray,
  menuBg: Color.white, menuText: Color.black,
  menuHover: Color.blue, menuHoverText: Color.white,
  scrollTrack: Color.lightGray, scrollThumb: Color.darkGray,
  taskbar: Color.lightGray, taskbarText: Color.black,
  cursor: Color.white, cursorOutline: Color.black,
  error: Color.red, success: Color.green, warning: Color.brown, link: Color.blue,
});
export const DARK_THEME = defineTheme('dark', 'Midnight Paw', {
  desktop: Color.black, desktopAccent: Color.blue,
  windowBg: Color.darkGray, windowText: Color.white,
  titleActive: Color.magenta, titleActiveText: Color.white,
  titleInactive: Color.black, titleInactiveText: Color.lightGray,
  border: Color.white, borderLight: Color.lightGray, borderDark: Color.black,
  button: Color.blue, buttonText: Color.white,
  buttonHover: Color.brightBlue, buttonPressed: Color.magenta,
  buttonDisabled: Color.darkGray, inputBg: Color.black,
  inputText: Color.brightGreen, placeholder: Color.darkGray,
  selection: Color.magenta, selectionText: Color.white,
  focus: Color.yellow, disabled: Color.lightGray,
  progress: Color.brightCyan, progressBg: Color.black,
  menuBg: Color.black, menuText: Color.white,
  menuHover: Color.magenta, menuHoverText: Color.white,
  scrollTrack: Color.black, scrollThumb: Color.lightGray,
  taskbar: Color.black, taskbarText: Color.white,
  cursor: Color.yellow, cursorOutline: Color.black,
  error: Color.brightRed, success: Color.brightGreen,
  warning: Color.yellow, link: Color.brightCyan,
});
export const LIGHT_THEME = defineTheme('light', 'Paper Cloud', {
  desktop: Color.brightCyan, desktopAccent: Color.white,
  windowBg: Color.white, windowText: Color.black,
  titleActive: Color.brightMagenta, titleActiveText: Color.black,
  titleInactive: Color.lightGray, titleInactiveText: Color.darkGray,
  border: Color.darkGray, borderLight: Color.white, borderDark: Color.black,
  button: Color.white, buttonText: Color.black,
  buttonHover: Color.yellow, buttonPressed: Color.brightMagenta,
  buttonDisabled: Color.lightGray, inputBg: Color.white,
  inputText: Color.black, placeholder: Color.darkGray,
  selection: Color.yellow, selectionText: Color.black,
  focus: Color.blue, disabled: Color.darkGray,
  progress: Color.brightMagenta, progressBg: Color.lightGray,
  menuBg: Color.white, menuText: Color.black,
  menuHover: Color.yellow, menuHoverText: Color.black,
  scrollTrack: Color.lightGray, scrollThumb: Color.darkGray,
  taskbar: Color.white, taskbarText: Color.black,
  cursor: Color.black, cursorOutline: Color.white,
  error: Color.red, success: Color.green, warning: Color.brown, link: Color.blue,
});
export const HIGH_CONTRAST_THEME = defineTheme('contrast', 'High Contrast', {
  desktop: Color.black, desktopAccent: Color.white,
  windowBg: Color.black, windowText: Color.white,
  titleActive: Color.yellow, titleActiveText: Color.black,
  titleInactive: Color.darkGray, titleInactiveText: Color.white,
  border: Color.white, borderLight: Color.white, borderDark: Color.white,
  button: Color.black, buttonText: Color.yellow,
  buttonHover: Color.white, buttonPressed: Color.yellow,
  buttonDisabled: Color.darkGray, inputBg: Color.black,
  inputText: Color.white, placeholder: Color.lightGray,
  selection: Color.yellow, selectionText: Color.black,
  focus: Color.brightCyan, disabled: Color.lightGray,
  progress: Color.yellow, progressBg: Color.darkGray,
  menuBg: Color.black, menuText: Color.white,
  menuHover: Color.yellow, menuHoverText: Color.black,
  scrollTrack: Color.darkGray, scrollThumb: Color.white,
  taskbar: Color.black, taskbarText: Color.yellow,
  cursor: Color.yellow, cursorOutline: Color.black,
  error: Color.brightRed, success: Color.brightGreen,
  warning: Color.yellow, link: Color.brightCyan,
});
export const THEMES = Object.freeze({
  temple: TEMPLE_THEME,
  dark: DARK_THEME,
  light: LIGHT_THEME,
  contrast: HIGH_CONTRAST_THEME,
});
export function getTheme(nameOrTheme) {
  if (!nameOrTheme) return TEMPLE_THEME;
  if (typeof nameOrTheme === 'object' && nameOrTheme.colors) return nameOrTheme;
  const theme = THEMES[String(nameOrTheme).toLowerCase()];
  if (!theme) throw new Error(`unknown theme: ${nameOrTheme}`);
  return theme;
}
export function themeNames() {
  return Object.keys(THEMES);
}
export function createTheme(name, overrides = {}, base = TEMPLE_THEME) {
  const parent = getTheme(base);
  return defineTheme(name, overrides.label ?? name, {
    ...parent.colors,
    ...overrides,
  });
}
export function colorOf(theme, role) {
  const resolved = getTheme(theme);
  if (!(role in resolved.colors)) throw new Error(`unknown theme role: ${role}`);
  return resolved.colors[role];
}
export function validateTheme(theme) {
  const resolved = getTheme(theme);
  const problems = [];
  for (const role of THEME_ROLES) {
    const value = resolved.colors[role];
    if (!Number.isInteger(value) || value < 0 || value > 15) {
      problems.push(`${role} is not a 16-color palette index`);
    }
  }
  const pairs = [
    ['windowText', 'windowBg'],
    ['titleActiveText', 'titleActive'],
    ['buttonText', 'button'],
    ['inputText', 'inputBg'],
    ['selectionText', 'selection'],
    ['menuText', 'menuBg'],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrastRatio(resolved.colors[fg], resolved.colors[bg]);
    if (ratio < 3) problems.push(`${fg} on ${bg} contrast ${ratio.toFixed(2)} is below 3`);
  }
  return { ok: problems.length === 0, problems };
}
export class ThemeManager {
  constructor(initial = 'temple') {
    this.current = getTheme(initial);
    this.listeners = new Set();
    this.history = [this.current.name];
  }
  get name() { return this.current.name; }
  color(role) { return colorOf(this.current, role); }
  set(nameOrTheme) {
    const next = getTheme(nameOrTheme);
    if (next === this.current) return false;
    const previous = this.current;
    this.current = next;
    this.history.push(next.name);
    for (const listener of [...this.listeners]) listener(next, previous);
    return true;
  }
  cycle() {
    const names = themeNames();
    const index = names.indexOf(this.current.name);
    return this.set(names[(index + 1) % names.length]);
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
