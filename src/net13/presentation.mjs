import { CLASS_CODES, DnsFormatError, TYPE_CODES } from './constants.mjs';
import { normalizeName, presentationName, relativeName } from './names.mjs';
import { normalizeRecord } from './records.mjs';
export function parseTtl(text) {
  const value = String(text).trim().toLowerCase();
  if (/^\d+$/.test(value)) return Number(value);
  const units = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  let total = 0;
  let consumed = '';
  for (const match of value.matchAll(/(\d+)([smhdw])/g)) {
    total += Number(match[1]) * units[match[2]];
    consumed += match[0];
  }
  if (consumed !== value || total === 0) throw new DnsFormatError(`invalid TTL ${text}`);
  return total;
}
export function formatTtl(seconds) {
  if (seconds % 604800 === 0 && seconds > 0) return `${seconds / 604800}w`;
  if (seconds % 86400 === 0 && seconds > 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0 && seconds > 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0 && seconds > 0) return `${seconds / 60}m`;
  return String(seconds);
}
function tokenizeZoneLine(line) {
  const tokens = [];
  let current = '';
  let inQuote = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && !inQuote) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (!inQuote && ch === ';') break;
    if (!inQuote && /\s/.test(ch)) {
      if (current !== '') tokens.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current !== '') tokens.push(current);
  return tokens;
}
function logicalLines(text) {
  const physical = String(text).split(/\r?\n/);
  const logical = [];
  let buffer = null;
  let depth = 0;
  for (const line of physical) {
    const withoutComment = stripComment(line);
    if (buffer === null) {
      buffer = withoutComment;
    } else {
      buffer += ` ${withoutComment.trim()}`;
    }
    depth += countChar(withoutComment, '(') - countChar(withoutComment, ')');
    if (depth <= 0) {
      logical.push(buffer.replace(/[()]/g, ' '));
      buffer = null;
      depth = 0;
    }
  }
  if (buffer !== null) logical.push(buffer.replace(/[()]/g, ' '));
  return logical;
}
function stripComment(line) {
  let inQuote = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') inQuote = !inQuote;
    if (line[i] === ';' && !inQuote) return line.slice(0, i);
  }
  return line;
}
function countChar(text, ch) {
  let inQuote = false;
  let count = 0;
  for (const current of text) {
    if (current === '"') inQuote = !inQuote;
    if (current === ch && !inQuote) count += 1;
  }
  return count;
}
export function parseZoneFile(text, origin = '.') {
  let currentOrigin = normalizeName(origin);
  let defaultTtl = 3600;
  let lastOwner = currentOrigin;
  const records = [];
  for (const line of logicalLines(text)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const tokens = tokenizeZoneLine(trimmed);
    if (tokens.length === 0) continue;
    const directive = tokens[0].toUpperCase();
    if (directive === '$ORIGIN') {
      currentOrigin = normalizeName(tokens[1], currentOrigin);
      lastOwner = currentOrigin;
      continue;
    }
    if (directive === '$TTL') {
      defaultTtl = parseTtl(tokens[1]);
      continue;
    }
    if (directive.startsWith('$')) {
      throw new DnsFormatError(`unsupported zone directive ${tokens[0]}`);
    }
    let index = 0;
    let owner;
    if (/^\s/.test(line) || isTypeOrClassOrTtl(tokens[0])) {
      owner = lastOwner;
    } else {
      owner = normalizeName(tokens[0], currentOrigin);
      index = 1;
      lastOwner = owner;
    }
    let ttl = defaultTtl;
    let cls = 'IN';
    let type = null;
    while (index < tokens.length) {
      const token = tokens[index].toUpperCase();
      if (token in CLASS_CODES) {
        cls = token;
        index += 1;
      } else if (token in TYPE_CODES) {
        type = token;
        index += 1;
        break;
      } else if (/^\d+[smhdw]?$/i.test(tokens[index]) || /^(\d+[smhdw])+$/i.test(tokens[index])) {
        ttl = parseTtl(tokens[index]);
        index += 1;
      } else {
        break;
      }
    }
    if (!type) throw new DnsFormatError(`missing record type in line: ${trimmed}`);
    const rdata = parseRdataText(type, tokens.slice(index), currentOrigin);
    records.push(normalizeRecord({ name: owner, type, class: cls, ttl, rdata }));
  }
  return { origin: currentOrigin, defaultTtl, records };
}
function isTypeOrClassOrTtl(token) {
  const upper = token.toUpperCase();
  return upper in TYPE_CODES || upper in CLASS_CODES || /^\d/.test(token);
}
export function parseRdataText(type, tokens, origin = '.') {
  const name = (token) => normalizeName(token, origin);
  switch (type) {
    case 'A':
    case 'AAAA':
      return { address: tokens[0] };
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      return { target: name(tokens[0]) };
    case 'MX':
      return { preference: Number(tokens[0]), exchange: name(tokens[1]) };
    case 'TXT':
    case 'SPF':
      return { strings: tokens.map(unquote) };
    case 'SRV':
      return {
        priority: Number(tokens[0]),
        weight: Number(tokens[1]),
        port: Number(tokens[2]),
        target: tokens[3] === '.' ? '.' : name(tokens[3]),
      };
    case 'SOA':
      return {
        mname: name(tokens[0]),
        rname: name(tokens[1]),
        serial: Number(tokens[2]),
        refresh: parseTtl(tokens[3]),
        retry: parseTtl(tokens[4]),
        expire: parseTtl(tokens[5]),
        minimum: parseTtl(tokens[6]),
      };
    case 'CAA':
      return { flags: Number(tokens[0]), tag: tokens[1], value: unquote(tokens.slice(2).join(' ')) };
    case 'DS':
      return {
        keyTag: Number(tokens[0]),
        algorithm: Number(tokens[1]),
        digestType: Number(tokens[2]),
        digest: tokens.slice(3).join('').toLowerCase(),
      };
    case 'DNSKEY':
      return {
        flags: Number(tokens[0]),
        protocol: Number(tokens[1]),
        algorithm: Number(tokens[2]),
        publicKey: tokens.slice(3).join(''),
      };
    case 'TLSA':
      return {
        usage: Number(tokens[0]),
        selector: Number(tokens[1]),
        matchingType: Number(tokens[2]),
        certificateData: tokens.slice(3).join('').toLowerCase(),
      };
    case 'SSHFP':
      return {
        algorithm: Number(tokens[0]),
        fingerprintType: Number(tokens[1]),
        fingerprint: tokens.slice(2).join('').toLowerCase(),
      };
    case 'NAPTR':
      return {
        order: Number(tokens[0]),
        preference: Number(tokens[1]),
        flags: unquote(tokens[2]),
        services: unquote(tokens[3]),
        regexp: unquote(tokens[4]),
        replacement: tokens[5] === '.' ? '.' : name(tokens[5]),
      };
    case 'HTTPS':
    case 'SVCB':
      return parseSvcbText(tokens, origin);
    case 'URI':
      return { priority: Number(tokens[0]), weight: Number(tokens[1]), target: unquote(tokens.slice(2).join(' ')) };
    case 'HINFO':
      return { cpu: unquote(tokens[0]), os: unquote(tokens[1] ?? '') };
    default:
      if (tokens[0]?.startsWith('\\#')) {
        return { raw: tokens.slice(2).join('').toLowerCase() };
      }
      throw new DnsFormatError(`presentation parsing not supported for ${type}`);
  }
}
function parseSvcbText(tokens, origin) {
  const priority = Number(tokens[0]);
  const target = tokens[1] === '.' ? '.' : normalizeName(tokens[1], origin);
  const params = {};
  for (const token of tokens.slice(2)) {
    const eq = token.indexOf('=');
    if (eq < 0) {
      params[token] = true;
      continue;
    }
    const key = token.slice(0, eq);
    const value = unquote(token.slice(eq + 1));
    if (key === 'alpn' || key === 'mandatory') params[key] = value.split(',').filter(Boolean);
    else if (key === 'port') params[key] = Number(value);
    else if (key === 'ipv4hint' || key === 'ipv6hint') params[key] = value.split(',').filter(Boolean);
    else params[key] = value;
  }
  return { priority, target, params };
}
function unquote(token) {
  const value = String(token ?? '');
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return value;
}
function quote(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
export function formatRdataText(record) {
  const { type, rdata } = normalizeRecord(record);
  switch (type) {
    case 'A':
    case 'AAAA':
      return rdata.address;
    case 'CNAME':
    case 'NS':
    case 'PTR':
    case 'DNAME':
      return presentationName(rdata.target);
    case 'MX':
      return `${rdata.preference} ${presentationName(rdata.exchange)}`;
    case 'TXT':
    case 'SPF':
      return (rdata.strings ?? [rdata.text ?? '']).map(quote).join(' ');
    case 'SRV':
      return `${rdata.priority} ${rdata.weight} ${rdata.port} ${presentationName(rdata.target)}`;
    case 'SOA':
      return [
        presentationName(rdata.mname),
        presentationName(rdata.rname),
        rdata.serial,
        rdata.refresh,
        rdata.retry,
        rdata.expire,
        rdata.minimum,
      ].join(' ');
    case 'CAA':
      return `${rdata.flags} ${rdata.tag} ${quote(rdata.value)}`;
    case 'DS':
      return `${rdata.keyTag} ${rdata.algorithm} ${rdata.digestType} ${rdata.digest}`;
    case 'DNSKEY':
      return `${rdata.flags} ${rdata.protocol} ${rdata.algorithm} ${rdata.publicKey}`;
    case 'RRSIG':
      return [
        rdata.typeCovered, rdata.algorithm, rdata.labels, rdata.originalTtl,
        rdata.expiration, rdata.inception, rdata.keyTag,
        presentationName(rdata.signer), rdata.signature,
      ].join(' ');
    case 'NSEC':
      return `${presentationName(rdata.nextDomain)} ${rdata.types.join(' ')}`;
    case 'TLSA':
      return `${rdata.usage} ${rdata.selector} ${rdata.matchingType} ${rdata.certificateData}`;
    case 'SSHFP':
      return `${rdata.algorithm} ${rdata.fingerprintType} ${rdata.fingerprint}`;
    case 'NAPTR':
      return `${rdata.order} ${rdata.preference} ${quote(rdata.flags)} ${quote(rdata.services)} ${quote(rdata.regexp)} ${presentationName(rdata.replacement)}`;
    case 'HTTPS':
    case 'SVCB':
      return formatSvcbText(rdata);
    case 'URI':
      return `${rdata.priority} ${rdata.weight} ${quote(rdata.target)}`;
    case 'HINFO':
      return `${quote(rdata.cpu)} ${quote(rdata.os)}`;
    default:
      return `\\# ${(rdata.raw ?? '').length / 2} ${rdata.raw ?? ''}`.trim();
  }
}
function formatSvcbText(rdata) {
  const parts = [String(rdata.priority), presentationName(rdata.target ?? '.')];
  for (const [key, value] of Object.entries(rdata.params ?? {})) {
    if (value === true) parts.push(key);
    else if (Array.isArray(value)) parts.push(`${key}=${value.join(',')}`);
    else parts.push(`${key}=${value}`);
  }
  return parts.join(' ');
}
export function formatRecord(record, origin = undefined) {
  const normalized = normalizeRecord(record);
  const owner = origin ? relativeName(normalized.name, origin) : presentationName(normalized.name);
  return `${owner} ${normalized.ttl} ${normalized.class} ${normalized.type} ${formatRdataText(normalized)}`;
}
export function formatZoneFile(zone) {
  const lines = [`$ORIGIN ${presentationName(zone.origin)}`, `$TTL ${zone.defaultTtl}`];
  for (const record of zone.allRecords()) {
    lines.push(formatRecord(record, zone.origin));
  }
  return `${lines.join('\n')}\n`;
}
export function parseDigLikeName(text) {
  return normalizeName(String(text).trim());
}
