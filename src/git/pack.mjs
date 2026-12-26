import { deflateSync, inflateSync } from 'node:zlib';
import { CODE_TYPES, TYPE_CODES, assertOid, bufferToOid, crc32, hashObject, oidToBuffer, sha1Buffer, sha1Hex, toBuffer } from './hash.mjs';

export function encodeDeltaSize(size) {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError(`invalid delta size: ${size}`);
  const bytes = [];
  let value = size;
  do {
    let byte = value & 0x7f;
    value = Math.floor(value / 128);
    if (value > 0) byte |= 0x80;
    bytes.push(byte);
  } while (value > 0);
  return Buffer.from(bytes);
}

export function decodeDeltaSize(buffer, offset = 0) {
  let value = 0;
  let shift = 0;
  let index = offset;
  while (true) {
    if (index >= buffer.length) throw new Error('truncated delta size');
    const byte = buffer[index];
    index += 1;
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if ((byte & 0x80) === 0) break;
    if (shift > 56) throw new Error('delta size too large');
  }
  return { value, nextOffset: index };
}

export function applyDelta(base, delta) {
  const source = toBuffer(base);
  const instructions = toBuffer(delta);
  let cursor = 0;
  const sourceSize = decodeDeltaSize(instructions, cursor);
  cursor = sourceSize.nextOffset;
  if (sourceSize.value !== source.length) throw new Error(`delta base size mismatch: ${sourceSize.value} != ${source.length}`);
  const targetSize = decodeDeltaSize(instructions, cursor);
  cursor = targetSize.nextOffset;
  const chunks = [];
  let produced = 0;
  while (cursor < instructions.length) {
    const opcode = instructions[cursor];
    cursor += 1;
    if (opcode === 0) throw new Error('delta opcode 0 is reserved');
    if ((opcode & 0x80) !== 0) {
      let copyOffset = 0;
      let copySize = 0;
      for (let bit = 0; bit < 4; bit += 1) {
        if ((opcode & (1 << bit)) !== 0) {
          if (cursor >= instructions.length) throw new Error('truncated delta copy offset');
          copyOffset |= instructions[cursor] << (bit * 8);
          cursor += 1;
        }
      }
      for (let bit = 0; bit < 3; bit += 1) {
        if ((opcode & (0x10 << bit)) !== 0) {
          if (cursor >= instructions.length) throw new Error('truncated delta copy size');
          copySize |= instructions[cursor] << (bit * 8);
          cursor += 1;
        }
      }
      if (copySize === 0) copySize = 0x10000;
      if (copyOffset + copySize > source.length) throw new Error('delta copy out of bounds');
      chunks.push(source.subarray(copyOffset, copyOffset + copySize));
      produced += copySize;
    } else {
      if (cursor + opcode > instructions.length) throw new Error('truncated delta insert');
      chunks.push(instructions.subarray(cursor, cursor + opcode));
      produced += opcode;
      cursor += opcode;
    }
  }
  if (produced !== targetSize.value) throw new Error(`delta target size mismatch: ${produced} != ${targetSize.value}`);
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function encodeCopyInstruction(offset, size) {
  const chunks = [];
  let remaining = size;
  let currentOffset = offset;
  while (remaining > 0) {
    const chunkSize = Math.min(remaining, 0x10000);
    let opcode = 0x80;
    const operand = [];
    for (let bit = 0; bit < 4; bit += 1) {
      const byte = (currentOffset >> (bit * 8)) & 0xff;
      if (byte !== 0) {
        opcode |= 1 << bit;
        operand.push(byte);
      }
    }
    if (chunkSize !== 0x10000) {
      for (let bit = 0; bit < 3; bit += 1) {
        const byte = (chunkSize >> (bit * 8)) & 0xff;
        if (byte !== 0) {
          opcode |= 0x10 << bit;
          operand.push(byte);
        }
      }
    }
    chunks.push(Buffer.from([opcode, ...operand]));
    currentOffset += chunkSize;
    remaining -= chunkSize;
  }
  return Buffer.concat(chunks);
}

function encodeInsertInstructions(data) {
  const chunks = [];
  let offset = 0;
  while (offset < data.length) {
    const size = Math.min(127, data.length - offset);
    chunks.push(Buffer.from([size]));
    chunks.push(data.subarray(offset, offset + size));
    offset += size;
  }
  return Buffer.concat(chunks);
}

export function createDelta(base, target, options = {}) {
  const source = toBuffer(base);
  const wanted = toBuffer(target);
  const minMatch = options.minMatch ?? 16;
  const chunks = [encodeDeltaSize(source.length), encodeDeltaSize(wanted.length)];
  if (wanted.length === 0) return Buffer.concat(chunks);
  if (source.length === 0) {
    chunks.push(encodeInsertInstructions(wanted));
    return Buffer.concat(chunks);
  }
  const index = new Map();
  const keyLength = Math.min(minMatch, source.length);
  for (let offset = 0; offset + keyLength <= source.length; offset += 1) {
    const key = source.subarray(offset, offset + keyLength).toString('latin1');
    if (!index.has(key)) index.set(key, []);
    const positions = index.get(key);
    if (positions.length < 32) positions.push(offset);
  }
  let cursor = 0;
  let literalStart = 0;
  const flushLiteral = (end) => {
    if (end > literalStart) chunks.push(encodeInsertInstructions(wanted.subarray(literalStart, end)));
  };
  while (cursor < wanted.length) {
    let bestOffset = -1;
    let bestLength = 0;
    if (cursor + keyLength <= wanted.length) {
      const key = wanted.subarray(cursor, cursor + keyLength).toString('latin1');
      const candidates = index.get(key) ?? [];
      for (const candidate of candidates) {
        let length = keyLength;
        while (
          cursor + length < wanted.length &&
          candidate + length < source.length &&
          wanted[cursor + length] === source[candidate + length]
        ) length += 1;
        if (length > bestLength) {
          bestLength = length;
          bestOffset = candidate;
        }
      }
    }
    if (bestLength >= minMatch) {
      flushLiteral(cursor);
      chunks.push(encodeCopyInstruction(bestOffset, bestLength));
      cursor += bestLength;
      literalStart = cursor;
    } else cursor += 1;
  }
  flushLiteral(wanted.length);
  return Buffer.concat(chunks);
}

export function encodePackObjectHeader(typeCode, size) {
  if (!Number.isInteger(typeCode) || typeCode < 1 || typeCode > 7 || typeCode === 5) throw new TypeError(`invalid pack type code: ${typeCode}`);
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError(`invalid pack object size: ${size}`);
  const bytes = [];
  let value = size;
  let first = (typeCode << 4) | (value & 0x0f);
  value = Math.floor(value / 16);
  if (value > 0) first |= 0x80;
  bytes.push(first);
  while (value > 0) {
    let byte = value & 0x7f;
    value = Math.floor(value / 128);
    if (value > 0) byte |= 0x80;
    bytes.push(byte);
  }
  return Buffer.from(bytes);
}

export function decodePackObjectHeader(buffer, offset = 0) {
  if (offset >= buffer.length) throw new Error('truncated pack object header');
  const first = buffer[offset];
  const typeCode = (first >> 4) & 0x07;
  let size = first & 0x0f;
  let shift = 4;
  let index = offset + 1;
  let byte = first;
  while ((byte & 0x80) !== 0) {
    if (index >= buffer.length) throw new Error('truncated pack object header');
    byte = buffer[index];
    index += 1;
    size += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (shift > 63) throw new Error('pack object size too large');
  }
  return { typeCode, type: CODE_TYPES[typeCode] ?? null, size, headerLength: index - offset, nextOffset: index };
}

export function encodeOfsDeltaOffset(negativeOffset) {
  if (!Number.isSafeInteger(negativeOffset) || negativeOffset <= 0) throw new RangeError(`invalid ofs-delta offset: ${negativeOffset}`);
  const bytes = [negativeOffset & 0x7f];
  let value = Math.floor(negativeOffset / 128);
  while (value > 0) {
    value -= 1;
    bytes.unshift(0x80 | (value & 0x7f));
    value = Math.floor(value / 128);
  }
  return Buffer.from(bytes);
}

export function decodeOfsDeltaOffset(buffer, offset = 0) {
  if (offset >= buffer.length) throw new Error('truncated ofs-delta offset');
  let byte = buffer[offset];
  let value = byte & 0x7f;
  let index = offset + 1;
  while ((byte & 0x80) !== 0) {
    if (index >= buffer.length) throw new Error('truncated ofs-delta offset');
    byte = buffer[index];
    index += 1;
    value = ((value + 1) << 7) | (byte & 0x7f);
  }
  return { value, nextOffset: index };
}

function inflateAt(buffer, offset, expectedSize) {
  const tryEnd = (end) => {
    try {
      const inflated = inflateSync(buffer.subarray(offset, end));
      return inflated.length === expectedSize ? inflated : null;
    } catch {
      return null;
    }
  };
  if (tryEnd(buffer.length) === null) throw new Error(`cannot inflate pack object at offset ${offset}`);
  let low = offset + 1;
  let high = buffer.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (tryEnd(middle) !== null) high = middle;
    else low = middle + 1;
  }
  const data = tryEnd(low);
  if (data === null) throw new Error(`cannot inflate pack object at offset ${offset}`);
  return { data, compressedLength: low - offset };
}

