import { DnsError } from './errors.mjs';

export function parseIPv4(address) {
  if (typeof address !== 'string') {
    throw new DnsError(`IPv4 address must be a string, got ${typeof address}`);
  }
  const parts = address.trim().split('.');
  if (parts.length !== 4) {
    throw new DnsError(`invalid IPv4 address: ${address}`);
  }
  const bytes = Buffer.alloc(4);
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i];
    if (!/^(0|[1-9]\d*)$/.test(part)) {
      throw new DnsError(`invalid IPv4 octet "${part}" in ${address}`);
    }
    const value = Number(part);
    if (value > 255) {
      throw new DnsError(`IPv4 octet out of range in ${address}`);
    }
    bytes[i] = value;
  }
  return bytes;
}

export function formatIPv4(bytes, offset = 0) {
  if (!bytes || bytes.length - offset < 4) {
    throw new DnsError('IPv4 address needs exactly 4 bytes');
  }
  return `${bytes[offset]}.${bytes[offset + 1]}.${bytes[offset + 2]}.${bytes[offset + 3]}`;
}

export function isIPv4(address) {
  try {
    parseIPv4(address);
    return true;
  } catch {
    return false;
  }
}

function parseIPv6Group(group, whole) {
  if (!/^[0-9a-fA-F]{1,4}$/.test(group)) {
    throw new DnsError(`invalid IPv6 group "${group}" in ${whole}`);
  }
  return parseInt(group, 16);
}

export function parseIPv6(address) {
  if (typeof address !== 'string') {
    throw new DnsError(`IPv6 address must be a string, got ${typeof address}`);
  }
  let input = address.trim();
  if (input.startsWith('[') && input.endsWith(']')) {
    input = input.slice(1, -1);
  }
  const zoneIndex = input.indexOf('%');
  if (zoneIndex !== -1) {
    input = input.slice(0, zoneIndex);
  }
  if (input.length === 0) {
    throw new DnsError('empty IPv6 address');
  }
  let embeddedV4 = null;
  if (input.includes('.')) {
    const lastColon = input.lastIndexOf(':');
    if (lastColon === -1) {
      throw new DnsError(`invalid IPv6 address: ${address}`);
    }
    embeddedV4 = parseIPv4(input.slice(lastColon + 1));
    input = input.slice(0, lastColon + 1) + '0:0';
    if (input.endsWith('::0:0')) {
      input = input.slice(0, -3) + '0:0';
    }
  }
  if (input.includes(':::')) {
    throw new DnsError(`IPv6 address has more than one ::: ${address}`);
  }
  const doubleColon = input.indexOf('::');
  let headGroups;
  let tailGroups;
  if (doubleColon === -1) {
    headGroups = input.split(':');
    tailGroups = [];
    if (headGroups.length !== 8) {
      throw new DnsError(`IPv6 address without :: needs 8 groups: ${address}`);
    }
  } else {
    if (input.indexOf('::', doubleColon + 2) !== -1) {
      throw new DnsError(`IPv6 address has more than one ::: ${address}`);
    }
    const head = input.slice(0, doubleColon);
    const tail = input.slice(doubleColon + 2);
    headGroups = head === '' ? [] : head.split(':');
    tailGroups = tail === '' ? [] : tail.split(':');
    if (headGroups.length + tailGroups.length > 7) {
      throw new DnsError(`too many IPv6 groups in ${address}`);
    }
  }
  const groups = new Array(8).fill(0);
  headGroups.forEach((group, i) => {
    groups[i] = parseIPv6Group(group, address);
  });
  tailGroups.forEach((group, i) => {
    groups[8 - tailGroups.length + i] = parseIPv6Group(group, address);
  });
  const bytes = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) {
    bytes.writeUInt16BE(groups[i], i * 2);
  }
  if (embeddedV4) {
    embeddedV4.copy(bytes, 12);
  }
  return bytes;
}

export function formatIPv6(bytes, offset = 0) {
  if (!bytes || bytes.length - offset < 16) {
    throw new DnsError('IPv6 address needs exactly 16 bytes');
  }
  const groups = [];
  for (let i = 0; i < 8; i += 1) {
    groups.push(bytes.readUInt16BE(offset + i * 2));
  }
  const isV4Mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (isV4Mapped) {
    return `::ffff:${formatIPv4(bytes, offset + 12)}`;
  }
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (runStart === -1) {
        runStart = i;
        runLength = 1;
      } else {
        runLength += 1;
      }
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
    } else {
      runStart = -1;
      runLength = 0;
    }
  }
  if (bestLength < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }
  const head = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const tail = groups.slice(bestStart + bestLength).map((g) => g.toString(16)).join(':');
  if (head === '' && tail === '') {
    return '::';
  }
  if (head === '') {
    return `::${tail}`;
  }
  if (tail === '') {
    return `${head}::`;
  }
  return `${head}::${tail}`;
}

export function isIPv6(address) {
  try {
    parseIPv6(address);
    return true;
  } catch {
    return false;
  }
}

export function canonicalIP(address) {
  if (isIPv4(address)) {
    return formatIPv4(parseIPv4(address));
  }
  if (isIPv6(address)) {
    return formatIPv6(parseIPv6(address));
  }
  throw new DnsError(`not an IP address: ${address}`);
}

export function reverseName(address) {
  if (isIPv4(address)) {
    const octets = formatIPv4(parseIPv4(address)).split('.');
    return `${octets.reverse().join('.')}.in-addr.arpa.`;
  }
  if (isIPv6(address)) {
    const bytes = parseIPv6(address);
    const nibbles = [];
    for (let i = 15; i >= 0; i -= 1) {
      nibbles.push((bytes[i] & 0x0f).toString(16));
      nibbles.push(((bytes[i] >> 4) & 0x0f).toString(16));
    }
    return `${nibbles.join('.')}.ip6.arpa.`;
  }
  throw new DnsError(`cannot build reverse name for ${address}`);
}

export function ipVersion(address) {
  if (isIPv4(address)) {
    return 4;
  }
  if (isIPv6(address)) {
    return 6;
  }
  return 0;
}
