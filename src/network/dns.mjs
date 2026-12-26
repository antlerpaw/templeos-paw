import {
  ByteReader,
  ByteWriter,
  bytesToString,
  formatIpv4,
  formatIpv6,
  parseIpv4,
  parseIpv6,
  readU16,
  toBytes,
} from "./bytes.mjs";

export const DNS_TYPE_A = 1;
export const DNS_TYPE_NS = 2;
export const DNS_TYPE_CNAME = 5;
export const DNS_TYPE_SOA = 6;
export const DNS_TYPE_PTR = 12;
export const DNS_TYPE_MX = 15;
export const DNS_TYPE_TXT = 16;
export const DNS_TYPE_AAAA = 28;
export const DNS_TYPE_SRV = 33;
export const DNS_CLASS_IN = 1;
export const DNS_RCODE_NOERROR = 0;
export const DNS_RCODE_FORMERR = 1;
export const DNS_RCODE_SERVFAIL = 2;
export const DNS_RCODE_NXDOMAIN = 3;
export const DNS_RCODE_NOTIMP = 4;
export const DNS_RCODE_REFUSED = 5;

const typeNames = new Map([
  [DNS_TYPE_A, "A"],
  [DNS_TYPE_NS, "NS"],
  [DNS_TYPE_CNAME, "CNAME"],
  [DNS_TYPE_SOA, "SOA"],
  [DNS_TYPE_PTR, "PTR"],
  [DNS_TYPE_MX, "MX"],
  [DNS_TYPE_TXT, "TXT"],
  [DNS_TYPE_AAAA, "AAAA"],
  [DNS_TYPE_SRV, "SRV"],
]);

const nameToType = new Map([...typeNames.entries()].map(([code, name]) => [name, code]));

export function dnsTypeName(type) {
  return typeNames.get(type) ?? `TYPE${type}`;
}

export function dnsTypeCode(name) {
  if (typeof name === "number") return name;
  const code = nameToType.get(String(name).toUpperCase());
  if (code === undefined) {
    throw new RangeError(`unknown DNS record type: ${name}`);
  }
  return code;
}

export function normalizeDnsName(name) {
  let text = String(name).trim().toLowerCase();
  if (text === "" || text === ".") {
    return ".";
  }
  if (!text.endsWith(".")) {
    text += ".";
  }
  validateDnsName(text);
  return text;
}

export function validateDnsName(name) {
  const text = String(name);
  if (text.length > 255) {
    throw new RangeError("DNS name too long");
  }
  const labels = text.replace(/\.$/, "").split(".");
  for (const label of labels) {
    if (label.length === 0 && text !== ".") {
      throw new RangeError(`empty DNS label in ${name}`);
    }
    if (label.length > 63) {
      throw new RangeError("DNS label too long");
    }
    if (!/^[a-z0-9_-]+$/i.test(label)) {
      throw new RangeError(`invalid DNS label: ${label}`);
    }
  }
  return true;
}

export function encodeDnsName(name, writer = null, compression = null) {
  const ownWriter = writer ?? new ByteWriter(64);
  const normalized = normalizeDnsName(name);
  if (normalized === ".") {
    ownWriter.u8(0);
    return writer ? ownWriter : ownWriter.finish();
  }
  const labels = normalized.slice(0, -1).split(".");
  for (let i = 0; i < labels.length; i += 1) {
    const suffix = labels.slice(i).join(".") + ".";
    if (compression && compression.has(suffix)) {
      const pointer = compression.get(suffix);
      ownWriter.u16(0xc000 | pointer);
      return writer ? ownWriter : ownWriter.finish();
    }
    if (compression) {
      compression.set(suffix, ownWriter.length);
    }
    const labelBytes = toBytes(labels[i]);
    ownWriter.u8(labelBytes.length);
    ownWriter.bytes(labelBytes);
  }
  ownWriter.u8(0);
  return writer ? ownWriter : ownWriter.finish();
}

