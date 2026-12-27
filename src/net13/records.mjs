import {
  DnsFormatError, SVC_KEY_NAMES, SVC_PARAM_KEYS, assertUint, classCode, className, typeCode, typeName,
} from './constants.mjs';
import {
  formatIpv4, formatIpv6, normalizeName, parseIpv4, parseIpv6,
} from './names.mjs';
import {
  ByteReader, ByteWriter, base64ToBytes, bytesToBase64, bytesToHex, hexToBytes,
} from './wire.mjs';
export function makeRecord(name, type, rdata, ttl = 3600, cls = 'IN') {
  return {
    name: normalizeName(name),
    type: typeName(typeCode(type)),
    class: className(classCode(cls)),
    ttl,
    rdata,
  };
}
export function normalizeRecord(record, origin = '.') {
  if (!record || typeof record !== 'object') throw new DnsFormatError('record must be an object');
  return {
    name: normalizeName(record.name ?? '@', origin),
    type: typeName(typeCode(record.type)),
    class: className(classCode(record.class ?? 'IN')),
    ttl: record.ttl ?? 3600,
    rdata: record.rdata ?? {},
  };
}
function asBytes(value, encoding = 'hex') {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (value === undefined || value === null || value === '') return new Uint8Array(0);
  return encoding === 'base64' ? base64ToBytes(value) : hexToBytes(value);
}
export function encodeRdata(writer, type, rdata = {}) {
  const name = typeName(typeCode(type));
  switch (name) {
    case 'A':
      writer.bytes(parseIpv4(rdata.address));
      return writer;
    case 'AAAA':
      writer.bytes(parseIpv6(rdata.address));
      return writer;
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      writer.name(rdata.target);
      return writer;
    case 'MX':
      writer.u16(assertUint(rdata.preference ?? 10, 16, 'MX preference'));
      writer.name(rdata.exchange);
      return writer;
    case 'TXT':
    case 'SPF': {
      const strings = rdata.strings ?? [rdata.text ?? ''];
      for (const text of strings) writer.characterString(String(text));
      return writer;
    }
    case 'SRV':
      writer.u16(assertUint(rdata.priority ?? 0, 16, 'SRV priority'));
      writer.u16(assertUint(rdata.weight ?? 0, 16, 'SRV weight'));
      writer.u16(assertUint(rdata.port, 16, 'SRV port'));
      writer.name(rdata.target);
      return writer;
    case 'SOA':
      writer.name(rdata.mname);
      writer.name(rdata.rname);
      writer.u32(rdata.serial >>> 0);
      writer.u32((rdata.refresh ?? 7200) >>> 0);
      writer.u32((rdata.retry ?? 3600) >>> 0);
      writer.u32((rdata.expire ?? 1209600) >>> 0);
      writer.u32((rdata.minimum ?? 3600) >>> 0);
      return writer;
    case 'CAA': {
      writer.u8(assertUint(rdata.flags ?? 0, 8, 'CAA flags'));
      writer.characterString(String(rdata.tag));
      const value = new TextEncoder().encode(String(rdata.value ?? ''));
      writer.bytes(value);
      return writer;
    }
    case 'SVCB':
    case 'HTTPS':
      return encodeSvcb(writer, rdata);
    case 'DS':
    case 'CDS':
      writer.u16(assertUint(rdata.keyTag, 16, 'DS keyTag'));
      writer.u8(assertUint(rdata.algorithm, 8, 'DS algorithm'));
      writer.u8(assertUint(rdata.digestType, 8, 'DS digestType'));
      writer.bytes(asBytes(rdata.digest, 'hex'));
      return writer;
    case 'DNSKEY':
    case 'CDNSKEY':
      writer.u16(assertUint(rdata.flags ?? 256, 16, 'DNSKEY flags'));
      writer.u8(assertUint(rdata.protocol ?? 3, 8, 'DNSKEY protocol'));
      writer.u8(assertUint(rdata.algorithm, 8, 'DNSKEY algorithm'));
      writer.bytes(asBytes(rdata.publicKey, 'base64'));
      return writer;
    case 'RRSIG':
      writer.u16(typeCode(rdata.typeCovered));
      writer.u8(assertUint(rdata.algorithm, 8, 'RRSIG algorithm'));
      writer.u8(assertUint(rdata.labels, 8, 'RRSIG labels'));
      writer.u32((rdata.originalTtl ?? 3600) >>> 0);
      writer.u32(timestampToSerial(rdata.expiration));
      writer.u32(timestampToSerial(rdata.inception));
      writer.u16(assertUint(rdata.keyTag, 16, 'RRSIG keyTag'));
      writer.uncompressedName(rdata.signer);
      writer.bytes(asBytes(rdata.signature, 'base64'));
      return writer;
    case 'NSEC':
      writer.uncompressedName(rdata.nextDomain);
      writer.bytes(encodeTypeBitmap(rdata.types ?? []));
      return writer;
    case 'NSEC3':
      writer.u8(assertUint(rdata.hashAlgorithm ?? 1, 8, 'NSEC3 hashAlgorithm'));
      writer.u8(assertUint(rdata.flags ?? 0, 8, 'NSEC3 flags'));
      writer.u16(assertUint(rdata.iterations ?? 0, 16, 'NSEC3 iterations'));
      writeLengthPrefixed(writer, asBytes(rdata.salt, 'hex'));
      writeLengthPrefixed(writer, asBytes(rdata.nextHashedOwner, 'hex'));
      writer.bytes(encodeTypeBitmap(rdata.types ?? []));
      return writer;
    case 'NSEC3PARAM':
      writer.u8(assertUint(rdata.hashAlgorithm ?? 1, 8, 'NSEC3PARAM hashAlgorithm'));
      writer.u8(assertUint(rdata.flags ?? 0, 8, 'NSEC3PARAM flags'));
      writer.u16(assertUint(rdata.iterations ?? 0, 16, 'NSEC3PARAM iterations'));
      writeLengthPrefixed(writer, asBytes(rdata.salt, 'hex'));
      return writer;
    case 'TLSA':
    case 'SMIMEA':
      writer.u8(assertUint(rdata.usage ?? 3, 8, 'TLSA usage'));
      writer.u8(assertUint(rdata.selector ?? 1, 8, 'TLSA selector'));
      writer.u8(assertUint(rdata.matchingType ?? 1, 8, 'TLSA matchingType'));
      writer.bytes(asBytes(rdata.certificateData, 'hex'));
      return writer;
    case 'SSHFP':
      writer.u8(assertUint(rdata.algorithm, 8, 'SSHFP algorithm'));
      writer.u8(assertUint(rdata.fingerprintType, 8, 'SSHFP fingerprintType'));
      writer.bytes(asBytes(rdata.fingerprint, 'hex'));
      return writer;
    case 'NAPTR':
      writer.u16(assertUint(rdata.order ?? 0, 16, 'NAPTR order'));
      writer.u16(assertUint(rdata.preference ?? 0, 16, 'NAPTR preference'));
      writer.characterString(String(rdata.flags ?? ''));
      writer.characterString(String(rdata.services ?? ''));
      writer.characterString(String(rdata.regexp ?? ''));
      writer.name(rdata.replacement ?? '.');
      return writer;
    case 'HINFO':
      writer.characterString(String(rdata.cpu ?? ''));
      writer.characterString(String(rdata.os ?? ''));
      return writer;
    case 'MINFO':
    case 'RP':
      writer.name(rdata.rmailbx ?? rdata.mbox ?? '.');
      writer.name(rdata.emailbx ?? rdata.txt ?? '.');
      return writer;
    case 'URI':
      writer.u16(assertUint(rdata.priority ?? 10, 16, 'URI priority'));
      writer.u16(assertUint(rdata.weight ?? 1, 16, 'URI weight'));
      writer.bytes(new TextEncoder().encode(String(rdata.target ?? '')));
      return writer;
    case 'CERT':
      writer.u16(assertUint(rdata.certType ?? 1, 16, 'CERT type'));
      writer.u16(assertUint(rdata.keyTag ?? 0, 16, 'CERT keyTag'));
      writer.u8(assertUint(rdata.algorithm ?? 8, 8, 'CERT algorithm'));
      writer.bytes(asBytes(rdata.certificate, 'base64'));
      return writer;
    case 'OPENPGPKEY':
      writer.bytes(asBytes(rdata.publicKey, 'base64'));
      return writer;
    case 'CSYNC':
      writer.u32((rdata.serial ?? 0) >>> 0);
      writer.u16(assertUint(rdata.flags ?? 0, 16, 'CSYNC flags'));
      writer.bytes(encodeTypeBitmap(rdata.types ?? []));
      return writer;
    case 'ZONEMD':
      writer.u32((rdata.serial ?? 0) >>> 0);
      writer.u8(assertUint(rdata.scheme ?? 1, 8, 'ZONEMD scheme'));
      writer.u8(assertUint(rdata.hashAlgorithm ?? 1, 8, 'ZONEMD hashAlgorithm'));
      writer.bytes(asBytes(rdata.digest, 'hex'));
      return writer;
    default:
      writer.bytes(asBytes(rdata.raw ?? rdata.data, 'hex'));
      return writer;
  }
}
function writeLengthPrefixed(writer, bytes) {
  writer.u8(bytes.length);
  writer.bytes(bytes);
}
export function timestampToSerial(value) {
  if (typeof value === 'number') return value >>> 0;
  if (value instanceof Date) return Math.floor(value.getTime() / 1000) >>> 0;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) throw new DnsFormatError(`invalid DNSSEC timestamp ${value}`);
  return Math.floor(parsed / 1000) >>> 0;
}
export function serialToDate(serial) {
  return new Date((serial >>> 0) * 1000);
}
export function encodeTypeBitmap(types) {
  const windows = new Map();
  for (const type of types) {
    const code = typeCode(type);
    const window = code >> 8;
    const bit = code & 0xff;
    if (!windows.has(window)) windows.set(window, new Uint8Array(32));
    windows.get(window)[bit >> 3] |= 0x80 >> (bit & 7);
  }
  const writer = new ByteWriter();
  for (const window of [...windows.keys()].sort((a, b) => a - b)) {
    const bitmap = windows.get(window);
    let length = 32;
    while (length > 0 && bitmap[length - 1] === 0) length -= 1;
    if (length === 0) continue;
    writer.u8(window);
    writer.u8(length);
    writer.bytes(bitmap.subarray(0, length));
  }
  return writer.finish();
}
export function decodeTypeBitmap(reader) {
  const types = [];
  while (!reader.eof()) {
    const window = reader.u8();
    const length = reader.u8();
    if (length === 0 || length > 32) throw new DnsFormatError(`bad NSEC bitmap length ${length}`);
    const bitmap = reader.bytes(length);
    for (let byteIndex = 0; byteIndex < length; byteIndex += 1) {
      for (let bit = 0; bit < 8; bit += 1) {
        if (bitmap[byteIndex] & (0x80 >> bit)) {
          types.push(typeName((window << 8) + byteIndex * 8 + bit));
        }
      }
    }
  }
  return types;
}
function encodeSvcb(writer, rdata) {
  writer.u16(assertUint(rdata.priority ?? 1, 16, 'SVCB priority'));
  writer.uncompressedName(rdata.target ?? '.');
  const params = rdata.params ?? {};
  const entries = Object.entries(params)
    .map(([key, value]) => [typeof key === 'number' || /^\d+$/.test(key) ? Number(key) : SVC_PARAM_KEYS[key], key, value])
    .filter(([code]) => code !== undefined)
    .sort((a, b) => a[0] - b[0]);
  let previous = -1;
  for (const [code, key, value] of entries) {
    if (code <= previous) throw new DnsFormatError('SVCB params must be strictly increasing');
    previous = code;
    const encoded = encodeSvcParamValue(code, value);
    writer.u16(code);
    writer.u16(encoded.length);
    writer.bytes(encoded);
    void key;
  }
  return writer;
}
export function encodeSvcParamValue(code, value) {
  const writer = new ByteWriter();
  switch (code) {
    case SVC_PARAM_KEYS.mandatory:
      for (const key of value) writer.u16(SVC_PARAM_KEYS[key] ?? Number(key));
      return writer.finish();
    case SVC_PARAM_KEYS.alpn:
      for (const id of value) writer.characterString(String(id));
      return writer.finish();
    case SVC_PARAM_KEYS['no-default-alpn']:
    case SVC_PARAM_KEYS.ohttp:
      return new Uint8Array(0);
    case SVC_PARAM_KEYS.port:
      writer.u16(assertUint(value, 16, 'SVCB port'));
      return writer.finish();
    case SVC_PARAM_KEYS.ipv4hint:
      for (const address of value) writer.bytes(parseIpv4(address));
      return writer.finish();
    case SVC_PARAM_KEYS.ipv6hint:
      for (const address of value) writer.bytes(parseIpv6(address));
      return writer.finish();
    case SVC_PARAM_KEYS.ech:
      return asBytes(value, 'base64');
    case SVC_PARAM_KEYS.dohpath:
      return new TextEncoder().encode(String(value));
    case SVC_PARAM_KEYS['tls-supported-groups']:
      for (const group of value) writer.u16(assertUint(group, 16, 'tls group'));
      return writer.finish();
    default:
      return asBytes(value, 'hex');
  }
}
export function decodeSvcParamValue(code, bytes) {
  const reader = new ByteReader(bytes);
  switch (code) {
    case SVC_PARAM_KEYS.mandatory: {
      const keys = [];
      while (!reader.eof()) keys.push(SVC_KEY_NAMES[reader.u16()] ?? 'unknown');
      return keys;
    }
    case SVC_PARAM_KEYS.alpn: {
      const ids = [];
      while (!reader.eof()) ids.push(reader.characterString());
      return ids;
    }
    case SVC_PARAM_KEYS['no-default-alpn']:
    case SVC_PARAM_KEYS.ohttp:
      return true;
    case SVC_PARAM_KEYS.port:
      return reader.u16();
    case SVC_PARAM_KEYS.ipv4hint: {
      const hints = [];
      while (!reader.eof()) hints.push(formatIpv4(reader.bytes(4)));
      return hints;
    }
    case SVC_PARAM_KEYS.ipv6hint: {
      const hints = [];
      while (!reader.eof()) hints.push(formatIpv6(reader.bytes(16)));
      return hints;
    }
    case SVC_PARAM_KEYS.ech:
      return bytesToBase64(bytes);
    case SVC_PARAM_KEYS.dohpath:
      return new TextDecoder().decode(bytes);
    case SVC_PARAM_KEYS['tls-supported-groups']: {
      const groups = [];
      while (!reader.eof()) groups.push(reader.u16());
      return groups;
    }
    default:
      return bytesToHex(bytes);
  }
}
export function decodeRdata(reader, type, rdlength) {
  const name = typeName(typeCode(type));
  const start = reader.offset;
  const end = start + rdlength;
  const sub = new ByteReader(reader.data, start, end);
  let rdata;
  switch (name) {
    case 'A':
      rdata = { address: formatIpv4(sub.bytes(4)) };
      break;
    case 'AAAA':
      rdata = { address: formatIpv6(sub.bytes(16)) };
      break;
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      rdata = { target: sub.name() };
      break;
    case 'MX':
      rdata = { preference: sub.u16(), exchange: sub.name() };
      break;
    case 'TXT':
    case 'SPF': {
      const strings = [];
      while (!sub.eof()) strings.push(sub.characterString());
      rdata = { strings, text: strings.join('') };
      break;
    }
    case 'SRV':
      rdata = { priority: sub.u16(), weight: sub.u16(), port: sub.u16(), target: sub.name() };
      break;
    case 'SOA':
      rdata = {
        mname: sub.name(),
        rname: sub.name(),
        serial: sub.u32(),
        refresh: sub.u32(),
        retry: sub.u32(),
        expire: sub.u32(),
        minimum: sub.u32(),
      };
      break;
    case 'CAA': {
      const flags = sub.u8();
      const tag = sub.characterString();
      const value = new TextDecoder().decode(sub.bytes(sub.remaining()));
      rdata = { flags, critical: Boolean(flags & 0x80), tag, value };
      break;
    }
    case 'SVCB':
    case 'HTTPS': {
      const priority = sub.u16();
      const target = sub.name();
      const params = {};
      let previous = -1;
      while (!sub.eof()) {
        const code = sub.u16();
        const length = sub.u16();
        if (code <= previous) throw new DnsFormatError('SVCB params out of order');
        previous = code;
        const raw = sub.bytes(length);
        params[SVC_KEY_NAMES[code] ?? `key${code}`] = decodeSvcParamValue(code, raw);
      }
      rdata = { priority, target, params, aliasMode: priority === 0 };
      break;
    }
    case 'DS':
    case 'CDS':
      rdata = {
        keyTag: sub.u16(),
        algorithm: sub.u8(),
        digestType: sub.u8(),
        digest: bytesToHex(sub.bytes(sub.remaining())),
      };
      break;
    case 'DNSKEY':
    case 'CDNSKEY': {
      const flags = sub.u16();
      rdata = {
        flags,
        zoneKey: Boolean(flags & 0x0100),
        secureEntryPoint: Boolean(flags & 0x0001),
        revoked: Boolean(flags & 0x0080),
        protocol: sub.u8(),
        algorithm: sub.u8(),
        publicKey: bytesToBase64(sub.bytes(sub.remaining())),
      };
      break;
    }
    case 'RRSIG':
      rdata = {
        typeCovered: typeName(sub.u16()),
        algorithm: sub.u8(),
        labels: sub.u8(),
        originalTtl: sub.u32(),
        expiration: sub.u32(),
        inception: sub.u32(),
        keyTag: sub.u16(),
        signer: sub.name(),
        signature: bytesToBase64(sub.bytes(sub.remaining())),
      };
      break;
    case 'NSEC':
      rdata = { nextDomain: sub.name(), types: decodeTypeBitmap(sub) };
      break;
    case 'NSEC3': {
      const hashAlgorithm = sub.u8();
      const flags = sub.u8();
      const iterations = sub.u16();
      const salt = bytesToHex(sub.bytes(sub.u8()));
      const nextHashedOwner = bytesToHex(sub.bytes(sub.u8()));
      rdata = { hashAlgorithm, flags, iterations, salt, nextHashedOwner, types: decodeTypeBitmap(sub) };
      break;
    }
    case 'NSEC3PARAM': {
      const hashAlgorithm = sub.u8();
      const flags = sub.u8();
      const iterations = sub.u16();
      const salt = bytesToHex(sub.bytes(sub.u8()));
      rdata = { hashAlgorithm, flags, iterations, salt };
      break;
    }
    case 'TLSA':
    case 'SMIMEA':
      rdata = {
        usage: sub.u8(),
        selector: sub.u8(),
        matchingType: sub.u8(),
        certificateData: bytesToHex(sub.bytes(sub.remaining())),
      };
      break;
    case 'SSHFP':
      rdata = {
        algorithm: sub.u8(),
        fingerprintType: sub.u8(),
        fingerprint: bytesToHex(sub.bytes(sub.remaining())),
      };
      break;
    case 'NAPTR':
      rdata = {
        order: sub.u16(),
        preference: sub.u16(),
        flags: sub.characterString(),
        services: sub.characterString(),
        regexp: sub.characterString(),
        replacement: sub.name(),
      };
      break;
    case 'HINFO':
      rdata = { cpu: sub.characterString(), os: sub.characterString() };
      break;
    case 'MINFO':
    case 'RP':
      rdata = { rmailbx: sub.name(), emailbx: sub.name() };
      break;
    case 'URI':
      rdata = {
        priority: sub.u16(),
        weight: sub.u16(),
        target: new TextDecoder().decode(sub.bytes(sub.remaining())),
      };
      break;
    case 'CERT':
      rdata = {
        certType: sub.u16(),
        keyTag: sub.u16(),
        algorithm: sub.u8(),
        certificate: bytesToBase64(sub.bytes(sub.remaining())),
      };
      break;
    case 'OPENPGPKEY':
      rdata = { publicKey: bytesToBase64(sub.bytes(sub.remaining())) };
      break;
    case 'CSYNC':
      rdata = { serial: sub.u32(), flags: sub.u16(), types: decodeTypeBitmap(sub) };
      break;
    case 'ZONEMD':
      rdata = {
        serial: sub.u32(),
        scheme: sub.u8(),
        hashAlgorithm: sub.u8(),
        digest: bytesToHex(sub.bytes(sub.remaining())),
      };
      break;
    default:
      rdata = { raw: bytesToHex(sub.bytes(sub.remaining())) };
      break;
  }
  reader.offset = end;
  return rdata;
}
export function encodeRecord(writer, record) {
  const normalized = normalizeRecord(record);
  writer.name(normalized.name);
  writer.u16(typeCode(normalized.type));
  writer.u16(classCode(normalized.class));
  writer.u32((normalized.ttl ?? 3600) >>> 0);
  const lengthAt = writer.reserveU16();
  const start = writer.offset;
  encodeRdata(writer, normalized.type, normalized.rdata);
  writer.patchU16(lengthAt, writer.offset - start);
  return writer;
}
export function decodeRecord(reader) {
  const name = reader.name();
  const type = typeName(reader.u16());
  const cls = className(reader.u16());
  const ttl = reader.u32();
  const rdlength = reader.u16();
  if (reader.remaining() < rdlength) throw new DnsFormatError('truncated rdata');
  const rdata = decodeRdata(reader, type, rdlength);
  return { name, type, class: cls, ttl, rdata };
}
export function rdataEquals(a, b) {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  if (typeof value === 'string' && value.endsWith('.')) return value.toLowerCase();
  return value;
}
export function recordKey(record) {
  const normalized = normalizeRecord(record);
  return `${normalized.name.toLowerCase()}|${normalized.class}|${normalized.type}`;
}
export function compareRecords(a, b) {
  const left = normalizeRecord(a);
  const right = normalizeRecord(b);
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  if (left.type !== right.type) return typeCode(left.type) - typeCode(right.type);
  const leftData = JSON.stringify(sortKeys(left.rdata));
  const rightData = JSON.stringify(sortKeys(right.rdata));
  return leftData < rightData ? -1 : leftData > rightData ? 1 : 0;
}
export function dedupeRecords(records) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const normalized = normalizeRecord(record);
    const key = `${recordKey(normalized)}|${JSON.stringify(sortKeys(normalized.rdata))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}
export function cloneRecord(record) {
  return JSON.parse(JSON.stringify(normalizeRecord(record)));
}
