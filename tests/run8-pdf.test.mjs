import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  PdfDocument, PdfWriter, parsePdf, validatePdf, inspectPdf,
  extractAllText, extractDocumentText, extractTextFromContent,
  extractRunsFromContent, searchText, measureText, wrapText,
  truncateToWidth, fitFontSize, getFont, STANDARD_FONTS,
  serializeValue, name, ref, str, dict, PdfDict, PdfString,
  encodeName, decodeName, escapePdfString, encodeWinAnsi,
  formatPdfDate, parsePdfDate, buildXmp, parseXmp,
  findStartXref, parseXrefTable, validateXrefOffsets,
  hexColor, parseColor, toCmyk, toRgb, contrastRatio, fillOperator,
  Matrix, pageSize, rectUnion, rectIntersect,
  gradientImage, checkerboardImage, createImageXObject,
  parsePpm, rgbToGrayData, linkAnnotation, highlightAnnotation,
  textAnnotation, quadPointsForRect, ContentStream,
  decodeAscii85, decodeRunLength, applyPredictor, simplePdf,
} from '../src/pdf/index.mjs';

function sampleDoc() {
  const doc = new PdfDocument({
    metadata: {
      title: 'Sata Andagi (Report)', author: 'Osaka',
      subject: 'clouds', keywords: ['pdf', 'paw'],
    },
  });
  const page = doc.addPage();
  page.drawText('Hello PDF world', 56, 750, { font: 'Helvetica-Bold', size: 18 });
  page.drawTextBlock(
    'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod',
    56, 720, { maxWidth: 300, size: 11 });
  page.addLink({ x: 56, y: 700, width: 120, height: 14 }, 'https://example.com/paw');
  const page2 = doc.addPage({ size: 'Letter', orientation: 'landscape' });
  page2.drawText('Second page here', 56, 500, { size: 14 });
  doc.setOutline([
    { title: 'Start', page: 0, children: [{ title: 'Nested', page: 1 }] },
    { title: 'Second', page: 1 },
  ]);
  return doc.build();
}

test('writer produces header, EOF and valid structure', () => {
  const buf = sampleDoc();
  assert.ok(buf.subarray(0, 8).toString('latin1').startsWith('%PDF-1.7'));
  assert.ok(buf.subarray(-32).toString('latin1').includes('%%EOF'));
  const result = validatePdf(buf);
  assert.equal(result.valid, true, result.problems.join('; '));
  assert.equal(result.pageCount, 2);
});

test('xref offsets point exactly at indirect objects', () => {
  const buf = sampleDoc();
  const xrefOffset = findStartXref(buf);
  assert.equal(buf.subarray(xrefOffset, xrefOffset + 4).toString('latin1'), 'xref');
  const { entries } = parseXrefTable(buf, xrefOffset);
  assert.deepEqual(validateXrefOffsets(buf, entries), []);
  let inUse = 0;
  for (const [num, entry] of entries) {
    if (!entry.inUse || num === 0) continue;
    inUse++;
    const expected = `${num} ${entry.gen} obj`;
    assert.equal(
      buf.subarray(entry.offset, entry.offset + expected.length).toString('latin1'),
      expected);
  }
  assert.ok(inUse >= 10);
});

test('roundtrip write -> parse: pages, sizes, info, xmp', () => {
  const parsed = parsePdf(sampleDoc());
  assert.equal(parsed.version, '1.7');
  assert.equal(parsed.pageCount, 2);
  assert.ok(Math.abs(parsed.pages[0].width - 595.28) < 0.01);
  assert.equal(parsed.pages[1].width, 792);
  assert.equal(parsed.pages[1].height, 612);
  assert.equal(parsed.info.title, 'Sata Andagi (Report)');
  assert.equal(parsed.info.author, 'Osaka');
  assert.equal(parsed.info.keywords, 'pdf, paw');
  assert.ok(parsed.info.creationDate instanceof Date);
  assert.equal(parsed.xmpMetadata.title, 'Sata Andagi (Report)');
  assert.deepEqual(parsed.xmpMetadata.keywords, ['pdf', 'paw']);
});

