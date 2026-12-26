import { DnsError, DnsFormatError } from './errors.mjs';
import {
  DNS_DEFAULT_TTL,
  DNS_MAX_TTL,
  DNS_TYPE,
  classToName,
  classToNumber,
  typeToName,
  typeToNumber,
} from './dns-constants.mjs';
import { DnsReader, normalizeName } from './dns-name.mjs';
import { formatIPv4, formatIPv6, parseIPv4, parseIPv6 } from './dns-ip.mjs';

export function normalizeTtl(ttl, fallback = DNS_DEFAULT_TTL) {
  const value = ttl === undefined || ttl === null ? fallback : ttl;
  if (!Number.isInteger(value) || value < 0 || value > DNS_MAX_TTL) {
    throw new DnsError(`invalid TTL: ${ttl}`);
  }
  return value;
}

function requireField(data, field, typeName) {
  if (data === null || typeof data !== 'object' || data[field] === undefined) {
    throw new DnsError(`${typeName} record data needs field "${field}"`);
  }
  return data[field];
}

function requireUint16(value, field, typeName) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new DnsError(`${typeName}.${field} must be a u16, got ${value}`);
  }
  return value;
}

function requireUint32(value, field, typeName) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new DnsError(`${typeName}.${field} must be a u32, got ${value}`);
  }
  return value;
}

export function normalizeRecordData(type, data) {
  const typeNumber = typeToNumber(type);
  const typeName = typeToName(typeNumber);
  switch (typeNumber) {
    case DNS_TYPE.A: {
      const address = typeof data === 'string' ? data : requireField(data, 'address', typeName);
      return { address: formatIPv4(parseIPv4(address)) };
    }
    case DNS_TYPE.AAAA: {
      const address = typeof data === 'string' ? data : requireField(data, 'address', typeName);
      return { address: formatIPv6(parseIPv6(address)) };
    }
    case DNS_TYPE.CNAME:
    case DNS_TYPE.NS:
    case DNS_TYPE.PTR:
    case DNS_TYPE.DNAME: {
      const target = typeof data === 'string' ? data : requireField(data, 'target', typeName);
      return { target: normalizeName(target) };
    }
    case DNS_TYPE.MX: {
      if (typeof data === 'string') {
        throw new DnsError('MX record data needs { preference, exchange }');
      }
      return {
        preference: requireUint16(requireField(data, 'preference', typeName), 'preference', typeName),
        exchange: normalizeName(requireField(data, 'exchange', typeName)),
      };
    }
    case DNS_TYPE.TXT: {
      let strings;
      if (typeof data === 'string') {
        strings = [data];
      } else if (Array.isArray(data)) {
        strings = data;
      } else {
        strings = requireField(data, 'strings', typeName);
      }
      if (!Array.isArray(strings) || strings.length === 0) {
        throw new DnsError('TXT record needs at least one string');
      }
      const normalized = strings.map((entry) => {
        const text = String(entry);
        if (Buffer.byteLength(text, 'utf8') > 255) {
          throw new DnsError('TXT character-string exceeds 255 bytes; split it');
        }
        return text;
      });
      return { strings: normalized };
    }
    case DNS_TYPE.SRV: {
      if (typeof data === 'string') {
        throw new DnsError('SRV record data needs { priority, weight, port, target }');
      }
      return {
        priority: requireUint16(requireField(data, 'priority', typeName), 'priority', typeName),
        weight: requireUint16(requireField(data, 'weight', typeName), 'weight', typeName),
        port: requireUint16(requireField(data, 'port', typeName), 'port', typeName),
        target: normalizeName(requireField(data, 'target', typeName)),
      };
    }
    case DNS_TYPE.SOA: {
      if (typeof data === 'string') {
        throw new DnsError('SOA record data needs mname/rname/serial/...');
      }
      return {
        mname: normalizeName(requireField(data, 'mname', typeName)),
        rname: normalizeName(requireField(data, 'rname', typeName)),
        serial: requireUint32(requireField(data, 'serial', typeName), 'serial', typeName),
        refresh: requireUint32(data.refresh ?? 7200, 'refresh', typeName),
        retry: requireUint32(data.retry ?? 3600, 'retry', typeName),
        expire: requireUint32(data.expire ?? 1209600, 'expire', typeName),
        minimum: requireUint32(data.minimum ?? 3600, 'minimum', typeName),
      };
    }
    case DNS_TYPE.CAA: {
      if (typeof data === 'string') {
        throw new DnsError('CAA record data needs { flags, tag, value }');
      }
      const tag = String(requireField(data, 'tag', typeName));
      if (!/^[A-Za-z0-9]+$/.test(tag) || tag.length > 255) {
        throw new DnsError(`invalid CAA tag: ${tag}`);
      }
      return {
        flags: requireUint16(data.flags ?? 0, 'flags', typeName) & 0xff,
        tag,
        value: String(requireField(data, 'value', typeName)),
      };
    }
    default: {
      if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
        return { raw: Buffer.from(data) };
      }
      if (data && typeof data === 'object' && data.raw !== undefined) {
        const raw = Buffer.isBuffer(data.raw) ? data.raw : Buffer.from(data.raw, 'hex');
        return { raw: Buffer.from(raw) };
      }
      if (typeof data === 'string') {
        const hex = data.replace(/\s+/g, '');
        if (!/^([0-9a-fA-F]{2})*$/.test(hex)) {
          throw new DnsError(`${typeName} raw data must be even-length hex`);
        }
        return { raw: Buffer.from(hex, 'hex') };
      }
      throw new DnsError(`unsupported data for ${typeName} record`);
    }
  }
}

