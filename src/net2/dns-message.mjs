import { DnsError, DnsFormatError } from './errors.mjs';
import {
  DNS_CLASS,
  DNS_FLAG,
  DNS_HEADER_SIZE,
  classToName,
  classToNumber,
  opcodeToNumber,
  rcodeToName,
  rcodeToNumber,
  typeToName,
  typeToNumber,
} from './dns-constants.mjs';
import { DnsReader, DnsWriter, NameCompressor, normalizeName } from './dns-name.mjs';
import { normalizeRecord, readRecord, writeRecord } from './dns-record.mjs';

let nextMessageId = Math.floor(Math.random() * 0x10000);

export function randomMessageId() {
  nextMessageId = (nextMessageId + 1 + Math.floor(Math.random() * 251)) & 0xffff;
  return nextMessageId;
}

export function normalizeQuestion(question) {
  if (!question || typeof question !== 'object') {
    throw new DnsError('DNS question must be an object');
  }
  return {
    name: normalizeName(question.name),
    type: typeToName(question.type ?? 'A'),
    class: classToName(question.class ?? 'IN'),
  };
}

function sectionRecords(message, field) {
  const records = message[field] ?? [];
  if (!Array.isArray(records)) {
    throw new DnsError(`DNS message ${field} must be an array`);
  }
  return records.map((record) => normalizeRecord(record));
}

export function normalizeMessage(message = {}) {
  const questions = (message.questions ?? []).map(normalizeQuestion);
  const rcode = rcodeToNumber(message.rcode ?? 0);
  return {
    id: message.id ?? randomMessageId(),
    qr: Boolean(message.qr),
    opcode: opcodeToNumber(message.opcode ?? 0),
    aa: Boolean(message.aa),
    tc: Boolean(message.tc),
    rd: message.rd === undefined ? true : Boolean(message.rd),
    ra: Boolean(message.ra),
    z: Boolean(message.z),
    ad: Boolean(message.ad),
    cd: Boolean(message.cd),
    rcode,
    rcodeName: rcodeToName(rcode & 0x0f),
    questions,
    answers: sectionRecords(message, 'answers'),
    authorities: sectionRecords(message, 'authorities'),
    additionals: sectionRecords(message, 'additionals'),
  };
}

export function encodeFlags(message) {
  let flags = 0;
  if (message.qr) flags |= DNS_FLAG.QR;
  flags |= (opcodeToNumber(message.opcode ?? 0) & 0x0f) << 11;
  if (message.aa) flags |= DNS_FLAG.AA;
  if (message.tc) flags |= DNS_FLAG.TC;
  if (message.rd) flags |= DNS_FLAG.RD;
  if (message.ra) flags |= DNS_FLAG.RA;
  if (message.z) flags |= DNS_FLAG.Z;
  if (message.ad) flags |= DNS_FLAG.AD;
  if (message.cd) flags |= DNS_FLAG.CD;
  flags |= rcodeToNumber(message.rcode ?? 0) & 0x0f;
  return flags;
}

export function decodeFlags(flags) {
  return {
    qr: (flags & DNS_FLAG.QR) !== 0,
    opcode: (flags >> 11) & 0x0f,
    aa: (flags & DNS_FLAG.AA) !== 0,
    tc: (flags & DNS_FLAG.TC) !== 0,
    rd: (flags & DNS_FLAG.RD) !== 0,
    ra: (flags & DNS_FLAG.RA) !== 0,
    z: (flags & DNS_FLAG.Z) !== 0,
    ad: (flags & DNS_FLAG.AD) !== 0,
    cd: (flags & DNS_FLAG.CD) !== 0,
    rcode: flags & 0x0f,
  };
}

export function encodeMessage(message, options = {}) {
  const normalized = normalizeMessage(message);
  if (!Number.isInteger(normalized.id) || normalized.id < 0 || normalized.id > 0xffff) {
    throw new DnsError(`invalid DNS message id: ${normalized.id}`);
  }
  for (const field of ['questions', 'answers', 'authorities', 'additionals']) {
    if (normalized[field].length > 0xffff) {
      throw new DnsError(`too many records in DNS ${field} section`);
    }
  }
  const writer = new DnsWriter();
  const compressor = new NameCompressor(options.compress !== false);
  writer.u16(normalized.id);
  writer.u16(encodeFlags(normalized));
  writer.u16(normalized.questions.length);
  writer.u16(normalized.answers.length);
  writer.u16(normalized.authorities.length);
  writer.u16(normalized.additionals.length);
  for (const question of normalized.questions) {
    compressor.write(writer, question.name);
    writer.u16(typeToNumber(question.type));
    writer.u16(classToNumber(question.class));
  }
  for (const field of ['answers', 'authorities', 'additionals']) {
    for (const record of normalized[field]) {
      writeRecord(writer, record, compressor);
    }
  }
  return writer.toBuffer();
}

