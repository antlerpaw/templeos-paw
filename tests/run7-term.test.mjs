import test from "node:test";
import assert from "node:assert/strict";
import {
  Terminal,
  ScreenBuffer,
  VtParser,
  applySgr,
  defaultAttrs,
  indexedColor,
  rgbColor,
  indexedToRgb,
  rgbToIndexed,
  charWidth,
  stringWidth,
  parseParams,
  stripAnsi,
  collectSequences,
  encodeKey,
  encodeMouse,
  encodePaste,
  encodeFocus,
  parseKeyNotation,
  encodeKeyNotation,
  decodeMouseSgr,
  bufferToAnsi,
  bufferToHtml,
  renderFullFrame,
  renderDiff,
  snapshotBuffer,
} from "../src/term/index.mjs";
function term(cols = 20, rows = 5, options = {}) {
  return new Terminal({ cols, rows, ...options });
}
test("prints plain text and tracks cursor", () => {
  const t = term();
  t.write("hello");
  assert.equal(t.getLineText(0), "hello");
  assert.equal(t.cursorX, 5);
  assert.equal(t.cursorY, 0);
});
test("CR LF BS TAB controls", () => {
  const t = term();
  t.write("ab\rX\r\nY\tZ\b!");
  assert.equal(t.getLineText(0), "Xb");
  assert.equal(t.getLineText(1).startsWith("Y"), true);
  assert.equal(t.getLineText(1).includes("!"), true);
});
test("autowrap wraps and marks wrapped line", () => {
  const t = term(5, 3);
  t.write("abcdefgh");
  assert.equal(t.getLineText(0), "abcde");
  assert.equal(t.getLineText(1), "fgh");
  assert.equal(t.buffer.lines[0].wrapped, true);
});
test("autowrap off sticks at last column", () => {
  const t = term(5, 3);
  t.write("\x1b[?7labcdefgh");
  assert.equal(t.getLineText(0), "abcdh");
  assert.equal(t.cursorY, 0);
});
test("pending wrap does not scroll until next char", () => {
  const t = term(5, 2);
  t.write("abcde");
  assert.equal(t.cursorY, 0);
  assert.equal(t.buffer.pendingWrap, true);
  t.write("f");
  assert.equal(t.getLineText(1), "f");
});
test("scrolling pushes lines into scrollback", () => {
  const t = term(10, 2);
  t.write("one\r\ntwo\r\nthree");
  assert.equal(t.buffer.scrollback.length, 1);
  assert.equal(t.getScrollbackText(), "one");
  assert.equal(t.getText(), "two\nthree");
});
test("SGR basic colors and reset", () => {
  const t = term();
  t.write("\x1b[1;31mR\x1b[0mN");
  assert.equal(t.getCell(0, 0).attrs.bold, true);
  assert.deepEqual(t.getCell(0, 0).attrs.fg, indexedColor(1));
  assert.equal(t.getCell(1, 0).attrs.bold, false);
  assert.equal(t.getCell(1, 0).attrs.fg, null);
});
test("SGR 256 and truecolor semicolon and colon forms", () => {
  const t = term();
  t.write("\x1b[38;5;196;48;2;10;20;30mA");
  assert.deepEqual(t.getCell(0, 0).attrs.fg, indexedColor(196));
  assert.deepEqual(t.getCell(0, 0).attrs.bg, rgbColor(10, 20, 30));
  t.write("\x1b[38:2::1:2:3mB");
  assert.deepEqual(t.getCell(1, 0).attrs.fg, rgbColor(1, 2, 3));
  t.write("\x1b[58;5;42mC");
  assert.deepEqual(t.getCell(2, 0).attrs.underlineColor, indexedColor(42));
});
test("SGR underline styles and attribute clearing", () => {
  const attrs = defaultAttrs();
  applySgr(attrs, [[4, 3], 9, 3]);
  assert.equal(attrs.underline, 3);
  assert.equal(attrs.strikethrough, true);
  applySgr(attrs, [24, 29, 23]);
  assert.equal(attrs.underline, 0);
  assert.equal(attrs.strikethrough, false);
  assert.equal(attrs.italic, false);
});
test("indexed palette conversion round trips cube colors", () => {
  assert.deepEqual(indexedToRgb(196), { r: 255, g: 0, b: 0 });
  assert.equal(rgbToIndexed(255, 0, 0), 196);
  assert.equal(rgbToIndexed(128, 128, 128) >= 232, true);
});
test("cursor movement CSI family", () => {
  const t = term(20, 10);
  t.write("\x1b[3;5HX");
  assert.equal(t.getCell(4, 2).ch, "X");
  t.write("\x1b[2A\x1b[3C\x1b[1B\x1b[2DY");
  assert.equal(t.getCell(6, 1).ch, "Y");
  t.write("\x1b[1;1H\x1b[2E Z");
  assert.equal(t.cursorY, 2);
  t.write("\x1b[10GQ");
  assert.equal(t.getCell(9, 2).ch, "Q");
});
test("erase display and line modes", () => {
  const t = term(10, 3);
  t.write("aaaaaaaaaa\r\nbbbbbbbbbb\r\ncccccccccc");
  t.write("\x1b[2;5H\x1b[K");
  assert.equal(t.getLineText(1), "bbbb");
  t.write("\x1b[1K");
  assert.equal(t.getLineText(1), "");
  t.write("\x1b[2J");
  assert.equal(t.getText(), "\n\n");
});
test("ED 3 clears scrollback", () => {
  const t = term(10, 2);
  t.write("one\r\ntwo\r\nthree");
  assert.equal(t.buffer.scrollback.length, 1);
  t.write("\x1b[3J");
  assert.equal(t.buffer.scrollback.length, 0);
});
test("insert and delete lines within scroll region", () => {
  const t = term(10, 4);
  t.write("a\r\nb\r\nc\r\nd");
  t.write("\x1b[2;1H\x1b[L");
  assert.equal(t.getText(), "a\n\nb\nc");
  t.write("\x1b[M");
  assert.equal(t.getText(), "a\nb\nc\n");
});
test("insert delete erase chars", () => {
  const t = term(10, 2);
  t.write("abcdef\r\x1b[2@");
  assert.equal(t.getLineText(0), "  abcdef");
  t.write("\r\x1b[3P");
  assert.equal(t.getLineText(0), "bcdef");
  t.write("\r\x1b[2X");
  assert.equal(t.getLineText(0), "  def");
});
test("insert mode shifts existing text", () => {
  const t = term(10, 2);
  t.write("abcd\r\x1b[4hXY\x1b[4l");
  assert.equal(t.getLineText(0), "XYabcd");
  assert.equal(t.modes.insert, false);
});
test("scroll region confines scrolling", () => {
  const t = term(10, 5);
  t.write("top\r\n1\r\n2\r\n3\r\nbottom");
  t.write("\x1b[2;4r\x1b[4;1H\n");
  assert.equal(t.getLineText(0), "top");
  assert.equal(t.getLineText(1), "2");
  assert.equal(t.getLineText(2), "3");
  assert.equal(t.getLineText(4), "bottom");
  assert.equal(t.buffer.scrollback.length, 0);
});
test("SU and SD scroll region", () => {
  const t = term(10, 3);
  t.write("a\r\nb\r\nc\x1b[1S");
  assert.equal(t.getText(), "b\nc\n");
  t.write("\x1b[1T");
  assert.equal(t.getText(), "\nb\nc");
});
test("alt screen 1049 saves and restores cursor and content", () => {
  const t = term(10, 3);
  t.write("main\x1b[?1049hALT!");
  assert.equal(t.isAltScreen, true);
  assert.equal(t.getLineText(0), "ALT!");
  t.write("\x1b[?1049l");
  assert.equal(t.isAltScreen, false);
  assert.equal(t.getLineText(0), "main");
  assert.equal(t.cursorX, 4);
});
test("alt screen 47 keeps alt content between switches", () => {
  const t = term(10, 2);
  t.write("main\x1b[?47halt\x1b[?47l\x1b[?47h");
  assert.equal(t.getLineText(0), "alt");
});
test("save and restore cursor DECSC DECRC including attrs", () => {
  const t = term();
  t.write("\x1b[31mab\x1b7\x1b[0m\r\nxyz\x1b8Q");
  assert.equal(t.getCell(2, 0).ch, "Q");
  assert.deepEqual(t.getCell(2, 0).attrs.fg, indexedColor(1));
});
test("origin mode offsets cursor addressing", () => {
  const t = term(10, 6);
  t.write("\x1b[3;5r\x1b[?6h\x1b[1;1HX");
  assert.equal(t.getCell(0, 2).ch, "X");
  t.write("\x1b[?6l\x1b[1;1HY");
  assert.equal(t.getCell(0, 0).ch, "Y");
});
test("left right margins with mode 69 and DECSLRM", () => {
  const t = term(10, 3);
  t.write("\x1b[?69h\x1b[3;7s\x1b[1;1Habcdefgh");
  assert.equal(t.getLineText(0), "  abcde");
  assert.equal(t.getLineText(1), "  fgh");
});
test("DEC special graphics charset and locking shifts", () => {
  const t = term();
  t.write("\x1b(0lqk\x1b(Babc\x0e\x0f");
  assert.equal(t.getLineText(0), "┌─┐abc");
});
test("DECALN fills screen with E", () => {
  const t = term(4, 2);
  t.write("\x1b#8");
  assert.equal(t.getText(), "EEEE\nEEEE");
});
test("RIS full reset clears modes and screen", () => {
  const t = term(10, 2);
  t.write("\x1b[?1049h\x1b[31mxxx\x1bc");
  assert.equal(t.isAltScreen, false);
  assert.equal(t.getText(), "\n");
  assert.equal(t.attrs.fg, null);
});
test("OSC title icon cwd hyperlink notification", () => {
  const titles = [];
  const t = term(20, 3, { onTitleChange: (title) => titles.push(title) });
  t.write("\x1b]0;my title\x07");
  assert.equal(t.title, "my title");
  assert.equal(t.iconName, "my title");
  t.write("\x1b]7;file://host/home/user\x07");
  assert.equal(t.cwd, "file://host/home/user");
  t.write("\x1b]8;id=1;https://example.com\x07link\x1b]8;;\x07plain");
  assert.equal(t.getCell(0, 0).attrs.hyperlink.uri, "https://example.com");
  assert.equal(t.getCell(4, 0).attrs.hyperlink, null);
  t.write("\x1b]777;notify;hi there\x07");
  assert.deepEqual(t.notifications, ["hi there"]);
  assert.equal(titles.length >= 1, true);
});
test("OSC palette set and query", () => {
  const t = term();
  t.write("\x1b]4;1;rgb:ff/00/80\x07");
  assert.deepEqual(t.paletteColor(1), { r: 255, g: 0, b: 128 });
  t.write("\x1b]4;1;?\x07");
  assert.match(t.drainResponses(), /^\x1b\]4;1;rgb:ff\/00\/80\x07$/u);
  t.write("\x1b]104;1\x07");
  assert.deepEqual(t.paletteColor(1), indexedToRgb(1));
});
test("OSC dynamic colors query and set", () => {
  const t = term();
  t.write("\x1b]11;#112233\x07\x1b]11;?\x07");
  assert.match(t.drainResponses(), /rgb:11\/22\/33/u);
});
test("OSC 52 clipboard set and query", () => {
  const t = term();
  const encoded = Buffer.from("sata andagi", "utf-8").toString("base64");
  t.write(`\x1b]52;c;${encoded}\x07`);
  assert.equal(t.clipboard, "sata andagi");
  t.write("\x1b]52;c;?\x07");
  assert.equal(t.drainResponses(), `\x1b]52;c;${encoded}\x07`);
});
test("OSC terminated by ST", () => {
  const t = term();
  t.write("\x1b]2;st title\x1b\\after");
  assert.equal(t.title, "st title");
  assert.equal(t.getLineText(0), "after");
});
test("DSR and DA responses", () => {
  const t = term();
  t.write("abc\x1b[6n\x1b[5n\x1b[c\x1b[>c");
  const out = t.drainResponses();
  assert.equal(out.includes("\x1b[1;4R"), true);
  assert.equal(out.includes("\x1b[0n"), true);
  assert.equal(out.includes("\x1b[?62;22c"), true);
  assert.equal(out.includes("\x1b[>0;276;0c"), true);
});
test("DECRQM reports mode state", () => {
  const t = term();
  t.write("\x1b[?25$p");
  assert.equal(t.drainResponses(), "\x1b[?25;1$y");
  t.write("\x1b[?25l\x1b[?25$p");
  assert.equal(t.drainResponses(), "\x1b[?25;2$y");
  t.write("\x1b[4$p");
  assert.equal(t.drainResponses(), "\x1b[4;2$y");
});
test("window manipulation reports size and title stack", () => {
  const t = term(80, 24);
  t.write("\x1b[18t\x1b[16t");
  const out = t.drainResponses();
  assert.equal(out.includes("\x1b[8;24;80t"), true);
  assert.equal(out.includes("\x1b[6;17;9t"), true);
  t.write("\x1b]2;first\x07\x1b[22t\x1b]2;second\x07\x1b[23t");
  assert.equal(t.title, "first");
});
test("cursor style and visibility modes", () => {
  const t = term();
  t.write("\x1b[5 q\x1b[?25l");
  assert.equal(t.modes.cursorStyle, 5);
  assert.equal(t.modes.cursorVisible, false);
  t.write("\x1b[?12h\x1b[?25h");
  assert.equal(t.modes.cursorBlinking, true);
  assert.equal(t.modes.cursorVisible, true);
});
test("mouse modes and SGR encoding", () => {
  const t = term();
  t.write("\x1b[?1000h\x1b[?1006h");
  assert.equal(t.modes.mouseMode, "normal");
  assert.equal(t.modes.mouseEncoding, "sgr");
  assert.equal(
    t.encodeMouseEvent({ type: "mousedown", button: 0, x: 2, y: 3 }),
    "\x1b[<0;3;4M",
  );
  assert.equal(
    t.encodeMouseEvent({ type: "mouseup", button: 0, x: 2, y: 3 }),
    "\x1b[<0;3;4m",
  );
  assert.equal(
    t.encodeMouseEvent({ type: "wheel", deltaY: -1, x: 0, y: 0 }),
    "\x1b[<64;1;1M",
  );
  assert.equal(t.encodeMouseEvent({ type: "mousemove", x: 1, y: 1, buttons: 1 }), "");
  t.write("\x1b[?1002h");
  assert.equal(
    t.encodeMouseEvent({ type: "mousemove", x: 1, y: 1, buttons: 1 }),
    "\x1b[<32;2;2M",
  );
  t.write("\x1b[?1003h");
  assert.notEqual(t.encodeMouseEvent({ type: "mousemove", x: 1, y: 1 }), "");
});
test("mouse X10 URXVT UTF8 encodings", () => {
  const event = { type: "mousedown", button: 2, x: 9, y: 4, ctrl: true };
  assert.equal(
    encodeMouse(event, { mouseMode: "normal", encoding: "urxvt" }),
    "\x1b[50;10;5M",
  );
  const x10 = encodeMouse(event, { mouseMode: "normal", encoding: "x10" });
  assert.equal(x10.startsWith("\x1b[M"), true);
  assert.equal(x10.length, 6);
  const utf8 = encodeMouse(
    { type: "mousedown", button: 0, x: 200, y: 4 },
    { mouseMode: "normal", encoding: "utf8" },
  );
  assert.equal(utf8.codePointAt(4), 233);
  assert.deepEqual(decodeMouseSgr("\x1b[<16;10;5M").ctrl, true);
});
test("bracketed paste mode and sanitizing", () => {
  const t = term();
  assert.equal(t.paste("a\nb"), "a\rb");
  t.drainResponses();
  t.write("\x1b[?2004h");
  assert.equal(t.paste("x\x1b[201~y"), "\x1b[200~xy\x1b[201~");
  assert.equal(encodePaste("hi", { bracketedPaste: false }), "hi");
});
test("focus tracking encoding", () => {
  const t = term();
  assert.equal(t.sendFocus(true), "");
  t.write("\x1b[?1004h");
  assert.equal(t.sendFocus(true), "\x1b[I");
  assert.equal(t.sendFocus(false), "\x1b[O");
  assert.equal(encodeFocus(true, { focusTracking: false }), "");
});
test("key encoding arrows application cursor and modifiers", () => {
  assert.equal(encodeKey({ key: "ArrowUp" }), "\x1b[A");
  assert.equal(encodeKey({ key: "ArrowUp" }, { applicationCursor: true }), "\x1bOA");
  assert.equal(encodeKey({ key: "ArrowLeft", ctrl: true }), "\x1b[1;5D");
  assert.equal(encodeKey({ key: "Home", shift: true }), "\x1b[1;2H");
  assert.equal(encodeKey({ key: "Delete" }), "\x1b[3~");
  assert.equal(encodeKey({ key: "PageDown", alt: true }), "\x1b[6;3~");
  assert.equal(encodeKey({ key: "F1" }), "\x1bOP");
  assert.equal(encodeKey({ key: "F5" }), "\x1b[15~");
  assert.equal(encodeKey({ key: "F12", ctrl: true }), "\x1b[24;5~");
  assert.equal(encodeKey({ key: "Tab", shift: true }), "\x1b[Z");
});
test("key encoding ctrl alt enter backspace keypad", () => {
  assert.equal(encodeKey({ key: "c", ctrl: true }), "\x03");
  assert.equal(encodeKey({ key: "x", alt: true }), "\x1bx");
  assert.equal(encodeKey({ key: "Enter" }), "\r");
  assert.equal(encodeKey({ key: "Enter" }, { newlineMode: true }), "\r\n");
  assert.equal(encodeKey({ key: "Backspace" }), "\x7f");
  assert.equal(encodeKey({ key: "Backspace", ctrl: true }), "\x08");
  assert.equal(encodeKey({ key: "5", keypad: true }, { applicationKeypad: true }), "\x1bOu");
  assert.equal(encodeKey({ key: "5", keypad: true }), "5");
});
test("modifyOtherKeys and kitty flags via terminal", () => {
  const t = term();
  t.write("\x1b[>4;2m");
  assert.equal(t.modes.modifyOtherKeys, 2);
  assert.equal(t.encodeKeyEvent({ key: "a", ctrl: true, shift: true }), "\x1b[27;6;97~");
  t.write("\x1b[>1u");
  assert.equal(t.modes.kittyFlags, 1);
  assert.equal(t.encodeKeyEvent({ key: "Escape" }), "\x1b[27u");
  t.write("\x1b[<u");
  assert.equal(t.modes.kittyFlags, 0);
  t.write("\x1b[?u");
  assert.equal(t.drainResponses(), "\x1b[?0u");
});
test("key notation parsing", () => {
  assert.deepEqual(parseKeyNotation("C-x").ctrl, true);
  assert.equal(encodeKeyNotation("C-c"), "\x03");
  assert.equal(encodeKeyNotation("M-Enter"), "\r");
  assert.equal(encodeKeyNotation("S-Tab"), "\x1b[Z");
});
test("selection text across scrollback and wrapped lines", () => {
  const t = term(5, 2);
  t.write("abcdefghij\r\nklmno\r\npqrst");
  t.selectAll();
  assert.equal(t.getSelectionText(), "abcdefghij\nklmno\npqrst");
  t.setSelection({ row: 0, col: 2 }, { row: 1, col: 1 });
  assert.equal(t.getSelectionText(), "cdefg");
  assert.equal(t.copySelection(), "cdefg");
  assert.equal(t.clipboard, "cdefg");
  t.clearSelection();
  assert.equal(t.hasSelection(), false);
});
test("select word and line", () => {
  const t = term(30, 2);
  t.write("hello brave world");
  t.selectWord(0, 8);
  assert.equal(t.getSelectionText(), "brave");
  t.selectLine(0);
  assert.equal(t.getSelectionText(), "hello brave world");
});
test("scrollback search plain regex case whole word", () => {
  const t = term(20, 2);
  t.write("Cat cat scatter\r\ncat again\r\nCAT final\r\nlast");
  const plain = t.search("cat");
  assert.equal(plain.length >= 4, true);
  assert.equal(t.search("cat", { caseSensitive: true }).length, 3);
  assert.equal(t.search("cat", { wholeWord: true }).length, 4);
  assert.equal(t.search("c.t", { regex: true }).length >= 4, true);
  const first = t.findNext("again");
  assert.equal(first.text, "again");
});
test("resize reflow joins and rewraps logical lines", () => {
  const t = term(5, 3);
  t.write("abcdefghij\r\nklmno");
  t.resize(10, 3);
  assert.equal(t.getLineText(0), "abcdefghij");
  assert.equal(t.getLineText(1), "klmno");
  t.resize(4, 4);
  assert.equal(t.getAllText().includes("abcd"), true);
  assert.equal(t.getAllText().replace(/\n/gu, "").includes("abcdefghijklmno"), true);
});
test("resize alt screen does not reflow into scrollback", () => {
  const t = term(10, 3);
  t.write("main\x1b[?1049halt-content-here");
  t.resize(5, 2);
  assert.equal(t.altBuffer.scrollback.length, 0);
  t.write("\x1b[?1049l");
  assert.equal(t.cols, 5);
});
test("in-band resize reports on enable and resize", () => {
  const t = term(10, 3);
  t.write("\x1b[?2048h");
  assert.match(t.drainResponses(), /^\x1b\[48;3;10;/u);
  t.resize(12, 4);
  assert.match(t.drainResponses(), /^\x1b\[48;4;12;/u);
});
test("wide and combining characters", () => {
  assert.equal(charWidth("あ"), 2);
  assert.equal(charWidth("e"), 1);
  assert.equal(stringWidth("aあb"), 4);
  const t = term(10, 2);
  t.write("aあb e\u0301");
  assert.equal(t.getCell(1, 0).width, 2);
  assert.equal(t.getCell(2, 0).width, 0);
  assert.equal(t.getCell(3, 0).ch, "b");
  assert.equal(t.getCell(5, 0).ch, "e\u0301");
});
test("wide char at right edge wraps", () => {
  const t = term(4, 2);
  t.write("abcあd");
  assert.equal(t.getLineText(0), "abc");
  assert.equal(t.getCell(0, 1).ch, "あ");
});
test("parser handles split sequences across feeds and utf8 bytes", () => {
  const t = term();
  t.write("\x1b[3");
  t.write("1mred");
  assert.deepEqual(t.getCell(0, 0).attrs.fg, indexedColor(1));
  const bytes = new TextEncoder().encode("héllo");
  t.write(bytes.slice(0, 2));
  t.write(bytes.slice(2));
  assert.equal(t.getLineText(0).includes("héllo"), true);
});
test("parser collectSequences and stripAnsi", () => {
  const events = collectSequences("hi\x1b[31m\x1b]0;t\x07\x1bP1$r0m\x1b\\");
  assert.equal(events.some((e) => e.type === "csi" && e.final === "m"), true);
  assert.equal(events.some((e) => e.type === "osc"), true);
  assert.equal(events.some((e) => e.type === "dcs"), true);
  assert.equal(stripAnsi("\x1b[31mred\x1b[0m plain"), "red plain");
  assert.deepEqual(parseParams("1;;3:4"), [1, null, [3, 4]]);
});
test("DCS DECRQSS and XTGETTCAP responses", () => {
  const t = term(80, 24);
  t.write("\x1b[1m\x1bP$qm\x1b\\");
  assert.equal(t.drainResponses(), "\x1bP1$r1m\x1b\\");
  const hex = [..."Co"].map((c) => c.charCodeAt(0).toString(16)).join("");
  t.write(`\x1bP+q${hex}\x1b\\`);
  assert.match(t.drainResponses(), /^\x1bP1\+r/u);
});
test("APC payload stored and CAN aborts sequence", () => {
  const t = term();
  t.write("\x1b_Gi=1;abc\x1b\\ok");
  assert.equal(t.lastGraphicsCommand, "Gi=1;abc");
  assert.equal(t.getLineText(0), "ok");
  t.write("\x1b[31\x18mX");
  assert.equal(t.getLineText(0), "okmX");
});
test("tab stops set clear and backtab", () => {
  const t = term(30, 2);
  t.write("\x1b[3g");
  t.write("a\tb");
  assert.equal(t.getCell(29, 0).ch, "b");
  const t2 = term(30, 2);
  t2.write("ab\x1bH\r\t\tX\x1b[ZX");
  assert.equal(t2.cursorX >= 2, true);
});
test("REP repeats last printed char", () => {
  const t = term();
  t.write("a\x1b[4b");
  assert.equal(t.getLineText(0), "aaaaa");
});
test("reverse index at top of scroll region scrolls down", () => {
  const t = term(10, 3);
  t.write("a\r\nb\r\nc\x1b[1;1H\x1bM");
  assert.equal(t.getText(), "\na\nb");
});
test("buffer serialize deserialize round trip", () => {
  const t = term(10, 2);
  t.write("\x1b[32mgreen\r\nplain\r\nthird");
  const data = JSON.parse(JSON.stringify(t.serialize()));
  const restored = Terminal.deserialize(data);
  assert.equal(restored.getText(), t.getText());
  assert.deepEqual(restored.getCell(0, 0).attrs.fg, t.getCell(0, 0).attrs.fg);
  const buf = ScreenBuffer.deserialize(JSON.parse(JSON.stringify(t.buffer.serialize())));
  assert.equal(buf.toString(), t.buffer.toString());
});
test("render ansi html diff and snapshot", () => {
  const t = term(10, 2);
  t.write("\x1b[31mred\x1b[0m <x>");
  assert.equal(bufferToAnsi(t.buffer).includes("\x1b["), true);
  assert.equal(bufferToHtml(t.buffer).includes("&lt;x&gt;"), true);
  assert.equal(renderFullFrame(t).includes("\x1b[H"), true);
  const snap = snapshotBuffer(t.buffer);
  t.write("\rchanged");
  assert.equal(renderDiff(t, { rows: snap.rows, lines: snap.lines }).includes("changed"), true);
});
test("shell integration marks recorded", () => {
  const t = term();
  t.write("\x1b]133;A\x07$ ls\r\n\x1b]133;C\x07out");
  assert.equal(t.shellMarks.length, 2);
  assert.equal(t.shellMarks[0].kind, "A");
});
test("synchronized output and other private modes stored", () => {
  const t = term();
  t.write("\x1b[?2026h");
  assert.equal(t.modes.synchronizedOutput, true);
  t.write("\x1b[?2026$p");
  assert.equal(t.drainResponses(), "\x1b[?2026;1$y");
});
test("e2e vim-like session alt screen mouse paste exit", () => {
  const t = term(20, 4);
  t.write("$ vim file\r\n");
  t.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?2004h\x1b[2J\x1b[Hline one\r\nline two");
  assert.equal(t.isAltScreen, true);
  assert.equal(t.getLineText(1), "line two");
  assert.equal(t.sendMouse({ type: "mousedown", button: 0, x: 1, y: 1 }), "\x1b[<0;2;2M");
  assert.equal(t.paste("pasted"), "\x1b[200~pasted\x1b[201~");
  t.write("\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?1049l");
  assert.equal(t.isAltScreen, false);
  assert.equal(t.getLineText(0), "$ vim file");
  assert.equal(t.modes.bracketedPaste, false);
});
test("e2e truecolor prompt selection search copy", () => {
  const t = term(30, 3);
  t.write("\x1b[38;2;255;128;0muser@host\x1b[0m:~$ echo sata\r\nsata andagi forever\r\n");
  assert.deepEqual(t.getCell(0, 0).attrs.fg, rgbColor(255, 128, 0));
  const hits = t.search("sata");
  assert.equal(hits.length, 2);
  t.setSelection(
    { row: hits[1].row, col: hits[1].col },
    { row: hits[1].row, col: hits[1].col + 11 },
  );
  assert.equal(t.copySelection(), "sata andagi");
});
test("parser class direct handler callbacks", () => {
  const seen = [];
  const parser = new VtParser({
    print: (text) => seen.push(["print", text]),
    csiDispatch: (params, intermediates, final) => seen.push(["csi", params, final]),
    oscDispatch: (payload) => seen.push(["osc", payload]),
  });
  parser.feed("a\x1b[1;2H\x1b]2;t\x07b");
  assert.deepEqual(seen[0], ["print", "a"]);
  assert.equal(seen.some((e) => e[0] === "csi" && e[2] === "H"), true);
  assert.equal(seen.some((e) => e[0] === "osc"), true);
});
