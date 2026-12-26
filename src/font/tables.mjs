import {
  BinaryReader,
  latin1Decode,
  macRomanDecode,
  utf16beDecode,
  utf8Decode,
} from "./bytes.mjs";

export function parseHead(reader) {
  reader.seek(0);
  const version = reader.fixed();
  const fontRevision = reader.fixed();
  const checkSumAdjustment = reader.u32();
  const magicNumber = reader.u32();
  const flags = reader.u16();
  const unitsPerEm = reader.u16();
  const createdHigh = reader.u32();
  const createdLow = reader.u32();
  const modifiedHigh = reader.u32();
  const modifiedLow = reader.u32();
  const xMin = reader.i16();
  const yMin = reader.i16();
  const xMax = reader.i16();
  const yMax = reader.i16();
  const macStyle = reader.u16();
  const lowestRecPPEM = reader.u16();
  const fontDirectionHint = reader.i16();
  const indexToLocFormat = reader.i16();
  const glyphDataFormat = reader.i16();
  return {
    version,
    fontRevision,
    checkSumAdjustment,
    magicNumber,
    magicValid: magicNumber === 0x5f0f3cf5,
    flags,
    unitsPerEm,
    created: createdHigh * 4294967296 + createdLow,
    modified: modifiedHigh * 4294967296 + modifiedLow,
    xMin,
    yMin,
    xMax,
    yMax,
    bbox: { minX: xMin, minY: yMin, maxX: xMax, maxY: yMax },
    macStyle,
    bold: (macStyle & 1) !== 0,
    italic: (macStyle & 2) !== 0,
    underline: (macStyle & 4) !== 0,
    outline: (macStyle & 8) !== 0,
    shadow: (macStyle & 16) !== 0,
    condensed: (macStyle & 32) !== 0,
    extended: (macStyle & 64) !== 0,
    lowestRecPPEM,
    fontDirectionHint,
    indexToLocFormat,
    glyphDataFormat,
  };
}
export function parseHhea(reader) {
  reader.seek(0);
  const version = reader.fixed();
  const ascender = reader.i16();
  const descender = reader.i16();
  const lineGap = reader.i16();
  const advanceWidthMax = reader.u16();
  const minLeftSideBearing = reader.i16();
  const minRightSideBearing = reader.i16();
  const xMaxExtent = reader.i16();
  const caretSlopeRise = reader.i16();
  const caretSlopeRun = reader.i16();
  const caretOffset = reader.i16();
  const reserved = [];
  for (let index = 0; index < 4; index += 1) {
    reserved.push(reader.i16());
  }
  const metricDataFormat = reader.i16();
  const numberOfHMetrics = reader.u16();
  return {
    version,
    ascender,
    descender,
    lineGap,
    advanceWidthMax,
    minLeftSideBearing,
    minRightSideBearing,
    xMaxExtent,
    caretSlopeRise,
    caretSlopeRun,
    caretOffset,
    reserved,
    metricDataFormat,
    numberOfHMetrics,
    lineHeight: ascender - descender + lineGap,
  };
}
export function parseMaxp(reader) {
  reader.seek(0);
  const version = reader.fixed();
  const numGlyphs = reader.u16();
  const result = {
    version,
    numGlyphs,
    maxPoints: 0,
    maxContours: 0,
    maxCompositePoints: 0,
    maxCompositeContours: 0,
    maxZones: 0,
    maxTwilightPoints: 0,
    maxStorage: 0,
    maxFunctionDefs: 0,
    maxInstructionDefs: 0,
    maxStackElements: 0,
    maxSizeOfInstructions: 0,
    maxComponentElements: 0,
    maxComponentDepth: 0,
  };
  if (version >= 1 && reader.remaining() >= 26) {
    result.maxPoints = reader.u16();
    result.maxContours = reader.u16();
    result.maxCompositePoints = reader.u16();
    result.maxCompositeContours = reader.u16();
    result.maxZones = reader.u16();
    result.maxTwilightPoints = reader.u16();
    result.maxStorage = reader.u16();
    result.maxFunctionDefs = reader.u16();
    result.maxInstructionDefs = reader.u16();
    result.maxStackElements = reader.u16();
    result.maxSizeOfInstructions = reader.u16();
    result.maxComponentElements = reader.u16();
    result.maxComponentDepth = reader.u16();
  }
  return result;
}
export function parseHmtx(reader, hhea, maxp) {
  reader.seek(0);
  const advances = new Uint16Array(maxp.numGlyphs);
  const leftSideBearings = new Int16Array(maxp.numGlyphs);
  const metricCount = Math.min(hhea.numberOfHMetrics, maxp.numGlyphs);
  let lastAdvance = 0;
  for (let glyph = 0; glyph < metricCount; glyph += 1) {
    lastAdvance = reader.u16();
    advances[glyph] = lastAdvance;
    leftSideBearings[glyph] = reader.i16();
  }
  for (let glyph = metricCount; glyph < maxp.numGlyphs; glyph += 1) {
    advances[glyph] = lastAdvance;
    if (reader.remaining() >= 2) {
      leftSideBearings[glyph] = reader.i16();
    } else {
      leftSideBearings[glyph] = 0;
    }
  }
  return { advances, leftSideBearings };
}
export function parseVhea(reader) {
  reader.seek(0);
  const version = reader.fixed();
  const ascender = reader.i16();
  const descender = reader.i16();
  const lineGap = reader.i16();
  const advanceHeightMax = reader.u16();
  const minTopSideBearing = reader.i16();
  const minBottomSideBearing = reader.i16();
  const yMaxExtent = reader.i16();
  const caretSlopeRise = reader.i16();
  const caretSlopeRun = reader.i16();
  const caretOffset = reader.i16();
  reader.skip(8);
  const metricDataFormat = reader.i16();
  const numberOfVMetrics = reader.u16();
  return {
    version,
    ascender,
    descender,
    lineGap,
    advanceHeightMax,
    minTopSideBearing,
    minBottomSideBearing,
    yMaxExtent,
    caretSlopeRise,
    caretSlopeRun,
    caretOffset,
    metricDataFormat,
    numberOfVMetrics,
  };
}
export function parseLoca(reader, head, maxp) {
  reader.seek(0);
  const offsets = new Uint32Array(maxp.numGlyphs + 1);
  if (head.indexToLocFormat === 0) {
    for (let index = 0; index <= maxp.numGlyphs; index += 1) {
      offsets[index] = reader.u16() * 2;
    }
  } else {
    for (let index = 0; index <= maxp.numGlyphs; index += 1) {
      offsets[index] = reader.u32();
    }
  }
  return offsets;
}
export function parseOS2(reader) {
  reader.seek(0);
  const version = reader.u16();
  const xAvgCharWidth = reader.i16();
  const usWeightClass = reader.u16();
  const usWidthClass = reader.u16();
  const fsType = reader.i16();
  const ySubscriptXSize = reader.i16();
  const ySubscriptYSize = reader.i16();
  const ySubscriptXOffset = reader.i16();
  const ySubscriptYOffset = reader.i16();
  const ySuperscriptXSize = reader.i16();
  const ySuperscriptYSize = reader.i16();
  const ySuperscriptXOffset = reader.i16();
  const ySuperscriptYOffset = reader.i16();
  const yStrikeoutSize = reader.i16();
  const yStrikeoutPosition = reader.i16();
  const sFamilyClass = reader.i16();
  const panose = [];
  for (let index = 0; index < 10; index += 1) {
    panose.push(reader.u8());
  }
  const unicodeRanges = [reader.u32(), reader.u32(), reader.u32(), reader.u32()];
  const vendorId = reader.tag();
  const fsSelection = reader.u16();
  const firstCharIndex = reader.u16();
  const lastCharIndex = reader.u16();
  const result = {
    version,
    xAvgCharWidth,
    usWeightClass,
    usWidthClass,
    fsType,
    ySubscriptXSize,
    ySubscriptYSize,
    ySubscriptXOffset,
    ySubscriptYOffset,
    ySuperscriptXSize,
    ySuperscriptYSize,
    ySuperscriptXOffset,
    ySuperscriptYOffset,
    yStrikeoutSize,
    yStrikeoutPosition,
    sFamilyClass,
    panose,
    unicodeRanges,
    vendorId,
    fsSelection,
    italic: (fsSelection & 1) !== 0,
    bold: (fsSelection & 32) !== 0,
    regular: (fsSelection & 64) !== 0,
    firstCharIndex,
    lastCharIndex,
    typoAscender: null,
    typoDescender: null,
    typoLineGap: null,
    winAscent: null,
    winDescent: null,
    capHeight: null,
    xHeight: null,
  };
  if (reader.remaining() >= 10) {
    result.typoAscender = reader.i16();
    result.typoDescender = reader.i16();
    result.typoLineGap = reader.i16();
    result.winAscent = reader.u16();
    result.winDescent = reader.u16();
  }
  if (version >= 1 && reader.remaining() >= 8) {
    result.codePageRanges = [reader.u32(), reader.u32()];
  }
  if (version >= 2 && reader.remaining() >= 10) {
    result.xHeight = reader.i16();
    result.capHeight = reader.i16();
    result.defaultChar = reader.u16();
    result.breakChar = reader.u16();
    result.maxContext = reader.u16();
  }
  return result;
}
function decodeNameString(bytes, platformId, encodingId) {
  if (platformId === 3 || platformId === 0) {
    return utf16beDecode(bytes);
  }
  if (platformId === 1) {
    return macRomanDecode(bytes);
  }
  if (encodingId === 1) {
    return utf16beDecode(bytes);
  }
  return latin1Decode(bytes);
}
export const NAME_IDS = {
  0: "copyright",
  1: "family",
  2: "subfamily",
  3: "uniqueId",
  4: "fullName",
  5: "version",
  6: "postScriptName",
  7: "trademark",
  8: "manufacturer",
  9: "designer",
  10: "description",
  11: "vendorUrl",
  12: "designerUrl",
  13: "license",
  14: "licenseUrl",
  16: "typographicFamily",
  17: "typographicSubfamily",
  18: "compatibleFullName",
  19: "sampleText",
  20: "postScriptCidName",
  21: "wwsFamily",
  22: "wwsSubfamily",
  23: "lightBackgroundPalette",
  24: "darkBackgroundPalette",
  25: "variationsPostScriptNamePrefix",
};
export function parseName(reader) {
  reader.seek(0);
  const format = reader.u16();
  const count = reader.u16();
  const stringOffset = reader.u16();
  const records = [];
  const rawRecords = [];
  for (let index = 0; index < count; index += 1) {
    rawRecords.push({
      platformId: reader.u16(),
      encodingId: reader.u16(),
      languageId: reader.u16(),
      nameId: reader.u16(),
      length: reader.u16(),
      offset: reader.u16(),
    });
  }
  const langTags = [];
  if (format === 1 && reader.remaining() >= 2) {
    const langTagCount = reader.u16();
    for (let index = 0; index < langTagCount; index += 1) {
      const length = reader.u16();
      const offset = reader.u16();
      const bytes = reader.subReader(stringOffset + offset, length).bytes(length);
      langTags.push(utf16beDecode(bytes));
    }
  }
  for (const raw of rawRecords) {
    let value = "";
    try {
      const bytes = reader
        .subReader(stringOffset + raw.offset, raw.length)
        .bytes(raw.length);
      value = decodeNameString(bytes, raw.platformId, raw.encodingId);
    } catch {
      value = "";
    }
    records.push({
      ...raw,
      name: NAME_IDS[raw.nameId] || `name${raw.nameId}`,
      value,
    });
  }
  const preferred = {};
  const score = (record) => {
    let value = 0;
    if (record.platformId === 3 && record.encodingId === 1) {
      value += 40;
    }
    if (record.platformId === 0) {
      value += 30;
    }
    if (record.platformId === 3) {
      value += 20;
    }
    if (record.languageId === 0x0409) {
      value += 10;
    }
    if (record.languageId === 0) {
      value += 5;
    }
    return value;
  };
  const bestScores = new Map();
  for (const record of records) {
    if (!record.value) {
      continue;
    }
    const current = score(record);
    if (current >= (bestScores.get(record.nameId) ?? -1)) {
      bestScores.set(record.nameId, current);
      preferred[record.name] = record.value;
      preferred[record.nameId] = record.value;
    }
  }
  return { format, count, records, langTags, preferred };
}
const MAC_GLYPH_NAMES =
  ".notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron Lslash lslash Scaron scaron Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior onehalf onequarter threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron dcroat".split(
    " ",
  );