export function decodeMessage(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length < DNS_HEADER_SIZE) {
    throw new DnsFormatError(`DNS message shorter than header: ${buffer.length} bytes`);
  }
  const id = buffer.readUInt16BE(0);
  const flags = decodeFlags(buffer.readUInt16BE(2));
  const qdcount = buffer.readUInt16BE(4);
  const ancount = buffer.readUInt16BE(6);
  const nscount = buffer.readUInt16BE(8);
  const arcount = buffer.readUInt16BE(10);
  let offset = DNS_HEADER_SIZE;
  const questions = [];
  for (let i = 0; i < qdcount; i += 1) {
    const reader = new DnsReader(buffer, offset);
    const name = reader.name();
    const typeNumber = reader.u16();
    const classNumber = reader.u16();
    offset = reader.offset;
    questions.push({
      name,
      type: typeToName(typeNumber),
      class: classToName(classNumber),
    });
  }
  const readSection = (count) => {
    const records = [];
    for (let i = 0; i < count; i += 1) {
      const { record, nextOffset } = readRecord(buffer, offset);
      records.push(record);
      offset = nextOffset;
    }
    return records;
  };
  const answers = readSection(ancount);
  const authorities = readSection(nscount);
  const additionals = readSection(arcount);
  const opt = additionals.find((record) => record.type === 'OPT');
  let rcode = flags.rcode;
  if (opt && opt.data.extendedRcode) {
    rcode |= opt.data.extendedRcode << 4;
  }
  return {
    id,
    ...flags,
    rcode,
    rcodeName: rcodeToName(rcode),
    questions,
    answers,
    authorities,
    additionals,
    trailingBytes: buffer.length - offset,
  };
}

export function buildQuery(name, type = 'A', options = {}) {
  return normalizeMessage({
    id: options.id ?? randomMessageId(),
    qr: false,
    opcode: options.opcode ?? 'QUERY',
    rd: options.rd !== false,
    cd: Boolean(options.cd),
    ad: Boolean(options.ad),
    questions: [{ name, type, class: options.class ?? 'IN' }],
  });
}

export function buildResponse(query, overrides = {}) {
  const base = normalizeMessage(query);
  return normalizeMessage({
    id: base.id,
    qr: true,
    opcode: base.opcode,
    aa: Boolean(overrides.aa),
    tc: Boolean(overrides.tc),
    rd: base.rd,
    ra: overrides.ra === undefined ? true : Boolean(overrides.ra),
    ad: Boolean(overrides.ad),
    cd: base.cd,
    rcode: overrides.rcode ?? 'NOERROR',
    questions: base.questions,
    answers: overrides.answers ?? [],
    authorities: overrides.authorities ?? [],
    additionals: overrides.additionals ?? [],
  });
}

export function truncateMessage(message, maxBytes = 512) {
  const normalized = normalizeMessage(message);
  let encoded = encodeMessage(normalized);
  if (encoded.length <= maxBytes) {
    return { message: normalized, buffer: encoded, truncated: false };
  }
  const working = {
    ...normalized,
    tc: true,
    answers: [...normalized.answers],
    authorities: [...normalized.authorities],
    additionals: [...normalized.additionals],
  };
  while (working.additionals.length > 0) {
    working.additionals.pop();
    encoded = encodeMessage(working);
    if (encoded.length <= maxBytes) {
      return { message: working, buffer: encoded, truncated: true };
    }
  }
  while (working.authorities.length > 0) {
    working.authorities.pop();
    encoded = encodeMessage(working);
    if (encoded.length <= maxBytes) {
      return { message: working, buffer: encoded, truncated: true };
    }
  }
  while (working.answers.length > 0) {
    working.answers.pop();
    encoded = encodeMessage(working);
    if (encoded.length <= maxBytes) {
      return { message: working, buffer: encoded, truncated: true };
    }
  }
  return { message: working, buffer: encoded, truncated: true };
}

export function ednsOptRecord(udpPayloadSize = 1232, options = {}) {
  const version = options.version ?? 0;
  const flags = (options.dnssecOk ? 0x8000 : 0) | (options.flags ?? 0);
  const ttl = ((options.extendedRcode ?? 0) << 24) | (version << 16) | flags;
  return {
    name: '.',
    type: 'OPT',
    class: udpPayloadSize,
    ttl,
    data: { raw: options.options ?? Buffer.alloc(0) },
  };
}

export function messageSummary(message) {
  const normalized = normalizeMessage(message);
  const question = normalized.questions[0];
  const parts = [
    `id=${normalized.id}`,
    normalized.qr ? 'response' : 'query',
    `rcode=${normalized.rcodeName}`,
  ];
  if (question) {
    parts.push(`${question.name} ${question.class} ${question.type}`);
  }
  parts.push(`an=${normalized.answers.length}`);
  parts.push(`ns=${normalized.authorities.length}`);
  parts.push(`ar=${normalized.additionals.length}`);
  if (normalized.aa) parts.push('aa');
  if (normalized.tc) parts.push('tc');
  if (normalized.rd) parts.push('rd');
  if (normalized.ra) parts.push('ra');
  return parts.join(' ');
}

export function isResponseTo(query, response) {
  if (!response.qr) {
    return false;
  }
  if (query.id !== response.id) {
    return false;
  }
  const q = query.questions?.[0];
  const r = response.questions?.[0];
  if (!q || !r) {
    return false;
  }
  return (
    normalizeName(q.name) === normalizeName(r.name) &&
    typeToNumber(q.type) === typeToNumber(r.type) &&
    classToNumber(q.class ?? DNS_CLASS.IN) === classToNumber(r.class ?? DNS_CLASS.IN)
  );
}