export class PackReader {
  constructor(buffer) {
    this.buffer = toBuffer(buffer);
    this.entries = [];
    this.byOid = new Map();
    this.byOffset = new Map();
    this.#parse();
    this.#resolveAll();
  }

  #parse() {
    const buffer = this.buffer;
    if (buffer.length < 12 + 20) throw new Error('packfile too small');
    if (buffer.subarray(0, 4).toString('ascii') !== 'PACK') throw new Error('invalid packfile signature');
    this.version = buffer.readUInt32BE(4);
    if (this.version !== 2 && this.version !== 3) throw new Error(`unsupported packfile version: ${this.version}`);
    this.count = buffer.readUInt32BE(8);
    this.checksum = buffer.subarray(buffer.length - 20).toString('hex');
    const computed = sha1Hex(buffer.subarray(0, buffer.length - 20));
    if (computed !== this.checksum) throw new Error(`packfile checksum mismatch: ${computed} != ${this.checksum}`);
    let offset = 12;
    for (let index = 0; index < this.count; index += 1) {
      const entryOffset = offset;
      const header = decodePackObjectHeader(buffer, offset);
      offset = header.nextOffset;
      let baseOffset = null;
      let baseOid = null;
      if (header.typeCode === TYPE_CODES.ofsDelta) {
        const decoded = decodeOfsDeltaOffset(buffer, offset);
        baseOffset = entryOffset - decoded.value;
        offset = decoded.nextOffset;
      } else if (header.typeCode === TYPE_CODES.refDelta) {
        baseOid = bufferToOid(buffer.subarray(offset, offset + 20));
        offset += 20;
      } else if (!CODE_TYPES[header.typeCode]) throw new Error(`invalid pack object type code: ${header.typeCode}`);
      const inflated = inflateAt(buffer.subarray(0, buffer.length - 20), offset, header.size);
      const entry = {
        index,
        offset: entryOffset,
        typeCode: header.typeCode,
        type: header.type,
        size: header.size,
        baseOffset,
        baseOid,
        data: inflated.data,
        compressedLength: inflated.compressedLength,
        endOffset: offset + inflated.compressedLength,
        crc32: 0,
        oid: null,
        resolvedType: null,
        resolvedData: null,
      };
      entry.crc32 = crc32(buffer.subarray(entryOffset, entry.endOffset));
      this.entries.push(entry);
      this.byOffset.set(entryOffset, entry);
      offset = entry.endOffset;
    }
    if (offset !== buffer.length - 20) throw new Error(`packfile length mismatch: parsed to ${offset}, expected ${buffer.length - 20}`);
  }

  #resolveEntry(entry, stack = new Set()) {
    if (entry.resolvedData !== null) return entry;
    if (stack.has(entry.offset)) throw new Error('delta cycle in packfile');
    stack.add(entry.offset);
    if (entry.typeCode === TYPE_CODES.ofsDelta || entry.typeCode === TYPE_CODES.refDelta) {
      let base = null;
      if (entry.baseOffset !== null) base = this.byOffset.get(entry.baseOffset);
      else {
        base = this.entries.find((candidate) => candidate.oid === entry.baseOid) ?? null;
        if (!base) {
          for (const candidate of this.entries) {
            if (candidate === entry) continue;
            try {
              this.#resolveEntry(candidate, new Set());
            } catch {
              continue;
            }
            if (candidate.oid === entry.baseOid) {
              base = candidate;
              break;
            }
          }
        }
      }
      if (!base) throw new Error(`pack delta base not found for entry at ${entry.offset}`);
      this.#resolveEntry(base, stack);
      entry.resolvedType = base.resolvedType;
      entry.resolvedData = applyDelta(base.resolvedData, entry.data);
      entry.baseOid = base.oid;
    } else {
      entry.resolvedType = entry.type;
      entry.resolvedData = entry.data;
    }
    entry.oid = hashObject(entry.resolvedType, entry.resolvedData);
    this.byOid.set(entry.oid, entry);
    stack.delete(entry.offset);
    return entry;
  }

  #resolveAll() {
    for (const entry of this.entries) this.#resolveEntry(entry);
  }

  has(oid) {
    return this.byOid.has(oid);
  }

  get(oid) {
    assertOid(oid);
    const entry = this.byOid.get(oid);
    if (!entry) return null;
    return { oid, type: entry.resolvedType, payload: Buffer.from(entry.resolvedData), offset: entry.offset };
  }

  list() {
    return this.entries.map((entry) => ({
      oid: entry.oid,
      type: entry.resolvedType,
      size: entry.resolvedData.length,
      offset: entry.offset,
      depth: entry.typeCode >= 6 ? 1 : 0,
      baseOid: entry.baseOid,
    }));
  }

  oids() {
    return this.entries.map((entry) => entry.oid);
  }

  verify() {
    const problems = [];
    for (const entry of this.entries) {
      const recomputed = hashObject(entry.resolvedType, entry.resolvedData);
      if (recomputed !== entry.oid) problems.push(`oid mismatch at ${entry.offset}`);
    }
    return { ok: problems.length === 0, problems, count: this.count, checksum: this.checksum };
  }

  buildIndex() {
    return buildPackIndex(this);
  }
}

