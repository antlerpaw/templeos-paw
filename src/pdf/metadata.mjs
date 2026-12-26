import { PdfDict, PdfString, name, stringValue, makeStream } from './objects.mjs';
export function formatPdfDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new TypeError('invalid date');
  const pad = (v, len = 2) => String(v).padStart(len, '0');
  const base = `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return base + "Z00'00'";
}
export function parsePdfDate(text) {
  if (!text) return null;
  let s = String(text).trim();
  if (s.startsWith('D:')) s = s.slice(2);
  const m = /^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(.*)$/.exec(s);
  if (!m) return null;
  const [, y, mo = '01', da = '01', h = '00', mi = '00', sec = '00', tz = ''] = m;
  let offsetMinutes = 0;
  const tzMatch = /^([+-])(\d{2})'?(\d{2})'?/.exec(tz);
  if (tzMatch) {
    offsetMinutes = (parseInt(tzMatch[2], 10) * 60 + parseInt(tzMatch[3], 10)) *
      (tzMatch[1] === '-' ? -1 : 1);
  }
  const utc = Date.UTC(+y, +mo - 1, +da, +h, +mi, +sec) - offsetMinutes * 60000;
  return new Date(utc);
}
export const INFO_KEYS = [
  'Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer',
  'CreationDate', 'ModDate', 'Trapped',
];
export function buildInfoDict(metadata = {}) {
  const d = new PdfDict();
  const now = new Date();
  const fields = {
    Title: metadata.title,
    Author: metadata.author,
    Subject: metadata.subject,
    Keywords: Array.isArray(metadata.keywords)
      ? metadata.keywords.join(', ') : metadata.keywords,
    Creator: metadata.creator || 'TempleOS-paw PDF Engine',
    Producer: metadata.producer || 'TempleOS-paw PDF Engine 1.0',
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value) d.set(key, new PdfString(String(value)));
  }
  d.set('CreationDate', new PdfString(formatPdfDate(metadata.creationDate || now)));
  d.set('ModDate', new PdfString(formatPdfDate(metadata.modDate || metadata.creationDate || now)));
  if (metadata.trapped) d.set('Trapped', name(metadata.trapped));
  if (metadata.custom) {
    for (const [key, value] of Object.entries(metadata.custom)) {
      d.set(key, new PdfString(String(value)));
    }
  }
  return d;
}
export function readInfoDict(dictObj) {
  if (!dictObj) return {};
  const get = (k) => stringValue(dictObj.get ? dictObj.get(k) : undefined);
  const out = {};
  const map = {
    Title: 'title', Author: 'author', Subject: 'subject',
    Keywords: 'keywords', Creator: 'creator', Producer: 'producer',
  };
  for (const [pdfKey, key] of Object.entries(map)) {
    const v = get(pdfKey);
    if (v !== undefined) out[key] = v;
  }
  const created = get('CreationDate');
  if (created) out.creationDate = parsePdfDate(created);
  const modified = get('ModDate');
  if (modified) out.modDate = parsePdfDate(modified);
  const trapped = dictObj.get ? dictObj.get('Trapped') : undefined;
  if (trapped && trapped.value) out.trapped = trapped.value;
  out.custom = {};
  if (dictObj.keys) {
    for (const key of dictObj.keys()) {
      if (!INFO_KEYS.includes(key)) {
        const v = get(key);
        if (v !== undefined) out.custom[key] = v;
      }
    }
  }
  return out;
}
function xmlEscape(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function buildXmp(metadata = {}) {
  const now = (metadata.modDate ? new Date(metadata.modDate) : new Date()).toISOString();
  const created = (metadata.creationDate ? new Date(metadata.creationDate) : new Date()).toISOString();
  const keywords = Array.isArray(metadata.keywords)
    ? metadata.keywords : (metadata.keywords ? String(metadata.keywords).split(/,\s*/) : []);
  const lines = [];
  lines.push('<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>');
  lines.push('<x:xmpmeta xmlns:x="adobe:ns:meta/">');
  lines.push(' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">');
  lines.push('  <rdf:Description rdf:about=""');
  lines.push('    xmlns:dc="http://purl.org/dc/elements/1.1/"');
  lines.push('    xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
  lines.push('    xmlns:pdf="http://ns.adobe.com/pdf/1.3/">');
  if (metadata.title) {
    lines.push('   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">' +
      xmlEscape(metadata.title) + '</rdf:li></rdf:Alt></dc:title>');
  }
  if (metadata.author) {
    lines.push('   <dc:creator><rdf:Seq><rdf:li>' +
      xmlEscape(metadata.author) + '</rdf:li></rdf:Seq></dc:creator>');
  }
  if (metadata.subject) {
    lines.push('   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">' +
      xmlEscape(metadata.subject) + '</rdf:li></rdf:Alt></dc:description>');
  }
  if (keywords.length) {
    lines.push('   <dc:subject><rdf:Bag>');
    for (const kw of keywords) lines.push('    <rdf:li>' + xmlEscape(kw) + '</rdf:li>');
    lines.push('   </rdf:Bag></dc:subject>');
  }
  lines.push(`   <xmp:CreateDate>${created}</xmp:CreateDate>`);
  lines.push(`   <xmp:ModifyDate>${now}</xmp:ModifyDate>`);
  if (metadata.creator) lines.push(`   <xmp:CreatorTool>${xmlEscape(metadata.creator)}</xmp:CreatorTool>`);
  if (metadata.producer) lines.push(`   <pdf:Producer>${xmlEscape(metadata.producer)}</pdf:Producer>`);
  if (keywords.length) lines.push(`   <pdf:Keywords>${xmlEscape(keywords.join(', '))}</pdf:Keywords>`);
  lines.push('  </rdf:Description>');
  lines.push(' </rdf:RDF>');
  lines.push('</x:xmpmeta>');
  lines.push('<?xpacket end="w"?>');
  return lines.join('\n') + '\n';
}
export function buildMetadataStream(metadata = {}) {
  const xmp = buildXmp(metadata);
  return makeStream(Buffer.from(xmp, 'utf8'), {
    Type: name('Metadata'),
    Subtype: name('XML'),
  });
}
function xmlUnescape(text) {
  return String(text)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
export function parseXmp(xmpText) {
  const text = Buffer.isBuffer(xmpText) ? xmpText.toString('utf8') : String(xmpText);
  const out = {};
  const grab = (re) => {
    const m = re.exec(text);
    return m ? xmlUnescape(m[1].trim()) : undefined;
  };
  out.title = grab(/<dc:title>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/);
  out.author = grab(/<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/);
  out.subject = grab(/<dc:description>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/);
  out.producer = grab(/<pdf:Producer>([^<]*)<\/pdf:Producer>/);
  out.creator = grab(/<xmp:CreatorTool>([^<]*)<\/xmp:CreatorTool>/);
  const kw = grab(/<pdf:Keywords>([^<]*)<\/pdf:Keywords>/);
  if (kw) out.keywords = kw.split(/,\s*/).filter(Boolean);
  const created = grab(/<xmp:CreateDate>([^<]*)<\/xmp:CreateDate>/);
  if (created) out.creationDate = new Date(created);
  const modified = grab(/<xmp:ModifyDate>([^<]*)<\/xmp:ModifyDate>/);
  if (modified) out.modDate = new Date(modified);
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}
export function mergeMetadata(info, xmp) {
  return { ...info, ...xmp, custom: info.custom || {} };
}
