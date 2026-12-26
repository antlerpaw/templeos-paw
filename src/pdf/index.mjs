export * from './objects.mjs';
export * from './geometry.mjs';
export * from './colors.mjs';
export * from './fonts.mjs';
export * from './content.mjs';
export * from './xref.mjs';
export * from './metadata.mjs';
export * from './annotations.mjs';
export * from './outline.mjs';
export * from './images.mjs';
export * from './pagetree.mjs';
export * from './writer.mjs';
export * from './parser.mjs';
export * from './extract.mjs';
import { PdfDocument } from './writer.mjs';
import { parsePdf } from './parser.mjs';
import { extractDocumentText, extractAllText } from './extract.mjs';
import { validateXrefOffsets, findStartXref, parseXrefTable } from './xref.mjs';
export const PDF_ENGINE_VERSION = '1.0.0';
export function inspectPdf(buffer) {
  const parser = parsePdf(buffer);
  const pages = parser.pages.map((page, index) => ({
    index,
    width: page.width,
    height: page.height,
    rotate: page.rotate,
    annotations: parser.pageAnnotations(page),
    images: parser.imagesOnPage(page).map((img) => ({
      resourceName: img.resourceName,
      width: img.width,
      height: img.height,
      colorSpace: img.colorSpace,
    })),
  }));
  return {
    version: parser.version,
    pageCount: parser.pageCount,
    info: parser.info,
    xmp: parser.xmpMetadata,
    outline: parser.outline,
    pages,
    objectCount: parser.objects.size,
    recovered: parser.recovered,
    text: extractAllText(parser),
  };
}
export function validatePdf(buffer) {
  const problems = [];
  const warnings = [];
  if (!Buffer.isBuffer(buffer)) return { valid: false, problems: ['not a Buffer'], warnings };
  const head = buffer.subarray(0, 8).toString('latin1');
  if (!head.startsWith('%PDF-')) problems.push('missing %PDF- header');
  const tail = buffer.subarray(Math.max(0, buffer.length - 1024)).toString('latin1');
  if (!tail.includes('%%EOF')) problems.push('missing %%EOF marker');
  let parser;
  try {
    parser = parsePdf(buffer);
  } catch (err) {
    problems.push(`parse failed: ${err.message}`);
    return { valid: false, problems, warnings };
  }
  if (!parser.catalog) problems.push('missing catalog');
  if (parser.pageCount === 0) problems.push('no pages');
  if (parser.recovered) warnings.push('xref broken, recovered by scanning');
  try {
    const xrefOffset = findStartXref(buffer);
    const atOffset = buffer.subarray(xrefOffset, xrefOffset + 4).toString('latin1');
    if (atOffset === 'xref') {
      const { entries } = parseXrefTable(buffer, xrefOffset);
      const bad = validateXrefOffsets(buffer, entries);
      for (const b of bad) {
        problems.push(`xref offset for object ${b.num} points at ${JSON.stringify(b.actual)}`);
      }
    }
  } catch (err) {
    warnings.push(`xref check skipped: ${err.message}`);
  }
  for (const page of parser.pages) {
    if (!(page.width > 0) || !(page.height > 0)) {
      problems.push(`page ${page.index} has invalid size`);
    }
    const content = parser.pageContent(page);
    if (content.length === 0) warnings.push(`page ${page.index} has empty content`);
  }
  return {
    valid: problems.length === 0,
    problems,
    warnings,
    version: parser.version,
    pageCount: parser.pageCount,
  };
}
export function mergeTextPages(texts, options = {}) {
  const doc = new PdfDocument(options);
  for (const text of texts) {
    const page = doc.addPage();
    page.drawTextBlock(text, 56, page.height - 72, {
      maxWidth: page.width - 112, size: options.size || 12,
      font: options.font || 'Helvetica',
    });
  }
  if (options.outlineFromTitles) {
    doc.setOutline(texts.map((text, i) => ({
      title: String(text).split('\n')[0].slice(0, 60) || `Page ${i + 1}`,
      page: i,
    })));
  }
  return doc.build();
}
export { extractDocumentText };