export function macGlyphName(index) {
  return MAC_GLYPH_NAMES[index] || null;
}
export function parsePost(reader, numGlyphs) {
  reader.seek(0);
  const version = reader.fixed();
  const italicAngle = reader.fixed();
  const underlinePosition = reader.i16();
  const underlineThickness = reader.i16();
  const isFixedPitch = reader.u32() !== 0;
  const minMemType42 = reader.u32();
  const maxMemType42 = reader.u32();
  const minMemType1 = reader.u32();
  const maxMemType1 = reader.u32();
  const glyphNames = new Array(numGlyphs).fill(null);
  if (version === 1) {
    for (let index = 0; index < Math.min(numGlyphs, MAC_GLYPH_NAMES.length); index += 1) {
      glyphNames[index] = MAC_GLYPH_NAMES[index];
    }
  } else if (version === 2) {
    const count = reader.u16();
    const indices = [];
    let maxCustom = -1;
    for (let index = 0; index < count; index += 1) {
      const glyphIndex = reader.u16();
      indices.push(glyphIndex);
      if (glyphIndex >= MAC_GLYPH_NAMES.length) {
        maxCustom = Math.max(maxCustom, glyphIndex - MAC_GLYPH_NAMES.length);
      }
    }
    const customNames = [];
    for (let index = 0; index <= maxCustom; index += 1) {
      if (reader.remaining() < 1) {
        customNames.push("");
        continue;
      }
      const length = reader.u8();
      const bytes = reader.bytes(Math.min(length, reader.remaining()));
      customNames.push(latin1Decode(bytes));
    }
    for (let glyph = 0; glyph < Math.min(count, numGlyphs); glyph += 1) {
      const glyphIndex = indices[glyph];
      if (glyphIndex < MAC_GLYPH_NAMES.length) {
        glyphNames[glyph] = MAC_GLYPH_NAMES[glyphIndex];
      } else {
        glyphNames[glyph] = customNames[glyphIndex - MAC_GLYPH_NAMES.length] || null;
      }
    }
  } else if (version === 2.5) {
    const count = reader.u16();
    for (let glyph = 0; glyph < Math.min(count, numGlyphs); glyph += 1) {
      const offset = reader.i8();
      glyphNames[glyph] = MAC_GLYPH_NAMES[glyph + offset] || null;
    }
  } else if (version === 4) {
    for (let glyph = 0; glyph < numGlyphs && reader.remaining() >= 2; glyph += 1) {
      const code = reader.u16();
      glyphNames[glyph] = code === 0xffff ? null : `uni${code.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return {
    version,
    italicAngle,
    underlinePosition,
    underlineThickness,
    isFixedPitch,
    minMemType42,
    maxMemType42,
    minMemType1,
    maxMemType1,
    glyphNames,
  };
}
export class CmapSubtable {
  constructor(platformId, encodingId, format, data) {
    this.platformId = platformId;
    this.encodingId = encodingId;
    this.format = format;
    this.data = data;
  }
  lookup(codePoint) {
    const data = this.data;
    if (this.format === 0) {
      if (codePoint < 0 || codePoint > 255) {
        return 0;
      }
      return data.glyphs[codePoint] || 0;
    }
    if (this.format === 4) {
      if (codePoint < 0 || codePoint > 0xffff) {
        return 0;
      }
      for (let index = 0; index < data.endCodes.length; index += 1) {
        if (codePoint > data.endCodes[index]) {
          continue;
        }
        if (codePoint < data.startCodes[index]) {
          return 0;
        }
        const rangeOffset = data.idRangeOffsets[index];
        if (rangeOffset === 0) {
          return (codePoint + data.idDeltas[index]) & 0xffff;
        }
        const glyphIndexPosition =
          data.idRangeOffsetPositions[index] +
          rangeOffset +
          2 * (codePoint - data.startCodes[index]);
        const reader = new BinaryReader(data.raw);
        if (glyphIndexPosition + 2 > data.raw.length) {
          return 0;
        }
        const glyph = reader.u16At(glyphIndexPosition);
        if (glyph === 0) {
          return 0;
        }
        return (glyph + data.idDeltas[index]) & 0xffff;
      }
      return 0;
    }
    if (this.format === 6) {
      const index = codePoint - data.firstCode;
      if (index < 0 || index >= data.glyphs.length) {
        return 0;
      }
      return data.glyphs[index];
    }
    if (this.format === 12 || this.format === 13) {
      let low = 0;
      let high = data.groups.length - 1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        const group = data.groups[middle];
        if (codePoint < group.startCharCode) {
          high = middle - 1;
        } else if (codePoint > group.endCharCode) {
          low = middle + 1;
        } else if (this.format === 13) {
          return group.startGlyphId;
        } else {
          return group.startGlyphId + (codePoint - group.startCharCode);
        }
      }
      return 0;
    }
    if (this.format === 14) {
      const variation = data.defaultVariation;
      return variation ? 0 : 0;
    }
    return 0;
  }
  entries(limit = 0x110000) {
    const result = [];
    if (this.format === 0) {
      for (let code = 0; code < 256; code += 1) {
        if (this.data.glyphs[code]) {
          result.push([code, this.data.glyphs[code]]);
        }
      }
      return result;
    }
    if (this.format === 6) {
      for (let index = 0; index < this.data.glyphs.length; index += 1) {
        if (this.data.glyphs[index]) {
          result.push([this.data.firstCode + index, this.data.glyphs[index]]);
        }
      }
      return result;
    }
    if (this.format === 12 || this.format === 13) {
      for (const group of this.data.groups) {
        const end = Math.min(group.endCharCode, limit - 1);
        for (let code = group.startCharCode; code <= end; code += 1) {
          const glyph =
            this.format === 13
              ? group.startGlyphId
              : group.startGlyphId + code - group.startCharCode;
          if (glyph) {
            result.push([code, glyph]);
          }
          if (result.length >= limit) {
            return result;
          }
        }
      }
      return result;
    }
    if (this.format === 4) {
      for (let index = 0; index < this.data.startCodes.length; index += 1) {
        const start = this.data.startCodes[index];
        const end = Math.min(this.data.endCodes[index], 0xfffe);
        for (let code = start; code <= end; code += 1) {
          const glyph = this.lookup(code);
          if (glyph) {
            result.push([code, glyph]);
          }
        }
      }
      return result;
    }
    return result;
  }
  score() {
    let value = 0;
    if (this.format === 12) {
      value += 100;
    }
    if (this.format === 4) {
      value += 80;
    }
    if (this.format === 13) {
      value += 40;
    }
    if (this.format === 6) {
      value += 30;
    }
    if (this.platformId === 3 && this.encodingId === 10) {
      value += 30;
    }
    if (this.platformId === 3 && this.encodingId === 1) {
      value += 25;
    }
    if (this.platformId === 0) {
      value += 20;
    }
    if (this.platformId === 1) {
      value += 1;
    }
    return value;
  }
}
function parseCmapSubtable(reader, offset, platformId, encodingId) {
  const sub = reader.subReader(offset);
  const format = sub.u16();
  if (format === 0) {
    const length = sub.u16();
    const language = sub.u16();
    const glyphs = sub.bytes(256);
    return new CmapSubtable(platformId, encodingId, format, {
      length,
      language,
      glyphs,
    });
  }
  if (format === 4) {
    const length = sub.u16();
    const language = sub.u16();
    const segCountX2 = sub.u16();
    const segCount = segCountX2 / 2;
    const searchRange = sub.u16();
    const entrySelector = sub.u16();
    const rangeShift = sub.u16();
    const endCodes = [];
    for (let index = 0; index < segCount; index += 1) {
      endCodes.push(sub.u16());
    }
    const reservedPad = sub.u16();
    const startCodes = [];
    for (let index = 0; index < segCount; index += 1) {
      startCodes.push(sub.u16());
    }
    const idDeltas = [];
    for (let index = 0; index < segCount; index += 1) {
      idDeltas.push(sub.i16());
    }
    const idRangeOffsets = [];
    const idRangeOffsetPositions = [];
    for (let index = 0; index < segCount; index += 1) {
      idRangeOffsetPositions.push(sub.tell());
      idRangeOffsets.push(sub.u16());
    }
    const raw = reader.subReader(offset, Math.min(length, reader.length() - offset)).bytes(
      Math.min(length, reader.length() - offset),
    );
    return new CmapSubtable(platformId, encodingId, format, {
      length,
      language,
      segCount,
      searchRange,
      entrySelector,
      rangeShift,
      endCodes,
      reservedPad,
      startCodes,
      idDeltas,
      idRangeOffsets,
      idRangeOffsetPositions,
      raw,
    });
  }
  if (format === 6) {
    const length = sub.u16();
    const language = sub.u16();
    const firstCode = sub.u16();
    const entryCount = sub.u16();
    const glyphs = [];
    for (let index = 0; index < entryCount; index += 1) {
      glyphs.push(sub.u16());
    }
    return new CmapSubtable(platformId, encodingId, format, {
      length,
      language,
      firstCode,
      glyphs,
    });
  }
  if (format === 12 || format === 13) {
    const reserved = sub.u16();
    const length = sub.u32();
    const language = sub.u32();
    const groupCount = sub.u32();
    const groups = [];
    for (let index = 0; index < groupCount; index += 1) {
      groups.push({
        startCharCode: sub.u32(),
        endCharCode: sub.u32(),
        startGlyphId: sub.u32(),
      });
    }
    return new CmapSubtable(platformId, encodingId, format, {
      reserved,
      length,
      language,
      groups,
    });
  }
  if (format === 14) {
    const length = sub.u32();
    const recordCount = sub.u32();
    const records = [];
    for (let index = 0; index < recordCount; index += 1) {
      records.push({
        variationSelector: sub.u24(),
        defaultOffset: sub.u32(),
        nonDefaultOffset: sub.u32(),
      });
    }
    return new CmapSubtable(platformId, encodingId, format, {
      length,
      records,
    });
  }
  return new CmapSubtable(platformId, encodingId, format, { unsupported: true });
}
export class Cmap {
  constructor(subtables) {
    this.subtables = subtables;
    const usable = subtables.filter((table) => !table.data.unsupported);
    usable.sort((a, b) => b.score() - a.score());
    this.best = usable[0] || null;
  }
  lookup(codePoint) {
    if (!this.best) {
      return 0;
    }
    return this.best.lookup(codePoint);
  }
  has(codePoint) {
    return this.lookup(codePoint) !== 0;
  }
  entries(limit = 200000) {
    if (!this.best) {
      return [];
    }
    return this.best.entries(limit);
  }
  codePoints() {
    return this.entries().map((entry) => entry[0]);
  }
  glyphToCodePoints() {
    const result = new Map();
    for (const entry of this.entries()) {
      const list = result.get(entry[1]) || [];
      list.push(entry[0]);
      result.set(entry[1], list);
    }
    return result;
  }
}
export function parseCmap(reader) {
  reader.seek(0);
  const version = reader.u16();
  const tableCount = reader.u16();
  const records = [];
  for (let index = 0; index < tableCount; index += 1) {
    records.push({
      platformId: reader.u16(),
      encodingId: reader.u16(),
      offset: reader.u32(),
    });
  }
  const subtables = [];
  for (const record of records) {
    try {
      subtables.push(
        parseCmapSubtable(reader, record.offset, record.platformId, record.encodingId),
      );
    } catch {
      continue;
    }
  }
  const cmap = new Cmap(subtables);
  cmap.version = version;
  cmap.records = records;
  return cmap;
}
export function parseKern(reader) {
  reader.seek(0);
  const pairs = new Map();
  const subtables = [];
  let version = reader.u16();
  let count;
  let appleFormat = false;
  if (version === 1 && reader.remaining() >= 6) {
    const probe = reader.clone();
    const maybeCount = probe.u32();
    if (maybeCount < 1000) {
      appleFormat = true;
      count = maybeCount;
    } else {
      reader.seek(0);
      version = reader.u16();
      count = reader.u16();
    }
  } else {
    count = reader.u16();
  }
  for (let tableIndex = 0; tableIndex < count; tableIndex += 1) {
    const subtableStart = reader.tell();
    let length;
    let coverage;
    let format;
    if (appleFormat) {
      length = reader.u32();
      coverage = reader.u16();
      format = coverage & 0xff;
    } else {
      const subVersion = reader.u16();
      length = reader.u16();
      coverage = reader.u16();
      format = coverage >> 8;
      subtables.push({ version: subVersion, length, coverage, format });
    }
    if (format === 0) {
      const pairCount = reader.u16();
      const searchRange = reader.u16();
      const entrySelector = reader.u16();
      const rangeShift = reader.u16();
      for (let index = 0; index < pairCount; index += 1) {
        const left = reader.u16();
        const right = reader.u16();
        const value = reader.i16();
        pairs.set(`${left},${right}`, value);
      }
      if (appleFormat) {
        subtables.push({ length, coverage, format, pairCount, searchRange, entrySelector, rangeShift });
      }
    } else if (format === 2) {
      const rowWidth = reader.u16();
      const leftClassOffset = reader.u16();
      const rightClassOffset = reader.u16();
      const arrayOffset = reader.u16();
      subtables.push({ length, coverage, format, rowWidth, leftClassOffset, rightClassOffset, arrayOffset });
    }
    const next = subtableStart + length;
    if (next > reader.tell() && next <= reader.length()) {
      reader.seek(next);
    }
  }
  return { version, pairs, subtables };
}
function parseCoverage(reader, offset) {
  const sub = reader.subReader(offset);
  const format = sub.u16();
  const glyphs = [];
  if (format === 1) {
    const count = sub.u16();
    for (let index = 0; index < count; index += 1) {
      glyphs.push(sub.u16());
    }
  } else if (format === 2) {
    const rangeCount = sub.u16();
    for (let index = 0; index < rangeCount; index += 1) {
      const start = sub.u16();
      const end = sub.u16();
      const startCoverageIndex = sub.u16();
      for (let glyph = start; glyph <= end; glyph += 1) {
        glyphs[startCoverageIndex + glyph - start] = glyph;
      }
    }
  }
  return glyphs;
}
function parseClassDef(reader, offset) {
  const result = new Map();
  if (!offset) {
    return result;
  }
  const sub = reader.subReader(offset);
  const format = sub.u16();
  if (format === 1) {
    const startGlyph = sub.u16();
    const count = sub.u16();
    for (let index = 0; index < count; index += 1) {
      result.set(startGlyph + index, sub.u16());
    }
  } else if (format === 2) {
    const rangeCount = sub.u16();
    for (let index = 0; index < rangeCount; index += 1) {
      const start = sub.u16();
      const end = sub.u16();
      const classValue = sub.u16();
      for (let glyph = start; glyph <= end; glyph += 1) {
        result.set(glyph, classValue);
      }
    }
  }
  return result;
}
function valueRecordSize(format) {
  let fields = 0;
  for (let bit = 0; bit < 8; bit += 1) {
    if (format & (1 << bit)) {
      fields += 1;
    }
  }
  return fields * 2;
}
function readValueXAdvance(reader, format) {
  let xAdvance = 0;
  if (format & 0x0001) {
    reader.i16();
  }
  if (format & 0x0002) {
    reader.i16();
  }
  if (format & 0x0004) {
    xAdvance = reader.i16();
  }
  if (format & 0x0008) {
    reader.i16();
  }
  for (let bit = 4; bit < 8; bit += 1) {
    if (format & (1 << bit)) {
      reader.u16();
    }
  }
  return xAdvance;
}
function parsePairPos(reader, offset, pairs) {
  const sub = reader.subReader(offset);
  const format = sub.u16();
  const coverageOffset = sub.u16();
  const valueFormat1 = sub.u16();
  const valueFormat2 = sub.u16();
  const coverage = parseCoverage(sub, coverageOffset);
  if (format === 1) {
    const pairSetCount = sub.u16();
    const pairSetOffsets = [];
    for (let index = 0; index < pairSetCount; index += 1) {
      pairSetOffsets.push(sub.u16());
    }
    for (let index = 0; index < pairSetCount; index += 1) {
      const left = coverage[index];
      if (left === undefined || pairSetOffsets[index] === 0) {
        continue;
      }
      const pairSet = sub.subReader(pairSetOffsets[index]);
      const pairCount = pairSet.u16();
      for (let pairIndex = 0; pairIndex < pairCount; pairIndex += 1) {
        const right = pairSet.u16();
        const xAdvance = readValueXAdvance(pairSet, valueFormat1);
        if (valueFormat2) {
          pairSet.skip(valueRecordSize(valueFormat2));
        }
        if (xAdvance !== 0) {
          pairs.set(`${left},${right}`, xAdvance);
        }
      }
    }
  } else if (format === 2) {
    const classDef1Offset = sub.u16();
    const classDef2Offset = sub.u16();
    const class1Count = sub.u16();
    const class2Count = sub.u16();
    const class1 = parseClassDef(sub, classDef1Offset);
    const class2 = parseClassDef(sub, classDef2Offset);
    const matrix = [];
    for (let row = 0; row < class1Count; row += 1) {
      const rowValues = [];
      for (let column = 0; column < class2Count; column += 1) {
        const xAdvance = readValueXAdvance(sub, valueFormat1);
        if (valueFormat2) {
          sub.skip(valueRecordSize(valueFormat2));
        }
        rowValues.push(xAdvance);
      }
      matrix.push(rowValues);
    }
    const leftGlyphs = new Set(coverage.filter((glyph) => glyph !== undefined));
    for (const left of leftGlyphs) {
      const row = class1.get(left) || 0;
      for (const entry of class2.entries()) {
        const right = entry[0];
        const column = entry[1];
        const value = matrix[row] ? matrix[row][column] : 0;
        if (value) {
          pairs.set(`${left},${right}`, value);
        }
      }
    }
  }
}
function parseLayoutTable(reader, wantedLookupType, handler) {
  reader.seek(0);
  const major = reader.u16();
  const minor = reader.u16();
  const scriptListOffset = reader.u16();
  const featureListOffset = reader.u16();
  const lookupListOffset = reader.u16();
  const result = { major, minor, scriptListOffset, featureListOffset, lookupListOffset };
  if (!lookupListOffset) {
    return result;
  }
  const lookupList = reader.subReader(lookupListOffset);
  const lookupCount = lookupList.u16();
  const lookupOffsets = [];
  for (let index = 0; index < lookupCount; index += 1) {
    lookupOffsets.push(lookupList.u16());
  }
  result.lookupCount = lookupCount;
  for (const lookupOffset of lookupOffsets) {
    if (!lookupOffset) {
      continue;
    }
    const lookup = lookupList.subReader(lookupOffset);
    const lookupType = lookup.u16();
    const lookupFlag = lookup.u16();
    const subtableCount = lookup.u16();
    const subtableOffsets = [];
    for (let index = 0; index < subtableCount; index += 1) {
      subtableOffsets.push(lookup.u16());
    }
    if (lookupType !== wantedLookupType) {
      continue;
    }
    for (const subtableOffset of subtableOffsets) {
      try {
        handler(lookup, subtableOffset, lookupFlag);
      } catch {
        continue;
      }
    }
  }
  return result;
}
export function parseGposKerning(reader) {
  const pairs = new Map();
  const info = parseLayoutTable(reader, 2, (lookup, offset) => {
    parsePairPos(lookup, offset, pairs);
  });
  return { pairs, ...info };
}
export function parseGsubLigatures(reader) {
  const ligatures = [];
  const info = parseLayoutTable(reader, 4, (lookup, offset) => {
    const sub = lookup.subReader(offset);
    const format = sub.u16();
    if (format !== 1) {
      return;
    }
    const coverageOffset = sub.u16();
    const ligatureSetCount = sub.u16();
    const setOffsets = [];
    for (let index = 0; index < ligatureSetCount; index += 1) {
      setOffsets.push(sub.u16());
    }
    const coverage = parseCoverage(sub, coverageOffset);
    for (let index = 0; index < ligatureSetCount; index += 1) {
      if (!setOffsets[index]) {
        continue;
      }
      const set = sub.subReader(setOffsets[index]);
      const ligatureCount = set.u16();
      const ligatureOffsets = [];
      for (let item = 0; item < ligatureCount; item += 1) {
        ligatureOffsets.push(set.u16());
      }
      for (const ligatureOffset of ligatureOffsets) {
        const ligature = set.subReader(ligatureOffset);
        const ligatureGlyph = ligature.u16();
        const componentCount = ligature.u16();
        const components = [coverage[index]];
        for (let component = 1; component < componentCount; component += 1) {
          components.push(ligature.u16());
        }
        ligatures.push({ glyph: ligatureGlyph, components });
      }
    }
  });
  ligatures.sort((a, b) => b.components.length - a.components.length);
  return { ligatures, ...info };
}
export function parseSfntDirectory(reader) {
  reader.seek(0);
  const sfntVersion = reader.u32();
  const numTables = reader.u16();
  const searchRange = reader.u16();
  const entrySelector = reader.u16();
  const rangeShift = reader.u16();
  const tables = new Map();
  for (let index = 0; index < numTables; index += 1) {
    const tag = reader.tag();
    const checksum = reader.u32();
    const offset = reader.u32();
    const length = reader.u32();
    tables.set(tag, { tag, checksum, offset, length });
  }
  return {
    sfntVersion,
    numTables,
    searchRange,
    entrySelector,
    rangeShift,
    tables,
  };
}
export { utf8Decode };
