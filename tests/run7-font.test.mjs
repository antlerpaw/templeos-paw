import test from "node:test";
import assert from "node:assert/strict";
import {
  BinaryWriter,
  BitmapFont,
  CachedFontRenderer,
  FrameBuffer,
  GlyphAtlas,
  GlyphCache,
  Hinter,
  Kerning,
  TrueTypeFont,
  alphaCoverageSum,
  arabicPresentationForm,
  bidiClass,
  bitmapGlyphRows,
  blueZones,
  breakLines,
  embeddedBitmapFont,
  encodeSDF,
  flattenContour,
  flattenQuadratic,
  generateGlyphSDF,
  glyphCacheKey,
  layoutText,
  opticalKerningFallback,
  parseColor,
  pointInPolygon,
  polygonArea,
  quadraticPoint,
  rasterizePolygons,
  renderSDFScaled,
  renderTextToBuffer,
  reorderVisual,
  resolveBidiLevels,
  sdfToAlpha,
  shapeText,
  snapStemWidth,
  tableChecksum,
  truncateText,
  visualOrderIndices,
  windingNumber,
} from "../src/font/index.mjs";

function glyphBBox(contours) {
  const points = contours.flat();
  return {
    xMin: Math.min(...points.map((p) => p[0])),
    yMin: Math.min(...points.map((p) => p[1])),
    xMax: Math.max(...points.map((p) => p[0])),
    yMax: Math.max(...points.map((p) => p[1])),
  };
}
function simpleGlyph(contours) {
  const writer = new BinaryWriter();
  const bbox = glyphBBox(contours);
  writer.i16(contours.length);
  writer.i16(bbox.xMin);
  writer.i16(bbox.yMin);
  writer.i16(bbox.xMax);
  writer.i16(bbox.yMax);
  let end = -1;
  for (const contour of contours) {
    end += contour.length;
    writer.u16(end);
  }
  writer.u16(0);
  const points = contours.flat();
  for (const point of points) {
    writer.u8(point[2] === false ? 0 : 1);
  }
  let previousX = 0;
  for (const point of points) {
    writer.i16(point[0] - previousX);
    previousX = point[0];
  }
  let previousY = 0;
  for (const point of points) {
    writer.i16(point[1] - previousY);
    previousY = point[1];
  }
  return writer.toUint8Array();
}
function compositeGlyph() {
  const writer = new BinaryWriter();
  writer.i16(-1);
  writer.i16(0);
  writer.i16(0);
  writer.i16(500);
  writer.i16(830);
  writer.u16(0x0001 | 0x0002 | 0x0020);
  writer.u16(2);
  writer.i16(0);
  writer.i16(0);
  writer.u16(0x0001 | 0x0002 | 0x0100);
  writer.u16(7);
  writer.i16(200);
  writer.i16(750);
  writer.u16(3);
  writer.bytes(Uint8Array.from([0x00, 0x01, 0x02]));
  return writer.toUint8Array();
}
function pad4(bytes) {
  const writer = new BinaryWriter();
  writer.bytes(bytes);
  writer.padTo(4);
  return writer.toUint8Array();
}
function buildSyntheticTTF() {
  const glyphBytes = [
    simpleGlyph([
      [[50, 0], [450, 0], [450, 700], [50, 700]],
      [[150, 100], [150, 600], [350, 600], [350, 100]],
    ]),
    new Uint8Array(0),
    simpleGlyph([
      [[0, 0], [250, 700], [500, 0]],
      [[200, 180], [250, 330], [300, 180]],
    ]),
    simpleGlyph([[[0, 700], [180, 700], [250, 180], [320, 700], [500, 700], [320, 0], [180, 0]]]),
    simpleGlyph([[[0, 0], [300, 0], [470, 175, false], [300, 350], [470, 525, false], [300, 700], [0, 700]]]),
    simpleGlyph([[[0, 0], [350, 0], [350, 700], [0, 700]]]),
    compositeGlyph(),
    simpleGlyph([[[0, 0], [120, 0], [60, 90]]]),
    simpleGlyph([[[0, 0], [90, 0], [90, 90], [0, 90]]]),
    simpleGlyph([[[0, 0], [180, 0], [180, 700], [0, 700]]]),
    simpleGlyph([[[0, 0], [120, 0], [120, 700], [0, 700]]]),
    simpleGlyph([[[0, 0], [420, 0], [420, 650], [0, 650]]]),
    simpleGlyph([[[0, 0], [420, 0], [420, 500], [0, 500]]]),
  ];
  const advances = [500, 300, 540, 540, 520, 380, 540, 140, 120, 220, 160, 460, 460];
  const glyphNames = [
    ".notdef", "space", "A", "V", "B", "fi", "Aacute", "acute", "period",
    "f", "i", "alef", "beh",
  ];
  const cmapEntries = [
    [0x20, 1], [0x2e, 8], [0x41, 2], [0x42, 4], [0x56, 3],
    [0x66, 9], [0x69, 10], [0x301, 7], [0x5d0, 11], [0x628, 12],
    [0xc1, 6], [0x2026, 8], [0xfb01, 5], [0xfe90, 12], [0xfe91, 12],
  ].sort((a, b) => a[0] - b[0]);
  const tables = new Map();
  const head = new BinaryWriter();
  head.fixed(1); head.fixed(1); head.u32(0); head.u32(0x5f0f3cf5);
  head.u16(0); head.u16(1000); head.u32(0); head.u32(0); head.u32(0); head.u32(0);
  head.i16(0); head.i16(0); head.i16(540); head.i16(830);
  head.u16(0); head.u16(8); head.i16(2); head.i16(1); head.i16(0);
  tables.set("head", head.toUint8Array());
  const hhea = new BinaryWriter();
  hhea.fixed(1); hhea.i16(800); hhea.i16(-200); hhea.i16(100);
  hhea.u16(560); hhea.i16(0); hhea.i16(0); hhea.i16(540);
  hhea.i16(1); hhea.i16(0); hhea.i16(0);
  hhea.i16(0); hhea.i16(0); hhea.i16(0); hhea.i16(0);
  hhea.i16(0); hhea.u16(advances.length);
  tables.set("hhea", hhea.toUint8Array());
  const maxp = new BinaryWriter();
  maxp.fixed(1); maxp.u16(glyphBytes.length);
  for (const value of [16, 2, 16, 2, 2, 0, 0, 0, 0, 16, 16, 2, 2]) maxp.u16(value);
  tables.set("maxp", maxp.toUint8Array());
  const hmtx = new BinaryWriter();
  for (const advance of advances) { hmtx.u16(advance); hmtx.i16(0); }
  tables.set("hmtx", hmtx.toUint8Array());
  const glyf = new BinaryWriter();
  const locaValues = [];
  for (const bytes of glyphBytes) {
    locaValues.push(glyf.tell());
    glyf.bytes(pad4(bytes));
  }
  locaValues.push(glyf.tell());
  tables.set("glyf", glyf.toUint8Array());
  const loca = new BinaryWriter();
  for (const value of locaValues) loca.u32(value);
  tables.set("loca", loca.toUint8Array());
  const cmapSub = new BinaryWriter();
  const segCount = cmapEntries.length + 1;
  cmapSub.u16(4); cmapSub.u16(16 + segCount * 8); cmapSub.u16(0);
  cmapSub.u16(segCount * 2); cmapSub.u16(16); cmapSub.u16(3); cmapSub.u16(0);
  for (const entry of cmapEntries) cmapSub.u16(entry[0]);
  cmapSub.u16(0xffff);
  cmapSub.u16(0);
  for (const entry of cmapEntries) cmapSub.u16(entry[0]);
  cmapSub.u16(0xffff);
  for (const entry of cmapEntries) {
    let delta = (entry[1] - entry[0]) & 0xffff;
    if (delta > 0x7fff) delta -= 0x10000;
    cmapSub.i16(delta);
  }
  cmapSub.i16(1);
  for (let index = 0; index < segCount; index += 1) cmapSub.u16(0);
  const cmap = new BinaryWriter();
  cmap.u16(0); cmap.u16(1); cmap.u16(3); cmap.u16(1); cmap.u32(12);
  cmap.bytes(cmapSub.toUint8Array());
  tables.set("cmap", cmap.toUint8Array());
  const nameStrings = [
    [1, "Synthetic Paw"], [2, "Regular"], [4, "Synthetic Paw Regular"],
    [6, "SyntheticPaw"], [16, "Synthetic Paw"], [17, "Regular"],
  ];
  const name = new BinaryWriter();
  name.u16(0); name.u16(nameStrings.length);
  name.u16(6 + nameStrings.length * 12);
  let stringOffset = 0;
  const encoded = nameStrings.map(([id, value]) => {
    const bytes = [];
    for (const char of value) { bytes.push(0, char.charCodeAt(0)); }
    return { id, bytes: Uint8Array.from(bytes) };
  });
  for (const item of encoded) {
    name.u16(3); name.u16(1); name.u16(0x0409); name.u16(item.id);
    name.u16(item.bytes.length); name.u16(stringOffset);
    stringOffset += item.bytes.length;
  }
  for (const item of encoded) name.bytes(item.bytes);
  tables.set("name", name.toUint8Array());
  const post = new BinaryWriter();
  post.fixed(2); post.fixed(0); post.i16(-100); post.i16(50);
  post.u32(0); post.u32(0); post.u32(0); post.u32(0); post.u32(0);
  post.u16(glyphNames.length);
  glyphNames.forEach((glyphName, index) => post.u16(258 + index));
  for (const glyphName of glyphNames) {
    post.u8(glyphName.length);
    for (const char of glyphName) post.u8(char.charCodeAt(0));
  }
  tables.set("post", post.toUint8Array());
  const os2 = new BinaryWriter();
  os2.u16(4); os2.i16(500); os2.u16(400); os2.u16(5); os2.i16(0);
  for (let index = 0; index < 11; index += 1) os2.i16(0);
  for (let index = 0; index < 10; index += 1) os2.u8(0);
  os2.u32(1); os2.u32(0); os2.u32(0); os2.u32(0);
  os2.tag("PAW "); os2.u16(64); os2.u16(0x20); os2.u16(0xfb01);
  os2.i16(800); os2.i16(-200); os2.i16(100); os2.u16(850); os2.u16(250);
  os2.u32(1); os2.u32(0);
  os2.i16(500); os2.i16(700); os2.u16(0); os2.u16(0x20); os2.u16(2);
  tables.set("OS/2", os2.toUint8Array());
  const kern = new BinaryWriter();
  kern.u16(0); kern.u16(1);
  kern.u16(0); kern.u16(20); kern.u16(0x0001);
  kern.u16(1); kern.u16(6); kern.u16(0); kern.u16(0);
  kern.u16(2); kern.u16(3); kern.i16(-80);
  tables.set("kern", kern.toUint8Array());
  const gpos = new BinaryWriter();
  gpos.u16(1); gpos.u16(0); gpos.u16(10); gpos.u16(12); gpos.u16(14);
  gpos.u16(0);
  gpos.u16(0);
  gpos.u16(1); gpos.u16(4);
  gpos.u16(2); gpos.u16(0); gpos.u16(1); gpos.u16(8);
  gpos.u16(1); gpos.u16(12); gpos.u16(4); gpos.u16(0); gpos.u16(1); gpos.u16(18);
  gpos.u16(1); gpos.u16(1); gpos.u16(2);
  gpos.u16(1); gpos.u16(3); gpos.i16(-120);
  tables.set("GPOS", gpos.toUint8Array());
  const gsub = new BinaryWriter();
  gsub.u16(1); gsub.u16(0); gsub.u16(10); gsub.u16(12); gsub.u16(14);
  gsub.u16(0);
  gsub.u16(0);
  gsub.u16(1); gsub.u16(4);
  gsub.u16(4); gsub.u16(0); gsub.u16(1); gsub.u16(8);
  gsub.u16(1); gsub.u16(8); gsub.u16(1); gsub.u16(14);
  gsub.u16(1); gsub.u16(1); gsub.u16(9);
  gsub.u16(1); gsub.u16(4);
  gsub.u16(5); gsub.u16(2); gsub.u16(10);
  tables.set("GSUB", gsub.toUint8Array());
  const tags = [...tables.keys()].sort();
  const headerSize = 12 + tags.length * 16;
  let offset = headerSize;
  const directory = [];
  for (const tag of tags) {
    const bytes = tables.get(tag);
    directory.push({ tag, offset, length: bytes.length, checksum: tableChecksum(bytes) });
    offset += pad4(bytes).length;
  }
  const fontWriter = new BinaryWriter();
  fontWriter.u32(0x00010000);
  fontWriter.u16(tags.length);
  fontWriter.u16(128); fontWriter.u16(3); fontWriter.u16(0);
  for (const entry of directory) {
    fontWriter.tag(entry.tag);
    fontWriter.u32(entry.checksum);
    fontWriter.u32(entry.offset);
    fontWriter.u32(entry.length);
  }
  for (const entry of directory) fontWriter.bytes(pad4(tables.get(entry.tag)));
  const bytes = fontWriter.toUint8Array();
  const adjustment = (0xb1b0afba - tableChecksum(bytes)) >>> 0;
  const headEntry = directory.find((entry) => entry.tag === "head");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(headEntry.offset + 8, adjustment, false);
  return bytes;
}
const fontBytes = buildSyntheticTTF();
const font = TrueTypeFont.parse(fontBytes);