test('text extraction roundtrip Tj with wrapping', () => {
  const parsed = parsePdf(sampleDoc());
  const texts = extractAllText(parsed);
  assert.match(texts[0], /Hello PDF world/);
  assert.match(texts[0], /Lorem ipsum dolor/);
  assert.match(texts[0], /eiusmod/);
  assert.equal(texts[1], 'Second page here');
  assert.match(extractDocumentText(parsed), /Hello PDF world[\s\S]*Second page/);
});

test('TJ adjusted text and quote operators extract', () => {
  const content = [
    'BT /F1 12 Tf 14 TL 56 700 Td [(Hel) -80 (lo) -300 (world)] TJ ET',
    "BT /F1 12 Tf 14 TL 56 680 Td (first) Tj T* (second) ' ET",
    'BT /F1 12 Tf 56 640 Td 2 1 (spaced line) " ET',
  ].join('\n');
  const text = extractTextFromContent(content);
  assert.match(text, /Hello world/);
  assert.match(text, /first/);
  assert.match(text, /second/);
  assert.match(text, /spaced line/);
  const runs = extractRunsFromContent(content);
  assert.ok(runs.length >= 4);
  assert.equal(runs[0].x, 56);
});

test('searchText finds hits with page and position', () => {
  const parsed = parsePdf(sampleDoc());
  const hits = searchText(parsed, 'second page');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].page, 1);
  assert.ok(hits[0].x > 0 && hits[0].y > 0);
  assert.equal(searchText(parsed, 'nonexistent phrase').length, 0);
});

test('outline/bookmarks roundtrip with nesting', () => {
  const parsed = parsePdf(sampleDoc());
  assert.equal(parsed.outline.length, 2);
  assert.equal(parsed.outline[0].title, 'Start');
  assert.equal(parsed.outline[0].children[0].title, 'Nested');
  assert.equal(parsed.outline[1].title, 'Second');
  assert.ok(parsed.outline[0].pageRef.num !== parsed.outline[1].pageRef.num);
});

test('link annotation roundtrip', () => {
  const parsed = parsePdf(sampleDoc());
  const annots = parsed.pageAnnotations(parsed.pages[0]);
  assert.equal(annots.length, 1);
  assert.equal(annots[0].subtype, 'Link');
  assert.equal(annots[0].uri, 'https://example.com/paw');
  assert.deepEqual(annots[0].rect, { x: 56, y: 700, width: 120, height: 14 });
});

test('internal link, highlight and text annotations serialize', () => {
  const doc = new PdfDocument();
  const p1 = doc.addPage();
  p1.drawText('one', 56, 750);
  p1.addLink({ x: 56, y: 730, width: 80, height: 12 }, { page: 1, y: 700 });
  p1.addAnnotation(highlightAnnotation(
    { x: 56, y: 745, width: 60, height: 14 }, { contents: 'look here' }));
  p1.addAnnotation(textAnnotation(
    { x: 500, y: 750, width: 20, height: 20 }, 'a note', { title: 'Osaka' }));
  const p2 = doc.addPage();
  p2.drawText('two', 56, 750);
  const parsed = parsePdf(doc.build());
  const annots = parsed.pageAnnotations(parsed.pages[0]);
  assert.equal(annots.length, 3);
  const subtypes = annots.map((a) => a.subtype).sort();
  assert.deepEqual(subtypes, ['Highlight', 'Link', 'Text']);
  const highlight = annots.find((a) => a.subtype === 'Highlight');
  assert.equal(highlight.contents, 'look here');
  assert.equal(highlight.quadPoints.length, 8);
  assert.deepEqual(quadPointsForRect({ x: 0, y: 0, width: 10, height: 5 }),
    [0, 5, 10, 5, 0, 0, 10, 0]);
  assert.ok(linkAnnotation({ x: 0, y: 0, width: 1, height: 1 }, 'https://x.test') instanceof PdfDict);
});

