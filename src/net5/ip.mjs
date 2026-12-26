export class IpError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IpError';
  }
}
function fail(message) {
  throw new IpError(message);
}
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function parseIPv4(text) {
  if (typeof text !== 'string') {
    fail('IPv4 address must be a string');
  }
  const parts = text.trim().split('.');
  if (parts.length !== 4) {
    fail(`invalid IPv4 address: ${text}`);
  }
  const octets = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) {
      fail(`invalid IPv4 octet: ${part}`);
    }
    const value = Number(part);
    if (value > 255) {
      fail(`IPv4 octet out of range: ${part}`);
    }
    octets.push(value);
  }
  return octets;
}
export function formatIPv4(octets) {
  if (!Array.isArray(octets) || octets.length !== 4) {
    fail('IPv4 octets must be an array of four numbers');
  }
  for (const octet of octets) {
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      fail(`IPv4 octet out of range: ${octet}`);
    }
  }
  return octets.join('.');
}
export function ipv4ToInt(text) {
  const octets = parseIPv4(text);
  let value = 0;
  for (const octet of octets) {
    value = value * 256 + octet;
  }
  return value >>> 0;
}
export function intToIPv4(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    fail(`IPv4 integer out of range: ${value}`);
  }
  return formatIPv4([
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256,
  ]);
}
export function isIPv4(text) {
  try {
    parseIPv4(text);
    return true;
  } catch {
    return false;
  }
}
export function parseIPv6(text) {
  if (typeof text !== 'string') {
    fail('IPv6 address must be a string');
  }
  let input = text.trim().toLowerCase();
  if (input.length === 0) {
    fail('empty IPv6 address');
  }
  if (input.includes('.')) {
    const lastColon = input.lastIndexOf(':');
    if (lastColon < 0) {
      fail(`invalid IPv6 address: ${text}`);
    }
    const v4 = parseIPv4(input.slice(lastColon + 1));
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const doubleColon = input.indexOf('::');
  let head = [];
  let tail = [];
  if (doubleColon >= 0) {
    if (input.indexOf('::', doubleColon + 2) >= 0) {
      fail(`multiple :: in IPv6 address: ${text}`);
    }
    const left = input.slice(0, doubleColon);
    const right = input.slice(doubleColon + 2);
    head = left === '' ? [] : left.split(':');
    tail = right === '' ? [] : right.split(':');
    if (head.length + tail.length > 7) {
      fail(`too many IPv6 groups: ${text}`);
    }
  } else {
    head = input.split(':');
    if (head.length !== 8) {
      fail(`IPv6 address needs eight groups: ${text}`);
    }
  }
  const groups = [];
  for (const group of head) {
    groups.push(parseIPv6Group(group, text));
  }
  const missing = 8 - head.length - tail.length;
  for (let i = 0; i < missing; i++) {
    groups.push(0);
  }
  for (const group of tail) {
    groups.push(parseIPv6Group(group, text));
  }
  if (groups.length !== 8) {
    fail(`invalid IPv6 address: ${text}`);
  }
  return groups;
}
function parseIPv6Group(group, whole) {
  if (!/^[0-9a-f]{1,4}$/.test(group)) {
    fail(`invalid IPv6 group ${group} in ${whole}`);
  }
  return parseInt(group, 16);
}
export function formatIPv6(groups) {
  if (!Array.isArray(groups) || groups.length !== 8) {
    fail('IPv6 groups must be an array of eight numbers');
  }
  for (const group of groups) {
    if (!Number.isInteger(group) || group < 0 || group > 0xffff) {
      fail(`IPv6 group out of range: ${group}`);
    }
  }
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (runStart < 0) {
        runStart = i;
        runLength = 1;
      } else {
        runLength++;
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
  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const right = groups.slice(bestStart + bestLength).map((g) => g.toString(16)).join(':');
  if (left === '' && right === '') {
    return '::';
  }
  if (left === '') {
    return `::${right}`;
  }
  if (right === '') {
    return `${left}::`;
  }
  return `${left}::${right}`;
}
export function canonicalIPv6(text) {
  return formatIPv6(parseIPv6(text));
}
export function isIPv6(text) {
  try {
    parseIPv6(text);
    return true;
  } catch {
    return false;
  }
}
export function ipVersion(text) {
  if (isIPv4(text)) {
    return 4;
  }
  if (isIPv6(text)) {
    return 6;
  }
  return 0;
}
export function ipv6ToBytes(text) {
  const groups = parseIPv6(text);
  const bytes = [];
  for (const group of groups) {
    bytes.push(Math.floor(group / 256));
    bytes.push(group % 256);
  }
  return bytes;
}
export function bytesToIPv6(bytes) {
  if (!bytes || bytes.length !== 16) {
    fail('IPv6 needs exactly sixteen bytes');
  }
  const groups = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push(bytes[i] * 256 + bytes[i + 1]);
  }
  return formatIPv6(groups);
}
export function ipToBytes(text) {
  if (isIPv4(text)) {
    return parseIPv4(text);
  }
  if (isIPv6(text)) {
    return ipv6ToBytes(text);
  }
  fail(`invalid IP address: ${text}`);
}
export function bytesToIp(bytes, version) {
  if (version === 4) {
    return formatIPv4(Array.from(bytes));
  }
  if (version === 6) {
    return bytesToIPv6(Array.from(bytes));
  }
  fail(`unsupported IP version: ${version}`);
}
export function compareIp(a, b) {
  const va = ipVersion(a);
  const vb = ipVersion(b);
  if (va === 0 || vb === 0) {
    fail('cannot compare invalid IP addresses');
  }
  if (va !== vb) {
    return va - vb;
  }
  const ba = ipToBytes(a);
  const bb = ipToBytes(b);
  for (let i = 0; i < ba.length; i++) {
    if (ba[i] !== bb[i]) {
      return ba[i] - bb[i];
    }
  }
  return 0;
}
export function parsePrefix(text) {
  if (typeof text !== 'string') {
    fail('prefix must be a string');
  }
  const slash = text.lastIndexOf('/');
  if (slash < 0) {
    fail(`prefix needs a length: ${text}`);
  }
  const address = text.slice(0, slash).trim();
  const lengthText = text.slice(slash + 1).trim();
  if (!/^(0|[1-9][0-9]*)$/.test(lengthText)) {
    fail(`invalid prefix length: ${text}`);
  }
  const length = Number(lengthText);
  const version = ipVersion(address);
  if (version === 0) {
    fail(`invalid prefix address: ${text}`);
  }
  const max = version === 4 ? 32 : 128;
  if (length > max) {
    fail(`prefix length exceeds ${max}: ${text}`);
  }
  const bytes = ipToBytes(address);
  const masked = maskBytes(bytes, length);
  const network = bytesToIp(masked, version);
  return {
    version,
    address: network,
    length,
    maxLength: max,
    bytes: masked,
    text: `${network}/${length}`,
    hostBitsSet: !bytesEqual(bytes, masked),
  };
}
export function maskBytes(bytes, length) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    const bitsHere = length - i * 8;
    if (bitsHere >= 8) {
      out.push(bytes[i]);
    } else if (bitsHere <= 0) {
      out.push(0);
    } else {
      const mask = (0xff << (8 - bitsHere)) & 0xff;
      out.push(bytes[i] & mask);
    }
  }
  return out;
}
export function bytesEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
export function formatPrefix(address, length) {
  return parsePrefix(`${address}/${length}`).text;
}
export function normalizePrefix(text) {
  return parsePrefix(text).text;
}
export function prefixContainsIp(prefix, address) {
  const parsed = typeof prefix === 'string' ? parsePrefix(prefix) : prefix;
  const version = ipVersion(address);
  if (version !== parsed.version) {
    return false;
  }
  const masked = maskBytes(ipToBytes(address), parsed.length);
  return bytesEqual(masked, parsed.bytes);
}
export function prefixContainsPrefix(outer, inner) {
  const a = typeof outer === 'string' ? parsePrefix(outer) : outer;
  const b = typeof inner === 'string' ? parsePrefix(inner) : inner;
  if (a.version !== b.version) {
    return false;
  }
  if (a.length > b.length) {
    return false;
  }
  return bytesEqual(maskBytes(b.bytes, a.length), a.bytes);
}
export function prefixesOverlap(aText, bText) {
  const a = parsePrefix(aText);
  const b = parsePrefix(bText);
  if (a.version !== b.version) {
    return false;
  }
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return bytesEqual(maskBytes(longer.bytes, shorter.length), shorter.bytes);
}
export function prefixBroadcast(prefix) {
  const parsed = parsePrefix(prefix);
  const bytes = parsed.bytes.slice();
  for (let i = 0; i < bytes.length; i++) {
    const bitsHere = parsed.length - i * 8;
    if (bitsHere < 8) {
      const hostMask = bitsHere <= 0 ? 0xff : (1 << (8 - bitsHere)) - 1;
      bytes[i] = bytes[i] | hostMask;
    }
  }
  return bytesToIp(bytes, parsed.version);
}
export function prefixHostCount(prefix) {
  const parsed = parsePrefix(prefix);
  const hostBits = parsed.maxLength - parsed.length;
  if (hostBits >= 53) {
    return Number.POSITIVE_INFINITY;
  }
  return 2 ** hostBits;
}
export function isDefaultRoute(prefix) {
  return parsePrefix(prefix).length === 0;
}
export function isHostRoute(prefix) {
  const parsed = parsePrefix(prefix);
  return parsed.length === parsed.maxLength;
}
export function supernet(prefix, newLength) {
  const parsed = parsePrefix(prefix);
  if (!Number.isInteger(newLength) || newLength < 0 || newLength > parsed.length) {
    fail(`invalid supernet length: ${newLength}`);
  }
  return formatPrefix(parsed.address, newLength);
}
export function splitPrefix(prefix, newLength) {
  const parsed = parsePrefix(prefix);
  if (!Number.isInteger(newLength) || newLength < parsed.length || newLength > parsed.maxLength) {
    fail(`invalid split length: ${newLength}`);
  }
  const extra = newLength - parsed.length;
  if (extra > 16) {
    fail('refusing to split into more than 65536 subnets');
  }
  const count = 2 ** extra;
  const results = [];
  for (let i = 0; i < count; i++) {
    const bytes = parsed.bytes.slice();
    let remaining = i;
    for (let bit = newLength - 1; bit >= parsed.length; bit--) {
      if (remaining % 2 === 1) {
        bytes[Math.floor(bit / 8)] |= 1 << (7 - (bit % 8));
      }
      remaining = Math.floor(remaining / 2);
    }
    results.push(`${bytesToIp(bytes, parsed.version)}/${newLength}`);
  }
  return results;
}
export function comparePrefixes(aText, bText) {
  const a = parsePrefix(aText);
  const b = parsePrefix(bText);
  if (a.version !== b.version) {
    return a.version - b.version;
  }
  for (let i = 0; i < a.bytes.length; i++) {
    if (a.bytes[i] !== b.bytes[i]) {
      return a.bytes[i] - b.bytes[i];
    }
  }
  return a.length - b.length;
}
export function sortPrefixes(prefixes) {
  return prefixes.slice().sort(comparePrefixes);
}
export function bitAt(bytes, index) {
  const byte = bytes[Math.floor(index / 8)];
  return (byte >> (7 - (index % 8))) & 1;
}
class TrieNode {
  constructor() {
    this.children = [null, null];
    this.value = undefined;
    this.prefix = null;
  }
}
export class PrefixTrie {
  constructor(version = 4) {
    if (version !== 4 && version !== 6) {
      fail(`trie version must be 4 or 6: ${version}`);
    }
    this.version = version;
    this.root = new TrieNode();
    this.size = 0;
  }
  insert(prefix, value) {
    const parsed = parsePrefix(prefix);
    if (parsed.version !== this.version) {
      fail(`prefix family mismatch for trie: ${prefix}`);
    }
    let node = this.root;
    for (let i = 0; i < parsed.length; i++) {
      const bit = bitAt(parsed.bytes, i);
      if (node.children[bit] === null) {
        node.children[bit] = new TrieNode();
      }
      node = node.children[bit];
    }
    const replaced = node.prefix !== null;
    node.value = value;
    node.prefix = parsed.text;
    if (!replaced) {
      this.size++;
    }
    return replaced;
  }
  get(prefix) {
    const parsed = parsePrefix(prefix);
    let node = this.root;
    for (let i = 0; i < parsed.length; i++) {
      node = node.children[bitAt(parsed.bytes, i)];
      if (node === null) {
        return undefined;
      }
    }
    return node.prefix === parsed.text ? node.value : undefined;
  }
  has(prefix) {
    return this.get(prefix) !== undefined;
  }
  delete(prefix) {
    const parsed = parsePrefix(prefix);
    const stack = [this.root];
    let node = this.root;
    for (let i = 0; i < parsed.length; i++) {
      node = node.children[bitAt(parsed.bytes, i)];
      if (node === null) {
        return false;
      }
      stack.push(node);
    }
    if (node.prefix === null) {
      return false;
    }
    node.prefix = null;
    node.value = undefined;
    this.size--;
    for (let depth = parsed.length; depth > 0; depth--) {
      const current = stack[depth];
      const empty = current.prefix === null && current.children[0] === null && current.children[1] === null;
      if (!empty) {
        break;
      }
      const bit = bitAt(parsed.bytes, depth - 1);
      stack[depth - 1].children[bit] = null;
    }
    return true;
  }
  longestMatch(address) {
    const version = ipVersion(address);
    if (version !== this.version) {
      return null;
    }
    const bytes = ipToBytes(address);
    let node = this.root;
    let best = null;
    if (node.prefix !== null) {
      best = { prefix: node.prefix, value: node.value, length: 0 };
    }
    const max = this.version === 4 ? 32 : 128;
    for (let i = 0; i < max; i++) {
      node = node.children[bitAt(bytes, i)];
      if (node === null) {
        break;
      }
      if (node.prefix !== null) {
        best = { prefix: node.prefix, value: node.value, length: i + 1 };
      }
    }
    return best;
  }
  covering(prefix) {
    const parsed = parsePrefix(prefix);
    if (parsed.version !== this.version) {
      return [];
    }
    const results = [];
    let node = this.root;
    if (node.prefix !== null) {
      results.push({ prefix: node.prefix, value: node.value });
    }
    for (let i = 0; i < parsed.length; i++) {
      node = node.children[bitAt(parsed.bytes, i)];
      if (node === null) {
        break;
      }
      if (node.prefix !== null) {
        results.push({ prefix: node.prefix, value: node.value });
      }
    }
    return results;
  }
  entries() {
    const results = [];
    const walk = (node) => {
      if (node.prefix !== null) {
        results.push({ prefix: node.prefix, value: node.value });
      }
      for (const child of node.children) {
        if (child !== null) {
          walk(child);
        }
      }
    };
    walk(this.root);
    return results;
  }
  clear() {
    this.root = new TrieNode();
    this.size = 0;
  }
}
export class DualStackTrie {
  constructor() {
    this.v4 = new PrefixTrie(4);
    this.v6 = new PrefixTrie(6);
  }
  trieFor(prefix) {
    return parsePrefix(prefix).version === 4 ? this.v4 : this.v6;
  }
  insert(prefix, value) {
    return this.trieFor(prefix).insert(prefix, value);
  }
  delete(prefix) {
    return this.trieFor(prefix).delete(prefix);
  }
  get(prefix) {
    return this.trieFor(prefix).get(prefix);
  }
  longestMatch(address) {
    const version = ipVersion(address);
    if (version === 4) {
      return this.v4.longestMatch(address);
    }
    if (version === 6) {
      return this.v6.longestMatch(address);
    }
    return null;
  }
  entries() {
    return [...this.v4.entries(), ...this.v6.entries()];
  }
  get size() {
    return this.v4.size + this.v6.size;
  }
}
export function longestPrefixMatch(prefixes, address) {
  const trie = new DualStackTrie();
  for (const prefix of prefixes) {
    trie.insert(prefix, prefix);
  }
  const found = trie.longestMatch(address);
  return found === null ? null : found.prefix;
}
export function isPrivateIPv4(text) {
  const octets = parseIPv4(text);
  if (octets[0] === 10) return true;
  if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
  if (octets[0] === 192 && octets[1] === 168) return true;
  if (octets[0] === 127) return true;
  if (octets[0] === 169 && octets[1] === 254) return true;
  if (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) return true;
  return false;
}
export function isDocumentationPrefix(prefix) {
  const docs = ['192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24', '2001:db8::/32'];
  for (const doc of docs) {
    if (prefixContainsPrefix(doc, prefix)) {
      return true;
    }
  }
  return false;
}