export function normalizeRecord(record, defaults = {}) {
  if (!record || typeof record !== 'object') {
    throw new DnsError('DNS record must be an object');
  }
  const typeNumber = typeToNumber(record.type);
  const name = normalizeName(record.name ?? defaults.name ?? '.');
  return {
    name,
    type: typeToName(typeNumber),
    class: classToName(record.class ?? defaults.class ?? 'IN'),
    ttl: normalizeTtl(record.ttl, defaults.ttl ?? DNS_DEFAULT_TTL),
    data: normalizeRecordData(typeNumber, record.data),
  };
}

export function writeRdata(writer, record, compressor) {
  const normalized = normalizeRecord(record);
  const typeNumber = typeToNumber(normalized.type);
  const data = normalized.data;
  switch (typeNumber) {
    case DNS_TYPE.A:
      writer.raw(parseIPv4(data.address));
      break;
    case DNS_TYPE.AAAA:
      writer.raw(parseIPv6(data.address));
      break;
    case DNS_TYPE.CNAME:
    case DNS_TYPE.NS:
    case DNS_TYPE.PTR:
      compressor.write(writer, data.target);
      break;
    case DNS_TYPE.DNAME:
      compressor.write(writer, data.target);
      break;
    case DNS_TYPE.MX:
      writer.u16(data.preference);
      compressor.write(writer, data.exchange);
      break;
    case DNS_TYPE.TXT:
      for (const text of data.strings) {
        const bytes = Buffer.from(text, 'utf8');
        writer.u8(bytes.length);
        writer.raw(bytes);
      }
      break;
    case DNS_TYPE.SRV:
      writer.u16(data.priority);
      writer.u16(data.weight);
      writer.u16(data.port);
      compressor.write(writer, data.target);
      break;
    case DNS_TYPE.SOA:
      compressor.write(writer, data.mname);
      compressor.write(writer, data.rname);
      writer.u32(data.serial);
      writer.u32(data.refresh);
      writer.u32(data.retry);
      writer.u32(data.expire);
      writer.u32(data.minimum);
      break;
    case DNS_TYPE.CAA: {
      writer.u8(data.flags);
      const tag = Buffer.from(data.tag, 'ascii');
      writer.u8(tag.length);
      writer.raw(tag);
      writer.raw(Buffer.from(data.value, 'utf8'));
      break;
    }
    default:
      writer.raw(data.raw);
      break;
  }
  return writer;
}

export function readRdata(buffer, offset, rdlength, type) {
  const typeNumber = typeToNumber(type);
  const end = offset + rdlength;
  if (end > buffer.length) {
    throw new DnsFormatError('RDATA runs past end of message');
  }
  const reader = new DnsReader(buffer, offset);
  let data;
  switch (typeNumber) {
    case DNS_TYPE.A:
      if (rdlength !== 4) {
        throw new DnsFormatError(`A record RDATA must be 4 bytes, got ${rdlength}`);
      }
      data = { address: formatIPv4(reader.bytes(4)) };
      break;
    case DNS_TYPE.AAAA:
      if (rdlength !== 16) {
        throw new DnsFormatError(`AAAA record RDATA must be 16 bytes, got ${rdlength}`);
      }
      data = { address: formatIPv6(reader.bytes(16)) };
      break;
    case DNS_TYPE.CNAME:
    case DNS_TYPE.NS:
    case DNS_TYPE.PTR:
    case DNS_TYPE.DNAME:
      data = { target: reader.name() };
      break;
    case DNS_TYPE.MX: {
      const preference = reader.u16();
      const exchange = reader.name();
      data = { preference, exchange };
      break;
    }
    case DNS_TYPE.TXT: {
      const strings = [];
      while (reader.offset < end) {
        const length = reader.u8();
        if (reader.offset + length > end) {
          throw new DnsFormatError('TXT character-string overruns RDATA');
        }
        strings.push(reader.bytes(length).toString('utf8'));
      }
      if (strings.length === 0) {
        throw new DnsFormatError('TXT record with empty RDATA');
      }
      data = { strings };
      break;
    }
    case DNS_TYPE.SRV: {
      const priority = reader.u16();
      const weight = reader.u16();
      const port = reader.u16();
      const target = reader.name();
      data = { priority, weight, port, target };
      break;
    }
    case DNS_TYPE.SOA: {
      const mname = reader.name();
      const rname = reader.name();
      data = {
        mname,
        rname,
        serial: reader.u32(),
        refresh: reader.u32(),
        retry: reader.u32(),
        expire: reader.u32(),
        minimum: reader.u32(),
      };
      break;
    }
    case DNS_TYPE.CAA: {
      const flags = reader.u8();
      const tagLength = reader.u8();
      if (reader.offset + tagLength > end) {
        throw new DnsFormatError('CAA tag overruns RDATA');
      }
      const tag = reader.bytes(tagLength).toString('ascii');
      const value = reader.bytes(end - reader.offset).toString('utf8');
      data = { flags, tag, value };
      break;
    }
    default:
      data = { raw: reader.bytes(rdlength) };
      break;
  }
  return { data, nextOffset: end };
}