export function buildPackIndex(reader) {
  const sorted = [...reader.entries].sort((a, b) => (a.oid < b.oid ? -1 : a.oid > b.oid ? 1 : 0));
  const fanout = new Array(256).fill(0);
  for (const entry of sorted) fanout[Number.parseInt(entry.oid.slice(0, 2), 16)] += 1;
  for (let index = 1; index < 256; index += 1) fanout[index] += fanout[index - 1];
  const chunks = [];
  const header = Buffer.alloc(8);
  header.writeUInt32BE(0xff744f63, 0);
  header.writeUInt32BE(2, 4);
  chunks.push(header);
  const fanoutBuffer = Buffer.alloc(256 * 4);
  fanout.forEach((value, index) => fanoutBuffer.writeUInt32BE(value, index * 4));
  chunks.push(fanoutBuffer);
  for (const entry of sorted) chunks.push(oidToBuffer(entry.oid));
  const crcBuffer = Buffer.alloc(sorted.length * 4);
  sorted.forEach((entry, index) => crcBuffer.writeUInt32BE(entry.crc32 >>> 0, index * 4));
  chunks.push(crcBuffer);
  const largeOffsets = [];
  const offsetBuffer = Buffer.alloc(sorted.length * 4);
  sorted.forEach((entry, index) => {
    if (entry.offset < 0x80000000) offsetBuffer.writeUInt32BE(entry.offset, index * 4);
    else {
      offsetBuffer.writeUInt32BE(0x80000000 | largeOffsets.length, index * 4);
      largeOffsets.push(entry.offset);
    }
  });
  chunks.push(offsetBuffer);
  for (const offset of largeOffsets) {
    const large = Buffer.alloc(8);
    large.writeBigUInt64BE(BigInt(offset));
    chunks.push(large);
  }
  chunks.push(oidToBuffer(reader.checksum));
  const withoutChecksum = Buffer.concat(chunks);
  return Buffer.concat([withoutChecksum, sha1Buffer(withoutChecksum)]);
}