export function decodeDnsName(data, offset) {
  const bytes = toBytes(data);
  const labels = [];
  let position = offset;
  let nextOffset = null;
  let jumps = 0;
  while (true) {
    if (position >= bytes.length) {
      throw new RangeError("truncated DNS name");
    }
    const length = bytes[position];
    if (length === 0) {
      position += 1;
      if (nextOffset === null) nextOffset = position;
      break;
    }
    if ((length & 0xc0) === 0xc0) {
      if (position + 1 >= bytes.length) {
        throw new RangeError("truncated DNS compression pointer");
      }
      const pointer = ((length & 0x3f) << 8) | bytes[position + 1];
      if (nextOffset === null) nextOffset = position + 2;
      position = pointer;
      jumps += 1;
      if (jumps > 20) {
        throw new RangeError("DNS compression pointer loop");
      }
      continue;
    }
    if ((length & 0xc0) !== 0) {
      throw new RangeError("invalid DNS label type");
    }
    const start = position + 1;
    const end = start + length;
    if (end > bytes.length) {
      throw new RangeError("truncated DNS label");
    }
    labels.push(bytesToString(bytes.subarray(start, end)));
    position = end;
  }
  return {
    name: labels.length ? labels.join(".") + "." : ".",
    nextOffset,
  };
}

export function encodeRdata(record, writer, compression) {
  const type = dnsTypeCode(record.type);
  switch (type) {
    case DNS_TYPE_A:
      writer.bytes(parseIpv4(record.value));
      break;
    case DNS_TYPE_AAAA:
      writer.bytes(parseIpv6(record.value));
      break;
    case DNS_TYPE_CNAME:
    case DNS_TYPE_NS:
    case DNS_TYPE_PTR:
      encodeDnsName(record.value, writer, compression);
      break;
    case DNS_TYPE_MX:
      writer.u16(record.priority ?? 10);
      encodeDnsName(record.value, writer, compression);
      break;
    case DNS_TYPE_TXT: {
      const strings = Array.isArray(record.value) ? record.value : [record.value];
      for (const text of strings) {
        const bytes = toBytes(String(text));
        let offset = 0;
        if (bytes.length === 0) {
          writer.u8(0);
        }
        while (offset < bytes.length) {
          const chunk = bytes.subarray(offset, offset + 255);
          writer.u8(chunk.length);
          writer.bytes(chunk);
          offset += chunk.length;
        }
      }
      break;
    }
    case DNS_TYPE_SRV:
      writer.u16(record.priority ?? 0);
      writer.u16(record.weight ?? 0);
      writer.u16(record.port ?? 0);
      encodeDnsName(record.value, writer, compression);
      break;
    case DNS_TYPE_SOA:
      encodeDnsName(record.mname, writer, compression);
      encodeDnsName(record.rname, writer, compression);
      writer.u32(record.serial ?? 1);
      writer.u32(record.refresh ?? 7200);
      writer.u32(record.retry ?? 3600);
      writer.u32(record.expire ?? 1209600);
      writer.u32(record.minimum ?? 3600);
      break;
    default:
      writer.bytes(toBytes(record.value));
      break;
  }
  return writer;
}

export function decodeRdata(data, offset, length, type) {
  const end = offset + length;
  const slice = data.subarray(offset, end);
  switch (type) {
    case DNS_TYPE_A:
      return formatIpv4(slice);
    case DNS_TYPE_AAAA:
      return formatIpv6(slice);
    case DNS_TYPE_CNAME:
    case DNS_TYPE_NS:
    case DNS_TYPE_PTR:
      return decodeDnsName(data, offset).name;
    case DNS_TYPE_MX:
      return {
        priority: readU16(data, offset),
        exchange: decodeDnsName(data, offset + 2).name,
      };
    case DNS_TYPE_TXT: {
      const strings = [];
      let position = offset;
      while (position < end) {
        const len = data[position];
        position += 1;
        strings.push(bytesToString(data.subarray(position, position + len)));
        position += len;
      }
      return strings;
    }
    case DNS_TYPE_SRV: {
      const reader = new ByteReader(slice);
      const priority = reader.u16();
      const weight = reader.u16();
      const port = reader.u16();
      return { priority, weight, port, target: decodeDnsName(data, offset + 6).name };
    }
    case DNS_TYPE_SOA: {
      const mname = decodeDnsName(data, offset);
      const rname = decodeDnsName(data, mname.nextOffset);
      const reader = new ByteReader(data.subarray(rname.nextOffset, end));
      return {
        mname: mname.name,
        rname: rname.name,
        serial: reader.u32(),
        refresh: reader.u32(),
        retry: reader.u32(),
        expire: reader.u32(),
        minimum: reader.u32(),
      };
    }
    default:
      return new Uint8Array(slice);
  }
}

function writeRecord(writer, record, compression) {
  encodeDnsName(record.name, writer, compression);
  writer.u16(dnsTypeCode(record.type));
  writer.u16(record.class ?? DNS_CLASS_IN);
  writer.u32(record.ttl ?? 300);
  const lengthPosition = writer.length;
  writer.u16(0);
  const rdataStart = writer.length;
  encodeRdata(record, writer, compression);
  writer.patchU16(lengthPosition, writer.length - rdataStart);
}