export function writeRecord(writer, record, compressor) {
  const normalized = normalizeRecord(record);
  compressor.write(writer, normalized.name);
  writer.u16(typeToNumber(normalized.type));
  writer.u16(classToNumber(normalized.class));
  writer.u32(normalized.ttl);
  const lengthOffset = writer.reserveU16();
  const rdataStart = writer.length;
  writeRdata(writer, normalized, compressor);
  const rdlength = writer.length - rdataStart;
  writer.patchU16(lengthOffset, rdlength);
  return writer;
}

export function readRecord(buffer, offset) {
  const reader = new DnsReader(buffer, offset);
  const name = reader.name();
  const typeNumber = reader.u16();
  const classNumber = reader.u16();
  const ttl = reader.u32();
  const rdlength = reader.u16();
  const rdataOffset = reader.offset;
  if (typeNumber === DNS_TYPE.OPT) {
    const raw = reader.bytes(rdlength);
    return {
      record: {
        name,
        type: 'OPT',
        class: classNumber,
        ttl,
        data: { raw, udpPayloadSize: classNumber, extendedRcode: ttl >>> 24 },
      },
      nextOffset: reader.offset,
    };
  }
  const { data, nextOffset } = readRdata(buffer, rdataOffset, rdlength, typeNumber);
  return {
    record: {
      name,
      type: typeToName(typeNumber),
      class: classToName(classNumber),
      ttl: Math.min(ttl, DNS_MAX_TTL),
      data,
    },
    nextOffset,
  };
}

export function recordKey(record) {
  const normalized = normalizeRecord(record);
  return `${normalized.name}|${normalized.type}|${normalized.class}`;
}

export function rdataKey(record) {
  const normalized = normalizeRecord(record);
  const data = normalized.data;
  switch (normalized.type) {
    case 'A':
    case 'AAAA':
      return data.address;
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      return data.target;
    case 'MX':
      return `${data.preference} ${data.exchange}`;
    case 'TXT':
      return data.strings.join('\u0000');
    case 'SRV':
      return `${data.priority} ${data.weight} ${data.port} ${data.target}`;
    case 'SOA':
      return [
        data.mname,
        data.rname,
        data.serial,
        data.refresh,
        data.retry,
        data.expire,
        data.minimum,
      ].join(' ');
    case 'CAA':
      return `${data.flags} ${data.tag} ${data.value}`;
    default:
      return data.raw.toString('hex');
  }
}

export function recordsEqual(a, b) {
  return recordKey(a) === recordKey(b) && rdataKey(a) === rdataKey(b);
}

export function cloneRecord(record, ttlOverride = null) {
  const normalized = normalizeRecord(record);
  const data = { ...normalized.data };
  if (Buffer.isBuffer(data.raw)) {
    data.raw = Buffer.from(data.raw);
  }
  if (Array.isArray(data.strings)) {
    data.strings = [...data.strings];
  }
  return {
    ...normalized,
    ttl: ttlOverride === null ? normalized.ttl : normalizeTtl(ttlOverride),
    data,
  };
}

export function formatRdata(record) {
  const normalized = normalizeRecord(record);
  const data = normalized.data;
  switch (normalized.type) {
    case 'A':
    case 'AAAA':
      return data.address;
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      return data.target;
    case 'MX':
      return `${data.preference} ${data.exchange}`;
    case 'TXT':
      return data.strings.map((text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' ');
    case 'SRV':
      return `${data.priority} ${data.weight} ${data.port} ${data.target}`;
    case 'SOA':
      return `${data.mname} ${data.rname} ( ${data.serial} ${data.refresh} ${data.retry} ${data.expire} ${data.minimum} )`;
    case 'CAA':
      return `${data.flags} ${data.tag} "${data.value}"`;
    default:
      return `\\# ${data.raw.length} ${data.raw.toString('hex').toUpperCase()}`;
  }
}

export function formatRecord(record, origin = null) {
  const normalized = normalizeRecord(record);
  let name = normalized.name;
  if (origin) {
    const base = normalizeName(origin);
    if (name === base) {
      name = '@';
    } else if (base !== '.' && name.endsWith(`.${base}`)) {
      name = name.slice(0, -(base.length + 1));
    }
  }
  const parts = [name, String(normalized.ttl), normalized.class, normalized.type, formatRdata(normalized)];
  return parts.join('\t');
}
