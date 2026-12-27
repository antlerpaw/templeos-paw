import { createHash, randomBytes } from 'node:crypto';
import { parseAddressList, formatAddressList, formatRfc5322Date, parseRfc5322Date, splitTopLevel, unquoteString, quoteString } from './address.mjs';
export function normalizeLineEndings(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
export function toCrlf(text) {
  return normalizeLineEndings(text).replace(/\n/g, '\r\n');
}
export function splitHeaderBody(raw) {
  const text = String(raw);
  const crlfIndex = text.indexOf('\r\n\r\n');
  const lfIndex = text.indexOf('\n\n');
  if (crlfIndex >= 0 && (lfIndex < 0 || crlfIndex <= lfIndex)) {
    return { headerText: text.slice(0, crlfIndex), body: text.slice(crlfIndex + 4) };
  }
  if (lfIndex >= 0) {
    return { headerText: text.slice(0, lfIndex), body: text.slice(lfIndex + 2) };
  }
  if (text.trim() === '') return { headerText: '', body: '' };
  const lines = normalizeLineEndings(text).split('\n');
  const looksLikeHeader = lines.every((line) => line === '' || /^[ \t]/.test(line) || /^[!-9;-~]+:/.test(line));
  if (looksLikeHeader) return { headerText: text, body: '' };
  return { headerText: '', body: text };
}
export function parseHeaders(headerText) {
  const headers = [];
  if (!headerText) return headers;
  const lines = normalizeLineEndings(headerText).split('\n');
  for (const line of lines) {
    if (line === '') continue;
    if (/^[ \t]/.test(line)) {
      if (headers.length === 0) throw new SyntaxError('header continuation without header');
      const last = headers[headers.length - 1];
      last.raw += '\r\n' + line;
      last.value = (last.value + ' ' + line.trim()).trim();
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) throw new SyntaxError('malformed header line: ' + line);
    const name = line.slice(0, colon).trim();
    if (!/^[!-9;-~]+$/.test(name)) throw new SyntaxError('invalid header name: ' + name);
    const value = line.slice(colon + 1).trim();
    headers.push({ name, value, raw: line });
  }
  return headers;
}
export class HeaderMap {
  constructor(headers = []) {
    this.headers = headers.map((h) => ({ name: h.name, value: h.value, raw: h.raw || h.name + ': ' + h.value }));
  }
  get(name) {
    const found = this.headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
    return found ? found.value : null;
  }
  getAll(name) {
    return this.headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
  }
  has(name) {
    return this.get(name) !== null;
  }
  set(name, value) {
    const index = this.headers.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
    const entry = { name, value: String(value), raw: name + ': ' + value };
    if (index >= 0) this.headers[index] = entry;
    else this.headers.push(entry);
    return this;
  }
  add(name, value) {
    this.headers.push({ name, value: String(value), raw: name + ': ' + value });
    return this;
  }
  delete(name) {
    this.headers = this.headers.filter((h) => h.name.toLowerCase() !== name.toLowerCase());
    return this;
  }
  names() {
    return [...new Set(this.headers.map((h) => h.name))];
  }
  toArray() {
    return this.headers.map((h) => ({ ...h }));
  }
  serialize() {
    return serializeHeaders(this.headers);
  }
}
export function foldHeader(name, value, width = 78) {
  const line = name + ': ' + value;
  if (line.length <= width) return line;
  const words = String(value).split(/\s+/);
  const lines = [];
  let current = name + ':';
  for (const word of words) {
    if (word.length > width - 1) {
      if (current.length > name.length + 1) { lines.push(current); current = ' '; }
      let rest = word;
      while (rest.length > width - 1) {
        lines.push(' ' + rest.slice(0, width - 1));
        rest = rest.slice(width - 1);
      }
      current = ' ' + rest;
      continue;
    }
    if (current.length + 1 + word.length > width) {
      lines.push(current);
      current = ' ' + word;
    } else {
      current += ' ' + word;
    }
  }
  if (current.trim() !== '') lines.push(current);
  return lines.join('\r\n');
}
export function serializeHeaders(headers) {
  const list = headers instanceof HeaderMap ? headers.toArray() : headers;
  return list.map((h) => foldHeader(h.name, h.value)).join('\r\n');
}
export function encodeEncodedWord(text, encoding = 'B', charset = 'UTF-8') {
  const bytes = Buffer.from(String(text), 'utf8');
  if (encoding.toUpperCase() === 'Q') {
    let encoded = '';
    for (const byte of bytes) {
      const ch = String.fromCharCode(byte);
      if (/[A-Za-z0-9!*+\-/]/.test(ch)) encoded += ch;
      else if (ch === ' ') encoded += '_';
      else encoded += '=' + byte.toString(16).toUpperCase().padStart(2, '0');
    }
    return '=?' + charset + '?Q?' + encoded + '?=';
  }
  return '=?' + charset + '?B?' + bytes.toString('base64') + '?=';
}
export function encodeHeaderText(text) {
  const value = String(text);
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const chunks = [];
  let current = '';
  for (const ch of value) {
    if (Buffer.byteLength(current + ch, 'utf8') > 45) {
      chunks.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) chunks.push(current);
  return chunks.map((chunk) => encodeEncodedWord(chunk)).join(' ');
}
export function decodeEncodedWords(value) {
  const text = String(value || '');
  const collapsed = text.replace(/(\?=)[ \t]+(=\?)/g, '$1$2');
  return collapsed.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, charset, encoding, payload) => {
    try {
      let bytes;
      if (encoding.toUpperCase() === 'B') {
        bytes = Buffer.from(payload, 'base64');
      } else {
        const q = payload.replace(/_/g, ' ');
        const arr = [];
        for (let i = 0; i < q.length; i++) {
          if (q[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(q.slice(i + 1, i + 3))) {
            arr.push(parseInt(q.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            arr.push(q.charCodeAt(i) & 0xff);
          }
        }
        bytes = Buffer.from(arr);
      }
      const label = charset.toLowerCase();
      if (label === 'utf-8' || label === 'utf8') return bytes.toString('utf8');
      if (label === 'iso-8859-1' || label === 'latin1') return bytes.toString('latin1');
      if (label === 'us-ascii' || label === 'ascii') return bytes.toString('ascii');
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return whole;
    }
  });
}
export function parseParameters(text) {
  const segments = splitTopLevel(String(text), ';');
  const main = segments.shift().trim();
  const params = {};
  const continuations = {};
  for (const segment of segments) {
    const eq = segment.indexOf('=');
    if (eq < 0) continue;
    const key = segment.slice(0, eq).trim().toLowerCase();
    let value = segment.slice(eq + 1).trim();
    value = unquoteString(value);
    const contMatch = /^(.+)\*(\d+)(\*)?$/.exec(key);
    if (contMatch) {
      const base = contMatch[1];
      const index = Number(contMatch[2]);
      continuations[base] = continuations[base] || [];
      continuations[base][index] = { value, encoded: Boolean(contMatch[3]) };
      continue;
    }
    if (key.endsWith('*')) {
      params[key.slice(0, -1)] = decodeRfc2231Value(value);
      continue;
    }
    params[key] = value;
  }
  for (const [base, pieces] of Object.entries(continuations)) {
    const joined = pieces.filter(Boolean).map((p) => p.value).join('');
    const firstEncoded = pieces[0] && pieces[0].encoded;
    params[base] = firstEncoded ? decodeRfc2231Value(joined) : joined;
  }
  return { main, params };
}
export function decodeRfc2231Value(value) {
  const match = /^([^']*)'([^']*)'(.*)$/.exec(value);
  if (!match) return decodePercent(value);
  const charset = match[1] || 'utf-8';
  const bytes = [];
  const rest = match[3];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(rest.slice(i + 1, i + 3))) {
      bytes.push(parseInt(rest.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(rest.charCodeAt(i) & 0xff);
    }
  }
  try {
    return new TextDecoder(charset).decode(Buffer.from(bytes));
  } catch {
    return Buffer.from(bytes).toString('utf8');
  }
}
function decodePercent(value) {
  return value.replace(/%([0-9A-Fa-f]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
}
export function encodeRfc2231Param(name, value) {
  const text = String(value);
  if (/^[\x20-\x7e]*$/.test(text) && !/[";]/.test(text)) return name + '=' + quoteString(text);
  let encoded = '';
  for (const byte of Buffer.from(text, 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9!#$&+\-.^_`|~]/.test(ch)) encoded += ch;
    else encoded += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return name + "*=UTF-8''" + encoded;
}
export function parseContentType(value) {
  if (!value) return { type: 'text', subtype: 'plain', mime: 'text/plain', params: { charset: 'us-ascii' } };
  const { main, params } = parseParameters(value);
  const slash = main.indexOf('/');
  if (slash < 0) return { type: main.toLowerCase() || 'text', subtype: 'plain', mime: (main.toLowerCase() || 'text') + '/plain', params };
  const type = main.slice(0, slash).trim().toLowerCase();
  const subtype = main.slice(slash + 1).trim().toLowerCase();
  return { type, subtype, mime: type + '/' + subtype, params };
}
export function formatContentType(mime, params = {}) {
  let out = mime;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    out += '; ' + encodeRfc2231Param(key, value);
  }
  return out;
}
export function parseContentDisposition(value) {
  if (!value) return { disposition: null, params: {} };
  const { main, params } = parseParameters(value);
  return { disposition: main.toLowerCase(), params };
}
export function encodeBase64(data, lineWidth = 76) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const b64 = buffer.toString('base64');
  const lines = [];
  for (let i = 0; i < b64.length; i += lineWidth) lines.push(b64.slice(i, i + lineWidth));
  return lines.join('\r\n');
}
export function decodeBase64(text) {
  return Buffer.from(String(text).replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
}
export function encodeQuotedPrintable(data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  let out = '';
  let lineLength = 0;
  const push = (token) => {
    if (lineLength + token.length > 75) {
      out += '=\r\n';
      lineLength = 0;
    }
    out += token;
    lineLength += token.length;
  };
  for (let i = 0; i < buffer.length; i++) {
    const byte = buffer[i];
    if (byte === 13 && buffer[i + 1] === 10) { out += '\r\n'; lineLength = 0; i++; continue; }
    if (byte === 10) { out += '\r\n'; lineLength = 0; continue; }
    const isLastBeforeBreak = buffer[i + 1] === 10 || (buffer[i + 1] === 13 && buffer[i + 2] === 10) || i === buffer.length - 1;
    if ((byte === 32 || byte === 9) && isLastBeforeBreak) {
      push('=' + byte.toString(16).toUpperCase().padStart(2, '0'));
      continue;
    }
    if (byte >= 33 && byte <= 126 && byte !== 61) push(String.fromCharCode(byte));
    else if (byte === 32 || byte === 9) push(String.fromCharCode(byte));
    else push('=' + byte.toString(16).toUpperCase().padStart(2, '0'));
  }
  return out;
}
export function decodeQuotedPrintable(text) {
  const cleaned = String(text).replace(/=\r\n/g, '').replace(/=\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      for (const byte of Buffer.from(ch, 'utf8')) bytes.push(byte);
    }
  }
  return Buffer.from(bytes);
}
export function is7bitClean(text) {
  const value = String(text);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 127) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return false;
  }
  return !value.split(/\r\n|\n/).some((line) => line.length > 998);
}
export function chooseTransferEncoding(text, isText = true) {
  const value = String(text);
  if (is7bitClean(value)) return '7bit';
  if (!isText) return 'base64';
  let nonAscii = 0;
  for (const ch of value) if (ch.codePointAt(0) > 127) nonAscii++;
  return nonAscii / Math.max(1, value.length) < 0.3 ? 'quoted-printable' : 'base64';
}
export function encodeTransfer(data, encoding) {
  const enc = String(encoding || '7bit').toLowerCase();
  if (enc === 'base64') return encodeBase64(data);
  if (enc === 'quoted-printable') return encodeQuotedPrintable(data);
  if (enc === '7bit' || enc === '8bit' || enc === 'binary') {
    return Buffer.isBuffer(data) ? data.toString('utf8') : toCrlf(String(data));
  }
  throw new Error('unsupported transfer encoding: ' + encoding);
}
export function decodeTransfer(body, encoding) {
  const enc = String(encoding || '7bit').toLowerCase();
  if (enc === 'base64') return decodeBase64(body);
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body);
  return Buffer.from(String(body), 'utf8');
}
export function generateBoundary(prefix = '----=_Part') {
  return prefix + '_' + randomBytes(12).toString('hex');
}
export function generateMessageId(domain = 'localhost') {
  return '<' + Date.now().toString(36) + '.' + randomBytes(8).toString('hex') + '@' + domain + '>';
}
export function guessMimeType(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  const table = {
    txt: 'text/plain', html: 'text/html', htm: 'text/html', css: 'text/css', csv: 'text/csv',
    json: 'application/json', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg',
    jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar',
    mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', md: 'text/markdown',
    ics: 'text/calendar', eml: 'message/rfc822', bin: 'application/octet-stream',
  };
  return table[ext] || 'application/octet-stream';
}
export function buildPart({ mime = 'text/plain', charset, body = '', encoding, filename, disposition, contentId, headers = [] }) {
  const isText = mime.startsWith('text/');
  const bodyText = Buffer.isBuffer(body) ? null : String(body);
  const enc = encoding || (Buffer.isBuffer(body) ? 'base64' : chooseTransferEncoding(bodyText, isText));
  const params = {};
  if (isText) params.charset = charset || (enc === '7bit' ? 'us-ascii' : 'utf-8');
  if (filename && !disposition) params.name = filename;
  const lines = [];
  lines.push('Content-Type: ' + formatContentType(mime, params));
  lines.push('Content-Transfer-Encoding: ' + enc);
  if (disposition || filename) {
    const dispParams = filename ? { filename } : {};
    let disp = 'Content-Disposition: ' + (disposition || 'attachment');
    for (const [k, v] of Object.entries(dispParams)) disp += '; ' + encodeRfc2231Param(k, v);
    lines.push(disp);
  }
  if (contentId) lines.push('Content-ID: <' + String(contentId).replace(/^<|>$/g, '') + '>');
  for (const header of headers) lines.push(foldHeader(header.name, header.value));
  const encodedBody = encodeTransfer(body, enc);
  return lines.join('\r\n') + '\r\n\r\n' + encodedBody;
}
export function buildMultipart(parts, subtype = 'mixed', boundary = generateBoundary()) {
  let out = '';
  for (const part of parts) {
    out += '--' + boundary + '\r\n';
    out += typeof part === 'string' ? part : buildPart(part);
    if (!out.endsWith('\r\n')) out += '\r\n';
  }
  out += '--' + boundary + '--\r\n';
  return { body: out, boundary, contentType: 'multipart/' + subtype + '; boundary="' + boundary + '"' };
}
export function parseMultipart(body, boundary) {
  const text = String(body);
  const delimiter = '--' + boundary;
  const segments = text.split(delimiter);
  const parts = [];
  let preamble = '';
  let epilogue = '';
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (i === 0) { preamble = segment; continue; }
    if (segment.startsWith('--')) { epilogue = segment.slice(2); break; }
    let chunk = segment;
    if (chunk.startsWith('\r\n')) chunk = chunk.slice(2);
    else if (chunk.startsWith('\n')) chunk = chunk.slice(1);
    if (chunk.endsWith('\r\n')) chunk = chunk.slice(0, -2);
    else if (chunk.endsWith('\n')) chunk = chunk.slice(0, -1);
    parts.push(parsePart(chunk));
  }
  return { parts, preamble, epilogue };
}
export function parsePart(raw) {
  const { headerText, body } = splitHeaderBody(raw);
  const headers = parseHeaders(headerText);
  const map = new HeaderMap(headers);
  const contentType = parseContentType(map.get('Content-Type'));
  const disposition = parseContentDisposition(map.get('Content-Disposition'));
  const encoding = (map.get('Content-Transfer-Encoding') || '7bit').trim().toLowerCase();
  const part = {
    headers, headerMap: map, contentType, disposition, encoding,
    filename: disposition.params.filename || contentType.params.name || null,
    contentId: (map.get('Content-ID') || '').replace(/^<|>$/g, '') || null,
    rawBody: body, parts: null, content: null, text: null,
  };
  if (contentType.type === 'multipart' && contentType.params.boundary) {
    const parsed = parseMultipart(body, contentType.params.boundary);
    part.parts = parsed.parts;
    part.preamble = parsed.preamble;
    part.epilogue = parsed.epilogue;
  } else if (contentType.mime === 'message/rfc822') {
    part.content = decodeTransfer(body, encoding);
    part.message = parseMessage(part.content.toString('utf8'));
    part.text = part.message.text;
  } else {
    part.content = decodeTransfer(body, encoding);
    if (contentType.type === 'text') {
      const charset = (contentType.params.charset || 'utf-8').toLowerCase();
      try {
        part.text = new TextDecoder(charset).decode(part.content);
      } catch {
        part.text = part.content.toString('utf8');
      }
    }
  }
  return part;
}
export function walkParts(part, visitor, path = []) {
  visitor(part, path);
  if (part.parts) {
    part.parts.forEach((child, index) => walkParts(child, visitor, [...path, index + 1]));
  }
}
export function findParts(part, predicate) {
  const found = [];
  walkParts(part, (node, path) => {
    if (predicate(node, path)) found.push({ part: node, path });
  });
  return found;
}
export function collectAttachments(rootPart) {
  const attachments = [];
  walkParts(rootPart, (part) => {
    const isAttachment = part.disposition.disposition === 'attachment'
      || (part.filename && part.contentType.type !== 'multipart');
    if (isAttachment && part.content) {
      attachments.push({
        filename: part.filename || 'attachment',
        mime: part.contentType.mime,
        content: part.content,
        size: part.content.length,
        contentId: part.contentId,
        disposition: part.disposition.disposition || 'attachment',
      });
    }
  });
  return attachments;
}
export function extractText(rootPart) {
  let plain = null;
  let html = null;
  walkParts(rootPart, (part) => {
    if (part.disposition.disposition === 'attachment') return;
    if (part.contentType.mime === 'text/plain' && plain === null) plain = part.text;
    if (part.contentType.mime === 'text/html' && html === null) html = part.text;
  });
  return { text: plain, html };
}
export function htmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
export function parseMessage(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  const { headerText, body } = splitHeaderBody(text);
  const headers = parseHeaders(headerText);
  const map = new HeaderMap(headers);
  const rootPart = parsePart(text);
  const { text: plain, html } = extractText(rootPart);
  const addressHeader = (name) => {
    const value = map.get(name);
    if (!value) return [];
    try { return parseAddressList(decodeEncodedWords(value)); } catch { return []; }
  };
  return {
    raw: text,
    headers,
    headerMap: map,
    subject: decodeEncodedWords(map.get('Subject') || ''),
    from: addressHeader('From'),
    to: addressHeader('To'),
    cc: addressHeader('Cc'),
    bcc: addressHeader('Bcc'),
    replyTo: addressHeader('Reply-To'),
    date: parseRfc5322Date(map.get('Date')),
    messageId: map.get('Message-ID'),
    inReplyTo: map.get('In-Reply-To'),
    references: (map.get('References') || '').split(/\s+/).filter(Boolean),
    contentType: rootPart.contentType,
    body,
    text: plain !== null ? plain : (html ? htmlToText(html) : ''),
    html,
    attachments: collectAttachments(rootPart),
    part: rootPart,
    size: Buffer.byteLength(text, 'utf8'),
  };
}
export function buildMessage(options = {}) {
  const {
    from, to = [], cc = [], bcc = [], replyTo, subject = '', text, html,
    attachments = [], headers = [], date = new Date(), messageId, domain = 'localhost',
    inReplyTo, references = [], priority,
  } = options;
  const headerList = [];
  const pushAddr = (name, value) => {
    if (!value || (Array.isArray(value) && value.length === 0)) return;
    const list = parseAddressList(value);
    const formatted = list.map((entry) => {
      if (entry.members) return formatAddressList([entry]);
      const namePart = entry.name ? encodeHeaderText(entry.name) : '';
      return namePart ? namePart + ' <' + entry.address + '>' : entry.address;
    }).join(', ');
    headerList.push({ name, value: formatted });
  };
  pushAddr('From', from);
  pushAddr('To', to);
  pushAddr('Cc', cc);
  if (options.includeBcc) pushAddr('Bcc', bcc);
  pushAddr('Reply-To', replyTo);
  headerList.push({ name: 'Subject', value: encodeHeaderText(subject) });
  headerList.push({ name: 'Date', value: formatRfc5322Date(date instanceof Date ? date : new Date(date)) });
  headerList.push({ name: 'Message-ID', value: messageId || generateMessageId(domain) });
  if (inReplyTo) headerList.push({ name: 'In-Reply-To', value: inReplyTo });
  if (references.length) headerList.push({ name: 'References', value: references.join(' ') });
  if (priority) headerList.push({ name: 'X-Priority', value: String(priority) });
  headerList.push({ name: 'MIME-Version', value: '1.0' });
  for (const header of headers) headerList.push({ name: header.name, value: encodeHeaderText(header.value) });
  const textBody = text !== undefined && text !== null ? String(text) : (html ? htmlToText(html) : '');
  let bodySection;
  const inlineParts = [];
  if (html && textBody) {
    const alt = buildMultipart([
      { mime: 'text/plain', body: textBody },
      { mime: 'text/html', body: String(html) },
    ], 'alternative');
    inlineParts.push({ raw: 'Content-Type: ' + alt.contentType + '\r\n\r\n' + alt.body });
  } else if (html) {
    inlineParts.push({ mime: 'text/html', body: String(html) });
  } else {
    inlineParts.push({ mime: 'text/plain', body: textBody });
  }
  if (attachments.length === 0 && inlineParts.length === 1 && !inlineParts[0].raw) {
    const single = buildPart(inlineParts[0]);
    const split = splitHeaderBody(single);
    for (const header of parseHeaders(split.headerText)) headerList.push(header);
    bodySection = split.body;
  } else {
    const parts = [];
    for (const part of inlineParts) {
      if (part.raw) parts.push(part.raw.replace(/\r\n$/, ''));
      else parts.push(buildPart(part));
    }
    for (const attachment of attachments) {
      const content = attachment.content !== undefined ? attachment.content : attachment.data;
      parts.push(buildPart({
        mime: attachment.mime || attachment.contentType || guessMimeType(attachment.filename),
        body: Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), attachment.encoding || 'utf8'),
        filename: attachment.filename || 'attachment',
        disposition: attachment.disposition || 'attachment',
        contentId: attachment.contentId,
      }));
    }
    const mixed = buildMultipart(parts, 'mixed');
    headerList.push({ name: 'Content-Type', value: mixed.contentType });
    bodySection = mixed.body;
  }
  const raw = serializeHeaders(headerList) + '\r\n\r\n' + toCrlf(bodySection);
  return raw.endsWith('\r\n') ? raw : raw + '\r\n';
}
export function messageDigest(raw) {
  return createHash('sha256').update(String(raw)).digest('hex');
}
export function estimateEncodedSize(raw) {
  return Buffer.byteLength(toCrlf(String(raw)), 'utf8');
}
export function stripBccHeader(raw) {
  const { headerText, body } = splitHeaderBody(raw);
  const headers = parseHeaders(headerText).filter((h) => h.name.toLowerCase() !== 'bcc');
  return serializeHeaders(headers) + '\r\n\r\n' + body;
}
export function addHeader(raw, name, value, prepend = false) {
  const { headerText, body } = splitHeaderBody(raw);
  const headers = parseHeaders(headerText);
  const entry = { name, value: String(value), raw: name + ': ' + value };
  if (prepend) headers.unshift(entry);
  else headers.push(entry);
  return serializeHeaders(headers) + '\r\n\r\n' + body;
}
export function createReply(original, { from, text = '', includeQuote = true, date = new Date() } = {}) {
  const parsed = typeof original === 'string' ? parseMessage(original) : original;
  const subject = /^re:/i.test(parsed.subject) ? parsed.subject : 'Re: ' + parsed.subject;
  let body = text;
  if (includeQuote && parsed.text) {
    const quoted = parsed.text.split('\n').map((line) => '> ' + line).join('\n');
    body = body + '\n\n' + quoted + '\n';
  }
  const references = [...parsed.references];
  if (parsed.messageId) references.push(parsed.messageId);
  return buildMessage({
    from,
    to: parsed.replyTo.length ? parsed.replyTo : parsed.from,
    subject,
    text: body,
    date,
    inReplyTo: parsed.messageId || undefined,
    references,
  });
}
export function createForward(original, { from, to, text = '', date = new Date() } = {}) {
  const parsed = typeof original === 'string' ? parseMessage(original) : original;
  const subject = /^fwd:/i.test(parsed.subject) ? parsed.subject : 'Fwd: ' + parsed.subject;
  const body = text + '\n\n---------- Forwarded message ----------\n'
    + 'From: ' + formatAddressList(parsed.from) + '\n'
    + 'Subject: ' + parsed.subject + '\n\n' + (parsed.text || '');
  return buildMessage({ from, to, subject, text: body, date, attachments: parsed.attachments });
}