export class PackIndex {
  constructor(buffer) {
    this.buffer = toBuffer(buffer);
    if (this.buffer.length < 8 + 1024 + 40) throw new Error('pack index too small');
    if (this.buffer.readUInt32BE(0) !== 0xff744f63) throw new Error('unsupported pack index version (expected v2)');
    this.version = this.buffer.readUInt32BE(4);
    if (this.version !== 2) throw new Error(`unsupported pack index version: ${this.version}`);
    this.fanout = [];
    for (let index = 0; index < 256; index += 1) this.fanout.push(this.buffer.readUInt32BE(8 + index * 4));
    this.count = this.fanout[255];
    this.oidOffset = 8 + 1024;
    this.crcOffset = this.oidOffset + this.count * 20;
    this.offsetOffset = this.crcOffset + this.count * 4;
    this.largeOffset = this.offsetOffset + this.count * 4;
    const trailerStart = this.buffer.length - 40;
    this.packChecksum = this.buffer.subarray(trailerStart, trailerStart + 20).toString('hex');
    this.checksum = this.buffer.subarray(trailerStart + 20).toString('hex');
    const computed = sha1Hex(this.buffer.subarray(0, this.buffer.length - 20));
    if (computed !== this.checksum) throw new Error('pack index checksum mismatch');
  }

  oidAt(index) {
    return bufferToOid(this.buffer.subarray(this.oidOffset + index * 20, this.oidOffset + index * 20 + 20));
  }

