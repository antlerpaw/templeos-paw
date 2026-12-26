import { contrastRatio } from './framebuffer.mjs';
import { getTheme } from './theme.mjs';
import { collectWidgets, isFocusableWidget } from './widgets.mjs';

export function focusOrder(widgets) {
  const all = collectWidgets(widgets);
  const order = new Map(all.map((widget, index) => [widget, index]));
  return all
    .filter(isFocusableWidget)
    .sort((a, b) => {
      const tabA = a.tabIndex ?? 0;
      const tabB = b.tabIndex ?? 0;
      const groupA = tabA > 0 ? 0 : 1;
      const groupB = tabB > 0 ? 0 : 1;
      if (groupA !== groupB) return groupA - groupB;
      if (tabA !== tabB) return tabA - tabB;
      return order.get(a) - order.get(b);
    });
}
export function nextFocusable(widgets, current, direction = 1) {
  const list = focusOrder(widgets);
  if (!list.length) return null;
  const index = list.indexOf(current);
  if (index < 0) return direction > 0 ? list[0] : list[list.length - 1];
  return list[(index + direction + list.length) % list.length];
}
export function describeWidget(widget) {
  if (!widget) return 'nothing';
  if (typeof widget.describe === 'function') return widget.describe();
  return `${widget.ariaLabel || widget.type || 'widget'}, ${widget.ariaRole || 'widget'}`;
}
export function describeWindow(window) {
  if (!window) return 'no window';
  const focusables = focusOrder(window.widgets);
  const lines = [window.describe()];
  lines.push(`${focusables.length} focusable controls`);
  if (window.focusedWidget) {
    const position = focusables.indexOf(window.focusedWidget) + 1;
    lines.push(`focus ${position} of ${focusables.length}: ${describeWidget(window.focusedWidget)}`);
  }
  return lines.join('. ');
}
export function accessibilityTree(window) {
  if (!window) return null;
  const build = (widget) => ({
    id: widget.id,
    role: widget.ariaRole || widget.type,
    label: widget.ariaLabel || widget.text || '',
    description: describeWidget(widget),
    focusable: isFocusableWidget(widget),
    focused: !!widget.focused,
    enabled: widget.enabled,
    visible: widget.visible,
    bounds: { x: widget.x, y: widget.y, width: widget.width, height: widget.height },
    state: typeof widget.accessibleState === 'function' ? widget.accessibleState() : {},
    children: (widget.children ?? []).map(build),
  });
  return {
    id: window.id,
    role: 'window',
    label: window.title,
    description: describeWindow(window),
    state: window.state,
    children: window.widgets.map(build),
  };
}
export function flattenAccessibilityTree(tree) {
  if (!tree) return [];
  const out = [tree];
  for (const child of tree.children ?? []) out.push(...flattenAccessibilityTree(child));
  return out;
}
export function auditAccessibility(window, theme) {
  const problems = [];
  const warnings = [];
  if (!window) return { ok: false, problems: ['no window'], warnings };
  if (!window.title?.trim()) problems.push('window has no title');
  const widgets = collectWidgets(window.widgets);
  const ids = new Set();
  for (const widget of widgets) {
    if (ids.has(widget.id)) problems.push(`duplicate widget id ${widget.id}`);
    ids.add(widget.id);
    const label = widget.ariaLabel || widget.text || '';
    if (isFocusableWidget(widget) && !String(label).trim()) {
      problems.push(`${widget.type} ${widget.id} is focusable but has no label`);
    }
    if (widget.width < 8 || widget.height < 8) {
      warnings.push(`${widget.type} ${widget.id} target is smaller than 8x8`);
    }
    if (widget.tabIndex < 0 && widget.focusable) {
      warnings.push(`${widget.type} ${widget.id} has negative tabIndex`);
    }
  }
  if (theme) {
    const colors = getTheme(theme).colors;
    const pairs = [
      ['windowText', 'windowBg'], ['buttonText', 'button'],
      ['inputText', 'inputBg'], ['selectionText', 'selection'],
    ];
    for (const [fg, bg] of pairs) {
      const ratio = contrastRatio(colors[fg], colors[bg]);
      if (ratio < 4.5) {
        warnings.push(`${fg} on ${bg} contrast ${ratio.toFixed(2)} below 4.5`);
      }
    }
  }
  return { ok: problems.length === 0, problems, warnings };
}
export class Announcer {
  constructor(limit = 50) {
    this.limit = limit;
    this.messages = [];
    this.listeners = new Set();
  }
  announce(message, priority = 'polite') {
    const entry = { message: String(message), priority, time: Date.now() };
    this.messages.push(entry);
    if (this.messages.length > this.limit) this.messages.shift();
    for (const listener of [...this.listeners]) listener(entry);
    return entry;
  }
  assertive(message) { return this.announce(message, 'assertive'); }
  latest() { return this.messages[this.messages.length - 1] ?? null; }
  clear() { this.messages = []; }
  onAnnounce(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
export class FocusManager {
  constructor(window = null) {
    this.window = window;
    this.history = [];
  }
  attach(window) { this.window = window; return this; }
  current() { return this.window?.focusedWidget ?? null; }
  order() { return this.window ? focusOrder(this.window.widgets) : []; }
  focus(widget) {
    if (!this.window || !widget) return false;
    const ok = this.window.focusWidget(widget);
    if (ok) this.history.push(widget.id);
    return ok;
  }
  next() {
    const target = nextFocusable(this.window?.widgets ?? [], this.current(), 1);
    return target ? this.focus(target) && target : null;
  }
  previous() {
    const target = nextFocusable(this.window?.widgets ?? [], this.current(), -1);
    return target ? this.focus(target) && target : null;
  }
  first() {
    const target = this.order()[0] ?? null;
    return target ? this.focus(target) && target : null;
  }
  last() {
    const list = this.order();
    const target = list[list.length - 1] ?? null;
    return target ? this.focus(target) && target : null;
  }
  describeCurrent() {
    const list = this.order();
    const current = this.current();
    if (!current) return 'no control focused';
    return `${describeWidget(current)}, ${list.indexOf(current) + 1} of ${list.length}`;
  }
}
export function keyboardShortcutsHelp() {
  return [
    { keys: 'Tab', action: 'next control' },
    { keys: 'Shift+Tab', action: 'previous control' },
    { keys: 'Alt+Tab', action: 'next window' },
    { keys: 'Alt+F4', action: 'close window' },
    { keys: 'Enter / Space', action: 'activate focused control' },
    { keys: 'Arrow keys', action: 'adjust slider, list or menu' },
    { keys: 'Escape', action: 'close menu' },
    { keys: 'Home / End', action: 'first or last value' },
  ];
}
