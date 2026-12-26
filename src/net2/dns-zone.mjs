import { DnsError } from './errors.mjs';
import { DNS_CLASS, DNS_TYPE, classToName, typeToName } from './dns-constants.mjs';
import { isSubdomain, normalizeName, parentName, relativeName } from './dns-name.mjs';
import { formatRecord, normalizeRecord, recordsEqual } from './dns-record.mjs';

const TTL_UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

export function parseTtl(value) {
  if (typeof value === 'number') {
    return value;
  }
  const text = String(value).trim().toLowerCase();
  if (/^\d+$/.test(text)) {
    return Number(text);
  }
  const pattern = /(\d+)([smhdw])/g;
  let total = 0;
  let consumed = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    total += Number(match[1]) * TTL_UNITS[match[2]];
    consumed += match[0].length;
  }
  if (consumed !== text.length || total === 0) {
    throw new DnsError(`invalid TTL value: ${value}`);
  }
  return total;
}

function stripComment(line) {
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === ';' && !inQuotes) {
      return line.slice(0, i);
    }
  }
  return line;
}

export function tokenizeZoneLine(line) {
  const tokens = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;
  let hasCurrent = false;
  for (const char of line) {
    if (escaped) {
      current += char;
      escaped = false;
      hasCurrent = true;
      continue;
    }
    if (char === '\\' && inQuotes) {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      hasCurrent = true;
      continue;
    }
    if (!inQuotes && (char === ' ' || char === '\t' || char === '(' || char === ')')) {
      if (hasCurrent || current.length > 0) {
        tokens.push(current);
        current = '';
        hasCurrent = false;
      }
      continue;
    }
    current += char;
    hasCurrent = true;
  }
  if (inQuotes) {
    throw new DnsError(`unterminated quoted string in zone line: ${line}`);
  }
  if (hasCurrent || current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function logicalLines(text) {
  const physical = String(text).split(/\r?\n/);
  const lines = [];
  let buffer = null;
  let depth = 0;
  let startLine = 0;
  physical.forEach((raw, index) => {
    const withoutComment = stripComment(raw);
    const opens = (withoutComment.match(/\(/g) ?? []).length;
    const closes = (withoutComment.match(/\)/g) ?? []).length;
    if (buffer === null) {
      buffer = withoutComment;
      startLine = index + 1;
      depth = opens - closes;
    } else {
      buffer += ` ${withoutComment.trim()}`;
      depth += opens - closes;
    }
    if (depth <= 0) {
      lines.push({ text: buffer, line: startLine, indented: /^\s/.test(raw) && buffer.trim() === withoutComment.trim() ? /^\s/.test(raw) : /^\s/.test(physical[startLine - 1]) });
      buffer = null;
      depth = 0;
    }
  });
  if (buffer !== null) {
    throw new DnsError(`unbalanced parentheses starting at zone line ${startLine}`);
  }
  return lines;
}

function isTtlToken(token) {
  return /^\d+$/.test(token) || /^(\d+[smhdwSMHDW])+$/.test(token);
}

function parseRdata(type, tokens, origin, line) {
  const need = (count) => {
    if (tokens.length < count) {
      throw new DnsError(`zone line ${line}: ${type} needs ${count} rdata fields, got ${tokens.length}`);
    }
  };
  switch (type) {
    case 'A':
    case 'AAAA':
      need(1);
      return { address: tokens[0] };
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      need(1);
      return { target: normalizeName(tokens[0], origin) };
    case 'MX':
      need(2);
      return { preference: Number(tokens[0]), exchange: normalizeName(tokens[1], origin) };
    case 'TXT':
      need(1);
      return { strings: tokens };
    case 'SRV':
      need(4);
      return {
        priority: Number(tokens[0]),
        weight: Number(tokens[1]),
        port: Number(tokens[2]),
        target: tokens[3] === '.' ? '.' : normalizeName(tokens[3], origin),
      };
    case 'SOA':
      need(7);
      return {
        mname: normalizeName(tokens[0], origin),
        rname: normalizeName(tokens[1], origin),
        serial: Number(tokens[2]),
        refresh: parseTtl(tokens[3]),
        retry: parseTtl(tokens[4]),
        expire: parseTtl(tokens[5]),
        minimum: parseTtl(tokens[6]),
      };
    case 'CAA':
      need(3);
      return { flags: Number(tokens[0]), tag: tokens[1], value: tokens.slice(2).join(' ') };
    default: {
      if (tokens[0] === '\\#') {
        const hex = tokens.slice(2).join('');
        return { raw: Buffer.from(hex, 'hex') };
      }
      throw new DnsError(`zone line ${line}: unsupported record type ${type} in zone file`);
    }
  }
}

export function parseZone(text, options = {}) {
  let origin = options.origin ? normalizeName(options.origin) : null;
  let defaultTtl = options.defaultTtl ?? 3600;
  let lastName = origin;
  let lastTtl = null;
  const records = [];
  for (const { text: rawLine, line, indented } of logicalLines(text)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') {
      continue;
    }
    const tokens = tokenizeZoneLine(trimmed);
    if (tokens.length === 0) {
      continue;
    }
    const first = tokens[0].toUpperCase();
    if (first === '$ORIGIN') {
      if (!tokens[1]) {
        throw new DnsError(`zone line ${line}: $ORIGIN needs a name`);
      }
      origin = normalizeName(tokens[1], origin);
      lastName = origin;
      continue;
    }
    if (first === '$TTL') {
      if (!tokens[1]) {
        throw new DnsError(`zone line ${line}: $TTL needs a value`);
      }
      defaultTtl = parseTtl(tokens[1]);
      continue;
    }
    if (first.startsWith('$')) {
      throw new DnsError(`zone line ${line}: unsupported directive ${tokens[0]}`);
    }
    if (!origin) {
      throw new DnsError(`zone line ${line}: no origin known; pass options.origin or $ORIGIN`);
    }
    let index = 0;
    let name;
    if (indented) {
      if (!lastName) {
        throw new DnsError(`zone line ${line}: omitted owner name with no previous record`);
      }
      name = lastName;
    } else if (
      Object.hasOwn(DNS_TYPE, first) ||
      Object.hasOwn(DNS_CLASS, first) ||
      isTtlToken(tokens[0])
    ) {
      if (!lastName) {
        throw new DnsError(`zone line ${line}: omitted owner name with no previous record`);
      }
      name = lastName;
    } else {
      name = normalizeName(tokens[0], origin);
      index = 1;
      lastName = name;
    }
    let ttl = null;
    let cls = 'IN';
    let type = null;
    while (index < tokens.length) {
      const token = tokens[index];
      const upper = token.toUpperCase();
      if (type === null && Object.hasOwn(DNS_TYPE, upper)) {
        type = upper;
        index += 1;
        break;
      }
      if (Object.hasOwn(DNS_CLASS, upper) && upper !== 'ANY') {
        cls = upper;
        index += 1;
        continue;
      }
      if (isTtlToken(token)) {
        ttl = parseTtl(token);
        index += 1;
        continue;
      }
      throw new DnsError(`zone line ${line}: unexpected token "${token}" before record type`);
    }
    if (type === null) {
      throw new DnsError(`zone line ${line}: missing record type`);
    }
    const rdataTokens = tokens.slice(index);
    const data = parseRdata(type, rdataTokens, origin, line);
    const effectiveTtl = ttl ?? lastTtl ?? defaultTtl;
    if (ttl !== null) {
      lastTtl = ttl;
    }
    try {
      records.push(normalizeRecord({ name, type, class: cls, ttl: effectiveTtl, data }));
    } catch (error) {
      throw new DnsError(`zone line ${line}: ${error.message}`);
    }
  }
  const zone = new Zone(origin ?? '.', records, { defaultTtl });
  return { origin: zone.origin, defaultTtl, records: zone.allRecords(), soa: zone.soa(), zone };
}

export class Zone {
  constructor(origin, records = [], options = {}) {
    this.origin = normalizeName(origin);
    this.defaultTtl = options.defaultTtl ?? 3600;
    this.byName = new Map();
    for (const record of records) {
      this.add(record);
    }
  }

  static fromText(text, options = {}) {
    return parseZone(text, options).zone;
  }

  add(record) {
    const normalized = normalizeRecord(record, { ttl: this.defaultTtl });
    if (!isSubdomain(normalized.name, this.origin)) {
      throw new DnsError(`record ${normalized.name} is outside zone ${this.origin}`);
    }
    if (!this.byName.has(normalized.name)) {
      this.byName.set(normalized.name, []);
    }
    const existing = this.byName.get(normalized.name);
    if (normalized.type === 'CNAME') {
      const conflict = existing.find((entry) => entry.type !== 'CNAME');
      if (conflict) {
        throw new DnsError(`CNAME at ${normalized.name} conflicts with ${conflict.type}`);
      }
      const duplicate = existing.find((entry) => entry.type === 'CNAME');
      if (duplicate && !recordsEqual(duplicate, normalized)) {
        throw new DnsError(`multiple CNAME records at ${normalized.name}`);
      }
    } else if (existing.some((entry) => entry.type === 'CNAME')) {
      throw new DnsError(`${normalized.type} at ${normalized.name} conflicts with existing CNAME`);
    }
    if (!existing.some((entry) => recordsEqual(entry, normalized))) {
      existing.push(normalized);
    }
    return normalized;
  }

  remove(name, type = null) {
    const fqdn = normalizeName(name, this.origin);
    if (!this.byName.has(fqdn)) {
      return 0;
    }
    if (type === null) {
      const count = this.byName.get(fqdn).length;
      this.byName.delete(fqdn);
      return count;
    }
    const typeName = typeToName(type);
    const before = this.byName.get(fqdn).length;
    const kept = this.byName.get(fqdn).filter((record) => record.type !== typeName);
    if (kept.length === 0) {
      this.byName.delete(fqdn);
    } else {
      this.byName.set(fqdn, kept);
    }
    return before - kept.length;
  }

  recordsAt(name) {
    const fqdn = normalizeName(name);
    return [...(this.byName.get(fqdn) ?? [])];
  }

  hasName(name) {
    return this.byName.has(normalizeName(name));
  }

  lookup(name, type = 'ANY', cls = 'IN') {
    const fqdn = normalizeName(name);
    const typeName = typeToName(type);
    const className = classToName(cls);
    return this.recordsAt(fqdn).filter((record) => {
      const typeMatches = typeName === 'ANY' || record.type === typeName;
      const classMatches = className === 'ANY' || record.class === className;
      return typeMatches && classMatches;
    });
  }

  soa() {
    return this.lookup(this.origin, 'SOA')[0] ?? null;
  }

  nameservers() {
    return this.lookup(this.origin, 'NS');
  }

  allRecords() {
    const records = [];
    for (const name of [...this.byName.keys()].sort()) {
      const sorted = [...this.byName.get(name)].sort((a, b) => a.type.localeCompare(b.type));
      records.push(...sorted);
    }
    return records;
  }

  names() {
    return [...this.byName.keys()].sort();
  }

  closestEncloser(name) {
    let current = normalizeName(name);
    while (current && isSubdomain(current, this.origin)) {
      if (this.hasName(current)) {
        return current;
      }
      if (current === this.origin) {
        return null;
      }
      current = parentName(current);
    }
    return null;
  }

  wildcardFor(name) {
    const fqdn = normalizeName(name);
    if (this.hasName(fqdn)) {
      return null;
    }
    let current = parentName(fqdn);
    while (current && isSubdomain(current, this.origin)) {
      const wildcard = current === '.' ? '*.'.replace('*.', '*.') : `*.${current}`;
      if (this.hasName(wildcard)) {
        return wildcard;
      }
      if (current === this.origin) {
        break;
      }
      current = parentName(current);
    }
    return null;
  }

  delegationFor(name) {
    const fqdn = normalizeName(name);
    let current = fqdn;
    while (current && current !== this.origin && isSubdomain(current, this.origin)) {
      const ns = this.lookup(current, 'NS');
      if (ns.length > 0) {
        return { name: current, records: ns };
      }
      current = parentName(current);
    }
    return null;
  }

  exists(name) {
    const fqdn = normalizeName(name);
    if (this.hasName(fqdn)) {
      return true;
    }
    for (const existing of this.byName.keys()) {
      if (isSubdomain(existing, fqdn) && existing !== fqdn) {
        return true;
      }
    }
    return false;
  }

  toText() {
    const lines = [`$ORIGIN ${this.origin}`, `$TTL ${this.defaultTtl}`];
    for (const record of this.allRecords()) {
      lines.push(formatRecord(record, this.origin));
    }
    return `${lines.join('\n')}\n`;
  }
}

export function formatZone(zoneOrRecords, origin = null) {
  if (zoneOrRecords instanceof Zone) {
    return zoneOrRecords.toText();
  }
  const lines = [];
  if (origin) {
    lines.push(`$ORIGIN ${normalizeName(origin)}`);
  }
  for (const record of zoneOrRecords) {
    lines.push(formatRecord(record, origin));
  }
  return `${lines.join('\n')}\n`;
}