test("TTF parser reads directory and core tables", () => {
  assert.equal(font.unitsPerEm, 1000);
  assert.equal(font.numGlyphs, 13);
  assert.equal(font.head.magicValid, true);
  assert.equal(font.hhea.ascender, 800);
  assert.equal(font.hhea.lineHeight, 1100);
  assert.equal(font.maxp.maxContours, 2);
  assert.equal(font.advanceWidth(2), 540);
  assert.equal(font.os2.capHeight, 700);
  assert.equal(font.os2.xHeight, 500);
  assert.equal(font.os2.vendorId, "PAW ");
  for (const tag of ["cmap", "glyf", "head", "hhea", "maxp", "hmtx", "loca", "name", "post", "kern", "GPOS", "GSUB"]) {
    assert.equal(font.hasTable(tag), true, tag);
    assert.equal(font.verifyTableChecksum(tag), true, tag);
  }
});
test("cmap, name and post resolve glyphs", () => {
  assert.equal(font.glyphIdForCharacter("A"), 2);
  assert.equal(font.glyphIdForCharacter("V"), 3);
  assert.equal(font.glyphIdForCharacter("\ufb01"), 5);
  assert.equal(font.glyphIdForCharacter("Z"), 0);
  assert.equal(font.hasCodePoint(0x41), true);
  assert.equal(font.familyName, "Synthetic Paw");
  assert.equal(font.postScriptName, "SyntheticPaw");
  assert.equal(font.glyphName(2), "A");
  assert.equal(font.glyphIdForName("fi"), 5);
  assert.ok(font.codePoints().includes(0x41));
});
test("glyf simple, curved, empty and composite outlines", () => {
  const a = font.glyphOutline(2);
  assert.equal(a.contours.length, 2);
  assert.equal(a.bbox.maxY, 700);
  const b = font.glyphOutline(4);
  assert.equal(b.contours[0].some((point) => point.onCurve === false), true);
  assert.equal(font.glyphOutline(1).contours.length, 0);
  const composite = font.glyphOutline(6);
  assert.equal(composite.composite, true);
  assert.equal(composite.components.length, 2);
  assert.equal(composite.instructions.length, 3);
  assert.ok(composite.contours.length >= 3);
  assert.ok(composite.bbox.maxY >= 830);
});
test("quadratic bezier flattening and implied points", () => {
  const middle = quadraticPoint({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 }, 0.5);
  assert.deepEqual([middle.x, middle.y], [50, 50]);
  const flattened = flattenQuadratic({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 }, 0.5);
  assert.ok(flattened.length > 4);
  const contour = flattenContour([
    { x: 0, y: 0, onCurve: false },
    { x: 50, y: 100, onCurve: false },
    { x: 100, y: 0, onCurve: false },
    { x: 50, y: -50, onCurve: false },
  ], 1);
  assert.ok(contour.length > 6);
  assert.equal(pointInPolygon({ x: 5, y: 5 }, [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
  ]), true);
  assert.equal(polygonArea([
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
  ]), 100);
  assert.notEqual(windingNumber({ x: 5, y: 5 }, [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
  ]), 0);
});
test("scanline nonzero and even-odd differ on overlapping contours", () => {
  const outer = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
  const innerSame = [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }];
  const nonzero = rasterizePolygons([outer, innerSame], 20, 20, { fillRule: "nonzero" });
  const evenOdd = rasterizePolygons([outer, innerSame], 20, 20, { fillRule: "evenodd" });
  assert.equal(nonzero[10 * 20 + 10], 255);
  assert.equal(evenOdd[10 * 20 + 10], 0);
  assert.ok(alphaCoverageSum(nonzero) > alphaCoverageSum(evenOdd));
  const glyph = font.rasterizeCharacter("A", 40);
  assert.ok(glyph.width > 10);
  assert.ok(alphaCoverageSum(glyph.alpha) > 20);
  const notdef = font.rasterizeGlyph(0, 40);
  assert.equal(notdef.alpha[20 * notdef.width + Math.floor(notdef.width / 2)], 0);
});
test("hinting-lite snaps blue zones and stems", () => {
  const zones = blueZones(font, 16);
  assert.equal(zones.find((zone) => zone.name === "baseline").snapped, 0);
  assert.equal(snapStemWidth(1.2, 12), 1);
  const hinter = new Hinter(font);
  const hinted = hinter.hintOutline(font.glyphOutline(2), 16);
  assert.equal(hinted.hinted, true);
  assert.ok(hinted.contours[0].some((point) => point.y === 0));
  const rendered = font.rasterizeGlyph(2, 16, { hinting: true });
  assert.ok(alphaCoverageSum(rendered.alpha) > 5);
  assert.equal(hinter.hintAdvance(540, 16), 9);
});
test("kerning kern table, GPOS precedence and classes", () => {
  assert.equal(font.kernTable.pairs.get("2,3"), -80);
  assert.equal(font.gpos.pairs.get("2,3"), -120);
  assert.equal(font.kerning(2, 3), -120);
  assert.equal(font.ligatures().length, 1);
  assert.deepEqual(font.ligatures()[0].components, [9, 10]);
  const kerning = new Kerning();
  kerning.assignLeftClass(2, "A-like");
  kerning.assignRightClass(3, "V-like");
  kerning.setClass("A-like", "V-like", -55);
  assert.equal(kerning.get(2, 3), -55);
  assert.ok(opticalKerningFallback(0x41, 0x56, 1000) < 0);
  const shaped = shapeText(font, "AV", { size: 100 });
  assert.ok(shaped.width < font.measureText("AV", 100, { kerning: false }));
});
test("shaping ligature, combining mark and Arabic forms", () => {
  const ligature = shapeText(font, "fi", { size: 20 });
  assert.equal(ligature.glyphs.length, 1);
  assert.equal(ligature.glyphs[0].glyphId, 5);
  const combining = shapeText(font, "A\u0301", { size: 20 });
  assert.equal(combining.glyphs.length, 2);
  assert.equal(combining.glyphs[1].advance, 0);
  assert.equal(arabicPresentationForm("\u0628\u0628", 0).form, "initial");
  assert.equal(arabicPresentationForm("\u0628\u0628", 1).form, "final");
  const arabic = shapeText(font, "\u0628\u0628", { size: 20 });
  assert.equal(arabic.baseDirection, "rtl");
  assert.equal(arabic.visualGlyphs[0].cluster, 1);
});
test("bidi-lite classes, levels and visual reorder", () => {
  assert.equal(bidiClass(0x41), "L");
  assert.equal(bidiClass(0x5d0), "R");
  assert.equal(bidiClass(0x628), "AL");
  assert.equal(bidiClass(0x35), "EN");
  const bidi = resolveBidiLevels("abc \u05d0\u05d0 def");
  assert.equal(bidi.baseDirection, "ltr");
  assert.equal(bidi.levels[4], 1);
  const visual = visualOrderIndices("abc \u05d0\u05d0 def");
  assert.ok(visual.indexOf(5) < visual.indexOf(4));
  assert.deepEqual(reorderVisual(["a", "b", "c"], [0, 0, 0]), ["a", "b", "c"]);
  const rtl = resolveBidiLevels("\u05d0\u05d0 abc");
  assert.equal(rtl.baseDirection, "rtl");
});
test("layout wrapping, alignment, justify, ellipsis", () => {
  const lines = breakLines(font, "AA VV AA VV", { size: 20, maxWidth: 55 });
  assert.ok(lines.length >= 2);
  const centered = layoutText(font, "A", { size: 20, maxWidth: 100, align: "center" });
  assert.ok(centered.lines[0].x > 20);
  const right = layoutText(font, "A", { size: 20, maxWidth: 100, align: "right" });
  assert.ok(right.lines[0].x > centered.lines[0].x);
  const justified = layoutText(font, "A V A V A V", {
    size: 20, maxWidth: 80, align: "justify",
  });
  assert.ok(justified.lines.length >= 2);
  const truncated = layoutText(font, "AAAA AAAA AAAA", {
    size: 20, maxWidth: 60, maxLines: 1,
  });
  assert.equal(truncated.lines.length, 1);
  assert.equal(truncated.lines[0].truncated, true);
  assert.ok(truncateText(font, "AAAAAAAA", 35, { size: 20 }).endsWith("\u2026"));
});
test("glyph cache LRU, bytes and atlas packing", () => {
  const cache = new GlyphCache({ maxEntries: 2, maxBytes: 100000 });
  cache.set("a", { alpha: new Uint8Array(4) });
  cache.set("b", { alpha: new Uint8Array(4) });
  assert.ok(cache.get("a"));
  cache.set("c", { alpha: new Uint8Array(4) });
  assert.equal(cache.has("b"), false);
  assert.equal(cache.stats().evictions, 1);
  const key = glyphCacheKey({ fontId: "paw", glyphId: 2, size: 16, hinting: true });
  assert.match(key, /paw\|2\|16\|h/);
  const atlas = new GlyphAtlas({ width: 64, height: 64, padding: 1 });
  const glyph = font.rasterizeGlyph(2, 32);
  const entry = atlas.insert("A32", glyph);
  assert.ok(entry);
  assert.equal(entry.page, 0);
  assert.ok(atlas.stats().occupancy > 0);
  assert.ok(atlas.pageData(0).some((value) => value > 0));
  const renderer = new CachedFontRenderer(font, { atlas });
  const first = renderer.glyph(2, 24);
  const second = renderer.glyph(2, 24);
  assert.equal(first, second);
  assert.equal(renderer.stats().cache.hits, 1);
});
test("SDF generation, threshold and scaled rendering", () => {
  const glyph = font.rasterizeGlyph(2, 48);
  const sdfGlyph = generateGlyphSDF(glyph, { spread: 8 });
  assert.equal(sdfGlyph.width, glyph.width + 16);
  const center = sdfGlyph.sdf[Math.floor(sdfGlyph.height / 2) * sdfGlyph.width + Math.floor(sdfGlyph.width / 2)];
  assert.ok(center > 0);
  const alpha = sdfToAlpha(sdfGlyph.sdf, sdfGlyph.width, sdfGlyph.height, { spread: 8 });
  assert.ok(alphaCoverageSum(alpha) > 50);
  const scaled = renderSDFScaled(sdfGlyph.sdf, sdfGlyph.width, sdfGlyph.height, 96, 96, { spread: 8 });
  assert.ok(alphaCoverageSum(scaled) > 200);
  const direct = encodeSDF(glyph.alpha, glyph.width, glyph.height, { spread: 4 });
  assert.equal(direct.length, glyph.alpha.length);
  const viaFont = font.rasterizeGlyphSDF(2, 48, { spread: 8 });
  assert.equal(viaFont.isSDF, true);
});
test("embedded bitmap fallback font", () => {
  assert.equal(bitmapGlyphRows("A").length, 7);
  assert.equal(embeddedBitmapFont.has("A"), true);
  assert.equal(embeddedBitmapFont.has("\u2605"), true);
  const measured = embeddedBitmapFont.measure("HELLO", 16);
  assert.ok(measured.width > 40);
  const glyph = embeddedBitmapFont.glyphAlpha("A", 16);
  assert.ok(alphaCoverageSum(glyph.alpha) > 10);
  const smooth = embeddedBitmapFont.glyphAlphaSmooth("A", 20);
  assert.ok(smooth.alpha.some((value) => value > 0 && value < 255));
  const custom = new BitmapFont();
  assert.ok(custom.outline("A").contours.length > 3);
  assert.equal(bitmapGlyphRows("\u4e2d").length, 7);
});
test("render to RGBA and gray buffers, fallback and SDF", () => {
  assert.deepEqual(parseColor("#ff8000"), [255, 128, 0, 255]);
  const buffer = new FrameBuffer(120, 60, { clear: [0, 0, 0, 255] });
  const result = buffer.drawText(font, "AV", 4, 4, { size: 32, color: "#ffffff" });
  assert.ok(result.width > 20);
  assert.ok(buffer.nonEmptyPixels() > 50);
  assert.equal(buffer.toRGBA().length, 120 * 60 * 4);
  assert.equal(buffer.toGray().length, 120 * 60);
  assert.ok(buffer.toPPM().length > 120 * 60 * 3);
  assert.ok(buffer.toAscii().includes("#") || buffer.toAscii().includes("*") || buffer.toAscii().length > 0);
  const fallback = renderTextToBuffer(null, "PAW", { size: 16 });
  assert.ok(fallback.nonEmptyPixels() > 20);
  const sdfBuffer = new FrameBuffer(80, 80, { clear: [0, 0, 0, 255] });
  const sdfGlyph = font.rasterizeGlyphSDF(2, 32, { spread: 6 });
  sdfBuffer.drawSDFGlyph(sdfGlyph, 4, 4, 64, 64, { spread: 6, color: [255, 255, 255, 255] });
  assert.ok(sdfBuffer.nonEmptyPixels() > 100);
  const clipped = new FrameBuffer(10, 10, { clear: [0, 0, 0, 255] });
  clipped.setClip({ x: 0, y: 0, width: 2, height: 2 });
  clipped.fillRect(0, 0, 10, 10, [255, 255, 255, 255]);
  assert.deepEqual(clipped.getPixel(5, 5), [0, 0, 0, 255]);
});
