import {
  attrsEqual,
  attrsToSgrSequence,
  colorToCss,
  defaultAttrs,
  isDefaultAttrs,
} from "./attrs.mjs";
import { lineText } from "./buffer.mjs";
export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}
export function cellToCss(cell, options = {}) {
  const attrs = cell?.attrs ?? defaultAttrs();
  const styles = [];
  const fg = attrs.reverse ? attrs.bg : attrs.fg;
  const bg = attrs.reverse ? attrs.fg : attrs.bg;
  const fgCss = colorToCss(fg) ?? options.defaultFg ?? null;
  const bgCss = colorToCss(bg) ?? (attrs.reverse ? options.defaultFg ?? null : null);
  if (fgCss) styles.push(`color:${fgCss}`);
  if (bgCss) styles.push(`background-color:${bgCss}`);
  if (attrs.bold) styles.push("font-weight:bold");
  if (attrs.dim) styles.push("opacity:0.6");
  if (attrs.italic) styles.push("font-style:italic");
  const decorations = [];
  if (attrs.underline) decorations.push("underline");
  if (attrs.strikethrough) decorations.push("line-through");
  if (attrs.overlined) decorations.push("overline");
  if (decorations.length > 0) {
    styles.push(`text-decoration:${decorations.join(" ")}`);
    if (attrs.underline === 2) styles.push("text-decoration-style:double");
    if (attrs.underline === 3) styles.push("text-decoration-style:wavy");
    if (attrs.underline === 4) styles.push("text-decoration-style:dotted");
    if (attrs.underline === 5) styles.push("text-decoration-style:dashed");
    const uc = colorToCss(attrs.underlineColor);
    if (uc) styles.push(`text-decoration-color:${uc}`);
  }
  if (attrs.invisible) styles.push("visibility:hidden");
  if (attrs.blink) styles.push("animation:term-blink 1s step-start infinite");
  if (attrs.framed) styles.push("outline:1px solid currentColor");
  if (attrs.encircled) styles.push("border:1px solid currentColor;border-radius:50%");
  return styles.join(";");
}
export function lineToHtml(line, options = {}) {
  let html = "";
  let currentAttrs = null;
  let currentText = "";
  let currentLink = null;
  const flush = () => {
    if (currentText.length === 0) return;
    const css = currentAttrs ? cellToCss({ attrs: currentAttrs }, options) : "";
    const escaped = escapeHtml(currentText);
    let inner = css ? `<span style="${css}">${escaped}</span>` : escaped;
    if (currentLink?.uri) {
      inner = `<a href="${escapeHtml(currentLink.uri)}">${inner}</a>`;
    }
    html += inner;
    currentText = "";
  };
  for (const cell of line.cells) {
    if (cell.width === 0) continue;
    const link = cell.attrs.hyperlink ?? null;
    const sameLink =
      (link?.uri ?? null) === (currentLink?.uri ?? null) &&
      (link?.id ?? null) === (currentLink?.id ?? null);
    if (currentAttrs === null || !attrsEqual(currentAttrs, cell.attrs) || !sameLink) {
      flush();
      currentAttrs = cell.attrs;
      currentLink = link;
    }
    currentText += cell.ch;
  }
  flush();
  return html.replace(/ +(<\/span>)?$/u, (m, close) => close ?? "");
}
export function bufferToHtml(buffer, options = {}) {
  const rows = buffer.lines.map((line) => {
    const inner = lineToHtml(line, options);
    return `<div class="term-row">${inner || "&nbsp;"}</div>`;
  });
  const bg = options.background ?? "#000";
  const fg = options.foreground ?? "#e5e5e5";
  const font = options.fontFamily ?? "ui-monospace, Menlo, Consolas, monospace";
  const size = options.fontSize ?? 14;
  return `<div class="term" style="background:${bg};color:${fg};font-family:${font};font-size:${size}px;line-height:1.2;white-space:pre">${rows.join("")}</div>`;
}
export function terminalToHtml(term, options = {}) {
  return bufferToHtml(term.buffer, options);
}
export function lineToAnsi(line, options = {}) {
  let out = "";
  let current = null;
  const cells = options.trimRight === false ? line.cells : trimCells(line.cells);
  for (const cell of cells) {
    if (cell.width === 0) continue;
    if (current === null || !attrsEqual(current, cell.attrs)) {
      out += attrsToSgrSequence(cell.attrs);
      current = cell.attrs;
    }
    out += cell.ch;
  }
  if (current !== null && !isDefaultAttrs(current)) out += "\x1b[0m";
  return out;
}
function trimCells(cells) {
  let last = cells.length - 1;
  while (last >= 0 && cells[last].ch === " " && isDefaultAttrs(cells[last].attrs)) {
    last -= 1;
  }
  return cells.slice(0, last + 1);
}
export function bufferToAnsi(buffer, options = {}) {
  const lines = buffer.lines.map((line) => lineToAnsi(line, options));
  while (lines.length > 0 && lines[lines.length - 1] === "" && options.trimEmptyRows !== false) {
    lines.pop();
  }
  return lines.join("\r\n");
}
export function renderFullFrame(term, options = {}) {
  const buffer = term.buffer;
  let out = "";
  if (options.clear !== false) out += "\x1b[H\x1b[2J";
  else out += "\x1b[H";
  if (term.modes?.reverseVideo) out += "\x1b[?5h";
  for (let y = 0; y < buffer.rows; y++) {
    out += `\x1b[${y + 1};1H`;
    out += lineToAnsi(buffer.lines[y], { trimRight: false });
    out += "\x1b[0m";
  }
  out += `\x1b[${buffer.cursorY + 1};${buffer.cursorX + 1}H`;
  out += term.modes?.cursorVisible === false ? "\x1b[?25l" : "\x1b[?25h";
  if (term.modes?.cursorStyle) out += `\x1b[${term.modes.cursorStyle} q`;
  return out;
}
export function diffBuffers(previous, current) {
  const changes = [];
  const rows = Math.max(previous?.rows ?? 0, current.rows);
  for (let y = 0; y < rows; y++) {
    const prevLine = previous?.lines[y];
    const currLine = current.lines[y];
    if (!currLine) continue;
    if (!prevLine) {
      changes.push({ row: y, line: currLine });
      continue;
    }
    let different = false;
    const cols = Math.max(prevLine.cells.length, currLine.cells.length);
    for (let x = 0; x < cols; x++) {
      const a = prevLine.cells[x];
      const b = currLine.cells[x];
      if (!a || !b || a.ch !== b.ch || a.width !== b.width || !attrsEqual(a.attrs, b.attrs)) {
        different = true;
        break;
      }
    }
    if (different) changes.push({ row: y, line: currLine });
  }
  return changes;
}
export function renderDiff(term, previousBuffer, options = {}) {
  const buffer = term.buffer;
  const changes = diffBuffers(previousBuffer, buffer);
  let out = "\x1b[?25l";
  for (const change of changes) {
    out += `\x1b[${change.row + 1};1H`;
    out += lineToAnsi(change.line, { trimRight: false });
    out += "\x1b[0m\x1b[K";
  }
  out += `\x1b[${buffer.cursorY + 1};${buffer.cursorX + 1}H`;
  out += term.modes?.cursorVisible === false ? "\x1b[?25l" : "\x1b[?25h";
  if (options.synchronized) out = `\x1b[?2026h${out}\x1b[?2026l`;
  return out;
}
export function snapshotBuffer(buffer) {
  return {
    cols: buffer.cols,
    rows: buffer.rows,
    cursorX: buffer.cursorX,
    cursorY: buffer.cursorY,
    lines: buffer.lines.map((line) => ({
      wrapped: line.wrapped,
      cells: line.cells.map((cell) => ({
        ch: cell.ch,
        width: cell.width,
        attrs: JSON.parse(JSON.stringify(cell.attrs)),
      })),
    })),
  };
}
export function bufferToPlainText(buffer, options = {}) {
  const lines = buffer.lines.map((line) => lineText(line, options.trimRight !== false));
  if (options.trimEmptyRows !== false) {
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  }
  return lines.join("\n");
}
export function withSelectionHighlight(term) {
  const buffer = term.buffer;
  const rows = [];
  for (let y = 0; y < buffer.rows; y++) {
    const absolute = buffer.viewportToAbsolute(y);
    let text = "";
    for (let x = 0; x < buffer.cols; x++) {
      const cell = buffer.lines[y].cells[x];
      if (cell.width === 0) continue;
      text += term.isCellSelected(x, absolute) ? `[${cell.ch}]` : cell.ch;
    }
    rows.push(text.replace(/ +$/u, ""));
  }
  return rows.join("\n");
}
export function cursorBlock(term) {
  return {
    x: term.buffer.cursorX,
    y: term.buffer.cursorY,
    visible: term.modes?.cursorVisible !== false,
    style: term.modes?.cursorStyle ?? 1,
    blinking: Boolean(term.modes?.cursorBlinking),
    char: term.buffer.getCell(term.buffer.cursorX, term.buffer.cursorY)?.ch ?? " ",
  };
}
export function describeModes(term) {
  const m = term.modes;
  return {
    altScreen: term.isAltScreen,
    autowrap: m.autowrap,
    insert: m.insert,
    origin: m.origin,
    applicationCursor: m.applicationCursor,
    applicationKeypad: m.applicationKeypad,
    bracketedPaste: m.bracketedPaste,
    mouseMode: m.mouseMode,
    mouseEncoding: m.mouseEncoding,
    focusTracking: m.focusTracking,
    cursorVisible: m.cursorVisible,
    cursorStyle: m.cursorStyle,
    reverseVideo: m.reverseVideo,
    newlineMode: m.newlineMode,
    modifyOtherKeys: m.modifyOtherKeys,
    kittyFlags: m.kittyFlags,
    inBandResize: m.inBandResize,
    synchronizedOutput: m.synchronizedOutput,
  };
}