test('image XObject raw RGB roundtrip through flate stream', () => {
  const doc = new PdfDocument();
  const page = doc.addPage();
  const img = gradientImage(16, 8, [255, 0, 0], [0, 0, 255]);
  page.drawImage(img, 56, 600, 160, 80);
  page.drawText('with image', 56, 750);
  const buf = doc.build();
  assert.equal(validatePdf(buf).valid, true);
  const parsed = parsePdf(buf);
  const images = parsed.imagesOnPage(parsed.pages[0]);
  assert.equal(images.length, 1);
  assert.equal(images[0].width, 16);
  assert.equal(images[0].height, 8);
  assert.equal(images[0].colorSpace, 'DeviceRGB');
  assert.ok(images[0].data.equals(img.data));
  assert.match(extractAllText(parsed)[0], /with image/);
});

test('image validation, PPM parsing, gray conversion', () => {
  assert.throws(
    () => createImageXObject({ width: 2, height: 2, data: Buffer.alloc(3) }),
    /expected 12/);
  const ppm = Buffer.concat([
    Buffer.from('P6\n2 1\n255\n', 'latin1'),
    Buffer.from([255, 0, 0, 0, 255, 0]),
  ]);
  const parsed = parsePpm(ppm);
  assert.equal(parsed.width, 2);
  assert.deepEqual([...parsed.data], [255, 0, 0, 0, 255, 0]);
  const gray = rgbToGrayData(Buffer.from([255, 255, 255, 0, 0, 0]));
  assert.deepEqual([...gray], [255, 0]);
  const checker = checkerboardImage(4, 4, 2, [0, 0, 0], [255, 255, 255]);
  assert.equal(checker.data.length, 48);
});

test('standard fonts metrics: 14 fonts, widths, wrapping', () => {
  assert.equal(Object.keys(STANDARD_FONTS).length, 14);
  assert.equal(getFont('Times').baseFont, 'Times-Roman');
  const courier = measureText('abcd', 'Courier', 10);
  assert.ok(Math.abs(courier - 24) < 0.001);
  assert.ok(measureText('WWWW', 'Helvetica', 12) > measureText('iiii', 'Helvetica', 12));
  assert.ok(measureText('Hello', 'Helvetica-Bold', 12) >= measureText('Hello', 'Helvetica', 12));
  const lines = wrapText('one two three four five six seven', 'Helvetica', 12, 80);
  assert.ok(lines.length >= 3);
  for (const line of lines) assert.ok(measureText(line, 'Helvetica', 12) <= 80);
  assert.match(truncateToWidth('a very long sentence here', 'Helvetica', 12, 60), /\.\.\.$/);
  assert.ok(fitFontSize('Hello world', 'Helvetica', 100, 72) < 72);
  assert.throws(() => getFont('Comic Sans'), /unknown standard font/);
});

test('object serialization: names, strings, dicts, refs', () => {
  assert.equal(serializeValue(name('FlateDecode')), '/FlateDecode');
  assert.equal(serializeValue(ref(12, 0)), '12 0 R');
  assert.equal(serializeValue(str('a(b)c\\d')), '(a\\(b\\)c\\\\d)');
  assert.equal(serializeValue([1, 2.5, name('X')]), '[1 2.5 /X]');
  assert.equal(serializeValue(dict({ Type: name('Page'), Count: 3 })),
    '<< /Type /Page /Count 3 >>');
  assert.equal(decodeName(encodeName('a b/c#d')), 'a b/c#d');
  assert.equal(escapePdfString(encodeWinAnsi('x\ny')), 'x\\ny');
  assert.equal(new PdfString('hi').value, 'hi');
});

