import { BinaryReader, tableChecksum, toUint8Array } from "./bytes.mjs";
import {
  parseCmap,
  parseGposKerning,
  parseGsubLigatures,
  parseHead,
  parseHhea,
  parseHmtx,
  parseKern,
  parseLoca,
  parseMaxp,
  parseName,
  parseOS2,
  parsePost,
  parseSfntDirectory,
  parseVhea,
} from "./tables.mjs";
import { addPhantomPoints, emptyGlyph, parseGlyphOutline } from "./glyf.mjs";
import { rasterizeOutline } from "./scanline.mjs";
import { Hinter, contrastAdjustment } from "./hinting.mjs";
import { Kerning } from "./kerning.mjs";
import { generateGlyphSDF } from "./sdf.mjs";
import { flattenOutline, polygonBounds } from "./bezier.mjs";

export class FontParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "FontParseError";
  }
}
export function isTrueTypeData(input) {
  try {
    const data = toUint8Array(input);
    if (data.length < 4) {
      return false;
    }
    const tag = String.fromCharCode(data[0], data[1], data[2], data[3]);
    if (tag === "true" || tag === "typ1" || tag === "OTTO" || tag === "ttcf") {
      return true;
    }
    const version =
      ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0;
    return version === 0x00010000;
  } catch {
    return false;
  }
}
export function parseTrueTypeCollection(input) {
  const data = toUint8Array(input);
  const reader = new BinaryReader(data);
  const tag = reader.tag();
  if (tag !== "ttcf") {
    return [TrueTypeFont.parse(data)];
  }
  const major = reader.u16();
  const minor = reader.u16();
  const count = reader.u32();
  const offsets = [];
  for (let index = 0; index < count; index += 1) {
    offsets.push(reader.u32());
  }
  const fonts = offsets.map((offset) => TrueTypeFont.parse(data, offset));
  for (const font of fonts) {
    font.collectionVersion = { major, minor };
  }
  return fonts;
}
export class TrueTypeFont {
  constructor(data, offset = 0) {
    this.data = toUint8Array(data);
    this.offset = offset;
    this.reader = new BinaryReader(this.data, offset);
    this.directory = parseSfntDirectory(this.reader);
    this.sfntVersion = this.directory.sfntVersion;
    this.tables = this.directory.tables;
    this.isCFF =
      this.sfntVersion === 0x4f54544f || this.tables.has("CFF ") || this.tables.has("CFF2");
    this.outlineCache = new Map();
    this.parseRequiredTables();
    this.parseOptionalTables();
  }
  static parse(input, offset = 0) {
    const data = toUint8Array(input);
    if (data.length < 12) {
      throw new FontParseError("font data is too short");
    }
    const tag = String.fromCharCode(
      data[offset],
      data[offset + 1],
      data[offset + 2],
      data[offset + 3],
    );
    if (tag === "ttcf") {
      const fonts = parseTrueTypeCollection(data);
      if (fonts.length === 0) {
        throw new FontParseError("empty TrueType collection");
      }
      return fonts[0];
    }
    return new TrueTypeFont(data, offset);
  }
  tableReader(tag) {
    const table = this.tables.get(tag);
    if (!table) {
      return null;
    }
    return new BinaryReader(this.data, this.offset + table.offset, table.length);
  }
  hasTable(tag) {
    return this.tables.has(tag);
  }
  tableTags() {
    return [...this.tables.keys()].sort();
  }
  verifyTableChecksum(tag) {
    const table = this.tables.get(tag);
    if (!table) {
      return false;
    }
    let checksum = tableChecksum(
      this.data,
      this.offset + table.offset,
      table.length,
    );
    if (tag === "head" && table.length >= 12) {
      const copy = this.data.slice(
        this.offset + table.offset,
        this.offset + table.offset + table.length,
      );
      copy[8] = 0;
      copy[9] = 0;
      copy[10] = 0;
      copy[11] = 0;
      checksum = tableChecksum(copy, 0, copy.length);
    }
    return checksum === table.checksum;
  }
  verifyChecksums() {
    const result = {};
    for (const tag of this.tableTags()) {
      result[tag] = this.verifyTableChecksum(tag);
    }
    return result;
  }
  requireTable(tag) {
    const reader = this.tableReader(tag);
    if (!reader) {
      throw new FontParseError(`missing required table ${tag}`);
    }
    return reader;
  }
  parseRequiredTables() {
    this.head = parseHead(this.requireTable("head"));
    this.hhea = parseHhea(this.requireTable("hhea"));
    this.maxp = parseMaxp(this.requireTable("maxp"));
    this.unitsPerEm = this.head.unitsPerEm || 1000;
    this.numGlyphs = this.maxp.numGlyphs;
    const hmtx = parseHmtx(this.requireTable("hmtx"), this.hhea, this.maxp);
    this.advances = hmtx.advances;
    this.leftSideBearings = hmtx.leftSideBearings;
    const cmapReader = this.tableReader("cmap");
    this.cmap = cmapReader ? parseCmap(cmapReader) : null;
    const locaReader = this.tableReader("loca");
    const glyfTable = this.tables.get("glyf");
    if (locaReader && glyfTable) {
      this.loca = parseLoca(locaReader, this.head, this.maxp);
      this.glyfOffset = this.offset + glyfTable.offset;
    } else {
      this.loca = new Uint32Array(this.numGlyphs + 1);
      this.glyfOffset = 0;
    }
  }
  parseOptionalTables() {
    const nameReader = this.tableReader("name");
    this.name = nameReader
      ? parseName(nameReader)
      : { format: 0, count: 0, records: [], langTags: [], preferred: {} };
    const postReader = this.tableReader("post");
    this.post = postReader
      ? parsePost(postReader, this.numGlyphs)
      : { version: 3, glyphNames: new Array(this.numGlyphs).fill(null) };
    const os2Reader = this.tableReader("OS/2");
    this.os2 = os2Reader ? parseOS2(os2Reader) : null;
    const vheaReader = this.tableReader("vhea");
    this.vhea = vheaReader ? parseVhea(vheaReader) : null;
    const kernReader = this.tableReader("kern");
    this.kernTable = kernReader
      ? parseKern(kernReader)
      : { version: 0, pairs: new Map(), subtables: [] };
    const gposReader = this.tableReader("GPOS");
    this.gpos = gposReader
      ? parseGposKerning(gposReader)
      : { pairs: new Map(), lookupCount: 0 };
    const gsubReader = this.tableReader("GSUB");
    this.gsub = gsubReader
      ? parseGsubLigatures(gsubReader)
      : { ligatures: [], lookupCount: 0 };
    this.kerningTable = new Kerning(this.kernTable.pairs, this.gpos.pairs);
    this.familyName =
      this.name.preferred.typographicFamily ||
      this.name.preferred.family ||
      "Unknown";
    this.fullName = this.name.preferred.fullName || this.familyName;
    this.postScriptName = this.name.preferred.postScriptName || this.familyName;
    this.ascender = this.hhea.ascender;
    this.descender = this.hhea.descender;
    this.lineGap = this.hhea.lineGap;
    this.capHeight =
      this.os2 && this.os2.capHeight ? this.os2.capHeight : this.unitsPerEm * 0.7;
    this.xHeight =
      this.os2 && this.os2.xHeight ? this.os2.xHeight : this.unitsPerEm * 0.5;
  }
  glyphIdForCodePoint(codePoint) {
    if (!this.cmap) {
      return 0;
    }
    const glyph = this.cmap.lookup(codePoint);
    if (glyph < 0 || glyph >= this.numGlyphs) {
      return 0;
    }
    return glyph;
  }
  glyphIdForCharacter(character) {
    return this.glyphIdForCodePoint(character.codePointAt(0));
  }
  hasCodePoint(codePoint) {
    return this.glyphIdForCodePoint(codePoint) !== 0;
  }
  codePoints() {
    return this.cmap ? this.cmap.codePoints() : [];
  }
  advanceWidth(glyphId) {
    if (glyphId < 0 || glyphId >= this.numGlyphs) {
      return this.unitsPerEm / 2;
    }
    return this.advances[glyphId];
  }
  leftSideBearing(glyphId) {
    if (glyphId < 0 || glyphId >= this.numGlyphs) {
      return 0;
    }
    return this.leftSideBearings[glyphId];
  }
  rightSideBearing(glyphId) {
    const outline = this.glyphOutline(glyphId);
    const bbox = outline.bbox || { minX: 0, maxX: 0 };
    return this.advanceWidth(glyphId) - this.leftSideBearing(glyphId) - (bbox.maxX - bbox.minX);
  }
  glyphName(glyphId) {
    if (this.post && this.post.glyphNames[glyphId]) {
      return this.post.glyphNames[glyphId];
    }
    if (glyphId === 0) {
      return ".notdef";
    }
    return `glyph${glyphId}`;
  }
  glyphIdForName(name) {
    if (!this.post) {
      return 0;
    }
    const index = this.post.glyphNames.indexOf(name);
    return index >= 0 ? index : 0;
  }
  glyphOutline(glyphId) {
    if (glyphId < 0 || glyphId >= this.numGlyphs) {
      return emptyGlyph(glyphId);
    }
    if (this.outlineCache.has(glyphId)) {
      return this.outlineCache.get(glyphId);
    }
    let outline;
    if (this.isCFF && !this.tables.has("glyf")) {
      outline = emptyGlyph(glyphId);
      outline.cffUnsupported = true;
    } else {
      outline = parseGlyphOutline(this.data, this.glyfOffset, this.loca, glyphId);
    }
    outline = addPhantomPoints(
      outline,
      this.advanceWidth(glyphId),
      this.leftSideBearing(glyphId),
    );
    outline.advanceWidth = this.advanceWidth(glyphId);
    outline.leftSideBearing = this.leftSideBearing(glyphId);
    this.outlineCache.set(glyphId, outline);
    return outline;
  }
  kerning(leftGlyph, rightGlyph) {
    return this.kerningTable.get(leftGlyph, rightGlyph);
  }
  ligatures() {
    return this.gsub ? this.gsub.ligatures : [];
  }
  scaleForSize(size) {
    return size / this.unitsPerEm;
  }
  unitsToPixels(units, size) {
    return units * this.scaleForSize(size);
  }
  pixelsToUnits(pixels, size) {
    return pixels / this.scaleForSize(size);
  }
  metricsForSize(size) {
    const scale = this.scaleForSize(size);
    return {
      size,
      scale,
      unitsPerEm: this.unitsPerEm,
      ascender: this.ascender * scale,
      descender: this.descender * scale,
      lineGap: this.lineGap * scale,
      lineHeight: (this.ascender - this.descender + this.lineGap) * scale,
      capHeight: this.capHeight * scale,
      xHeight: this.xHeight * scale,
      underlinePosition: (this.post.underlinePosition || -100) * scale,
      underlineThickness: Math.max(1, (this.post.underlineThickness || 50) * scale),
    };
  }
  rasterizeGlyph(glyphId, size = 16, options = {}) {
    const outline = this.glyphOutline(glyphId);
    const scale = this.scaleForSize(size);
    const padding = options.padding ?? 1;
    let raster;
    if (options.hinting) {
      const hinter = new Hinter(this, options.hintingOptions || {});
      const hinted = hinter.hintOutline(outline, size, options.hintingOptions || {});
      const bounds = polygonBounds(hinted.contours);
      const left = Math.floor(bounds.minX) - padding;
      const top = Math.floor(-bounds.maxY) - padding;
      const width = Math.max(0, Math.ceil(bounds.maxX) - left + padding);
      const height = Math.max(0, Math.ceil(-bounds.minY) - top + padding);
      raster = rasterizeOutline(hinted, {
        scale: 1,
        offsetX: -left,
        offsetY: -top,
        width,
        height,
        fillRule: options.fillRule,
        supersample: options.supersample,
        tolerance: options.tolerance ?? 0.15,
      });
      raster.left = left;
      raster.top = top;
    } else {
      const bbox = outline.bbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      const left = Math.floor(bbox.minX * scale) - padding;
      const top = Math.floor(-bbox.maxY * scale) - padding;
      const width = Math.max(
        0,
        Math.ceil(bbox.maxX * scale) - left + padding,
      );
      const height = Math.max(
        0,
        Math.ceil(-bbox.minY * scale) - top + padding,
      );
      if (width === 0 || height === 0 || outline.contours.length === 0) {
        raster = {
          alpha: new Uint8Array(0),
          width: 0,
          height: 0,
          left: 0,
          top: 0,
          polygons: [],
        };
      } else {
        raster = rasterizeOutline(outline, {
          scale,
          offsetX: -left,
          offsetY: -top,
          width,
          height,
          fillRule: options.fillRule,
          supersample: options.supersample,
          tolerance: options.tolerance ?? Math.max(0.05, 0.25 / Math.max(size, 1)),
        });
        raster.left = left;
        raster.top = top;
      }
    }
    let alpha = raster.alpha;
    if (options.contrast) {
      const gamma = 1 / contrastAdjustment(size);
      const adjusted = new Uint8Array(alpha.length);
      for (let index = 0; index < alpha.length; index += 1) {
        adjusted[index] = Math.round(Math.pow(alpha[index] / 255, gamma) * 255);
      }
      alpha = adjusted;
    }
    return {
      glyphId,
      size,
      alpha,
      width: raster.width,
      height: raster.height,
      left: raster.left,
      top: raster.top,
      bearingX: raster.left,
      bearingY: -raster.top,
      advance: this.advanceWidth(glyphId) * scale,
      advanceUnits: this.advanceWidth(glyphId),
      leftSideBearing: this.leftSideBearing(glyphId) * scale,
      polygons: raster.polygons,
      outline,
    };
  }
  rasterizeCharacter(character, size = 16, options = {}) {
    const glyphId = this.glyphIdForCharacter(character);
    return this.rasterizeGlyph(glyphId, size, options);
  }
  rasterizeGlyphSDF(glyphId, size = 48, options = {}) {
    const glyph = this.rasterizeGlyph(glyphId, size, options);
    const sdfGlyph = generateGlyphSDF(glyph, options);
    return {
      ...glyph,
      ...sdfGlyph,
      alpha: sdfGlyph.sdf,
      isSDF: true,
    };
  }
  flattenedGlyph(glyphId, size = 16, tolerance = 0.2) {
    const outline = this.glyphOutline(glyphId);
    const scale = this.scaleForSize(size);
    const scaled = {
      contours: outline.contours.map((contour) =>
        contour.map((item) => ({
          x: item.x * scale,
          y: -item.y * scale,
          onCurve: item.onCurve !== false,
        })),
      ),
    };
    return flattenOutline(scaled, tolerance);
  }
  measureGlyphs(glyphIds, size = 16, options = {}) {
    const scale = this.scaleForSize(size);
    let width = 0;
    for (let index = 0; index < glyphIds.length; index += 1) {
      width += this.advanceWidth(glyphIds[index]) * scale;
      if (options.kerning !== false && index + 1 < glyphIds.length) {
        width += this.kerning(glyphIds[index], glyphIds[index + 1]) * scale;
      }
      if (options.tracking && index + 1 < glyphIds.length) {
        width += options.tracking;
      }
    }
    return width;
  }
  measureText(text, size = 16, options = {}) {
    const glyphIds = [];
    for (const character of text) {
      if (character === "\n") {
        continue;
      }
      glyphIds.push(this.glyphIdForCharacter(character));
    }
    return this.measureGlyphs(glyphIds, size, options);
  }
  summary() {
    return {
      family: this.familyName,
      fullName: this.fullName,
      postScriptName: this.postScriptName,
      unitsPerEm: this.unitsPerEm,
      numGlyphs: this.numGlyphs,
      ascender: this.ascender,
      descender: this.descender,
      lineGap: this.lineGap,
      capHeight: this.capHeight,
      xHeight: this.xHeight,
      tables: this.tableTags(),
      isCFF: this.isCFF,
      kerningPairs: this.kerningTable.size,
      ligatures: this.ligatures().length,
      cmapSubtables: this.cmap ? this.cmap.subtables.length : 0,
    };
  }
}
export function loadFont(input, offset = 0) {
  return TrueTypeFont.parse(input, offset);
}