export function encodeDnsMessage(message) {
  const questions = message.questions ?? [];
  const answers = message.answers ?? [];
  const authorities = message.authorities ?? [];
  const additionals = message.additionals ?? [];
  const writer = new ByteWriter(512);
  writer.u16(message.id ?? 0);
  let flags = 0;
  if (message.isResponse) flags |= 0x8000;
  flags |= ((message.opcode ?? 0) & 0x0f) << 11;
  if (message.authoritative) flags |= 0x0400;
  if (message.truncated) flags |= 0x0200;
  if (message.recursionDesired) flags |= 0x0100;
  if (message.recursionAvailable) flags |= 0x0080;
  flags |= (message.rcode ?? 0) & 0x0f;
  writer.u16(flags);
  writer.u16(questions.length);
  writer.u16(answers.length);
  writer.u16(authorities.length);
  writer.u16(additionals.length);
  const compression = new Map();
  for (const question of questions) {
    encodeDnsName(question.name, writer, compression);
    writer.u16(dnsTypeCode(question.type));
    writer.u16(question.class ?? DNS_CLASS_IN);
  }
  for (const record of answers) writeRecord(writer, record, compression);
  for (const record of authorities) writeRecord(writer, record, compression);
  for (const record of additionals) writeRecord(writer, record, compression);
  return writer.finish();
}

function readRecord(data, offset) {
  const nameResult = decodeDnsName(data, offset);
  let position = nameResult.nextOffset;
  const reader = new ByteReader(data.subarray(position));
  const type = reader.u16();
  const recordClass = reader.u16();
  const ttl = reader.u32();
  const rdlength = reader.u16();
  position += 10;
  const value = decodeRdata(data, position, rdlength, type);
  return {
    record: {
      name: nameResult.name,
      type: dnsTypeName(type),
      typeCode: type,
      class: recordClass,
      ttl,
      value,
    },
    nextOffset: position + rdlength,
  };
}

export function decodeDnsMessage(data) {
  const bytes = toBytes(data);
  if (bytes.length < 12) {
    throw new RangeError("DNS message too short");
  }
  const reader = new ByteReader(bytes);
  const id = reader.u16();
  const flags = reader.u16();
  const questionCount = reader.u16();
  const answerCount = reader.u16();
  const authorityCount = reader.u16();
  const additionalCount = reader.u16();
  let offset = 12;
  const questions = [];
  for (let i = 0; i < questionCount; i += 1) {
    const nameResult = decodeDnsName(bytes, offset);
    offset = nameResult.nextOffset;
    const type = readU16(bytes, offset);
    const questionClass = readU16(bytes, offset + 2);
    offset += 4;
    questions.push({
      name: nameResult.name,
      type: dnsTypeName(type),
      typeCode: type,
      class: questionClass,
    });
  }
  const readSection = (count) => {
    const records = [];
    for (let i = 0; i < count; i += 1) {
      const result = readRecord(bytes, offset);
      records.push(result.record);
      offset = result.nextOffset;
    }
    return records;
  };
  const answers = readSection(answerCount);
  const authorities = readSection(authorityCount);
  const additionals = readSection(additionalCount);
  return {
    id,
    isResponse: (flags & 0x8000) !== 0,
    opcode: (flags >>> 11) & 0x0f,
    authoritative: (flags & 0x0400) !== 0,
    truncated: (flags & 0x0200) !== 0,
    recursionDesired: (flags & 0x0100) !== 0,
    recursionAvailable: (flags & 0x0080) !== 0,
    rcode: flags & 0x0f,
    questions,
    answers,
    authorities,
    additionals,
  };
}

export function buildDnsQuery({ id, name, type = "A", recursionDesired = true }) {
  return encodeDnsMessage({
    id,
    isResponse: false,
    recursionDesired,
    questions: [{ name: normalizeDnsName(name), type }],
  });
}

export class DnsZone {
  constructor(origin) {
    this.origin = normalizeDnsName(origin);
    this.records = [];
  }

  addRecord(record) {
    const name = record.name.includes(".")
      ? normalizeDnsName(record.name)
      : normalizeDnsName(`${record.name}.${this.origin}`);
    const stored = {
      name,
      type: dnsTypeName(dnsTypeCode(record.type)),
      ttl: record.ttl ?? 300,
      value: record.value,
      priority: record.priority,
      weight: record.weight,
      port: record.port,
      mname: record.mname,
      rname: record.rname,
      serial: record.serial,
      refresh: record.refresh,
      retry: record.retry,
      expire: record.expire,
      minimum: record.minimum,
    };
    this.records.push(stored);
    return stored;
  }

