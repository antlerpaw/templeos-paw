import { clamp, Rect } from './geometry.mjs';
import { FONT_ADVANCE, FONT_HEIGHT, measureText, truncateText } from './framebuffer.mjs';
import { EventType, Key, isPrintableKey } from './events.mjs';
import { getTheme } from './theme.mjs';

let nextWidgetId = 1;
export function resetWidgetIdsForTests() { nextWidgetId = 1; }
export class Widget {
  constructor(options = {}) {
    this.id = options.id ?? `widget-${nextWidgetId++}`;
    this.type = options.type ?? 'widget';
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.width = options.width ?? options.w ?? 80;
    this.height = options.height ?? options.h ?? 20;
    this.minWidth = options.minWidth ?? 8;
    this.minHeight = options.minHeight ?? 8;
    this.maxWidth = options.maxWidth ?? Infinity;
    this.maxHeight = options.maxHeight ?? Infinity;
    this.preferredWidth = options.preferredWidth ?? this.width;
    this.preferredHeight = options.preferredHeight ?? this.height;
    this.flexGrow = options.flexGrow ?? options.flex ?? 0;
    this.visible = options.visible ?? true;
    this.enabled = options.enabled ?? true;
    this.focusable = options.focusable ?? false;
    this.tabIndex = options.tabIndex ?? 0;
    this.ariaLabel = options.ariaLabel ?? options.label ?? '';
    this.ariaRole = options.ariaRole ?? this.type;
    this.ariaDescription = options.ariaDescription ?? '';
    this.tooltip = options.tooltip ?? '';
    this.parent = null;
    this.hovered = false;
    this.focused = false;
    this.onChange = options.onChange ?? null;
    this.onClick = options.onClick ?? null;
  }
  get bounds() { return new Rect(this.x, this.y, this.width, this.height); }
  setBounds(x, y, width, height) {
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.width = Math.round(clamp(width, this.minWidth, this.maxWidth));
    this.height = Math.round(clamp(height, this.minHeight, this.maxHeight));
    return this.bounds;
  }
  move(x, y) { this.x = Math.round(x); this.y = Math.round(y); return this; }
  resize(width, height) { return this.setBounds(this.x, this.y, width, height); }
  contains(x, y) { return this.bounds.contains(x, y); }
  show() { this.visible = true; return this; }
  hide() { this.visible = false; this.hovered = false; return this; }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (!this.enabled) this.hovered = false;
    return this;
  }
  describe() {
    const label = this.ariaLabel || this.text || this.type;
    const parts = [label, this.ariaRole];
    if (!this.enabled) parts.push('disabled');
    if (this.focused) parts.push('focused');
    if (this.ariaDescription) parts.push(this.ariaDescription);
    return parts.filter(Boolean).join(', ');
  }
  accessibleState() {
    return {
      id: this.id, role: this.ariaRole,
      label: this.ariaLabel || this.text || '',
      description: this.describe(),
      enabled: this.enabled, visible: this.visible, focused: this.focused,
    };
  }
  emitChange(detail = {}) {
    if (typeof this.onChange === 'function') this.onChange(this, detail);
  }
  handleMouse(_event, _local) { return false; }
  handleKey(_event) { return false; }
  draw(_fb, _origin, _theme) {}
  drawFocus(fb, origin, theme) {
    if (!this.focused) return;
    const c = getTheme(theme).colors;
    fb.rect(origin.x + this.x - 1, origin.y + this.y - 1,
      this.width + 2, this.height + 2, c.focus);
  }
}
function textColorFor(widget, theme, normalRole = 'windowText') {
  const c = getTheme(theme).colors;
  return widget.enabled ? c[normalRole] : c.disabled;
}
export class Label extends Widget {
  constructor(text = '', options = {}) {
    super({ ...options, type: 'label', focusable: false });
    this.text = String(text);
    this.align = options.align ?? 'left';
    this.wrap = options.wrap ?? false;
    this.ariaLabel = options.ariaLabel ?? this.text;
    this.ariaRole = 'text';
  }
  setText(text) { this.text = String(text); this.ariaLabel = this.text; return this; }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const color = textColorFor(this, theme);
    const x = origin.x + this.x;
    const y = origin.y + this.y + Math.max(0, Math.floor((this.height - FONT_HEIGHT) / 2));
    if (this.wrap) {
      fb.drawTextWrapped(x, origin.y + this.y, this.text, color, this.width);
      return;
    }
    const width = measureText(this.text);
    let tx = x;
    if (this.align === 'center') tx += Math.max(0, Math.floor((this.width - width) / 2));
    if (this.align === 'right') tx += Math.max(0, this.width - width);
    fb.drawText(tx, y, this.text, color, { maxWidth: this.width });
  }
}
export class Button extends Widget {
  constructor(text = 'Button', options = {}) {
    super({ ...options, type: 'button', focusable: options.focusable ?? true });
    this.text = String(text);
    this.pressed = false;
    this.clickCount = 0;
    this.defaultButton = !!options.defaultButton;
    this.ariaLabel = options.ariaLabel ?? this.text;
    this.ariaRole = 'button';
    if (options.onClick) this.onClick = options.onClick;
  }
  setText(text) { this.text = String(text); this.ariaLabel = this.text; return this; }
  activate(source = 'program') {
    if (!this.enabled || !this.visible) return false;
    this.clickCount++;
    if (typeof this.onClick === 'function') this.onClick(this, { source });
    this.emitChange({ action: 'activate', source });
    return true;
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove) {
      this.hovered = inside;
      return inside;
    }
    if (event.type === EventType.MouseDown && inside) {
      this.pressed = true;
      return true;
    }
    if (event.type === EventType.MouseUp) {
      const wasPressed = this.pressed;
      this.pressed = false;
      if (wasPressed && inside) { this.activate('mouse'); return true; }
      return wasPressed;
    }
    return false;
  }
  handleKey(event) {
    if (!this.enabled || event.type !== EventType.KeyDown) return false;
    if (event.key === Key.Enter || event.key === Key.Space) {
      this.pressed = true;
      const ok = this.activate('keyboard');
      this.pressed = false;
      return ok;
    }
    return false;
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    let bg = c.button;
    if (!this.enabled) bg = c.buttonDisabled;
    else if (this.pressed) bg = c.buttonPressed;
    else if (this.hovered || this.focused) bg = c.buttonHover;
    fb.fillRect(x, y, this.width, this.height, bg);
    fb.bevel(x, y, this.width, this.height, c.borderLight, c.borderDark, !this.pressed);
    if (this.defaultButton) fb.rect(x + 1, y + 1, this.width - 2, this.height - 2, c.border);
    const label = truncateText(this.text, Math.floor((this.width - 6) / FONT_ADVANCE));
    const tx = x + Math.max(2, Math.floor((this.width - measureText(label)) / 2));
    const ty = y + Math.max(1, Math.floor((this.height - FONT_HEIGHT) / 2)) + (this.pressed ? 1 : 0);
    fb.drawText(tx, ty, label, textColorFor(this, theme, 'buttonText'));
    this.drawFocus(fb, origin, theme);
  }
  accessibleState() {
    return { ...super.accessibleState(), pressed: this.pressed, clickCount: this.clickCount };
  }
}
export class Checkbox extends Widget {
  constructor(text = 'Check', options = {}) {
    super({ ...options, type: 'checkbox', focusable: options.focusable ?? true });
    this.text = String(text);
    this.checked = !!options.checked;
    this.boxSize = options.boxSize ?? 11;
    this.ariaLabel = options.ariaLabel ?? this.text;
    this.ariaRole = 'checkbox';
  }
  setChecked(checked, source = 'program') {
    const next = !!checked;
    if (next === this.checked) return false;
    this.checked = next;
    this.emitChange({ checked: this.checked, source });
    return true;
  }
  toggle(source = 'program') {
    if (!this.enabled) return false;
    return this.setChecked(!this.checked, source);
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove) { this.hovered = inside; return inside; }
    if (event.type === EventType.MouseDown && inside) {
      this.toggle('mouse');
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (!this.enabled || event.type !== EventType.KeyDown) return false;
    if (event.key === Key.Space || event.key === Key.Enter) {
      this.toggle('keyboard');
      return true;
    }
    return false;
  }
  describe() {
    return `${super.describe()}, ${this.checked ? 'checked' : 'not checked'}`;
  }
  accessibleState() {
    return { ...super.accessibleState(), checked: this.checked };
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    const boxY = y + Math.max(0, Math.floor((this.height - this.boxSize) / 2));
    fb.fillRect(x, boxY, this.boxSize, this.boxSize, c.inputBg);
    fb.rect(x, boxY, this.boxSize, this.boxSize, c.border);
    if (this.checked) {
      fb.line(x + 2, boxY + 5, x + 4, boxY + 8, c.selection);
      fb.line(x + 4, boxY + 8, x + 9, boxY + 2, c.selection);
    }
    fb.drawText(x + this.boxSize + 4,
      y + Math.max(0, Math.floor((this.height - FONT_HEIGHT) / 2)),
      this.text, textColorFor(this, theme), { maxWidth: this.width - this.boxSize - 4 });
    this.drawFocus(fb, origin, theme);
  }
}
export class RadioButton extends Checkbox {
  constructor(text = 'Radio', options = {}) {
    super(text, options);
    this.type = 'radio';
    this.ariaRole = 'radio';
    this.group = options.group ?? null;
  }
  select(source = 'program') {
    if (!this.enabled) return false;
    if (this.group) {
      for (const peer of this.group) {
        if (peer !== this) peer.checked = false;
      }
    }
    return this.setChecked(true, source) || this.checked;
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    if (event.type === EventType.MouseDown && this.contains(local.x, local.y)) {
      this.select('mouse');
      return true;
    }
    return super.handleMouse(event, local);
  }
  handleKey(event) {
    if (event.type === EventType.KeyDown &&
        (event.key === Key.Space || event.key === Key.Enter)) {
      this.select('keyboard');
      return true;
    }
    return false;
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    const cy = y + Math.floor(this.height / 2);
    fb.fillCircle(x + 5, cy, 5, c.inputBg);
    fb.circle(x + 5, cy, 5, c.border);
    if (this.checked) fb.fillCircle(x + 5, cy, 2, c.selection);
    fb.drawText(x + 15, y + Math.max(0, Math.floor((this.height - FONT_HEIGHT) / 2)),
      this.text, textColorFor(this, theme), { maxWidth: this.width - 15 });
    this.drawFocus(fb, origin, theme);
  }
}
export class Slider extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'slider', focusable: options.focusable ?? true });
    this.min = options.min ?? 0;
    this.max = options.max ?? 100;
    this.step = options.step ?? 1;
    this.orientation = options.orientation ?? 'horizontal';
    this.value = this.snapValue(options.value ?? this.min);
    this.dragging = false;
    this.ariaRole = 'slider';
    this.ariaLabel = options.ariaLabel ?? options.label ?? 'Slider';
  }
  get fraction() {
    if (this.max === this.min) return 0;
    return clamp((this.value - this.min) / (this.max - this.min), 0, 1);
  }
  snapValue(value) {
    const clamped = clamp(value, Math.min(this.min, this.max), Math.max(this.min, this.max));
    if (!this.step) return clamped;
    const snapped = this.min + Math.round((clamped - this.min) / this.step) * this.step;
    return clamp(Number(snapped.toFixed(10)), Math.min(this.min, this.max), Math.max(this.min, this.max));
  }
  setValue(value, source = 'program') {
    const next = this.snapValue(value);
    if (next === this.value) return false;
    this.value = next;
    this.emitChange({ value: this.value, source });
    return true;
  }
  trackRect() {
    if (this.orientation === 'vertical') {
      return new Rect(this.x + Math.floor(this.width / 2) - 2, this.y + 6, 4, Math.max(1, this.height - 12));
    }
    return new Rect(this.x + 6, this.y + Math.floor(this.height / 2) - 2, Math.max(1, this.width - 12), 4);
  }
  thumbRect() {
    const track = this.trackRect();
    if (this.orientation === 'vertical') {
      const cy = track.bottom - this.fraction * track.height;
      return new Rect(this.x + 1, Math.round(cy) - 5, Math.max(8, this.width - 2), 10);
    }
    const cx = track.x + this.fraction * track.width;
    return new Rect(Math.round(cx) - 5, this.y + 1, 10, Math.max(8, this.height - 2));
  }
  valueAt(localX, localY) {
    const track = this.trackRect();
    let fraction;
    if (this.orientation === 'vertical') {
      fraction = track.height ? 1 - (localY - track.y) / track.height : 0;
    } else {
      fraction = track.width ? (localX - track.x) / track.width : 0;
    }
    return this.min + clamp(fraction, 0, 1) * (this.max - this.min);
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove) {
      this.hovered = inside;
      if (this.dragging) {
        this.setValue(this.valueAt(local.x, local.y), 'mouse-drag');
        return true;
      }
      return inside;
    }
    if (event.type === EventType.MouseDown && inside) {
      this.dragging = true;
      this.setValue(this.valueAt(local.x, local.y), 'mouse');
      return true;
    }
    if (event.type === EventType.MouseUp && this.dragging) {
      this.dragging = false;
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (!this.enabled || event.type !== EventType.KeyDown) return false;
    const big = this.step * 10;
    switch (event.key) {
      case Key.ArrowRight: case Key.ArrowUp:
        this.setValue(this.value + this.step, 'keyboard'); return true;
      case Key.ArrowLeft: case Key.ArrowDown:
        this.setValue(this.value - this.step, 'keyboard'); return true;
      case Key.PageUp: this.setValue(this.value + big, 'keyboard'); return true;
      case Key.PageDown: this.setValue(this.value - big, 'keyboard'); return true;
      case Key.Home: this.setValue(this.min, 'keyboard'); return true;
      case Key.End: this.setValue(this.max, 'keyboard'); return true;
      default: return false;
    }
  }
  describe() {
    return `${super.describe()}, value ${this.value} of ${this.min} to ${this.max}`;
  }
  accessibleState() {
    return { ...super.accessibleState(), value: this.value, min: this.min, max: this.max };
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const track = this.trackRect().offset(origin.x, origin.y);
    fb.fillRect(track.x, track.y, track.width, track.height, c.scrollTrack);
    fb.rect(track.x, track.y, track.width, track.height, c.borderDark);
    if (this.orientation === 'horizontal') {
      fb.fillRect(track.x, track.y, Math.round(track.width * this.fraction), track.height, c.progress);
    } else {
      const filled = Math.round(track.height * this.fraction);
      fb.fillRect(track.x, track.bottom - filled, track.width, filled, c.progress);
    }
    const thumb = this.thumbRect().offset(origin.x, origin.y);
    fb.fillRect(thumb.x, thumb.y, thumb.width, thumb.height,
      this.dragging ? c.buttonPressed : c.button);
    fb.bevel(thumb.x, thumb.y, thumb.width, thumb.height,
      c.borderLight, c.borderDark, !this.dragging);
    this.drawFocus(fb, origin, theme);
  }
}
export class ProgressBar extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'progress', focusable: false });
    this.min = options.min ?? 0;
    this.max = options.max ?? 100;
    this.value = clamp(options.value ?? 0, this.min, this.max);
    this.showText = options.showText ?? true;
    this.indeterminate = !!options.indeterminate;
    this.phase = 0;
    this.ariaRole = 'progressbar';
    this.ariaLabel = options.ariaLabel ?? options.label ?? 'Progress';
  }
  get fraction() {
    if (this.max === this.min) return 0;
    return clamp((this.value - this.min) / (this.max - this.min), 0, 1);
  }
  get percent() { return Math.round(this.fraction * 100); }
  setValue(value) {
    const next = clamp(value, this.min, this.max);
    if (next === this.value) return false;
    this.value = next;
    this.emitChange({ value: this.value, percent: this.percent });
    return true;
  }
  advance(amount = 1) { return this.setValue(this.value + amount); }
  tick(dtMs) {
    this.phase = (this.phase + dtMs / 500) % 1;
    return this.indeterminate;
  }
  describe() {
    return this.indeterminate
      ? `${super.describe()}, working`
      : `${super.describe()}, ${this.percent} percent`;
  }
  accessibleState() {
    return { ...super.accessibleState(), value: this.value, percent: this.percent };
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x, y, this.width, this.height, c.progressBg);
    fb.rect(x, y, this.width, this.height, c.border);
    const innerW = Math.max(0, this.width - 2);
    if (this.indeterminate) {
      const block = Math.max(12, Math.floor(innerW / 4));
      const start = x + 1 + Math.floor(this.phase * Math.max(0, innerW - block));
      fb.fillRect(start, y + 1, block, this.height - 2, c.progress);
    } else {
      fb.fillRect(x + 1, y + 1, Math.round(innerW * this.fraction), this.height - 2, c.progress);
    }
    if (this.showText && !this.indeterminate) {
      const label = `${this.percent}%`;
      fb.drawText(x + Math.floor((this.width - measureText(label)) / 2),
        y + Math.max(1, Math.floor((this.height - FONT_HEIGHT) / 2)),
        label, c.windowText);
    }
  }
}
export class TextBox extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'textbox', focusable: options.focusable ?? true });
    this.text = String(options.text ?? options.value ?? '');
    this.cursor = clamp(options.cursor ?? this.text.length, 0, this.text.length);
    this.selectionStart = this.cursor;
    this.selectionEnd = this.cursor;
    this.maxLength = options.maxLength ?? Infinity;
    this.placeholder = options.placeholder ?? '';
    this.password = !!options.password;
    this.readOnly = !!options.readOnly;
    this.scrollX = 0;
    this.ariaRole = 'textbox';
    this.ariaLabel = options.ariaLabel ?? options.label ?? 'Text field';
  }
  get value() { return this.text; }
  get selection() {
    const a = Math.min(this.selectionStart, this.selectionEnd);
    const b = Math.max(this.selectionStart, this.selectionEnd);
    return { start: a, end: b, text: this.text.slice(a, b) };
  }
  setText(text, source = 'program') {
    const next = String(text).slice(0, this.maxLength);
    if (next === this.text) return false;
    this.text = next;
    this.cursor = clamp(this.cursor, 0, this.text.length);
    this.selectionStart = this.selectionEnd = this.cursor;
    this.emitChange({ value: this.text, source });
    return true;
  }
  setCursor(position, extendSelection = false) {
    this.cursor = clamp(Math.round(position), 0, this.text.length);
    if (!extendSelection) this.selectionStart = this.cursor;
    this.selectionEnd = this.cursor;
    this.ensureCursorVisible();
    return this.cursor;
  }
  selectAll() {
    this.selectionStart = 0;
    this.selectionEnd = this.text.length;
    this.cursor = this.text.length;
  }
  deleteSelection() {
    const { start, end } = this.selection;
    if (start === end) return false;
    this.text = this.text.slice(0, start) + this.text.slice(end);
    this.cursor = start;
    this.selectionStart = this.selectionEnd = start;
    return true;
  }
  insertText(insertion) {
    if (this.readOnly || !this.enabled) return false;
    this.deleteSelection();
    const room = this.maxLength - this.text.length;
    if (room <= 0) return false;
    const chunk = String(insertion).replace(/[\r\n]/g, '').slice(0, room);
    if (!chunk) return false;
    this.text = this.text.slice(0, this.cursor) + chunk + this.text.slice(this.cursor);
    this.cursor += chunk.length;
    this.selectionStart = this.selectionEnd = this.cursor;
    this.ensureCursorVisible();
    this.emitChange({ value: this.text, source: 'insert' });
    return true;
  }
  backspace() {
    if (this.readOnly) return false;
    if (this.deleteSelection()) { this.emitChange({ value: this.text }); return true; }
    if (this.cursor <= 0) return false;
    this.text = this.text.slice(0, this.cursor - 1) + this.text.slice(this.cursor);
    this.cursor--;
    this.selectionStart = this.selectionEnd = this.cursor;
    this.ensureCursorVisible();
    this.emitChange({ value: this.text, source: 'backspace' });
    return true;
  }
  deleteForward() {
    if (this.readOnly) return false;
    if (this.deleteSelection()) { this.emitChange({ value: this.text }); return true; }
    if (this.cursor >= this.text.length) return false;
    this.text = this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1);
    this.emitChange({ value: this.text, source: 'delete' });
    return true;
  }
  visibleChars() {
    return Math.max(1, Math.floor((this.width - 8) / FONT_ADVANCE));
  }
  ensureCursorVisible() {
    const visible = this.visibleChars();
    if (this.cursor < this.scrollX) this.scrollX = this.cursor;
    if (this.cursor >= this.scrollX + visible) this.scrollX = this.cursor - visible + 1;
    this.scrollX = clamp(this.scrollX, 0, Math.max(0, this.text.length));
  }
  displayText() {
    return this.password ? '*'.repeat(this.text.length) : this.text;
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove) { this.hovered = inside; return inside; }
    if (event.type === EventType.MouseDown && inside) {
      const index = this.scrollX + Math.round((local.x - this.x - 4) / FONT_ADVANCE);
      this.setCursor(index, event.shiftKey);
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (!this.enabled || event.type !== EventType.KeyDown) return false;
    if (event.ctrlKey && event.key.toLowerCase() === 'a') { this.selectAll(); return true; }
    switch (event.key) {
      case Key.Backspace: return this.backspace();
      case Key.Delete: return this.deleteForward();
      case Key.ArrowLeft: this.setCursor(this.cursor - 1, event.shiftKey); return true;
      case Key.ArrowRight: this.setCursor(this.cursor + 1, event.shiftKey); return true;
      case Key.Home: this.setCursor(0, event.shiftKey); return true;
      case Key.End: this.setCursor(this.text.length, event.shiftKey); return true;
      case Key.Enter:
        if (typeof this.onSubmit === 'function') this.onSubmit(this);
        return true;
      default:
        if (isPrintableKey(event)) return this.insertText(event.key);
        return false;
    }
  }
  describe() {
    const shown = this.password ? `${this.text.length} characters hidden` : (this.text || 'empty');
    return `${super.describe()}, ${shown}`;
  }
  accessibleState() {
    return { ...super.accessibleState(), value: this.password ? '' : this.text, cursor: this.cursor };
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x, y, this.width, this.height, this.enabled ? c.inputBg : c.buttonDisabled);
    fb.bevel(x, y, this.width, this.height, c.borderDark, c.borderLight, false);
    const ty = y + Math.max(1, Math.floor((this.height - FONT_HEIGHT) / 2));
    this.ensureCursorVisible();
    if (!this.text && this.placeholder) {
      fb.drawText(x + 4, ty, this.placeholder, c.placeholder, { maxWidth: this.width - 8 });
    } else {
      const { start, end } = this.selection;
      const shown = this.displayText().slice(this.scrollX, this.scrollX + this.visibleChars());
      if (start !== end && this.focused) {
        const sx = x + 4 + Math.max(0, start - this.scrollX) * FONT_ADVANCE;
        const sw = Math.min(end, this.scrollX + this.visibleChars()) - Math.max(start, this.scrollX);
        if (sw > 0) fb.fillRect(sx, y + 2, sw * FONT_ADVANCE, this.height - 4, c.selection);
      }
      fb.drawText(x + 4, ty, shown, textColorFor(this, theme, 'inputText'),
        { maxWidth: this.width - 8 });
    }
    if (this.focused && this.enabled) {
      const cx = x + 4 + (this.cursor - this.scrollX) * FONT_ADVANCE;
      if (cx >= x + 2 && cx < x + this.width - 2) {
        fb.vline(cx, y + 3, this.height - 6, c.inputText);
      }
    }
    this.drawFocus(fb, origin, theme);
  }
}
export class ListBox extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'listbox', focusable: options.focusable ?? true });
    this.items = [...(options.items ?? [])].map((item) =>
      typeof item === 'object' ? { label: String(item.label), value: item.value ?? item.label, disabled: !!item.disabled }
        : { label: String(item), value: item, disabled: false });
    this.selectedIndex = options.selectedIndex ?? (this.items.length ? 0 : -1);
    this.scrollOffset = 0;
    this.rowHeight = options.rowHeight ?? 12;
    this.ariaRole = 'listbox';
    this.ariaLabel = options.ariaLabel ?? options.label ?? 'List';
    this.ensureVisible();
  }
  get selectedItem() { return this.items[this.selectedIndex] ?? null; }
  get selectedValue() { return this.selectedItem?.value ?? null; }
  visibleRows() { return Math.max(1, Math.floor((this.height - 4) / this.rowHeight)); }
  addItem(label, value = label) {
    this.items.push({ label: String(label), value, disabled: false });
    if (this.selectedIndex < 0) this.selectedIndex = 0;
    return this.items.length - 1;
  }
  removeItem(index) {
    if (index < 0 || index >= this.items.length) return null;
    const [removed] = this.items.splice(index, 1);
    this.selectedIndex = clamp(this.selectedIndex, this.items.length ? 0 : -1, this.items.length - 1);
    this.ensureVisible();
    return removed;
  }
  clear() {
    this.items = [];
    this.selectedIndex = -1;
    this.scrollOffset = 0;
  }
  select(index, source = 'program') {
    if (!this.items.length) return false;
    const next = clamp(Math.round(index), 0, this.items.length - 1);
    if (this.items[next].disabled) return false;
    const changed = next !== this.selectedIndex;
    this.selectedIndex = next;
    this.ensureVisible();
    if (changed) this.emitChange({ index: next, value: this.selectedValue, source });
    return true;
  }
  moveSelection(delta, source = 'keyboard') {
    if (!this.items.length) return false;
    let next = this.selectedIndex;
    for (let step = 0; step < this.items.length; step++) {
      next = clamp(next + Math.sign(delta), 0, this.items.length - 1);
      if (!this.items[next].disabled) break;
      if (next === 0 || next === this.items.length - 1) break;
    }
    return this.select(next, source);
  }
  ensureVisible() {
    const rows = this.visibleRows();
    if (this.selectedIndex < this.scrollOffset) this.scrollOffset = this.selectedIndex;
    if (this.selectedIndex >= this.scrollOffset + rows) {
      this.scrollOffset = this.selectedIndex - rows + 1;
    }
    const maxOffset = Math.max(0, this.items.length - rows);
    this.scrollOffset = clamp(this.scrollOffset, 0, maxOffset);
  }
  indexAt(localY) {
    const row = Math.floor((localY - this.y - 2) / this.rowHeight);
    const index = this.scrollOffset + row;
    return index >= 0 && index < this.items.length ? index : -1;
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove) { this.hovered = inside; return inside; }
    if (event.type === EventType.MouseWheel && inside) {
      this.scrollOffset = clamp(this.scrollOffset + Math.sign(event.deltaY),
        0, Math.max(0, this.items.length - this.visibleRows()));
      return true;
    }
    if (event.type === EventType.MouseDown && inside) {
      const index = this.indexAt(local.y);
      if (index >= 0) this.select(index, 'mouse');
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (!this.enabled || event.type !== EventType.KeyDown) return false;
    switch (event.key) {
      case Key.ArrowDown: return this.moveSelection(1);
      case Key.ArrowUp: return this.moveSelection(-1);
      case Key.PageDown: return this.select(this.selectedIndex + this.visibleRows());
      case Key.PageUp: return this.select(this.selectedIndex - this.visibleRows());
      case Key.Home: return this.select(0);
      case Key.End: return this.select(this.items.length - 1);
      case Key.Enter:
        if (typeof this.onActivate === 'function') this.onActivate(this);
        return true;
      default: {
        if (isPrintableKey(event)) {
          const found = this.items.findIndex((item, index) =>
            index > this.selectedIndex &&
            item.label.toLowerCase().startsWith(event.key.toLowerCase()));
          const wrapped = found >= 0 ? found : this.items.findIndex((item) =>
            item.label.toLowerCase().startsWith(event.key.toLowerCase()));
          if (wrapped >= 0) return this.select(wrapped, 'typeahead');
        }
        return false;
      }
    }
  }
  describe() {
    const item = this.selectedItem;
    return item
      ? `${super.describe()}, ${item.label}, item ${this.selectedIndex + 1} of ${this.items.length}`
      : `${super.describe()}, empty`;
  }
  accessibleState() {
    return {
      ...super.accessibleState(), selectedIndex: this.selectedIndex,
      selectedValue: this.selectedValue, itemCount: this.items.length,
    };
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x, y, this.width, this.height, c.inputBg);
    fb.bevel(x, y, this.width, this.height, c.borderDark, c.borderLight, false);
    const rows = this.visibleRows();
    const scrollbarW = this.items.length > rows ? 10 : 0;
    for (let row = 0; row < rows; row++) {
      const index = this.scrollOffset + row;
      if (index >= this.items.length) break;
      const item = this.items[index];
      const ry = y + 2 + row * this.rowHeight;
      const selected = index === this.selectedIndex;
      if (selected) {
        fb.fillRect(x + 2, ry, this.width - 4 - scrollbarW, this.rowHeight,
          this.focused ? c.selection : c.scrollTrack);
      }
      const color = item.disabled || !this.enabled ? c.disabled
        : selected && this.focused ? c.selectionText : c.inputText;
      fb.drawText(x + 5, ry + Math.max(1, Math.floor((this.rowHeight - FONT_HEIGHT) / 2)),
        item.label, color, { maxWidth: this.width - 10 - scrollbarW });
    }
    if (scrollbarW) {
      const trackX = x + this.width - scrollbarW - 1;
      fb.fillRect(trackX, y + 1, scrollbarW, this.height - 2, c.scrollTrack);
      const thumbH = Math.max(12, Math.floor((this.height - 2) * rows / this.items.length));
      const maxOffset = Math.max(1, this.items.length - rows);
      const thumbY = y + 1 + Math.floor((this.height - 2 - thumbH) * this.scrollOffset / maxOffset);
      fb.fillRect(trackX + 1, thumbY, scrollbarW - 2, thumbH, c.scrollThumb);
    }
    this.drawFocus(fb, origin, theme);
  }
}
export class Menu extends Widget {
  constructor(items = [], options = {}) {
    super({ ...options, type: 'menu', focusable: true });
    this.items = items.map((item) => typeof item === 'string'
      ? { label: item, action: null, disabled: false, shortcut: '' }
      : {
          label: String(item.label ?? ''), action: item.action ?? null,
          disabled: !!item.disabled, shortcut: item.shortcut ?? '',
          separator: !!item.separator, checked: !!item.checked,
        });
    this.open = false;
    this.highlighted = this.firstEnabled();
    this.itemHeight = options.itemHeight ?? 14;
    this.ariaRole = 'menu';
    this.ariaLabel = options.ariaLabel ?? options.label ?? 'Menu';
    this.width = options.width ?? Math.max(120,
      ...this.items.map((item) => measureText(item.label) + measureText(item.shortcut) + 36));
    this.height = options.height ?? Math.max(this.itemHeight, this.items.length * this.itemHeight + 4);
  }
  firstEnabled() {
    const index = this.items.findIndex((item) => !item.disabled && !item.separator);
    return index;
  }
  openMenu() {
    this.open = true;
    if (this.highlighted < 0) this.highlighted = this.firstEnabled();
    return this.open;
  }
  closeMenu() { this.open = false; return false; }
  toggleMenu() { return this.open ? this.closeMenu() : this.openMenu(); }
  moveHighlight(delta) {
    if (!this.items.length) return -1;
    let index = this.highlighted;
    for (let step = 0; step < this.items.length; step++) {
      index = (index + delta + this.items.length) % this.items.length;
      if (!this.items[index].disabled && !this.items[index].separator) break;
    }
    this.highlighted = index;
    return index;
  }
  itemAt(localY) {
    const index = Math.floor((localY - this.y - 2) / this.itemHeight);
    return index >= 0 && index < this.items.length ? index : -1;
  }
  activate(index = this.highlighted, source = 'program') {
    const item = this.items[index];
    if (!item || item.disabled || item.separator) return false;
    this.highlighted = index;
    this.closeMenu();
    if (typeof item.action === 'function') item.action(item, { source, menu: this });
    this.emitChange({ index, label: item.label, source });
    return true;
  }
  handleMouse(event, local) {
    if (!this.open || !this.enabled) return false;
    const inside = this.contains(local.x, local.y);
    if (event.type === EventType.MouseMove && inside) {
      const index = this.itemAt(local.y);
      if (index >= 0 && !this.items[index].disabled) this.highlighted = index;
      return true;
    }
    if (event.type === EventType.MouseDown) {
      if (!inside) { this.closeMenu(); return true; }
      const index = this.itemAt(local.y);
      if (index >= 0) this.activate(index, 'mouse');
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (!this.open || event.type !== EventType.KeyDown) return false;
    switch (event.key) {
      case Key.ArrowDown: this.moveHighlight(1); return true;
      case Key.ArrowUp: this.moveHighlight(-1); return true;
      case Key.Home: this.highlighted = this.firstEnabled(); return true;
      case Key.End:
        this.highlighted = this.items.length - 1;
        if (this.items[this.highlighted]?.disabled) this.moveHighlight(-1);
        return true;
      case Key.Enter: case Key.Space: return this.activate(this.highlighted, 'keyboard');
      case Key.Escape: this.closeMenu(); return true;
      default: return false;
    }
  }
  describe() {
    const item = this.items[this.highlighted];
    return `${super.describe()}, ${this.open ? 'open' : 'closed'}` +
      (item ? `, highlighted ${item.label}` : '');
  }
  draw(fb, origin, theme) {
    if (!this.visible || !this.open) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x + 3, y + 3, this.width, this.height, c.borderDark);
    fb.fillRect(x, y, this.width, this.height, c.menuBg);
    fb.rect(x, y, this.width, this.height, c.border);
    this.items.forEach((item, index) => {
      const iy = y + 2 + index * this.itemHeight;
      if (item.separator) {
        fb.hline(x + 4, iy + Math.floor(this.itemHeight / 2), this.width - 8, c.scrollTrack);
        return;
      }
      const highlighted = index === this.highlighted && !item.disabled;
      if (highlighted) fb.fillRect(x + 2, iy, this.width - 4, this.itemHeight, c.menuHover);
      const color = item.disabled ? c.disabled
        : highlighted ? c.menuHoverText : c.menuText;
      if (item.checked) fb.drawText(x + 4, iy + 3, '*', color);
      fb.drawText(x + 14, iy + 3, item.label, color, { maxWidth: this.width - 50 });
      if (item.shortcut) {
        fb.drawText(x + this.width - measureText(item.shortcut) - 6, iy + 3,
          item.shortcut, color);
      }
    });
  }
}
export class MenuBar extends Widget {
  constructor(menus = [], options = {}) {
    super({ ...options, type: 'menubar', focusable: true });
    this.menus = menus.map((entry) => ({
      label: entry.label,
      menu: entry.menu instanceof Menu ? entry.menu : new Menu(entry.items ?? [], { label: entry.label }),
    }));
    this.activeIndex = -1;
    this.ariaRole = 'menubar';
    this.ariaLabel = options.ariaLabel ?? 'Menu bar';
  }
  labelRects() {
    let x = this.x + 2;
    return this.menus.map((entry) => {
      const width = measureText(entry.label) + 12;
      const rect = new Rect(x, this.y, width, this.height);
      x += width;
      return rect;
    });
  }
  openMenu(index) {
    this.menus.forEach((entry, i) => { if (i !== index) entry.menu.closeMenu(); });
    const entry = this.menus[index];
    if (!entry) { this.activeIndex = -1; return false; }
    const rect = this.labelRects()[index];
    entry.menu.x = rect.x;
    entry.menu.y = this.y + this.height;
    entry.menu.openMenu();
    this.activeIndex = index;
    return true;
  }
  closeMenus() {
    this.menus.forEach((entry) => entry.menu.closeMenu());
    this.activeIndex = -1;
  }
  get openMenuWidget() {
    return this.activeIndex >= 0 ? this.menus[this.activeIndex].menu : null;
  }
  handleMouse(event, local) {
    const open = this.openMenuWidget;
    if (open && event.type === EventType.MouseDown &&
        !this.contains(local.x, local.y)) {
      if (open.handleMouse(event, local)) {
        if (!open.open) this.activeIndex = -1;
        return true;
      }
    }
    if (open && event.type === EventType.MouseMove && open.contains(local.x, local.y)) {
      return open.handleMouse(event, local);
    }
    if (event.type !== EventType.MouseDown) return false;
    const rects = this.labelRects();
    const index = rects.findIndex((rect) => rect.contains(local.x, local.y));
    if (index < 0) return false;
    if (index === this.activeIndex) this.closeMenus();
    else this.openMenu(index);
    return true;
  }
  handleKey(event) {
    const open = this.openMenuWidget;
    if (!open) return false;
    if (event.type === EventType.KeyDown && event.key === Key.ArrowRight) {
      return this.openMenu((this.activeIndex + 1) % this.menus.length);
    }
    if (event.type === EventType.KeyDown && event.key === Key.ArrowLeft) {
      return this.openMenu((this.activeIndex - 1 + this.menus.length) % this.menus.length);
    }
    const handled = open.handleKey(event);
    if (!open.open) this.activeIndex = -1;
    return handled;
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x, y, this.width, this.height, c.button);
    fb.hline(x, y + this.height - 1, this.width, c.borderDark);
    const rects = this.labelRects();
    this.menus.forEach((entry, index) => {
      const rect = rects[index];
      if (index === this.activeIndex) {
        fb.fillRect(origin.x + rect.x, y, rect.width, this.height, c.selection);
      }
      fb.drawText(origin.x + rect.x + 6,
        y + Math.max(1, Math.floor((this.height - FONT_HEIGHT) / 2)),
        entry.label, index === this.activeIndex ? c.selectionText : c.buttonText);
    });
    const open = this.openMenuWidget;
    if (open) open.draw(fb, origin, theme);
  }
}
export class Panel extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'panel', focusable: false });
    this.children = [];
    this.title = options.title ?? '';
    this.ariaRole = 'group';
    this.ariaLabel = options.ariaLabel ?? this.title ?? 'Panel';
  }
  add(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove(child) {
    const index = this.children.indexOf(child);
    if (index < 0) return false;
    this.children.splice(index, 1);
    child.parent = null;
    return true;
  }
  clear() {
    for (const child of this.children) child.parent = null;
    this.children = [];
  }
  hitChild(localX, localY) {
    for (let i = this.children.length - 1; i >= 0; i--) {
      const child = this.children[i];
      if (child.visible && child.contains(localX - this.x, localY - this.y)) return child;
    }
    return null;
  }
  handleMouse(event, local) {
    const childLocal = { x: local.x - this.x, y: local.y - this.y };
    for (let i = this.children.length - 1; i >= 0; i--) {
      const child = this.children[i];
      if (!child.visible) continue;
      if (child.handleMouse(event, childLocal)) return true;
    }
    return this.contains(local.x, local.y) && event.type === EventType.MouseDown;
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const x = origin.x + this.x;
    const y = origin.y + this.y;
    fb.fillRect(x, y, this.width, this.height, c.windowBg);
    fb.bevel(x, y, this.width, this.height, c.borderLight, c.borderDark, true);
    if (this.title) {
      fb.drawText(x + 6, y + 3, this.title, c.windowText, { maxWidth: this.width - 12 });
    }
    const childOrigin = { x, y };
    for (const child of this.children) child.draw(fb, childOrigin, theme);
  }
}
export class ScrollBar extends Widget {
  constructor(options = {}) {
    super({ ...options, type: 'scrollbar', focusable: true });
    this.min = options.min ?? 0;
    this.max = options.max ?? 100;
    this.value = clamp(options.value ?? 0, this.min, this.max);
    this.pageSize = options.pageSize ?? 10;
    this.orientation = options.orientation ?? 'vertical';
    this.dragging = false;
    this.ariaRole = 'scrollbar';
  }
  get fraction() {
    return this.max === this.min ? 0 : (this.value - this.min) / (this.max - this.min);
  }
  setValue(value, source = 'program') {
    const next = clamp(value, this.min, this.max);
    if (next === this.value) return false;
    this.value = next;
    this.emitChange({ value: next, source });
    return true;
  }
  thumbRect() {
    const range = Math.max(1, this.max - this.min + this.pageSize);
    if (this.orientation === 'vertical') {
      const thumbH = Math.max(14, Math.floor(this.height * this.pageSize / range));
      const travel = this.height - thumbH;
      return new Rect(this.x + 1, this.y + Math.round(travel * this.fraction),
        this.width - 2, thumbH);
    }
    const thumbW = Math.max(14, Math.floor(this.width * this.pageSize / range));
    const travel = this.width - thumbW;
    return new Rect(this.x + Math.round(travel * this.fraction), this.y + 1,
      thumbW, this.height - 2);
  }
  valueAt(localX, localY) {
    const fraction = this.orientation === 'vertical'
      ? (localY - this.y) / Math.max(1, this.height)
      : (localX - this.x) / Math.max(1, this.width);
    return this.min + clamp(fraction, 0, 1) * (this.max - this.min);
  }
  handleMouse(event, local) {
    if (!this.enabled) return false;
    if (event.type === EventType.MouseDown && this.contains(local.x, local.y)) {
      this.dragging = true;
      this.setValue(this.valueAt(local.x, local.y), 'mouse');
      return true;
    }
    if (event.type === EventType.MouseMove && this.dragging) {
      this.setValue(this.valueAt(local.x, local.y), 'mouse-drag');
      return true;
    }
    if (event.type === EventType.MouseUp && this.dragging) {
      this.dragging = false;
      return true;
    }
    return false;
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    if (event.key === Key.ArrowDown || event.key === Key.ArrowRight) {
      this.setValue(this.value + 1, 'keyboard'); return true;
    }
    if (event.key === Key.ArrowUp || event.key === Key.ArrowLeft) {
      this.setValue(this.value - 1, 'keyboard'); return true;
    }
    if (event.key === Key.PageDown) { this.setValue(this.value + this.pageSize); return true; }
    if (event.key === Key.PageUp) { this.setValue(this.value - this.pageSize); return true; }
    return false;
  }
  draw(fb, origin, theme) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    fb.fillRect(origin.x + this.x, origin.y + this.y, this.width, this.height, c.scrollTrack);
    const thumb = this.thumbRect().offset(origin.x, origin.y);
    fb.fillRect(thumb.x, thumb.y, thumb.width, thumb.height, c.scrollThumb);
    fb.bevel(thumb.x, thumb.y, thumb.width, thumb.height, c.borderLight, c.borderDark, true);
    this.drawFocus(fb, origin, theme);
  }
}
export function isFocusableWidget(widget) {
  return !!widget && widget.visible && widget.enabled && widget.focusable;
}
export function collectWidgets(root) {
  const out = [];
  const visit = (widget) => {
    if (!widget) return;
    out.push(widget);
    for (const child of widget.children ?? []) visit(child);
    if (widget.menus) for (const entry of widget.menus) visit(entry.menu);
  };
  if (Array.isArray(root)) root.forEach(visit);
  else visit(root);
  return out;
}
