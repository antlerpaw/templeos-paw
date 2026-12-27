import {
  DEFAULT_UDP_SIZE, DnsFormatError, EDNS_CODE_OPTIONS, EDNS_OPTION_CODES,
  MAX_MESSAGE, assertUint, clampUdpSize, classCode, className, opcodeCode,
  rcodeCode, rcodeName, typeCode, typeName,
} from './constants.mjs';
import { formatIpv4, formatIpv6, normalizeName, parseIpv4, parseIpv6 } from './names.mjs';
import { decodeRecord, encodeRecord, normalizeRecord } from './records.mjs';
import {
  ByteReader, ByteWriter, bytesToHex, decodeHeader, encodeHeader, hexToBytes, randomId,
} from './wire.mjs';
export function makeQuestion(name, type = 'A', cls = 'IN') {
  return {
    name: normalizeName(name),
    type: typeName(typeCode(type)),
    class: className(classCode(cls)),
  };
}
export function makeMessage(options = {}) {
  return {
    id: options.id ?? randomId(options.random),
    qr: Boolean(options.qr),
    opcode: opcodeCode(options.opcode ?? 0),
    aa: Boolean(options.aa),
    tc: Boolean(options.tc),
    rd: options.rd ?? !options.qr,
    ra: Boolean(options.ra),
    z: Boolean(options.z),
    ad: Boolean(options.ad),
    cd: Boolean(options.cd),
    rcode: rcodeCode(options.rcode ?? 0),
    questions: (options.questions ?? []).map((q) => makeQuestion(q.name, q.type, q.class)),
    answers: (options.answers ?? []).map((record) => normalizeRecord(record)),
    authorities: (options.authorities ?? []).map((record) => normalizeRecord(record)),
    additionals: (options.additionals ?? []).map((record) => normalizeRecord(record)),
    edns: options.edns ?? null,
  };
}
export function makeQuery(name, type = 'A', options = {}) {
  return makeMessage({
    ...options,
    qr: false,
    rd: options.rd ?? true,
    questions: [{ name, type, class: options.class ?? 'IN' }],
    edns: options.edns === undefined ? makeEdns(options) : options.edns,
  });
}
export function makeResponse(query, options = {}) {
  return makeMessage({
    id: query.id,
    qr: true,
    opcode: query.opcode,
    aa: options.aa ?? false,
    tc: options.tc ?? false,
    rd: query.rd,
    ra: options.ra ?? false,
    ad: options.ad ?? false,
    cd: query.cd,
    rcode: options.rcode ?? 0,
    questions: query.questions,
    answers: options.answers ?? [],
    authorities: options.authorities ?? [],
    additionals: options.additionals ?? [],
    edns: options.edns === undefined ? (query.edns ? makeEdns({ udpSize: query.edns.udpSize }) : null) : options.edns,
  });
}
export function makeEdns(options = {}) {
  return {
    version: options.version ?? 0,
    udpSize: clampUdpSize(options.udpSize ?? DEFAULT_UDP_SIZE),
    extendedRcode: options.extendedRcode ?? 0,
    dnssecOk: Boolean(options.dnssecOk ?? options.do),
    flags: options.flags ?? 0,
    options: (options.options ?? []).map(normalizeEdnsOption),
  };
}
export function normalizeEdnsOption(option) {
  const code = typeof option.code === 'number'
    ? option.code
    : EDNS_OPTION_CODES[String(option.code ?? option.name).toUpperCase()];
  if (code === undefined) throw new DnsFormatError(`unknown EDNS option ${option.code ?? option.name}`);
  return {
    code,
    name: EDNS_CODE_OPTIONS[code] ?? `OPTION${code}`,
    data: option.data instanceof Uint8Array ? bytesToHex(option.data) : String(option.data ?? ''),
  };
}
export function ednsOption(name, dataHex = '') {
  return normalizeEdnsOption({ code: name, data: dataHex });
}
export function nsidOption() {
  return ednsOption('NSID', '');
}
export function cookieOption(clientCookieHex, serverCookieHex = '') {
  const client = hexToBytes(clientCookieHex);
  if (client.length !== 8) throw new DnsFormatError('client cookie must be 8 bytes');
  const server = serverCookieHex ? hexToBytes(serverCookieHex) : new Uint8Array(0);
  if (server.length !== 0 && (server.length < 8 || server.length > 32)) {
    throw new DnsFormatError('server cookie must be 8..32 bytes');
  }
  return ednsOption('COOKIE', bytesToHex(Uint8Array.from([...client, ...server])));
}
export function paddingOption(length) {
  assertUint(length, 16, 'padding length');
  return ednsOption('PADDING', '00'.repeat(length));
}
export function ecsOption(address, sourcePrefix, scopePrefix = 0) {
  const isV6 = String(address).includes(':');
  const family = isV6 ? 2 : 1;
  const full = isV6 ? parseIpv6(address) : parseIpv4(address);
  const maxBits = isV6 ? 128 : 32;
  if (sourcePrefix < 0 || sourcePrefix > maxBits) throw new DnsFormatError('ECS source prefix out of range');
  const byteCount = Math.ceil(sourcePrefix / 8);
  const truncated = full.slice(0, byteCount);
  if (sourcePrefix % 8 !== 0 && byteCount > 0) {
    const keepBits = sourcePrefix % 8;
    truncated[byteCount - 1] &= 0xff << (8 - keepBits);
  }
  const writer = new ByteWriter();
  writer.u16(family);
  writer.u8(sourcePrefix);
  writer.u8(scopePrefix);
  writer.bytes(truncated);
  return ednsOption('ECS', bytesToHex(writer.finish()));
}
export function parseEcsOption(option) {
  const bytes = hexToBytes(option.data);
  if (bytes.length < 4) throw new DnsFormatError('truncated ECS option');
  const family = (bytes[0] << 8) | bytes[1];
  const sourcePrefix = bytes[2];
  const scopePrefix = bytes[3];
  const raw = bytes.subarray(4);
  if (family === 1) {
    const full = new Uint8Array(4);
    full.set(raw.subarray(0, 4));
    return { family, address: formatIpv4(full), sourcePrefix, scopePrefix };
  }
  if (family === 2) {
    const full = new Uint8Array(16);
    full.set(raw.subarray(0, 16));
    return { family, address: formatIpv6(full), sourcePrefix, scopePrefix };
  }
  return { family, address: bytesToHex(raw), sourcePrefix, scopePrefix };
}
export function extendedErrorOption(infoCode, extraText = '') {
  const writer = new ByteWriter();
  writer.u16(assertUint(infoCode, 16, 'extended error code'));
  writer.bytes(new TextEncoder().encode(extraText));
  return ednsOption('EXTENDED_ERROR', bytesToHex(writer.finish()));
}
export function encodeMessage(message) {
  const msg = makeMessage(message);
  const additionals = [...msg.additionals];
  const writer = new ByteWriter(512);
  encodeHeader(writer, {
    ...msg,
    qdcount: msg.questions.length,
    ancount: msg.answers.length,
    nscount: msg.authorities.length,
    arcount: additionals.length + (msg.edns ? 1 : 0),
  });
  for (const question of msg.questions) {
    writer.name(question.name);
    writer.u16(typeCode(question.type));
    writer.u16(classCode(question.class));
  }
  for (const record of msg.answers) encodeRecord(writer, record);
  for (const record of msg.authorities) encodeRecord(writer, record);
  for (const record of additionals) encodeRecord(writer, record);
  if (msg.edns) encodeOptRecord(writer, msg.edns, msg.rcode);
  const bytes = writer.finish();
  if (bytes.length > MAX_MESSAGE) throw new DnsFormatError(`message too large: ${bytes.length}`);
  return bytes;
}
function encodeOptRecord(writer, edns, rcode) {
  const normalized = makeEdns(edns);
  writer.u8(0);
  writer.u16(typeCode('OPT'));
  writer.u16(normalized.udpSize);
  const extended = rcode > 15 ? (rcode >> 4) & 0xff : (normalized.extendedRcode ?? 0);
  let ttl = (extended << 24) | ((normalized.version & 0xff) << 16) | (normalized.flags & 0x7fff);
  if (normalized.dnssecOk) ttl |= 0x8000;
  writer.u32(ttl >>> 0);
  const lengthAt = writer.reserveU16();
  const start = writer.offset;
  for (const option of normalized.options) {
    const data = hexToBytes(option.data ?? '');
    writer.u16(option.code);
    writer.u16(data.length);
    writer.bytes(data);
  }
  writer.patchU16(lengthAt, writer.offset - start);
}
export function decodeMessage(data) {
  const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data);
  if (bytes.length < 12) throw new DnsFormatError('message shorter than DNS header');
  const reader = new ByteReader(bytes);
  const header = decodeHeader(reader);
  const questions = [];
  for (let i = 0; i < header.qdcount; i += 1) {
    questions.push({
      name: reader.name(),
      type: typeName(reader.u16()),
      class: className(reader.u16()),
    });
  }
  const answers = readRecords(reader, header.ancount);
  const authorities = readRecords(reader, header.nscount);
  const rawAdditionals = readRecords(reader, header.arcount);
  let edns = null;
  const additionals = [];
  for (const record of rawAdditionals) {
    if (record.type === 'OPT') {
      if (edns) throw new DnsFormatError('multiple OPT records');
      edns = optRecordToEdns(record);
    } else {
      additionals.push(record);
    }
  }
  let rcode = header.rcode;
  if (edns && edns.extendedRcode) rcode |= edns.extendedRcode << 4;
  return {
    id: header.id,
    qr: header.qr,
    opcode: header.opcode,
    aa: header.aa,
    tc: header.tc,
    rd: header.rd,
    ra: header.ra,
    z: header.z,
    ad: header.ad,
    cd: header.cd,
    rcode,
    rcodeName: rcodeName(rcode),
    questions,
    answers,
    authorities,
    additionals,
    edns,
  };
}
function readRecords(reader, count) {
  const records = [];
  for (let i = 0; i < count; i += 1) {
    const record = decodeRecord(reader);
    if (record.type === 'OPT') {
      records.push(record);
    } else {
      records.push(record);
    }
  }
  return records;
}
function optRecordToEdns(record) {
  const ttl = record.ttl >>> 0;
  const options = [];
  const raw = hexToBytes(record.rdata.raw ?? '');
  const reader = new ByteReader(raw);
  while (!reader.eof()) {
    const code = reader.u16();
    const length = reader.u16();
    const data = reader.bytes(length);
    options.push({
      code,
      name: EDNS_CODE_OPTIONS[code] ?? `OPTION${code}`,
      data: bytesToHex(data),
    });
  }
  return {
    version: (ttl >> 16) & 0xff,
    udpSize: classCode(record.class),
    extendedRcode: (ttl >>> 24) & 0xff,
    dnssecOk: Boolean(ttl & 0x8000),
    flags: ttl & 0x7fff,
    options,
  };
}
export function truncateMessage(message, maxSize) {
  const limit = clampUdpSize(maxSize);
  let encoded = encodeMessage(message);
  if (encoded.length <= limit) return { message, bytes: encoded, truncated: false };
  const trimmed = {
    ...message,
    tc: true,
    answers: [...(message.answers ?? [])],
    authorities: [...(message.authorities ?? [])],
    additionals: [...(message.additionals ?? [])],
  };
  while (trimmed.additionals.length > 0 && encodeMessage(trimmed).length > limit) {
    trimmed.additionals.pop();
  }
  while (trimmed.authorities.length > 0 && encodeMessage(trimmed).length > limit) {
    trimmed.authorities.pop();
  }
  while (trimmed.answers.length > 0 && encodeMessage(trimmed).length > limit) {
    trimmed.answers.pop();
  }
  encoded = encodeMessage(trimmed);
  if (encoded.length > limit) {
    const bare = { ...trimmed, answers: [], authorities: [], additionals: [], edns: null };
    encoded = encodeMessage(bare);
    return { message: bare, bytes: encoded, truncated: true };
  }
  return { message: trimmed, bytes: encoded, truncated: true };
}
export function validateMessage(message) {
  const problems = [];
  if (!message || typeof message !== 'object') return ['message is not an object'];
  if (!Number.isInteger(message.id) || message.id < 0 || message.id > 65535) problems.push('bad id');
  if ((message.questions ?? []).length === 0 && message.opcode === 0) problems.push('no question');
  if ((message.questions ?? []).length > 1) problems.push('multiple questions');
  for (const section of ['answers', 'authorities', 'additionals']) {
    for (const record of message[section] ?? []) {
      try {
        normalizeRecord(record);
      } catch (error) {
        problems.push(`${section}: ${error.message}`);
      }
      if (record.type === 'OPT') problems.push('OPT must be carried in edns field');
      if (record.ttl !== undefined && (record.ttl < 0 || record.ttl > 0x7fffffff)) {
        problems.push(`suspicious ttl ${record.ttl}`);
      }
    }
  }
  if (message.edns && message.edns.version > 0) problems.push('unsupported EDNS version');
  return problems;
}
export function messageSummary(message) {
  const question = message.questions?.[0];
  const q = question ? `${question.name} ${question.class} ${question.type}` : '(no question)';
  return [
    `id=${message.id}`,
    message.qr ? 'response' : 'query',
    `rcode=${rcodeName(message.rcode ?? 0)}`,
    q,
    `an=${message.answers?.length ?? 0}`,
    `ns=${message.authorities?.length ?? 0}`,
    `ar=${message.additionals?.length ?? 0}`,
    message.edns ? `edns=${message.edns.udpSize}${message.edns.dnssecOk ? '/do' : ''}` : 'no-edns',
  ].join(' ');
}
export function isReferral(message) {
  return Boolean(
    message.qr
    && (message.answers ?? []).length === 0
    && (message.authorities ?? []).some((record) => record.type === 'NS'),
  );
}
export function referralZone(message) {
  const ns = (message.authorities ?? []).find((record) => record.type === 'NS');
  return ns ? ns.name : null;
}
export function glueFor(message, nsNames) {
  const wanted = new Set(nsNames.map((name) => normalizeName(name).toLowerCase()));
  return (message.additionals ?? []).filter(
    (record) => wanted.has(record.name.toLowerCase()) && (record.type === 'A' || record.type === 'AAAA'),
  );
}
