import {
  PdfDict, PdfRef, PdfHexString, name, makeStream, serializeIndirect, dict,
} from './objects.mjs';
import { buildXrefTable, buildTrailer, computeFileId } from './xref.mjs';
import { ContentStream } from './content.mjs';
import { fontDict, FontRegistry } from './fonts.mjs';
import { buildInfoDict, buildMetadataStream } from './metadata.mjs';
import { buildPageTree } from './pagetree.mjs';
import { buildOutline, validateOutline } from './outline.mjs';
import { createImageXObject, createJpegXObject } from './images.mjs';
import { pageSize } from './geometry.mjs';
export class PdfWriter {
  constructor(options = {}) {
    this.version = options.version || '1.7';
    this.objects = new Map();
    this.nextNum = 1;
    this.compress = options.compress !== false;
  }
  allocate() {
    const ref = new PdfRef(this.nextNum, 0);
    this.nextNum++;
    return ref;
  }
  setObject(refOrNum, value) {
    const num = typeof refOrNum === 'number' ? refOrNum : refOrNum.num;
    this.objects.set(num, value);
    if (num >= this.nextNum) this.nextNum = num + 1;
    return new PdfRef(num, 0);
  }
  addObject(value) {
    const ref = this.allocate();
    this.objects.set(ref.num, value);
    return ref;
  }
  getObject(refOrNum) {
    const num = typeof refOrNum === 'number' ? refOrNum : refOrNum.num;
    return this.objects.get(num);
  }
  hasObject(refOrNum) {
    const num = typeof refOrNum === 'number' ? refOrNum : refOrNum.num;
    return this.objects.has(num);
  }
  deleteObject(refOrNum) {
    const num = typeof refOrNum === 'number' ? refOrNum : refOrNum.num;
    return this.objects.delete(num);
  }
  addStream(data, dictEntries = {}, options = {}) {
    const stream = makeStream(data, dictEntries, {
      compress: options.compress ?? this.compress,
    });
    return this.addObject(stream);
  }
  get size() { return this.nextNum; }
  objectNumbers() { return [...this.objects.keys()].sort((a, b) => a - b); }
  build(rootRef, infoRef, options = {}) {
    const chunks = [];
    let offset = 0;
    const push = (buf) => { chunks.push(buf); offset += buf.length; };
    push(Buffer.from(`%PDF-${this.version}\n`, 'latin1'));
    push(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const offsets = new Map();
    for (const num of this.objectNumbers()) {
      const value = this.objects.get(num);
      if (value === undefined || value === null) continue;
      offsets.set(num, { offset, gen: 0 });
      push(serializeIndirect(num, 0, value));
    }
    const xrefOffset = offset;
    const size = this.nextNum;
    const trailer = new PdfDict({ Size: size, Root: rootRef });
    if (infoRef) trailer.set('Info', infoRef);
    if (options.id !== false) {
      const seed = options.idSeed || `${rootRef.num}:${size}:${this.version}`;
      const id = computeFileId(seed);
      trailer.set('ID', [new PdfHexString(id), new PdfHexString(id)]);
    }
    push(buildXrefTable(offsets, size));
    push(buildTrailer(trailer, xrefOffset));
    return Buffer.concat(chunks);
  }
}
export class PdfDocument {
  constructor(options = {}) {
    this.writer = new PdfWriter(options);
    this.metadata = options.metadata || {};
    this.compress = options.compress !== false;
    this.defaultPageSize = options.pageSize || 'A4';
    this.pages = [];
    this.fontRegistry = new FontRegistry();
    this.fontRefs = new Map();
    this.imageCounter = 0;
    this.outlineItems = options.outline || null;
    this.catalogExtras = {};
  }
  fontResource(fontName) {
    const entry = this.fontRegistry.register(fontName);
    if (!this.fontRefs.has(entry.baseFont)) {
      const ref = this.writer.addObject(fontDict(entry.baseFont));
      this.fontRefs.set(entry.baseFont, ref);
    }
    return entry;
  }
  addPage(options = {}) {
    const [width, height] = pageSize(
      options.size || this.defaultPageSize, options.orientation || 'portrait');
    const page = {
      width: options.width || width,
      height: options.height || height,
      rotate: options.rotate || 0,
      content: new ContentStream(),
      annots: [],
      images: new Map(),
      extGStates: new Map(),
      resourcesExtra: {},
    };
    if (options.margin !== undefined) page.margin = options.margin;
    this.pages.push(page);
    const doc = this;
    const pageApi = {
      get width() { return page.width; },
      get height() { return page.height; },
      content: page.content,
      drawText(text, x, y, opts = {}) {
        const entry = doc.fontResource(opts.font || 'Helvetica');
        return page.content.drawText(text, x, y, { ...opts, resourceName: entry.resourceName });
      },
      drawTextBlock(text, x, y, opts = {}) {
        const entry = doc.fontResource(opts.font || 'Helvetica');
        return page.content.drawTextBlock(text, x, y, { ...opts, resourceName: entry.resourceName });
      },
      addLink(rect, target, opts = {}) {
        page.annots.push({ kind: 'link', rect, target, options: opts });
        return pageApi;
      },
      addAnnotation(annotDict) {
        page.annots.push({ kind: 'dict', dict: annotDict });
        return pageApi;
      },
      drawImage(image, x, y, w, h) {
        const resourceName = doc.registerImage(page, image);
        page.content.drawImage(resourceName, x, y, w, h);
        return resourceName;
      },
      setRotate(deg) { page.rotate = deg; return pageApi; },
    };
    page.api = pageApi;
    return pageApi;
  }
  registerImage(page, image) {
    this.imageCounter++;
    const resourceName = 'Im' + this.imageCounter;
    let stream;
    if (image.jpeg) {
      stream = createJpegXObject(image.data, image.width, image.height, image.colorSpace);
    } else if (image.type === 'stream') {
      stream = image;
    } else {
      stream = createImageXObject({ ...image, compress: this.compress });
    }
    const ref = this.writer.addObject(stream);
    page.images.set(resourceName, ref);
    return resourceName;
  }
  setOutline(items) {
    const problems = validateOutline(items, Math.max(1, this.pages.length));
    if (problems.length) throw new Error('invalid outline: ' + problems.join('; '));
    this.outlineItems = items;
    return this;
  }
  setMetadata(metadata) {
    this.metadata = { ...this.metadata, ...metadata };
    return this;
  }
  build() {
    if (this.pages.length === 0) this.addPage();
    const { linkAnnotation } = _annotationHelpers;
    const pageRefs = [];
    const pendingAnnots = [];
    for (const page of this.pages) {
      const contentRef = this.writer.addStream(
        page.content.toBuffer(), {}, { compress: this.compress });
      const fontDictRes = new PdfDict();
      for (const [resourceName, baseFont] of page.content.fonts) {
        const entry = this.fontResource(baseFont);
        fontDictRes.set(entry.resourceName, this.fontRefs.get(entry.baseFont));
        void resourceName;
      }
      for (const entry of this.fontRegistry.entries()) {
        if (!fontDictRes.has(entry.resourceName)) {
          fontDictRes.set(entry.resourceName, this.fontRefs.get(entry.baseFont));
        }
      }
      const resources = new PdfDict({
        ProcSet: [name('PDF'), name('Text'), name('ImageB'), name('ImageC'), name('ImageI')],
      });
      if (fontDictRes.size) resources.set('Font', fontDictRes);
      if (page.images.size) {
        const xobject = new PdfDict();
        for (const [resName, ref] of page.images) xobject.set(resName, ref);
        resources.set('XObject', xobject);
      }
      if (page.content.extGStates.size) {
        const gs = new PdfDict();
        for (const [resName, state] of page.content.extGStates) {
          gs.set(resName, dict({
            Type: name('ExtGState'), ca: state.ca, CA: state.CA,
          }));
        }
        resources.set('ExtGState', gs);
      }
      const pageDict = new PdfDict({
        Type: name('Page'),
        MediaBox: [0, 0, page.width, page.height],
        Contents: contentRef,
        Resources: resources,
      });
      if (page.rotate) pageDict.set('Rotate', page.rotate);
      const pageRef = this.writer.addObject(pageDict);
      pageRefs.push(pageRef);
      pendingAnnots.push({ page, pageDict, pageRef });
    }
    for (const { page, pageDict, pageRef } of pendingAnnots) {
      if (!page.annots.length) continue;
      const annotRefs = [];
      for (const annot of page.annots) {
        let annotDict;
        if (annot.kind === 'link') {
          let target = annot.target;
          if (target && typeof target === 'object' && target.page !== undefined) {
            target = { ...target, pageRef: pageRefs[target.page] };
            delete target.page;
          }
          annotDict = linkAnnotation(annot.rect, target, annot.options);
        } else {
          annotDict = annot.dict;
        }
        annotDict.set('P', pageRef);
        annotRefs.push(this.writer.addObject(annotDict));
      }
      pageDict.set('Annots', annotRefs);
    }
    const pagesRootRef = buildPageTree(this.writer, pageRefs, {});
    const catalog = new PdfDict({
      Type: name('Catalog'),
      Pages: pagesRootRef,
      PageMode: name(this.outlineItems ? 'UseOutlines' : 'UseNone'),
    });
    if (this.metadata.lang) catalog.set('Lang', this.metadata.lang);
    if (this.outlineItems && this.outlineItems.length) {
      const outlinesRef = buildOutline(this.writer, this.outlineItems, pageRefs);
      if (outlinesRef) catalog.set('Outlines', outlinesRef);
    }
    if (this.metadata.xmp !== false) {
      const metaRef = this.writer.addObject(buildMetadataStream(this.metadata));
      catalog.set('Metadata', metaRef);
    }
    for (const [key, value] of Object.entries(this.catalogExtras)) {
      catalog.set(key, value);
    }
    const catalogRef = this.writer.addObject(catalog);
    const infoRef = this.writer.addObject(buildInfoDict(this.metadata));
    return this.writer.build(catalogRef, infoRef, {
      idSeed: JSON.stringify(this.metadata) + ':' + this.pages.length,
    });
  }
}
import { linkAnnotation as _linkAnnotation } from './annotations.mjs';
const _annotationHelpers = { linkAnnotation: _linkAnnotation };
export function createDocument(options) { return new PdfDocument(options); }
export function simplePdf(text, options = {}) {
  const doc = new PdfDocument(options);
  const page = doc.addPage();
  page.drawTextBlock(text, 56, page.height - 72, {
    font: options.font || 'Helvetica',
    size: options.size || 12,
    maxWidth: page.width - 112,
    leading: (options.size || 12) * 1.4,
  });
  return doc.build();
}