test('content stream graphics operators', () => {
  const cs = new ContentStream();
  cs.setFillColor('#ff0000').drawRect(10, 10, 100, 50, 'fill');
  cs.setStrokeColor('blue').setLineWidth(2).setDash([4, 2]).circle(100, 100, 40);
  cs.moveTo(0, 0).lineTo(50, 50).curveTo(60, 60, 70, 70, 80, 80).stroke();
  cs.save().translate(10, 20).rotate(45).restore();
  const text = cs.toString();
  assert.match(text, /1 0 0 rg/);
  assert.match(text, /10 10 100 50 re\nf/);
  assert.match(text, /\[4 2\] 0 d/);
  assert.match(text, / c\n/);
  assert.match(text, / cm/);
});

test('colors: hex, cmyk conversion, contrast, operators', () => {
  assert.deepEqual(hexColor('#ff8000').components.map((v) => Math.round(v * 255)),
    [255, 128, 0]);
  assert.deepEqual(parseColor('red').components, [1, 0, 0]);
  const cmykRed = toCmyk('#ff0000');
  assert.deepEqual(cmykRed.components, [0, 1, 1, 0]);
  assert.deepEqual(toRgb(cmykRed).components, [1, 0, 0]);
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.1);
  assert.equal(fillOperator('#00ff00'), '0 1 0 rg');
});

test('geometry: matrix, page sizes, rects', () => {
  assert.deepEqual(pageSize('A4'), [595.28, 841.89]);
  assert.deepEqual(pageSize('Letter', 'landscape'), [792, 612]);
  const m = Matrix.translate(10, 20).multiply(Matrix.scale(2));
  assert.deepEqual(m.apply(5, 5), { x: 30, y: 50 });
  const inv = Matrix.translate(10, 20).invert();
  assert.deepEqual(inv.apply(10, 20), { x: 0, y: 0 });
  assert.deepEqual(rectUnion([0, 0, 10, 10], [5, 5, 20, 20]),
    { x: 0, y: 0, width: 20, height: 20 });
  assert.deepEqual(rectIntersect([0, 0, 10, 10], [5, 5, 20, 20]),
    { x: 5, y: 5, width: 5, height: 5 });
  assert.equal(rectIntersect([0, 0, 1, 1], [5, 5, 6, 6]), null);
});

test('metadata dates and XMP roundtrip', () => {
  const date = new Date(Date.UTC(2026, 11, 26, 12, 30, 45));
  const formatted = formatPdfDate(date);
  assert.equal(formatted, "D:20261226123045Z00'00'");
  assert.equal(parsePdfDate(formatted).getTime(), date.getTime());
  assert.equal(parsePdfDate("D:20261226143045+02'00'").getTime(), date.getTime());
  const xmp = buildXmp({ title: 'A & B', author: 'Osaka', keywords: ['x', 'y'] });
  const parsed = parseXmp(xmp);
  assert.equal(parsed.title, 'A & B');
  assert.equal(parsed.author, 'Osaka');
  assert.deepEqual(parsed.keywords, ['x', 'y']);
});

test('uncompressed streams also roundtrip', () => {
  const doc = new PdfDocument({ compress: false });
  const page = doc.addPage();
  page.drawText('plain stream text', 56, 750);
  const buf = doc.build();
  assert.ok(buf.toString('latin1').includes('(plain stream text) Tj'));
  assert.match(extractAllText(parsePdf(buf))[0], /plain stream text/);
});

test('many pages use intermediate page tree nodes', () => {
  const doc = new PdfDocument();
  for (let i = 0; i < 25; i++) {
    const page = doc.addPage();
    page.drawText(`Page number ${i + 1}`, 56, 750);
  }
  const parsed = parsePdf(doc.build());
  assert.equal(parsed.pageCount, 25);
  const texts = extractAllText(parsed);
  assert.equal(texts[0], 'Page number 1');
  assert.equal(texts[24], 'Page number 25');
});

