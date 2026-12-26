import {
  applySgr,
  cloneAttrs,
  colorToRgb,
  defaultAttrs,
  formatOscColor,
  indexedColor,
  indexedToRgb,
  parseHexColor,
  rgbColor,
  translateCharsetChar,
} from "./attrs.mjs";
import { ScreenBuffer, lineText } from "./buffer.mjs";
import { VtParser, paramOrOne, paramValue } from "./parser.mjs";
import {
  encodeFocus,
  encodeInBandResize,
  encodeKey,
  encodeMouse,
  encodePaste,
  shouldReportMouse,
} from "./keys.mjs";
export const CursorStyle = Object.freeze({
  BLINKING_BLOCK: 1,
  STEADY_BLOCK: 2,
  BLINKING_UNDERLINE: 3,
  STEADY_UNDERLINE: 4,
  BLINKING_BAR: 5,
  STEADY_BAR: 6,
});
export const MouseMode = Object.freeze({
  NONE: "none",
  NORMAL: "normal",
  DRAG: "drag",
  ANY: "any",
});
const DEFAULT_PALETTE_SIZE = 256;
function base64Decode(text) {
  const clean = String(text ?? "").replace(/\s+/gu, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(clean, "base64").toString("utf-8");
  }
  const binary = atob(clean);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function base64Encode(text) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(String(text), "utf-8").toString("base64");
  }
  const bytes = new TextEncoder().encode(String(text));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
