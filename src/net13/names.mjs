import { DnsFormatError, MAX_LABEL, MAX_NAME_WIRE } from './constants.mjs';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });
export function normalizeName(name, origin = '.') {
  if (name === undefined || name === null || name === '') return normalizeName(origin, '.');
  let value = String(name).trim();
  if (value === '@') return normalizeName(origin, '.');
  if (value === '.') return '.';
  if (!value.endsWith('.')) {
    const base = normalizeName(origin, '.');
    value = base === '.' ? `${value}.` : `${value}.${base}`;
  }
  const labels = splitLabels(value);
  for (const label of labels) validateLabel(label);
  const wireLength = labels.reduce((sum, label) => sum + 1 + encoder.encode(label).length, 1);
  if (wireLength > MAX_NAME_WIRE) {
    throw new DnsFormatError(`domain name too long: ${wireLength} wire bytes`);
  }
  return `${labels.join('.')}.`;
}
export function splitLabels(name) {
  const value = String(name);
  if (value === '.' || value === '') return [];
  const labels = [];
  let current = '';
  let escaped = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (escaped) {
      if (/[0-9]/.test(ch) && /[0-9]{2}/.test(value.slice(i + 1, i + 3))) {
        current += String.fromCharCode(Number(value.slice(i, i + 3)));
        i += 2;
      } else {
        current += ch;
      }
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '.') {
      labels.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (escaped) current += '\\';
  if (current !== '') labels.push(current);
  return labels.filter((label, index) => !(label === '' && index === labels.length - 1));
}
export function validateLabel(label) {
  const bytes = encoder.encode(label);
  if (bytes.length === 0) throw new DnsFormatError('empty label in domain name');
  if (bytes.length > MAX_LABEL) {
    throw new DnsFormatError(`label too long (${bytes.length} > ${MAX_LABEL}): ${label}`);
  }
  if (label.includes('\0')) throw new DnsFormatError('label contains NUL');
  return true;
}
export function isValidHostname(name) {
  try {
    const labels = splitLabels(normalizeName(name));
    if (labels.length === 0) return false;
    for (const label of labels) {
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
    }
    return true;
  } catch {
    return false;
  }
}
export function isSubdomain(name, parent) {
  const child = normalizeName(name).toLowerCase();
  const base = normalizeName(parent).toLowerCase();
  if (base === '.') return true;
  return child === base || child.endsWith(`.${base}`);
}
export function isStrictSubdomain(name, parent) {
  const child = normalizeName(name).toLowerCase();
  const base = normalizeName(parent).toLowerCase();
  return child !== base && isSubdomain(child, base);
}
export function parentName(name) {
  const labels = splitLabels(normalizeName(name));
  if (labels.length <= 1) return '.';
  return `${labels.slice(1).join('.')}.`;
}
export function ancestors(name, includeSelf = true) {
  const out = [];
  let current = normalizeName(name);
  if (!includeSelf) current = parentName(current);
  for (;;) {
    out.push(current);
    if (current === '.') break;
    current = parentName(current);
  }
  return out;
}
export function commonSuffix(a, b) {
  const left = splitLabels(normalizeName(a)).reverse();
  const right = splitLabels(normalizeName(b)).reverse();
  const shared = [];
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i].toLowerCase() !== right[i].toLowerCase()) break;
    shared.unshift(left[i]);
  }
  return shared.length === 0 ? '.' : `${shared.join('.')}.`;
}
export function relativeName(name, origin) {
  const full = normalizeName(name);
  const base = normalizeName(origin);
  if (full.toLowerCase() === base.toLowerCase()) return '@';
  if (base === '.') return full.slice(0, -1);
  if (isSubdomain(full, base)) {
    return full.slice(0, full.length - base.length - 1);
  }
  return full;
}
export function labelCount(name) {
  return splitLabels(normalizeName(name)).length;
}
export function canonicalNameBytes(name) {
  const labels = splitLabels(normalizeName(name));
  const parts = [];
  for (const label of labels) {
    const bytes = encoder.encode(label.toLowerCase());
    parts.push(Uint8Array.of(bytes.length));
    parts.push(bytes);
  }
  parts.push(Uint8Array.of(0));
  return concatBytes(parts);
}
export function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function compareCanonicalNames(a, b) {
  const left = splitLabels(normalizeName(a)).reverse();
  const right = splitLabels(normalizeName(b)).reverse();
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    const cmp = compareLabelBytes(left[i], right[i]);
    if (cmp !== 0) return cmp;
  }
  if (left.length === right.length) return 0;
  return left.length < right.length ? -1 : 1;
}
function compareLabelBytes(a, b) {
  const left = encoder.encode(a.toLowerCase());
  const right = encoder.encode(b.toLowerCase());
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  if (left.length === right.length) return 0;
  return left.length < right.length ? -1 : 1;
}
export function escapeLabel(label) {
  let out = '';
  for (const ch of String(label)) {
    if (ch === '.' || ch === '\\' || ch === ';' || ch === '(' || ch === ')' || ch === ' ' || ch === '@' || ch === '"') {
      out += `\\${ch}`;
    } else if (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) > 126) {
      out += `\\${String(ch.charCodeAt(0)).padStart(3, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
}
export function presentationName(name) {
  const labels = splitLabels(normalizeName(name));
  if (labels.length === 0) return '.';
  return `${labels.map(escapeLabel).join('.')}.`;
}
export function wildcardName(name) {
  const labels = splitLabels(normalizeName(name));
  if (labels.length === 0) return '*.';
  return `*.${labels.slice(1).join('.')}${labels.length > 1 ? '.' : ''}`;
}
export function isWildcard(name) {
  return splitLabels(normalizeName(name))[0] === '*';
}
export function matchesWildcard(name, wildcard) {
  if (!isWildcard(wildcard)) return false;
  const base = parentName(wildcard);
  return isStrictSubdomain(name, base) && labelCount(name) === labelCount(base) + 1;
}
export function reverseName(address) {
  const value = String(address).trim();
  if (value.includes(':')) return reverseIpv6Name(value);
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part) || Number(part) > 255)) {
    throw new DnsFormatError(`invalid IPv4 address ${address}`);
  }
  return `${parts.slice().reverse().join('.')}.in-addr.arpa.`;
}
export function reverseIpv6Name(address) {
  const groups = expandIpv6(address);
  const nibbles = [];
  for (const group of groups) {
    const hex = group.toString(16).padStart(4, '0');
    for (const ch of hex) nibbles.push(ch);
  }
  return `${nibbles.reverse().join('.')}.ip6.arpa.`;
}
export function addressFromReverseName(name) {
  const normalized = normalizeName(name).toLowerCase();
  if (normalized.endsWith('.in-addr.arpa.')) {
    const labels = splitLabels(normalized.slice(0, -'.in-addr.arpa.'.length));
    if (labels.length !== 4) throw new DnsFormatError(`bad in-addr.arpa name ${name}`);
    return labels.slice().reverse().join('.');
  }
  if (normalized.endsWith('.ip6.arpa.')) {
    const labels = splitLabels(normalized.slice(0, -'.ip6.arpa.'.length));
    if (labels.length !== 32) throw new DnsFormatError(`bad ip6.arpa name ${name}`);
    const hex = labels.slice().reverse().join('');
    const groups = [];
    for (let i = 0; i < 32; i += 4) groups.push(hex.slice(i, i + 4));
    return formatIpv6(groups.map((group) => parseInt(group, 16)));
  }
  throw new DnsFormatError(`not a reverse name: ${name}`);
}
export function parseIpv4(address) {
  const parts = String(address).trim().split('.');
  if (parts.length !== 4) throw new DnsFormatError(`invalid IPv4 address ${address}`);
  const bytes = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) {
    if (!/^(0|[1-9]\d*)$/.test(parts[i])) throw new DnsFormatError(`invalid IPv4 octet ${parts[i]}`);
    const value = Number(parts[i]);
    if (value > 255) throw new DnsFormatError(`IPv4 octet out of range ${parts[i]}`);
    bytes[i] = value;
  }
  return bytes;
}
export function formatIpv4(bytes) {
  if (bytes.length !== 4) throw new DnsFormatError('IPv4 needs exactly 4 bytes');
  return Array.from(bytes).join('.');
}
export function isIpv4(address) {
  try {
    parseIpv4(address);
    return true;
  } catch {
    return false;
  }
}
export function expandIpv6(address) {
  let value = String(address).trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  const zoneIndex = value.indexOf('%');
  if (zoneIndex >= 0) value = value.slice(0, zoneIndex);
  let embedded = null;
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    if (lastColon < 0) throw new DnsFormatError(`invalid IPv6 address ${address}`);
    const v4 = parseIpv4(value.slice(lastColon + 1));
    embedded = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    value = value.slice(0, lastColon);
    if (value.endsWith(':')) value += ':';
  }
  const halves = value.split('::');
  if (halves.length > 2) throw new DnsFormatError(`invalid IPv6 address ${address}`);
  const parseHalf = (half) => {
    if (half === '') return [];
    return half.split(':').map((group) => {
      if (!/^[0-9a-f]{1,4}$/.test(group)) throw new DnsFormatError(`invalid IPv6 group ${group}`);
      return parseInt(group, 16);
    });
  };
  let groups;
  if (halves.length === 2) {
    const left = parseHalf(halves[0]);
    const right = parseHalf(halves[1]);
    const embeddedCount = embedded ? embedded.length : 0;
    const missing = 8 - left.length - right.length - embeddedCount;
    if (missing < 1) throw new DnsFormatError(`invalid IPv6 compression in ${address}`);
    groups = [...left, ...Array(missing).fill(0), ...right];
  } else {
    groups = parseHalf(halves[0]);
  }
  if (embedded) groups = [...groups, ...embedded];
  if (groups.length !== 8) throw new DnsFormatError(`IPv6 address must expand to 8 groups: ${address}`);
  return groups;
}
export function parseIpv6(address) {
  const groups = expandIpv6(address);
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = group >> 8;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return bytes;
}
export function formatIpv6(input) {
  let groups;
  if (Array.isArray(input)) {
    groups = input;
  } else {
    groups = [];
    for (let i = 0; i < 16; i += 2) groups.push((input[i] << 8) | input[i + 1]);
  }
  if (groups.length !== 8) throw new DnsFormatError('IPv6 needs exactly 8 groups');
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (runStart < 0) runStart = i;
      runLength += 1;
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
    } else {
      runStart = -1;
      runLength = 0;
    }
  }
  if (bestLength < 2) bestStart = -1;
  const parts = [];
  for (let i = 0; i < 8; i += 1) {
    if (i === bestStart) {
      parts.push('');
      if (i === 0) parts.push('');
      i += bestLength - 1;
      if (i === 7) parts.push('');
      continue;
    }
    parts.push(groups[i].toString(16));
  }
  let out = parts.join(':');
  if (bestStart === 0 && !out.startsWith('::')) out = `:${out}`;
  if (bestStart >= 0 && bestStart + bestLength === 8 && !out.endsWith('::')) out = `${out}:`;
  if (out === ':') out = '::';
  return out;
}
export function isIpv6(address) {
  try {
    expandIpv6(address);
    return String(address).includes(':');
  } catch {
    return false;
  }
}
export function ipVersion(address) {
  if (isIpv4(address)) return 4;
  if (isIpv6(address)) return 6;
  return 0;
}
export function decodeLabelBytes(bytes) {
  return decoder.decode(bytes);
}
export function encodeLabelBytes(label) {
  return encoder.encode(label);
}
export function punycodeHint(name) {
  return splitLabels(normalizeName(name)).filter((label) => label.toLowerCase().startsWith('xn--'));
}