  addA(name, ip, ttl = 300) {
    return this.addRecord({ name, type: "A", value: ip, ttl });
  }

  addAAAA(name, ip, ttl = 300) {
    return this.addRecord({ name, type: "AAAA", value: ip, ttl });
  }

  addCname(name, target, ttl = 300) {
    return this.addRecord({ name, type: "CNAME", value: normalizeDnsName(target), ttl });
  }

  addTxt(name, text, ttl = 300) {
    return this.addRecord({ name, type: "TXT", value: text, ttl });
  }

  addMx(name, exchange, priority = 10, ttl = 300) {
    return this.addRecord({ name, type: "MX", value: normalizeDnsName(exchange), priority, ttl });
  }

  lookup(name, type) {
    const normalized = normalizeDnsName(name);
    const typeName = dnsTypeName(dnsTypeCode(type));
    return this.records.filter((record) => record.name === normalized && record.type === typeName);
  }

  hasName(name) {
    const normalized = normalizeDnsName(name);
    return this.records.some((record) => record.name === normalized);
  }

  isInZone(name) {
    const normalized = normalizeDnsName(name);
    return normalized === this.origin || normalized.endsWith(`.${this.origin}`);
  }
}

export class DnsServer {
  constructor(options = {}) {
    this.zones = [];
    this.recursionAvailable = options.recursionAvailable ?? true;
    this.stats = { queries: 0, nxdomain: 0, answers: 0, refused: 0, formerr: 0 };
    if (options.zone) {
      this.addZone(options.zone);
    }
  }

  addZone(zone) {
    this.zones.push(zone);
    return zone;
  }

  createZone(origin) {
    const zone = new DnsZone(origin);
    this.zones.push(zone);
    return zone;
  }

  findZone(name) {
    let best = null;
    for (const zone of this.zones) {
      if (zone.isInZone(name)) {
        if (!best || zone.origin.length > best.origin.length) {
          best = zone;
        }
      }
    }
    return best;
  }

  resolveInZone(zone, name, type, depth = 0) {
    const direct = zone.lookup(name, type);
    if (direct.length > 0) {
      return direct;
    }
    if (dnsTypeCode(type) !== DNS_TYPE_CNAME && depth < 8) {
      const cnames = zone.lookup(name, "CNAME");
      if (cnames.length > 0) {
        const target = cnames[0].value;
        const targetZone = this.findZone(target) ?? zone;
        const followed = this.resolveInZone(targetZone, target, type, depth + 1);
        return [...cnames, ...followed];
      }
    }
    return [];
  }

  handleQuery(queryBytes) {
    this.stats.queries += 1;
    let query;
    try {
      query = decodeDnsMessage(queryBytes);
    } catch {
      this.stats.formerr += 1;
      return encodeDnsMessage({ id: 0, isResponse: true, rcode: DNS_RCODE_FORMERR });
    }
    if (query.questions.length === 0) {
      this.stats.formerr += 1;
      return encodeDnsMessage({
        id: query.id,
        isResponse: true,
        rcode: DNS_RCODE_FORMERR,
        recursionDesired: query.recursionDesired,
        recursionAvailable: this.recursionAvailable,
      });
    }
    const question = query.questions[0];
    const zone = this.findZone(question.name);
    if (!zone) {
      this.stats.refused += 1;
      return encodeDnsMessage({
        id: query.id,
        isResponse: true,
        rcode: DNS_RCODE_REFUSED,
        recursionDesired: query.recursionDesired,
        recursionAvailable: this.recursionAvailable,
        questions: query.questions,
      });
    }
    const answers = this.resolveInZone(zone, question.name, question.type);
    let rcode = DNS_RCODE_NOERROR;
    if (answers.length === 0 && !zone.hasName(question.name)) {
      rcode = DNS_RCODE_NXDOMAIN;
      this.stats.nxdomain += 1;
    }
    this.stats.answers += answers.length;
    const authorities = [];
    if (answers.length === 0) {
      const soa = zone.lookup(zone.origin, "SOA");
      authorities.push(...soa);
    }
    return encodeDnsMessage({
      id: query.id,
      isResponse: true,
      authoritative: true,
      rcode,
      recursionDesired: query.recursionDesired,
      recursionAvailable: this.recursionAvailable,
      questions: query.questions,
      answers,
      authorities,
    });
  }
}

