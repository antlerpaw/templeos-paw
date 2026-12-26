export function glyphCacheKey(parts) {
  const fontId = parts.fontId ?? "font";
  const glyphId = parts.glyphId ?? 0;
  const size = parts.size ?? parts.ppem ?? 16;
  const hinting = parts.hinting ? "h" : "u";
  const fillRule = parts.fillRule || "nonzero";
  const subpixel = parts.subpixel || "gray";
  const sdf = parts.sdf ? `sdf${parts.spread || 8}` : "alpha";
  return [fontId, glyphId, size, hinting, fillRule, subpixel, sdf].join("|");
}
function estimateBytes(value) {
  if (!value) {
    return 64;
  }
  let total = 128;
  if (value.alpha && value.alpha.byteLength) {
    total += value.alpha.byteLength;
  }
  if (value.sdf && value.sdf.byteLength) {
    total += value.sdf.byteLength;
  }
  if (value.data && value.data.byteLength) {
    total += value.data.byteLength;
  }
  return total;
}
export class GlyphCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 1024;
    this.maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
    this.entries = new Map();
    this.bytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.insertions = 0;
  }
  get size() {
    return this.entries.size;
  }
  has(key) {
    return this.entries.has(key);
  }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    entry.uses += 1;
    entry.lastUsed = Date.now();
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  peek(key) {
    const entry = this.entries.get(key);
    return entry ? entry.value : undefined;
  }
  set(key, value) {
    const existing = this.entries.get(key);
    if (existing) {
      this.bytes -= existing.bytes;
      this.entries.delete(key);
    }
    const bytes = estimateBytes(value);
    this.entries.set(key, {
      value,
      bytes,
      uses: 0,
      created: Date.now(),
      lastUsed: Date.now(),
    });
    this.bytes += bytes;
    this.insertions += 1;
    this.evictIfNeeded(key);
    return value;
  }
  getOrCreate(key, factory) {
    const cached = this.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const value = factory();
    this.set(key, value);
    return value;
  }
  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    this.bytes -= entry.bytes;
    return this.entries.delete(key);
  }
  clear() {
    this.entries.clear();
    this.bytes = 0;
  }
  evictIfNeeded(protectedKey = null) {
    while (
      this.entries.size > this.maxEntries ||
      (this.bytes > this.maxBytes && this.entries.size > 1)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === protectedKey && this.entries.size > 1) {
        const iterator = this.entries.keys();
        iterator.next();
        const secondKey = iterator.next().value;
        this.delete(secondKey);
      } else {
        this.delete(oldestKey);
      }
      this.evictions += 1;
    }
  }
  prune(maxAgeMs) {
    const now = Date.now();
    let removed = 0;
    for (const entry of [...this.entries.entries()]) {
      if (now - entry[1].lastUsed > maxAgeMs) {
        this.delete(entry[0]);
        removed += 1;
      }
    }
    return removed;
  }
  keys() {
    return [...this.entries.keys()];
  }
  stats() {
    const lookups = this.hits + this.misses;
    return {
      size: this.size,
      bytes: this.bytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      hitRate: lookups === 0 ? 0 : this.hits / lookups,
      evictions: this.evictions,
      insertions: this.insertions,
    };
  }
}
class AtlasPage {
  constructor(width, height, padding) {
    this.width = width;
    this.height = height;
    this.padding = padding;
    this.data = new Uint8Array(width * height);
    this.shelves = [];
    this.usedArea = 0;
    this.entries = new Map();
  }
  tryInsert(key, width, height, alpha) {
    const paddedWidth = width + this.padding * 2;
    const paddedHeight = height + this.padding * 2;
    if (paddedWidth > this.width || paddedHeight > this.height) {
      return null;
    }
    for (const shelf of this.shelves) {
      if (paddedHeight <= shelf.height && shelf.x + paddedWidth <= this.width) {
        const placement = this.place(key, shelf, width, height, alpha);
        shelf.x += paddedWidth;
        return placement;
      }
    }
    const usedHeight = this.shelves.reduce((sum, shelf) => sum + shelf.height, 0);
    if (usedHeight + paddedHeight > this.height) {
      return null;
    }
    const shelf = { y: usedHeight, height: paddedHeight, x: 0 };
    this.shelves.push(shelf);
    const placement = this.place(key, shelf, width, height, alpha);
    shelf.x += paddedWidth;
    return placement;
  }
  place(key, shelf, width, height, alpha) {
    const x = shelf.x + this.padding;
    const y = shelf.y + this.padding;
    if (alpha) {
      for (let row = 0; row < height; row += 1) {
        for (let column = 0; column < width; column += 1) {
          this.data[(y + row) * this.width + x + column] =
            alpha[row * width + column];
        }
      }
    }
    const entry = {
      key,
      x,
      y,
      width,
      height,
      u0: x / this.width,
      v0: y / this.height,
      u1: (x + width) / this.width,
      v1: (y + height) / this.height,
    };
    this.entries.set(key, entry);
    this.usedArea += width * height;
    return entry;
  }
  occupancy() {
    return this.usedArea / (this.width * this.height);
  }
}
export class GlyphAtlas {
  constructor(options = {}) {
    this.pageWidth = options.width ?? options.pageWidth ?? 512;
    this.pageHeight = options.height ?? options.pageHeight ?? 512;
    this.padding = options.padding ?? 1;
    this.maxPages = options.maxPages ?? 16;
    this.pages = [];
    this.index = new Map();
    this.insertions = 0;
    this.failures = 0;
  }
  get size() {
    return this.index.size;
  }
  has(key) {
    return this.index.has(key);
  }
  get(key) {
    return this.index.get(key);
  }
  insert(key, glyph) {
    const existing = this.index.get(key);
    if (existing) {
      return existing;
    }
    const width = glyph.width;
    const height = glyph.height;
    const alpha = glyph.alpha || glyph.sdf || glyph.data;
    for (let pageIndex = 0; pageIndex < this.pages.length; pageIndex += 1) {
      const placement = this.pages[pageIndex].tryInsert(key, width, height, alpha);
      if (placement) {
        const entry = { ...placement, page: pageIndex, glyph };
        this.index.set(key, entry);
        this.insertions += 1;
        return entry;
      }
    }
    if (this.pages.length >= this.maxPages) {
      this.failures += 1;
      return null;
    }
    const page = new AtlasPage(this.pageWidth, this.pageHeight, this.padding);
    this.pages.push(page);
    const placement = page.tryInsert(key, width, height, alpha);
    if (!placement) {
      this.failures += 1;
      return null;
    }
    const entry = { ...placement, page: this.pages.length - 1, glyph };
    this.index.set(key, entry);
    this.insertions += 1;
    return entry;
  }
  insertGlyph(fontId, glyph, size, options = {}) {
    const key = glyphCacheKey({
      fontId,
      glyphId: glyph.glyphId,
      size,
      hinting: options.hinting,
      sdf: options.sdf,
      spread: options.spread,
    });
    return this.insert(key, glyph);
  }
  pageData(pageIndex) {
    const page = this.pages[pageIndex];
    return page ? page.data : null;
  }
  clear() {
    this.pages = [];
    this.index.clear();
  }
  stats() {
    let usedArea = 0;
    let totalArea = 0;
    for (const page of this.pages) {
      usedArea += page.usedArea;
      totalArea += page.width * page.height;
    }
    return {
      entries: this.size,
      pages: this.pages.length,
      pageWidth: this.pageWidth,
      pageHeight: this.pageHeight,
      usedArea,
      totalArea,
      occupancy: totalArea === 0 ? 0 : usedArea / totalArea,
      insertions: this.insertions,
      failures: this.failures,
    };
  }
}
export class CachedFontRenderer {
  constructor(font, options = {}) {
    this.font = font;
    this.cache = options.cache || new GlyphCache(options);
    this.atlas = options.atlas || null;
    this.fontId =
      options.fontId ||
      (font && font.name && font.name.preferred
        ? font.name.preferred.postScriptName || font.name.preferred.family
        : "font");
  }
  glyph(glyphId, size, options = {}) {
    const key = glyphCacheKey({
      fontId: this.fontId,
      glyphId,
      size,
      hinting: options.hinting,
      fillRule: options.fillRule,
      sdf: options.sdf,
      spread: options.spread,
    });
    const cached = this.cache.get(key);
    if (cached) {
      return cached;
    }
    let rendered = this.font.rasterizeGlyph(glyphId, size, options);
    if (options.sdf) {
      rendered = this.font.rasterizeGlyphSDF(glyphId, size, options);
    }
    this.cache.set(key, rendered);
    if (this.atlas) {
      rendered.atlasEntry = this.atlas.insert(key, rendered);
    }
    return rendered;
  }
  textGlyphs(text, size, options = {}) {
    const result = [];
    for (const character of text) {
      const glyphId = this.font.glyphIdForCodePoint(character.codePointAt(0));
      result.push(this.glyph(glyphId, size, options));
    }
    return result;
  }
  stats() {
    return {
      cache: this.cache.stats(),
      atlas: this.atlas ? this.atlas.stats() : null,
    };
  }
}