export class Terminal {
  constructor(options = {}) {
    this.cols = Math.max(1, Math.floor(options.cols ?? 80));
    this.rows = Math.max(1, Math.floor(options.rows ?? 24));
    this.scrollbackLimit = options.scrollback ?? 10000;
    this.tabWidth = options.tabWidth ?? 8;
    this.cellWidthPx = options.cellWidthPx ?? 9;
    this.cellHeightPx = options.cellHeightPx ?? 17;
    this.normalBuffer = new ScreenBuffer(this.cols, this.rows, {
      scrollback: this.scrollbackLimit,
      tabWidth: this.tabWidth,
    });
    this.altBuffer = new ScreenBuffer(this.cols, this.rows, {
      scrollback: 0,
      tabWidth: this.tabWidth,
    });
    this.activeBufferName = "normal";
    this.attrs = defaultAttrs();
    this.eraseAttrs = defaultAttrs();
    this.title = options.title ?? "";
    this.iconName = "";
    this.titleStack = [];
    this.cwd = null;
    this.bellCount = 0;
    this.clipboard = "";
    this.notifications = [];
    this.hyperlink = null;
    this.palette = new Map();
    this.defaultFg = options.defaultFg ? parseHexColor(options.defaultFg) : rgbColor(229, 229, 229);
    this.defaultBg = options.defaultBg ? parseHexColor(options.defaultBg) : rgbColor(0, 0, 0);
    this.cursorColor = null;
    this.onData = options.onData ?? null;
    this.onTitleChange = options.onTitleChange ?? null;
    this.onBell = options.onBell ?? null;
    this.onResize = options.onResize ?? null;
    this.onClipboard = options.onClipboard ?? null;
    this.onNotification = options.onNotification ?? null;
    this.onCwdChange = options.onCwdChange ?? null;
    this.responses = [];
    this.selection = null;
    this.searchState = null;
    this.shellMarks = [];
    this.resetModes();
    this.resetCharsets();
    this.savedCursor = null;
    this.savedCursorAlt = null;
    this.parser = new VtParser({
      print: (text) => this.printText(text),
      execute: (code) => this.executeControl(code),
      escDispatch: (intermediates, final) => this.escDispatch(intermediates, final),
      csiDispatch: (params, intermediates, final, privateMarker) =>
        this.csiDispatch(params, intermediates, final, privateMarker),
      oscDispatch: (payload) => this.oscDispatch(payload),
      dcsDispatch: (params, intermediates, final, payload, privateMarker) =>
        this.dcsDispatch(params, intermediates, final, payload, privateMarker),
      apcDispatch: (payload) => this.apcDispatch(payload),
      charsetDesignate: (target, charset) => this.designateCharset(target, charset),
    });
  }
  resetModes() {
    this.modes = {
      autowrap: true,
      origin: false,
      insert: false,
      cursorVisible: true,
      cursorBlinking: true,
      cursorStyle: CursorStyle.BLINKING_BLOCK,
      applicationCursor: false,
      applicationKeypad: false,
      bracketedPaste: false,
      mouseMode: MouseMode.NONE,
      mouseEncoding: "x10",
      focusTracking: false,
      reverseVideo: false,
      newlineMode: false,
      localEcho: false,
      sendReceive: true,
      keyboardLocked: false,
      smoothScroll: false,
      column132: false,
      alternateScreen: false,
      saveCursorOnAlt: false,
      wraparoundReverse: false,
      modifyOtherKeys: 0,
      kittyFlags: 0,
      kittyFlagStack: [],
      inBandResize: false,
      synchronizedOutput: false,
      graphemeClustering: false,
      colorSchemeUpdates: false,
      leftRightMarginMode: false,
      protectedMode: false,
      decPrivate: new Map(),
      ansiModes: new Map(),
    };
  }
  resetCharsets() {
    this.charsets = { G0: "B", G1: "B", G2: "B", G3: "B" };
    this.activeCharset = "G0";
    this.singleShift = null;
  }
  get buffer() {
    return this.activeBufferName === "alt" ? this.altBuffer : this.normalBuffer;
  }
  get cursorX() {
    return this.buffer.cursorX;
  }
  get cursorY() {
    return this.buffer.cursorY;
  }
  get isAltScreen() {
    return this.activeBufferName === "alt";
  }
  write(data) {
    this.parser.feed(data);
    return this;
  }
  writeln(data = "") {
    this.write(`${data}\r\n`);
    return this;
  }
  respond(data) {
    this.responses.push(data);
    this.onData?.(data);
  }
  drainResponses() {
    const out = this.responses.join("");
    this.responses.length = 0;
    return out;
  }
  printText(text) {
    for (const rawCh of text) {
      let ch = rawCh;
      const charsetName = this.singleShift ?? this.activeCharset;
      const charset = this.charsets[charsetName] ?? "B";
      ch = translateCharsetChar(ch, charset);
      if (this.singleShift) this.singleShift = null;
      const attrs = cloneAttrs(this.attrs);
      attrs.hyperlink = this.hyperlink ? { ...this.hyperlink } : null;
      this.buffer.putChar(ch, attrs, {
        autowrap: this.modes.autowrap,
        insertMode: this.modes.insert,
        eraseAttrs: this.currentEraseAttrs(),
      });
    }
  }
  currentEraseAttrs() {
    const attrs = defaultAttrs();
    attrs.bg = this.attrs.bg ? { ...this.attrs.bg } : null;
    if (this.attrs.reverse) {
      attrs.bg = this.attrs.fg ? { ...this.attrs.fg } : null;
    }
    return attrs;
  }
  executeControl(code) {
    switch (code) {
      case 0x07:
        this.bellCount += 1;
        this.onBell?.();
        break;
      case 0x08:
        this.buffer.backspace();
        break;
      case 0x09:
        this.buffer.tab(1);
        break;
      case 0x0a:
      case 0x0b:
      case 0x0c:
        if (this.modes.newlineMode) this.buffer.carriageReturn();
        this.buffer.index(this.currentEraseAttrs());
        break;
      case 0x0d:
        this.buffer.carriageReturn();
        break;
      case 0x0e:
        this.activeCharset = "G1";
        break;
      case 0x0f:
        this.activeCharset = "G0";
        break;
      case 0x00:
      case 0x7f:
        break;
      default:
        break;
    }
  }
  designateCharset(target, charset) {
    const map = { "(": "G0", ")": "G1", "*": "G2", "+": "G3", "-": "G1", ".": "G2", "/": "G3" };
    const slot = map[target];
    if (slot) this.charsets[slot] = charset;
  }
  saveCursor() {
    const saved = {
      x: this.buffer.cursorX,
      y: this.buffer.cursorY,
      pendingWrap: this.buffer.pendingWrap,
      attrs: cloneAttrs(this.attrs),
      charsets: { ...this.charsets },
      activeCharset: this.activeCharset,
      origin: this.modes.origin,
      autowrap: this.modes.autowrap,
    };
    if (this.isAltScreen) this.savedCursorAlt = saved;
    else this.savedCursor = saved;
    return saved;
  }
  restoreCursor() {
    const saved = this.isAltScreen ? this.savedCursorAlt : this.savedCursor;
    if (!saved) {
      this.buffer.moveCursor(0, 0);
      this.attrs = defaultAttrs();
      return false;
    }
    this.buffer.cursorX = this.buffer.clampX(saved.x);
    this.buffer.cursorY = this.buffer.clampY(saved.y);
    this.buffer.pendingWrap = Boolean(saved.pendingWrap);
    this.attrs = cloneAttrs(saved.attrs);
    this.charsets = { ...saved.charsets };
    this.activeCharset = saved.activeCharset;
    this.modes.origin = saved.origin;
    this.modes.autowrap = saved.autowrap;
    return true;
  }
  escDispatch(intermediates, final) {
    if (intermediates === "#") {
      if (final === "8") this.decaln();
      return;
    }
    if (intermediates !== "") return;
    switch (final) {
      case "7":
        this.saveCursor();
        break;
      case "8":
        this.restoreCursor();
        break;
      case "=":
        this.modes.applicationKeypad = true;
        break;
      case ">":
        this.modes.applicationKeypad = false;
        break;
      case "D":
        this.buffer.index(this.currentEraseAttrs());
        break;
      case "E":
        this.buffer.newline(this.currentEraseAttrs());
        break;
      case "H":
        this.buffer.setTabStop();
        break;
      case "M":
        this.buffer.reverseIndex(this.currentEraseAttrs());
        break;
      case "N":
        this.singleShift = "G2";
        break;
      case "O":
        this.singleShift = "G3";
        break;
      case "c":
        this.fullReset();
        break;
      case "l":
        this.fullReset();
        break;
      case "n":
        this.activeCharset = "G2";
        break;
      case "o":
        this.activeCharset = "G3";
        break;
      case "~":
        this.activeCharset = "G1";
        break;
      case "\\":
        break;
      default:
        break;
    }
  }
  decaln() {
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        this.buffer.setCell(x, y, {
          ch: "E",
          width: 1,
          attrs: cloneAttrs(this.attrs),
          dirty: true,
        });
      }
      this.buffer.lines[y].wrapped = false;
    }
    this.buffer.moveCursor(0, 0);
  }
  fullReset() {
    this.normalBuffer.reset();
    this.altBuffer.reset();
    this.activeBufferName = "normal";
    this.attrs = defaultAttrs();
    this.title = "";
    this.iconName = "";
    this.titleStack = [];
    this.hyperlink = null;
    this.selection = null;
    this.palette.clear();
    this.resetModes();
    this.resetCharsets();
    this.savedCursor = null;
    this.savedCursorAlt = null;
  }
  softReset() {
    this.attrs = defaultAttrs();
    this.modes.insert = false;
    this.modes.origin = false;
    this.modes.autowrap = true;
    this.modes.cursorVisible = true;
    this.modes.applicationCursor = false;
    this.modes.applicationKeypad = false;
    this.buffer.resetScrollRegion();
    this.buffer.resetMargins();
    this.resetCharsets();
  }
  originOffsetY() {
    return this.modes.origin ? this.buffer.scrollTop : 0;
  }
  originOffsetX() {
    return this.modes.origin || this.modes.leftRightMarginMode ? this.buffer.marginLeft : 0;
  }
  moveTo(x, y) {
    const maxY = this.modes.origin ? this.buffer.scrollBottom : this.rows - 1;
    const maxX = this.modes.origin ? this.buffer.marginRight : this.cols - 1;
    const cx = Math.max(this.originOffsetX(), Math.min(maxX, this.originOffsetX() + x));
    const cy = Math.max(this.originOffsetY(), Math.min(maxY, this.originOffsetY() + y));
    this.buffer.moveCursor(cx, cy);
  }
  csiDispatch(params, intermediates, final, privateMarker) {
    if (final === "u" && ["<", ">", "=", "?"].includes(privateMarker)) {
      this.csiPrivate(params, privateMarker, final);
      return;
    }
    if (privateMarker === "?") {
      this.csiPrivate(params, intermediates, final);
      return;
    }
    if (privateMarker === ">") {
      this.csiSecondary(params, intermediates, final);
      return;
    }
    if (privateMarker === "=") {
      if (final === "c") this.respond("\x1b[=0;0c");
      return;
    }
    if (intermediates === " ") {
      if (final === "q") this.setCursorStyle(paramValue(params, 0, 0));
      else if (final === "t") this.modes.smoothScroll = false;
      return;
    }
    if (intermediates === "!") {
      if (final === "p") this.softReset();
      return;
    }
    if (intermediates === '"') {
      if (final === "q") {
        const value = paramValue(params, 0, 0);
        this.modes.protectedMode = value === 1;
        this.attrs.protected = value === 1;
      }
      return;
    }
    if (intermediates === "$") {
      this.csiDollar(params, final);
      return;
    }
    if (intermediates === "'") {
      if (final === "}") this.buffer.insertChars(paramOrOne(params, 0), this.currentEraseAttrs());
      else if (final === "~") this.buffer.deleteChars(paramOrOne(params, 0), this.currentEraseAttrs());
      return;
    }
    const n = paramOrOne(params, 0);
    const buf = this.buffer;
    switch (final) {
      case "@":
        buf.insertChars(n, this.currentEraseAttrs());
        break;
      case "A":
        buf.moveCursor(buf.cursorX, Math.max(this.originOffsetY(), buf.cursorY - n));
        break;
      case "B":
        buf.moveCursor(buf.cursorX, Math.min(this.rows - 1, buf.cursorY + n));
        break;
      case "C":
      case "a":
        buf.moveCursor(Math.min(buf.marginRight, buf.cursorX + n), buf.cursorY);
        break;
      case "D":
        buf.moveCursor(Math.max(buf.marginLeft, buf.cursorX - n), buf.cursorY);
        break;
      case "E":
        buf.moveCursor(buf.marginLeft, Math.min(this.rows - 1, buf.cursorY + n));
        break;
      case "F":
        buf.moveCursor(buf.marginLeft, Math.max(0, buf.cursorY - n));
        break;
      case "G":
      case "`":
        buf.moveCursor(buf.marginLeft + paramOrOne(params, 0) - 1, buf.cursorY);
        break;
      case "H":
      case "f":
        this.moveTo(paramOrOne(params, 1) - 1, paramOrOne(params, 0) - 1);
        break;
      case "I":
        buf.tab(n);
        break;
      case "J":
        buf.eraseDisplay(paramValue(params, 0, 0), this.currentEraseAttrs());
        break;
      case "K":
        buf.eraseLine(paramValue(params, 0, 0), this.currentEraseAttrs());
        break;
      case "L":
        buf.insertLines(n, this.currentEraseAttrs());
        buf.cursorX = buf.marginLeft;
        break;
      case "M":
        buf.deleteLines(n, this.currentEraseAttrs());
        buf.cursorX = buf.marginLeft;
        break;
      case "P":
        buf.deleteChars(n, this.currentEraseAttrs());
        break;
      case "S":
        buf.scrollUp(n, buf.scrollTop, buf.scrollBottom, this.currentEraseAttrs());
        break;
      case "T":
        if (params.length <= 1) {
          buf.scrollDown(n, buf.scrollTop, buf.scrollBottom, this.currentEraseAttrs());
        }
        break;
      case "X":
        buf.eraseChars(n, this.currentEraseAttrs());
        break;
      case "Z":
        buf.backTab(n);
        break;
      case "b":
        buf.repeatLastChar(n, this.attrs, {
          autowrap: this.modes.autowrap,
          insertMode: this.modes.insert,
          eraseAttrs: this.currentEraseAttrs(),
        });
        break;
      case "c":
        this.respond("\x1b[?62;22c");
        break;
      case "d":
        buf.moveCursor(buf.cursorX, this.originOffsetY() + paramOrOne(params, 0) - 1);
        break;
      case "e":
        buf.moveCursor(buf.cursorX, Math.min(this.rows - 1, buf.cursorY + n));
        break;
      case "g":
        if (paramValue(params, 0, 0) === 3) buf.clearAllTabStops();
        else buf.clearTabStop();
        break;
      case "h":
        this.setAnsiModes(params, true);
        break;
      case "l":
        this.setAnsiModes(params, false);
        break;
      case "m":
        applySgr(this.attrs, params.length === 0 ? [0] : params);
        break;
      case "n":
        this.deviceStatusReport(paramValue(params, 0, 0), false);
        break;
      case "q":
        if (intermediates === "") this.modes.cursorStyle = this.modes.cursorStyle;
        break;
      case "r": {
        const top = paramOrOne(params, 0) - 1;
        const bottom = params.length > 1 && params[1] !== null ? params[1] - 1 : this.rows - 1;
        buf.setScrollRegion(top, bottom);
        this.moveTo(0, 0);
        break;
      }
      case "s":
        if (params.length === 0) this.saveCursor();
        else {
          const left = paramOrOne(params, 0) - 1;
          const right = params.length > 1 && params[1] !== null ? params[1] - 1 : this.cols - 1;
          if (this.modes.leftRightMarginMode) {
            buf.setMargins(left, right);
            this.moveTo(0, 0);
          } else this.saveCursor();
        }
        break;
      case "t":
        this.windowManipulation(params);
        break;
      case "u":
        this.handleKittyCsiU(params, intermediates);
        break;
      case "x":
        this.respond(`\x1b[2;1;1;${this.rows};${this.cols};1;0x`);
        break;
      default:
        break;
    }
  }
  handleKittyCsiU(params, intermediates) {
    if (intermediates === ">") return;
    if (intermediates === "=") {
      const flags = paramValue(params, 0, 0);
      const mode = paramValue(params, 1, 1);
      if (mode === 1) this.modes.kittyFlags = flags;
      else if (mode === 2) this.modes.kittyFlags |= flags;
      else if (mode === 3) this.modes.kittyFlags &= ~flags;
      return;
    }
    if (intermediates === "?") {
      this.respond(`\x1b[?${this.modes.kittyFlags}u`);
      return;
    }
    if (params.length === 0) this.restoreCursor();
  }
  csiSecondary(params, intermediates, final) {
    if (final === "c") {
      this.respond("\x1b[>0;276;0c");
      return;
    }
    if (final === "m") {
      const resource = paramValue(params, 0, 0);
      const value = paramValue(params, 1, 0);
      if (resource === 4) this.modes.modifyOtherKeys = value;
      return;
    }
    if (final === "q") {
      this.respond("\x1b[>0;276;0c");
    }
    if (intermediates === ">" && final === "u") {
      const flags = paramValue(params, 0, 0);
      this.modes.kittyFlagStack.push(this.modes.kittyFlags);
      this.modes.kittyFlags = flags;
    }
  }
  csiDollar(params, final) {
    const buf = this.buffer;
    if (final === "p") {
      const mode = paramValue(params, 0, 0);
      const value = this.queryAnsiMode(mode);
      this.respond(`\x1b[${mode};${value}$y`);
      return;
    }
    if (final === "q") return;
    if (final === "r") {
      const [top, left, bottom, right] = [0, 1, 2, 3].map((i) => paramOrOne(params, i) - 1);
      buf.applyAttrsToRect(left, top, right, bottom, (attrs) => {
        attrs.reverse = !attrs.reverse;
      });
      return;
    }
    if (final === "v") {
      const [srcTop, srcLeft, srcBottom, srcRight, , dstTop, dstLeft] =
        [0, 1, 2, 3, 4, 5, 6].map((i) => paramOrOne(params, i) - 1);
      buf.copyRect(srcLeft, srcTop, srcRight, srcBottom, dstLeft, dstTop);
      return;
    }
    if (final === "x" || final === "z" || final === "{") {
      const [top, left, bottom, right] = [1, 2, 3, 4].map((i) => paramOrOne(params, i) - 1);
      if (final === "x") {
        const ch = String.fromCodePoint(paramValue(params, 0, 32));
        buf.fillRect(left, top, right, bottom, ch, this.attrs);
      } else {
        buf.eraseRect(left, top, right, bottom, this.currentEraseAttrs());
      }
    }
  }
  queryAnsiMode(mode) {
    if (mode === 4) return this.modes.insert ? 1 : 2;
    if (mode === 20) return this.modes.newlineMode ? 1 : 2;
    if (mode === 12) return this.modes.localEcho ? 2 : 1;
    const stored = this.modes.ansiModes.get(mode);
    if (stored === undefined) return 0;
    return stored ? 1 : 2;
  }
  queryDecMode(mode) {
    const table = {
      1: this.modes.applicationCursor,
      5: this.modes.reverseVideo,
      6: this.modes.origin,
      7: this.modes.autowrap,
      12: this.modes.cursorBlinking,
      25: this.modes.cursorVisible,
      47: this.isAltScreen,
      69: this.modes.leftRightMarginMode,
      1000: this.modes.mouseMode === MouseMode.NORMAL,
      1002: this.modes.mouseMode === MouseMode.DRAG,
      1003: this.modes.mouseMode === MouseMode.ANY,
      1004: this.modes.focusTracking,
      1005: this.modes.mouseEncoding === "utf8",
      1006: this.modes.mouseEncoding === "sgr",
      1015: this.modes.mouseEncoding === "urxvt",
      1016: this.modes.mouseEncoding === "sgrPixel",
      1047: this.isAltScreen,
      1048: this.modes.saveCursorOnAlt,
      1049: this.isAltScreen,
      2004: this.modes.bracketedPaste,
      2026: this.modes.synchronizedOutput,
      2048: this.modes.inBandResize,
    };
    if (Object.hasOwn(table, mode)) return table[mode] ? 1 : 2;
    const stored = this.modes.decPrivate.get(mode);
    if (stored === undefined) return 0;
    return stored ? 1 : 2;
  }
  setAnsiModes(params, enabled) {
    for (const raw of params) {
      const mode = Array.isArray(raw) ? raw[0] : raw;
      if (mode === null || mode === undefined) continue;
      this.modes.ansiModes.set(mode, enabled);
      if (mode === 4) this.modes.insert = enabled;
      else if (mode === 12) this.modes.localEcho = !enabled;
      else if (mode === 20) this.modes.newlineMode = enabled;
    }
  }
  setCursorStyle(value) {
    if (value === 0) {
      this.modes.cursorStyle = CursorStyle.BLINKING_BLOCK;
      this.modes.cursorBlinking = true;
      return;
    }
    if (value >= 1 && value <= 6) {
      this.modes.cursorStyle = value;
      this.modes.cursorBlinking = value % 2 === 1;
    }
  }
  deviceStatusReport(code, isPrivate) {
    if (isPrivate) {
      if (code === 15) this.respond("\x1b[?13n");
      else if (code === 25) this.respond("\x1b[?20n");
      else if (code === 26) this.respond("\x1b[?27;1;0;0n");
      else if (code === 53) this.respond("\x1b[?53n");
      else if (code === 62) this.respond("\x1b[?62;0n");
      else if (code === 63) this.respond("\x1b[?63;0n");
      else if (code === 75) this.respond("\x1b[?70n");
      else if (code === 85) this.respond("\x1b[?83n");
      return;
    }
    if (code === 5) this.respond("\x1b[0n");
    else if (code === 6) {
      const row = this.buffer.cursorY - this.originOffsetY() + 1;
      const col = this.buffer.cursorX - this.originOffsetX() + 1;
      this.respond(`\x1b[${row};${col}R`);
    }
  }
  windowManipulation(params) {
    const op = paramValue(params, 0, 0);
    const pixelWidth = this.cols * this.cellWidthPx;
    const pixelHeight = this.rows * this.cellHeightPx;
    switch (op) {
      case 11:
        this.respond("\x1b[1t");
        break;
      case 13:
        this.respond("\x1b[3;0;0t");
        break;
      case 14:
        this.respond(`\x1b[4;${pixelHeight};${pixelWidth}t`);
        break;
      case 15:
        this.respond(`\x1b[5;${pixelHeight};${pixelWidth}t`);
        break;
      case 16:
        this.respond(`\x1b[6;${this.cellHeightPx};${this.cellWidthPx}t`);
        break;
      case 18:
        this.respond(`\x1b[8;${this.rows};${this.cols}t`);
        break;
      case 19:
        this.respond(`\x1b[9;${this.rows};${this.cols}t`);
        break;
      case 20:
        this.respond(`\x1b]L${this.iconName}\x1b\\`);
        break;
      case 21:
        this.respond(`\x1b]l${this.title}\x1b\\`);
        break;
      case 22:
        this.titleStack.push({ title: this.title, iconName: this.iconName });
        break;
      case 23: {
        const saved = this.titleStack.pop();
        if (saved) this.setTitle(saved.title, saved.iconName);
        break;
      }
      default:
        break;
    }
  }
  setTitle(title, iconName = null) {
    this.title = String(title ?? "");
    if (iconName !== null) this.iconName = String(iconName);
    this.onTitleChange?.(this.title, this.iconName);
  }
  csiPrivate(params, intermediates, final) {
    if (final === "h" || final === "l") {
      const enabled = final === "h";
      for (const raw of params) {
        const mode = Array.isArray(raw) ? raw[0] : raw;
        if (mode !== null && mode !== undefined) this.setDecMode(mode, enabled);
      }
      return;
    }
    if (final === "n") {
      this.deviceStatusReport(paramValue(params, 0, 0), true);
      return;
    }
    if (final === "c") {
      this.respond("\x1b[?62;22c");
      return;
    }
    if (intermediates === "$" && final === "p") {
      const mode = paramValue(params, 0, 0);
      this.respond(`\x1b[?${mode};${this.queryDecMode(mode)}$y`);
      return;
    }
    if (final === "u" && intermediates === "?") {
      this.respond(`\x1b[?${this.modes.kittyFlags}u`);
      return;
    }
    if (final === "u" && intermediates === ">") {
      this.modes.kittyFlagStack.push(this.modes.kittyFlags);
      this.modes.kittyFlags = paramValue(params, 0, 0);
      return;
    }
    if (final === "u" && intermediates === "<") {
      const count = paramOrOne(params, 0);
      for (let i = 0; i < count; i++) {
        this.modes.kittyFlags = this.modes.kittyFlagStack.pop() ?? 0;
      }
      return;
    }
    if (final === "u" && intermediates === "=") {
      const flags = paramValue(params, 0, 0);
      const mode = paramValue(params, 1, 1);
      if (mode === 1) this.modes.kittyFlags = flags;
      else if (mode === 2) this.modes.kittyFlags |= flags;
      else if (mode === 3) this.modes.kittyFlags &= ~flags;
      return;
    }
    if (final === "J") {
      this.buffer.eraseDisplay(paramValue(params, 0, 0), this.currentEraseAttrs());
      return;
    }
    if (final === "K") {
      this.buffer.eraseLine(paramValue(params, 0, 0), this.currentEraseAttrs());
    }
  }
  setDecMode(mode, enabled) {
    this.modes.decPrivate.set(mode, enabled);
    switch (mode) {
      case 1:
        this.modes.applicationCursor = enabled;
        break;
      case 3:
        this.modes.column132 = enabled;
        this.buffer.eraseDisplay(2, this.currentEraseAttrs());
        this.buffer.moveCursor(0, 0);
        break;
      case 4:
        this.modes.smoothScroll = enabled;
        break;
      case 5:
        this.modes.reverseVideo = enabled;
        break;
      case 6:
        this.modes.origin = enabled;
        this.moveTo(0, 0);
        break;
      case 7:
        this.modes.autowrap = enabled;
        if (!enabled) this.buffer.pendingWrap = false;
        break;
      case 12:
        this.modes.cursorBlinking = enabled;
        break;
      case 25:
        this.modes.cursorVisible = enabled;
        break;
      case 40:
        break;
      case 45:
        this.modes.wraparoundReverse = enabled;
        break;
      case 47:
      case 1047:
        if (enabled) this.switchToAlt(false);
        else this.switchToNormal(false);
        break;
      case 69:
        this.modes.leftRightMarginMode = enabled;
        if (!enabled) this.buffer.resetMargins();
        break;
      case 80:
        break;
      case 1000:
        this.modes.mouseMode = enabled ? MouseMode.NORMAL : MouseMode.NONE;
        break;
      case 1002:
        this.modes.mouseMode = enabled ? MouseMode.DRAG : MouseMode.NONE;
        break;
      case 1003:
        this.modes.mouseMode = enabled ? MouseMode.ANY : MouseMode.NONE;
        break;
      case 1004:
        this.modes.focusTracking = enabled;
        break;
      case 1005:
        this.modes.mouseEncoding = enabled ? "utf8" : "x10";
        break;
      case 1006:
        this.modes.mouseEncoding = enabled ? "sgr" : "x10";
        break;
      case 1015:
        this.modes.mouseEncoding = enabled ? "urxvt" : "x10";
        break;
      case 1016:
        this.modes.mouseEncoding = enabled ? "sgrPixel" : "x10";
        break;
      case 1048:
        this.modes.saveCursorOnAlt = enabled;
        if (enabled) this.saveCursor();
        else this.restoreCursor();
        break;
      case 1049:
        if (enabled) {
          this.saveCursor();
          this.switchToAlt(true);
        } else {
          this.switchToNormal(true);
          this.restoreCursor();
        }
        break;
      case 2004:
        this.modes.bracketedPaste = enabled;
        break;
      case 2026:
        this.modes.synchronizedOutput = enabled;
        break;
      case 2027:
        this.modes.graphemeClustering = enabled;
        break;
      case 2031:
        this.modes.colorSchemeUpdates = enabled;
        break;
      case 2048:
        this.modes.inBandResize = enabled;
        if (enabled) {
          this.respond(encodeInBandResize(this.cols, this.rows, this.cols * this.cellWidthPx, this.rows * this.cellHeightPx));
        }
        break;
      default:
        break;
    }
  }
  switchToAlt(clear) {
    if (this.activeBufferName === "alt") {
      if (clear) this.altBuffer.eraseDisplay(2, null);
      return;
    }
    this.activeBufferName = "alt";
    this.modes.alternateScreen = true;
    if (clear) {
      this.altBuffer.reset();
    }
    this.altBuffer.markAllDirty();
    this.selection = null;
  }
  switchToNormal(clearAlt) {
    if (this.activeBufferName === "normal") return;
    if (clearAlt) this.altBuffer.reset();
    this.activeBufferName = "normal";
    this.modes.alternateScreen = false;
    this.normalBuffer.markAllDirty();
    this.selection = null;
  }
  oscDispatch(payload) {
    const semi = payload.indexOf(";");
    const codeText = semi >= 0 ? payload.slice(0, semi) : payload;
    const rest = semi >= 0 ? payload.slice(semi + 1) : "";
    const code = parseInt(codeText, 10);
    if (Number.isNaN(code)) return;
    switch (code) {
      case 0:
        this.setTitle(rest, rest);
        break;
      case 1:
        this.iconName = rest;
        this.onTitleChange?.(this.title, this.iconName);
        break;
      case 2:
        this.setTitle(rest);
        break;
      case 4:
        this.handleOscPalette(rest);
        break;
      case 7: {
        this.cwd = rest;
        this.onCwdChange?.(rest);
        break;
      }
      case 8:
        this.handleOscHyperlink(rest);
        break;
      case 9:
      case 777: {
        const message = code === 777 ? rest.replace(/^notify;/u, "") : rest;
        this.notifications.push(message);
        this.onNotification?.(message);
        break;
      }
      case 10:
        this.handleOscDynamicColor(10, rest);
        break;
      case 11:
        this.handleOscDynamicColor(11, rest);
        break;
      case 12:
        this.handleOscDynamicColor(12, rest);
        break;
      case 17:
      case 19:
        this.handleOscDynamicColor(code, rest);
        break;
      case 52:
        this.handleOscClipboard(rest);
        break;
      case 104:
        if (rest === "") this.palette.clear();
        else {
          for (const part of rest.split(";")) this.palette.delete(parseInt(part, 10));
        }
        break;
      case 110:
        this.defaultFg = rgbColor(229, 229, 229);
        break;
      case 111:
        this.defaultBg = rgbColor(0, 0, 0);
        break;
      case 112:
        this.cursorColor = null;
        break;
      case 133:
        this.shellMarks.push({
          kind: rest.split(";")[0] ?? "",
          row: this.buffer.viewportToAbsolute(this.buffer.cursorY),
          col: this.buffer.cursorX,
          raw: rest,
        });
        break;
      default:
        break;
    }
  }
  handleOscPalette(rest) {
    const parts = rest.split(";");
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const index = parseInt(parts[i], 10);
      const value = parts[i + 1];
      if (Number.isNaN(index) || index < 0 || index >= DEFAULT_PALETTE_SIZE) continue;
      if (value === "?") {
        const color = this.palette.get(index) ?? indexedColor(index);
        this.respond(`\x1b]4;${index};${formatOscColor(color)}\x07`);
      } else {
        const parsed = parseHexColor(value);
        if (parsed) this.palette.set(index, parsed);
      }
    }
  }
  handleOscDynamicColor(code, rest) {
    const current = code === 10 ? this.defaultFg : code === 11 ? this.defaultBg : this.cursorColor;
    if (rest === "?") {
      const color = current ?? (code === 11 ? rgbColor(0, 0, 0) : rgbColor(229, 229, 229));
      this.respond(`\x1b]${code};${formatOscColor(color)}\x07`);
      return;
    }
    const parsed = parseHexColor(rest.split(";")[0]);
    if (!parsed) return;
    if (code === 10) this.defaultFg = parsed;
    else if (code === 11) this.defaultBg = parsed;
    else if (code === 12) this.cursorColor = parsed;
  }
  handleOscHyperlink(rest) {
    const semi = rest.indexOf(";");
    if (semi < 0) {
      this.hyperlink = null;
      return;
    }
    const paramsText = rest.slice(0, semi);
    const uri = rest.slice(semi + 1);
    if (uri === "") {
      this.hyperlink = null;
      return;
    }
    let id = null;
    for (const part of paramsText.split(":")) {
      if (part.startsWith("id=")) id = part.slice(3);
    }
    this.hyperlink = { uri, id };
  }
  handleOscClipboard(rest) {
    const semi = rest.indexOf(";");
    const selection = semi >= 0 ? rest.slice(0, semi) : "c";
    const data = semi >= 0 ? rest.slice(semi + 1) : "";
    if (data === "?") {
      this.respond(`\x1b]52;${selection};${base64Encode(this.clipboard)}\x07`);
      return;
    }
    try {
      this.clipboard = base64Decode(data);
      this.onClipboard?.(this.clipboard, selection);
    } catch {
      this.clipboard = "";
    }
  }
  dcsDispatch(params, intermediates, final, payload, privateMarker) {
    if (intermediates === "$" && final === "q") {
      this.handleDecrqss(payload);
      return;
    }
    if (intermediates === "+" && final === "q") {
      this.handleXtgettcap(payload);
      return;
    }
    if (privateMarker === "+" || intermediates === "+") {
      return;
    }
    if (final === "q" && payload.startsWith("+q")) {
      this.handleXtgettcap(payload.slice(2));
      return;
    }
    if (payload.startsWith("+q")) {
      this.handleXtgettcap(payload.slice(2));
      return;
    }
    if (intermediates === "" && final === "q") {
      this.sixelData = payload;
    }
  }
  handleDecrqss(request) {
    const map = {
      m: () => {
        const codes = [];
        if (this.attrs.bold) codes.push(1);
        if (this.attrs.italic) codes.push(3);
        if (this.attrs.underline) codes.push(4);
        return codes.length ? codes.join(";") : "0";
      },
      r: () => `${this.buffer.scrollTop + 1};${this.buffer.scrollBottom + 1}`,
      s: () => `${this.buffer.marginLeft + 1};${this.buffer.marginRight + 1}`,
      " q": () => `${this.modes.cursorStyle}`,
      '"q': () => (this.attrs.protected ? "1" : "0"),
      '"p': () => "61;1",
    };
    const key = request.trim();
    const producer = map[key] ?? map[request];
    if (producer) {
      this.respond(`\x1bP1$r${producer()}${key}\x1b\\`);
    } else {
      this.respond("\x1bP0$r\x1b\\");
    }
  }
  handleXtgettcap(hexName) {
    let name = "";
    for (let i = 0; i + 1 < hexName.length; i += 2) {
      name += String.fromCharCode(parseInt(hexName.slice(i, i + 2), 16));
    }
    const caps = {
      Co: "256",
      TN: "xterm-256color",
      RGB: "8",
      colors: "256",
      cols: String(this.cols),
      lines: String(this.rows),
    };
    const value = caps[name];
    if (value !== undefined) {
      const hex = (s) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
      this.respond(`\x1bP1+r${hexName}=${hex(value)}\x1b\\`);
    } else {
      this.respond(`\x1bP0+r${hexName}\x1b\\`);
    }
  }
  apcDispatch(payload) {
    this.lastApc = payload;
    if (payload.startsWith("G")) this.lastGraphicsCommand = payload;
  }
  resize(cols, rows) {
    const newCols = Math.max(1, Math.floor(cols) || this.cols);
    const newRows = Math.max(1, Math.floor(rows) || this.rows);
    if (newCols === this.cols && newRows === this.rows) return false;
    this.normalBuffer.resize(newCols, newRows, { reflow: true });
    this.altBuffer.resize(newCols, newRows, { reflow: false });
    this.cols = newCols;
    this.rows = newRows;
    this.selection = null;
    this.onResize?.(newCols, newRows);
    if (this.modes.inBandResize) {
      this.respond(encodeInBandResize(newCols, newRows, newCols * this.cellWidthPx, newRows * this.cellHeightPx));
    }
    return true;
  }
  getCell(x, y) {
    return this.buffer.getCell(x, y);
  }
  getLineText(y, trimRight = true) {
    const line = this.buffer.lines[y];
    return line ? lineText(line, trimRight) : "";
  }
  getText(trimRight = true) {
    return this.buffer.toString(trimRight);
  }
  getScrollbackText(trimRight = true) {
    return this.buffer.scrollbackToString(trimRight);
  }
  getAllText(trimRight = true) {
    return this.buffer.allText(trimRight);
  }
  setSelection(start, end) {
    const normalize = (point) => ({
      row: Math.max(0, Math.floor(point.row ?? point.y ?? 0)),
      col: Math.max(0, Math.floor(point.col ?? point.x ?? 0)),
    });
    let a = normalize(start);
    let b = normalize(end);
    if (a.row > b.row || (a.row === b.row && a.col > b.col)) {
      [a, b] = [b, a];
    }
    this.selection = { start: a, end: b };
    return this.selection;
  }
  clearSelection() {
    this.selection = null;
  }
  hasSelection() {
    return this.selection !== null;
  }
  isCellSelected(col, absoluteRow) {
    if (!this.selection) return false;
    const { start, end } = this.selection;
    if (absoluteRow < start.row || absoluteRow > end.row) return false;
    if (start.row === end.row) return col >= start.col && col <= end.col;
    if (absoluteRow === start.row) return col >= start.col;
    if (absoluteRow === end.row) return col <= end.col;
    return true;
  }
  getSelectionText() {
    if (!this.selection) return "";
    const { start, end } = this.selection;
    const lines = [];
    for (let row = start.row; row <= end.row; row++) {
      const line = this.buffer.lineAtAbsolute(row);
      if (!line) {
        lines.push("");
        continue;
      }
      const from = row === start.row ? start.col : 0;
      const to = row === end.row ? end.col : line.cells.length - 1;
      let text = "";
      for (let x = from; x <= Math.min(to, line.cells.length - 1); x++) {
        const cell = line.cells[x];
        if (cell.width === 0) continue;
        text += cell.ch;
      }
      lines.push(line.wrapped && row !== end.row ? text : text.replace(/ +$/u, ""));
    }
    let result = "";
    for (let i = 0; i < lines.length; i++) {
      result += lines[i];
      if (i + 1 < lines.length) {
        const line = this.buffer.lineAtAbsolute(start.row + i);
        if (!line?.wrapped) result += "\n";
      }
    }
    return result;
  }
  copySelection() {
    const text = this.getSelectionText();
    if (text) this.clipboard = text;
    return text;
  }
  selectAll() {
    const total = this.buffer.absoluteLineCount();
    this.setSelection({ row: 0, col: 0 }, { row: total - 1, col: this.cols - 1 });
    return this.selection;
  }
  selectLine(absoluteRow) {
    this.setSelection({ row: absoluteRow, col: 0 }, { row: absoluteRow, col: this.cols - 1 });
    return this.selection;
  }
  selectWord(absoluteRow, col) {
    const line = this.buffer.lineAtAbsolute(absoluteRow);
    if (!line) return null;
    const text = lineText(line, false);
    const isWord = (ch) => /[A-Za-z0-9_./~:-]/u.test(ch ?? "");
    if (!isWord(text[col])) {
      this.setSelection({ row: absoluteRow, col }, { row: absoluteRow, col });
      return this.selection;
    }
    let start = col;
    let end = col;
    while (start > 0 && isWord(text[start - 1])) start -= 1;
    while (end + 1 < text.length && isWord(text[end + 1])) end += 1;
    this.setSelection({ row: absoluteRow, col: start }, { row: absoluteRow, col: end });
    return this.selection;
  }
  search(query, options = {}) {
    const results = this.buffer.search(query, options);
    this.searchState = { query, options, results, index: results.length ? 0 : -1 };
    return results;
  }
  findNext(query = null, options = {}) {
    if (query !== null || !this.searchState) {
      const results = this.search(query, options);
      return results[0] ?? null;
    }
    const state = this.searchState;
    if (state.results.length === 0) return null;
    state.index = (state.index + 1) % state.results.length;
    return state.results[state.index];
  }
  findPrevious() {
    const state = this.searchState;
    if (!state || state.results.length === 0) return null;
    state.index = (state.index - 1 + state.results.length) % state.results.length;
    return state.results[state.index];
  }
  encodeKeyEvent(event) {
    return encodeKey(event, {
      applicationCursor: this.modes.applicationCursor,
      applicationKeypad: this.modes.applicationKeypad,
      modifyOtherKeys: this.modes.modifyOtherKeys,
      kittyFlags: this.modes.kittyFlags,
      newlineMode: this.modes.newlineMode,
    });
  }
  sendKey(event) {
    const data = this.encodeKeyEvent(event);
    if (data) this.respond(data);
    return data;
  }
  encodeMouseEvent(event) {
    if (!shouldReportMouse(event, { mouseMode: this.modes.mouseMode })) return "";
    return encodeMouse(event, {
      mouseMode: this.modes.mouseMode,
      encoding: this.modes.mouseEncoding,
    });
  }
  sendMouse(event) {
    const data = this.encodeMouseEvent(event);
    if (data) this.respond(data);
    return data;
  }
  sendFocus(focused) {
    const data = encodeFocus(focused, { focusTracking: this.modes.focusTracking });
    if (data) this.respond(data);
    return data;
  }
  paste(text) {
    const data = encodePaste(text, { bracketedPaste: this.modes.bracketedPaste });
    this.respond(data);
    return data;
  }
  paletteColor(index) {
    const custom = this.palette.get(index);
    if (custom) return colorToRgb(custom);
    return indexedToRgb(index);
  }
  serialize() {
    return {
      cols: this.cols,
      rows: this.rows,
      title: this.title,
      iconName: this.iconName,
      cwd: this.cwd,
      activeBufferName: this.activeBufferName,
      attrs: cloneAttrs(this.attrs),
      normalBuffer: this.normalBuffer.serialize(),
      altBuffer: this.altBuffer.serialize(),
      modes: {
        ...this.modes,
        decPrivate: [...this.modes.decPrivate.entries()],
        ansiModes: [...this.modes.ansiModes.entries()],
      },
      palette: [...this.palette.entries()],
      clipboard: this.clipboard,
    };
  }
  static deserialize(data) {
    const term = new Terminal({ cols: data?.cols ?? 80, rows: data?.rows ?? 24 });
    if (!data) return term;
    term.title = data.title ?? "";
    term.iconName = data.iconName ?? "";
    term.cwd = data.cwd ?? null;
    term.clipboard = data.clipboard ?? "";
    term.attrs = cloneAttrs(data.attrs);
    if (data.normalBuffer) term.normalBuffer = ScreenBuffer.deserialize(data.normalBuffer);
    if (data.altBuffer) term.altBuffer = ScreenBuffer.deserialize(data.altBuffer);
    term.activeBufferName = data.activeBufferName === "alt" ? "alt" : "normal";
    if (data.modes) {
      const { decPrivate, ansiModes, ...rest } = data.modes;
      Object.assign(term.modes, rest);
      term.modes.decPrivate = new Map(decPrivate ?? []);
      term.modes.ansiModes = new Map(ansiModes ?? []);
    }
    if (Array.isArray(data.palette)) term.palette = new Map(data.palette);
    return term;
  }
  clear() {
    this.buffer.eraseDisplay(2, this.currentEraseAttrs());
    this.buffer.moveCursor(0, 0);
  }
  clearScrollback() {
    this.normalBuffer.clearScrollback();
  }
}
export function createTerminal(options) {
  return new Terminal(options);
}