export class DnsCache {
  constructor(clock) {
    this.clock = clock;
    this.entries = new Map();
    this.stats = { hits: 0, misses: 0, stores: 0, expired: 0 };
  }

  key(name, type) {
    return `${normalizeDnsName(name)}|${dnsTypeName(dnsTypeCode(type))}`;
  }

  store(name, type, records) {
    if (records.length === 0) return;
    const ttlSeconds = Math.min(...records.map((record) => record.ttl ?? 300));
    const now = this.clock.now();
    this.entries.set(this.key(name, type), {
      records: records.map((record) => ({ ...record })),
      storedAt: now,
      expiresAt: now + ttlSeconds * 1000,
      ttlSeconds,
    });
    this.stats.stores += 1;
  }

  lookup(name, type) {
    const key = this.key(name, type);
    const entry = this.entries.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    const now = this.clock.now();
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      this.stats.expired += 1;
      this.stats.misses += 1;
      return null;
    }
    this.stats.hits += 1;
    const remainingTtl = Math.ceil((entry.expiresAt - now) / 1000);
    return entry.records.map((record) => ({ ...record, ttl: remainingTtl }));
  }

  flush() {
    const size = this.entries.size;
    this.entries.clear();
    return size;
  }

  size() {
    return this.entries.size;
  }
}

export class DnsResolver {
  constructor({ clock, transport, rng = null, timeoutMs = 2000, retries = 2 }) {
    this.clock = clock;
    this.transport = transport;
    this.rng = rng;
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.cache = new DnsCache(clock);
    this.nextId = rng ? rng.nextInt(0, 65535) : 1;
    this.pending = new Map();
    this.stats = { queries: 0, cacheHits: 0, timeouts: 0, errors: 0 };
  }

  allocateId() {
    const id = this.nextId;
    this.nextId = (this.nextId + 1) & 0xffff;
    return id;
  }

  resolve(name, type, callback) {
    const normalized = normalizeDnsName(name);
    const typeName = dnsTypeName(dnsTypeCode(type));
    const cached = this.cache.lookup(normalized, typeName);
    if (cached) {
      this.stats.cacheHits += 1;
      this.clock.schedule(0, () => callback(null, cached, { fromCache: true, rcode: 0 }));
      return;
    }
    let attempt = 0;
    const tryOnce = () => {
      const id = this.allocateId();
      const query = buildDnsQuery({ id, name: normalized, type: typeName });
      this.stats.queries += 1;
      let settled = false;
      const timerId = this.clock.schedule(this.timeoutMs, () => {
        if (settled) return;
        settled = true;
        this.stats.timeouts += 1;
        if (attempt < this.retries) {
          attempt += 1;
          tryOnce();
        } else {
          this.stats.errors += 1;
          callback(new Error(`DNS timeout resolving ${normalized}`), null, { fromCache: false });
        }
      });
      this.transport(query, (responseBytes) => {
        if (settled) return;
        let response;
        try {
          response = decodeDnsMessage(responseBytes);
        } catch (error) {
          settled = true;
          this.clock.cancel(timerId);
          this.stats.errors += 1;
          callback(error, null, { fromCache: false });
          return;
        }
        if (response.id !== id) {
          return;
        }
        settled = true;
        this.clock.cancel(timerId);
        if (response.rcode === DNS_RCODE_NXDOMAIN) {
          const error = new Error(`NXDOMAIN: ${normalized}`);
          error.code = "ENOTFOUND";
          error.rcode = response.rcode;
          callback(error, [], { fromCache: false, rcode: response.rcode });
          return;
        }
        if (response.rcode !== DNS_RCODE_NOERROR) {
          const error = new Error(`DNS error rcode=${response.rcode} for ${normalized}`);
          error.rcode = response.rcode;
          callback(error, null, { fromCache: false, rcode: response.rcode });
          return;
        }
        const relevant = response.answers.filter(
          (record) => record.type === typeName || record.type === "CNAME",
        );
        this.cache.store(normalized, typeName, relevant);
        callback(null, relevant, { fromCache: false, rcode: 0, response });
      });
    };
    tryOnce();
  }

  resolveA(name, callback) {
    this.resolve(name, "A", (error, records, meta) => {
      if (error) {
        callback(error, null, meta);
        return;
      }
      const addresses = records.filter((r) => r.type === "A").map((r) => r.value);
      callback(null, addresses, meta);
    });
  }
}

export function reverseDnsName(ip) {
  const parts = formatIpv4(ip).split(".").reverse();
  return `${parts.join(".")}.in-addr.arpa.`;
}