  lookup(oid) {
    assertOid(oid);
    const firstByte = Number.parseInt(oid.slice(0, 2), 16);
    let low = firstByte === 0 ? 0 : this.fanout[firstByte - 1];
    let high = this.fanout[firstByte] - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = this.oidAt(middle);
      if (candidate === oid) {
        const rawOffset = this.buffer.readUInt32BE(this.offsetOffset + middle * 4);
        const offset = (rawOffset & 0x80000000) !== 0
          ? Number(this.buffer.readBigUInt64BE(this.largeOffset + (rawOffset & 0x7fffffff) * 8))
          : rawOffset;
        return { oid, index: middle, offset, crc32: this.buffer.readUInt32BE(this.crcOffset + middle * 4) };
      }
      if (candidate < oid) low = middle + 1;
      else high = middle - 1;
    }
    return null;
  }

  list() {
    const results = [];
    for (let index = 0; index < this.count; index += 1) results.push(this.lookup(this.oidAt(index)));
    return results;
  }
}

export class PackWriter {
  constructor(options = {}) {
    this.objects = [];
    this.seen = new Set();
    this.useDeltas = options.useDeltas ?? true;
    this.deltaWindow = options.deltaWindow ?? 10;
    this.compressionLevel = options.compressionLevel ?? 6;
  }

  add(type, payload, oid = undefined) {
    const data = toBuffer(payload);
    const resolvedOid = oid ?? hashObject(type, data);
    assertOid(resolvedOid);
    if (this.seen.has(resolvedOid)) return resolvedOid;
    this.seen.add(resolvedOid);
    this.objects.push({ type, payload: Buffer.from(data), oid: resolvedOid });
    return resolvedOid;
  }

  addObject(object) {
    return this.add(object.type, object.payload, object.oid);
  }

  get size() {
    return this.objects.length;
  }

  build() {
    const ordered = [...this.objects].sort((a, b) => {
      const typeOrder = { commit: 0, tree: 1, blob: 2, tag: 3 };
      if (typeOrder[a.type] !== typeOrder[b.type]) return typeOrder[a.type] - typeOrder[b.type];
      return b.payload.length - a.payload.length;
    });
    const header = Buffer.alloc(12);
    header.write('PACK', 0, 'ascii');
    header.writeUInt32BE(2, 4);
    header.writeUInt32BE(ordered.length, 8);
    const chunks = [header];
    const written = [];
    let offset = 12;
    for (const object of ordered) {
      let best = null;
      if (this.useDeltas && object.payload.length >= 50) {
        const candidates = written.filter((entry) => entry.type === object.type).slice(-this.deltaWindow);
        for (const candidate of candidates) {
          const delta = createDelta(candidate.payload, object.payload);
          const compressedDelta = deflateSync(delta, { level: this.compressionLevel });
          const estimated = compressedDelta.length + 32;
          if (!best || estimated < best.estimated) best = { candidate, delta, compressedDelta, estimated };
        }
        const compressedFull = deflateSync(object.payload, { level: this.compressionLevel });
        if (best && best.estimated >= compressedFull.length) best = null;
        else if (best) best.compressedFull = compressedFull;
      }
      const entryOffset = offset;
      if (best) {
        const objectHeader = encodePackObjectHeader(TYPE_CODES.ofsDelta, best.delta.length);
        const ofs = encodeOfsDeltaOffset(entryOffset - best.candidate.offset);
        const entry = Buffer.concat([objectHeader, ofs, best.compressedDelta]);
        chunks.push(entry);
        offset += entry.length;
        written.push({ ...object, offset: entryOffset, deltaBaseOid: best.candidate.oid });
      } else {
        const objectHeader = encodePackObjectHeader(TYPE_CODES[object.type], object.payload.length);
        const compressed = deflateSync(object.payload, { level: this.compressionLevel });
        const entry = Buffer.concat([objectHeader, compressed]);
        chunks.push(entry);
        offset += entry.length;
        written.push({ ...object, offset: entryOffset, deltaBaseOid: null });
      }
    }
    const withoutChecksum = Buffer.concat(chunks);
    const checksum = sha1Buffer(withoutChecksum);
    const pack = Buffer.concat([withoutChecksum, checksum]);
    const reader = new PackReader(pack);
    const index = buildPackIndex(reader);
    return {
      pack,
      index,
      checksum: checksum.toString('hex'),
      count: ordered.length,
      entries: reader.list(),
      reader,
    };
  }
}

export function createPack(objects, options = {}) {
  const writer = new PackWriter(options);
  for (const object of objects) writer.addObject(object);
  return writer.build();
}

export function parsePack(buffer) {
  return new PackReader(buffer);
}
