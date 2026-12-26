import { PdfDict, serializeValue } from './objects.mjs';
export function formatXrefEntry(offset, gen, inUse) {
  const off = String(offset).padStart(10, '0');
  const g = String(gen).padStart(5, '0');
  return `${off} ${g} ${inUse ? 'n' : 'f'} \n`;
}
export function buildXrefTable(offsets, size) {
  const maxNum = size - 1;
  const lines = ['xref\n', `0 ${size}\n`];
  lines.push(formatXrefEntry(0, 65535, false));
  for (let i = 1; i <= maxNum; i++) {
    const entry = offsets.get(i);
    if (entry) lines.push(formatXrefEntry(entry.offset, entry.gen || 0, true));
    else lines.push(formatXrefEntry(0, 0, false));
  }
  return Buffer.from(lines.join(''), 'latin1');
}
export function buildTrailer(trailerDict, xrefOffset) {
  const text = 'trailer\n' + serializeValue(trailerDict) +
    `\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
}
export function buildXrefAndTrailer(offsets, trailerDict, xrefOffset) {
  const size = trailerDict.get('Size');
  return Buffer.concat([
    buildXrefTable(offsets, size),
    buildTrailer(trailerDict, xrefOffset),
  ]);
}
export function findStartXref(buffer) {
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
  const idx = tail.lastIndexOf('startxref');
  if (idx === -1) throw new Error('startxref not found');
  const rest = tail.slice(idx + 'startxref'.length);
  const match = rest.match(/\s*(\d+)/);
  if (!match) throw new Error('startxref value missing');
  return parseInt(match[1], 10);
}
export function parseXrefTable(buffer, offset) {
  const text = buffer.subarray(offset).toString('latin1');
  if (!text.startsWith('xref')) throw new Error(`xref table expected at ${offset}`);
  let pos = 4;
  const entries = new Map();
  const skipWs = () => { while (pos < text.length && /\s/.test(text[pos])) pos++; };
  for (;;) {
    skipWs();
    if (text.startsWith('trailer', pos)) break;
    const header = /^(\d+)\s+(\d+)[ \t]*\r?\n/.exec(text.slice(pos));
    if (!header) throw new Error(`bad xref subsection at ${pos}`);
    const first = parseInt(header[1], 10);
    const count = parseInt(header[2], 10);
    pos += header[0].length;
    for (let i = 0; i < count; i++) {
      const line = text.slice(pos, pos + 20);
      const m = /^(\d{10}) (\d{5}) ([nf])/.exec(line);
      if (!m) throw new Error(`bad xref entry for object ${first + i}: ${JSON.stringify(line)}`);
      entries.set(first + i, {
        offset: parseInt(m[1], 10),
        gen: parseInt(m[2], 10),
        inUse: m[3] === 'n',
      });
      const nl = text.indexOf('\n', pos);
      pos = nl === -1 ? text.length : nl + 1;
    }
  }
  return { entries, trailerOffset: offset + pos };
}
export function validateXrefOffsets(buffer, entries) {
  const problems = [];
  for (const [num, entry] of entries) {
    if (!entry.inUse || num === 0) continue;
    const expected = `${num} ${entry.gen} obj`;
    const actual = buffer.subarray(entry.offset, entry.offset + expected.length).toString('latin1');
    if (actual !== expected) {
      problems.push({ num, offset: entry.offset, expected, actual });
    }
  }
  return problems;
}
export function scanForObjects(buffer) {
  const text = buffer.toString('latin1');
  const entries = new Map();
  const re = /(?:^|\n)(\d+) (\d+) obj\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const num = parseInt(m[1], 10);
    const gen = parseInt(m[2], 10);
    const offset = m.index + (text[m.index] === '\n' ? 1 : 0);
    entries.set(num, { offset, gen, inUse: true });
  }
  return entries;
}
export function computeFileId(seedText) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const bytes = Buffer.from(String(seedText), 'utf8');
  for (const b of bytes) {
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2 ^ b, 0x85ebca6b) >>> 0);
  }
  const out = Buffer.alloc(16);
  for (let i = 0; i < 4; i++) {
    out.writeUInt32BE((h1 ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0, i * 4);
  }
  out.writeUInt32BE(h2, 12);
  return out;
}
export function trailerDict({ size, root, info, id, prev }) {
  const d = new PdfDict({ Size: size, Root: root });
  if (info) d.set('Info', info);
  if (id) d.set('ID', id);
  if (prev !== undefined) d.set('Prev', prev);
  return d;
}
