import { PawArray, sliceAlongAxis } from "./array.mjs";
import { numberToString } from "./parser.mjs";

// Array display in the APL tradition: scalars bare, character vectors as
// text, numeric matrices column-aligned, nested arrays in box-drawing
// frames, rank > 2 shown plane by plane. ⎕PP controls significant
// digits; negative numbers take the high minus ¯.
export function formatNumber(x, pp = 10) {
  if (typeof x !== "number") return String(x);
  if (Number.isNaN(x)) return "NaN";
  if (x === Infinity) return "∞";
  if (x === -Infinity) return "¯∞";
  if (Object.is(x, -0)) x = 0;
  let text;
  if (Number.isInteger(x) && Math.abs(x) < 1e15) {
    text = String(x);
  } else {
    text = x.toPrecision(Math.max(1, Math.min(pp, 17)));
    if (text.includes("e") || text.includes("E")) {
      const [mantissa, exponent] = text.split(/[eE]/);
      text = trimZeros(mantissa) + "E" + exponent.replace("+", "");
    } else {
      text = trimZeros(text);
    }
  }
  return text.startsWith("-") ? "¯" + text.slice(1) : text;
}

function trimZeros(text) {
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

export function formatScalarElement(x, pp = 10) {
  if (typeof x === "string") return x;
  if (x instanceof PawArray) return formatValue(x, { pp, boxed: true });
  return formatNumber(x, pp);
}

// Returns an array of text lines for a value.
export function formatLines(value, options = {}) {
  const pp = options.pp ?? 10;
  const boxed = options.boxed ?? false;
  if (!(value instanceof PawArray)) {
    return [String(value)];
  }
  if (value.isScalar) {
    const v = value.data[0];
    if (v instanceof PawArray) {
      void boxed;
      return boxLines(formatLines(v, { pp, boxed: true }));
    }
    return [formatScalarElement(v, pp)];
  }
  if (value.rank === 1) {
    if (value.size === 0) {
      return [value.proto === " " ? "" : "⍬"];
    }
    if (value.isChar) {
      return [value.data.join("")];
    }
    if (!value.isNested) {
      return [value.data.map((x) => formatScalarElement(x, pp)).join(" ")];
    }
    // Nested vector: boxes side by side, bottom-aligned.
    const cells = value.data.map((x) =>
      x instanceof PawArray
        ? boxLines(formatLines(x, { pp, boxed: false }))
        : [formatScalarElement(x, pp)],
    );
    return joinHorizontally(cells, " ");
  }
  if (value.rank === 2) {
    if (value.shape[0] === 0 || value.shape[1] === 0) {
      return ["⍬"];
    }
    if (!value.isNested) {
      const rows = [];
      const widths = new Array(value.shape[1]).fill(0);
      const texts = [];
      for (let r = 0; r < value.shape[0]; r++) {
        const row = [];
        for (let c = 0; c < value.shape[1]; c++) {
          const x = value.data[r * value.shape[1] + c];
          const text = value.isChar ? x : formatScalarElement(x, pp);
          row.push(text);
          widths[c] = Math.max(widths[c], displayWidth(text));
        }
        texts.push(row);
      }
      for (const row of texts) {
        if (value.isChar) {
          rows.push(row.join(""));
        } else {
          rows.push(
            row.map((text, c) => padLeft(text, widths[c])).join(" "),
          );
        }
      }
      return rows;
    }
    const rowLines = [];
    for (let r = 0; r < value.shape[0]; r++) {
      const cells = [];
      for (let c = 0; c < value.shape[1]; c++) {
        const x = value.data[r * value.shape[1] + c];
        cells.push(
          x instanceof PawArray
            ? boxLines(formatLines(x, { pp, boxed: false }))
            : [formatScalarElement(x, pp)],
        );
      }
      rowLines.push(...joinHorizontally(cells, " "));
    }
    return rowLines;
  }
  // Rank 3+: planes separated by a blank line, like APL display.
  const lines = [];
  for (let i = 0; i < value.shape[0]; i++) {
    if (i > 0) lines.push("");
    const plane = sliceAlongAxis(value, 0, i);
    lines.push(...formatLines(plane, { pp, boxed }));
  }
  if (lines.length === 0) lines.push("⍬");
  return lines;
}

export function formatValue(value, options = {}) {
  return formatLines(value, options).join("\n");
}

export function boxLines(lines) {
  const width = Math.max(0, ...lines.map(displayWidth));
  const top = "┌" + "─".repeat(width) + "┐";
  const bottom = "└" + "─".repeat(width) + "┘";
  const middle = lines.map((line) => "│" + padRight(line, width) + "│");
  return [top, ...middle, bottom];
}

export function joinHorizontally(blocks, separator = " ") {
  const height = Math.max(1, ...blocks.map((b) => b.length));
  const widths = blocks.map((b) => Math.max(0, ...b.map(displayWidth)));
  const lines = [];
  for (let row = 0; row < height; row++) {
    const parts = blocks.map((block, i) => {
      const offset = height - block.length;
      const text = row >= offset ? block[row - offset] : "";
      return padRight(text, widths[i]);
    });
    lines.push(parts.join(separator).replace(/\s+$/, ""));
  }
  return lines;
}

export function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code === 0) continue;
    // Wide CJK ranges count double; everything else single.
    if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60)
    ) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

export function padRight(text, width) {
  const missing = width - displayWidth(text);
  return missing > 0 ? text + " ".repeat(missing) : text;
}

export function padLeft(text, width) {
  const missing = width - displayWidth(text);
  return missing > 0 ? " ".repeat(missing) + text : text;
}

// Dyadic ⍕: left argument is width.decimals (or a pair), right is data.
// Returns a character matrix (or vector for a scalar) like APL format.
export function formatWithSpec(spec, value, pp = 10) {
  let width = 0;
  let decimals = null;
  if (spec.size === 1) {
    const v = spec.first();
    if (typeof v !== "number") throw new Error("format spec must be numeric");
    width = Math.trunc(Math.abs(v));
    decimals = Math.round((Math.abs(v) - width) * 10);
    if (v < 0) decimals = null;
  } else if (spec.size === 2) {
    width = Math.trunc(spec.data[0]);
    decimals = Math.trunc(spec.data[1]);
  }
  const formatOne = (x) => {
    if (typeof x === "string") return x;
    if (typeof x !== "number") return formatScalarElement(x, pp);
    let text;
    if (decimals === null) {
      text = formatNumber(x, pp);
    } else {
      text = x.toFixed(decimals);
      if (text.startsWith("-")) text = "¯" + text.slice(1);
    }
    if (width > 0) text = padLeft(text, width);
    return text;
  };
  if (value.isScalar) {
    return formatOne(value.data[0]);
  }
  if (value.rank === 1) {
    return value.data.map(formatOne).join(width > 0 ? "" : " ");
  }
  const rows = [];
  const cols = value.shape[value.rank - 1];
  const rowCount = value.size / cols;
  for (let r = 0; r < rowCount; r++) {
    const parts = [];
    for (let c = 0; c < cols; c++) {
      parts.push(formatOne(value.data[r * cols + c]));
    }
    rows.push(parts.join(width > 0 ? "" : " "));
  }
  return rows.join("\n");
}

export function describeShape(value) {
  if (!(value instanceof PawArray)) return typeof value;
  if (value.isScalar) return "scalar";
  return "shape " + value.shape.join("×") + ", rank " + value.rank;
}

export { numberToString };