test('parser recovers from broken xref by scanning', () => {
  const buf = Buffer.from(sampleDoc());
  const xrefOffset = findStartXref(buf);
  const broken = Buffer.from(buf);
  broken.write('999999', broken.length - 12, 'latin1');
  void xrefOffset;
  const parsed = parsePdf(broken);
  assert.equal(parsed.pageCount, 2);
  assert.match(extractAllText(parsed)[0], /Hello PDF world/);
});

test('parser rejects non-PDF input', () => {
  assert.throws(() => parsePdf(Buffer.from('hello world')), /not a PDF/);
  assert.equal(validatePdf(Buffer.from('nope')).valid, false);
});

test('stream filters: ascii85, runlength, predictor', () => {
  assert.equal(decodeAscii85(Buffer.from('87cURDZ')).toString('latin1'), 'Hello');
  assert.deepEqual([...decodeRunLength(Buffer.from([2, 65, 66, 67, 254, 88, 128]))],
    [65, 66, 67, 88, 88, 88]);
  const parms = dict({ Predictor: 12, Columns: 3 });
  const raw = Buffer.from([2, 10, 20, 30, 2, 5, 0, 0]);
  const decoded = applyPredictor(raw, parms);
  assert.deepEqual([...decoded], [10, 20, 30, 15, 20, 30]);
});

test('low-level PdfWriter with manual catalog', () => {
  const writer = new PdfWriter();
  const contentRef = writer.addStream('BT /F1 12 Tf 56 750 Td (manual) Tj ET');
  const pageRef = writer.allocate();
  const pagesRef = writer.allocate();
  writer.setObject(pageRef, dict({
    Type: name('Page'), Parent: pagesRef, MediaBox: [0, 0, 612, 792],
    Contents: contentRef,
    Resources: dict({ Font: dict({ F1: dict({
      Type: name('Font'), Subtype: name('Type1'), BaseFont: name('Courier'),
    }) }) }),
  }));
  writer.setObject(pagesRef, dict({ Type: name('Pages'), Kids: [pageRef], Count: 1 }));
  const catalogRef = writer.addObject(dict({ Type: name('Catalog'), Pages: pagesRef }));
  const buf = writer.build(catalogRef, null);
  assert.equal(validatePdf(buf).valid, true);
  assert.equal(extractAllText(parsePdf(buf))[0], 'manual');
});

test('inspectPdf and simplePdf helpers', () => {
  const info = inspectPdf(sampleDoc());
  assert.equal(info.pageCount, 2);
  assert.equal(info.info.title, 'Sata Andagi (Report)');
  assert.equal(info.outline.length, 2);
  const buf = simplePdf('just some text\nsecond paragraph here');
  assert.match(extractAllText(parsePdf(buf))[0], /just some text/);
});

test('escaped and unicode-ish text survives roundtrip', () => {
  const doc = new PdfDocument({ metadata: { title: 'a(b)c' } });
  const page = doc.addPage();
  page.drawText('cost (5) \\ path \u2014 dash \u201cquote\u201d', 56, 750);
  const parsed = parsePdf(doc.build());
  const text = extractAllText(parsed)[0];
  assert.match(text, /cost \(5\) \\ path/);
  assert.match(text, /dash/);
  assert.equal(parsed.info.title, 'a(b)c');
});

test('flate stream data inflates via parser (zlib)', () => {
  const writer = new PdfWriter();
  const payload = Buffer.from('x'.repeat(500));
  const streamRef = writer.addStream(payload);
  const pagesRef = writer.addObject(dict({ Type: name('Pages'), Kids: [], Count: 0 }));
  const catalogRef = writer.addObject(dict({ Type: name('Catalog'), Pages: pagesRef }));
  void streamRef;
  const parsed = parsePdf(writer.build(catalogRef, null));
  const obj = parsed.getObject(streamRef);
  assert.ok(obj.data.equals(payload));
  assert.ok(obj.rawData.length < payload.length);
  assert.ok(deflateSync(payload).length < 50);
});
