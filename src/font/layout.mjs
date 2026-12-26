export const BIDI_CLASSES = {
  L: "L",
  R: "R",
  AL: "AL",
  EN: "EN",
  AN: "AN",
  NSM: "NSM",
  WS: "WS",
  ON: "ON",
  B: "B",
  S: "S",
  ET: "ET",
  ES: "ES",
  CS: "CS",
  LRE: "LRE",
  RLE: "RLE",
  PDF: "PDF",
  BN: "BN",
};
export function bidiClass(codePoint) {
  if (codePoint === 0x0a || codePoint === 0x0d || codePoint === 0x2029) {
    return "B";
  }
  if (codePoint === 0x09 || codePoint === 0x0b || codePoint === 0x0c) {
    return "S";
  }
  if (codePoint === 0x20 || codePoint === 0x00a0 || codePoint === 0x3000) {
    return "WS";
  }
  if (codePoint === 0x202a) {
    return "LRE";
  }
  if (codePoint === 0x202b) {
    return "RLE";
  }
  if (codePoint === 0x202c) {
    return "PDF";
  }
  if (codePoint === 0x200c || codePoint === 0x200d || codePoint === 0xfeff) {
    return "BN";
  }
  if (
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x064b && codePoint <= 0x065f) ||
    codePoint === 0x0670 ||
    (codePoint >= 0x05b0 && codePoint <= 0x05bd) ||
    (codePoint >= 0x20d0 && codePoint <= 0x20f0)
  ) {
    return "NSM";
  }
  if (codePoint >= 0x30 && codePoint <= 0x39) {
    return "EN";
  }
  if (codePoint >= 0x0660 && codePoint <= 0x0669) {
    return "AN";
  }
  if (codePoint >= 0x06f0 && codePoint <= 0x06f9) {
    return "EN";
  }
  if (
    (codePoint >= 0x0590 && codePoint <= 0x05ff) ||
    (codePoint >= 0xfb1d && codePoint <= 0xfb4f)
  ) {
    return "R";
  }
  if (
    (codePoint >= 0x0600 && codePoint <= 0x06ff) ||
    (codePoint >= 0x0750 && codePoint <= 0x077f) ||
    (codePoint >= 0x08a0 && codePoint <= 0x08ff) ||
    (codePoint >= 0xfb50 && codePoint <= 0xfdff) ||
    (codePoint >= 0xfe70 && codePoint <= 0xfeff)
  ) {
    return "AL";
  }
  if (codePoint === 0x23 || codePoint === 0x24 || codePoint === 0x25 || codePoint === 0x40) {
    return "ET";
  }
  if (codePoint === 0x2b || codePoint === 0x2d) {
    return "ES";
  }
  if (
    codePoint === 0x2c ||
    codePoint === 0x2e ||
    codePoint === 0x2f ||
    codePoint === 0x3a ||
    codePoint === 0x00a0
  ) {
    return "CS";
  }
  if (
    (codePoint >= 0x41 && codePoint <= 0x5a) ||
    (codePoint >= 0x61 && codePoint <= 0x7a) ||
    (codePoint >= 0xc0 && codePoint <= 0x24f) ||
    (codePoint >= 0x0370 && codePoint <= 0x03ff) ||
    (codePoint >= 0x0400 && codePoint <= 0x04ff) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af)
  ) {
    return "L";
  }
  return "ON";
}
export function isStrongBidiClass(value) {
  return value === "L" || value === "R" || value === "AL";
}
export function firstStrongDirection(text) {
  for (const character of text) {
    const value = bidiClass(character.codePointAt(0));
    if (value === "L") {
      return "ltr";
    }
    if (value === "R" || value === "AL") {
      return "rtl";
    }
  }
  return "ltr";
}
export function resolveBidiLevels(text, baseDirection = "auto") {
  const characters = [...text];
  const classes = characters.map((character) => bidiClass(character.codePointAt(0)));
  const direction =
    baseDirection === "auto" ? firstStrongDirection(text) : baseDirection;
  const baseLevel = direction === "rtl" ? 1 : 0;
  const resolved = classes.slice();
  for (let index = 0; index < resolved.length; index += 1) {
    if (resolved[index] === "NSM") {
      let previous = index - 1;
      while (previous >= 0 && resolved[previous] === "NSM") {
        previous -= 1;
      }
      resolved[index] = previous >= 0 ? resolved[previous] : baseLevel === 1 ? "R" : "L";
    }
  }
  for (let index = 0; index < resolved.length; index += 1) {
    if (resolved[index] === "EN") {
      let previousStrong = null;
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        if (isStrongBidiClass(classes[cursor])) {
          previousStrong = classes[cursor];
          break;
        }
      }
      if (previousStrong === "AL") {
        resolved[index] = "AN";
      }
    }
  }
  for (let index = 0; index < resolved.length; index += 1) {
    if (resolved[index] === "ET") {
      const before = index > 0 ? resolved[index - 1] : null;
      const after = index + 1 < resolved.length ? resolved[index + 1] : null;
      if (before === "EN" || before === "AN" || after === "EN" || after === "AN") {
        resolved[index] = before === "AN" || after === "AN" ? "AN" : "EN";
      }
    }
    if (resolved[index] === "ES" || resolved[index] === "CS") {
      const before = index > 0 ? resolved[index - 1] : null;
      const after = index + 1 < resolved.length ? resolved[index + 1] : null;
      if (
        (before === "EN" && after === "EN") ||
        (before === "AN" && after === "AN")
      ) {
        resolved[index] = before;
      }
    }
  }
  let index = 0;
  while (index < resolved.length) {
    if (!["WS", "ON", "ET", "ES", "CS", "S", "BN"].includes(resolved[index])) {
      index += 1;
      continue;
    }
    let end = index;
    while (
      end < resolved.length &&
      ["WS", "ON", "ET", "ES", "CS", "S", "BN"].includes(resolved[end])
    ) {
      end += 1;
    }
    let before = baseLevel === 1 ? "R" : "L";
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const value = resolved[cursor];
      if (value === "L" || value === "R" || value === "AL") {
        before = value === "L" ? "L" : "R";
        break;
      }
      if (value === "EN" || value === "AN") {
        before = "R";
        break;
      }
    }
    let after = baseLevel === 1 ? "R" : "L";
    for (let cursor = end; cursor < resolved.length; cursor += 1) {
      const value = resolved[cursor];
      if (value === "L" || value === "R" || value === "AL") {
        after = value === "L" ? "L" : "R";
        break;
      }
      if (value === "EN" || value === "AN") {
        after = "R";
        break;
      }
    }
    const fill = before === after ? before : baseLevel === 1 ? "R" : "L";
    for (let cursor = index; cursor < end; cursor += 1) {
      if (resolved[cursor] !== "BN") {
        resolved[cursor] = fill;
      }
    }
    index = end;
  }
  const levels = resolved.map((value) => {
    if (baseLevel === 0) {
      if (value === "R" || value === "AL") {
        return 1;
      }
      if (value === "AN" || value === "EN") {
        return 2;
      }
      return 0;
    }
    if (value === "L" || value === "EN" || value === "AN") {
      return 2;
    }
    return 1;
  });
  return {
    characters,
    classes,
    resolved,
    levels,
    baseDirection: direction,
    baseLevel,
  };
}
export function reorderVisual(items, levels) {
  const order = items.map((item, index) => ({ item, index, level: levels[index] || 0 }));
  if (order.length === 0) {
    return [];
  }
  const maxLevel = Math.max(...order.map((entry) => entry.level));
  const minOdd = Math.min(
    ...order.map((entry) => entry.level).filter((level) => level % 2 === 1),
    Infinity,
  );
  const lowest = minOdd === Infinity ? maxLevel + 1 : minOdd;
  for (let level = maxLevel; level >= lowest; level -= 1) {
    let start = 0;
    while (start < order.length) {
      if (order[start].level < level) {
        start += 1;
        continue;
      }
      let end = start;
      while (end < order.length && order[end].level >= level) {
        end += 1;
      }
      const segment = order.slice(start, end).reverse();
      for (let cursor = start; cursor < end; cursor += 1) {
        order[cursor] = segment[cursor - start];
      }
      start = end;
    }
  }
  return order.map((entry) => entry.item);
}
export function visualOrderIndices(text, baseDirection = "auto") {
  const bidi = resolveBidiLevels(text, baseDirection);
  const indices = bidi.characters.map((character, index) => index);
  return reorderVisual(indices, bidi.levels);
}
const LIGATURE_CODEPOINTS = new Map([
  ["ffi", 0xfb03],
  ["ffl", 0xfb04],
  ["ff", 0xfb00],
  ["fi", 0xfb01],
  ["fl", 0xfb02],
  ["st", 0xfb06],
]);
const ARABIC_FORMS = {
  0x0627: [0xfe8d, 0xfe8e, null, null],
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92],
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98],
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c],
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4],
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8],
  0x062f: [0xfea9, 0xfeaa, null, null],
  0x0630: [0xfeab, 0xfeac, null, null],
  0x0631: [0xfead, 0xfeae, null, null],
  0x0632: [0xfeaf, 0xfeb0, null, null],
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4],
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc],
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0],
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8],
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc],
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0],
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4],
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8],
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0],
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4],
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec],
  0x0648: [0xfeed, 0xfeee, null, null],
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4],
};
function arabicJoiningType(codePoint) {
  const forms = ARABIC_FORMS[codePoint];
  if (!forms) {
    return "U";
  }
  return forms[2] ? "D" : "R";
}
export function arabicPresentationForm(text, index) {
  const characters = [...text];
  const codePoint = characters[index].codePointAt(0);
  const forms = ARABIC_FORMS[codePoint];
  if (!forms) {
    return { codePoint, form: "isolated" };
  }
  const previous = index > 0 ? characters[index - 1].codePointAt(0) : null;
  const next =
    index + 1 < characters.length ? characters[index + 1].codePointAt(0) : null;
  const joinsPrevious =
    previous !== null && arabicJoiningType(previous) === "D";
  const joinsNext =
    next !== null &&
    arabicJoiningType(codePoint) === "D" &&
    ARABIC_FORMS[next] !== undefined;
  let formIndex = 0;
  let form = "isolated";
  if (joinsPrevious && joinsNext && forms[3]) {
    formIndex = 3;
    form = "medial";
  } else if (joinsPrevious && forms[1]) {
    formIndex = 1;
    form = "final";
  } else if (joinsNext && forms[2]) {
    formIndex = 2;
    form = "initial";
  }
  return { codePoint: forms[formIndex] || codePoint, form };
}
export function isCombiningMark(codePoint) {
  return bidiClass(codePoint) === "NSM";
}
export function graphemeClusters(text) {
  const clusters = [];
  let current = "";
  let currentStart = 0;
  let offset = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    const joinsPrevious =
      isCombiningMark(codePoint) ||
      codePoint === 0x200d ||
      (current.endsWith("\u200d") && current.length > 0);
    if (current && !joinsPrevious) {
      clusters.push({ text: current, start: currentStart, end: offset });
      current = character;
      currentStart = offset;
    } else {
      if (!current) {
        currentStart = offset;
      }
      current += character;
    }
    offset += character.length;
  }
  if (current) {
    clusters.push({ text: current, start: currentStart, end: offset });
  }
  return clusters;
}
export function shapeText(font, text, options = {}) {
  const size = options.size ?? options.fontSize ?? 16;
  const scale = font && font.scaleForSize ? font.scaleForSize(size) : size / 1000;
  const bidi = resolveBidiLevels(text, options.direction || "auto");
  const characters = bidi.characters;
  const glyphs = [];
  let index = 0;
  while (index < characters.length) {
    const character = characters[index];
    if (character === "\n") {
      glyphs.push({
        glyphId: 0,
        codePoint: 0x0a,
        character,
        cluster: index,
        advance: 0,
        xOffset: 0,
        yOffset: 0,
        level: bidi.levels[index],
        isBreak: true,
      });
      index += 1;
      continue;
    }
    let consumed = 1;
    let glyphId = 0;
    let ligature = null;
    if (options.ligatures !== false && font) {
      const remaining = characters.slice(index, index + 3).join("");
      for (const length of [3, 2]) {
        const candidate = remaining.slice(0, length);
        const ligatureCodePoint = LIGATURE_CODEPOINTS.get(candidate);
        if (ligatureCodePoint && font.hasCodePoint(ligatureCodePoint)) {
          glyphId = font.glyphIdForCodePoint(ligatureCodePoint);
          consumed = length;
          ligature = candidate;
          break;
        }
      }
      if (!ligature && font.ligatures) {
        const componentIds = characters
          .slice(index, index + 4)
          .map((item) => font.glyphIdForCodePoint(item.codePointAt(0)));
        for (const entry of font.ligatures()) {
          const components = entry.components;
          if (components.length < 2 || components.length > componentIds.length) {
            continue;
          }
          let matches = true;
          for (let cursor = 0; cursor < components.length; cursor += 1) {
            if (components[cursor] !== componentIds[cursor]) {
              matches = false;
              break;
            }
          }
          if (matches) {
            glyphId = entry.glyph;
            consumed = components.length;
            ligature = characters.slice(index, index + consumed).join("");
            break;
          }
        }
      }
    }
    let presentation = null;
    if (!ligature) {
      const shaped = arabicPresentationForm(text, index);
      presentation = shaped.form;
      if (font && shaped.codePoint !== character.codePointAt(0) && font.hasCodePoint(shaped.codePoint)) {
        glyphId = font.glyphIdForCodePoint(shaped.codePoint);
      } else if (font) {
        glyphId = font.glyphIdForCodePoint(character.codePointAt(0));
      }
    }
    const codePoint = character.codePointAt(0);
    const combining = isCombiningMark(codePoint);
    let advance = font ? font.advanceWidth(glyphId) * scale : size * 0.6;
    if (combining) {
      advance = 0;
    }
    if (character === "\t") {
      const tabWidth = options.tabWidth ?? size * 4;
      advance = tabWidth;
      glyphId = font ? font.glyphIdForCodePoint(0x20) : 0;
    }
    glyphs.push({
      glyphId,
      codePoint,
      character: characters.slice(index, index + consumed).join(""),
      cluster: index,
      clusterLength: consumed,
      advance,
      advanceUnits: font ? font.advanceWidth(glyphId) : 0,
      xOffset: combining ? -size * 0.32 : 0,
      yOffset: combining ? size * 0.08 : 0,
      level: bidi.levels[index],
      direction: bidi.levels[index] % 2 === 1 ? "rtl" : "ltr",
      ligature,
      presentationForm: presentation,
      combining,
      kernAfter: 0,
    });
    index += consumed;
  }
  if (font && options.kerning !== false) {
    for (let cursor = 0; cursor + 1 < glyphs.length; cursor += 1) {
      if (glyphs[cursor].isBreak || glyphs[cursor + 1].isBreak) {
        continue;
      }
      const kern = font.kerning(glyphs[cursor].glyphId, glyphs[cursor + 1].glyphId);
      glyphs[cursor].kernAfter = kern * scale;
      glyphs[cursor].advance += kern * scale;
    }
  }
  if (options.tracking) {
    for (let cursor = 0; cursor + 1 < glyphs.length; cursor += 1) {
      glyphs[cursor].advance += options.tracking;
      glyphs[cursor].trackingAfter = options.tracking;
    }
  }
  const visual = options.visualOrder === false
    ? glyphs
    : reorderVisual(
        glyphs,
        glyphs.map((glyph) => glyph.level),
      );
  return {
    glyphs,
    visualGlyphs: visual,
    baseDirection: bidi.baseDirection,
    baseLevel: bidi.baseLevel,
    width: glyphs.reduce((sum, glyph) => sum + glyph.advance, 0),
  };
}
function splitWords(glyphs) {
  const words = [];
  let current = [];
  for (const glyph of glyphs) {
    if (glyph.isBreak) {
      if (current.length > 0) {
        words.push({ glyphs: current, breakAfter: true });
        current = [];
      } else {
        words.push({ glyphs: [], breakAfter: true });
      }
      continue;
    }
    current.push(glyph);
    if (glyph.character === " " || glyph.character === "\t") {
      words.push({ glyphs: current, breakAfter: false });
      current = [];
    }
  }
  if (current.length > 0) {
    words.push({ glyphs: current, breakAfter: false });
  }
  return words;
}
function glyphsWidth(glyphs) {
  return glyphs.reduce((sum, glyph) => sum + glyph.advance, 0);
}
function trimTrailingSpaces(glyphs) {
  const result = glyphs.slice();
  while (
    result.length > 0 &&
    (result[result.length - 1].character === " " ||
      result[result.length - 1].character === "\t")
  ) {
    result.pop();
  }
  return result;
}
export function breakLines(font, text, options = {}) {
  const size = options.size ?? options.fontSize ?? 16;
  const maxWidth = options.maxWidth ?? Infinity;
  const shaped = shapeText(font, text, { ...options, size, visualOrder: false });
  const words = splitWords(shaped.glyphs);
  const lines = [];
  let current = [];
  let currentWidth = 0;
  const pushLine = (force = false) => {
    const trimmed = trimTrailingSpaces(current);
    lines.push({
      glyphs: trimmed,
      width: glyphsWidth(trimmed),
      text: trimmed.map((glyph) => glyph.character).join(""),
    });
    current = [];
    currentWidth = 0;
    return force;
  };
  for (const word of words) {
    const wordWidth = glyphsWidth(word.glyphs);
    if (
      current.length > 0 &&
      Number.isFinite(maxWidth) &&
      currentWidth + wordWidth > maxWidth &&
      options.wrap !== false
    ) {
      pushLine();
    }
    if (
      Number.isFinite(maxWidth) &&
      wordWidth > maxWidth &&
      options.wrap !== false &&
      options.breakLongWords !== false
    ) {
      for (const glyph of word.glyphs) {
        if (current.length > 0 && currentWidth + glyph.advance > maxWidth) {
          pushLine();
        }
        current.push(glyph);
        currentWidth += glyph.advance;
      }
    } else {
      for (const glyph of word.glyphs) {
        current.push(glyph);
      }
      currentWidth += wordWidth;
    }
    if (word.breakAfter) {
      pushLine(true);
    }
  }
  if (current.length > 0 || lines.length === 0) {
    pushLine();
  }
  if (options.maxLines && lines.length > options.maxLines) {
    const kept = lines.slice(0, options.maxLines);
    if (options.ellipsis !== false && font) {
      const ellipsisGlyph = {
        glyphId: font.glyphIdForCodePoint(0x2026) || font.glyphIdForCodePoint(0x2e),
        codePoint: 0x2026,
        character: "\u2026",
        cluster: -1,
        advance: font.advanceWidth(
          font.glyphIdForCodePoint(0x2026) || font.glyphIdForCodePoint(0x2e),
        ) * font.scaleForSize(size),
        xOffset: 0,
        yOffset: 0,
        level: 0,
      };
      const last = kept[kept.length - 1];
      while (
        last.glyphs.length > 0 &&
        Number.isFinite(maxWidth) &&
        glyphsWidth(last.glyphs) + ellipsisGlyph.advance > maxWidth
      ) {
        last.glyphs.pop();
      }
      last.glyphs = trimTrailingSpaces(last.glyphs);
      last.glyphs.push(ellipsisGlyph);
      last.width = glyphsWidth(last.glyphs);
      last.text = last.glyphs.map((glyph) => glyph.character).join("");
      last.truncated = true;
    }
    return kept;
  }
  return lines;
}
export function layoutText(font, text, options = {}) {
  const size = options.size ?? options.fontSize ?? 16;
  const metrics = font
    ? font.metricsForSize(size)
    : {
        ascender: size * 0.8,
        descender: -size * 0.2,
        lineHeight: size * 1.2,
        lineGap: size * 0.2,
      };
  const lineHeight = options.lineHeight ?? metrics.lineHeight;
  const maxWidth = options.maxWidth ?? Infinity;
  const align = options.align || "left";
  const rawLines = breakLines(font, text, { ...options, size });
  const contentWidth = rawLines.reduce((maximum, line) => Math.max(maximum, line.width), 0);
  const boxWidth = Number.isFinite(maxWidth) ? maxWidth : contentWidth;
  const lines = rawLines.map((line, lineIndex) => {
    let x = 0;
    if (align === "center") {
      x = (boxWidth - line.width) / 2;
    } else if (align === "right" || align === "end") {
      x = boxWidth - line.width;
    }
    const baseline = metrics.ascender + lineIndex * lineHeight;
    const positioned = [];
    const visualGlyphs = reorderVisual(
      line.glyphs,
      line.glyphs.map((glyph) => glyph.level || 0),
    );
    let cursorX = x;
    const spaces = line.glyphs.filter((glyph) => glyph.character === " ").length;
    let extraSpace = 0;
    if (
      align === "justify" &&
      lineIndex + 1 < rawLines.length &&
      spaces > 0 &&
      Number.isFinite(maxWidth)
    ) {
      extraSpace = (boxWidth - line.width) / spaces;
    }
    for (const glyph of visualGlyphs) {
      positioned.push({
        ...glyph,
        x: cursorX + (glyph.xOffset || 0),
        y: baseline - (glyph.yOffset || 0),
        baseline,
        lineIndex,
      });
      cursorX += glyph.advance;
      if (glyph.character === " ") {
        cursorX += extraSpace;
      }
    }
    return {
      glyphs: positioned,
      logicalGlyphs: line.glyphs,
      width: line.width,
      x,
      y: lineIndex * lineHeight,
      baseline,
      text: line.text,
      truncated: Boolean(line.truncated),
    };
  });
  return {
    lines,
    width: contentWidth,
    boxWidth,
    height: lines.length * lineHeight,
    lineHeight,
    metrics,
    size,
    align,
    baseDirection: firstStrongDirection(text),
  };
}
export function measureTextLayout(font, text, options = {}) {
  const layout = layoutText(font, text, options);
  return {
    width: layout.width,
    height: layout.height,
    lines: layout.lines.length,
    lineHeight: layout.lineHeight,
  };
}
export function truncateText(font, text, maxWidth, options = {}) {
  const size = options.size ?? 16;
  const ellipsis = options.ellipsis ?? "\u2026";
  const measure = (value) =>
    font ? font.measureText(value, size, options) : value.length * size * 0.6;
  if (measure(text) <= maxWidth) {
    return text;
  }
  const characters = [...text];
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = characters.slice(0, middle).join("") + ellipsis;
    if (measure(candidate) <= maxWidth) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return characters.slice(0, low).join("").trimEnd() + ellipsis;
}
