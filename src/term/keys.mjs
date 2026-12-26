export const Key = Object.freeze({
  ENTER: "Enter",
  ESCAPE: "Escape",
  BACKSPACE: "Backspace",
  TAB: "Tab",
  SPACE: " ",
  ARROW_UP: "ArrowUp",
  ARROW_DOWN: "ArrowDown",
  ARROW_LEFT: "ArrowLeft",
  ARROW_RIGHT: "ArrowRight",
  HOME: "Home",
  END: "End",
  PAGE_UP: "PageUp",
  PAGE_DOWN: "PageDown",
  INSERT: "Insert",
  DELETE: "Delete",
});
const ARROW_FINALS = Object.freeze({
  ArrowUp: "A",
  ArrowDown: "B",
  ArrowRight: "C",
  ArrowLeft: "D",
  Home: "H",
  End: "F",
});
const TILDE_CODES = Object.freeze({
  Insert: 2,
  Delete: 3,
  PageUp: 5,
  PageDown: 6,
  Home: 7,
  End: 8,
  F5: 15,
  F6: 17,
  F7: 18,
  F8: 19,
  F9: 20,
  F10: 21,
  F11: 23,
  F12: 24,
  F13: 25,
  F14: 26,
  F15: 28,
  F16: 29,
  F17: 31,
  F18: 32,
  F19: 33,
  F20: 34,
});
const SS3_FINALS = Object.freeze({
  F1: "P",
  F2: "Q",
  F3: "R",
  F4: "S",
});
const KEYPAD_SS3 = Object.freeze({
  "0": "p",
  "1": "q",
  "2": "r",
  "3": "s",
  "4": "t",
  "5": "u",
  "6": "v",
  "7": "w",
  "8": "x",
  "9": "y",
  "-": "m",
  ",": "l",
  ".": "n",
  Enter: "M",
  "+": "k",
  "/": "o",
  "*": "j",
  "=": "X",
});
const NAMED_CODEPOINTS = Object.freeze({
  Escape: 27,
  Enter: 13,
  Tab: 9,
  Backspace: 127,
  Space: 32,
  " ": 32,
});
export function modifierParam(event = {}) {
  let value = 1;
  if (event.shift) value += 1;
  if (event.alt || event.meta) value += 2;
  if (event.ctrl || event.control) value += 4;
  if (event.super || event.command) value += 8;
  if (event.hyper) value += 16;
  if (event.metaKey && event.alt) value += 0;
  return value;
}
export function hasModifiers(event = {}) {
  return Boolean(
    event.shift || event.alt || event.ctrl || event.control || event.meta || event.super,
  );
}
export function ctrlCharFor(key) {
  if (!key || key.length !== 1) return null;
  const lower = key.toLowerCase();
  if (lower >= "a" && lower <= "z") {
    return String.fromCharCode(lower.charCodeAt(0) - 96);
  }
  const map = {
    " ": "\x00",
    "@": "\x00",
    "[": "\x1b",
    "\\": "\x1c",
    "]": "\x1d",
    "^": "\x1e",
    _: "\x1f",
    "?": "\x7f",
    "/": "\x1f",
    "-": "\x1f",
    "2": "\x00",
    "3": "\x1b",
    "4": "\x1c",
    "5": "\x1d",
    "6": "\x1e",
    "7": "\x1f",
    "8": "\x7f",
  };
  return map[key] ?? null;
}
function kittyModifier(event) {
  return modifierParam(event);
}
export function encodeKittyKey(event, options = {}) {
  const flags = options.kittyFlags ?? 0;
  const key = event.key;
  const codepoint = NAMED_CODEPOINTS[key] ?? (key && [...key].length === 1 ? key.codePointAt(0) : null);
  if (codepoint === null) return null;
  const disambiguate = (flags & 1) !== 0;
  const reportEventTypes = (flags & 2) !== 0;
  const reportAlternate = (flags & 4) !== 0;
  const needsCsiU =
    disambiguate &&
    (event.ctrl || event.alt || event.super || key === "Escape" || key === "Enter" && event.shift);
  if (!needsCsiU && !reportEventTypes && !reportAlternate) return null;
  const mod = kittyModifier(event);
  let params = `${codepoint}`;
  if (reportAlternate && event.shiftedKey && event.shiftedKey !== key) {
    params += `:${event.shiftedKey.codePointAt(0)}`;
  }
  let sequence = `\x1b[${params}`;
  if (mod > 1 || reportEventTypes) {
    sequence += `;${mod}`;
    if (reportEventTypes) {
      const type = event.type === "keyup" || event.released ? 3 : event.repeat ? 2 : 1;
      sequence += `:${type}`;
    }
  }
  sequence += "u";
  return sequence;
}
export function encodeModifyOtherKeys(event, options = {}) {
  const level = options.modifyOtherKeys ?? 0;
  if (level <= 0) return null;
  const key = event.key;
  if (!key || [...key].length !== 1) return null;
  if (!event.ctrl && !event.alt && !(level >= 2 && event.shift)) return null;
  const codepoint = key.codePointAt(0);
  const mod = modifierParam(event);
  return `\x1b[27;${mod};${codepoint}~`;
}
export function encodeKey(event = {}, options = {}) {
  const key = event.key ?? event.name ?? "";
  if (!key) return "";
  if (event.type === "keyup" && !(options.kittyFlags & 2)) return "";
  const kitty = encodeKittyKey(event, options);
  if (kitty !== null && (options.kittyFlags ?? 0) > 0) return kitty;
  const modifyOther = encodeModifyOtherKeys(event, options);
  if (modifyOther !== null && !event.alt) return modifyOther;
  const mod = modifierParam(event);
  const appCursor = Boolean(options.applicationCursor);
  const appKeypad = Boolean(options.applicationKeypad);
  if (event.location === 3 || event.keypad) {
    const mapped = encodeKeypadKey(event, options);
    if (mapped !== null) return mapped;
  }
  switch (key) {
    case "Enter":
      if (event.shift || event.alt || event.ctrl) {
        if (options.kittyFlags) return encodeKittyKey({ ...event, key: "Enter" }, { kittyFlags: 1 });
      }
      return options.newlineMode ? "\r\n" : "\r";
    case "Escape":
      return "\x1b";
    case "Backspace":
      if (event.ctrl) return "\x08";
      if (event.alt) return "\x1b\x7f";
      return options.backspaceSendsDelete === false ? "\x08" : "\x7f";
    case "Tab":
      if (event.shift) return "\x1b[Z";
      if (event.ctrl) return "\x1b[1;5I";
      return "\t";
    case "Spacebar":
    case "Space":
      if (event.ctrl) return "\x00";
      if (event.alt) return "\x1b ";
      return " ";
    default:
      break;
  }
  if (Object.hasOwn(ARROW_FINALS, key)) {
    const final = ARROW_FINALS[key];
    if (mod > 1) return `\x1b[1;${mod}${final}`;
    if (appCursor) return `\x1bO${final}`;
    return `\x1b[${final}`;
  }
  if (key === "Home" || key === "End") {
    const final = key === "Home" ? "H" : "F";
    if (mod > 1) return `\x1b[1;${mod}${final}`;
    return appCursor ? `\x1bO${final}` : `\x1b[${final}`;
  }
  if (Object.hasOwn(SS3_FINALS, key)) {
    const final = SS3_FINALS[key];
    if (mod > 1) return `\x1b[1;${mod}${final}`;
    return `\x1bO${final}`;
  }
  if (Object.hasOwn(TILDE_CODES, key)) {
    const code = TILDE_CODES[key];
    if (key === "Home" || key === "End") {
      const final = key === "Home" ? "H" : "F";
      return mod > 1 ? `\x1b[1;${mod}${final}` : `\x1b[${final}`;
    }
    if (mod > 1) return `\x1b[${code};${mod}~`;
    return `\x1b[${code}~`;
  }
  if (/^F\d{1,2}$/u.test(key)) {
    const num = parseInt(key.slice(1), 10);
    if (num >= 13 && num <= 24) {
      const code = TILDE_CODES[`F${num}`] ?? num + 12;
      return mod > 1 ? `\x1b[${code};${mod}~` : `\x1b[${code}~`;
    }
    return "";
  }
  if ([...key].length === 1) {
    if (event.ctrl || event.control) {
      const ctrl = ctrlCharFor(key);
      if (ctrl !== null) {
        return event.alt ? `\x1b${ctrl}` : ctrl;
      }
      if (options.modifyOtherKeys) return encodeModifyOtherKeys(event, options) ?? key;
      return key;
    }
    const text = event.shift && event.shiftedKey ? event.shiftedKey : key;
    if (event.alt || event.meta) {
      if (options.altSendsEscape === false) return text;
      return `\x1b${text}`;
    }
    return text;
  }
  if (event.text) return String(event.text);
  return "";
}
export function encodeKeypadKey(event = {}, options = {}) {
  const key = event.key ?? "";
  if (!options.applicationKeypad) {
    if (key === "Enter") return options.newlineMode ? "\r\n" : "\r";
    if ([...key].length === 1) return key;
    return null;
  }
  const final = KEYPAD_SS3[key];
  if (!final) return null;
  const mod = modifierParam(event);
  if (mod > 1) return `\x1b[1;${mod}${final}`;
  return `\x1bO${final}`;
}
export function keyEventFromDom(event = {}) {
  return {
    key: event.key,
    code: event.code,
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
    meta: Boolean(event.metaKey),
    repeat: Boolean(event.repeat),
    location: event.location ?? 0,
    type: event.type ?? "keydown",
  };
}
export const MouseButton = Object.freeze({
  LEFT: 0,
  MIDDLE: 1,
  RIGHT: 2,
  WHEEL_UP: 64,
  WHEEL_DOWN: 65,
  WHEEL_LEFT: 66,
  WHEEL_RIGHT: 67,
  BACK: 128,
  FORWARD: 129,
  RELEASE: 3,
});
export function mouseButtonCode(event = {}) {
  if (event.type === "wheel" || event.wheelDeltaY || event.deltaY || event.deltaX) {
    if (Math.abs(event.deltaX ?? 0) > Math.abs(event.deltaY ?? 0)) {
      return (event.deltaX ?? 0) > 0 ? MouseButton.WHEEL_RIGHT : MouseButton.WHEEL_LEFT;
    }
    const delta = event.deltaY ?? event.wheelDeltaY ?? 0;
    return delta < 0 ? MouseButton.WHEEL_UP : MouseButton.WHEEL_DOWN;
  }
  if (event.button !== undefined && event.button !== null) {
    const map = [0, 1, 2, 128, 129];
    return map[event.button] ?? event.button;
  }
  if (event.buttons) {
    if (event.buttons & 1) return 0;
    if (event.buttons & 4) return 1;
    if (event.buttons & 2) return 2;
    if (event.buttons & 8) return 128;
    if (event.buttons & 16) return 129;
  }
  return 0;
}
export function mouseModifierBits(event = {}) {
  let bits = 0;
  if (event.shift) bits |= 4;
  if (event.alt || event.meta) bits |= 8;
  if (event.ctrl || event.control) bits |= 16;
  return bits;
}
export function encodeMouse(event = {}, options = {}) {
  const mode = options.mouseMode ?? "none";
  if (mode === "none" || mode === false) return "";
  const x = Math.max(1, Math.floor(event.x ?? event.col ?? 0) + (event.oneBased ? 0 : 1));
  const y = Math.max(1, Math.floor(event.y ?? event.row ?? 0) + (event.oneBased ? 0 : 1));
  const press = event.press !== false && event.type !== "mouseup" && event.type !== "release";
  const motion = event.type === "mousemove" || event.type === "motion" || event.motion;
  let button = mouseButtonCode(event);
  const isWheel = button >= 64 && button <= 67;
  if (!press && !isWheel && options.encoding !== "sgr" && options.encoding !== "sgrPixel") {
    button = MouseButton.RELEASE;
  }
  let code = button + mouseModifierBits(event);
  if (motion) code += 32;
  const encoding = options.encoding ?? "x10";
  if (encoding === "sgr" || encoding === "sgrPixel") {
    const final = press || isWheel ? "M" : "m";
    const px = encoding === "sgrPixel" ? Math.max(1, Math.floor(event.pixelX ?? x)) : x;
    const py = encoding === "sgrPixel" ? Math.max(1, Math.floor(event.pixelY ?? y)) : y;
    return `\x1b[<${code};${px};${py}${final}`;
  }
  if (encoding === "urxvt") {
    return `\x1b[${code + 32};${x};${y}M`;
  }
  if (encoding === "utf8") {
    return `\x1b[M${String.fromCodePoint(code + 32)}${String.fromCodePoint(x + 32)}${String.fromCodePoint(y + 32)}`;
  }
  const clamp = (v) => Math.min(223, Math.max(0, v));
  return `\x1b[M${String.fromCharCode(clamp(code + 32))}${String.fromCharCode(clamp(x + 32))}${String.fromCharCode(clamp(y + 32))}`;
}
export function shouldReportMouse(event = {}, options = {}) {
  const mode = options.mouseMode ?? "none";
  if (mode === "none") return false;
  const type = event.type ?? "mousedown";
  if (type === "mousedown" || type === "mouseup" || type === "wheel") return true;
  if (type === "mousemove" || type === "motion") {
    if (mode === "any") return true;
    if (mode === "drag" || mode === "button") return Boolean(event.buttons || event.dragging);
    return false;
  }
  return false;
}
export function encodeFocus(focused, options = {}) {
  if (!options.focusTracking) return "";
  return focused ? "\x1b[I" : "\x1b[O";
}
export function sanitizePaste(text) {
  return String(text ?? "")
    .replace(/\x1b\[200~/gu, "")
    .replace(/\x1b\[201~/gu, "")
    .replace(/\x1b/gu, "")
    .replace(/\r\n/gu, "\r")
    .replace(/\n/gu, "\r");
}
export function encodePaste(text, options = {}) {
  const clean = sanitizePaste(text);
  if (options.bracketedPaste) return `\x1b[200~${clean}\x1b[201~`;
  return clean;
}
export function encodeInBandResize(cols, rows, pixelWidth = 0, pixelHeight = 0) {
  return `\x1b[48;${rows};${cols};${pixelHeight};${pixelWidth}t`;
}
export function encodeCursorPositionReport(x, y, options = {}) {
  const row = Math.max(1, Math.floor(y) + 1);
  const col = Math.max(1, Math.floor(x) + 1);
  if (options.private) return `\x1b[?${row};${col}R`;
  return `\x1b[${row};${col}R`;
}
export function decodeMouseSgr(sequence) {
  const match = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/u.exec(String(sequence ?? ""));
  if (!match) return null;
  const code = parseInt(match[1], 10);
  return {
    button: code & 0x43,
    rawCode: code,
    shift: Boolean(code & 4),
    alt: Boolean(code & 8),
    ctrl: Boolean(code & 16),
    motion: Boolean(code & 32),
    x: parseInt(match[2], 10) - 1,
    y: parseInt(match[3], 10) - 1,
    press: match[4] === "M",
  };
}
export function describeKey(event = {}) {
  const parts = [];
  if (event.ctrl) parts.push("Ctrl");
  if (event.alt) parts.push("Alt");
  if (event.shift) parts.push("Shift");
  if (event.meta) parts.push("Meta");
  parts.push(event.key ?? "");
  return parts.filter(Boolean).join("+");
}
const KEY_ALIASES = Object.freeze({
  esc: "Escape",
  return: "Enter",
  space: " ",
  spc: " ",
  bs: "Backspace",
  del: "Delete",
  ins: "Insert",
  pgup: "PageUp",
  pgdn: "PageDown",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
});
export function parseKeyNotation(notation) {
  const raw = String(notation ?? "").trim();
  if (!raw) return null;
  const parts = raw.split("-").filter(Boolean);
  const event = { key: "", ctrl: false, alt: false, shift: false, meta: false };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const lower = part.toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast && (lower === "c" || lower === "ctrl" || lower === "control")) event.ctrl = true;
    else if (!isLast && (lower === "a" || lower === "alt" || lower === "m" || lower === "meta")) event.alt = true;
    else if (!isLast && (lower === "s" || lower === "shift")) event.shift = true;
    else if (!isLast && (lower === "d" || lower === "cmd" || lower === "super")) event.meta = true;
    else {
      event.key = KEY_ALIASES[lower] ?? (part.length === 1 ? part : capitalizeKey(part));
    }
  }
  if (event.key.length === 1 && event.key >= "A" && event.key <= "Z" && !event.ctrl) {
    event.shift = true;
  }
  return event;
}
function capitalizeKey(part) {
  if (/^f\d+$/iu.test(part)) return part.toUpperCase();
  return part.charAt(0).toUpperCase() + part.slice(1);
}
export function encodeKeyNotation(notation, options = {}) {
  const event = parseKeyNotation(notation);
  if (!event) return "";
  return encodeKey(event, options);
}
